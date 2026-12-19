import assert from "node:assert/strict";
import test from "node:test";
import app from "./rps-bot.ts";

test("returns a valid throw and a timestamp", async () => {
  const res = await app.request("/calvin");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(["rock", "paper", "scissors"].includes(body.throw));
  assert.equal(typeof body.timestamp, "number");
  assert.equal(body.id, null);
});

test("echoes cf-ray as X-Request-Id and is not cacheable", async () => {
  const res = await app.request("/calvin", { headers: { "cf-ray": "abc123-SEA" } });
  assert.equal(res.headers.get("x-request-id"), "abc123-SEA");
  assert.equal((await res.json()).id, "abc123-SEA");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("no X-Request-Id header without cf-ray", async () => {
  const res = await app.request("/calvin");
  assert.equal(res.headers.get("x-request-id"), null);
});

test("unknown path under the sub-app is a 404", async () => {
  const res = await app.request("/");
  assert.equal(res.status, 404);
});

test("responds with application/json", async () => {
  const res = await app.request("/calvin");
  assert.match(res.headers.get("content-type"), /^application\/json/);
});

const throws = ["rock", "paper", "scissors"];
const realNow = Date.now;
const at = async (ms, path, headers) => {
  Date.now = () => ms;
  try {
    return await (await app.request(path, { headers })).json();
  } finally {
    Date.now = realNow;
  }
};

test("every bot returns a valid throw", async () => {
  for (const bot of ["calvin", "hobbes", "susie", "moe", "rosalyn"]) {
    const res = await app.request(`/${bot}`, { headers: { "cf-ray": "abc123-SEA" } });
    assert.equal(res.status, 200, bot);
    assert.equal(res.headers.get("cache-control"), "no-store", bot);
    assert.ok(throws.includes((await res.json()).throw), bot);
  }
});

test("hobbes: rock on even seconds, paper on odd seconds", async () => {
  assert.equal((await at(10_000, "/hobbes")).throw, "rock");
  assert.equal((await at(10_999, "/hobbes")).throw, "rock");
  assert.equal((await at(11_000, "/hobbes")).throw, "paper");
});

test("susie: same request id gives the same throw regardless of time", async () => {
  const h = { "cf-ray": "8a1b2c3d4e5f-SEA" };
  const a = await at(1, "/susie", h);
  const b = await at(987_654_321, "/susie", h);
  assert.equal(a.throw, b.throw);
  assert.ok(throws.includes(a.throw));
});

test("susie: different request ids reach every throw", async () => {
  const seen = new Set();
  for (let i = 0; i < 60; i++) seen.add((await at(0, "/susie", { "cf-ray": `ray-${i}` })).throw);
  assert.equal(seen.size, 3);
});

test("susie: falls back to the time without a request id", async () => {
  assert.equal((await at(4, "/susie")).throw, "paper");
});

test("moe always throws rock", async () => {
  for (const ms of [0, 1, 2, 12345]) assert.equal((await at(ms, "/moe")).throw, "rock");
});

test("rosalyn cycles rock, paper, scissors by minute", async () => {
  assert.equal((await at(0, "/rosalyn")).throw, "rock");
  assert.equal((await at(59_999, "/rosalyn")).throw, "rock");
  assert.equal((await at(60_000, "/rosalyn")).throw, "paper");
  assert.equal((await at(120_000, "/rosalyn")).throw, "scissors");
  assert.equal((await at(180_000, "/rosalyn")).throw, "rock");
});
