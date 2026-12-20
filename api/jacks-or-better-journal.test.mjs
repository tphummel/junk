import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APP, SCHEMA, UNITS, startLive, addMoney, setHands, setNote, setPayoutNote, endLive, openLive, liveTotals, allTime, coinsToMoney,
  cleanCards, buildPhoto, buildEntry, sessionEntries, removeLive, parseBackup, mergeNewer, toBackup, parseWhole,
} from '../web/jacks-or-better/journal.js';
import { judge } from '../web/jacks-or-better/coach.js';

const card = (s) => '23456789TJQKA'.indexOf(s[0]) + 13 * 'cdhs'.indexOf(s[1]);
const cards = (s) => s.split(' ').map(card);

test('startLive records the start, the coin value and the first money in', () => {
  const s = startLive(1000, 'a', -300, { unit: 25, note: '  Aisle 4 ', moneyIn: 40, inId: 'i1' });
  assert.deepEqual(s, { id: 'a', at: 1000, offset: -300, endedAt: null, updatedAt: 1000, unit: 25, note: 'Aisle 4', payoutNote: '', hands: 0,
    ins: [{ id: 'i1', at: 1000, amount: 40 }], out: null });
  assert.deepEqual(startLive(1, 'b', 0).ins, []);
  assert.equal(startLive(1, 'b', 0, { unit: 7 }).unit, 100);
  assert.ok(UNITS.includes(startLive(1, 'b', 0, { unit: 50 }).unit));
});

test('adding money, counting hands, noting and ending change a copy', () => {
  const s = startLive(1000, 'a', 0, { moneyIn: 20, inId: 'i1' });
  const s2 = addMoney(s, 2000, 'i2', 30);
  assert.equal(s.ins.length, 1);
  assert.deepEqual(s2.ins.map((m) => m.amount), [20, 30]);
  assert.equal(s2.updatedAt, 2000);
  assert.equal(setHands(s, 5, 12).hands, 12);
  assert.equal(setHands(s, 5, -3).hands, 0);
  assert.equal(setNote(s, 5, ' hi ').note, 'hi');
  const paid = setPayoutNote(s, 6, '  Hand pay $1,200, ticket 77 ');
  assert.equal(paid.payoutNote, 'Hand pay $1,200, ticket 77'); assert.equal(paid.updatedAt, 6); assert.equal(s.payoutNote, '');
  assert.deepEqual(liveTotals(paid, 100), liveTotals(s, 100), 'the payout note changes no total');
  const e = endLive(s2, 9000, 80);
  assert.equal(e.endedAt, 9000); assert.equal(e.out, 80); assert.equal(s2.endedAt, null);
  assert.equal(endLive(s, 500, 0).endedAt, 1000);
});

test('openLive finds the latest session not yet ended', () => {
  const a = startLive(1, 'a', 0); const b = startLive(5, 'b', 0); const c = endLive(startLive(9, 'c', 0), 10, 0);
  assert.equal(openLive([a, b, c]).id, 'b');
  assert.equal(openLive([c]), null);
});

test('liveTotals has money in, money out and net only once cashed out', () => {
  const s = addMoney(startLive(0, 'a', 0, { moneyIn: 100, inId: 'i' }), 1, 'j', 50);
  assert.deepEqual(liveTotals(s, 60000), { moneyIn: 150, moneyOut: null, net: null, ms: 60000, hands: 0 });
  const e = endLive(setHands(s, 2, 90), 3600000, 120);
  assert.deepEqual(liveTotals(e, 9e9), { moneyIn: 150, moneyOut: 120, net: -30, ms: 3600000, hands: 90 });
});

test('allTime counts money out and net for ended sessions only', () => {
  const a = endLive(setHands(startLive(0, 'a', 0, { moneyIn: 100, inId: 'i' }), 1, 50), 1000, 160);
  const b = setHands(startLive(5000, 'b', 0, { moneyIn: 40, inId: 'j' }), 6000, 10);
  const entries = [{ verdict: { ok: true } }, { verdict: { ok: false } }, { verdict: null }];
  assert.deepEqual(allTime([a, b], entries), { sessions: 2, ended: 1, hands: 60, ms: 1000, moneyIn: 140, moneyOut: 160, net: 60,
    logged: 3, judged: 2, optimal: 1 });
  assert.equal(allTime([], []).net, 0);
});

test('coinsToMoney shows dollars at the machine coin value', () => {
  assert.equal(coinsToMoney(125, 25), '$31.25');
  assert.equal(coinsToMoney(40, 25), '$10');
  assert.equal(coinsToMoney(4000, 100), '$4,000');
  assert.equal(coinsToMoney(0, 100), '$0');
});

test('parseWhole accepts digits within range only', () => {
  assert.equal(parseWhole('40', 0, 100), 40); assert.equal(parseWhole(' 7 ', 0, 100), 7);
  assert.equal(parseWhole('0', 0, 100), 0); assert.equal(parseWhole('0', 1, 100), null);
  for (const v of ['', '4.5', '-3', 'x', '101', null, undefined]) assert.equal(parseWhole(v, 0, 100), null);
});

test('cleanCards needs five different cards', () => {
  assert.deepEqual(cleanCards([0, 1, 2, 3, 4]), [0, 1, 2, 3, 4]);
  for (const bad of [[0, 1, 2, 3], [0, 0, 1, 2, 3], [0, 1, 2, 3, 52], [0, 1, 2, 3, 1.5], null, 'x']) assert.equal(cleanCards(bad), null);
});

test('buildEntry judges a hold the way the coach does and keeps the payout as entered', () => {
  const dealt = cards('2c 7d Js Ks Kd');
  const held = [false, false, true, false, false];
  const e = buildEntry({ sessionId: 's', now: 5, id: 'e', offset: -60, bet: 5, dealt, held });
  assert.deepEqual(e.verdict, judge(dealt, held));
  assert.equal(e.verdict.ok, false);
  assert.equal(e.held, 0b00100);
  assert.equal(e.rank, null); assert.equal(e.won, null);
  const win = buildEntry({ sessionId: 's', now: 5, id: 'w', bet: 5, rank: 'four', won: 120 });
  assert.equal(win.won, 120, 'what the machine paid is kept, not worked out from the paytable');
  assert.equal(win.dealt, null); assert.equal(win.verdict, null);
  assert.equal(buildEntry({ sessionId: 's', now: 5, id: 'r', bet: 5, rank: 'four' }).won, null, 'a result alone pays nothing');
  assert.equal(buildEntry({ sessionId: 's', now: 5, id: 'r', bet: 5, won: 0 }).won, 0);
  assert.equal(buildEntry({ sessionId: 's', now: 5, id: 'r', bet: 5, won: 4000 }).rank, null);
  const both = buildEntry({ sessionId: 's', now: 5, id: 'b', bet: 1, dealt: cards('Ah Kh Qh Jh 2c'), held: [true, true, true, true, false], rank: 'royal', won: 245 });
  assert.equal(both.verdict.ok, true); assert.equal(both.won, 245);
  for (const bad of [-1, 1.5, '12', 1000001]) assert.equal(buildEntry({ sessionId: 's', now: 5, id: 'x', bet: 5, rank: 'four', won: bad }).won, null);
});

test('buildEntry refuses empty or invalid entries and judges nothing without a hold', () => {
  const base = { sessionId: 's', now: 1, id: 'x', bet: 5 };
  assert.equal(buildEntry(base), null);
  assert.equal(buildEntry({ ...base, bet: 6, rank: 'four' }), null);
  assert.equal(buildEntry({ ...base, bet: 0, rank: 'four' }), null);
  assert.equal(buildEntry({ ...base, rank: 'nonsense' }), null);
  assert.equal(buildEntry({ ...base, dealt: [0, 0, 1, 2, 3] }), null);
  const noHold = buildEntry({ ...base, dealt: cards('2c 7d Js Ks Kd') });
  assert.equal(noHold.verdict, null); assert.equal(noHold.held, null);
});

test('sessionEntries lists one session newest first and removeLive drops a session with its hands', () => {
  const mk = (id, sessionId, at) => ({ id, sessionId, at });
  const entries = [mk('a', 's1', 1), mk('b', 's2', 2), mk('c', 's1', 3)];
  assert.deepEqual(sessionEntries(entries, 's1').map((e) => e.id), ['c', 'a']);
  const out = removeLive([{ id: 's1' }, { id: 's2' }], entries, 's1', [{ id: 's1' }, { id: 's2' }]);
  assert.deepEqual(out.sessions.map((s) => s.id), ['s2']);
  assert.deepEqual(out.entries.map((e) => e.id), ['b']);
  assert.deepEqual(out.photos.map((p) => p.id), ['s2']);
  assert.deepEqual(out.removed, { sessions: ['s1'], entries: ['a', 'c'], photos: ['s1'] });
  assert.equal(entries.length, 3);
});

test('parseBackup rebuilds each hand and drops bad records', () => {
  const data = JSON.parse(readFileSync(new URL('./jacks-or-better-journal-fixtures/schema-1.json', import.meta.url), 'utf8'));
  const out = parseBackup(data);
  assert.deepEqual(out.sessions.map((s) => s.id), ['live-a', 'live-b']);
  assert.equal(out.sessions[0].out, 75); assert.equal(out.sessions[1].out, null);
  assert.equal(out.sessions[0].ins.length, 2);
  assert.equal(out.sessions[0].payoutNote, 'Hand pay of one thousand dollars, ticket 77'); assert.equal(out.sessions[1].payoutNote, '');
  assert.equal(out.entries.length, 1);
  assert.equal(out.entries[0].won, 120, 'the payout is kept as entered');
  assert.ok(out.entries[0].verdict);
  assert.deepEqual(out.photos.map((p) => p.id), ['live-a'], 'a photo needs its session and a real image');
  assert.equal(out.dropped, 3, 'the hand with no session and the two bad photos are dropped');
  data.sessions.push({ id: '', at: 'x' }); assert.equal(parseBackup(data).dropped, 4);
});

test('parseBackup refuses other apps and newer versions with a plain message', () => {
  assert.throws(() => parseBackup({ app: 'video-poker', schema: 1 }), /not a live play journal backup/);
  assert.throws(() => parseBackup(null), /not a live play journal backup/);
  assert.throws(() => parseBackup({ app: APP, schema: SCHEMA + 1 }), /newer version/);
  assert.throws(() => parseBackup({ app: APP }), /no version number/);
});

test('mergeNewer adds new records and takes later copies, so importing twice adds nothing', () => {
  const have = [{ id: 'a', updatedAt: 5 }, { id: 'b', updatedAt: 5 }];
  const file = [{ id: 'a', updatedAt: 9 }, { id: 'b', updatedAt: 5 }, { id: 'c', updatedAt: 1 }];
  assert.deepEqual(mergeNewer(have, file).map((r) => r.id), ['a', 'c']);
  assert.deepEqual(mergeNewer(file, file), []);
});

test('toBackup round-trips through parseBackup', () => {
  const s = endLive(setHands(startLive(1000, 'a', 0, { moneyIn: 20, inId: 'i' }), 2000, 15), 3000, 35);
  const e = buildEntry({ sessionId: 'a', now: 2500, id: 'e', bet: 5, dealt: cards('2c 7d Js Ks Kd'), held: [false, false, false, true, true] });
  const photo = buildPhoto('a', 2800, 'data:image/jpeg;base64,/9j/4AAQ');
  const out = parseBackup(JSON.parse(JSON.stringify(toBackup([s], [e], 9000, [photo]))));
  assert.deepEqual(out.sessions, [s]); assert.deepEqual(out.entries, [e]); assert.deepEqual(out.photos, [photo]); assert.equal(out.dropped, 0);
});

test('buildPhoto accepts an image data URL and refuses anything else or anything huge', () => {
  assert.deepEqual(buildPhoto('s', 5, 'data:image/png;base64,iVBORw0KGgo='), { id: 's', at: 5, updatedAt: 5, data: 'data:image/png;base64,iVBORw0KGgo=' });
  for (const bad of ['', 'http://example.com/a.jpg', 'data:text/html;base64,PGI+', 'data:image/jpeg;base64,', null, 5,
    'data:image/jpeg;base64,' + 'A'.repeat(2000001)]) assert.equal(buildPhoto('s', 5, bad), null);
});
