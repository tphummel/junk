# 0015: Requiring sign-in on api/ routes

- Status: Accepted
- Date: 2026-11-30
- Supersedes in part: [ADR 0004](0004-apis.md) item 5 (every API is public with no authentication), for APIs that opt in

## Context

[ADR 0013](0013-passkey-authentication.md) gave the site passkey accounts and says other routes can require a login. [ADR 0004](0004-apis.md) item 5 still says every API is public and that anything protected needs its own ADR. This ADR covers **authentication only**, for `api/` routes: how an API learns who is calling, and what it can rely on. What an authenticated account is allowed to do is **authorization**, which belongs to each downstream API and is not decided here. Static pages in `web/` are also not covered and need a later ADR.

## Decision

1. **Public stays the default.** An API requires sign-in only when its sub-app says so.
2. **One line.** The first line of the sub-app is `app.use("*", requireUser)`, with `requireUser` from [`api/auth-lib/session.ts`](../api/auth-lib/session.ts), and the app is typed `new Hono<Env>()` (`Env` from the same module). Cover the whole sub-app, not single routes, so a route added later is not left open.
3. **What it guarantees.** The request carries a valid, unexpired, unrevoked session cookie. Otherwise the answer is `401 {"error": ...}`. APIs never redirect to the login page (ADR 0004 item 3). Ending a session, or its expiry, takes effect on the next request.
4. **What a handler can rely on.** `c.get("auth")` holds:
   - `user.id`: the account's random UUID. It is the stable key; store and compare this.
   - `user.username`: a unique label. Show it, do not key data or permissions by it.
   - `recovery`: true when the session came from a backup code (it lasts one hour).
   - `session` and `unlocked`: session details for APIs that need them. Most do not.
5. **Authentication is not authorization.** Signed in means "has an account". Signup is open (`SIGNUP=closed` stops new accounts, but that is a separate choice), so a signed-in caller can be anyone. An API that must restrict who can use it decides that itself, keyed by `user.id` (never username, which a stranger could register first), and records that decision where it applies. Nothing here supplies an allowlist, roles or scopes.
6. **Never cached.** Responses are `Cache-Control: private, no-store`, set again after the handler runs so a handler cannot make one public. The `Cache-Control: public` convention in ADR 0004 item 4 does not apply to them.
7. **No CORS.** The cookie is `SameSite=Lax` and host-only; other origins' browsers should not call these APIs, so they do not use `hono/cors`.
8. **Writes refuse other sites.** A write with `Sec-Fetch-Site: cross-site`, or an `Origin` that is not the request's, gets `403` before anything else runs. Pages on the same origin can still call it, so this protects against other sites only.
9. **Previews have their own accounts.** `junk-preview` is a different database ([ADR 0012](0012-d1-storage.md)), so an account, and its `user.id`, exists on production or on previews, not both.
10. **Tests.** Each API that uses `requireUser` has tests for: signed out (401) and signed in (200, with the expected `user.id`), plus a cross-site write (403) if it writes. [`api/require-user.test.mjs`](../api/require-user.test.mjs) covers the guard itself.
11. **Say so in the file.** The comment at the top of the API file says it requires sign-in.

## Consequences

- Making an API require sign-in is one line and three tests.
- Until an API adds its own authorization, any account holder can use it. With open signup that is anyone who bothers to register. APIs that write or expose private data must not ship on authentication alone.
- Cookie-only auth means scripts, cron jobs and other servers cannot call these APIs; there are no API keys or bearer tokens.
- A forgotten `app.use("*", requireUser)` leaves an API public, and nothing in CI checks that an API meant to require sign-in does. The tests in item 10 are the safeguard.
- The guard runs one session lookup per request (a D1 read, plus a write at most every five minutes to record last seen).

## Alternatives considered

- **Put an allowlist or roles in the guard.** Convenient, but it is authorization, which differs per API and is better decided where the data is.
- **API keys or bearer tokens.** Would let scripts call APIs, but adds secret storage, rotation and a second login path. Out of scope.
- **Redirect signed-out API calls to the login page.** Breaks JSON clients and ADR 0004 item 3.
- **Per-route guards.** More flexible, easier to forget on one route.
