// Jacks or Better video poker, 9/6 paytable. Pure logic, no DOM: the page imports it and
// api/jacks-or-better.test.mjs tests it. Cards are 0-51: rank = c % 13 (0 = 2 ... 12 = ace), suit = floor(c / 13).

export const SUITS = ['♣', '♦', '♥', '♠'];
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const MIN_BET = 1;
export const MAX_BET = 5;
/** What a session starts with, and what "add" adds, until the player picks an amount. */
export const BUY_IN = 100;

/** Hand ranks, best first, with the name shown to the player and the pay per coin (9/6 table). */
export const HANDS = [
  { key: 'royal', name: 'Royal flush', pay: 250 },
  { key: 'straightFlush', name: 'Straight flush', pay: 50 },
  { key: 'four', name: 'Four of a kind', pay: 25 },
  { key: 'fullHouse', name: 'Full house', pay: 9 },
  { key: 'flush', name: 'Flush', pay: 6 },
  { key: 'straight', name: 'Straight', pay: 4 },
  { key: 'three', name: 'Three of a kind', pay: 3 },
  { key: 'twoPair', name: 'Two pair', pay: 2 },
  { key: 'jacks', name: 'Jacks or better', pay: 1 },
  { key: 'none', name: 'No win', pay: 0 },
];

/**
 * Expected share of hands under optimal play on 9/6 Jacks or Better (return 99.54%).
 * Published figures, shown beside the player's own counts. `none` is what is left over.
 */
export const EXPECTED = {
  royal: 0.000025, straightFlush: 0.000109, four: 0.002360, fullHouse: 0.011512, flush: 0.011010,
  straight: 0.011229, three: 0.074449, twoPair: 0.129279, jacks: 0.214585, none: 0.545442,
};

/** @param {string} key @returns {{ key: string, name: string, pay: number }} */
export const handInfo = (key) => HANDS.find((h) => h.key === key) || HANDS[HANDS.length - 1];

/** Coins won for a hand at a bet of 1-5. A royal flush at five coins pays 800 per coin. */
export function payout(key, bet) {
  if (key === 'royal' && bet === MAX_BET) return 800 * bet;
  return handInfo(key).pay * bet;
}

/** @param {number[]} cards five cards @returns {string} a key of HANDS */
export function evaluate(cards) {
  const ranks = cards.map((c) => c % 13).sort((a, b) => a - b);
  const flush = cards.every((c) => Math.floor(c / 13) === Math.floor(cards[0] / 13));
  const counts = new Map();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  const groups = [...counts.values()].sort((a, b) => b - a);
  const distinct = counts.size === 5;
  const wheel = distinct && ranks.join() === '0,1,2,3,12';
  const straight = distinct && (ranks[4] - ranks[0] === 4 || wheel);
  if (straight && flush) return ranks[0] === 8 ? 'royal' : 'straightFlush';
  if (groups[0] === 4) return 'four';
  if (groups[0] === 3 && groups[1] === 2) return 'fullHouse';
  if (flush) return 'flush';
  if (straight) return 'straight';
  if (groups[0] === 3) return 'three';
  if (groups[0] === 2 && groups[1] === 2) return 'twoPair';
  if (groups[0] === 2) {
    for (const [r, n] of counts) if (n === 2 && r >= 9) return 'jacks';
  }
  return 'none';
}

/**
 * Uniform integer in [0, n) from the browser's secure random source, without modulo bias.
 * @param {number} n
 */
export function secureInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % n;
}

/** A freshly shuffled deck. @param {(n: number) => number} [rand] integer in [0, n) */
export function shuffledDeck(rand = secureInt) {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Deal five cards; the rest of the shuffled deck stays in `deck` for the draw. */
export function deal(rand = secureInt) {
  const deck = shuffledDeck(rand);
  return { hand: deck.slice(0, 5), deck: deck.slice(5) };
}

/**
 * Replace every card not held with the next card from the deck.
 * @param {number[]} hand @param {boolean[]} held @param {number[]} deck
 * @returns {number[]}
 */
export function draw(hand, held, deck) {
  let next = 0;
  return hand.map((c, i) => (held[i] ? c : deck[next++]));
}

/** @param {boolean[]} held @returns {number} bit i set when card i was held */
export const heldMask = (held) => held.reduce((m, h, i) => (h ? m | (1 << i) : m), 0);

/** The mask saved in a record, back as one boolean per card. The only place the two forms meet. */
export const heldFromMask = (mask) => [0, 1, 2, 3, 4].map((i) => (mask & (1 << i)) !== 0);

/** @param {string} card e.g. "A♠" */
export const cardName = (c) => RANKS[c % 13] + SUITS[Math.floor(c / 13)];

/**
 * @typedef {{ id: string, at: number, offset: number, sessionId: string | null, bet: number, dealt: number[],
 *   held: number, final: number[], rank: string, won: number }} Hand
 * `coach` on a hand is the coach's verdict (best hold mask, best play, your play), absent when it was off.
 * `flag` on a hand is true when the player marked it for review, absent otherwise.
 * `cap` on a session is the most hands it may hold, or null for no limit.
 * @typedef {{ id: string, at: number, offset: number, endedAt: number | null, updatedAt: number, coach: boolean, cap: number | null }} Session
 * A buy-in is money put in during a session: its first one is the starting bankroll.
 * @typedef {{ id: string, at: number, offset: number, sessionId: string | null, amount: number }} BuyIn
 */

/**
 * Everything the page shows about the player's history, derived from the records alone.
 * @param {Hand[]} hands @param {BuyIn[]} buyIns
 */
export function computeStats(hands, buyIns) {
  const ordered = [...hands].sort((a, b) => a.at - b.at);
  const counts = Object.fromEntries(HANDS.map((h) => [h.key, 0]));
  let wagered = 0, returned = 0, biggest = 0, wins = 0, maxBetHands = 0;
  let streak = 0, longestLosing = 0, peak = 0, low = 0, running = 0;
  for (const h of ordered) {
    counts[h.rank] = (counts[h.rank] || 0) + 1;
    wagered += h.bet;
    returned += h.won;
    if (h.bet === MAX_BET) maxBetHands++;
    if (h.won > biggest) biggest = h.won;
    if (h.won > 0) { wins++; streak = 0; } else { streak++; if (streak > longestLosing) longestLosing = streak; }
    running += h.won - h.bet;
    if (running > peak) peak = running;
    if (running < low) low = running;
  }
  const deposited = buyIns.reduce((s, b) => s + b.amount, 0);
  const n = ordered.length;
  return {
    hands: n, wagered, returned, net: returned - wagered, deposited,
    balance: deposited + returned - wagered,
    returnPct: wagered ? (returned / wagered) * 100 : null,
    winPct: n ? (wins / n) * 100 : null,
    avgBet: n ? wagered / n : null,
    biggest, maxBetHands, counts, longestLosing, currentLosing: streak, peak, low,
  };
}

export const SCHEMA = 7;
/** A hand dealt this long after the previous one starts a new session. */
export const SESSION_GAP = 6 * 3600 * 1000;
/** The id in backup files. It predates the page's move to /jacks-or-better/ and stays so old backups still import. */
export const APP = 'video-poker';

const isCard = (c) => Number.isInteger(c) && c >= 0 && c < 52;
const isHands = (a) => Array.isArray(a) && a.length === 5 && a.every(isCard) && new Set(a).size === 5;

/** Keep a record only if it is well formed and consistent; recompute what can be recomputed. */
function cleanHand(h) {
  if (!h || typeof h.id !== 'string' || !h.id) return null;
  if (!Number.isFinite(h.at) || !Number.isInteger(h.bet) || h.bet < MIN_BET || h.bet > MAX_BET) return null;
  if (!isHands(h.dealt) || !isHands(h.final)) return null;
  const held = Number.isInteger(h.held) && h.held >= 0 && h.held < 32 ? h.held : null;
  if (held === null) return null;
  if (heldFromMask(held).some((on, i) => on && h.dealt[i] !== h.final[i])) return null;
  const rank = evaluate(h.final);
  return { id: h.id, at: h.at, offset: Number.isFinite(h.offset) ? h.offset : 0,
    sessionId: typeof h.sessionId === 'string' && h.sessionId ? h.sessionId : null, bet: h.bet,
    dealt: h.dealt.slice(), held, final: h.final.slice(), rank, won: payout(rank, h.bet), ...cleanCoach(h.coach),
    ...(h.flag === true ? { flag: true } : {}) };
}

/** The coach's verdict on a hand, kept only if it is well formed. Hands played without the coach have none. */
function cleanCoach(c) {
  if (!c || typeof c.ok !== 'boolean' || !Number.isInteger(c.best) || c.best < 0 || c.best > 31) return {};
  if (typeof c.play !== 'string' || !c.play || c.play.length > 40) return {};
  const mine = typeof c.mine === 'string' && c.mine.length <= 40 ? c.mine : null;
  const alt = typeof c.alt === 'string' && c.alt && c.alt.length <= 40 ? { alt: c.alt } : {};
  const num = (k) => (Number.isFinite(c[k]) && c[k] >= 0 && c[k] <= 800 ? { [k]: c[k] } : {});
  return { coach: { ok: c.ok, best: c.best, play: c.play, mine, ...alt, ...num('ev'), ...num('bestEv'), ...num('loss') } };
}

/** The most hands a session may hold. */
export const MAX_CAP = 9999;

/** A whole number from 1 to `max` from the page's input or a saved record, else null. */
function parseWhole(v, max) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

/** A hand limit from the page's input or a saved record: a whole number from 1 to MAX_CAP, else null (no limit). */
export const parseCap = (v) => parseWhole(v, MAX_CAP);

/** The most a session can start with or add at once. */
export const MAX_BANKROLL = 1000000;

/** A bankroll from the page's input: a whole number of dollars from 1 to MAX_BANKROLL, else null. */
export const parseBankroll = (v) => parseWhole(v, MAX_BANKROLL);

function cleanSession(x) {
  if (!x || typeof x.id !== 'string' || !x.id || !Number.isFinite(x.at)) return null;
  const endedAt = Number.isFinite(x.endedAt) && x.endedAt >= x.at ? x.endedAt : null;
  return { id: x.id, at: x.at, offset: Number.isFinite(x.offset) ? x.offset : 0, endedAt,
    updatedAt: Number.isFinite(x.updatedAt) ? x.updatedAt : (endedAt ?? x.at), coach: x.coach === true, cap: Number.isInteger(x.cap) ? parseCap(x.cap) : null,
    ...cleanWorth(x.worth) };
}

/** What an ended session's hands were worth, in dollars, kept only if it is well formed. */
function cleanWorth(w) {
  const money = (v) => Number.isFinite(v) && Math.abs(v) <= 1e7;
  if (!w || !Number.isInteger(w.n) || w.n < 0 || w.n > MAX_CAP * 10 || !money(w.expected) || !money(w.best)) return {};
  return { worth: { n: w.n, expected: w.expected, best: w.best } };
}

function cleanBuyIn(b) {
  if (!b || typeof b.id !== 'string' || !b.id) return null;
  if (!Number.isFinite(b.at) || !Number.isInteger(b.amount) || b.amount <= 0) return null;
  return { id: b.id, at: b.at, offset: Number.isFinite(b.offset) ? b.offset : 0,
    sessionId: typeof b.sessionId === 'string' && b.sessionId ? b.sessionId : null, amount: b.amount };
}

/**
 * One step per schema bump, keyed by the schema it upgrades from. Add `N: (d) => ...` returning the
 * shape of schema N+1 whenever SCHEMA goes up, with a fixture file and a test (ADR 0005).
 */
const UPGRADES = {
  // Schema 1 had no sessions: its hands load outside any session.
  1: (d) => ({ ...d, schema: 2, sessions: Array.isArray(d.sessions) ? d.sessions : [] }),
  // Schema 3 added the coach: sessions say whether it was on, hands may carry its verdict. Older sessions had it off.
  // Schema 4 added the hand limit on sessions. Older sessions had none.
  // Schema 5 lets a hand carry `flag`. Older hands have none, which means not flagged, so nothing to change.
  4: (d) => ({ ...d, schema: 5 }),
  // Schema 6 made money belong to a session: each buy-in names its session. Older buy-ins go to the session they
  // fall inside, else the first one that started after them. Money left over between sessions no longer carries.
  // Schema 7 lets an ended session carry `worth`, what its hands were worth. Older sessions have none, which means
  // not scored yet, so nothing to change.
  6: (d) => ({ ...d, schema: 7 }),
  5: (d) => ({ ...d, schema: 6, buyins: assignBuyIns(Array.isArray(d.buyins) ? d.buyins : [], Array.isArray(d.sessions) ? d.sessions : []) }),
  3: (d) => ({ ...d, schema: 4, sessions: (Array.isArray(d.sessions) ? d.sessions : []).map((x) => ({ ...x, cap: null })) }),
  2: (d) => ({ ...d, schema: 3, sessions: (Array.isArray(d.sessions) ? d.sessions : []).map((x) => ({ ...x, coach: false })) }),
};

/**
 * Give buy-ins from before sessions owned money the session they belong to. Only buy-ins with no `sessionId` at all
 * are touched: `null` means they were looked at and belong to none, so they stay that way. Used by the schema 5 to 6
 * upgrade and when stored records are loaded.
 */
export function assignBuyIns(buys, sessions) {
  const sorted = sessions.filter((x) => x && Number.isFinite(x.at)).sort((a, b) => a.at - b.at);
  const inside = (t) => sorted.filter((x) => x.at <= t && (!Number.isFinite(x.endedAt) || t <= x.endedAt)).pop();
  return buys.map((b) => {
    if (!b || b.sessionId !== undefined) return b;
    const home = Number.isFinite(b.at) ? inside(b.at) || sorted.find((x) => x.at > b.at) : null;
    return { ...b, sessionId: home ? home.id : null };
  });
}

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
 * Validate a backup file before anything is written. Throws a message fit to show the player.
 * Malformed records are dropped; payouts and hand ranks are recomputed from the cards.
 * @param {any} data parsed JSON
 * @returns {{ hands: Hand[], buyIns: BuyIn[], sessions: Session[], settings: { bet?: number }, dropped: number }}
 */
export function parseBackup(data) {
  if (!data || typeof data !== 'object' || data.app !== APP) throw new Error('This file is not a video poker backup.');
  if (!Number.isInteger(data.schema) || data.schema < 1) throw new Error('This backup has no version number.');
  if (data.schema > SCHEMA) throw new Error('This backup is from a newer version. Open the newer page to import it.');
  const d = upgrade(data);
  const rawHands = Array.isArray(d.hands) ? d.hands : [];
  const rawBuyIns = Array.isArray(d.buyins) ? d.buyins : [];
  const rawSessions = Array.isArray(d.sessions) ? d.sessions : [];
  const sessions = rawSessions.map(cleanSession).filter(Boolean);
  const hands = rawHands.map(cleanHand).filter(Boolean);
  const buyIns = rawBuyIns.map(cleanBuyIn).filter(Boolean);
  const bet = d.settings && Number.isInteger(d.settings.bet) && d.settings.bet >= MIN_BET && d.settings.bet <= MAX_BET
    ? d.settings.bet : undefined;
  return { hands, buyIns, sessions, settings: { bet },
    dropped: rawHands.length - hands.length + rawBuyIns.length - buyIns.length + rawSessions.length - sessions.length };
}

/** Merge by id: importing the same file twice adds nothing. Records never change once saved. */
export function mergeById(existing, incoming) {
  const seen = new Set(existing.map((r) => r.id));
  return incoming.filter((r) => !seen.has(r.id));
}

/** Sessions to write when merging: new ones, and ones the file has a later copy of. */
export function mergeSessions(existing, incoming) {
  const have = new Map(existing.map((r) => [r.id, r]));
  return incoming.filter((r) => !have.has(r.id) || have.get(r.id).updatedAt < r.updatedAt);
}

/** The session still open, if any: the latest one that has not ended. @param {Session[]} sessions */
export function activeSession(sessions) {
  let best = null;
  for (const s of sessions) if (s.endedAt === null && (!best || s.at > best.at)) best = s;
  return best;
}

/** When a session last saw action: its latest hand, or its start. */
export function lastActivity(session, hands) {
  return hands.reduce((m, h) => (h.sessionId === session.id && h.at > m ? h.at : m), session.at);
}

/** Stats for one session from its own hands, plus its dates. */
function statsFor(session, mine) {
  const last = lastActivity(session, mine);
  return { ...computeStats(mine, []), startedAt: session.at, endedAt: session.endedAt, lastAt: last,
    ms: (session.endedAt ?? last) - session.at };
}

/** Stats for one session, plus its dates. @param {Session} session @param {Hand[]} hands */
export function sessionStats(session, hands) {
  return statsFor(session, hands.filter((h) => h.sessionId === session.id));
}

/** Every session with its stats, newest first, in one pass over the hands. */
export function sessionRows(sessions, hands) {
  const by = new Map();
  for (const h of hands) { if (!by.has(h.sessionId)) by.set(h.sessionId, []); by.get(h.sessionId).push(h); }
  return [...sessions].sort((a, b) => b.at - a.at).map((x) => ({ session: x, stats: statsFor(x, by.get(x.id) || []) }));
}

/** A copy of the session, ended at `at`. */
export function closeSession(session, at, now) {
  return { ...session, endedAt: Math.max(at, session.at), updatedAt: now };
}

/**
 * Which session a deal at `now` belongs to. Continues the open session unless it has been idle
 * longer than SESSION_GAP or has reached its hand limit, which closes it (at its last hand) and opens a new one.
 * `options` are the choices for a new session (`coach`, `cap`, and `bankroll` with `buyInId` for its starting
 * buy-in); an open session keeps its own. `buyIns` are the buy-in records to save, one when a session opens.
 * `changes` are the session records to save.
 * @param {Session[]} sessions @param {Hand[]} hands @param {number} now @param {string} id id for a new session
 * @param {number} [offset]
 */
export function planDeal(sessions, hands, now, id, offset = 0, options = {}) {
  const { coach = false, cap = null, bankroll = null, buyInId = '' } = options;
  const cur = activeSession(sessions);
  const changes = [];
  const buyIns = [];
  let session = cur;
  if (cur) {
    const lastAt = lastActivity(cur, hands);
    if (now - lastAt > SESSION_GAP || isFull(cur, hands)) { changes.push(closeSession(cur, lastAt, now)); session = null; }
  }
  if (!session) {
    session = { id, at: now, offset, endedAt: null, updatedAt: now, coach, cap: parseCap(cap) };
    changes.push(session);
    const amount = parseBankroll(bankroll);
    if (amount) buyIns.push({ id: buyInId, at: now, offset, sessionId: id, amount });
  }
  return { session, changes, buyIns };
}

/** Whether a deal at `now` would open a new session, the only time the coach and hand limit can be set. */
export function startsSession(sessions, hands, now) {
  return planDeal(sessions, hands, now, '').changes.some((x) => x.endedAt === null);
}

/** The money put into a session: its starting bankroll first, then anything added. @param {BuyIn[]} buyIns */
export const sessionBuyIns = (session, buyIns) => buyIns.filter((b) => b.sessionId === session.id).sort((a, b) => a.at - b.at);

/** The hands the player flagged for review, newest first. */
export function flaggedHands(hands) {
  return hands.filter((h) => h.flag === true).sort((a, b) => b.at - a.at);
}

/** How many hands were played in a session. */
export const sessionHandCount = (session, hands) => hands.reduce((n, h) => (h.sessionId === session.id ? n + 1 : n), 0);

/** True when a session has a hand limit and has played that many hands. */
const isFull = (session, hands) => session.cap !== null && session.cap !== undefined && sessionHandCount(session, hands) >= session.cap;

/**
 * The open session ended at its last hand, if it has played as many hands as its limit allows.
 * Call after each finished hand. Returns null when there is nothing to end.
 */
export function endIfFull(sessions, hands, now) {
  const cur = activeSession(sessions);
  return cur && isFull(cur, hands) ? closeSession(cur, lastActivity(cur, hands), now) : null;
}

/** The open session ended at its last hand, or null if none is open. */
export function endCurrent(sessions, hands, now) {
  const cur = activeSession(sessions);
  return cur ? closeSession(cur, lastActivity(cur, hands), now) : null;
}

/** True when both times fall on the same calendar day on this device. */
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * The open session ended at its last hand, if the player has come back on a new calendar day and
 * at least SESSION_GAP has passed since then. Returns null when there is nothing to end.
 * Meant for when the page returns to the foreground; the caller skips it while a hand is in play.
 */
export function endIfStale(sessions, hands, now) {
  const cur = activeSession(sessions);
  if (!cur) return null;
  const lastAt = lastActivity(cur, hands);
  if (now - lastAt < SESSION_GAP || sameDay(lastAt, now)) return null;
  return closeSession(cur, lastAt, now);
}

/** The session the stats show: the one picked, else the open one, else the latest, else none. */
export function shownSession(sessions, pickedId) {
  return sessions.find((x) => x.id === pickedId) || activeSession(sessions)
    || [...sessions].sort((a, b) => b.at - a.at)[0] || null;
}

/** @param {'all' | 'session'} scope */
export function scopeHands(hands, scope, shown) {
  if (scope === 'all') return hands;
  return shown ? hands.filter((h) => h.sessionId === shown.id) : [];
}

/**
 * A session taken out of the records, along with its hands and its buy-ins, which mean nothing without it.
 * Nothing passed in is changed. `removed` lists the ids to delete from storage.
 * @template {{ id: string, sessionId?: string | null }} H
 * @template {{ id: string, sessionId?: string | null }} B
 * @param {Session[]} sessions @param {H[]} hands @param {B[]} buyIns @param {string} id
 */
export function removeSession(sessions, hands, buyIns, id) {
  const gone = (/** @type {{ sessionId?: string | null }} */ r) => r.sessionId === id;
  return {
    sessions: sessions.filter((s) => s.id !== id),
    hands: hands.filter((h) => !gone(h)),
    buyIns: buyIns.filter((b) => !gone(b)),
    removed: {
      sessions: sessions.filter((s) => s.id === id).map((s) => s.id),
      hands: hands.filter(gone).map((h) => h.id),
      buyIns: buyIns.filter(gone).map((b) => b.id),
    },
  };
}

/** A list with each item added, or replaced when its id is already there. */
export function upsertById(list, items) {
  const next = new Map(list.map((r) => [r.id, r]));
  for (const r of items) next.set(r.id, r);
  return [...next.values()];
}

/**
 * @typedef {{ hand: number[], deck: number[], bet: number, at: number, held: boolean[], sessionId: string | null, coach: boolean, flag: boolean }} Round
 */

/** Start a hand: deal five cards and keep the rest of the deck for the draw. @returns {Round} */
export function newRound(bet, sessionId, now, rand = secureInt, coach = false) {
  const { hand, deck } = deal(rand);
  return { hand, deck, bet, at: now, held: [false, false, false, false, false], sessionId, coach, flag: false };
}

/** Draw and score a round into the record that is saved. `verdict` is the coach's, when it was on. @param {Round} round */
export function finishRound(round, id, offset = 0, verdict = null) {
  const final = draw(round.hand, round.held, round.deck);
  const rank = evaluate(final);
  return { id, at: round.at, offset, sessionId: round.sessionId, bet: round.bet, dealt: round.hand,
    held: heldMask(round.held), final, rank, won: payout(rank, round.bet), ...(verdict ? { coach: verdict } : {}),
    ...(round.flag ? { flag: true } : {}) };
}

/** A hand in play, as stored so a reload cannot be used to deal again. @param {Round} round */
export const roundToJson = (round) => JSON.stringify(round);

/** The stored hand in play, or null when it is missing or not a real deal. @returns {Round | null} */
export function roundFromJson(text) {
  let p;
  try { p = JSON.parse(text || 'null'); } catch { return null; }
  if (!p || !Array.isArray(p.hand) || p.hand.length !== 5 || !Array.isArray(p.deck) || p.deck.length !== 47) return null;
  const all = [...p.hand, ...p.deck];
  if (!all.every(isCard) || new Set(all).size !== 52) return null;
  if (!Number.isInteger(p.bet) || p.bet < MIN_BET || p.bet > MAX_BET) return null;
  if (!Array.isArray(p.held) || p.held.length !== 5) return null;
  return { hand: p.hand, deck: p.deck, bet: p.bet, at: Number.isFinite(p.at) ? p.at : Date.now(), held: p.held.map(Boolean),
    sessionId: typeof p.sessionId === 'string' ? p.sessionId : null, coach: p.coach === true, flag: p.flag === true };
}
