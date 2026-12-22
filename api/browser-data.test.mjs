// Tests for the code every browser-data page carries (skill/browser-data/browser-data.js, ADR 0005): the device identity and the
// backup helpers, plus a check that each page's own copy is current. Pages carry copies on purpose (ADR 0002); the copies are
// made by skill/browser-data/scripts/sync-copies.mjs and this is what stops them drifting.
// Run with `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  BACKUP_WEEK_MS, DEVICE_LABEL_MAX, DEVICE_SLUG_MAX, backupAgo, backupDue, backupLastText, backupProblem, backupRemindAfter, cleanDeviceId,
  cleanDeviceLabel, deviceBackupName, deviceInfo, deviceSlug, loadDevice, mergeById, newDeviceId, saveBackupFile, saveDeviceLabel,
} from "../skill/browser-data/browser-data.js";
import { COPIES, syncCopies } from "../skill/browser-data/scripts/sync-copies.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10";

function fakeStore(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
}

test("newDeviceId: a version 4 UUID, from randomUUID, getRandomValues or neither", () => {
  assert.match(newDeviceId(), UUID);
  assert.match(newDeviceId({ randomUUID: () => ID.toUpperCase() }), UUID);
  assert.match(newDeviceId({ randomUUID: () => "garbage", getRandomValues: (b) => b.fill(255) }), UUID, "a bad randomUUID falls back");
  assert.match(newDeviceId({ getRandomValues: (b) => b.fill(0) }), UUID);
  assert.match(newDeviceId(null), UUID, "no crypto at all");
  assert.notEqual(newDeviceId(), newDeviceId());
});

test("cleanDeviceId: only a version 4 UUID gets through, in lower case", () => {
  assert.equal(cleanDeviceId(ID), ID);
  assert.equal(cleanDeviceId(ID.toUpperCase()), ID);
  for (const bad of ["", "abc", ID + "x", `<${ID}>`, 5, null, undefined, {}, "0b9d7a54-1c1e-1f0c-8f1e-2b6f2a8c9d10"]) assert.equal(cleanDeviceId(bad), undefined);
});

test("cleanDeviceLabel: plain text, no control characters, at most 40 characters", () => {
  assert.equal(cleanDeviceLabel("  Kitchen   iPad "), "Kitchen iPad");
  assert.equal(cleanDeviceLabel("a\u0000b\nc\u007fd\u2028e"), "a b c d e");
  assert.equal(cleanDeviceLabel(null), "");
  assert.equal(cleanDeviceLabel(7), "");
  assert.equal(cleanDeviceLabel("x".repeat(100)).length, DEVICE_LABEL_MAX);
  assert.equal(Array.from(cleanDeviceLabel("😀".repeat(100))).length, DEVICE_LABEL_MAX, "counted in characters, not code units");
});

test("loadDevice: made once, kept, never replaced by a bad value, and survives blocked storage", () => {
  const store = fakeStore();
  const a = loadDevice(store, "pounce:");
  assert.match(a.id, UUID);
  assert.equal(a.label, "");
  assert.equal(store.data["pounce:deviceId"], a.id, "kept under the page's prefix");
  assert.equal(loadDevice(store, "pounce:").id, a.id, "the same on the next load");
  assert.notEqual(loadDevice(store, "rps:").id, a.id, "another page has its own");
  const hyphen = fakeStore();
  assert.equal(loadDevice(hyphen, "solitaire-").id, hyphen.data["solitaire-deviceId"], "a page may use a hyphen prefix");
  // a damaged stored id is replaced, not trusted
  const bad = fakeStore({ "pounce:deviceId": "hello" });
  assert.match(loadDevice(bad, "pounce:").id, UUID);
  assert.notEqual(bad.data["pounce:deviceId"], "hello");
  // blocked or missing storage: still an id, still no throw
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.match(loadDevice(blocked, "x:").id, UUID);
  assert.match(loadDevice(null, "x:").id, UUID);
  const full = fakeStore();
  full.setItem = () => { throw new Error("quota"); };
  assert.match(loadDevice(full, "x:").id, UUID);
});

test("saveDeviceLabel: cleans, keeps, and an empty label removes it", () => {
  const store = fakeStore();
  const d = loadDevice(store, "p:");
  assert.equal(saveDeviceLabel(store, "p:", d, "  Kitchen\tiPad  "), "Kitchen iPad");
  assert.equal(store.data["p:deviceLabel"], "Kitchen iPad");
  assert.equal(loadDevice(store, "p:").label, "Kitchen iPad");
  assert.equal(saveDeviceLabel(store, "p:", d, "   "), "");
  assert.equal("p:deviceLabel" in store.data, false);
  assert.equal(d.label, "");
  assert.equal(saveDeviceLabel(null, "p:", d, "x"), "x", "no storage: lasts until the page closes");
});

test("deviceInfo: the id, and the label only when there is one", () => {
  assert.deepEqual(deviceInfo({ id: ID, label: "" }), { id: ID });
  assert.deepEqual(deviceInfo({ id: ID, label: "Den TV" }), { id: ID, label: "Den TV" });
});

test("deviceSlug: lower case letters, digits and single hyphens, 16 at most; the id's first 6 characters when nothing is left", () => {
  const slug = (label) => deviceSlug({ id: ID, label });
  assert.equal(slug("Kitchen iPad"), "kitchen-ipad");
  assert.equal(slug("  --Tom's Phone!!  "), "tom-s-phone");
  assert.equal(slug("Café Mac"), "cafe-mac");
  assert.equal(slug("A/B\\C:D*E?"), "a-b-c-d-e");
  assert.equal(slug("x".repeat(40)).length, DEVICE_SLUG_MAX);
  assert.equal(slug("Living room big TV upstairs"), "living-room-big");
  assert.equal(slug("Living room-big-TV"), "living-room-big");
  assert.equal(slug("Aaaaaaaaaaaaaaa b"), "aaaaaaaaaaaaaaa", "no trailing hyphen after the cut");
  assert.equal(slug(""), "0b9d7a");
  assert.equal(slug("📱"), "0b9d7a", "nothing left of it");
  assert.equal(slug("....."), "0b9d7a");
  for (const label of ["../../etc/passwd", "a b", "CON", "x".repeat(99), "日本語"]) assert.match(slug(label), /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test("deviceBackupName: <app>-backup-<date>-<device>.json", () => {
  assert.equal(deviceBackupName("pounce", "2026-12-17", { id: ID, label: "Kitchen iPad" }), "pounce-backup-2026-12-17-kitchen-ipad.json");
  assert.equal(deviceBackupName("pounce", "2026-12-17", { id: ID, label: "" }), "pounce-backup-2026-12-17-0b9d7a.json");
});

// ---- backup helpers ----

test("backupDue: data, not snoozed, and no full backup in 7 days", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  const base = { hasData: true, lastBackupAt: null, remindAfter: null, now };
  assert.equal(backupDue(base), true, "never backed up");
  assert.equal(backupDue({ ...base, hasData: false }), false);
  assert.equal(backupDue({ ...base, lastBackupAt: new Date(now - BACKUP_WEEK_MS + 1000).toISOString() }), false);
  assert.equal(backupDue({ ...base, lastBackupAt: new Date(now - BACKUP_WEEK_MS - 1000).toISOString() }), true);
  assert.equal(backupDue({ ...base, lastBackupAt: "garbage" }), true);
  assert.equal(backupDue({ ...base, remindAfter: new Date(now + 1000).toISOString() }), false, "snoozed");
  assert.equal(backupDue({ ...base, remindAfter: new Date(now - 1000).toISOString() }), true, "snooze over");
  assert.equal(backupRemindAfter(now), "2026-12-02T00:00:00.000Z");
});

test("backupAgo and backupLastText", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  const ago = (days) => new Date(now - days * 86400000).toISOString();
  assert.equal(backupAgo(null, now), "never");
  assert.equal(backupAgo("nope", now), "never");
  assert.equal(backupAgo(ago(0), now), "today");
  assert.equal(backupAgo(ago(1), now), "1 day ago");
  assert.equal(backupAgo(ago(9), now), "9 days ago");
  assert.equal(backupLastText(undefined, now), "never");
  assert.match(backupLastText(ago(2), now), /\(2 days ago\)$/);
});

test("backupProblem: the app, the version, and files from before backups were labelled", () => {
  const ok = { app: "x", schema: 1 };
  assert.equal(backupProblem(ok, "x", 1), "");
  assert.match(backupProblem(null, "x", 1), /not a x backup/);
  assert.match(backupProblem({ app: "y", schema: 1 }, "x", 1), /not a x backup/);
  assert.match(backupProblem({ app: "y" }, "x", 1, { label: "Thing" }), /not a Thing backup/);
  assert.match(backupProblem({ schema: 1 }, "x", 1), /not a x backup/, "no app is refused unless legacy");
  assert.equal(backupProblem({ games: [] }, "x", 1, { legacy: true }), "");
  assert.equal(backupProblem([], "x", 1, { legacy: true }), "", "a bare list from an older page");
  assert.match(backupProblem([], "x", 1), /not a x backup/);
  assert.match(backupProblem({ app: "x" }, "x", 1), /no version/);
  assert.match(backupProblem({ app: "x", schema: "1" }, "x", 1), /no version/);
  assert.match(backupProblem({ app: "x", schema: 0 }, "x", 1), /no version/);
  assert.match(backupProblem({ app: "x", schema: 2 }, "x", 1), /newer version/);
  assert.equal(backupProblem({ app: "x", format: 1 }, "x", 1, { altVersion: ["format"] }), "", "an older key held the version");
  assert.equal(backupProblem({ app: "x", version: 1 }, "x", 1, { altVersion: ["format", "version"] }), "");
  assert.match(backupProblem({ app: "x", format: 3 }, "x", 1, { altVersion: ["format"] }), /newer version/);
  assert.match(backupProblem({ app: "x", format: 1 }, "x", 1), /no version/, "format only counts when the page says so");
  assert.equal(backupProblem({ app: "x", schema: 1, format: 9 }, "x", 1, { altVersion: ["format"] }), "", "schema wins");
});

test("mergeById: keeps what is saved, adds the rest, replaces only when told, never removes", () => {
  const a = (id, v) => ({ id, v });
  assert.deepEqual(mergeById([], []), { items: [], added: 0, replaced: 0, kept: 0 });
  const r = mergeById([a("1", "mine"), a("2", "mine")], [a("2", "theirs"), a("3", "theirs")]);
  assert.deepEqual(r.items, [a("1", "mine"), a("2", "mine"), a("3", "theirs")]);
  assert.deepEqual([r.added, r.replaced, r.kept], [1, 0, 1]);
  const p = mergeById([a("1", "mine")], [a("1", "theirs")], (inc, cur) => inc.v > cur.v);
  assert.deepEqual([p.items[0].v, p.replaced], ["theirs", 1]);
  const q = mergeById([a("1", "zzz")], [a("1", "theirs")], (inc, cur) => inc.v > cur.v);
  assert.deepEqual([q.items[0].v, q.kept], ["zzz", 1]);
  const again = mergeById(r.items, [a("2", "theirs"), a("3", "theirs")]);
  assert.deepEqual([again.items, again.added], [r.items, 0], "safe to repeat");
  const saved = [a("1", "x")];
  mergeById(saved, [a("2", "y")]);
  assert.equal(saved.length, 1, "the saved list is not changed");
  assert.equal(mergeById([a("1", "x")], [a("1", "y"), a("1", "z")]).kept, 2, "a repeat inside one file");
});

function fakeEnv({ canShare = false, shareError = null } = {}) {
  const log = [];
  const doc = { body: { appendChild: (e) => log.push(["append", e.download]) }, createElement: () => ({ click: () => log.push(["click"]), remove: () => log.push(["remove"]) }) };
  const navigator = canShare ? { canShare: () => true, share: async (d) => { if (shareError) throw shareError; log.push(["share", d.title]); } } : {};
  const URLx = { createObjectURL: () => "blob:x", revokeObjectURL: () => log.push(["revoke"]) };
  return { log, env: { navigator, document: doc, URL: URLx, File: class { constructor(p, n) { this.name = n; } }, Blob: class {} } };
}

test("saveBackupFile: share where the browser shares files, else a download; a dismissed share sheet is not a backup", async () => {
  let t = fakeEnv({ canShare: true });
  assert.equal(await saveBackupFile("a.json", "{}", { env: t.env }), "shared");
  assert.deepEqual(t.log, [["share", "a.json"]]);
  t = fakeEnv({ canShare: true });
  assert.equal(await saveBackupFile("a.json", "{}", { env: t.env, share: false }), "saved", "share: false always downloads");
  assert.ok(t.log.some((l) => l[0] === "click"));
  t = fakeEnv({ canShare: false });
  assert.equal(await saveBackupFile("a.json", "{}", { env: t.env }), "saved");
  t = fakeEnv({ canShare: true, shareError: Object.assign(new Error("x"), { name: "AbortError" }) });
  assert.equal(await saveBackupFile("a.json", "{}", { env: t.env }), "cancelled");
  assert.equal(t.log.some((l) => l[0] === "click"), false, "nothing is downloaded after a dismissed share sheet");
  t = fakeEnv({ canShare: true, shareError: new Error("not allowed") });
  assert.equal(await saveBackupFile("a.json", "{}", { env: t.env }), "saved", "any other share failure falls back to a download");
  assert.deepEqual(t.log.filter((l) => l[0] === "append"), [["append", "a.json"]], "the file keeps its name");
});

// ---- every page's copy is current ----

test("every page's copy of browser-data.js is current (run skill/browser-data/scripts/sync-copies.mjs to fix)", () => {
  const { stale, problems } = syncCopies({ check: true });
  assert.deepEqual(problems, []);
  assert.deepEqual(stale, []);
  assert.equal(COPIES.length, 12);
});

test("each page uses its own prefix for the device keys", () => {
  const uses = {
    "lost-cities/app.js": 'loadDevice(store, "lost-cities:")',
    "pounce/app.js": "loadDevice(store, 'pounce:')",
    "yahtzee/engine.js": "loadDevice(DEVICE_STORE, 'yahtzee:')",
    "solitaire/index.html": "loadDevice(DEVICE_STORE,'solitaire-')",
    "monopoly-asset-manager/index.html": "const DEVICE_PREFIX = 'monopoly-asset-manager:'",
    "rps/index.html": "const PREFIX = 'rps:'",
    "tetris/src/main.js": 'loadDevice(storage, "tetris:")',
    "square-tetromino-fidget/app.js": 'const PREFIX = APP + ":"',
    "spinner/app.js": 'const PREFIX = APP + ":"',
    "mario-3-journal/app.js": 'const PREFIX = APP + ":"',
    "mario-64-journal/app.js": 'const PREFIX = APP + ":"',
    "mario-galaxy-journal/app.js": 'const PREFIX = APP + ":"',
  };
  for (const [path, text] of Object.entries(uses)) assert.ok(readFileSync(new URL(`../web/${path}`, import.meta.url), "utf8").includes(text), `${path} should contain ${text}`);
});

test("sync-copies: a whole-file copy is the source; a block copy needs its markers and keeps the rest of the page", async () => {
  const { wanted } = await import("../skill/browser-data/scripts/sync-copies.mjs");
  const source = "head\n// browser-data:begin\nNEW\n// browser-data:end\nexport {};\n";
  assert.equal(wanted({ mode: "file" }, "anything", source), source);
  assert.equal(wanted({ mode: "file" }, null, source), source, "a new file is made");
  const page = "<script>\nbefore\n// browser-data:begin\nOLD\n// browser-data:end\nafter $& $1\n</script>";
  assert.equal(wanted({ mode: "block" }, page, source), "<script>\nbefore\n// browser-data:begin\nNEW\n// browser-data:end\nafter $& $1\n</script>");
  assert.equal(wanted({ mode: "block" }, "no markers here", source), null);
  assert.equal(wanted({ mode: "block" }, null, source), null);
});
