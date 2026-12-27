// Pure logic for Deckard: stamps, days, edit logs, richness, backup files. No DOM, no storage (tested in api/deckard.test.mjs).

import { cardFace, isCard } from "./deck.js";
import { EMOJI } from "./emoji.js";
import { sunTimes } from "./sky.js";

export const APP = "deckard";
export const FORMAT = 19; // 2: days carry an edit log; 3: interaction counts and the location of the first edit; 4: card metadata, with views; 5: interaction counts moved into the metadata; 6: card origin; 7: provenance carried through imports, with the Notion origin; 8: a layer in the card's import history for every import; 9: time on card, scroll distance and typing stats; 10: input type counts; 11: the card layout is called the stamp (it was the template) and each card notes its stamp's id; 12: the card's place (time zone, daylight saving, sunrise and sunset); 13: location checkpoints; 14: each card has a uuid, a star and, once edited, an emoji; 15: a location may carry altitude and speed, and a card notes the device it was first edited on; 16: counter items; 17: a card notes the format it was made under; 18: a stamp item may be required every day or on weekdays; 19: image items (older backups still import)
export const DAY_MS = 86400000;
export const BACKUP_EVERY_MS = 7 * DAY_MS;
/** Text edits to one item closer together than this count as one edit in the log. */
export const BURST_MS = 60000;
/** A card keeps at most this many location checkpoints (the latest ones). */
export const MAX_CHECKPOINTS = 50;

/**
 * Time on card, scroll distance and typing stats are tracked on a card's own day and this many days after it (the main editing
 * period); after that the numbers stop changing.
 */
export const TRACK_DAYS = 1;
/** Typing gaps up to this long count as typing time; a longer pause is a break. */
export const TYPING_GAP_MS = 5000;
/**
 * What the browser says each input event was (`InputEvent.inputType`). Typing and deleting with the keyboard count toward typing stats;
 * pastes, drops, autocorrect, cuts and undo do not. A type that is in neither list falls back to the size check below.
 */
export const INPUT_TYPED = new Set(["insertText", "insertCompositionText", "insertLineBreak", "insertParagraph", "deleteContentBackward", "deleteContentForward", "deleteWordBackward", "deleteWordForward", "deleteSoftLineBackward", "deleteSoftLineForward", "deleteHardLineBackward", "deleteHardLineForward"]);
export const INPUT_NOT_TYPED = new Set(["insertFromPaste", "insertFromPasteAsQuotation", "insertFromDrop", "insertFromYank", "insertReplacementText", "insertTranspose", "deleteByCut", "deleteByDrag", "deleteContent", "historyUndo", "historyRedo"]);
/** Plain names for the input types, for display; the rest show as they are. */
export const INPUT_NAMES = /** @type {Record<string, string>} */ ({
  insertText: "typed", insertCompositionText: "composed", insertLineBreak: "line breaks", insertParagraph: "line breaks", insertReplacementText: "autocorrect",
  insertFromPaste: "pasted", insertFromDrop: "dropped", insertFromYank: "yanked", deleteContentBackward: "backspace", deleteContentForward: "forward delete",
  deleteWordBackward: "word delete", deleteWordForward: "word delete", deleteByCut: "cut", historyUndo: "undo", historyRedo: "redo",
});
/** @param {string} type @returns {"typed" | "other" | undefined} */
export const inputKind = (type) => (INPUT_TYPED.has(type) ? "typed" : INPUT_NOT_TYPED.has(type) ? "other" : undefined);

/** An edit that changes a field by more than this many characters at once (a paste, a cut, an autofill) is not counted as typing. */
export const TYPED_MAX_DELTA = 20;
/** Cards older than this many days are read-only until unlocked. */
export const LOCK_DAYS = 3;
/**
 * Where a card's content originally came from. It travels with the card through exports and imports.
 * "imported" is the fallback for a card that arrives with content and no provenance at all.
 */
export const ORIGINS = {
  "day-of": "organic, day of",
  "after-the-fact": "organic, after the fact",
  notion: "from Notion",
  imported: "imported, source unknown",
};

/** The organic origin of an edit made at `now`: on the card's own day, or later. @param {string} id the card's day @param {number} now @param {number} offset @returns {keyof typeof ORIGINS} */
const originOf = (id, now, offset) => (dateKey(now, offset) === id ? "day-of" : "after-the-fact");

/** The layers of two import histories together, oldest first, each layer once. @param {ImportLayer[] | undefined} a @param {ImportLayer[] | undefined} b @returns {ImportLayer[]} */
const mergeImports = (a = [], b = []) => {
  const seen = new Map([...a, ...b].map((l) => [`${l.at}|${l.via}|${l.source ?? ""}`, l]));
  return [...seen.values()].sort((x, y) => x.at - y.at);
};

/**
 * Note that a card arrived through an import: add a layer to its import history. The card's own provenance is never replaced; only a
 * card with content and no provenance at all gets "imported". Importing again adds another layer.
 * @param {Day} day @param {number} now @param {"backup" | "card"} [via] what kind of file it came in @param {keyof typeof ORIGINS} [source] what the file said
 * @returns {Day}
 */
export const markImported = (day, now, via = "backup", source = undefined) => ({
  ...day,
  meta: {
    ...day.meta,
    imports: mergeImports(day.meta.imports, [{ at: now, via, ...(source ? { source } : {}) }]),
    ...(!day.meta.origin && hasContent(day) ? { origin: /** @type {const} */ ("imported") } : {}),
  },
});

/** One unlock covers every old card for this long, or until the page is reloaded. */
export const UNLOCK_MS = 15 * 60000;

/** Is an unlock that ends at `until` (ms; 0 for none) still in force? @param {number | undefined} until @param {number} now */
export const isUnlocked = (until, now) => now < until;
export const DEFAULT_SIDES = 6;
export const MAX_SIDES = 100;

/** What is counted per card (counts only, never what was touched): times shown, taps, scroll gestures, key presses, inputs, focuses, pastes, copies. */
export const INTERACTIONS = {
  taps: "taps",
  scrolls: "scrolls",
  keys: "key presses",
  inputs: "inputs",
  focuses: "focuses",
  pastes: "pastes",
  copies: "copies",
};

/** The most an image item can hold, in bytes of the picture itself (a bigger picture is refused, never shrunk). */
export const MAX_IMAGE_BYTES = 100 * 1024;
const IMAGE_URL = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** The size in bytes of the picture inside a base64 data URL. @param {string} url */
export const imageBytes = (url) => { const b64 = url.slice(url.indexOf(",") + 1); return (b64.length / 4) * 3 - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0); };
/** Is this a stored image: a small PNG, JPEG, GIF or WebP data URL with its width, height and the moment it was added? @param {any} v */
export const isImageValue = (v) => !!v && typeof v === "object" && typeof v.data === "string" && IMAGE_URL.test(v.data) && imageBytes(v.data) <= MAX_IMAGE_BYTES
  && Number.isFinite(v.at) && Number.isFinite(v.offset) && Number.isInteger(v.w) && Number.isInteger(v.h) && v.w > 0 && v.h > 0 && v.w <= 16384 && v.h <= 16384;
/** An image value from a data URL and its size, or null when it is not a picture that fits. @param {string} data @param {number} w @param {number} h @param {number} now @param {number} offset */
export const makeImage = (data, w, h, now, offset) => { const v = { at: now, offset, w, h, data }; return isImageValue(v) ? v : null; };
/** What the edit log keeps of an image: its size, never the picture. @param {any} v */
export const imageNote = (v) => (isImageValue(v) ? { bytes: Math.round(imageBytes(v.data)), w: v.w, h: v.h } : null);

/** Item types a stamp can hold. */
export const TYPES = {
  line: "Single line",
  text: "Text area",
  checkbox: "Checkbox",
  single: "Single choice",
  multi: "Multi select",
  entries: "Multi entry",
  pick: "Single select, add options as you go",
  tags: "Multi select, add options as you go",
  dice: "Dice roll fidget",
  deal: "Card deal fidget",
  counter: "Counter (tap to count)",
  image: "Image (PNG, JPEG, GIF or WebP, 100 KB at most)",
  note: "Reference note",
};

/** The item types a search looks in, each with how to read its value as text: a type is searched if and only if it is listed here. Add a line to opt a new type in. */
export const SEARCHABLE = {
  line: (/** @type {string} */ v) => [v],
  text: (/** @type {string} */ v) => [v],
  entries: (/** @type {{ text: string }[]} */ v) => v.map((e) => e.text),
};

/**
 * @typedef {{ id: string, type: keyof typeof TYPES, label: string, choices?: string[], text?: string, sides?: number, required?: "daily" | "weekdays" }} Item
 * @typedef {{ id: string, title: string, items: Item[] }} Section
 * @typedef {{ sections: Section[] }} Stamp
 * @typedef {{ id: string, at: number, offset: number, text: string }} Entry
 * @typedef {{ id: string, at: number, offset: number, item: string, label: string, type: keyof typeof TYPES, kind: "set" | "add" | "remove" | "update", prev?: any, value?: any }} Edit
 * @typedef {{ lat: number, lon: number, acc?: number, alt?: number, speed?: number }} Loc a position: degrees, accuracy in meters, and, when the device gives them, altitude in meters and speed in meters per second
 * @typedef {{ offset: number, zone?: string, abbr?: string, dst?: boolean, rise?: number, set?: number, polar?: "day" | "night" }} Place where and when the card's day was spent, noted at the first edit: the time zone (IANA name, short name, UTC offset in minutes, and whether daylight saving time was in effect, left out if the zone has none) and, once there is a location, that day's sunrise and sunset in UTC milliseconds (or `polar` when the sun stays up or down all day)
 * @typedef {{ name?: string, orientation?: "portrait" | "landscape", app?: boolean, scheme?: "light" | "dark", lang?: string, online?: boolean }} Device the device a card was first edited on, noted at that first edit: the nickname you gave the device, screen orientation, whether it ran as a Home Screen app, light or dark mode, language, and whether it was online
 * @typedef {{ at: number, offset: number, loc: Loc, zone?: string, abbr?: string, dst?: boolean }} Checkpoint an extra location noted on a card on request (when you land somewhere new): when, the time zone then, and where. The card's first location is never replaced.
 * @typedef {{ added: number, deleted: number, ms: number, lastAt?: number }} Typing characters typed and deleted, the time spent typing, and when the last typing edit was
 * @typedef {{ at: number, via: "backup" | "card", source?: keyof typeof ORIGINS }} ImportLayer one import of a card: when, from what kind of file, and what the file said its source was
 * @typedef {{ views: number, lastViewedAt?: number, interactions: Record<string, number>, origin?: keyof typeof ORIGINS, imports?: ImportLayer[], timeMs?: number, scrollPx?: number, typing?: Typing, inputTypes?: Record<string, number>, stampId?: string, place?: Place, device?: Device, checkpoints?: Checkpoint[], format?: number }} Meta card metadata: bookkeeping about how the card was used, never an edit
 * @typedef {{ id: string, date: string, createdAt: number, offset: number, updatedAt: number, stamp: Stamp, values: Record<string, any>, log: Edit[], loc?: Loc, meta: Meta, uuid: string, starred: boolean, starredAt?: number, emoji?: string }} Day
 */

/** The starting stamp: a small version of the author's Notion daily page. Every id is fixed so the default is stable. @type {Stamp} */
export const DEFAULT_STAMP = {
  sections: [
    { id: "scratch", title: "✏️ Scratch Area", items: [{ id: "scratch-text", type: "text", label: "Scratch" }] },
    {
      id: "morning",
      title: "☀️ Morning",
      items: [
        { id: "dream", type: "text", label: "Dream Journal" },
        { id: "weight", type: "checkbox", label: "⚖️ Measure Weight" },
        { id: "teeth-am", type: "checkbox", label: "🦷 Brush Teeth" },
      ],
    },
    {
      id: "evening",
      title: "🌜 Evening",
      items: [
        { id: "teeth-pm", type: "checkbox", label: "🦷 Brush, Floss, Rinse 🌊" },
        { id: "done", type: "entries", label: "✅ Done's that weren't captured anywhere else?" },
        { id: "learn", type: "entries", label: "👨‍🎓 What Did I Learn Today?" },
        { id: "tags", type: "tags", label: "🏷️ Tags for today", choices: [] },
      ],
    },
    { id: "fidget", title: "🎲 Fidget", items: [{ id: "die", type: "dice", label: "🎲 Roll", sides: 6 }] },
  ],
};

/** Whole days from `a` to `b` (YYYY-MM-DD keys). @param {string} a @param {string} b */
export const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY_MS);

/** Is this date a weekday (Monday to Friday)? @param {string} key */
export const isWeekday = (key) => { const d = new Date(key + "T00:00:00Z").getUTCDay(); return d >= 1 && d <= 5; };

/**
 * How much of a card's required work is done: the items its own stamp marks as required that day (every day, or weekdays only on a weekday),
 * how many of them are filled, and which are not. A card with nothing required has total 0.
 * @param {Day} day @returns {{ total: number, done: number, missing: Item[] }}
 */
export function completion(day) {
  const due = allItems(day.stamp).filter((i) => i.required === "daily" || (i.required === "weekdays" && isWeekday(day.id)));
  const missing = due.filter((i) => !isFilled(i, getValue(day, i)));
  return { total: due.length, done: due.length - missing.length, missing };
}

/** Is a card too old to edit without unlocking? The 3rd day back is still open; the 4th is locked. @param {string} key @param {string} today */
export const isLocked = (key, today) => daysBetween(key, today) > LOCK_DAYS;

/** Item types that offer a list of options. @param {string} type */
export const hasChoices = (type) => type === "single" || type === "multi" || type === "pick" || type === "tags";

/** The option list with `text` added, unless it is blank or already there (ignoring case). @param {string[]} choices @param {string} text */
export function addChoice(choices, text) {
  const t = text.trim();
  return !t || choices.some((c) => c.toLowerCase() === t.toLowerCase()) ? choices : [...choices, t];
}

/** The option that `text` means: the existing spelling if there is one. @param {string[]} choices @param {string} text */
export const canonChoice = (choices, text) => choices.find((c) => c.toLowerCase() === text.trim().toLowerCase()) ?? text.trim();

/** Give one item of a card a new option list, leaving the stamp and every value alone. @param {Day} day @param {string} itemId @param {string[]} choices @param {number} now @returns {Day} */
export function setChoices(day, itemId, choices, now) {
  const stamp = cloneStamp(day.stamp);
  for (const it of allItems(stamp)) if (it.id === itemId) it.choices = choices;
  return { ...withStamp(day, stamp), updatedAt: now };
}

/** @returns {string} */
export const uid = () => globalThis.crypto.randomUUID();

/** Local UTC offset in minutes, east positive, at a moment. @param {number} ms */
export const localOffset = (ms) => -new Date(ms).getTimezoneOffset();

/** Calendar day (YYYY-MM-DD) of a moment at a UTC offset. @param {number} ms @param {number} offset minutes */
export const dateKey = (ms, offset) => new Date(ms + offset * 60000).toISOString().slice(0, 10);

/** Today's key in the device's time zone. @param {number} [now] */
export const todayKey = (now = Date.now()) => dateKey(now, localOffset(now));

/** @param {string} key */
export const isDateKey = (key) =>
  typeof key === "string" && /^\d{4}-\d{2}-\d{2}$/.test(key) && !Number.isNaN(Date.parse(key + "T00:00:00Z")) && new Date(key + "T00:00:00Z").toISOString().slice(0, 10) === key;

/** How many days a moment is from a card's day: 0 on its own day, 1 once midnight has passed (a 5:26 AM entry on yesterday's card), -1 for the day before. @param {string} id @param {number} at @param {number} offset */
export const dayShift = (id, at, offset) => daysBetween(id, dateKey(at, offset));
/** The small mark for a day shift: "+1", "-1", or "" on the card's own day. @param {number} n */
export const shiftMark = (n) => (n > 0 ? `+${n}` : n < 0 ? `-${-n}` : "");
/** @param {string} key @param {number} n */
export const addDays = (key, n) => new Date(Date.parse(key + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);

/** @param {Stamp} t @returns {Stamp} */
export const cloneStamp = (t) => JSON.parse(JSON.stringify(t));

/** A fast 53-bit string hash (cyrb53). Not for security; it only has to tell different stamps apart. @param {string} str */
function hash53(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * The identifier of a stamp: 12 hex digits worked out from everything that shapes a card (each section's and item's id, title, label, type,
 * options, reference text and die size, in order). The same stamp always gives the same id, and any change to it gives a new one, so two
 * days with the same id have an identical stamp and two with different ids do not, with nothing to remember to update.
 * @param {Stamp} stamp
 */
export function stampId(stamp) {
  const canon = JSON.stringify(stamp.sections.map((s) => [s.id, s.title, s.items.map((i) => [i.id, i.type, i.label, i.choices ?? null, i.text ?? null, i.sides ?? null, ...(i.required ? [i.required] : [])])]));
  return hash53(canon).toString(16).padStart(14, "0").slice(-12);
}

/**
 * A checksum of what is written on a card: 12 hex digits from its date, its stamp and every value on it, in stamp order. Metadata (views,
 * counts, place, device) and identity (uuid, star, emoji) are left out, so two copies with the same content have the same checksum however
 * they got there, and a changed word, entry or roll changes it. Worked out when asked, never stored. @param {Day} day
 */
export function cardChecksum(day) {
  const canon = JSON.stringify([day.id, stampId(day.stamp), allItems(day.stamp).map((i) => day.values[i.id] ?? null)]);
  return hash53(canon).toString(16).padStart(14, "0").slice(-12);
}

/** Put a stamp on a day, and note its id in the day's metadata. @param {Day} day @param {Stamp} stamp @returns {Day} */
const withStamp = (day, stamp) => ({ ...day, stamp: cloneStamp(stamp), meta: { ...day.meta, stampId: stampId(stamp) } });

/** @param {any} v */
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** Split a textarea into choices: one per line, blanks and repeats dropped. @param {string} text */
export const parseChoices = (text) => [...new Set(String(text).split("\n").map((s) => s.trim()).filter(Boolean))];

/**
 * Validate and repair a stamp. Missing or duplicate ids get new ones; bad items are dropped.
 * @param {any} t @returns {Stamp | null} null when there is nothing usable
 */
export function normalizeStamp(t) {
  if (!t || typeof t !== "object" || !Array.isArray(t.sections)) return null;
  const seen = new Set();
  /** @param {any} id */
  const freshId = (id) => {
    let out = typeof id === "string" && id && !seen.has(id) ? id : uid();
    seen.add(out);
    return out;
  };
  /** @type {Section[]} */
  const sections = [];
  for (const s of t.sections) {
    if (!s || typeof s !== "object") continue;
    /** @type {Item[]} */
    const items = [];
    for (const it of Array.isArray(s.items) ? s.items : []) {
      if (!it || typeof it !== "object" || !(it.type in TYPES)) continue;
      /** @type {Item} */
      const item = { id: freshId(it.id), type: it.type, label: str(it.label) };
      if (hasChoices(it.type)) item.choices = parseChoices((Array.isArray(it.choices) ? it.choices : []).filter((c) => typeof c === "string").join("\n"));
      if (it.type === "dice") item.sides = Number.isInteger(it.sides) && it.sides >= 2 && it.sides <= MAX_SIDES ? it.sides : DEFAULT_SIDES;
      if (it.type === "note") item.text = typeof it.text === "string" ? it.text : "";
      if ((it.required === "daily" || it.required === "weekdays") && it.type !== "note") item.required = it.required; // anything else means not required
      items.push(item);
    }
    sections.push({ id: freshId(s.id), title: str(s.title), items });
  }
  return { sections };
}

/** Every item of a stamp, in order. @param {Stamp} t */
export const allItems = (t) => t.sections.flatMap((s) => s.items);

/** A blank day made from a stamp at a moment. @param {string} key @param {Stamp} stamp @param {number} now @param {number} offset @returns {Day} */
export function makeDay(key, stamp, now, offset) {
  return withStamp({ id: key, date: key, uuid: uid(), createdAt: now, offset, updatedAt: now, stamp, values: {}, log: [], meta: { views: 0, interactions: {}, format: FORMAT }, starred: false }, stamp);
}

/**
 * The uuid for a card that has none (one from before uuids, or from a file that lacks them), worked out from its date and creation time instead of
 * made up. So the same old card gets the same uuid on every device and every time it is imported, rather than a new one each time.
 * @param {string} id the card's date @param {number} createdAt
 */
function legacyUuid(id, createdAt) {
  const hex = [0, 1, 2].map((i) => hash53(`${i}|deckard|${id}|${createdAt}`).toString(16).padStart(14, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${"89ab"[parseInt(hex[16], 16) & 3]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Is this a uuid as `crypto.randomUUID` writes it? @param {any} v */
export const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);

/** Is this one emoji (a single pictograph, which may carry a skin tone or be joined)? Anything else is not taken as a card's emoji. @param {any} v */
export const isEmoji = (v) => typeof v === "string" && v.length <= 16 && /^\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*$/u.test(v);

/** The emoji a card is given: picked from the list by its uuid, which is random for a new card, so it looks random, and the same card gets the same emoji on every device. @param {string} uuid */
export const emojiFor = (uuid) => EMOJI[hash53(uuid) % EMOJI.length];

/** Give a card its emoji. It is chosen once and never changes: a card that has one, or an emoji that is not one, is left as it is. @param {Day} day @param {string} emoji @returns {Day} */
export const withEmoji = (day, emoji) => (day.emoji || !isEmoji(emoji) ? day : { ...day, emoji });

/** Star or unstar a card. Not an edit: the edit time and the log stay as they were. `starredAt` says when it was last set, so a merge can tell which copy's choice is the later one. @param {Day} day @param {boolean} on @param {number} now @returns {Day} */
export const setStar = (day, on, now) => (on === day.starred ? day : { ...day, starred: on, starredAt: now });

/** Is this value usable for the item's type? @param {Item} item @param {any} v */
function fits(item, v) {
  switch (item.type) {
    case "text": case "line": return typeof v === "string";
    case "checkbox": return typeof v === "boolean";
    case "single": case "pick": return typeof v === "string";
    case "multi": case "tags": return Array.isArray(v) && v.every((x) => typeof x === "string");
    case "entries": case "dice": case "deal": case "counter": return Array.isArray(v);
    case "image": return v === null || isImageValue(v);
    default: return false;
  }
}

/** The stored value for an item, or its empty value (also when the item's type changed since it was stored). @param {Day} day @param {Item} item */
export function getValue(day, item) {
  const v = day.values[item.id];
  if (v !== undefined && fits(item, v)) return v;
  if (item.type === "image") return null;
  return item.type === "checkbox" ? false : item.type === "multi" || item.type === "tags" || item.type === "entries" || item.type === "dice" || item.type === "deal" || item.type === "counter" ? [] : "";
}

/** Has the user put anything in this item? @param {Item} item @param {any} v */
export function isFilled(item, v) {
  if (!fits(item, v)) return false;
  if (item.type === "image") return v !== null;
  return item.type === "text" || item.type === "line" || item.type === "single" || item.type === "pick" ? v.trim() !== "" : item.type === "checkbox" ? v === true : v.length > 0;
}

/** Store a value with no log entry (use editValue for user edits). @param {Day} day @param {string} itemId @param {any} value @param {number} now @returns {Day} */
export function setValue(day, itemId, value, now) {
  return { ...day, updatedAt: now, values: { ...day.values, [itemId]: value } };
}

const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Append an edit to a card's log. Typing is logged as one edit per burst: a text edit on the same item within BURST_MS of the
 * last one updates that edit's result (and time) instead of adding a new one, and a burst that ends where it started disappears.
 * @param {Day} day @param {Item} item @param {Edit["kind"]} kind @param {any} prev @param {any} value @param {number} now @param {number} offset @returns {Day}
 */
function logEdit(day, item, kind, prev, value, now, offset) {
  const log = day.log.slice();
  const last = log[log.length - 1];
  if ((item.type === "text" || item.type === "line") && last && last.item === item.id && last.kind === "set" && now - last.at < BURST_MS) {
    if (same(last.prev, value)) log.pop();
    else log[log.length - 1] = { ...last, at: now, offset, label: item.label, value };
  } else {
    /** @type {Edit} */
    const e = { id: uid(), at: now, offset, item: item.id, label: item.label, type: item.type, kind };
    if (prev !== undefined) e.prev = prev;
    if (value !== undefined) e.value = value;
    log.push(e);
  }
  // The first edit settles how the card was written (set once, and never by looking at the card).
  return { ...day, log, meta: day.meta.origin ? day.meta : { ...day.meta, origin: originOf(day.id, now, offset) } };
}

/**
 * A user edit: store the value and log it. No-ops (same value) are ignored. For text, `inputType` (from the input event) says whether it was
 * typing; without it, an edit of more than TYPED_MAX_DELTA characters is taken to be a paste.
 * @param {Day} day @param {Item} item @param {any} value @param {number} now @param {number} offset @param {string} [inputType] @returns {Day}
 */
export function editValue(day, item, value, now, offset, inputType = "") {
  const prev = getValue(day, item);
  if (same(prev, value)) return day;
  const note = item.type === "image" ? imageNote : (/** @type {any} */ x) => x; // the log never holds the picture itself
  const next = logEdit(setValue(day, item.id, value, now), item, "set", note(prev), note(value), now, offset);
  if (item.type !== "text" && item.type !== "line") return next;
  const delta = chars(value) - chars(prev);
  const kind = inputKind(inputType);
  if (kind === "other" || (kind === undefined && Math.abs(delta) > TYPED_MAX_DELTA)) return next;
  return typed(next, Math.max(delta, 0), Math.max(-delta, 0), now, offset, true);
}

/** @param {Day} day @param {Item} item @param {string} text @param {number} now @param {number} offset @returns {Day} */
export function addEntry(day, item, text, now, offset) {
  const clean = text.trim();
  if (!clean) return day;
  const entry = { id: uid(), at: now, offset, text: clean };
  const next = logEdit(setValue(day, item.id, [...getValue(day, item), entry], now), item, "add", undefined, entry, now, offset);
  return typed(next, chars(clean), 0, now, offset, false); // typed into the entry box before Add, so there is no timing to count
}

/** One roll of a die with `sides` faces, 1 to sides. `rand` is injectable for tests. @param {number} sides @param {() => number} [rand] */
export const rollDie = (sides, rand = Math.random) => 1 + Math.floor(rand() * sides);

/** Record a roll with its time. Rolls outside the die's faces are ignored. @param {Day} day @param {Item} item @param {number} n @param {number} now @param {number} offset @returns {Day} */
export function addRoll(day, item, n, now, offset) {
  if (item.type !== "dice" || !Number.isInteger(n) || n < 1 || n > (item.sides || DEFAULT_SIDES)) return day;
  const roll = { id: uid(), at: now, offset, n };
  return logEdit(setValue(day, item.id, [...getValue(day, item), roll], now), item, "add", undefined, roll, now, offset);
}

/** Record a card dealt, with its time. Anything that is not one of the 52 cards is ignored. @param {Day} day @param {Item} item @param {string} card such as "7H" @param {number} now @param {number} offset @returns {Day} */
export function addDeal(day, item, card, now, offset) {
  if (item.type !== "deal" || !isCard(card)) return day;
  const deal = { id: uid(), at: now, offset, card };
  return logEdit(setValue(day, item.id, [...getValue(day, item), deal], now), item, "add", undefined, deal, now, offset);
}

/** Count one more on a counter, with its time. @param {Day} day @param {Item} item @param {number} now @param {number} offset @returns {Day} */
export function addTally(day, item, now, offset) {
  if (item.type !== "counter") return day;
  const tally = { id: uid(), at: now, offset };
  return logEdit(setValue(day, item.id, [...getValue(day, item), tally], now), item, "add", undefined, tally, now, offset);
}

/** Take back the latest count (a mis-tap). It is logged as a removal, so the log still shows what happened. Nothing to take back changes nothing. @param {Day} day @param {Item} item @param {number} now @param {number} offset @returns {Day} */
export function undoLast(day, item, now, offset) {
  const last = getValue(day, item).at(-1);
  return item.type === "counter" ? (last ? removeEntry(day, item, last.id, now, offset) : day) : day;
}

/** @param {Day} day @param {Item} item @param {string} entryId @param {number} now @param {number} offset @returns {Day} */
export function removeEntry(day, item, entryId, now, offset) {
  const gone = getValue(day, item).find((/** @type {Entry} */ e) => e.id === entryId);
  if (!gone) return day;
  const rest = getValue(day, item).filter((/** @type {Entry} */ e) => e.id !== entryId);
  return logEdit(setValue(day, item.id, rest, now), item, "remove", gone, undefined, now, offset);
}

/**
 * Change the text of an entry you already made. The entry keeps its place and its original time; the change is logged as an "update" with the
 * entry before and after. Blank text, unchanged text and an unknown entry change nothing (to take an entry away, remove it).
 * @param {Day} day @param {Item} item @param {string} entryId @param {string} text @param {number} now @param {number} offset @returns {Day}
 */
export function updateEntry(day, item, entryId, text, now, offset) {
  const clean = text.trim();
  const list = getValue(day, item);
  const old = list.find((/** @type {Entry} */ e) => e.id === entryId);
  if (!old || !clean || clean === old.text) return day;
  const entry = { ...old, text: clean };
  const next = logEdit(setValue(day, item.id, list.map((/** @type {Entry} */ e) => (e.id === entryId ? entry : e)), now), item, "update", old, entry, now, offset);
  const delta = chars(clean) - chars(old.text);
  return typed(next, Math.max(delta, 0), Math.max(-delta, 0), now, offset, false); // typed in the edit box, so there is no timing to count
}

const chars = (/** @type {string} */ t) => [...t].length;

/** Is `today` the card's own day or one of the TRACK_DAYS after it? @param {string} id the card's day @param {string} today */
export const inTrackingWindow = (id, today) => {
  const n = daysBetween(id, today);
  return n >= 0 && n <= TRACK_DAYS;
};

/**
 * Count typing on a card. Metadata: `updatedAt` and the log are not touched here. Only while the card's tracking window is open on the
 * day the typing happens. Time counts the gaps between typing edits that are no longer than TYPING_GAP_MS.
 * @param {Day} day @param {number} added @param {number} deleted @param {number} now @param {number} offset @param {boolean} timed @returns {Day}
 */
function typed(day, added, deleted, now, offset, timed) {
  if ((!added && !deleted) || !inTrackingWindow(day.id, dateKey(now, offset))) return day;
  const t = day.meta.typing ?? { added: 0, deleted: 0, ms: 0 };
  const gap = timed && t.lastAt !== undefined ? now - t.lastAt : 0;
  /** @type {Typing} */
  const next = { added: t.added + added, deleted: t.deleted + deleted, ms: t.ms + (gap > 0 && gap <= TYPING_GAP_MS ? gap : 0) };
  if (timed) next.lastAt = now;
  else if (t.lastAt !== undefined) next.lastAt = t.lastAt;
  return { ...day, meta: { ...day.meta, typing: next } };
}

/**
 * Count one input event by its type. Metadata, like the typing stats: only while the card's tracking window is open on `today`.
 * @param {Day} day @param {string} today @param {string} type the event's `inputType` @returns {Day}
 */
export function addInputType(day, today, type) {
  if (!/^[A-Za-z]{1,40}$/.test(type) || !inTrackingWindow(day.id, today)) return day;
  const counts = day.meta.inputTypes ?? {};
  return { ...day, meta: { ...day.meta, inputTypes: { ...counts, [type]: (counts[type] || 0) + 1 } } };
}

/** The input types as short phrases, most common first, with like names added together ("backspace" for backspace, "line breaks" for both kinds). @param {Record<string, number> | undefined} counts */
export function inputSummary(counts) {
  /** @type {Record<string, number>} */
  const byName = {};
  for (const [type, n] of Object.entries(counts ?? {})) byName[INPUT_NAMES[type] ?? type] = (byName[INPUT_NAMES[type] ?? type] ?? 0) + n;
  return Object.entries(byName).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name, n]) => `${n} ${name}`);
}

/**
 * Add time on the card and scroll distance. Metadata, like a view: it never touches `updatedAt`, and it only counts while the card's
 * tracking window is open on `today`.
 * @param {Day} day @param {string} today @param {number} ms @param {number} px @returns {Day}
 */
export function addAttention(day, today, ms, px) {
  if ((!ms && !px) || !inTrackingWindow(day.id, today)) return day;
  // Only the figures that grew are written, so a card never carries a zero that an import would drop (an export reads back exactly as written).
  return { ...day, meta: { ...day.meta, ...(ms ? { timeMs: (day.meta.timeMs ?? 0) + ms } : {}), ...(px ? { scrollPx: (day.meta.scrollPx ?? 0) + px } : {}) } };
}

/** The text the user has typed into this day: free text plus every entry (notes, choices and checkboxes add nothing). @param {Day} day @returns {string[]} */
function typedTexts(day) {
  /** @type {string[]} */
  const out = [];
  for (const item of allItems(day.stamp)) {
    const v = getValue(day, item);
    if (item.type === "text" || item.type === "line") out.push(v);
    else if (item.type === "entries") for (const e of v) out.push(e.text);
  }
  return out;
}

/** Characters the user has typed into this day: free text plus every entry (notes, choices and checkboxes add nothing). @param {Day} day */
export const richness = (day) => typedTexts(day).reduce((n, t) => n + chars(t), 0);

/** Words the user has typed into this day, counted over the same text as richness. @param {Day} day */
export const wordCount = (day) => typedTexts(day).reduce((n, t) => n + (t.match(/\S+/g)?.length ?? 0), 0);

/** The card's numbers: richness (characters), words and edits (log length). @param {Day} day */
export const stats = (day) => ({ richness: richness(day), words: wordCount(day), edits: day.log.length });

/** Count one interaction on a card. Metadata, like a view: `updatedAt` and the log stay as they were. @param {Day} day @param {keyof typeof INTERACTIONS} kind @returns {Day} */
export const bumpInteraction = (day, kind) => ({ ...day, meta: { ...day.meta, interactions: { ...day.meta.interactions, [kind]: (day.meta.interactions[kind] || 0) + 1 } } });

/**
 * Count a view of a card. Metadata only: `updatedAt`, the log and richness stay as they were, so
 * looking at a card (even a locked or old one) is never an edit and never changes which copy wins a merge.
 * @param {Day} day @param {number} now @returns {Day}
 */
export const recordView = (day, now) => ({ ...day, meta: { ...day.meta, views: day.meta.views + 1, lastViewedAt: now } });

/** All interactions on a card. @param {Day} day */
export const interactionTotal = (day) => Object.values(day.meta.interactions).reduce((a, b) => a + b, 0);

/**
 * A location for storing (ADR 0005): decimal degrees to 6 places, accuracy and altitude in whole meters, speed to 0.1 meters per second,
 * fields omitted when unusable (a phone often has no altitude or speed, and a speed below zero means unknown).
 * @param {any} lat @param {any} lon @param {any} [acc] @param {any} [alt] @param {any} [speed] @returns {Loc | null} null when lat/lon are not a real position
 */
export function makeLoc(lat, lon, acc, alt, speed) {
  if (typeof lat !== "number" || typeof lon !== "number" || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  /** @type {Loc} */
  const loc = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
  if (typeof acc === "number" && Number.isFinite(acc) && acc >= 0) loc.acc = Math.round(acc);
  if (typeof alt === "number" && Number.isFinite(alt) && Math.abs(alt) <= 20000) loc.alt = Math.round(alt) || 0; // `|| 0` turns -0 into 0
  if (typeof speed === "number" && Number.isFinite(speed) && speed >= 0 && speed <= 400) loc.speed = Math.round(speed * 10) / 10;
  return loc;
}

/** Attach the first-edit location, once. @param {Day} day @param {Loc} loc @param {number} now @returns {Day} */
export const withLoc = (day, loc, now) => (day.loc ? day : { ...day, updatedAt: now, loc });

/** Note the card's time zone facts, once (they describe the card's day, so they never change). Metadata, not an edit. @param {Day} day @param {Place} zone @returns {Day} */
export const withPlace = (day, zone) => (day.meta.place ? day : { ...day, meta: { ...day.meta, place: zone } });

/**
 * Add the card's sunrise and sunset to its place, from the location noted at its first edit and the card's own date. Without a location it
 * changes nothing. Metadata, not an edit.
 * @param {Day} day @returns {Day}
 */
export function withSun(day) {
  if (!day.loc) return day;
  const { rise, set, polar, ...rest } = day.meta.place ?? { offset: day.log[0]?.offset ?? day.offset };
  const sun = sunTimes(day.id, day.loc.lat, day.loc.lon);
  return { ...day, meta: { ...day.meta, place: { ...rest, ..."polar" in sun ? { polar: sun.polar } : { rise: sun.rise, set: sun.set } } } };
}

/**
 * The device facts of a card, checked: only the fields that look right are kept, and null when none is. Names are trimmed and at most 40
 * characters with no control characters; the language must look like a language tag (en, en-US).
 * @param {any} d @returns {Device | null}
 */
export function makeDevice(d) {
  if (!d || typeof d !== "object") return null;
  /** @type {Device} */
  const out = {};
  const name = typeof d.name === "string" ? d.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 40).trim() : "";
  if (name) out.name = name;
  if (d.orientation === "portrait" || d.orientation === "landscape") out.orientation = d.orientation;
  if (typeof d.app === "boolean") out.app = d.app;
  if (d.scheme === "light" || d.scheme === "dark") out.scheme = d.scheme;
  if (typeof d.lang === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(d.lang)) out.lang = d.lang;
  if (typeof d.online === "boolean") out.online = d.online;
  return Object.keys(out).length ? out : null;
}

/** Note the device a card was first edited on, once. Metadata, not an edit. @param {Day} day @param {any} device @returns {Day} */
export function withDevice(day, device) {
  const clean = makeDevice(device);
  return day.meta.device || !clean ? day : { ...day, meta: { ...day.meta, device: clean } };
}

/** The zone part of a place or a checkpoint, checked: an offset of at most 14 hours is required; a name, short name and daylight saving flag are kept if they look right. @param {any} z @returns {{ offset: number, zone?: string, abbr?: string, dst?: boolean } | null} */
function cleanZone(z) {
  if (!z || typeof z !== "object" || !Number.isInteger(z.offset) || Math.abs(z.offset) > 14 * 60) return null;
  /** @type {{ offset: number, zone?: string, abbr?: string, dst?: boolean }} */
  const out = { offset: z.offset };
  if (typeof z.zone === "string" && /^[A-Za-z0-9_+\-/]{1,64}$/.test(z.zone)) out.zone = z.zone;
  if (typeof z.abbr === "string" && /^[A-Za-z0-9+\-: ]{1,16}$/.test(z.abbr)) out.abbr = z.abbr;
  if (typeof z.dst === "boolean") out.dst = z.dst;
  return out;
}

/** A checkpoint, checked, or null if it is not one. @param {any} c @returns {Checkpoint | null} */
function normalizeCheckpoint(c) {
  const zone = cleanZone(c);
  const loc = makeLoc(c?.loc?.lat, c?.loc?.lon, c?.loc?.acc, c?.loc?.alt, c?.loc?.speed);
  return zone && loc && Number.isFinite(c.at) ? { at: c.at, ...zone, loc } : null;
}

/** Make a checkpoint from the moment, the device's time zone then (see zoneFacts) and a location. Null when the location is not a real one. @param {number} at @param {{ offset: number, zone?: string, abbr?: string, dst?: boolean }} zone @param {Loc | null} loc */
export const makeCheckpoint = (at, zone, loc) => normalizeCheckpoint({ at, ...zone, loc });

/** Checkpoints from two copies of a card together: each once, oldest first, the latest MAX_CHECKPOINTS kept. @param {Checkpoint[] | undefined} a @param {Checkpoint[] | undefined} b @returns {Checkpoint[]} */
const mergeCheckpoints = (a = [], b = []) =>
  [...new Map([...a, ...b].map((c) => [`${c.at}|${c.loc.lat}|${c.loc.lon}`, c])).values()].sort((x, y) => x.at - y.at).slice(-MAX_CHECKPOINTS);

/**
 * Note an extra location on a card, in addition to its first one (which is never replaced). Metadata, not an edit: it changes neither the edit
 * time nor the log.
 * @param {Day} day @param {Checkpoint} checkpoint @returns {Day}
 */
export const addCheckpoint = (day, checkpoint) => ({ ...day, meta: { ...day.meta, checkpoints: mergeCheckpoints(day.meta.checkpoints, [checkpoint]) } });

/** Does the card hold anything the user did? @param {Day} day */
export const hasContent = (day) => day.starred || day.log.length > 0 || allItems(day.stamp).some((i) => isFilled(i, day.values[i.id]));

/** Swap in a new stamp for a day, keeping every stored value. @param {Day} day @param {Stamp} stamp @param {number} now @returns {Day} */
export const restamp = (day, stamp, now) => ({ ...withStamp(day, stamp), updatedAt: now });

/** Move array item `i` by `delta`; out-of-range moves return a copy. @template T @param {T[]} arr @param {number} i @param {number} delta */
export function move(arr, i, delta) {
  const out = arr.slice();
  const j = i + delta;
  if (j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * Validate and repair a day from a backup. A day with no stamp of its own uses `fallbackStamp`; a day with no provenance of its own
 * takes `source` (a key of ORIGINS).
 * @param {any} d @param {Stamp | null} [fallbackStamp] @param {string} [source] @returns {Day | null}
 */
export function normalizeDay(d, fallbackStamp = null, source = undefined) {
  if (!d || typeof d !== "object" || !isDateKey(d.id)) return null;
  // Older backups called the stamp `template` (and an earlier version of this change called it `schema`).
  const stamp = normalizeStamp(d.stamp) || normalizeStamp(d.template) || normalizeStamp(d.schema) || (fallbackStamp ? cloneStamp(fallbackStamp) : null);
  if (!stamp) return null;
  const num = (/** @type {any} */ n, /** @type {number} */ dflt) => (Number.isFinite(n) ? n : dflt);
  const createdAt = num(d.createdAt, Date.parse(d.id + "T00:00:00Z"));
  /** @type {Record<string, any>} */
  const values = {};
  const raw = d.values && typeof d.values === "object" ? d.values : {};
  for (const item of allItems(stamp)) {
    let v = raw[item.id];
    if (v === undefined) continue;
    if (item.type === "entries" && Array.isArray(v)) {
      v = v
        .filter((e) => e && typeof e.text === "string" && e.text.trim() && Number.isFinite(e.at))
        .map((e) => ({ id: typeof e.id === "string" && e.id ? e.id : uid(), at: e.at, offset: num(e.offset, 0), text: e.text.trim() }));
    }
    if (item.type === "dice" && Array.isArray(v)) {
      const sides = item.sides || DEFAULT_SIDES;
      v = v
        .filter((e) => e && Number.isInteger(e.n) && e.n >= 1 && e.n <= sides && Number.isFinite(e.at))
        .map((e) => ({ id: typeof e.id === "string" && e.id ? e.id : uid(), at: e.at, offset: num(e.offset, 0), n: e.n }));
    }
    if (item.type === "counter" && Array.isArray(v)) {
      v = v
        .filter((e) => e && Number.isFinite(e.at))
        .map((e) => ({ id: typeof e.id === "string" && e.id ? e.id : uid(), at: e.at, offset: num(e.offset, 0) }));
    }
    if (item.type === "deal" && Array.isArray(v)) {
      v = v
        .filter((e) => e && isCard(e.card) && Number.isFinite(e.at))
        .map((e) => ({ id: typeof e.id === "string" && e.id ? e.id : uid(), at: e.at, offset: num(e.offset, 0), card: e.card }));
    }
    if (fits(item, v)) values[item.id] = v;
  }
  /** @type {Edit[]} */
  const log = [];
  for (const e of Array.isArray(d.log) ? d.log : []) {
    if (!e || typeof e.item !== "string" || !Number.isFinite(e.at) || !["set", "add", "remove", "update"].includes(e.kind) || !(e.type in TYPES)) continue;
    /** @type {Edit} */
    const out = { id: typeof e.id === "string" && e.id ? e.id : uid(), at: e.at, offset: num(e.offset, 0), item: e.item, label: typeof e.label === "string" ? e.label : "", type: e.type, kind: e.kind };
    if (e.prev !== undefined) out.prev = e.prev;
    if (e.value !== undefined) out.value = e.value;
    log.push(out);
  }
  /** @type {Record<string, number>} */
  const interactions = {};
  for (const k of Object.keys(INTERACTIONS)) {
    const n = (d.meta?.interactions ?? d.interactions)?.[k]; // format 3 and 4 kept the counts on the card itself
    if (Number.isInteger(n) && n > 0) interactions[k] = n;
  }
  /** @type {Day} */
  // Format 3 counted views as an interaction called "opens"; keep that count as the first views.
  const views = [d.meta?.views, d.interactions?.opens].find((n) => Number.isInteger(n) && n >= 0) ?? 0;
  /** @type {Meta} */
  const meta = { views, interactions, stampId: stampId(stamp) }; // always worked out from the stamp itself, never trusted from the file
  if (Number.isFinite(d.meta?.lastViewedAt)) meta.lastViewedAt = d.meta.lastViewedAt;
  const pl = d.meta?.place;
  const zone = cleanZone(pl);
  if (zone) {
    /** @type {Place} */
    const place = zone;
    if (Number.isFinite(pl.rise) && Number.isFinite(pl.set)) { place.rise = pl.rise; place.set = pl.set; }
    else if (pl.polar === "day" || pl.polar === "night") place.polar = pl.polar;
    meta.place = place;
  }
  const device = makeDevice(d.meta?.device);
  if (device) meta.device = device;
  if (Number.isInteger(d.meta?.format) && d.meta.format >= 1 && d.meta.format <= FORMAT) meta.format = d.meta.format; // never made up for a card that did not say
  const checkpoints = mergeCheckpoints((Array.isArray(d.meta?.checkpoints) ? d.meta.checkpoints : []).map(normalizeCheckpoint).filter((c) => c !== null), []);
  if (checkpoints.length) meta.checkpoints = checkpoints;
  // The card's own provenance wins, then the file's `source` (how a Notion-shaped file says where its cards came from); failing both,
  // work it out from when the first edit happened.
  const valid = (/** @type {any} */ o) => typeof o === "string" && Object.hasOwn(ORIGINS, o);
  const origin = valid(d.meta?.origin) ? d.meta.origin : valid(source) ? source : log[0] ? originOf(d.id, log[0].at, log[0].offset) : undefined;
  if (origin) meta.origin = origin;
  // The import history. (Format 7 kept just the time of the latest import; that becomes its one layer.)
  /** @type {ImportLayer[]} */
  const layers = (Array.isArray(d.meta?.imports) ? d.meta.imports : [])
    .filter((/** @type {any} */ l) => l && Number.isFinite(l.at) && (l.via === "backup" || l.via === "card"))
    .map((/** @type {any} */ l) => ({ at: l.at, via: l.via, ...(valid(l.source) ? { source: l.source } : {}) }));
  if (!layers.length && Number.isFinite(d.meta?.importedAt)) layers.push({ at: d.meta.importedAt, via: "backup" });
  if (layers.length) meta.imports = mergeImports(layers, []);
  const count = (/** @type {any} */ n) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
  if (count(d.meta?.timeMs)) meta.timeMs = count(d.meta.timeMs);
  if (count(d.meta?.scrollPx)) meta.scrollPx = count(d.meta.scrollPx);
  /** @type {Record<string, number>} */
  const types = {};
  for (const [k, n] of Object.entries(d.meta?.inputTypes && typeof d.meta.inputTypes === "object" ? d.meta.inputTypes : {})) if (/^[A-Za-z]{1,40}$/.test(k) && count(n)) types[k] = count(n);
  if (Object.keys(types).length) meta.inputTypes = types;
  const ty = d.meta?.typing;
  if (ty && (count(ty.added) || count(ty.deleted) || count(ty.ms))) {
    meta.typing = { added: count(ty.added), deleted: count(ty.deleted), ms: count(ty.ms) };
    if (Number.isFinite(ty.lastAt)) meta.typing.lastAt = ty.lastAt;
  }
  // A card's uuid never changes once it has one. A card without one gets the same one every time (see legacyUuid), so reading an old file again can never give it a different uuid.
  const uuid = isUuid(d.uuid) ? d.uuid.toLowerCase() : legacyUuid(d.id, createdAt);
  const out = { id: d.id, date: d.id, uuid, createdAt, offset: num(d.offset, 0), updatedAt: num(d.updatedAt, createdAt), stamp, values, log, meta, starred: d.starred === true };
  if (Number.isFinite(d.starredAt) && d.starredAt > 0) out.starredAt = d.starredAt;
  if (isEmoji(d.emoji)) out.emoji = d.emoji;
  const loc = makeLoc(d.loc?.lat, d.loc?.lon, d.loc?.acc, d.loc?.alt, d.loc?.speed);
  if (loc) out.loc = loc;
  return out;
}

/** Merge two lists of days by id, keeping the later edit. Importing the same file twice changes nothing. @param {Day[]} current @param {Day[]} incoming */
export function mergeDays(current, incoming) {
  const map = new Map(current.map((d) => [d.id, d]));
  for (const d of incoming) {
    const have = map.get(d.id);
    if (!have) { map.set(d.id, d); continue; }
    // The later edit wins; views and interaction counts only ever go up, so keep the larger counts and latest view from both copies.
    const winner = d.updatedAt > have.updatedAt ? d : have;
    const last = Math.max(have.meta.lastViewedAt ?? 0, d.meta.lastViewedAt ?? 0);
    /** @type {Record<string, number>} */
    const interactions = { ...have.meta.interactions };
    for (const [k, n] of Object.entries(d.meta.interactions)) interactions[k] = Math.max(interactions[k] || 0, n);
    // Origin is where the content began, so the winner's is kept, falling back to the other copy's. The import histories of both copies are layered together.
    const origin = winner.meta.origin ?? (winner === d ? have : d).meta.origin;
    const imports = mergeImports(have.meta.imports, d.meta.imports);
    // Time, scroll and typing only ever grow, so each takes the larger value from the two copies.
    const most = (/** @type {number | undefined} */ a, /** @type {number | undefined} */ b) => Math.max(a ?? 0, b ?? 0);
    const timeMs = most(have.meta.timeMs, d.meta.timeMs);
    const scrollPx = most(have.meta.scrollPx, d.meta.scrollPx);
    /** @type {Record<string, number>} */
    const inputTypes = { ...have.meta.inputTypes };
    for (const [k, n] of Object.entries(d.meta.inputTypes ?? {})) inputTypes[k] = Math.max(inputTypes[k] || 0, n);
    const [ta, tb] = [have.meta.typing, d.meta.typing];
    const typing = ta || tb ? { added: most(ta?.added, tb?.added), deleted: most(ta?.deleted, tb?.deleted), ms: most(ta?.ms, tb?.ms), ...(ta?.lastAt || tb?.lastAt ? { lastAt: most(ta?.lastAt, tb?.lastAt) } : {}) } : undefined;
    const place = winner.meta.place ?? (winner === d ? have : d).meta.place; // where the card's day was spent travels with the card; keep whichever copy has it
    const device = winner.meta.device ?? (winner === d ? have : d).meta.device; // like the place: the device the card was first edited on travels with it
    const format = Math.min(...[have.meta.format, d.meta.format].filter((n) => n !== undefined)); // the oldest format either copy was made under
    const checkpoints = mergeCheckpoints(have.meta.checkpoints, d.meta.checkpoints); // every checkpoint from either copy
    // Who a card is does not depend on which copy has the later edit. The uuid and emoji come from the copy made first (the smaller one on a
    // tie), so every device settles on the same ones; the star comes from whichever copy set it last.
    const older = have.createdAt === d.createdAt ? null : have.createdAt < d.createdAt ? have : d;
    const smaller = (/** @type {string} */ x, /** @type {string} */ y) => (x < y ? x : y);
    const emoji = have.emoji && d.emoji ? older?.emoji ?? smaller(have.emoji, d.emoji) : have.emoji ?? d.emoji;
    const [starSetHave, starSetThen] = [have.starredAt ?? 0, d.starredAt ?? 0];
    const starred = starSetHave === starSetThen ? have.starred || d.starred : starSetHave > starSetThen ? have.starred : d.starred;
    const starredAt = Math.max(starSetHave, starSetThen);
    const identity = { uuid: older ? older.uuid : smaller(have.uuid, d.uuid), starred, ...(starredAt ? { starredAt } : {}), ...(emoji ? { emoji } : {}) };
    map.set(d.id, { ...winner, ...identity, meta: { ...(timeMs ? { timeMs } : {}), ...(scrollPx ? { scrollPx } : {}), ...(typing ? { typing } : {}), ...(Object.keys(inputTypes).length ? { inputTypes } : {}), views: Math.max(have.meta.views, d.meta.views), ...(last ? { lastViewedAt: last } : {}), interactions, ...(origin ? { origin } : {}), ...(imports.length ? { imports } : {}) , ...(winner.meta.stampId ? { stampId: winner.meta.stampId } : {}) , ...(place ? { place } : {}) , ...(device ? { device } : {}) , ...(Number.isFinite(format) ? { format } : {}) , ...(checkpoints.length ? { checkpoints } : {}) } });
  }
  return [...map.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * The stamps in use across days: each id, how many days have it, and the first and last of those days, the most recently used first. Days
 * with the same id have an identical stamp.
 * @param {Day[]} days @returns {{ id: string, count: number, first: string, last: string }[]}
 */
export function stampGroups(days) {
  /** @type {Map<string, { id: string, count: number, first: string, last: string }>} */
  const groups = new Map();
  for (const d of days) {
    const id = d.meta.stampId;
    if (!id) continue;
    const g = groups.get(id) ?? { id, count: 0, first: d.id, last: d.id };
    g.count++;
    if (d.id < g.first) g.first = d.id;
    if (d.id > g.last) g.last = d.id;
    groups.set(id, g);
  }
  return [...groups.values()].sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : a.id < b.id ? -1 : 1));
}

/** A hue (0 to 359) taken from digits 5 to 8 of a stamp id, so days with the same stamp share a color, and it tells apart stamps whose first four digits (the ones shown) match. @param {string} id */
export const stampHue = (id) => parseInt(id.slice(4, 8), 16) % 360;

/** The one backup file format (ADR 0005). @param {Stamp} stamp @param {Day[]} days @param {number} now */
export function buildExport(stamp, days, now) {
  return { app: APP, schema: FORMAT, exportedAt: new Date(now).toISOString(), settings: { stamp }, days };
}

/** @param {number} now */
export const exportName = (now) => `${APP}-backup-${new Date(now).toISOString().slice(0, 10)}.json`;

/**
 * Check a backup file before anything is written. Days that leave out a stamp use the file's, then `currentStamp`; days with no
 * provenance take the file's top-level `source` (for example "notion").
 * @param {string} text @param {Stamp | null} [currentStamp]
 * @returns {{ ok: true, stamp: Stamp | null, days: Day[], dropped: number, via: "backup" | "card", source?: keyof typeof ORIGINS } | { ok: false, error: string }}
 */
export function parseImport(text, currentStamp = null) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!data || typeof data !== "object" || data.app !== APP) return { ok: false, error: `That is not a ${APP} backup.` };
  if (data.kind === "stamp" || data.kind === "template" || data.kind === "schema") return { ok: false, error: "That file holds only a stamp. Use Import stamp." };
  if (!Number.isInteger(data.schema) || data.schema < 1) return { ok: false, error: "That backup has no valid format number." };
  if (data.schema > FORMAT) return { ok: false, error: `That backup is from a newer version (format ${data.schema}); this page knows format ${FORMAT}.` };
  const rawDays = Array.isArray(data.days) ? data.days : [];
  const stamp = normalizeStamp(data.settings?.stamp ?? data.settings?.template ?? data.settings?.schema);
  const source = typeof data.source === "string" && Object.hasOwn(ORIGINS, data.source) ? data.source : undefined;
  // A day may leave out its stamp: it then uses the file's, or failing that the one in use now (so a Notion-shaped file can be just dates and values).
  const days = rawDays.map((d) => normalizeDay(d, stamp || currentStamp, source)).filter((d) => d !== null);
  return { ok: true, stamp, days: mergeDays([], /** @type {Day[]} */ (days)), dropped: rawDays.length - days.length, via: /** @type {"backup" | "card"} */ (data.kind === "card" ? "card" : "backup"), source };
}

/** The stamp-only file: the same envelope as a backup with `kind: "stamp"` and no days. @param {Stamp} stamp @param {number} now */
export const buildStampExport = (stamp, now) => ({ app: APP, schema: FORMAT, kind: "stamp", exportedAt: new Date(now).toISOString(), settings: { stamp } });

/** @param {number} now */
export const stampExportName = (now) => `${APP}-stamp-${new Date(now).toISOString().slice(0, 10)}.json`;

/**
 * Read a stamp from a stamp file, or from a full backup (its stamp only). Nothing is written.
 * @param {string} text @returns {{ ok: true, stamp: Stamp } | { ok: false, error: string }}
 */
export function parseStampImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!data || typeof data !== "object" || data.app !== APP) return { ok: false, error: `That is not a ${APP} file.` };
  if (!Number.isInteger(data.schema) || data.schema < 1) return { ok: false, error: "That file has no valid format number." };
  if (data.schema > FORMAT) return { ok: false, error: `That file is from a newer version (format ${data.schema}); this page knows format ${FORMAT}.` };
  const stamp = normalizeStamp(data.settings?.stamp ?? data.settings?.template ?? data.settings?.schema);
  if (!stamp) return { ok: false, error: "That file has no stamp in it." };
  return { ok: true, stamp };
}

/* ---------- exporting one card ---------- */

/** "6:12 PM" (or "6:12:24 PM") in the zone the moment was recorded in. @param {number} at @param {number} offset @param {boolean} [seconds] */
function clock(at, offset, seconds = false) {
  const d = new Date(at + offset * 60000);
  const h = d.getUTCHours();
  const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${h % 12 || 12}:${two(d.getUTCMinutes())}${seconds ? ":" + two(d.getUTCSeconds()) : ""} ${h >= 12 ? "PM" : "AM"}`;
}

/** "Friday, January 1, 2027". @param {string} key */
const longDate = (key) => new Date(key + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** @param {string} id @param {string} ext */
export const cardFileName = (id, ext) => `${APP}-card-${id}.${ext}`;

/** One card as a file the full import can read back: the backup envelope with `kind: "card"` and a single day. @param {Day} day @param {number} now */
export const buildCardExport = (day, now) => ({ app: APP, schema: FORMAT, kind: "card", exportedAt: new Date(now).toISOString(), days: [day] });

/** @param {Day} day @param {number} now */
export const cardJson = (day, now) => JSON.stringify(buildCardExport(day, now), null, 2) + "\n";

/**
 * What the user wrote on a card, for reading: no location, interaction counts or reference notes.
 * @param {Day} day
 * @param {"md" | "txt"} fmt
 */
function cardReadable(day, fmt) {
  const md = fmt === "md";
  const date = longDate(day.id);
  /** @type {string[]} */
  const blocks = [md ? `# ${date}` : `${date}\n${"=".repeat(date.length)}`];
  const none = md ? "_(nothing)_" : "  (nothing)";
  const bold = (/** @type {string} */ l) => (md ? `**${l}**` : `${l}:`);
  const quote = (/** @type {string} */ t) => t.split("\n").map((l) => (md ? `> ${l}` : `  ${l}`)).join("\n");
  for (const sec of day.stamp.sections) {
    const title = sec.title || "(untitled section)";
    blocks.push(md ? `## ${title}` : `${title}\n${"-".repeat([...title].length)}`);
    for (const item of sec.items) {
      const name = item.label || "(untitled)";
      const v = getValue(day, item);
      switch (item.type) {
        case "line": blocks.push(`${bold(name)} ${v.trim() || (md ? "_(nothing)_" : "(nothing)")}`); break;
        case "text": blocks.push(`${bold(name)}\n${v.trim() ? quote(v.trimEnd()) : none}`); break;
        case "checkbox": {
          const line = `${md ? "- " : ""}[${v ? "x" : " "}] ${name}`;
          if (/^(- )?\[[ x]\] /.test(blocks[blocks.length - 1])) blocks[blocks.length - 1] += "\n" + line; // keep a run of checkboxes as one list
          else blocks.push(line);
          break;
        }
        case "single": case "pick": blocks.push(`${bold(name)} ${v || (md ? "_(none)_" : "(none)")}`); break;
        case "multi": case "tags": blocks.push(`${bold(name)} ${v.length ? v.join(", ") : md ? "_(none)_" : "(none)"}`); break;
        case "entries":
          blocks.push(`${bold(name)}\n${v.length ? v.map((/** @type {Entry} */ e) => `${md ? "-" : "  -"} ${clock(e.at, e.offset)}${md ? " ·" : " "} ${e.text}`).join("\n") : none}`);
          break;
        case "dice":
          blocks.push(`${bold(`${name} (d${item.sides || DEFAULT_SIDES})`)}\n${v.length ? v.map((/** @type {{ at: number, offset: number, n: number }} */ r) => `${md ? "-" : "  -"} ${clock(r.at, r.offset, true)}${md ? " ·" : " "} ${r.n}`).join("\n") : none}`);
          break;
        case "image": blocks.push(`${bold(name)} ${v ? `photo, ${Math.round(imageBytes(v.data) / 1024)} KB, ${v.w} × ${v.h} (in the JSON export, not here)` : md ? "_(none)_" : "(none)"}`); break;
        case "counter":
          blocks.push(`${bold(`${name}: ${v.length}`)}${v.length ? "\n" + v.map((/** @type {{ at: number, offset: number }} */ r) => `${md ? "-" : "  -"} ${clock(r.at, r.offset, true)}`).join("\n") : ""}`);
          break;
        case "deal":
          blocks.push(`${bold(`${name} (52-card deck)`)}\n${v.length ? v.map((/** @type {{ at: number, offset: number, card: string }} */ r) => `${md ? "-" : "  -"} ${clock(r.at, r.offset, true)}${md ? " ·" : " "} ${cardFace(r.card)}`).join("\n") : none}`);
          break;
        default: break; // reference notes are not card data
      }
    }
  }
  const s = stats(day);
  blocks.push(`${md ? "---\n_" : ""}Richness ${s.richness} characters · ${s.edits} ${s.edits === 1 ? "edit" : "edits"} · Checksum ${cardChecksum(day)}${md ? "_" : ""}`);
  return blocks.join("\n\n") + "\n";
}

/** @param {Day} day */
export const cardMarkdown = (day) => cardReadable(day, "md");
/** @param {Day} day */
export const cardText = (day) => cardReadable(day, "txt");

/* ---------- finding things: search and one item over time (what Deckard does and does not do here is in adr/0001) ---------- */

/** Case and accents folded away, so a search ignores both. @param {string} t */
const fold = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The most cards a search lists. */
export const SEARCH_MAX = 200;

/** The text a card holds that a search looks in (the types in SEARCHABLE), each with its item's label. Choices, tags, reference notes, numbers, checkboxes and pictures are not searched. @param {Day} day @returns {{ label: string, text: string }[]} */
function textFields(day) {
  /** @type {{ label: string, text: string }[]} */
  const out = [];
  for (const item of allItems(day.stamp)) {
    const v = getValue(day, item);
    const label = item.label || "(untitled)";
    const read = /** @type {Record<string, (v: any) => string[]>} */ (SEARCHABLE)[item.type];
    if (read) for (const text of read(v)) if (text.trim()) out.push({ label, text });
  }
  return out;
}

/**
 * Cards that contain every word of the query (case and accents ignored), newest first, each with the fields that hold a word and where.
 * `parts` splits a field's text into pieces, the words found marked, trimmed to about a line around the first one.
 * @param {Day[]} days @param {string} query
 * @returns {{ day: Day, hits: { label: string, parts: { text: string, hit: boolean }[] }[], more: number }[]}
 */
export function searchCards(days, query) {
  // Words are matched one by one; a phrase in double quotes is matched as exactly that run of text (case and accents still ignored). A stray quote is ignored.
  const words = [...new Set([...fold(query).matchAll(/"([^"]*)"|(\S+)/g)].map((m) => (m[1] ?? m[2].replace(/"/g, "")).trim().replace(/\s+/g, " ")).filter(Boolean))];
  if (!words.length) return [];
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
  /** @type {ReturnType<typeof searchCards>} */
  const out = [];
  for (const day of [...days].sort((a, b) => (a.id < b.id ? 1 : -1))) {
    const fields = textFields(day).map((f) => ({ ...f, folded: fold(f.text) }));
    if (!words.every((w) => fields.some((f) => f.folded.includes(w)))) continue;
    const hits = fields.filter((f) => words.some((w) => f.folded.includes(w)));
    out.push({
      day,
      hits: hits.slice(0, 3).map((f) => {
        const text = f.text.replace(/\s*\n\s*/g, " ¶ ");
        const folded = f.folded.replace(/\s*\n\s*/g, " ¶ ");
        if (folded.length !== text.length) return { label: f.label, parts: [{ text: text.slice(0, 90), hit: false }] }; // the fold changed the length: show it unmarked
        re.lastIndex = 0;
        const first = re.exec(folded)?.index ?? 0;
        const start = Math.max(0, first - 30);
        const end = Math.min(text.length, start + 90);
        /** @type {{ text: string, hit: boolean }[]} */
        const parts = [];
        let at = start;
        re.lastIndex = start;
        for (let m = re.exec(folded); m && m.index < end; m = re.exec(folded)) {
          if (m[0] === "") { re.lastIndex++; continue; }
          if (m.index > at) parts.push({ text: text.slice(at, m.index), hit: false });
          const stop = Math.min(end, m.index + m[0].length);
          parts.push({ text: text.slice(m.index, stop), hit: true });
          at = stop;
        }
        if (at < end) parts.push({ text: text.slice(at, end), hit: false });
        if (start > 0) parts[0] = { ...parts[0], text: "…" + parts[0].text };
        if (end < text.length) parts[parts.length - 1] = { ...parts[parts.length - 1], text: parts[parts.length - 1].text + "…" };
        return { label: f.label, parts };
      }),
      more: Math.max(0, hits.length - 3),
    });
    if (out.length === SEARCH_MAX + 1) break; // one past the limit tells the page there are more
  }
  return out;
}

/** The type of an item as on the newest card that has it, or undefined. @param {Day[]} days @param {string} itemId */
export function itemType(days, itemId) {
  for (const day of [...days].sort((a, b) => (a.id < b.id ? 1 : -1))) { const i = allItems(day.stamp).find((x) => x.id === itemId); if (i) return i.type; }
  return undefined;
}
/**
 * Text split into plain pieces and web links (http or https only), so a page can show the links as links. Punctuation that ends a sentence, and a closing bracket the link did not open, stay outside the link.
 * @param {string} text @returns {{ text: string, url?: string }[]}
 */
export function linkParts(text) {
  /** @type {{ text: string, url?: string }[]} */
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let url = m[0];
    for (;;) {
      const last = url.at(-1) ?? "";
      const open = { ")": "(", "]": "[", "}": "{" }[last];
      if (/[.,;:!?'*_]/.test(last) || (open && url.split(last).length > url.split(open).length)) url = url.slice(0, -1); else break;
    }
    if (!/^https?:\/\/[^/?#\s]+/i.test(url)) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: url, url });
    at = m.index + url.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The items a card could be reviewed by: every item on any card (reference notes aside), once per id, named as on the newest card that has it, in stamp order (the newest card's items first, then any only older cards had). @param {Day[]} days @returns {{ id: string, label: string }[]} */
export function itemChoices(days) {
  /** @type {Map<string, string>} */
  const seen = new Map();
  for (const day of [...days].sort((a, b) => (a.id < b.id ? 1 : -1))) for (const i of allItems(day.stamp)) if (i.type !== "note" && !seen.has(i.id)) seen.set(i.id, i.label || "(untitled)");
  return [...seen].map(([id, label]) => ({ id, label }));
}

/** What one card holds in one item, as lines of text (an entry or roll each), or none when it is empty. @param {Day} day @param {Item} item @returns {string[]} */
function valueLines(day, item) {
  const v = getValue(day, item);
  if (!isFilled(item, v)) return [];
  switch (item.type) {
    case "checkbox": return ["Yes"];
    case "multi": case "tags": return [v.join(", ")];
    case "entries": return v.map((/** @type {Entry} */ e) => `${clock(e.at, e.offset)} ${e.text}`);
    case "dice": return [v.map((/** @type {{ n: number }} */ r) => r.n).join(", ")];
    case "deal": return [v.map((/** @type {{ card: string }} */ r) => cardFace(r.card)).join(" ")];
    case "counter": return [String(v.length)];
    case "image": return [`photo, ${Math.round(imageBytes(v.data) / 1024)} KB, ${v.w} × ${v.h}`];
    default: return [v.trim()];
  }
}

/**
 * What the review shows for one item on one day: its lines, for a multi entry item where each line's time ends (the clock text depends on the device's locale, so the page cannot guess), and for a picture item the picture itself.
 * @param {Day} day @param {Item} item
 * @returns {{ lines: string[], times?: string[], shifts?: string[], img?: { data: string, w: number, h: number } }}
 */
function valueParts(day, item) {
  const lines = valueLines(day, item);
  const times = item.type === "entries" && lines.length ? getValue(day, item).map((/** @type {Entry} */ e) => clock(e.at, e.offset)) : undefined;
  const shifts = times && getValue(day, item).map((/** @type {Entry} */ e) => shiftMark(dayShift(day.id, e.at, e.offset)));
  const img = item.type === "image" && lines.length ? getValue(day, item) : undefined;
  return { lines, ...(times && { times, shifts }), ...(img && { img }) };
}

/**
 * Every day from the first card that has the item through today, newest first. A day with something in the item has its lines; a missed day has none
 * (`card` says whether a card exists for it). Each card's own stamp decides whether the item was on it.
 * `times` is there for a multi entry item: the time of day that starts each line. `img` is there for a picture item: the stored picture.
 * @param {Day[]} days @param {string} itemId @param {string} today
 * @returns {{ date: string, lines: string[], card: boolean, times?: string[], img?: { data: string, w: number, h: number } }[]}
 */
export function itemHistory(days, itemId, today) {
  const byId = new Map(days.map((d) => [d.id, d]));
  const first = days.filter((d) => allItems(d.stamp).some((i) => i.id === itemId)).map((d) => d.id).sort()[0];
  /** @type {{ date: string, lines: string[], card: boolean, times?: string[], img?: { data: string, w: number, h: number } }[]} */
  const out = [];
  if (!first) return out;
  const last = days.reduce((m, d) => (d.id > m ? d.id : m), today);
  for (let key = last; key >= first; key = addDays(key, -1)) {
    const day = byId.get(key);
    const item = day && allItems(day.stamp).find((i) => i.id === itemId);
    out.push({ date: key, card: !!day, ...(day && item ? valueParts(day, item) : { lines: [] }) });
  }
  return out;
}

/** Sections (the groups of items on a stamp) a card could be reviewed by, once per id, titled as on the newest card that has them, in that stamp's order, then any only older cards had. The ids start with SECTION_PREFIX so they cannot be mistaken for an item's. @param {Day[]} days @returns {{ id: string, label: string }[]} */
export function sectionChoices(days) {
  /** @type {Map<string, string>} */
  const seen = new Map();
  for (const day of [...days].sort((a, b) => (a.id < b.id ? 1 : -1))) for (const sec of day.stamp.sections) if (!seen.has(sec.id) && sec.items.some((i) => i.type !== "note")) seen.set(sec.id, sec.title || "(untitled)");
  return [...seen].map(([id, label]) => ({ id: SECTION_PREFIX + id, label }));
}
export const SECTION_PREFIX = "section:";
export const isSectionKey = (/** @type {string} */ k) => k.startsWith(SECTION_PREFIX);

/**
 * A section across all cards: every day from the first card that has it through today, newest first. A day lists the section's items that have a value (reference notes aside),
 * each with its label, type and what itemHistory gives; a day where none has a value is a missed day with no items.
 * @param {Day[]} days @param {string} key a SECTION_PREFIX id @param {string} today
 * @returns {{ date: string, card: boolean, items: { label: string, type: string, lines: string[], times?: string[], img?: { data: string, w: number, h: number } }[] }[]}
 */
export function sectionHistory(days, key, today) {
  const id = key.slice(SECTION_PREFIX.length);
  const byId = new Map(days.map((d) => [d.id, d]));
  const first = days.filter((d) => d.stamp.sections.some((sec) => sec.id === id)).map((d) => d.id).sort()[0];
  /** @type {ReturnType<typeof sectionHistory>} */
  const out = [];
  if (!first) return out;
  const last = days.reduce((m, d) => (d.id > m ? d.id : m), today);
  for (let date = last; date >= first; date = addDays(date, -1)) {
    const day = byId.get(date);
    const sec = day?.stamp.sections.find((x) => x.id === id);
    const items = day && sec ? sec.items.filter((i) => i.type !== "note").map((i) => ({ label: i.label || "(untitled)", type: i.type, ...valueParts(day, i) })).filter((x) => x.lines.length) : [];
    out.push({ date, card: !!day, items });
  }
  return out;
}

/** The item's days as Markdown, newest first. @param {string} label @param {{ date: string, lines: string[] }[]} rows */
export function itemMarkdown(label, rows) {
  const quote = (/** @type {string} */ t) => t.split("\n").map((l) => `> ${l}`).join("\n");
  const body = rows.map((r) => `## ${longDate(r.date)}\n\n${!r.lines.length ? "_Not entered_" : r.lines.length === 1 ? (r.lines[0].includes("\n") ? quote(r.lines[0]) : r.lines[0]) : r.lines.map((l) => `- ${l}`).join("\n")}`);
  return [`# ${label}`, ...body].join("\n\n") + "\n";
}

/** @param {string} label @param {ReturnType<typeof sectionHistory>} rows */
export function sectionMarkdown(label, rows) {
  const quote = (/** @type {string} */ t) => t.split("\n").map((l) => `> ${l}`).join("\n");
  const body = (/** @type {string[]} */ lines) => (lines.length === 1 ? (lines[0].includes("\n") ? quote(lines[0]) : lines[0]) : lines.map((l) => `- ${l}`).join("\n"));
  const day = (/** @type {ReturnType<typeof sectionHistory>[number]} */ r) => `## ${longDate(r.date)}\n\n` + (r.items.length ? r.items.map((x) => (x.type === "checkbox" ? `- [x] ${x.label}` : `### ${x.label}\n\n${body(x.lines)}`)).join("\n\n") : "_Not entered_");
  return [`# ${label}`, ...rows.map(day)].join("\n\n") + "\n";
}
/** One row per item per day; a missed day is one row with an empty item and value. @param {ReturnType<typeof sectionHistory>} rows */
export function sectionCsv(rows) {
  const cell = (/** @type {string} */ t) => `"${t.replace(/"/g, '""')}"`;
  return ["date,item,value", ...rows.flatMap((r) => (r.items.length ? r.items.map((x) => `${r.date},${cell(x.label)},${cell(x.lines.join("\n"))}`) : [`${r.date},"",""`]))].join("\r\n") + "\r\n";
}
/** @param {string} label @param {ReturnType<typeof sectionHistory>} rows */
export const sectionJson = (label, rows) => JSON.stringify({ section: label, days: rows.map((r) => ({ date: r.date, items: r.items.map((x) => ({ item: x.label, lines: x.lines })) })) }, null, 2) + "\n";

/** The item's days as CSV (date, item, value), newest first; a day's lines share one cell. @param {string} label @param {{ date: string, lines: string[] }[]} rows */
export function itemCsv(label, rows) {
  const cell = (/** @type {string} */ t) => `"${t.replace(/"/g, '""')}"`;
  return ["date,item,value", ...rows.map((r) => `${r.date},${cell(label)},${cell(r.lines.join("\n"))}`)].join("\r\n") + "\r\n";
}

/** One item's days as JSON: the item's name and every day newest first with its lines (empty for a missed day). @param {string} label @param {{ date: string, lines: string[] }[]} rows */
export const itemJson = (label, rows) => JSON.stringify({ item: label, days: rows.map((r) => ({ date: r.date, lines: r.lines })) }, null, 2) + "\n";
/** @param {string} label @param {string} ext @param {number} now */
export const itemFileName = (label, ext, now, kind = "item") => `${APP}-${kind}-${fold(label).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item"}-${new Date(now).toISOString().slice(0, 10)}.${ext}`;

/** Should the weekly backup banner show? @param {{ hasData: boolean, lastBackupAt: number | null, remindAfter: number | null, now: number }} s */
export function backupDue({ hasData, lastBackupAt, remindAfter, now }) {
  if (!hasData) return false;
  if (remindAfter && now < remindAfter) return false;
  return !lastBackupAt || now - lastBackupAt > BACKUP_EVERY_MS;
}

/** "never", "today", "3 days ago". @param {number | null} last @param {number} now */
export function ago(last, now) {
  if (!last) return "never";
  const d = Math.floor((now - last) / DAY_MS);
  return d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;
}
