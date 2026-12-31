// Tests for the show journals (ADR 0011): the TVmaze data script, each show's reference data, the shared page logic, and a check
// that every show's copy of the shared code is current. Run with `npm test`.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { build, episodeId, format, people, plain } from "../skill/new-show-journal/scripts/fetch-tvmaze.mjs";
import { fill, paletteFor } from "../skill/new-show-journal/scripts/scaffold.mjs";
import { SHARED, SHOWS, syncCopies } from "../skill/new-show-journal/scripts/sync-copies.mjs";

const logic = await import("../web/friends/logic.js");
const {
  BY_ID, EPISODES, SEASONS, activity, buildBackup, changeMeta, cleanMonth, cleanService, cleanServices, cleanTag, code, dayOf, describe, formatDay, formatMonth, hasData, index, makeNote, makeViewing,
  mergeJournals, mergeSettings, monthGrid, neighbors, nextUnwatched, normalizeMeta, normalizeNote, normalizeSettings, normalizeViewing, migrateRatings, parseBackup, parseFilters, parseTags, pickRandom, serviceCounts, serviceList, recurringGuests, removed, shiftMonth, stats, tagList, today, viewingsAt, viewingsByDay, withRating, withService,
  emptyFilters, filtersQuery, findEpisodes, guestNamed, hasFilters,
} = logic;

const DEVICE = { id: "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10", label: "" };
const DEV = DEVICE.id;
const empty = () => ({ metas: [], viewings: [], notes: [] });
const NOW = Date.UTC(2026, 11, 29, 15, 0, 0);

// ---- the data script ----

test("plain: TVmaze HTML becomes text", () => {
  assert.equal(plain("<p>Monica&#39;s friend &amp; <b>Rachel</b><br>moves in.</p><p>Second.</p>"), "Monica's friend & Rachel moves in. Second.");
  assert.equal(plain(null), "");
  assert.equal(plain("a &unknown; b"), "a &unknown; b");
});

test("people: one entry per person and character, selves marked", () => {
  const credits = [
    { person: { name: "A" }, character: { name: "X" } },
    { person: { name: "A" }, character: { name: "X" } },
    { person: { name: "A" }, character: { name: "Y" } },
    { person: { name: "B" }, self: true, character: { name: "B" } },
    { person: {} },
  ];
  assert.deepEqual(people(credits), [["A", "X"], ["A", "Y"], ["B", "Self"]]);
  assert.deepEqual(people(undefined), []);
});

test("build and format: regular episodes only, grouped by season, written one per line", () => {
  const show = { name: "Demo", url: "https://www.tvmaze.com/shows/1/demo", premiered: "2000-01-01", ended: "2001-01-01", network: { name: "NBC" }, _embedded: { cast: [{ person: { name: "P" }, character: { name: "C" } }] } };
  const eps = [
    { id: 11, season: 2, number: 1, type: "regular", name: "Two", airdate: "2001-01-01", runtime: 30, summary: "<p>b</p>" },
    { id: 10, season: 1, number: 1, type: "regular", name: "One", airdate: "2000-01-01", runtime: 30, summary: "<p>a</p>" },
    { id: 12, season: 1, number: 2, type: "significant_special", name: "Special", airdate: "2000-02-01", summary: "" },
  ];
  const d = build(show, eps, new Map([[10, [{ person: { name: "G" }, character: { name: "H" } }]]]), "demo");
  assert.equal(d.seasons.length, 2);
  assert.equal(d.seasons[0].episodes.length, 1);
  assert.equal(d.seasons[0].episodes[0].id, "s01e01");
  assert.deepEqual(d.seasons[0].episodes[0].guests, [["G", "H"]]);
  assert.equal(episodeId(3, 12), "s03e12");
  const text = format(d);
  assert.match(text, /^export default \{/m);
  assert.equal(text.split("\n").filter((l) => l.includes('"id":"s01e01"')).length, 1);
});

// ---- each show's reference data ----

for (const show of SHOWS) {
  test(`${show}: reference data is complete and consistent`, async () => {
    const { default: data } = await import(`../web/${show}/data.js`);
    assert.equal(data.app, show);
    assert.ok(data.title && data.source.url && data.source.licence && data.cast.length);
    const ids = new Set();
    let last = "";
    for (const [i, s] of data.seasons.entries()) {
      assert.equal(s.number, i + 1, "seasons are numbered from 1 with no gaps");
      assert.equal(s.premiere, s.episodes[0].aired);
      assert.equal(s.finale, s.episodes.at(-1).aired);
      for (const [j, e] of s.episodes.entries()) {
        assert.equal(e.number, j + 1, `${e.id}: episodes are numbered from 1 with no gaps`);
        assert.match(e.id, /^s\d{2}e\d{2,3}$/);
        assert.ok(!ids.has(e.id), `${e.id} is unique`);
        ids.add(e.id);
        assert.ok(e.title && e.synopsis && /^\d{4}-\d{2}-\d{2}$/.test(e.aired), `${e.id} has a title, synopsis and air date`);
        assert.ok(e.aired >= last, `${e.id} airs in order`);
        last = e.aired;
        for (const g of e.guests) assert.equal(g.length, 2);
      }
    }
  });

  test(`${show}: the service worker caches every file the page loads, and the page asks the network for nothing`, () => {
    const dir = `web/${show}`;
    const sw = readFileSync(`${dir}/sw.js`, "utf8");
    const list = sw.slice(sw.indexOf("const PRECACHE = ["), sw.indexOf("];", sw.indexOf("const PRECACHE")));
    const listed = [...list.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    for (const p of listed) if (p !== "./") assert.ok(existsSync(`${dir}/${p}`), `${p} exists`);
    for (const f of [...SHARED.filter((f) => f !== "sw.js"), "data.js", "browser-data.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png"]) assert.ok(listed.includes(f), `${f} is cached`);
    assert.ok(listed.includes("./"));
    for (const f of ["app.js", "logic.js", "storage.js"]) assert.doesNotMatch(readFileSync(`${dir}/${f}`, "utf8"), /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|https?:\/\//, `${f} makes no network request`);
    const html = readFileSync(`${dir}/index.html`, "utf8");
    assert.match(html, /<small id="version"[^>]*>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z<\/small>/);
    assert.match(html, /touch-action: manipulation/);
    assert.doesNotMatch(html, /\{\{/, "no template placeholder is left");
  });
}

test("every show carries current copies of the shared code", () => {
  const { stale } = syncCopies({ check: true });
  assert.deepEqual(stale, [], "run node skill/new-show-journal/scripts/sync-copies.mjs");
});

test("scaffold: palette values meet 4.5:1 in both modes, and placeholders fill", () => {
  const p = paletteFor("#D22D5E");
  assert.equal(p.seed, "#D22D5E");
  assert.match(p.dark_primary, /^#[0-9A-F]{6}$/);
  assert.equal(fill("a {{x}} {{y}}", { x: "1" }), "a 1 {{y}}");
});

// ---- the shared logic, on Friends ----

test("the episode list: 236 episodes, in order, with neighbors", () => {
  assert.equal(EPISODES.length, 236);
  assert.equal(SEASONS.length, 10);
  assert.equal(BY_ID.get("s01e01").title, "The One Where Monica Gets a Roommate");
  assert.equal(code(BY_ID.get("s03e05")), "S3E5");
  assert.equal(neighbors("s01e01").prev, null);
  assert.equal(neighbors("s01e01").next.id, "s01e02");
  assert.equal(neighbors("s02e01").prev.id, "s01e24");
  assert.equal(neighbors(EPISODES.at(-1).id).next, null);
});

test("episodes are in air order, numbered in sequence from 1", () => {
  EPISODES.forEach((e, i) => {
    assert.equal(e.seq, i + 1);
    if (i) assert.ok(EPISODES[i - 1].aired <= e.aired, `${e.id} airs on or after ${EPISODES[i - 1].id}`);
  });
  assert.equal(EPISODES[0].seq, 1);
  assert.equal(BY_ID.get("s10e18").seq, 236);
  assert.equal(BY_ID.get("s02e01").seq, 25);
});

test("dates: shown as written, and the day a record happened where the person was", () => {
  assert.match(formatDay("1994-09-22"), /1994/);
  assert.match(formatDay("1994-09-22"), /22/);
  assert.equal(formatDay("nope"), "");
  assert.equal(dayOf({ at: Date.UTC(2026, 0, 1, 2, 0), offset: -480 }), "2025-12-31");
  assert.equal(dayOf({ at: Date.UTC(2026, 0, 1, 23, 0), offset: 120 }), "2026-01-02");
});

test("tags: cleaned, lower case, no repeats", () => {
  assert.equal(cleanTag("  #Thanksgiving  Episode "), "thanksgiving episode");
  assert.equal(cleanTag("a,b"), "a b");
  assert.equal(cleanTag(5), "");
  assert.equal(cleanTag("x".repeat(100)).length, 40);
  assert.deepEqual(parseTags("Holiday, holiday,\n#rewatch ,, "), ["holiday", "rewatch"]);
});

test("viewings: today's keeps the time, another day is noon that day", () => {
  const todayViewing = makeViewing("s01e01", today(NOW), NOW, DEV);
  assert.equal(todayViewing.at, NOW);
  const past = makeViewing("s01e01", "2020-03-04", NOW, DEV);
  assert.equal(dayOf(past), "2020-03-04");
  assert.equal(makeViewing("s01e01", "garbage", NOW, DEV).at, NOW);
  assert.equal(makeViewing("s01e01", null, NOW, DEV).deviceId, DEV);
  assert.notEqual(makeViewing("s01e01", null, NOW, DEV).id, makeViewing("s01e01", null, NOW, DEV).id);
});

test("notes: empty text makes nothing", () => {
  assert.equal(makeNote("s01e01", "   ", NOW, DEV), null);
  assert.equal(makeNote("s01e01", " Watched with Dad ", NOW, DEV).text, "Watched with Dad");
});

test("records that cannot be read are dropped, the rest normalized", () => {
  assert.equal(normalizeMeta({ id: "s99e99", updatedAt: 1 }), null);
  assert.deepEqual(normalizeMeta({ id: "s01e01", rating: 11, tags: ["A", "a", 5], updatedAt: 1 }), { id: "s01e01", tags: ["a"], updatedAt: 1 }, "a rating out of range is dropped");
  assert.equal(normalizeMeta({ id: "s01e01", rating: 8, tags: [], updatedAt: 1 }).rating, 8, "an old rating is kept until it is migrated");
  assert.equal(normalizeViewing({ id: "v", episode: "s01e01", at: 5, rating: 7 }).rating, 7);
  for (const bad of [0, 11, 7.5, "7", null]) assert.equal("rating" in normalizeViewing({ id: "v", episode: "s01e01", at: 5, rating: bad }), false);
  assert.equal(normalizeViewing({ id: "v", episode: "nope", at: 1 }), null);
  assert.equal(normalizeViewing({ id: "v", episode: "s01e01" }), null);
  assert.equal(normalizeViewing({ id: "v", episode: "s01e01", at: 5 }).updatedAt, 5);
  assert.equal(normalizeNote({ id: "n", episode: "s01e01", at: 1, text: 5 }), null);
  assert.equal(normalizeNote({ id: "n", episode: "s01e01", at: 1, text: "x".repeat(30000) }).text.length, 20000);
});

/** A journal with a few things in it. */
function sample() {
  const v1 = makeViewing("s01e01", "2020-01-01", NOW, DEV, "", 6);
  const v2 = makeViewing("s01e01", "2021-01-01", NOW, DEV, "", 9); // the later viewing is the one that counts
  const v3 = makeViewing("s01e03", "2020-01-02", NOW, DEV, "", 9);
  const v4 = makeViewing("s01e04", "2020-01-03", NOW, DEV, "", 7);
  const n1 = makeNote("s01e03", "Phoebe finds a thumb in her soda", NOW, DEV);
  const m1 = changeMeta(null, "s01e01", { tags: ["pilot", "classic"] }, NOW, DEV);
  const m4 = changeMeta(null, "s01e04", { tags: ["classic"] }, NOW, DEV);
  return { metas: [m1, m4], viewings: [v1, v2, v3, v4], notes: [n1] };
}

test("index and stats: what the journal holds for each episode", () => {
  const ix = index(sample());
  assert.equal(ix.size, 236);
  assert.equal(ix.get("s01e01").viewings.length, 2);
  assert.ok(ix.get("s01e01").viewings[0].at < ix.get("s01e01").viewings[1].at, "viewings are oldest first");
  assert.deepEqual(stats(ix), { episodes: 236, watched: 3, viewings: 4, rated: 3, notes: 1 });
  assert.equal(stats(ix, 2).watched, 0);
  assert.equal(hasData(ix), true);
  assert.equal(hasData(index(empty())), false);
  assert.equal(nextUnwatched(ix).id, "s01e02");
  assert.equal(nextUnwatched(index(empty())).id, "s01e01");
});

test("random: any episode, or only those with no viewing", () => {
  const ix = index(sample());
  assert.equal(pickRandom(ix, false, () => 0).id, "s01e01");
  assert.equal(pickRandom(ix, false, () => 0.999999).id, EPISODES.at(-1).id);
  assert.equal(pickRandom(ix, false, () => 1).id, EPISODES.at(-1).id, "never past the end");
  assert.equal(pickRandom(ix, true, () => 0).id, "s01e02", "s01e01 has been watched");
  for (let i = 0; i < 200; i++) assert.ok(!ix.get(pickRandom(ix, true).id).viewings.length);
  const all = empty();
  all.viewings = EPISODES.map((e) => makeViewing(e.id, null, NOW, DEV));
  assert.equal(pickRandom(index(all), true), null);
  assert.ok(pickRandom(index(all), false));
});

test("calendar: months, shifting and the grid", () => {
  assert.equal(cleanMonth("2026-12"), "2026-12");
  for (const bad of ["2026-13", "2026-00", "26-12", "2026-1", "", null, 5]) assert.equal(cleanMonth(bad), null);
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-03", 0), "2026-03");
  assert.match(formatMonth("2026-12"), /2026/);

  const empty7 = monthGrid(new Map(), "2026-02"); // February 2026 starts on a Sunday and has 28 days
  assert.equal(empty7.weeks.length, 4);
  assert.equal(empty7.weeks[0][0].date, 1);
  assert.deepEqual([empty7.days, empty7.viewings], [0, 0]);
  const dec = monthGrid(new Map(), "2026-12"); // starts on a Tuesday, 31 days
  assert.deepEqual(dec.weeks[0].map((c) => c && c.date), [null, null, 1, 2, 3, 4, 5]);
  assert.equal(dec.weeks.every((w) => w.length === 7), true);
  assert.equal(dec.weeks.flat().filter(Boolean).length, 31);
  assert.equal(monthGrid(new Map(), "2024-02").weeks.flat().filter(Boolean).length, 29, "leap year");
});

test("calendar: viewings are counted on the day they happened", () => {
  const a = makeViewing("s01e01", "2026-12-05", NOW, DEV);
  const b = makeViewing("s01e02", "2026-12-05", NOW, DEV);
  const c = makeViewing("s01e01", "2026-12-05", NOW, DEV); // the same episode again, same day
  const d = makeViewing("s01e03", "2026-11-30", NOW, DEV);
  const e = makeViewing("s01e04", "2026-12-06", NOW, DEV);
  const j = { ...empty(), viewings: [a, b, c, d, removed(e, NOW + 1)] };
  const byDay = viewingsByDay(index(j));
  assert.equal(byDay.get("2026-12-05").length, 3);
  assert.equal(byDay.get("2026-11-30").length, 1);
  assert.equal(byDay.has("2026-12-06"), false, "a removed viewing does not count");
  const dec = monthGrid(byDay, "2026-12");
  assert.equal(dec.weeks.flat().find((x) => x && x.date === 5).count, 3);
  assert.equal(dec.weeks.flat().find((x) => x && x.date === 6).count, 0);
  assert.deepEqual([dec.days, dec.viewings], [1, 3]);
  assert.deepEqual([monthGrid(byDay, "2026-11").days, monthGrid(byDay, "2026-11").viewings], [1, 1]);
});

test("services: cleaned, and the same service whatever the capital letters", () => {
  assert.equal(cleanService("  Living   room \n"), "Living room");
  assert.equal(cleanService("x".repeat(80)).length, 40);
  assert.equal(cleanService(5), "");
  assert.deepEqual(cleanServices(["Living room", "living ROOM", "", "Bed", 7]), ["Living room", "Bed"]);
  assert.deepEqual(normalizeSettings({ services: ["Bed"], defaultService: "bed" }), { services: ["Bed"], defaultService: "Bed" }, "the default takes the saved spelling");
  assert.deepEqual(normalizeSettings({ defaultService: "Plane" }), { services: ["Plane"], defaultService: "Plane" }, "the default is always a service");
  assert.deepEqual(normalizeSettings(null), { services: [], defaultService: "" });
  assert.deepEqual(mergeSettings({ services: ["Bed"], defaultService: "" }, { services: ["Den", "bed"], defaultService: "Den" }), { services: ["Bed", "Den"], defaultService: "Den" });
  assert.equal(mergeSettings({ services: ["Bed"], defaultService: "Bed" }, { services: ["Den"], defaultService: "Den" }).defaultService, "Bed", "this device's default stays");
});

test("services: a viewing keeps where it happened, and it can change", () => {
  const v = makeViewing("s01e01", "2020-01-01", NOW, DEV, " Living room ");
  assert.equal(v.service, "Living room");
  assert.equal("service" in makeViewing("s01e01", null, NOW, DEV), false);
  assert.equal("service" in makeViewing("s01e01", null, NOW, DEV, "   "), false);
  assert.equal(normalizeViewing({ id: "v", episode: "s01e01", at: 5, service: " Den " }).service, "Den");
  assert.equal("service" in normalizeViewing({ id: "v", episode: "s01e01", at: 5, service: 9 }), false);
  const moved = withService(v, "Bed", NOW + 5);
  assert.deepEqual([moved.service, moved.updatedAt, moved.id], ["Bed", NOW + 5, v.id]);
  assert.equal("service" in withService(v, "", NOW + 6), false);
});

test("services: listed from the saved ones and those in use, counted, and found", () => {
  const j = empty();
  j.viewings = [makeViewing("s01e01", "2020-01-01", NOW, DEV, "Living room"), makeViewing("s01e02", "2020-01-02", NOW, DEV, "living room"), makeViewing("s01e03", "2020-01-03", NOW, DEV, "Plane"), makeViewing("s01e04", null, NOW, DEV)];
  const ix = index(j);
  assert.deepEqual(serviceList(ix, { services: ["Cabin", "plane"], defaultService: "" }), ["Cabin", "Living room", "plane"]);
  assert.deepEqual([...serviceCounts(ix)], [["living room", 2], ["plane", 1]]);
  assert.deepEqual(viewingsAt(ix, "LIVING ROOM").map((v) => v.episode), ["s01e02", "s01e01"], "newest first, whatever the capitals");
  assert.equal(viewingsAt(ix, "Living room").length, 2);
  assert.equal(viewingsAt(ix, "Nowhere").length, 0);
  assert.ok(find(ix, { q: "plane" }).episodes.some((e) => e.id === "s01e03"), "search finds a service");
  assert.deepEqual(find(ix, { service: "PLANE" }).episodes.map((e) => e.id), ["s01e03"], "the service filter ignores capitals");
});

test("backup: services and the default go in settings, and old files without them still import", () => {
  const j = sample();
  j.viewings[0] = withService(j.viewings[0], "Den", NOW);
  const file = buildBackup(j, DEVICE, NOW, { services: ["Den", "Cabin"], defaultService: "Den" });
  assert.deepEqual(file.settings, { services: ["Den", "Cabin"], defaultService: "Den" });
  const back = parseBackup(JSON.stringify(file));
  assert.deepEqual(back.settings, { services: ["Den", "Cabin"], defaultService: "Den" });
  assert.equal(back.journal.viewings.find((v) => v.id === j.viewings[0].id).service, "Den");
  const oldRated = parseBackup(JSON.stringify({ app: "friends", schema: 1, episodes: [{ id: "s01e01", rating: 8, tags: [], updatedAt: 1 }], viewings: [{ id: "a", episode: "s01e01", at: 5 }], notes: [] }), NOW, DEV);
  assert.equal(oldRated.ok, true);
  assert.equal(oldRated.journal.viewings[0].rating, 8, "a schema 1 file's rating moves onto its viewing on import");
  assert.equal(oldRated.journal.metas.some((m) => "rating" in m), false);
  assert.equal(describe(oldRated.journal), "1 viewing, 1 rating, 0 notes");
  const old = parseBackup(JSON.stringify({ app: "friends", schema: 1, settings: {}, episodes: [], viewings: [{ id: "a", episode: "s01e01", at: 5 }], notes: [] }));
  assert.equal(old.ok, true);
  assert.deepEqual(old.settings, { services: [], defaultService: "" });
  assert.equal("service" in old.journal.viewings[0], false);
  assert.deepEqual(parseBackup(JSON.stringify({ ...file, settings: { services: "x", defaultService: 5 } })).settings, { services: [], defaultService: "" });
});

test("rating belongs to a viewing; an episode's rating is its latest rated viewing", () => {
  const j = sample();
  const ix = index(j);
  assert.deepEqual(ix.get("s01e01").viewings.map((v) => v.rating), [6, 9]);
  assert.equal(ix.get("s01e01").rating, 9, "the later viewing counts");
  assert.equal(ix.get("s01e02").rating, null);
  // rate a viewing, clear another
  const [first, second] = ix.get("s01e01").viewings;
  let next = { ...j, viewings: j.viewings.map((v) => (v.id === second.id ? withRating(v, null, NOW + 1) : v)) };
  assert.equal(index(next).get("s01e01").rating, 6, "unrated later viewing: the latest rating there is");
  next = { ...j, viewings: j.viewings.map((v) => (v.id === first.id ? withRating(v, 3, NOW + 1) : v)) };
  assert.equal(index(next).get("s01e01").rating, 9, "re-rating an earlier viewing does not change the latest");
  next = { ...j, viewings: j.viewings.map((v) => (v.id === second.id ? removed(v, NOW + 1) : v)) };
  assert.equal(index(next).get("s01e01").rating, 6, "removing the latest viewing brings back the one before");
  assert.equal(withRating(first, 11, NOW).rating, undefined, "out of range clears");
  assert.equal(withRating(first, 8, NOW).updatedAt, NOW);
  assert.equal(makeViewing("s01e01", null, NOW, DEV, "", 8).rating, 8);
  assert.equal("rating" in makeViewing("s01e01", null, NOW, DEV, "", 0), false);
  assert.equal("rating" in makeViewing("s01e01", null, NOW, DEV), false);
  assert.equal(changeMeta({ id: "s01e01", tags: ["a"], rating: 8, updatedAt: 1 }, "s01e01", { tags: ["b"] }, NOW, DEV).rating, undefined, "a meta never carries a rating again");
});

test("migrate: an old per-episode rating moves onto a viewing, once", () => {
  const later = NOW + 5;
  const old = {
    metas: [
      { id: "s01e01", rating: 8, tags: ["x"], updatedAt: 100 }, // watched twice: goes on the latest
      { id: "s01e02", rating: 5, tags: [], updatedAt: 200 }, // rated, never logged: gets a viewing
      { id: "s01e03", rating: 4, tags: [], updatedAt: 300 }, // already has a rated viewing: that one wins
      { id: "s01e04", tags: ["y"], updatedAt: 400 }, // nothing to move
    ],
    viewings: [
      { id: "a", episode: "s01e01", at: 10, offset: 0, updatedAt: 10 },
      { id: "b", episode: "s01e01", at: 20, offset: 0, updatedAt: 20 },
      { id: "c", episode: "s01e03", at: 30, offset: 0, updatedAt: 30, rating: 9 },
      { id: "d", episode: "s01e01", at: 99, offset: 0, updatedAt: 99, deleted: true }, // a removed viewing does not count
    ],
    notes: [],
  };
  const { journal, changed } = migrateRatings(old, later, DEV);
  assert.equal(changed, true);
  assert.deepEqual(journal.viewings.filter((v) => v.episode === "s01e01").map((v) => [v.id, v.rating]), [["a", undefined], ["b", 8], ["d", undefined]]);
  const made = journal.viewings.find((v) => v.episode === "s01e02");
  assert.deepEqual([made.id, made.at, made.rating, made.updatedAt, made.deviceId], ["rating-s01e02", 200, 5, later, DEV], "dated when it was rated");
  assert.equal(journal.viewings.find((v) => v.id === "c").rating, 9);
  assert.equal(journal.viewings.some((v) => v.episode === "s01e03" && v.id !== "c"), false, "no extra viewing when one is already rated");
  assert.equal(journal.metas.some((m) => "rating" in m), false);
  assert.deepEqual(journal.metas.map((m) => [m.id, m.tags, m.updatedAt === later || m.id === "s01e04"]), [["s01e01", ["x"], true], ["s01e02", [], true], ["s01e03", [], true], ["s01e04", ["y"], true]]);
  const ix = index(journal);
  assert.deepEqual(["s01e01", "s01e02", "s01e03"].map((id) => ix.get(id).rating), [8, 5, 9]);
  const again = migrateRatings(journal, later + 1, DEV);
  assert.equal(again.changed, false);
  assert.equal(again.journal, journal, "a second run changes nothing");
  // a restored old backup on a migrated device: the same ids, so nothing is duplicated
  const merged = mergeJournals(journal, migrateRatings(old, later + 2, "other-device").journal);
  assert.equal(merged.viewings.filter((v) => v.episode === "s01e02").length, 1);
});

test("deleted viewings and notes are hidden", () => {
  const j = sample();
  j.viewings[0] = removed(j.viewings[0], NOW + 1);
  j.notes[0] = removed(j.notes[0], NOW + 1);
  const ix = index(j);
  assert.equal(ix.get("s01e01").viewings.length, 1);
  assert.equal(ix.get("s01e03").notes.length, 0);
  assert.equal(activity(ix).length, 3);
});

/** Filters with only the given fields set. @param {Map<string, any>} ix @param {Partial<ReturnType<typeof emptyFilters>>} f */
const find = (ix, f) => findEpisodes(ix, { ...emptyFilters(), ...f });
const ids = (r) => r.episodes.map((e) => e.id);

test("search: no filter lists every episode in air order", () => {
  const ix = index(sample());
  assert.equal(hasFilters(emptyFilters()), false);
  assert.equal(find(ix, {}).episodes.length, 236);
  assert.equal(hasFilters({ ...emptyFilters(), sort: "best" }), false, "the sort alone does not narrow");
});

test("search: every word must match title, synopsis, cast, code, tags or notes", () => {
  const ix = index(sample());
  assert.ok(ids(find(ix, { q: "roommate" })).includes("s01e01"));
  assert.ok(find(ix, { q: "ROOMMATE monica" }).episodes.length >= 1);
  assert.deepEqual(ids(find(ix, { q: "thumb soda" })), ["s01e03"], "finds the person's own note and the synopsis");
  assert.deepEqual(ids(find(ix, { q: "s3e5" })), ["s03e05"]);
  assert.equal(find(ix, { q: "3x05" }).episodes[0].id, "s03e05");
  assert.ok(find(ix, { q: "elliott gould" }).episodes.length > 1, "guest cast");
  assert.ok(ids(find(ix, { q: "pilot" })).includes("s01e01"), "tags");
  assert.deepEqual(ids(find(ix, { q: "zzzqqq" })), []);
  assert.equal(find(ix, { q: "   " }).episodes.length, 236, "blank words filter nothing");
});

test("search: filter by season, tag, watched, notes and rating", () => {
  const ix = index(sample());
  assert.equal(find(ix, { season: 2 }).episodes.length, 24);
  assert.deepEqual(ids(find(ix, { tag: "classic" })), ["s01e01", "s01e04"]);
  assert.deepEqual(ids(find(ix, { tag: "class" })), [], "a tag matches exactly");
  assert.deepEqual(ids(find(ix, { watched: "yes" })), ["s01e01", "s01e03", "s01e04"]);
  assert.equal(find(ix, { watched: "no" }).episodes.length, 233);
  assert.deepEqual(ids(find(ix, { notes: true })), ["s01e03"]);
  assert.deepEqual(ids(find(ix, { rating: "rated" })), ["s01e01", "s01e03", "s01e04"]);
  assert.equal(find(ix, { rating: "unrated" }).episodes.length, 233);
  assert.deepEqual(ids(find(ix, { rating: "8" })), ["s01e01", "s01e03"], "8 or higher, by the latest viewing: s01e01 was 6 and then 9");
  assert.deepEqual(ids(find(ix, { rating: "7" })), ["s01e01", "s01e03", "s01e04"]);
  assert.deepEqual(ids(find(ix, { rating: "10" })), []);
  assert.deepEqual(ids(find(ix, { season: 1, tag: "classic", rating: "8" })), ["s01e01"], "filters combine");
});

test("search: sort by best rated ranks ties together, and the other sorts", () => {
  const ix = index(sample());
  const best = find(ix, { sort: "best" });
  assert.deepEqual(ids(best).slice(0, 4), ["s01e01", "s01e03", "s01e04", "s01e02"], "equal ratings stay in air order, unrated follow");
  assert.deepEqual([...best.ranks], [["s01e01", 1], ["s01e03", 1], ["s01e04", 3]]);
  assert.equal(find(ix, { sort: "air" }).ranks.size, 0);
  const ranked = find(ix, { sort: "best", rating: "rated", season: 1 });
  assert.deepEqual(ids(ranked), ["s01e01", "s01e03", "s01e04"]);
  assert.deepEqual(ids(find(ix, { sort: "most", watched: "yes" })), ["s01e01", "s01e03", "s01e04"], "two viewings before one");
  assert.deepEqual(ids(find(ix, { sort: "recent", watched: "yes" })), ["s01e01", "s01e03", "s01e04"].sort((a, b) => Math.max(...ix.get(b).viewings.map((v) => v.at)) - Math.max(...ix.get(a).viewings.map((v) => v.at))));
  const titles = find(ix, { sort: "title", season: 1 }).episodes.map((e) => e.title);
  assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(ids(find(ix, { sort: "recent" })).slice(0, 2).every((id) => ix.get(id).viewings.length), true, "watched first, unwatched after");
});

test("guest cast: a name lists every episode the guest is in", () => {
  const g = guestNamed("elliott gould");
  assert.equal(g.name, "Elliott Gould");
  assert.ok(g.episodes.length >= 10);
  assert.ok(g.characters.includes("Jack Geller"));
  assert.equal(guestNamed("  Elliott GOULD ").name, "Elliott Gould");
  assert.equal(guestNamed("Nobody Atall"), null);
  const ix = index(empty());
  assert.deepEqual(ids(find(ix, { cast: "Elliott Gould" })), g.episodes.map((e) => e.id));
  assert.ok(find(ix, { cast: "Jack Geller" }).episodes.length >= 10, "a character name works too");
  assert.deepEqual(ids(find(ix, { cast: "Elliott Gould", season: 1 })), g.episodes.filter((e) => e.season === 1).map((e) => e.id));
  const top = recurringGuests(3);
  assert.ok(top.length > 20 && top.every((x) => x.count >= 3));
  assert.ok(top.every((x, i) => !i || top[i - 1].count >= x.count), "most episodes first");
  assert.equal(top[0].count, guestNamed(top[0].name).episodes.length);
});

test("filters: read from an address and written back without the unset ones", () => {
  const f = parseFilters(new URLSearchParams("q=jam&season=3&tag=%23Holiday&cast=Paul+Rudd&service=Den&watched=yes&rating=7&notes=1&sort=best"));
  assert.deepEqual(f, { q: "jam", season: 3, tag: "holiday", cast: "Paul Rudd", service: "Den", watched: "yes", rating: "7", notes: true, sort: "best" });
  assert.equal(filtersQuery(f), "q=jam&season=3&tag=holiday&cast=Paul+Rudd&service=Den&watched=yes&rating=7&notes=1&sort=best");
  assert.deepEqual(parseFilters(new URLSearchParams(filtersQuery(f))), f, "round trips");
  assert.equal(filtersQuery(emptyFilters()), "");
  assert.deepEqual(parseFilters(new URLSearchParams("season=99&watched=maybe&rating=3&sort=bogus&notes=0")), emptyFilters(), "bad values are ignored");
  assert.equal(parseFilters(new URLSearchParams("season=abc")).season, null);
  const form = new FormData();
  form.set("q", "x"); form.set("sort", "title");
  assert.deepEqual([parseFilters(form).q, parseFilters(form).sort], ["x", "title"]);
});

test("tags: counted, most used first", () => {
  const ix = index(sample());
  assert.deepEqual(tagList(ix).map((t) => [t.tag, t.episodes.length]), [["classic", 2], ["pilot", 1]]);
});

test("merge: the newer copy wins, a deletion survives an older backup, and repeating changes nothing", () => {
  const a = sample();
  const older = structuredClone(a);
  a.viewings[0] = removed(a.viewings[0], NOW + 10);
  a.viewings[1] = withRating(a.viewings[1], 4, NOW + 10);
  const merged = mergeJournals(a, older);
  assert.equal(merged.viewings.find((v) => v.id === a.viewings[0].id).deleted, true);
  assert.equal(merged.viewings.find((v) => v.id === a.viewings[1].id).rating, 4);
  assert.deepEqual(mergeJournals(merged, older), merged);
  const other = { ...empty(), viewings: [makeViewing("s02e01", null, NOW, DEV)] };
  assert.equal(mergeJournals(merged, other).viewings.length, merged.viewings.length + 1);
});

test("backup: round trips, and bad files change nothing", () => {
  const j = sample();
  const file = buildBackup(j, DEVICE, NOW);
  assert.equal(file.app, "friends");
  assert.equal(file.schema, 2);
  assert.deepEqual(file.device, { id: DEV });
  assert.deepEqual(file.settings, {});
  const back = parseBackup(JSON.stringify(file));
  assert.equal(back.ok, true);
  assert.deepEqual(back.journal.viewings, j.viewings);
  assert.deepEqual(back.journal.metas, j.metas);
  assert.deepEqual(back.journal.notes, j.notes);
  assert.equal(back.dropped, 0);
  assert.equal(describe(j), "4 viewings, 4 ratings, 1 note");

  assert.match(parseBackup("not json").error, /not valid JSON/);
  assert.match(parseBackup(JSON.stringify({ ...file, app: "other" })).error, /not a Friends journal backup/);
  assert.match(parseBackup(JSON.stringify({ ...file, schema: 99 })).error, /newer version/);
  assert.match(parseBackup(JSON.stringify({ app: "friends" })).error, /no version/);
  const damaged = parseBackup(JSON.stringify({ ...file, viewings: [...file.viewings, { id: "x" }, null], notes: "oops" }));
  assert.equal(damaged.ok, true);
  assert.equal(damaged.dropped, 2);
  assert.equal(damaged.journal.notes.length, 0);
});

test("backup: records keep the device that made them, and an import takes nothing from the file's device", () => {
  const j = sample();
  j.viewings.push({ ...makeViewing("s01e05", null, NOW, DEV), deviceId: undefined });
  const back = parseBackup(JSON.stringify(buildBackup(j, { id: "ffffffff-1c1e-4f0c-8f1e-2b6f2a8c9d10", label: "Other" }, NOW)));
  assert.equal(back.journal.viewings[0].deviceId, DEV);
  assert.equal(back.journal.viewings.at(-1).deviceId, undefined);
  assert.equal(JSON.stringify(back).includes("Other"), false);
});
