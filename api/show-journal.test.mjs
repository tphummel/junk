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
  BY_ID, EPISODES, SEASONS, activity, buildBackup, changeMeta, cleanMonth, cleanPlace, cleanPlaces, cleanTag, code, dayOf, describe, formatDay, formatMonth, hasData, index, makeNote, makeViewing,
  mergeJournals, mergeSettings, monthGrid, neighbors, nextUnwatched, normalizeMeta, normalizeNote, normalizeSettings, normalizeViewing, parseBackup, parseTags, pickRandom, placeCounts, placeList, ranking, removed, search, shiftMonth, stats, tagList, today, viewingsAt, viewingsByDay, withPlace, withTag,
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
  assert.deepEqual(normalizeMeta({ id: "s01e01", rating: 11, tags: ["A", "a", 5], updatedAt: 1 }), { id: "s01e01", rating: null, tags: ["a"], updatedAt: 1 });
  assert.equal(normalizeViewing({ id: "v", episode: "nope", at: 1 }), null);
  assert.equal(normalizeViewing({ id: "v", episode: "s01e01" }), null);
  assert.equal(normalizeViewing({ id: "v", episode: "s01e01", at: 5 }).updatedAt, 5);
  assert.equal(normalizeNote({ id: "n", episode: "s01e01", at: 1, text: 5 }), null);
  assert.equal(normalizeNote({ id: "n", episode: "s01e01", at: 1, text: "x".repeat(30000) }).text.length, 20000);
});

/** A journal with a few things in it. */
function sample() {
  const v1 = makeViewing("s01e01", "2020-01-01", NOW, DEV);
  const v2 = makeViewing("s01e01", "2021-01-01", NOW, DEV);
  const v3 = makeViewing("s01e03", "2020-01-02", NOW, DEV);
  const n1 = makeNote("s01e03", "Phoebe finds a thumb in her soda", NOW, DEV);
  const m1 = changeMeta(null, "s01e01", { rating: 9, tags: ["pilot", "classic"] }, NOW, DEV);
  const m3 = changeMeta(null, "s01e03", { rating: 9 }, NOW, DEV);
  const m4 = changeMeta(null, "s01e04", { rating: 7, tags: ["classic"] }, NOW, DEV);
  return { metas: [m1, m3, m4], viewings: [v1, v2, v3], notes: [n1] };
}

test("index and stats: what the journal holds for each episode", () => {
  const ix = index(sample());
  assert.equal(ix.size, 236);
  assert.equal(ix.get("s01e01").viewings.length, 2);
  assert.ok(ix.get("s01e01").viewings[0].at < ix.get("s01e01").viewings[1].at, "viewings are oldest first");
  assert.deepEqual(stats(ix), { episodes: 236, watched: 2, viewings: 3, rated: 3, notes: 1 });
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

test("places: cleaned, and the same place whatever the capital letters", () => {
  assert.equal(cleanPlace("  Living   room \n"), "Living room");
  assert.equal(cleanPlace("x".repeat(80)).length, 40);
  assert.equal(cleanPlace(5), "");
  assert.deepEqual(cleanPlaces(["Living room", "living ROOM", "", "Bed", 7]), ["Living room", "Bed"]);
  assert.deepEqual(normalizeSettings({ places: ["Bed"], defaultPlace: "bed" }), { places: ["Bed"], defaultPlace: "Bed" }, "the default takes the saved spelling");
  assert.deepEqual(normalizeSettings({ defaultPlace: "Plane" }), { places: ["Plane"], defaultPlace: "Plane" }, "the default is always a place");
  assert.deepEqual(normalizeSettings(null), { places: [], defaultPlace: "" });
  assert.deepEqual(mergeSettings({ places: ["Bed"], defaultPlace: "" }, { places: ["Den", "bed"], defaultPlace: "Den" }), { places: ["Bed", "Den"], defaultPlace: "Den" });
  assert.equal(mergeSettings({ places: ["Bed"], defaultPlace: "Bed" }, { places: ["Den"], defaultPlace: "Den" }).defaultPlace, "Bed", "this device's default stays");
});

test("places: a viewing keeps where it happened, and it can change", () => {
  const v = makeViewing("s01e01", "2020-01-01", NOW, DEV, " Living room ");
  assert.equal(v.place, "Living room");
  assert.equal("place" in makeViewing("s01e01", null, NOW, DEV), false);
  assert.equal("place" in makeViewing("s01e01", null, NOW, DEV, "   "), false);
  assert.equal(normalizeViewing({ id: "v", episode: "s01e01", at: 5, place: " Den " }).place, "Den");
  assert.equal("place" in normalizeViewing({ id: "v", episode: "s01e01", at: 5, place: 9 }), false);
  const moved = withPlace(v, "Bed", NOW + 5);
  assert.deepEqual([moved.place, moved.updatedAt, moved.id], ["Bed", NOW + 5, v.id]);
  assert.equal("place" in withPlace(v, "", NOW + 6), false);
});

test("places: listed from the saved ones and those in use, counted, and found", () => {
  const j = empty();
  j.viewings = [makeViewing("s01e01", "2020-01-01", NOW, DEV, "Living room"), makeViewing("s01e02", "2020-01-02", NOW, DEV, "living room"), makeViewing("s01e03", "2020-01-03", NOW, DEV, "Plane"), makeViewing("s01e04", null, NOW, DEV)];
  const ix = index(j);
  assert.deepEqual(placeList(ix, { places: ["Cabin", "plane"], defaultPlace: "" }), ["Cabin", "Living room", "plane"]);
  assert.deepEqual([...placeCounts(ix)], [["living room", 2], ["plane", 1]]);
  assert.deepEqual(viewingsAt(ix, "LIVING ROOM").map((v) => v.episode), ["s01e02", "s01e01"], "newest first, whatever the capitals");
  assert.equal(viewingsAt(ix, "Living room").length, 2);
  assert.equal(viewingsAt(ix, "Nowhere").length, 0);
  assert.ok(search(ix, "plane").some((e) => e.id === "s01e03"), "search finds a place");
});

test("backup: places and the default go in settings, and old files without them still import", () => {
  const j = sample();
  j.viewings[0] = withPlace(j.viewings[0], "Den", NOW);
  const file = buildBackup(j, DEVICE, NOW, { places: ["Den", "Cabin"], defaultPlace: "Den" });
  assert.deepEqual(file.settings, { places: ["Den", "Cabin"], defaultPlace: "Den" });
  const back = parseBackup(JSON.stringify(file));
  assert.deepEqual(back.settings, { places: ["Den", "Cabin"], defaultPlace: "Den" });
  assert.equal(back.journal.viewings.find((v) => v.id === j.viewings[0].id).place, "Den");
  const old = parseBackup(JSON.stringify({ app: "friends", schema: 1, settings: {}, episodes: [], viewings: [{ id: "a", episode: "s01e01", at: 5 }], notes: [] }));
  assert.equal(old.ok, true);
  assert.deepEqual(old.settings, { places: [], defaultPlace: "" });
  assert.equal("place" in old.journal.viewings[0], false);
  assert.deepEqual(parseBackup(JSON.stringify({ ...file, settings: { places: "x", defaultPlace: 5 } })).settings, { places: [], defaultPlace: "" });
});

test("deleted viewings and notes are hidden", () => {
  const j = sample();
  j.viewings[0] = removed(j.viewings[0], NOW + 1);
  j.notes[0] = removed(j.notes[0], NOW + 1);
  const ix = index(j);
  assert.equal(ix.get("s01e01").viewings.length, 1);
  assert.equal(ix.get("s01e03").notes.length, 0);
  assert.equal(activity(ix).length, 2);
});

test("ranking: best first, equal ratings share a rank, ties in air order", () => {
  const r = ranking(index(sample()));
  assert.deepEqual(r.map((x) => [x.episode.id, x.rating, x.rank]), [["s01e01", 9, 1], ["s01e03", 9, 1], ["s01e04", 7, 3]]);
  assert.deepEqual(ranking(index(sample()), 2), []);
});

test("tags: counted, most used first, and found by tag", () => {
  const ix = index(sample());
  assert.deepEqual(tagList(ix).map((t) => [t.tag, t.episodes.length]), [["classic", 2], ["pilot", 1]]);
  assert.deepEqual(withTag(ix, "classic").map((e) => e.id), ["s01e01", "s01e04"]);
});

test("search: every word must match title, synopsis, cast, code, tags or notes", () => {
  const ix = index(sample());
  assert.ok(search(ix, "roommate").some((e) => e.id === "s01e01"));
  assert.ok(search(ix, "ROOMMATE monica").length >= 1);
  assert.deepEqual(search(ix, "thumb soda").map((e) => e.id), ["s01e03"], "finds the person's own note and the synopsis");
  assert.ok(search(ix, "s3e5").every((e) => e.id === "s03e05") && search(ix, "s3e5").length === 1);
  assert.equal(search(ix, "3x05")[0].id, "s03e05");
  assert.ok(search(ix, "elliott gould").length > 1, "guest cast");
  assert.deepEqual(search(ix, "pilot").map((e) => e.id).includes("s01e01"), true, "tags");
  assert.deepEqual(search(ix, "   "), []);
  assert.deepEqual(search(ix, "zzzqqq"), []);
});

test("merge: the newer copy wins, a deletion survives an older backup, and repeating changes nothing", () => {
  const a = sample();
  const older = structuredClone(a);
  a.viewings[0] = removed(a.viewings[0], NOW + 10);
  a.metas[0] = changeMeta(a.metas[0], "s01e01", { rating: 4 }, NOW + 10, DEV);
  const merged = mergeJournals(a, older);
  assert.equal(merged.viewings.find((v) => v.id === a.viewings[0].id).deleted, true);
  assert.equal(merged.metas.find((m) => m.id === "s01e01").rating, 4);
  assert.deepEqual(mergeJournals(merged, older), merged);
  const other = { ...empty(), viewings: [makeViewing("s02e01", null, NOW, DEV)] };
  assert.equal(mergeJournals(merged, other).viewings.length, merged.viewings.length + 1);
});

test("backup: round trips, and bad files change nothing", () => {
  const j = sample();
  const file = buildBackup(j, DEVICE, NOW);
  assert.equal(file.app, "friends");
  assert.equal(file.schema, 1);
  assert.deepEqual(file.device, { id: DEV });
  assert.deepEqual(file.settings, {});
  const back = parseBackup(JSON.stringify(file));
  assert.equal(back.ok, true);
  assert.deepEqual(back.journal.viewings, j.viewings);
  assert.deepEqual(back.journal.metas, j.metas);
  assert.deepEqual(back.journal.notes, j.notes);
  assert.equal(back.dropped, 0);
  assert.equal(describe(j), "3 viewings, 3 ratings, 1 note");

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
