import assert from "node:assert/strict";
import test from "node:test";
import * as store from "./auth-lib/store.ts";
import { setup, SoftAuthenticator } from "./auth-lib/testing.mjs";

const text = async (res) => await res.text();

/** A signed-in browser with two active passkeys. */
async function twoKeys(opts) {
  const ctx = setup(opts);
  const b = new ctx.Browser();
  await b.signup("tom", "Phone");
  b.second = new SoftAuthenticator();
  assert.equal((await b.ceremony("add", { nickname: "Laptop" }, b.second)).status, 200);
  return { ...ctx, b };
}

const codesIn = (html) => [...html.matchAll(/<li>([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})<\/li>/g)].map((m) => m[1]);

test("visitors are sent to the login page, which warns that there is no email recovery", async () => {
  const { Browser } = setup();
  const b = new Browser();
  const home = await b.request("/account/");
  assert.equal(home.status, 303);
  assert.equal(home.headers.get("location"), "/account/login");
  for (const path of ["/account/sessions", "/account/events", "/account/backup-codes"]) {
    assert.equal((await b.request(path)).status, 303, path);
  }
  const login = await b.request("/account/login");
  assert.equal(login.status, 200);
  assert.equal(login.headers.get("cache-control"), "no-store");
  const html = await text(login);
  assert.match(html, /Passkeys are the primary way into this account/);
  assert.match(html, /no email challenge/);
  assert.match(html, /id="version"/);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /golden-angle seed: #D22DD2 cw/);
  const signup = await text(await b.request("/account/signup"));
  assert.match(signup, /there is no email recovery/);
});

test("sign-in and signup pages remember a same-site page to return to", async () => {
  const { Browser } = setup();
  const b = new Browser();
  const next = "/party-post/abc123?n=created";
  const q = encodeURIComponent(next);
  const login = await text(await b.request(`/account/login?next=${q}`));
  assert.match(login, /<form data-passkey="login" class="card" data-next="\/party-post\/abc123\?n=created">/);
  assert.match(login, /<input type="hidden" name="next" value="\/party-post\/abc123\?n=created">/);
  assert.match(login, new RegExp(`href="/account/signup\\?next=${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  const signup = await text(await b.request(`/account/signup?next=${q}`));
  assert.match(signup, /<form data-passkey="signup" class="card" data-next="\/party-post\/abc123\?n=created">/);
  assert.match(signup, new RegExp(`href="/account/login\\?next=`));
  assert.ok(!/data-next/.test(await text(await b.request("/account/login"))), "no next, no data-next");
});

test("a next that is not a plain same-site path is ignored", async () => {
  const { Browser } = setup();
  const b = new Browser();
  for (const bad of ["//evil.example/x", "https://evil.example/", "/\\evil.example", "javascript:alert(1)", "party-post/", "/ok\nSet-Cookie: x=1", "/" + "a".repeat(300)]) {
    const html = await text(await b.request(`/account/login?next=${encodeURIComponent(bad)}`));
    assert.ok(!/data-next|name="next"/.test(html), JSON.stringify(bad));
    assert.ok(!html.includes("evil.example"), JSON.stringify(bad));
  }
  await b.signup("tom");
  for (const bad of ["//evil.example/x", "https://evil.example/", "/\\evil.example"]) {
    const res = await b.request(`/account/login?next=${encodeURIComponent(bad)}`);
    assert.equal(res.headers.get("location"), "/account/", JSON.stringify(bad));
  }
});

test("a signed-in visitor on the sign-in or signup page goes straight to next", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const q = encodeURIComponent("/party-post/?n=deleted");
  assert.equal((await b.request(`/account/login?next=${q}`)).headers.get("location"), "/party-post/?n=deleted");
  assert.equal((await b.request(`/account/signup?next=${q}`)).headers.get("location"), "/party-post/?n=deleted");
  assert.equal((await b.request("/account/login")).headers.get("location"), "/account/");
});

test("after signup the backup codes page offers a way back to where the visitor was going", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const withNext = await text(await b.request(`/account/backup-codes?n=welcome&next=${encodeURIComponent("/party-post/new")}`));
  assert.match(withNext, /<a class="button" href="\/party-post\/new">Continue to where you were going<\/a>/);
  const without = await text(await b.request("/account/backup-codes?n=welcome&next=%2F%2Fevil.example"));
  assert.ok(!/Continue to where/.test(without));
});

test("a failed backup-code sign-in keeps the page to return to", async () => {
  const { Browser } = setup();
  const b = new Browser();
  const res = await b.request("/account/login/backup", { method: "POST", form: { username: "nobody", code: "AAAA-BBBB-CCCC-DDDD", next: "/party-post/" } });
  assert.equal(res.status, 401);
  assert.match(await text(res), /<input type="hidden" name="next" value="\/party-post\/">/);
});

test("signup page is closed when signup is closed", async () => {
  const { Browser } = setup({ signup: "closed" });
  assert.equal((await new Browser().request("/account/signup")).status, 403);
});

test("the passkey list shows each key, escapes names, and offers add and identify", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom", `<script>alert(1)</script>`);
  const html = await text(await b.request("/account/"));
  assert.ok(!html.includes("<script>alert(1)</script>"), "nickname must be escaped");
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /1 of 2<\/strong> active passkeys/);
  assert.match(html, /data-passkey="identify"/);
  assert.match(html, /data-passkey="add"/);
  assert.match(html, /Sign out \(tom\)/);
  assert.match(html, /iCloud Keychain/);
});

test("deactivating needs an unlock, leaves a tombstone, and the tombstone cannot sign in", async () => {
  const { b, Browser } = await twoKeys();
  const phone = b.authenticator;
  const laptop = b.second;

  const list = await text(await b.request("/account/"));
  const id = new RegExp(`/account/passkeys/(${phone.id})/deactivate`).exec(list)[1];

  b.lock();
  const refused = await b.request(`/account/passkeys/${id}/deactivate`, { method: "POST" });
  assert.equal(refused.status, 303);
  assert.equal(refused.headers.get("location"), "/account/?e=locked");

  assert.equal((await b.ceremony("unlock", {}, laptop)).status, 200);
  const done = await b.request(`/account/passkeys/${id}/deactivate`, { method: "POST" });
  assert.equal(done.headers.get("location"), "/account/?n=deactivated");

  const html = await text(await b.request("/account/"));
  assert.match(html, /class="tomb"/);
  assert.match(html, /Deactivated/);
  assert.match(html, /1 of 2<\/strong> active passkeys/);

  const other = new Browser();
  const login = await other.ceremony("login", {}, phone);
  assert.equal(login.status, 401);
  assert.match((await login.json()).error, /deactivated/);
  assert.equal((await other.ceremony("login", {}, laptop)).status, 200);

  // The tombstone leaves room for a new passkey.
  assert.equal((await b.ceremony("add", { nickname: "Replacement" }, new SoftAuthenticator())).status, 200);
});

test("the last active passkey cannot be deactivated", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const html = await text(await b.request("/account/"));
  const id = /\/account\/passkeys\/([\w-]+)\/deactivate/.exec(html)[1];
  const res = await b.request(`/account/passkeys/${id}/deactivate`, { method: "POST" });
  assert.equal(res.headers.get("location"), "/account/?e=last");
});

test("a passkey on another account cannot be renamed or deactivated", async () => {
  const { Browser } = setup();
  const a = new Browser();
  await a.signup("ann");
  const id = a.authenticator.id;
  const b = new Browser();
  await b.signup("bob");
  assert.equal((await b.request(`/account/passkeys/${id}/deactivate`, { method: "POST" })).headers.get("location"), "/account/?e=missing");
  assert.equal((await b.request(`/account/passkeys/${id}/rename`, { method: "POST", form: { nickname: "mine now" } })).headers.get("location"), "/account/?e=missing");
});

test("renaming needs an unlock and a name", async () => {
  const { sql, Browser } = setup();
  const b = new Browser();
  await b.signup("tom", "Old");
  const id = b.authenticator.id;
  const rename = (nickname) => b.request(`/account/passkeys/${id}/rename`, { method: "POST", form: { nickname } });
  assert.equal((await rename("  ")).headers.get("location"), "/account/?e=nickname");
  assert.equal((await rename("New")).headers.get("location"), "/account/?n=renamed");
  assert.equal(sql.prepare("SELECT nickname FROM auth_passkeys").get().nickname, "New");
  b.lock();
  assert.equal((await rename("Again")).headers.get("location"), "/account/?e=locked");
});

test("sessions can be browsed and ended one at a time or all at once", async () => {
  const { sql, Browser, b } = await twoKeys();
  const second = new Browser();
  assert.equal((await second.ceremony("login", {}, b.second)).status, 200);

  const html = await text(await b.request("/account/sessions"));
  assert.match(html, /this session/);
  assert.equal([...html.matchAll(/\/revoke"/g)].length, 2, "an End or Sign out form per session");
  assert.match(html, /\/account\/sessions\/revoke-all/);
  assert.match(html, /End all 2 sessions/);

  const otherId = [...html.matchAll(/\/account\/sessions\/([0-9a-f]{16})\/revoke/g)].map((m) => m[1])
    .find((id) => !html.includes(`sessions/${id}/revoke"><button class="danger" type="submit">Sign out`));
  assert.ok(otherId);
  const end = await b.request(`/account/sessions/${otherId}/revoke`, { method: "POST" });
  assert.equal(end.headers.get("location"), "/account/sessions?n=revoked");
  assert.equal((await second.request("/account/")).status, 303, "the other browser is signed out on its next request");
  assert.equal((await b.request("/account/")).status, 200);

  const third = new Browser();
  await third.ceremony("login", {}, b.second);
  const all = await b.request("/account/sessions/revoke-all", { method: "POST" });
  assert.equal(all.headers.get("location"), "/account/login");
  assert.equal((await b.request("/account/")).status, 303);
  assert.equal((await third.request("/account/")).status, 303);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE revoked_at IS NULL").get().n, 0);
  const kinds = sql.prepare("SELECT kind FROM auth_events WHERE kind LIKE 'logout%'").all().map((r) => r.kind);
  assert.ok(kinds.includes("logout_forced"));
});

test("a session cannot end another user's session", async () => {
  const { sql, Browser } = setup();
  const a = new Browser();
  await a.signup("ann");
  const b = new Browser();
  await b.signup("bob");
  const prefix = sql.prepare("SELECT substr(id_hash, 1, 16) AS p FROM auth_sessions WHERE user_id = (SELECT id FROM auth_users WHERE username = 'ann')").get().p;
  const res = await b.request(`/account/sessions/${prefix}/revoke`, { method: "POST" });
  assert.equal(res.headers.get("location"), "/account/sessions?e=missing");
  assert.equal((await a.request("/account/")).status, 200);
});

test("expired and idle sessions stop working", async () => {
  const { sql, Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  sql.exec("UPDATE auth_sessions SET last_seen_at = last_seen_at - 8 * 86400000");
  assert.equal((await b.request("/account/")).status, 303);
  const c = new Browser();
  await c.signup("sam");
  sql.exec("UPDATE auth_sessions SET expires_at = 1 WHERE user_id = (SELECT id FROM auth_users WHERE username = 'sam')");
  assert.equal((await c.request("/account/")).status, 303);
});

test("logout ends the session and clears the cookie", async () => {
  const { sql, Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const res = await b.request("/account/logout", { method: "POST" });
  assert.equal(res.headers.get("location"), "/account/login");
  assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await b.request("/account/")).status, 303);
  assert.equal(sql.prepare("SELECT revoked_reason FROM auth_sessions").get().revoked_reason, "logout");
});

test("posts from another origin are refused", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const res = await b.request("/account/logout", { method: "POST", headers: { origin: "https://evil.example" } });
  assert.equal(res.status, 403);
  assert.equal((await b.request("/account/")).status, 200);
});

test("backup codes: status, generate once, download, regenerate", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  let html = await text(await b.request("/account/backup-codes"));
  assert.match(html, /No backup codes yet/);

  const gen = await b.request("/account/backup-codes/regenerate", { method: "POST" });
  assert.equal(gen.status, 200);
  assert.equal(gen.headers.get("cache-control"), "no-store");
  const first = await text(gen);
  const codes = codesIn(first);
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.match(first, /only time they are shown/);
  const link = /download="(junk-backup-codes-\d{4}-\d{2}-\d{2}\.txt)" href="data:text\/plain;charset=utf-8,([^"]+)"/.exec(first);
  assert.ok(link, "download link");
  const file = decodeURIComponent(link[2]);
  for (const c of codes) assert.ok(file.includes(c));

  html = await text(await b.request("/account/backup-codes"));
  assert.match(html, /10 of 10<\/strong> codes unused \(0 used\)/);
  assert.ok(!codesIn(html).length, "codes are never shown again");

  const regen = codesIn(await text(await b.request("/account/backup-codes/regenerate", { method: "POST" })));
  assert.equal(regen.length, 10);
  assert.ok(regen.every((c) => !codes.includes(c)));
});

test("regenerating backup codes needs an unlock", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  b.lock();
  const res = await b.request("/account/backup-codes/regenerate", { method: "POST" });
  assert.equal(res.headers.get("location"), "/account/backup-codes?e=locked");
});

test("a backup code signs in once, as a short recovery session", async () => {
  const { sql, Browser } = setup();
  const owner = new Browser();
  await owner.signup("tom");
  const [code, other, ...rest] = codesIn(await text(await owner.request("/account/backup-codes/regenerate", { method: "POST" })));
  assert.equal(rest.length, 8);

  const lost = new Browser();
  const login = (b, username, c) => b.request("/account/login/backup", { method: "POST", form: { username, code: c } });
  // Lowercase and unseparated input is accepted.
  const ok = await login(lost, "TOM", code.toLowerCase().replaceAll("-", " "));
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "/account/?n=recovery");
  const me = await (await lost.request("/api/auth/me")).json();
  assert.equal(me.recovery, true);
  assert.equal(me.unlocked, true);
  const row = sql.prepare("SELECT expires_at - created_at AS life FROM auth_sessions WHERE method = 'backup_code'").get();
  assert.equal(row.life, 60 * 60 * 1000);

  const html = await text(await owner.request("/account/backup-codes"));
  assert.match(html, /9 of 10<\/strong> codes unused \(1 used\)/);

  assert.equal((await login(new Browser(), "tom", code)).status, 401, "single use");
  assert.equal((await login(new Browser(), "nobody", other)).status, 401, "unknown user");
  assert.equal((await login(new Browser(), "tom", "nonsense")).status, 401);
  assert.equal((await login(new Browser(), "tom", other)).status, 303, "other codes still work");

  const kinds = sql.prepare("SELECT detail FROM auth_events WHERE kind = 'login' ORDER BY id").all().map((r) => r.detail);
  assert.ok(kinds.includes("backup code"));
});

test("a recovery session can replace a lost passkey without a passkey tap", async () => {
  const { b, Browser } = await twoKeys();
  const [code] = codesIn(await text(await b.request("/account/backup-codes/regenerate", { method: "POST" })));
  const lost = new Browser();
  await lost.request("/account/login/backup", { method: "POST", form: { username: "tom", code } });
  const html = await text(await lost.request("/account/"));
  assert.match(html, /a backup code \(recovery session\)/);
  const id = new RegExp(`/account/passkeys/(${b.authenticator.id})/deactivate`).exec(html)[1];
  const res = await lost.request(`/account/passkeys/${id}/deactivate`, { method: "POST" });
  assert.equal(res.headers.get("location"), "/account/?n=deactivated");
  assert.equal((await lost.ceremony("add", { nickname: "Replacement" }, new SoftAuthenticator())).status, 200);
});

test("backup code logins are rate limited", async () => {
  const { Browser } = setup();
  const owner = new Browser();
  await owner.signup("tom");
  const [code] = codesIn(await text(await owner.request("/account/backup-codes/regenerate", { method: "POST" })));
  const guess = (b, c = "AAAA-AAAA-AAAA-AAAA") => b.request("/account/login/backup", { method: "POST", form: { username: "tom", code: c } });
  const b = new Browser();
  for (let i = 0; i < store.MAX_FAILURES_PER_USER; i++) assert.equal((await guess(b)).status, 401);
  const blocked = await guess(b, code);
  assert.equal(blocked.status, 429, "even the right code is refused while locked out");
  assert.match(await text(blocked), /Too many failed attempts/);
});

test("the events page lists logins and logouts", async () => {
  const { Browser, b } = await twoKeys();
  const other = new Browser();
  await other.ceremony("login", {}, b.second);
  await other.request("/account/logout", { method: "POST" });
  const html = await text(await b.request("/account/events"));
  for (const label of ["Account created", "Login", "Logout", "Passkey added"]) assert.match(html, new RegExp(label));
  assert.match(html, /203\.0\.113\.7/);
});

test("login page hides nothing from signed-in users: they go to the account", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  assert.equal((await b.request("/account/login")).headers.get("location"), "/account/");
  assert.equal((await b.request("/account/signup")).headers.get("location"), "/account/");
});

test("a database failure renders an error page with no details", async () => {
  const { app, env } = setup();
  const broken = { ...env, DB: { prepare: () => { throw new Error("no such table: auth_sessions"); } } };
  const res = await app.request("https://junk.tomhummel.com/account/", { headers: { cookie: "__Host-junk_session=abc" } }, broken);
  assert.equal(res.status, 500);
  const html = await res.text();
  assert.match(html, /Something went wrong/);
  assert.ok(!html.includes("auth_sessions"));
});
