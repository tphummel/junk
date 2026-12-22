// Spinner: the page. The wheel's rules and recording are in wheel.js; backup helpers are in browser-data.js.
// Spins are kept in IndexedDB (a spin carries its click times); settings and backup state are in localStorage.
import {
  PEGS, MIN_LAUNCH, angleDelta, cleanSpin, coast, eventCount, lastGapMs, launchSpeed, peakPush, SpinRecorder, summarize,
} from "./wheel.js";
import {
  backupDue, backupLastText, backupProblem, backupRemindAfter, cleanDeviceId, deviceBackupName, deviceInfo, loadDevice,
  mergeById, saveBackupFile, saveDeviceLabel,
} from "./browser-data.js";

const APP = "spinner";
const SCHEMA = 1;
const PREFIX = APP + ":";
const SHOWN = 20;

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {Storage | null} */
let store = null;
try { store = localStorage; } catch { /* storage blocked: nothing is kept after the page closes */ }
/** @param {string} k */
function read(k) { try { return store?.getItem(PREFIX + k) ?? null; } catch { return null; } }
/** @param {string} k @param {string} v */
function write(k, v) { try { store?.setItem(PREFIX + k, v); } catch { /* storage full or blocked */ } }

const device = loadDevice(store, PREFIX);

/** @typedef {import("./wheel.js").Spin} Spin */
/** @type {Spin[]} */
let spins = [];

// ---- storage ----

/** @type {Promise<IDBDatabase | null>} */
const dbReady = new Promise((resolve) => {
  try {
    const open = indexedDB.open(PREFIX + "spins", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("spins", { keyPath: "id" });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => resolve(null);
    open.onblocked = () => resolve(null);
  } catch { resolve(null); }
});

/** @param {(s: IDBObjectStore) => void} work @returns {Promise<void>} */
async function inStore(work) {
  const db = await dbReady;
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction("spins", "readwrite");
      work(tx.objectStore("spins"));
      tx.oncomplete = () => resolve(undefined);
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

/** @returns {Promise<Spin[]>} */
async function loadSpins() {
  const db = await dbReady;
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction("spins").objectStore("spins").getAll();
      req.onsuccess = () => resolve(req.result.map((r) => cleanSpin(r, cleanDeviceId)).filter((s) => s !== null));
      req.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

/** @param {Spin} s */
function keep(s) {
  spins.push(s);
  inStore((o) => { o.put(s); });
  try { navigator.storage?.persist?.(); } catch { /* ignore */ }
}

// ---- the wheel ----

const wheel = $("wheel");
const rotor = document.getElementById("rotor");
const flapper = document.getElementById("flapper");
const SVG = "http://www.w3.org/2000/svg";

(function drawWheel() {
  const g = /** @type {SVGGElement} */ (/** @type {unknown} */ (rotor));
  for (let i = 0; i < PEGS; i++) {
    const a0 = (i / PEGS) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / PEGS) * 2 * Math.PI - Math.PI / 2;
    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", `M0 0L${(46 * Math.cos(a0)).toFixed(3)} ${(46 * Math.sin(a0)).toFixed(3)}A46 46 0 0 1 ${(46 * Math.cos(a1)).toFixed(3)} ${(46 * Math.sin(a1)).toFixed(3)}Z`);
    p.setAttribute("class", i % 2 ? "seg odd" : "seg");
    g.appendChild(p);
    const peg = document.createElementNS(SVG, "circle");
    peg.setAttribute("cx", (46 * Math.cos(a0)).toFixed(3));
    peg.setAttribute("cy", (46 * Math.sin(a0)).toFixed(3));
    peg.setAttribute("r", "1.3");
    peg.setAttribute("class", "peg");
    g.appendChild(peg);
  }
  const hub = document.createElementNS(SVG, "circle");
  hub.setAttribute("r", "5");
  hub.setAttribute("class", "hub");
  g.appendChild(hub);
})();

let angle = 0;   // turns
let omega = 0;   // turns per second while coasting
/** @type {SpinRecorder | null} */
let recorder = null;
/** @type {{ spin: Spin | null, caught: boolean } | null} */
let lastResult = null;
let lastFrame = 0;
let raf = 0;
let soundOn = read("sound") !== "off";
let hapticsOn = read("haptics") !== "off";
/** Only touch devices with the Vibration API can buzz (Android); desktop Chrome has the API but no motor, so the control is hidden there too. */
const canVibrate = typeof navigator.vibrate === "function" && matchMedia("(pointer: coarse)").matches;
let lastBuzz = 0;
/** @type {AudioContext | null} */
let audio = null;

function paint() {
  rotor?.setAttribute("transform", `rotate(${(angle * 360).toFixed(2)})`);
  // The flapper rides over each peg: it is only drawn deflecting while clicks are slow enough to see.
  const slow = Math.abs(omega) < 0.6 && dragging === null;
  const phase = ((angle * PEGS) % 1 + 1) % 1;
  const lift = slow ? (omega >= 0 ? phase : 1 - phase) : 0;
  flapper?.setAttribute("transform", `rotate(${(-lift * 16).toFixed(2)} 0 -50)`);
}

/** One short buzz per click, at most every 40 ms: a motor cannot follow a fast wheel click for click. */
function buzz() {
  if (!canVibrate || !hapticsOn) return;
  const now = performance.now();
  if (now - lastBuzz < 40) return;
  lastBuzz = now;
  try { navigator.vibrate(8); } catch { /* blocked: the clicks are still counted */ }
}

function tick() {
  buzz();
  if (!soundOn) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") audio.resume();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = "square";
    o.frequency.value = 1400;
    g.gain.setValueAtTime(0.04, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.025);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.03);
  } catch { /* no audio: the clicks are still counted */ }
}

// ---- grab and flick ----

/** @type {{ pointerId: number, cx: number, cy: number, start: number, ua: number, a0: number, startT: number, samples: import("./wheel.js").Sample[], events: number, pointer: string, pressure: number, px: { t: number, x: number, y: number }[], dragTurns: number } | null} */
let dragging = null;

/** @param {number} x @param {number} y @param {number} cx @param {number} cy */
function pointerAngle(x, y, cx, cy) { return Math.atan2(y - cy, x - cx) / (2 * Math.PI) + 0.25; }

wheel.addEventListener("pointerdown", (e) => {
  if (dragging) return;
  e.preventDefault();
  wheel.setPointerCapture(e.pointerId);
  if (recorder) endSpin("caught");
  omega = 0;
  const r = wheel.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const start = pointerAngle(e.clientX, e.clientY, cx, cy);
  const t = e.timeStamp;
  dragging = {
    pointerId: e.pointerId, cx, cy, start, ua: 0, a0: angle, startT: t, samples: [{ t, a: 0 }], events: 1, pointer: e.pointerType || "mouse",
    pressure: e.pointerType !== "mouse" ? e.pressure : 0, px: [{ t, x: e.clientX, y: e.clientY }], dragTurns: 0,
  };
  setStatus("Holding");
  loop();
});

wheel.addEventListener("pointermove", (e) => {
  const d = dragging;
  if (!d || e.pointerId !== d.pointerId) return;
  d.events++;
  const next = pointerAngle(e.clientX, e.clientY, d.cx, d.cy);
  const step = angleDelta(d.start + d.ua, next);
  d.ua += step;
  d.dragTurns += Math.abs(step);
  d.samples.push({ t: e.timeStamp, a: d.ua });
  d.px.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
  if (e.pointerType !== "mouse") d.pressure = Math.max(d.pressure, e.pressure);
  const before = angle;
  angle = d.a0 + d.ua;
  const crossed = Math.abs(Math.floor(angle * PEGS) - Math.floor(before * PEGS));
  if (crossed) tick();
});

function release(/** @type {PointerEvent} */ e) {
  const d = dragging;
  if (!d || e.pointerId !== d.pointerId) return;
  d.events++;
  dragging = null;
  const v = launchSpeed(d.samples, e.timeStamp);
  // pointer speed over the same window, in pixels per second
  const recent = d.px.filter((p) => e.timeStamp - p.t <= 100);
  let pxs = 0;
  if (recent.length >= 2) {
    const a = recent[0], b = recent[recent.length - 1];
    if (b.t - a.t >= 8) pxs = (Math.hypot(b.x - a.x, b.y - a.y) / (b.t - a.t)) * 1000;
  }
  if (Math.abs(v) < MIN_LAUNCH) {
    omega = 0;
    setStatus("Ready", "That was a nudge. Flick faster.");
    paint();
    return;
  }
  omega = v;
  const now = Date.now();
  recorder = new SpinRecorder({
    id: `${now}-${device.id.slice(0, 6)}-${Math.random().toString(36).slice(2, 6)}`, t: now, offset: -new Date(now).getTimezoneOffset(),
    deviceId: device.id, launch: Math.abs(v), push: peakPush(d.samples), dragMs: e.timeStamp - d.startT, dragTurns: d.dragTurns, pxs,
    pointer: d.pointer, ...(d.pointer !== "mouse" && d.pressure > 0 ? { pressure: d.pressure } : {}), pointerEvents: d.events,
  }, angle, v);
  lastFrame = performance.now();
  setStatus("Spinning");
}
wheel.addEventListener("pointerup", release);
wheel.addEventListener("pointercancel", release);

// ---- the loop ----

function loop() {
  if (!raf) { lastFrame = performance.now(); raf = requestAnimationFrame(frame); }
}

/** @param {number} now */
function frame(now) {
  raf = 0;
  const dt = Math.max(0, (now - lastFrame) / 1000);
  lastFrame = now;
  if (recorder && !dragging) {
    const r = coast(omega, dt);
    const next = angle + r.turns;
    const clicks = recorder.advance(next, r.stopped ? 0 : r.omega, r.elapsed);
    angle = next;
    omega = r.omega;
    if (clicks) tick();
    if (r.stopped) endSpin("stopped");
    else readout();
  }
  paint();
  if (dragging || recorder) raf = requestAnimationFrame(frame);
}

/** @param {"stopped" | "caught"} end */
function endSpin(end) {
  if (!recorder) return;
  const spin = recorder.finish(end);
  recorder = null;
  keep(spin);
  lastResult = { spin, caught: end === "caught" };
  setStatus("Ready", end === "caught" ? "Caught." : "Stopped.");
  renderResult();
  renderTotals();
  renderHistory();
  renderBackup();
}

// ---- display ----

/** @param {"Ready" | "Holding" | "Spinning"} state @param {string} [note] */
function setStatus(state, note) {
  $("state").textContent = state;
  $("hint").textContent = note ?? (state === "Ready" ? "Grab the wheel and flick it." : "");
}

function readout() {
  if (!recorder) return;
  $("live-speed").textContent = fixed(Math.abs(omega), 2);
  $("live-clicks").textContent = String(recorder.clicks);
  $("live-hang").textContent = fixed(recorder.elapsed, 1);
}

/** @param {number} n @param {number} places */
function fixed(n, places) { return n.toFixed(places); }
/** @param {number} ms */
function secs(ms) { return `${(ms / 1000).toFixed(1)} s`; }

/** @param {Spin} s @returns {[string, string][]} */
function spinFacts(s) {
  return [
    ["Launch speed", `${fixed(s.launch, 2)} turns/s`],
    ["Peak push", `${Math.round(s.push)} turns/s²`],
    ["Pointer speed", `${Math.round(s.pxs)} px/s`],
    ["Held for", secs(s.dragMs)],
    ["Turned by hand", `${fixed(s.dragTurns, 2)} turns`],
    ["Direction", s.dir === 1 ? "Clockwise" : "Counter-clockwise"],
    ["Hang time", secs(s.hangMs)],
    ["Clicks", String(s.clicks)],
    ["Turns after release", fixed(s.turns, 2)],
    ["Average speed", `${fixed(s.hangMs ? s.turns / (s.hangMs / 1000) : 0, 2)} turns/s`],
    ["Last click gap", lastGapMs(s) ? `${lastGapMs(s)} ms` : "none"],
    ["Pointer events", String(s.pointerEvents)],
    ["Events", String(eventCount(s))],
    ["Ended", s.end === "caught" ? "Caught by hand" : "Came to rest"],
    ...(s.pressure !== undefined ? /** @type {[string, string][]} */ ([["Pressure", fixed(s.pressure, 2)]]) : []),
  ];
}

/** @param {HTMLElement} dl @param {[string, string][]} rows */
function fillList(dl, rows) {
  dl.replaceChildren();
  for (const [k, v] of rows) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k;
    dd.textContent = v;
    dl.append(dt, dd);
  }
}

function renderResult() {
  const s = lastResult?.spin;
  $("result").hidden = !s;
  if (!s) return;
  $("live-speed").textContent = "0.00";
  $("live-clicks").textContent = String(s.clicks);
  $("live-hang").textContent = fixed(s.hangMs / 1000, 1);
  fillList($("result-facts"), spinFacts(s));
  drawTrace(s);
}

/** Speed over time for one spin, with a tick under the line for each click. @param {Spin} s */
function drawTrace(s) {
  const svg = $("trace");
  const W = 300, H = 90, L = 28, B = 18;
  const peak = Math.max(1, ...s.trace) / 100;
  const total = Math.max(s.hangMs, 1);
  const x = (ms) => L + (ms / total) * (W - L - 4);
  const y = (v) => 4 + (1 - v / peak) * (H - B - 8);
  const pts = s.trace.map((v, i) => `${x(i * 100).toFixed(1)},${y(v / 100).toFixed(1)}`);
  pts.push(`${x(total).toFixed(1)},${y(0).toFixed(1)}`);
  const ticks = s.clickAt.length > 400 ? s.clickAt.filter((_, i) => i % Math.ceil(s.clickAt.length / 400) === 0) : s.clickAt;
  svg.innerHTML =
    `<line class="axis" x1="${L}" y1="${H - B}" x2="${W - 4}" y2="${H - B}"/>` +
    ticks.map((c) => `<line class="click" x1="${x(c).toFixed(1)}" y1="${H - B + 3}" x2="${x(c).toFixed(1)}" y2="${H - B + 9}"/>`).join("") +
    `<polyline class="line" points="${pts.join(" ")}"/>` +
    `<text x="${L - 4}" y="12" text-anchor="end">${fixed(peak, 1)}</text><text x="${L - 4}" y="${H - B}" text-anchor="end">0</text>` +
    `<text x="${W - 4}" y="${H - 1}" text-anchor="end">${secs(total)}</text>`;
  svg.setAttribute("aria-label", `Speed over ${secs(total)}, from ${fixed(peak, 1)} turns per second to rest, with ${s.clicks} clicks`);
}

function renderTotals() {
  const t = summarize(spins);
  $("totals").hidden = spins.length === 0;
  $("totals-empty").hidden = spins.length > 0;
  fillList($("totals-list"), [
    ["Spins", String(t.spins)],
    ["Clicks", t.clicks.toLocaleString()],
    ["Turns", fixed(t.turns, 1)],
    ["Hang time", secs(t.hangMs)],
    ["Average hang", secs(t.averageHangMs)],
    ["Longest hang", secs(t.longestHangMs)],
    ["Fastest launch", `${fixed(t.fastestLaunch, 2)} turns/s`],
    ["Hardest push", `${Math.round(t.hardestPush)} turns/s²`],
    ["Most clicks", String(t.mostClicks)],
    ["Most turns", fixed(t.mostTurns, 1)],
    ["Clockwise", String(t.clockwise)],
    ["Counter-clockwise", String(t.counter)],
    ["Caught early", String(t.caught)],
    ["Events", t.events.toLocaleString()],
  ]);
}

function renderHistory() {
  $("history-empty").hidden = spins.length > 0;
  const table = $("history");
  table.hidden = spins.length === 0;
  const body = table.querySelector("tbody");
  if (!body) return;
  body.replaceChildren();
  const shown = [...spins].sort((a, b) => b.t - a.t).slice(0, SHOWN);
  for (const s of shown) {
    const tr = document.createElement("tr");
    const cells = [new Date(s.t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
      fixed(s.launch, 2), String(s.clicks), fixed(s.turns, 1), secs(s.hangMs), String(eventCount(s))];
    cells.forEach((c, i) => {
      const td = document.createElement(i === 0 ? "th" : "td");
      if (i === 0) td.scope = "row";
      td.textContent = c;
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }
  $("history-count").textContent = spins.length > SHOWN ? `Showing the latest ${SHOWN} of ${spins.length}.` : "";
}

// ---- backup ----

function renderBackup() {
  const now = Date.now();
  const last = read("lastBackupAt");
  $("last-backup").textContent = `Last backup: ${backupLastText(last, now)}`;
  $("banner").hidden = !backupDue({ hasData: spins.length > 0, lastBackupAt: last, remindAfter: read("remindAfter"), now });
  /** @type {HTMLInputElement} */ ($("device-label")).value = device.label;
  $("device-code").textContent = device.id.slice(0, 6);
  /** @type {HTMLButtonElement} */ ($("sound")).textContent = soundOn ? "Sound on" : "Sound off";
  const h = /** @type {HTMLButtonElement} */ ($("haptics"));
  h.hidden = !canVibrate;
  h.textContent = hapticsOn ? "Haptics on" : "Haptics off";
}

/** @param {string} msg */
function say(msg) { $("backup-status").textContent = msg; }

async function exportBackup() {
  const now = new Date();
  const text = JSON.stringify({
    app: APP, schema: SCHEMA, exportedAt: now.toISOString(), device: deviceInfo(device), settings: { sound: soundOn, haptics: hapticsOn }, spins,
  });
  const result = await saveBackupFile(deviceBackupName(APP, now.toISOString().slice(0, 10), device), text);
  if (result !== "cancelled") {
    write("lastBackupAt", now.toISOString());
    say("Backup saved.");
  }
  renderBackup();
}

/** @type {Spin[] | null} */
let pending = null;

/** @param {File} file */
async function chooseImport(file) {
  try {
    const data = JSON.parse(await file.text());
    const problem = backupProblem(data, APP, SCHEMA, { label: "spinner" });
    if (problem) return say(problem);
    const incoming = (Array.isArray(data.spins) ? data.spins : []).map((r) => cleanSpin(r, cleanDeviceId)).filter((s) => s !== null);
    pending = incoming;
    $("import-text").textContent = `${incoming.length} spins in ${file.name}. You have ${spins.length} on this device.`;
    /** @type {HTMLDialogElement} */ ($("import-dialog")).showModal();
  } catch {
    say("That file could not be read as a backup.");
  }
}

/** @param {boolean} replace */
function finishImport(replace) {
  if (!pending) return;
  if (replace) {
    spins = pending;
    inStore((o) => { o.clear(); for (const s of spins) o.put(s); });
    write("lastBackupAt", new Date().toISOString());
    say(`Replaced this device's spins with ${spins.length} from the file.`);
  } else {
    const m = mergeById(spins, pending);
    spins = m.items;
    inStore((o) => { for (const s of spins) o.put(s); });
    say(`Added ${m.added} spins. ${m.kept} were already here.`);
  }
  pending = null;
  lastResult = spins.length ? { spin: [...spins].sort((a, b) => b.t - a.t)[0], caught: false } : null;
  renderResult(); renderTotals(); renderHistory(); renderBackup();
}

$("export").addEventListener("click", exportBackup);
$("banner-export").addEventListener("click", exportBackup);
$("banner-later").addEventListener("click", () => { write("remindAfter", backupRemindAfter(Date.now())); renderBackup(); });
$("device-label").addEventListener("change", (e) => { saveDeviceLabel(store, PREFIX, device, /** @type {HTMLInputElement} */ (e.target).value); renderBackup(); });
$("import-file").addEventListener("change", (e) => {
  const input = /** @type {HTMLInputElement} */ (e.target);
  if (input.files?.[0]) chooseImport(input.files[0]);
  input.value = "";
});
$("import-merge").addEventListener("click", () => finishImport(false));
$("import-replace").addEventListener("click", () => finishImport(true));
$("import-export-first").addEventListener("click", exportBackup);
$("import-cancel").addEventListener("click", () => { pending = null; });
$("haptics").addEventListener("click", () => { hapticsOn = !hapticsOn; write("haptics", hapticsOn ? "on" : "off"); renderBackup(); if (hapticsOn) buzz(); });
$("sound").addEventListener("click", () => { soundOn = !soundOn; write("sound", soundOn ? "on" : "off"); renderBackup(); });

// ---- start ----

paint();
setStatus("Ready");
renderBackup();
loadSpins().then((saved) => {
  spins = saved;
  lastResult = spins.length ? { spin: [...spins].sort((a, b) => b.t - a.t)[0], caught: false } : null;
  renderResult(); renderTotals(); renderHistory(); renderBackup();
});
