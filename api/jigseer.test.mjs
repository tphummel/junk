import assert from "node:assert/strict";
import test from "node:test";
import { createD1 } from "./auth-lib/testing.mjs";
import jigseer from "./jigseer.ts";
import { newPuzzleId, parsePuzzleId, puzzleIdFromText } from "./jigseer/id.ts";
import { BASE, url } from "./jigseer/url.ts";

const brokenDb = () => {
  const fail = async () => {
    throw new Error("D1_ERROR: unavailable");
  };
  const stmt = { bind: () => stmt, first: fail, all: fail, run: fail };
  return { prepare: () => stmt, batch: fail };
};

test("/status is ok and not cacheable", async () => {
  const res = await jigseer.request("/status", {}, { DB: createD1() });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok" });
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
  assert.equal(res.headers.get("referrer-policy"), "same-origin");
});

test("/health reports a healthy database", async () => {
  const res = await jigseer.request("/health", {}, { DB: createD1() });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "ok");
  assert.deepEqual(body.database, { healthy: true });
  assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("/health is a 500 when the database fails", async () => {
  // schemaReady runs first, so a broken database surfaces as an error either way.
  const res = await jigseer.request("/health", {}, { DB: brokenDb() }).catch(() => null);
  assert.ok(res === null || res.status === 500);
});

test("writes from another site are refused", async () => {
  const res = await jigseer.request("/puzzles", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }, { DB: createD1() });
  assert.equal(res.status, 403);
});

test("url() adds the mount prefix and rejects relative paths", () => {
  assert.equal(BASE, "/jigseer");
  assert.equal(url("/"), "/jigseer/");
  assert.equal(url("/p/ABC234/play"), "/jigseer/p/ABC234/play");
  assert.throws(() => url("p/ABC234"));
});

const ID = "3f2b8c1e-9a4d-4e7b-8c55-0d1f6a2b7e90";

test("a new puzzle id is a canonical v4 UUID and is unique", () => {
  const a = newPuzzleId();
  assert.equal(parsePuzzleId(a), a);
  assert.notEqual(a, newPuzzleId());
});

test("parsePuzzleId accepts only a whole UUID, lowercased", () => {
  assert.equal(parsePuzzleId(ID), ID);
  assert.equal(parsePuzzleId(`  ${ID.toUpperCase()}  `), ID);
  for (const bad of ["", "ABC234", `${ID}x`, `x${ID}`, ID.replace("-4", "-1"), ID.replace(/-/g, ""), null, undefined, 42, `/p/${ID}/play`]) {
    assert.equal(parsePuzzleId(bad), null, String(bad));
  }
});

test("puzzleIdFromText finds the id in a pasted link and nothing else", () => {
  assert.equal(puzzleIdFromText(ID), ID);
  assert.equal(puzzleIdFromText(`https://junk.tomhummel.com/jigseer/p/${ID.toUpperCase()}/play?x=1`), ID);
  assert.equal(puzzleIdFromText("ABC234"), null);
  assert.equal(puzzleIdFromText("x".repeat(400) + ID), null);
  assert.equal(puzzleIdFromText(undefined), null);
});
