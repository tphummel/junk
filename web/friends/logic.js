// Show journal logic (ADR 0011): episode lookups, the journal's records, search, rankings, backup file format. Pure functions with
// no DOM or storage access, so they can be tested. Reference copy: skill/new-show-journal/template/logic.js; each show carries an
// identical copy (ADR 0002) made by skill/new-show-journal/scripts/sync-copies.mjs. Never edit a copy.
import SHOW from "./data.js";
import { backupProblem, deviceInfo, mergeById, newDeviceId } from "./browser-data.js";

export { SHOW };
export const APP = SHOW.app;
export const SCHEMA = 2;
export const NOTE_MAX = 20000;
export const TAG_MAX = 40;
export const TAGS_PER_EPISODE = 30;
export const RATING_MAX = 10;
export const SERVICE_MAX = 40;
export const SERVICES_MAX = 100;

/**
 * A reference episode, from data.js. `season` and `seq` (its place in air order, from 1) are added here.
 * @typedef {{ id: string, number: number, title: string, aired: string, minutes: number | null, synopsis: string, guests: [string, string][], season: number, seq: number }} Episode
 * The journal has three kinds of record, all keyed by `id` and merged by `updatedAt` (ADR 0005). `at` is when it happened (epoch
 * ms), `offset` the UTC offset in minutes there (east positive). Viewings and notes are removed by setting `deleted`, so an
 * import of an older backup cannot bring them back.
 * @typedef {{ id: string, tags: string[], updatedAt: number, deviceId?: string, rating?: number }} Meta  one per episode: its id is the episode id. `rating` only appears in data from before ratings moved to viewings; `migrateRatings` removes it
 * @typedef {{ id: string, episode: string, at: number, offset: number, updatedAt: number, rating?: number, service?: string, deleted?: true, deviceId?: string }} Viewing  `rating` is 1 to 10, how this viewing was; `service` is what it was watched on (Netflix, a DVD box set), one of the person's own services
 * @typedef {{ id: string, episode: string, text: string, at: number, offset: number, updatedAt: number, deleted?: true, deviceId?: string }} Note
 * @typedef {{ metas: Meta[], viewings: Viewing[], notes: Note[] }} Journal
 * @typedef {{ meta: Meta | null, rating: number | null, tags: string[], viewings: Viewing[], notes: Note[] }} Entry  what the journal holds for one episode, deleted records left out. `rating` is the latest rated viewing's rating, or null
 */

/** @type {Episode[]} every episode in air order: by air date, then season, then episode number */
export const EPISODES = SHOW.seasons
  .flatMap((s) => s.episodes.map((e) => ({ ...e, season: s.number, seq: 0 })))
  .sort((a, b) => a.aired.localeCompare(b.aired) || a.season - b.season || a.number - b.number)
  .map((e, i) => ({ ...e, seq: i + 1 }));
/** @type {Map<string, Episode>} */
export const BY_ID = new Map(EPISODES.map((e) => [e.id, e]));
export const SEASONS = SHOW.seasons;

/** "S1E4": the short name people use for an episode. @param {Episode} e */
export const code = (e) => `S${e.season}E${e.number}`;

/** The episode before and after this one in air order, or null at either end. @param {string} id */
export function neighbors(id) {
  const i = EPISODES.findIndex((e) => e.id === id);
  return { prev: i > 0 ? EPISODES[i - 1] : null, next: i >= 0 && i < EPISODES.length - 1 ? EPISODES[i + 1] : null };
}

/** 1994-09-22 as "Sep 22, 1994". A date with no time is shown as written, whatever time zone this device is in. @param {string} day */
export function formatDay(day) {
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { timeZone: "UTC", dateStyle: "medium" }) : "";
}

/** The calendar day a record happened on, where the person was then: YYYY-MM-DD. @param {{ at: number, offset: number }} r */
export const dayOf = (r) => new Date(r.at + r.offset * 60000).toISOString().slice(0, 10);

/** The UTC offset in minutes (east positive) on this device at that moment. `|| 0` turns -0 into 0. @param {number} at */
export const offsetAt = (at) => -new Date(at).getTimezoneOffset() || 0;

/** Today's date on this device: YYYY-MM-DD. @param {number} now */
export const today = (now) => dayOf({ at: now, offset: offsetAt(now) });

// ---- tags ----

/** One tag as stored: no leading #, lower case, single spaces, at most 40 characters; "" if nothing is left. @param {any} v */
export function cleanTag(v) {
  if (typeof v !== "string") return "";
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029,]/g, " ").replace(/^[#\s]+/, "").replace(/\s+/g, " ").toLowerCase().trim();
  return Array.from(s).slice(0, TAG_MAX).join("").trim();
}

/** Tags typed as text, split on commas and line breaks, cleaned, without repeats. @param {string} text */
export function parseTags(text) {
  return [...new Set(String(text).split(/[,\n]/).map(cleanTag).filter(Boolean))];
}

// ---- services ----

/**
 * The person's own settings, kept with the backup: the services they watch on and which one is chosen by default.
 * @typedef {{ services: string[], defaultService: string }} Settings
 */

/** One service as stored: plain text, single spaces, at most 40 characters; "" if nothing is left. @param {any} v */
export function cleanService(v) {
  if (typeof v !== "string") return "";
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(s).slice(0, SERVICE_MAX).join("").trim();
}

/** Services that differ only in capital letters are the same service. @param {string} p */
export const serviceKey = (p) => p.toLowerCase();

/** Cleaned services without repeats; the first spelling of a service is kept. @param {any} list @returns {string[]} */
export function cleanServices(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const p = cleanService(raw);
    if (p && !seen.has(serviceKey(p)) && out.length < SERVICES_MAX) {
      seen.add(serviceKey(p));
      out.push(p);
    }
  }
  return out;
}

/** @param {any} v @returns {Settings} the default is always one of the services */
export function normalizeSettings(v) {
  const services = cleanServices(v?.services);
  const defaultService = cleanService(v?.defaultService);
  const known = services.find((p) => serviceKey(p) === serviceKey(defaultService));
  if (defaultService && !known) services.push(defaultService);
  return { services, defaultService: known ?? defaultService };
}

/** Both devices' services; the default on this device stays, else the other's. @param {Settings} mine @param {Settings} theirs */
export const mergeSettings = (mine, theirs) => normalizeSettings({ services: [...mine.services, ...theirs.services], defaultService: mine.defaultService || theirs.defaultService });

/** Every service that can be chosen: the saved ones and any used by a viewing, saved spelling first, sorted. @param {Map<string, Entry>} ix @param {Settings} settings */
export function serviceList(ix, settings) {
  const used = [];
  for (const en of ix.values()) for (const v of en.viewings) if (v.service) used.push(v.service);
  return cleanServices([...settings.services, settings.defaultService, ...used]).sort((a, b) => a.localeCompare(b));
}

/** How many viewings each service has, by service key. @param {Map<string, Entry>} ix @returns {Map<string, number>} */
export function serviceCounts(ix) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const en of ix.values()) for (const v of en.viewings) if (v.service) counts.set(serviceKey(v.service), (counts.get(serviceKey(v.service)) ?? 0) + 1);
  return counts;
}

/** The viewings at a service, newest first. @param {Map<string, Entry>} ix @param {string} service */
export function viewingsAt(ix, service) {
  const out = [];
  for (const en of ix.values()) for (const v of en.viewings) if (v.service && serviceKey(v.service) === serviceKey(service)) out.push(v);
  return out.sort((a, b) => b.at - a.at);
}

/** The viewing at another service, or with none (""). @param {Viewing} v @param {string} service @param {number} now @returns {Viewing} */
export function withService(v, service, now) {
  const { service: _old, ...rest } = v;
  const p = cleanService(service);
  return { ...rest, ...(p ? { service: p } : {}), updatedAt: now };
}

/** The viewing with this rating, or with none (null). @param {Viewing} v @param {number | null} rating @param {number} now @returns {Viewing} */
export function withRating(v, rating, now) {
  const { rating: _old, ...rest } = v;
  const r = cleanRating(rating);
  return { ...rest, ...(r !== null ? { rating: r } : {}), updatedAt: now };
}

// ---- records ----

/** A new record id. @returns {string} */
export const makeId = () => newDeviceId();

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const optDevice = (d) => (typeof d === "string" && d ? { deviceId: d.slice(0, 64) } : {});

/** A rating from 1 to RATING_MAX, or null. @param {any} r @returns {number | null} */
export const cleanRating = (r) => (Number.isInteger(r) && r >= 1 && r <= RATING_MAX ? r : null);

/** @param {any} r @returns {Meta | null} */
export function normalizeMeta(r) {
  if (!r || typeof r !== "object" || !BY_ID.has(r.id) || !finite(r.updatedAt)) return null;
  const tags = Array.isArray(r.tags) ? [...new Set(r.tags.map(cleanTag).filter(Boolean))].slice(0, TAGS_PER_EPISODE) : [];
  return { id: r.id, tags, updatedAt: r.updatedAt, ...optDevice(r.deviceId), ...(cleanRating(r.rating) !== null ? { rating: /** @type {number} */ (cleanRating(r.rating)) } : {}) };
}

/** @param {any} r @returns {Viewing | null} */
export function normalizeViewing(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id || !BY_ID.has(r.episode) || !finite(r.at)) return null;
  return {
    id: r.id,
    episode: r.episode,
    at: r.at,
    offset: finite(r.offset) ? r.offset : 0,
    updatedAt: finite(r.updatedAt) ? r.updatedAt : r.at,
    ...(cleanRating(r.rating) !== null ? { rating: /** @type {number} */ (cleanRating(r.rating)) } : {}),
    ...(cleanService(r.service) ? { service: cleanService(r.service) } : {}),
    ...(r.deleted === true ? { deleted: /** @type {const} */ (true) } : {}),
    ...optDevice(r.deviceId),
  };
}

/** @param {any} r @returns {Note | null} */
export function normalizeNote(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id || !BY_ID.has(r.episode) || !finite(r.at) || typeof r.text !== "string") return null;
  return {
    id: r.id,
    episode: r.episode,
    text: r.text.slice(0, NOTE_MAX),
    at: r.at,
    offset: finite(r.offset) ? r.offset : 0,
    updatedAt: finite(r.updatedAt) ? r.updatedAt : r.at,
    ...(r.deleted === true ? { deleted: /** @type {const} */ (true) } : {}),
    ...optDevice(r.deviceId),
  };
}

/**
 * A viewing on `day` (YYYY-MM-DD). Today's gets the current time; any other day is noon that day on this device.
 * @param {string} episode @param {string | null} day @param {number} now @param {string} deviceId @param {string} [service] @param {number | null} [rating] @returns {Viewing}
 */
export function makeViewing(episode, day, now, deviceId, service = "", rating = null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  const past = m && day !== today(now) ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : now;
  const at = Number.isFinite(past) ? past : now;
  const p = cleanService(service);
  const r = cleanRating(rating);
  return { id: makeId(), episode, at, offset: offsetAt(at), updatedAt: now, ...(r !== null ? { rating: r } : {}), ...(p ? { service: p } : {}), deviceId };
}

/** @param {string} episode @param {string} text @param {number} now @param {string} deviceId @returns {Note | null} null when the text is empty */
export function makeNote(episode, text, now, deviceId) {
  const t = text.trim();
  return t ? { id: makeId(), episode, text: t.slice(0, NOTE_MAX), at: now, offset: offsetAt(now), updatedAt: now, deviceId } : null;
}

/** The record with `deleted` set. @template {Viewing | Note} T @param {T} r @param {number} now @returns {T} */
export const removed = (r, now) => ({ ...r, deleted: true, updatedAt: now });

/** This episode's tags changed. @param {Meta | null} old @param {string} id @param {{ tags?: string[] }} change @param {number} now @param {string} deviceId @returns {Meta} */
export function changeMeta(old, id, change, now, deviceId) {
  const next = normalizeMeta({ id, tags: old?.tags ?? [], ...change, updatedAt: now, deviceId });
  return /** @type {Meta} */ (next);
}

/** @template {{ id: string, updatedAt: number }} T @param {T[]} saved @param {T[]} incoming */
export const mergeRecords = (saved, incoming) => mergeById(saved, incoming, (inc, old) => inc.updatedAt > old.updatedAt);

/** @param {Journal} a @param {Journal} b */
export const mergeJournals = (a, b) => ({
  metas: mergeRecords(a.metas, b.metas).items,
  viewings: mergeRecords(a.viewings, b.viewings).items,
  notes: mergeRecords(a.notes, b.notes).items,
});

// ---- reading the journal ----

/** What the journal holds for each episode. Every episode has an entry. @param {Journal} j @returns {Map<string, Entry>} */
export function index(j) {
  /** @type {Map<string, Entry>} */
  const map = new Map(EPISODES.map((e) => [e.id, { meta: null, rating: null, tags: [], viewings: [], notes: [] }]));
  for (const m of j.metas) {
    const en = map.get(m.id);
    if (en) Object.assign(en, { meta: m, tags: m.tags });
  }
  for (const v of j.viewings) if (!v.deleted) map.get(v.episode)?.viewings.push(v);
  for (const n of j.notes) if (!n.deleted) map.get(n.episode)?.notes.push(n);
  for (const en of map.values()) {
    en.viewings.sort((a, b) => a.at - b.at);
    en.notes.sort((a, b) => b.at - a.at);
    en.rating = en.viewings.findLast((v) => v.rating !== undefined)?.rating ?? null;
  }
  return map;
}

/** Whether the journal holds anything the person wrote. @param {Map<string, Entry>} ix */
export const hasData = (ix) => [...ix.values()].some((e) => e.viewings.length || e.notes.length || e.tags.length);

/** @param {Map<string, Entry>} ix @param {number | null} [season] only this season */
export function stats(ix, season = null) {
  const eps = season === null ? EPISODES : EPISODES.filter((e) => e.season === season);
  let watched = 0, viewings = 0, rated = 0, notes = 0;
  for (const e of eps) {
    const en = /** @type {Entry} */ (ix.get(e.id));
    if (en.viewings.length) watched++;
    viewings += en.viewings.length;
    if (en.rating !== null) rated++;
    notes += en.notes.length;
  }
  return { episodes: eps.length, watched, viewings, rated, notes };
}

/** The first episode, in air order, with no viewing; null when all are watched. @param {Map<string, Entry>} ix */
export const nextUnwatched = (ix) => EPISODES.find((e) => !(/** @type {Entry} */ (ix.get(e.id)).viewings.length)) ?? null;

/**
 * A random episode, from all of them or only those with no viewing; null when there are none to pick from.
 * @param {Map<string, Entry>} ix @param {boolean} unwatchedOnly @param {() => number} [random] a number from 0 up to, not including, 1
 */
export function pickRandom(ix, unwatchedOnly, random = Math.random) {
  const pool = unwatchedOnly ? EPISODES.filter((e) => !(/** @type {Entry} */ (ix.get(e.id)).viewings.length)) : EPISODES;
  return pool.length ? pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] : null;
}

/** Every tag in use with the episodes that have it, most used first. @param {Map<string, Entry>} ix @returns {{ tag: string, episodes: Episode[] }[]} */
export function tagList(ix) {
  /** @type {Map<string, Episode[]>} */
  const by = new Map();
  for (const e of EPISODES) for (const t of /** @type {Entry} */ (ix.get(e.id)).tags) by.set(t, [...(by.get(t) ?? []), e]);
  return [...by.entries()].map(([tag, episodes]) => ({ tag, episodes })).sort((a, b) => b.episodes.length - a.episodes.length || a.tag.localeCompare(b.tag));
}

/** Lower case, accents removed: what search compares. @param {string} s */
export const fold = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** @type {Map<string, string>} the reference text of each episode, folded once */
const REFERENCE = new Map(EPISODES.map((e) => [e.id, fold([e.title, e.synopsis, code(e), `${e.season}x${String(e.number).padStart(2, "0")}`, e.id, e.aired, ...e.guests.flat()].join("\n"))]));
/** @type {Map<string, string>} each episode's guest cast, names and characters, folded once */
const GUEST_TEXT = new Map(EPISODES.map((e) => [e.id, fold(e.guests.flat().join("\n"))]));

// ---- guest cast ----

/** @type {Map<string, { name: string, episodes: { episode: Episode, character: string }[] }>} every guest by folded name */
const GUESTS = new Map();
for (const e of EPISODES) {
  for (const [name, character] of e.guests) {
    const key = fold(name);
    const g = GUESTS.get(key) ?? { name, episodes: [] };
    g.episodes.push({ episode: e, character });
    GUESTS.set(key, g);
  }
}

/** The guest with exactly this name (capitals and accents ignored) and the episodes they are in, or null. @param {string} name */
export function guestNamed(name) {
  const g = GUESTS.get(fold(name.trim()));
  if (!g) return null;
  const episodes = [...new Map(g.episodes.map((x) => [x.episode.id, x.episode])).values()];
  return { name: g.name, episodes, characters: [...new Set(g.episodes.map((x) => x.character).filter(Boolean))] };
}

/** Guests in at least `min` episodes, most episodes first. @param {number} [min] @returns {{ name: string, count: number }[]} */
export function recurringGuests(min = 2) {
  return [...GUESTS.values()]
    .map((g) => ({ name: g.name, count: new Set(g.episodes.map((x) => x.episode.id)).size }))
    .filter((g) => g.count >= min)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ---- search ----

export const SORTS = /** @type {const} */ ([
  ["air", "Air order"],
  ["best", "Best rated"],
  ["title", "Title"],
  ["recent", "Last watched"],
  ["most", "Most watched"],
]);

/**
 * What the Search view filters by. Empty text and null mean "any".
 * `rating` is "", "rated", "unrated" or "5" to "10" (that rating or higher); `watched` is "", "yes" or "no".
 * @typedef {{ q: string, season: number | null, tag: string, cast: string, service: string, watched: "" | "yes" | "no", rating: string, notes: boolean, sort: "air" | "best" | "title" | "recent" | "most" }} Filters
 */

/** @returns {Filters} */
export const emptyFilters = () => ({ q: "", season: null, tag: "", cast: "", service: "", watched: "", rating: "", notes: false, sort: "air" });

/** Filters from an address query or a form, dropping anything that is not valid. @param {URLSearchParams | FormData} params @returns {Filters} */
export function parseFilters(params) {
  const get = (k) => String(params.get(k) ?? "");
  const season = Number(get("season"));
  const rating = get("rating");
  const sort = get("sort");
  return {
    q: get("q").slice(0, 200),
    season: Number.isInteger(season) && season >= 1 && season <= SEASONS.length ? season : null,
    tag: cleanTag(get("tag")),
    cast: get("cast").trim().slice(0, 80),
    service: cleanService(get("service")),
    watched: get("watched") === "yes" || get("watched") === "no" ? /** @type {"yes" | "no"} */ (get("watched")) : "",
    rating: rating === "rated" || rating === "unrated" || /^(5|6|7|8|9|10)$/.test(rating) ? rating : "",
    notes: get("notes") === "1",
    sort: SORTS.some(([k]) => k === sort) ? /** @type {Filters["sort"]} */ (sort) : "air",
  };
}

/** The address query for these filters, leaving out anything unset. @param {Filters} f */
export function filtersQuery(f) {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.season !== null) p.set("season", String(f.season));
  if (f.tag) p.set("tag", f.tag);
  if (f.cast) p.set("cast", f.cast);
  if (f.service) p.set("service", f.service);
  if (f.watched) p.set("watched", f.watched);
  if (f.rating) p.set("rating", f.rating);
  if (f.notes) p.set("notes", "1");
  if (f.sort !== "air") p.set("sort", f.sort);
  return p.toString();
}

/** Whether any filter narrows the episodes. The sort alone does not. @param {Filters} f */
export const hasFilters = (f) => !!(f.q.trim() || f.season !== null || f.tag || f.cast || f.service || f.watched || f.rating || f.notes);

/**
 * The episodes that pass every filter, in the chosen order. `ranks` holds each rated episode's rank when sorting by best rated
 * (equal ratings share a rank: 1, 2, 2, 4). Text and cast compare without capitals or accents; the text must have every word,
 * in the title, synopsis, guest cast, code (`s3e5`, `3x05`), air date or the person's own tags, notes and services.
 * @param {Map<string, Entry>} ix @param {Filters} f @returns {{ episodes: Episode[], ranks: Map<string, number> }}
 */
export function findEpisodes(ix, f) {
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  const cast = fold(f.cast.trim());
  const service = serviceKey(f.service);
  const entry = (e) => /** @type {Entry} */ (ix.get(e.id));
  let list = EPISODES.filter((e) => {
    const en = entry(e);
    if (f.season !== null && e.season !== f.season) return false;
    if (f.tag && !en.tags.includes(f.tag)) return false;
    if (cast && !(GUEST_TEXT.get(e.id) ?? "").includes(cast)) return false;
    if (service && !en.viewings.some((v) => v.service && serviceKey(v.service) === service)) return false;
    if (f.watched === "yes" && !en.viewings.length) return false;
    if (f.watched === "no" && en.viewings.length) return false;
    if (f.notes && !en.notes.length) return false;
    if (f.rating === "rated" && en.rating === null) return false;
    if (f.rating === "unrated" && en.rating !== null) return false;
    if (/^\d+$/.test(f.rating) && (en.rating === null || en.rating < Number(f.rating))) return false;
    if (words.length) {
      const text = `${REFERENCE.get(e.id)}\n${fold([...en.tags, ...en.notes.map((n) => n.text), ...en.viewings.map((v) => v.service ?? "")].join("\n"))}`;
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });
  const last = (e) => entry(e).viewings.reduce((m, v) => Math.max(m, v.at), 0);
  // Array.prototype.sort is stable, so ties stay in air order.
  if (f.sort === "best") list = [...list].sort((a, b) => (entry(b).rating ?? 0) - (entry(a).rating ?? 0));
  else if (f.sort === "title") list = [...list].sort((a, b) => a.title.localeCompare(b.title));
  else if (f.sort === "recent") list = [...list].sort((a, b) => last(b) - last(a));
  else if (f.sort === "most") list = [...list].sort((a, b) => entry(b).viewings.length - entry(a).viewings.length);
  /** @type {Map<string, number>} */
  const ranks = new Map();
  if (f.sort === "best") {
    let rank = 0, prev = null;
    list.forEach((e, i) => {
      const r = entry(e).rating;
      if (r === null) return;
      if (r !== prev) rank = i + 1;
      prev = r;
      ranks.set(e.id, rank);
    });
  }
  return { episodes: list, ranks };
}

// ---- calendar ----

/** A month as people type it in the address: YYYY-MM, or null if it is not one. @param {any} v */
export const cleanMonth = (v) => (typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : null);

/** The month `n` months from `ym`, as YYYY-MM. @param {string} ym @param {number} n */
export function shiftMonth(ym, n) {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** "December 2026". @param {string} ym */
export const formatMonth = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", month: "long", year: "numeric" });

/** Every viewing, by the calendar day it happened on (YYYY-MM-DD), oldest first within a day. @param {Map<string, Entry>} ix @returns {Map<string, Viewing[]>} */
export function viewingsByDay(ix) {
  /** @type {Map<string, Viewing[]>} */
  const byDay = new Map();
  for (const en of ix.values()) {
    for (const v of en.viewings) {
      const day = dayOf(v);
      byDay.set(day, [...(byDay.get(day) ?? []), v]);
    }
  }
  for (const list of byDay.values()) list.sort((a, b) => a.at - b.at);
  return byDay;
}

/**
 * A month as weeks starting on Sunday. Days outside the month are null. `count` is the viewings on that day.
 * @param {Map<string, Viewing[]>} byDay @param {string} ym YYYY-MM
 * @returns {{ weeks: ({ day: string, date: number, count: number } | null)[][], days: number, viewings: number }}
 */
export function monthGrid(byDay, ym) {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  /** @type {({ day: string, date: number, count: number } | null)[]} */
  const cells = Array(lead).fill(null);
  let days = 0, viewings = 0;
  for (let date = 1; date <= length; date++) {
    const day = `${ym}-${String(date).padStart(2, "0")}`;
    const count = byDay.get(day)?.length ?? 0;
    if (count) days++;
    viewings += count;
    cells.push({ day, date, count });
  }
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return { weeks, days, viewings };
}

/** Viewings and notes of every episode, newest first. @param {Map<string, Entry>} ix @returns {({ kind: "viewing", record: Viewing } | { kind: "note", record: Note })[]} */
export function activity(ix) {
  const all = [];
  for (const en of ix.values()) {
    for (const v of en.viewings) all.push({ kind: /** @type {const} */ ("viewing"), record: v });
    for (const n of en.notes) all.push({ kind: /** @type {const} */ ("note"), record: n });
  }
  return all.sort((a, b) => b.record.at - a.record.at);
}

// ---- ratings from before they moved to viewings ----

/**
 * Move each episode's old rating onto a viewing. It goes on the latest viewing; an episode with no viewing gets one, dated
 * when the rating was set, since a rating means it was seen. An episode that already has a rated viewing keeps those and drops
 * the old rating. Running it again changes nothing, and the made-up viewing has a fixed id, so two devices agree on it.
 * @param {Journal} j @param {number} now @param {string} deviceId @returns {{ journal: Journal, changed: boolean }}
 */
export function migrateRatings(j, now, deviceId) {
  if (!j.metas.some((m) => m.rating !== undefined)) return { journal: j, changed: false };
  const viewings = [...j.viewings];
  const metas = j.metas.map((m) => {
    if (m.rating === undefined) return m;
    const live = viewings.filter((v) => v.episode === m.id && !v.deleted);
    if (!live.some((v) => v.rating !== undefined)) {
      const latest = live.reduce((a, b) => (!a || b.at >= a.at ? b : a), /** @type {Viewing | undefined} */ (undefined));
      if (latest) viewings[viewings.indexOf(latest)] = withRating(latest, m.rating, now);
      else {
        const made = normalizeViewing({ id: `rating-${m.id}`, episode: m.id, at: m.updatedAt, offset: offsetAt(m.updatedAt), updatedAt: now, rating: m.rating, deviceId });
        if (made) viewings.push(made);
      }
    }
    const { rating: _old, ...rest } = m;
    return { ...rest, updatedAt: now };
  });
  return { journal: { ...j, metas, viewings }, changed: true };
}

// ---- backup file ----

/** @param {Journal} j @param {{ id: string, label: string }} device @param {number} now @param {Settings} [settings] */
export const buildBackup = (j, device, now, settings = { services: [], defaultService: "" }) => ({
  app: APP,
  schema: SCHEMA,
  exportedAt: new Date(now).toISOString(),
  device: deviceInfo(device),
  settings: { ...(settings.services.length ? { services: settings.services } : {}), ...(settings.defaultService ? { defaultService: settings.defaultService } : {}) },
  episodes: j.metas,
  viewings: j.viewings,
  notes: j.notes,
});

/** Bring an older schema up to the current one. Schema 1 had one rating per episode in `episodes`; `parseBackup` moves those onto viewings with `migrateRatings`. Old backups must always import (ADR 0005). @param {any} data */
export const upgrade = (data) => data;

/**

 * Validate a backup file's text without writing anything. A record the page cannot read is dropped and counted. Ratings in an
 * older file are moved onto viewings, so `now` and `deviceId` mark that change.
 * @param {string} text @param {number} [now] @param {string} [deviceId]
 * @returns {{ ok: true, journal: Journal, settings: Settings, dropped: number } | { ok: false, error: string }}
 */
export function parseBackup(text, now = Date.now(), deviceId = "") {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  const problem = backupProblem(data, APP, SCHEMA, { label: `${SHOW.title} journal` });
  if (problem) return { ok: false, error: problem };
  data = upgrade(data);
  const list = (k) => (Array.isArray(data[k]) ? data[k] : []);
  const take = (rows, fn) => {
    const kept = rows.map(fn).filter((r) => r !== null);
    return { kept, dropped: rows.length - kept.length };
  };
  const metas = take(list("episodes"), normalizeMeta);
  const viewings = take(list("viewings"), normalizeViewing);
  const notes = take(list("notes"), normalizeNote);
  const { journal } = migrateRatings(
    { metas: mergeRecords([], metas.kept).items, viewings: mergeRecords([], viewings.kept).items, notes: mergeRecords([], notes.kept).items },
    now,
    deviceId,
  );
  return {
    ok: true,
    journal,
    settings: normalizeSettings(data.settings),
    dropped: metas.dropped + viewings.dropped + notes.dropped,
  };
}

/** What a backup holds, in words people use. @param {Journal} j */
export function describe(j) {
  const n = (c, w) => `${c} ${w}${c === 1 ? "" : "s"}`;
  const watched = j.viewings.filter((v) => !v.deleted).length;
  const notes = j.notes.filter((v) => !v.deleted).length;
  const rated = j.viewings.filter((v) => !v.deleted && v.rating !== undefined).length;
  return `${n(watched, "viewing")}, ${n(rated, "rating")}, ${n(notes, "note")}`;
}
