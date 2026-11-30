import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import * as store from "./auth-lib/store.ts";
import { ensureSchema } from "./db/schema.ts";
import { createD1, ORIGIN, setup, SoftAuthenticator } from "./auth-lib/testing.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");

test("signup creates the account, a session cookie and events", async () => {
  const { sql, Browser } = setup();
  const b = new Browser();
  const res = await b.signup("tom", "Tom's phone");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, redirect: "/account/backup-codes?n=welcome" });
  const cookie = res.headers.get("set-cookie");
  assert.match(cookie, /^__Host-junk_session=/);
  for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(cookie.includes(attr), attr);
  const me = await (await b.request("/api/auth/me")).json();
  assert.equal(me.user.username, "tom");
  assert.equal(me.unlocked, true);
  assert.equal(me.recovery, false);
  const kinds = sql.prepare("SELECT kind FROM auth_events ORDER BY id").all().map((r) => r.kind);
  assert.deepEqual(kinds, ["signup", "login"]);
  assert.equal(sql.prepare("SELECT nickname FROM auth_passkeys").get().nickname, "Tom's phone");
});

test("only a hash of the session token is stored", async () => {
  const { sql, Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const token = b.cookies.get("__Host-junk_session");
  const row = sql.prepare("SELECT id_hash FROM auth_sessions").get();
  assert.notEqual(row.id_hash, token);
  assert.equal(row.id_hash, sha(token));
});

test("signup validation", async () => {
  const { Browser } = setup();
  const b = new Browser();
  const post = (json) => b.request("/api/auth/signup/options", { method: "POST", json });
  assert.equal((await post({ username: "x", acknowledged: true })).status, 400);
  assert.equal((await post({ username: "has space", acknowledged: true })).status, 400);
  const noAck = await post({ username: "tom" });
  assert.equal(noAck.status, 400);
  assert.match((await noAck.json()).error, /no email recovery/);
  assert.equal((await b.signup("tom")).status, 200);
  const other = new Browser();
  const dup = await other.signup("TOM");
  assert.equal(dup.status, 409);
  assert.ok((await dup.json()).error);
});

test("signup can be closed", async () => {
  const { Browser } = setup({ signup: "closed" });
  const res = await new Browser().signup("tom");
  assert.equal(res.status, 403);
});

test("login with a discoverable passkey, and bad logins are refused", async () => {
  const { sql, Browser } = setup();
  const first = new Browser();
  await first.signup("tom");

  const again = new Browser();
  const ok = await again.ceremony("login", {}, first.authenticator);
  assert.equal(ok.status, 200);
  assert.equal((await (await again.request("/api/auth/me")).json()).user.username, "tom");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_sessions").get().n, 2);

  const stranger = new Browser();
  const bad = await stranger.ceremony("login", {}, new SoftAuthenticator());
  assert.equal(bad.status, 401);
  assert.equal((await stranger.request("/api/auth/me")).status, 401);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'login_failed'").get().n, 1);
});

test("a challenge works once and expires", async () => {
  const { sql, Browser } = setup();
  const first = new Browser();
  await first.signup("tom");
  const b = new Browser();
  const { challengeId, options } = await (await b.request("/api/auth/login/options", { method: "POST", json: {} })).json();
  const response = first.authenticator.get({ options, origin: ORIGIN });
  const verify = () => b.request("/api/auth/login/verify", { method: "POST", json: { challengeId, response } });
  assert.equal((await verify()).status, 200);
  assert.equal((await verify()).status, 400, "replay");

  const o2 = await (await b.request("/api/auth/login/options", { method: "POST", json: {} })).json();
  sql.exec("UPDATE auth_challenges SET expires_at = 1");
  const late = await b.request("/api/auth/login/verify", {
    method: "POST",
    json: { challengeId: o2.challengeId, response: first.authenticator.get({ options: o2.options, origin: ORIGIN }) },
  });
  assert.equal(late.status, 400);
});

test("verify rejects malformed bodies and a wrong challenge kind", async () => {
  const { Browser } = setup();
  const b = new Browser();
  const bad = await b.request("/api/auth/login/verify", { method: "POST", json: { nope: 1 } });
  assert.equal(bad.status, 400);
  assert.ok((await bad.json()).error);
  const { challengeId } = await (await b.request("/api/auth/login/options", { method: "POST", json: {} })).json();
  const signup = await b.request("/api/auth/signup/verify", { method: "POST", json: { challengeId, response: { id: "x" } } });
  assert.equal(signup.status, 400);
});

test("writes from another site or origin are refused", async () => {
  const { Browser } = setup();
  const b = new Browser();
  const cross = await b.request("/api/auth/login/options", { method: "POST", json: {}, headers: { "sec-fetch-site": "cross-site" } });
  assert.equal(cross.status, 403);
  const wrong = await b.request("/api/auth/login/options", { method: "POST", json: {}, headers: { origin: "https://evil.example" } });
  assert.equal(wrong.status, 403);
});

test("passkeys only work on the relying party's domain", async () => {
  const { app, env } = setup();
  const res = await app.request("https://example.com/api/auth/login/options", { method: "POST", body: "{}" }, env);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /junk\.tomhummel\.com/);
});

test("preview subdomains are accepted", async () => {
  const { app, env } = setup();
  const res = await app.request("https://my-branch.junk.tomhummel.com/api/auth/login/options", { method: "POST", body: "{}" }, env);
  assert.equal(res.status, 200);
});

test("adding a passkey needs an unlock, and two active is the limit", async () => {
  const { sql, Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  b.lock();
  const locked = await b.request("/api/auth/add/options", { method: "POST", json: {} });
  assert.equal(locked.status, 403);

  const unlock = await b.ceremony("unlock");
  assert.equal(unlock.status, 200);
  const second = new SoftAuthenticator();
  const add = await b.ceremony("add", { nickname: "Laptop" }, second);
  assert.equal(add.status, 200);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_passkeys WHERE deactivated_at IS NULL").get().n, 2);

  const third = await b.request("/api/auth/add/options", { method: "POST", json: {} });
  assert.equal(third.status, 409);

  // The limit also holds at the SQL layer, whatever the route does.
  const db = createD1();
  await ensureSchema(db);
  db.raw.exec("INSERT INTO auth_users VALUES ('u', 'u', 1)");
  const mk = (id) => ({ id, user_id: "u", public_key: "k", counter: 0, transports: "[]", aaguid: "", device_type: "", backed_up: 0, nickname: id, created_at: 1, last_used_at: null, deactivated_at: null });
  assert.equal(await store.insertPasskey(db, mk("a")), true);
  assert.equal(await store.insertPasskey(db, mk("b")), true);
  assert.equal(await store.insertPasskey(db, mk("c")), false);
});

test("unlock refuses a passkey that is not yours", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const res = await b.ceremony("unlock", {}, new SoftAuthenticator());
  assert.equal(res.status, 401);
});

test("identify tells you which stored passkey answered, tombstones included, without signing in", async () => {
  const { sql, Browser } = setup();
  const b = new Browser();
  await b.signup("tom", "Phone", new SoftAuthenticator({ aaguid: "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4" }));
  const phone = b.authenticator;
  const laptop = new SoftAuthenticator();
  await b.ceremony("add", { nickname: "Laptop" }, laptop);

  const idPhone = await (await b.ceremony("identify", {}, phone)).json();
  assert.equal(idPhone.passkey.nickname, "Phone");
  assert.equal(idPhone.passkey.status, "active");
  assert.equal(idPhone.passkey.provider, "Google Password Manager");
  const idLaptop = await (await b.ceremony("identify", {}, laptop)).json();
  assert.equal(idLaptop.passkey.nickname, "Laptop");
  assert.equal(idLaptop.passkey.provider, "iCloud Keychain");

  sql.prepare("UPDATE auth_passkeys SET deactivated_at = 5 WHERE id = ?").run(phone.id);
  const tomb = await (await b.ceremony("identify", {}, phone)).json();
  assert.equal(tomb.passkey.status, "deactivated");
  assert.equal(tomb.passkey.deactivatedAt, 5);

  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_sessions").get().n, 1, "identify never starts a session");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'passkey_verify'").get().n, 3);

  const other = new Browser();
  await other.signup("sam");
  const foreign = await other.ceremony("identify", {}, phone);
  assert.ok(foreign.status === 404 || foreign.status === 401);
});

test("identify and unlock need a session", async () => {
  const { Browser } = setup();
  const b = new Browser();
  for (const p of ["/api/auth/identify/options", "/api/auth/unlock/options", "/api/auth/add/options"]) {
    assert.equal((await b.request(p, { method: "POST", json: {} })).status, 401, p);
  }
  assert.equal((await b.request("/api/auth/me")).status, 401);
});

test("repeated failed logins from one address are rate limited", async () => {
  const { Browser } = setup();
  const b = new Browser();
  for (let i = 0; i < store.MAX_FAILURES_PER_IP; i++) {
    assert.equal((await b.ceremony("login", {}, new SoftAuthenticator())).status, 401);
  }
  const blocked = await b.request("/api/auth/login/options", { method: "POST", json: {} });
  assert.equal(blocked.status, 429);
  assert.ok((await blocked.json()).error);
});

test("API responses are not cacheable", async () => {
  const { Browser } = setup();
  const res = await new Browser().request("/api/auth/me");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("a database failure is a JSON 500 with no details", async () => {
  const { app, env } = setup();
  const broken = { ...env, DB: { prepare: () => { throw new Error("no such table: auth_users"); }, batch: async () => { throw new Error("no such table"); } } };
  const res = await app.request("https://junk.tomhummel.com/api/auth/signup/options", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "tom", acknowledged: true }),
  }, broken);
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.ok(body.error);
  assert.ok(!JSON.stringify(body).includes("auth_users"));
});
