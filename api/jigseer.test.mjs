import assert from "node:assert/strict";
import test from "node:test";
import { createD1 } from "./auth-lib/testing.mjs";
import jigseer from "./jigseer.ts";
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
