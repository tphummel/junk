import assert from "node:assert/strict";
import test from "node:test";
import { collectUserData, registerUserData, USER_DATA } from "./auth-lib/user-data.ts";
import { setup } from "./auth-lib/testing.mjs";

/** A fake app that keeps notes per user, registered the way a real app would be. */
function fakeApp(name = "notes-sample") {
  const rows = new Map(); // userId -> notes
  const calls = { export: [], delete: [] };
  const owner = {
    name,
    export: async (_env, userId) => {
      calls.export.push(userId);
      return { schema: 1, notes: rows.get(userId) ?? [] };
    },
    delete: async (_env, userId) => {
      calls.delete.push(userId);
      rows.delete(userId);
    },
  };
  return { rows, calls, owner };
}

/** Registers the fake for the length of one test. */
async function withApp(fn, app = fakeApp()) {
  const before = [...USER_DATA];
  registerUserData(app.owner);
  try {
    await fn(app);
  } finally {
    USER_DATA.length = 0;
    USER_DATA.push(...before);
  }
}

const idOf = async (b) => (await (await b.request("/api/auth/me")).json()).user.id;

test("the data page explains export and deletion and warns there is no undo", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const html = await (await b.request("/account/data")).text();
  assert.match(html, /Download my data/);
  assert.match(html, /This cannot be undone/);
  assert.match(html, /no email recovery/);
  assert.match(html, /Type your username \(<strong>tom<\/strong>\)/);
  assert.equal((await new Browser().request("/account/data")).status, 303);
  assert.equal((await new Browser().request("/account/data/export")).status, 303);
});

test("export is one JSON download in the ADR 0005 envelope, with the account's own data only", async () => {
  await withApp(async (app) => {
    const { Browser } = setup();
    const tom = new Browser();
    await tom.signup("tom", "Phone");
    const sam = new Browser();
    await sam.signup("sam");
    app.rows.set(await idOf(tom), [{ id: "n1", text: "tom's note" }]);
    app.rows.set(await idOf(sam), [{ id: "n2", text: "sam's note" }]);

    const res = await tom.request("/account/data/export");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("content-disposition"), /^attachment; filename="account-backup-\d{4}-\d{2}-\d{2}\.json"$/);
    const body = JSON.parse(await res.text());
    assert.equal(body.app, "account");
    assert.equal(body.schema, 1);
    assert.match(body.exportedAt, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    assert.deepEqual(body.settings, {});
    assert.equal(body.user.username, "tom");
    assert.equal(body.passkeys.length, 1);
    assert.equal(body.passkeys[0].nickname, "Phone");
    assert.equal(body.passkeys[0].status, "active");
    assert.ok(!("public_key" in body.passkeys[0]) && !("publicKey" in body.passkeys[0]), "no key material");
    assert.deepEqual(Object.keys(body.backupCodes).sort(), ["generatedAt", "total", "unused", "used"]);
    assert.ok(body.events.some((e) => e.kind === "signup"));
    assert.deepEqual(body.apps["notes-sample"], { schema: 1, notes: [{ id: "n1", text: "tom's note" }] });
    const text = JSON.stringify(body);
    assert.ok(!text.includes("sam's note") && !text.includes('"sam"'), "nothing of another user");
    assert.ok(!/id_hash|code_hash/.test(text), "no session or code hashes");
    assert.deepEqual(app.calls.export, [await idOf(tom)]);

    // The export itself is logged.
    const events = await (await tom.request("/account/events")).text();
    assert.match(events, /Data exported/);
  });
});

test("export and delete need an unlock", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  b.lock();
  const exp = await b.request("/account/data/export");
  assert.equal(exp.headers.get("location"), "/account/data?e=locked");
  const del = await b.request("/account/data/delete", { method: "POST", form: { confirm: "tom" } });
  assert.equal(del.headers.get("location"), "/account/data?e=locked");
  assert.equal((await b.request("/account/")).status, 200, "still signed in and nothing deleted");
});

test("deleting needs the username typed exactly, and nothing happens otherwise", async () => {
  await withApp(async (app) => {
    const { sql, Browser } = setup();
    const b = new Browser();
    await b.signup("tom");
    for (const confirm of ["", "tim", "yes"]) {
      const res = await b.request("/account/data/delete", { method: "POST", form: { confirm } });
      assert.equal(res.headers.get("location"), "/account/data?e=confirm");
    }
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_users").get().n, 1);
    assert.deepEqual(app.calls.delete, []);
  });
});

test("delete removes the account, its auth rows and every app's data, and leaves other users alone", async () => {
  await withApp(async (app) => {
    const { sql, Browser } = setup();
    const tom = new Browser();
    await tom.signup("tom");
    const sam = new Browser();
    await sam.signup("sam");
    const tomId = await idOf(tom);
    const samId = await idOf(sam);
    app.rows.set(tomId, [{ id: "n1" }]);
    app.rows.set(samId, [{ id: "n2" }]);
    await tom.request("/account/backup-codes/regenerate", { method: "POST" });
    await sam.request("/account/backup-codes/regenerate", { method: "POST" });

    const res = await tom.request("/account/data/delete", { method: "POST", form: { confirm: " TOM " } });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/account/login?n=deleted");
    assert.match(res.headers.get("set-cookie"), /Max-Age=0/);

    for (const table of ["auth_passkeys", "auth_sessions", "auth_backup_codes", "auth_events"]) {
      assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(tomId).n, 0, table);
      assert.ok(sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(samId).n > 0, `${table} keeps sam's rows`);
    }
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_users WHERE id = ?").get(tomId).n, 0);
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_users WHERE id = ?").get(samId).n, 1);
    assert.deepEqual(app.calls.delete, [tomId]);
    assert.equal(app.rows.has(tomId), false);
    assert.equal(app.rows.has(samId), true);

    assert.equal((await tom.request("/account/")).status, 303, "signed out");
    assert.equal((await sam.request("/account/")).status, 200, "sam is unaffected");
    const login = await (await new Browser().request("/account/login?n=deleted")).text();
    assert.match(login, /Your account and all the data it held were deleted/);
  });
});

test("a deleted account's passkey no longer signs in, and the username can be taken again", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  const old = b.authenticator;
  await b.request("/account/data/delete", { method: "POST", form: { confirm: "tom" } });
  const again = new Browser();
  assert.equal((await again.ceremony("login", {}, old)).status, 401);
  const fresh = new Browser();
  assert.equal((await fresh.signup("tom")).status, 200);
  assert.equal((await (await fresh.request("/api/auth/me")).json()).user.username, "tom");
});

test("if an app cannot delete its data, the account is left intact so it can be retried", async () => {
  const app = fakeApp();
  let failing = true;
  const real = app.owner.delete;
  app.owner.delete = async (env, userId) => {
    if (failing) throw new Error("storage unavailable");
    return real(env, userId);
  };
  await withApp(async () => {
    const { sql, Browser } = setup();
    const b = new Browser();
    await b.signup("tom");
    const res = await b.request("/account/data/delete", { method: "POST", form: { confirm: "tom" } });
    assert.equal(res.status, 500);
    assert.ok(!(await res.text()).includes("storage unavailable"));
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_users").get().n, 1);
    assert.equal((await b.request("/account/")).status, 200, "still signed in");
    failing = false;
    const retry = await b.request("/account/data/delete", { method: "POST", form: { confirm: "tom" } });
    assert.equal(retry.headers.get("location"), "/account/login?n=deleted");
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_users").get().n, 0);
  }, app);
});

test("a failing app export fails the export, not a partial file", async () => {
  const app = fakeApp();
  app.owner.export = async () => {
    throw new Error("boom");
  };
  await withApp(async () => {
    const { Browser } = setup();
    const b = new Browser();
    await b.signup("tom");
    const res = await b.request("/account/data/export");
    assert.equal(res.status, 500);
    assert.ok(!res.headers.get("content-disposition"));
  }, app);
});

test("registering an app: names are kebab-case and re-registering replaces", async () => {
  await withApp(async () => {
    assert.throws(() => registerUserData({ name: "Bad Name", export: async () => ({}), delete: async () => {} }), /kebab-case/);
    const before = USER_DATA.length;
    registerUserData({ name: "notes-sample", export: async () => ({ schema: 2 }), delete: async () => {} });
    assert.equal(USER_DATA.length, before);
    assert.deepEqual(await collectUserData({}, "u"), { "notes-sample": { schema: 2 } });
  });
});

test("with no apps registered the export has an empty apps section", async () => {
  const { Browser } = setup();
  const b = new Browser();
  await b.signup("tom");
  assert.deepEqual(JSON.parse(await (await b.request("/account/data/export")).text()).apps, {});
});

test("a backup-code recovery session can export and delete", async () => {
  const { sql, Browser } = setup();
  const owner = new Browser();
  await owner.signup("tom");
  const html = await (await owner.request("/account/backup-codes/regenerate", { method: "POST" })).text();
  const code = /<li>([0-9A-Z]{4}(?:-[0-9A-Z]{4}){3})<\/li>/.exec(html)[1];
  const lost = new Browser();
  await lost.request("/account/login/backup", { method: "POST", form: { username: "tom", code } });
  assert.equal((await lost.request("/account/data/export")).status, 200);
  const del = await lost.request("/account/data/delete", { method: "POST", form: { confirm: "tom" } });
  assert.equal(del.headers.get("location"), "/account/login?n=deleted");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM auth_users").get().n, 0);
});
