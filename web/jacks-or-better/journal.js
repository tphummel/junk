// Live play journal: notes kept while playing a real machine. Pure logic, no DOM: the journal page imports it and
// api/jacks-or-better-journal.test.mjs tests it. Cards are 0-51 as in game.js. Money is whole dollars.

import { MIN_BET, MAX_BET, HANDS, heldMask } from './game.js';
import { judge } from './coach.js';

export const APP = 'jacks-or-better-journal';
export const SCHEMA = 1;
/** The machine's coin values in cents, as the player reads them off the machine. */
export const UNITS = [25, 50, 100, 200, 500];
/** The most a session's money or hand count can hold. */
export const MAX_MONEY = 1000000;
export const MAX_HANDS = 1000000;
/** The longest a saved photo's data URL can be, about 1.5 MB. The page shrinks photos well under this. */
export const MAX_PHOTO = 2000000;
/** The most coins a logged hand can record as paid. */
export const MAX_COINS = 1000000;

/**
 * @typedef {{ id: string, at: number, amount: number }} MoneyIn
 * @typedef {{ id: string, at: number, offset: number, endedAt: number | null, updatedAt: number, unit: number,
 *   note: string, payoutNote: string, hands: number, ins: MoneyIn[], out: number | null }} Live a session at a real machine;
 *   `payoutNote` is free text about what was paid out, kept as written and never counted or parsed
 * @typedef {{ ok: boolean, best: number, play: string, mine: string | null, alt?: string }} Verdict
 * @typedef {{ id: string, sessionId: string, at: number, offset: number, updatedAt: number, bet: number,
 *   dealt: number[] | null, held: number | null, verdict: Verdict | null, rank: string | null, won: number | null,
 *   note: string }} Entry one logged hand
 * @typedef {{ id: string, at: number, updatedAt: number, data: string }} Photo the photo of a session's pay table, kept as a picture only;
 *   `id` is the session's id, so a session has at most one, and `data` is an image data URL
 */

const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** A whole number of dollars or hands typed on the page: digits only, within the range, else null. */
export function parseWhole(v, min, max) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
  return whole(n, min, max) ? n : null;
}

/** A new session. `moneyIn` is optional: money can be added any time. @returns {Live} */
export function startLive(now, id, offset, { unit = 100, note = '', moneyIn = 0, inId = '' } = {}) {
  return {
    id, at: now, offset, endedAt: null, updatedAt: now, unit: UNITS.includes(unit) ? unit : 100,
    note: String(note).trim().slice(0, 200), payoutNote: '', hands: 0,
    ins: moneyIn > 0 ? [{ id: inId, at: now, amount: moneyIn }] : [], out: null,
  };
}

/** The session with more money in. @param {Live} s */
export const addMoney = (s, now, id, amount) => ({ ...s, updatedAt: now, ins: [...s.ins, { id, at: now, amount }] });

/** The session with what was paid out, as the player wrote it. Not parsed and not part of any total. @param {Live} s */
export const setPayoutNote = (s, now, text) => ({ ...s, updatedAt: now, payoutNote: String(text).trim().slice(0, 500) });

/** The session with its hand count set, never below zero or above the maximum. @param {Live} s */
export const setHands = (s, now, n) => ({ ...s, updatedAt: now, hands: Math.min(MAX_HANDS, Math.max(0, n)) });

/** The session with a new note. @param {Live} s */
export const setNote = (s, now, note) => ({ ...s, updatedAt: now, note: String(note).trim().slice(0, 200) });

/** The session ended at `now` with the money taken out. @param {Live} s */
export const endLive = (s, now, out) => ({ ...s, updatedAt: now, endedAt: Math.max(now, s.at), out });

/** The open session, if any: the latest one not ended. @param {Live[]} sessions */
export function openLive(sessions) {
  let best = null;
  for (const s of sessions) if (s.endedAt === null && (!best || s.at > best.at)) best = s;
  return best;
}

/** Money in, money out, net (once ended) and length of one session. @param {Live} s */
export function liveTotals(s, now) {
  const moneyIn = s.ins.reduce((n, x) => n + x.amount, 0);
  const done = s.endedAt !== null && s.out !== null;
  return { moneyIn, moneyOut: done ? s.out : null, net: done ? s.out - moneyIn : null,
    ms: (s.endedAt ?? now) - s.at, hands: s.hands };
}

/**
 * Totals over every session and logged hand. Money out and net count ended sessions only, since an open
 * session has not been cashed out. `judged` is the logged hands that were checked, `optimal` those held right.
 * @param {Live[]} sessions @param {Entry[]} entries
 */
export function allTime(sessions, entries) {
  let moneyIn = 0; let moneyOut = 0; let net = 0; let hands = 0; let ms = 0; let ended = 0;
  for (const s of sessions) {
    const t = liveTotals(s, s.endedAt ?? s.at);
    hands += s.hands; ms += t.ms; moneyIn += t.moneyIn;
    if (t.net !== null) { ended++; moneyOut += t.moneyOut; net += t.net; }
  }
  const judged = entries.filter((e) => e.verdict);
  return { sessions: sessions.length, ended, hands, ms, moneyIn, moneyOut, net, logged: entries.length,
    judged: judged.length, optimal: judged.filter((e) => e.verdict.ok).length };
}

/** Dollars for a number of coins at a coin value in cents, as text such as "$31.25". */
export function coinsToMoney(coins, unit) {
  const cents = coins * unit;
  const d = Math.abs(cents) / 100;
  return (cents < 0 ? '−' : '') + '$' + (Number.isInteger(d) ? d.toLocaleString() : d.toFixed(2));
}

/** A valid set of five different cards, or null. @param {unknown} cards */
export function cleanCards(cards) {
  if (!Array.isArray(cards) || cards.length !== 5) return null;
  if (!cards.every((c) => Number.isInteger(c) && c >= 0 && c < 52)) return null;
  return new Set(cards).size === 5 ? /** @type {number[]} */ (cards) : null;
}

/**
 * Judge a hold the way the coach does. `held` is five booleans, one per dealt card.
 * @param {number[]} dealt @param {boolean[]} held @returns {Verdict}
 */
export const judgeHold = (dealt, held) => judge(dealt, held);

/**
 * A logged hand, built from what the player entered. Needs the dealt cards, a result, a payout, or any of them. A hold
 * is only judged when the dealt cards are there. `won` is the coins the machine paid, as the player read them off it:
 * it is kept as entered and never worked out from the result, the bet or a paytable.
 * @param {{ sessionId: string, now: number, id: string, offset?: number, bet: number, dealt?: number[] | null,
 *   held?: boolean[] | null, rank?: string | null, won?: number | null, note?: string }} x
 * @returns {Entry | null} null when there is nothing worth keeping
 */
export function buildEntry({ sessionId, now, id, offset = 0, bet, dealt = null, held = null, rank = null, won = null, note = '' }) {
  if (!whole(bet, MIN_BET, MAX_BET)) return null;
  const cards = dealt === null ? null : cleanCards(dealt);
  if (dealt !== null && !cards) return null;
  const validRank = rank !== null && HANDS.some((h) => h.key === rank) ? rank : null;
  const coins = whole(won, 0, MAX_COINS) ? won : null;
  if (!cards && !validRank && coins === null) return null;
  const hold = cards && Array.isArray(held) && held.length === 5 ? held : null;
  return {
    id, sessionId, at: now, offset, updatedAt: now, bet, dealt: cards,
    held: hold ? heldMask(hold) : null, verdict: cards && hold ? judgeHold(cards, hold) : null,
    rank: validRank, won: coins, note: String(note).trim().slice(0, 200),
  };
}

/** A photo record for a session, or null when the data is not an image data URL of a sensible size. */
export function buildPhoto(sessionId, now, data) {
  if (typeof data !== 'string' || data.length > MAX_PHOTO || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) return null;
  return { id: sessionId, at: now, updatedAt: now, data };
}

/** The logged hands of one session, newest first. @param {Entry[]} entries */
export const sessionEntries = (entries, sessionId) => entries.filter((e) => e.sessionId === sessionId).sort((a, b) => b.at - a.at);

/** A session with its logged hands and photo taken out of the records. `removed` is the ids to delete from storage. */
export function removeLive(sessions, entries, id, photos = []) {
  return { sessions: sessions.filter((s) => s.id !== id), entries: entries.filter((e) => e.sessionId !== id),
    photos: photos.filter((p) => p.id !== id),
    removed: { sessions: sessions.filter((s) => s.id === id).map((s) => s.id), entries: entries.filter((e) => e.sessionId === id).map((e) => e.id),
      photos: photos.filter((p) => p.id === id).map((p) => p.id) } };
}

// ---- backup ------------------------------------------------------------------------------------

function cleanLive(x) {
  if (!x || typeof x.id !== 'string' || !x.id || !Number.isFinite(x.at)) return null;
  const endedAt = Number.isFinite(x.endedAt) && x.endedAt >= x.at ? x.endedAt : null;
  const ins = (Array.isArray(x.ins) ? x.ins : []).filter((m) => m && typeof m.id === 'string' && m.id
    && Number.isFinite(m.at) && whole(m.amount, 1, MAX_MONEY)).map((m) => ({ id: m.id, at: m.at, amount: m.amount }));
  return {
    id: x.id, at: x.at, offset: Number.isFinite(x.offset) ? x.offset : 0, endedAt,
    updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : (endedAt ?? x.at),
    unit: UNITS.includes(x.unit) ? x.unit : 100, note: typeof x.note === 'string' ? x.note.slice(0, 200) : '',
    payoutNote: typeof x.payoutNote === 'string' ? x.payoutNote.slice(0, 500) : '',
    hands: whole(x.hands, 0, MAX_HANDS) ? x.hands : 0, ins,
    out: endedAt !== null && whole(x.out, 0, MAX_MONEY) ? x.out : null,
  };
}

function cleanEntry(x) {
  if (!x || typeof x.id !== 'string' || !x.id || typeof x.sessionId !== 'string' || !x.sessionId || !Number.isFinite(x.at)) return null;
  const e = buildEntry({ sessionId: x.sessionId, now: x.at, id: x.id, offset: Number.isFinite(x.offset) ? x.offset : 0, bet: x.bet,
    dealt: x.dealt ?? null, held: Number.isInteger(x.held) && x.dealt ? [0, 1, 2, 3, 4].map((i) => (x.held & (1 << i)) !== 0) : null,
    rank: typeof x.rank === 'string' ? x.rank : null, won: x.won ?? null, note: typeof x.note === 'string' ? x.note : '' });
  return e ? { ...e, updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : x.at } : null;
}

/** One step per schema bump, keyed by the schema it upgrades from (ADR 0005). Schema 1 is the first. */
const UPGRADES = {};

/** Bring an older backup up to the current schema, one step at a time. */
export function upgrade(data) {
  let d = data;
  while (d.schema < SCHEMA) {
    const step = UPGRADES[d.schema];
    if (!step) throw new Error('This backup is from an older version that can no longer be imported.');
    d = step(d);
  }
  return d;
}

/**
 * Validate a backup file before anything is written. Throws a message fit to show the player. Malformed records
 * are dropped; each logged hand's verdict is recomputed from its cards, and its payout is kept as entered.
 * @param {any} data parsed JSON
 * @returns {{ sessions: Live[], entries: Entry[], photos: Photo[], dropped: number }}
 */
export function parseBackup(data) {
  if (!data || typeof data !== 'object' || data.app !== APP) throw new Error('This file is not a live play journal backup.');
  if (!Number.isInteger(data.schema) || data.schema < 1) throw new Error('This backup has no version number.');
  if (data.schema > SCHEMA) throw new Error('This backup is from a newer version. Open the newer page to import it.');
  const d = upgrade(data);
  const rawSessions = Array.isArray(d.sessions) ? d.sessions : [];
  const rawEntries = Array.isArray(d.entries) ? d.entries : [];
  const sessions = rawSessions.map(cleanLive).filter(Boolean);
  const known = new Set(sessions.map((s) => s.id));
  const entries = rawEntries.map(cleanEntry).filter((e) => e && known.has(e.sessionId));
  const rawPhotos = Array.isArray(d.photos) ? d.photos : [];
  const photos = rawPhotos.map((x) => (x && known.has(x.id) && Number.isFinite(x.at) ? { ...buildPhoto(x.id, x.at, x.data), updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : x.at } : null))
    .filter((x) => x && x.data);
  return { sessions, entries, photos, dropped: rawSessions.length - sessions.length + rawEntries.length - entries.length + rawPhotos.length - photos.length };
}

/** Records to write when merging: new ones, and ones the file has a later copy of. */
export function mergeNewer(existing, incoming) {
  const have = new Map(existing.map((r) => [r.id, r]));
  return incoming.filter((r) => !have.has(r.id) || have.get(r.id).updatedAt < r.updatedAt);
}

/** The file's contents for an export. */
export function toBackup(sessions, entries, now, photos = []) {
  return { app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), sessions, entries, photos };
}
