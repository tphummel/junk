// A standard 52-card deck for the card deal fidget. A card is written as its rank and a suit letter: "AS" is the ace of spades, "10H" the ten of
// hearts. Pure data and functions; the dealing is driven by what has already been dealt, so nothing else needs to be stored.

export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const SUITS = ["S", "H", "D", "C"];
const SUIT_FACE = /** @type {Record<string, string>} */ ({ S: "♠", H: "♥", D: "♦", C: "♣" });
const SUIT_NAME = /** @type {Record<string, string>} */ ({ S: "spades", H: "hearts", D: "diamonds", C: "clubs" });
const RANK_NAME = /** @type {Record<string, string>} */ ({ A: "ace", J: "jack", Q: "queen", K: "king" });

/** All 52 cards: spades, hearts, diamonds, clubs, each ace to king. */
export const DECK = SUITS.flatMap((s) => RANKS.map((r) => r + s));
const IN_DECK = new Set(DECK);

/** Is this one of the 52 cards? @param {any} c */
export const isCard = (c) => typeof c === "string" && IN_DECK.has(c);

/** "7♥". @param {string} c */
export const cardFace = (c) => c.slice(0, -1) + SUIT_FACE[c.slice(-1)];

/** "ace of spades", "7 of hearts". @param {string} c */
export const cardName = (c) => `${RANK_NAME[c.slice(0, -1)] ?? c.slice(0, -1)} of ${SUIT_NAME[c.slice(-1)]}`;

/** Hearts and diamonds are red. @param {string} c */
export const isRed = (c) => c.endsWith("H") || c.endsWith("D");

/**
 * The cards already dealt from the deck now in play. Every 52 deals finish a deck, so this is the last `deals.length % 52` of them.
 * @param {{ card: string }[]} deals everything dealt so far, oldest first
 */
export function inPlay(deals) {
  const n = deals.length % DECK.length;
  return n ? deals.slice(-n).map((d) => d.card) : [];
}

/** How many cards are left in the deck now in play; a full 52 when none has been dealt or the last deck has just been finished. @param {{ card: string }[]} deals */
export const cardsLeft = (deals) => DECK.length - inPlay(deals).length;

/**
 * Deal the next card: one that has not been dealt from the deck now in play. After the 52nd card the next deal starts a fresh deck. `rand` is
 * injectable for tests.
 * @param {{ card: string }[]} deals everything dealt so far, oldest first @param {() => number} [rand]
 */
export function dealCard(deals, rand = Math.random) {
  const out = new Set(inPlay(deals));
  const left = DECK.filter((c) => !out.has(c));
  return left[Math.min(left.length - 1, Math.floor(rand() * left.length))];
}
