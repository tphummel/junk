// Lost Cities rules, scoring and computer players: pure logic with no DOM (ADR 0002: plain ES module, JSDoc types).
// This is a four-player variant: every player has their own five expeditions, and the deck and the five
// discard piles are shared. A card is an integer: color * 12 + k, where k 0-2 are handshake (wager) cards
// and k 3-11 are the numbers 2-10.

export const COLORS = ["yellow", "white", "blue", "green", "red"];
export const HAND_SIZE = 8;
export const PLAYERS = 4;
export const BONUS_CARDS = 8;
export const COST = 20;

/** @typedef {{ seed: number, names: string[], deck: number[], hands: number[][], exp: number[][][], disc: number[][],
 *   turn: number, phase: "play" | "draw", lastDiscard: number, over: boolean, startedAt: number }} State */

/** @param {number} card */
export const cardColor = (card) => Math.floor(card / 12);
/** Value 0 is a handshake (wager); otherwise 2-10. @param {number} card */
export const cardValue = (card) => {
  const k = card % 12;
  return k < 3 ? 0 : k - 1;
};
/** @param {number} card */
export const cardLabel = (card) => (cardValue(card) === 0 ? "🤝" : String(cardValue(card)));
/** @param {number} card */
export const cardName = (card) => `${COLORS[cardColor(card)]} ${cardValue(card) === 0 ? "handshake" : cardValue(card)}`;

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

/** @param {number} seed @returns {number[]} all 60 cards, shuffled */
export function shuffledDeck(seed) {
  const deck = Array.from({ length: 60 }, (_, i) => i);
  const rand = rng(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Cards in an expedition sort ascending; a hand sorts by color then rank. @param {number[]} cards */
export const sortCards = (cards) => [...cards].sort((a, b) => a - b);

/**
 * @param {number} seed
 * @param {string[]} names four player names; index 0 is the human
 * @param {number} [startedAt]
 * @returns {State}
 */
export function newGame(seed, names, startedAt = Date.now()) {
  const deck = shuffledDeck(seed);
  const hands = names.map(() => sortCards(deck.splice(0, HAND_SIZE)));
  return {
    seed,
    names: [...names],
    deck,
    hands,
    exp: names.map(() => COLORS.map(() => /** @type {number[]} */ ([]))),
    disc: COLORS.map(() => /** @type {number[]} */ ([])),
    turn: 0,
    phase: "play",
    lastDiscard: -1,
    over: false,
    startedAt,
  };
}

/** @param {State} s @param {number} p @param {number} card whether it may be added to p's expedition */
export function canPlay(s, p, card) {
  const pile = s.exp[p][cardColor(card)];
  const v = cardValue(card);
  const top = pile.length ? cardValue(pile[pile.length - 1]) : 0;
  return v === 0 ? top === 0 : v > top;
}

/** @param {State} s @param {number} p @param {number} card */
function takeFromHand(s, p, card) {
  const i = s.hands[p].indexOf(card);
  if (i < 0 || s.turn !== p || s.phase !== "play" || s.over) throw new Error("illegal play");
  s.hands[p].splice(i, 1);
}

/** Play a card to p's expedition. Mutates and returns s. @param {State} s @param {number} p @param {number} card */
export function playCard(s, p, card) {
  if (!canPlay(s, p, card)) throw new Error("card cannot be played there");
  takeFromHand(s, p, card);
  s.exp[p][cardColor(card)].push(card);
  s.phase = "draw";
  s.lastDiscard = -1;
  return s;
}

/** Discard a card to its color's pile. Mutates and returns s. @param {State} s @param {number} p @param {number} card */
export function discardCard(s, p, card) {
  takeFromHand(s, p, card);
  s.disc[cardColor(card)].push(card);
  s.phase = "draw";
  s.lastDiscard = cardColor(card);
  return s;
}

/** Ends the turn after a draw; the game ends the moment the deck is empty. @param {State} s */
function endTurn(s) {
  if (s.deck.length === 0) s.over = true;
  else s.turn = (s.turn + 1) % s.names.length;
  s.phase = "play";
  s.lastDiscard = -1;
}

/** @param {State} s @param {number} p @returns {number} the card drawn */
export function drawDeck(s, p) {
  if (s.turn !== p || s.phase !== "draw" || s.over || !s.deck.length) throw new Error("illegal draw");
  const card = /** @type {number} */ (s.deck.shift());
  s.hands[p] = sortCards([...s.hands[p], card]);
  endTurn(s);
  return card;
}

/** Take the top card of a discard pile (never the pile just discarded to). @param {State} s @param {number} p @param {number} color */
export function drawDiscard(s, p, color) {
  if (s.turn !== p || s.phase !== "draw" || s.over || !s.disc[color].length || color === s.lastDiscard) {
    throw new Error("illegal draw");
  }
  const card = /** @type {number} */ (s.disc[color].pop());
  s.hands[p] = sortCards([...s.hands[p], card]);
  endTurn(s);
  return card;
}

/** Colors p may draw a discard from right now. @param {State} s @param {number} p */
export function drawableDiscards(s, p) {
  if (s.turn !== p || s.phase !== "draw" || s.over) return [];
  return COLORS.map((_, c) => c).filter((c) => s.disc[c].length && c !== s.lastDiscard);
}

/** Score one expedition: unstarted is 0; else (sum - 20) x (1 + handshakes), +20 for 8 or more cards. @param {number[]} cards */
export function scoreExpedition(cards) {
  if (!cards.length) return 0;
  let sum = 0;
  let wagers = 0;
  for (const c of cards) {
    if (cardValue(c) === 0) wagers++;
    else sum += cardValue(c);
  }
  return (sum - COST) * (1 + wagers) + (cards.length >= BONUS_CARDS ? COST : 0);
}

/** @param {State} s @param {number} p @returns {number[]} per-color scores */
export const expeditionScores = (s, p) => s.exp[p].map(scoreExpedition);
/** @param {State} s @param {number} p */
export const playerScore = (s, p) => expeditionScores(s, p).reduce((a, b) => a + b, 0);

/** Indices of the top scorers (ties share the win). @param {State} s */
export function winners(s) {
  const scores = s.names.map((_, p) => playerScore(s, p));
  const best = Math.max(...scores);
  return scores.flatMap((v, p) => (v === best ? [p] : []));
}

/** Number cards in `hand` of color `c` above the top of p's expedition there: what the hand could still play. */
/** @param {State} s @param {number} p @param {number} c @param {number[]} hand */
function remainingAbove(s, p, c, hand) {
  const pile = s.exp[p][c];
  const top = pile.length ? cardValue(pile[pile.length - 1]) : 1;
  return hand.filter((x) => cardColor(x) === c && cardValue(x) > top);
}

/**
 * Value of a card to a computer player: how much it would help p's expeditions if played or kept.
 * @param {State} s @param {number} p @param {number} card @param {number[]} hand
 */
function keepValue(s, p, card, hand) {
  const c = cardColor(card);
  const v = cardValue(card);
  const pile = s.exp[p][c];
  const mine = remainingAbove(s, p, c, hand);
  const potential = mine.reduce((a, x) => a + cardValue(x), 0) + pile.reduce((a, x) => a + cardValue(x), 0);
  const started = pile.length > 0;
  if (!started) {
    // Worth keeping only when the hand holds enough of the color to make a profitable expedition.
    const handshakes = hand.filter((x) => cardColor(x) === c && cardValue(x) === 0).length;
    return potential >= 14 ? potential / 3 + handshakes : v / 3;
  }
  return v === 0 ? (pile.some((x) => cardValue(x) > 0) ? 0 : 3) : v + 4;
}

/**
 * Pick a computer player's move: which card to play or discard.
 * @param {State} s @param {number} p
 * @returns {{ kind: "play" | "discard", card: number }}
 */
export function chooseMove(s, p) {
  const hand = s.hands[p];
  const deckLeft = s.deck.length;
  /** @type {{ kind: "play" | "discard", card: number, score: number }[]} */
  const options = [];
  for (const card of hand) {
    const c = cardColor(card);
    const v = cardValue(card);
    const pile = s.exp[p][c];
    const started = pile.length > 0;
    if (canPlay(s, p, card)) {
      const top = pile.length ? cardValue(pile[pile.length - 1]) : 0;
      let score;
      if (v === 0) {
        // Handshakes multiply losses too: only before any number, and only with a strong color in hand.
        const strong = remainingAbove(s, p, c, hand).reduce((a, x) => a + cardValue(x), 0);
        score = !pile.some((x) => cardValue(x) > 0) && strong >= 18 && deckLeft > 14 ? 4 + strong / 6 : -50;
      } else if (started) {
        // Skipped numbers are lost for good unless they are already behind us; a small gap is fine.
        const skipped = hand.filter((x) => cardColor(x) === c && cardValue(x) > top && cardValue(x) < v).length;
        const gap = v - top - 1 - skipped;
        score = 10 + v - gap * 2.2 + (pile.length >= 5 ? 2 : 0);
        if (top === 0) score += 2;
      } else {
        const potential = remainingAbove(s, p, c, hand).reduce((a, x) => a + cardValue(x), 0);
        const lowest = Math.min(...remainingAbove(s, p, c, hand).map(cardValue));
        score = potential >= 17 && deckLeft > 12 && v === lowest ? 6 + potential / 4 : -40;
        if (deckLeft <= 12) score -= 30;
      }
      options.push({ kind: "play", card, score });
    }
    // Discarding: cheapest when the card is worthless to p and not handed to an opponent who could use it.
    const feeds = s.names.some((_, q) => q !== p && s.exp[q][c].length && canPlay(s, q, card) && v > 0 && v - cardValue(s.exp[q][c].at(-1) ?? 0) <= 2);
    const keep = keepValue(s, p, card, hand);
    options.push({ kind: "discard", card, score: 3 - keep - (feeds ? 5 : 0) + (canPlay(s, p, card) ? -4 : 0) });
  }
  options.sort((a, b) => b.score - a.score);
  const best = options[0];
  return { kind: best.kind, card: best.card };
}

/**
 * Pick what a computer player draws after its move: a useful discard, else the deck.
 * @param {State} s @param {number} p
 * @returns {{ from: "deck" } | { from: "discard", color: number }}
 */
export function chooseDraw(s, p) {
  let best = -Infinity;
  /** @type {number} */
  let color = -1;
  for (const c of drawableDiscards(s, p)) {
    const card = s.disc[c].at(-1) ?? 0;
    const pile = s.exp[p][c];
    if (!pile.length || !canPlay(s, p, card) || cardValue(card) === 0) continue;
    const top = cardValue(pile[pile.length - 1]);
    const gap = cardValue(card) - top - 1;
    const score = cardValue(card) - gap * 2;
    if (score > best && gap <= 1 && cardValue(card) >= 4) {
      best = score;
      color = c;
    }
  }
  return color >= 0 ? { from: "discard", color } : { from: "deck" };
}

/**
 * Run one full computer turn (move then draw). Returns a short log line. Mutates s.
 * @param {State} s @param {number} p
 */
export function computerTurn(s, p) {
  const move = chooseMove(s, p);
  if (move.kind === "play") playCard(s, p, move.card);
  else discardCard(s, p, move.card);
  const draw = chooseDraw(s, p);
  const drawn = draw.from === "discard" ? drawDiscard(s, p, draw.color) : drawDeck(s, p);
  const name = s.names[p];
  return `${name} ${move.kind === "play" ? "played" : "discarded"} ${cardName(move.card)} and drew ${draw.from === "discard" ? cardName(drawn) : "from the deck"}.`;
}

/**
 * Validation for a saved game read back from storage, so a bad blob is dropped rather than crashing the page.
 * @param {any} s
 */
export function isValidState(s) {
  if (!s || typeof s !== "object") return false;
  const n = PLAYERS;
  const ok = (a) => Array.isArray(a) && a.every((x) => Number.isInteger(x) && x >= 0 && x < 60);
  if (!Array.isArray(s.names) || s.names.length !== n || !ok(s.deck) || !Array.isArray(s.hands) || s.hands.length !== n) return false;
  if (!s.hands.every(ok) || !Array.isArray(s.exp) || s.exp.length !== n || !Array.isArray(s.disc) || s.disc.length !== 5) return false;
  if (!s.exp.every((e) => Array.isArray(e) && e.length === 5 && e.every(ok)) || !s.disc.every(ok)) return false;
  const all = [...s.deck, ...s.hands.flat(), ...s.exp.flat(2), ...s.disc.flat()];
  return all.length === 60 && new Set(all).size === 60 && Number.isInteger(s.turn) && s.turn >= 0 && s.turn < n &&
    (s.phase === "play" || s.phase === "draw") && typeof s.over === "boolean";
}
