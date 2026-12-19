// Shared Yahtzee engine: rules, move encoding, daily dice tape, and the
// browser-storage game history. Used by /yahtzee/ and /yahtzee/stats/.

const CATS = [
  'Ones', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes',
  'Three of a kind', 'Four of a kind', 'Full house',
  'Small straight', 'Large straight', 'Yahtzee', 'Chance'
];
const YAHTZEE = 11;
const FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const CAT_CHARS = 'abcdefghijklm';
const TOKEN_RE = /r[1-6]{5}|x[0-9a-v][1-6]{5}|s[a-m]/g;
const VALID_RE = /^(?:r[1-6]{5}|x[0-9a-v][1-6]{5}|s[a-m])*$/;

const glyphs = (dice) => dice.map((d) => FACES[d]).join('');
const sum = (a) => a.reduce((x, y) => x + y, 0);
const tokenList = (t) => (t || '').match(TOKEN_RE) || [];

function counts(dice) {
  const c = [0, 0, 0, 0, 0, 0, 0];
  dice.forEach((d) => c[d]++);
  return c;
}

function isYahtzee(dice) { return dice.every((d) => d === dice[0]); }

function hasRun(dice, len) {
  const c = counts(dice);
  for (let s = 1; s + len - 1 <= 6; s++) {
    let ok = true;
    for (let i = s; i < s + len; i++) if (!c[i]) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}

// joker = yahtzee rolled while the Yahtzee box is already filled
function points(cat, dice, joker) {
  const c = counts(dice);
  const max = Math.max(...c);
  if (cat < 6) return c[cat + 1] * (cat + 1);
  switch (cat) {
    case 6: return max >= 3 ? sum(dice) : 0;
    case 7: return max >= 4 ? sum(dice) : 0;
    case 8: return joker || (c.includes(3) && c.includes(2)) ? 25 : 0;
    case 9: return joker || hasRun(dice, 4) ? 30 : 0;
    case 10: return joker || hasRun(dice, 5) ? 40 : 0;
    case 11: return isYahtzee(dice) ? 50 : 0;
    default: return sum(dice);
  }
}

function newState() {
  return { scores: Array(13).fill(null), bonus: 0, turn: 1, rolls: 0, dice: [], log: [], turns: [], cur: null, over: false };
}

function isJoker(s) {
  return s.dice.length === 5 && isYahtzee(s.dice) && s.scores[YAHTZEE] !== null;
}

function legalCats(s) {
  const open = s.scores.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
  if (!isJoker(s)) return open;
  const upper = s.dice[0] - 1;
  if (s.scores[upper] === null) return [upper];
  const lower = open.filter((i) => i >= 6);
  return lower.length ? lower : open;
}

// apply one token; returns false if the token is not legal in this state
function apply(s, tok) {
  const kind = tok[0];
  if (s.over) return false;
  if (kind === 'r') {
    if (s.rolls !== 0) return false;
    s.dice = tok.slice(1).split('').map(Number);
    s.rolls = 1;
    s.cur = { turn: s.turn, rolls: [{ dice: [...s.dice], kept: [] }] };
    s.log.unshift(`Turn ${s.turn} · roll 1: <span class="glyphs">${glyphs(s.dice)}</span>`);
    return true;
  }
  if (kind === 'x') {
    if (s.rolls < 1 || s.rolls >= 3) return false;
    const mask = parseInt(tok[1], 32);
    if (mask === 31) return false;
    const next = tok.slice(2).split('').map(Number);
    for (let i = 0; i < 5; i++) if (mask & (1 << i) && next[i] !== s.dice[i]) return false;
    const held = s.dice.filter((_, i) => mask & (1 << i));
    s.cur.rolls.push({ dice: next, kept: s.dice.map((_, i) => !!(mask & (1 << i))) });
    s.dice = next;
    s.rolls++;
    s.log.unshift(`Turn ${s.turn} · roll ${s.rolls}: <span class="glyphs">${glyphs(next)}</span> ` +
      `<span class="muted">(kept ${held.length ? glyphs(held) : 'none'})</span>`);
    return true;
  }
  if (kind === 's') {
    if (s.rolls < 1) return false;
    const cat = CAT_CHARS.indexOf(tok[1]);
    if (!legalCats(s).includes(cat)) return false;
    const joker = isJoker(s);
    const pts = points(cat, s.dice, joker);
    let note = '';
    if (isYahtzee(s.dice) && s.scores[YAHTZEE] === 50) { s.bonus++; note = ' + 100 Yahtzee bonus'; }
    s.scores[cat] = pts;
    s.turns.push({ ...s.cur, category: CATS[cat], cat, points: pts, yahtzeeBonus: note ? 100 : 0, joker });
    s.cur = null;
    s.log.unshift(`Turn ${s.turn} · scored <b>${CATS[cat]}</b>: ${pts}${note}`);
    s.rolls = 0;
    s.dice = [];
    if (s.scores.every((v) => v !== null)) {
      s.over = true;
      s.log.unshift(`Game over · final score <b>${totals(s).total}</b>`);
    } else {
      s.turn++;
    }
    return true;
  }
  return false;
}

function totals(s) {
  const upper = sum(s.scores.slice(0, 6).map((v) => v || 0));
  const upperBonus = upper >= 63 ? 35 : 0;
  const lower = sum(s.scores.slice(6).map((v) => v || 0));
  const yb = s.bonus * 100;
  return { upper, upperBonus, lower, yb, total: upper + upperBonus + lower + yb };
}

function replay(tokens) {
  const s = newState();
  let good = '';
  for (const t of tokenList(tokens)) {
    if (!apply(s, t)) break; // stop at first bad token; keep what was valid
    good += t;
  }
  return { s, tokens: good };
}

// --- daily puzzle ---
// Puzzles 1-365 follow a non-leap calendar (Mar 1 is always 60); Feb 29 is 366.
// The seed is the puzzle number alone, so the same date has the same dice every year.
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

function puzzleFor(date) {
  const m = date.getMonth();
  const d = date.getDate();
  return m === 1 && d === 29 ? 366 : MONTH_START[m] + d;
}

const todayPuzzle = () => puzzleFor(new Date());

function dateKey(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function hashString(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

function mulberry32(a) {
  a = (a + 0x6D2B79F5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// each die value depends only on (puzzle, turn, roll number, position), never on earlier choices
function tapeDie(puzzle, turn, rollNo, die) {
  return Math.floor(mulberry32(hashString(`yahtzee:${puzzle}:${turn}:${rollNo}:${die}`)) * 6) + 1;
}

// --- game history (browser storage) ---
// yahtzee:daily:<date>  the token string the game page resumes from
// yahtzee:record:<date> the full-fidelity record: every move token plus the time
//                       (epoch ms) it was made; times[i] belongs to token i and is
//                       null when unknown (games played before tracking existed)
const DAILY_PREFIX = 'yahtzee:daily:';
const RECORD_PREFIX = 'yahtzee:record:';
const RECORD_SCHEMA = 1;

function storageKeys(prefix) {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) out.push(k);
    }
  } catch (e) { /* storage unavailable */ }
  return out;
}

function readRecord(date) {
  try {
    const rec = JSON.parse(localStorage.getItem(RECORD_PREFIX + date));
    return rec && typeof rec.encoded === 'string' && VALID_RE.test(rec.encoded) ? rec : null;
  } catch (e) { return null; }
}

function writeRecord(rec) {
  try { localStorage.setItem(RECORD_PREFIX + rec.date, JSON.stringify(rec)); return true; } catch (e) { return false; }
}

// align a times array to n tokens: keep what matches, pad unknowns with null
function alignTimes(times, n) {
  const t = Array.isArray(times) ? times.slice(0, n).map((v) => (Number.isFinite(v) ? v : null)) : [];
  while (t.length < n) t.push(null);
  return t;
}

// build/refresh a record's derived summary fields from its tokens
function finishRecord(rec) {
  const { s, tokens } = replay(rec.encoded);
  const n = tokenList(tokens).length;
  rec.schema = RECORD_SCHEMA;
  rec.encoded = tokens;
  rec.times = alignTimes(rec.times, n);
  rec.complete = s.over;
  rec.total = totals(s).total;
  const known = rec.times.filter((v) => v !== null);
  rec.startedAt = rec.times[0] ?? rec.startedAt ?? null;
  rec.updatedAt = known.length ? known[known.length - 1] : (rec.updatedAt ?? null);
  rec.completedAt = s.over ? (rec.times[n - 1] ?? rec.completedAt ?? null) : null;
  return rec;
}

// called after every move on today's game; stamps the newest token with now
function recordMove(date, puzzle, tokens) {
  const now = Date.now();
  const n = tokenList(tokens).length;
  const prev = readRecord(date);
  const rec = prev || {
    date, puzzle, source: 'live', deviceId: DEVICE.id, tzOffset: new Date().getTimezoneOffset(),
    userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) || null,
  };
  const keep = prev && tokens.startsWith(prev.encoded) ? prev.times : [];
  rec.times = alignTimes(keep, n - 1).concat([now]);
  rec.encoded = tokens;
  return writeRecord(finishRecord(rec));
}

// games played before tracking existed only have a daily key; give them a record
function backfillRecords() {
  for (const k of storageKeys(DAILY_PREFIX)) {
    const date = k.slice(DAILY_PREFIX.length);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || readRecord(date)) continue;
    let t = '';
    try { t = localStorage.getItem(k) || ''; } catch (e) { continue; }
    if (!t || !VALID_RE.test(t)) continue;
    writeRecord(finishRecord({ date, puzzle: puzzleFor(parseDateKey(date)), encoded: t, times: [], source: 'backfill' }));
  }
}

function allRecords() {
  return storageKeys(RECORD_PREFIX)
    .map((k) => readRecord(k.slice(RECORD_PREFIX.length)))
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// merge an imported record; the longer of two consistent games wins
function importRecord(inc) {
  if (!inc || typeof inc.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(inc.date)) return 'skipped';
  if (typeof inc.encoded !== 'string' || !VALID_RE.test(inc.encoded)) return 'skipped';
  const cur = readRecord(inc.date);
  if (cur && !(inc.encoded.length > cur.encoded.length && inc.encoded.startsWith(cur.encoded))) {
    return cur.encoded === inc.encoded ? 'unchanged' : 'kept local';
  }
  const rec = finishRecord({
    date: inc.date,
    puzzle: puzzleFor(parseDateKey(inc.date)),
    encoded: inc.encoded,
    times: inc.times,
    source: inc.source || 'import',
    deviceId: cleanDeviceId(inc.deviceId),
    tzOffset: Number.isFinite(inc.tzOffset) ? inc.tzOffset : null,
    userAgent: typeof inc.userAgent === 'string' ? inc.userAgent : null,
    startedAt: inc.startedAt ?? null,
    completedAt: inc.completedAt ?? null,
  });
  writeRecord(rec);
  try {
    const daily = localStorage.getItem(DAILY_PREFIX + rec.date) || '';
    if (rec.encoded.length > daily.length && rec.encoded.startsWith(daily)) localStorage.setItem(DAILY_PREFIX + rec.date, rec.encoded);
  } catch (e) { /* storage unavailable */ }
  return cur ? 'extended' : 'added';
}

// one game expanded for export: the stored record plus a readable breakdown
function expandRecord(rec) {
  const { s } = replay(rec.encoded);
  const t = totals(s);
  return {
    ...rec,
    turns: s.turns.map((turn) => ({
      turn: turn.turn,
      rolls: turn.rolls.map((r) => ({ dice: r.dice, kept: r.kept })),
      category: turn.category,
      points: turn.points,
      yahtzeeBonus: turn.yahtzeeBonus,
    })),
    scorecard: Object.fromEntries(CATS.map((c, i) => [c, s.scores[i]])),
    totals: { upper: t.upper, upperBonus: t.upperBonus, lower: t.lower, yahtzeeBonuses: t.yb, total: t.total },
  };
}

// --- this device (ADR 0005) ---
// yahtzee:deviceId     random UUID made on first use, kept on this device only, never taken from a file
// yahtzee:deviceLabel  optional name for this device, such as "Kitchen iPad"
// browser-data:begin
const DEVICE_LABEL_MAX = 40;
const DEVICE_SLUG_MAX = 16;
const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A random version 4 UUID, lower case. @param {any} [c] a Crypto, for tests */
function newDeviceId(c = globalThis.crypto) {
  if (c && typeof c.randomUUID === "function") {
    const u = String(c.randomUUID()).toLowerCase();
    if (DEVICE_ID_RE.test(u)) return u;
  }
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The device id if `v` is a version 4 UUID, else undefined. Used for ids read from a file. @param {any} v */
function cleanDeviceId(v) {
  const s = typeof v === "string" ? v.toLowerCase() : "";
  return DEVICE_ID_RE.test(s) ? s : undefined;
}

/** A label people type: control characters become spaces, runs of spaces collapse, at most 40 characters. @param {any} v */
function cleanDeviceLabel(v) {
  if (typeof v !== "string") return "";
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(s).slice(0, DEVICE_LABEL_MAX).join("").trim();
}

/**
 * The device as this page knows it, made once per page load. The id is a random UUID kept under `<prefix>deviceId`;
 * it is made on first use and never taken from a backup file. With storage blocked it lasts until the page closes.
 * @param {{ getItem(k: string): string | null, setItem(k: string, v: string): void } | null | undefined} store
 * @param {string} prefix the page's key prefix, such as "pounce:" @param {any} [c] a Crypto, for tests
 * @returns {{ id: string, label: string }}
 */
function loadDevice(store, prefix, c) {
  let id;
  let label = "";
  try {
    id = store ? store.getItem(prefix + "deviceId") : null;
    if (typeof id !== "string" || !DEVICE_ID_RE.test(id)) {
      id = newDeviceId(c);
      if (store) store.setItem(prefix + "deviceId", id);
    }
  } catch {
    id = id && DEVICE_ID_RE.test(id) ? id : newDeviceId(c);
  }
  try {
    label = cleanDeviceLabel(store ? store.getItem(prefix + "deviceLabel") : "");
  } catch {
    /* storage blocked: no label */
  }
  return { id, label };
}

/**
 * Clean and keep the label; an empty one removes it. Returns what was kept.
 * @param {{ setItem(k: string, v: string): void, removeItem(k: string): void } | null | undefined} store
 * @param {string} prefix @param {{ id: string, label: string }} device @param {any} value
 */
function saveDeviceLabel(store, prefix, device, value) {
  device.label = cleanDeviceLabel(value);
  try {
    if (store) {
      if (device.label) store.setItem(prefix + "deviceLabel", device.label);
      else store.removeItem(prefix + "deviceLabel");
    }
  } catch {
    /* storage blocked: the label lasts until the page closes */
  }
  return device.label;
}

/** The `device` member of an export file. @param {{ id: string, label: string }} d */
function deviceInfo(d) {
  return d.label ? { id: d.id, label: d.label } : { id: d.id };
}

/** The file name part for a device: its label as lower case letters, digits and single hyphens (16 at most), else the first 6 characters of its id. @param {{ id: string, label: string }} d */
function deviceSlug(d) {
  const s = d.label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, DEVICE_SLUG_MAX)
    .replace(/-+$/, "");
  return s || d.id.slice(0, 6);
}

/** `<app>-backup-YYYY-MM-DD-<device>.json`. @param {string} app @param {string} date YYYY-MM-DD @param {{ id: string, label: string }} d */
function deviceBackupName(app, date, d) {
  return `${app}-backup-${date}-${deviceSlug(d)}.json`;
}
// ---- backup helpers ----

const BACKUP_WEEK_MS = 7 * 24 * 3600 * 1000;

/** Whether the weekly reminder shows: there is data, it is not snoozed, and the last full backup is missing or over 7 days old. @param {{ hasData: boolean, lastBackupAt: string | null, remindAfter: string | null, now: number }} o */
function backupDue({ hasData, lastBackupAt, remindAfter, now }) {
  if (!hasData) return false;
  if (remindAfter && now < Date.parse(remindAfter)) return false;
  const last = lastBackupAt ? Date.parse(lastBackupAt) : NaN;
  return !Number.isFinite(last) || now - last > BACKUP_WEEK_MS;
}

/** "never", "today", "1 day ago", "9 days ago". @param {string | null | undefined} iso @param {number} now */
function backupAgo(iso, now) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "never";
  const days = Math.floor((now - t) / 86400000);
  return days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
}

/** The last backup as shown beside the export button: the time and how long ago, or "never". @param {string | null | undefined} iso @param {number} now */
function backupLastText(iso, now) {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? `${new Date(t).toLocaleString()} (${backupAgo(iso, now)})` : "never";
}

/** The time "Remind me tomorrow" stores, as an ISO string. @param {number} now */
function backupRemindAfter(now) {
  return new Date(now + 86400000).toISOString();
}

/**
 * Why a parsed backup file cannot be imported, or "" if it can. Nothing is written by this function.
 * `legacy`: a file with no `app` (from before backups were labelled) is accepted. `altVersion`: older keys that held the
 * version, such as "format" or "version", read when there is no `schema`.
 * @param {any} data @param {string} app @param {number} schema the newest schema this page reads
 * @param {{ label?: string, legacy?: boolean, altVersion?: string[] }} [opts]
 */
function backupProblem(data, app, schema, opts = {}) {
  const notOurs = `That is not a ${opts.label || app} backup.`;
  if (!data || typeof data !== "object") return notOurs;
  if (Array.isArray(data) || data.app === undefined) return opts.legacy ? "" : notOurs;
  if (data.app !== app) return notOurs;
  let version = data.schema;
  for (const k of opts.altVersion || []) if (version === undefined) version = data[k];
  if (!Number.isInteger(version) || version < 1) return "That backup has no version number.";
  if (version > schema) return "That backup is from a newer version of this page. Reload and try again.";
  return "";
}

/**
 * Merge incoming records into saved ones by `id`. A saved record is kept unless `preferIncoming(incoming, saved)` says the
 * incoming one should replace it, so importing the same file twice changes nothing and nothing is ever removed. Order is
 * kept: saved records first, new ones after.
 * @template {{ id: string }} T
 * @param {T[]} saved @param {T[]} incoming @param {(incoming: T, saved: T) => boolean} [preferIncoming]
 * @returns {{ items: T[], added: number, replaced: number, kept: number }}
 */
function mergeById(saved, incoming, preferIncoming) {
  const items = [...saved];
  const at = new Map(items.map((r, i) => [r.id, i]));
  let added = 0, replaced = 0, kept = 0;
  for (const r of incoming) {
    const i = at.get(r.id);
    if (i === undefined) {
      at.set(r.id, items.push(r) - 1);
      added++;
    } else if (preferIncoming && preferIncoming(r, items[i])) {
      items[i] = r;
      replaced++;
    } else kept++;
  }
  return { items, added, replaced, kept };
}

/**
 * Hand a backup to the person: the share sheet where the browser shares files (phones), else a download. Resolves "shared",
 * "saved" or "cancelled" (they dismissed the share sheet). Only "shared" and "saved" count as a completed backup. Pass
 * `{ share: false }` to always download. `env` is for tests.
 * @param {string} name @param {string} text
 * @param {{ share?: boolean, env?: { navigator?: any, document?: any, File?: any, Blob?: any, URL?: any } }} [opts]
 * @returns {Promise<"shared" | "saved" | "cancelled">}
 */
async function saveBackupFile(name, text, opts = {}) {
  const env = opts.env || {};
  const nav = env.navigator || globalThis.navigator;
  const doc = env.document || globalThis.document;
  const FileCtor = env.File || globalThis.File;
  const BlobCtor = env.Blob || globalThis.Blob;
  const urls = env.URL || globalThis.URL;
  if (opts.share !== false) {
    try {
      const file = new FileCtor([text], name, { type: "application/json" });
      if (nav && nav.canShare && nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: name });
        return "shared";
      }
    } catch (e) {
      if (e && /** @type {any} */ (e).name === "AbortError") return "cancelled";
      /* anything else: fall back to a download */
    }
  }
  const url = urls.createObjectURL(new BlobCtor([text], { type: "application/json" }));
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => urls.revokeObjectURL(url), 1000);
  return "saved";
}
// browser-data:end

const DEVICE_STORE = (() => { try { return localStorage; } catch (e) { return null; } })();
const DEVICE = loadDevice(DEVICE_STORE, 'yahtzee:');

// --- backup and weekly reminder (ADR 0005) ---
// yahtzee:lastBackupAt  ISO time the last full export was started
// yahtzee:remindAfter   ISO time before which the reminder stays hidden ("Remind me tomorrow")
const LAST_BACKUP_KEY = 'yahtzee:lastBackupAt';
const REMIND_AFTER_KEY = 'yahtzee:remindAfter';

function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } }

function historyBackup() {
  return {
    app: 'yahtzee', game: 'yahtzee', kind: 'history', schema: RECORD_SCHEMA, exportedAt: new Date().toISOString(),
    device: deviceInfo(DEVICE), settings: {},
    games: allRecords().map(expandRecord),
  };
}

// hand over the full history; only this full backup sets lastBackupAt. Always a download (this page never offers the share sheet).
async function exportHistory() {
  const name = deviceBackupName('yahtzee', dateKey(new Date()), DEVICE);
  await saveBackupFile(name, JSON.stringify(historyBackup(), null, 2), { share: false });
  lsSet(LAST_BACKUP_KEY, new Date().toISOString());
}

function backupReminderHtml() {
  const now = Date.now();
  const last = lsGet(LAST_BACKUP_KEY);
  if (!backupDue({ hasData: allRecords().length > 0, lastBackupAt: last, remindAfter: lsGet(REMIND_AFTER_KEY), now })) return '';
  return `<div class="banner" role="alert"><span>Last backup: ${backupAgo(last, now)}. Export now.</span>` +
    `<span class="banner-actions"><button class="primary" data-act="backup-export">Export</button> ` +
    `<button data-act="backup-later">Remind me tomorrow</button></span></div>`;
}

function backupStatusText() {
  return `Last backup: ${backupLastText(lsGet(LAST_BACKUP_KEY), Date.now())}.`;
}

function remindTomorrow() { lsSet(REMIND_AFTER_KEY, backupRemindAfter(Date.now())); }
