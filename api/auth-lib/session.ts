// Server-side sessions (ADR 0013): the cookie is a random token, the database keeps only its SHA-256.
import type { Context, MiddlewareHandler } from "hono";
import { ensureSchema } from "../db/schema.ts";
import * as store from "./store.ts";
import { DAY, MINUTE, randomToken, sha256Hex, type AuthEnv } from "./util.ts";

export const SESSION_MAX_MS = 30 * DAY;
export const SESSION_IDLE_MS = 7 * DAY;
export const RECOVERY_SESSION_MS = 60 * MINUTE;
export const UNLOCK_MS = 10 * MINUTE;
const TOUCH_EVERY_MS = 5 * MINUTE;

export type Env = { Bindings: AuthEnv; Variables: { auth?: Auth } };
export type Ctx = Context<Env>;

export interface Auth {
  user: store.User;
  session: store.SessionRow;
  /** Short id used in forms: first 16 chars of the stored hash. */
  sessionId: string;
  /** True while sensitive actions are allowed without another passkey tap. */
  unlocked: boolean;
  recovery: boolean;
}

/** First middleware of every auth route: makes sure the tables exist (ADR 0012). */
export const schemaReady: MiddlewareHandler<Env> = async (c, next) => {
  await ensureSchema(c.env.DB);
  await next();
};

export function isSecure(c: Ctx): boolean {
  return new URL(c.req.url).protocol === "https:";
}

export const cookieName = (secure: boolean) => (secure ? "__Host-junk_session" : "junk_session");

export function requestMeta(c: Ctx): { ip: string; userAgent: string } {
  return {
    ip: c.req.header("cf-connecting-ip") ?? "",
    userAgent: (c.req.header("user-agent") ?? "").slice(0, 200),
  };
}

function readCookie(c: Ctx, name: string): string | null {
  const header = c.req.header("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** Creates a session and sets its cookie on the response. */
export async function startSession(c: Ctx, userId: string, method: "passkey" | "backup_code", now: number): Promise<string> {
  const token = randomToken(32);
  const recovery = method === "backup_code";
  const lifetime = recovery ? RECOVERY_SESSION_MS : SESSION_MAX_MS;
  const meta = requestMeta(c);
  const idHash = await sha256Hex(token);
  await store.insertSession(c.env.DB, {
    id_hash: idHash,
    user_id: userId,
    method,
    created_at: now,
    last_seen_at: now,
    expires_at: now + lifetime,
    unlocked_until: recovery ? now + lifetime : now + UNLOCK_MS,
    ip: meta.ip,
    user_agent: meta.userAgent,
    revoked_at: null,
    revoked_reason: null,
  });
  const secure = isSecure(c);
  c.header(
    "Set-Cookie",
    `${cookieName(secure)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(lifetime / 1000)}${secure ? "; Secure" : ""}`,
    { append: true },
  );
  return idHash;
}

export function clearSessionCookie(c: Ctx): void {
  const secure = isSecure(c);
  c.header("Set-Cookie", `${cookieName(secure)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`, { append: true });
}

/** Loads the signed-in user from the cookie, or null. Slides last_seen_at forward at most every 5 minutes. */
export async function loadAuth(c: Ctx, now = Date.now()): Promise<Auth | null> {
  const cached = c.get("auth");
  if (cached) return cached;
  await ensureSchema(c.env.DB);
  const token = readCookie(c, cookieName(isSecure(c)));
  if (!token || token.length > 128) return null;
  const idHash = await sha256Hex(token);
  const session = await store.getSession(c.env.DB, idHash);
  if (!session || session.revoked_at !== null) return null;
  if (session.expires_at <= now || session.last_seen_at <= now - SESSION_IDLE_MS) return null;
  const user = await store.getUserById(c.env.DB, session.user_id);
  if (!user) return null;
  if (now - session.last_seen_at > TOUCH_EVERY_MS) {
    await store.touchSession(c.env.DB, idHash, now);
    session.last_seen_at = now;
  }
  const auth: Auth = {
    user,
    session,
    sessionId: idHash.slice(0, 16),
    unlocked: session.unlocked_until > now,
    recovery: session.method === "backup_code",
  };
  c.set("auth", auth);
  return auth;
}

/** Any signed-in user, no allowlist. Not an authorization check: signup may be open. Use `protect` for APIs. */
export const requireUser: MiddlewareHandler<Env> = async (c, next) => {
  const auth = await loadAuth(c);
  if (!auth) return c.json({ error: "sign in at /account/login" }, 401);
  await next();
};

/** A 403 response if this is a write that a browser sent from another site, else null. */
function crossSiteRefusal(c: Ctx): Response | null {
  const method = c.req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  const site = c.req.header("sec-fetch-site");
  if (site === "cross-site") return c.json({ error: "cross-site request refused" }, 403);
  const origin = c.req.header("origin");
  if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: "cross-origin request refused" }, 403);
  return null;
}

/**
 * Rejects cross-site writes: browsers send Sec-Fetch-Site and Origin on POSTs. Requests with neither
 * (curl, tests) pass, since a browser CSRF always carries one of them.
 */
export const sameOriginWrites: MiddlewareHandler<Env> = async (c, next) => {
  const refused = crossSiteRefusal(c);
  if (refused) return refused;
  await next();
};

/** The ids in ALLOWED_USERS, lowercased. Unset or empty is an empty set: nobody is allowed (fails closed). */
export function allowedUserIds(env: AuthEnv): Set<string> {
  return new Set((env.ALLOWED_USERS ?? "").split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/**
 * Protects an API (ADR 0015): `app.use("*", protect)` as the first line of its sub-app, then read
 * `c.get("auth")` in handlers. 401 JSON when signed out, 403 JSON when signed in but not in
 * ALLOWED_USERS, cross-site writes refused, responses never cacheable. No redirects, no CORS.
 */
export const protect: MiddlewareHandler<Env> = async (c, next) => {
  const refused = crossSiteRefusal(c);
  if (refused) return refused;
  c.header("Cache-Control", "private, no-store");
  const auth = await loadAuth(c);
  if (!auth) return c.json({ error: "sign in at /account/login" }, 401);
  if (!allowedUserIds(c.env).has(auth.user.id.toLowerCase())) {
    return c.json({ error: "this account is not allowed to use this API" }, 403);
  }
  await next();
  c.header("Cache-Control", "private, no-store"); // a handler cannot make a protected response public
};
