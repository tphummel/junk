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
