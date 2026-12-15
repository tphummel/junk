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

// ---- Recorded physical rolls: sessions, records, backup file, merge, reminder (no DOM, no storage) ----

export const APP = 'dice-flurry';
export const SCHEMA = 2;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** @returns {string} a unique record id */
export const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** "Dec 15, 2026", then "Dec 15, 2026 #2" and so on while the name is taken. */
export function defaultSessionName(sessions, now = new Date()) {
  const base = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const taken = new Set(sessions.map((s) => s.name.trim().toLowerCase()));
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} #${i}`;
  return name;
}

/** A session groups rolls made in one sitting. @param {string} name @param {object[]} sessions @param {Date} [now] */
export function makeSession(name, sessions, now = new Date()) {
  const t = now.getTime();
  return { id: newId(), name: String(name || '').trim() || defaultSessionName(sessions, now), createdAt: t, offset: -now.getTimezoneOffset(), updatedAt: t };
}

/**
 * One recorded roll: its session, when it happened (epoch ms), the UTC offset in minutes (east positive), and the total.
 * @param {number} sum @param {string} sessionId @param {Date} [now]
 */
export const makeRoll = (sum, sessionId, now = new Date()) =>
  ({ id: newId(), sessionId, t: now.getTime(), offset: -now.getTimezoneOffset(), sum });

/** Keep well-formed sessions only, oldest first. @param {unknown} raw */
export function normalizeSessions(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') continue;
    if (typeof s.id !== 'string' || !s.id || seen.has(s.id) || !Number.isFinite(s.createdAt)) continue;
    seen.add(s.id);
    const name = typeof s.name === 'string' && s.name.trim() ? s.name.trim() : 'Session';
    out.push({
      id: s.id, name, createdAt: Math.trunc(s.createdAt), offset: Number.isInteger(s.offset) ? s.offset : 0,
      updatedAt: Number.isFinite(s.updatedAt) ? Math.trunc(s.updatedAt) : Math.trunc(s.createdAt),
    });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Keep well-formed rolls only (2d6 total, unique id, session id, finite time), oldest first.
 * @param {unknown} raw
 */
export function normalizeRolls(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    if (!Number.isInteger(r.sum) || r.sum < 2 || r.sum > 12) continue;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    if (typeof r.sessionId !== 'string' || !r.sessionId || !Number.isFinite(r.t)) continue;
    seen.add(r.id);
    out.push({ id: r.id, sessionId: r.sessionId, t: Math.trunc(r.t), offset: Number.isInteger(r.offset) ? r.offset : 0, sum: r.sum });
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Clean sessions and rolls together. Rolls whose session is missing (data from before sessions existed,
 * or a broken file) are gathered into one "Earlier rolls" session instead of being lost.
 * @returns {{ sessions: object[], rolls: object[], dropped: number }}
 */
export function normalizeData(rawSessions, rawRolls) {
  const sessions = normalizeSessions(rawSessions);
  const ids = new Set(sessions.map((s) => s.id));
  let list = Array.isArray(rawRolls) ? rawRolls : [];
  const orphans = new Set(list.filter((r) => r && typeof r === 'object' && !ids.has(r.sessionId)));
  let adopted = null;
  if (orphans.size) {
    const ts = [...orphans].map((r) => r.t).filter(Number.isFinite);
    const created = ts.length ? Math.min(...ts) : Date.now();
    adopted = { id: newId(), name: 'Earlier rolls', createdAt: Math.trunc(created), offset: 0, updatedAt: Math.trunc(created) };
    list = list.map((r) => (orphans.has(r) ? { ...r, sessionId: adopted.id } : r));
  }
  const rolls = normalizeRolls(list);
  if (adopted && rolls.some((r) => r.sessionId === adopted.id)) sessions.push(adopted);
  sessions.sort((a, b) => a.createdAt - b.createdAt);
  return { sessions, rolls, dropped: list.length - rolls.length };
}

/** The backup file's contents. @param {object[]} sessions @param {object[]} rolls @param {Date} [now] */
export const buildBackup = (sessions, rolls, now = new Date()) =>
  ({ app: APP, schema: SCHEMA, exportedAt: now.toISOString(), settings: {}, sessions, rolls });

/** Upgrade an older backup shape to the current one. Schema 1 had rolls and no sessions. */
function upgradeBackup(data) {
  if (data.schema < 2) return { ...data, schema: 2, sessions: [] };
  return data;
}

/**
 * Validate backup text without touching any stored data.
 * @param {string} text
 * @returns {{ ok: true, sessions: object[], rolls: object[], dropped: number } | { ok: false, error: string }}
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
  return { ok: true, ...normalizeData(up.sessions, up.rolls) };
}

/**
 * Merge by id. A session in both keeps the copy updated later; rolls are never edited, so one already present is kept.
 */
export function mergeData(current, incoming) {
  const byId = new Map(current.sessions.map((s) => [s.id, s]));
  for (const s of incoming.sessions) {
    const mine = byId.get(s.id);
    if (!mine || s.updatedAt > mine.updatedAt) byId.set(s.id, s);
  }
  const have = new Set(current.rolls.map((r) => r.id));
  return normalizeData([...byId.values()], [...current.rolls, ...incoming.rolls.filter((r) => !have.has(r.id))]);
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

// ---- Fairness stats for recorded 2d6 totals ----

/** Natural log of the gamma function (Lanczos). */
function lnGamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5;
  t -= (x + 0.5) * Math.log(t);
  let ser = 1.000000000190015;
  for (const k of c) ser += k / ++y;
  return -t + Math.log(2.5066282746310005 * ser / x);
}

/** Upper regularized incomplete gamma Q(a, x): series below a+1, continued fraction above. */
function gammaQ(a, x) {
  if (x <= 0) return 1;
  const lead = Math.exp(-x + a * Math.log(x) - lnGamma(a));
  if (x < a + 1) {
    let sum = 1 / a, term = sum;
    for (let n = 1; n < 500; n++) { term *= x / (a + n); sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-14) break; }
    return 1 - lead * sum;
  }
  const tiny = 1e-300;
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return lead * h;
}

/** Chance of a chi-square statistic at least `x` from fair dice, with `df` degrees of freedom. */
export const chiSquareP = (x, df) => gammaQ(df / 2, x / 2);

/** Two-sided normal tail: chance of |z| at least this large. Uses erfc (Numerical Recipes, ~1e-7). */
export function normalTwoSidedP(z) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const erfc = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return erfc;
}

/**
 * Compare `sums` (recorded 2d6 totals) with fair dice.
 * chi-square p is null until every total is expected at least 5 times (180 rolls).
 * @param {number[]} sums
 */
export function analyze(sums) {
  const n = sums.length;
  const counts = tallySums(sums).counts;
  const share = (vals) => ({
    obs: n ? vals.reduce((a, v) => a + (counts.get(v) || 0), 0) / n : 0,
    exp: vals.reduce((a, v) => a + sumProbability(2, v), 0),
  });
  const out = { n, mean: null, z: null, zP: null, chi2: null, df: 10, chiP: null, enough: false, minNeeded: 180, seven: share([7]), mid: share([6, 7, 8]) };
  if (!n) return out;
  out.mean = sums.reduce((a, b) => a + b, 0) / n;
  out.z = (out.mean - 7) / Math.sqrt(35 / 6 / n);
  out.zP = normalTwoSidedP(out.z);
  let chi2 = 0;
  for (let v = 2; v <= 12; v++) { const e = n * sumProbability(2, v); chi2 += ((counts.get(v) || 0) - e) ** 2 / e; }
  out.chi2 = chi2;
  out.enough = n / 36 >= 5;
  if (out.enough) out.chiP = chiSquareP(chi2, 10);
  return out;
}
