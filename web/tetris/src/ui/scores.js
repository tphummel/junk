// Saved results, kept in the browser's localStorage so they outlive the tab. Storage can be missing, blocked (private
// windows) or full, and the value can be anything, so every access is guarded and a bad value reads as "no scores".
// The storage object is passed in, which keeps this testable without a browser.
// Every result is kept: there is no limit on how many are saved.
import { cleanDeviceId } from "./browser-data.js";

export const SCORES_KEY = "tetris-scores";

/**
 * One finished round, as saved.
 * @typedef {object} ScoreRecord
 * @property {string} id unique: when it ended, its seed and its mode (results saved before ids existed get the same one on load)
 * @property {number} at when it ended, epoch ms
 * @property {number} [offset] the UTC offset in minutes where it was played, east positive (missing on results saved before this was recorded)
 * @property {string} [deviceId] the device it was played on (missing on results saved before devices were tracked)
 * @property {string} mode mode id, like practice or practice-3
 * @property {"topout" | "ended" | "timeup"} ended how it finished: the stack overflowed, the player ended it from the pause menu, or time ran out
 * @property {number} score what the game calls Lines (the points)
 * @property {number} lines rows actually cleared ("Lines raw")
 * @property {number} level
 * @property {number} ticks game time in ticks (60 per second)
 * @property {string} rate score per second, two decimals
 * @property {string} grade letter grade for that rate, or "-" with no score
 * @property {boolean} natural whether the score beat the time with its colon removed
 * @property {number} piecesPlaced
 * @property {number} goldSquares
 * @property {number} silverSquares
 * @property {number} [spinsCW] successful clockwise rotations (this and the next four are missing from older saves)
 * @property {number} [spinsCCW]
 * @property {number} [movesLeft] columns moved left
 * @property {number} [movesRight] columns moved right
 * @property {number} [softDrops] rows fallen under soft drop
 * @property {number} [hardDrops] pieces hard-dropped
 * @property {number} [swaps] swaps with the held piece
 * @property {number} seed
 * @property {number} rulesVersion
 */

/** @typedef {Pick<Storage, "getItem" | "setItem">} StorageLike */

/** The id of a result: when it ended, its seed and its mode. A result saved before ids existed gets the same one on every device. @param {{ at: number, seed?: number, mode: string }} r */
export function recordId(r) {
  return `${r.at}-${Number.isFinite(r.seed) ? r.seed : 0}-${r.mode}`;
}

/** The result with an `id`, first. @template {{ at: number, seed?: number, mode: string, id?: string }} T @param {T} r @returns {T & { id: string }} */
export function withId(r) {
  const { id, ...rest } = r;
  return /** @type {any} */ ({ id: typeof id === "string" && id ? id : recordId(r), ...rest });
}

const OPTIONAL_COUNTS = ["spinsCW", "spinsCCW", "movesLeft", "movesRight", "softDrops", "hardDrops", "swaps"];

/**
 * A result read from a file: known fields only, each checked, so a bad file cannot put anything odd into storage. Returns null
 * when it is not a usable result. Fields a result may lack are filled with plain defaults.
 * @param {unknown} raw @returns {ScoreRecord | null}
 */
export function normalizeScore(raw) {
  if (!raw || typeof raw !== "object") return null;
  const o = /** @type {Record<string, any>} */ (raw);
  if (typeof o.mode !== "string" || !o.mode || ![o.at, o.score, o.lines, o.level, o.ticks].every(Number.isFinite)) return null;
  const count = (/** @type {unknown} */ v) => (Number.isFinite(v) ? /** @type {number} */ (v) : 0);
  /** @type {any} */
  const r = {
    at: o.at, mode: o.mode.slice(0, 40), ended: ["topout", "ended", "timeup"].includes(o.ended) ? o.ended : "ended",
    score: o.score, lines: o.lines, level: o.level, ticks: o.ticks,
    rate: typeof o.rate === "string" ? o.rate.slice(0, 12) : o.ticks > 0 ? (o.score / (o.ticks / 60)).toFixed(2) : "0.00",
    grade: typeof o.grade === "string" ? o.grade.slice(0, 4) : "-", natural: o.natural === true,
    piecesPlaced: count(o.piecesPlaced), goldSquares: count(o.goldSquares), silverSquares: count(o.silverSquares),
    seed: count(o.seed), rulesVersion: count(o.rulesVersion),
  };
  for (const k of OPTIONAL_COUNTS) if (Number.isFinite(o[k])) r[k] = o[k];
  if (Number.isFinite(o.offset)) r.offset = o.offset;
  const deviceId = cleanDeviceId(o.deviceId);
  if (deviceId) r.deviceId = deviceId;
  return withId({ ...r, id: typeof o.id === "string" ? o.id.slice(0, 80) : undefined });
}

/** @param {unknown} r @returns {r is ScoreRecord} */
function isRecord(r) {
  if (!r || typeof r !== "object") return false;
  const o = /** @type {Record<string, unknown>} */ (r);
  return typeof o.mode === "string" && Number.isFinite(o.score) && Number.isFinite(o.ticks) && Number.isFinite(o.at);
}

/** @param {StorageLike | null} storage @returns {ScoreRecord[]} saved results, oldest first, each with an id; [] if none or unreadable */
export function loadScores(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(SCORES_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isRecord).map(withId) : [];
  } catch {
    return [];
  }
}

/**
 * Add a result. Returns false if it could not be saved (no storage, blocked, or full); the game carries on either way.
 * @param {StorageLike | null} storage
 * @param {ScoreRecord} record
 */
export function saveScore(storage, record) {
  return writeScores(storage, [...loadScores(storage), withId(record)]);
}

/** Replace the saved results with this list. Returns false if it could not be saved. @param {StorageLike | null} storage @param {ScoreRecord[]} all */
export function writeScores(storage, all) {
  if (!storage) return false;
  try {
    storage.setItem(SCORES_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/**
 * The best result per difficulty: the highest score, and for equal scores the one reached sooner. A round that scored
 * nothing is not a best.
 * @param {readonly ScoreRecord[]} records
 * @returns {Record<string, ScoreRecord>}
 */
export function bestByMode(records) {
  /** @type {Record<string, ScoreRecord>} */
  const best = {};
  for (const r of records) {
    if (r.score <= 0) continue;
    const b = best[r.mode];
    if (!b || r.score > b.score || (r.score === b.score && r.ticks < b.ticks)) best[r.mode] = r;
  }
  return best;
}

/** localStorage if the browser lets us touch it, else null (reading the property itself can throw). @returns {StorageLike | null} */
export function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
