// Read views for one day card: the same data as the Day tab's edit mode, laid out to be read. Nothing here edits a card or stores anything.
// `renderView(mode, day, h)` returns the page for a mode; `h` is the app's element builder. Two layouts: the timeline and the card.
import { INTERACTIONS, cardChecksum, dayShift, shiftMark, completion, ORIGINS, getValue, inputSummary, isFilled, stats } from "./logic.js";
import { cardFace, isRed } from "./deck.js";
import { dateFacts, deviceText, locText, zoneText } from "./sky.js";

/** The modes across the top of the day: edit, the card, and the timeline. */
export const MODES = [["edit", "Edit"], ["card", "Card"], ["timeline", "Timeline"]];

const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
/** @param {number} n @param {string} w */
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const FACES = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

/** "7:01 AM" for a moment shown at a UTC offset in minutes. @param {number} at @param {number} offset */
const clock = (at, offset) => {
  const d = new Date(at + offset * 60000);
  const hr = d.getUTCHours();
  return `${hr % 12 || 12}:${two(d.getUTCMinutes())} ${hr >= 12 ? "PM" : "AM"}`;
};
/** The small "+1" after a time that falls on another day than its card: a note typed at 5:26 AM on yesterday's card. Nothing on the card's own day. @param {any} h @param {string} id @param {number} at @param {number} offset */
export const shiftTag = (h, id, at, offset) => {
  const n = dayShift(id, at, offset);
  return n ? h("sup", { class: "shift", title: `${Math.abs(n) === 1 ? "1 day" : Math.abs(n) + " days"} ${n > 0 ? "after" : "before"} this card's day`, "aria-label": `${Math.abs(n)} ${Math.abs(n) === 1 ? "day" : "days"} ${n > 0 ? "after" : "before"} this card` }, shiftMark(n)) : null;
};
/** Minutes after local midnight for a moment at an offset. @param {number} at @param {number} offset */
const minutesOf = (at, offset) => (((at + offset * 60000) % 86400000) + 86400000) % 86400000 / 60000;
/** @param {string} key */
const longDate = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }); };
/** "1h 05m" or "4m". @param {number} ms */
const span = (ms) => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${two(m % 60)}m` : `${m}m`; };

/**
 * One item of the card as the views need it.
 * @typedef {{ item: import("./logic.js").Item, label: string, filled: boolean, kind: "check" | "chips" | "list" | "rolls" | "cards" | "count" | "prose" | "line" | "image", text?: string, img?: any, on?: boolean, list?: any[] }} Part
 */

/** @param {import("./logic.js").Day} day @param {import("./logic.js").Item} item @returns {Part} */
function part(day, item) {
  const v = getValue(day, item);
  const base = { item, label: item.label || "(untitled)", filled: isFilled(item, v) };
  switch (item.type) {
    case "checkbox": return { ...base, kind: "check", on: v === true };
    case "multi": case "tags": return { ...base, kind: "chips", list: v };
    case "entries": return { ...base, kind: "list", list: v };
    case "dice": return { ...base, kind: "rolls", list: v };
    case "deal": return { ...base, kind: "cards", list: v };
    case "counter": return { ...base, kind: "count", list: v };
    case "image": return { ...base, kind: "image", text: "photo", img: v };
    case "text": return { ...base, kind: "prose", text: String(v).trim() };
    default: return { ...base, kind: "line", text: String(v).trim() }; // line, single, pick
  }
}

/** The card's sections with their parts (reference notes are not card data). @param {import("./logic.js").Day} day */
const read = (day) => day.stamp.sections.map((s) => ({ id: s.id, title: s.title, parts: s.items.filter((i) => i.type !== "note").map((i) => part(day, i)) }));
/** @typedef {ReturnType<typeof read>} Read */

/** A part as plain text. @param {Part} m */
function plain(m) {
  switch (m.kind) {
    case "check": return m.on ? "Yes" : "No";
    case "chips": return /** @type {string[]} */ (m.list).join(", ");
    case "list": return /** @type {any[]} */ (m.list).map((e) => e.text).join(" · ");
    case "rolls": return /** @type {any[]} */ (m.list).map((r) => ((m.item.sides || 6) === 6 ? FACES[r.n - 1] : r.n)).join(" ");
    case "cards": return /** @type {any[]} */ (m.list).map((r) => cardFace(r.card)).join(" ");
    case "count": return String(m.list?.length ?? 0);
    default: return m.text ?? "";
  }
}

/** What an edit left in an item, as a line of text for the timeline. @param {Part} m @param {any} v */
function editText(m, v) {
  if (m.kind === "image") return v ? `photo, ${v.bytes ? Math.round(v.bytes / 1024) : 0} KB` : "photo removed";
  if (m.kind === "check") return v === true ? "Yes" : "No";
  const t = Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v.trim() : "";
  return t;
}

/** Nothing there: no value, blank text, an unticked box, no choices. @param {any} v */
const empty = (v) => v == null || v === false || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length);
/** Is every character of `a` in `b`, in order? That is a pure addition of text: nothing already there was taken out. @param {string} a @param {string} b */
const keepsAll = (a, b) => { let k = 0; for (const c of b) if (k < a.length && c === a[k]) k++; return k === a.length; };
/** How many characters must be put in, and taken out, to turn `a` into `b`: the common start and end are kept, and of the rest, the longest run of characters in common. @param {string} a @param {string} b */
export function diffChars(a, b) {
  const x = [...a], y = [...b];
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const m = x.slice(s, x.length - e), n = y.slice(s, y.length - e);
  if (!m.length || !n.length || m.length * n.length > 4e6) return { add: n.length, del: m.length }; // nothing in common to find, or too long to be worth it: count it all
  let prev = new Uint32Array(n.length + 1), cur = new Uint32Array(n.length + 1);
  for (let i = 1; i <= m.length; i++) {
    for (let j = 1; j <= n.length; j++) cur[j] = m[i - 1] === n[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    [prev, cur] = [cur, prev];
  }
  const same = prev[n.length];
  return { add: n.length - same, del: m.length - same };
}

/**
 * How much an edit put in and took out: characters for text, and for anything else the number of things, such as a choice, a box or a picture.
 * @param {any} prev @param {any} value @returns {{ add: number, del: number }}
 */
export function countChange(prev, value) {
  if (typeof prev === "string" || typeof value === "string") return diffChars(typeof prev === "string" ? prev : "", typeof value === "string" ? value : "");
  if (Array.isArray(prev) || Array.isArray(value)) {
    const a = Array.isArray(prev) ? prev : [], b = Array.isArray(value) ? value : [];
    return { add: b.filter((v) => !a.includes(v)).length, del: a.filter((v) => !b.includes(v)).length };
  }
  if (typeof prev === "boolean" || typeof value === "boolean") return { add: value === true ? 1 : 0, del: prev === true ? 1 : 0 };
  return { add: empty(value) ? 0 : 1, del: empty(prev) ? 0 : 1 };
}

/**
 * What an edit did to a value: it made it ("created"), only put more in ("added": text with nothing taken out, or choices only added),
 * changed it ("updated"), or left nothing ("deleted"). @param {any} prev @param {any} value
 */
export function changeOf(prev, value) {
  if (empty(value)) return "deleted";
  if (empty(prev)) return "created";
  if (typeof prev === "string" && typeof value === "string") return keepsAll(prev, value) ? "added" : "updated";
  if (Array.isArray(prev) && Array.isArray(value)) return prev.every((x) => value.includes(x)) ? "added" : "updated";
  return "updated";
}

/**
 * Everything with a time, oldest first, each saying what happened ("created", "added", "updated" or "deleted"): a multi entry item's adds, edits and removals
 * at the time they were made, every edit of any other item with what it left there (so a note written at 6, corrected at 10 and added to at 2:30 is three events),
 * and each roll, deal and count. A card with no edits on record (an imported one) has one event per filled item. Plus sunrise and sunset, which are not changes.
 * @param {import("./logic.js").Day} day @param {Read} rd
 */
function events(day, rd) {
  /** @type {{ at: number, offset: number, label: string, kind: string, text: string, card?: string, img?: any, change?: string, stat?: { add: number, del: number } }[]} */
  const out = [];
  /** @type {Map<string, import("./logic.js").Edit[]>} */
  const byItem = new Map();
  for (const e of day.log) byItem.set(e.item, [...(byItem.get(e.item) ?? []), e]);
  for (const sec of rd) for (const m of sec.parts) {
    const edits = byItem.get(m.item.id) ?? [];
    if (m.kind === "list" && edits.length) {
      // A multi entry item: the entry as it was added, edited or removed, at the time that happened.
      for (const e of edits) {
        const entry = /** @type {any} */ (e.kind === "remove" ? e.prev : e.value);
        if (entry?.text != null) out.push({ at: e.at, offset: e.offset, label: m.label, kind: m.kind, text: entry.text, change: e.kind === "add" ? "added" : e.kind === "update" ? "updated" : "deleted", stat: countChange(e.kind === "update" ? /** @type {any} */ (e.prev)?.text : e.kind === "remove" ? entry.text : "", e.kind === "remove" ? "" : entry.text) });
      }
    } else if (m.kind === "list" || m.kind === "rolls" || m.kind === "cards" || m.kind === "count") {
      if (!m.filled) continue;
      for (const e of /** @type {any[]} */ (m.list)) out.push({ at: e.at, offset: e.offset, label: m.label, kind: m.kind, text: m.kind === "list" ? e.text : m.kind === "rolls" ? `rolled ${e.n}` : m.kind === "cards" ? cardFace(e.card) : "counted one", card: e.card, change: "added", stat: { add: 1, del: 0 } });
    } else {
      const sets = edits.filter((e) => e.kind === "set");
      if (sets.length) {
        // Every edit, at its own time. The picture itself is only on hand for the one on the card now, the last.
        sets.forEach((e, k) => out.push({ at: e.at, offset: e.offset, label: m.label, kind: m.kind, change: changeOf(e.prev, e.value), stat: countChange(e.prev, e.value), text: m.img && k === sets.length - 1 ? plain(m) : editText(m, e.value), ...(m.img && k === sets.length - 1 ? { img: m.img } : {}) }));
      } else if (m.filled) {
        const e = m.img; // a picture knows when it was added
        out.push({ at: e?.at ?? day.createdAt, offset: e?.offset ?? day.offset, label: m.label, kind: m.kind, text: plain(m), ...(m.img ? { img: m.img } : {}) });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** @param {import("./logic.js").Day} day */
const factsOf = (day) => dateFacts(day.id, day.loc, day.meta.place);
/** The offset to show a card's times in. @param {import("./logic.js").Day} day */
/** "UTC-5" or "UTC+5:30" for an offset in minutes. @param {number} m */
const utc = (m) => `UTC${m < 0 ? "-" : "+"}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? ":" + two(Math.abs(m) % 60) : ""}`;
const offsetOf = (day) => day.meta.place?.offset ?? day.log[0]?.offset ?? day.offset;

/** A stored image as a small picture, its size known so the layout does not move: `pic-s` sits in a line (the timeline), `pic-f` floats right of the text (the card). @param {any} h @param {any} v @param {string} alt @param {string} [size] */
const pic = (h, v, alt, size = "pic-s") => h("img", { class: `pic ${size}`, src: v.data, width: v.w, height: v.h, alt });
/** A card face as a small colored mark. @param {any} h @param {string} c */
const face = (h, c) => h("b", { class: isRed(c) ? "red" : "" }, cardFace(c));
/** A part's value as elements. @param {any} h @param {Part} m */
function value(h, m) {
  switch (m.kind) {
    case "cards": return /** @type {any[]} */ (m.list).map((r) => [face(h, r.card), " "]);
    case "chips": return /** @type {string[]} */ (m.list).map((c) => h("span", { class: "chip" }, c));
    default: return plain(m);
  }
}
/* ---------- timeline: the day in the order it happened ---------- */

/** What an edit did, as in git: +N characters put in in green, -N taken out in red (both for a change). The word and the numbers are in the tooltip and the label. @param {any} h @param {string} change @param {{ add: number, del: number } | undefined} stat */
const chip = (h, change, stat) => {
  const { add, del } = stat ?? { add: 0, del: 0 };
  const said = `${change}${add ? `, ${add} in` : ""}${del ? `, ${del} out` : ""}`;
  return h("span", { class: "chg", title: said, "aria-label": said }, add > 0 && h("b", { class: "plus" }, `+${add}`), add > 0 && del > 0 && " ", del > 0 && h("b", { class: "minus" }, `-${del}`), !add && !del && "~");
};

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function timeline(h, day, rd) {
  const off = offsetOf(day);
  const list = events(day, rd);
  const sun = factsOf(day).sun;
  if (sun && !("polar" in sun)) for (const [at, text, kind] of /** @type {[number, string, string][]} */ ([[sun.rise, "Sunrise", "sun"], [sun.set, "Sunset", "sun"]])) list.push({ at, offset: off, label: "☀️", kind, text });
  list.sort((a, b) => a.at - b.at);
  /** @type {{ hour: number, items: typeof list }[]} */
  const groups = [];
  for (const e of list) {
    const hour = Math.floor(minutesOf(e.at, e.offset) / 60);
    const g = groups.at(-1);
    if (g && g.hour === hour) g.items.push(e); else groups.push({ hour, items: [e] });
  }
  return h("ol", { class: "view v-timeline" }, groups.map((g) => h("li", { class: "tl-hour" },
    h("span", { class: "tl-h" }, `${g.hour % 12 || 12} ${g.hour >= 12 ? "PM" : "AM"}`),
    h("ul", {}, g.items.map((e) => h("li", { class: "tl-ev k-" + e.kind }, h("time", {}, clock(e.at, e.offset), shiftTag(h, day.id, e.at, e.offset)), " ", h("b", {}, e.label), " ", e.change && [chip(h, e.change, e.stat), " "], e.card ? face(h, e.card) : e.text, e.img && [" ", pic(h, e.img, e.label)]))))));
}

/* ---------- card: the whole day as one dense, themed card ---------- */

const MOONS = /** @type {Record<string, string>} */ ({ "new moon": "🌑", "waxing crescent": "🌒", "first quarter": "🌓", "waxing gibbous": "🌔", "full moon": "🌕", "waning gibbous": "🌖", "last quarter": "🌗", "waning crescent": "🌘" });

/**
 * Everything on the day in one card, packed tight: a header with the date, the sky and the numbers; then each section as one run-in
 * paragraph (its title, then its items one after another, each with its label), so nothing takes a line to itself and nothing is cut
 * short; the items left blank in one line; and the card's own details at the foot. Colors come from the page's theme, so it follows
 * light and dark mode.
 * @param {any} h @param {import("./logic.js").Day} day @param {Read} rd
 */
function card(h, day, rd) {
  const f = factsOf(day);
  const off = offsetOf(day);
  const s = stats(day);
  const all = rd.flatMap((x) => x.parts);
  const filled = all.filter((m) => m.filled);
  const sun = f.sun ? ("polar" in f.sun ? (f.sun.polar === "day" ? "the sun does not set" : "the sun does not rise") : `☀ ${clock(f.sun.rise, off)} – ${clock(f.sun.set, off)}`) : "";
  const place = day.meta.place;
  const sky = [`week ${f.week}`, `day ${f.day}/${f.daysInYear}`, f.season, `${MOONS[f.moon.name] ?? "🌙"} ${f.moon.name} ${f.moon.lit}%`, place ? zoneText(place) : "", sun].filter(Boolean).join(" · ");
  const req = completion(day);
  const nums = [`${plural(s.edits, "edit")}`, `${s.richness.toLocaleString()} characters`, `${filled.length}/${all.length} filled`, req.total ? `${req.done}/${req.total} required${req.missing.length ? "" : " ✓"}` : "", day.meta.timeMs ? `${span(day.meta.timeMs)} on card` : ""].filter(Boolean).join(" · ");
  /** One item: its label, then what is in it. @param {Part} m */
  const cell = (m) => h("span", { class: "c" }, h("i", {}, m.label), " ",
    m.kind === "check" ? "✓"
      : m.kind === "list" ? /** @type {any[]} */ (m.list).map((e) => h("span", { class: "e" }, h("time", {}, clock(e.at, e.offset ?? off), shiftTag(h, day.id, e.at, e.offset ?? off)), " ", e.text))
        : m.kind === "image" ? "photo"
          : m.kind === "prose" ? (m.text ?? "").replace(/\n+/g, " ¶ ")
          : m.kind === "cards" ? value(h, m) : m.kind === "chips" ? plain(m) : plain(m));
  const blank = all.filter((m) => !m.filled);
  const bars = (day.uuid.replace(/-/g, "").match(/.{1,2}/g) ?? []).map((x) => 1 + (parseInt(x, 16) % 3));
  const when = (/** @type {number} */ at) => new Date(at + day.offset * 60000).toLocaleString([], { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const created = when(day.createdAt);
  const activity = Object.entries(INTERACTIONS).filter(([k]) => day.meta.interactions[k]).map(([k, name]) => `${day.meta.interactions[k].toLocaleString()} ${name}`);
  const ty = day.meta.typing;
  const inputs = inputSummary(day.meta.inputTypes);
  return h("article", { class: "view v-card" },
    h("header", { class: "cd-h" }, day.emoji && h("span", { class: "cd-emo" }, day.emoji), h("h2", {}, longDate(day.id)), h("div", {}, sky), h("div", {}, nums)),
    h("div", { class: "cd-b" },
      rd.map((sec) => { const parts = sec.parts.filter((m) => m.filled); return parts.length ? h("p", { class: "cs" }, parts.filter((m) => m.kind === "image").map((m) => pic(h, m.img, m.label, "pic-f")), sec.title && h("b", { class: "st" }, sec.title), parts.map(cell)) : null; }),
      blank.length ? h("p", { class: "cs blank" }, h("b", { class: "st" }, "Blank"), blank.map((m) => m.label).join(" · ")) : null),
    h("footer", { class: "cd-f" }, h("span", { class: "cd-bars", "aria-hidden": "true" }, bars.map((w) => h("i", { style: `width:${w}px` }))),
      h("i", {}, "Card"), ` ${day.meta.origin ? ORIGINS[day.meta.origin] : "not edited yet"} · created ${created}`,
      day.log.length ? ` · last edited ${when(day.updatedAt)} · ${plural(day.log.length, "edit event")}` : null,
      ` · viewed ${plural(day.meta.views, "time")}${day.meta.lastViewedAt ? `, last ${when(day.meta.lastViewedAt)}` : ""}`,
      day.meta.imports?.length ? [" · ", h("i", {}, "Imports"), " ", day.meta.imports.map((l) => `${when(l.at)} (${l.via} file${l.source ? `, ${ORIGINS[l.source]}` : ""})`).join(" → ")] : null,
      day.meta.device ? [" · ", h("i", {}, "Device"), ` ${deviceText(day.meta.device)}`] : null,
      day.loc ? [" · ", h("i", {}, "First edit at"), ` ${locText(day.loc)}`] : null,
      day.meta.checkpoints?.length ? ` · ${plural(day.meta.checkpoints.length, "checkpoint")}` : null,
      activity.length ? [" · ", h("i", {}, "Activity"), ` ${activity.join(", ")}`] : null,
      day.meta.scrollPx || ty ? [" · ", h("i", {}, "Attention"), " ", [day.meta.scrollPx && `scrolled ${day.meta.scrollPx.toLocaleString()} px`, ty && `typed ${ty.added.toLocaleString()}, deleted ${ty.deleted.toLocaleString()}${ty.ms >= 1000 ? ` in ${span(ty.ms)}` : ""}`].filter(Boolean).join(", ")] : null,
      inputs.length ? [" · ", h("i", {}, "Input"), ` ${inputs.join(", ")}`] : null,
      [" · ", h("i", {}, "UTC offset"), ` ${utc(day.offset)}`],
      day.meta.format ? [" · ", h("i", {}, "Made in format"), ` ${day.meta.format}`] : null,
      " · ", h("i", {}, "Stamp"), ` ${day.meta.stampId ?? ""} · `, h("i", {}, "Checksum"), ` ${cardChecksum(day)} · `, h("i", {}, "Id"), ` ${day.uuid}`));
}

const VIEWS = /** @type {Record<string, (h: any, day: import("./logic.js").Day, rd: Read) => any>} */ ({ timeline, card });

/**
 * The card in a read mode, or null for edit (and anything unknown). A day with nothing on it says so, except in the outline, which
 * shows what could be filled in.
 * @param {string} mode @param {import("./logic.js").Day} day @param {any} h
 */
export function renderView(mode, day, h) {
  const fn = VIEWS[mode];
  if (!fn) return null;
  const rd = read(day);
  // The timeline also has something to say about a card whose values were all cleared again: the edits that did it.
  const any = rd.some((s) => s.parts.some((m) => m.filled)) || (mode === "timeline" && day.log.length > 0);
  return any || mode === "outline" ? fn(h, day, rd) : h("p", { class: "muted" }, "Nothing recorded on this day yet. Switch to Edit to start.");
}
