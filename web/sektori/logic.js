// Sektori game log: parsing what is typed, the record shape, backup file cleaning and the summary (ADR 0005).
// Pure functions with no DOM or storage access, so api/sektori.test.mjs can run them.
import { cleanDeviceId } from "./browser-data.js";

export const APP = "sektori";
export const SCHEMA = 1;
export const MAX_DECKS = 8;
export const DECK_MAX = 40;
export const DEFAULTS = { mode: "Campaign", difficulty: "Experience", ship: "Redeemer" };

/**
 * Whole-number counts, in the order of the paper tracker. `key` is the record field, `label` is the column heading.
 * @type {{ key: string, label: string }[]}
 */
export const COUNTS = [
  { key: "glimmer", label: "Glimmer" },
  { key: "stackUp", label: "Stack up" },
  { key: "evo", label: "Evo" },
  { key: "kills", label: "Kills" },
  { key: "miniBoss", label: "Mini boss" },
  { key: "bonusWave", label: "Bonus wave" },
  { key: "artChain", label: "Art chain" },
  // travel distance sits here on the sheet; it has a decimal and is handled separately
  { key: "shieldLost", label: "Shield lost" },
  { key: "tokens", label: "Tokens" },
  { key: "strikes", label: "Strikes" },
  { key: "pads", label: "Pads" },
  { key: "letters", label: "Letters collected" },
  { key: "rainbow", label: "Rainbow modes" },
  { key: "maxChain", label: "Max chain" },
  { key: "maxStrikeCombo", label: "Max strike combo" },
];

/**
 * One game. `at` is when it started (epoch ms) and `offset` the UTC offset in minutes, east positive, so the local date and
 * time can be recomputed. Everything but the score is optional; a count that was not recorded is left out.
 * @typedef {{
 *   id: string, at: number, offset: number, updatedAt: number, deviceId?: string,
 *   mode: string, difficulty: string, ship: string, decks: string[],
 *   score: number, gameSeconds?: number, sequence?: number, level?: number, travel?: number,
 *   [count: string]: any,
 * }} Run
 */

// ---- reading what was typed ----

/** A whole number, commas allowed: "1,215,300" is 1215300. Null when it is not one. @param {any} text */
export function parseCount(text) {
  const s = String(text ?? "").trim().replace(/,/g, "");
  return /^\d{1,12}$/.test(s) ? Number(s) : null;
}

/** A distance with at most one decimal kept: "2,085.1" is 2085.1. Null when it is not a number. @param {any} text */
export function parseDistance(text) {
  const s = String(text ?? "").trim().replace(/,/g, "");
  return /^\d{1,9}(\.\d+)?$/.test(s) ? Math.round(Number(s) * 10) / 10 : null;
}

/** Game time in seconds from "10m 12s", "10m12s", "28m", "45s" or "10:12" (minutes and seconds). Null otherwise. @param {any} text */
export function parseDuration(text) {
  const s = String(text ?? "").trim().toLowerCase();
  let m = /^(\d{1,3}):([0-5]\d)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(?:(\d{1,3})\s*m)?\s*(?:(\d{1,2})\s*s)?$/.exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  const secs = Number(m[2] ?? 0);
  return secs > 59 ? null : Number(m[1] ?? 0) * 60 + secs;
}

/** Seconds as "10m 12s". @param {number} sec */
export const formatDuration = (sec) => `${Math.floor(sec / 60)}m ${sec % 60}s`;

/** "2/5" as the sequence and the level reached in it, such as 5/1 for sequence 5, level 1. Either can be the larger. Null when it is not that form. @param {any} text */
export function parseWorldSeq(text) {
  const m = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const [sequence, level] = [Number(m[1]), Number(m[2])];
  return sequence >= 1 && level >= 1 ? { sequence, level } : null;
}

/** Time of day in minutes after midnight from "12:48p", "4:31 PM", "16:31" or "09:05". Null when it is not a time. @param {any} text */
export function parseClock(text) {
  const m = /^(\d{1,2}):([0-5]\d)\s*([ap])?m?$/i.exec(String(text ?? "").trim());
  if (!m) return null;
  let h = Number(m[1]);
  const pm = m[3]?.toLowerCase();
  if (pm) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (pm === "p" ? 12 : 0);
  } else if (h > 23) return null;
  return h * 60 + Number(m[2]);
}

/** Minutes after midnight as "12:48p", the way the paper sheet has it. @param {number} min */
export function formatClock(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")}${h < 12 ? "a" : "p"}`;
}

/** 1215300 as "1,215,300". @param {number} n @param {number} [places] */
export function formatNumber(n, places = 0) {
  const [whole, frac] = n.toFixed(places).split(".");
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (frac ? "." + frac : "");
}

/** "2026-11-05" as numbers, or null when it is not a real date. @param {any} text */
export function parseDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { y, mo, d } : null;
}

// ---- the record ----

/** What was typed on the form, all as text. @typedef {Record<string, any> & { decks?: string[] }} Typed */

/** The names a person typed for the decks: trimmed, blanks dropped, at most 8 of 40 characters. @param {any} list @returns {string[]} */
export function cleanDecks(list) {
  if (!Array.isArray(list)) return [];
  return list.map((d) => (typeof d === "string" ? d.replace(/\s+/g, " ").trim().slice(0, DECK_MAX) : "")).filter(Boolean).slice(0, MAX_DECKS);
}

const setting = (v, fallback) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, 40) : fallback);

/**
 * Build a record from the typed form. A blank mode, difficulty or ship takes its default. Returns the first problem in words
 * the person can act on, so nothing half-valid is saved.
 * @param {Typed} t
 * @param {{ id: string, now: number, offset: number, deviceId?: string }} ctx `offset`: UTC offset in minutes where the game was played
 * @returns {{ ok: true, run: Run } | { ok: false, error: string }}
 */
export function makeRun(t, ctx) {
  const date = parseDate(t.date);
  if (!date) return { ok: false, error: "Enter the date as year-month-day, like 2026-11-05." };
  const clock = parseClock(t.time);
  if (clock === null) return { ok: false, error: "Enter the time of day, like 12:48p or 16:31." };
  const score = parseCount(t.score);
  if (score === null) return { ok: false, error: "Enter the score as a whole number." };

  const at = Date.UTC(date.y, date.mo - 1, date.d, 0, clock) - ctx.offset * 60000;
  /** @type {Run} */
  const run = {
    id: ctx.id, at, offset: ctx.offset, updatedAt: ctx.now,
    mode: setting(t.mode, DEFAULTS.mode), difficulty: setting(t.difficulty, DEFAULTS.difficulty), ship: setting(t.ship, DEFAULTS.ship),
    decks: cleanDecks(t.decks), score,
  };
  if (ctx.deviceId) run.deviceId = ctx.deviceId;

  if (String(t.gameTime ?? "").trim()) {
    const sec = parseDuration(t.gameTime);
    if (sec === null) return { ok: false, error: "Enter the game time like 10m 12s." };
    run.gameSeconds = sec;
  }
  if (String(t.worldSeq ?? "").trim()) {
    const w = parseWorldSeq(t.worldSeq);
    if (!w) return { ok: false, error: "Enter the world sequence like 2/5: the sequence, then the level." };
    run.sequence = w.sequence;
    run.level = w.level;
  }
  if (String(t.travel ?? "").trim()) {
    const d = parseDistance(t.travel);
    if (d === null) return { ok: false, error: "Enter the travel distance as a number, like 2,085.1." };
    run.travel = d;
  }
  for (const { key, label } of COUNTS) {
    if (!String(t[key] ?? "").trim()) continue;
    const n = parseCount(t[key]);
    if (n === null) return { ok: false, error: `Enter ${label.toLowerCase()} as a whole number.` };
    run[key] = n;
  }
  return { ok: true, run };
}

/** The local date (YYYY-MM-DD) and clock minutes a run started, from `at` and `offset`. @param {Run} r */
export function localStart(r) {
  const d = new Date(r.at + r.offset * 60000);
  const p = (n) => String(n).padStart(2, "0");
  return { date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`, minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/**
 * A record as text, in the same forms the paper sheet uses; makeRun reads these back. Missing values are empty strings.
 * @param {Run} r @returns {Record<string, any> & { decks: string[] }}
 */
export function formatRun(r) {
  const { date, minutes } = localStart(r);
  /** @type {Record<string, any>} */
  const out = {
    date, time: formatClock(minutes), mode: r.mode, difficulty: r.difficulty, ship: r.ship, decks: r.decks,
    score: formatNumber(r.score),
    gameTime: r.gameSeconds === undefined ? "" : formatDuration(r.gameSeconds),
    worldSeq: r.sequence === undefined ? "" : `${r.sequence}/${r.level}`,
    travel: r.travel === undefined ? "" : formatNumber(r.travel, 1),
  };
  for (const { key } of COUNTS) out[key] = r[key] === undefined ? "" : formatNumber(r[key]);
  return /** @type {any} */ (out);
}

/** Newest first. @param {Run[]} runs */
export const newestFirst = (runs) => [...runs].sort((a, b) => b.at - a.at);

/** @param {Run[]} runs */
export function summary(runs) {
  const n = runs.length;
  const timed = runs.filter((r) => r.gameSeconds !== undefined);
  return {
    games: n,
    best: n ? Math.max(...runs.map((r) => r.score)) : 0,
    average: n ? Math.round(runs.reduce((a, r) => a + r.score, 0) / n) : 0,
    playSeconds: timed.reduce((a, r) => a + /** @type {number} */ (r.gameSeconds), 0),
  };
}

// ---- backup files ----

const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A record from a backup file, cleaned, or null when it has no usable id, time or score. @param {any} r @returns {Run | null} */
export function normalizeRun(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id) return null;
  const at = finite(r.at);
  if (at === null || !Number.isInteger(r.score) || r.score < 0) return null;
  /** @type {Run} */
  const run = {
    id: r.id, at, offset: Number.isInteger(r.offset) ? r.offset : 0, updatedAt: finite(r.updatedAt) ?? at,
    mode: setting(r.mode, DEFAULTS.mode), difficulty: setting(r.difficulty, DEFAULTS.difficulty), ship: setting(r.ship, DEFAULTS.ship),
    decks: cleanDecks(r.decks), score: r.score,
  };
  const dev = cleanDeviceId(r.deviceId);
  if (dev) run.deviceId = dev;
  if (Number.isInteger(r.gameSeconds) && r.gameSeconds >= 0) run.gameSeconds = r.gameSeconds;
  if (Number.isInteger(r.sequence) && Number.isInteger(r.level) && r.sequence >= 1 && r.level >= 1) {
    run.sequence = r.sequence;
    run.level = r.level;
  }
  if (finite(r.travel) !== null && r.travel >= 0) run.travel = Math.round(r.travel * 10) / 10;
  for (const { key } of COUNTS) if (Number.isInteger(r[key]) && r[key] >= 0) run[key] = r[key];
  return run;
}

/** Whether an incoming record from a file should replace the saved copy: the later edit wins. @param {Run} incoming @param {Run} saved */
export const isLater = (incoming, saved) => incoming.updatedAt > saved.updatedAt;
