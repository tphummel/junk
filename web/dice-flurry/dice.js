// Pure dice logic for dice flurry. No DOM.
// The unbiased pick (rejection sampling over crypto.getRandomValues) is the same one roll and cover uses.

/** One fair die. @param {number} [n] sides @returns {number} 1..n */
export const rollDie = (n = 6) => {
  const buf = new Uint32Array(1);
  const limit = Math.floor(2 ** 32 / n) * n;
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return (buf[0] % n) + 1;
};

/**
 * Roll `count` dice and tally the faces.
 * @param {number} count @param {() => number} [die]
 * @returns {{ counts: Map<number, number>, sum: number }}
 */
export function rollFaces(count, die = rollDie) {
  const counts = new Map();
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const r = die();
    sum += r;
    counts.set(r, (counts.get(r) || 0) + 1);
  }
  return { counts, sum };
}

/**
 * Roll `dice` dice, add them up, repeat `rolls` times, and tally the totals.
 * @param {number} dice @param {number} rolls @param {() => number} [die]
 * @returns {{ counts: Map<number, number>, sum: number }}
 */
export function rollSums(dice, rolls, die = rollDie) {
  const counts = new Map();
  let sum = 0;
  for (let i = 0; i < rolls; i++) {
    let s = 0;
    for (let j = 0; j < dice; j++) s += die();
    sum += s;
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  return { counts, sum };
}

/**
 * Chance that `dice` fair d6 add up to `total` (exact, by dynamic programming).
 * @param {number} dice @param {number} total
 */
export function sumProbability(dice, total) {
  /** @type {number[]} */
  let ways = [1]; // ways[s] = ways to make s with the dice so far
  for (let d = 0; d < dice; d++) {
    const next = new Array(ways.length + 6).fill(0);
    ways.forEach((w, s) => { for (let f = 1; f <= 6; f++) next[s + f] += w; });
    ways = next;
  }
  return (ways[total] || 0) / 6 ** dice;
}

/**
 * Tally a log of recorded 2d6 totals (physical dice, entered by hand).
 * @param {number[]} log
 * @returns {{ counts: Map<number, number>, sum: number }}
 */
export function tallySums(log) {
  const counts = new Map();
  let sum = 0;
  for (const s of log) {
    sum += s;
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  return { counts, sum };
}

/** Keep only valid 2d6 totals (integers 2..12), e.g. when loading saved data. @param {unknown} raw @returns {number[]} */
export function cleanLog(raw) {
  return Array.isArray(raw) ? raw.filter((s) => Number.isInteger(s) && s >= 2 && s <= 12) : [];
}
