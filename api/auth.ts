// Passkey ceremonies as JSON (ADR 0008), mounted at /api/auth.
//   POST signup/options|verify   create an account and its first passkey
//   POST login/options|verify    sign in with a discoverable passkey
//   POST add/options|verify      add a passkey (signed in, unlocked, max 2 active)
//   POST unlock/options|verify   confirm with an active passkey to allow sensitive actions for 10 minutes
//   POST identify/options|verify find out which stored passkey a tap belongs to (no session, no counter change)
//   GET  me                      who is signed in
import { Hono } from "hono";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import * as store from "./auth-lib/store.ts";
import { loadAuth, requestMeta, sameOriginWrites, schemaReady, startSession, UNLOCK_MS, type Ctx, type Env } from "./auth-lib/session.ts";
import { cleanNickname, USERNAME_RE } from "./auth-lib/util.ts";
import * as wa from "./auth-lib/webauthn.ts";

const app = new Hono<Env>();

app.use("*", sameOriginWrites);
app.use("*", schemaReady);
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

// Unexpected failures (a database error, say) are logged for the Worker's observability and shown as JSON, never a stack trace.
app.onError((err, c) => {
  console.error("auth error", err instanceof Error ? err.message : err);
  return c.json({ error: "something went wrong on the server; try again, and check the Worker logs if it keeps happening" }, 500);
});

const fail = (c: Ctx, status: 400 | 401 | 403 | 404 | 409 | 429, error: string) => c.json({ error }, status);

async function readJson(c: Ctx): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function event(c: Ctx, userId: string | null, kind: string, detail = "", now = Date.now()) {
  await store.addEvent(c.env.DB, { userId, kind, detail, ...requestMeta(c), now });
}

/** Common first step of every verify call: parse the body, check the origin, and use up the challenge. */
async function openVerify(c: Ctx, kind: string, now: number) {
  const origin = wa.expectedOrigin(c.env, new URL(c.req.url));
  if (!origin) return { error: fail(c, 400, `passkeys only work on ${c.env.RP_ID}`) };
  const body = await readJson(c);
  const challengeId = typeof body?.challengeId === "string" ? body.challengeId : "";
  const response = body?.response as Record<string, unknown> | undefined;
  if (!body || !challengeId || !response || typeof response.id !== "string") {
    return { error: fail(c, 400, "send { challengeId, response } from the passkey ceremony") };
  }
  const ch = await store.consumeChallenge(c.env.DB, challengeId, now);
  if (!ch || ch.kind !== kind) return { error: fail(c, 400, "this passkey request expired; start again") };
  return { origin, response, challenge: ch, data: JSON.parse(ch.data) as Record<string, unknown> };
}

function originOrError(c: Ctx) {
  return wa.expectedOrigin(c.env, new URL(c.req.url));
}

// ---- who am I ----

app.get("/me", async (c) => {
  const auth = await loadAuth(c);
  if (!auth) return fail(c, 401, "not signed in");
  return c.json({ user: { id: auth.user.id, username: auth.user.username }, unlocked: auth.unlocked, recovery: auth.recovery });
});

// ---- signup ----

app.post("/signup/options", async (c) => {
  if (c.env.SIGNUP === "closed") return fail(c, 403, "signup is closed");
  if (!originOrError(c)) return fail(c, 400, `passkeys only work on ${c.env.RP_ID}`);
  const body = await readJson(c);
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  if (!USERNAME_RE.test(username)) return fail(c, 400, "username must be 3-32 characters: letters, digits, _ or -");
  if (body?.acknowledged !== true) {
    return fail(c, 400, "confirm that you understand passkeys are the only way in and there is no email recovery");
  }
  if (await store.getUserByUsername(c.env.DB, username)) return fail(c, 409, "that username is taken");
  const now = Date.now();
  const userId = crypto.randomUUID();
  const nickname = cleanNickname(body?.nickname, "Passkey 1");
  return c.json(await wa.registrationOptions(c.env, "signup", { userId, username, existing: [], data: { userId, username, nickname } }, now));
});

app.post("/signup/verify", async (c) => {
  if (c.env.SIGNUP === "closed") return fail(c, 403, "signup is closed");
  const now = Date.now();
  const v = await openVerify(c, "signup", now);
  if (v.error) return v.error;
  const { userId, username, nickname } = v.data as { userId: string; username: string; nickname: string };
  const info = await wa.verifyNewPasskey(c.env, v.origin, v.response as unknown as RegistrationResponseJSON, v.challenge.challenge).catch(() => null);
  if (!info) return fail(c, 400, "the passkey could not be verified");
  try {
    await c.env.DB.batch([
      store.insertUserStmt(c.env.DB, { id: userId, username, created_at: now }),
      store.insertPasskeyStmt(c.env.DB, {
        id: info.id,
        user_id: userId,
        public_key: info.publicKey,
        counter: info.counter,
        transports: info.transports,
        aaguid: info.aaguid,
        device_type: info.deviceType,
        backed_up: info.backedUp,
        nickname,
        created_at: now,
        last_used_at: now,
        deactivated_at: null,
      }),
    ]);
  } catch {
    return fail(c, 409, "that username or passkey is already registered");
  }
  await event(c, userId, "signup", `passkey "${nickname}"`, now);
  await startSession(c, userId, "passkey", now);
  await event(c, userId, "login", "passkey (signup)", now);
  return c.json({ ok: true, redirect: "/account/backup-codes?n=welcome" });
});

// ---- login ----

app.post("/login/options", async (c) => {
  if (!originOrError(c)) return fail(c, 400, `passkeys only work on ${c.env.RP_ID}`);
  const { ip } = requestMeta(c);
  if (await store.tooManyFailures(c.env.DB, null, ip, Date.now())) return fail(c, 429, "too many failed attempts; try again in 15 minutes");
  return c.json(await wa.authenticationOptions(c.env, "login", null, null, Date.now()));
});

app.post("/login/verify", async (c) => {
  const now = Date.now();
  const { ip } = requestMeta(c);
  if (await store.tooManyFailures(c.env.DB, null, ip, now)) return fail(c, 429, "too many failed attempts; try again in 15 minutes");
  const v = await openVerify(c, "login", now);
  if (v.error) return v.error;
  const passkey = await store.getPasskey(c.env.DB, v.response.id as string);
  if (!passkey || passkey.deactivated_at !== null) {
    await event(c, passkey?.user_id ?? null, "login_failed", passkey ? `deactivated passkey "${passkey.nickname}"` : "unknown passkey", now);
    return fail(c, 401, passkey ? "that passkey was deactivated" : "that passkey is not registered here");
  }
  const counter = await wa.verifyAssertion(c.env, v.origin, v.response as unknown as AuthenticationResponseJSON, v.challenge.challenge, passkey);
  if (counter === null) {
    await event(c, passkey.user_id, "login_failed", `passkey "${passkey.nickname}" did not verify`, now);
    return fail(c, 401, "the passkey could not be verified");
  }
  await store.touchPasskey(c.env.DB, passkey.id, counter, now);
  await startSession(c, passkey.user_id, "passkey", now);
  await event(c, passkey.user_id, "login", `passkey "${passkey.nickname}"`, now);
  return c.json({ ok: true, redirect: "/account/" });
});

// ---- the rest need a session ----

app.use("/add/*", requireAuth());
app.use("/unlock/*", requireAuth());
app.use("/identify/*", requireAuth());

function requireAuth() {
  return async (c: Ctx, next: () => Promise<void>) => {
    if (!(await loadAuth(c))) return fail(c, 401, "sign in at /account/login");
    await next();
  };
}

app.post("/add/options", async (c) => {
  const auth = (await loadAuth(c))!;
  if (!originOrError(c)) return fail(c, 400, `passkeys only work on ${c.env.RP_ID}`);
  if (!auth.unlocked) return fail(c, 403, "confirm with a passkey first (Unlock)");
  const existing = await store.listPasskeys(c.env.DB, auth.user.id);
  if (existing.filter((p) => p.deactivated_at === null).length >= store.MAX_ACTIVE_PASSKEYS) {
    return fail(c, 409, `you already have ${store.MAX_ACTIVE_PASSKEYS} active passkeys; deactivate one first`);
  }
  const body = await readJson(c);
  const nickname = cleanNickname(body?.nickname, `Passkey ${existing.length + 1}`);
  return c.json(
    await wa.registrationOptions(c.env, "add", { userId: auth.user.id, username: auth.user.username, existing, data: { nickname } }, Date.now()),
  );
});

app.post("/add/verify", async (c) => {
  const auth = (await loadAuth(c))!;
  const now = Date.now();
  if (!auth.unlocked) return fail(c, 403, "confirm with a passkey first (Unlock)");
  const v = await openVerify(c, "add", now);
  if (v.error) return v.error;
  if (v.challenge.user_id !== auth.user.id) return fail(c, 403, "that request belongs to another account");
  const info = await wa.verifyNewPasskey(c.env, v.origin, v.response as unknown as RegistrationResponseJSON, v.challenge.challenge).catch(() => null);
  if (!info) return fail(c, 400, "the passkey could not be verified");
  const nickname = String(v.data.nickname ?? "Passkey");
  let added = false;
  try {
    added = await store.insertPasskey(c.env.DB, {
      id: info.id,
      user_id: auth.user.id,
      public_key: info.publicKey,
      counter: info.counter,
      transports: info.transports,
      aaguid: info.aaguid,
      device_type: info.deviceType,
      backed_up: info.backedUp,
      nickname,
      created_at: now,
      last_used_at: null,
      deactivated_at: null,
    });
  } catch {
    return fail(c, 409, "that passkey is already registered");
  }
  if (!added) return fail(c, 409, `you already have ${store.MAX_ACTIVE_PASSKEYS} active passkeys; deactivate one first`);
  await event(c, auth.user.id, "passkey_added", `"${nickname}"`, now);
  return c.json({ ok: true, redirect: "/account/?n=added" });
});

app.post("/unlock/options", async (c) => {
  const auth = (await loadAuth(c))!;
  if (!originOrError(c)) return fail(c, 400, `passkeys only work on ${c.env.RP_ID}`);
  const active = (await store.listPasskeys(c.env.DB, auth.user.id)).filter((p) => p.deactivated_at === null);
  return c.json(await wa.authenticationOptions(c.env, "unlock", auth.user.id, active, Date.now()));
});

app.post("/unlock/verify", async (c) => {
  const auth = (await loadAuth(c))!;
  const now = Date.now();
  const v = await openVerify(c, "unlock", now);
  if (v.error) return v.error;
  const passkey = await store.getPasskey(c.env.DB, v.response.id as string);
  if (v.challenge.user_id !== auth.user.id || !passkey || passkey.user_id !== auth.user.id || passkey.deactivated_at !== null) {
    return fail(c, 401, "use one of your active passkeys");
  }
  const counter = await wa.verifyAssertion(c.env, v.origin, v.response as unknown as AuthenticationResponseJSON, v.challenge.challenge, passkey);
  if (counter === null) {
    await event(c, auth.user.id, "login_failed", `unlock with "${passkey.nickname}" did not verify`, now);
    return fail(c, 401, "the passkey could not be verified");
  }
  await store.touchPasskey(c.env.DB, passkey.id, counter, now);
  await store.unlockSession(c.env.DB, auth.session.id_hash, now + UNLOCK_MS);
  await event(c, auth.user.id, "unlock", `passkey "${passkey.nickname}"`, now);
  return c.json({ ok: true, redirect: "/account/?n=unlocked" });
});

// ---- identify: which passkey is this? ----

app.post("/identify/options", async (c) => {
  const auth = (await loadAuth(c))!;
  if (!originOrError(c)) return fail(c, 400, `passkeys only work on ${c.env.RP_ID}`);
  const all = await store.listPasskeys(c.env.DB, auth.user.id);
  return c.json(await wa.authenticationOptions(c.env, "identify", auth.user.id, all, Date.now()));
});

app.post("/identify/verify", async (c) => {
  const auth = (await loadAuth(c))!;
  const now = Date.now();
  const v = await openVerify(c, "identify", now);
  if (v.error) return v.error;
  const passkey = await store.getPasskey(c.env.DB, v.response.id as string);
  if (v.challenge.user_id !== auth.user.id || !passkey || passkey.user_id !== auth.user.id) {
    return fail(c, 404, "that passkey is not on this account");
  }
  const counter = await wa.verifyAssertion(c.env, v.origin, v.response as unknown as AuthenticationResponseJSON, v.challenge.challenge, passkey);
  if (counter === null) return fail(c, 401, "the passkey could not be verified");
  const status = passkey.deactivated_at === null ? "active" : "deactivated";
  await event(c, auth.user.id, "passkey_verify", `"${passkey.nickname}" (${status})`, now);
  return c.json({
    ok: true,
    passkey: {
      id: passkey.id.slice(0, 12),
      nickname: passkey.nickname,
      status,
      provider: wa.providerName(passkey.aaguid),
      createdAt: passkey.created_at,
      lastUsedAt: passkey.last_used_at,
      deactivatedAt: passkey.deactivated_at,
    },
  });
});

export default app;
