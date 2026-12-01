// Pure logic for day cards: templates, days, progress, backup files. No DOM, no storage (tested in api/day-cards.test.mjs).

export const APP = "day-cards";
export const SCHEMA = 1;
export const DAY_MS = 86400000;
export const BACKUP_EVERY_MS = 7 * DAY_MS;

/** Item types a template can hold. */
export const TYPES = {
  text: "Free text",
  checkbox: "Checkbox",
  single: "Single choice",
  multi: "Multi select",
  entries: "Multi entry",
  note: "Reference note",
};

/**
 * @typedef {{ id: string, type: keyof typeof TYPES, label: string, choices?: string[], text?: string }} Item
 * @typedef {{ id: string, title: string, items: Item[] }} Section
 * @typedef {{ sections: Section[] }} Template
 * @typedef {{ id: string, at: number, offset: number, text: string }} Entry
 * @typedef {{ id: string, date: string, createdAt: number, offset: number, updatedAt: number, template: Template, values: Record<string, any> }} Day
 */

const WORDLE_MARCH_2023 = `march 1 zebra
march 2 yearn
march 3 xenia
march 4 white
march 5 venal
march 6 under
3/7 truck
3/8 sauce
3/9 raise
3/10 quest
3/11 paint
3/12 often
3/13 noise
3/14 mocha
3/15 layer
3/16 knife
3/17 juice
3/18 ingot
3/19 house
3/20 grown
3/21 flank
3/22 bingo
3/23 dwarf
3/24 chasm
3/25 bride
3/26 acorn
3/27 quiet
3/28 virus
3/29 argot
3/30 sepia
3/31 lucky

Most wanted
Colors: https://gist.github.com/scottstanfield/3bd1b7f0a4c42165aa354f23071e4e80
Numeric: three, eight, forty, fifty, sixty, twice, third, fifth`;

/** The starting template (the author's Notion daily page). Every id is fixed so the default is stable. @type {Template} */
export const DEFAULT_TEMPLATE = {
  sections: [
    { id: "scratch", title: "✏️ Scratch Area", items: [{ id: "scratch-text", type: "text", label: "Scratch" }] },
    {
      id: "morning",
      title: "☀️ Morning",
      items: [
        { id: "wordle-ref", type: "note", label: "🐰 Daily Quick Reference: Wordle March 2023", text: WORDLE_MARCH_2023 },
        { id: "dream", type: "text", label: "Dream Journal" },
        { id: "weight", type: "checkbox", label: "⚖️ Measure Weight" },
        { id: "face", type: "checkbox", label: "📸 Face Picture" },
        { id: "teeth-am", type: "checkbox", label: "🦷 Brush Teeth" },
      ],
    },
    {
      id: "evening",
      title: "🌜 Evening",
      items: [
        { id: "teeth-pm", type: "checkbox", label: "🦷 Brush, Floss, Rinse 🌊" },
        { id: "done", type: "entries", label: "✅ Done's that weren't captured anywhere else?" },
        { id: "think", type: "entries", label: "🤔 I've Been Thinking About" },
        { id: "learn", type: "entries", label: "👨‍🎓 What Did I Learn Today?" },
        { id: "note", type: "text", label: "🔰 Anything else of note?" },
      ],
    },
  ],
};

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

/** @param {string} key @param {number} n */
export const addDays = (key, n) => new Date(Date.parse(key + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);

/** Milliseconds from `now` until the next local midnight at `offset` minutes. @param {number} now @param {number} offset */
export const msUntilMidnight = (now, offset) => (Math.floor((now + offset * 60000) / DAY_MS) + 1) * DAY_MS - offset * 60000 - now;

/** @param {Template} t @returns {Template} */
export const cloneTemplate = (t) => JSON.parse(JSON.stringify(t));

/** @param {any} v */
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** Split a textarea into choices: one per line, blanks and repeats dropped. @param {string} text */
export const parseChoices = (text) => [...new Set(String(text).split("\n").map((s) => s.trim()).filter(Boolean))];

/**
 * Validate and repair a template. Missing or duplicate ids get new ones; bad items are dropped.
 * @param {any} t @returns {Template | null} null when there is nothing usable
 */
export function normalizeTemplate(t) {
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
      if (it.type === "single" || it.type === "multi") item.choices = parseChoices((Array.isArray(it.choices) ? it.choices : []).filter((c) => typeof c === "string").join("\n"));
      if (it.type === "note") item.text = typeof it.text === "string" ? it.text : "";
      items.push(item);
    }
    sections.push({ id: freshId(s.id), title: str(s.title), items });
  }
  return { sections };
}

/** Every item of a template, in order. @param {Template} t */
export const allItems = (t) => t.sections.flatMap((s) => s.items);

/** A blank day made from a template at a moment. @param {string} key @param {Template} template @param {number} now @param {number} offset @returns {Day} */
export function makeDay(key, template, now, offset) {
  return { id: key, date: key, createdAt: now, offset, updatedAt: now, template: cloneTemplate(template), values: {} };
}

/** Is this value usable for the item's type? @param {Item} item @param {any} v */
function fits(item, v) {
  switch (item.type) {
    case "text": return typeof v === "string";
    case "checkbox": return typeof v === "boolean";
    case "single": return typeof v === "string";
    case "multi": return Array.isArray(v) && v.every((x) => typeof x === "string");
    case "entries": return Array.isArray(v);
    default: return false;
  }
}

/** The stored value for an item, or its empty value (also when the item's type changed since it was stored). @param {Day} day @param {Item} item */
export function getValue(day, item) {
  const v = day.values[item.id];
  if (v !== undefined && fits(item, v)) return v;
  return item.type === "checkbox" ? false : item.type === "multi" || item.type === "entries" ? [] : "";
}

/** Has the user put anything in this item? @param {Item} item @param {any} v */
export function isFilled(item, v) {
  if (!fits(item, v)) return false;
  return item.type === "text" || item.type === "single" ? v.trim() !== "" : item.type === "checkbox" ? v === true : v.length > 0;
}

/** @param {Day} day @param {string} itemId @param {any} value @param {number} now @returns {Day} */
export function setValue(day, itemId, value, now) {
  return { ...day, updatedAt: now, values: { ...day.values, [itemId]: value } };
}

/** @param {Day} day @param {Item} item @param {string} text @param {number} now @param {number} offset @returns {Day} */
export function addEntry(day, item, text, now, offset) {
  const clean = text.trim();
  if (!clean) return day;
  const entry = { id: uid(), at: now, offset, text: clean };
  return setValue(day, item.id, [...getValue(day, item), entry], now);
}

/** @param {Day} day @param {Item} item @param {string} entryId @param {number} now @returns {Day} */
export const removeEntry = (day, item, entryId, now) => setValue(day, item.id, getValue(day, item).filter((/** @type {Entry} */ e) => e.id !== entryId), now);

/** How many answerable items (notes excluded) have something in them. @param {Day} day */
export function progress(day) {
  const items = allItems(day.template).filter((i) => i.type !== "note");
  return { filled: items.filter((i) => isFilled(i, day.values[i.id])).length, total: items.length };
}

/** Swap in a new template for a day, keeping every stored value. @param {Day} day @param {Template} template @param {number} now @returns {Day} */
export const retemplate = (day, template, now) => ({ ...day, updatedAt: now, template: cloneTemplate(template) });

/** Move array item `i` by `delta`; out-of-range moves return a copy. @template T @param {T[]} arr @param {number} i @param {number} delta */
export function move(arr, i, delta) {
  const out = arr.slice();
  const j = i + delta;
  if (j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Validate and repair a day from a backup. @param {any} d @returns {Day | null} */
export function normalizeDay(d) {
  if (!d || typeof d !== "object" || !isDateKey(d.id)) return null;
  const template = normalizeTemplate(d.template);
  if (!template) return null;
  const num = (/** @type {any} */ n, /** @type {number} */ dflt) => (Number.isFinite(n) ? n : dflt);
  const createdAt = num(d.createdAt, Date.parse(d.id + "T00:00:00Z"));
  /** @type {Record<string, any>} */
  const values = {};
  const raw = d.values && typeof d.values === "object" ? d.values : {};
  for (const item of allItems(template)) {
    let v = raw[item.id];
    if (v === undefined) continue;
    if (item.type === "entries" && Array.isArray(v)) {
      v = v
        .filter((e) => e && typeof e.text === "string" && e.text.trim() && Number.isFinite(e.at))
        .map((e) => ({ id: typeof e.id === "string" && e.id ? e.id : uid(), at: e.at, offset: num(e.offset, 0), text: e.text.trim() }));
    }
    if (fits(item, v)) values[item.id] = v;
  }
  return { id: d.id, date: d.id, createdAt, offset: num(d.offset, 0), updatedAt: num(d.updatedAt, createdAt), template, values };
}

/** Merge two lists of days by id, keeping the later edit. Importing the same file twice changes nothing. @param {Day[]} current @param {Day[]} incoming */
export function mergeDays(current, incoming) {
  const map = new Map(current.map((d) => [d.id, d]));
  for (const d of incoming) {
    const have = map.get(d.id);
    if (!have || d.updatedAt > have.updatedAt) map.set(d.id, d);
  }
  return [...map.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The one backup file format (ADR 0011). @param {Template} template @param {Day[]} days @param {number} now */
export function buildExport(template, days, now) {
  return { app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), settings: { template }, days };
}

/** @param {number} now */
export const exportName = (now) => `${APP}-backup-${new Date(now).toISOString().slice(0, 10)}.json`;

/**
 * Check a backup file before anything is written.
 * @param {string} text
 * @returns {{ ok: true, template: Template | null, days: Day[], dropped: number } | { ok: false, error: string }}
 */
export function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!data || typeof data !== "object" || data.app !== APP) return { ok: false, error: `That is not a ${APP} backup.` };
  if (!Number.isInteger(data.schema) || data.schema < 1) return { ok: false, error: "That backup has no valid schema number." };
  if (data.schema > SCHEMA) return { ok: false, error: `That backup is from a newer version (schema ${data.schema}); this page knows schema ${SCHEMA}.` };
  const rawDays = Array.isArray(data.days) ? data.days : [];
  const days = rawDays.map(normalizeDay).filter((d) => d !== null);
  return { ok: true, template: normalizeTemplate(data.settings?.template), days: mergeDays([], /** @type {Day[]} */ (days)), dropped: rawDays.length - days.length };
}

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
