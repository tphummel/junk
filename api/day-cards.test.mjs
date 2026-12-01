// Tests for the pure logic of web/day-cards/logic.js (days, templates, progress, backups). Fixtures are made-up data.
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_TEMPLATE, addDays, addEntry, ago, allItems, backupDue, buildExport, dateKey, getValue, isDateKey, makeDay, mergeDays, move,
  msUntilMidnight, normalizeDay, normalizeTemplate, parseChoices, parseImport, progress, removeEntry, retemplate, setValue,
} from "../web/day-cards/logic.js";

const T0 = Date.UTC(2027, 0, 1, 12);
const item = (id) => allItems(DEFAULT_TEMPLATE).find((i) => i.id === id);
const day = (key = "2027-01-01") => makeDay(key, DEFAULT_TEMPLATE, T0, 0);

test("date keys respect the UTC offset", () => {
  assert.equal(dateKey(Date.UTC(2027, 0, 1, 2), -300), "2026-12-31");
  assert.equal(dateKey(Date.UTC(2027, 0, 1, 2), 0), "2027-01-01");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.ok(isDateKey("2027-01-01") && !isDateKey("2027-02-30") && !isDateKey("x"));
});

test("msUntilMidnight counts to the next local midnight", () => {
  assert.equal(msUntilMidnight(Date.UTC(2027, 0, 1, 23, 59, 0), 0), 60000);
  assert.equal(msUntilMidnight(Date.UTC(2027, 0, 1, 0, 0, 0), 0), 86400000);
  // 02:00 UTC at -5h is 21:00 local: three hours to midnight
  assert.equal(msUntilMidnight(Date.UTC(2027, 0, 1, 2), -300), 3 * 3600000);
});

test("a new day is a blank snapshot of the template", () => {
  const d = day();
  assert.deepEqual(d.values, {});
  assert.deepEqual(d.template, DEFAULT_TEMPLATE);
  assert.notEqual(d.template, DEFAULT_TEMPLATE);
  assert.deepEqual(progress(d), { filled: 0, total: allItems(DEFAULT_TEMPLATE).length - 1 }); // the reference note does not count
});

test("values by type, and progress", () => {
  let d = day();
  assert.equal(getValue(d, item("weight")), false);
  assert.deepEqual(getValue(d, item("done")), []);
  d = setValue(d, "weight", true, T0 + 1);
  d = setValue(d, "dream", "  ", T0 + 2);
  d = setValue(d, "scratch-text", "hi", T0 + 3);
  assert.equal(progress(d).filled, 2);
  assert.equal(d.updatedAt, T0 + 3);
  d = setValue(d, "weight", false, T0 + 4);
  assert.equal(progress(d).filled, 1);
});

test("single and multi choice values", () => {
  const t = { sections: [{ id: "s", title: "S", items: [{ id: "m", type: "single", label: "Mood", choices: ["a", "b"] }, { id: "x", type: "multi", label: "X", choices: ["a", "b"] }] }] };
  let d = makeDay("2027-01-01", t, T0, 0);
  d = setValue(setValue(d, "m", "b", T0), "x", ["a", "b"], T0);
  assert.equal(progress(d).filled, 2);
  d = setValue(setValue(d, "m", "", T0), "x", [], T0);
  assert.equal(progress(d).filled, 0);
});

test("entries are timestamped, trimmed, and removable", () => {
  let d = addEntry(day(), item("done"), "  shipped it ", T0, -300);
  d = addEntry(d, item("done"), "   ", T0 + 1, -300);
  const [e] = getValue(d, item("done"));
  assert.equal(getValue(d, item("done")).length, 1);
  assert.deepEqual([e.text, e.at, e.offset], ["shipped it", T0, -300]);
  d = removeEntry(d, item("done"), e.id, T0 + 2);
  assert.equal(getValue(d, item("done")).length, 0);
});

test("changing an item's type hides its old value instead of breaking", () => {
  let d = setValue(day(), "weight", true, T0);
  const t = normalizeTemplate({ sections: [{ id: "morning", items: [{ id: "weight", type: "text", label: "Weight" }] }] });
  d = retemplate(d, t, T0 + 1);
  assert.equal(getValue(d, allItems(d.template)[0]), "");
  assert.equal(d.values.weight, true); // still stored if the type goes back
});

test("normalizeTemplate repairs ids, drops bad items, cleans choices", () => {
  const t = normalizeTemplate({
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
  assert.equal(normalizeTemplate("nope"), null);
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
  const file = JSON.stringify(buildExport(DEFAULT_TEMPLATE, [d], T0));
  const r = parseImport(file);
  assert.ok(r.ok);
  assert.deepEqual(r.days, [d]);
  assert.deepEqual(r.template, DEFAULT_TEMPLATE);
  const out = buildExport(DEFAULT_TEMPLATE, [d], T0);
  assert.deepEqual([out.app, out.schema, out.exportedAt], ["day-cards", 1, "2027-01-01T12:00:00.000Z"]);
});

test("parseImport rejects bad files and drops bad days", () => {
  assert.equal(parseImport("{").ok, false);
  assert.equal(parseImport(JSON.stringify({ app: "toothup", schema: 1 })).ok, false);
  assert.match(parseImport(JSON.stringify({ app: "day-cards", schema: 2 })).error, /newer/);
  const r = parseImport(JSON.stringify({ app: "day-cards", schema: 1, settings: {}, days: [{ id: "bad" }, day()] }));
  assert.ok(r.ok);
  assert.equal(r.days.length, 1);
  assert.equal(r.dropped, 1);
  assert.equal(r.template, null);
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
