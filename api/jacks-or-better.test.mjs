import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HANDS, EXPECTED, evaluate, payout, deal, draw, shuffledDeck, heldMask, computeStats, parseBackup,
  mergeById, mergeSessions, activeSession, sessionStats, cardName,
  sessionRows, closeSession, planDeal, endCurrent, shownSession, scopeHands, upsertById, newRound, finishRound,
  roundToJson, roundFromJson, SESSION_GAP, heldFromMask, upgrade, SCHEMA, startsSession, endIfStale,
  parseCap, endIfFull, sessionHandCount, flaggedHands, removeSession,
  parseBankroll, sessionBuyIns, assignBuyIns,
} from '../web/jacks-or-better/game.js';
import { PLAYS, classify, listPlays, judge, exactReturn, coachStats, lossText, missedHands, reviewHands, describeHold, playInfo, handExpectation, sessionWorth, worthKnown, worthSummary, SIMPLE, simpleHold, nextBest } from '../web/jacks-or-better/coach.js';

// "As Kh" style helper: rank letters then suit letters c d h s.
const card = (s) => '23456789TJQKA'.indexOf(s[0]) + 13 * 'cdhs'.indexOf(s[1]);
const cards = (s) => s.split(' ').map(card);
const hand = (s) => s.split(' ').map(card);

test('evaluate names every hand rank', () => {
  const cases = {
    royal: 'Th Jh Qh Kh Ah',
    straightFlush: '5s 6s 7s 8s 9s',
    four: '9c 9d 9h 9s 2c',
    fullHouse: '3c 3d 3h Ks Kc',
    flush: '2h 7h 9h Jh Kh',
    straight: '5c 6d 7h 8s 9c',
    three: '7c 7d 7h Ks 2c',
    twoPair: '4c 4d 8h 8s Ac',
    jacks: 'Jc Jd 8h 4s 2c',
    none: '2c 5d 8h Js Kc',
  };
  for (const [key, s] of Object.entries(cases)) assert.equal(evaluate(hand(s)), key, key);
});

test('evaluate handles edge cases', () => {
  assert.equal(evaluate(hand('Ac 2d 3h 4s 5c')), 'straight', 'ace-low straight');
  assert.equal(evaluate(hand('Ah 2h 3h 4h 5h')), 'straightFlush', 'steel wheel is not a royal');
  assert.equal(evaluate(hand('Tc Jd Qh Ks Ac')), 'straight', 'ace-high straight');
  assert.equal(evaluate(hand('Qc Kd Ah 2s 3c')), 'none', 'no wraparound straight');
  assert.equal(evaluate(hand('Tc Td 4h 8s 2c')), 'none', 'pair of tens does not pay');
  assert.equal(evaluate(hand('Qc Qd 4h 8s 2c')), 'jacks');
  assert.equal(evaluate(hand('Ac Ad 4h 8s 2c')), 'jacks');
  assert.equal(evaluate(hand('Jc Jd Qh Qs Kc')), 'twoPair');
});

test('all 2,598,960 five-card hands match the known counts', () => {
  const counts = {};
  for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) for (let c = b + 1; c < 50; c++)
    for (let d = c + 1; d < 51; d++) for (let e = d + 1; e < 52; e++) {
      const k = evaluate([a, b, c, d, e]);
      counts[k] = (counts[k] || 0) + 1;
    }
  assert.deepEqual(counts, {
    royal: 4, straightFlush: 36, four: 624, fullHouse: 3744, flush: 5108, straight: 10200,
    three: 54912, twoPair: 123552, jacks: 337920, none: 2062860,
  });
});

test('paytable is 9/6 and the royal pays 800 a coin at five coins', () => {
  assert.equal(HANDS.find((h) => h.key === 'fullHouse').pay, 9);
  assert.equal(HANDS.find((h) => h.key === 'flush').pay, 6);
  for (const bet of [1, 2, 3, 4]) assert.equal(payout('royal', bet), 250 * bet);
  assert.equal(payout('royal', 5), 4000);
  assert.equal(payout('jacks', 3), 3);
  assert.equal(payout('none', 5), 0);
  assert.equal(payout('straightFlush', 5), 250);
});

test('expected shares sum to one and return about 98.2% below five coins', () => {
  const total = Object.values(EXPECTED).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 1) < 1e-6);
  const rtp = HANDS.reduce((s, h) => s + EXPECTED[h.key] * payout(h.key, 1), 0);
  assert.ok(rtp > 0.98 && rtp < 0.985, String(rtp));
  const rtp5 = HANDS.reduce((s, h) => s + EXPECTED[h.key] * payout(h.key, 5), 0) / 5;
  assert.ok(rtp5 > 0.994 && rtp5 < 0.997, String(rtp5));
});

test('shuffledDeck holds all 52 cards once and uses the injected random source', () => {
  const d = shuffledDeck();
  assert.equal(new Set(d).size, 52);
  assert.deepEqual(shuffledDeck(() => 0).slice(0, 3), [1, 2, 3], 'always swapping with index 0 is deterministic');
});

test('deal and draw replace only cards that are not held', () => {
  const { hand: h, deck } = deal();
  assert.equal(h.length, 5);
  assert.equal(new Set([...h, ...deck]).size, 52);
  const held = [true, false, true, false, false];
  const out = draw(h, held, deck);
  assert.equal(out[0], h[0]);
  assert.equal(out[2], h[2]);
  assert.deepEqual([out[1], out[3], out[4]], deck.slice(0, 3));
  assert.deepEqual(draw(h, [true, true, true, true, true], deck), h);
  assert.equal(heldMask(held), 0b00101);
});

test('cardName', () => {
  assert.equal(cardName(card('As')), 'A♠');
  assert.equal(cardName(card('Td')), '10♦');
});

const rec = (id, at, bet, dealt, held, final) => {
  const rank = evaluate(final);
  return { id, at, offset: -300, bet, dealt, held, final, rank, won: payout(rank, bet) };
};

test('computeStats totals wagers, wins and streaks', () => {
  const win = rec('a', 1, 5, hand('Jc Jd 8h 4s 2c'), 0b00011, hand('Jc Jd 8h 4s 2c'));
  const loseA = rec('b', 2, 1, hand('2c 5d 8h Js Kc'), 0, hand('3c 5d 8h Js Kc'));
  const loseB = rec('c', 3, 2, hand('2c 5d 8h Js Kc'), 0, hand('3c 5d 8h Js Kc'));
  const s = computeStats([loseB, win, loseA], [{ id: 'x', at: 0, offset: 0, amount: 100 }]);
  assert.equal(s.hands, 3);
  assert.equal(s.wagered, 8);
  assert.equal(s.returned, 5);
  assert.equal(s.net, -3);
  assert.equal(s.balance, 97);
  assert.equal(s.biggest, 5);
  assert.equal(s.maxBetHands, 1);
  assert.equal(s.longestLosing, 2);
  assert.equal(s.currentLosing, 2);
  assert.equal(s.counts.jacks, 1);
  assert.equal(s.counts.none, 2);
  assert.equal(Math.round(s.returnPct), 63);
  assert.equal(computeStats([], []).returnPct, null);
});

test('parseBackup accepts a valid file and recomputes payouts', () => {
  const good = rec('a', 1, 5, hand('Jc Jd 8h 4s 2c'), 0b00011, hand('Jc Jd 8h 4s 2c'));
  const data = {
    app: 'video-poker', schema: 1, exportedAt: '2026-12-14T00:00:00.000Z', settings: { bet: 3 },
    hands: [{ ...good, won: 9999 }, { ...good, id: 'bad', bet: 9 }, null],
    buyins: [{ id: 'b1', at: 1, offset: 0, amount: 100 }, { id: 'b2', at: 1, offset: 0, amount: -5 }],
  };
  const out = parseBackup(data);
  assert.equal(out.hands.length, 1);
  assert.equal(out.hands[0].won, 5);
  assert.equal(out.buyIns.length, 1);
  assert.equal(out.settings.bet, 3);
  assert.equal(out.dropped, 3);
});

test('parseBackup rejects the wrong app, newer schemas and held cards that changed', () => {
  assert.throws(() => parseBackup({ app: 'other', schema: 1 }), /not a video poker backup/);
  assert.throws(() => parseBackup({ app: 'video-poker', schema: SCHEMA + 1 }), /newer version/);
  assert.throws(() => parseBackup(null), /not a video poker backup/);
  const cheat = rec('c', 1, 1, hand('2c 5d 8h Js Kc'), 0b00001, hand('Ac 5d 8h Js Kc'));
  assert.equal(parseBackup({ app: 'video-poker', schema: 1, hands: [cheat] }).hands.length, 0);
});

test('mergeById adds only records that are new, so importing twice changes nothing', () => {
  const a = { id: '1' }, b = { id: '2' };
  assert.deepEqual(mergeById([a], [a, b]), [b]);
  assert.deepEqual(mergeById([a, b], [a, b]), []);
});

test('held cards convert between the array and the saved mask', () => {
  for (let m = 0; m < 32; m++) assert.equal(heldMask(heldFromMask(m)), m);
  assert.deepEqual(heldFromMask(0b10101), [true, false, true, false, true]);
});

test('the schema 1 fixture upgrades to the current schema and imports', () => {
  const fixture = JSON.parse(readFileSync(new URL('./jacks-or-better-fixtures/schema-1.json', import.meta.url), 'utf8'));
  const up = upgrade(fixture);
  assert.equal(up.schema, SCHEMA);
  assert.deepEqual(up.sessions, []);
  const out = parseBackup(fixture);
  assert.equal(out.hands.length, 1);
  assert.equal(out.hands[0].sessionId, null);
  assert.equal(out.hands[0].won, 10, 'payout is recomputed from the cards');
  assert.equal(out.buyIns.length, 1);
  assert.equal(out.settings.bet, 5);
  assert.equal(out.dropped, 0);
});

test('upgrade does not change a current backup and refuses a schema it has no step for', () => {
  const cur = { app: 'video-poker', schema: SCHEMA, hands: [] };
  assert.equal(upgrade(cur), cur);
  assert.throws(() => upgrade({ app: 'video-poker', schema: 0 }), /can no longer be imported/);
});

test('parseBackup keeps sessions and drops malformed ones', () => {
  const out = parseBackup({ app: 'video-poker', schema: 3, sessions: [
    { id: 's1', at: 10, offset: 0, endedAt: 20, updatedAt: 20 }, { id: 's2' }, { id: 's3', at: 5, endedAt: 1 },
  ] });
  assert.equal(out.sessions.length, 2);
  assert.equal(out.sessions[1].endedAt, null, 'an end before the start is ignored');
  assert.equal(out.dropped, 1);
});

test('mergeSessions takes new sessions and later copies only', () => {
  const old = { id: 's', at: 1, offset: 0, endedAt: null, updatedAt: 5 };
  assert.deepEqual(mergeSessions([old], [old]), []);
  const later = { ...old, endedAt: 9, updatedAt: 9 };
  assert.deepEqual(mergeSessions([old], [later]), [later]);
  assert.deepEqual(mergeSessions([later], [old]), []);
  assert.equal(mergeSessions([], [old]).length, 1);
});

test('activeSession is the latest one that has not ended', () => {
  const a = { id: 'a', at: 1, offset: 0, endedAt: 2, updatedAt: 2 };
  const b = { id: 'b', at: 3, offset: 0, endedAt: null, updatedAt: 3 };
  const c = { id: 'c', at: 4, offset: 0, endedAt: null, updatedAt: 4 };
  assert.equal(activeSession([a]), null);
  assert.equal(activeSession([a, b, c]).id, 'c');
});

test('sessionStats counts only that session and measures its length', () => {
  const s = { id: 's', at: 1000, offset: 0, endedAt: null, updatedAt: 1000 };
  const h1 = { ...rec('a', 2000, 1, hand('2c 5d 8h Js Kc'), 0, hand('3c 5d 8h Js Kc')), sessionId: 's' };
  const h2 = { ...rec('b', 5000, 2, hand('Jc Jd 8h 4s 2c'), 0b00011, hand('Jc Jd 8h 4s 2c')), sessionId: 's' };
  const other = { ...rec('c', 9000, 5, hand('2c 5d 8h Js Kc'), 0, hand('3c 5d 8h Js Kc')), sessionId: 'x' };
  const st = sessionStats(s, [h1, h2, other]);
  assert.equal(st.hands, 2);
  assert.equal(st.net, -1);
  assert.equal(st.ms, 4000);
});

const H = 3600 * 1000;
const S = (id, at, endedAt = null) => ({ id, at, offset: 0, endedAt, updatedAt: endedAt ?? at });
const inSession = (id, at, sessionId, bet = 1) => ({ ...rec(id, at, bet, hand('2c 5d 8h Js Kc'), 0, hand('3c 5d 8h Js Kc')), sessionId });

test('planDeal opens the first session', () => {
  const plan = planDeal([], [], 1000, 'new', -300);
  assert.equal(plan.session.id, 'new');
  assert.equal(plan.session.offset, -300);
  assert.deepEqual(plan.changes, [plan.session]);
});

test('planDeal continues an open session within the idle gap and changes nothing', () => {
  const open = S('a', 0);
  const plan = planDeal([open], [inSession('h', 1000, 'a')], 1000 + SESSION_GAP, 'new');
  assert.equal(plan.session.id, 'a');
  assert.deepEqual(plan.changes, []);
});

test('planDeal closes a session idle past the gap at its last hand and opens another', () => {
  const open = S('a', 0);
  const plan = planDeal([open], [inSession('h', 2 * H, 'a')], 2 * H + SESSION_GAP + 1, 'new', 60);
  assert.equal(plan.changes.length, 2);
  assert.equal(plan.changes[0].id, 'a');
  assert.equal(plan.changes[0].endedAt, 2 * H, 'ends when the last hand was played, not when the next deal came');
  assert.equal(plan.session.id, 'new');
  assert.equal(open.endedAt, null, 'the input is not mutated');
});

test('planDeal measures idle time from the session start when it has no hands', () => {
  const plan = planDeal([S('a', 0)], [], SESSION_GAP + 1, 'new');
  assert.equal(plan.session.id, 'new');
  assert.equal(plan.changes[0].endedAt, 0);
});

test('endCurrent ends the open session at its last hand, or returns null', () => {
  assert.equal(endCurrent([S('a', 0, 5)], [], 10), null);
  const ended = endCurrent([S('a', 0)], [inSession('h', 4 * H, 'a')], 9 * H);
  assert.equal(ended.endedAt, 4 * H);
  assert.equal(ended.updatedAt, 9 * H);
});

test('closeSession never ends a session before it started', () => {
  assert.equal(closeSession(S('a', 100), 50, 200).endedAt, 100);
});

test('shownSession prefers the pick, then the open one, then the latest', () => {
  const a = S('a', 1, 2), b = S('b', 5, 6), c = S('c', 3);
  assert.equal(shownSession([a, b, c], 'a').id, 'a');
  assert.equal(shownSession([a, b, c], null).id, 'c');
  assert.equal(shownSession([a, b], null).id, 'b');
  assert.equal(shownSession([a, b, c], 'gone').id, 'c', 'a stale pick falls back');
  assert.equal(shownSession([], null), null);
});

test('scopeHands filters to the shown session, or returns everything', () => {
  const hs = [inSession('1', 1, 'a'), inSession('2', 2, 'b'), inSession('3', 3, null)];
  assert.equal(scopeHands(hs, 'all', null).length, 3);
  assert.deepEqual(scopeHands(hs, 'session', S('a', 0)).map((h) => h.id), ['1']);
  assert.deepEqual(scopeHands(hs, 'session', null), []);
});

test('sessionRows lists sessions newest first with their own stats', () => {
  const rows = sessionRows([S('a', 1), S('b', 9)], [inSession('1', 2, 'a'), inSession('2', 3, 'a'), inSession('3', 10, 'b')]);
  assert.deepEqual(rows.map((r) => r.session.id), ['b', 'a']);
  assert.deepEqual(rows.map((r) => r.stats.hands), [1, 2]);
  assert.equal(rows[1].stats.net, -2);
});

test('upsertById adds new records and replaces matching ones', () => {
  const out = upsertById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'b', v: 2 }, { id: 'c', v: 1 }]);
  assert.deepEqual(out, [{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: 'c', v: 1 }]);
});

test('newRound and finishRound produce a scored record linked to the session', () => {
  const round = newRound(3, 's', 500);
  assert.equal(round.bet, 3);
  assert.equal(round.sessionId, 's');
  round.held = [true, true, false, false, false];
  const h = finishRound(round, 'id1', -60);
  assert.equal(h.id, 'id1');
  assert.equal(h.sessionId, 's');
  assert.equal(h.held, 0b00011);
  assert.equal(h.rank, evaluate(h.final));
  assert.equal(h.won, payout(h.rank, 3));
  assert.deepEqual(h.final.slice(0, 2), h.dealt.slice(0, 2));
  assert.equal(parseBackup({ app: 'video-poker', schema: 3, hands: [h] }).hands.length, 1, 'a finished hand passes backup validation');
});

test('a round survives storage and bad stored rounds are refused', () => {
  const round = newRound(2, 's', 500);
  round.held[1] = true;
  assert.deepEqual(roundFromJson(roundToJson(round)), round);
  assert.equal(roundFromJson(null), null);
  assert.equal(roundFromJson('{'), null);
  assert.equal(roundFromJson(JSON.stringify({ ...round, bet: 9 })), null);
  assert.equal(roundFromJson(JSON.stringify({ ...round, deck: round.deck.slice(1) })), null);
  assert.equal(roundFromJson(JSON.stringify({ ...round, hand: [...round.hand.slice(1), round.hand[0] === 0 ? 1 : 0] })), null, 'duplicate cards');
});

test('the schema 2 fixture upgrades: its session loads with the coach off', () => {
  const fixture = JSON.parse(readFileSync(new URL('./jacks-or-better-fixtures/schema-2.json', import.meta.url), 'utf8'));
  assert.equal(upgrade(fixture).schema, SCHEMA);
  const out = parseBackup(fixture);
  assert.equal(out.sessions.length, 1);
  assert.equal(out.sessions[0].coach, false);
  assert.equal(out.hands[0].coach, undefined);
  assert.equal(out.dropped, 0);
});

test('a coach verdict and a session coach flag survive a backup; a bad verdict is dropped', () => {
  const verdict = { ok: false, best: 3, play: 'lowPair', mine: 'kOnly' };
  const round = newRound(1, 's', 5, undefined, true);
  assert.equal(round.coach, true);
  assert.equal(roundFromJson(roundToJson(round)).coach, true);
  const h = finishRound(round, 'id1', 0, verdict);
  const plan = planDeal([], [], 1, 'new', 0, { coach: true });
  const out = parseBackup({ app: 'video-poker', schema: SCHEMA, hands: [h, { ...h, id: 'x', coach: { ok: 'yes' } }], sessions: [plan.session] });
  assert.deepEqual(out.hands[0].coach, verdict);
  assert.equal(out.hands[1].coach, undefined);
  assert.equal(out.sessions[0].coach, true);
});

test('startsSession is true only when a deal would open a new session', () => {
  assert.equal(startsSession([], [], 1000), true);
  const s = { id: 's', at: 1000, offset: 0, endedAt: null, updatedAt: 1000, coach: false };
  assert.equal(startsSession([s], [], 2000), false);
  assert.equal(startsSession([s], [], 1000 + SESSION_GAP + 1), true);
});

test('classify names the plays on the strategy list and refuses the ones never played', () => {
  const k = (s) => classify(hand(s));
  assert.equal(k('Ah Kh Qh Jh'), 'royal4');
  assert.equal(k('Ah Kh Qh'), 'royal3');
  assert.equal(k('Th Jc Qd Ks'), 'tjqk');
  assert.equal(k('9h Tc Jd Qs'), 'outside4');
  assert.equal(k('9h Jc Qd Ks'), 'inside3h');
  assert.equal(k('Jh Qc Kd As'), 'inside4h');
  assert.equal(k('5h 6h 7h 9h'), 'sf4');
  assert.equal(k('2h 6h 7h 9h'), 'flush4');
  assert.equal(k('Ac 2d 3h 4s'), null, 'ace low inside straight, no high cards');
  assert.equal(k('2c 3d 4h 5s'), 'outside4', 'the ace completes a 2-5 straight');
  assert.equal(k('Jh Jd'), 'highPair');
  assert.equal(k('3h 3d'), 'lowPair');
  assert.equal(k('Jh Qh'), 'suitedQJ');
  assert.equal(k('Kh Jh'), 'suitedKQJ');
  assert.equal(k('Ah Qh'), 'suitedAx');
  assert.equal(k('Th Ah'), null, 'suited 10 and ace is never played');
  assert.equal(k('Jh Qd'), 'jqOff');
  assert.equal(k('Jh Kd'), 'kingOff');
  assert.equal(k('Jh Ad'), 'aceOff');
  assert.equal(k('Jh Qd Kc'), 'jqkOff');
  assert.equal(k('Jh Kd Ac'), null, 'three unsuited high cards, ace highest: keep the lowest two');
  assert.equal(k('Th'), null);
  assert.equal(k('Ah'), 'aOnly');
  assert.equal(classify([]), 'garbage');
  assert.equal(k('8h 9h Th'), 'sf3a');
  assert.equal(k('7h 8h Th'), 'sf3b');
  assert.equal(k('2h 3h 4h'), 'sf3b');
  assert.equal(k('Ah 2h 3h'), 'sf3b');
  assert.equal(k('5h 6h 9h'), 'sf3c');
  assert.equal(k('2h 6h 9h'), null);
  assert.equal(k('9h 9d 9c'), 'three');
  assert.equal(k('9h 9d 4c 4s'), 'twoPair');
  assert.equal(k('Ah Kd Qd Jh Th'), 'straight');
  assert.equal(k('9h 9d 9c 9s 2c'), 'four');
  assert.equal(k('9h 9d 4c 5s Kc'), null);
});

test('every play on the list has a distinct key and the values fall in order', () => {
  assert.equal(new Set(PLAYS.map((p) => p.key)).size, PLAYS.length);
  for (let i = 1; i < PLAYS.length; i++) assert.ok(PLAYS[i].value <= PLAYS[i - 1].value, PLAYS[i].key);
  assert.equal(playInfo('royal4').name, '4 to a royal flush');
});

test('listPlays offers one entry per way to hold the cards', () => {
  const plays = listPlays(hand('Jh Jd 8h 4s 2c'));
  assert.equal(plays.length, 32);
  assert.equal(plays[0b00011].key, 'highPair');
  assert.equal(plays[0].key, 'garbage');
});

test('judge: right and wrong holds on clear hands', () => {
  const dealt = hand('Jh Jd 8h 4s 2c');
  const held = (m) => heldFromMask(m);
  const right = judge(dealt, held(0b00011));
  assert.deepEqual(right, { ok: true, best: 0b00011, play: 'highPair', mine: 'highPair', ev: right.ev });
  assert.ok(Math.abs(right.ev - 1.5365) < 0.01);
  const wrong = judge(dealt, held(0b00001));
  assert.equal(wrong.ok, false);
  assert.equal(wrong.best, 0b00011);
  assert.equal(wrong.play, 'highPair');
  assert.equal(wrong.mine, 'jOnly');
  assert.equal(judge(hand('Ah Kh Qh Jh 2c'), held(0b11111)).ok, false, 'a hold the list never plays');
  assert.equal(judge(hand('Ah Kh Qh Jh 2c'), held(0b01111)).ok, true);
  assert.equal(judge(hand('9c 9d 9h 9s 2c'), held(0b01111)).ok, true);
  assert.equal(judge(hand('2c 5d 8h 9s Kc'), held(0)).ok, false);
});

test('judge says how much expected return a wrong hold gave up', () => {
  const dealt = hand('Jh Jd 8h 4s 2c');
  const wrong = judge(dealt, heldFromMask(0b00001));
  assert.ok(wrong.loss > 0.5 && wrong.loss < 1.2, `one J instead of the pair: ${wrong.loss}`);
  assert.ok(Math.abs(wrong.bestEv - 1.5365) < 0.01);
  assert.ok(Math.abs(wrong.loss - (wrong.bestEv - wrong.ev)) < 0.0002);
  assert.equal(wrong.ev, Math.round(exactReturn(dealt, 0b00001) * 10000) / 10000);
  assert.equal(judge(dealt, heldFromMask(0b00011)).loss, undefined, 'a right hold gives up nothing');
  assert.equal(lossText(0.5, 5), 'Expected return: 0.50 less per coin, 2.50 less on this 5-coin bet.');
  assert.equal(lossText(undefined, 5), '');
});

test('judge grades by the list and only flags a footnoted exception', () => {
  const dealt = hand('6d 2h Kc Jh Th');
  const usual = judge(dealt, heldFromMask(0b11000));
  assert.equal(usual.ok, true, 'the listed play is right');
  assert.equal(usual.alt, 'kingOff', 'and the exception is pointed out');
  const exception = judge(dealt, heldFromMask(0b01100));
  assert.equal(exception.ok, true, 'the exception play is never marked wrong');
  assert.equal(exception.alt, 'kingOff');
  assert.equal(judge(dealt, heldFromMask(0b00001)).ok, false);
  assert.equal(judge(hand('Jh Jd 8h 4s 2c'), heldFromMask(0b00011)).alt, undefined, 'ordinary hands carry no exception');
});

test('exactReturn matches known averages', () => {
  assert.ok(Math.abs(exactReturn(hand('Ah Kh Qh Jh 2c'), 0b01111) - 18.5532) < 0.001);
  assert.ok(Math.abs(exactReturn(hand('Jh Jd 8h 4s 2c'), 0b00011) - 1.5365) < 0.01);
});

test('coachStats counts decisions, the longest right run and what was missed', () => {
  const h = (at, ok, play = 'highPair') => ({ at, coach: { ok, play, mine: null } });
  const s = coachStats([h(1, true), h(2, true), h(3, false), h(4, true), h(5, false, 'royal3'), h(6, false), { at: 7 }]);
  assert.equal(s.decisions, 6);
  assert.equal(s.right, 3);
  assert.equal(s.wrong, 3);
  assert.equal(s.longest, 2);
  assert.deepEqual(s.misses, [{ play: 'highPair', count: 2 }, { play: 'royal3', count: 1 }]);
  assert.equal(s.accuracy, 50);
  assert.equal(coachStats([]).accuracy, null);
});

test('missedHands lists every wrong hold newest first with what was dealt, held and wanted', () => {
  const dealt = hand('2c 7d Js Ks Kd');
  const wrong = judge(dealt, [false, false, true, false, false]);
  const rec = (id, at, coach) => ({ id, at, bet: 5, dealt, held: 0b00100, ...(coach ? { coach } : {}) });
  const out = missedHands([
    rec('old', 1, wrong), rec('right', 2, { ok: true, best: 0b11000, play: 'highPair', mine: 'highPair' }),
    rec('new', 3, wrong), rec('plain', 4, null), rec('off', 0, { ...wrong, alt: 'lowPair' }),
  ]);
  assert.deepEqual(out.map((m) => m.id), ['new', 'old', 'off']);
  assert.deepEqual(out[0], { id: 'new', at: 3, bet: 5, dealt, held: 0b00100, best: 0b11000, play: 'highPair', mine: 'jOnly', alt: null, loss: wrong.loss, ev: wrong.ev, bestEv: wrong.bestEv });
  assert.equal(out[2].alt, 'lowPair');
  assert.equal(describeHold(dealt, out[0].held, cardName), 'J♠');
  assert.equal(describeHold(dealt, out[0].best, cardName), 'K♠ K♦');
  assert.deepEqual(missedHands([]), []);
});

// Local-time helper: these rules compare calendar days on the device, so build times the same way.
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();

test('endIfStale ends a session on a new day after at least six hours, at the last hand', () => {
  const s = S('a', at(14, 20));
  const hs = [inSession('h', at(14, 23), 'a')];
  const ended = endIfStale([s], hs, at(15, 6));
  assert.equal(ended.id, 'a');
  assert.equal(ended.endedAt, at(14, 23));
  assert.equal(ended.updatedAt, at(15, 6));
});

test('endIfStale does nothing on the same day, even after six hours', () => {
  const hs = [inSession('h', at(14, 1), 'a')];
  assert.equal(endIfStale([S('a', at(14, 1))], hs, at(14, 23)), null);
});

test('endIfStale does nothing on a new day before six hours have passed', () => {
  const hs = [inSession('h', at(14, 23), 'a')];
  assert.equal(endIfStale([S('a', at(14, 23))], hs, at(15, 2)), null);
});

test('endIfStale ends at exactly six hours on a new day', () => {
  const hs = [inSession('h', at(14, 20), 'a')];
  assert.ok(endIfStale([S('a', at(14, 20))], hs, at(15, 2)));
  assert.equal(endIfStale([S('a', at(14, 20))], hs, at(15, 1, 59)), null);
});

test('endIfStale uses the session start when it has no hands, and ignores ended sessions', () => {
  assert.ok(endIfStale([S('a', at(14, 8))], [], at(16, 8)));
  assert.equal(endIfStale([S('a', at(14, 8), at(14, 9))], [], at(16, 8)), null);
  assert.equal(endIfStale([], [], at(16, 8)), null);
});

test('parseCap accepts whole numbers from 1 to 9999 and treats anything else as no limit', () => {
  assert.equal(parseCap('50'), 50);
  assert.equal(parseCap(' 50 '), 50);
  assert.equal(parseCap(50), 50);
  assert.equal(parseCap('1'), 1);
  assert.equal(parseCap('9999'), 9999);
  for (const bad of ['', '0', '-5', '2.5', '10000', 'abc', '5e1', 0, -1, 1.5, null, undefined, NaN]) assert.equal(parseCap(bad), null, String(bad));
});

const capped = (id, cap, endedAt = null) => ({ ...S(id, 0, endedAt), coach: false, cap });

test('a new session takes the limit chosen at the deal, and an open one keeps its own', () => {
  assert.equal(planDeal([], [], 1000, 'n', 0, { cap: 50 }).session.cap, 50);
  assert.equal(planDeal([], [], 1000, 'n', 0, { cap: '' }).session.cap, null);
  assert.equal(planDeal([], [], 1000, 'n').session.cap, null);
  const open = capped('a', 10);
  const plan = planDeal([open], [inSession('h', 500, 'a')], 1000, 'n', 0, { cap: 50 });
  assert.equal(plan.session.id, 'a');
  assert.equal(plan.session.cap, 10);
  assert.deepEqual(plan.changes, []);
});

test('sessionHandCount counts only that session', () => {
  const hs = [inSession('1', 1, 'a'), inSession('2', 2, 'a'), inSession('3', 3, 'b')];
  assert.equal(sessionHandCount(S('a', 0), hs), 2);
  assert.equal(sessionHandCount(S('c', 0), hs), 0);
});

test('endIfFull ends the open session at its last hand once the limit is reached', () => {
  const s = capped('a', 2);
  assert.equal(endIfFull([s], [inSession('1', 100, 'a')], 900), null, 'one of two hands');
  const ended = endIfFull([s], [inSession('1', 100, 'a'), inSession('2', 200, 'a')], 900);
  assert.equal(ended.id, 'a');
  assert.equal(ended.endedAt, 200);
  assert.equal(ended.updatedAt, 900);
  assert.equal(endIfFull([capped('a', null)], [inSession('1', 1, 'a'), inSession('2', 2, 'a')], 9), null, 'no limit');
  assert.equal(endIfFull([capped('a', 1, 5)], [inSession('1', 1, 'a')], 9), null, 'already ended');
  assert.equal(endIfFull([capped('a', 1)], [inSession('1', 1, 'other')], 9), null, 'hands from another session');
  assert.equal(endIfFull([], [], 9), null);
});

test('a deal into a session that is already full closes it and opens a new one with the chosen limit', () => {
  const full = capped('a', 2);
  const hs = [inSession('1', 100, 'a'), inSession('2', 200, 'a')];
  const plan = planDeal([full], hs, 300, 'n', 0, { coach: true, cap: 25 });
  assert.equal(plan.changes.length, 2);
  assert.equal(plan.changes[0].endedAt, 200);
  assert.equal(plan.session.id, 'n');
  assert.equal(plan.session.cap, 25);
  assert.equal(plan.session.coach, true);
  assert.equal(startsSession([full], hs, 300), true, 'the coach and limit are open again');
  assert.equal(startsSession([full], [hs[0]], 300), false);
});

test('parseBackup keeps a valid limit on a session and drops an invalid one', () => {
  const out = parseBackup({ app: 'video-poker', schema: SCHEMA, sessions: [
    { id: 'a', at: 1, cap: 50 }, { id: 'b', at: 1, cap: 0 }, { id: 'c', at: 1, cap: '50' }, { id: 'd', at: 1 },
  ] });
  assert.deepEqual(out.sessions.map((x) => x.cap), [50, null, null, null]);
});

test('the schema 3 fixture upgrades: its session loads with no hand limit and keeps the coach', () => {
  const fixture = JSON.parse(readFileSync(new URL('./jacks-or-better-fixtures/schema-3.json', import.meta.url), 'utf8'));
  assert.equal(upgrade(fixture).schema, SCHEMA);
  const out = parseBackup(fixture);
  assert.equal(out.sessions[0].cap, null);
  assert.equal(out.sessions[0].coach, true);
  assert.equal(out.hands[0].coach.ok, true);
  assert.equal(out.dropped, 0);
});

test('a flag set during the deal is saved on the hand and survives a stored round', () => {
  const round = newRound(2, 's', 500);
  assert.equal(round.flag, false);
  assert.equal(finishRound(round, 'a').flag, undefined, 'an unflagged hand carries no flag');
  round.flag = true;
  assert.equal(roundFromJson(roundToJson(round)).flag, true);
  assert.equal(roundFromJson(JSON.stringify({ ...round, flag: 'yes' })).flag, false, 'only true counts');
  const h = finishRound(round, 'b');
  assert.equal(h.flag, true);
  const out = parseBackup({ app: 'video-poker', schema: SCHEMA, hands: [h, { ...h, id: 'c', flag: 'yes' }, { ...h, id: 'd', flag: false }] });
  assert.deepEqual(out.hands.map((x) => x.flag), [true, undefined, undefined]);
});

test('flaggedHands returns only flagged hands, newest first', () => {
  const f = (id, at, flag) => ({ ...inSession(id, at, 's'), ...(flag ? { flag: true } : {}) });
  assert.deepEqual(flaggedHands([f('a', 1, true), f('b', 2, false), f('c', 3, true), f('d', 2, true)]).map((h) => h.id), ['c', 'd', 'a']);
  assert.deepEqual(flaggedHands([]), []);
});

test('the schema 4 fixture upgrades: its session keeps its limit and its hand is not flagged', () => {
  const fixture = JSON.parse(readFileSync(new URL('./jacks-or-better-fixtures/schema-4.json', import.meta.url), 'utf8'));
  assert.equal(upgrade(fixture).schema, SCHEMA);
  const out = parseBackup(fixture);
  assert.equal(out.sessions[0].cap, 50);
  assert.equal(out.hands[0].flag, undefined);
  assert.equal(out.dropped, 0);
});

test('parseBankroll accepts whole dollars from 1 to a million and treats anything else as none', () => {
  assert.equal(parseBankroll('100'), 100);
  assert.equal(parseBankroll(' 25 '), 25);
  assert.equal(parseBankroll(1), 1);
  assert.equal(parseBankroll('1000000'), 1000000);
  for (const bad of ['', '0', '-5', '12.5', '1000001', 'abc', null, undefined, 0, 2.5]) assert.equal(parseBankroll(bad), null, String(bad));
});

test('opening a session also opens its starting buy-in, and continuing one does not', () => {
  const plan = planDeal([], [], 1000, 'n', -60, { bankroll: '200', buyInId: 'b' });
  assert.deepEqual(plan.buyIns, [{ id: 'b', at: 1000, offset: -60, sessionId: 'n', amount: 200 }]);
  assert.deepEqual(planDeal([], [], 1000, 'n', 0, { bankroll: '' }).buyIns, [], 'no bankroll, nothing put in');
  const open = capped('a', null);
  assert.deepEqual(planDeal([open], [inSession('h', 500, 'a')], 1000, 'n', 0, { bankroll: 200, buyInId: 'b' }).buyIns, []);
  const full = capped('f', 1);
  const next = planDeal([full], [inSession('h', 500, 'f')], 1000, 'n', 0, { bankroll: 50, buyInId: 'b2' });
  assert.equal(next.buyIns[0].sessionId, 'n', 'a full session is replaced and the new one gets the bankroll');
  assert.equal(next.buyIns[0].amount, 50);
});

test("sessionBuyIns lists one session's money oldest first", () => {
  const b = (id, at, sessionId) => ({ id, at, offset: 0, sessionId, amount: 10 });
  assert.deepEqual(sessionBuyIns(S('a', 0), [b('x', 5, 'a'), b('y', 1, 'b'), b('z', 2, 'a')]).map((x) => x.id), ['z', 'x']);
});

test("parseBackup keeps a buy-in's session and ignores one that is not text", () => {
  const out = parseBackup({ app: 'video-poker', schema: SCHEMA, buyins: [
    { id: 'a', at: 1, amount: 100, sessionId: 's' }, { id: 'b', at: 1, amount: 100 }, { id: 'c', at: 1, amount: 100, sessionId: 5 },
  ] });
  assert.deepEqual(out.buyIns.map((x) => x.sessionId), ['s', null, null]);
});

test('the schema 5 fixture upgrades: each buy-in goes to the session it falls in or the next one to start', () => {
  const fixture = JSON.parse(readFileSync(new URL('./jacks-or-better-fixtures/schema-5.json', import.meta.url), 'utf8'));
  assert.equal(upgrade(fixture).schema, SCHEMA);
  const out = parseBackup(fixture);
  const home = Object.fromEntries(out.buyIns.map((b) => [b.id, b.sessionId]));
  assert.deepEqual(home, {
    'fixture-b0': 'fixture-s1', // before every session: the first one to start
    'fixture-b1': 'fixture-s1', // just before the first session started
    'fixture-b2': 'fixture-s1', // inside it
    'fixture-b3': 'fixture-s2', // between sessions: the next one to start
    'fixture-b4': 'fixture-s2', // inside the open session
  });
  assert.equal(out.dropped, 0);
});

test('an upgraded buy-in after every ended session belongs to none, and one already assigned is kept', () => {
  const up = upgrade({ app: 'video-poker', schema: 5, sessions: [{ id: 's', at: 10, endedAt: 20 }], buyins: [
    { id: 'late', at: 99, amount: 5 }, { id: 'kept', at: 15, amount: 5, sessionId: 'other' },
  ] });
  assert.equal(up.buyins[0].sessionId, null);
  assert.equal(up.buyins[1].sessionId, 'other');
});

test('assignBuyIns only touches buy-ins with no session field, so none stays none', () => {
  const sessions = [{ id: 's', at: 10, endedAt: 20 }];
  const out = assignBuyIns([
    { id: 'legacy', at: 15, amount: 5 }, { id: 'none', at: 99, amount: 5, sessionId: null }, { id: 'kept', at: 15, amount: 5, sessionId: 'x' },
  ], sessions);
  assert.deepEqual(out.map((b) => b.sessionId), ['s', null, 'x']);
  const again = assignBuyIns(out, [...sessions, { id: 'later', at: 200, endedAt: null }]);
  assert.equal(again[1].sessionId, null, 'a later session does not absorb money that belonged to none');
  assert.equal(again[1], out[1], 'untouched records are returned as they were');
});

test('reviewHands lists misses first, shows a missed and flagged hand once as flagged, then the other flagged hands', () => {
  const missed = [{ id: 'c' }, { id: 'a' }];
  const flagged = [{ id: 'd' }, { id: 'c' }, { id: 'b' }];
  const out = reviewHands(missed, flagged);
  assert.deepEqual(out.map((r) => (r.kind === 'missed' ? r.miss.id : r.hand.id)), ['c', 'a', 'd', 'b']);
  assert.deepEqual(out.map((r) => r.kind), ['missed', 'missed', 'flagged', 'flagged']);
  assert.deepEqual(out.filter((r) => r.kind === 'missed').map((r) => r.flagged), [true, false]);
  assert.deepEqual(reviewHands([], []), []);
});

test('removeSession drops the session with its hands and buy-ins and leaves the rest alone', () => {
  const sessions = [{ id: 's1' }, { id: 's2' }];
  const hands = [{ id: 'a', sessionId: 's1' }, { id: 'b', sessionId: 's2' }, { id: 'c', sessionId: 's1' }];
  const buyIns = [{ id: 'x', sessionId: 's1' }, { id: 'y', sessionId: 's2' }, { id: 'z', sessionId: null }];
  const out = removeSession(sessions, hands, buyIns, 's1');
  assert.deepEqual(out.sessions.map((s) => s.id), ['s2']);
  assert.deepEqual(out.hands.map((h) => h.id), ['b']);
  assert.deepEqual(out.buyIns.map((b) => b.id), ['y', 'z']);
  assert.deepEqual(out.removed, { sessions: ['s1'], hands: ['a', 'c'], buyIns: ['x'] });
  assert.equal(sessions.length, 2); assert.equal(hands.length, 3); assert.equal(buyIns.length, 3);
  assert.deepEqual(removeSession(sessions, hands, buyIns, 'nope').removed, { sessions: [], hands: [], buyIns: [] });
});

test('exactReturn pays a royal flush 800 a coin at five coins and 250 below that', () => {
  const royal = cards('As Ks Qs Js Ts');
  assert.equal(exactReturn(royal, 0b11111), 800);
  assert.equal(exactReturn(royal, 0b11111, 250), 250);
  const four = cards('As Ks Qs Js 2c');
  assert.ok(exactReturn(four, 0b01111, 250) < exactReturn(four, 0b01111) / 2, 'four to a royal is worth far less below five coins');
  assert.equal(exactReturn(royal, 0b11111), 800, 'the five coin pay is back after a lower one was scored');
});

test('handExpectation is the worth of your hold and of the list hold, at the pay of the bet', () => {
  const hand = cards('2c 7d Js Ks Kd');
  const wrong = handExpectation(hand, 0b00100, 5);
  assert.ok(wrong.ev < 0.5 && wrong.bestEv > 1.5, 'a lone jack is worth far less than the pair of kings');
  assert.deepEqual(handExpectation(hand, 0b11000, 5), { ev: wrong.bestEv, bestEv: wrong.bestEv });
  assert.deepEqual(handExpectation(hand, 0b00100, 1), wrong, 'a hand with no royal in reach is worth the same at one coin');
  const royalDraw = cards('As Ks Qs Js 2c');
  const five = handExpectation(royalDraw, 0b01111, 5); const one = handExpectation(royalDraw, 0b01111, 1);
  assert.ok(five.ev > 18 && one.ev < 8, 'four to a royal is worth far less below five coins');
  assert.equal(one.bestEv, one.ev);
});

test('sessionWorth adds up what a session was worth, in dollars, and reuses the coach figure at five coins', () => {
  const hand = cards('2c 7d Js Ks Kd');
  const right = { dealt: hand, held: 0b11000, bet: 5 };
  const wrong = { dealt: hand, held: 0b00100, bet: 5 };
  const w = sessionWorth([right, wrong]);
  const pair = handExpectation(hand, 0b11000, 5);
  const lone = handExpectation(hand, 0b00100, 5);
  assert.equal(w.n, 2);
  assert.equal(w.expected, Math.round(((pair.ev - 1) * 5 + (lone.ev - 1) * 5) * 10000) / 10000);
  assert.equal(w.best, Math.round(((pair.ev - 1) * 5 * 2) * 10000) / 10000);
  const told = sessionWorth([{ ...wrong, coach: { ev: 2, bestEv: 3 } }]);
  assert.deepEqual(told, { n: 1, expected: 5, best: 10 }, 'a coach figure at five coins is used as it stands');
  const small = sessionWorth([{ ...wrong, bet: 2, coach: { ev: 2, bestEv: 3 } }]);
  assert.ok(small.expected < 0, 'below five coins the coach figure is not used, since it counted a royal flush at 800');
  assert.deepEqual(sessionWorth([]), { n: 0, expected: 0, best: 0 });
});

test('worthKnown says whether a session is scored over all of its hands', () => {
  assert.equal(worthKnown({ id: 's' }, 0), true, 'no hands, nothing to score');
  assert.equal(worthKnown({ id: 's' }, 3), false);
  assert.equal(worthKnown({ id: 's', worth: { n: 3, expected: 0, best: 0 } }, 3), true);
  assert.equal(worthKnown({ id: 's', worth: { n: 2, expected: 0, best: 0 } }, 3), false, 'a session that gained hands is scored again');
});

test('worthSummary covers ended, scored sessions only, with the actual net of the same sessions', () => {
  const sessions = [
    { id: 'a', endedAt: 10, worth: { n: 2, expected: -3, best: -1 } },
    { id: 'b', endedAt: 20 },                                          // ended, not scored yet
    { id: 'c', endedAt: null, worth: { n: 1, expected: -9, best: -9 } }, // still open
    { id: 'd', endedAt: 30 },                                          // ended with no hands
  ];
  const hands = [
    { sessionId: 'a', bet: 5, won: 0 }, { sessionId: 'a', bet: 5, won: 10 },
    { sessionId: 'b', bet: 5, won: 100 }, { sessionId: 'c', bet: 5, won: 0 },
  ];
  const x = worthSummary(sessions, hands);
  assert.equal(x.ended, 3); assert.equal(x.scored, 2);
  assert.equal(x.expected, -3); assert.equal(x.best, -1); assert.equal(x.actual, 0);
  assert.equal(x.over, 3); assert.equal(x.cost, 2);
  assert.deepEqual(worthSummary([], []), { ended: 0, scored: 0, expected: 0, best: 0, actual: 0, over: 0, cost: 0 });
});

test('the schema 6 fixture upgrades with no worth, and a session keeps a well formed worth but not a broken one', () => {
  const fixture = JSON.parse(readFileSync(new URL('./jacks-or-better-fixtures/schema-6.json', import.meta.url), 'utf8'));
  assert.equal(upgrade(fixture).schema, SCHEMA);
  const out = parseBackup(fixture);
  assert.equal(out.sessions.length, 2);
  assert.equal(out.sessions[0].worth, undefined, 'older sessions are not scored yet');
  assert.equal(out.dropped, 0);
  const keep = parseBackup({ ...fixture, schema: SCHEMA, sessions: [{ ...fixture.sessions[0], worth: { n: 1, expected: -2.5, best: -1, extra: 'x' } }] });
  assert.deepEqual(keep.sessions[0].worth, { n: 1, expected: -2.5, best: -1 });
  for (const bad of [{ n: -1, expected: 0, best: 0 }, { n: 1.5, expected: 0, best: 0 }, { n: 1, expected: 'x', best: 0 }, { n: 1, expected: 0, best: Infinity }, { n: 1, expected: 1e9, best: 0 }, 'x', null]) {
    const out2 = parseBackup({ ...fixture, schema: SCHEMA, sessions: [{ ...fixture.sessions[0], worth: bad }] });
    assert.equal(out2.sessions[0].worth, undefined);
    assert.equal(out2.dropped, 0, 'the session itself is kept');
  }
});

test('the simple strategy only names plays on the full list, each once, and ends with discarding everything', () => {
  const known = new Set(PLAYS.map((p) => p.key));
  const seen = new Set();
  for (const line of SIMPLE) for (const k of line.keys) { assert.ok(known.has(k), k); assert.ok(!seen.has(k), `${k} twice`); seen.add(k); }
  assert.equal(SIMPLE.length, 14);
  assert.deepEqual(SIMPLE.at(-1).keys, []);
});

test('simpleHold keeps what the card says', () => {
  const hold = (s) => simpleHold(cards(s));
  assert.equal(hold('As Ks Qs Js Ts'), 0b11111, 'a royal flush');
  assert.equal(hold('2h 9d 9s Ah Kc'), 0b00110, 'a pair of nines');
  assert.equal(hold('As Ks Qs Js 2c'), 0b01111, '4 to a royal flush');
  assert.equal(hold('7h Jd Qs 3c 9h'), 0b00110, 'two unsuited high cards');
  assert.equal(hold('2c 5d 7h 9s Kd'), 0b10000, 'one high card');
  assert.equal(hold('2c 5d 7h 9s 3d'), 0, 'nothing worth keeping');
  assert.equal(hold('As Ks Qs 2c 7d'), 0b00111, '3 to a royal flush');
  assert.equal(hold('9h Jh Kh 2c 7d'), 0b00110, 'suited J K: the card has no line for 3 to a straight flush, so it keeps the two suited high cards');
  assert.equal(hold('Ah Kd Qc 2s 7d'), 0b00110, 'three high cards with an ace keeps the lowest two');
  assert.equal(hold('Jh Kd Qc 2s 7d'), 0b00111, 'J Q K together');
});

test('the simple strategy gives up under half a point of return against the full list', () => {
  let seed = 424242;
  const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const garbage = PLAYS.find((p) => p.key === 'garbage').value;
  const ev = (hand, m) => (m === 0 ? garbage : exactReturn(hand, m));
  let sum = 0; const N = 4000;
  for (let i = 0; i < N; i++) {
    const hand = shuffledDeck(rnd).slice(0, 5);
    const pl = listPlays(hand);
    const full = pl.reduce((b, p) => (p.value > b.value ? p : b)).mask;
    const simple = simpleHold(hand);
    if (full !== simple) sum += ev(hand, simple) - ev(hand, full);
  }
  const mean = sum / N;
  assert.ok(mean <= 0, 'never better than the full list');
  assert.ok(mean > -0.005, `cost ${mean}`);
});

test('nextBest names the best other hold on the list and what it is worth, never the hold you made', () => {
  const kings = cards('2c 7d Js Ks Kd');
  const n = nextBest(kings, 0b11000);
  assert.notEqual(n.mask, 0b11000);
  assert.equal(n.play, 'suitedKQJ');
  assert.ok(Math.abs(n.ev - 0.5317) < 0.0002);
  assert.ok(judge(kings, heldFromMask(0b11000)).ev > n.ev + 1, 'a pair of kings is far ahead of the suited king jack');
  const royal = cards('As Ks Qs Js 2c');
  assert.equal(nextBest(royal, 0b01111).play, 'royal3');
  const close = nextBest(cards('Jh Kd Qc 2s 7d'), 0b00111);
  assert.equal(close.play, 'jqOff');
  assert.ok(close.ev < judge(cards('Jh Kd Qc 2s 7d'), heldFromMask(0b00111)).ev, 'J Q K edges out J Q');
});

test('nextBest counts discarding everything as a play', () => {
  const dead = cards('2c 5d 7h 9s Jd');
  const n = nextBest(dead, 0b10000);
  assert.ok(n && n.mask !== 0b10000);
  assert.ok(nextBest(dead, 0).ev > 0.4, 'holding the jack is worth more than discarding everything');
});
