// Tests for the blackjack practice mode logic in web/blackjack/practice/game.js.
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_RULES } from "../web/blackjack/engine/rules.js";
import { buildStrategy } from "../web/blackjack/engine/strategy.js";
import {
  act, analyze, earnings, perfectEv, deal, finish, grade, isFlagged, legalMoves, needsShuffle, newShoe, parseCard, cardName, patterns, toRecord, worstSituations,
} from "../web/blackjack/practice/game.js";

const rules = DEFAULT_RULES;
const strategy = buildStrategy(rules);
const C = (...names) => names.map(parseCard);
/** A shoe that deals these cards in order (it is dealt from the end). */
const stack = (...names) => C(...names).reverse();
const BIG = 10000;

test("cards: names round trip and a shoe has every card", () => {
  for (let c = 0; c < 52; c++) assert.equal(parseCard(cardName(c)), c);
  const shoe = newShoe(6, () => 0.3);
  assert.equal(shoe.length, 312);
  assert.equal(new Set(shoe).size, 52);
  assert.equal(needsShuffle(shoe.slice(0, 50), 6), true);
  assert.equal(needsShuffle(shoe, 6), false);
});

test("deal order, dealer blackjack ends the round, player blackjack pays 3:2", () => {
  const r = deal(stack("10♠", "6♥", "7♦", "K♣"), 10);
  assert.deepEqual(r.hands[0].cards, C("10♠", "7♦"));
  assert.equal(r.up, parseCard("6♥"));
  const dbj = deal(stack("9♠", "A♥", "7♦", "K♣"), 10);
  assert.equal(dbj.over, true);
  assert.equal(finish(dbj, [], rules).net, -10);
  const bj = deal(stack("A♠", "6♥", "K♦", "9♣"), 10);
  assert.equal(bj.over, true);
  assert.equal(finish(bj, [], rules).net, 15);
  const both = deal(stack("A♠", "A♥", "K♦", "K♣"), 10);
  assert.equal(finish(both, [], rules).net, 0);
});

test("grading: stand on hard 16 vs 10 is a miss when surrender is open, fine when it is not", () => {
  const cards = C("10♠", "6♦");
  const up = parseCard("10♥");
  const open = ["hit", "stand", "double", "surrender"];
  const miss = grade(strategy, cards, up, "stand", open);
  assert.equal(miss.best, "surrender");
  assert.equal(miss.ok, false);
  assert.ok(miss.cost > 0);
  // The expected return of the chart play and of the play chosen, per $1 bet; the cost is the difference.
  assert.ok(Math.abs(miss.evBest - -0.5) < 0.02);
  assert.ok(miss.evChosen < miss.evBest);
  assert.ok(Math.abs(miss.cost - (miss.evBest - miss.evChosen)) < 1e-12);
  assert.equal(grade(strategy, cards, up, "surrender", open).evChosen, miss.evBest);
  assert.equal(grade(strategy, cards, up, "surrender", open).ok, true);
  // No surrender at the table: the best open move is hit.
  const noSur = grade(strategy, cards, up, "hit", ["hit", "stand"]);
  assert.equal(noSur.best, "hit");
  assert.equal(noSur.ok, true);
});

test("grading: charts for the common spots", () => {
  const g = (a, b, up, move, open = ["hit", "stand", "double", "split"]) => grade(strategy, C(a, b), parseCard(up), move, open);
  assert.equal(g("8♠", "8♦", "10♥", "split").ok, true);
  assert.equal(g("10♠", "10♦", "6♥", "split").ok, false);
  assert.equal(g("A♠", "7♦", "9♥", "hit").ok, true);
  assert.equal(g("5♠", "6♦", "6♥", "double").ok, true);
  assert.equal(g("10♠", "9♦", "6♥", "hit").ok, false);
  assert.equal(g("10♠", "9♦", "6♥", "hit").cost, null); // no EV data for hands the chart never lists
});

test("a split plays two hands, aces take one card, and results are paid per hand", () => {
  const shoe = stack("8♠", "10♥", "8♦", "7♣", /* split cards */ "3♠", "K♦", /* hit 11 -> */ "9♣", /* dealer */ "Q♥");
  const r = deal(shoe, 10);
  assert.ok(legalMoves(r, rules, BIG).includes("split"));
  act(r, "split", shoe, rules, strategy, BIG);
  assert.equal(r.hands.length, 2);
  assert.deepEqual(r.hands[0].cards, C("8♠", "3♠"));
  assert.deepEqual(r.hands[1].cards, C("8♦", "K♦"));
  assert.ok(legalMoves(r, rules, BIG).includes("double")); // DAS
  act(r, "double", shoe, rules, strategy, BIG); // 11 + 9 = 20, bet 20
  assert.equal(r.active, 1);
  act(r, "stand", shoe, rules, strategy, BIG); // 18
  assert.equal(r.over, true);
  finish(r, shoe, rules); // dealer 10 + 7 = 17
  assert.equal(r.net, 20 + 10);
  assert.equal(r.decisions.length, 3);
  assert.equal(r.decisions[0].ok, true);
});

test("split aces get one card each and cannot be resplit", () => {
  const shoe = stack("A♠", "6♥", "A♦", "9♣", "A♥", "K♦");
  const r = deal(shoe, 10);
  act(r, "split", shoe, rules, strategy, BIG);
  assert.equal(r.over, true);
  assert.equal(r.hands.every((h) => h.done), true);
  assert.equal(r.hands[0].cards.length, 2);
  assert.equal(r.hands[1].cards.length, 2);
});

test("money limits what is open: no double or split without funds, surrender only first", () => {
  const shoe = stack("8♠", "10♥", "8♦", "7♣");
  const r = deal(shoe, 10);
  assert.deepEqual(legalMoves(r, rules, 0).sort(), ["hit", "stand", "surrender"]);
  assert.ok(legalMoves(r, rules, 10).includes("split"));
  assert.throws(() => act(r, "double", shoe, rules, strategy, 0));
  const noSur = { ...rules, surrender: "none" };
  assert.equal(legalMoves(r, noSur, 0).includes("surrender"), false);
});

test("dealer hits soft 17 only when the rules say so", () => {
  const mk = (h17) => {
    const shoe = stack("10♠", "A♥", "9♦", "6♣", "5♠");
    const r = deal(shoe, 10);
    act(r, "stand", shoe, { ...rules, h17 }, strategy, BIG);
    return finish(r, [parseCard("10♦")], { ...rules, h17 });
  };
  assert.equal(mk(false).dealer.length, 2);
  assert.equal(mk(true).dealer.length, 3);
});

test("surrender loses half, bust loses the bet and the dealer does not draw", () => {
  const shoe = stack("10♠", "10♥", "6♦", "7♣");
  const r = deal(shoe, 10);
  act(r, "surrender", shoe, rules, strategy, BIG);
  assert.equal(finish(r, [], rules).net, -5);
  const s2 = stack("10♠", "10♥", "6♦", "7♣", "K♦");
  const b = deal(s2, 10);
  act(b, "hit", s2, rules, strategy, BIG);
  finish(b, [], rules);
  assert.equal(b.net, -10);
  assert.equal(b.dealer.length, 2);
});

test("records and the report: misses flag a hand, your own flag too, and the report groups the misses", () => {
  const recs = [];
  const play = (names, move, flag = false) => {
    const shoe = stack(...names, "5♣", "5♦", "5♥");
    const r = deal(shoe, 10);
    if (!r.over) { act(r, move, shoe, rules, strategy, BIG); if (!r.over) act(r, "stand", shoe, rules, strategy, BIG); }
    finish(r, shoe, rules);
    const n = recs.length;
    recs.push(toRecord(r, { id: `r${n}`, sessionId: "s", at: n + 1, offset: 0, deviceId: "d", flag, number: n + 1 }));
  };
  play(["10♠", "10♥", "6♦", "6♣"], "stand"); // 16 vs 10: should surrender
  play(["10♠", "10♥", "6♦", "6♣"], "stand");
  play(["10♠", "10♥", "6♦", "6♣"], "surrender");
  play(["10♠", "6♥", "10♦", "9♣"], "stand", true); // correct, flagged by the player
  const s = analyze(recs);
  assert.equal(s.hands, 4);
  assert.equal(s.handsWithMiss, 2);
  assert.equal(recs.filter(isFlagged).length, 3);
  assert.equal(s.flaggedByYou, 1);
  assert.ok(s.decisions >= 4 && s.right < s.decisions);
  assert.ok(s.accuracy < 100);
  assert.ok(s.evGiven > 0);
  const worst = worstSituations(s);
  assert.equal(worst[0].missed, 2);
  assert.equal(worst[0].best, "surrender");
  assert.equal(worst[0].chosen, "stand");
  assert.deepEqual(patterns(s)[0], { chosen: "stand", best: "surrender", count: 2 });
});

test("earnings: perfect play on the hands dealt, the cost of deviations, and the actual result", () => {
  const recs = [];
  const play = (names, move) => {
    const shoe = stack(...names, "5♣", "5♦", "5♥");
    const r = deal(shoe, 10);
    if (!r.over) { act(r, move, shoe, rules, strategy, BIG); if (!r.over) act(r, "stand", shoe, rules, strategy, BIG); }
    finish(r, shoe, rules);
    const n = recs.length;
    recs.push(toRecord(r, { id: `e${n}`, sessionId: "s", at: n + 1, offset: 0, deviceId: "d", flag: false, number: n + 1 }));
  };
  play(["K♠", "10♥", "Q♦", "6♣"], "stand"); // 20 vs 10
  play(["10♠", "10♥", "6♦", "6♣"], "stand"); // 16 vs 10, should surrender
  play(["A♠", "6♥", "K♦", "9♣"], "stand"); // blackjack
  const setup = () => ({ rules, strategy });
  const e = earnings(recs, setup);
  assert.equal(e.hands, 3);
  assert.ok(e.deviation < 0);
  assert.equal(e.deviations, 1);
  assert.ok(Math.abs(e.asPlayed - (e.perfect + e.deviation)) < 1e-9);
  assert.ok(Math.abs(e.vsPlayed - (e.actual - e.asPlayed)) < 1e-9);
  assert.ok(e.swing > 0);
  // Surrendering 16 vs 10 is worth about -0.5; a blackjack vs 6 is worth about +1.5; 20 vs 10 about +0.4.
  assert.ok(e.perfect / 10 > 0.5 && e.perfect / 10 < 2);
  // The expected value of a dealt hand does not depend on how it was played.
  assert.equal(perfectEv(recs[1], rules, strategy) > -0.6 && perfectEv(recs[1], rules, strategy) < -0.4, true);
  assert.ok(perfectEv(recs[2], rules, strategy) > 1.4);
});

test("hard 17 and hard 18 are separate spots in the report, old records included", () => {
  const rec = (cards, key, best, chosen, ok) => ({
    id: cards.join(), sessionId: "s", at: 1, offset: 0, bet: 10, up: "A♥", dealer: ["A♥", "6♦"], dealerBJ: false, net: 0, missed: !ok, flag: false,
    hands: [{ cards, bet: 10, result: "lose", net: -10 }],
    decisions: [{ cards, kind: "hard", key, up: 11, chosen, best, ok, cost: ok ? null : 0.015, evBest: -0.5, evChosen: -0.515, bet: 10 }],
  });
  // An older record filed an 18 under 17.
  const s = analyze([rec(["10♠", "7♦"], 17, "surrender", "stand", false), rec(["10♠", "8♦"], 17, "stand", "stand", true)]);
  const labels = [...s.bySituation.values()].map((x) => x.label).sort();
  assert.deepEqual(labels, ["Hard 17 vs A", "Hard 18+ vs A"]);
});
