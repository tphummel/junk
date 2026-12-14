import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { requireUser } from "./auth-lib/session.ts";
import { setup } from "./auth-lib/testing.mjs";

/** A tiny API that requires sign-in, mounted next to the real auth routes. */
function sample(app) {
  const api = new Hono();
  api.use("*", requireUser);
  api.get("/whoami", (c) => {
    const { user, recovery } = c.get("auth");
    return c.json({ id: user.id, username: user.username, recovery });
  });
  api.get("/leaky", (c) => {
    c.header("Cache-Control", "public, max-age=3600");
    return c.json({ ok: true });
  });
  api.post("/write", (c) => c.json({ wrote: true }));
  app.route("/api/signin-sample", api);
}

const whoami = (b) => b.request("/api/signin-sample/whoami");

test("signed out is a 401 with a JSON error and a private response", async () => {
  const { Browser } = setup({ mount: sample });
  const res = await whoami(new Browser());
  assert.equal(res.status, 401);
  assert.ok((await res.json()).error);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("a signed-in account gets its own identity, and no redirect", async () => {
  const { Browser } = setup({ mount: sample });
  const tom = new Browser();
  await tom.signup("tom");
  const sam = new Browser();
  await sam.signup("sam");
  const a = await (await whoami(tom)).json();
  const b = await (await whoami(sam)).json();
  assert.equal(a.username, "tom");
  assert.equal(b.username, "sam");
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(a.id, b.id);
  assert.equal(a.recovery, false);
  assert.equal((await whoami(tom)).headers.get("cache-control"), "private, no-store");
});

test("any account passes: this is authentication, not authorization", async () => {
  const { Browser } = setup({ mount: sample });
  const stranger = new Browser();
  await stranger.signup("stranger"); // signup is open
  assert.equal((await whoami(stranger)).status, 200);
});

test("a backup-code recovery session is signed in, and flagged", async () => {
  const { Browser } = setup({ mount: sample });
  const b = new Browser();
  await b.signup("tom");
  const html = await (await b.request("/account/backup-codes/regenerate", { method: "POST" })).text();
  const code = /<li>([0-9A-Z]{4}(?:-[0-9A-Z]{4}){3})<\/li>/.exec(html)[1];
  const lost = new Browser();
  await lost.request("/account/login/backup", { method: "POST", form: { username: "tom", code } });
  const res = await whoami(lost);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).recovery, true);
});

test("ending a session takes effect on the next request", async () => {
  const { Browser } = setup({ mount: sample });
  const b = new Browser();
  await b.signup("tom");
  assert.equal((await whoami(b)).status, 200);
  await b.request("/account/logout", { method: "POST" });
  assert.equal((await whoami(b)).status, 401);
});

test("expired and idle sessions are a 401", async () => {
  const { sql, Browser } = setup({ mount: sample });
  const b = new Browser();
  await b.signup("tom");
  sql.exec("UPDATE auth_sessions SET expires_at = 1");
  assert.equal((await whoami(b)).status, 401);
  const c = new Browser();
  await c.signup("sam");
  sql.exec("UPDATE auth_sessions SET expires_at = 9e15, last_seen_at = 1");
  assert.equal((await whoami(c)).status, 401);
});

test("cross-site writes are refused even when signed in; same-origin writes pass", async () => {
  const { Browser } = setup({ mount: sample });
  const b = new Browser();
  await b.signup("tom");
  const post = (headers) => b.request("/api/signin-sample/write", { method: "POST", headers });
  assert.equal((await post({ "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await post({ origin: "https://evil.example" })).status, 403);
  assert.equal((await post({})).status, 200);
});

test("a handler cannot make a signed-in response public", async () => {
  const { Browser } = setup({ mount: sample });
  const b = new Browser();
  await b.signup("tom");
  const res = await b.request("/api/signin-sample/leaky");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});
