// Tests for the pure logic of web/deckard/logic.js (days, stamps, progress, backups). Fixtures are made-up data.
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_STAMP, FORMAT, cardChecksum, completion, isWeekday, MAX_IMAGE_BYTES, SEARCH_MAX, searchCards, itemChoices, itemHistory, itemType, linkParts, sectionChoices, sectionHistory, isSectionKey, sectionMarkdown, sectionCsv, sectionJson, itemMarkdown, itemCsv, itemJson, itemFileName, imageBytes, imageNote, isImageValue, isFilled, makeImage, INTERACTIONS, addInputType, inputKind, inputSummary, ORIGINS, markImported, TRACK_DAYS, TYPING_GAP_MS, TYPED_MAX_DELTA, inTrackingWindow, addAttention, recordView, UNLOCK_MS, isUnlocked, buildCardExport, cardFileName, cardJson, cardMarkdown, cardText, LOCK_DAYS, daysBetween, isLocked, addChoice, canonChoice, setChoices, addDays, addRoll, rollDie, addEntry, updateEntry, ago, allItems, backupDue, bumpInteraction, buildExport, buildStampExport, dateKey, editValue, getValue, hasContent, interactionTotal, isDateKey, makeLoc, withLoc,
  makeDay, mergeDays, move, addTally, undoLast, makeDevice, withDevice, withPlace, withSun, addCheckpoint, addDeal, isUuid, isEmoji, emojiFor, withEmoji, setStar, makeCheckpoint, MAX_CHECKPOINTS, normalizeDay, normalizeStamp, parseChoices, parseImport, parseStampImport, removeEntry, restamp,
  richness, dayShift, shiftMark, setValue, stats, stampExportName, stampId, stampGroups, stampHue,
} from "../web/deckard/logic.js";
import { MODES, renderView, changeOf, diffChars, countChange, shiftTag } from "../web/deckard/views.js";
import { cardHtml, cardSvg, esc, htmlH } from "../web/deckard/cardfile.js";
import { DECK, RANKS, SUITS, cardFace, cardName, dealCard, isCard, isRed } from "../web/deckard/deck.js";
import { clampMonth, monthDays, monthLabel, monthOf, monthWeeks, shiftMonth } from "../web/deckard/calendar.js";
import { EMOJI } from "../web/deckard/emoji.js";
import { dateFacts, dayOfYear, dayPart, describeFacts, isoWeek, moonPhase, describeCheckpoint, deviceText, locText, distanceKm, distanceText, noonOf, placeSun, season, sunTimes, zoneFacts, zoneText } from "../web/deckard/sky.js";

const T0 = Date.UTC(2027, 0, 1, 12);
const SID = stampId(DEFAULT_STAMP); // what every card made from the starting stamp notes
const item = (id) => allItems(DEFAULT_STAMP).find((i) => i.id === id);
const day = (key = "2027-01-01") => makeDay(key, DEFAULT_STAMP, T0, 0);

test("date keys respect the UTC offset", () => {
  assert.equal(dateKey(Date.UTC(2027, 0, 1, 2), -300), "2026-12-31");
  assert.equal(dateKey(Date.UTC(2027, 0, 1, 2), 0), "2027-01-01");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.ok(isDateKey("2027-01-01") && !isDateKey("2027-02-30") && !isDateKey("x"));
});

test("a new day is a blank snapshot of the stamp", () => {
  const d = day();
  assert.deepEqual(d.values, {});
  assert.deepEqual(d.log, []);
  assert.deepEqual(d.stamp, DEFAULT_STAMP);
  assert.notEqual(d.stamp, DEFAULT_STAMP);
  assert.deepEqual(stats(d), { richness: 0, words: 0, edits: 0 });
  assert.equal(hasContent(d), false);
});

test("single line and text area are separate types that behave alike in the data", () => {
  const t = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "l", type: "line", label: "Line" }, { id: "a", type: "text", label: "Area" }] }] });
  const [line, area] = t.sections[0].items;
  assert.deepEqual([line.type, area.type], ["line", "text"]);
  let d = makeDay("2027-01-01", t, T0, 0);
  assert.equal(getValue(d, line), "");
  d = editValue(d, line, "one line", T0, 0);
  d = editValue(d, area, "two\nlines", T0 + 1, 0);
  assert.equal(richness(d), 17);
  assert.equal(hasContent(d), true);
  // typing in a single line is also one edit per burst
  let typed = makeDay("2027-01-01", t, T0, 0);
  for (const [i, v] of ["a", "ab", "abc"].entries()) typed = editValue(typed, line, v, T0 + i * 1000, 0);
  assert.equal(typed.log.length, 1);
  assert.equal(typed.log[0].type, "line");
  const back = parseImport(JSON.stringify(buildExport(t, [d], T0))).days[0];
  assert.deepEqual(back.values, { l: "one line", a: "two\nlines" });
  const md = cardMarkdown(d);
  assert.match(md, /\*\*Line\*\* one line\n/); // a line reads inline
  assert.match(md, /\*\*Area\*\*\n> two\n> lines/); // an area is quoted
  assert.match(cardText(d), /Line: one line\n/);
  assert.match(cardMarkdown(makeDay("2027-01-01", t, T0, 0)), /\*\*Line\*\* _\(nothing\)_/);
  assert.equal(normalizeDay({ ...d, values: { l: 5, a: "ok" } }).values.l, undefined); // wrong shape dropped
});

test("richness counts typed characters in text and entries, nothing else", () => {
  let d = day();
  d = editValue(d, item("dream"), "flying 🦅", T0, 0); // 8 characters, the emoji counts once
  d = editValue(d, item("weight"), true, T0 + 1, 0);
  d = addEntry(d, item("done"), "abc", T0 + 2, 0);
  d = addEntry(d, item("learn"), "de", T0 + 3, 0);
  assert.equal(richness(d), 13);
  assert.deepEqual(stats(d), { richness: 13, words: 4, edits: 4 });
  assert.equal(hasContent(d), true);
});

test("edit log: every user edit is recorded with before and after", () => {
  let d = day();
  d = editValue(d, item("weight"), true, T0, -300);
  d = editValue(d, item("weight"), true, T0 + 1, -300); // same value: nothing logged
  d = editValue(d, item("weight"), false, T0 + 2, -300);
  assert.equal(d.log.length, 2);
  assert.deepEqual(d.log.map((e) => [e.kind, e.type, e.prev, e.value, e.item]), [["set", "checkbox", false, true, "weight"], ["set", "checkbox", true, false, "weight"]]);
  assert.equal(d.log[0].offset, -300);
  assert.equal(d.log[0].label, "⚖️ Measure Weight");
  d = addEntry(d, item("done"), "x", T0 + 3, 0);
  const entryId = d.values.done[0].id;
  d = removeEntry(d, item("done"), entryId, T0 + 4, 0);
  assert.deepEqual(d.log.slice(2).map((e) => [e.kind, e.value?.text, e.prev?.text]), [["add", "x", undefined], ["remove", undefined, "x"]]);
  assert.equal(removeEntry(d, item("done"), "nope", T0 + 5, 0), d);
});

test("typing is one edit per burst, and a burst that ends where it began is not an edit", () => {
  let d = day();
  for (const [i, v] of ["h", "he", "hel", "hello"].entries()) d = editValue(d, item("dream"), v, T0 + i * 1000, 0);
  assert.equal(d.log.length, 1);
  assert.deepEqual([d.log[0].prev, d.log[0].value], ["", "hello"]);
  d = editValue(d, item("dream"), "hello!", T0 + 120000, 0); // pause: new edit
  assert.equal(d.log.length, 2);
  assert.equal(d.log[1].prev, "hello");
  d = editValue(d, item("dream"), "hello", T0 + 121000, 0); // back to where the burst began
  assert.equal(d.log.length, 1);
  d = editValue(d, item("scratch-text"), "x", T0 + 122000, 0);
  d = editValue(d, item("dream"), "hey", T0 + 123000, 0); // other item in between: no merge
  assert.equal(d.log.length, 3);
});

test("single and multi choice values", () => {
  const t = { sections: [{ id: "s", title: "S", items: [{ id: "m", type: "single", label: "Mood", choices: ["a", "b"] }, { id: "x", type: "multi", label: "X", choices: ["a", "b"] }] }] };
  let d = makeDay("2027-01-01", t, T0, 0);
  d = editValue(editValue(d, t.sections[0].items[0], "b", T0, 0), t.sections[0].items[1], ["a", "b"], T0, 0);
  assert.deepEqual([d.values.m, d.values.x, d.log.length], ["b", ["a", "b"], 2]);
  assert.equal(richness(d), 0);
  d = editValue(editValue(d, t.sections[0].items[0], "", T0, 0), t.sections[0].items[1], [], T0, 0);
  assert.equal(hasContent(makeDay("2027-01-01", t, T0, 0)), false);
  assert.equal(d.log.length, 4);
});

test("entries are timestamped, trimmed, and removable", () => {
  let d = addEntry(day(), item("done"), "  shipped it ", T0, -300);
  d = addEntry(d, item("done"), "   ", T0 + 1, -300);
  const [e] = getValue(d, item("done"));
  assert.equal(getValue(d, item("done")).length, 1);
  assert.deepEqual([e.text, e.at, e.offset], ["shipped it", T0, -300]);
  d = removeEntry(d, item("done"), e.id, T0 + 2, 0);
  assert.equal(getValue(d, item("done")).length, 0);
});

test("changing an item's type hides its old value instead of breaking", () => {
  let d = setValue(day(), "weight", true, T0);
  const t = normalizeStamp({ sections: [{ id: "morning", items: [{ id: "weight", type: "text", label: "Weight" }] }] });
  d = restamp(d, t, T0 + 1);
  assert.equal(getValue(d, allItems(d.stamp)[0]), "");
  assert.equal(d.values.weight, true); // still stored if the type goes back
});

test("normalizeStamp repairs ids, drops bad items, cleans choices", () => {
  const t = normalizeStamp({
    sections: [{ id: "a", title: " A ", items: [
      { id: "i", type: "single", label: "L", choices: ["x", " x ", "", "y", 5] },
      { id: "i", type: "bogus", label: "no" },
      { id: "i", type: "note", label: "N", text: "t" },
    ] }, null],
  });
  assert.equal(t.sections.length, 1);
  assert.equal(t.sections[0].title, "A");
  assert.deepEqual(t.sections[0].items[0].choices, ["x", "y"]);
  const ids = t.sections[0].items.map((i) => i.id);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(normalizeStamp("nope"), null);
  assert.deepEqual(parseChoices("a\n\n b \na"), ["a", "b"]);
});

test("move swaps neighbours and ignores out-of-range", () => {
  assert.deepEqual(move([1, 2, 3], 0, 1), [2, 1, 3]);
  assert.deepEqual(move([1, 2, 3], 0, -1), [1, 2, 3]);
  assert.deepEqual(move([1, 2, 3], 2, 1), [1, 2, 3]);
});

test("mergeDays keeps the later edit and is idempotent", () => {
  const a = setValue(day("2027-01-01"), "dream", "old", T0 + 10);
  const b = setValue(day("2027-01-01"), "dream", "new", T0 + 20);
  const c = day("2027-01-02");
  const merged = mergeDays([a], [b, c]);
  assert.deepEqual(merged.map((d) => d.id), ["2027-01-01", "2027-01-02"]);
  assert.equal(merged[0].values.dream, "new");
  assert.deepEqual(mergeDays(merged, merged), merged);
  assert.equal(mergeDays([b], [a])[0].values.dream, "new");
});

test("export then import round-trips", () => {
  let d = setValue(day(), "dream", "flying", T0 + 5);
  d = addEntry(d, item("learn"), "tests help", T0 + 6, 0);
  const file = JSON.stringify(buildExport(DEFAULT_STAMP, [d], T0));
  const r = parseImport(file);
  assert.ok(r.ok);
  assert.deepEqual(r.days, [d]);
  assert.deepEqual(r.stamp, DEFAULT_STAMP);
  const out = buildExport(DEFAULT_STAMP, [d], T0);
  assert.deepEqual([out.app, out.schema, out.exportedAt], ["deckard", FORMAT, "2027-01-01T12:00:00.000Z"]);
});

test("the full backup carries the stamp and edit logs; format 1 backups still import", () => {
  const d = editValue(day(), item("dream"), "x", T0, 0);
  const r = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T0)));
  assert.equal(r.days[0].log.length, 1);
  assert.deepEqual(r.stamp, DEFAULT_STAMP);
  const { log, ...v1day } = d;
  const old = parseImport(JSON.stringify({ app: "deckard", schema: 1, settings: { stamp: DEFAULT_STAMP }, days: [v1day] }));
  assert.ok(old.ok);
  assert.deepEqual(old.days[0].log, []);
});

test("stamp-only files round-trip, and full backups can supply a stamp", () => {
  const t = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "i", type: "multi", label: "L", choices: ["a", "b"] }] }] });
  const file = buildStampExport(t, T0);
  assert.deepEqual([file.app, file.kind, file.exportedAt], ["deckard", "stamp", "2027-01-01T12:00:00.000Z"]);
  assert.equal(stampExportName(T0), "deckard-stamp-2027-01-01.json");
  assert.deepEqual(parseStampImport(JSON.stringify(file)).stamp, t);
  assert.deepEqual(parseStampImport(JSON.stringify(buildExport(t, [], T0))).stamp, t);
  assert.match(parseImport(JSON.stringify(file)).error, /only a stamp/);
  assert.equal(parseStampImport(JSON.stringify({ app: "other", schema: 1 })).ok, false);
  assert.match(parseStampImport(JSON.stringify({ app: "deckard", schema: 20, settings: {} })).error, /newer/);
  assert.match(parseStampImport(JSON.stringify({ app: "deckard", schema: 1, settings: {} })).error, /no stamp/);
  assert.equal(parseStampImport("{").ok, false);
});

test("interactions are counts only, and survive a backup round trip", () => {
  let d = day();
  assert.deepEqual(d.meta.interactions, {});
  for (const k of ["taps", "taps", "taps", "scrolls", "focuses"]) d = bumpInteraction(d, k);
  assert.deepEqual(d.meta.interactions, { taps: 3, scrolls: 1, focuses: 1 });
  assert.equal(interactionTotal(d), 5);
  assert.equal(d.updatedAt, T0); // counting is not an edit
  assert.ok(Object.keys(INTERACTIONS).includes("keys"));
  const r = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T0)));
  assert.deepEqual(r.days[0].meta.interactions, { taps: 3, scrolls: 1, focuses: 1 });
  const junk = normalizeDay({ ...d, meta: { views: 0, interactions: { taps: -1, scrolls: 1.5, keys: 4, bogus: 9, opens: 2 } } });
  assert.deepEqual(junk.meta.interactions, { keys: 4 });
  const { meta, ...v4 } = d; // format 3 and 4 kept the counts on the card itself
  assert.deepEqual(normalizeDay({ ...v4, interactions: { taps: 3, scrolls: 1 } }).meta.interactions, { taps: 3, scrolls: 1 });
  assert.equal("interactions" in normalizeDay({ ...v4, interactions: { taps: 3 } }), false);
});

test("location: rounded, validated, optional accuracy, attached once", () => {
  assert.deepEqual(makeLoc(40.12345678, -74.98765432, 14.6), { lat: 40.123457, lon: -74.987654, acc: 15 });
  assert.deepEqual(makeLoc(40, -74, NaN), { lat: 40, lon: -74 });
  assert.deepEqual(makeLoc(40, -74, -1), { lat: 40, lon: -74 });
  assert.equal(makeLoc(91, 0), null);
  assert.equal(makeLoc(0, 181), null);
  assert.equal(makeLoc("1", 2), null);
  const d = withLoc(day(), makeLoc(1, 2, 3), T0 + 1);
  assert.deepEqual(d.loc, { lat: 1, lon: 2, acc: 3 });
  assert.equal(withLoc(d, makeLoc(9, 9), T0 + 2), d); // first edit only
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T0))).days[0];
  assert.deepEqual(back.loc, { lat: 1, lon: 2, acc: 3 });
  assert.equal("loc" in day(), false);
  assert.equal("loc" in normalizeDay({ ...day(), loc: { lat: "x", lon: 1 } }), false);
});

test("dice: each roll is recorded with its time, logged, and validated", () => {
  const die = { id: "die", type: "dice", label: "Fidget", sides: 6 };
  const t = normalizeStamp({ sections: [{ id: "s", title: "S", items: [die, { id: "d20", type: "dice", label: "d20", sides: 20 }, { id: "bad", type: "dice", label: "bad", sides: 1 }] }] });
  assert.deepEqual(t.sections[0].items.map((i) => i.sides), [6, 20, 6]); // an impossible die falls back to d6
  const [d6, d20] = t.sections[0].items;
  let d = makeDay("2027-01-01", t, T0, 0);
  assert.deepEqual(getValue(d, d6), []);
  d = addRoll(d, d6, 4, T0 + 1000, -300);
  d = addRoll(d, d6, 1, T0 + 2000, -300);
  assert.equal(addRoll(d, d6, 7, T0 + 3000, 0), d); // not a face of a d6
  assert.equal(addRoll(d, d6, 0, T0 + 3000, 0), d);
  assert.equal(addRoll(d, d6, 2.5, T0 + 3000, 0), d);
  const rolls = getValue(d, d6);
  assert.deepEqual(rolls.map((r) => [r.n, r.at, r.offset]), [[4, T0 + 1000, -300], [1, T0 + 2000, -300]]);
  assert.deepEqual(d.log.map((e) => [e.kind, e.type, e.value.n]), [["add", "dice", 4], ["add", "dice", 1]]);
  assert.equal(richness(d), 0);
  assert.equal(hasContent(d), true);
  d = addRoll(d, d20, 17, T0 + 4000, 0);
  const back = parseImport(JSON.stringify(buildExport(t, [d], T0))).days[0];
  assert.deepEqual(getValue(back, d6), rolls);
  assert.equal(getValue(back, d20)[0].n, 17);
  const forged = normalizeDay({ ...d, values: { die: [{ n: 9, at: T0 }, { n: 3, at: T0 }, { n: 2 }] } });
  assert.deepEqual(forged.values.die.map((r) => r.n), [3]);
});

test("rollDie covers every face, and only those", () => {
  assert.equal(rollDie(6, () => 0), 1);
  assert.equal(rollDie(6, () => 0.999999), 6);
  assert.equal(rollDie(20, () => 0.5), 11);
  const seen = new Set(Array.from({ length: 2000 }, () => rollDie(6)));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 6]);
});

test("the starting stamp ends with a die and has an add-as-you-go tag item", () => {
  const sections = DEFAULT_STAMP.sections;
  assert.equal(sections.at(-1).items.at(-1).type, "dice");
  assert.equal(sections.at(-1).items.at(-1).sides, 6);
  assert.ok(allItems(DEFAULT_STAMP).some((i) => i.type === "tags"));
  assert.deepEqual(normalizeStamp(DEFAULT_STAMP), DEFAULT_STAMP); // survives a round trip unchanged
});

test("tags: options can be added on the fly, are stored per card, and picked values survive", () => {
  assert.deepEqual(addChoice(["a"], "  b "), ["a", "b"]);
  assert.deepEqual(addChoice(["Work"], "work"), ["Work"]); // same option, ignoring case
  assert.deepEqual(addChoice(["a"], "   "), ["a"]);
  assert.equal(canonChoice(["Work"], " WORK "), "Work");
  assert.equal(canonChoice(["Work"], "play"), "play");
  const tags = item("tags");
  let d = day();
  d = setChoices(d, "tags", ["Work", "Rest"], T0 + 1);
  assert.deepEqual(allItems(d.stamp).find((i) => i.id === "tags").choices, ["Work", "Rest"]);
  assert.deepEqual(item("tags").choices, []); // the shared stamp is untouched
  d = editValue(d, allItems(d.stamp).find((i) => i.id === "tags"), ["Rest"], T0 + 2, 0);
  assert.deepEqual(d.values.tags, ["Rest"]);
  assert.equal(d.log[0].type, "tags");
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T0))).days[0];
  assert.deepEqual(allItems(back.stamp).find((i) => i.id === "tags").choices, ["Work", "Rest"]);
  assert.deepEqual(back.values.tags, ["Rest"]);
  assert.deepEqual(getValue(day(), tags), []);
});

test("cards older than 3 days are locked; the 3rd day back is still open", () => {
  assert.equal(LOCK_DAYS, 3);
  assert.equal(daysBetween("2027-01-01", "2027-01-04"), 3);
  assert.equal(isLocked("2027-01-01", "2027-01-01"), false);
  assert.equal(isLocked("2027-01-01", "2027-01-02"), false); // yesterday
  assert.equal(isLocked("2027-01-01", "2027-01-04"), false); // 3 days ago
  assert.equal(isLocked("2027-01-01", "2027-01-05"), true); // 4 days ago
  assert.equal(isLocked("2026-12-15", "2027-01-20"), true); // across a year boundary
  assert.equal(isLocked("2027-03-01", "2027-03-31"), true);
  assert.equal(isLocked("2027-02-28", "2027-03-03"), false); // 3 days across a short month
  assert.equal(isLocked("2027-02-28", "2027-03-04"), true);
});

const exportDay = () => {
  const T = Date.UTC(2027, 0, 1, 18, 12, 24); // 1:12:24 PM at UTC-5
  let d = makeDay("2027-01-01", DEFAULT_STAMP, T, -300);
  d = editValue(d, item("scratch-text"), "line one\nline two", T, -300);
  d = editValue(d, item("weight"), true, T, -300);
  d = addEntry(d, item("done"), "shipped it", T + 60000, -300);
  d = addRoll(d, item("die"), 4, T + 5000, -300);
  return { T, d: { ...d, loc: makeLoc(40.7127753, -74.0059728, 12), meta: { views: 5, interactions: { taps: 3 } } } };
};

test("a card exports as markdown and text for reading, without location or counts", () => {
  const { d } = exportDay();
  const md = cardMarkdown(d);
  assert.match(md, /^# Friday, January 1, 2027\n/);
  assert.match(md, /## ✏️ Scratch Area\n\n\*\*Scratch\*\*\n> line one\n> line two/);
  assert.match(md, /- \[x\] ⚖️ Measure Weight\n- \[ \] 🦷 Brush Teeth/); // a run of checkboxes is one list
  assert.match(md, /- 1:13 PM · shipped it/);
  assert.match(md, /\*\*🎲 Roll \(d6\)\*\*\n- 1:12:29 PM · 4/);
  assert.match(md, /_\(nothing\)_/);
  assert.doesNotMatch(md, /Daily Quick Reference|40\.71|taps/); // notes, location and counts stay out
  assert.match(md, /_Richness 27 characters · 4 edits · Checksum [0-9a-f]{12}_\n$/);
  const txt = cardText(d);
  assert.match(txt, /^Friday, January 1, 2027\n={23}\n/);
  assert.match(txt, /Scratch:\n  line one\n  line two/);
  assert.match(txt, /\[x\] ⚖️ Measure Weight\n\[ \] 🦷 Brush Teeth/);
  assert.match(txt, /  - 1:13 PM  shipped it/);
  assert.doesNotMatch(txt, /\*\*|^> /m); // no markdown syntax in the plain version
  assert.equal(cardFileName("2027-01-01", "md"), "deckard-card-2027-01-01.md");
});

test("a card's JSON is a backup envelope the full import can read", () => {
  const { d, T } = exportDay();
  const file = JSON.parse(cardJson(d, T));
  assert.deepEqual([file.app, file.schema, file.kind, file.days.length], ["deckard", FORMAT, "card", 1]);
  assert.deepEqual(file, JSON.parse(JSON.stringify(buildCardExport(d, T))));
  const r = parseImport(cardJson(d, T));
  assert.ok(r.ok);
  assert.deepEqual(r.days[0].loc, { lat: 40.712775, lon: -74.005973, acc: 12 }); // JSON keeps everything
  assert.equal(r.stamp, null);
  assert.equal(r.days[0].values.die[0].n, 4);
});

test("an unlock lasts 15 minutes from when it was made", () => {
  assert.equal(UNLOCK_MS, 15 * 60000);
  const until = T0 + UNLOCK_MS;
  assert.equal(isUnlocked(until, T0), true);
  assert.equal(isUnlocked(until, until - 1), true);
  assert.equal(isUnlocked(until, until), false);
  assert.equal(isUnlocked(0, T0), false); // never unlocked
});

test("views are card metadata: they are not edits, interactions or richness, and they work on any card", () => {
  let d = editValue(day(), item("dream"), "abc", T0, 0);
  d = bumpInteraction(d, "taps", T0 + 1);
  const before = { updatedAt: d.updatedAt, log: d.log, interactions: d.meta.interactions, stats: stats(d), values: d.values };
  assert.deepEqual(day().meta, { views: 0, interactions: {}, stampId: SID, format: FORMAT });
  const seen = recordView(recordView(d, T0 + 99999), T0 + 200000);
  assert.deepEqual(seen.meta, { views: 2, lastViewedAt: T0 + 200000, interactions: { taps: 1 }, stampId: SID, format: FORMAT, origin: "day-of", typing: { added: 3, deleted: 0, ms: 0, lastAt: T0 } });
  assert.equal(seen.updatedAt, before.updatedAt); // not an edit
  assert.equal(seen.log, before.log);
  assert.equal(seen.meta.interactions, before.interactions);
  assert.deepEqual(stats(seen), before.stats);
  assert.equal(seen.values, before.values);
  assert.equal(hasContent(recordView(day(), T0)), false); // looking alone is not data
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [seen], T0))).days[0];
  assert.deepEqual(back.meta, seen.meta);
});

test("merging keeps the later edit but never loses views or interaction counts", () => {
  const a = recordView(recordView(editValue(day(), item("dream"), "old", T0 + 10, 0), T0 + 50), T0 + 60); // 2 views, older edit
  const b = recordView(editValue(day(), item("dream"), "new", T0 + 20, 0), T0 + 70); // 1 view, later edit and later view
  const [m] = mergeDays([a], [b]);
  assert.equal(m.values.dream, "new");
  assert.deepEqual(m.meta, { views: 2, lastViewedAt: T0 + 70, interactions: {}, stampId: SID, format: FORMAT, origin: "day-of", typing: { added: 3, deleted: 0, ms: 0, lastAt: T0 + 20 } });
  assert.deepEqual(mergeDays([m], [m, a, b]), [m]); // still idempotent
  assert.equal(mergeDays([a], [b])[0].meta.views, mergeDays([b], [a])[0].meta.views);
});

test("merging takes the larger count of each interaction from both copies", () => {
  const a = bumpInteraction(bumpInteraction(day(), "taps"), "taps"); // taps 2
  const b = bumpInteraction(bumpInteraction(bumpInteraction(bumpInteraction(bumpInteraction(day(), "taps"), "taps"), "taps"), "taps"), "taps"); // taps 5
  const c = bumpInteraction(a, "keys"); // taps 2, keys 1
  assert.deepEqual(mergeDays([a], [b, c])[0].meta.interactions, { taps: 5, keys: 1 });
  assert.deepEqual(mergeDays([c], [b])[0].meta.interactions, mergeDays([b], [c])[0].meta.interactions);
});

test("a card notes the format it was made under; merging keeps the older one and an old card is not given one", () => {
  const a = day();
  assert.equal(a.meta.format, FORMAT);
  const { format, ...bare } = a.meta;
  const old = normalizeDay({ ...a, meta: { ...bare, format: 12 } });
  assert.equal(old.meta.format, 12);
  assert.equal(normalizeDay({ ...a, meta: { ...bare, format: FORMAT + 1 } }).meta.format, undefined); // from the future: ignored
  assert.equal(mergeDays([a], [{ ...old, updatedAt: a.updatedAt + 1 }])[0].meta.format, 12);
  assert.equal(mergeDays([{ ...a, meta: bare }], [old])[0].meta.format, 12);
  assert.equal(mergeDays([{ ...a, meta: bare }], [{ ...a, meta: bare }])[0].meta.format, undefined);
});

test("older backups: views start from format 3's opens count, and a day with no meta has none", () => {
  const { meta, ...noMeta } = day();
  assert.deepEqual(normalizeDay(noMeta).meta, { views: 0, interactions: {}, stampId: SID }); // a card that never said its format is not given one
  assert.deepEqual(normalizeDay({ ...noMeta, interactions: { opens: 7, taps: 2 } }).meta, { views: 7, interactions: { taps: 2 }, stampId: SID });
  assert.deepEqual(normalizeDay({ ...noMeta, interactions: { opens: 7 } }).meta.interactions, {}); // no longer an interaction
  assert.deepEqual(normalizeDay({ ...noMeta, meta: { views: 3, lastViewedAt: T0 }, interactions: { opens: 7 } }).meta, { views: 3, lastViewedAt: T0, interactions: {}, stampId: SID });
  assert.deepEqual(normalizeDay({ ...noMeta, meta: { views: -1, lastViewedAt: "x" } }).meta, { views: 0, interactions: {}, stampId: SID });
});

test("origin: set by the first edit as day-of or after-the-fact, and never by looking", () => {
  assert.deepEqual(Object.keys(ORIGINS), ["day-of", "after-the-fact", "notion", "imported"]);
  const fresh = day("2027-01-01"); // made at T0, which is 2027-01-01 12:00 UTC
  assert.equal(fresh.meta.origin, undefined);
  assert.equal(recordView(bumpInteraction(fresh, "taps"), T0).meta.origin, undefined); // looking and tapping settle nothing
  const sameDay = editValue(fresh, item("dream"), "x", T0 + 3600000, 0); // 13:00 the same day
  assert.equal(sameDay.meta.origin, "day-of");
  assert.equal(editValue(fresh, item("dream"), "x", Date.UTC(2027, 0, 2, 9), 0).meta.origin, "after-the-fact"); // next morning
  assert.equal(editValue(day("2026-12-01"), item("dream"), "x", T0, 0).meta.origin, "after-the-fact"); // a month later
  // the zone the edit was made in decides the day: 02:00 UTC on Jan 2 is still Jan 1 at UTC-5
  assert.equal(editValue(fresh, item("dream"), "x", Date.UTC(2027, 0, 2, 2), -300).meta.origin, "day-of");
  // the first edit settles it for good
  assert.equal(editValue(sameDay, item("weight"), true, Date.UTC(2027, 0, 9), 0).meta.origin, "day-of");
  assert.equal(addEntry(fresh, item("done"), "e", Date.UTC(2027, 0, 5), 0).meta.origin, "after-the-fact");
  assert.equal(addRoll(fresh, item("die"), 3, T0 + 1000, 0).meta.origin, "day-of");
  // cards from before origins existed: worked out from the first edit; unedited cards have none
  const { origin, ...noOrigin } = editValue(day(), item("dream"), "x", Date.UTC(2027, 0, 3), 0).meta;
  assert.equal(normalizeDay({ ...editValue(day(), item("dream"), "x", Date.UTC(2027, 0, 3), 0), meta: noOrigin }).meta.origin, "after-the-fact");
  assert.equal(normalizeDay(day()).meta.origin, undefined);
  assert.equal(normalizeDay({ ...sameDay, meta: { ...sameDay.meta, origin: "bogus" } }).meta.origin, "day-of"); // a bad value is worked out again
});

test("import carries provenance forward: origin is never replaced, and every import adds a layer to the card's history", () => {
  const organic = editValue(day(), item("dream"), "x", T0 + 3600000, 0); // day-of
  const T1 = Date.UTC(2027, 1, 1), T2 = Date.UTC(2027, 2, 1), T3 = Date.UTC(2027, 3, 1);
  const first = markImported(organic, T1);
  assert.equal(first.meta.origin, "day-of"); // the original provenance stays
  assert.deepEqual(first.meta.imports, [{ at: T1, via: "backup" }]);
  assert.equal(organic.meta.imports, undefined); // the card it was made from is untouched
  // imported again (another device, another file): a second layer on top, nothing lost
  const second = markImported(first, T2, "card", "notion");
  assert.equal(second.meta.origin, "day-of");
  assert.deepEqual(second.meta.imports, [{ at: T1, via: "backup" }, { at: T2, via: "card", source: "notion" }]);
  // the same import recorded twice is one layer; a new moment is a new layer
  assert.equal(markImported(second, T2, "card", "notion").meta.imports.length, 2);
  assert.equal(markImported(second, T3).meta.imports.length, 3);
  // an edit after importing does not rewrite where the card came from
  assert.equal(editValue(second, item("weight"), true, T3, 0).meta.origin, "day-of");
  // a card with content and no provenance at all is "imported"; a blank one stays unmarked but still records the import
  const { origin, ...bare } = organic.meta;
  const noLog = { ...organic, log: [], meta: bare, values: { dream: "x" } };
  assert.equal(markImported(noLog, T1).meta.origin, "imported");
  assert.equal(markImported(day(), T1).meta.origin, undefined);
  assert.deepEqual(markImported(day(), T1).meta.imports, [{ at: T1, via: "backup" }]);
  // the whole history survives export and import, and the import that reads it adds the next layer
  const file = JSON.stringify(buildExport(DEFAULT_STAMP, [second], T2));
  assert.deepEqual(parseImport(file).days[0].meta, second.meta);
  const r = parseImport(file);
  assert.deepEqual([r.via, r.source], ["backup", undefined]);
  assert.deepEqual(markImported(r.days[0], T3, r.via, r.source).meta.imports.map((l) => l.at), [T1, T2, T3]);
  // a card file says so
  assert.equal(parseImport(cardJson(second, T2)).via, "card");
  // format 7 kept only the time of the latest import; it becomes one layer
  const { imports, ...v7meta } = second.meta;
  assert.deepEqual(normalizeDay({ ...second, meta: { ...v7meta, importedAt: T2 } }).meta.imports, [{ at: T2, via: "backup" }]);
  // junk layers are dropped
  assert.deepEqual(normalizeDay({ ...second, meta: { ...second.meta, imports: [{ at: "x", via: "backup" }, { at: T1, via: "carrier pigeon" }, { at: T1, via: "card", source: "bogus" }] } }).meta.imports, [{ at: T1, via: "card" }]);
});

test("a Notion-shaped file: a top-level source marks its cards, each card can say otherwise, and cards may leave out their stamp", () => {
  const notion = {
    app: "deckard", schema: 7, source: "notion", settings: { stamp: DEFAULT_STAMP },
    days: [
      { id: "2026-11-30", values: { dream: "flying", weight: true, done: [{ text: "finished Super Metroid", at: Date.UTC(2026, 10, 30, 20, 37), offset: -300 }] } },
      { id: "2026-11-29", values: { dream: "falling" }, meta: { origin: "day-of" } },
    ],
  };
  const r = parseImport(JSON.stringify(notion));
  assert.ok(r.ok);
  assert.deepEqual(r.days.map((d) => [d.id, d.meta.origin]), [["2026-11-29", "day-of"], ["2026-11-30", "notion"]]);
  const d = r.days[1];
  assert.deepEqual(d.stamp, DEFAULT_STAMP); // came from the file's stamp
  assert.equal(d.values.dream, "flying");
  assert.equal(d.values.done[0].text, "finished Super Metroid");
  assert.equal(d.createdAt, Date.UTC(2026, 10, 30)); // defaulted from the date
  assert.equal(richness(d), 6 + 22);
  // with no stamp in the file, the stamp in use now fills in
  const bare = JSON.stringify({ app: "deckard", schema: 7, source: "notion", days: [{ id: "2026-11-30", values: { dream: "flying" } }] });
  assert.equal(parseImport(bare).days.length, 0); // nothing to draw it with, so it is dropped
  assert.equal(parseImport(bare, DEFAULT_STAMP).days[0].meta.origin, "notion");
  // source also beats guessing from a log; a bad source is ignored
  const withLog = { ...notion, days: [{ ...editValue(day("2027-01-01"), item("dream"), "x", T0, 0), meta: undefined }] };
  assert.equal(parseImport(JSON.stringify(withLog)).days[0].meta.origin, "notion");
  assert.equal(parseImport(JSON.stringify({ ...withLog, source: "nonsense" })).days[0].meta.origin, "day-of");
  // an imported Notion card keeps being from Notion
  assert.equal(markImported(r.days[1], T0).meta.origin, "notion");
});

test("merging: the winner's content and origin are kept, and both copies' import layers are stacked", () => {
  const T1 = Date.UTC(2027, 1, 1), T2 = Date.UTC(2027, 2, 1);
  const local = markImported(editValue(day(), item("dream"), "mine", T0 + 10, 0), T1); // day-of, imported once at T1
  const asNotion = (d, at) => markImported({ ...d, meta: { ...d.meta, origin: "notion" } }, at, "backup");
  const theirsOlder = asNotion(editValue(day(), item("dream"), "theirs", T0 + 5, 0), T2);
  const theirsNewer = asNotion(editValue(day(), item("dream"), "theirs", T0 + 20, 0), T2);
  const keepsLocal = mergeDays([local], [theirsOlder])[0];
  assert.deepEqual([keepsLocal.values.dream, keepsLocal.meta.origin], ["mine", "day-of"]);
  assert.deepEqual(keepsLocal.meta.imports.map((l) => l.at), [T1, T2]); // even a copy that loses leaves its layer
  const takesTheirs = mergeDays([local], [theirsNewer])[0];
  assert.deepEqual([takesTheirs.values.dream, takesTheirs.meta.origin], ["theirs", "notion"]);
  assert.deepEqual(takesTheirs.meta.imports.map((l) => l.at), [T1, T2]);
  // importing the same file again layers again, but never loses the original origin or the earlier layers
  const again = mergeDays([takesTheirs], [asNotion(theirsNewer, T2 + 1000)])[0];
  assert.equal(again.meta.origin, "notion");
  assert.equal(again.meta.imports.length, 3);
  // the other copy fills in an origin the winner lacks
  const blankWinner = { ...editValue(day(), item("dream"), "z", T0 + 30, 0), meta: { views: 0, interactions: {} } };
  assert.equal(mergeDays([blankWinner], [theirsOlder])[0].meta.origin, "notion");
  assert.equal(mergeDays([], [theirsNewer])[0].meta.origin, "notion");
  assert.deepEqual(mergeDays([local], [local]), [local]); // identical copies stay identical
});

test("tracking window: the card's own day and the day after, then it closes", () => {
  assert.equal(TRACK_DAYS, 1);
  assert.equal(inTrackingWindow("2027-01-10", "2027-01-10"), true); // the day
  assert.equal(inTrackingWindow("2027-01-10", "2027-01-11"), true); // the day after
  assert.equal(inTrackingWindow("2027-01-10", "2027-01-12"), false); // then it stabilizes
  assert.equal(inTrackingWindow("2027-01-10", "2027-01-09"), false); // a card from the future
  assert.equal(inTrackingWindow("2026-12-31", "2027-01-01"), true); // across a year
});

test("time on card and scroll distance accumulate in the window and never count as an edit", () => {
  const d = editValue(day("2027-01-10"), item("dream"), "abc", Date.UTC(2027, 0, 10, 9), 0);
  const a = addAttention(addAttention(d, "2027-01-10", 4000, 300), "2027-01-11", 6000, 200);
  assert.deepEqual([a.meta.timeMs, a.meta.scrollPx], [10000, 500]);
  assert.equal(a.updatedAt, d.updatedAt); // metadata, not an edit
  assert.equal(a.log, d.log);
  assert.equal(addAttention(a, "2027-01-12", 9000, 900), a); // the window has closed
  assert.equal(addAttention(a, "2027-01-11", 0, 0), a); // nothing to add
  assert.deepEqual(day().meta, { views: 0, interactions: {}, stampId: SID, format: FORMAT }); // untracked cards carry no zeros
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [a], T0))).days[0];
  assert.deepEqual([back.meta.timeMs, back.meta.scrollPx], [10000, 500]);
  assert.equal(normalizeDay({ ...a, meta: { ...a.meta, timeMs: -5, scrollPx: "x" } }).meta.timeMs, undefined);
});

test("a card only carries the figures that have a value, so an export reads back exactly as written", () => {
  const base = day("2027-01-10");
  const scrolledOnly = addAttention(base, "2027-01-10", 0, 300);
  const timedOnly = addAttention(base, "2027-01-10", 4000, 0);
  assert.deepEqual([scrolledOnly.meta.scrollPx, "timeMs" in scrolledOnly.meta], [300, false]);
  assert.deepEqual([timedOnly.meta.timeMs, "scrollPx" in timedOnly.meta], [4000, false]);
  // a card that has been through every kind of metadata comes back from a backup exactly the same, field for field
  let d = editValue(addEntry(base, item("done"), "an entry", Date.UTC(2027, 0, 10, 9), -300), item("dream"), "hello", Date.UTC(2027, 0, 10, 9, 1), -300);
  d = addAttention(addAttention(d, "2027-01-10", 0, 120), "2027-01-10", 5000, 0);
  d = withSun(withLoc(withPlace(d, { zone: "America/New_York", abbr: "EST", offset: -300, dst: false }), makeLoc(40.7128, -74.006, 12), T0));
  d = recordView(bumpInteraction(addInputType(d, "2027-01-10", "insertText"), "taps"), T0);
  const file = JSON.parse(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T0)));
  const back = parseImport(JSON.stringify(file));
  assert.deepEqual(JSON.parse(JSON.stringify(buildExport(back.stamp, back.days, T0))), file); // nothing added, nothing dropped
});

test("typing stats: characters typed and deleted, time between keystrokes, and only in the window", () => {
  const dream = item("dream");
  const at = (h, m = 0, s = 0) => Date.UTC(2027, 0, 1, h, m, s); // all on the card's own day
  let d = day("2027-01-01");
  d = editValue(d, dream, "h", at(9, 0, 0), 0);
  d = editValue(d, dream, "he", at(9, 0, 1), 0); // 1 s after the last keystroke
  d = editValue(d, dream, "hel", at(9, 0, 3), 0); // 2 s
  d = editValue(d, dream, "he", at(9, 0, 4), 0); // a deleted character
  d = editValue(d, dream, "hey", at(9, 5, 0), 0); // a long pause: typed, but the pause is not typing time
  assert.deepEqual(d.meta.typing, { added: 4, deleted: 1, ms: 4000, lastAt: at(9, 5, 0) });
  // a paste or cut (more than 20 characters at once) is not typing
  const pasted = editValue(d, dream, "hey " + "x".repeat(30), at(9, 6), 0);
  assert.deepEqual(pasted.meta.typing, d.meta.typing);
  assert.equal(pasted.values.dream.length, 34); // but the text is still saved
  // entries count what was typed, with no timing
  const withEntry = addEntry(d, item("done"), "  shipped it ", at(9, 7), 0);
  assert.deepEqual([withEntry.meta.typing.added, withEntry.meta.typing.ms, withEntry.meta.typing.lastAt], [14, 4000, at(9, 5, 0)]);
  // single choice and checkboxes are not typing
  assert.equal(editValue(day("2027-01-01"), item("weight"), true, at(9), 0).meta.typing, undefined);
  // the day after still counts; two days after, and any later edit, does not
  assert.equal(editValue(day("2027-01-01"), dream, "a", Date.UTC(2027, 0, 2, 8), 0).meta.typing.added, 1);
  assert.equal(editValue(day("2027-01-01"), dream, "a", Date.UTC(2027, 0, 3, 8), 0).meta.typing, undefined);
  // the zone of the edit decides the day: 02:00 UTC on Jan 3 is still Jan 2 at UTC-5
  assert.equal(editValue(day("2027-01-01"), dream, "a", Date.UTC(2027, 0, 3, 2), -300).meta.typing.added, 1);
  // a single-line item types the same way
  const t = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "l", type: "line", label: "L" }] }] });
  const line = t.sections[0].items[0];
  assert.equal(editValue(makeDay("2027-01-01", t, T0, 0), line, "ab", T0, 0).meta.typing.added, 2);
  assert.equal(TYPING_GAP_MS, 5000);
  assert.equal(TYPED_MAX_DELTA, 20);
});

test("merging keeps the larger time, scroll and typing numbers, and they survive a backup", () => {
  const T = Date.UTC(2027, 0, 1, 9);
  const a = addAttention(editValue(day(), item("dream"), "abcd", T, 0), "2027-01-01", 5000, 100); // typed 4
  const b = addAttention(editValue(day(), item("dream"), "ab", T + 500, 0), "2027-01-01", 9000, 40); // typed 2, later edit
  const [m] = mergeDays([a], [b]);
  assert.equal(m.values.dream, "ab");
  assert.deepEqual([m.meta.timeMs, m.meta.scrollPx, m.meta.typing.added], [9000, 100, 4]);
  assert.deepEqual(mergeDays([m], [a, b]), [m]);
  assert.deepEqual(parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [m], T))).days[0].meta, m.meta);
  // format 8 backups have none of this, and that is fine
  assert.equal(normalizeDay(day()).meta.timeMs, undefined);
});

test("input types: the browser's word for each edit decides what is typing, and each type is counted in the window", () => {
  const dream = item("dream");
  const at = (m) => Date.UTC(2027, 0, 1, 9, m);
  assert.deepEqual(["insertText", "deleteContentBackward", "insertFromPaste", "insertReplacementText", "somethingNew", ""].map(inputKind), ["typed", "typed", "other", "other", undefined, undefined]);
  // a short paste is still a paste, and a long burst of real typing is still typing
  const pasted = editValue(day("2027-01-01"), dream, "hello", at(0), 0, "insertFromPaste");
  assert.equal(pasted.meta.typing, undefined);
  assert.equal(pasted.values.dream, "hello"); // the text is saved either way
  const longTyped = editValue(day("2027-01-01"), dream, "x".repeat(30), at(0), 0, "insertText");
  assert.equal(longTyped.meta.typing.added, 30);
  // autocorrect is not typing; backspace is deleting
  const fixed = editValue(editValue(day("2027-01-01"), dream, "teh", at(0), 0, "insertText"), dream, "the", at(1), 0, "insertReplacementText");
  assert.deepEqual([fixed.meta.typing.added, fixed.meta.typing.deleted], [3, 0]);
  assert.deepEqual([editValue(fixed, dream, "th", at(2), 0, "deleteContentBackward").meta.typing.deleted], [1]);
  // no type known: the size check decides, as before
  assert.equal(editValue(day("2027-01-01"), dream, "x".repeat(30), at(0), 0).meta.typing, undefined);
  assert.equal(editValue(day("2027-01-01"), dream, "abc", at(0), 0).meta.typing.added, 3);
  // counting each type
  let d = day("2027-01-01");
  for (const t of ["insertText", "insertText", "insertFromPaste", "deleteContentBackward"]) d = addInputType(d, "2027-01-01", t);
  assert.deepEqual(d.meta.inputTypes, { insertText: 2, insertFromPaste: 1, deleteContentBackward: 1 });
  assert.equal(d.updatedAt, T0); // metadata, not an edit
  assert.equal(addInputType(d, "2027-01-03", "insertText"), d); // the window has closed
  assert.equal(addInputType(d, "2027-01-02", "insertText").meta.inputTypes.insertText, 3); // the day after still counts
  assert.equal(addInputType(d, "2027-01-01", "not a type!"), d);
  assert.equal(addInputType(d, "2027-01-01", ""), d);
  assert.deepEqual(inputSummary({ insertText: 240, deleteContentBackward: 12, insertLineBreak: 2, insertParagraph: 3, insertFromPaste: 1, weirdNew: 4 }), ["240 typed", "12 backspace", "5 line breaks", "4 weirdNew", "1 pasted"]);
  assert.deepEqual(inputSummary(undefined), []);
  // round trip, merge, and cleanup
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T0))).days[0];
  assert.deepEqual(back.meta.inputTypes, d.meta.inputTypes);
  const other = addInputType(addInputType(day("2027-01-01"), "2027-01-01", "insertText"), "2027-01-01", "historyUndo");
  assert.deepEqual(mergeDays([d], [other])[0].meta.inputTypes, { insertText: 2, insertFromPaste: 1, deleteContentBackward: 1, historyUndo: 1 });
  assert.deepEqual(normalizeDay({ ...d, meta: { ...d.meta, inputTypes: { insertText: 3, "bad key": 2, insertFromPaste: -1, historyUndo: "x" } } }).meta.inputTypes, { insertText: 3 });
  assert.equal(normalizeDay({ ...d, meta: { ...d.meta, inputTypes: "nope" } }).meta.inputTypes, undefined);
});

test("date facts: calendar, season, moon and sun", () => {
  // ISO weeks, including the years that straddle
  assert.deepEqual(isoWeek("2026-12-01"), { week: 49, year: 2026 });
  assert.deepEqual(isoWeek("2027-01-01"), { week: 53, year: 2026 });
  assert.deepEqual(isoWeek("2024-12-30"), { week: 1, year: 2025 });
  assert.deepEqual(isoWeek("2021-01-03"), { week: 53, year: 2020 });
  assert.deepEqual(dayOfYear("2026-12-01"), { day: 335, of: 365 });
  assert.deepEqual(dayOfYear("2028-12-31"), { day: 366, of: 366 }); // a leap year
  assert.equal(season("2026-12-01"), "winter");
  assert.equal(season("2026-12-01", -33.9), "summer"); // the southern hemisphere is six months off
  assert.equal(season("2026-04-15"), "spring");
  // moon: known new and full moons
  for (const k of ["2026-08-12", "2026-12-09"]) assert.deepEqual([moonPhase(k).name, moonPhase(k).lit <= 2], ["new moon", true]);
  for (const k of ["2026-03-03", "2026-08-28", "2026-12-24"]) assert.deepEqual([moonPhase(k).name, moonPhase(k).lit >= 98], ["full moon", true]);
  assert.equal(moonPhase("2026-12-01").name, "last quarter");
  // sun: within two minutes of published times
  const near = (ms, h, m, offset) => Math.abs(((ms + offset * 60000) % 86400000) / 60000 - (h * 60 + m)) <= 2;
  const nyc = sunTimes("2026-06-21", 40.7128, -74.006);
  assert.ok(near(nyc.rise, 5, 25, -240) && near(nyc.set, 20, 31, -240), "NYC midsummer");
  const nycWinter = sunTimes("2026-12-21", 40.7128, -74.006);
  assert.ok(near(nycWinter.rise, 7, 16, -300) && near(nycWinter.set, 16, 32, -300), "NYC midwinter");
  const london = sunTimes("2026-06-21", 51.5074, -0.1278);
  assert.ok(near(london.rise, 4, 43, 60) && near(london.set, 21, 21, 60), "London midsummer");
  assert.deepEqual(sunTimes("2026-06-21", 69.6492, 18.9553), { polar: "day" }); // Tromsø: midnight sun
  assert.deepEqual(sunTimes("2026-12-21", 69.6492, 18.9553), { polar: "night" });
  // a whole description, and where a moment falls in the light
  const f = dateFacts("2026-12-01", { lat: 40.7128, lon: -74.006 });
  assert.equal(f.weekday, "Tuesday");
  assert.match(describeFacts(f, -300), /^Tuesday · week 49 · day 335 of 365 · winter · last quarter, \d+% lit · sunrise 7:0\d AM · sunset 4:2\d PM · 9h \d\dm of daylight$/);
  assert.equal(dayPart(f.sun, f.sun.rise - 3600000), "before sunrise");
  assert.equal(dayPart(f.sun, (f.sun.rise + f.sun.set) / 2), "daytime");
  assert.equal(dayPart(f.sun, f.sun.set + 3600000), "after sunset");
  assert.equal(dayPart(undefined, 0), undefined);
  assert.equal(dayPart({ polar: "night" }, 0), "after dark");
  // without a location there is no sun
  assert.equal(dateFacts("2026-12-01").sun, undefined);
  assert.doesNotMatch(describeFacts(dateFacts("2026-12-01"), 0), /sunrise/);
  assert.match(describeFacts(dateFacts("2026-06-21", { lat: 69.6492, lon: 18.9553 }), 0), /the sun does not set/);
});

test("single select, add options as you go: one chosen value, options on the card and the stamp", () => {
  const t = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "p", type: "pick", label: "Mood", choices: ["calm", " calm ", "busy", ""] }] }] });
  const pick = t.sections[0].items[0];
  assert.equal(pick.type, "pick");
  assert.deepEqual(pick.choices, ["calm", "busy"]); // cleaned like any list of options
  let d = makeDay("2027-01-01", t, T0, 0);
  assert.equal(getValue(d, pick), ""); // a string, not a list
  assert.equal(hasContent(d), false);
  // an option added from the card goes on this card only; the stamp is untouched
  d = setChoices(d, "p", [...pick.choices, addChoice(["x"], "Tired")[1]], T0 + 1);
  const mine = allItems(d.stamp)[0];
  assert.deepEqual(mine.choices, ["calm", "busy", "Tired"]);
  assert.deepEqual(pick.choices, ["calm", "busy"]);
  // choosing, switching, clearing
  d = editValue(d, mine, "Tired", T0 + 2, 0);
  d = editValue(d, mine, "calm", T0 + 3, 0);
  d = editValue(d, mine, "", T0 + 4, 0);
  assert.deepEqual(d.log.map((e) => [e.type, e.prev, e.value]), [["pick", "", "Tired"], ["pick", "Tired", "calm"], ["pick", "calm", ""]]);
  assert.equal(richness(d), 0); // choosing is not typing
  assert.equal(d.meta.typing, undefined);
  assert.equal(hasContent(editValue(d, mine, "busy", T0 + 5, 0)), true);
  // a value that is not a string is dropped; a string survives a backup
  assert.equal(normalizeDay({ ...d, values: { p: ["calm"] } }).values.p, undefined);
  const chosen = editValue(d, mine, "busy", T0 + 5, 0);
  const back = parseImport(JSON.stringify(buildExport(t, [chosen], T0))).days[0];
  assert.equal(back.values.p, "busy");
  assert.deepEqual(allItems(back.stamp)[0].choices, ["calm", "busy", "Tired"]);
  // reads inline in the exports, like a single choice
  assert.match(cardMarkdown(chosen), /\*\*Mood\*\* busy\n/);
  assert.match(cardText(chosen), /Mood: busy\n/);
  assert.match(cardMarkdown(makeDay("2027-01-01", t, T0, 0)), /\*\*Mood\*\* _\(none\)_/);
  // switching an item between single choice and single select keeps what was chosen (both are one string)
  const single = { ...mine, type: "single" };
  assert.equal(getValue(chosen, single), "busy");
});

test("stamp id: the same stamp always has the same id and any change to it gives a new one", () => {
  const base = { sections: [{ id: "s1", title: "Morning", items: [
    { id: "a", type: "line", label: "Mood" },
    { id: "b", type: "single", label: "Energy", choices: ["low", "high"] },
    { id: "c", type: "dice", label: "Roll", sides: 6 },
    { id: "d", type: "note", label: "Note", text: "remember" }] }] };
  const id = stampId(base);
  assert.match(id, /^[0-9a-f]{12}$/);
  assert.equal(stampId(JSON.parse(JSON.stringify(base))), id); // identical content, identical id
  assert.equal(stampId(normalizeStamp(base)), id); // normalizing does not change it
  const changed = (edit) => { const t = JSON.parse(JSON.stringify(base)); edit(t); return stampId(t); };
  const edits = {
    "rename the section": (t) => { t.sections[0].title = "Evening"; },
    "relabel an item": (t) => { t.sections[0].items[0].label = "Feeling"; },
    "change a type": (t) => { t.sections[0].items[0].type = "text"; },
    "add an option": (t) => { t.sections[0].items[1].choices.push("medium"); },
    "reorder the options": (t) => { t.sections[0].items[1].choices.reverse(); },
    "change a die": (t) => { t.sections[0].items[2].sides = 20; },
    "edit the note": (t) => { t.sections[0].items[3].text = "remember more"; },
    "add an item": (t) => { t.sections[0].items.push({ id: "e", type: "checkbox", label: "Done" }); },
    "remove an item": (t) => { t.sections[0].items.pop(); },
    "move an item": (t) => { t.sections[0].items.reverse(); },
    "add a section": (t) => { t.sections.push({ id: "s2", title: "", items: [] }); },
    "give an item a new id": (t) => { t.sections[0].items[0].id = "z"; },
  };
  const ids = Object.entries(edits).map(([name, edit]) => [name, changed(edit)]);
  for (const [name, other] of ids) assert.notEqual(other, id, name);
  assert.equal(new Set([id, ...ids.map(([, i]) => i)]).size, ids.length + 1, "every kind of change gives a different id");
  // undoing a change gives the old id back, because it is the same stamp again
  assert.equal(changed((t) => { t.sections[0].title = "Evening"; t.sections[0].title = "Morning"; }), id);
  assert.equal(stampId(DEFAULT_STAMP), SID);
});

test("days note the id of the stamp they use, and keep it when the stamp changes later", () => {
  const first = day("2027-01-01");
  const second = day("2027-01-02");
  assert.equal(first.meta.stampId, SID);
  assert.equal(second.meta.stampId, first.meta.stampId); // same stamp, same id
  // the stamp changes: a card made afterwards notes the new id, earlier cards keep theirs
  const edited = normalizeStamp({ sections: [...DEFAULT_STAMP.sections, { id: "extra", title: "Extra", items: [{ id: "x", type: "line", label: "X" }] }] });
  const third = makeDay("2027-01-03", edited, T0, 0);
  assert.notEqual(third.meta.stampId, SID);
  assert.equal(third.meta.stampId, stampId(edited));
  assert.equal(first.meta.stampId, SID);
  // today's card follows the stamp and updates its note with it, without touching its values
  const typed = editValue(second, item("dream"), "hi", T0, 0);
  const followed = restamp(typed, edited, T0 + 1);
  assert.equal(followed.meta.stampId, stampId(edited));
  assert.equal(followed.values.dream, "hi");
  assert.equal(followed.updatedAt, T0 + 1);
  assert.deepEqual(followed.stamp, edited);
  // growing an item's options is a change to the stamp, so the id follows
  const grown = setChoices(first, "tags", ["Work"], T0 + 2);
  assert.notEqual(grown.meta.stampId, SID);
  assert.equal(grown.meta.stampId, stampId(grown.stamp));
  assert.equal(setChoices(grown, "tags", [], T0 + 3).meta.stampId, SID); // back to what it was
  // the id is not an edit: it does not appear in the log
  assert.equal(first.log.length, 0);
});

test("the note is worked out from the stamp on import, never trusted from the file", () => {
  const forged = normalizeDay({ ...day(), meta: { ...day().meta, stampId: "ffffffffffff" } });
  assert.equal(forged.meta.stampId, SID);
  const { stampId: dropped, ...noId } = day().meta; // a backup from before ids existed
  assert.equal(normalizeDay({ ...day(), meta: noId }).meta.stampId, SID);
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [day("2027-01-01"), makeDay("2027-01-02", normalizeStamp({ sections: [] }), T0, 0)], T0)));
  assert.deepEqual(back.days.map((d) => d.meta.stampId), [SID, stampId({ sections: [] })]);
  // merging: the copy that wins brings its stamp, so the note stays true to it
  const other = { ...editValue(makeDay("2027-01-01", normalizeStamp({ sections: [] }), T0, 0), { id: "q", type: "line", label: "q" }, "x", T0 + 5, 0) };
  const merged = mergeDays([day("2027-01-01")], [{ ...other, meta: { ...other.meta } }])[0];
  assert.equal(merged.meta.stampId, stampId(merged.stamp));
});

test("stampGroups: which days share a stamp and which do not", () => {
  const other = normalizeStamp({ sections: [{ id: "only", title: "Only", items: [] }] });
  const days = [day("2027-01-01"), makeDay("2027-01-02", other, T0, 0), day("2027-01-03"), day("2027-01-05"), makeDay("2027-01-04", other, T0, 0)];
  const groups = stampGroups(days);
  assert.deepEqual(groups, [{ id: SID, count: 3, first: "2027-01-01", last: "2027-01-05" }, { id: stampId(other), count: 2, first: "2027-01-02", last: "2027-01-04" }]);
  assert.deepEqual(stampGroups([]), []);
  assert.deepEqual(stampGroups([{ ...day(), meta: { views: 0, interactions: {} } }]), []); // a day with no note is left out
  assert.ok(stampHue(SID) >= 0 && stampHue(SID) < 360);
  assert.equal(stampHue(SID), stampHue(SID));
});

test("older backups call the stamp a template, and they still import", () => {
  const { stamp: layout, ...rest } = day("2027-01-01");
  const legacyDay = { ...rest, template: layout }; // what a day looked like before the rename
  const file = { app: "deckard", schema: 10, settings: { template: DEFAULT_STAMP }, days: [legacyDay] };
  const r = parseImport(JSON.stringify(file));
  assert.ok(r.ok);
  assert.deepEqual(r.stamp, DEFAULT_STAMP);
  assert.deepEqual(r.days[0].stamp, DEFAULT_STAMP);
  assert.equal("template" in r.days[0], false); // saved as `stamp` from now on
  assert.equal(r.days[0].meta.stampId, SID);
  // a stamp-only file from before, and one from now
  const oldOnly = JSON.stringify({ app: "deckard", schema: 10, kind: "template", settings: { template: DEFAULT_STAMP } });
  assert.deepEqual(parseStampImport(oldOnly).stamp, DEFAULT_STAMP);
  assert.match(parseImport(oldOnly).error, /only a stamp/); // not a backup
  assert.match(parseImport(JSON.stringify(buildStampExport(DEFAULT_STAMP, T0))).error, /only a stamp/);
  // a bare day with no stamp of its own can still borrow the file's
  assert.equal(parseImport(JSON.stringify({ app: "deckard", schema: 10, settings: { template: DEFAULT_STAMP }, days: [{ id: "2027-01-01", values: {} }] })).days.length, 1);
});

test("files from an earlier version of this change, which called the stamp `schema`, still import", () => {
  const { stamp: layout, ...rest } = day("2027-01-01");
  const interimDay = { ...rest, schema: layout, meta: { ...rest.meta, schemaId: "0123456789ab" } }; // the layout under `schema`, and its old id field
  const file = { app: "deckard", schema: 11, settings: { schema: DEFAULT_STAMP }, days: [interimDay] };
  const r = parseImport(JSON.stringify(file));
  assert.ok(r.ok);
  assert.deepEqual(r.stamp, DEFAULT_STAMP);
  assert.deepEqual(r.days[0].stamp, DEFAULT_STAMP);
  assert.equal("schema" in r.days[0], false); // saved as `stamp` from now on
  assert.equal(r.days[0].meta.stampId, SID); // the id is worked out again under its new name
  assert.equal("schemaId" in r.days[0].meta, false);
  const only = JSON.stringify({ app: "deckard", schema: 11, kind: "schema", settings: { schema: DEFAULT_STAMP } });
  assert.deepEqual(parseStampImport(only).stamp, DEFAULT_STAMP);
  assert.match(parseImport(only).error, /only a stamp/);
  // `schema` at the top of a file is still the format version, and nothing else
  assert.match(parseImport(JSON.stringify({ app: "deckard", schema: 20 })).error, /newer/);
  assert.equal(parseImport(JSON.stringify({ app: "deckard", schema: "11", days: [] })).ok, false);
});

test("an entry can be edited in place: same place and time, logged as an update", () => {
  const T = Date.UTC(2027, 0, 1, 9);
  let d = addEntry(day("2027-01-01"), item("done"), "first thing", T, -300);
  d = addEntry(d, item("done"), "second thing", T + 60000, -300);
  const [a, b] = getValue(d, item("done"));
  const edited = updateEntry(d, item("done"), a.id, "  first thing, finished ", T + 3600000, -300);
  const list = getValue(edited, item("done"));
  assert.deepEqual(list.map((e) => e.text), ["first thing, finished", "second thing"]); // same order, trimmed
  assert.deepEqual([list[0].id, list[0].at, list[0].offset], [a.id, T, -300]); // the entry keeps its id and the time it was made
  assert.deepEqual(list[1], b); // the other entry is untouched
  const last = edited.log.at(-1);
  assert.deepEqual([last.kind, last.type, last.prev.text, last.value.text, last.at], ["update", "entries", "first thing", "first thing, finished", T + 3600000]);
  assert.equal(edited.updatedAt, T + 3600000);
  assert.equal(edited.log.length, d.log.length + 1);
  assert.deepEqual([richness(d), richness(edited)], [23, 33]); // 11 + 12 before; 21 + 12 after: the new text is what counts
  // nothing happens for blank text, the same text, or an entry that does not exist
  assert.equal(updateEntry(d, item("done"), a.id, "   ", T + 1, 0), d);
  assert.equal(updateEntry(d, item("done"), a.id, "first thing", T + 1, 0), d);
  assert.equal(updateEntry(d, item("done"), a.id, " first thing ", T + 1, 0), d);
  assert.equal(updateEntry(d, item("done"), "nope", "x", T + 1, 0), d);
  // typing stats count the change in characters, in the window only
  const grown = updateEntry(d, item("done"), a.id, "first thing plus", T + 5, 0); // +5
  const shrunk = updateEntry(d, item("done"), a.id, "first", T + 5, 0); // -6
  assert.equal(grown.meta.typing.added - d.meta.typing.added, 5);
  assert.equal(shrunk.meta.typing.deleted - (d.meta.typing.deleted ?? 0), 6);
  assert.equal(updateEntry(d, item("done"), a.id, "later", Date.UTC(2027, 0, 5), 0).meta.typing.added, d.meta.typing.added); // two days on: not tracked
  // a lone first edit of an entry settles the card's origin like any other edit
  assert.equal(edited.meta.origin, "day-of");
  // it survives a backup, and the log entry with it
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [edited], T))).days[0];
  assert.deepEqual(getValue(back, item("done")).map((e) => e.text), ["first thing, finished", "second thing"]);
  assert.equal(back.log.at(-1).kind, "update");
  assert.deepEqual([back.log.at(-1).prev.text, back.log.at(-1).value.text], ["first thing", "first thing, finished"]);
  // a log with an unknown kind is still dropped
  assert.equal(normalizeDay({ ...edited, log: [{ ...last, kind: "rewrite" }] }).log.length, 0);
});

test("zone facts: the device's time zone on a date, with daylight saving only where the zone has it", () => {
  const was = process.env.TZ;
  try {
    const at = (tz, key) => { process.env.TZ = tz; return zoneFacts(noonOf(key)); };
    assert.deepEqual(at("America/New_York", "2027-01-15"), { zone: "America/New_York", abbr: "EST", offset: -300, dst: false });
    assert.deepEqual(at("America/New_York", "2027-07-15"), { zone: "America/New_York", abbr: "EDT", offset: -240, dst: true });
    // the days either side of spring forward (14 March 2027) and fall back (7 November 2027)
    assert.deepEqual([at("America/New_York", "2027-03-13").dst, at("America/New_York", "2027-03-14").dst], [false, true]);
    assert.deepEqual([at("America/New_York", "2027-11-06").dst, at("America/New_York", "2027-11-07").dst], [true, false]);
    // the southern hemisphere has it the other way round
    assert.deepEqual([at("Australia/Sydney", "2027-01-15").offset, at("Australia/Sydney", "2027-01-15").dst], [660, true]);
    assert.deepEqual([at("Australia/Sydney", "2027-07-15").offset, at("Australia/Sydney", "2027-07-15").dst], [600, false]);
    assert.deepEqual([at("Europe/London", "2027-07-15").offset, at("Europe/London", "2027-07-15").dst], [60, true]);
    assert.deepEqual([at("Europe/London", "2027-01-15").offset, at("Europe/London", "2027-01-15").dst], [0, false]);
    // zones with no daylight saving say nothing about it, whatever the season
    for (const [tz, offset] of [["UTC", 0], ["Asia/Kolkata", 330], ["Asia/Tokyo", 540], ["America/Phoenix", -420]]) {
      const f = at(tz, "2027-07-15");
      assert.equal(f.offset, offset, tz);
      assert.equal("dst" in f, false, tz);
      assert.ok(f.zone.length > 0 && f.abbr.length > 0, tz);
    }
    assert.match(at("Asia/Kolkata", "2027-07-15").zone, /Kolkata|Calcutta/);
    process.env.TZ = "UTC";
    assert.equal(noonOf("2027-01-15"), Date.UTC(2027, 0, 15, 12));
    process.env.TZ = "America/New_York";
    assert.equal(noonOf("2027-01-15"), Date.UTC(2027, 0, 15, 17)); // local noon
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

test("a card's place: the zone noted once, the sun added from its location, neither an edit", () => {
  const zone = { zone: "America/New_York", abbr: "EST", offset: -300, dst: false };
  const edited = editValue(day("2026-12-01"), item("dream"), "x", Date.UTC(2026, 11, 1, 14), -300);
  assert.equal(edited.meta.place, undefined);
  const noted = withPlace(edited, zone);
  assert.deepEqual(noted.meta.place, zone);
  assert.equal(noted.updatedAt, edited.updatedAt); // metadata, not an edit
  assert.equal(noted.log, edited.log);
  assert.equal(withPlace(noted, { ...zone, abbr: "EDT" }), noted); // noted once, and it describes the card's day, so it does not change
  // no location, no sun
  assert.equal(withSun(noted), noted);
  // with a location the sun is worked out for the card's own date and added beside the zone
  const located = withLoc(noted, makeLoc(40.7128, -74.006, 12), T0);
  const sunny = withSun(located);
  const sun = sunTimes("2026-12-01", 40.712800, -74.006);
  assert.deepEqual(sunny.meta.place, { ...zone, rise: sun.rise, set: sun.set });
  assert.equal(sunny.updatedAt, located.updatedAt);
  assert.deepEqual(withSun(sunny), sunny); // doing it again changes nothing
  // the location came later than the first edit: the zone is still there; with no zone yet, the sun gets the offset of the first edit
  const alone = withSun(withLoc(edited, makeLoc(40.7128, -74.006), T0));
  assert.deepEqual(alone.meta.place, { offset: -300, rise: sun.rise, set: sun.set });
  // where the sun stays up or down all day
  const north = withSun(withLoc(noted, makeLoc(69.6492, 18.9553), T0));
  assert.deepEqual([north.meta.place.polar, "rise" in north.meta.place], ["night", false]);
  const midsummer = withSun(withLoc({ ...noted, id: "2026-06-21", date: "2026-06-21" }, makeLoc(69.6492, 18.9553), T0));
  assert.deepEqual([midsummer.meta.place.polar, "rise" in midsummer.meta.place], ["day", false]);
  assert.deepEqual(placeSun(midsummer.meta.place), { polar: "day" });
  assert.deepEqual(placeSun(sunny.meta.place), { rise: sun.rise, set: sun.set });
  assert.equal(placeSun(noted.meta.place), undefined);
  assert.equal(placeSun(undefined), undefined);
  // it all survives a backup, and a merge keeps it whichever copy it was on
  const back = parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [sunny], T0))).days[0];
  assert.deepEqual(back.meta.place, sunny.meta.place);
  const newer = { ...editValue(day("2026-12-01"), item("dream"), "later", Date.UTC(2026, 11, 1, 20), -300) }; // no place on this copy
  assert.deepEqual(mergeDays([sunny], [newer])[0].meta.place, sunny.meta.place);
  assert.deepEqual(mergeDays([newer], [sunny])[0].meta.place, sunny.meta.place);
});

test("a place from a file is checked, never trusted", () => {
  const base = day("2026-12-01");
  const place = (p) => normalizeDay({ ...base, meta: { ...base.meta, place: p } }).meta.place;
  assert.deepEqual(place({ offset: -300, zone: "America/New_York", abbr: "EST", dst: false, rise: 1, set: 2 }), { offset: -300, zone: "America/New_York", abbr: "EST", dst: false, rise: 1, set: 2 });
  assert.deepEqual(place({ offset: 330 }), { offset: 330 }); // the offset is all it needs
  assert.equal(place({ zone: "America/New_York" }), undefined); // no offset
  assert.equal(place({ offset: 1.5 }), undefined);
  assert.equal(place({ offset: 900 }), undefined); // more than 14 hours
  assert.equal(place("nope"), undefined);
  assert.deepEqual(place({ offset: 0, zone: "<script>", abbr: "x".repeat(40), dst: "yes" }), { offset: 0 }); // bad pieces are dropped, the rest kept
  assert.deepEqual(place({ offset: 0, rise: 5 }), { offset: 0 }); // a sunrise with no sunset is dropped
  assert.deepEqual(place({ offset: 0, polar: "day" }), { offset: 0, polar: "day" });
  assert.deepEqual(place({ offset: 0, polar: "sideways" }), { offset: 0 });
  assert.deepEqual(place({ offset: 0, rise: 1, set: 2, polar: "day" }), { offset: 0, rise: 1, set: 2 }); // not both
});

test("the Date line names the zone and daylight saving, and shows the sun in the place's own zone", () => {
  const zone = { zone: "America/New_York", abbr: "EDT", offset: -240, dst: true };
  assert.equal(zoneText(zone), "America/New_York (EDT, daylight saving time)");
  assert.equal(zoneText({ ...zone, abbr: "EST", dst: false, offset: -300 }), "America/New_York (EST, standard time)");
  assert.equal(zoneText({ zone: "Asia/Kolkata", abbr: "GMT+5:30", offset: 330 }), "Asia/Kolkata (GMT+5:30)"); // no daylight saving: nothing said
  assert.equal(zoneText({ offset: -300 }), "UTC-05:00");
  assert.equal(zoneText({ offset: 330, dst: false }), "UTC+05:30 (standard time)");
  assert.equal(zoneText({ offset: 0 }), "UTC+00:00");
  // sunrise and sunset come from the place if it has them; the zone's own offset is used to show them
  const sun = sunTimes("2026-06-21", 40.7128, -74.006);
  const withSunTimes = { ...zone, rise: sun.rise, set: sun.set };
  const line = describeFacts(dateFacts("2026-06-21", { lat: 40.7128, lon: -74.006 }, withSunTimes), 0); // 0 is the wrong offset on purpose
  assert.match(line, /America\/New_York \(EDT, daylight saving time\) · sunrise 5:2\d AM · sunset 8:3\d PM · 15h \d\dm of daylight$/);
  // the stored sun wins over the location, because it is what was noted on the day
  const frozen = { ...zone, rise: Date.UTC(2026, 5, 21, 10, 0), set: Date.UTC(2026, 5, 21, 22, 0) };
  assert.match(describeFacts(dateFacts("2026-06-21", { lat: 40.7128, lon: -74.006 }, frozen), 0), /sunrise 6:00 AM · sunset 6:00 PM · 12h 00m of daylight/);
  // a zone but no sun yet: the zone shows, the sun does not
  const zoneOnly = describeFacts(dateFacts("2026-06-21", undefined, zone), 0);
  assert.match(zoneOnly, /America\/New_York \(EDT, daylight saving time\)$/);
  assert.doesNotMatch(zoneOnly, /sunrise/);
  // a card from before places existed still gets its sun from its location
  assert.match(describeFacts(dateFacts("2026-06-21", { lat: 40.7128, lon: -74.006 }, undefined), -240), /sunrise 5:2\d AM/);
  assert.match(describeFacts(dateFacts("2026-06-21", { lat: 69.6492, lon: 18.9553 }, { offset: 120, polar: "day" }), 0), /the sun does not set/);
});

test("distance between two places", () => {
  const nyc = { lat: 40.7128, lon: -74.006 }, tokyo = { lat: 35.6762, lon: 139.6503 }, london = { lat: 51.5074, lon: -0.1278 }, paris = { lat: 48.8566, lon: 2.3522 };
  assert.equal(distanceKm(nyc, nyc), 0);
  assert.ok(Math.abs(distanceKm(nyc, tokyo) - 10838) < 30, "New York to Tokyo");
  assert.ok(Math.abs(distanceKm(london, paris) - 344) < 5, "London to Paris");
  assert.equal(distanceKm(nyc, tokyo), distanceKm(tokyo, nyc)); // the same either way
  assert.ok(Math.abs(distanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 }) - 20015) < 5, "half way round the world");
  assert.ok(Math.abs(distanceKm({ lat: 89.9, lon: 0 }, { lat: 89.9, lon: 180 }) - 22) < 2, "across the pole");
  assert.deepEqual([0.2, 4.24, 10.4, 10838.4, 20015].map(distanceText), ["under 1 km", "4.2 km", "10 km", "10,838 km", "20,015 km"]);
});

test("location checkpoints: extra locations on a card, in order, never replacing the first, and not edits", () => {
  const T = Date.UTC(2027, 0, 10, 9);
  const first = withLoc(editValue(day("2027-01-10"), item("dream"), "hi", T, -300), makeLoc(40.7128, -74.006, 12), T);
  const ny = { zone: "America/New_York", abbr: "EST", offset: -300, dst: false };
  const tokyo = { zone: "Asia/Tokyo", abbr: "GMT+9", offset: 540 };
  const land = makeCheckpoint(T + 14 * 3600000, tokyo, makeLoc(35.6762, 139.6503, 30));
  assert.deepEqual(land, { at: T + 14 * 3600000, offset: 540, zone: "Asia/Tokyo", abbr: "GMT+9", loc: { lat: 35.6762, lon: 139.6503, acc: 30 } });
  const one = addCheckpoint(first, land);
  assert.deepEqual(one.loc, first.loc); // the first location is untouched
  assert.deepEqual(one.meta.checkpoints, [land]);
  assert.equal(one.updatedAt, first.updatedAt); // not an edit
  assert.equal(one.log, first.log);
  assert.equal(first.meta.checkpoints, undefined); // the card it was made from is untouched
  // more of them: kept oldest first whatever order they arrive in, and the same one twice is one
  const earlier = makeCheckpoint(T + 3600000, ny, makeLoc(40.65, -73.78));
  const two = addCheckpoint(one, earlier);
  assert.deepEqual(two.meta.checkpoints.map((c) => c.at), [T + 3600000, T + 14 * 3600000]);
  assert.equal(addCheckpoint(two, land).meta.checkpoints.length, 2);
  // a card with no location of its own can still have checkpoints
  assert.equal(addCheckpoint(day("2027-01-10"), land).loc, undefined);
  // only the latest MAX_CHECKPOINTS are kept
  let many = day("2027-01-10");
  for (let i = 0; i < MAX_CHECKPOINTS + 5; i++) many = addCheckpoint(many, makeCheckpoint(T + i * 60000, ny, makeLoc(40 + i / 1000, -74)));
  assert.equal(many.meta.checkpoints.length, MAX_CHECKPOINTS);
  assert.equal(many.meta.checkpoints[0].at, T + 5 * 60000);
  // a location that is not real makes no checkpoint
  assert.equal(makeCheckpoint(T, ny, null), null);
  assert.equal(makeCheckpoint(T, ny, { lat: 95, lon: 0 }), null);
  assert.equal(makeCheckpoint(NaN, ny, makeLoc(1, 1)), null);
  assert.equal(makeCheckpoint(T, { offset: 2000 }, makeLoc(1, 1)), null);
  // it reads as one line, with the distance from the first location
  assert.equal(describeCheckpoint(land, first.loc), "Asia/Tokyo (GMT+9) · 35.6762, 139.6503 (±30 m) · " + distanceText(distanceKm(first.loc, land.loc)) + " from the first edit");
  assert.match(describeCheckpoint(land, first.loc), /10,8\d\d km from the first edit$/);
  assert.equal(describeCheckpoint(land, undefined), "Asia/Tokyo (GMT+9) · 35.6762, 139.6503 (±30 m)");
  assert.equal(describeCheckpoint({ offset: -300, loc: { lat: 1, lon: 2 } }, undefined), "UTC-05:00 · 1, 2");
});

test("checkpoints survive a backup field for field, are checked on import, and merge from both copies", () => {
  const T = Date.UTC(2027, 0, 10, 9);
  const a = makeCheckpoint(T, { zone: "America/New_York", abbr: "EST", offset: -300, dst: false }, makeLoc(40.7128, -74.006, 12));
  const b = makeCheckpoint(T + 50000000, { zone: "Asia/Tokyo", abbr: "GMT+9", offset: 540 }, makeLoc(35.6762, 139.6503));
  const d = addCheckpoint(addCheckpoint(day("2027-01-10"), b), a);
  const file = JSON.parse(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T)));
  assert.deepEqual(file.days[0].meta.checkpoints, [a, b]);
  const back = parseImport(JSON.stringify(file));
  assert.deepEqual(JSON.parse(JSON.stringify(buildExport(back.stamp, back.days, T))), file); // nothing added, nothing dropped
  // bad ones are dropped, good ones kept, and the order is put right
  const messy = [b, { ...a, loc: { lat: 200, lon: 0 } }, { ...a, at: "x" }, { ...a, offset: 9999 }, "nope", null, { ...a, at: T + 1, zone: "<b>" }, a, a]; // the last two are the same checkpoint twice
  const cleaned = normalizeDay({ ...d, meta: { ...d.meta, checkpoints: messy } }).meta.checkpoints;
  assert.deepEqual(cleaned.map((c) => [c.at, c.zone]), [[T, "America/New_York"], [T + 1, undefined], [T + 50000000, "Asia/Tokyo"]]); // a bad name is dropped, the checkpoint kept; a repeat is one
  assert.equal(normalizeDay({ ...d, meta: { ...d.meta, checkpoints: "nope" } }).meta.checkpoints, undefined);
  assert.equal(normalizeDay({ ...d, meta: { ...d.meta, checkpoints: [] } }).meta.checkpoints, undefined);
  // two copies of a card, each with a checkpoint the other lacks: the merge has both, whichever copy wins
  const left = addCheckpoint(editValue(day("2027-01-10"), item("dream"), "mine", T + 10, 0), a);
  const right = addCheckpoint(editValue(day("2027-01-10"), item("dream"), "theirs", T + 20, 0), b);
  assert.deepEqual(mergeDays([left], [right])[0].meta.checkpoints, [a, b]);
  assert.deepEqual(mergeDays([right], [left])[0].meta.checkpoints, [a, b]);
  assert.equal(mergeDays([left], [right])[0].values.dream, "theirs"); // the later edit still wins
  // the readable exports leave the places out, like the first location
  const md = cardMarkdown(d), txt = cardText(d);
  for (const out of [md, txt]) assert.doesNotMatch(out, /35\.6762|40\.7128|Tokyo|checkpoint/i);
});

test("every card has a uuid, a star that starts off, and no emoji until it is edited", () => {
  const d = day("2027-01-01"), e = day("2027-01-01");
  assert.ok(isUuid(d.uuid) && isUuid(e.uuid));
  assert.notEqual(d.uuid, e.uuid); // even two cards for the same date are told apart
  assert.match(d.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(d.starred, false);
  assert.equal("emoji" in d, false);
  assert.equal("starredAt" in d, false);
  assert.equal(isUuid("0AF5CE9A5B2143D3AFDF1BDB1AEBBB0A"), false); // not in the usual written form
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(isUuid(null), false);
});

test("a card's uuid never changes, whatever is done to the card", () => {
  const T = Date.UTC(2027, 0, 10, 9);
  const d0 = day("2027-01-10");
  const steps = {
    editValue: (d) => editValue(d, item("dream"), "hello", T, -300),
    addEntry: (d) => addEntry(d, item("done"), "an entry", T, -300),
    updateEntry: (d) => updateEntry(addEntry(d, item("done"), "an entry", T, -300), item("done"), getValue(addEntry(d, item("done"), "an entry", T, -300), item("done"))[0].id, "changed", T + 1, -300),
    addRoll: (d) => addRoll(d, item("die"), 3, T, -300),
    setChoices: (d) => setChoices(d, "tags", ["Work"], T),
    restamp: (d) => restamp(d, normalizeStamp({ sections: [] }), T),
    recordView: (d) => recordView(d, T),
    bumpInteraction: (d) => bumpInteraction(d, "taps"),
    addInputType: (d) => addInputType(d, "2027-01-10", "insertText"),
    addAttention: (d) => addAttention(d, "2027-01-10", 5000, 100),
    withLoc: (d) => withLoc(d, makeLoc(1, 2), T),
    withPlace: (d) => withPlace(d, { offset: -300 }),
    withSun: (d) => withSun(withLoc(d, makeLoc(40, -74), T)),
    addCheckpoint: (d) => addCheckpoint(d, makeCheckpoint(T, { offset: 0 }, makeLoc(1, 2))),
    markImported: (d) => markImported(d, T),
    setStar: (d) => setStar(d, true, T),
    withEmoji: (d) => withEmoji(d, "🦊"),
    normalizeDay: (d) => normalizeDay(JSON.parse(JSON.stringify(d))),
    parseImport: (d) => parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T))).days[0],
    mergeWithItself: (d) => mergeDays([d], [d])[0],
    mergeWithALaterEdit: (d) => mergeDays([d], [{ ...editValue(d, item("dream"), "later", T, 0) }])[0],
  };
  for (const [name, step] of Object.entries(steps)) assert.equal(step(d0).uuid, d0.uuid, name);
  // all of them in a row
  let d = d0;
  for (const step of Object.values(steps)) d = step(d);
  assert.equal(d.uuid, d0.uuid);
  assert.equal(JSON.parse(JSON.stringify(d)).uuid, d0.uuid);
});

test("a card with no uuid is given the same one every time, so reading an old file again never changes it", () => {
  const { uuid, ...old } = day("2027-01-01");
  const given = normalizeDay(old);
  assert.ok(isUuid(given.uuid));
  assert.match(given.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(normalizeDay({ ...old }).uuid, given.uuid); // the same every time
  assert.equal(normalizeDay(JSON.parse(JSON.stringify(old))).uuid, given.uuid);
  assert.equal(normalizeDay(given).uuid, given.uuid); // and once it is stored it is just kept
  assert.notEqual(normalizeDay({ ...old, id: "2027-01-02", date: "2027-01-02" }).uuid, given.uuid); // another date, another card
  assert.notEqual(normalizeDay({ ...old, createdAt: old.createdAt + 1 }).uuid, given.uuid);
  for (const bad of ["not a uuid", 7, null, "", "0AF5CE9A5B2143D3AFDF1BDB1AEBBB0A"]) assert.equal(normalizeDay({ ...old, uuid: bad }).uuid, given.uuid, String(bad));
  assert.equal(normalizeDay({ ...old, uuid: "0AF5CE9A-5B21-43D3-AFDF-1BDB1AEBBB0A" }).uuid, "0af5ce9a-5b21-43d3-afdf-1bdb1aebbb0a"); // written the usual way, lower case
  // importing the same uuid-less file twice, or on two devices, leaves the card exactly as it was
  const file = JSON.stringify({ app: "deckard", schema: 12, settings: { stamp: DEFAULT_STAMP }, days: [old] });
  const first = parseImport(file).days[0], again = parseImport(file).days[0];
  assert.equal(first.uuid, again.uuid);
  assert.equal(mergeDays([first], [again])[0].uuid, first.uuid);
  assert.equal(mergeDays([again], [first])[0].uuid, first.uuid);
  assert.equal(emojiFor(first.uuid), emojiFor(again.uuid));
});

test("the emoji: a list of single, plain emoji; picked at random; chosen once and never changed", () => {
  assert.ok(EMOJI.length >= 100);
  assert.equal(new Set(EMOJI).size, EMOJI.length); // no repeats
  const seg = new Intl.Segmenter();
  for (const e of EMOJI) {
    assert.ok(/^\p{Emoji_Presentation}$/u.test(e), e + " shows as an emoji on its own");
    assert.equal([...seg.segment(e)].length, 1, e + " is one character");
    assert.ok(isEmoji(e), e);
  }
  for (const star of ["⭐", "🌟", "✨"]) assert.equal(EMOJI.includes(star), false, "no stars: " + star); // they would be mistaken for the star on a card
  // picked from the uuid: the same card always gets the same one, a random uuid gives a random-looking one, and every emoji can come up
  const some = "0af5ce9a-5b21-43d3-afdf-1bdb1aebbb0a";
  assert.equal(emojiFor(some), emojiFor(some));
  assert.ok(EMOJI.includes(emojiFor(some)));
  const picks = Array.from({ length: 6000 }, () => emojiFor(crypto.randomUUID()));
  assert.ok(new Set(picks).size > EMOJI.length * 0.95, "nearly every emoji comes up");
  const counts = new Map(); for (const e of picks) counts.set(e, (counts.get(e) ?? 0) + 1);
  assert.ok(Math.max(...counts.values()) < (6000 / EMOJI.length) * 3.5, "none is picked far more than the others");
  // chosen once
  const base = day();
  const d = withEmoji(base, "🦊");
  assert.equal(d.emoji, "🦊");
  assert.equal(withEmoji(d, "🐙"), d); // a second one is ignored
  assert.equal(withEmoji(day(), "hello").emoji, undefined); // text is not an emoji
  assert.equal(withEmoji(day(), "").emoji, undefined);
  assert.deepEqual([d.updatedAt, d.log, base.emoji], [base.updatedAt, base.log, undefined]); // not an edit, and the card it was made from is untouched
  // what counts as an emoji when read from a file
  for (const ok of ["🦊", "🧑‍🌾", "👍🏽", "☀️"]) assert.ok(isEmoji(ok), ok);
  for (const bad of ["a", "ab", "🦊🐙", "<b>", "🦊a", "", " ", 7, null, "🦊".repeat(10)]) assert.equal(isEmoji(bad), false, String(bad));
  assert.equal(normalizeDay({ ...d, emoji: "<script>" }).emoji, undefined);
  assert.equal(normalizeDay({ ...d, emoji: "🐙" }).emoji, "🐙"); // any real emoji is kept, so a longer list later does not break old files
});

test("the star: true or false, set by you, not an edit, and it counts as something worth backing up", () => {
  const T = Date.UTC(2027, 0, 10, 9);
  const d = day("2027-01-10");
  const on = setStar(d, true, T);
  assert.deepEqual([on.starred, on.starredAt], [true, T]);
  assert.equal(on.updatedAt, d.updatedAt); // not an edit
  assert.equal(on.log, d.log);
  assert.equal(setStar(on, true, T + 5), on); // starring a starred card changes nothing, so the time it was set is kept
  const off = setStar(on, false, T + 10);
  assert.deepEqual([off.starred, off.starredAt], [false, T + 10]); // unstarring is remembered too
  assert.equal(setStar(d, false, T), d);
  assert.equal(hasContent(d), false);
  assert.equal(hasContent(on), true); // a blank card with a star is still yours
  assert.equal(hasContent(off), false);
  // read from a file: only true counts as starred
  const read = (v) => normalizeDay({ ...d, starred: v }).starred;
  assert.deepEqual([true, false, "true", 1, null, undefined].map(read), [true, false, false, false, false, false]);
  assert.equal(normalizeDay({ ...off }).starredAt, T + 10);
  assert.equal("starredAt" in normalizeDay({ ...d, starredAt: -5 }), false);
});

test("a backup carries uuid, star and emoji exactly, and a merge settles on one answer whichever way round", () => {
  const T = Date.UTC(2027, 0, 10, 9);
  const d = setStar(withEmoji(editValue(day("2027-01-10"), item("dream"), "hi", T, -300), "🦊"), true, T + 1);
  const file = JSON.parse(JSON.stringify(buildExport(DEFAULT_STAMP, [d], T)));
  assert.deepEqual([file.days[0].uuid, file.days[0].emoji, file.days[0].starred], [d.uuid, "🦊", true]);
  const back = parseImport(JSON.stringify(file));
  assert.deepEqual(JSON.parse(JSON.stringify(buildExport(back.stamp, back.days, T))), file); // nothing added, nothing dropped
  // two copies of one date made on two devices: both settle on the uuid and emoji of the copy made first
  const mk = (createdAt, uuid, emoji, extra = {}) => ({ ...day("2027-01-10"), createdAt, uuid, ...(emoji ? { emoji } : {}), ...extra });
  const A = mk(1000, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "🦊"), B = mk(2000, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "🐙");
  for (const [x, y] of [[A, B], [B, A]]) {
    const m = mergeDays([x], [y])[0];
    assert.deepEqual([m.uuid, m.emoji], [A.uuid, "🦊"]);
  }
  // the same creation time (a card both devices had before uuids): the smaller one, from either side
  const C = mk(1000, "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "🐙"), D = mk(1000, "00000000-dddd-4ddd-8ddd-dddddddddddd", "🦊");
  assert.deepEqual([mergeDays([C], [D])[0].uuid, mergeDays([D], [C])[0].uuid], [D.uuid, D.uuid]);
  assert.deepEqual([mergeDays([C], [D])[0].emoji, mergeDays([D], [C])[0].emoji], ["🐙" < "🦊" ? "🐙" : "🦊", "🐙" < "🦊" ? "🐙" : "🦊"]);
  // one copy has an emoji and the other does not yet: the emoji is kept
  assert.equal(mergeDays([mk(1000, A.uuid)], [mk(2000, B.uuid, "🐙")])[0].emoji, "🐙");
  assert.equal(mergeDays([mk(1000, A.uuid, "🐙")], [mk(2000, B.uuid)])[0].emoji, "🐙");
  assert.equal("emoji" in mergeDays([mk(1000, A.uuid)], [mk(2000, B.uuid)])[0], false);
  // the star: the copy that set it last decides, even when the other copy has the later text edit
  const starredEarly = setStar(mk(1000, A.uuid, undefined, { updatedAt: 5000 }), true, 3000);
  const editedLater = mk(1000, A.uuid, undefined, { updatedAt: 9000, values: { dream: "later text" } });
  for (const [x, y] of [[starredEarly, editedLater], [editedLater, starredEarly]]) {
    const m = mergeDays([x], [y])[0];
    assert.deepEqual([m.starred, m.values.dream], [true, "later text"]); // the star survives and so does the later edit
  }
  const unstarredLater = setStar(setStar(mk(1000, A.uuid), true, 3000), false, 4000);
  assert.equal(mergeDays([starredEarly], [unstarredLater])[0].starred, false); // an unstar that came later wins
  assert.equal(mergeDays([unstarredLater], [starredEarly])[0].starred, false);
  assert.equal(mergeDays([setStar(mk(1000, A.uuid), true, 3000)], [setStar(mk(1000, A.uuid), true, 3000)])[0].starred, true);
  assert.equal(mergeDays([mk(1000, A.uuid)], [mk(1000, A.uuid)])[0].starred, false);
});

test("calendar: months move across year boundaries, in both directions and by years, and can be held in range", () => {
  assert.equal(monthOf("2026-12-03"), "2026-12");
  assert.deepEqual([["2026-12", 1], ["2027-01", -1], ["2026-12", -12], ["2026-12", 12], ["2026-01", -1], ["2026-03", 25], ["2026-03", -15], ["2026-06", 0], ["2026-01", 11], ["2026-12", 13]].map(([m, n]) => shiftMonth(m, n)),
    ["2027-01", "2026-12", "2025-12", "2027-12", "2025-12", "2028-04", "2024-12", "2026-06", "2026-12", "2028-01"]);
  // stepping a month at a time visits every month once, and stepping back undoes it
  let m = "2024-11"; const seen = [];
  for (let i = 0; i < 40; i++) { seen.push(m); m = shiftMonth(m, 1); }
  assert.equal(new Set(seen).size, 40);
  assert.deepEqual(seen.slice(0, 4), ["2024-11", "2024-12", "2025-01", "2025-02"]);
  for (let i = 0; i < 40; i++) m = shiftMonth(m, -1);
  assert.equal(m, "2024-11");
  assert.deepEqual([clampMonth("2026-05", "2026-01", "2026-12"), clampMonth("2025-05", "2026-01", "2026-12"), clampMonth("2027-05", "2026-01", "2026-12")], ["2026-05", "2026-01", "2026-12"]);
  assert.deepEqual(["2026-12", "2027-01", "2026-09"].map((x) => monthLabel(x)), ["December 2026", "January 2027", "September 2026"]);
});

test("calendar: a month's weeks, Sunday first, with blanks only before the 1st and after the last day", () => {
  const dayCount = { "01": 31, "03": 31, "04": 30, "05": 31, "06": 30, "07": 31, "08": 31, "09": 30, "10": 31, "11": 30, "12": 31 };
  assert.deepEqual([monthDays("2027-02"), monthDays("2028-02"), monthDays("2100-02"), monthDays("2000-02"), monthDays("2026-04"), monthDays("2026-12")], [28, 29, 28, 29, 30, 31]);
  // every month for six years: the right days, in order, in the right columns, with no empty rows
  for (let y = 2025; y <= 2030; y++) for (let mo = 1; mo <= 12; mo++) {
    const ym = `${y}-${String(mo).padStart(2, "0")}`;
    const weeks = monthWeeks(ym), flat = weeks.flat();
    const n = monthDays(ym);
    assert.ok(weeks.length >= 4 && weeks.length <= 6, ym);
    assert.ok(weeks.every((w) => w.length === 7 && w.some((c) => c !== null)), ym + " rows are full and none is empty");
    const days = flat.filter((c) => c !== null);
    assert.deepEqual(days, Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`), ym);
    const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
    assert.equal(flat.indexOf(days[0]), first, ym + " starts in the column of its weekday");
    assert.ok(flat.slice(0, first).every((c) => c === null) && flat.slice(first + n).every((c) => c === null), ym + " blanks only at the ends");
    for (const [i, c] of flat.entries()) if (c) assert.equal(new Date(c + "T00:00:00Z").getUTCDay(), i % 7, c + " is under its own weekday");
  }
  // known months
  assert.deepEqual(monthWeeks("2026-12")[0], [null, null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]); // 1 December 2026 is a Tuesday
  assert.equal(monthWeeks("2026-12").length, 5);
  assert.deepEqual([monthWeeks("2026-02").length, monthWeeks("2026-02").flat().includes(null)], [4, false]); // starts on a Sunday, 28 days: four full rows
  assert.equal(monthWeeks("2027-01")[0].filter((c) => c === null).length, 5); // starts on a Friday
  assert.equal(monthWeeks("2027-01").length, 6);
  assert.equal(monthWeeks("2028-02").flat().filter(Boolean).length, 29);
});

test("calendar: a day lands on its own date whatever the device's time zone", () => {
  const was = process.env.TZ;
  try {
    const answers = ["UTC", "America/Los_Angeles", "Pacific/Kiritimati", "Asia/Kolkata", "Pacific/Pago_Pago"].map((tz) => {
      process.env.TZ = tz;
      return JSON.stringify([monthWeeks("2026-12"), monthLabel("2026-12"), shiftMonth("2026-12", 1), monthDays("2028-02")]);
    });
    assert.equal(new Set(answers).size, 1);
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

test("the deck: 52 distinct cards, each with a face and a name", () => {
  assert.equal(DECK.length, 52);
  assert.equal(new Set(DECK).size, 52);
  assert.deepEqual([RANKS.length, SUITS.length], [13, 4]);
  for (const suit of SUITS) assert.equal(DECK.filter((c) => c.endsWith(suit)).length, 13, suit);
  for (const rank of RANKS) assert.equal(DECK.filter((c) => c === rank + c.slice(-1)).length, 4, rank);
  assert.deepEqual([DECK[0], DECK[12], DECK[13], DECK.at(-1)], ["AS", "KS", "AH", "KC"]);
  assert.ok(DECK.every(isCard));
  for (const bad of ["1S", "11H", "AX", "as", "10h", "", "ASS", "BH", "0C", null, undefined, 7, ["AS"], { card: "AS" }]) assert.equal(isCard(bad), false, String(bad));
  assert.deepEqual(["AS", "10H", "QD", "2C", "JH"].map(cardFace), ["A♠", "10♥", "Q♦", "2♣", "J♥"]);
  assert.deepEqual(["AS", "10H", "QD", "2C", "KC", "JH"].map(cardName), ["ace of spades", "10 of hearts", "queen of diamonds", "2 of clubs", "king of clubs", "jack of hearts"]);
  assert.deepEqual(["AH", "KD", "2S", "QC"].map(isRed), [true, true, false, false]);
  assert.equal(new Set(DECK.map(cardName)).size, 52); // every name is different
});

test("dealing: any of the 52 cards, at random, with fixed random numbers giving fixed cards", () => {
  assert.equal(dealCard(() => 0), "AS");
  assert.equal(dealCard(() => 0.999999), "KC");
  assert.equal(dealCard(() => 1), "KC"); // never off the end
  assert.equal(dealCard(() => 13 / 52), "AH");
  const seen = new Map();
  for (let i = 0; i < 5200; i++) { const c = dealCard(); assert.ok(isCard(c)); seen.set(c, (seen.get(c) ?? 0) + 1); }
  assert.equal(seen.size, 52); // every card can come up
  assert.ok(Math.max(...seen.values()) < 200, "none comes up far more than the others");
});

test("a card deal item: every deal recorded with its time, logged, checked, and read back from a backup", () => {
  const T = Date.UTC(2027, 0, 10, 9);
  const t = normalizeStamp({ sections: [{ id: "s", title: "Fidget", items: [{ id: "deal", type: "deal", label: "Deal" }, { id: "die", type: "dice", label: "Die", sides: 6 }, { id: "tx", type: "text", label: "Text" }] }] });
  const [deal, die, tx] = t.sections[0].items;
  assert.equal(deal.type, "deal");
  const d0 = makeDay("2027-01-10", t, T, -300);
  assert.deepEqual(getValue(d0, deal), []);
  assert.equal(hasContent(d0), false);
  const deck = ["7H", "AS"];
  let d = addDeal(d0, deal, deck[0], T + 1000, -300);
  d = addDeal(d, deal, deck[1], T + 2000, -300);
  assert.deepEqual(getValue(d, deal).map((r) => [r.card, r.at, r.offset]), [[deck[0], T + 1000, -300], [deck[1], T + 2000, -300]]);
  assert.ok(getValue(d, deal).every((r) => typeof r.id === "string" && r.id));
  assert.deepEqual(d.log.map((e) => [e.kind, e.type, e.value.card]), [["add", "deal", deck[0]], ["add", "deal", deck[1]]]);
  assert.equal(d.updatedAt, T + 2000);
  assert.equal(d.meta.origin, "day-of"); // the first deal is the first edit
  assert.equal(richness(d), 0); // dealing is not writing
  assert.equal(hasContent(d), true);
  assert.equal(d.meta.typing, undefined);
  // anything that is not one of the 52 cards, or not a card deal item, changes nothing
  for (const bad of ["1S", "11H", "", "as", null, 7, "7h"]) assert.equal(addDeal(d, deal, bad, T + 3000, 0), d, String(bad));
  assert.equal(addDeal(d, die, "7H", T + 3000, 0), d);
  assert.equal(addDeal(d, tx, "7H", T + 3000, 0), d);
  assert.equal(addDeal(d0, deal, "7H", T, 0).values.die, undefined);
  // read from a backup: only real cards with a real time survive, in order; the rest of the card is untouched
  const file = JSON.parse(JSON.stringify(buildExport(t, [d], T)));
  const back = parseImport(JSON.stringify(file));
  assert.deepEqual(JSON.parse(JSON.stringify(buildExport(back.stamp, back.days, T))), file); // exact
  const forged = normalizeDay({ ...d, values: { deal: [{ card: "7H", at: T }, { card: "ZZ", at: T }, { card: "AS" }, { card: "KD", at: T + 5, id: "mine", offset: 60 }, null, "x", { at: T }] } });
  assert.deepEqual(forged.values.deal.map((r) => [r.card, r.id === "mine" ? "mine" : "new", r.offset]), [["7H", "new", 0], ["KD", "mine", 60]]);
  assert.equal(normalizeDay({ ...d, values: { deal: "7H" } }).values.deal, undefined); // not a list: dropped
  // the readable exports show the cards as faces
  const [f0, f1] = [cardFace(deck[0]), cardFace(deck[1])];
  assert.match(cardMarkdown(d), new RegExp(`\\*\\*Deal \\(52-card deck\\)\\*\\*\\n- \\d+:\\d\\d:\\d\\d [AP]M · ${f0}\\n- \\d+:\\d\\d:\\d\\d [AP]M · ${f1}\\n`));
  assert.match(cardText(d), new RegExp(`Deal \\(52-card deck\\):\\n {2}- \\d+:\\d\\d:\\d\\d [AP]M {2}${f0}\\n {2}- \\d+:\\d\\d:\\d\\d [AP]M {2}${f1}`));
  assert.match(cardMarkdown(d0), /\*\*Deal \(52-card deck\)\*\*\n_\(nothing\)_/);
});

test("parseImport rejects bad files and drops bad days", () => {
  assert.equal(parseImport("{").ok, false);
  assert.equal(parseImport(JSON.stringify({ app: "toothup", schema: 1 })).ok, false);
  assert.match(parseImport(JSON.stringify({ app: "deckard", schema: 20 })).error, /newer/);
  const r = parseImport(JSON.stringify({ app: "deckard", schema: 1, settings: {}, days: [{ id: "bad" }, day()] }));
  assert.ok(r.ok);
  assert.equal(r.days.length, 1);
  assert.equal(r.dropped, 1);
  assert.equal(r.stamp, null);
});

test("normalizeDay drops malformed entries and mismatched values", () => {
  const d = normalizeDay({ ...day(), values: { done: [{ text: "ok", at: T0 }, { text: "", at: T0 }, { at: 1 }], weight: "yes", dream: "z" } });
  assert.equal(d.values.done.length, 1);
  assert.equal(d.values.done[0].offset, 0);
  assert.ok(d.values.done[0].id);
  assert.equal("weight" in d.values, false);
  assert.equal(d.values.dream, "z");
  assert.equal(normalizeDay({ id: "2027-13-01" }), null);
});

test("backup reminder: weekly, snoozable, only with data", () => {
  const now = T0;
  const base = { hasData: true, lastBackupAt: null, remindAfter: null, now };
  assert.equal(backupDue(base), true);
  assert.equal(backupDue({ ...base, hasData: false }), false);
  assert.equal(backupDue({ ...base, lastBackupAt: now - 6 * 86400000 }), false);
  assert.equal(backupDue({ ...base, lastBackupAt: now - 8 * 86400000 }), true);
  assert.equal(backupDue({ ...base, remindAfter: now + 1000 }), false);
  assert.equal(ago(null, now), "never");
  assert.equal(ago(now - 3 * 86400000, now), "3 days ago");
});

test("a location may carry altitude and speed, kept only when they are real", () => {
  assert.deepEqual(makeLoc(34.0212961, -118.4203551, 5.6, 70.6, 1.44), { lat: 34.021296, lon: -118.420355, acc: 6, alt: 71, speed: 1.4 });
  assert.deepEqual(makeLoc(1, 2, 3), { lat: 1, lon: 2, acc: 3 }); // as before
  assert.deepEqual(makeLoc(1, 2, 3, null, null), { lat: 1, lon: 2, acc: 3 }); // a phone without them reports null
  assert.deepEqual(makeLoc(1, 2, 3, undefined, -1), { lat: 1, lon: 2, acc: 3 }); // a negative speed means unknown
  assert.equal(makeLoc(1, 2, 3, -0.2, 0).alt, 0); // never -0
  assert.deepEqual(makeLoc(1, 2, 3, -35.4, 0), { lat: 1, lon: 2, acc: 3, alt: -35, speed: 0 }); // below sea level is real; standing still is a speed of 0
  for (const bad of [NaN, Infinity, "70", 30000, {}]) assert.equal(makeLoc(1, 2, 3, bad, bad).alt, undefined, String(bad));
  assert.equal(locText({ lat: 34.021296, lon: -118.420355, acc: 6 }), "34.021296, -118.420355 (±6 m)");
  assert.equal(locText({ lat: 34.021296, lon: -118.420355, acc: 6, alt: 1234, speed: 1.4 }), "34.021296, -118.420355 (±6 m), elevation 1,234 m, moving 1.4 m/s");
  assert.equal(locText({ lat: 1, lon: 2, alt: 3, speed: 0 }), "1, 2, elevation 3 m"); // standing still says nothing about moving
  // they survive a checkpoint, a backup and a merge
  const cp = makeCheckpoint(5, { offset: 0 }, makeLoc(1, 2, 3, 40, 2));
  assert.deepEqual(cp.loc, { lat: 1, lon: 2, acc: 3, alt: 40, speed: 2 });
  const d = { ...makeDay("2027-01-10", DEFAULT_STAMP, 1000, 0), loc: makeLoc(1, 2, 3, 40, 2) };
  assert.deepEqual(normalizeDay(JSON.parse(JSON.stringify(d))).loc, d.loc);
  assert.match(describeCheckpoint(cp, undefined), /1, 2 \(±3 m\), elevation 40 m, moving 2 m\/s/);
});

test("the device a card was first edited on: checked, noted once, kept through backups and merges", () => {
  const all = { name: "  iPhone ", orientation: "portrait", app: true, scheme: "dark", lang: "en-US", online: false };
  assert.deepEqual(makeDevice(all), { name: "iPhone", orientation: "portrait", app: true, scheme: "dark", lang: "en-US", online: false });
  assert.equal(makeDevice(null), null);
  assert.equal(makeDevice({}), null);
  assert.equal(makeDevice({ orientation: "sideways", app: "yes", scheme: "blue", lang: "<script>", online: 1, name: "  " }), null); // nothing usable
  assert.deepEqual(makeDevice({ orientation: "sideways", app: false, lang: "fr" }), { app: false, lang: "fr" }); // the rest is kept
  assert.equal(makeDevice({ name: "a\nb\u0000c" }).name, "a b c"); // no control characters
  assert.equal(makeDevice({ name: "x".repeat(100) }).name.length, 40);
  assert.equal(deviceText(makeDevice(all)), "iPhone · portrait · Home Screen app · dark mode · en-US · offline");
  assert.equal(deviceText({ app: false, online: true }), "in the browser · online");
  // noted once, and never replaced
  const d0 = makeDay("2027-01-10", DEFAULT_STAMP, 1000, 0);
  const d1 = withDevice(d0, all);
  assert.deepEqual(d1.meta.device, makeDevice(all));
  assert.equal(withDevice(d1, { name: "iPad" }), d1);
  assert.equal(withDevice(d0, {}), d0); // nothing to note
  assert.equal(d1.updatedAt, d0.updatedAt); // metadata, not an edit
  assert.equal(d0.meta.device, undefined);
  // read from a backup, forged values cleaned
  assert.deepEqual(normalizeDay(JSON.parse(JSON.stringify(d1))).meta.device, d1.meta.device);
  assert.deepEqual(normalizeDay({ ...d1, meta: { ...d1.meta, device: { name: "Mac", scheme: "pink", extra: 1 } } }).meta.device, { name: "Mac" });
  assert.equal(normalizeDay({ ...d1, meta: { ...d1.meta, device: "iPhone" } }).meta.device, undefined);
  // merging: the copy that has the device keeps it, whichever is the later edit
  const edited = { ...d0, updatedAt: 5000 };
  assert.deepEqual(mergeDays([d1], [edited]).find((x) => x.id === d1.id).meta.device, d1.meta.device);
  assert.deepEqual(mergeDays([edited], [d1]).find((x) => x.id === d1.id).meta.device, d1.meta.device);
  assert.deepEqual(mergeDays([{ ...d1, updatedAt: 9000 }], [edited]).find((x) => x.id === d1.id).meta.device, d1.meta.device);
});

test("counter items: each tap counted with its time, logged, undoable, checked, exported", () => {
  const T = Date.UTC(2027, 0, 10, 9);
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "Day", items: [{ id: "water", type: "counter", label: "Water" }, { id: "tx", type: "text", label: "Text" }] }] });
  const [water, tx] = stamp.sections[0].items;
  assert.equal(water.type, "counter");
  const d0 = makeDay("2027-01-10", stamp, T, -300);
  assert.deepEqual(getValue(d0, water), []);
  assert.equal(hasContent(d0), false);
  let d = addTally(d0, water, T + 1000, -300);
  d = addTally(d, water, T + 2000, -300);
  assert.deepEqual(getValue(d, water).map((r) => [r.at, r.offset]), [[T + 1000, -300], [T + 2000, -300]]);
  assert.ok(getValue(d, water).every((r) => typeof r.id === "string" && r.id));
  assert.deepEqual(d.log.map((e) => [e.kind, e.type]), [["add", "counter"], ["add", "counter"]]);
  assert.equal(d.updatedAt, T + 2000);
  assert.equal(d.meta.origin, "day-of");
  assert.equal(richness(d), 0);
  assert.equal(addTally(d, tx, T + 3000, 0), d); // not a counter
  // undo takes back the latest only, logged as a removal
  const before = d;
  d = undoLast(d, water, T + 4000, -300);
  assert.equal(getValue(d, water).length, 1);
  assert.deepEqual([d.log.at(-1).kind, d.log.at(-1).prev.id], ["remove", getValue(before, water)[1].id]);
  assert.equal(undoLast(d0, water, T, 0), d0); // nothing to take back
  assert.equal(undoLast(d, tx, T, 0), d);
  // a backup round trip is exact, and forged values are cleaned
  const file = JSON.parse(JSON.stringify(buildExport(stamp, [d], T)));
  const back = parseImport(JSON.stringify(file));
  assert.deepEqual(JSON.parse(JSON.stringify(buildExport(back.stamp, back.days, T))), file);
  const forged = normalizeDay({ ...d, values: { water: [{ at: T }, { at: "x" }, null, {}, { at: T + 2, id: "w", offset: 60 }] } });
  assert.deepEqual(forged.values.water.map((r) => [r.id === "w" ? "w" : "new", r.offset]), [["new", 0], ["w", 60]]);
  assert.equal(normalizeDay({ ...d, values: { water: "3" } }).values.water, undefined);
  // existing stamps keep their ids
  assert.equal(stampId(normalizeStamp(DEFAULT_STAMP)), stampId(DEFAULT_STAMP));
  // the readable exports
  assert.match(cardMarkdown(d), /\*\*Water: 1\*\*\n- \d+:\d\d:\d\d [AP]M\n/);
  assert.match(cardText(d), /Water: 1:\n {2}- \d+:\d\d:\d\d [AP]M/);
  assert.match(cardMarkdown(d0), /\*\*Water: 0\*\*/);
});

test("read views: edit, then the timeline and the card, which show everything on the card and say so when it is empty", () => {
  assert.deepEqual(MODES.map(([id, name]) => [id, name]), [["edit", "Edit"], ["card", "Card"], ["timeline", "Timeline"]]);
  // a tiny element builder: text of everything below an element
  const h = (tag, props = {}, ...kids) => ({ tag, props, kids: kids.flat(Infinity).filter((k) => k != null && k !== false) });
  const text = (n) => (typeof n === "string" ? n : n.kids.map(text).join(" "));
  const T = Date.UTC(2027, 0, 10, 9);
  const long = "A long scribbled thought. ".repeat(20).trim();
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "Day", items: [
    { id: "a", type: "line", label: "Song" }, { id: "b", type: "text", label: "Scratch" }, { id: "c", type: "entries", label: "Done" },
    { id: "d", type: "checkbox", label: "Drink" }, { id: "e", type: "dice", label: "Roll", sides: 6 }, { id: "f", type: "deal", label: "Deal" }, { id: "g", type: "counter", label: "Water" }, { id: "x", type: "line", label: "Unfilled" }, { id: "n", type: "note", label: "Note", text: "reference" }] }] });
  const [song, scratch, done, drink, die, deal, water] = stamp.sections[0].items;
  let d = makeDay("2027-01-10", stamp, T, -300);
  const empty = d;
  d = editValue(d, song, "Fade into you", T + 1000, -300);
  d = editValue(d, scratch, `${long}\n\nsecond paragraph`, T + 2000, -300);
  d = addEntry(d, done, "Shipped the thing", T + 3000, -300);
  d = editValue(d, drink, true, T + 4000, -300);
  d = addRoll(d, die, 4, T + 5000, -300);
  d = addDeal(d, deal, "7H", T + 6000, -300);
  d = addTally(d, water, T + 7000, -300);
  for (const mode of ["timeline", "card"]) {
    const said = text(renderView(mode, d, h));
    for (const must of ["Fade into you", "Shipped the thing"]) assert.ok(said.includes(must), `${mode} shows ${must}`);
    assert.ok(!said.includes("[object"), mode);
    assert.ok(!said.includes("reference"), `${mode} leaves out reference notes`);
  }
  assert.ok(text(renderView("timeline", empty, h)).includes("Nothing recorded"));
  assert.ok(text(renderView("card", empty, h)).includes("Nothing recorded"));
  assert.equal(renderView("edit", d, h), null);
  assert.equal(renderView("receipt", d, h), null); // the other layouts are gone
  // the card: nothing cut short, paragraph breaks kept as a mark, blanks in one line, the card's own details at the foot
  const card = text(renderView("card", d, h));
  assert.ok(card.includes(long), "long text in full");
  assert.ok(card.includes("¶") && !card.includes("…"), "line breaks become a mark and nothing is truncated");
  assert.ok(card.includes("Unfilled") && /Blank/.test(card), "blank items listed once");
  assert.ok(card.includes(d.uuid) && card.includes(d.meta.stampId), "the card's id and stamp id");
  assert.ok(card.includes("7 edits") || card.includes("edits"), "the numbers");
  assert.ok(card.includes("last edited") && card.includes(`${d.log.length} edit events`), "last edit and the log size at the foot");
  assert.ok(!card.includes("Imports"), "no import trail on a card that was never imported");
  assert.ok(card.includes("UTC-5"), "the card's UTC offset at the foot");
  assert.ok(new RegExp(`Made in format\\s+${FORMAT}\\b`).test(card), "the format the card was made under");
  const busy = text(renderView("card", { ...d, meta: { ...d.meta, interactions: { taps: 3 }, scrollPx: 1234, typing: { added: 50, deleted: 5, ms: 120000 }, inputTypes: { insertText: 4 } } }, h));
  assert.ok(busy.includes("scrolled 1,234 px") && busy.includes("typed 50, deleted 5 in 2m") && busy.includes("3 taps"), "activity and attention at the foot");
  const imp = text(renderView("card", { ...d, meta: { ...d.meta, lastViewedAt: T + 9000, imports: [{ at: T + 8000, via: "backup", source: "day-of" }] } }, h));
  assert.ok(/viewed \d+ times?, last/.test(imp) && imp.includes("Imports") && imp.includes("backup file"), "last view and the import trail at the foot");
});

test("card checksum: content only, stable, and changed by any edit", () => {
  const a = setValue(day(), "dream", "flying", T0 + 5);
  const sum = cardChecksum(a);
  assert.match(sum, /^[0-9a-f]{12}$/);
  assert.equal(cardChecksum(a), sum);
  // metadata and identity are not content
  const noisy = { ...a, uuid: "00000000-0000-4000-8000-000000000000", starred: true, emoji: "🐙", updatedAt: a.updatedAt + 99, meta: { ...a.meta, views: 40, interactions: { taps: 9 } } };
  assert.equal(cardChecksum(noisy), sum);
  // the order of merging does not matter; a copy that lost nothing has the same checksum
  assert.equal(cardChecksum(mergeDays([a], [day()])[0]), sum);
  assert.notEqual(cardChecksum(setValue(a, "dream", "flying!", T0 + 6)), sum);
  assert.notEqual(cardChecksum({ ...a, id: "2027-01-02" }), sum);
  assert.notEqual(cardChecksum(day()), sum);
  // it survives a backup round trip
  assert.equal(cardChecksum(parseImport(JSON.stringify(buildExport(DEFAULT_STAMP, [a], T0))).days[0]), sum);
  // and it is in the readable exports
  assert.ok(cardText(a).includes(`Checksum ${sum}`) && cardMarkdown(a).includes(`Checksum ${sum}`));
});

test("card files: a standalone page and an SVG, built from the card's own layout, with user text escaped", () => {
  const a = setValue(day(), "dream", "a <b>bold</b> & \"quoted\" dream", T0 + 5);
  assert.equal(esc(`<&">`), "&lt;&amp;&quot;&gt;");
  assert.equal(htmlH("p", { class: "x", hidden: true, skip: false, onclick() {} }, "a<b", [htmlH("i", {}, 1)]).markup, '<p class="x" hidden="hidden">a&lt;b<i>1</i></p>');
  const css = ":root{--bg:#fff} .v-card{color:red} /* ]]> */";
  const page = cardHtml(a, css);
  assert.ok(page.startsWith("<!doctype html>") && page.includes("<title>Deckard card 2027-01-01</title>") && page.includes(css));
  assert.ok(page.includes("a &lt;b&gt;bold&lt;/b&gt; &amp; &quot;quoted&quot; dream") && !page.includes("<b>bold</b>"), "text is escaped");
  assert.ok(page.includes(cardChecksum(a)) && page.includes(a.uuid), "the footer is on the file");
  assert.ok(!/<script/i.test(page), "no script");
  const svg = cardSvg(a, css, 640, 480);
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"') && svg.includes("<foreignObject") && svg.includes("<![CDATA["));
  assert.ok(!svg.includes("]]> */") && svg.includes("]] >"), "css cannot end the CDATA early");
  assert.ok(svg.includes("a &lt;b&gt;bold&lt;/b&gt;") && !svg.includes("<b>bold"));
  // an empty card still makes a file
  assert.ok(cardHtml(day("2027-01-05"), css).includes("Nothing recorded"));
});

test("required items: every day or weekdays, kept by the stamp, and completion counted from the card's own stamp", () => {
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "S", items: [
    { id: "a", type: "line", label: "Song", required: "daily" }, { id: "b", type: "checkbox", label: "Walk", required: "weekdays" },
    { id: "c", type: "entries", label: "Done", required: "daily" }, { id: "d", type: "text", label: "Free", required: "sometimes" },
    { id: "e", type: "note", label: "Ref", text: "x", required: "daily" }, { id: "f", type: "counter", label: "Water", required: "weekdays" } ] }] });
  const [a, b, c, d, e, f] = stamp.sections[0].items;
  assert.deepEqual([a.required, b.required, c.required, d.required, e.required, f.required], ["daily", "weekdays", "daily", undefined, undefined, "weekdays"], "bad values and notes are not required");
  // 2027-01-04 is a Monday, 2027-01-02 a Saturday
  assert.ok(isWeekday("2027-01-04") && isWeekday("2027-01-08") && !isWeekday("2027-01-02") && !isWeekday("2027-01-03"));
  const mon = makeDay("2027-01-04", stamp, T0, 0), sat = makeDay("2027-01-02", stamp, T0, 0);
  assert.deepEqual([completion(mon).total, completion(mon).done], [4, 0]);
  assert.deepEqual([completion(sat).total, completion(sat).done], [2, 0], "weekday items are not due on a weekend");
  let d1 = setValue(mon, "a", "Fade", T0 + 1);
  d1 = setValue(d1, "b", true, T0 + 2);
  d1 = addEntry(d1, c, "shipped", T0 + 3, 0);
  assert.deepEqual([completion(d1).done, completion(d1).missing.map((i) => i.label)], [3, ["Water"]]);
  d1 = addTally(d1, f, T0 + 4, 0);
  assert.deepEqual([completion(d1).done, completion(d1).missing.length], [4, 0]);
  assert.equal(completion(day()).total, 0, "nothing is required by default");
  // the stamp id changes with the requirement (so today's card follows), and old stamps keep their ids
  const plain = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "a", type: "line", label: "Song" }] }] });
  const req = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "a", type: "line", label: "Song", required: "daily" }] }] });
  assert.notEqual(stampId(plain), stampId(req));
  assert.equal(stampId(plain), stampId(normalizeStamp(JSON.parse(JSON.stringify(plain)))));
  // it survives a backup round trip
  const back = parseImport(JSON.stringify(buildExport(stamp, [d1], T0)));
  assert.equal(back.stamp.sections[0].items[0].required, "daily");
  assert.equal(completion(back.days[0]).done, 4);
  // and a card keeps the stamp it was made with
  assert.equal(completion(mergeDays([d1], [])[0]).total, 4);
});

test("image items: a small stored picture, kept out of the edit log, checked on the way in", () => {
  // a 1x1 transparent PNG, and a big fake one
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  assert.equal(imageBytes(PNG), 70);
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "p", type: "image", label: "Photo", required: "daily" }] }] });
  assert.equal(stamp.sections[0].items[0].type, "image");
  const item = stamp.sections[0].items[0];
  const v = makeImage(PNG, 1, 1, T0 + 5, -300);
  assert.deepEqual(v, { at: T0 + 5, offset: -300, w: 1, h: 1, data: PNG });
  assert.equal(makeImage("data:text/html;base64,AAAA", 1, 1, T0, 0), null, "only pictures");
  assert.equal(makeImage(PNG, 0, 1, T0, 0), null, "a size is needed");
  const big = "data:image/jpeg;base64," + "A".repeat(Math.ceil((MAX_IMAGE_BYTES + 10) / 3) * 4);
  assert.ok(imageBytes(big) > MAX_IMAGE_BYTES && !isImageValue({ at: 1, offset: 0, w: 5, h: 5, data: big }), "over the limit is refused");
  const edge = "data:image/jpeg;base64," + "A".repeat(Math.floor(MAX_IMAGE_BYTES / 3) * 4); // the biggest whole number of 3-byte groups
  assert.ok(imageBytes(edge) <= MAX_IMAGE_BYTES && MAX_IMAGE_BYTES - imageBytes(edge) < 3);
  assert.ok(isImageValue({ at: 1, offset: 0, w: 5, h: 5, data: edge }), "just under the limit fits");
  let d = makeDay("2027-01-04", stamp, T0, -300);
  assert.equal(getValue(d, item), null);
  assert.ok(!isFilled(item, null) && completion(d).done === 0);
  d = editValue(d, item, v, T0 + 5, -300);
  assert.deepEqual(getValue(d, item), v);
  assert.ok(isFilled(item, v) && completion(d).done === 1);
  // the log keeps the size, never the picture
  assert.deepEqual(d.log[0].value, { bytes: 70, w: 1, h: 1 });
  assert.equal(d.log[0].prev, null);
  assert.ok(!JSON.stringify(d.log).includes("base64"));
  assert.equal(richness(d), 0, "a picture is not characters");
  const gone = editValue(d, item, null, T0 + 9, -300);
  assert.equal(getValue(gone, item), null);
  assert.deepEqual(gone.log[1], { ...gone.log[1], prev: { bytes: 70, w: 1, h: 1 }, value: null });
  assert.equal(editValue(d, item, v, T0 + 9, -300), d, "the same picture is no edit");
  // text exports say so; the checksum covers the picture
  assert.ok(cardText(d).includes("photo, 0 KB, 1 × 1") && !cardText(d).includes("base64"));
  assert.notEqual(cardChecksum(d), cardChecksum(gone));
  // the item review gets the picture itself, only on a day that has one
  const rows = itemHistory([d, makeDay("2027-01-02", stamp, T0, 0)], "p", d.id);
  assert.deepEqual(rows.find((r) => r.date === d.id)?.img, v, "a day with a picture carries it");
  assert.equal(rows.find((r) => r.date !== d.id)?.img, undefined, "a missed day has none");
  // a backup round trip keeps it; a stored picture that is too big or not a picture is dropped
  const back = parseImport(JSON.stringify(buildExport(stamp, [d], T0))).days[0];
  assert.deepEqual(getValue(back, item), v);
  const bad = JSON.parse(JSON.stringify(d)); bad.values.p = { ...v, data: big };
  assert.equal(getValue(normalizeDay(bad), item), null);
  // views show it
  const h = (tag, props = {}, ...kids) => ({ tag, props, kids: kids.flat(Infinity).filter((k) => k != null && k !== false) });
  const find = (n, f, out = []) => { if (typeof n === "string") return out; if (f(n)) out.push(n); n.kids.forEach((k) => find(k, f, out)); return out; };
  for (const mode of ["card", "timeline"]) {
    const imgs = find(renderView(mode, d, h), (n) => n.tag === "img");
    assert.equal(imgs.length, 1, `${mode} shows the picture once`);
    assert.deepEqual([imgs[0].props.src, imgs[0].props.width, imgs[0].props.height, imgs[0].props.alt], [PNG, 1, 1, "Photo"]);
  }
});

test("search: every word, case and accents ignored, single lines, text areas and entries only, newest first, with the words marked", () => {
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "S", items: [
    { id: "a", type: "line", label: "Song" }, { id: "b", type: "text", label: "Notes" }, { id: "c", type: "entries", label: "Done" },
    { id: "d", type: "tags", label: "Tags", choices: ["cafe", "walk"] }, { id: "e", type: "note", label: "Ref", text: "dentist reference text" },
    { id: "f", type: "dice", label: "Roll", sides: 6 }, { id: "g", type: "checkbox", label: "Dentist visit" }, { id: "h", type: "single", label: "Pick", choices: ["pick me", "other"] } ] }] });
  const mk = (key, fill) => fill(makeDay(key, stamp, T0, 0));
  const d1 = mk("2027-01-01", (d) => setValue(setValue(d, "a", "Fade into you", T0 + 1), "b", "Call the dentist about the crown.\nPhone 555-0100.", T0 + 2));
  const d2 = mk("2027-01-02", (d) => addEntry(setValue(setValue(d, "d", ["café", "walk"], T0 + 3), "h", "pick me", T0 + 3), stamp.sections[0].items[2], "Dentist moved to Friday, café at noon", T0 + 4, 0));
  const d3 = mk("2027-01-03", (d) => setValue(d, "a", "nothing relevant", T0 + 5));
  const days = [d3, d1, d2];
  const r = searchCards(days, "DENTIST");
  assert.deepEqual(r.map((x) => x.day.id), ["2027-01-02", "2027-01-01"], "newest first, the note and checkbox label do not match");
  const joined = (hit) => hit.parts.map((p) => p.text).join("");
  assert.equal(joined(r[1].hits[0]), "Call the dentist about the crown. ¶ Phone 555-0100.");
  assert.deepEqual(r[1].hits[0].parts.filter((p) => p.hit).map((p) => p.text), ["dentist"], "the word is marked as typed in the card");
  assert.equal(r[0].hits[0].label, "Done");
  assert.deepEqual(searchCards(days, "phone crown").map((x) => x.day.id), ["2027-01-01"], "every word, in any field of the card");
  assert.deepEqual(searchCards(days, '"the crown"').map((x) => x.day.id), ["2027-01-01"], "a quoted phrase is matched as exactly that run of text");
  assert.deepEqual(searchCards(days, '"crown the"'), [], "the words in the other order are not the phrase");
  assert.deepEqual(searchCards(days, '"crown phone"'), [], "both words are there but not next to each other");
  assert.deepEqual(searchCards(days, '"dentist moved" FRIDAY').map((x) => x.day.id), ["2027-01-02"], "a phrase and a plain word together, all of them required");
  assert.deepEqual(searchCards(days, '"CAFE AT"').map((x) => x.day.id), ["2027-01-02"], "a phrase still ignores case and accents");
  assert.deepEqual(searchCards(days, '"the   crown"').map((x) => x.day.id), ["2027-01-01"], "spaces inside the phrase count as one");
  assert.deepEqual(searchCards(days, '"the crown"')[0].hits[0].parts.filter((p) => p.hit).map((p) => p.text), ["the crown"], "the whole phrase is marked");
  assert.deepEqual(searchCards(days, '"dentist').map((x) => x.day.id), ["2027-01-02", "2027-01-01"], "a stray quote is ignored");
  assert.deepEqual(searchCards(days, '""'), [], "an empty phrase searches nothing");
  assert.deepEqual(searchCards(days, "friday phone"), [], "words from two different cards do not match");
  assert.deepEqual(searchCards(days, "CAFE").map((x) => x.day.id), ["2027-01-02"], "accents folded");
  assert.deepEqual(searchCards(days, "  "), [], "blank searches nothing");
  assert.deepEqual(searchCards(days, "reference"), [], "reference notes are not card text");
  assert.deepEqual(searchCards(days, "walk"), [], "tags are not searched");
  assert.deepEqual(searchCards(days, "pick me"), [], "choices are not searched");
  assert.deepEqual(searchCards(days, "d6"), [], "dice and counts are not text");
  assert.deepEqual(searchCards(days, "(.*"), [], "the query is plain text, not a pattern");
  // long text shows a window around the first word, with ellipses
  const long = setValue(makeDay("2027-02-01", stamp, T0, 0), "b", "x".repeat(200) + " needle " + "y".repeat(200), T0 + 1);
  const hit = searchCards([long], "needle")[0].hits[0];
  assert.ok(hit.parts[0].text.startsWith("…") && hit.parts.at(-1).text.endsWith("…") && joined(hit).length < 100 && hit.parts.some((p) => p.hit && p.text === "needle"));
  // the list stops one past the limit
  const many = Array.from({ length: SEARCH_MAX + 20 }, (_, i) => setValue(makeDay(`2028-01-${String(1 + (i % 28)).padStart(2, "0")}`.replace(/^2028/, String(2000 + i)), stamp, T0, 0), "a", "findme", T0 + 1));
  assert.equal(searchCards(many, "findme").length, SEARCH_MAX + 1);
});

test("one item over time: choices, newest first, filled days only, per type, and the two file formats", () => {
  const items = [{ id: "a", type: "line", label: "Song" }, { id: "b", type: "text", label: "Notes" }, { id: "c", type: "entries", label: "Done" }, { id: "d", type: "checkbox", label: "Walk" }, { id: "e", type: "note", label: "Ref", text: "x" }, { id: "f", type: "dice", label: "Roll", sides: 6 }];
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "S", items }] });
  const [song, notes, done, walk, , roll] = stamp.sections[0].items;
  let d1 = makeDay("2027-01-01", stamp, T0, 0);
  d1 = setValue(d1, "a", "Fade into you", T0 + 1);
  d1 = setValue(d1, "b", "line one\nline two", T0 + 2);
  let d2 = makeDay("2027-01-02", stamp, T0, 0);
  d2 = addEntry(addEntry(d2, done, "first", T0 + 3, 0), done, "second", T0 + 4, 0);
  d2 = setValue(d2, "d", true, T0 + 5);
  d2 = addRoll(d2, roll, 4, T0 + 6, 0);
  const d3 = makeDay("2027-01-03", stamp, T0, 0);
  // a later card renames the item and drops another one
  const renamed = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "a", type: "line", label: "Track" }] }] });
  let d4 = makeDay("2027-01-04", renamed, T0, 0); d4 = setValue(d4, "a", "Heroes", T0 + 7);
  const days = [d1, d2, d3, d4];
  assert.deepEqual(itemChoices(days), [{ id: "a", label: "Track" }, { id: "b", label: "Notes" }, { id: "c", label: "Done" }, { id: "d", label: "Walk" }, { id: "f", label: "Roll" }], "in stamp order (the newest card's first, then items only older cards had), named as on the newest card, notes left out");
  assert.deepEqual(["d", "a", "nope"].map((id) => itemType(days, id)), ["checkbox", "line", undefined], "an item's type, as on the newest card that has it");
  const flipped = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "f", type: "dice", label: "Roll", sides: 6 }, { id: "d", type: "checkbox", label: "Walk" }] }] });
  assert.deepEqual(itemChoices([d1, makeDay("2027-01-05", flipped, T0, 0)]).map((c) => c.id), ["f", "d", "a", "b", "c"], "a reordered stamp reorders the picker");
  assert.deepEqual(itemHistory(days, "a", "2027-01-04"), [{ date: "2027-01-04", lines: ["Heroes"], card: true }, { date: "2027-01-03", lines: [], card: true }, { date: "2027-01-02", lines: [], card: true }, { date: "2027-01-01", lines: ["Fade into you"], card: true }], "every day from the first card, newest first, missed days empty");
  assert.deepEqual(itemHistory([d1, d4], "a", "2027-01-05").map((r) => [r.date, r.lines.length, r.card]), [["2027-01-05", 0, false], ["2027-01-04", 1, true], ["2027-01-03", 0, false], ["2027-01-02", 0, false], ["2027-01-01", 1, true]], "days with no card are listed too, through today");
  assert.deepEqual(itemHistory(days, "c", "2027-01-04").filter((r) => r.lines.length), [{ date: "2027-01-02", lines: ["12:00 PM first", "12:00 PM second"], card: true, times: ["12:00 PM", "12:00 PM"], shifts: ["-1", "-1"] }], "a multi entry item says which part of each line is its time, and which day it falls on");
  assert.deepEqual(itemHistory(days, "d", "2027-01-04").filter((r) => r.lines.length), [{ date: "2027-01-02", lines: ["Yes"], card: true }]);
  assert.deepEqual(itemHistory(days, "f", "2027-01-04").filter((r) => r.lines.length), [{ date: "2027-01-02", lines: ["4"], card: true }]);
  assert.deepEqual(itemHistory(days, "nope", "2027-01-04"), []);
  const rows = itemHistory(days, "b", "2027-01-04").filter((r) => r.date <= "2027-01-01");
  assert.equal(itemMarkdown("Notes", rows), "# Notes\n\n## Friday, January 1, 2027\n\n> line one\n> line two\n");
  assert.equal(itemMarkdown("Done", itemHistory(days, "c", "2027-01-04").filter((r) => r.date <= "2027-01-02")), "# Done\n\n## Saturday, January 2, 2027\n\n- 12:00 PM first\n- 12:00 PM second\n\n## Friday, January 1, 2027\n\n_Not entered_\n");
  assert.equal(itemCsv("Notes", rows), 'date,item,value\r\n2027-01-01,"Notes","line one\nline two"\r\n');
  assert.equal(itemCsv('Say "hi"', [{ date: "2027-01-01", lines: ['a "b", c'] }, { date: "2026-12-31", lines: [] }]), 'date,item,value\r\n2027-01-01,"Say ""hi""","a ""b"", c"\r\n2026-12-31,"Say ""hi""",""\r\n');
  assert.deepEqual(JSON.parse(itemJson("Done", itemHistory(days, "c", "2027-01-04").filter((r) => r.date <= "2027-01-02"))), { item: "Done", days: [{ date: "2027-01-02", lines: ["12:00 PM first", "12:00 PM second"] }, { date: "2027-01-01", lines: [] }] }, "JSON: the item and its days, a missed day with no lines");
  assert.equal(itemFileName("🦷 Brush, Floss", "csv", T0), "deckard-item-brush-floss-2027-01-01.csv");
  assert.equal(itemFileName("🦷", "md", T0), "deckard-item-item-2027-01-01.md");
});

test("links in text: http and https only, with sentence punctuation and unopened brackets left outside", () => {
  assert.deepEqual(linkParts("no links here"), [{ text: "no links here" }]);
  assert.deepEqual(linkParts(""), []);
  assert.deepEqual(linkParts("https://example.com"), [{ text: "https://example.com", url: "https://example.com" }], "an entry that is all link");
  assert.deepEqual(linkParts("see https://example.com/a?b=1#c, then go"), [{ text: "see " }, { text: "https://example.com/a?b=1#c", url: "https://example.com/a?b=1#c" }, { text: ", then go" }], "a comma after the link is not part of it");
  assert.deepEqual(linkParts("(read https://example.com/x.)"), [{ text: "(read " }, { text: "https://example.com/x", url: "https://example.com/x" }, { text: ".)" }], "a closing bracket the link did not open, and the full stop before it, stay outside");
  assert.equal(linkParts("https://en.wikipedia.org/wiki/Deckard_(film)")[0].url, "https://en.wikipedia.org/wiki/Deckard_(film)", "a bracket the link opened stays in");
  assert.deepEqual(linkParts("a https://x.io b HTTP://Y.IO/z c").filter((p) => p.url).map((p) => p.url), ["https://x.io", "HTTP://Y.IO/z"], "several links, any case of the scheme");
  assert.deepEqual(linkParts("javascript:alert(1) ftp://x.io mailto:a@b.c data:text/html,hi"), [{ text: "javascript:alert(1) ftp://x.io mailto:a@b.c data:text/html,hi" }], "no other scheme is a link");
  assert.deepEqual(linkParts("https:// alone"), [{ text: "https:// alone" }], "a scheme with no host is not a link");
  assert.deepEqual(linkParts('say "https://x.io" now').filter((p) => p.url).map((p) => p.url), ["https://x.io"], "a quote ends the link");
  assert.deepEqual(linkParts("a\nhttps://x.io\nb").map((p) => p.text).join(""), "a\nhttps://x.io\nb", "the pieces always add back up to the text");
});

test("review a section: its items with a value per day, any item lights the day, stamps may differ", () => {
  const stamp = normalizeStamp({ sections: [
    { id: "am", title: "Morning", items: [{ id: "w", type: "checkbox", label: "Weigh" }, { id: "j", type: "text", label: "Journal" }, { id: "r", type: "note", label: "Ref", text: "x" }] },
    { id: "pm", title: "Evening", items: [{ id: "e", type: "entries", label: "Done" }] },
    { id: "nt", title: "Notes only", items: [{ id: "n", type: "note", label: "Ref", text: "y" }] }] });
  const [weigh, journal] = stamp.sections[0].items;
  const done = stamp.sections[1].items[0];
  let d1 = makeDay("2027-03-01", stamp, T0, 0);
  d1 = setValue(setValue(d1, "w", true, T0 + 1), "j", "slept well\nwoke early", T0 + 2);
  let d2 = makeDay("2027-03-02", stamp, T0, 0);
  d2 = addEntry(d2, done, "walked", T0 + 3, 0);
  const d3 = makeDay("2027-03-03", stamp, T0, 0);
  // a later card renames the section, drops its journal and adds an item
  const later = normalizeStamp({ sections: [{ id: "am", title: "AM", items: [{ id: "w", type: "checkbox", label: "Weigh" }, { id: "x", type: "line", label: "Extra" }] }] });
  let d4 = makeDay("2027-03-04", later, T0, 0); d4 = setValue(d4, "x", "hello", T0 + 4);
  const days = [d1, d2, d3, d4];
  assert.deepEqual(sectionChoices(days), [{ id: "section:am", label: "AM" }, { id: "section:pm", label: "Evening" }], "titled as on the newest card that has it, in stamp order, a notes-only section left out");
  assert.ok(isSectionKey("section:am") && !isSectionKey("am"));
  const rows = sectionHistory(days, "section:am", "2027-03-04");
  assert.deepEqual(rows.map((r) => [r.date, r.items.map((x) => x.label)]), [["2027-03-04", ["Extra"]], ["2027-03-03", []], ["2027-03-02", []], ["2027-03-01", ["Weigh", "Journal"]]], "newest first, only the items with a value, each card's own stamp decides which items are there");
  assert.deepEqual(rows[3].items.map((x) => [x.type, x.lines]), [["checkbox", ["Yes"]], ["text", ["slept well\nwoke early"]]]);
  assert.deepEqual(sectionHistory(days, "section:pm", "2027-03-04").map((r) => r.items.length), [0, 0, 1, 0], "the evening section: only 03-02 has a value, and the later stamp no longer has the section");
  assert.deepEqual(sectionHistory(days, "section:nope", "2027-03-04"), []);
  const md = sectionMarkdown("AM", rows);
  assert.ok(md.startsWith("# AM\n\n## Thursday, March 4, 2027\n\n### Extra\n\nhello") && md.includes("_Not entered_") && md.includes("- [x] Weigh") && md.includes("### Journal\n\n> slept well\n> woke early"));
  assert.equal(sectionCsv(rows), 'date,item,value\r\n2027-03-04,"Extra","hello"\r\n2027-03-03,"",""\r\n2027-03-02,"",""\r\n2027-03-01,"Weigh","Yes"\r\n2027-03-01,"Journal","slept well\nwoke early"\r\n');
  const j = JSON.parse(sectionJson("AM", rows));
  assert.equal(j.section, "AM"); assert.deepEqual(j.days[3], { date: "2027-03-01", items: [{ item: "Weigh", lines: ["Yes"] }, { item: "Journal", lines: ["slept well\nwoke early"] }] });
  assert.equal(itemFileName("AM", "csv", T0, "section"), "deckard-section-am-2027-01-01.csv");
});

test("timeline: every edit of an item is its own event, with what it left there", () => {
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "S", items: [
    { id: "n", type: "line", label: "Sleep note" }, { id: "w", type: "checkbox", label: "Weigh" }, { id: "t", type: "tags", label: "Tags", choices: ["a", "b"] }] }] });
  const [note, weigh] = stamp.sections[0].items;
  const h = (tag, props = {}, ...kids) => ({ tag, props, kids: kids.flat(Infinity).filter((k) => k != null && k !== false) });
  const find = (n, f, out = []) => { if (typeof n === "string") return out; if (f(n)) out.push(n); n.kids.forEach((k) => find(k, f, out)); return out; };
  const text = (n) => (typeof n === "string" ? n : n.kids.map(text).join(" "));
  const at = (hh, mm) => Date.UTC(2027, 2, 5, hh, mm); // the card's offset is 0, so these are its clock times
  let d = makeDay("2027-03-05", stamp, at(5, 0), 0);
  d = editValue(d, note, "Woke at 6, groggy", at(6, 0), 0);
  d = editValue(d, note, "Woke at 6, groggy at first, fine by 10", at(10, 0), 0);
  d = editValue(d, note, "Woke at 6, groggy at first, fine by 10. Nap 2-3pm", at(14, 30), 0);
  const events = (day) => find(renderView("timeline", day, h), (n) => n.tag === "li" && String(n.props.class).startsWith("tl-ev")).map(text);
  const sleep = events(d).filter((e) => e.includes("Sleep note"));
  assert.equal(sleep.length, 3, "three edits, three events");
  assert.ok(sleep[0].includes("6:00 AM") && sleep[0].endsWith("Woke at 6, groggy"));
  assert.ok(sleep[1].includes("10:00 AM") && sleep[1].includes("fine by 10") && !sleep[1].includes("Nap"));
  assert.ok(sleep[2].includes("2:30 PM") && sleep[2].endsWith("Nap 2-3pm"), "the last one is the text on the card now");
  // typing in a burst is still one event, and a checkbox ticked and unticked is two
  d = editValue(d, note, "Woke at 6, groggy at first, fine by 10. Nap 2-3pm, then", at(14, 30) + 5000, 0);
  assert.equal(events(d).filter((e) => e.includes("Sleep note")).length, 3, "a burst within a minute updates the same event");
  d = editValue(editValue(d, weigh, true, at(15, 0), 0), weigh, false, at(16, 0), 0);
  assert.deepEqual(events(d).filter((e) => e.includes("Weigh")).map((e) => e.trim().split(" ").pop()), ["Yes", "No"]);
  // clearing the note is an event too; a card with no edits on record keeps its one event
  const cleared = editValue(d, note, "", at(18, 0), 0);
  const last = events(cleared).filter((e) => e.includes("Sleep note")).at(-1);
  assert.ok(last && !last.includes("cleared"), "a cleared item shows no word, only its mark");
  assert.equal(events(cleared).filter((e) => e.includes("Sleep note")).length, 4, "clearing is its own event");
  const imported = { ...d, log: [] };
  assert.equal(events(imported).filter((e) => e.includes("Sleep note")).length, 1, "no edits on record: one event");
});

test("timeline detail: each event says created, added, updated or deleted", () => {
  // the rule on its own
  assert.equal(changeOf(undefined, "hello"), "created");
  assert.equal(changeOf("", "hello"), "created");
  assert.equal(changeOf("hello", "hello world"), "added", "text on the end");
  assert.equal(changeOf("hello world", "hello brave new world"), "added", "text in the middle, nothing taken out");
  assert.equal(changeOf("hello world", "well, hello world"), "added", "text at the front");
  assert.equal(changeOf("hello world", "hello there"), "updated", "something was taken out");
  assert.equal(changeOf("hello", "jello"), "updated");
  assert.equal(changeOf("hello", ""), "deleted");
  assert.equal(changeOf("hello", "  "), "deleted", "blank is nothing");
  assert.equal(changeOf(undefined, true), "created");
  assert.equal(changeOf(true, false), "deleted", "unticked");
  assert.equal(changeOf(["a"], ["a", "b"]), "added", "a choice added");
  assert.equal(changeOf(["a", "b"], ["a", "c"]), "updated");
  assert.equal(changeOf(["a"], []), "deleted");
  assert.equal(changeOf(null, { bytes: 70, w: 1, h: 1 }), "created", "a picture");
  assert.equal(changeOf({ bytes: 70, w: 1, h: 1 }, { bytes: 80, w: 2, h: 2 }), "updated");
  assert.equal(changeOf({ bytes: 70, w: 1, h: 1 }, null), "deleted");
  // in the timeline
  const stamp = normalizeStamp({ sections: [{ id: "s", title: "S", items: [{ id: "n", type: "line", label: "Sleep note" }, { id: "e", type: "entries", label: "Done" }] }] });
  const [note, done] = stamp.sections[0].items;
  const h = (tag, props = {}, ...kids) => ({ tag, props, kids: kids.flat(Infinity).filter((k) => k != null && k !== false) });
  const find = (n, f, out = []) => { if (typeof n === "string") return out; if (f(n)) out.push(n); n.kids.forEach((k) => find(k, f, out)); return out; };
  const text = (n) => (typeof n === "string" ? n : n.kids.map(text).join(" "));
  const at = (hh, mm) => Date.UTC(2027, 2, 5, hh, mm);
  let d = makeDay("2027-03-05", stamp, at(5, 0), 0);
  d = editValue(d, note, "Woke at 6", at(6, 0), 0);
  d = editValue(d, note, "Woke at 6, groggy", at(7, 0), 0);
  d = editValue(d, note, "Slept badly", at(8, 0), 0);
  d = editValue(d, note, "", at(9, 0), 0);
  d = addEntry(d, done, "called the bank", at(10, 0), 0);
  const id = getValue(d, done)[0].id;
  d = updateEntry(d, done, id, "called the bank back", at(11, 0), 0);
  d = removeEntry(d, done, id, at(12, 0), 0);
  const chips = (label) => find(renderView("timeline", d, h), (n) => n.tag === "li" && String(n.props.class).startsWith("tl-ev") && text(n).includes(label))
    .map((li) => { const chip = find(li, (n) => n.tag === "span" && String(n.props.class ?? "").startsWith("chg"))[0]; return { change: chip.props.title.split(",")[0], shown: text(chip).replace(/\s+/g, " ").trim(), plus: find(chip, (n) => n.props.class === "plus").length, minus: find(chip, (n) => n.props.class === "minus").length }; });
  assert.deepEqual(chips("Sleep note").map((c) => c.change), ["created", "added", "updated", "deleted"], "a note's life");
  const swap = diffChars("Woke at 6, groggy", "Slept badly");
  assert.deepEqual(chips("Sleep note").map((c) => c.shown), ["+9", "+8", `+${swap.add} -${swap.del}`, "-11"], "characters in and out, as in git: more in, a change is both, a clear is all out");
  assert.deepEqual(chips("Sleep note").map((c) => [c.plus, c.minus]), [[1, 0], [1, 0], [1, 1], [0, 1]], "plus in green and minus in red are separate marks");
  assert.deepEqual(chips("Done").map((c) => c.change), ["added", "updated", "deleted"], "an entry added, edited and removed is three events");
  assert.deepEqual(chips("Done").map((c) => c.shown), ["+15", "+5", "-20"], "an entry's characters: 'called the bank', then ' back' on the end, then the whole 20 taken out");
  assert.ok(text(renderView("timeline", d, h)).includes("called the bank back"), "the edit shows the new text");
});

test("counting an edit: characters for text, things for the rest", () => {
  assert.deepEqual(diffChars("kitten", "sitting"), { add: 3, del: 2 }, "k to s, e to i, and a g at the end");
  assert.deepEqual(diffChars("", "abc"), { add: 3, del: 0 });
  assert.deepEqual(diffChars("abc", ""), { add: 0, del: 3 });
  assert.deepEqual(diffChars("abc", "abc"), { add: 0, del: 0 });
  assert.deepEqual(diffChars("hello", "hello world"), { add: 6, del: 0 }, "appended");
  assert.deepEqual(diffChars("hello world", "hello brave new world"), { add: 10, del: 0 }, "put in the middle");
  assert.deepEqual(diffChars("a", "a😀"), { add: 1, del: 0 }, "an emoji is one character");
  assert.deepEqual(diffChars("é", "e"), { add: 1, del: 1 }, "accents are not folded");
  const long = "x".repeat(1500);
  assert.deepEqual(diffChars(long + "a", "b" + long), { add: 1, del: 1 }, "a long text with a common middle");
  assert.deepEqual(diffChars("a".repeat(3000), "b".repeat(3000)), { add: 3000, del: 3000 }, "too long to compare, with nothing in common: all of it");
  assert.deepEqual(countChange(undefined, "hi"), { add: 2, del: 0 });
  assert.deepEqual(countChange("hi", ""), { add: 0, del: 2 });
  assert.deepEqual(countChange(["a"], ["a", "b", "c"]), { add: 2, del: 0 }, "choices");
  assert.deepEqual(countChange(["a", "b"], ["a", "c"]), { add: 1, del: 1 });
  assert.deepEqual(countChange(undefined, true), { add: 1, del: 0 }, "a box ticked");
  assert.deepEqual(countChange(true, false), { add: 0, del: 1 }, "a box unticked");
  assert.deepEqual(countChange(null, { bytes: 70 }), { add: 1, del: 0 }, "a picture added");
  assert.deepEqual(countChange({ bytes: 70 }, { bytes: 90 }), { add: 1, del: 1 }, "a picture replaced");
  assert.deepEqual(countChange({ bytes: 70 }, null), { add: 0, del: 1 });
});

test("an entry made on another day than its card is marked +1 (or -1)", () => {
  const at = (/** @type {string} */ iso) => Date.parse(iso);
  const off = -300; // UTC-5, so 5:26 AM local is 10:26 UTC
  // the card is Dec 26; an entry at 11:08 PM that day, then 5:26 AM the next morning
  assert.equal(dayShift("2026-12-26", at("2026-12-27T04:08:00Z"), off), 0, "11:08 PM on the card's own day");
  assert.equal(dayShift("2026-12-26", at("2026-12-27T10:26:00Z"), off), 1, "5:26 AM after midnight");
  assert.equal(dayShift("2026-12-26", at("2026-12-29T10:26:00Z"), off), 3, "three days on");
  assert.equal(dayShift("2026-12-26", at("2026-12-25T15:00:00Z"), off), -1, "a card filled in ahead of time");
  assert.equal(dayShift("2026-12-31", at("2027-01-01T10:00:00Z"), off), 1, "across a year end");
  assert.deepEqual([0, 1, 3, -1, -12].map(shiftMark), ["", "+1", "+3", "-1", "-12"]);
  // the element: nothing on its own day, a small sup otherwise
  const el = (/** @type {string} */ tag, /** @type {any} */ a, /** @type {any[]} */ ...k) => ({ tag, a, k });
  assert.equal(shiftTag(el, "2026-12-26", at("2026-12-27T04:08:00Z"), off), null);
  const sup = shiftTag(el, "2026-12-26", at("2026-12-27T10:26:00Z"), off);
  assert.deepEqual([sup.tag, sup.k[0], sup.a.class, sup.a.title], ["sup", "+1", "shift", "1 day after this card's day"]);
  assert.equal(shiftTag(el, "2026-12-26", at("2026-12-29T10:26:00Z"), off).a.title, "3 days after this card's day");
});
