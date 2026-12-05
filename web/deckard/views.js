// Read views for one day card: the same data as the Day tab's edit mode, laid out to be read. Nothing here edits a card or stores anything.
// `renderView(mode, day, h)` returns the page for a mode; `h` is the app's element builder. Nine layouts to try, so each stays small.
import { getValue, isFilled, stampHue, stats } from "./logic.js";
import { cardFace, isRed } from "./deck.js";
import { dateFacts, describeFacts } from "./sky.js";

/** The modes across the top of the day: edit first, then nine ways to read. */
export const MODES = [["edit", "Edit"], ["journal", "Journal"], ["timeline", "Timeline"], ["glance", "Glance"], ["postcard", "Postcard"], ["outline", "Outline"], ["receipt", "Receipt"], ["arc", "Sun arc"], ["magazine", "Magazine"], ["notes", "Notes"]];

const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
const FACES = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
const MOONS = /** @type {Record<string, string>} */ ({ "new moon": "🌑", "waxing crescent": "🌒", "first quarter": "🌓", "waxing gibbous": "🌔", "full moon": "🌕", "waning gibbous": "🌖", "last quarter": "🌗", "waning crescent": "🌘" });

/** "7:01 AM" for a moment shown at a UTC offset in minutes. @param {number} at @param {number} offset */
const clock = (at, offset) => {
  const d = new Date(at + offset * 60000);
  const hr = d.getUTCHours();
  return `${hr % 12 || 12}:${two(d.getUTCMinutes())} ${hr >= 12 ? "PM" : "AM"}`;
};
/** Minutes after local midnight for a moment at an offset. @param {number} at @param {number} offset */
const minutesOf = (at, offset) => (((at + offset * 60000) % 86400000) + 86400000) % 86400000 / 60000;
/** @param {string} key */
const longDate = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }); };
/** "1h 05m" or "4m". @param {number} ms */
const span = (ms) => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${two(m % 60)}m` : `${m}m`; };

/**
 * One item of the card as the views need it.
 * @typedef {{ item: import("./logic.js").Item, label: string, filled: boolean, kind: "check" | "chips" | "list" | "rolls" | "cards" | "count" | "prose" | "line", text?: string, on?: boolean, list?: any[] }} Part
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

/** Everything with a time, oldest first: list entries each at their own time, other items at the time they were last set, plus sunrise and sunset. @param {import("./logic.js").Day} day @param {Read} rd */
function events(day, rd) {
  /** @type {{ at: number, offset: number, label: string, kind: string, text: string, card?: string }[]} */
  const out = [];
  const lastSet = new Map();
  for (const e of day.log) if (e.kind === "set") lastSet.set(e.item, e);
  for (const sec of rd) for (const m of sec.parts) {
    if (!m.filled) continue;
    if (m.kind === "list" || m.kind === "rolls" || m.kind === "cards" || m.kind === "count") {
      for (const e of /** @type {any[]} */ (m.list)) out.push({ at: e.at, offset: e.offset, label: m.label, kind: m.kind, text: m.kind === "list" ? e.text : m.kind === "rolls" ? `rolled ${e.n}` : m.kind === "cards" ? cardFace(e.card) : "counted one", card: e.card });
    } else {
      const e = lastSet.get(m.item.id);
      out.push({ at: e?.at ?? day.createdAt, offset: e?.offset ?? day.offset, label: m.label, kind: m.kind, text: plain(m) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** @param {import("./logic.js").Day} day */
const factsOf = (day) => dateFacts(day.id, day.loc, day.meta.place);
/** The offset to show a card's times in. @param {import("./logic.js").Day} day */
const offsetOf = (day) => day.meta.place?.offset ?? day.log[0]?.offset ?? day.offset;
/** @param {import("./logic.js").Day} day */
const moonOf = (day) => MOONS[factsOf(day).moon.name] ?? "🌙";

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
/** The list entries of a part, each with its time. @param {any} h @param {Part} m @param {number} offset */
const entriesOf = (h, m, offset) => h("ul", { class: "ents" }, /** @type {any[]} */ (m.list).map((e) => h("li", {}, h("time", {}, clock(e.at, e.offset ?? offset)), " ", e.text)));

/** A short place name from the card's time zone: "America/Los_Angeles" is "Los Angeles". @param {import("./logic.js").Day} day */
const placeName = (day) => day.meta.place?.zone?.split("/").pop()?.replace(/_/g, " ") ?? "";

/* ---------- 1. journal: the day as a page of prose ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function journal(h, day, rd) {
  let drop = true; // the first paragraph of prose gets a drop cap
  const para = (/** @type {string} */ t) => { const p = h("p", { class: drop ? "drop" : "" }, t); drop = false; return p; };
  return h("article", { class: "view v-journal" },
    h("h2", {}, longDate(day.id)),
    h("p", { class: "lede" }, describeFacts(factsOf(day), offsetOf(day))),
    rd.map((sec) => {
      const parts = sec.parts.filter((m) => m.filled);
      if (!parts.length) return null;
      return h("section", {}, sec.title && h("h3", {}, sec.title), parts.map((m) => {
        if (m.kind === "prose") return h("div", {}, h("h4", {}, m.label), (m.text ?? "").split(/\n+/).filter(Boolean).map(para));
        if (m.kind === "list") return h("div", {}, h("h4", {}, m.label), /** @type {any[]} */ (m.list).map((e) => h("p", {}, h("span", { class: "t" }, clock(e.at, e.offset)), " ", e.text)));
        return h("p", { class: "jline" }, h("em", {}, m.kind === "check" ? "✓ " + m.label : m.label + " "), m.kind === "check" ? "" : value(h, m));
      }));
    }));
}

/* ---------- 2. timeline: the day in the order it happened ---------- */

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
    h("ul", {}, g.items.map((e) => h("li", { class: "tl-ev k-" + e.kind }, h("time", {}, clock(e.at, e.offset)), " ", h("b", {}, e.label), " ", e.card ? face(h, e.card) : e.text))))));
}

/* ---------- 3. glance: numbers and chips ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function glance(h, day, rd) {
  const all = rd.flatMap((s) => s.parts);
  const filled = all.filter((m) => m.filled);
  const s = stats(day);
  const tile = (/** @type {string} */ n, /** @type {string} */ l) => h("div", { class: "tile" }, h("b", {}, n), h("span", {}, l));
  const facts = factsOf(day);
  return h("div", { class: "view v-glance" },
    h("div", { class: "tiles" }, tile(s.richness.toLocaleString(), "characters"), tile(String(s.edits), "edits"), tile(`${filled.length}/${all.length}`, "items filled"), tile(day.meta.timeMs ? span(day.meta.timeMs) : "–", "on the card")),
    h("p", { class: "moonline" }, `${moonOf(day)} ${facts.moon.name}, ${facts.moon.lit}% lit · ${facts.season}`),
    h("div", { class: "pairs" }, filled.filter((m) => m.kind === "line" || m.kind === "check" || m.kind === "chips").map((m) => h("span", { class: "pair" }, h("small", {}, m.label), " ", m.kind === "check" ? "✓" : value(h, m)))),
    h("div", { class: "fidgets" }, filled.filter((m) => m.kind === "rolls" || m.kind === "cards" || m.kind === "count").map((m) => h("div", { class: "fid" }, h("small", {}, m.label), m.kind === "count" ? h("b", { class: "big" }, plain(m)) : h("span", { class: "big" }, value(h, m))))),
    h("p", { class: "muted" }, filled.filter((m) => m.kind === "list" || m.kind === "prose").map((m) => m.kind === "list" ? `${m.list?.length} ${m.label.replace(/^\W+/u, "")}` : `${m.label} (${(m.text ?? "").length} chars)`).join(" · ")));
}

/* ---------- 4. postcard ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function postcard(h, day, rd) {
  const hue = stampHue(day.meta.stampId ?? "0000000000000000");
  const city = placeName(day);
  // The three longest things written on the day make the message.
  const lines = rd.flatMap((sec) => sec.parts.filter((m) => m.filled && (m.kind === "list" || m.kind === "prose" || m.kind === "line")).flatMap((m) => m.kind === "list" ? /** @type {any[]} */ (m.list).map((e) => e.text) : [m.text ?? ""])).sort((a, b) => b.length - a.length).slice(0, 3);
  const [py, pm, pd] = day.id.split("-").map(Number);
  const d = new Date(Date.UTC(py, pm - 1, pd));
  return h("div", { class: "view v-postcard", style: `--h:${hue}` },
    h("div", { class: "pc" },
      h("div", { class: "pc-stamp" }, h("span", {}, day.emoji ?? "🃏"), h("small", {}, day.meta.stampId?.slice(0, 4) ?? "")),
      h("div", { class: "pc-mark" }, h("b", {}, d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase()), h("b", {}, String(d.getUTCDate())), h("small", {}, String(d.getUTCFullYear()))),
      h("h2", {}, city ? `Greetings from ${city}!` : "Greetings from today!"),
      h("p", { class: "pc-sub" }, `${longDate(day.id)} · ${moonOf(day)} ${factsOf(day).moon.name}`),
      h("div", { class: "pc-msg" }, lines.map((t) => h("p", {}, t.length > 140 ? t.slice(0, 140) + "…" : t)), !lines.length && h("p", {}, "Wish you were here.")),
      h("p", { class: "pc-sign" }, `— ${day.meta.device?.name ?? "me"}`)));
}

/* ---------- 5. outline: every item, label and answer ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function outline(h, day, rd) {
  const all = rd.flatMap((s) => s.parts);
  const done = all.filter((m) => m.filled).length;
  return h("div", { class: "view v-outline" },
    h("p", { class: "muted" }, `${done} of ${all.length} items filled`, h("progress", { max: String(all.length || 1), value: String(done) })),
    rd.map((sec) => h("section", {}, sec.title && h("h3", {}, sec.title), h("dl", {}, sec.parts.map((m) => [
      h("dt", {}, m.label),
      h("dd", { class: m.filled ? "" : "empty" }, !m.filled ? "—" : m.kind === "list" ? entriesOf(h, m, offsetOf(day)) : m.kind === "check" ? "✓" : value(h, m)),
    ])))));
}

/* ---------- 6. receipt ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function receipt(h, day, rd) {
  const off = offsetOf(day);
  const row = (/** @type {string} */ l, /** @type {any} */ v) => h("div", { class: "rc-row" }, h("span", {}, l), h("i", {}), h("span", {}, v));
  const s = stats(day);
  const bars = (day.uuid.replace(/-/g, "").match(/.{1,2}/g) ?? []).map((x) => 1 + (parseInt(x, 16) % 4));
  return h("div", { class: "view v-receipt" }, h("div", { class: "rc" },
    h("h2", {}, "DECKARD"), h("p", { class: "rc-c" }, "DAY CARD"), h("p", { class: "rc-c" }, longDate(day.id).toUpperCase()), h("p", { class: "rc-c" }, "- - - - - - - - - - - - - - -"),
    rd.map((sec) => {
      const parts = sec.parts.filter((m) => m.filled);
      return parts.length ? h("div", {}, sec.title && h("p", { class: "rc-h" }, sec.title.replace(/[^\p{L}\p{N} '&-]/gu, "").trim().toUpperCase()), parts.map((m) => m.kind === "list"
        ? [h("div", { class: "rc-label" }, m.label.replace(/[^\p{L}\p{N} '?&-]/gu, "").trim()), /** @type {any[]} */ (m.list).map((e) => row("  " + clock(e.at, e.offset ?? off), e.text.length > 24 ? e.text.slice(0, 24) + "…" : e.text))]
        : row(m.label.replace(/[^\p{L}\p{N} '#?&-]/gu, "").trim(), (() => { const t = m.kind === "check" ? "YES" : plain(m); return t.length > 22 ? t.slice(0, 22) + "…" : t; })()))) : null;
    }),
    h("p", { class: "rc-c" }, "- - - - - - - - - - - - - - -"),
    row("EDITS", String(s.edits)), row("CHARACTERS", s.richness.toLocaleString()), row("TIME ON CARD", day.meta.timeMs ? span(day.meta.timeMs) : "-"),
    h("p", { class: "rc-c" }, "THANK YOU FOR LIVING"),
    h("div", { class: "rc-bars", "aria-hidden": "true" }, bars.map((w) => h("i", { style: `width:${w}px` }))),
    h("p", { class: "rc-c rc-id" }, day.uuid)));
}

/* ---------- 7. sun arc: when in the day things happened ---------- */

/** @param {string} tag @param {Record<string, string | number>} attrs @param {...any} kids */
const svg = (tag, attrs, ...kids) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  for (const k of kids) if (k != null) e.append(k);
  return e;
};

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function arc(h, day, rd) {
  const off = offsetOf(day);
  const sun = factsOf(day).sun;
  const known = !!sun && !("polar" in sun);
  const rise = known ? minutesOf(/** @type {any} */ (sun).rise, off) : 6 * 60;
  const set = known ? minutesOf(/** @type {any} */ (sun).set, off) : 18 * 60;
  const W = 340, H = 150, base = 120, top = 30, x = (/** @type {number} */ m) => 10 + (m / 1440) * (W - 20);
  const yOn = (/** @type {number} */ m) => (m >= rise && m <= set ? base - Math.sin(Math.PI * (m - rise) / (set - rise)) * (base - top) : base);
  const list = events(day, rd);
  const day0 = list.map((e) => ({ ...e, m: minutesOf(e.at, e.offset) }));
  // Dots close together at night (on the flat line) stack upward instead of hiding each other.
  /** @type {number[]} */
  const placed = [];
  const dots = day0.map((e) => {
    const cx = x(e.m);
    const stack = yOn(e.m) === base ? placed.filter((px) => Math.abs(px - cx) < 7).length : 0;
    placed.push(cx);
    return svg("circle", { cx, cy: yOn(e.m) - stack * 8, r: 4, class: "dot k-" + e.kind }, svg("title", {}, `${clock(e.at, e.offset)} ${e.label}`));
  });
  const art = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Events across the day, sunrise ${clock(Date.UTC(1970, 0, 1) + rise * 60000, 0)}, sunset ${clock(Date.UTC(1970, 0, 1) + set * 60000, 0)}`, class: "arc-svg" },
    svg("rect", { x: 10, y: top - 10, width: x(rise) - 10, height: base - top + 10, class: "night" }),
    svg("rect", { x: x(set), y: top - 10, width: W - 10 - x(set), height: base - top + 10, class: "night" }),
    svg("path", { d: `M ${x(rise)} ${base} ` + Array.from({ length: 41 }, (_, i) => { const m = rise + ((set - rise) * i) / 40; return `L ${x(m)} ${yOn(m)}`; }).join(" "), class: "sunpath" }),
    svg("line", { x1: 10, x2: W - 10, y1: base, y2: base, class: "horizon" }),
    ...[0, 6, 12, 18, 24].map((hr) => svg("text", { x: x(hr * 60), y: base + 16, class: "tick", "text-anchor": hr === 0 ? "start" : hr === 24 ? "end" : "middle" }, hr === 0 || hr === 24 ? "12a" : hr === 12 ? "12p" : hr > 12 ? `${hr - 12}p` : `${hr}a`)),
    svg("text", { x: x(rise), y: top - 14, class: "sunlab", "text-anchor": "middle" }, "🌅"), svg("text", { x: x(set), y: top - 14, class: "sunlab", "text-anchor": "middle" }, "🌇"),
    ...dots);
  return h("div", { class: "view v-arc" }, art,
    h("p", { class: "muted" }, known ? "Sunrise to sunset from this card's location." : "Sunrise and sunset are approximate here (6 AM to 6 PM): no location was noted."),
    h("ul", { class: "ents" }, list.map((e) => h("li", {}, h("time", {}, clock(e.at, e.offset)), " ", h("b", {}, e.label), " ", e.card ? face(h, e.card) : e.text))));
}

/* ---------- 8. magazine ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function magazine(h, day, rd) {
  const texts = rd.flatMap((sec) => sec.parts.filter((m) => m.filled && (m.kind === "list" || m.kind === "prose")).flatMap((m) => m.kind === "list" ? /** @type {any[]} */ (m.list).map((e) => e.text) : [m.text ?? ""]));
  const quote = texts.sort((a, b) => b.length - a.length)[0];
  const facts = factsOf(day);
  return h("article", { class: "view v-magazine" },
    h("header", {}, h("small", {}, `${facts.weekday} · week ${facts.week}`), h("h2", {}, longDate(day.id).replace(/^\w+, /, "")), day.emoji && h("span", { class: "mag-emo" }, day.emoji)),
    quote && h("blockquote", {}, "“" + (quote.length > 160 ? quote.slice(0, 160) + "…" : quote) + "”"),
    h("div", { class: "cols" }, rd.map((sec) => {
      const parts = sec.parts.filter((m) => m.filled);
      return parts.length ? h("section", {}, sec.title && h("h3", {}, sec.title), parts.map((m) => h("div", { class: "mag-item" }, h("h4", {}, m.label), m.kind === "list" ? entriesOf(h, m, offsetOf(day)) : m.kind === "prose" ? (m.text ?? "").split(/\n+/).map((t) => h("p", {}, t)) : h("p", {}, m.kind === "check" ? "✓" : value(h, m))))) : null;
    })));
}

/* ---------- 9. notes: sticky notes, one per section ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function notes(h, day, rd) {
  const hues = [52, 18, 142, 200, 282, 330];
  return h("div", { class: "view v-notes" }, rd.map((sec, i) => {
    const parts = sec.parts.filter((m) => m.filled);
    if (!parts.length) return null;
    return h("section", { class: "sticky", style: `--n:${hues[i % hues.length]};--r:${[-1.6, 1.1, -0.7, 1.7, -1.2, 0.8][i % 6]}deg` },
      sec.title && h("h3", {}, sec.title), parts.map((m) => h("div", {}, h("h4", {}, m.label), m.kind === "list" ? entriesOf(h, m, offsetOf(day)) : m.kind === "prose" ? h("p", {}, m.text) : h("p", {}, m.kind === "check" ? "✓" : value(h, m)))));
  }));
}

const VIEWS = /** @type {Record<string, (h: any, day: import("./logic.js").Day, rd: Read) => any>} */ ({ journal, timeline, glance, postcard, outline, receipt, arc, magazine, notes });

/**
 * The card in a read mode, or null for edit (and anything unknown). A day with nothing on it says so, except in the outline, which
 * shows what could be filled in.
 * @param {string} mode @param {import("./logic.js").Day} day @param {any} h
 */
export function renderView(mode, day, h) {
  const fn = VIEWS[mode];
  if (!fn) return null;
  const rd = read(day);
  const any = rd.some((s) => s.parts.some((m) => m.filled));
  return any || mode === "outline" ? fn(h, day, rd) : h("p", { class: "muted" }, "Nothing recorded on this day yet. Switch to Edit to start.");
}
