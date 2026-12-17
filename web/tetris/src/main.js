// Boot, the fixed-timestep loop and the screen state machine (title, playing, paused, over).
// The game advances only through step(), 60 times per game second, so rendering speed never changes play.

import { DIFFICULTIES, difficultyById } from "./game/difficulty.js";
import { TICKS_PER_SECOND } from "./game/rules.js";
import { summarize } from "./game/stats.js";
import { createGame, step } from "./game/state.js";
import { createRepeater } from "./input/actions.js";
import { bindButton, buttonName, createGamepad, defaultBindings, describePad, REMAPPABLE, sanitizeBindings } from "./input/gamepad.js";
import { createKeyboard } from "./input/keyboard.js";
import { createHud } from "./ui/hud.js";
import { createEffects } from "./ui/effects.js";
import { drawBoard, readTheme } from "./ui/render.js";
import { buildScorecard, scorecardFilename, scorecardJson, scorecardSections } from "./ui/scorecard.js";
import { ago, backupDue, backupFileName, buildBackup, mergeScores, parseBackup } from "./ui/backup.js";
import { DEVICE_LABEL_MAX, deviceInfo, deviceSlug, loadDevice, saveDeviceLabel } from "./ui/device.js";
import { bestByMode, browserStorage, loadScores, saveScore, withId, writeScores } from "./ui/scores.js";

/** @typedef {import("./game/state.js").Game} Game */
/** @typedef {import("./game/state.js").GameAction} GameAction */
/** @typedef {"title" | "playing" | "paused" | "over"} Screen */
/**
 * One round, kept in memory for stats and replays later: seed + inputLog + ticks reproduces it exactly.
 * @typedef {object} Round
 * @property {number} rulesVersion
 * @property {number} seed
 * @property {string} mode difficulty id
 * @property {number} startedAt epoch ms
 * @property {number} ticks
 * @property {number} score
 * @property {number} lines
 * @property {number} level
 * @property {number} piecesPlaced
 * @property {number} goldSquares
 * @property {number} silverSquares
 * @property {number} holdsUsed
 * @property {number} spinsCW
 * @property {number} spinsCCW
 * @property {number} movesLeft
 * @property {number} movesRight
 * @property {number} softDrops
 * @property {number} hardDrops
 * @property {{ t: number, action: GameAction }[]} inputLog
 */

const TICK_MS = 1000 / TICKS_PER_SECOND;
const MAX_TICKS_PER_FRAME = 5; // after a long stall, catch up a little, never spiral

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const boardCanvas = /** @type {HTMLCanvasElement} */ ($("board"));
const overlay = $("overlay");
const overlayTitle = $("overlay-title");
const overlayText = $("overlay-text");
const overlayCard = $("overlay-card");
const scorecardEl = $("scorecard");

const padStatus = $("pad-status");
const padDebug = $("pad-debug");
const padPanel = /** @type {HTMLDetailsElement} */ ($("pad-panel"));

const BINDINGS_KEY = "tetris-pad-bindings";
const bindingStorage = browserStorage();
/** Saved button remaps; anything unreadable falls back to the defaults. */
function loadBindings() {
  try {
    return sanitizeBindings(JSON.parse(bindingStorage?.getItem(BINDINGS_KEY) ?? "null"));
  } catch {
    return defaultBindings();
  }
}

const keyboard = createKeyboard(window);
const gamepad = createGamepad(window, {
  bindings: loadBindings(),
  onConnect: () => refreshStatus(),
  onDisconnect: () => {
    refreshStatus();
    if (screen === "playing") setScreen("paused", "Controller disconnected.\nReconnect it and press Start, or press Esc to continue with the keyboard.");
  },
});
const repeater = createRepeater();
const hud = createHud(document);
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const effects = createEffects({ reducedMotion: () => motion.matches });
let theme = readTheme();

/** @type {Screen} */
let screen = "title";
/** The difficulty of the round in play, or last chosen: the title menu starts on it. */
let mode = "practice";
/** @type {Game} */
let game = newGame(mode);
/** @type {Round} */
let round = newRound(game, mode);
/** @type {Round[]} */
const rounds = [];
const storage = browserStorage();
/** This device: a random id made on first use and an optional label, kept in this browser only. */
const device = loadDevice(storage, "tetris:");
let bests = bestByMode(loadScores(storage));
/** @type {{ record: import("./ui/scores.js").ScoreRecord, card: import("./ui/scorecard.js").Scorecard, newBest: boolean, saved: boolean } | null} */
let lastResult = null;

/** @param {string} mode difficulty id @returns {Game} */
function newGame(mode) {
  // The seed is made here, outside game/, and recorded; the game itself never touches randomness.
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  return createGame(seed, { garbagePerSecond: difficultyById(mode).garbagePerSecond, timeLimitSeconds: difficultyById(mode).timeLimitSeconds });
}

/** @param {Game} g @param {string} mode @returns {Round} */
function newRound(g, mode) {
  return {
    rulesVersion: g.rulesVersion, seed: g.seed, mode, startedAt: Date.now(), ticks: 0,
    score: 0, lines: 0, level: g.level, piecesPlaced: 0, goldSquares: 0, silverSquares: 0, holdsUsed: 0,
    spinsCW: 0, spinsCCW: 0, movesLeft: 0, movesRight: 0, softDrops: 0, hardDrops: 0,
    inputLog: [],
  };
}

/** @type {string | undefined} */
let note;

/** @typedef {{ label: string, detail?: string, run: () => void }} MenuItem */
const menuEl = $("menu");
let menuIndex = 0;
/** @type {MenuItem[]} */
let menuItems = [];

/** Say what the last export did, on the game-over card. */
let exportNote = "";

/** Offer a text file to the browser as a download. @param {string} filename @param {string} text */
function downloadText(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Copy text to the clipboard, with an old-fashioned fallback. @param {string} text @returns {Promise<boolean>} */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function exportRound() {
  if (!lastResult) return;
  downloadText(scorecardFilename(lastResult.card, deviceSlug(device)), scorecardJson({ ...lastResult.card, device: deviceInfo(device) }));
  exportNote = "Downloaded the round as JSON.";
  renderOverlay();
}

async function copyRound() {
  if (!lastResult) return;
  const ok = await copyText(scorecardJson({ ...lastResult.card, device: deviceInfo(device) }));
  exportNote = ok ? "Copied the round as JSON." : "Could not copy: use Download JSON instead.";
  renderOverlay();
}

// ---- backup (ADR 0005) ----
// tetris:lastBackupAt is set only when the full export completes; tetris:remindAfter hides the reminder until then.
const lsGet = (/** @type {string} */ k) => {
  try {
    return storage?.getItem(`tetris:${k}`) ?? null;
  } catch {
    return null;
  }
};
const lsSet = (/** @type {string} */ k, /** @type {string} */ v) => {
  try {
    storage?.setItem(`tetris:${k}`, v);
  } catch {
    // Storage blocked: the page still works.
  }
};
/** What the last backup action did, shown on the title card. */
let backupNote = "";
let persistAsked = false;

/** Ask the browser to keep this site's storage once there are results; a refusal is ignored. */
function requestPersistence() {
  if (persistAsked) return;
  persistAsked = true;
  try {
    navigator.storage?.persist?.().catch(() => {});
  } catch {
    // Not available.
  }
}

const backupIsDue = () => backupDue({ hasData: loadScores(storage).length > 0, lastBackupAt: lsGet("lastBackupAt"), remindAfter: lsGet("remindAfter"), now: Date.now() });

/** Redraw the title menu and card after a backup action. */
function refreshTitle() {
  menuItems = menuFor(screen);
  renderOverlay();
}

async function exportBackup() {
  const now = Date.now();
  const name = backupFileName(now, device);
  const text = scorecardJson(buildBackup(loadScores(storage), device, now));
  try {
    const file = new File([text], name, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      lsSet("lastBackupAt", new Date().toISOString());
      backupNote = "Shared the backup.";
      return refreshTitle();
    }
  } catch (e) {
    if (/** @type {any} */ (e)?.name === "AbortError") return;
    // Otherwise fall back to a download.
  }
  downloadText(name, text);
  lsSet("lastBackupAt", new Date().toISOString());
  backupNote = `Saved ${name}.`;
  refreshTitle();
}

/** A file picked to import. Results already here are kept as they are; the rest are added. @param {File} file */
async function importBackup(file) {
  const parsed = parseBackup(await file.text());
  if (!parsed.ok) {
    backupNote = parsed.error;
    return refreshTitle();
  }
  const here = loadScores(storage);
  const { scores, added } = mergeScores(here, parsed.scores);
  const skipped = parsed.dropped ? ` ${parsed.dropped} unreadable result${parsed.dropped === 1 ? " was" : "s were"} skipped.` : "";
  if (added === 0) {
    backupNote = `Nothing new in that file: all ${parsed.scores.length} result${parsed.scores.length === 1 ? " is" : "s are"} already here.${skipped}`;
    return refreshTitle();
  }
  if (!confirm(`Add ${added} result${added === 1 ? "" : "s"} from ${file.name} to the ${here.length} saved here? Nothing here is changed or removed.`)) return;
  if (!writeScores(storage, scores)) {
    backupNote = "Could not save: this browser's storage is full or blocked. Nothing was imported.";
    return refreshTitle();
  }
  bests = bestByMode(scores);
  requestPersistence();
  backupNote = `Added ${added} result${added === 1 ? "" : "s"}.${skipped}`;
  refreshTitle();
}

const importInput = document.createElement("input");
importInput.type = "file";
importInput.accept = "application/json,.json";
importInput.hidden = true;
importInput.addEventListener("change", () => {
  const file = importInput.files?.[0];
  importInput.value = "";
  if (file) void importBackup(file);
});
document.body.appendChild(importInput);

function renameDevice() {
  const next = prompt("Name this device, such as Kitchen iPad. It goes in backup files and their names. Leave it empty for none.", device.label);
  if (next === null) return;
  saveDeviceLabel(/** @type {Storage | null} */ (storage), "tetris:", device, next.slice(0, DEVICE_LABEL_MAX * 2));
  backupNote = device.label ? `This device is ${device.label}.` : "This device has no name.";
  refreshTitle();
}

/** @param {import("./ui/scores.js").ScoreRecord} r */
function describeRecord(r) {
  return `${r.score} \u00b7 ${r.grade}${r.natural ? " \u00b7 NATURAL" : ""}`;
}

/** Menu items for the screen being shown. @returns {MenuItem[]} */
function menuFor(/** @type {Screen} */ screenName) {
  if (screenName === "title") {
    const saved = loadScores(storage).length;
    return [
      ...DIFFICULTIES.map((d) => ({
        label: d.grade ? `${d.label} (${d.grade})` : d.label,
        detail: bests[d.id] ? `best ${describeRecord(bests[d.id])}` : "",
        run: () => startRound(d.id),
      })),
      ...(saved > 0
        ? [{ label: "Export backup", detail: `${saved} round${saved === 1 ? "" : "s"} · last backup ${ago(lsGet("lastBackupAt"), Date.now())}`, run: () => void exportBackup() }]
        : []),
      ...(backupIsDue() ? [{ label: "Remind me tomorrow", run: () => { lsSet("remindAfter", new Date(Date.now() + 864e5).toISOString()); refreshTitle(); } }] : []),
      { label: "Import backup", detail: "adds what is missing", run: () => importInput.click() },
      { label: "This device", detail: device.label ? `${device.label} · ${device.id.slice(0, 6)}` : `no name · ${device.id.slice(0, 6)}`, run: renameDevice },
    ];
  }
  if (screenName === "paused") {
    return [
      { label: "Resume", run: () => setScreen("playing") },
      { label: "End game", detail: "locks in your score", run: () => finishRound("ended") },
    ];
  }
  if (screenName === "over") {
    return [
      { label: "Play again", run: () => startRound(mode) },
      { label: "Download JSON", detail: "the whole round", run: exportRound },
      { label: "Copy JSON", run: () => void copyRound() },
      { label: "Menu", run: () => setScreen("title") },
    ];
  }
  return [];
}

/** Draw the menu buttons, with the selected one marked. */
function renderMenu() {
  menuEl.replaceChildren(
    ...menuItems.map((item, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = item.label;
      if (item.detail) {
        const d = document.createElement("span");
        d.textContent = item.detail;
        b.appendChild(d);
      }
      if (i === menuIndex) {
        b.setAttribute("aria-current", "true");
        queueMicrotask(() => b.scrollIntoView({ block: "nearest" })); // keep the selection visible when the card scrolls
      }
      b.addEventListener("click", () => {
        menuIndex = i;
        b.blur(); // so a later Enter or Space is ours alone, not also a click on this button
        item.run();
      });
      return b;
    }),
  );
}

/** The overlay for the current screen. */
function renderOverlay() {
  if (screen === "playing") {
    overlay.hidden = true;
    return;
  }
  const pad = gamepad.pad();
  /** @type {Record<Exclude<Screen, "playing">, [string, string]>} */
  const texts = {
    title: [
      "Tetris",
      "Pick a mode. Up and down choose, A or Enter starts." +
        (pad ? "\nD-pad move, A/B rotate, shoulder hold, up hard drop, Start pause." : "\nPress any button on your controller to connect it.") +
        "\nKeyboard: arrows or WASD move, Z/X rotate, C hold, Space hard drop, Esc pause." +
        "\nHard drop falls at once; slide or turn before it settles, or press again to lock." +
        "\nPractice 3:00 and 5:00 end when the piece in play at the time limit is set." +
        (backupIsDue() ? `\nLast backup: ${ago(lsGet("lastBackupAt"), Date.now())}. Export now.` : "") +
        (backupNote ? `\n${backupNote}` : ""),
    ],
    paused: ["Paused", note ?? "Esc, Start or B resumes. End game locks in your score."],
    over: resultText(),
  };
  const [title, text] = texts[screen];
  overlayTitle.textContent = title;
  overlayText.textContent = text;
  const showCard = screen === "over" && lastResult !== null;
  overlayCard.classList.toggle("wide", showCard);
  renderScorecard(showCard ? lastResult : null);
  overlay.hidden = false;
  renderMenu();
}

/** Fill the scorecard grid from the last round, or empty it. @param {typeof lastResult} result */
function renderScorecard(result) {
  if (!result) {
    scorecardEl.replaceChildren();
    return;
  }
  scorecardEl.replaceChildren(
    ...scorecardSections(result.card).map((section) => {
      const box = document.createElement("section");
      const h = document.createElement("h3");
      h.textContent = section.title;
      const dl = document.createElement("dl");
      for (const [label, value] of section.items) {
        const row = document.createElement("div");
        const dt = document.createElement("dt");
        dt.textContent = label;
        const dd = document.createElement("dd");
        dd.textContent = value;
        row.appendChild(dt);
        row.appendChild(dd);
        dl.appendChild(row);
      }
      box.appendChild(h);
      box.appendChild(dl);
      return box;
    }),
  );
}

/** Title and text for the game-over card. @returns {[string, string]} */
function resultText() {
  const r = lastResult?.record;
  if (!r) return ["Game over", ""];
  const label = difficultyById(r.mode).label;
  const lines = [
    `Lines ${r.score} (${r.lines} raw), level ${r.level}.`,
    `${r.rate} lines/sec` + (r.score > 0 ? `, grade ${r.grade}` : "") + (r.natural ? ", NATURAL!" : "."),
    lastResult?.newBest ? `New best for ${label}!` : bests[r.mode] ? `Best for ${label}: ${describeRecord(bests[r.mode])}` : "",
    lastResult?.saved ? "" : "(Could not save: this browser is blocking storage.)",
    exportNote,
  ];
  return [r.ended === "ended" ? "Game ended" : r.ended === "timeup" ? "Time!" : "Game over", lines.filter(Boolean).join("\n")];
}

const ACTION_LABELS = { rotateCW: "Spin clockwise", rotateCCW: "Spin counter-clockwise", hold: "Hold", hardDrop: "Hard drop", pause: "Pause" };
/** The action waiting for a button press in the remap panel, if any. @type {(typeof REMAPPABLE)[number] | null} */
let listening = null;

/** @param {import("./input/gamepad.js").Bindings} b */
function applyBindings(b) {
  gamepad.setBindings(b);
  try {
    bindingStorage?.setItem(BINDINGS_KEY, JSON.stringify(b));
  } catch {
    // Storage blocked: the remap still works until the page closes.
  }
  renderRemap();
}

function renderRemap() {
  const list = $("remap-list");
  list.replaceChildren();
  const b = gamepad.bindings();
  for (const action of REMAPPABLE) {
    const row = document.createElement("div");
    row.className = "remap-row";
    const label = document.createElement("span");
    label.textContent = ACTION_LABELS[action];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = listening === action ? "Press a button…" : b[action].map(buttonName).join(" / ") || "unbound";
    btn.addEventListener("click", () => {
      if (screen === "playing") setScreen("paused");
      listening = listening === action ? null : action;
      gamepad.resetListen();
      renderRemap();
    });
    row.appendChild(label);
    row.appendChild(btn);
    list.appendChild(row);
  }
}

$("remap-swap").addEventListener("click", () => {
  const b = gamepad.bindings();
  applyBindings({ ...b, rotateCW: b.rotateCCW, rotateCCW: b.rotateCW });
});
$("remap-reset").addEventListener("click", () => applyBindings(defaultBindings()));
renderRemap();

/** Controller line under the board. */
function refreshStatus() {
  const pad = gamepad.pad();
  padStatus.textContent = pad ? `Controller: ${describePad(pad)}` : "Controller: none (press any button to connect)";
  if (screen === "title") renderOverlay();
}

/** @param {Screen} next @param {string} [message] replaces the paused text, e.g. after a disconnect */
function setScreen(next, message) {
  screen = next;
  note = message;
  keyboard.clear();
  repeater.reset();
  menuItems = menuFor(next);
  menuIndex = next === "title" ? Math.max(0, DIFFICULTIES.findIndex((d) => d.id === mode)) : 0;
  renderOverlay();
}

/** @param {string} id difficulty */
function startRound(id) {
  pendingFinish = null;
  mode = id;
  effects.clear();
  game = newGame(mode);
  round = newRound(game, mode);
  lastResult = null;
  exportNote = "";
  setScreen("playing");
}

/**
 * Lock in the round: build the record, save it, and show the result.
 * @param {"topout" | "ended" | "timeup"} how the stack overflowed, the player ended it from the pause menu, or the time limit ran out
 */
function finishRound(how) {
  pendingFinish = null;
  const stats = summarize(game.tick, game.score);
  Object.assign(round, {
    ticks: game.tick, score: game.score, lines: game.lines, level: game.level, piecesPlaced: game.piecesPlaced,
    goldSquares: game.goldSquares, silverSquares: game.silverSquares, holdsUsed: game.holdsUsed,
    spinsCW: game.spinsCW, spinsCCW: game.spinsCCW, movesLeft: game.movesLeft, movesRight: game.movesRight,
    softDrops: game.softDrops, hardDrops: game.hardDrops,
  });
  rounds.push(round);
  const at = Date.now();
  /** @type {import("./ui/scores.js").ScoreRecord} */
  const record = withId({
    at, offset: -new Date(at).getTimezoneOffset(), deviceId: device.id, mode, ended: how, score: game.score, lines: game.lines, level: game.level, ticks: game.tick,
    rate: stats.rate, grade: stats.grade, natural: stats.natural, piecesPlaced: game.piecesPlaced,
    goldSquares: game.goldSquares, silverSquares: game.silverSquares, seed: game.seed, rulesVersion: game.rulesVersion,
    spinsCW: game.spinsCW, spinsCCW: game.spinsCCW, movesLeft: game.movesLeft, movesRight: game.movesRight,
    softDrops: game.softDrops, hardDrops: game.hardDrops, swaps: game.holdsUsed,
  });
  const before = bests[mode];
  const saved = saveScore(storage, record);
  if (saved) requestPersistence();
  bests = bestByMode(saved ? loadScores(storage) : [...Object.values(bests), record]);
  const newBest = game.score > 0 && (!before || bests[mode] === record);
  const card = buildScorecard({
    game, mode, garbagePerSecond: difficultyById(mode).garbagePerSecond, ended: how, startedAt: round.startedAt, inputLog: round.inputLog,
  });
  exportNote = "";
  lastResult = { record, card, newBest, saved };
  setScreen("over");
}

/** Handle menu-style presses: move the selection, activate it, pause, back. @param {string} action */
function onMenuAction(action) {
  if (screen === "playing") {
    if (action === "pause") setScreen("paused");
    return;
  }
  if (action === "up" || action === "down") {
    menuIndex = (menuIndex + (action === "down" ? 1 : -1) + menuItems.length) % menuItems.length;
    renderMenu();
  } else if (action === "confirm") menuItems[menuIndex]?.run();
  else if (screen === "paused" && (action === "pause" || action === "back")) setScreen("playing");
  else if (screen === "over" && action === "back") setScreen("title");
}

/** Set while the final play's animation plays out before the result card. @type {"timeup" | null} */
let pendingFinish = null;

/** Run one game tick from the keyboard state. */
function tick() {
  const pad = gamepad.poll();
  const held = new Set([...keyboard.held(), ...pad.held]);
  /** @type {GameAction[]} */
  const actions = [];
  for (const dir of repeater.update(held)) actions.push(dir);
  for (const a of [...keyboard.takePressed(), ...pad.pressed]) {
    if (a === "pause") {
      onMenuAction("pause");
      return false;
    }
    if (a === "rotateCW" || a === "rotateCCW" || a === "hardDrop" || a === "hold") actions.push(a);
  }
  if (held.has("softDrop")) actions.push("softDrop");

  step(game, actions);
  effects.add(game.events, performance.now());
  for (const action of actions) round.inputLog.push({ t: game.tick, action });
  if (game.over) {
    // At the time limit, let the flourish from the final play finish before the summary appears.
    if (game.timeUp && effects.active(performance.now()).length > 0) pendingFinish = "timeup";
    else finishRound(game.timeUp ? "timeup" : "topout");
    return false;
  }
  return true;
}

/** Raw pad state for comparing against a gamepad tester: id, mapping, pressed buttons and axes. */
function padReadout() {
  const pad = gamepad.pad();
  if (!pad) return "no controller";
  const pressed = Array.from(pad.buttons, (b, i) => (b.pressed ? i : -1)).filter((i) => i >= 0);
  const info = gamepad.info();
  const how = info?.dpadOnStick ? "d-pad is read as the left stick" : info?.hat ? "d-pad is a hat switch" : info?.dpadButtons ? "d-pad is buttons" : "d-pad not pressed yet";
  return [
    `id: ${pad.id}`,
    `mapping: ${pad.mapping || "(none)"}`,
    `buttons down: ${pressed.join(", ") || "-"}`,
    `axes: ${Array.from(pad.axes, (v) => v.toFixed(2)).join(", ")}`,
    `hard drop: d-pad up${pad.mapping === "standard" ? " or Y" : ""} (${how})`,
  ].filter(Boolean).join("\n");
}

let last = performance.now();
let acc = 0;

/** @param {number} now */
function frame(now) {
  const dt = Math.min(now - last, 250);
  last = now;

  if (pendingFinish && screen === "playing") {
    acc = 0;
    if (effects.active(now).length === 0) finishRound(pendingFinish);
  } else if (screen === "playing") {
    acc += dt;
    let n = 0;
    while (acc >= TICK_MS && n < MAX_TICKS_PER_FRAME) {
      acc -= TICK_MS;
      n++;
      if (!tick()) {
        acc = 0;
        break;
      }
    }
    if (n === MAX_TICKS_PER_FRAME) acc = 0;
  } else if (listening) {
    acc = 0;
    keyboard.takePressed();
    const pressed = gamepad.listen();
    if (pressed !== null) {
      const action = listening;
      listening = null;
      applyBindings(bindButton(gamepad.bindings(), action, pressed));
    }
  } else {
    acc = 0;
    for (const a of [...keyboard.takePressed(), ...gamepad.poll().pressed]) onMenuAction(a);
  }

  if (padPanel.open) padDebug.textContent = padReadout();
  drawBoard(boardCanvas, game, theme, effects, now);
  hud.update(game, theme, game.timeLimitTicks > 0 && game.tick >= game.timeLimitTicks ? `${difficultyById(mode).label}: last piece` : difficultyById(mode).label);
  requestAnimationFrame(frame);
}

// Pause when the page is hidden or loses focus, so a game never runs unattended.
const autoPause = () => {
  if (screen === "playing") setScreen("paused");
};
document.addEventListener("visibilitychange", () => document.hidden && autoPause());
window.addEventListener("blur", autoPause);

// Follow light/dark mode changes on the canvas.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  theme = readTheme();
});

setScreen("title");
refreshStatus();
requestAnimationFrame(frame);
