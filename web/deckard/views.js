// Read views for one day card: the same data as the Day tab's edit mode, laid out to be read. Nothing here edits a card or stores anything.
// `renderView(mode, day, h)` returns the page for a mode; `h` is the app's element builder. Ten layouts to try, so each stays small.
import { getValue, isFilled, stats } from "./logic.js";
import { cardFace, isRed } from "./deck.js";
import { dateFacts } from "./sky.js";

/** The modes across the top of the day: edit first, then ten ways to read, all cousins of the timeline and the receipt: the day in order, or itemized. */
export const MODES = [["edit", "Edit"], ["timeline", "Timeline"], ["receipt", "Receipt"], ["terminal", "Terminal"], ["agenda", "Agenda"], ["chat", "Chat"], ["ledger", "Ledger"], ["itinerary", "Itinerary"], ["menu", "Menu"], ["invoice", "Invoice"], ["label", "Label"]];

const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
const FACES = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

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

/* ---------- timeline: the day in the order it happened ---------- */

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

/* ---------- receipt ---------- */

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


/** "7:33:12 AM". @param {number} at @param {number} offset */
const clockS = (at, offset) => clock(at, offset).replace(" ", `:${two(new Date(at + offset * 60000).getUTCSeconds())} `);
/** Sunrise and sunset as events at the card's offset, when the card has a location. @param {import("./logic.js").Day} day */
function sunEvents(day) {
  const sun = factsOf(day).sun;
  return sun && !("polar" in sun) ? [{ at: sun.rise, offset: offsetOf(day), label: "🌅", kind: "sun", text: "Sunrise" }, { at: sun.set, offset: offsetOf(day), label: "🌇", kind: "sun", text: "Sunset" }] : [];
}
/** What an event says. @param {{ text: string }} e */
const said = (e) => e.text;
/** @param {string} t @param {number} n */
const clip = (t, n) => (t.length > n ? t.slice(0, n) + "…" : t);
/** A label without its emoji and punctuation, for places where a symbol would be noise. @param {string} l */
const bare = (l) => l.replace(/[^\p{L}\p{N} '#?&-]/gu, "").trim() || l;

/* ---------- terminal: the day as a log file ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function terminal(h, day, rd) {
  const list = [...events(day, rd), ...sunEvents(day)].sort((a, b) => a.at - b.at);
  const slug = (/** @type {string} */ l) => bare(l).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 22).replace(/_$/, "") || "item";
  return h("div", { class: "view v-term" },
    h("p", {}, h("span", { class: "pr" }, "$"), ` deckard cat ${day.id}`),
    list.map((e) => h("p", { class: "ln k-" + e.kind }, h("span", { class: "ts" }, `[${clockS(e.at, e.offset)}]`), " ", h("span", { class: "key" }, e.kind === "sun" ? "sun" : slug(e.label)), e.kind === "sun" ? " " : " = ", e.card ? face(h, e.card) : e.kind === "sun" ? e.text.toLowerCase() : e.kind === "rolls" ? e.text.replace("rolled ", "") : e.kind === "count" ? "+1" : `“${e.text}”`)),
    h("p", {}, h("span", { class: "pr" }, "$"), " ", h("span", { class: "cur" }, "█")));
}

/* ---------- agenda: a schedule grid, an hour to a row ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function agenda(h, day, rd) {
  const list = [...events(day, rd), ...sunEvents(day)].sort((a, b) => a.at - b.at);
  const rise = factsOf(day).sun && !("polar" in /** @type {any} */ (factsOf(day).sun)) ? minutesOf(/** @type {any} */ (factsOf(day).sun).rise, offsetOf(day)) / 60 : 6;
  const set = factsOf(day).sun && !("polar" in /** @type {any} */ (factsOf(day).sun)) ? minutesOf(/** @type {any} */ (factsOf(day).sun).set, offsetOf(day)) / 60 : 18;
  const byHour = new Map();
  for (const e of list) { const hr = Math.floor(minutesOf(e.at, e.offset) / 60); byHour.set(hr, [...(byHour.get(hr) ?? []), e]); }
  const hours = [...byHour.keys()];
  const [from, to] = [Math.min(...hours), Math.max(...hours)];
  /** @type {any[]} */
  const rows = [];
  for (let hr = from; hr <= to; hr++) {
    const evs = byHour.get(hr);
    if (!evs && !byHour.has(hr - 1) && hr > from && !byHour.has(hr + 1)) { if (rows.at(-1)?.props?.class !== "ag-gap") rows.push(h("div", { class: "ag-gap" }, "· · ·")); continue; }
    rows.push(h("div", { class: "ag-row" + (hr + 0.5 < rise || hr + 0.5 > set ? " night" : "") }, h("span", { class: "ag-h" }, `${hr % 12 || 12} ${hr >= 12 ? "PM" : "AM"}`),
      h("div", { class: "ag-evs" }, (evs ?? []).map((e) => h("div", { class: "ag-ev k-" + e.kind }, h("time", {}, clock(e.at, e.offset)), " ", h("b", {}, e.label), " ", e.card ? face(h, e.card) : said(e))))));
  }
  return h("div", { class: "view v-agenda" }, rows);
}

/* ---------- chat: the day as messages you sent yourself ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function chat(h, day, rd) {
  const list = [...events(day, rd), ...sunEvents(day)].sort((a, b) => a.at - b.at);
  /** @type {any[]} */
  const out = [];
  let last = 0;
  for (const e of list) {
    if (e.at - last > 30 * 60000) out.push(h("p", { class: "ch-time" }, clock(e.at, e.offset)));
    last = e.at;
    out.push(e.kind === "sun" ? h("p", { class: "ch-sys" }, `${e.label} ${e.text}`)
      : h("div", { class: "ch-msg" }, h("small", {}, e.label), h("div", { class: "ch-b" }, e.card ? face(h, e.card) : e.kind === "rolls" ? `🎲 ${e.text}` : e.kind === "count" ? "➕ one more" : e.text)));
  }
  return h("div", { class: "view v-chat" }, out);
}

/* ---------- ledger: a statement with a running count ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function ledger(h, day, rd) {
  const list = events(day, rd);
  return h("table", { class: "view v-ledger" },
    h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Time"), h("th", {}, "Item"), h("th", {}, "Entry"))),
    h("tbody", {}, list.map((e, i) => h("tr", {}, h("td", { class: "n" }, String(i + 1)), h("td", { class: "tm" }, clock(e.at, e.offset)), h("td", {}, bare(e.label)), h("td", {}, e.card ? face(h, e.card) : said(e))))),
    h("tfoot", {}, h("tr", {}, h("td", { colspan: "3" }, "Entries on this card"), h("td", { class: "n" }, String(list.length)))));
}

/* ---------- itinerary: a boarding pass from sunrise to sunset, with the stops of the day ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function itinerary(h, day, rd) {
  const list = events(day, rd);
  const sun = factsOf(day).sun;
  const known = !!sun && !("polar" in sun);
  const [rise, set] = known ? [clock(/** @type {any} */ (sun).rise, offsetOf(day)), clock(/** @type {any} */ (sun).set, offsetOf(day))] : ["DAWN", "DUSK"];
  const code = (placeName(day).replace(/[^A-Za-z]/g, "").slice(0, 3) || "DAY").toUpperCase();
  const { day: n, of } = { day: factsOf(day).day, of: factsOf(day).daysInYear };
  return h("div", { class: "view v-trip" },
    h("div", { class: "bp" },
      h("div", { class: "bp-top" }, h("span", {}, "DECKARD AIR"), h("span", {}, `DAY ${n}/${of}`)),
      h("div", { class: "bp-route" }, h("div", {}, h("b", {}, code), h("small", {}, rise)), h("span", { class: "plane" }, "✈"), h("div", {}, h("b", {}, code), h("small", {}, set))),
      h("div", { class: "bp-meta" }, h("div", {}, h("small", {}, "DATE"), longDate(day.id).replace(/^\w+, /, "")), h("div", {}, h("small", {}, "STOPS"), String(list.length)), h("div", {}, h("small", {}, "SEAT"), day.emoji ?? "–"))),
    h("ol", { class: "legs" }, list.map((e) => h("li", {}, h("time", {}, clock(e.at, e.offset)), h("div", {}, h("b", {}, e.label), " ", e.card ? face(h, e.card) : said(e))))));
}

/* ---------- menu: the day as a tasting menu ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function menu(h, day, rd) {
  const off = offsetOf(day);
  return h("div", { class: "view v-menu" },
    h("h2", {}, "Menu du Jour"), h("p", { class: "mn-date" }, longDate(day.id)), h("p", { class: "orn" }, "❦"),
    rd.map((sec) => {
      const parts = sec.parts.filter((m) => m.filled);
      return parts.length ? h("section", {}, sec.title && h("h3", {}, bare(sec.title)), parts.map((m) => m.kind === "list"
        ? h("div", { class: "mn-item" }, h("div", { class: "mn-name" }, bare(m.label)), /** @type {any[]} */ (m.list).map((e) => h("p", { class: "mn-desc" }, h("time", {}, clock(e.at, e.offset ?? off)), " ", e.text)))
        : h("div", { class: "mn-item" }, h("div", { class: "mn-row" }, h("span", { class: "mn-name" }, bare(m.label)), h("i", {}), m.kind === "line" ? "" : h("span", {}, m.kind === "check" ? "yes" : value(h, m))), (m.kind === "line" || m.kind === "prose") && h("p", { class: "mn-desc" }, m.text))) ) : null;
    }),
    h("p", { class: "orn" }, "❦"), h("p", { class: "mn-foot" }, "Service not included."));
}

/* ---------- invoice ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function invoice(h, day, rd) {
  const rows = rd.flatMap((sec) => sec.parts.filter((m) => m.filled)).map((m) => ({ m, qty: m.list ? m.list.length : 1 }));
  const s = stats(day);
  return h("div", { class: "view v-invoice" },
    h("div", { class: "iv" },
      h("div", { class: "iv-top" }, h("h2", {}, "INVOICE"), h("div", {}, h("small", {}, "No."), ` ${day.uuid.slice(0, 8).toUpperCase()}`, h("br", {}), h("small", {}, "Date"), ` ${day.id}`)),
      h("p", { class: "iv-to" }, h("small", {}, "BILLED TO"), " ", day.meta.device?.name ?? "Me"),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Item"), h("th", {}, "Detail"), h("th", { class: "q" }, "Qty"))),
        h("tbody", {}, rows.map(({ m, qty }) => h("tr", {}, h("td", {}, bare(m.label)), h("td", {}, m.kind === "list" ? clip(/** @type {any[]} */ (m.list).map((e) => e.text).join(" · "), 90) : m.kind === "check" ? "yes" : m.kind === "count" ? "" : m.kind === "cards" ? value(h, m) : clip(plain(m), 90)), h("td", { class: "q" }, String(qty)))))),
      h("div", { class: "iv-tot" }, h("div", {}, h("span", {}, "Edits"), h("b", {}, String(s.edits))), h("div", {}, h("span", {}, "Characters"), h("b", {}, s.richness.toLocaleString())), h("div", { class: "grand" }, h("span", {}, "Line items"), h("b", {}, String(rows.length)))),
      h("div", { class: "paid" }, "PAID")));
}

/* ---------- label: nutrition-facts style ---------- */

/** @param {any} h @param {import("./logic.js").Day} day @param {Read} rd */
function label(h, day, rd) {
  const s = stats(day);
  const all = rd.flatMap((x) => x.parts);
  const done = all.filter((m) => m.filled).length;
  const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? Math.round((a / b) * 100) : 0);
  return h("div", { class: "view v-label" }, h("div", { class: "nf" },
    h("h2", {}, "Day Facts"),
    h("p", { class: "nf-s" }, "Serving size ", h("b", {}, "1 day"), h("br", {}), longDate(day.id)),
    h("div", { class: "nf-fat" }),
    h("div", { class: "nf-big" }, h("span", {}, "Edits"), h("b", {}, String(s.edits))),
    h("div", { class: "nf-mid" }),
    h("div", { class: "nf-dv" }, "% items filled*"),
    h("div", { class: "nf-r" }, h("span", {}, h("b", {}, "Items filled "), `${done}/${all.length}`), h("b", {}, `${pct(done, all.length)}%`)),
    h("div", { class: "nf-r" }, h("span", {}, h("b", {}, "Characters "), s.richness.toLocaleString()), h("span", {})),
    rd.filter((sec) => sec.parts.length).map((sec) => { const f = sec.parts.filter((m) => m.filled).length; return h("div", { class: "nf-r" }, h("span", {}, `${bare(sec.title || "Other")} ${f}/${sec.parts.length}`), h("b", {}, `${pct(f, sec.parts.length)}%`)); }),
    h("div", { class: "nf-r" }, h("span", {}, `Time on card ${day.meta.timeMs ? span(day.meta.timeMs) : "–"}`), h("span", {})),
    h("div", { class: "nf-mid" }),
    h("p", { class: "nf-foot" }, "* Percent of this card's items with something on them. Ingredients: ", all.filter((m) => m.filled).map((m) => bare(m.label).toLowerCase()).join(", "), ".")));
}

const VIEWS = /** @type {Record<string, (h: any, day: import("./logic.js").Day, rd: Read) => any>} */ ({ timeline, receipt, terminal, agenda, chat, ledger, itinerary, menu, invoice, label });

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
