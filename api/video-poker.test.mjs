import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HANDS, EXPECTED, evaluate, payout, deal, draw, shuffledDeck, heldMask, computeStats, parseBackup,
  mergeById, mergeSessions, activeSession, sessionStats, toCsv, cardName,
} from '../web/video-poker/game.js';

// "As Kh" style helper: rank letters then suit letters c d h s.
const card = (s) => '23456789TJQKA'.indexOf(s[0]) + 13 * 'cdhs'.indexOf(s[1]);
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
  assert.throws(() => parseBackup({ app: 'video-poker', schema: 3 }), /newer version/);
  assert.throws(() => parseBackup(null), /not a video poker backup/);
  const cheat = rec('c', 1, 1, hand('2c 5d 8h Js Kc'), 0b00001, hand('Ac 5d 8h Js Kc'));
  assert.equal(parseBackup({ app: 'video-poker', schema: 1, hands: [cheat] }).hands.length, 0);
});

test('mergeById adds only records that are new, so importing twice changes nothing', () => {
  const a = { id: '1' }, b = { id: '2' };
  assert.deepEqual(mergeById([a], [a, b]), [b]);
  assert.deepEqual(mergeById([a, b], [a, b]), []);
});

test('toCsv lists one row per hand, oldest first', () => {
  const h = rec('a', 0, 1, hand('Jc Jd 8h 4s 2c'), 0b00011, hand('Jc Jd 8h 4s 2c'));
  const lines = toCsv([h]).trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^1970-01-01T00:00:00.000Z,,1,J♣ J♦ 8♥ 4♠ 2♣,J♣ J♦,J♣ J♦ 8♥ 4♠ 2♣,Jacks or better,1$/);
});

test('schema 1 backups still import, with hands in no session', () => {
  const h = rec('a', 1, 1, hand('Jc Jd 8h 4s 2c'), 0b00011, hand('Jc Jd 8h 4s 2c'));
  const out = parseBackup({ app: 'video-poker', schema: 1, hands: [h], buyins: [] });
  assert.equal(out.hands[0].sessionId, null);
  assert.deepEqual(out.sessions, []);
});

test('parseBackup keeps sessions and drops malformed ones', () => {
  const out = parseBackup({ app: 'video-poker', schema: 2, sessions: [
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
