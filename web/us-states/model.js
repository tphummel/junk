// Records, backup file shape and merge rules for the state tracker. No page state and no storage here.
import { mergeById, cleanDeviceId } from "./browser-data.js";

export const APP = "us-states";
export const SCHEMA = 1;

/** @typedef {{ id: string, at: number, offset: number, text: string }} Note */
/** @typedef {{ id: string, state: string, answer: "been" | "never", year?: number, decade?: number, airportOnly?: boolean,
 *   notes: Note[], at: number, offset: number, updatedAt: number, deviceId?: string }} StateRecord */
/** @typedef {"visited" | "airport" | "never" | "unasked"} Status */

export const FIRST_YEAR = 1930;

/** Years from this year back to 1930. @param {number} now epoch ms */
export function yearChoices(now) {
  const top = new Date(now).getFullYear();
  const years = [];
  for (let y = top; y >= FIRST_YEAR; y--) years.push(y);
  return years;
}

/** Decade starts from this decade back to 1930. @param {number} now epoch ms */
export function decadeChoices(now) {
  const top = Math.floor(new Date(now).getFullYear() / 10) * 10;
  const out = [];
  for (let d = top; d >= FIRST_YEAR; d -= 10) out.push(d);
  return out;
}

/** @param {StateRecord | undefined} r @returns {Status} */
export function statusOf(r) {
  if (!r) return "unasked";
  if (r.answer === "never") return "never";
  return r.airportOnly ? "airport" : "visited";
}

/** "2019", "the 1990s" or "". @param {StateRecord} r */
export function whenText(r) {
  if (r.year) return String(r.year);
  if (r.decade) return `the ${r.decade}s`;
  return "";
}

/** Counts by status over the given state codes. @param {string[]} codes @param {Record<string, StateRecord>} byState */
export function counts(codes, byState) {
  const t = { visited: 0, airport: 0, never: 0, unasked: 0 };
  for (const c of codes) t[statusOf(byState[c])]++;
  return t;
}

/** A short random id. */
export function newId() {
  const b = new Uint8Array(8);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : undefined);

/** Keep a record from a file or from storage if it is usable, with every field checked; else null.
 * @param {any} r @param {Set<string>} codes @returns {StateRecord | null} */
export function cleanRecord(r, codes) {
  if (!r || typeof r !== "object" || !codes.has(r.state)) return null;
  if (r.answer !== "been" && r.answer !== "never") return null;
  const now = Date.now();
  const at = int(r.at, 0, 8.64e15) ?? now;
  /** @type {StateRecord} */
  const out = {
    id: r.state,
    state: r.state,
    answer: r.answer,
    notes: [],
    at,
    offset: int(r.offset, -840, 840) ?? 0,
    updatedAt: int(r.updatedAt, 0, 8.64e15) ?? at,
  };
  if (r.answer === "been") {
    const year = int(r.year, FIRST_YEAR, 2200);
    const decade = int(r.decade, FIRST_YEAR, 2200);
    if (year) out.year = year;
    else if (decade) out.decade = Math.floor(decade / 10) * 10;
    if (r.airportOnly === true) out.airportOnly = true;
  }
  const seen = new Set();
  if (Array.isArray(r.notes)) {
    for (const n of r.notes) {
      if (!n || typeof n.text !== "string" || !n.text.trim()) continue;
      const id = typeof n.id === "string" && /^[\w-]{1,40}$/.test(n.id) ? n.id : newId();
      if (seen.has(id)) continue;
      seen.add(id);
      out.notes.push({ id, text: n.text.slice(0, 5000), at: int(n.at, 0, 8.64e15) ?? at, offset: int(n.offset, -840, 840) ?? 0 });
    }
    out.notes.sort((a, b) => a.at - b.at);
  }
  const dev = cleanDeviceId(r.deviceId);
  if (dev) out.deviceId = dev;
  return out;
}

/** Records from a parsed backup, cleaned. Returns null if the file has no state list. @param {any} data @param {Set<string>} codes */
export function recordsFromBackup(data, codes) {
  if (!data || !Array.isArray(data.states)) return null;
  const byCode = new Map();
  for (const raw of data.states) {
    const r = cleanRecord(raw, codes);
    if (r && (!byCode.has(r.state) || byCode.get(r.state).updatedAt < r.updatedAt)) byCode.set(r.state, r);
  }
  return [...byCode.values()];
}

/**
 * Merge a backup into saved records. A state in both keeps the copy edited last; notes from both are kept, so merging
 * the same file twice changes nothing and no note is lost.
 * @param {StateRecord[]} saved @param {StateRecord[]} incoming
 */
export function mergeRecords(saved, incoming) {
  const m = mergeById(saved, incoming, (inc, old) => inc.updatedAt > old.updatedAt);
  const both = new Map();
  for (const r of [...saved, ...incoming]) both.set(r.id, [...(both.get(r.id) || []), ...r.notes]);
  let notes = 0;
  const items = m.items.map((r) => {
    const have = new Set(r.notes.map((n) => n.id));
    const extra = [];
    for (const n of both.get(r.id) || []) if (!have.has(n.id)) { have.add(n.id); extra.push(n); }
    if (!extra.length) return r;
    notes += extra.length;
    return { ...r, notes: [...r.notes, ...extra].sort((a, b) => a.at - b.at) };
  });
  return { items, added: m.added, replaced: m.replaced, notes };
}

/** Whether there is anything worth backing up. @param {Record<string, StateRecord>} byState */
export function hasData(byState) {
  return Object.keys(byState).length > 0;
}

/** @param {number} at @param {number} offset minutes east of UTC where the note was written */
export function dayOf(at, offset) {
  return new Date(at + offset * 60000).toISOString().slice(0, 10);
}
