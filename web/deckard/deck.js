// A standard 52-card deck for the card deal fidget. A card is written as its rank and a suit letter: "AS" is the ace of spades, "10H" the ten of
// hearts. Pure data and functions; the one shuffled order is kept on the first deal of the deck, and what has been dealt since says where the deck is.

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

/** Is this a whole deck: all 52 cards, each once, in any order? @param {any} d */
export const isDeck = (d) => Array.isArray(d) && d.length === DECK.length && new Set(d).size === DECK.length && d.every(isCard);

/** A shuffled copy of the deck (Fisher-Yates). `rand` is injectable for tests. @param {() => number} [rand] */
export function shuffle(rand = Math.random) {
  const cards = [...DECK];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rand() * (i + 1)));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

/**
 * The deck now being dealt from: the shuffled order kept on the deal that started it, and how many cards have come off it since.
 * @param {{ card: string, deck?: string[] }[]} deals everything dealt so far, oldest first
 * @returns {{ deck: string[], dealt: number } | null} null when nothing has been dealt yet
 */
export function current(deals) {
  const start = deals.findLastIndex((d) => isDeck(d.deck));
  return start < 0 ? null : { deck: /** @type {string[]} */ (deals[start].deck), dealt: deals.length - start };
}

/** How many cards are left in the deck being dealt from: 52 before the first deal, 0 once the deck is finished. @param {{ card: string, deck?: string[] }[]} deals */
export function cardsLeft(deals) {
  const c = current(deals);
  return c ? Math.max(0, DECK.length - c.dealt) : DECK.length;
}

/**
 * The next deal: the top card of the one shuffled deck. The first deal shuffles the deck (and carries its order, so the whole deck is on
 * record); the cards after it come off the top in that order, none twice. When all 52 are dealt there is no next card until a new shuffle,
 * which a deal after the last one starts: `null` here means "the deck is finished", `shuffled` says to start a new deck.
 * @param {{ card: string, deck?: string[] }[]} deals @param {boolean} [reshuffle] start a new deck even though the last one is finished
 * @param {() => number} [rand]
 * @returns {{ card: string, deck?: string[] } | null}
 */
export function dealNext(deals, reshuffle = false, rand = Math.random) {
  const c = current(deals);
  if (!c || (reshuffle && c.dealt >= DECK.length)) {
    const deck = shuffle(rand);
    return { card: deck[0], deck };
  }
  return c.dealt < DECK.length ? { card: c.deck[c.dealt] } : null;
}
