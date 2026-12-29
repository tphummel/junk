import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRecord, counts, decadeChoices, mergeRecords, recordsFromBackup, statusOf, whenText, yearChoices } from "../web/us-states/model.js";
import { STATES } from "../web/us-states/states.js";
import { factsOf, reportHtml, svgFile } from "../web/us-states/report.js";

const codes = new Set(STATES.map((s) => s.code));
const rec = (state, over = {}) => ({ id: state, state, answer: "been", notes: [], at: 1000, offset: 0, updatedAt: 1000, ...over });

test("the map has all 50 states", () => {
  assert.equal(STATES.length, 50);
  assert.ok(STATES.every((s) => s.d.startsWith("M")));
});

test("status and when", () => {
  assert.equal(statusOf(undefined), "unasked");
  assert.equal(statusOf(rec("OH")), "visited");
  assert.equal(statusOf(rec("OH", { airportOnly: true })), "airport");
  assert.equal(statusOf(rec("OH", { answer: "never" })), "never");
  assert.equal(whenText(rec("OH", { year: 2004 })), "2004");
  assert.equal(whenText(rec("OH", { decade: 1990 })), "the 1990s");
});

test("choices run from now back to 1930", () => {
  const now = Date.UTC(2026, 11, 26);
  assert.equal(yearChoices(now)[0], 2026);
  assert.equal(yearChoices(now).at(-1), 1930);
  assert.deepEqual([decadeChoices(now)[0], decadeChoices(now).at(-1)], [2020, 1930]);
});

test("cleanRecord drops bad records and keeps what it understands", () => {
  assert.equal(cleanRecord({ state: "XX", answer: "been" }, codes), null);
  assert.equal(cleanRecord({ state: "OH", answer: "maybe" }, codes), null);
  const r = cleanRecord({ state: "OH", answer: "never", year: 2001, airportOnly: true, notes: [{ text: " " }, { id: "a", text: "hi", at: 5 }] }, codes);
  assert.equal(r.year, undefined);
  assert.equal(r.airportOnly, undefined);
  assert.equal(r.notes.length, 1);
  const y = cleanRecord({ state: "OH", answer: "been", year: 2001, decade: 1990 }, codes);
  assert.equal(y.year, 2001);
  assert.equal(y.decade, undefined);
});

test("recordsFromBackup needs a state list", () => {
  assert.equal(recordsFromBackup({}, codes), null);
  assert.equal(recordsFromBackup({ states: [rec("OH"), { state: "ZZ" }] }, codes).length, 1);
});

test("merge keeps the newer state and every note, and is safe to repeat", () => {
  const a = [rec("OH", { updatedAt: 10, year: 2000, notes: [{ id: "n1", at: 1, offset: 0, text: "one" }] })];
  const b = [rec("OH", { updatedAt: 20, year: 2010, notes: [{ id: "n2", at: 2, offset: 0, text: "two" }] }), rec("TX")];
  const m = mergeRecords(a, b);
  assert.equal(m.items.length, 2);
  const oh = m.items.find((r) => r.state === "OH");
  assert.equal(oh.year, 2010);
  assert.deepEqual(oh.notes.map((n) => n.id), ["n1", "n2"]);
  const again = mergeRecords(m.items, b);
  assert.deepEqual(again.items, m.items);
  assert.equal(again.added + again.replaced + again.notes, 0);
});

test("counts and reports", () => {
  const by = { OH: rec("OH"), TX: rec("TX", { airportOnly: true }), NY: rec("NY", { answer: "never" }) };
  assert.deepEqual(counts([...codes], by), { visited: 1, airport: 1, never: 1, unasked: 47 });
  const html = reportHtml({ OH: rec("OH", { notes: [{ id: "x", at: 0, offset: 0, text: "<b>hi</b>" }] }) }, Date.now());
  assert.ok(html.includes("&lt;b&gt;hi&lt;/b&gt;"));
  assert.ok(svgFile(by).startsWith("<?xml"));
});

test("the SVG carries the map and key facts", () => {
  const by = {
    OH: rec("OH", { year: 2004 }), TX: rec("TX", { year: 2015 }), CA: rec("CA", { decade: 2000 }),
    NY: rec("NY", { airportOnly: true }), FL: rec("FL", { answer: "never" }),
  };
  const f = factsOf(by);
  assert.equal(f.seen, 4);
  assert.equal(f.percent, 8);
  assert.deepEqual([f.first.state, f.first.year, f.last.state, f.last.year], ["Ohio", 2004, "Texas", 2015]);
  assert.deepEqual(f.busiest, { decade: 2000, states: 2 });
  const svg = svgFile(by, Date.UTC(2026, 11, 26));
  assert.ok(svg.includes("US states visited") && svg.includes("4 of 50") && svg.includes("Busiest decade: the 2000s"));
  assert.ok(svg.includes("Ohio (2004)") && svg.includes("Not visited: 1"));
  assert.equal(svg.match(/<svg/g).length, 1);
});
