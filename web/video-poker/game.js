// Jacks or Better video poker, 9/6 paytable. Pure logic, no DOM: the page imports it and
// api/video-poker.test.mjs tests it. Cards are 0-51: rank = c % 13 (0 = 2 ... 12 = ace), suit = floor(c / 13).

export const SUITS = ['♣', '♦', '♥', '♠'];
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const MIN_BET = 1;
export const MAX_BET = 5;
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

/** @param {string} card e.g. "A♠" */
export const cardName = (c) => RANKS[c % 13] + SUITS[Math.floor(c / 13)];

/**
 * @typedef {{ id: string, at: number, offset: number, bet: number, dealt: number[], held: number,
 *   final: number[], rank: string, won: number }} Hand
 * @typedef {{ id: string, at: number, offset: number, amount: number }} BuyIn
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

export const SCHEMA = 1;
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
  for (let i = 0; i < 5; i++) if (held & (1 << i) && h.dealt[i] !== h.final[i]) return null;
  const rank = evaluate(h.final);
  return { id: h.id, at: h.at, offset: Number.isFinite(h.offset) ? h.offset : 0, bet: h.bet,
    dealt: h.dealt.slice(), held, final: h.final.slice(), rank, won: payout(rank, h.bet) };
}

function cleanBuyIn(b) {
  if (!b || typeof b.id !== 'string' || !b.id) return null;
  if (!Number.isFinite(b.at) || !Number.isInteger(b.amount) || b.amount <= 0) return null;
  return { id: b.id, at: b.at, offset: Number.isFinite(b.offset) ? b.offset : 0, amount: b.amount };
}

/** Bring an older backup up to the current schema. Schema 1 is the first, so nothing to change yet. */
function upgrade(data) { return data; }

/**
 * Validate a backup file before anything is written. Throws a message fit to show the player.
 * Malformed records are dropped; payouts and hand ranks are recomputed from the cards.
 * @param {any} data parsed JSON
 * @returns {{ hands: Hand[], buyIns: BuyIn[], settings: { bet?: number }, dropped: number }}
 */
export function parseBackup(data) {
  if (!data || typeof data !== 'object' || data.app !== APP) throw new Error('This file is not a video poker backup.');
  if (!Number.isInteger(data.schema) || data.schema < 1) throw new Error('This backup has no version number.');
  if (data.schema > SCHEMA) throw new Error('This backup is from a newer version. Open the newer page to import it.');
  const d = upgrade(data);
  const rawHands = Array.isArray(d.hands) ? d.hands : [];
  const rawBuyIns = Array.isArray(d.buyins) ? d.buyins : [];
  const hands = rawHands.map(cleanHand).filter(Boolean);
  const buyIns = rawBuyIns.map(cleanBuyIn).filter(Boolean);
  const bet = d.settings && Number.isInteger(d.settings.bet) && d.settings.bet >= MIN_BET && d.settings.bet <= MAX_BET
    ? d.settings.bet : undefined;
  return { hands, buyIns, settings: { bet }, dropped: rawHands.length - hands.length + rawBuyIns.length - buyIns.length };
}

/** Merge by id: importing the same file twice adds nothing. Records never change once saved. */
export function mergeById(existing, incoming) {
  const seen = new Set(existing.map((r) => r.id));
  return incoming.filter((r) => !seen.has(r.id));
}

/** @param {Hand[]} hands CSV of every hand, as an optional extra beside the JSON backup. */
export function toCsv(hands) {
  const rows = [['time', 'bet', 'dealt', 'held', 'final', 'result', 'won']];
  for (const h of [...hands].sort((a, b) => a.at - b.at)) {
    rows.push([new Date(h.at).toISOString(), h.bet, h.dealt.map(cardName).join(' '),
      h.dealt.filter((_, i) => h.held & (1 << i)).map(cardName).join(' '),
      h.final.map(cardName).join(' '), handInfo(h.rank).name, h.won]);
  }
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}
