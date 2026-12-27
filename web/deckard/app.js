// Deckard UI: one blank card per day built from your stamp, made the first time the app notices the date has changed. Data stays in this browser (ADR 0005):
// days in IndexedDB, stamp and reminder state in localStorage, all keys prefixed "deckard:".
import {
  cardFileName, cardJson, cardMarkdown, cardText, DEFAULT_SIDES, LOCK_DAYS, UNLOCK_MS, isLocked, isUnlocked, addChoice, canonChoice, hasChoices, setChoices, DEFAULT_STAMP, MAX_SIDES, TYPES, addRoll, addTally, undoLast, rollDie, addDays, addEntry, updateEntry, ago, allItems, backupDue, buildExport, buildStampExport, cloneStamp, editValue, exportName, getValue,
  INTERACTIONS, ORIGINS, TRACK_DAYS, addCheckpoint, addDeal, isFilled, makeCheckpoint, emojiFor, setStar, withEmoji, withDevice, withPlace, withSun, stampGroups, stampHue, stampId, addInputType, dateKey, inputSummary, addAttention, inTrackingWindow, markImported, bumpInteraction, recordView, hasContent, makeDevice, makeLoc, withLoc, localOffset, makeDay, mergeDays, move, normalizeDay, normalizeStamp, parseChoices, parseImport,
  parseStampImport, removeEntry, restamp, completion, MAX_IMAGE_BYTES, imageBytes, makeImage, SEARCH_MAX, searchCards, itemChoices, itemHistory, itemType, linkParts, sectionChoices, sectionHistory, isSectionKey, sectionMarkdown, sectionCsv, sectionJson, itemMarkdown, itemCsv, itemJson, itemFileName, stats, stampExportName, todayKey, uid,
} from "/deckard/logic.js";
import { cardFace, cardName, dealCard, isCard, isRed } from "/deckard/deck.js";
import { MODES, renderView, shiftTag } from "/deckard/views.js";
import { cardHtml, cardSvg } from "/deckard/cardfile.js";
import { clipboardImage, pastedImage, readImage } from "/deckard/image.js";
import { clampMonth, monthLabel, monthOf, monthWeeks, shiftMonth } from "/deckard/calendar.js";
import { dateFacts, dayPart, describeCheckpoint, describeFacts, deviceText, distanceKm, distanceText, locText, noonOf, zoneFacts, zoneText } from "/deckard/sky.js";

const DAY = 86400000;
const LEGACY_STAMP_KEYS = ["deckard:schema", "deckard:template"]; // where the stamp was saved before it got its current name
const KEY = { device: "deckard:deviceName", stamp: "deckard:stamp", last: "deckard:lastBackupAt", remind: "deckard:remindAfter" };

/** @param {() => any} fn @param {any} [dflt] */
const safe = (fn, dflt = null) => { try { return fn(); } catch { return dflt; } };
const lsGet = (/** @type {string} */ k) => safe(() => localStorage.getItem(k));
const lsSet = (/** @type {string} */ k, /** @type {string} */ v) => safe(() => localStorage.setItem(k, v));
/** Save the stamp under its current name, and drop the old key. */
const storeStamp = () => { lsSet(KEY.stamp, JSON.stringify(state.stamp)); LEGACY_STAMP_KEYS.forEach((k) => safe(() => localStorage.removeItem(k))); };
const lsNum = (/** @type {string} */ k) => { const n = Number(lsGet(k)); return n > 0 ? n : null; };

/** The `inputType` of the latest input event, so an edit can tell typing from a paste. */
let lastInputType = "";

const state = {
  stamp: normalizeStamp(safe(() => JSON.parse(lsGet(KEY.stamp) || LEGACY_STAMP_KEYS.map(lsGet).find(Boolean) || "null"))) || cloneStamp(DEFAULT_STAMP),
  /** @type {Map<string, import("./logic.js").Day>} */ days: new Map(),
  /** @type {import("./logic.js").Day | null} */ draft: null,
  /** when the current unlock ends (ms); 0 = locked. Forgotten on reload */ unlockedUntil: 0,
  view: "day",
  /** how the Day tab shows the card: "edit", "card" or "timeline"; chosen again each time a day is opened */ mode: "edit",
  today: todayKey(),
  key: todayKey(),
  dbOk: false,
  /** @type {any} */ pending: null,
  /** @type {any} */ pendingStamp: null,
  message: "",
  lastBackupAt: lsNum(KEY.last),
  remindAfter: lsNum(KEY.remind),
};

/* ---------- storage ---------- */

/** @type {IDBDatabase | null} */
let db = null;
const openDb = () => new Promise((resolve) => {
  try {
    const r = indexedDB.open("deckard", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("days", { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = r.onblocked = () => resolve(null);
  } catch { resolve(null); }
});
/** @param {IDBTransactionMode} mode @param {(s: IDBObjectStore) => IDBRequest | void} fn */
const tx = (mode, fn) => new Promise((resolve) => {
  if (!db) return resolve(null);
  try {
    const t = db.transaction("days", mode);
    const req = fn(t.objectStore("days"));
    t.oncomplete = () => resolve(req ? req.result : true);
    t.onerror = t.onabort = () => resolve(null);
  } catch { resolve(null); }
});

/** @type {Map<string, ReturnType<typeof setTimeout>>} */
const timers = new Map();
/** Save a day soon (typing is debounced). @param {import("./logic.js").Day} day @param {boolean} [now] @param {number} [delay] */
function queueSave(day, now = false, delay = 300) {
  clearTimeout(timers.get(day.id));
  timers.delete(day.id);
  if (now) { tx("readwrite", (s) => s.put(day)); return; }
  timers.set(day.id, setTimeout(() => { timers.delete(day.id); tx("readwrite", (s) => s.put(state.days.get(day.id) || day)); }, delay));
}
function flush() {
  flushAttention();
  for (const id of [...timers.keys()]) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const d = state.days.get(id);
    if (d) tx("readwrite", (s) => s.put(d));
  }
}

const hasData = () => [...state.days.values()].some(hasContent);
let persistAsked = false;
function askPersist() {
  if (persistAsked || !hasData()) return;
  persistAsked = true;
  safe(() => navigator.storage.persist().catch(() => {}));
}

/* ---------- days ---------- */

const offsetNow = () => localOffset(Date.now());
/** The day on screen: stored, or a blank draft that is stored on first change. */
function currentDay() {
  const have = state.days.get(state.key);
  if (have) return have;
  if (!state.draft || state.draft.id !== state.key) state.draft = makeDay(state.key, state.stamp, Date.now(), offsetNow());
  return state.draft;
}
/** @param {import("./logic.js").Day} day @param {boolean} [now] */
function commit(day, now = false) {
  state.days.set(day.id, day);
  if (state.draft?.id === day.id) state.draft = null;
  queueSave(day, now);
  askPersist();
  updateStats();
}

/** Old cards are read-only until unlocked (one unlock covers every old card for UNLOCK_MS, or until reload). */
const locked = () => isLocked(state.key, state.today) && !isUnlocked(state.unlockedUntil, Date.now());
/** Today and yesterday open to edit; older days open to the card. @param {string} key */
const startMode = (key) => (key === state.today || key === addDays(state.today, -1) ? "edit" : "card");
/** The mode on screen: a locked day has no edit mode (unlocking is how to edit it). */
const shownMode = () => (state.mode === "edit" && locked() ? "card" : state.mode);

/* ---------- interaction counts and first-edit location ---------- */

let ready = false;
/**
 * Change the metadata of the card on screen. Views and interaction counts are card metadata, not edits: they count on locked and
 * old cards too and leave updatedAt alone. Today's card is stored; a past card with no record is held in memory until its first
 * edit, so counting never creates a card.
 * @param {(day: import("./logic.js").Day) => import("./logic.js").Day} change
 */
function touchMeta(change) {
  if (!ready || state.view !== "day") return;
  const day = change(currentDay());
  if (state.days.has(day.id)) { state.days.set(day.id, day); queueSave(day, false, 2000); } else state.draft = day;
  updateLogPanel();
}
/** @param {keyof typeof INTERACTIONS} kind */
const bump = (kind) => touchMeta((d) => bumpInteraction(d, kind));
const view = () => touchMeta((d) => recordView(d, Date.now()));

/* ---------- time on card and scroll distance ----------
 * Metadata (never an edit), kept only while the card's own day or the day after is current: that is the main editing period, and after
 * it these numbers stop changing. Typing stats are counted by the logic when an edit is made. */

const IDLE_MS = 120000; // no touch, key or scroll for this long stops the clock
const acc = { key: "", ms: 0, px: 0 }; // not yet written to the card
let lastActive = Date.now();
let lastTick = Date.now();
let lastY = window.scrollY; // where the page was at the last scroll event

const tracking = () => ready && state.view === "day" && !document.hidden && inTrackingWindow(state.key, state.today);

/** @param {number} ms @param {number} px */
function accrue(ms, px) {
  if (acc.key !== state.key) { flushAttention(); acc.key = state.key; }
  acc.ms += ms;
  acc.px += px;
}

/** Write what has built up to the card it was spent on. A card that was never stored is not created for it. */
function flushAttention() {
  const { key, ms, px } = acc;
  if (!ms && !px) return;
  acc.ms = acc.px = 0;
  const day = state.days.get(key) ?? (state.draft?.id === key ? state.draft : null);
  if (!day) return;
  const next = addAttention(day, state.today, ms, px);
  if (state.days.has(key)) { state.days.set(key, next); queueSave(next, false, 2000); } else state.draft = next;
  if (key === state.key) updateLogPanel();
}

/** Scroll to the top without counting the jump as distance. */
function jump() { window.scrollTo(0, 0); lastY = 0; }

/** @param {number} ms */
function duration(ms) {
  const s = Math.round(ms / 1000);
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m` : s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

/** @type {Set<string>} cards we already asked about this session, so a refusal is not retried on every edit */
const located = new Set();
/**
 * Record where the first edit of a card happened (ADR 0005): only from a user edit, never on load, skipped when the browser
 * already says no, in the background with a short timeout, and the browser's own prompt is the opt-in. Nothing leaves the device.
 * @param {string} id the card
 */
async function locate(id) {
  if (located.has(id) || !("geolocation" in navigator)) return;
  located.add(id);
  const perm = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
  if (perm?.state === "denied") return;
  navigator.geolocation.getCurrentPosition((pos) => {
    const loc = makeLoc(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, pos.coords.altitude, pos.coords.speed);
    const day = state.days.get(id);
    if (!loc || !day || day.loc) return;
    const next = withSun(withLoc(day, loc, Date.now())); // with a location, the card's sunrise and sunset can be noted too
    state.days.set(id, next);
    queueSave(next, true);
    updateLogPanel();
  }, () => {}, { timeout: 8000, maximumAge: 60000 });
}

/**
 * The location checkpoint button: note where you are now as a second location on the card on screen, in addition to the first one (which is
 * never replaced). It is a button press, so it asks for a fresh fix, says what happened either way, and keeps nothing if there is no location.
 */
async function checkpoint() {
  const id = state.key;
  const say = (/** @type {string} */ t) => { const el = document.getElementById("cpmsg"); if (el) el.textContent = t; };
  say("Getting your location…"); // first, so the last message is never left standing while this one works
  if (!("geolocation" in navigator)) return say("This browser cannot share a location.");
  const perm = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
  if (perm?.state === "denied") return say("Location is turned off for this site. Allow it in the browser's settings for this site, then try again.");
  navigator.geolocation.getCurrentPosition((pos) => {
    const now = Date.now();
    const cp = makeCheckpoint(now, zoneFacts(now), makeLoc(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, pos.coords.altitude, pos.coords.speed));
    const day = state.days.get(id);
    if (!cp || !day) return say("Could not read a location. Try again.");
    const next = addCheckpoint(day, cp);
    state.days.set(id, next);
    queueSave(next, true);
    updateLogPanel();
    say(`Checkpoint saved: ${zoneText(cp)}${day.loc ? `, ${distanceText(distanceKm(day.loc, cp.loc))} from the first edit` : ""}.`);
  }, (err) => say(err.code === 1 ? "Location was declined. Nothing was saved." : "Could not get a location. Try again with a clearer view of the sky or a better signal."), { timeout: 20000, maximumAge: 0 });
}

/** What this device looks like right now, read from the browser: no prompts, nothing sent anywhere. */
function deviceContext() {
  const is = (/** @type {string} */ q) => safe(() => matchMedia(q).matches, false);
  return {
    name: lsGet(KEY.device) || undefined,
    orientation: is("(orientation: portrait)") ? "portrait" : "landscape",
    app: is("(display-mode: standalone)") || safe(() => /** @type {any} */ (navigator).standalone === true, false),
    scheme: is("(prefers-color-scheme: dark)") ? "dark" : "light",
    lang: safe(() => navigator.language, ""),
    online: safe(() => navigator.onLine, true),
  };
}

/** A user edit: store it, and on a card's first edit look up where it happened. @param {import("./logic.js").Day} day @param {boolean} [now] */
function userEdit(day, now = false) {
  if (locked()) { render(); return; } // an unlock that ran out: show the card locked again (what is saved is kept)
  // The first edit notes the card's time zone and daylight saving status for its date. They come from the device, so no prompt is needed.
  const noted = day.log.length > 0 && !day.meta.place ? withPlace(day, zoneFacts(noonOf(day.id))) : day;
  // And the device it was written on: its nickname (set under Backup), orientation, Home Screen app or browser, light or dark, language, online.
  const withDev = day.log.length === 1 ? withDevice(noted, deviceContext()) : noted;
  // It also gets its emoji, picked at random now and never changed after.
  commit(withDev.log.length > 0 && !withDev.emoji ? withEmoji(withDev, emojiFor(withDev.uuid)) : withDev, now);
  if (day.log.length > 0 && !day.loc) locate(day.id);
}

/** Give every card that has something on it but no emoji one: cards from before emoji existed, and imported ones. Chosen once, saved, never changed. */
function ensureEmoji() {
  for (const d of state.days.values()) {
    if (d.emoji || !(d.log.length > 0 || allItems(d.stamp).some((i) => isFilled(i, d.values[i.id])))) continue;
    const next = withEmoji(d, emojiFor(d.uuid));
    state.days.set(d.id, next);
    queueSave(next, true);
  }
}

/** Star or unstar the card on screen. Allowed on locked cards too: it marks the card, it does not change what is written on it. */
function toggleStar() {
  const d = currentDay();
  commit(setStar(d, !d.starred, Date.now()), true);
  render();
}

function ensureToday() {
  if (!state.days.has(state.today)) commit(makeDay(state.today, state.stamp, Date.now(), offsetNow()), true);
}

/**
 * Notice a new day. There is no timer: this runs only when you come back to the app or press Day or →, so it never moves the page under you.
 * If you were on the last day's card you are taken to the new day's card (made now); anywhere else you stay put. Returns true if the date changed.
 */
function checkNewDay() {
  const t = todayKey();
  if (t === state.today) return false;
  flushAttention();
  if (state.key === state.today) { state.key = t; state.draft = null; state.mode = "edit"; }
  state.today = t;
  ensureToday();
  return true;
}

/** The stamp's id, and which days share it. The elements live here so editing the stamp can refresh them without redrawing the page. */
const stampInfo = { line: h("p", {}), list: h("details", {}) };
function fillStampInfo() {
  const id = stampId(state.stamp);
  const groups = stampGroups([...state.days.values()]);
  const mine = groups.find((g) => g.id === id);
  fill(stampInfo.line, "Stamp id ", sid(id), ` · ${plural(mine?.count ?? 0, "day")} use it. The id changes whenever the stamp changes; days made from the same stamp share an id.`);
  fill(stampInfo.list, h("summary", {}, `Stamps in use (${groups.length})`), h("ul", { class: "log" }, ...groups.map((g) =>
    h("li", {}, sid(g.id), ` ${plural(g.count, "day")}, ${g.first === g.last ? fmtDay(g.last, { month: "short", day: "numeric", year: "numeric" }) : `${fmtDay(g.first, { month: "short", day: "numeric", year: "numeric" })} to ${fmtDay(g.last, { month: "short", day: "numeric", year: "numeric" })}`}`))));
}

function saveStamp() {
  storeStamp();
  const t = state.days.get(state.today);
  if (t) commit(restamp(t, state.stamp, Date.now())); // today's card follows the stamp, and notes its new id
  fillStampInfo();
}

/* ---------- dom helpers ---------- */

/** @param {string} tag @param {Record<string, any>} [props] @param {...any} kids */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k === "value" || k === "checked") /** @type {any} */ (e)[k] = v;
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c);
  return e;
}
/** Replace a node's children, skipping `false`, `null` and `undefined` (replaceChildren would print them as text). @param {Element} parent @param {...any} kids */
const fill = (parent, ...kids) => parent.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const fmtDay = (/** @type {string} */ key, /** @type {Intl.DateTimeFormatOptions} */ o) => new Date(key + "T00:00:00Z").toLocaleDateString([], { timeZone: "UTC", ...o });
const fmtTime = (/** @type {import("./logic.js").Entry} */ e) => new Date(e.at + e.offset * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const label = (/** @type {import("./logic.js").Item} */ i) => i.label || "(untitled)";
/** A stamp id as a small tag showing its first four digits (the full id is in the hover text and the saved data), colored from the id so days with the same stamp look alike. ✓ marks the current stamp. @param {string} id */
const sid = (id) => h("span", { class: "sid", style: `--h:${stampHue(id)}`, title: `stamp ${id}${id === stampId(state.stamp) ? " (the current stamp)" : ""}` }, id.slice(0, 4), id === stampId(state.stamp) && " ✓");

/* ---------- day view ---------- */

const plural = (/** @type {number} */ n, /** @type {string} */ w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const snip = (/** @type {string} */ t) => (t.length > 80 ? t.slice(0, 80) + "…" : t);

/** One line describing a logged edit. @param {import("./logic.js").Edit} e */
function describe(e) {
  if (e.kind === "add" && e.type === "dice") return `rolled ${e.value?.n}`;
  if (e.kind === "add" && e.type === "counter") return "counted one";
  if (e.kind === "remove" && e.type === "counter") return "took back the last count";
  if (e.kind === "add" && e.type === "deal") return isCard(e.value?.card) ? `dealt the ${cardName(e.value.card)} (${cardFace(e.value.card)})` : "dealt a card";
  if (e.kind === "update") return `changed “${snip(e.prev?.text || "")}” to “${snip(e.value?.text || "")}”`;
  if (e.kind === "add") return `added “${snip(e.value?.text || "")}”`;
  if (e.kind === "remove") return `removed “${snip(e.prev?.text || "")}”`;
  if (e.type === "image") return e.value ? `set an image (${Math.round(e.value.bytes / 1024)} KB, ${e.value.w} × ${e.value.h})` : "removed the image";
  if (e.type === "checkbox") return e.value ? "checked" : "unchecked";
  if (e.type === "multi" || e.type === "tags") return e.value?.length ? `now: ${snip(e.value.join(", "))}` : "cleared";
  if (e.type === "single" || e.type === "pick") return e.value ? `chose “${snip(e.value)}”` : "cleared";
  return e.value ? `${[...(e.prev || "")].length} → ${plural([...e.value].length, "character")}: “${snip(e.value)}”` : "cleared";
}

/** The header line: the card's activity, with each count shown once it is above zero (edits always). @param {import("./logic.js").Day} day @param {ReturnType<typeof stats>} s */
function headline(day, s) {
  const { taps, scrolls } = day.meta.interactions;
  return [
    plural(s.edits, "edit"),
    day.meta.views > 0 && plural(day.meta.views, "view"),
    taps > 0 && plural(taps, "tap"),
    scrolls > 0 && plural(scrolls, "scroll"),
    day.meta.timeMs && duration(day.meta.timeMs),
  ].filter(Boolean).join(" · ");
}

/** Refresh the card's numbers and edit log without redrawing the items. */
function updateStats() {
  const day = currentDay();
  const el = document.getElementById("stats");
  if (el) {
    const s = stats(day);
    el.textContent = headline(day, s);
  }
  // A card's emoji is chosen at its first edit; show it in the header at once, without redrawing the page (that would take the cursor away).
  const meta = document.querySelector(".meta");
  if (meta && day.emoji && !meta.querySelector(".emo")) meta.prepend(h("span", { class: "emo", title: "This card's emoji, chosen at its first edit" }, day.emoji), " ");
  updateLogPanel();
}

/** The card's metadata as list items, headings in alphabetical order with the id last. @param {import("./logic.js").Day} day */
function metaItems(day) {
  const activity = Object.entries(INTERACTIONS).filter(([k]) => day.meta.interactions[k]).map(([k, name]) => `${day.meta.interactions[k].toLocaleString()} ${name}`);
  const ty = day.meta.typing;
  const attention = [
    day.meta.timeMs && `${duration(day.meta.timeMs)} on card`,
    day.meta.scrollPx && `scrolled ${day.meta.scrollPx.toLocaleString()} px`,
    ty && `typed ${ty.added.toLocaleString()}, deleted ${ty.deleted.toLocaleString()}${ty.ms >= 1000 ? `, ${duration(ty.ms)} typing (about ${Math.round(ty.added / (ty.ms / 60000))} chars/min)` : ""}`,
  ].filter(Boolean);
  const first = day.log[0];
  const facts = dateFacts(day.id, day.loc, day.meta.place);
  let dateLine = describeFacts(facts, first?.offset ?? day.offset);
  if (facts.sun && first && dateKey(first.at, first.offset) === day.id) dateLine += ` · first edit ${dayPart(facts.sun, first.at)}`;
  const where = day.loc ? `First edit at ${locText(day.loc)}` : "No location recorded";
  return [
    h("li", {}, h("b", {}, "Activity: "), activity.length ? activity.join(" · ") : "none yet"),
    h("li", {}, h("b", {}, "Attention: "), `${attention.length ? attention.join(" · ") : "none yet"} (${inTrackingWindow(day.id, state.today) ? `tracked until the end of ${fmtDay(addDays(day.id, TRACK_DAYS), { month: "short", day: "numeric" })}` : "tracking closed"})`),
    h("li", {}, h("b", {}, "Card: "), `${day.meta.origin ? ORIGINS[day.meta.origin] : "not edited yet"}${day.meta.imports?.length ? ` · imported ${plural(day.meta.imports.length, "time")}` : ""} · created ${new Date(day.createdAt + day.offset * 60000).toLocaleString([], { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} · viewed ${plural(day.meta.views, "time")}${day.meta.lastViewedAt ? `, last ${new Date(day.meta.lastViewedAt + day.offset * 60000).toLocaleString([], { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })}` : ""}`),
    h("li", {}, h("b", {}, "Date: "), dateLine),
    day.meta.device && h("li", {}, h("b", {}, "Device: "), deviceText(day.meta.device)),
    day.meta.imports?.length && h("li", {}, h("b", {}, "Imports: "), day.meta.imports.map((l) => `${new Date(l.at + day.offset * 60000).toLocaleString([], { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} (${l.via} file${l.source ? `, ${ORIGINS[l.source]}` : ""})`).join(" → ")),
    h("li", {}, h("b", {}, "Input: "), inputSummary(day.meta.inputTypes).join(" · ") || "none yet"),
    h("li", {}, h("b", {}, "Location: "), where),
    day.meta.stampId && h("li", {}, h("b", {}, "Stamp: "), sid(day.meta.stampId), day.meta.stampId === stampId(state.stamp) ? " the current stamp" : " an earlier stamp", ` · ${plural(stampGroups([...state.days.values()]).find((g) => g.id === day.meta.stampId)?.count ?? 1, "day")} use it`),
    h("li", {}, h("b", {}, "Id: "), day.uuid),
  ];
}

/** Refresh the metadata, which is always on the page, and the edit log inside the expander, which is built only while it is open. */
function updateLogPanel() {
  const day = currentDay();
  const meta = document.getElementById("meta");
  const head = document.getElementById("stats");
  if (head) head.textContent = headline(day, stats(day)); // views, taps, scrolls and time grow between edits
  if (meta) fill(meta, ...metaItems(day));
  const req = document.getElementById("req");
  if (req) fill(req, requiredLine(day)); // the required count follows what is typed
  const log = document.getElementById("log");
  if (!log || !log.parentElement?.hasAttribute("open")) return;
  const clockOf = (/** @type {number} */ at, /** @type {number} */ offset) => new Date(at + offset * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "UTC" }) + " ";
  // Edits and location checkpoints in one list, newest first, so a checkpoint sits where it happened among the edits around it.
  const rows = [
    ...day.log.map((e) => ({ at: e.at, li: h("li", {}, h("time", { class: "muted" }, clockOf(e.at, e.offset)), h("b", {}, (e.label || "(untitled)") + ": "), describe(e)) })),
    ...(day.meta.checkpoints ?? []).map((c) => ({ at: c.at, li: h("li", {}, h("time", { class: "muted" }, clockOf(c.at, c.offset)), h("b", {}, "📍 Checkpoint: "), describeCheckpoint(c, day.loc)) })),
  ].sort((x, y) => y.at - x.at);
  const shown = rows.slice(0, 200);
  fill(log,
    ...shown.map((r) => r.li),
    rows.length > shown.length && h("li", { class: "muted" }, `Showing the latest ${shown.length} of ${rows.length} entries.`),
    !shown.length && h("li", { class: "muted" }, "No edits yet."));
}

/**
 * Option helpers for an item whose options grow from the card. `options` is the list to show on the card on screen: its own list plus
 * anything chosen, so a chosen option never disappears. `reshape` changes the list going forward: on the stamp (for new days), on today's
 * card, and on the card on screen. Other earlier cards keep their own lists.
 * @param {import("./logic.js").Item} item
 */
function optionList(item) {
  /** @param {string[]} chosen */
  const options = (chosen) => {
    const mine = allItems(currentDay().stamp).find((i) => i.id === item.id);
    return [...new Set([...(mine?.choices || item.choices || []), ...chosen])];
  };
  /** @param {(c: string[]) => string[]} change */
  const reshape = (change) => {
    const now = Date.now();
    const inStamp = allItems(state.stamp).find((i) => i.id === item.id);
    if (inStamp) { inStamp.choices = change(inStamp.choices || []); storeStamp(); }
    const today = state.days.get(state.today);
    const onToday = today && today.id !== state.key ? allItems(today.stamp).find((i) => i.id === item.id) : undefined;
    if (today && onToday) commit(setChoices(today, item.id, change(onToday.choices || []), now), true);
    const mine = allItems(currentDay().stamp).find((i) => i.id === item.id);
    return setChoices(currentDay(), item.id, change(mine?.choices || []), now);
  };
  return { options, reshape };
}

/**
 * Multi select as a dropdown to pick from, with a pill for each option chosen (tap a pill to take it off). The dropdown lists only what is not
 * chosen yet, so pills show up only once chosen. For the one whose options grow ("tags"): + opens the box to add an option (it joins the
 * stamp and the cards as in optionList, and is chosen; the box stays open for the next one), and ⋯ shows the unchosen options as remove
 * buttons. Removing an option never changes a card where it was chosen. The fixed "multi" has no + or ⋯.
 * @param {import("./logic.js").Item} item
 */
function renderMulti(item) {
  const grow = item.type === "tags";
  const box = h("div", { class: "item", role: "group", "aria-label": label(item) });
  let adding = false;
  let editing = false;
  const { options, reshape } = optionList(item);
  const picked = () => getValue(currentDay(), item);
  /** @param {string[]} value */
  const set = (value) => { userEdit(editValue(currentDay(), item, value, Date.now(), offsetNow()), true); draw(); };
  const draw = () => {
    const id = "m-" + item.id;
    const list = options(picked());
    const left = list.filter((c) => !picked().includes(c));
    const sel = h("select", { id, style: "flex:1;min-width:0", disabled: !left.length },
      h("option", { value: "" }, left.length ? "Add…" : list.length ? "All added" : "No options"), ...left.map((c) => h("option", { value: c }, c)));
    sel.addEventListener("change", () => { if (sel.value) set([...picked(), sel.value]); });
    const input = h("input", { type: "text", placeholder: "New option", "aria-label": "New option for " + label(item) });
    const add = () => {
      if (!input.value.trim()) return;
      const text = input.value;
      const day = reshape((c) => addChoice(c, text));
      const chosen = canonChoice(options([]), text);
      userEdit(picked().includes(chosen) ? day : editValue(day, item, [...picked(), chosen], Date.now(), offsetNow()), true);
      draw();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    fill(box, h("label", { for: id }, label(item)),
      h("div", { class: "row" }, sel,
        grow && h("button", { class: "ghost small", "aria-label": "Add an option", "aria-pressed": String(adding), onclick: () => { adding = !adding; draw(); } }, "+"),
        grow && left.length > 0 && h("button", { class: "ghost small", "aria-label": "Edit options", "aria-pressed": String(editing), onclick: () => { editing = !editing; draw(); } }, "⋯")),
      adding && h("div", { class: "row", style: "margin-top:.5rem" }, input, h("button", { onclick: add }, "Add")),
      editing && left.length > 0 && h("div", { class: "row", style: "flex-wrap:wrap;margin-top:.5rem" }, ...left.map((c) =>
        h("button", { class: "ghost small", "aria-label": "Remove option " + c, onclick: () => { commit(reshape((l) => l.filter((x) => x !== c)), true); draw(); } }, `✕ ${c}`))),
      picked().length > 0 && h("div", { class: "chips", style: "margin-top:.5rem" }, ...picked().map((c) =>
        h("button", { class: "pill", "aria-label": "Remove " + c, onclick: () => set(picked().filter((x) => x !== c)) }, c, h("span", { "aria-hidden": "true" }, "✕")))));
    if (adding) /** @type {HTMLElement} */ (box.querySelector("input[type=text]")).focus();
  };
  draw();
  return box;
}

/**
 * Single choice and single select as a dropdown, to save room; "—" clears it. For the select whose options grow ("pick"), a + button opens a
 * box to add an option (it joins the stamp and the cards as in optionList, and is chosen), and ⋯ shows the options you can remove: never
 * the chosen one, and removing never changes a card where it was chosen.
 * @param {import("./logic.js").Item} item
 */
function renderSelect(item) {
  const grow = item.type === "pick";
  const box = h("div", { class: "item" });
  let adding = false;
  let editing = false;
  const { options, reshape } = optionList(item);
  const chosen = () => getValue(currentDay(), item);
  /** @param {string} v */
  const choose = (v) => { userEdit(editValue(currentDay(), item, v, Date.now(), offsetNow()), true); draw(); };
  const draw = () => {
    const id = "s-" + item.id;
    const list = options(chosen() ? [chosen()] : []);
    const sel = h("select", { id, style: "flex:1;min-width:0" }, h("option", { value: "" }, "—"), ...list.map((c) => h("option", { value: c }, c)));
    sel.value = chosen();
    sel.addEventListener("change", () => choose(sel.value));
    const input = h("input", { type: "text", placeholder: "New option", "aria-label": "New option for " + label(item) });
    const add = () => {
      if (!input.value.trim()) return;
      const text = input.value;
      const day = reshape((c) => addChoice(c, text));
      const value = canonChoice(options([]), text);
      userEdit(chosen() === value ? day : editValue(day, item, value, Date.now(), offsetNow()), true);
      adding = false;
      draw();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    fill(box, h("label", { for: id }, label(item)),
      h("div", { class: "row" }, sel,
        grow && h("button", { class: "ghost small", "aria-label": "Add an option", "aria-pressed": String(adding), onclick: () => { adding = !adding; draw(); } }, "+"),
        grow && list.length > 0 && h("button", { class: "ghost small", "aria-label": "Edit options", "aria-pressed": String(editing), onclick: () => { editing = !editing; draw(); } }, "⋯")),
      adding && h("div", { class: "row", style: "margin-top:.5rem" }, input, h("button", { onclick: add }, "Add")),
      editing && h("div", { class: "row", style: "flex-wrap:wrap;margin-top:.5rem" }, ...list.filter((c) => c !== chosen()).map((c) =>
        h("button", { class: "ghost small", "aria-label": "Remove option " + c, onclick: () => { commit(reshape((l) => l.filter((x) => x !== c)), true); draw(); } }, `✕ ${c}`))));
    if (adding) /** @type {HTMLElement} */ (box.querySelector("input[type=text]")).focus();
  };
  draw();
  return box;
}

const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmtClock = (/** @type {{ at: number, offset: number }} */ r) => new Date(r.at + r.offset * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "UTC" });

/** A die to tap. Every tap records a roll and its time at once; the tumble is only decoration and a new tap restarts it. @param {import("./logic.js").Item} item */
function renderDice(item) {
  const sides = item.sides || DEFAULT_SIDES;
  const face = h("span", { class: "face", "aria-hidden": "true" });
  const die = h("button", { class: "die", type: "button" }, face);
  const said = h("span", { class: "sr", role: "status" });
  const count = h("span", { class: "muted" });
  const recent = h("div", { class: "rolls" });
  const show = (/** @type {number | null} */ n) => {
    face.replaceChildren();
    face.classList.toggle("pips", sides === 6 && !!n);
    if (n == null) face.textContent = `d${sides}`;
    else if (sides === 6) for (let i = 0; i < 9; i++) face.append(h("i", { class: PIPS[/** @type {1} */ (n)].includes(i) ? "on" : "" }));
    else face.textContent = String(n);
  };
  const rolls = () => getValue(currentDay(), item);
  const draw = () => {
    const all = rolls();
    die.setAttribute("aria-label", `Roll d${sides}${all.length ? `, last roll ${all[all.length - 1].n}` : ""}`);
    count.textContent = `${plural(all.length, "roll")}${all.length ? ` · average ${(all.reduce((a, r) => a + r.n, 0) / all.length).toFixed(1)}` : ""}`;
    recent.replaceChildren(...all.slice(-12).reverse().map((r) => h("span", { class: "roll" }, h("b", {}, String(r.n)), " ", h("time", {}, fmtClock(r)))));
  };
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let tumble;
  die.addEventListener("click", () => {
    const n = rollDie(sides);
    userEdit(addRoll(currentDay(), item, n, Date.now(), offsetNow()), true); // recorded now, whatever the animation does
    draw();
    clearInterval(tumble);
    die.classList.remove("rolling", "landed");
    if (reduced()) { show(n); said.textContent = `Rolled ${n}`; return; }
    void die.offsetWidth; // restart the CSS animation on a quick second tap
    die.classList.add("rolling");
    let ticks = 0;
    tumble = setInterval(() => {
      if (++ticks < 7) return show(rollDie(sides));
      clearInterval(tumble);
      show(n);
      die.classList.replace("rolling", "landed");
      said.textContent = `Rolled ${n}`;
    }, 65);
  });
  const all = rolls();
  show(all.length ? all[all.length - 1].n : null);
  draw();
  return h("div", { class: "item" }, h("div", { class: "label" }, label(item)), h("div", { class: "row dice" }, die, count), said, recent);
}

/**
 * A deck to deal from. Each tap records the next card, one not yet dealt from the deck in play (after all 52, a fresh deck), with its time at
 * once; the slide-in is only decoration and a new tap restarts it. What has been dealt is the only state, so nothing else is stored.
 * @param {import("./logic.js").Item} item
 */
function renderDeal(item) {
  const card = h("button", { class: "deal-card back", type: "button" });
  const said = h("span", { class: "sr", role: "status" });
  const count = h("span", { class: "muted" });
  const recent = h("div", { class: "rolls" });
  const deals = () => getValue(currentDay(), item);
  /** Show a card face, or the back of the deck when there is none. @param {string | null} c */
  const show = (c) => {
    card.classList.toggle("back", !c);
    card.classList.toggle("red", !!c && isRed(c));
    card.replaceChildren(...(c ? [h("span", { class: "r" }, cardFace(c)), h("span", { class: "big" }, cardFace(c).slice(-1))] : []));
  };
  const draw = () => {
    const all = deals();
    card.setAttribute("aria-label", all.length ? `Deal a card. The last was the ${cardName(all[all.length - 1].card)}` : "Deal a card");
    count.textContent = all.length ? plural(all.length, "card") + " dealt" : "a standard 52-card deck";
    recent.replaceChildren(...all.slice(-12).reverse().map((r) => h("span", { class: "roll" }, h("b", { class: isRed(r.card) ? "red" : "" }, cardFace(r.card)), " ", h("time", {}, fmtClock(r)))));
  };
  card.addEventListener("click", () => {
    const dealt = dealCard();
    userEdit(addDeal(currentDay(), item, dealt, Date.now(), offsetNow()), true); // recorded now, whatever the animation does
    draw();
    show(dealt);
    said.textContent = `Dealt the ${cardName(dealt)}.`;
    card.classList.remove("dealing");
    if (reduced()) return;
    void card.offsetWidth; // restart the CSS animation on a quick second tap
    card.classList.add("dealing");
  });
  const all = deals();
  show(all.length ? all[all.length - 1].card : null);
  draw();
  return h("div", { class: "item" }, h("div", { class: "label" }, label(item)), h("div", { class: "row dice" }, card, count), said, recent);
}

/** A counter: each tap counts one, with its time. The minus takes back the latest tap. @param {import("./logic.js").Item} item */
function renderCounter(item) {
  const said = h("span", { class: "sr", role: "status" });
  const box = h("div", { class: "item" });
  const draw = () => {
    const all = getValue(currentDay(), item);
    const last = all.at(-1);
    const count = (/** @type {boolean} */ up) => {
      userEdit(up ? addTally(currentDay(), item, Date.now(), offsetNow()) : undoLast(currentDay(), item, Date.now(), offsetNow()), true);
      said.textContent = `${getValue(currentDay(), item).length} counted`;
      draw();
    };
    box.replaceChildren(h("div", { class: "label" }, label(item)),
      h("div", { class: "row counter" },
        h("button", { class: "ghost", type: "button", "aria-label": "Take back the last count", disabled: !last, onclick: () => count(false) }, "−"),
        h("output", { class: "tally", "aria-label": `${label(item)} count` }, String(all.length)),
        h("button", { type: "button", "aria-label": "Count one more", onclick: () => count(true) }, "+")),
      h("span", { class: "muted" }, last ? `last at ${fmtClock(last)}` : "nothing counted yet"), said);
  };
  draw();
  return box;
}

/**
 * A single line or text area. While you write, and while it is empty, it is the box. Once you leave it with something in it, it shows as plain words with their
 * links live, like a multi entry: a link opens, the words or the pencil bring the box back. Enter closes a single line.
 * @param {import("./logic.js").Item} item @param {"line" | "text"} kind
 */
function textField(item, kind) {
  const id = "t-" + item.id;
  const get = () => getValue(currentDay(), item);
  const wrap = h("div", { class: "item" });
  let editing = false;
  const draw = () => {
    const v = get();
    const copy = copyLabel(item, id, get);
    if (!editing && v.trim()) {
      const edit = () => { editing = true; draw(); };
      wrap.replaceChildren(copy, h("div", { class: "rich field" }, ...linkedText(v, edit, `Edit ${item.label || "text"}`), pencil(`Edit ${item.label || "text"}`, edit)));
      return;
    }
    const box = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (kind === "line" ? h("input", { type: "text", id, value: v, autocomplete: "off" }) : h("textarea", { id, value: v }));
    box.addEventListener("input", () => userEdit(editValue(currentDay(), item, box.value, Date.now(), offsetNow(), lastInputType), false));
    box.addEventListener("blur", () => { editing = false; if (get().trim()) draw(); });
    // Enter on a single line closes it, as leaving the box does. (A text area keeps Enter for a new line. Enter during composing, as for a keyboard that builds characters, is left alone.)
    if (kind === "line") box.addEventListener("keydown", (k) => { if (k.key === "Enter" && !k.isComposing) { k.preventDefault(); box.blur(); } });
    wrap.replaceChildren(copy, box);
    if (editing) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
  };
  draw();
  return wrap;
}

/** @param {import("./logic.js").Item} item */
function renderItem(item) {
  const get = () => getValue(currentDay(), item);
  const set = (/** @type {any} */ v, /** @type {boolean} */ immediate = true) => userEdit(editValue(currentDay(), item, v, Date.now(), offsetNow(), lastInputType), immediate);
  const name = h("div", { class: "label" }, label(item));
  switch (item.type) {
    case "line": return textField(item, "line");
    case "text": return textField(item, "text");
    case "checkbox":
      return h("div", { class: "item" }, h("label", { class: "check" },
        h("input", { type: "checkbox", checked: get(), onchange: (/** @type {any} */ e) => set(e.target.checked) }), label(item)));
    case "single": case "pick": return renderSelect(item);
    case "multi": case "tags": return renderMulti(item);
    case "dice": return renderDice(item);
    case "deal": return renderDeal(item);
    case "counter": return renderCounter(item);
    case "image": return renderImage(item);
    case "entries": {
      const box = h("div", { class: "item" });
      /** @type {string | null} the entry being edited */
      let editing = null;
      const draw = () => {
        const input = h("input", { type: "text", placeholder: "Add an entry", "aria-label": "New entry for " + label(item) });
        const add = () => {
          if (!input.value.trim()) return;
          userEdit(addEntry(currentDay(), item, input.value, Date.now(), offsetNow()), true);
          draw();
          /** @type {HTMLElement} */ (box.querySelector("input[type=text]")).focus();
        };
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
        /** The text of an entry: tap it to edit in place. Enter or leaving the box saves, Escape goes back, and blank text changes nothing. @param {import("./logic.js").Entry} e */
        const text = (e) => {
          if (editing !== e.id) {
            const edit = () => { editing = e.id; draw(); };
            // A link opens; the words around it edit the entry, and so does the pencil (an entry that is all link has no words to tap).
            return h("span", { class: "rich entry-rich" }, ...linkedText(e.text, edit, "Edit entry: " + e.text), pencil("Edit entry: " + e.text, edit));
          }
          const box2 = h("input", { type: "text", class: "entry-edit", value: e.text, "aria-label": "Edit entry" });
          let done = false;
          const finish = (/** @type {boolean} */ save) => {
            if (done) return;
            done = true;
            editing = null;
            if (save) userEdit(updateEntry(currentDay(), item, e.id, box2.value, Date.now(), offsetNow()), true);
            draw();
          };
          box2.addEventListener("keydown", (k) => { if (k.key === "Enter") { k.preventDefault(); finish(true); } else if (k.key === "Escape") finish(false); });
          box2.addEventListener("blur", () => finish(true));
          return box2;
        };
        // The box to type in comes first, so adding an entry never means scrolling past the ones already there; the entries sit below it, newest first.
        box.replaceChildren(name.cloneNode(true),
          h("div", { class: "row" }, input, h("button", { onclick: add }, "Add")),
          h("div", { style: "margin-top:.35rem" }, ...[...get()].sort((/** @type {import("./logic.js").Entry} */ a, /** @type {import("./logic.js").Entry} */ b) => b.at - a.at).map((/** @type {import("./logic.js").Entry} */ e) => h("div", { class: "entry" }, copyTime(e), text(e),
            // Deleting asks first, since the entry cannot be brought back.
            h("button", { class: "ghost small", "aria-label": "Remove entry " + e.text, title: "Remove", onclick: () => {
              if (!confirm(`Remove this entry?\n\n${e.text.length > 80 ? e.text.slice(0, 80) + "…" : e.text}`)) return;
              userEdit(removeEntry(currentDay(), item, e.id, Date.now(), offsetNow()), true); draw();
            } }, "✕")))));
        if (editing) { const el = /** @type {HTMLInputElement} */ (box.querySelector(".entry-edit")); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      };
      draw();
      return box;
    }
    default:
      return h("div", { class: "item" }, h("details", {}, h("summary", {}, label(item)), h("pre", {}, item.text || "")));
  }
}

function backupBanner() {
  const now = Date.now();
  if (!backupDue({ hasData: hasData(), lastBackupAt: state.lastBackupAt, remindAfter: state.remindAfter, now })) return null;
  return h("div", { class: "banner" }, `Last backup: ${ago(state.lastBackupAt, now)}. Export now.`,
    h("div", { class: "row" },
      h("button", { onclick: () => exportBackup() }, "Export"),
      h("button", { class: "ghost", onclick: () => { state.remindAfter = Date.now() + DAY; lsSet(KEY.remind, String(state.remindAfter)); render(); } }, "Remind me tomorrow")));
}

/** The footer of an old card: how to unlock it, or until when it stays unlocked. */
function lockFooter() {
  if (!isLocked(state.key, state.today)) return null;
  if (!locked()) {
    const at = new Date(state.unlockedUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return h("p", { class: "lockbar" }, `🔓 Old cards are unlocked until ${at}, or until you reload.`);
  }
  return h("p", { class: "lockbar" }, `🔒 This card is more than ${LOCK_DAYS} days old, so it is read-only. `,
    h("a", { href: "#", onclick: (/** @type {Event} */ e) => {
      e.preventDefault();
      if (!confirm(`Unlock old cards for editing?\n\nEdits are logged on the card, but this changes records that are more than ${LOCK_DAYS} days old. They lock again after ${UNLOCK_MS / 60000} minutes or when you reload.`)) return;
      state.unlockedUntil = Date.now() + UNLOCK_MS;
      state.mode = "edit"; // unlocking is how a locked card is edited
      render();
    } }, "Unlock to edit"));
}

/** The checkpoint button, at the bottom of today's card. It describes the present moment, so other days do not have it. */
function checkpointRow() {
  if (state.key !== state.today) return null;
  return h("div", { class: "cardexport" },
    h("div", { class: "row" }, h("button", { class: "ghost small", onclick: checkpoint }, "📍 Location checkpoint")),
    h("div", { class: "muted" }, "Press when you land somewhere new. It adds a second location to this card and keeps the first one."),
    h("div", { id: "cpmsg", class: "muted", role: "status" }));
}

/** Copy text to the clipboard; falls back to a hidden textarea where the async API is unavailable. @param {string} text */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const ta = h("textarea", { style: "position:fixed;opacity:0", "aria-hidden": "true" });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  const ok = safe(() => document.execCommand("copy"), false);
  ta.remove();
  return !!ok;
}

/** Export just the card on screen. Partial exports do not count as a backup (ADR 0005), and read-only cards can be exported too. */
function exportRow() {
  const say = (/** @type {string} */ t) => { const el = document.getElementById("cardmsg"); if (el) el.textContent = t; };
  /** @type {[string, string, string, (d: import("./logic.js").Day, now: number) => string][]} */
  const formats = [
    ["JSON", "json", "application/json", cardJson],
    ["Markdown", "md", "text/markdown", (d) => cardMarkdown(d)],
    ["Text", "txt", "text/plain", (d) => cardText(d)],
  ];
  return h("div", { class: "cardexport" },
    h("div", { class: "muted" }, "Export this card"),
    h("div", { class: "row" }, h("span", { class: "muted" }, "Download"),
      ...formats.map(([name, ext, type, make]) => h("button", { class: "ghost small", "aria-label": `Download ${name}`, onclick: () => {
        const d = currentDay();
        const file = new File([make(d, Date.now())], cardFileName(d.id, ext), { type: `${type};charset=utf-8` });
        download(file);
        say(`Exported ${file.name}.`);
      } }, name))),
    h("div", { class: "row" }, h("span", { class: "muted" }, "Copy"),
      ...formats.map(([name, , , make]) => h("button", { class: "ghost small", "aria-label": `Copy ${name}`, onclick: async () =>
        say((await copyText(make(currentDay(), Date.now()))) ? `Copied the card as ${name}.` : `Could not copy; use the ${name} download instead.`) }, name))),
    h("div", { id: "cardmsg", class: "muted", role: "status" }));
}

const PICTURE_WIDTH = 640;
const PICTURE_PAD = 16;
/** Only the page's rules the card uses (the colors, the page basics and the card's own), so a picture file is small. */
function cardCss() {
  const used = /(^|[\s,])(:root|\*|h[1-3]|\.view|\.v-card|\.cd-[\w-]+|\.cs|\.st|\.c|\.e|\.pic(?:-[sf])?)(?![\w-])/;
  const keep = (/** @type {CSSRule} */ r) => (r instanceof CSSMediaRule ? /prefers-color-scheme/.test(r.conditionText) : used.test(/** @type {CSSStyleRule} */ (r).selectorText ?? ""));
  return [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].filter(keep).map((r) => r.cssText)).join("\n");
}
/** The card's picture as a file: a page, an SVG or a PNG. The page's own style sheet goes into it, and the card is measured on screen to size the SVG. @param {import("./logic.js").Day} day @param {string} ext */
async function pictureFile(day, ext) {
  const css = cardCss();
  const name = cardFileName(day.id, ext);
  if (ext === "html") return new File([cardHtml(day, css)], name, { type: "text/html;charset=utf-8" });
  const box = h("div", { style: `position:fixed;left:-9999px;top:0;width:${PICTURE_WIDTH}px;padding:${PICTURE_PAD}px;-webkit-text-size-adjust:100%;text-size-adjust:100%` }, renderView("card", day, h));
  document.body.append(box);
  const height = Math.ceil(box.firstElementChild.getBoundingClientRect().height) + 2 * PICTURE_PAD; // the card itself, plus the margin around it
  box.remove();
  const svg = cardSvg(day, css, PICTURE_WIDTH, height);
  if (ext === "svg") return new File([svg], name, { type: "image/svg+xml;charset=utf-8" });
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const scale = 2;
  const canvas = h("canvas", { width: PICTURE_WIDTH * scale, height: height * scale });
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("no png");
  return new File([blob], name, { type: "image/png" });
}

/** Can this browser share a PNG file (the share sheet on a phone)? Asked with an empty stand-in file, since the real one is made on tap. */
const canSharePicture = () => safe(() => !!navigator.canShare?.({ files: [new File([], "card.png", { type: "image/png" })] }), false);
/** A PNG already made for a share that the browser asked to be tapped again, so the second tap shares it at once. @type {File | null} */
let sharePng = null;
/** Hand the card's PNG to the share sheet. Cancelling the sheet is not an error. @param {import("./logic.js").Day} day @param {(t: string) => void} say */
async function sharePicture(day, say) {
  try {
    const file = sharePng?.name === cardFileName(day.id, "png") ? sharePng : await pictureFile(day, "png");
    sharePng = null;
    await navigator.share({ files: [file], title: `Deckard card ${day.id}` });
    say("Shared the card.");
  } catch (e) {
    const err = /** @type {any} */ (e);
    if (err?.name === "AbortError") return say("");
    if (err?.name === "NotAllowedError") { sharePng = await pictureFile(day, "png").catch(() => null); return say(sharePng ? "Ready: tap Share again." : "Could not share; use a download instead."); }
    say("Could not share; use a download instead.");
  }
}

/** Save the card on screen as a picture, under the Card tab. */
function pictureRow() {
  const say = (/** @type {string} */ t) => { const el = document.getElementById("picmsg"); if (el) el.textContent = t; };
  return h("div", { class: "cardexport" },
    h("div", { class: "row" }, h("span", { class: "muted" }, "Save this card as"),
      ...[["HTML", "html"], ["SVG", "svg"], ["PNG", "png"]].map(([name, ext]) => h("button", { class: "ghost small", "aria-label": `Download ${name} picture`, onclick: async () => {
        const d = currentDay();
        try {
          const file = await pictureFile(d, ext);
          download(file);
          say(`Exported ${file.name}.`);
        } catch {
          say(`Could not make the ${name}; try another format.`);
        }
      } }, name)),
      canSharePicture() && h("button", { class: "ghost small", "aria-label": "Share picture", onclick: () => sharePicture(currentDay(), say) }, "Share…")),
    h("div", { id: "picmsg", class: "muted", role: "status" }));
}

/** "3/5" (done of required) for a card that required something. @param {import("./logic.js").Day} day */
function requiredText(day) {
  const c = completion(day);
  return c.total ? `${c.done}/${c.total}` : "";
}

/** Say something short next to a tapped thing, then take it away. @param {HTMLElement} el @param {string} note */
function flash(el, note) {
  el.querySelector(".copied")?.remove();
  const span = h("span", { class: "copied", role: "status" }, ` ${note}`);
  el.append(span);
  setTimeout(() => span.remove(), 1500);
}
/** Copy text and say whether it worked. @param {HTMLElement} el @param {string} text */
async function copyAndSay(el, text) {
  flash(el, !text.trim() ? "nothing to copy" : (await copyText(text)) ? "copied" : "could not copy");
}
/** Text shown as words with its web links live: a link opens in a new tab, the words call `edit`. The caller adds the pencil. @param {string} text @param {() => void} edit @param {string} aria */
const linkedText = (text, edit, aria) => linkParts(text).map((x) => (x.url ? h("a", { href: x.url, target: "_blank", rel: "noopener noreferrer" }, x.text)
  : h("span", { class: "part", role: "button", tabindex: "0", "aria-label": aria, onclick: edit, onkeydown: (/** @type {any} */ k) => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); edit(); } } }, x.text)));
const pencil = (/** @type {string} */ aria, /** @type {() => void} */ edit) => h("button", { class: "ghost small pencil", "aria-label": aria, title: "Edit", onclick: edit }, "✎");
/** The title of a line or text item: tap it to copy what is written there (it no longer moves the cursor into the box). @param {import("./logic.js").Item} item @param {string} id @param {() => string} get */
const copyLabel = (item, id, get) => h("label", { for: id, class: "copy", title: "Tap to copy", onclick: (/** @type {any} */ e) => { e.preventDefault(); copyAndSay(e.currentTarget, get()); } }, label(item));
/** The time of an entry: tap it to copy the entry's text. A span, not a button, so it still works on a card that is locked. @param {import("./logic.js").Entry} e */
const copyTime = (e) => h("time", { class: "copy", role: "button", tabindex: "0", title: "Tap to copy", "aria-label": `Copy entry: ${e.text}`,
  onclick: (/** @type {any} */ ev) => copyAndSay(ev.currentTarget, e.text),
  onkeydown: (/** @type {any} */ ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); copyAndSay(ev.currentTarget, e.text); } } }, fmtTime(e), shiftTag(h, currentDay().id, e.at, e.offset));

/** An image item: pick or take a photo, or paste a picture. A picture over the limit is refused; the card keeps one picture, and replacing or removing it asks first. @param {import("./logic.js").Item} item */
function renderImage(item) {
  const get = () => getValue(currentDay(), item);
  const box = h("div", { class: "item pic-item", tabindex: "0" });
  const msg = h("div", { class: "muted", role: "status" });
  const say = (/** @type {string} */ t) => { msg.textContent = t; };
  const kb = (/** @type {number} */ n) => `${Math.round(n / 1024)} KB`;
  /** @param {Blob} blob */
  const take = async (blob) => {
    if (locked()) return;
    const read = await readImage(blob);
    if ("error" in read) return say(read.error);
    const v = makeImage(read.data, read.w, read.h, Date.now(), offsetNow());
    if (!v) return say(`That picture cannot be stored (${kb(MAX_IMAGE_BYTES)} at most).`);
    if (get() && !confirm("Replace the current image with this one?")) return say("");
    userEdit(editValue(currentDay(), item, v, Date.now(), offsetNow()), true);
    draw();
    say(`Added ${kb(imageBytes(v.data))}.`);
  };
  const draw = () => {
    const v = get();
    const file = h("input", { type: "file", accept: "image/*", hidden: true, "aria-label": `Choose an image for ${label(item)}`, onchange: (/** @type {any} */ e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) take(f); } });
    fill(box, h("div", { class: "label" }, label(item)), // fill drops the nulls (no picture yet) that replaceChildren would print as "null"
      v && h("img", { class: "pic", src: v.data, width: v.w, height: v.h, alt: label(item) }),
      v && h("div", { class: "muted" }, `${kb(imageBytes(v.data))} · ${v.w} × ${v.h} · added ${fmtTime(v)}`),
      h("div", { class: "row" },
        h("button", { class: "ghost small", onclick: () => file.click() }, v ? "Replace…" : "Choose photo…"),
        navigator.clipboard?.read && h("button", { class: "ghost small", onclick: async () => {
          try { const blob = await clipboardImage(); if (blob) take(blob); else say("There is no image on the clipboard."); } catch { say("Could not read the clipboard. Tap here and paste instead."); }
        } }, "Paste"),
        v && h("button", { class: "ghost small", "aria-label": "Remove image", onclick: () => {
          if (!confirm("Remove this image? It cannot be brought back.")) return;
          userEdit(editValue(currentDay(), item, null, Date.now(), offsetNow()), true);
          draw();
          say("Removed.");
        } }, "✕")),
      file, msg);
  };
  box.addEventListener("paste", (e) => { const f = pastedImage(e.clipboardData); if (f) { e.preventDefault(); take(f); } });
  draw();
  return box;
}

/** What the card's stamp requires that day and how much is done, or nothing when nothing is required. @param {import("./logic.js").Day} day */
function requiredLine(day) {
  const c = completion(day);
  if (!c.total) return null;
  return h("p", { class: c.missing.length ? "muted req-line" : "req-line done" }, c.missing.length ? `Required: ${c.done} of ${c.total} done. Still to do: ${c.missing.map(label).join(", ")}.` : `Required: all ${c.total} done ✓`);
}

/** The tabs across the top of the day: Edit (not for a locked day), Card and Timeline. */
function modeBar() {
  return h("div", { class: "modes", role: "group", "aria-label": "How to show this card" }, MODES.filter(([id]) => id !== "edit" || !locked()).map(([id, name]) =>
    h("button", { type: "button", class: "ghost small", "aria-pressed": String(id === shownMode()), onclick: () => { state.mode = id; render(); } }, name)));
}

function renderDay() {
  const day = currentDay();
  if (shownMode() !== "edit") return [modeBar(), renderView(shownMode(), day, h), shownMode() === "card" && pictureRow(), lockFooter()];
  return [
    modeBar(),
    !state.dbOk && h("div", { class: "banner" }, "Browser storage is blocked, so cards will not be saved after you close this page."),
    backupBanner(),
    h("div", { id: "req" }, requiredLine(day)),
    h("fieldset", { class: "card", disabled: locked() },
      day.stamp.sections.map((s) => h("section", { class: "section" }, s.title && h("h2", {}, s.title), s.items.map(renderItem))),
      !allItems(day.stamp).length && h("p", { class: "muted" }, "This stamp is empty. Add sections and items under Stamp.")),
    h("ul", { id: "meta", class: "log meta" }, ...metaItems(day)),
    h("details", { class: "logbox", ontoggle: updateLogPanel }, h("summary", {}, "Edit log"), h("ul", { id: "log", class: "log" })),
    lockFooter(),
    exportRow(),
    checkpointRow(),
  ];
}

/* ---------- history ---------- */

/** Whether History lists only starred cards. */
let historyStarredOnly = false;
/** The History tab's search words and chosen item, kept while you open a card and come back. */
let historySearch = "";
let historyItem = "";

/** The month the History calendar shows ("YYYY-MM"), or null to start from the month of the card on screen. */
let calendarMonth = null;
const CALENDAR_FIRST_MONTH = "1970-01";

/**
 * A month at a time: every day with its card's emoji (and a star if it is starred), today ringed, the card on screen marked. Tap a day to open
 * its card. « and » move a year, ‹ and › a month; it goes back as far as you like and forward to this month, since there is nothing later.
 */
function renderCalendar(/** @type {Set<string> | null} */ lit = null, note = "Tap a day to open its card. Each card shows its own emoji, and ★ marks starred days.") {
  const last = monthOf(state.today);
  const shown = clampMonth(calendarMonth ?? monthOf(state.key), CALENDAR_FIRST_MONTH, last);
  const go = (/** @type {number} */ months) => { calendarMonth = clampMonth(shiftMonth(shown, months), CALENDAR_FIRST_MONTH, last); render(); };
  const step = (/** @type {string} */ face, /** @type {string} */ name, /** @type {number} */ months, /** @type {boolean} */ off) =>
    h("button", { class: "ghost small", "aria-label": name, disabled: off, onclick: () => go(months) }, face);
  const cell = (/** @type {string | null} */ key) => {
    if (!key) return h("span", { class: "cal-blank" });
    const d = state.days.get(key);
    const on = !!d && (!lit || lit.has(key)); // lit: it has a card and matches the filter, if there is one
    const name = fmtDay(key, { weekday: "long", month: "long", day: "numeric", year: "numeric" }) + (on && d?.starred ? ", starred" : "") + (on && d?.emoji ? `, ${d.emoji}` : "") + (lit && on ? ", matches" : "");
    return h("button", {
      class: `cal-day${key === state.today ? " today" : ""}${key === state.key ? " here" : ""}${on ? " has" : ""}`,
      "aria-label": name, "aria-current": key === state.today ? "date" : null, disabled: key > state.today, onclick: () => openDay(key),
    }, h("span", { class: "n" }, String(Number(key.slice(8)))), on && d?.emoji && h("span", { class: "e" }, d.emoji), on && d?.starred && h("span", { class: "s" }, "★"));
  };
  return h("section", { class: "cal", "aria-label": "Calendar" },
    h("div", { class: "cal-head" },
      step("«", "Previous year", -12, shown <= CALENDAR_FIRST_MONTH), step("‹", "Previous month", -1, shown <= CALENDAR_FIRST_MONTH),
      h("h3", { "aria-live": "polite" }, monthLabel(shown)),
      step("›", "Next month", 1, shown >= last), step("»", "Next year", 12, shown >= last)),
    shown !== last && h("div", { class: "row", style: "justify-content:center" }, h("button", { class: "ghost small", onclick: () => { calendarMonth = last; render(); } }, "Back to this month")),
    h("div", { class: "cal-grid" },
      ...["S", "M", "T", "W", "T", "F", "S"].map((w) => h("span", { class: "cal-dow", "aria-hidden": "true" }, w)),
      ...monthWeeks(shown).flat().map(cell)),
    h("p", { class: "muted cal-note" }, note));
}

/** The History tab: a search box and an item picker above the list of days. Typing or picking changes only the part below them, so the keyboard stays up. */
function renderHistory() {
  const all = [...state.days.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
  const items = itemChoices(all);
  const sections = sectionChoices(all);
  const search = h("input", { type: "search", id: "hsearch", value: historySearch, placeholder: "Search all cards", "aria-label": "Search all cards", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "search",
    oninput: (/** @type {any} */ e) => { historySearch = e.target.value; if (historySearch.trim()) historyItem = ""; syncItemPick(); updateHistoryBody(); } });
  const itemPick = h("select", { id: "hitem", "aria-label": "Review one item or section across all cards", onchange: (/** @type {any} */ e) => { historyItem = e.target.value; if (historyItem) { historySearch = ""; search.value = ""; } updateHistoryBody(); } },
    h("option", { value: "" }, "Review one item"),
    sections.length > 0 && h("optgroup", { label: "Sections" }, sections.map((it) => h("option", { value: it.id, selected: it.id === historyItem }, it.label))),
    h("optgroup", { label: "Items" }, items.map((it) => h("option", { value: it.id, selected: it.id === historyItem }, it.label))));
  return [
    h("h2", {}, "History"),
    h("div", { class: "row hfind" }, search, itemPick),
    h("div", { id: "hbody" }, ...historyBody()),
  ];
}

/** The search box and item picker are modes of one area: matches for the words typed, else one item's days, else the list of days and the calendar. */
/** What a review shows for one item on a day: its picture, then its lines, a multi entry line with its time bold. @param {{ lines: string[], times?: string[], shifts?: string[], img?: { data: string, w: number, h: number } }} r @param {string} alt */
const reviewLines = (r, alt) => [
  r.img && h("img", { class: "pic pic-r", src: r.img.data, width: r.img.w, height: r.img.h, alt, loading: "lazy" }),
  ...r.lines.map((l, i) => h("span", { class: "ln" }, r.times && l.startsWith(r.times[i]) ? [h("time", {}, r.times[i], r.shifts?.[i] && h("sup", { class: "shift" }, r.shifts[i])), l.slice(r.times[i].length)] : l)),
];

/** The row under the search box: the starred-only box (when the plain list is showing) and a Clear link that drops the search, the item and the box. */
function clearRow(/** @type {boolean} */ withStarred) {
  const clear = () => { historySearch = ""; historyItem = ""; historyStarredOnly = false; render(); };
  return h("div", { class: "row hclear" },
    withStarred ? h("label", { class: "check muted", style: "flex:1" }, h("input", { type: "checkbox", checked: historyStarredOnly, onchange: (/** @type {any} */ e) => { historyStarredOnly = e.target.checked; render(); } }), `★ Starred only (${[...state.days.values()].filter((d) => d.starred).length})`) : h("span", { style: "flex:1" }),
    h("button", { type: "button", class: "linkbtn", onclick: clear }, "Clear"));
}

function historyBody() {
  const all = [...state.days.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
  const dayLabel = (/** @type {string} */ id) => `${fmtDay(id, { weekday: "short" })} ${id}`; // "Thu 2026-12-17"
  if (historySearch.trim()) {
    const found = searchCards(all, historySearch);
    const shown = found.slice(0, SEARCH_MAX);
    return [
      clearRow(false),
      h("p", { class: "muted", role: "status" }, shown.length ? `${found.length > SEARCH_MAX ? `The newest ${SEARCH_MAX} cards` : plural(shown.length, "card")} with every word` : "No card has all of those words."),
      h("div", { class: "list" }, shown.map((r) => h("button", { class: "day found", onclick: () => openDay(r.day.id) },
        h("span", {}, h("span", { class: "emo" }, r.day.emoji ?? ""), dayLabel(r.day.id)),
        ...r.hits.map((hit) => h("span", { class: "hit" }, h("b", {}, hit.label), " ", hit.parts.map((p) => (p.hit ? h("mark", {}, p.text) : p.text)))),
        r.more > 0 && h("span", { class: "muted" }, `and ${r.more} more`)))),
    ];
  }
  if (historyItem && isSectionKey(historyItem)) {
    const label = sectionChoices(all).find((c) => c.id === historyItem)?.label ?? "";
    const rows = sectionHistory(all, historyItem, state.today);
    const doneCount = rows.filter((r) => r.items.length).length;
    const save = (/** @type {string} */ ext, /** @type {string} */ type, /** @type {string} */ text) => download(new File([text], itemFileName(label, ext, Date.now(), "section"), { type: `${type};charset=utf-8` }));
    const lit = new Set(rows.filter((r) => r.items.length).map((r) => r.date));
    return [
      clearRow(false),
      h("div", { class: "row" }, h("b", { style: "flex:1" }, `${label}: ${doneCount} of ${plural(rows.length, "day")}`),
        rows.length > 0 && h("button", { class: "ghost small", onclick: () => save("md", "text/markdown", sectionMarkdown(label, rows)) }, "MD"),
        rows.length > 0 && h("button", { class: "ghost small", onclick: () => save("csv", "text/csv", sectionCsv(rows)) }, "CSV"),
        rows.length > 0 && h("button", { class: "ghost small", onclick: () => save("json", "application/json", sectionJson(label, rows)) }, "JSON")),
      !rows.length && h("p", { class: "muted" }, "No card has this section yet."),
      rows.length > 0 && renderCalendar(lit, "Lit days have a value in at least one item of this section. Tap a day to open its card."),
      h("div", { class: "list" }, rows.map((r) => {
        const done = r.items.length > 0;
        // Each item with a value: its label and what is in it; a checkbox is just its box and label.
        const kids = [h("span", {}, done ? "✓ " : "", dayLabel(r.date)),
          ...r.items.map((x) => (x.type === "checkbox" ? h("span", { class: "hit" }, h("span", { class: "tick" }, "☑ "), x.label)
            : h("span", { class: "hit sec" }, h("b", {}, x.label), ...reviewLines(x, x.label))))];
        return r.card ? h("button", { class: `day found${done ? "" : " missed"}`, onclick: () => openDay(r.date) }, ...kids)
          : h("div", { class: "day found missed" }, ...kids);
      })),
    ];
  }
  if (historyItem) {
    const label = itemChoices(all).find((c) => c.id === historyItem)?.label ?? "";
    const rows = itemHistory(all, historyItem, state.today);
    const doneCount = rows.filter((r) => r.lines.length).length;
    const box = itemType(all, historyItem) === "checkbox";
    const save = (/** @type {string} */ ext, /** @type {string} */ type, /** @type {string} */ text) => download(new File([text], itemFileName(label, ext, Date.now()), { type: `${type};charset=utf-8` }));
    const lit = new Set(rows.filter((r) => r.lines.length).map((r) => r.date));
    return [
      clearRow(false),
      h("div", { class: "row" }, h("b", { style: "flex:1" }, `${label}: ${doneCount} of ${plural(rows.length, "day")}`),
        rows.length > 0 && h("button", { class: "ghost small", onclick: () => save("md", "text/markdown", itemMarkdown(label, rows)) }, "MD"),
        rows.length > 0 && h("button", { class: "ghost small", onclick: () => save("csv", "text/csv", itemCsv(label, rows)) }, "CSV"),
        rows.length > 0 && h("button", { class: "ghost small", onclick: () => save("json", "application/json", itemJson(label, rows)) }, "JSON")),
      !rows.length && h("p", { class: "muted" }, "No card has this item yet."),
      rows.length > 0 && renderCalendar(lit, "Lit days have a value in this item. Tap a day to open its card."),
      h("div", { class: "list" }, rows.map((r) => {
        const done = r.lines.length > 0;
        // A checkbox item is shown as a box, lit up when ticked, with no "Yes" beside it; anything else has a check and its text.
        const kids = [h("span", {}, box ? h("span", { class: done ? "tick" : "" }, done ? "☑ " : "☐ ") : done ? "✓ " : "", dayLabel(r.date)), done && !box && h("span", { class: "hit" }, ...reviewLines(r, label))];
        return r.card ? h("button", { class: `day found${r.lines.length ? "" : " missed"}`, onclick: () => openDay(r.date) }, ...kids)
          : h("div", { class: "day found missed" }, ...kids); // no card that day: shown dark, nothing to open
      })),
    ];
  }
  const days = historyStarredOnly ? all.filter((d) => d.starred) : all;
  return [
    clearRow(true),
    renderCalendar(historyStarredOnly ? new Set(days.map((d) => d.id)) : null, historyStarredOnly ? "Lit days are starred. Tap a day to open its card." : undefined),
    h("div", { class: "list" }, days.map((d) => {
      const s = stats(d);
      // Two lines: the date with its stamp chip, then how much is on the card (characters, edits, time on it, required items done).
      const numbers = [d.starred && "★", `${s.richness.toLocaleString()} chars`, plural(s.edits, "edit"), d.meta.timeMs > 0 && duration(d.meta.timeMs), requiredText(d)].filter(Boolean).join(" · ");
      return h("button", { class: "day stack", onclick: () => openDay(d.id) },
        h("span", { class: "l1" }, h("span", {}, h("span", { class: "emo" }, d.emoji ?? ""), dayLabel(d.id)), d.meta.stampId && sid(d.meta.stampId)),
        h("span", { class: "muted" }, numbers));
    })),
    !days.length && h("p", { class: "muted" }, historyStarredOnly ? "No starred cards yet." : "No cards yet."),
  ];
}
const updateHistoryBody = () => { const el = document.getElementById("hbody"); if (el) fill(el, ...historyBody()); };
/** Keep the item picker in step when typing a search clears it. */
const syncItemPick = () => { const el = /** @type {HTMLSelectElement | null} */ (document.getElementById("hitem")); if (el) el.value = historyItem; };

/** @param {string} key */
function openDay(key) { flushAttention(); state.key = key; state.draft = null; state.view = "day"; state.mode = startMode(key); render(); jump(); view(); }

/* ---------- stamp editor ---------- */

function renderStamp() {
  fillStampInfo();
  const t = state.stamp;
  const change = (/** @type {boolean} */ redraw = true) => { saveStamp(); if (redraw) render(); };
  return [
    h("h2", {}, "Stamp"),
    stampInfo.line,
    stampInfo.list,
    h("p", { class: "muted" }, "Every day card is stamped out from this layout. Changes apply to today and every new day. Earlier days keep the layout they were stamped with, and nothing you already wrote is deleted."),
    t.sections.map((s, si) => h("section", { class: "section" },
      h("div", { class: "row" },
        h("input", { type: "text", value: s.title, "aria-label": "Section title", placeholder: "Section title", oninput: (/** @type {any} */ e) => { s.title = e.target.value; change(false); } }),
        h("button", { class: "ghost small", "aria-label": "Move section up", disabled: si === 0, onclick: () => { t.sections = move(t.sections, si, -1); change(); } }, "↑"),
        h("button", { class: "ghost small", "aria-label": "Move section down", disabled: si === t.sections.length - 1, onclick: () => { t.sections = move(t.sections, si, 1); change(); } }, "↓"),
        h("button", { class: "ghost small", "aria-label": "Delete section", onclick: () => { if (!s.items.length || confirm(`Delete "${s.title}" and its ${s.items.length} items from the stamp?`)) { t.sections.splice(si, 1); change(); } } }, "✕")),
      s.items.map((it, ii) => h("div", { class: "edit-item" },
        h("div", { class: "row" },
          h("input", { type: "text", value: it.label, "aria-label": "Item label", placeholder: "Item label", oninput: (/** @type {any} */ e) => { it.label = e.target.value; change(false); } }),
          h("select", { "aria-label": "Item type", onchange: (/** @type {any} */ e) => {
            it.type = e.target.value;
            if (hasChoices(it.type) && !it.choices) it.choices = [];
            if (it.type === "note" && it.text == null) it.text = "";
            if (it.type === "dice" && !it.sides) it.sides = DEFAULT_SIDES;
            if (it.type === "note") delete it.required; // a reference note has nothing to fill in
            change();
          } }, Object.entries(TYPES).map(([v, n]) => h("option", { value: v, selected: v === it.type }, n)))),
        hasChoices(it.type) && h("textarea", { "aria-label": it.type === "tags" || it.type === "pick" ? "Starting options, one per line" : "Choices, one per line", placeholder: it.type === "tags" || it.type === "pick" ? "Starting options, one per line (you can add more from the card)" : "Choices, one per line", value: (it.choices || []).join("\n"),
          oninput: (/** @type {any} */ e) => { it.choices = parseChoices(e.target.value); change(false); } }),
        it.type === "dice" && h("label", { class: "muted" }, "Sides ", h("input", { type: "number", min: 2, max: MAX_SIDES, step: 1, value: it.sides || DEFAULT_SIDES, style: "width:5rem",
          oninput: (/** @type {any} */ e) => { const n = Math.round(Number(e.target.value)); if (n >= 2 && n <= MAX_SIDES) { it.sides = n; change(false); } } })),
        it.type === "note" && h("textarea", { "aria-label": "Reference text", placeholder: "Reference text shown on every day", value: it.text || "",
          oninput: (/** @type {any} */ e) => { it.text = e.target.value; change(false); } }),
        it.type !== "note" && h("div", { class: "row req", role: "radiogroup", "aria-label": "Required" },
          h("span", { class: "muted" }, "Required:"),
          ...[["", "No", "Not required"], ["daily", "7D", "Required every day"], ["weekdays", "M-F", "Required weekdays, Monday to Friday"]].map(([v, name, full]) => h("label", { class: "check", title: full },
            h("input", { type: "radio", name: "req-" + it.id, "aria-label": full, checked: (it.required ?? "") === v, onchange: () => { if (v) it.required = v; else delete it.required; change(false); } }), name))),
        h("div", { class: "row" },
          h("button", { class: "ghost small", "aria-label": "Move item up", disabled: ii === 0, onclick: () => { s.items = move(s.items, ii, -1); change(); } }, "↑"),
          h("button", { class: "ghost small", "aria-label": "Move item down", disabled: ii === s.items.length - 1, onclick: () => { s.items = move(s.items, ii, 1); change(); } }, "↓"),
          h("button", { class: "ghost small", onclick: () => { s.items.splice(ii, 1); change(); } }, "Remove item")))),
      h("button", { class: "ghost small", style: "margin-top:.75rem", onclick: () => { s.items.push({ id: uid(), type: "line", label: "" }); change(); } }, "+ Add item"))),
    h("div", { class: "row" },
      h("button", { onclick: () => { t.sections.push({ id: uid(), title: "", items: [] }); change(); } }, "+ Add section"),
      h("button", { class: "ghost", onclick: () => { if (confirm("Replace your stamp with the starting one?")) { state.stamp = cloneStamp(DEFAULT_STAMP); change(); } } }, "Reset to starting stamp")),
  ];
}

/* ---------- backup ---------- */

function setLastBackup() { state.lastBackupAt = Date.now(); lsSet(KEY.last, String(state.lastBackupAt)); }
function backupFile() {
  const now = Date.now();
  const json = JSON.stringify(buildExport(state.stamp, mergeDays([...state.days.values()], []), now), null, 2);
  return new File([json], exportName(now), { type: "application/json" });
}
function exportBackup() {
  const file = backupFile();
  download(file);
  setLastBackup();
  state.message = `Exported ${file.name}.`;
  render();
}
async function shareBackup() {
  try { await navigator.share({ files: [backupFile()], title: "Deckard backup" }); setLastBackup(); state.message = "Shared the backup."; } catch { return; }
  render();
}
/** @param {File} file */
async function readImport(file) {
  state.message = "";
  state.pending = null;
  const r = parseImport(await file.text(), state.stamp);
  if (!r.ok) state.message = r.error;
  else state.pending = { ...r, name: file.name };
  render();
}
/** @param {"merge" | "replace"} mode @param {boolean} useStamp take the file's stamp too */
async function applyImport(mode, useStamp) {
  const p = state.pending;
  if (mode === "replace") {
    flush();
    await tx("readwrite", (s) => s.clear());
    state.days = new Map();
    state.draft = null;
  }
  if (useStamp && p.stamp) {
    state.stamp = p.stamp;
    storeStamp();
    const t = state.days.get(state.today);
    if (t) state.days.set(t.id, restamp(t, state.stamp, Date.now()));
  }
  const merged = mergeDays([...state.days.values()], p.days.map((d) => markImported(d, Date.now(), p.via, p.source))); // layer this import onto each card; its own provenance stays
  state.days = new Map(merged.map((d) => [d.id, d]));
  await Promise.all(merged.map((d) => tx("readwrite", (s) => s.put(d))));
  if (mode === "replace") setLastBackup(); // the data now matches a file the user holds
  const tmpl = useStamp && p.stamp ? " and its stamp" : "; your stamp was kept";
  state.message = mode === "replace" ? `Replaced everything with ${p.days.length} days from ${p.name}${tmpl}.` : `Merged ${p.days.length} days from ${p.name}${tmpl}.`;
  state.pending = null;
  ensureEmoji();
  ensureToday();
  askPersist();
  render();
}

/** Download a JSON file. @param {File} file */
function download(file) {
  const a = h("a", { href: URL.createObjectURL(file), download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
}
/** Stamp-only export: a partial export, so it does not count as a backup (ADR 0005). */
function exportStamp() {
  const now = Date.now();
  download(new File([JSON.stringify(buildStampExport(state.stamp, now), null, 2)], stampExportName(now), { type: "application/json" }));
  state.message = "Exported the stamp.";
  render();
}
/** @param {File} file */
async function readStampImport(file) {
  state.message = "";
  state.pendingStamp = null;
  const r = parseStampImport(await file.text());
  if (!r.ok) state.message = r.error;
  else state.pendingStamp = { stamp: r.stamp, name: file.name };
  render();
}
function applyStampImport() {
  const p = state.pendingStamp;
  state.stamp = p.stamp;
  state.pendingStamp = null;
  state.message = `Replaced your stamp with the one from ${p.name}. It applies to today and new days.`;
  saveStamp();
  render();
}

/** A file picker that is also a drop target (ADR 0005). @param {string} id @param {string} text @param {(f: File) => void} onFile */
function fileDrop(id, text, onFile) {
  const box = h("div", { class: "section", tabindex: "0" },
    h("label", { for: id, class: "label" }, text),
    h("input", { type: "file", id, accept: "application/json,.json", onchange: (/** @type {any} */ e) => { if (e.target.files[0]) onFile(e.target.files[0]); } }));
  box.addEventListener("dragover", (e) => e.preventDefault());
  box.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) onFile(f); });
  return box;
}

/** @param {number} n bytes */
const bytes = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

/** Fill the storage health list: is the data being saved, how much room is left, will the browser keep it, can the app run offline. @param {HTMLElement} list */
async function fillHealth(list) {
  /** @type {[string, any, boolean?][]} */
  const rows = [];
  const dataBytes = [...state.days.values()].reduce((n, d) => n + JSON.stringify(d).length, 0) + JSON.stringify(state.stamp).length;
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const persisted = await navigator.storage?.persisted?.().catch(() => undefined);
  const cacheName = (await caches?.keys?.().catch(() => []))?.find((k) => k.startsWith("deckard-"));
  const cached = cacheName ? (await (await caches.open(cacheName)).keys()).filter((k) => !k.url.endsWith("/.ready")).length : 0;
  const pct = est?.quota ? Math.round(((est.usage || 0) / est.quota) * 100) : null;
  rows.push(["Database", state.dbOk ? "IndexedDB is working" : "IndexedDB is blocked, so cards are not being saved", !state.dbOk]);
  rows.push(["Deckard data", `${plural(state.days.size, "card")}, about ${bytes(dataBytes)} with the stamp`]);
  rows.push(["Browser storage", est ? `${bytes(est.usage || 0)} of ${bytes(est.quota || 0)} used by this site (${pct}%), shared with its other pages` : "The browser does not report storage use", pct !== null && pct > 80]);
  rows.push(["Kept safe", persisted === undefined ? "This browser cannot say whether it will keep the data" : persisted ? "Yes: the browser has promised not to clear this data when space runs low" : "No: the browser may clear this data when space runs low", persisted === false]);
  rows.push(["Works offline", navigator.serviceWorker?.controller && cached ? `Yes: ${plural(cached, "file")} cached` : "Not yet: open the app once while online, then reload", !(navigator.serviceWorker?.controller && cached)]);
  rows.push(["App version", document.getElementById("version")?.textContent || "unknown"]);
  const problems = rows.filter((r) => r[2]).length;
  fill(list,
    h("li", { class: problems ? "warn" : "" }, h("b", {}, problems ? `${plural(problems, "thing")} to look at` : "Looks healthy")),
    ...rows.map(([name, value, warn]) => h("li", { class: warn ? "warn" : "" }, h("b", {}, `${name}: `), String(value))),
    persisted === false && navigator.storage?.persist && h("li", {}, h("button", { class: "ghost small", onclick: async () => { await navigator.storage.persist().catch(() => {}); fillHealth(list); } }, "Ask the browser to keep it")));
}

function renderBackup() {
  const p = state.pending;
  const pt = state.pendingStamp;
  const count = (/** @type {import("./logic.js").Stamp} */ t) => `${plural(t.sections.length, "section")}, ${plural(allItems(t).length, "item")}`;
  const canShare = safe(() => navigator.canShare?.({ files: [backupFile()] }), false);
  const last = state.lastBackupAt ? `${new Date(state.lastBackupAt).toLocaleString()} (${ago(state.lastBackupAt, Date.now())})` : "never";
  const useStamp = h("input", { type: "checkbox", id: "use-stamp", checked: true });
  const health = h("ul", { class: "log" }, h("li", { class: "muted" }, "Checking…"));
  fillHealth(health);
  return [
    h("h2", {}, "Data"),
    h("p", { class: "muted" }, "Your cards live only in this browser. Nothing is uploaded; export and import happen on this device."),
    h("p", { class: "muted" }, "Each card also keeps counts of your taps, scrolls and key presses (never what you touched), and the first time you edit a card Deckard asks your browser for your location and stores it, with altitude and speed if your device has them, on that card. It stays on this device and appears only in the backup files you export. If you decline, nothing is recorded."),
    state.message && h("p", { role: "status", class: "banner" }, state.message),
    h("div", { class: "section" },
      h("h3", {}, "Everything"),
      h("p", { class: "muted" }, "All cards with their edit logs, plus your stamp."),
      h("p", {}, `Last backup: ${last}`),
      h("div", { class: "row" }, h("button", { onclick: exportBackup }, "Export backup"), canShare && h("button", { class: "ghost", onclick: shareBackup }, "Share…"))),
    fileDrop("file", "Import a backup (or drop a file here)", readImport),
    p && h("div", { class: "banner" },
      h("p", {}, `${p.name}: ${plural(p.days.length, "day")}${p.days.some((d) => d.meta.origin === "notion") ? ` (${p.days.filter((d) => d.meta.origin === "notion").length} from Notion)` : ""}${p.stamp ? `, stamp with ${count(p.stamp)}` : ", no stamp"}${p.dropped ? ` (${p.dropped} unreadable ones skipped)` : ""}.`),
      p.stamp && h("label", { class: "check", for: "use-stamp" }, useStamp, "Also use the stamp from this file"),
      h("p", { class: "muted" }, `Merge adds new days and keeps the later edit of any day on both sides. Replace deletes the ${plural(state.days.size, "day")} on this device first, and your stamp too if the box is ticked.`),
      h("div", { class: "row" },
        h("button", { onclick: () => applyImport("merge", useStamp.checked) }, "Merge"),
        h("button", { class: "ghost", onclick: () => { if (confirm(`Replace ${plural(state.days.size, "day")} on this device with the file's ${p.days.length}?`)) applyImport("replace", useStamp.checked); } }, "Replace"),
        h("button", { class: "ghost", onclick: exportBackup }, "Export current first"),
        h("button", { class: "ghost", onclick: () => { state.pending = null; render(); } }, "Cancel"))),
    h("div", { class: "section" },
      h("h3", {}, "This device"),
      h("p", { class: "muted" }, "An optional nickname, such as iPhone or iPad. A card notes it, with the screen orientation, light or dark mode, language and whether it was online, the first time you edit it. It stays on this device and is not in backups."),
      h("div", { class: "row" },
        h("input", { type: "text", maxlength: "40", placeholder: "iPhone", "aria-label": "Device name", value: lsGet(KEY.device) || "",
          onchange: (/** @type {any} */ e) => { const name = makeDevice({ name: e.target.value })?.name ?? ""; e.target.value = name; lsSet(KEY.device, name); } }))),
    h("div", { class: "section" },
      h("h3", {}, "Stamp only"),
      h("p", { class: "muted" }, `Your current stamp: ${count(state.stamp)}. A stamp file works on any device, and does not count as a backup.`),
      h("div", { class: "row" }, h("button", { onclick: exportStamp }, "Export stamp"))),
    fileDrop("stamp-file", "Import a stamp (or drop a file here)", readStampImport),
    pt && h("div", { class: "banner" },
      h("p", {}, `${pt.name}: stamp with ${count(pt.stamp)}.`),
      h("p", { class: "muted" }, `This replaces your current stamp (${count(state.stamp)}) for today and new days. Earlier cards keep their layout and nothing you wrote is deleted.`),
      h("div", { class: "row" },
        h("button", { onclick: applyStampImport }, "Replace stamp"),
        h("button", { class: "ghost", onclick: exportStamp }, "Export current first"),
        h("button", { class: "ghost", onclick: () => { state.pendingStamp = null; render(); } }, "Cancel"))),
    h("div", { class: "section" }, h("h3", {}, "Storage health"), health),
  ];
}

/* ---------- shell ---------- */

const VIEWS = [["day", "Day"], ["history", "History"], ["stamp", "Stamp"], ["backup", "Data"]];
function render() {
  const day = state.key;
  const cur = currentDay();
  $("head").replaceChildren(...(state.view === "day" ? [
    h("div", { class: "daynav" },
      h("button", { class: "ghost", "aria-label": "Previous day", onclick: () => openDay(addDays(day, -1)) }, "←"),
      h("h1", {}, fmtDay(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" })),
      h("button", { class: "ghost", "aria-label": "Next day", "aria-disabled": String(day >= state.today), onclick: () => {
        const changed = checkNewDay(); // after midnight, forward from the last day lands on the new day
        if (state.key === day && day < state.today) openDay(addDays(day, 1));
        else if (changed) { render(); jump(); }
      } }, "→")),
    h("div", { class: "meta" },
      cur.emoji && [h("span", { class: "emo", title: "This card's emoji, chosen at its first edit" }, cur.emoji), " "],
      h("span", { id: "stats" }),
      day !== state.today && [" · ", h("button", { class: "ghost small", onclick: () => openDay(state.today) }, "Back to today")],
      " ", h("button", { class: "ghost small star", "aria-pressed": String(cur.starred), "aria-label": cur.starred ? "Unstar this card" : "Star this card", onclick: toggleStar }, cur.starred ? "★" : "☆")),
  ] : [h("h1", {}, "Deckard")]));
  $("main").replaceChildren(...[renderDay, renderHistory, renderStamp, renderBackup][VIEWS.findIndex(([v]) => v === state.view)]().flat().filter(Boolean));
  $("nav").replaceChildren(...VIEWS.map(([v, n]) => h("button", { "aria-current": v === state.view ? "page" : null, onclick: () => { state.view = v; state.message = ""; if (v === "day") checkNewDay(); render(); jump(); } }, n)));
  if (state.view === "day") updateStats();
}

async function init() {
  db = await openDb();
  state.dbOk = !!db;
  const rows = (await tx("readonly", (s) => s.getAll())) || [];
  const days = [];
  for (const r of /** @type {any[]} */ (rows)) {
    const d = normalizeDay(r);
    if (!d) continue;
    days.push(d);
    if (r.uuid !== d.uuid) queueSave(d, true); // a card from before uuids: save the one it has just been given, so it is the same next time
  }
  state.days = new Map(days.map((d) => [d.id, d]));
  ensureEmoji();
  state.today = state.key = todayKey();
  state.mode = startMode(state.key);
  ensureToday();
  render();
  askPersist();
  ready = true;
  view();
}

// Coming back to the app (foreground or a restored page) is when a new day is noticed.
addEventListener("pageshow", () => { if (db && checkNewDay()) render(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); else if (db) { if (checkNewDay()) render(); view(); } });

// Interaction counts for the card on screen. Taps are pointerup (a touch that turns into a scroll is cancelled, so it is not a tap);
// a scroll is one gesture, counted when scrolling goes quiet for 250 ms. Capture phase, so a tap that leaves the card still counts on it.
const watch = (/** @type {string} */ type, /** @type {keyof typeof INTERACTIONS} */ kind) => document.addEventListener(type, () => bump(kind), { capture: true, passive: true });
watch("pointerup", "taps");
watch("keydown", "keys");
watch("input", "inputs");
// What kind of input each one was (typed, pasted, autocorrected, deleted...). Counted on the card in its tracking window, and remembered so the
// edit that follows can tell typing from a paste.
document.addEventListener("input", (e) => {
  const type = /** @type {InputEvent} */ (e).inputType;
  lastInputType = type || "";
  if (type && tracking()) touchMeta((d) => addInputType(d, state.today, type));
}, { capture: true, passive: true });
watch("focusin", "focuses");
watch("paste", "pastes");
watch("copy", "copies");
/** @type {ReturnType<typeof setTimeout> | undefined} */
let scrollQuiet;
document.addEventListener("scroll", () => { clearTimeout(scrollQuiet); scrollQuiet = setTimeout(() => bump("scrolls"), 250); }, { capture: true, passive: true });
addEventListener("pagehide", flush);
// Time on card: one second at a time while the card is on screen in the foreground and you have touched, typed or scrolled in the last
// two minutes. Scroll distance is how far the page itself moved. Both are written to the card every ten seconds and whenever you leave.
for (const ev of ["pointerdown", "keydown", "scroll", "input"]) document.addEventListener(ev, () => { lastActive = Date.now(); }, { capture: true, passive: true });
addEventListener("scroll", () => {
  const y = scrollY;
  if (tracking()) accrue(0, Math.abs(y - lastY));
  lastY = y;
}, { passive: true });
let beats = 0;
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(now - lastTick, 2000);
  lastTick = now;
  if (tracking() && now - lastActive < IDLE_MS) accrue(dt, 0);
  if (++beats % 10 === 0) flushAttention();
}, 1000);

init();
