// Lost Cities: Roll & Write. Rules, scoring and computer players: pure logic with no DOM (ADR 0001: plain ES module, JSDoc types).
//
// Each turn the active player rolls three number dice (0-9) and three colour dice (one face per expedition) and takes
// one of each, or refuses. Everyone else then chooses one of each from the dice left in the middle, or refuses. Each
// player writes their combination on their own sheet: six expeditions of nine boxes, an artefact column, a dice-symbol
// column, eight bonus bridges. Several players may choose the same dice.

export const EXPEDITIONS = ["red", "orange", "yellow", "green", "blue", "purple"];
export const PLAYERS = 4;
export const BOXES = 9;
export const BRIDGE_AT = 7; // the seventh box (or artefact, or dice symbol) passes the bridge
export const BRIDGES = 8; // six expeditions, the artefact column, the dice column
export const BONUS = 20;
export const MAX_TURNS = 400; // safety net only: the game ends long before this

/** What is printed on the game sheet (read from a photo of it), in one place. */
export const SHEET = {
  /** Per expedition (red, orange, yellow, green, blue, purple), per box from the bottom: "" | "arrow" (acceleration) | "artefact". */
  layout: [
    ["", "", "artefact", "artefact", "", "artefact", "", "", ""],
    ["", "", "artefact", "arrow", "", "artefact", "", "", ""],
    ["", "", "artefact", "arrow", "", "artefact", "", "", ""],
    ["", "arrow", "", "artefact", "arrow", "", "", "arrow", ""],
    ["", "arrow", "", "artefact", "arrow", "", "", "arrow", ""],
    ["", "arrow", "", "arrow", "arrow", "", "", "arrow", ""],
  ],
  /** Expedition points by number of boxes filled (index 0 is empty). Three or fewer boxes score negative. */
  expedition: [0, -20, -15, -10, 5, 10, 15, 30, 35, 50],
  /** Artefact column points by number shaded. */
  artefacts: [0, -40, -30, -20, 10, 20, 30, 60, 70, 100],
  /** Dice-symbol column points by number shaded: the same table, except that nine shaded is "exhausted" and scores 0. */
  dice: [0, -40, -30, -20, 10, 20, 30, 60, 70, 0],
  /** An unstarted expedition whose double circle holds an X scores this, doubled. */
  doubledEmpty: -50,
};

/** @typedef {{ cols: number[][], circle: (null | "x" | "line")[], top: boolean[], artefacts: number, dice: number, bonus: number }} Sheet */
/** @typedef {{ n: number, c: number, kind: "write" | "double" | "top" }} Combo  n and c are indices into dice.n and dice.c */
/** @typedef {{ seed: number, names: string[], sheets: Sheet[], turn: number, active: number, phase: "roll" | "active" | "others",
 *   dice: { n: number[], c: number[] }, taken: { n: number, c: number } | null, done: boolean[], accel: number[],
 *   bridges: ({ turn: number, winners: number[] } | null)[], log: string[], over: boolean, startedAt: number }} State */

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

/** @returns {Sheet} */
export const newSheet = () => ({
  cols: EXPEDITIONS.map(() => []),
  circle: EXPEDITIONS.map(() => null),
  top: EXPEDITIONS.map(() => false),
  artefacts: 0,
  dice: 0,
  bonus: 0,
});

/** @param {number} seed @param {string[]} names @param {number} [startedAt] @returns {State} */
export function newGame(seed, names, startedAt = Date.now()) {
  return {
    seed,
    names: [...names],
    sheets: names.map(newSheet),
    turn: 0,
    active: 0,
    phase: "roll",
    dice: { n: [], c: [] },
    taken: null,
    done: names.map(() => false),
    accel: names.map(() => 0),
    bridges: Array.from({ length: BRIDGES }, () => null),
    log: [],
    over: false,
    startedAt,
  };
}

/** @param {Sheet} sh @param {number} c the highest number in an expedition (0 when empty) */
export const lastNumber = (sh, c) => sh.cols[c][sh.cols[c].length - 1] ?? 0;
/** A player is exhausted once every dice symbol is shaded. @param {State} s @param {number} p */
export const exhausted = (s, p) => s.sheets[p].dice >= BOXES;

/** Roll all six dice. Mutates and returns s. @param {State} s */
export function rollDice(s) {
  if (s.phase !== "roll" || s.over) throw new Error("not time to roll");
  const rand = rng(s.seed * 131 + s.turn * 17 + 7);
  s.dice = { n: [0, 1, 2].map(() => Math.floor(rand() * 10)), c: [0, 1, 2].map(() => Math.floor(rand() * 6)) };
  s.taken = null;
  s.done = s.names.map(() => false);
  s.phase = "active";
  return s;
}

/** Which dice player p may choose from: all six for the active player, the middle ones for the rest. @param {State} s @param {number} p */
export function availableDice(s, p) {
  const t = p === s.active ? null : s.taken;
  return { n: [0, 1, 2].filter((i) => !t || i !== t.n), c: [0, 1, 2].filter((i) => !t || i !== t.c) };
}

/**
 * How number die value `v` could be used on colour `c` right now: "write" the number (0 reads as 10), "double" mark the
 * double circle (only with a 0, before the expedition starts), or "top" claim the artefact above a full expedition.
 * @param {Sheet} sh @param {number} v @param {number} c @returns {("write" | "double" | "top")[]}
 */
export function kindsFor(sh, v, c) {
  /** @type {("write" | "double" | "top")[]} */
  const out = [];
  const col = sh.cols[c];
  const value = v === 0 ? 10 : v;
  if (v === 0 && col.length === 0 && sh.circle[c] === null) out.push("double");
  if (col.length < BOXES && value >= lastNumber(sh, c)) out.push("write");
  if (col.length === BOXES && !sh.top[c] && value >= lastNumber(sh, c)) out.push("top");
  return out;
}

// ---- writing on the sheet ----

/** @param {State} s @param {number} p @param {number} b */
function passBridge(s, p, b) {
  const rec = s.bridges[b];
  if (!rec) {
    s.bridges[b] = { turn: s.turn, winners: [p] };
    s.sheets[p].bonus++;
  } else if (rec.turn === s.turn && !rec.winners.includes(p)) {
    rec.winners.push(p);
    s.sheets[p].bonus++;
  }
}

/** @param {State} s @param {number} p */
function shadeArtefact(s, p) {
  const sh = s.sheets[p];
  if (sh.artefacts >= BOXES) return;
  if (++sh.artefacts === BRIDGE_AT) passBridge(s, p, 6);
}

/** @param {State} s @param {number} p */
function shadeDice(s, p) {
  const sh = s.sheets[p];
  if (sh.dice >= BOXES) return; // nothing further happens once all nine are shaded
  if (++sh.dice === BRIDGE_AT) passBridge(s, p, 7);
}

/** Write a number into the next box of an expedition and trigger the box's effect. @param {State} s @param {number} p @param {number} c @param {number} value */
function writeBox(s, p, c, value) {
  const sh = s.sheets[p];
  if (sh.cols[c].length === 0 && sh.circle[c] === null) sh.circle[c] = "line"; // started without doubling
  sh.cols[c].push(value);
  const i = sh.cols[c].length - 1;
  if (i === BRIDGE_AT - 1) passBridge(s, p, c);
  const box = SHEET.layout[c][i];
  if (box === "artefact") shadeArtefact(s, p);
  else if (box === "arrow") s.accel[p]++;
}

/**
 * Apply a chosen combination for player p. May leave acceleration actions pending in s.accel[p].
 * @param {State} s @param {number} p @param {number} v number die value @param {number} c expedition @param {"write" | "double" | "top"} kind
 */
function applyCombo(s, p, v, c, kind) {
  const sh = s.sheets[p];
  if (!kindsFor(sh, v, c).includes(kind)) throw new Error("cannot play that");
  if (kind === "double") sh.circle[c] = "x";
  else if (kind === "top") {
    sh.top[c] = true;
    shadeArtefact(s, p);
  } else writeBox(s, p, c, v === 0 ? 10 : v);
}

/**
 * Player p's choice for this turn: a combination of one number and one colour die, or "refuse" (which shades a dice symbol).
 * The active player chooses first; a refusal by the active player leaves all six dice for the others.
 * @param {State} s @param {number} p @param {Combo | "refuse"} choice
 */
export function choose(s, p, choice) {
  if (s.over || s.done[p] || (s.phase !== "active" && s.phase !== "others")) throw new Error("cannot choose now");
  if ((s.phase === "active") !== (p === s.active)) throw new Error("not your choice yet");
  if (choice === "refuse") {
    shadeDice(s, p);
    s.log.push(`${s.names[p]} scratched`);
  } else {
    const av = availableDice(s, p);
    if (!av.n.includes(choice.n) || !av.c.includes(choice.c)) throw new Error("that die is taken");
    const v = s.dice.n[choice.n];
    const c = s.dice.c[choice.c];
    applyCombo(s, p, v, c, choice.kind);
    s.log.push(`${s.names[p]}: ${choice.kind === "double" ? `doubled ${EXPEDITIONS[c]}` : choice.kind === "top" ? `${EXPEDITIONS[c]} artefact` : `${v === 0 ? 10 : v} in ${EXPEDITIONS[c]}`}`);
  }
  s.done[p] = true;
  if (p === s.active) {
    s.taken = choice === "refuse" ? null : { n: choice.n, c: choice.c };
    s.phase = "others";
  }
  return s;
}

/** Ways to accelerate expedition c for player p, or null if not possible. @param {State} s @param {number} p @param {number} c @returns {"write" | "top" | null} */
export function accelKind(s, p, c) {
  const sh = s.sheets[p];
  if (sh.cols[c].length < BOXES) return "write";
  return sh.top[c] ? null : "top";
}

/** Spend one pending acceleration on expedition c. @param {State} s @param {number} p @param {number} c */
export function accelerate(s, p, c) {
  if (s.accel[p] <= 0) throw new Error("no acceleration pending");
  const kind = accelKind(s, p, c);
  if (!kind) throw new Error("cannot accelerate that");
  s.accel[p]--;
  const sh = s.sheets[p];
  if (kind === "top") {
    sh.top[c] = true;
    shadeArtefact(s, p);
  } else writeBox(s, p, c, sh.cols[c].length ? lastNumber(sh, c) : 1);
  s.log.push(`${s.names[p]} accelerated ${EXPEDITIONS[c]}`);
}

/** Decline a pending acceleration. @param {State} s @param {number} p */
export function skipAccel(s, p) {
  if (s.accel[p] > 0) s.accel[p]--;
}

/** True when everyone has chosen and no acceleration is pending. @param {State} s */
export const turnComplete = (s) => s.phase === "others" && s.done.every(Boolean) && s.accel.every((a) => a === 0);

/** The game is over at the end of a turn when everyone is exhausted or all eight bridges have been passed. @param {State} s */
export const gameOver = (s) => s.names.every((_, p) => exhausted(s, p)) || s.bridges.every(Boolean) || s.turn >= MAX_TURNS;

/** Finish the turn: check for the end, otherwise pass the dice on clockwise. @param {State} s */
export function endTurn(s) {
  if (!turnComplete(s)) throw new Error("turn not complete");
  s.turn++;
  s.phase = "roll";
  s.taken = null;
  s.dice = { n: [], c: [] };
  if (gameOver(s)) s.over = true;
  else s.active = (s.active + 1) % s.names.length;
}

// ---- scoring ----

/** @param {Sheet} sh @param {number} c */
export function expeditionScore(sh, c) {
  const x = sh.circle[c] === "x";
  const n = sh.cols[c].length;
  if (n === 0) return x ? SHEET.doubledEmpty * 2 : 0;
  return SHEET.expedition[n] * (x ? 2 : 1);
}
/** @param {Sheet} sh */
export const artefactScore = (sh) => SHEET.artefacts[sh.artefacts];
/** @param {Sheet} sh */
export const diceScore = (sh) => (sh.dice >= BOXES ? 0 : SHEET.dice[sh.dice]);
/** @param {Sheet} sh */
export const bonusScore = (sh) => sh.bonus * BONUS;
/** @param {Sheet} sh */
export const sheetScore = (sh) =>
  EXPEDITIONS.reduce((a, _, c) => a + expeditionScore(sh, c), 0) + artefactScore(sh) + diceScore(sh) + bonusScore(sh);
/** @param {State} s @param {number} p */
export const playerScore = (s, p) => sheetScore(s.sheets[p]);
/** Indices of the top scorers (ties share the win). @param {State} s */
export function winners(s) {
  const scores = s.names.map((_, p) => playerScore(s, p));
  const best = Math.max(...scores);
  return scores.flatMap((v, p) => (v === best ? [p] : []));
}

// ---- computer players ----

/** Linear interpolation into a points table by a (fractional) box count. @param {number[]} table @param {number} x */
function interp(table, x) {
  const lo = Math.floor(x);
  const hi = Math.min(table.length - 1, lo + 1);
  return table[lo] + (table[hi] - table[lo]) * (x - lo);
}

/** Boxes a player is expected to write per remaining turn (the rest of the turns go to scratches, taken dice and bad rolls). */
const WRITE_RATE = 0.55;

/**
 * Estimated final score of a sheet: what it scores now plus a guess at how far each live expedition will still grow.
 * The turns left give a budget of boxes shared by every expedition in progress (started, or doubled and waiting), so
 * spreading thin or doubling an expedition that will never be finished both look as bad as they are. A high top number
 * leaves little room to keep going.
 * @param {Sheet} sh @param {number} turnsLeft
 */
export function estimate(sh, turnsLeft) {
  let total = bonusScore(sh) + SHEET.artefacts[sh.artefacts];
  total += sh.dice >= BOXES ? 0 : SHEET.dice[sh.dice];
  /** @type {number[]} */
  const live = [];
  for (let c = 0; c < EXPEDITIONS.length; c++) {
    const n = sh.cols[c].length;
    const x = sh.circle[c] === "x" ? 2 : 1;
    if (n === 0 && x === 1) continue;
    if (n >= BOXES) total += SHEET.expedition[n] * x;
    else live.push(c);
  }
  const share = (turnsLeft * WRITE_RATE) / Math.max(1, live.length);
  for (const c of live) {
    const n = sh.cols[c].length;
    const x = sh.circle[c] === "x" ? 2 : 1;
    const room = (10 - lastNumber(sh, c) + 1) / 10;
    const grow = Math.min(BOXES - n, share * (0.4 + 0.6 * room), (11 - lastNumber(sh, c)) * 1.2);
    const table = n === 0 ? [SHEET.doubledEmpty, ...SHEET.expedition.slice(1)] : SHEET.expedition;
    total += x * interp(table, n + grow);
  }
  return total;
}

/** A copy of a sheet for trying a move on. @param {Sheet} sh @returns {Sheet} */
const cloneSheet = (sh) => ({ ...sh, cols: sh.cols.map((c) => [...c]), circle: [...sh.circle], top: [...sh.top] });

/** Try a combination on a scratch copy (without bridges) and return the estimate gain, auto-accelerating greedily. */
function tryCombo(s, p, v, c, kind, turnsLeft) {
  const sh = cloneSheet(s.sheets[p]);
  let accel = 0;
  const write = (col, value) => {
    sh.cols[col].push(value);
    const i = sh.cols[col].length - 1;
    const box = SHEET.layout[col][i];
    if (box === "artefact" && sh.artefacts < BOXES) sh.artefacts++;
    else if (box === "arrow") accel++;
    if (i === BRIDGE_AT - 1 && !s.bridges[col]) sh.bonus++;
  };
  if (kind === "double") sh.circle[c] = "x";
  else if (kind === "top") {
    sh.top[c] = true;
    if (sh.artefacts < BOXES) sh.artefacts++;
  } else {
    if (sh.cols[c].length === 0 && sh.circle[c] === null) sh.circle[c] = "line";
    write(c, v === 0 ? 10 : v);
  }
  while (accel > 0) {
    accel--;
    const best = bestAccelOn(sh, turnsLeft);
    if (best < 0) break;
    const k = sh.cols[best].length < BOXES ? "write" : "top";
    if (k === "top") {
      sh.top[best] = true;
      if (sh.artefacts < BOXES) sh.artefacts++;
    } else write(best, sh.cols[best].length ? lastNumber(sh, best) : 1);
  }
  return estimate(sh, turnsLeft) - estimate(s.sheets[p], turnsLeft);
}

/** The expedition worth accelerating on a sheet, or -1 when no acceleration helps. @param {Sheet} sh @param {number} turnsLeft */
function bestAccelOn(sh, turnsLeft) {
  let best = -1;
  let gain = 0;
  const base = estimate(sh, turnsLeft);
  for (let c = 0; c < EXPEDITIONS.length; c++) {
    const n = sh.cols[c].length;
    if (n >= BOXES && sh.top[c]) continue;
    const t = cloneSheet(sh);
    if (n >= BOXES) {
      t.top[c] = true;
      if (t.artefacts < BOXES) t.artefacts++;
    } else {
      if (n === 0 && t.circle[c] === null) t.circle[c] = "line";
      t.cols[c].push(n ? lastNumber(t, c) : 1);
      if (SHEET.layout[c][n] === "artefact" && t.artefacts < BOXES) t.artefacts++;
    }
    const g = estimate(t, turnsLeft) - base;
    if (g > gain) {
      gain = g;
      best = c;
    }
  }
  return best;
}

/**
 * Player p's best choice from the dice it may take.
 * @param {State} s @param {number} p @returns {Combo | "refuse"}
 */
export function bestChoice(s, p) {
  const av = availableDice(s, p);
  const turnsLeft = Math.max(1, 40 - s.turn);
  const sh = s.sheets[p];
  /** @type {Combo | "refuse"} */
  let best = "refuse";
  const refuseGain = sh.dice >= BOXES ? 0 : estimate({ ...sh, dice: sh.dice + 1 }, turnsLeft) - estimate(sh, turnsLeft);
  let bestGain = refuseGain;
  for (const ni of av.n) {
    for (const ci of av.c) {
      const v = s.dice.n[ni];
      const c = s.dice.c[ci];
      for (const kind of kindsFor(sh, v, c)) {
        const gain = tryCombo(s, p, v, c, kind, turnsLeft);
        if (gain > bestGain) {
          bestGain = gain;
          best = { n: ni, c: ci, kind };
        }
      }
    }
  }
  return best;
}

/** Spend a computer player's pending accelerations. @param {State} s @param {number} p */
export function autoAccelerate(s, p) {
  while (s.accel[p] > 0) {
    const c = bestAccelOn(s.sheets[p], Math.max(1, 40 - s.turn));
    if (c < 0) skipAccel(s, p);
    else accelerate(s, p, c);
  }
}

/** Everything the computer players (all but `humans`) do this turn that they can do now. @param {State} s @param {number[]} [humans] */
export function computersAct(s, humans = [0]) {
  for (let k = 0; k < s.names.length * 2; k++) {
    if (s.phase === "active" && !humans.includes(s.active) && !s.done[s.active]) choose(s, s.active, bestChoice(s, s.active));
    if (s.phase === "others") {
      s.names.forEach((_, p) => {
        if (!humans.includes(p) && !s.done[p]) choose(s, p, bestChoice(s, p));
      });
    }
    s.names.forEach((_, p) => {
      if (!humans.includes(p)) autoAccelerate(s, p);
    });
  }
}

/** Validation for a saved game read back from storage. @param {any} s */
export function isValidState(s) {
  if (!s || typeof s !== "object" || !Array.isArray(s.names) || s.names.length !== PLAYERS) return false;
  if (!Array.isArray(s.sheets) || s.sheets.length !== PLAYERS || !Array.isArray(s.done) || !Array.isArray(s.accel)) return false;
  for (const sh of s.sheets) {
    if (!sh || !Array.isArray(sh.cols) || sh.cols.length !== EXPEDITIONS.length || !Array.isArray(sh.circle) || !Array.isArray(sh.top)) return false;
    if (!sh.cols.every((col) => Array.isArray(col) && col.length <= BOXES && col.every((x, i) => Number.isInteger(x) && x >= 1 && x <= 10 && (!i || x >= col[i - 1])))) return false;
    if (![sh.artefacts, sh.dice, sh.bonus].every((x) => Number.isInteger(x) && x >= 0)) return false;
  }
  const d = s.dice;
  if (!d || !Array.isArray(d.n) || !Array.isArray(d.c) || !Array.isArray(s.bridges) || s.bridges.length !== BRIDGES) return false;
  return Number.isInteger(s.turn) && Number.isInteger(s.active) && s.active >= 0 && s.active < PLAYERS &&
    ["roll", "active", "others"].includes(s.phase) && typeof s.over === "boolean" && (s.phase === "roll" || (d.n.length === 3 && d.c.length === 3));
}
