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

test('cleanLog drops anything that is not a 2d6 total', async () => {
  const { cleanLog } = await import('../web/dice-flurry/dice.js');
  assert.deepEqual(cleanLog([1, 2, 7, 13, 7.5, '8', 12]), [2, 7, 12]);
  assert.deepEqual(cleanLog(null), []);
});
