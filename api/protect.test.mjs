import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { allowedUserIds, protect } from "./auth-lib/session.ts";
import { setup } from "./auth-lib/testing.mjs";

/** A tiny protected API, mounted next to the real auth routes. */
function sample(app) {
  const api = new Hono();
  api.use("*", protect);
  api.get("/secret", (c) => c.json({ hello: c.get("auth").user.username }));
  api.get("/leaky", (c) => {
    c.header("Cache-Control", "public, max-age=3600");
    return c.json({ ok: true });
  });
  api.post("/write", (c) => c.json({ wrote: true }));
  app.route("/api/protected-sample", api);
}

const get = (b, path = "/api/protected-sample/secret", opts) => b.request(path, opts);

async function signedIn(opts = {}) {
  const ctx = setup({ mount: sample, ...opts });
  const b = new ctx.Browser();
  await b.signup("tom");
  const me = await (await b.request("/api/auth/me")).json();
  return { ...ctx, b, id: me.user.id };
}

test("signed out is a 401 with a JSON error and a private response", async () => {
  const { Browser } = setup({ mount: sample, allowedUsers: "anything" });
  const res = await get(new Browser());
  assert.equal(res.status, 401);
  assert.ok((await res.json()).error);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("signed in but not on the list is a 403", async () => {
  const { b } = await signedIn({ allowedUsers: "00000000-0000-0000-0000-000000000000" });
  const res = await get(b);
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /not allowed/);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("an unset or empty list allows nobody", async () => {
  const { b, env } = await signedIn();
  assert.equal((await get(b)).status, 403);
  env.ALLOWED_USERS = " , ";
  assert.equal((await get(b)).status, 403);
  delete env.ALLOWED_USERS;
  assert.equal((await get(b)).status, 403);
});

test("a listed account gets through, whatever the case or separators", async () => {
  const { b, env, id } = await signedIn();
  env.ALLOWED_USERS = id;
  const res = await get(b);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { hello: "tom" });
  env.ALLOWED_USERS = `other-id,\n  ${id.toUpperCase()}`;
  assert.equal((await get(b)).status, 200);
});

test("a username is not an id: an allowlisted name does not let anyone in", async () => {
  const { b, env } = await signedIn();
  env.ALLOWED_USERS = "tom";
  assert.equal((await get(b)).status, 403);
});

test("changes take effect on the next request", async () => {
  const { b, env, id } = await signedIn();
  env.ALLOWED_USERS = id;
  assert.equal((await get(b)).status, 200);
  env.ALLOWED_USERS = "";
  assert.equal((await get(b)).status, 403, "removed from the list");
  env.ALLOWED_USERS = id;
  assert.equal((await get(b)).status, 200);
  await b.request("/account/logout", { method: "POST" });
  assert.equal((await get(b)).status, 401, "signed out");
});

test("a recovery (backup code) session counts as signed in", async () => {
  const { Browser, b, env, id } = await signedIn();
  env.ALLOWED_USERS = id;
  const html = await (await b.request("/account/backup-codes/regenerate", { method: "POST" })).text();
  const code = /<li>([0-9A-Z]{4}(?:-[0-9A-Z]{4}){3})<\/li>/.exec(html)[1];
  const lost = new Browser();
  await lost.request("/account/login/backup", { method: "POST", form: { username: "tom", code } });
  assert.equal((await get(lost)).status, 200);
});

test("cross-site writes are refused even for an allowed user; same-origin writes pass", async () => {
  const { b, env, id } = await signedIn();
  env.ALLOWED_USERS = id;
  const post = (headers) => b.request("/api/protected-sample/write", { method: "POST", headers });
  assert.equal((await post({ "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await post({ origin: "https://evil.example" })).status, 403);
  assert.equal((await post({})).status, 200);
});

test("a handler cannot make a protected response public", async () => {
  const { b, env, id } = await signedIn();
  env.ALLOWED_USERS = id;
  const res = await get(b, "/api/protected-sample/leaky");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("allowedUserIds parses the var", () => {
  assert.deepEqual([...allowedUserIds({ ALLOWED_USERS: " A,b  C\n" })], ["a", "b", "c"]);
  assert.deepEqual([...allowedUserIds({})], []);
});
