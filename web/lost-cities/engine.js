// Lost Cities dice game: rules, scoring and computer players, pure logic with no DOM (ADR 0002: plain ES module, JSDoc types).
//
// Each round the active player rolls three d10 (0-9) and three d6 (one face per expedition, six expeditions).
// They take one number die and one expedition die. Every other player then picks one number die and one expedition
// die from what is left (the same dice may be picked by several players), or scratches. Everyone writes their
// number on their sheet in that expedition, which must be higher than the last number there.

export const EXPEDITIONS = ["yellow", "white", "blue", "green", "red", "purple"];
export const PLAYERS = 4;
export const ROUNDS = 16; // every player is active four times
export const COST = 10;
export const BONUS_COUNT = 8;
export const BONUS = 20;

/** @typedef {{ n: number, e: number }} Pick  indices into dice.n and dice.e */
/** @typedef {{ seed: number, names: string[], sheets: number[][][], round: number, active: number,
 *   phase: "roll" | "active" | "others", dice: { n: number[], e: number[] }, activePick: Pick | null,
 *   picks: (Pick | "scratch" | null)[], lastRound: { name: string, text: string }[], over: boolean, startedAt: number }} State */

/** Small seeded PRNG so a saved game and its tests are reproducible. @param {number} seed */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {number} seed @param {string[]} names @param {number} [startedAt] @returns {State} */
export function newGame(seed, names, startedAt = Date.now()) {
  return {
    seed,
    names: [...names],
    sheets: names.map(() => EXPEDITIONS.map(() => /** @type {number[]} */ ([]))),
    round: 0,
    active: 0,
    phase: "roll",
    dice: { n: [], e: [] },
    activePick: null,
    picks: names.map(() => null),
    lastRound: [],
    over: false,
    startedAt,
  };
}

/** Roll the six dice for the current round. Mutates and returns s. @param {State} s */
export function rollDice(s) {
  if (s.phase !== "roll" || s.over) throw new Error("not time to roll");
  const rand = rng(s.seed * 131 + s.round * 17 + 7);
  s.dice = {
    n: [0, 1, 2].map(() => Math.floor(rand() * 10)),
    e: [0, 1, 2].map(() => Math.floor(rand() * 6)),
  };
  s.phase = "active";
  s.activePick = null;
  s.picks = s.names.map(() => null);
  return s;
}

/** May number `n` be written in expedition `e` on player p's sheet? @param {State} s @param {number} p @param {number} n @param {number} e */
export function canPlace(s, p, n, e) {
  const col = s.sheets[p][e];
  return col.length === 0 || n > col[col.length - 1];
}

/**
 * The active player takes one number die and one expedition die, or scratches (the dice are still taken).
 * @param {State} s @param {Pick} pick @param {boolean} [scratch]
 */
export function submitActive(s, pick, scratch = false) {
  if (s.phase !== "active" || s.over) throw new Error("not the active player's choice");
  if (!(pick.n in s.dice.n) || !(pick.e in s.dice.e)) throw new Error("no such die");
  if (!scratch && !canPlace(s, s.active, s.dice.n[pick.n], s.dice.e[pick.e])) throw new Error("cannot place that");
  s.activePick = pick;
  s.picks[s.active] = scratch ? "scratch" : pick;
  s.phase = "others";
  return s;
}

/** Dice other players may still pick: not the two the active player took. @param {State} s */
export function remainingDice(s) {
  const a = s.activePick;
  return {
    n: [0, 1, 2].filter((i) => !a || i !== a.n),
    e: [0, 1, 2].filter((i) => !a || i !== a.e),
  };
}

/** @param {State} s @param {number} p @param {Pick | "scratch"} pick */
export function submitOther(s, p, pick) {
  if (s.phase !== "others" || s.over || p === s.active || s.picks[p] !== null) throw new Error("cannot pick");
  if (pick !== "scratch") {
    const rem = remainingDice(s);
    if (!rem.n.includes(pick.n) || !rem.e.includes(pick.e)) throw new Error("that die is taken");
    if (!canPlace(s, p, s.dice.n[pick.n], s.dice.e[pick.e])) throw new Error("cannot place that");
  }
  s.picks[p] = pick;
  return s;
}

/** True when every player has chosen. @param {State} s */
export const allPicked = (s) => s.phase === "others" && s.picks.every((x) => x !== null);

/** Write everyone's numbers, then start the next round (or end the game). Returns the log lines. @param {State} s */
export function resolveRound(s) {
  if (!allPicked(s)) throw new Error("not everyone has chosen");
  const lines = [];
  s.picks.forEach((pick, p) => {
    if (pick === "scratch" || pick === null) {
      lines.push({ name: s.names[p], text: "scratched" });
    } else {
      const n = s.dice.n[pick.n];
      const e = s.dice.e[pick.e];
      s.sheets[p][e].push(n);
      lines.push({ name: s.names[p], text: `${n} in ${EXPEDITIONS[e]}` });
    }
  });
  s.lastRound = lines;
  s.round++;
  s.phase = "roll";
  s.activePick = null;
  s.picks = s.names.map(() => null);
  if (s.round >= ROUNDS) s.over = true;
  else s.active = (s.active + 1) % s.names.length;
  return lines;
}

/** Unstarted is 0; else sum - 10, plus 20 for eight or more numbers. @param {number[]} nums */
export function scoreExpedition(nums) {
  if (!nums.length) return 0;
  return nums.reduce((a, b) => a + b, 0) - COST + (nums.length >= BONUS_COUNT ? BONUS : 0);
}
/** @param {State} s @param {number} p */
export const expeditionScores = (s, p) => s.sheets[p].map(scoreExpedition);
/** @param {State} s @param {number} p */
export const playerScore = (s, p) => expeditionScores(s, p).reduce((a, b) => a + b, 0);
/** Indices of the top scorers (ties share the win). @param {State} s */
export function winners(s) {
  const scores = s.names.map((_, p) => playerScore(s, p));
  const best = Math.max(...scores);
  return scores.flatMap((v, p) => (v === best ? [p] : []));
}

// ---- computer players ----

/**
 * Rough worth of one expedition column with `rl` rounds still to come: its score so far plus what it is likely to
 * gain. `q` is the chance a round adds a number to this column; it shrinks as more columns are open, because the
 * numbers a player gets are shared between them.
 * @param {number[]} nums @param {number} rl @param {number} q
 */
function worth(nums, rl, q) {
  if (!nums.length) return 0;
  const last = nums[nums.length - 1];
  const adds = Math.min(9 - last, rl * q);
  const future = adds * ((last + 10) / 2);
  const bonus = nums.length + adds >= BONUS_COUNT ? BONUS * 0.5 : 0;
  return nums.reduce((a, b) => a + b, 0) - COST + future + bonus;
}

/** Worth of a whole sheet. @param {number[][]} sheet @param {number} rl */
function sheetWorth(sheet, rl) {
  const open = sheet.filter((c) => c.length).length;
  return sheet.reduce((a, c) => a + worth(c, rl, 0.5 / Math.max(1, open)), 0);
}

/**
 * Best pick for player p from the given dice indices, or "scratch" when nothing improves the sheet.
 * @param {State} s @param {number} p @param {number[]} nIdx @param {number[]} eIdx
 * @returns {{ pick: Pick | "scratch", gain: number }}
 */
export function bestPick(s, p, nIdx, eIdx) {
  const rl = ROUNDS - s.round - 1;
  const before = sheetWorth(s.sheets[p], rl);
  /** @type {{ pick: Pick | "scratch", gain: number }} */
  let best = { pick: "scratch", gain: 0 };
  for (const ni of nIdx) {
    for (const ei of eIdx) {
      const n = s.dice.n[ni];
      const e = s.dice.e[ei];
      if (!canPlace(s, p, n, e)) continue;
      const after = s.sheets[p].map((c, i) => (i === e ? [...c, n] : c));
      const gain = sheetWorth(after, rl) - before;
      if (gain > best.gain) best = { pick: { n: ni, e: ei }, gain };
    }
  }
  return best;
}

/** The active computer player's choice: the best pick for themselves. @param {State} s @param {number} p */
export function chooseActive(s, p) {
  const b = bestPick(s, p, [0, 1, 2], [0, 1, 2]);
  if (b.pick !== "scratch") return { pick: b.pick, scratch: false };
  // Nothing helps: scratch, still taking two dice so the others have fewer to choose from.
  return { pick: { n: 0, e: 0 }, scratch: true };
}

/** A non-active computer player's choice from the remaining dice. @param {State} s @param {number} p */
export function chooseOther(s, p) {
  const rem = remainingDice(s);
  return bestPick(s, p, rem.n, rem.e).pick;
}

/** Everything non-human players do once the dice are rolled; resolves the round if the humans are done. @param {State} s @param {number[]} [humans] */
export function computersPick(s, humans = [0]) {
  if (s.phase === "active" && !humans.includes(s.active)) {
    const c = chooseActive(s, s.active);
    submitActive(s, c.pick, c.scratch);
  }
  if (s.phase === "others") {
    s.names.forEach((_, p) => {
      if (p !== s.active && !humans.includes(p) && s.picks[p] === null) submitOther(s, p, chooseOther(s, p));
    });
  }
}

/** Validation for a saved game read back from storage. @param {any} s */
export function isValidState(s) {
  if (!s || typeof s !== "object" || !Array.isArray(s.names) || s.names.length !== PLAYERS) return false;
  const digits = (a) => Array.isArray(a) && a.every((x) => Number.isInteger(x) && x >= 0 && x <= 9);
  if (!Array.isArray(s.sheets) || s.sheets.length !== PLAYERS) return false;
  for (const sheet of s.sheets) {
    if (!Array.isArray(sheet) || sheet.length !== EXPEDITIONS.length) return false;
    for (const col of sheet) {
      if (!digits(col) || col.some((x, i) => i && x <= col[i - 1])) return false;
    }
  }
  const dice = s.dice;
  if (!dice || !digits(dice.n) || !Array.isArray(dice.e) || !dice.e.every((x) => Number.isInteger(x) && x >= 0 && x < 6)) return false;
  return Number.isInteger(s.round) && s.round >= 0 && s.round <= ROUNDS && Number.isInteger(s.active) && s.active >= 0 && s.active < PLAYERS &&
    ["roll", "active", "others"].includes(s.phase) && typeof s.over === "boolean" && Array.isArray(s.picks) && s.picks.length === PLAYERS &&
    (s.phase === "roll" || (dice.n.length === 3 && dice.e.length === 3));
}
