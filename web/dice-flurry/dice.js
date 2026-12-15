// Pure dice logic for dice flurry. No DOM.
// The unbiased pick (rejection sampling over crypto.getRandomValues) is the same one roll and cover uses.

/** One fair die. @param {number} [n] sides @returns {number} 1..n */
export const rollDie = (n = 6) => {
  const buf = new Uint32Array(1);
  const limit = Math.floor(2 ** 32 / n) * n;
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return (buf[0] % n) + 1;
};

/**
 * Roll `count` dice and tally the faces.
 * @param {number} count @param {() => number} [die]
 * @returns {{ counts: Map<number, number>, sum: number }}
 */
export function rollFaces(count, die = rollDie) {
  const counts = new Map();
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const r = die();
    sum += r;
    counts.set(r, (counts.get(r) || 0) + 1);
  }
  return { counts, sum };
}

/**
 * Roll `dice` dice, add them up, repeat `rolls` times, and tally the totals.
 * @param {number} dice @param {number} rolls @param {() => number} [die]
 * @returns {{ counts: Map<number, number>, sum: number }}
 */
export function rollSums(dice, rolls, die = rollDie) {
  const counts = new Map();
  let sum = 0;
  for (let i = 0; i < rolls; i++) {
    let s = 0;
    for (let j = 0; j < dice; j++) s += die();
    sum += s;
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  return { counts, sum };
}

/**
 * Chance that `dice` fair d6 add up to `total` (exact, by dynamic programming).
 * @param {number} dice @param {number} total
 */
export function sumProbability(dice, total) {
  /** @type {number[]} */
  let ways = [1]; // ways[s] = ways to make s with the dice so far
  for (let d = 0; d < dice; d++) {
    const next = new Array(ways.length + 6).fill(0);
    ways.forEach((w, s) => { for (let f = 1; f <= 6; f++) next[s + f] += w; });
    ways = next;
  }
  return (ways[total] || 0) / 6 ** dice;
}

/**
 * Tally a log of recorded 2d6 totals (physical dice, entered by hand).
 * @param {number[]} log
 * @returns {{ counts: Map<number, number>, sum: number }}
 */
export function tallySums(log) {
  const counts = new Map();
  let sum = 0;
  for (const s of log) {
    sum += s;
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  return { counts, sum };
}

// ---- Recorded physical rolls: records, backup file, merge, reminder (no DOM, no storage) ----

export const APP = 'dice-flurry';
export const SCHEMA = 1;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** @returns {string} a unique record id */
export const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * One recorded roll: when it happened (epoch ms), the UTC offset in minutes (east positive), and the total.
 * @param {number} sum @param {Date} [now]
 */
export const makeRoll = (sum, now = new Date()) =>
  ({ id: newId(), t: now.getTime(), offset: -now.getTimezoneOffset(), sum });

/**
 * Keep well-formed rolls only (2d6 total, unique id, finite time), oldest first.
 * @param {unknown} raw
 * @returns {{ id: string, t: number, offset: number, sum: number }[]}
 */
export function normalizeRolls(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    if (!Number.isInteger(r.sum) || r.sum < 2 || r.sum > 12) continue;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    if (!Number.isFinite(r.t)) continue;
    seen.add(r.id);
    out.push({ id: r.id, t: Math.trunc(r.t), offset: Number.isInteger(r.offset) ? r.offset : 0, sum: r.sum });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** The backup file's contents. @param {object[]} rolls @param {Date} [now] */
export const buildBackup = (rolls, now = new Date()) =>
  ({ app: APP, schema: SCHEMA, exportedAt: now.toISOString(), settings: {}, rolls });

/** Upgrade an older backup shape to the current one. Only schema 1 exists so far. */
function upgradeBackup(data) {
  return data;
}

/**
 * Validate backup text without touching any stored data.
 * @param {string} text
 * @returns {{ ok: true, rolls: object[], dropped: number } | { ok: false, error: string }}
 */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, error: 'That file is not valid JSON.' }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: 'That file is not a dice flurry backup.' };
  if (data.app !== APP) return { ok: false, error: `That backup is for "${data.app}", not ${APP}.` };
  if (!Number.isInteger(data.schema) || data.schema < 1) return { ok: false, error: 'That backup has no usable schema number.' };
  if (data.schema > SCHEMA) return { ok: false, error: `That backup is schema ${data.schema}; this page only reads up to ${SCHEMA}. Reload to get the latest page.` };
  const up = upgradeBackup(data);
  if (!Array.isArray(up.rolls)) return { ok: false, error: 'That backup has no rolls list.' };
  const rolls = normalizeRolls(up.rolls);
  return { ok: true, rolls, dropped: up.rolls.length - rolls.length };
}

/** Merge by id. Rolls are never edited, so an id already present is kept as is. */
export function mergeRolls(current, incoming) {
  const have = new Set(current.map((r) => r.id));
  return normalizeRolls([...current, ...incoming.filter((r) => !have.has(r.id))]);
}

/** "never", "today", "1 day ago", "9 days ago". @param {string|null} iso @param {Date} [now] */
export function describeAgo(iso, now = new Date()) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return 'never';
  const days = Math.floor((now.getTime() - t) / 86400000);
  return days < 1 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
}

/**
 * Show the backup banner when there is data, the last full backup is missing or over 7 days old,
 * and any "remind me tomorrow" time has passed.
 */
export function needsBackup(count, lastBackupAt, remindAfter, now = new Date()) {
  if (!count) return false;
  const remind = Date.parse(remindAfter || '');
  if (Number.isFinite(remind) && now.getTime() < remind) return false;
  const last = Date.parse(lastBackupAt || '');
  return !Number.isFinite(last) || now.getTime() - last > WEEK_MS;
}
