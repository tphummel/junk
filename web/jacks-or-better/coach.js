// Coach: scores which cards you held against the optimal Jacks or Better strategy (full pay, five coins).
// api/jacks-or-better.test.mjs tests it. Cards are 0-51 as in game.js: rank = c % 13 (0 = 2 ... 12 = ace), suit = floor(c / 13).
import { evaluate, HANDS, heldFromMask } from './game.js';

/**
 * Every play on the strategy list, best first, with the average return per coin. A hold that matches no
 * play here is never correct. `Garbage` is holding nothing.
 */
export const PLAYS = [
  { key: 'royal', name: 'Dealt royal flush', value: 800 },
  { key: 'straightFlush', name: 'Dealt straight flush', value: 50 },
  { key: 'four', name: 'Dealt four of a kind', value: 25 },
  { key: 'royal4', name: '4 to a royal flush', value: 18.3617 },
  { key: 'fullHouse', name: 'Dealt full house', value: 9 },
  { key: 'flush', name: 'Dealt flush', value: 6 },
  { key: 'three', name: '3 of a kind', value: 4.3025 },
  { key: 'straight', name: 'Dealt straight', value: 4 },
  { key: 'sf4', name: '4 to a straight flush', value: 3.5319 },
  { key: 'twoPair', name: 'Two pair', value: 2.5957 },
  { key: 'highPair', name: 'High pair', value: 1.5365 },
  { key: 'royal3', name: '3 to a royal flush', value: 1.2868 },
  { key: 'flush4', name: '4 to a flush', value: 1.2766 },
  { key: 'tjqk', name: 'Unsuited 10 J Q K', value: 0.8723 },
  { key: 'lowPair', name: 'Low pair', value: 0.8237 },
  { key: 'outside4', name: '4 to an outside straight with 0 to 2 high cards', value: 0.6809 },
  { key: 'sf3a', name: '3 to a straight flush (type 1)', value: 0.6318 },
  { key: 'suitedQJ', name: 'Suited Q J', value: 0.6004 },
  { key: 'inside4h', name: '4 to an inside straight, 4 high cards', value: 0.5957 },
  { key: 'suitedKQJ', name: 'Suited K Q or K J', value: 0.5821 },
  { key: 'suitedAx', name: 'Suited A K, A Q or A J', value: 0.5678 },
  { key: 'inside3h', name: '4 to an inside straight, 3 high cards', value: 0.5319 },
  { key: 'sf3b', name: '3 to a straight flush (type 2)', value: 0.5162 },
  { key: 'jqkOff', name: 'Unsuited J Q K', value: 0.5005 },
  { key: 'jqOff', name: 'Unsuited J Q', value: 0.4980 },
  { key: 'suitedTJ', name: 'Suited 10 J', value: 0.4968 },
  { key: 'kingOff', name: '2 unsuited high cards, king highest', value: 0.4862 },
  { key: 'suitedTQ', name: 'Suited 10 Q', value: 0.4825 },
  { key: 'aceOff', name: '2 unsuited high cards, ace highest', value: 0.4743 },
  { key: 'jOnly', name: 'J only', value: 0.4713 },
  { key: 'suitedTK', name: 'Suited 10 K', value: 0.4682 },
  { key: 'qOnly', name: 'Q only', value: 0.4681 },
  { key: 'kOnly', name: 'K only', value: 0.4649 },
  { key: 'aOnly', name: 'A only', value: 0.4640 },
  { key: 'sf3c', name: '3 to a straight flush (type 3)', value: 0.4431 },
  { key: 'garbage', name: 'Discard everything', value: 0.3597 },
];
const PLAY = new Map(PLAYS.map((p) => [p.key, p]));
/** @param {string} key @returns {{ key: string, name: string, value: number } | undefined} */
export const playInfo = (key) => PLAY.get(key);

const rankOf = (c) => c % 13;
const suitOf = (c) => Math.floor(c / 13);
const isHigh = (r) => r >= 9;
const sameSuit = (cards) => cards.every((c) => suitOf(c) === suitOf(cards[0]));

/** Ranks that would complete a straight from these held ranks (ace counts low and high). */
function straightOuts(ranks) {
  const outs = new Set();
  for (let start = -1; start <= 8; start++) {
    const window = [0, 1, 2, 3, 4].map((i) => (start + i === -1 ? 12 : start + i));
    if (!ranks.every((r) => window.includes(r))) continue;
    for (const r of window) if (!ranks.includes(r)) outs.add(r);
  }
  return outs.size;
}

/** Type 1, 2 or 3 of three suited cards that are close enough for a straight flush; null if not. */
function sfThreeType(ranks) {
  const hasAce = ranks.includes(12);
  const low = ranks.map((r) => (r === 12 ? -1 : r));
  if (hasAce) {
    // An ace that is not part of a royal can only play low.
    return Math.max(...low) - Math.min(...low) + 1 <= 5 ? 2 : null;
  }
  const spread = Math.max(...ranks) - Math.min(...ranks) + 1;
  if (spread > 5) return null;
  const gaps = spread - 3;
  const high = ranks.filter(isHigh).length;
  if (ranks.every((r) => r <= 2)) return 2; // 2-3-4
  if (high >= gaps) return 1;
  if (gaps === 1 || high === 1) return 2;
  return 3;
}

/**
 * Which play on the list is holding exactly these cards, or null when the list never plays it.
 * @param {number[]} cards the held cards @returns {string | null} a key of PLAYS
 */
export function classify(cards) {
  const n = cards.length;
  const ranks = cards.map(rankOf);
  const suited = n > 0 && sameSuit(cards);
  const high = ranks.filter(isHigh).length;
  if (n === 0) return 'garbage';
  if (n === 1) return ['jOnly', 'qOnly', 'kOnly', 'aOnly'][ranks[0] - 9] || null;
  if (n === 2) {
    const [a, b] = ranks.slice().sort((x, y) => x - y);
    if (a === b) return isHigh(a) ? 'highPair' : 'lowPair';
    if (isHigh(a) && isHigh(b)) {
      if (suited) return b === 12 ? 'suitedAx' : a === 9 && b === 10 ? 'suitedQJ' : 'suitedKQJ';
      return a === 9 && b === 10 ? 'jqOff' : b === 12 ? 'aceOff' : 'kingOff';
    }
    if (suited && a === 8 && b >= 9 && b <= 11) return ['suitedTJ', 'suitedTQ', 'suitedTK'][b - 9];
    return null;
  }
  const counts = new Map();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  const groups = [...counts.values()].sort((x, y) => y - x);
  if (n === 3) {
    if (groups[0] === 3) return 'three';
    if (!suited || counts.size < 3) {
      const sorted = ranks.slice().sort((x, y) => x - y).join();
      return sorted === '9,10,11' ? 'jqkOff' : null;
    }
    if (ranks.every((r) => r >= 8)) return 'royal3';
    const t = sfThreeType(ranks);
    return t === null ? null : ['sf3a', 'sf3b', 'sf3c'][t - 1];
  }
  if (n === 4) {
    if (groups[0] === 4) return 'four';
    if (groups[0] === 2 && groups[1] === 2) return 'twoPair';
    if (groups[0] > 1) return null;
    if (suited) {
      if (ranks.every((r) => r >= 8)) return 'royal4';
      return straightOuts(ranks) > 0 ? 'sf4' : 'flush4';
    }
    const outs = straightOuts(ranks);
    if (outs === 2) return ranks.slice().sort((x, y) => x - y).join() === '8,9,10,11' ? 'tjqk' : 'outside4';
    if (outs === 1) return high === 4 ? 'inside4h' : high === 3 ? 'inside3h' : null;
    return null;
  }
  const rank = evaluate(cards);
  if (['royal', 'straightFlush', 'fullHouse', 'flush', 'straight'].includes(rank)) return rank;
  return rank === 'four' ? 'four' : null;
}

/** Average return per coin of every hold of a hand: one entry per mask, `play` null when never played. */
export function listPlays(hand) {
  const out = [];
  for (let mask = 0; mask < 32; mask++) {
    const cards = hand.filter((_, i) => mask & (1 << i));
    const key = classify(cards);
    out.push({ mask, key, value: key ? PLAY.get(key).value : -1 });
  }
  return out;
}

// ---- exact return, used only to settle close calls ------------------------------------------

const PAY = Object.fromEntries(HANDS.map((h) => [h.key, h.key === 'royal' ? 800 : h.pay]));
/** What a royal flush pays per coin while a return is being scored: 800 at five coins, 250 at fewer. Reset after each scoring. */
let royalPay = 800;

/** Pays for five cards, a quicker copy of `evaluate` for the many hands a close call has to score. */
function fastPay(c0, c1, c2, c3, c4) {
  const cs = [c0, c1, c2, c3, c4];
  const cnt = new Uint8Array(13);
  let mask = 0;
  for (const c of cs) { const r = c % 13; cnt[r]++; mask |= 1 << r; }
  const flush = cs.every((c) => ((c / 13) | 0) === ((c0 / 13) | 0));
  let pairs = 0; let trips = 0; let quads = 0; let highPair = false;
  for (let r = 0; r < 13; r++) {
    if (cnt[r] === 2) { pairs++; if (r >= 9) highPair = true; } else if (cnt[r] === 3) trips++; else if (cnt[r] === 4) quads++;
  }
  const distinct = pairs + trips + quads === 0;
  let straight = false; let royal = false;
  if (distinct) {
    const lo = 31 - Math.clz32(mask & -mask);
    straight = mask >> lo === 31 || mask === 0b1000000001111;
    royal = mask === 0b1111100000000;
  }
  if (straight && flush) return royal ? royalPay : PAY.straightFlush;
  if (quads) return PAY.four;
  if (trips && pairs) return PAY.fullHouse;
  if (flush) return PAY.flush;
  if (straight) return PAY.straight;
  if (trips) return PAY.three;
  if (pairs === 2) return PAY.twoPair;
  if (pairs === 1 && highPair) return PAY.jacks;
  return 0;
}

/**
 * Exact average return per coin of holding the cards in `mask`, over every possible draw.
 * Cheap for a hold of one or more cards; holding nothing scores 1.5 million draws. `royal` is what a royal flush
 * pays per coin: 800 at five coins (the default), 250 at one to four.
 */
export function exactReturn(hand, mask, royal = 800) {
  const kept = hand.filter((_, i) => mask & (1 << i));
  const used = new Set(hand);
  const deck = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const need = 5 - kept.length;
  const k = [...kept, 0, 0, 0, 0, 0];
  let total = 0; let count = 0;
  const n = deck.length;
  const go = (from, depth) => {
    if (depth === need) { total += fastPay(k[0], k[1], k[2], k[3], k[4]); count++; return; }
    for (let i = from; i < n; i++) { k[kept.length + depth] = deck[i]; go(i + 1, depth + 1); }
  };
  royalPay = royal;
  try { go(0, 0); } finally { royalPay = 800; }
  return total / count;
}

/** How close two plays' listed returns must be before the exact return decides between them. */
const CLOSE = 0.12;
/** Plays this close to the top one are scored exactly to pick the best of them. */
const NEAR = 0.03;

/**
 * Judge the cards you held. `best` is the play to make; `ok` says whether yours was as good.
 * A hold the list never plays is wrong. When yours is listed but lower than the best and within
 * a whisker of it, the exact return of both decides, which covers the footnoted exceptions
 * (penalty cards that flip a close call).
 * @param {number[]} hand five dealt cards @param {boolean[]} held
 * `ev` is the exact average return per coin of your hold. A wrong hold also carries `bestEv`, the same for the best
 * hold, and `loss`, the difference.
 * @returns {{ ok: boolean, best: number, play: string, mine: string | null, alt?: string, ev: number, bestEv?: number, loss?: number }}
 */
export function judge(hand, held) {
  const plays = listPlays(hand);
  let top = plays[0];
  for (const p of plays) if (p.value > top.value) top = p;
  const mask = held.reduce((m, h, i) => (h ? m | (1 << i) : m), 0);
  const mine = plays[mask];
  // Plays within a whisker of the top one can swap places depending on penalty cards: score them exactly.
  const near = plays.filter((p) => p.key && p.mask !== 0 && p.value >= top.value - NEAR);
  if (mine.key && mask !== 0 && mine.value >= top.value - CLOSE && !near.includes(mine)) near.push(mine);
  // The list is the strategy to learn. Where penalty cards make a lower play slightly better, that is an
  // exception: playing it is never marked wrong, and the hand is flagged so the coach can point it out.
  let alt = null;
  let exactBest = null;
  if (near.length > 1 && top.mask !== 0) {
    const scored = near.map((p) => ({ ...p, ev: exactReturn(hand, p.mask) }));
    exactBest = scored[0];
    for (const p of scored) if (p.ev > exactBest.ev + 1e-9) exactBest = p;
    if (exactBest.value < top.value - 1e-9) alt = exactBest.key;
  }
  const r4 = (x) => Math.round(x * 10000) / 10000;
  const ev = r4(exactReturn(hand, mask));
  if (mine.value >= top.value - 1e-9) return { ok: true, best: mask, play: mine.key, mine: mine.key, ...(alt ? { alt } : {}), ev };
  if (alt && mask === exactBest.mask) return { ok: true, best: mask, play: mine.key, mine: mine.key, alt, ev };
  const bestEv = r4(exactReturn(hand, top.mask));
  return { ok: false, best: top.mask, play: top.key, mine: mine.key, ...(alt ? { alt } : {}), ev, bestEv,
    loss: Math.max(0, r4(bestEv - ev)) };
}

const round4 = (x) => Math.round(x * 10000) / 10000;

/**
 * What a hand was worth: the average return per coin of the hold you made (`ev`) and of the hold the strategy
 * list wanted (`bestEv`, never below `ev`), both at the pay of the bet placed, since a royal flush pays 800 a coin
 * only at five. Scoring a hand can take a fraction of a second, so the page does it in a worker.
 * @param {number[]} hand five dealt cards @param {number} mask the cards held @param {number} bet coins, 1 to 5
 * @returns {{ ev: number, bestEv: number }}
 */
export function handExpectation(hand, mask, bet = 5) {
  const v = judge(hand, heldFromMask(mask));
  if (bet === 5) return { ev: v.ev, bestEv: Math.max(v.ev, v.bestEv ?? v.ev) };
  const ev = round4(exactReturn(hand, mask, 250));
  return { ev, bestEv: v.ok ? ev : Math.max(ev, round4(exactReturn(hand, v.best, 250))) };
}

/**
 * What a set of hands was worth, in dollars: `expected` is your cards and your holds, `best` the same deals played by
 * the strategy list. A hand played at five coins with the coach on already carries its worth. Scoring a long session
 * takes seconds, so the page does it in a worker.
 * @param {{ dealt: number[], held: number, bet: number, coach?: { ev?: number, bestEv?: number } }[]} hands
 * @returns {{ n: number, expected: number, best: number }}
 */
export function sessionWorth(hands) {
  let expected = 0; let best = 0;
  for (const h of hands) {
    const c = h.coach;
    const e = h.bet === 5 && c && typeof c.ev === 'number' ? { ev: c.ev, bestEv: Math.max(c.ev, c.bestEv ?? c.ev) }
      : handExpectation(h.dealt, h.held, h.bet);
    expected += (e.ev - 1) * h.bet;
    best += (e.bestEv - 1) * h.bet;
  }
  return { n: hands.length, expected: round4(expected), best: round4(best) };
}

/** Whether a session's saved worth is current: it was scored over as many hands as the session has. */
export const worthKnown = (session, handCount) => handCount === 0 || (!!session.worth && session.worth.n === handCount);

/**
 * Expected against actual over the ended sessions in `sessions`. Open sessions are left out, and so are ended ones not
 * scored yet (`scored` says how many were). `actual` covers the same sessions, so the figures compare.
 * @param {{ id: string, endedAt: number | null, worth?: { n: number, expected: number, best: number } }[]} sessions
 * @param {{ sessionId: string | null, bet: number, won: number }[]} hands
 */
export function worthSummary(sessions, hands) {
  const by = new Map();
  for (const h of hands) by.set(h.sessionId, [...(by.get(h.sessionId) || []), h]);
  let ended = 0; let scored = 0; let expected = 0; let best = 0; let actual = 0;
  for (const s of sessions) {
    if (!s.endedAt) continue;
    ended++;
    const mine = by.get(s.id) || [];
    if (!worthKnown(s, mine.length)) continue;
    scored++;
    if (s.worth && mine.length) { expected += s.worth.expected; best += s.worth.best; }
    for (const h of mine) actual += h.won - h.bet;
  }
  return { ended, scored, expected, best, actual, over: actual - expected, cost: best - expected };
}

/**
 * The simple strategy for a card: 14 lines, best first. Each line names the plays of the full list that it covers.
 * Everything else is dropped, so a hand takes the best of these and otherwise discards all five. It gives up about
 * 0.3 points of return against the full list (measured over 60,000 deals), and differs on about 1 hand in 20.
 * @type {{ name: string, keys: string[] }[]}
 */
export const SIMPLE = [
  { name: 'Royal flush, straight flush or four of a kind, dealt', keys: ['royal', 'straightFlush', 'four'] },
  { name: '4 to a royal flush', keys: ['royal4'] },
  { name: 'Full house, flush or straight, dealt', keys: ['fullHouse', 'flush', 'straight'] },
  { name: 'Three of a kind', keys: ['three'] },
  { name: '4 to a straight flush', keys: ['sf4'] },
  { name: 'Two pair', keys: ['twoPair'] },
  { name: 'Pair of jacks, queens, kings or aces', keys: ['highPair'] },
  { name: '3 to a royal flush', keys: ['royal3'] },
  { name: '4 to a flush', keys: ['flush4'] },
  { name: 'Pair of 2s to 10s', keys: ['lowPair'] },
  { name: '4 to an outside straight', keys: ['outside4'] },
  { name: 'Two suited high cards', keys: ['suitedQJ', 'suitedKQJ', 'suitedAx'] },
  { name: 'High cards: J Q K, else the lowest two, else one', keys: ['jqkOff', 'jqOff', 'kingOff', 'aceOff', 'jOnly', 'qOnly', 'kOnly', 'aOnly'] },
  { name: 'Nothing: discard all five', keys: [] },
];

/**
 * The cards the simple strategy keeps from a hand, as a mask: the best line of SIMPLE that the hand has, and within a
 * line the better of its plays, else nothing.
 * @param {number[]} hand five dealt cards @returns {number}
 */
export function simpleHold(hand) {
  const line = new Map();
  SIMPLE.forEach((l, i) => l.keys.forEach((k) => line.set(k, SIMPLE.length - i)));
  let best = null;
  for (const p of listPlays(hand)) {
    const r = line.get(p.key);
    if (!r) continue;
    if (!best || r > best.r || (r === best.r && p.value > best.value)) best = { r, value: p.value, mask: p.mask };
  }
  return best ? best.mask : 0;
}

const returnCache = new Map();

/**
 * The best other hold on the strategy list for a hand, and what it is worth, for showing how far ahead your hold was.
 * The three most valuable other plays on the list are scored exactly, and the best of them wins.
 * Discarding everything counts as a play. `ev` is the average return per coin, as in `judge`.
 * @param {number[]} hand five dealt cards @param {number} mask the cards held
 * @returns {{ play: string, mask: number, ev: number } | null}
 */
export function nextBest(hand, mask) {
  const others = listPlays(hand).filter((p) => p.key && p.mask !== mask).sort((a, b) => b.value - a.value).slice(0, 3);
  let best = null;
  for (const p of others) {
    const ev = holdReturn(hand, p.mask);
    if (!best || ev > best.ev) best = { play: p.key, mask: p.mask, ev: Math.round(ev * 10000) / 10000 };
  }
  return best;
}
/** Exact average return per coin of holding a mask of a hand, remembered so a redrawn list does not rescore it. */
export function holdReturn(hand, mask) {
  const k = hand.join() + '/' + mask;
  if (!returnCache.has(k)) returnCache.set(k, exactReturn(hand, mask));
  return returnCache.get(k);
}

/** Average return per coin as shown beside a hold, like "1.54 per coin". */
export const perCoin = (ev) => `${ev.toFixed(2)} per coin`;

/** The held cards of a mask, as a readable list like "A♠ K♠ Q♠". */
export function describeHold(hand, mask, name) {
  const cards = hand.filter((_, i) => mask & (1 << i)).map(name);
  return cards.length ? cards.join(' ') : 'nothing';
}

/**
 * Every hand the coach marked wrong, newest first: the cards you were dealt, the hold you made (`held`, a mask),
 * the hold it wanted (`best`, a mask) and the play names. `mine` is null when your hold is not on the list.
 * @param {{ id: string, at: number, bet: number, dealt: number[], held: number,
 *   coach?: { ok: boolean, best: number, play: string, mine: string | null, alt?: string, ev?: number, bestEv?: number, loss?: number } | null }[]} hands
 */
export function missedHands(hands) {
  return hands.filter((h) => h.coach && !h.coach.ok).sort((a, b) => b.at - a.at)
    .map((h) => ({ id: h.id, at: h.at, bet: h.bet, dealt: h.dealt, held: h.held, best: h.coach.best, play: h.coach.play,
      mine: h.coach.mine, alt: h.coach.alt ?? null, loss: h.coach.loss ?? null,
      ev: h.coach.ev ?? null, bestEv: h.coach.bestEv ?? null }));
}

/**
 * One review list: every missed hand first (each marked `flagged` when you also flagged it, so it shows once),
 * then the flagged hands that were not missed. Each list is newest first.
 * @template {{ id: string }} M
 * @template {{ id: string }} F
 * @param {M[]} missed from `missedHands`
 * @param {F[]} flagged from `flaggedHands`
 * @returns {({ kind: 'missed', miss: M, flagged: boolean } | { kind: 'flagged', hand: F })[]}
 */
export function reviewHands(missed, flagged) {
  const flaggedIds = new Set(flagged.map((h) => h.id));
  const missedIds = new Set(missed.map((m) => m.id));
  return [
    ...missed.map((miss) => /** @type {const} */ ({ kind: 'missed', miss, flagged: flaggedIds.has(miss.id) })),
    ...flagged.filter((h) => !missedIds.has(h.id)).map((hand) => /** @type {const} */ ({ kind: 'flagged', hand })),
  ];
}

/**
 * What the coach saw across coached hands: how many decisions, how many were right, the longest run of right
 * ones, and which plays were missed most.
 * @param {{ at: number, coach?: { ok: boolean, play: string, mine: string | null } | null }[]} hands
 */
export function coachStats(hands) {
  const coached = hands.filter((h) => h.coach).sort((a, b) => a.at - b.at);
  let right = 0; let run = 0; let longest = 0;
  const missed = new Map();
  for (const h of coached) {
    if (h.coach.ok) { right++; run++; longest = Math.max(longest, run); } else {
      run = 0;
      missed.set(h.coach.play, (missed.get(h.coach.play) || 0) + 1);
    }
  }
  const misses = [...missed].map(([play, count]) => ({ play, count })).sort((a, b) => b.count - a.count);
  const exceptions = coached.filter((h) => h.coach.alt).length;
  return { decisions: coached.length, right, exceptions, wrong: coached.length - right, longest, misses,
    accuracy: coached.length ? right / coached.length * 100 : null };
}

/**
 * The expected return a wrong hold gave up, in a sentence: per coin bet and for the bet played. Empty when the
 * verdict has no loss (a right hold, or a hand recorded before the coach measured it).
 * @param {number | null | undefined} loss average return per coin @param {number} bet coins bet, 1 to 5
 */
export function lossText(loss, bet) {
  if (typeof loss !== 'number' || !(loss > 0)) return '';
  const per = loss.toFixed(2);
  return `Expected return: ${per} less per coin, ${(loss * bet).toFixed(2)} less on this ${bet}-coin bet.`;
}
