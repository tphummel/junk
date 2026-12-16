// Server-rendered account pages (ADR 0008), mounted at /account/ (with the trailing slash).
//   GET  /               passkeys: list, add, identify, unlock
//   GET  /login, /signup passkey sign-in and account creation
//   POST /login/backup   sign in with username + backup code (one hour recovery session)
//   POST /logout
//   GET  /sessions       browse sessions; POST /sessions/:id/revoke, /sessions/revoke-all
//   GET  /backup-codes   status; POST /backup-codes/regenerate shows the new codes once
//   GET  /events         newest 100 login, logout and account events
//   GET  /data           export and delete (ADR 0007); GET /data/export downloads JSON, POST /data/delete deletes the account
import { Hono } from "hono";
import * as store from "./auth-lib/store.ts";
import { generateCodes, hashCode } from "./auth-lib/codes.ts";
import { collectUserData, deleteUserData } from "./auth-lib/user-data.ts";
import { errorText, esc, h, notice, raw, renderPage, when, whenText } from "./auth-lib/html.ts";
import {
  clearSessionCookie,
  loadAuth,
  requestMeta,
  sameOriginWrites,
  schemaReady,
  SESSION_IDLE_MS,
  startSession,
  type Auth,
  type Ctx,
  type Env,
} from "./auth-lib/session.ts";
import { cleanNickname, loginPath, safeNext } from "./auth-lib/util.ts";
import { providerName } from "./auth-lib/webauthn.ts";

const app = new Hono<Env>();

app.use("*", sameOriginWrites);
app.use("*", schemaReady);
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.onError((err, c) => {
  console.error("account error", err instanceof Error ? err.message : err);
  return c.html(
    renderPage({ title: "Error", body: h`<h1>Something went wrong</h1><p>The server hit an error. Try again, and check the Worker logs if it keeps happening.</p><p><a href="/account/">Back to your account</a></p>` }),
    500,
  );
});

type Page = Parameters<typeof renderPage>[0];

function page(c: Ctx, o: Page, status: 200 | 400 | 401 | 403 | 404 | 429 = 200) {
  return c.html(renderPage(o), status);
}

function flash(c: Ctx) {
  return { notice: notice(c.req.query("n")), error: errorText(c.req.query("e")) };
}

async function event(c: Ctx, userId: string | null, kind: string, detail = "", now = Date.now()) {
  await store.addEvent(c.env.DB, { userId, kind, detail, ...requestMeta(c), now });
}

/** Signed-in pages: send visitors to the login page. */
async function needAuth(c: Ctx): Promise<Auth | Response> {
  const auth = await loadAuth(c);
  return auth ?? c.redirect("/account/login", 303);
}

const isResponse = (v: Auth | Response): v is Response => v instanceof Response;

// ---- visitors ----

function loginBody(error?: string, next: string | null = null) {
  return h`<h1>Sign in</h1>
    ${error ? h`<p class="error" role="alert">${error}</p>` : ""}
    <form data-passkey="login" class="card"${next ? raw(` data-next="${esc(next)}"`) : ""}>
      <p>Use a passkey saved on this device, in your password manager, or on a security key.</p>
      <button type="submit">Sign in with a passkey</button>
      <p data-error class="error" role="alert"></p>
    </form>
    <p>No account? <a href="${next ? `/account/signup?next=${encodeURIComponent(next)}` : "/account/signup"}">Create one</a>.</p>
    <details class="card">
      <summary>Locked out? Use a backup code</summary>
      <form method="post" action="/account/login/backup">
        ${next ? h`<input type="hidden" name="next" value="${next}">` : ""}
        <label for="bu">Username</label>
        <input id="bu" name="username" type="text" autocomplete="username" required maxlength="32">
        <label for="bc">Backup code</label>
        <input id="bc" name="code" type="text" autocomplete="off" required maxlength="40" placeholder="XXXX-XXXX-XXXX-XXXX">
        <p><button type="submit">Sign in with a backup code</button></p>
        <p class="muted">Each code works once. You get a one hour session to add a new passkey.</p>
      </form>
    </details>`;
}

app.get("/login", async (c) => {
  const next = safeNext(c.req.query("next"));
  if (await loadAuth(c)) return c.redirect(next ?? "/account/", 303);
  return page(c, { title: "Sign in", body: loginBody(undefined, next), flash: flash(c) });
});

app.post("/login/backup", async (c) => {
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const username = typeof form.username === "string" ? form.username.trim().slice(0, 32) : "";
  const code = typeof form.code === "string" ? form.code : "";
  const now = Date.now();
  const { ip } = requestMeta(c);
  const user = username ? await store.getUserByUsername(c.env.DB, username) : null;
  const render = (msg: string, status: 401 | 429) => page(c, { title: "Sign in", body: loginBody(msg, safeNext(form.next)) }, status);
  if (await store.tooManyFailures(c.env.DB, user?.id ?? null, ip, now)) {
    return render("Too many failed attempts. Try again in 15 minutes.", 429);
  }
  const hash = await hashCode(code);
  if (!user || !hash || !(await store.consumeBackupCode(c.env.DB, user.id, hash, now))) {
    await event(c, user?.id ?? null, "login_failed", "backup code", now);
    return render("That username and backup code do not match, or the code was already used.", 401);
  }
  await startSession(c, user.id, "backup_code", now);
  await event(c, user.id, "login", "backup code", now);
  return c.redirect("/account/?n=recovery", 303);
});

app.get("/signup", async (c) => {
  const next = safeNext(c.req.query("next"));
  if (await loadAuth(c)) return c.redirect(next ?? "/account/", 303);
  if (c.env.SIGNUP === "closed") {
    return page(c, { title: "Create account", body: h`<h1>Create account</h1><p>Signup is closed.</p>` }, 403);
  }
  return page(c, {
    title: "Create account",
    body: h`<h1>Create account</h1>
      <form data-passkey="signup" class="card"${next ? raw(` data-next="${esc(next)}"`) : ""}>
        <label for="u">Username</label>
        <input id="u" name="username" type="text" required minlength="3" maxlength="32" pattern="[A-Za-z0-9_\\-]{3,32}" autocomplete="username" autocapitalize="none" spellcheck="false">
        <p class="muted">3 to 32 letters, digits, _ or -. It is only a label; you sign in with your passkey.</p>
        <label for="n">Name for this passkey (optional)</label>
        <input id="n" name="nickname" type="text" maxlength="40" placeholder="e.g. Tom's iPhone">
        <label class="check"><input type="checkbox" name="acknowledged" required>
          <span>I understand passkeys are the only way in and there is no email recovery. I will save my backup codes.</span></label>
        <p><button type="submit">Create account with a passkey</button></p>
        <p data-error class="error" role="alert"></p>
      </form>
      <p>Already have one? <a href="${next ? `/account/login?next=${encodeURIComponent(next)}` : "/account/login"}">Sign in</a>.</p>`,
  });
});

app.post("/logout", async (c) => {
  const auth = await loadAuth(c);
  if (auth) {
    await store.revokeSessionByHash(c.env.DB, auth.session.id_hash, "logout", Date.now());
    await event(c, auth.user.id, "logout", `session ${auth.sessionId.slice(0, 8)}`);
  }
  clearSessionCookie(c);
  return c.redirect("/account/login", 303);
});

// ---- passkeys (home) ----

app.get("/", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const passkeys = await store.listPasskeys(c.env.DB, auth.user.id);
  const active = passkeys.filter((p) => p.deactivated_at === null);
  const canDeactivate = active.length > 1 && auth.unlocked;
  const canAdd = active.length < store.MAX_ACTIVE_PASSKEYS && auth.unlocked;
  const lock = auth.unlocked
    ? h`<p class="notice">Sensitive actions are unlocked until ${when(auth.session.unlocked_until)}.</p>`
    : h`<form data-passkey="unlock" class="card">
        <p>Adding, renaming or deactivating a passkey needs a recent passkey tap.</p>
        <button type="submit">Unlock with a passkey</button>
        <p data-error class="error" role="alert"></p>
      </form>`;
  const rows = passkeys.map((p) => {
    const tomb = p.deactivated_at !== null;
    return h`<tr class="${tomb ? "tomb" : ""}">
      <td><span class="nick">${p.nickname}</span><br><span class="muted">${p.device_type === "multiDevice" ? "synced" : p.device_type ? "this device only" : ""}</span></td>
      <td>${tomb ? h`Deactivated<br><span class="muted">${when(p.deactivated_at)}</span>` : "Active"}</td>
      <td>${providerName(p.aaguid)}</td>
      <td>${when(p.created_at)}</td>
      <td>${when(p.last_used_at)}</td>
      <td>${
        tomb
          ? ""
          : h`<form class="row" method="post" action="/account/passkeys/${p.id}/rename">
              <input type="text" name="nickname" maxlength="40" value="${p.nickname}" aria-label="New name for ${p.nickname}" ${auth.unlocked ? "" : raw("disabled")}>
              <button class="secondary" type="submit" ${auth.unlocked ? "" : raw("disabled")}>Rename</button>
            </form>
            <form method="post" action="/account/passkeys/${p.id}/deactivate" onsubmit="return confirm('Deactivate this passkey? This cannot be undone.')">
              <button class="danger" type="submit" ${canDeactivate ? "" : raw("disabled")}>Deactivate</button>
            </form>`
      }</td>
    </tr>`;
  });
  return page(c, {
    title: "Passkeys",
    auth,
    current: "passkeys",
    flash: flash(c),
    body: h`<h1>Passkeys</h1>
      <p>Signed in as <strong>${auth.user.username}</strong> with ${auth.recovery ? "a backup code (recovery session)" : "a passkey"}.</p>
      ${lock}
      <p>You have <strong>${active.length} of ${store.MAX_ACTIVE_PASSKEYS}</strong> active passkeys. Deactivated passkeys stay here as tombstones and can never sign in again.
        ${active.length < 2 ? "Keep a second passkey on another device so losing one does not lock you out." : "Deactivate one to make room for a new one."}</p>
      <div class="table-scroll"><table>
        <thead><tr><th>Name</th><th>Status</th><th>Provider</th><th>Created</th><th>Last used</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>

      <h2>Add a passkey</h2>
      <form data-passkey="add" class="card">
        <label for="add-n">Name (optional)</label>
        <input id="add-n" name="nickname" type="text" maxlength="40" placeholder="e.g. Work laptop" ${canAdd ? "" : raw("disabled")}>
        <p><button type="submit" ${canAdd ? "" : raw("disabled")}>Add passkey</button></p>
        ${!canAdd ? h`<p class="muted">${active.length >= store.MAX_ACTIVE_PASSKEYS ? "Deactivate a passkey first." : "Unlock first."}</p>` : ""}
        <p data-error class="error" role="alert"></p>
      </form>

      <h2>Identify a passkey</h2>
      <p>Not sure which is which? Tap a passkey here and this page tells you which entry it is. It works for active and deactivated passkeys, does not sign you in, and changes nothing.
        Use it before you deactivate one.</p>
      <form data-passkey="identify" data-result="identify-result" class="card">
        <button type="submit">Identify a passkey</button>
        <p data-error class="error" role="alert"></p>
        <div id="identify-result" aria-live="polite"></div>
      </form>`,
  });
});

function requireUnlocked(c: Ctx, auth: Auth, back = "/account/") {
  return auth.unlocked ? null : c.redirect(`${back}?e=locked`, 303);
}

app.post("/passkeys/:id/rename", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const locked = requireUnlocked(c, auth);
  if (locked) return locked;
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const nickname = cleanNickname(form.nickname, "");
  if (!nickname) return c.redirect("/account/?e=nickname", 303);
  const id = c.req.param("id");
  if (!(await store.renamePasskey(c.env.DB, auth.user.id, id, nickname))) return c.redirect("/account/?e=missing", 303);
  await event(c, auth.user.id, "passkey_renamed", `"${nickname}"`);
  return c.redirect("/account/?n=renamed", 303);
});

app.post("/passkeys/:id/deactivate", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const locked = requireUnlocked(c, auth);
  if (locked) return locked;
  const id = c.req.param("id");
  const passkey = await store.getPasskey(c.env.DB, id);
  if (!passkey || passkey.user_id !== auth.user.id || passkey.deactivated_at !== null) return c.redirect("/account/?e=missing", 303);
  if (!(await store.deactivatePasskey(c.env.DB, auth.user.id, id, Date.now()))) return c.redirect("/account/?e=last", 303);
  await event(c, auth.user.id, "passkey_deactivated", `"${passkey.nickname}"`);
  return c.redirect("/account/?n=deactivated", 303);
});

// ---- sessions ----

app.get("/sessions", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const sessions = await store.listActiveSessions(c.env.DB, auth.user.id, Date.now(), SESSION_IDLE_MS);
  const rows = sessions.map((s) => {
    const sid = s.id_hash.slice(0, 16);
    const current = sid === auth.sessionId;
    return h`<tr>
      <td>${when(s.created_at)}${current ? h`<br><strong>this session</strong>` : ""}</td>
      <td>${when(s.last_seen_at)}</td>
      <td>${s.method === "backup_code" ? "Backup code (recovery)" : "Passkey"}</td>
      <td>${s.ip || "unknown"}<br><span class="muted">${s.user_agent || "unknown browser"}</span></td>
      <td>${when(s.expires_at)}</td>
      <td><form method="post" action="/account/sessions/${sid}/revoke"><button class="danger" type="submit">${current ? "Sign out" : "End"}</button></form></td>
    </tr>`;
  });
  return page(c, {
    title: "Sessions",
    auth,
    current: "sessions",
    flash: flash(c),
    body: h`<h1>Sessions</h1>
      <p>Every browser signed in to this account. Ending a session signs that browser out on its next request.</p>
      <div class="table-scroll"><table>
        <thead><tr><th>Started</th><th>Last seen</th><th>Method</th><th>From</th><th>Expires</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <form method="post" action="/account/sessions/revoke-all" onsubmit="return confirm('End every session, including this one?')">
        <button class="danger" type="submit">End all ${sessions.length} sessions (including this one)</button>
      </form>`,
  });
});

app.post("/sessions/revoke-all", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const n = await store.revokeAllSessions(c.env.DB, auth.user.id, "forced_all", Date.now());
  await event(c, auth.user.id, "logout_forced", `all sessions (${n})`);
  clearSessionCookie(c);
  return c.redirect("/account/login", 303);
});

app.post("/sessions/:id/revoke", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const prefix = c.req.param("id");
  const hash = await store.revokeSessionByPrefix(c.env.DB, auth.user.id, prefix, prefix === auth.sessionId ? "logout" : "forced", Date.now());
  if (!hash) return c.redirect("/account/sessions?e=missing", 303);
  const current = prefix === auth.sessionId;
  await event(c, auth.user.id, current ? "logout" : "logout_forced", `session ${prefix.slice(0, 8)}`);
  if (current) {
    clearSessionCookie(c);
    return c.redirect("/account/login", 303);
  }
  return c.redirect("/account/sessions?n=revoked", 303);
});

// ---- backup codes ----

app.get("/backup-codes", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const s = await store.backupCodeStatus(c.env.DB, auth.user.id);
  const low = s.total > 0 && s.unused <= 3;
  return page(c, {
    title: "Backup codes",
    auth,
    current: "backup-codes",
    flash: flash(c),
    body: h`<h1>Backup codes</h1>
      ${safeNext(c.req.query("next")) ? h`<p><a class="button" href="${safeNext(c.req.query("next"))}">Continue to where you were going</a></p>` : ""}
      <p>Backup codes are your way back in if you lose access to your passkeys. There is no email fallback. Each code works once, and signing in with one gives a one hour session to add a new passkey.</p>
      <div class="card">
        <h2 style="margin-top:0">Status</h2>
        ${
          s.total === 0
            ? h`<p><strong>No backup codes yet.</strong> Generate a set and store it somewhere safe and offline.</p>`
            : h`<p><strong>${s.unused} of ${s.total}</strong> codes unused (${s.used} used). Generated ${when(s.generatedAt)}.</p>
                ${low ? h`<p class="error">Only ${s.unused} left. Regenerate soon.</p>` : ""}`
        }
        <p class="muted">The codes are stored only as hashes, so they cannot be shown again. Download them when you generate them.</p>
      </div>
      <form method="post" action="/account/backup-codes/regenerate" ${s.total ? raw(`onsubmit="return confirm('This invalidates every existing backup code. Continue?')"`) : ""}>
        <button type="submit" ${auth.unlocked ? "" : raw("disabled")}>${s.total ? "Regenerate backup codes" : "Generate backup codes"}</button>
        ${auth.unlocked ? "" : h` <span class="muted">Unlock with a passkey on the <a href="/account/">Passkeys</a> page first.</span>`}
      </form>`,
  });
});

app.post("/backup-codes/regenerate", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const locked = requireUnlocked(c, auth, "/account/backup-codes");
  if (locked) return locked;
  const now = Date.now();
  const codes = generateCodes();
  await store.replaceBackupCodes(c.env.DB, auth.user.id, await Promise.all(codes.map((code) => hashCode(code) as Promise<string>)), now);
  await event(c, auth.user.id, "backup_codes_generated", `${codes.length} codes`, now);
  const day = new Date(now).toISOString().slice(0, 10);
  const text = [
    `junk.tomhummel.com backup codes for ${auth.user.username}`,
    `Generated ${whenText(now)}`,
    "",
    ...codes,
    "",
    "Each code works once. Sign in at https://junk.tomhummel.com/account/login, open",
    '"Locked out? Use a backup code", and enter your username and one code.',
    "Older codes no longer work. There is no email recovery: keep this file offline.",
    "",
  ].join("\n");
  return page(c, {
    title: "New backup codes",
    auth,
    current: "backup-codes",
    body: h`<h1>Your new backup codes</h1>
      <p class="error">Save these now. This is the only time they are shown. All earlier codes stopped working.</p>
      <ol class="codes">${codes.map((code) => h`<li>${code}</li>`)}</ol>
      <p class="row">
        <a class="button" download="junk-backup-codes-${day}.txt" href="data:text/plain;charset=utf-8,${encodeURIComponent(text)}">Download .txt</a>
        <a href="/account/backup-codes">Back to backup code status</a>
      </p>`,
  });
});

// ---- events ----

const KIND_LABELS: Record<string, string> = {
  signup: "Account created",
  login: "Login",
  login_failed: "Failed login",
  logout: "Logout",
  logout_forced: "Session ended",
  unlock: "Unlocked",
  passkey_added: "Passkey added",
  passkey_renamed: "Passkey renamed",
  passkey_deactivated: "Passkey deactivated",
  passkey_verify: "Passkey identified",
  data_exported: "Data exported",
  backup_codes_generated: "Backup codes generated",
};

app.get("/events", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const events = await store.listEvents(c.env.DB, auth.user.id, 100);
  const rows = events.map(
    (e) => h`<tr>
      <td>${when(e.created_at)}</td>
      <td><strong>${KIND_LABELS[e.kind] ?? e.kind}</strong></td>
      <td>${e.detail}</td>
      <td>${e.ip || "unknown"}<br><span class="muted">${e.user_agent}</span></td>
    </tr>`,
  );
  return page(c, {
    title: "Events",
    auth,
    current: "events",
    body: h`<h1>Events</h1>
      <p>The newest 100 sign-ins, sign-outs and account changes. Failed logins are listed too.</p>
      <div class="table-scroll"><table>
        <thead><tr><th>When</th><th>Event</th><th>Detail</th><th>From</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`,
  });
});

// ---- your data: export and delete (ADR 0007) ----

app.get("/data", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const unlockNote = auth.unlocked
    ? ""
    : h`<p class="muted">Unlock with a passkey on the <a href="/account/">Passkeys</a> page first.</p>`;
  return page(c, {
    title: "Your data",
    auth,
    current: "data",
    flash: flash(c),
    body: h`<h1>Your data</h1>
      <h2>Export</h2>
      <p>Download everything this site holds for <strong>${auth.user.username}</strong> as one JSON file: your account, passkey list (no keys), recent sign-in events and sessions, and the data of every app that stores things for you.
        Passkeys and backup codes cannot be exported or restored: they are only ever checked, never held in a form you can move.</p>
      <p><a class="button" href="/account/data/export" ${auth.unlocked ? "" : raw('aria-disabled="true" tabindex="-1"')}>Download my data</a></p>
      ${unlockNote}
      <h2>Delete account</h2>
      <div class="warn">
        <p><strong>This cannot be undone.</strong> Your account, passkeys, backup codes, sessions, events and the data of every app are deleted at once. There is no email recovery and no undo, and nobody can restore it for you.
          Your passkeys stay on your devices but stop working here, and your username becomes free for anyone to take.
          Download your data first if you want a copy.</p>
      </div>
      <form method="post" action="/account/data/delete" class="card">
        <label for="confirm">Type your username (<strong>${auth.user.username}</strong>) to confirm</label>
        <input id="confirm" name="confirm" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" required ${auth.unlocked ? "" : raw("disabled")}>
        <p><button class="danger" type="submit" ${auth.unlocked ? "" : raw("disabled")}>Delete my account and all my data</button></p>
      </form>`,
  });
});

app.get("/data/export", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const locked = requireUnlocked(c, auth, "/account/data");
  if (locked) return locked;
  const now = Date.now();
  const [passkeys, codes, events, sessions, apps] = await Promise.all([
    store.listPasskeys(c.env.DB, auth.user.id),
    store.backupCodeStatus(c.env.DB, auth.user.id),
    store.listEvents(c.env.DB, auth.user.id, 10_000),
    store.listActiveSessions(c.env.DB, auth.user.id, now, SESSION_IDLE_MS),
    collectUserData(c.env, auth.user.id),
  ]);
  // Same envelope as ADR 0005: app, schema, exportedAt, settings, then the app's own keys. Times are epoch ms.
  const body = {
    app: "account",
    schema: 1,
    exportedAt: new Date(now).toISOString(),
    settings: {},
    user: { id: auth.user.id, username: auth.user.username, createdAt: auth.user.created_at },
    passkeys: passkeys.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      status: p.deactivated_at === null ? "active" : "deactivated",
      provider: providerName(p.aaguid),
      deviceType: p.device_type,
      backedUp: p.backed_up === 1,
      createdAt: p.created_at,
      lastUsedAt: p.last_used_at,
      deactivatedAt: p.deactivated_at,
    })),
    backupCodes: codes,
    sessions: sessions.map((s) => ({
      method: s.method,
      createdAt: s.created_at,
      lastSeenAt: s.last_seen_at,
      expiresAt: s.expires_at,
      ip: s.ip,
      userAgent: s.user_agent,
    })),
    events: events.map((e) => ({ at: e.created_at, kind: e.kind, detail: e.detail, ip: e.ip, userAgent: e.user_agent })),
    apps,
  };
  await event(c, auth.user.id, "data_exported", `${Object.keys(apps).length} app sections`, now);
  c.header("Content-Type", "application/json; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="account-backup-${new Date(now).toISOString().slice(0, 10)}.json"`);
  return c.body(JSON.stringify(body, null, 2));
});

app.post("/data/delete", async (c) => {
  const auth = await needAuth(c);
  if (isResponse(auth)) return auth;
  const locked = requireUnlocked(c, auth, "/account/data");
  if (locked) return locked;
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const typed = typeof form.confirm === "string" ? form.confirm.trim().toLowerCase() : "";
  if (typed !== auth.user.username.toLowerCase()) return c.redirect("/account/data?e=confirm", 303);
  // Apps first: if any of them fails the account is left intact and the user can try again.
  await deleteUserData(c.env, auth.user.id);
  await store.deleteAccount(c.env.DB, auth.user.id);
  clearSessionCookie(c);
  return c.redirect("/account/login?n=deleted", 303);
});

export default app;
