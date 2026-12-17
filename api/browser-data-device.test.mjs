// Tests for the device identity every browser-data page carries (skill/browser-data/device.js, ADR 0005), and a check that each
// page's own copy still matches it. Pages carry copies on purpose (ADR 0002), so this is what keeps them alike.
// Run with `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  DEVICE_LABEL_MAX, DEVICE_SLUG_MAX, cleanDeviceId, cleanDeviceLabel, deviceBackupName, deviceInfo, deviceSlug, loadDevice, newDeviceId, saveDeviceLabel,
} from "../skill/browser-data/device.js";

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

// ---- every page's copy matches this one ----

const canonical = readFileSync(new URL("../skill/browser-data/device.js", import.meta.url), "utf8");
const block = (text) => text.match(/\/\/ device:begin\n[\s\S]*?\/\/ device:end\n/)?.[0];

test("a page that imports modules keeps the whole file, byte for byte", () => {
  for (const path of ["lost-cities/device.js", "pounce/device.js", "monopoly-asset-manager/device.js", "tetris/src/ui/device.js"]) {
    assert.equal(readFileSync(new URL(`../web/${path}`, import.meta.url), "utf8"), canonical, `web/${path} differs from skill/browser-data/device.js`);
  }
});

test("a page with an inline script keeps the lines between the device markers, character for character", () => {
  const want = block(canonical);
  assert.ok(want && want.length > 1000);
  for (const path of ["yahtzee/engine.js", "solitaire/index.html", "rps/index.html"]) {
    const got = block(readFileSync(new URL(`../web/${path}`, import.meta.url), "utf8"));
    assert.equal(got, want, `the device block in web/${path} differs from skill/browser-data/device.js`);
  }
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
  };
  for (const [path, text] of Object.entries(uses)) assert.ok(readFileSync(new URL(`../web/${path}`, import.meta.url), "utf8").includes(text), `${path} should contain ${text}`);
});
