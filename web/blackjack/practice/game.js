// Practice mode logic: a dealt blackjack hand, the shoe, grading against basic strategy, and the reports.
// Plain functions with no page state, so api/blackjack-practice.test.mjs can run them. Cards are 0-51 as in
// Jacks or Better: rank = c % 13 (0 = 2 ... 8 = 10, 9 = J, 10 = Q, 11 = K, 12 = ace), suit = floor(c / 13).
import { createSolver, removeCards, shoeCounts } from "../engine/ev.js";
import { describeHand, lookup } from "../engine/strategy.js";

export const APP = "blackjack-practice";
export const SCHEMA = 1;
export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
export const SUITS = ["♣", "♦", "♥", "♠"];
export const DEFAULT_BANKROLL = 500;
export const DEFAULT_BET = 10;
export const DEFAULT_HANDS = 50;
/** Shuffle when this share of the shoe has been dealt. */
export const PENETRATION = 0.75;

/** @typedef {"hit"|"stand"|"double"|"split"|"surrender"} Move */
export const MOVES = /** @type {Move[]} */ (["hit", "stand", "double", "split", "surrender"]);
export const MOVE_PAST = { hit: "hit", stand: "stood", double: "doubled", split: "split", surrender: "surrendered" };
export const MOVE_VERB = { hit: "hit", stand: "stand", double: "double", split: "split", surrender: "surrender" };

/** Blackjack value of a card: 2..11, ten-value cards are 10, an ace is 11. */
export const cardValue = (c) => { const r = c % 13; return r <= 8 ? r + 2 : r === 12 ? 11 : 10; };
export const cardName = (c) => RANKS[c % 13] + SUITS[Math.floor(c / 13)];
export const parseCard = (s) => {
  const m = /^(10|[2-9JQKA])([♣♦♥♠])$/.exec(String(s));
  return m ? Math.floor(SUITS.indexOf(m[2])) * 13 + RANKS.indexOf(m[1]) : -1;
};

/** A shuffled shoe: an array of cards, dealt from the end. @param {number} decks @param {() => number} [rng] */
export function newShoe(decks, rng = Math.random) {
  const shoe = [];
  for (let d = 0; d < decks; d++) for (let c = 0; c < 52; c++) shoe.push(c);
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
  }
  return shoe;
}

/** Whether the shoe is past the cut card and the next round should start from a new one. */
export const needsShuffle = (shoe, decks) => shoe.length < decks * 52 * (1 - PENETRATION);

/** Total of a list of cards (soft aces counted as 11 when that does not bust) and whether it is soft. */
export function total(cards) {
  const h = describeHand(cards.map(cardValue));
  return { total: h.total, soft: h.soft };
}
const isBlackjack = (cards) => cards.length === 2 && total(cards).total === 21;

// ---- one round -----------------------------------------------------------------------------------------

/**
 * @typedef {object} PlayerHand
 * @property {number[]} cards @property {number} bet
 * @property {boolean} done @property {boolean} doubled @property {boolean} fromSplit @property {boolean} surrendered
 * @property {boolean} aceSplit one card only after splitting aces
 */
/**
 * @typedef {object} Round
 * @property {number} bet @property {number} up dealer upcard @property {number} hole @property {number[]} dealer
 * @property {PlayerHand[]} hands @property {number} active index of the hand being played
 * @property {any[]} decisions @property {boolean} over @property {boolean} dealerBJ
 */

/**
 * Deal a round: player, dealer, player, dealer (hole). The dealer peeks on a ten or an ace; a dealer blackjack ends the round.
 * @param {number[]} shoe @param {number} bet
 */
export function deal(shoe, bet) {
  const p1 = shoe.pop(); const up = shoe.pop(); const p2 = shoe.pop(); const hole = shoe.pop();
  /** @type {Round} */
  const r = {
    bet, up, hole, dealer: [up, hole], active: 0, decisions: [], over: false, dealerBJ: false,
    hands: [{ cards: [p1, p2], bet, done: false, doubled: false, fromSplit: false, surrendered: false, aceSplit: false }],
  };
  const peek = cardValue(up) >= 10;
  r.dealerBJ = peek && isBlackjack(r.dealer);
  if (r.dealerBJ || isBlackjack(r.hands[0].cards)) {
    r.hands[0].done = true;
    r.over = true;
  }
  return r;
}

/** Money on the table: every hand's bet (a double counts twice). */
export const atRisk = (r) => r.hands.reduce((a, h) => a + h.bet, 0);

/**
 * The moves open to the hand being played. `free` is the money left beyond what is already bet.
 * @param {Round} r @param {import("../engine/rules.js").Rules} rules @param {number} free
 * @returns {Move[]}
 */
export function legalMoves(r, rules, free) {
  if (r.over) return [];
  const h = r.hands[r.active];
  if (!h || h.done) return [];
  const moves = /** @type {Move[]} */ (["hit", "stand"]);
  if (h.aceSplit) return ["stand"];
  const two = h.cards.length === 2;
  if (two && free >= h.bet && (!h.fromSplit || rules.das)) moves.push("double");
  if (two && free >= h.bet && cardValue(h.cards[0]) === cardValue(h.cards[1]) && r.hands.length < rules.maxHands
    && !(h.fromSplit && cardValue(h.cards[0]) === 11 && !rules.resplitAces)) moves.push("split");
  if (two && rules.surrender === "late" && !h.fromSplit && r.hands.length === 1) moves.push("surrender");
  return moves;
}

/**
 * Grade a choice against the chart. The best play is the chart's play if it is open; if it is not (no money to double,
 * no surrender at the table, hand limit reached), the open move with the highest expected value, so you are never
 * marked wrong for something you could not do. `cost` is the expected value given up per $1 bet, or null when unknown.
 * @param {import("../engine/strategy.js").Strategy} strategy @param {number[]} cards @param {number} up
 * @param {Move} chosen @param {Move[]} open
 */
export function grade(strategy, cards, up, chosen, open) {
  const vals = cards.map(cardValue);
  const upv = cardValue(up);
  const { kind, key, cell, action } = lookup(strategy, vals, upv);
  const chart = /** @type {Move} */ (action);
  const evOf = (m) => cell.evs[m];
  const real = cell.evs.hit !== cell.evs.stand || cell.evs.double !== 0 || cell.ev !== 0; // forced stands carry no EVs
  let best = chart;
  if (!open.includes(chart)) {
    let bv = -Infinity;
    for (const m of open) {
      const v = evOf(m);
      if (v !== null && v !== undefined && v > bv) { bv = v; best = m; }
    }
  }
  const ok = chosen === best;
  let cost = null;
  // Expected result per $1 bet of the best play and of the one chosen; null where the chart holds no figure (forced stands).
  const known = (v) => (real && v !== null && v !== undefined ? v : null);
  const evBest = known(evOf(best));
  const evChosen = known(evOf(chosen));
  if (!ok && evBest !== null && evChosen !== null) cost = Math.max(0, evBest - evChosen);
  return { kind, key, up: upv, best, chosen, ok, cost, evBest, evChosen, chart };
}

/** Play a card from the shoe onto the active hand and move on if the hand is finished. */
function advance(r, rules) {
  const h = r.hands[r.active];
  if (h.done || total(h.cards).total >= 21) h.done = true;
  if (h.done) {
    let next = r.active + 1;
    while (next < r.hands.length && r.hands[next].done) next++;
    if (next >= r.hands.length) r.over = true; else r.active = next;
  }
  // A hand made by splitting waits for its second card.
  return r;
}

/**
 * Make a move for the active hand, grade it, and record the decision. Mutates the round.
 * @param {Round} r @param {Move} move @param {number[]} shoe @param {import("../engine/rules.js").Rules} rules
 * @param {import("../engine/strategy.js").Strategy} strategy @param {number} free
 */
export function act(r, move, shoe, rules, strategy, free) {
  const open = legalMoves(r, rules, free);
  if (!open.includes(move)) throw new Error(`${move} is not open`);
  const h = r.hands[r.active];
  const g = grade(strategy, h.cards, r.up, move, open);
  r.decisions.push({ cards: h.cards.slice(), hand: r.active, bet: h.bet, ...g });
  if (move === "hit") { h.cards.push(shoe.pop()); }
  else if (move === "stand") { h.done = true; }
  else if (move === "double") { h.bet *= 2; h.doubled = true; h.cards.push(shoe.pop()); h.done = true; }
  else if (move === "surrender") { h.surrendered = true; h.done = true; }
  else if (move === "split") {
    const second = h.cards.pop();
    const aces = cardValue(h.cards[0]) === 11;
    h.fromSplit = true; h.aceSplit = aces;
    h.cards.push(shoe.pop());
    const other = { cards: [second, shoe.pop()], bet: h.bet, done: false, doubled: false, fromSplit: true, surrendered: false, aceSplit: aces };
    r.hands.splice(r.active + 1, 0, other);
    if (aces) { h.done = true; other.done = true; }
    else if (total(h.cards).total === 21) h.done = true;
    if (!aces && total(other.cards).total === 21) other.done = true;
  }
  advance(r, rules);
  return r;
}

/** Whether the dealer needs to draw: some hand is still standing and is not a blackjack. */
const dealerPlays = (r) => r.hands.some((h) => !h.surrendered && total(h.cards).total <= 21 && !(isBlackjack(h.cards) && !h.fromSplit));

/** Dealer draws to 17 (hitting soft 17 if the rules say so), then every hand is paid. Mutates the round and sets `net`. */
export function finish(r, shoe, rules) {
  r.over = true;
  if (!r.dealerBJ && dealerPlays(r)) {
    for (;;) {
      const t = total(r.dealer);
      if (t.total > 17 || (t.total === 17 && !(t.soft && rules.h17))) break;
      r.dealer.push(shoe.pop());
    }
  }
  const dt = total(r.dealer).total;
  const dBJ = r.dealerBJ;
  let net = 0;
  for (const h of r.hands) {
    const t = total(h.cards).total;
    let res; let n;
    if (h.surrendered) { res = "surrender"; n = -h.bet / 2; }
    else if (isBlackjack(h.cards) && !h.fromSplit) {
      if (dBJ) { res = "push"; n = 0; } else { res = "blackjack"; n = h.bet * rules.blackjackPays; }
    } else if (t > 21) { res = "bust"; n = -h.bet; }
    else if (dBJ) { res = "lose"; n = -h.bet; }
    else if (dt > 21 || t > dt) { res = "win"; n = h.bet; }
    else if (t === dt) { res = "push"; n = 0; }
    else { res = "lose"; n = -h.bet; }
    h.result = res; h.net = n;
    net += n;
  }
  r.net = net;
  return r;
}

// ---- records -------------------------------------------------------------------------------------------

/**
 * The saved form of a finished round. `flag` is the player's own flag; `missed` is true when any decision broke from the chart.
 * @param {Round} r @param {{ id: string, sessionId: string, at: number, offset: number, deviceId: string, flag: boolean, number: number }} meta
 */
export function toRecord(r, meta) {
  const missed = r.decisions.some((d) => !d.ok);
  return {
    id: meta.id, sessionId: meta.sessionId, at: meta.at, offset: meta.offset, deviceId: meta.deviceId, number: meta.number,
    bet: r.bet, up: cardName(r.up), dealer: r.dealer.map(cardName), dealerBJ: r.dealerBJ,
    hands: r.hands.map((h) => ({ cards: h.cards.map(cardName), bet: h.bet, result: h.result, net: h.net })),
    decisions: r.decisions.map((d) => ({
      cards: d.cards.map(cardName), kind: d.kind, key: d.key, up: d.up, chosen: d.chosen, best: d.best, ok: d.ok, cost: d.cost,
      bet: d.bet, evBest: d.evBest, evChosen: d.evChosen,
    })),
    net: r.net, missed, flag: !!meta.flag, updatedAt: meta.at,
  };
}

/** Whether a record is flagged, by the player or automatically. */
export const isFlagged = (rec) => rec.flag || rec.missed;
/** Why: "missed", "yours" or "both". */
export const flagWhy = (rec) => (rec.flag && rec.missed ? "both" : rec.flag ? "yours" : "missed");

/** The current hand's cards as text. */
export const cardsText = (cards) => cards.join(" ");

/**
 * The row a decision belongs to. Records made before hard 18 and up had its own row filed those hands under 17, so the
 * cards settle it.
 */
export function decisionKey(d) {
  if (d.kind !== "hard" || d.key < 17) return d.key;
  return total(d.cards.map(parseCard)).total >= 18 ? 18 : 17;
}

export function situationLabel(d) {
  const up = d.up === 11 ? "A" : String(d.up);
  if (d.kind === "pair") return `Pair of ${d.key === 11 ? "aces" : d.key === 10 ? "tens" : `${d.key}s`} vs ${up}`;
  if (d.kind === "soft") return `Soft ${d.key} vs ${up}`;
  return `Hard ${d.key >= 18 ? "18+" : d.key} vs ${up}`;
}

const empty = () => ({
  hands: 0, wagered: 0, net: 0, decisions: 0, right: 0, handsWithMiss: 0, flagged: 0, flaggedByYou: 0, evGiven: 0, evGivenKnown: 0,
  longest: 0, bySituation: new Map(), byKind: { hard: [0, 0], soft: [0, 0], pair: [0, 0] }, byBest: new Map(), swaps: new Map(),
  results: { win: 0, lose: 0, push: 0, blackjack: 0, bust: 0, surrender: 0 }, peak: 0, low: 0, ms: 0,
});

/**
 * Everything the report shows for a set of rounds (oldest to newest).
 * @param {any[]} recs
 */
export function analyze(recs) {
  const s = empty();
  let run = 0; let bal = 0;
  const sorted = recs.slice().sort((a, b) => a.at - b.at);
  for (const rec of sorted) {
    s.hands++; s.net += rec.net; bal += rec.net;
    s.peak = Math.max(s.peak, bal); s.low = Math.min(s.low, bal);
    s.wagered += rec.hands.reduce((a, h) => a + h.bet, 0);
    if (rec.missed) s.handsWithMiss++;
    if (isFlagged(rec)) s.flagged++;
    if (rec.flag) s.flaggedByYou++;
    for (const h of rec.hands) if (s.results[h.result] !== undefined) s.results[h.result]++;
    for (const d of rec.decisions) {
      s.decisions++;
      s.byKind[d.kind][0]++;
      const b = s.byBest.get(d.best) || [0, 0]; b[0]++; s.byBest.set(d.best, b);
      const row = decisionKey(d);
      const key = `${d.kind}|${row}|${d.up}`;
      let sit = s.bySituation.get(key);
      if (!sit) { sit = { label: situationLabel({ ...d, key: row }), seen: 0, missed: 0, cost: 0, wrong: new Map(), best: d.best }; s.bySituation.set(key, sit); }
      sit.seen++;
      if (d.ok) { s.right++; run++; s.longest = Math.max(s.longest, run); s.byKind[d.kind][1]++; b[1]++; }
      else {
        run = 0; sit.missed++;
        const pair = `${d.chosen}|${d.best}`;
        sit.wrong.set(pair, (sit.wrong.get(pair) || 0) + 1);
        s.swaps.set(pair, (s.swaps.get(pair) || 0) + 1);
        if (d.cost !== null && d.cost !== undefined) {
          // cost is per $1 of the starting bet
          const dollars = d.cost * rec.bet;
          s.evGiven += dollars; s.evGivenKnown++;
          sit.cost += dollars;
        }
      }
    }
  }
  s.accuracy = s.decisions ? (s.right / s.decisions) * 100 : null;
  s.missPct = s.hands ? (s.handsWithMiss / s.hands) * 100 : null;
  return s;
}

/** Misses grouped by situation, worst first (most misses, then most expected value given up). @param {ReturnType<typeof analyze>} s */
export function worstSituations(s, limit = 8) {
  return [...s.bySituation.values()].filter((x) => x.missed > 0)
    .sort((a, b) => b.missed - a.missed || b.cost - a.cost).slice(0, limit)
    .map((x) => {
      const [pair] = [...x.wrong.entries()].sort((a, b) => b[1] - a[1])[0];
      const [chosen, best] = pair.split("|");
      return { label: x.label, seen: x.seen, missed: x.missed, cost: x.cost, chosen, best };
    });
}

/** One sentence per mistake pattern such as "Hit when you should have stood: 4 times". @param {ReturnType<typeof analyze>} s */
export function patterns(s, limit = 5) {
  return [...s.swaps.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k, n]) => {
    const [chosen, best] = k.split("|");
    return { chosen, best, count: n };
  });
}

/** Sessions with their rounds, newest first, for the session list. */
export function sessionRows(sessions, rounds) {
  const by = new Map();
  for (const r of rounds) { const a = by.get(r.sessionId) || []; a.push(r); by.set(r.sessionId, a); }
  return sessions.slice().sort((a, b) => b.at - a.at).map((session) => {
    const recs = by.get(session.id) || [];
    return { session, recs, stats: analyze(recs) };
  });
}

/** Money formatting: whole dollars unless a half dollar is involved. */
export const money = (n) => {
  const v = Math.abs(n); const t = Number.isInteger(v) ? v.toLocaleString() : v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? "−" : ""}$${t}`;
};
export const signed = (n) => (n > 0 ? "+" : "") + money(n);

// ---- expected earnings ---------------------------------------------------------------------------------

/**
 * Expected result of a dealt hand if played perfectly, in units of the starting bet, from the first two cards, the dealer's
 * upcard and the shoe those cards leave. It includes the chance the dealer has blackjack, so it does not depend on how the hand
 * turned out or on what you chose. An estimate: see the notes in engine/ev.js.
 * @param {any} rec a saved round @param {import("../engine/rules.js").Rules} rules @param {import("../engine/strategy.js").Strategy} strategy
 */
export function perfectEv(rec, rules, strategy) {
  // The first decision (or, with none, the hand itself) holds the two cards that were dealt.
  const dealt = (rec.decisions[0] ? rec.decisions[0].cards : rec.hands[0].cards).map(parseCard);
  const [c1, c2] = dealt.map(cardValue);
  const up = cardValue(parseCard(rec.up));
  const counts = removeCards(removeCards(shoeCounts(rules.decks), [up]), [c1, c2]);
  const left = counts.reduce((a, b) => a + b, 0);
  const pDealerBJ = up === 11 ? counts[10] / left : up === 10 ? counts[11] / left : 0;
  if ((c1 === 11 && c2 === 10) || (c1 === 10 && c2 === 11)) return (1 - pDealerBJ) * rules.blackjackPays;
  const { cell } = lookup(strategy, [c1, c2], up);
  const evs = createSolver(rules, up, counts).evs(c1, c2);
  const best = /** @type {number} */ (evs[cell.action] ?? evs.stand);
  return -pDealerBJ + (1 - pDealerBJ) * best;
}

/** One hand's standard deviation is about 1.15 bets in blackjack (doubles and splits included). */
export const HAND_SD = 1.15;

/**
 * The earnings analysis for finished rounds: what perfect play was worth on the hands dealt, what your deviations cost,
 * what that leaves as the expected result for how you played, and how the actual result compares.
 * @param {any[]} recs @param {(rec: any) => { rules: import("../engine/rules.js").Rules, strategy: import("../engine/strategy.js").Strategy } | null} setup
 */
export function earnings(recs, setup) {
  const a = analyze(recs);
  let perfect = 0; let variance = 0; let n = 0;
  for (const rec of recs) {
    const s = setup(rec);
    if (!s) continue;
    perfect += perfectEv(rec, s.rules, s.strategy) * rec.bet;
    variance += (HAND_SD * rec.bet) ** 2;
    n++;
  }
  const deviation = -a.evGiven;
  const asPlayed = perfect + deviation;
  const unknown = recs.reduce((c, r) => c + r.decisions.filter((d) => !d.ok && (d.cost === null || d.cost === undefined)).length, 0);
  const missed = a.decisions - a.right;
  return {
    hands: n, perfect, deviation, asPlayed, actual: a.net, deviations: missed, deviationHands: a.handsWithMiss, unknown,
    vsPlayed: a.net - asPlayed, vsPerfect: a.net - perfect, swing: Math.sqrt(variance),
  };
}
