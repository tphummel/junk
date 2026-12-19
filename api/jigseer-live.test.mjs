import assert from "node:assert/strict";
import test from "node:test";
import { createD1 } from "./auth-lib/testing.mjs";
import { ensureSchema } from "./db/schema.ts";
import jigseer from "./jigseer.ts";
import { clientKey, notifyRoom, sameOriginHandshake, writeLimited } from "./jigseer/live.ts";

const ID = "3f2b8c1e-9a4d-4e7b-8c55-0d1f6a2b7e90";
const now = Date.UTC(2026, 11, 19, 12);

async function world() {
  const DB = createD1();
  await ensureSchema(DB);
  DB.raw.prepare("INSERT INTO app_jigseer_puzzles (id, name, created_at, updated_at) VALUES (?, 'Alps', ?, ?)").run(ID, now, now);
  const rooms = [];
  const JIGSEER_ROOM = {
    getByName: (name) => ({
      fetch: async (req) => new Response(`room ${name}`, { status: 200, headers: { "x-upgrade": req.headers.get("upgrade") ?? "" } }),
      notify: async (at) => rooms.push([name, at]),
    }),
  };
  const keys = [];
  /** Allows `allow` writes in total, then refuses. */
  const limiter = (allow) => ({ limit: async ({ key }) => (keys.push(key), { success: keys.length <= allow }) });
  return { DB, JIGSEER_ROOM, rooms, keys, limiter };
}

const post = (headers = {}) => ({ method: "POST", headers: { "cf-connecting-ip": "203.0.113.7", ...headers } });

test("writes over the limit get 429 with Retry-After; reads are never limited", async () => {
  const w = await world();
  const env = { DB: w.DB, JIGSEER_WRITES: w.limiter(1) };
  assert.notEqual((await jigseer.request("/puzzles", post(), env)).status, 429); // first write passes (no such route yet: 404)
  const res = await jigseer.request("/puzzles", post(), env);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "1");
  assert.equal((await jigseer.request("/status", {}, env)).status, 200);
  assert.deepEqual(w.keys, ["203.0.113.7", "203.0.113.7"], "keyed on the client address, one check per write");
});

test("a cross-site write is refused before it uses the limit", async () => {
  const w = await world();
  const res = await jigseer.request("/puzzles", post({ "sec-fetch-site": "cross-site" }), { DB: w.DB, JIGSEER_WRITES: w.limiter(5) });
  assert.equal(res.status, 403);
  assert.equal(w.keys.length, 0);
});

test("the limit fails open when the binding is missing or throws", async () => {
  assert.equal(await writeLimited({}, "k"), false);
  assert.equal(await writeLimited({ JIGSEER_WRITES: { limit: async () => { throw new Error("down"); } } }, "k"), false);
  assert.equal(await writeLimited({ JIGSEER_WRITES: { limit: async () => ({ success: false }) } }, "k"), true);
  assert.equal(clientKey(new Request("https://x/")), "unknown");
});

test("notifyRoom tells the puzzle's own room, and a failure is swallowed", async () => {
  const w = await world();
  await notifyRoom({ JIGSEER_ROOM: w.JIGSEER_ROOM }, ID, 123);
  assert.deepEqual(w.rooms, [[ID, 123]]);
  await notifyRoom({ JIGSEER_ROOM: { getByName: () => ({ notify: async () => { throw new Error("boom"); } }) } }, ID, 1);
  await notifyRoom({}, ID, 1);
});

test("/p/:id/live forwards a WebSocket upgrade to that puzzle's room", async () => {
  const w = await world();
  const res = await jigseer.request(`/p/${ID.toUpperCase()}/live`, { headers: { upgrade: "websocket" } }, { DB: w.DB, JIGSEER_ROOM: w.JIGSEER_ROOM });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), `room ${ID}`);
});

test("/p/:id/live: a malformed id and an unknown id are the same 404; a plain GET is 426", async () => {
  const w = await world();
  const env = { DB: w.DB, JIGSEER_ROOM: w.JIGSEER_ROOM };
  const upgrade = { headers: { upgrade: "websocket" } };
  const bad = await jigseer.request("/p/ABC234/live", upgrade, env);
  const unknown = await jigseer.request("/p/11111111-1111-4111-8111-111111111111/live", upgrade, env);
  assert.equal(bad.status, 404);
  assert.equal(unknown.status, 404);
  assert.equal(await bad.text(), await unknown.text());
  assert.equal((await jigseer.request(`/p/${ID}/live`, {}, env)).status, 426);
});

test("/p/:id/live refuses a handshake from another site", async () => {
  const w = await world();
  const env = { DB: w.DB, JIGSEER_ROOM: w.JIGSEER_ROOM };
  const res = await jigseer.request(`https://junk.tomhummel.com/p/${ID}/live`, { headers: { upgrade: "websocket", origin: "https://evil.example" } }, env);
  assert.equal(res.status, 403);
  const ok = await jigseer.request(`https://junk.tomhummel.com/p/${ID}/live`, { headers: { upgrade: "websocket", origin: "https://junk.tomhummel.com" } }, env);
  assert.equal(ok.status, 200);
  assert.equal(sameOriginHandshake(new Request("https://a.example/x", { headers: { origin: "null" } })), false);
});
