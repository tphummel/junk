import test from 'node:test';
import assert from 'node:assert/strict';
import { rollDie, rollFaces, rollSums } from '../web/dice-flurry/dice.js';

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
