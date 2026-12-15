import test from 'node:test';
import assert from 'node:assert/strict';
import { rollDie, rollFaces, rollSums, sumProbability } from '../web/dice-flurry/dice.js';

test('rollDie stays within 1..6', () => {
  for (let i = 0; i < 1000; i++) { const r = rollDie(); assert.ok(Number.isInteger(r) && r >= 1 && r <= 6); }
});

test('rollFaces tallies every die', () => {
  const { counts, sum } = rollFaces(100);
  assert.equal([...counts.values()].reduce((a, b) => a + b, 0), 100);
  assert.equal([...counts].reduce((a, [v, c]) => a + v * c, 0), sum);
});

test('rollSums totals fall in dice..6*dice and count every roll', () => {
  const { counts } = rollSums(3, 500);
  assert.equal([...counts.values()].reduce((a, b) => a + b, 0), 500);
  for (const v of counts.keys()) assert.ok(v >= 3 && v <= 18);
});

test('rollSums uses the injected die', () => {
  const { counts, sum } = rollSums(4, 10, () => 6);
  assert.deepEqual([...counts], [[24, 10]]);
  assert.equal(sum, 240);
});

test('sumProbability matches known 1d6, 2d6 and 3d6 values', () => {
  assert.equal(sumProbability(1, 4), 1 / 6);
  assert.equal(sumProbability(2, 7), 6 / 36);
  assert.equal(sumProbability(2, 2), 1 / 36);
  assert.equal(sumProbability(3, 10), 27 / 216);
  assert.equal(sumProbability(3, 19), 0);
});

test('sumProbability sums to 1 for 10d6', () => {
  let t = 0;
  for (let s = 10; s <= 60; s++) t += sumProbability(10, s);
  assert.ok(Math.abs(t - 1) < 1e-9);
});

test('tallySums counts a recorded log', async () => {
  const { tallySums } = await import('../web/dice-flurry/dice.js');
  const { counts, sum } = tallySums([7, 7, 2, 12]);
  assert.deepEqual([...counts].sort((a, b) => a[0] - b[0]), [[2, 1], [7, 2], [12, 1]]);
  assert.equal(sum, 28);
});

const D = '../web/dice-flurry/dice.js';

test('makeRoll records id, time, offset and total', async () => {
  const { makeRoll } = await import(D);
  const r = makeRoll(7, new Date('2026-12-15T10:00:00Z'));
  assert.equal(r.sum, 7);
  assert.equal(r.t, Date.parse('2026-12-15T10:00:00Z'));
  assert.ok(r.id && Number.isInteger(r.offset));
});

test('normalizeRolls drops malformed and duplicate records and sorts by time', async () => {
  const { normalizeRolls } = await import(D);
  const out = normalizeRolls([
    { id: 'b', t: 2, offset: 0, sum: 7 }, { id: 'a', t: 1, offset: -300, sum: 2 },
    { id: 'a', t: 3, offset: 0, sum: 5 }, { id: 'c', t: 4, sum: 13 }, { id: 'd', t: 'x', sum: 6 }, null, { sum: 6, t: 1 },
  ]);
  assert.deepEqual(out.map((r) => r.id), ['a', 'b']);
  assert.equal(normalizeRolls(null).length, 0);
});

test('backup round trips and import twice adds nothing', async () => {
  const { makeRoll, buildBackup, parseBackup, mergeRolls } = await import(D);
  const rolls = [makeRoll(7), makeRoll(2)];
  const file = buildBackup(rolls, new Date('2026-12-15T10:00:00Z'));
  assert.deepEqual([file.app, file.schema, file.exportedAt, file.settings], ['dice-flurry', 1, '2026-12-15T10:00:00.000Z', {}]);
  const r = parseBackup(JSON.stringify(file));
  assert.ok(r.ok);
  assert.equal(r.rolls.length, 2);
  const once = mergeRolls([], r.rolls);
  assert.equal(mergeRolls(once, r.rolls).length, 2);
});

test('parseBackup rejects other apps, newer schemas and junk', async () => {
  const { parseBackup } = await import(D);
  assert.equal(parseBackup('nope').ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: 'other', schema: 1, rolls: [] })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: 'dice-flurry', schema: 99, rolls: [] })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: 'dice-flurry', schema: 1 })).ok, false);
});

test('needsBackup and describeAgo follow the weekly rule', async () => {
  const { needsBackup, describeAgo } = await import(D);
  const now = new Date('2026-12-15T12:00:00Z');
  assert.equal(needsBackup(0, null, null, now), false);
  assert.equal(needsBackup(3, null, null, now), true);
  assert.equal(needsBackup(3, '2026-12-10T00:00:00Z', null, now), false);
  assert.equal(needsBackup(3, '2026-12-01T00:00:00Z', null, now), true);
  assert.equal(needsBackup(3, '2026-12-01T00:00:00Z', '2026-12-16T00:00:00Z', now), false);
  assert.equal(describeAgo(null, now), 'never');
  assert.equal(describeAgo('2026-12-06T00:00:00Z', now), '9 days ago');
});

test('chiSquareP matches textbook critical values', async () => {
  const { chiSquareP } = await import(D);
  assert.ok(Math.abs(chiSquareP(18.307, 10) - 0.05) < 1e-3);
  assert.ok(Math.abs(chiSquareP(10, 10) - 0.4405) < 1e-3);
  assert.ok(Math.abs(chiSquareP(3.841, 1) - 0.05) < 1e-3);
});

test('analyze: a perfect 360-roll sample has chi-square 0 and mean 7', async () => {
  const { analyze, sumProbability } = await import(D);
  const sums = [];
  for (let v = 2; v <= 12; v++) for (let i = 0; i < sumProbability(2, v) * 360; i++) sums.push(v);
  const a = analyze(sums);
  assert.equal(a.n, 360);
  assert.ok(a.chi2 < 1e-9 && Math.abs(a.mean - 7) < 1e-9 && Math.abs(a.z) < 1e-9);
  assert.ok(a.enough && a.chiP > 0.99);
  assert.ok(Math.abs(a.seven.obs - 1 / 6) < 1e-9 && Math.abs(a.mid.exp - 16 / 36) < 1e-9);
});

test('analyze: loaded dice get a tiny p, and few rolls get no chi-square p', async () => {
  const { analyze } = await import(D);
  assert.ok(analyze(Array(400).fill(7)).chiP < 1e-6);
  assert.equal(analyze([7, 7, 7]).chiP, null);
  assert.equal(analyze([]).mean, null);
});
