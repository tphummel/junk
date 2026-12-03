// A standard 52-card deck for the card deal fidget. A card is written as its rank and a suit letter: "AS" is the ace of spades, "10H" the ten of
// hearts. Pure data and functions; each deal is simply a random card.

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

/** Deal a card at random; every card is as likely each time, however many have been dealt. `rand` is injectable for tests. @param {() => number} [rand] */
export const dealCard = (rand = Math.random) => DECK[Math.min(DECK.length - 1, Math.floor(rand() * DECK.length))];
