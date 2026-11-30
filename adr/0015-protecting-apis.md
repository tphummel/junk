# 0015: Protecting api/ routes with a signed-in, allowlisted account

- Status: Accepted
- Date: 2026-11-30
- Supersedes in part: [ADR 0004](0004-apis.md) item 5 (every API is public with no authentication), for APIs that opt in

## Context

[ADR 0013](0013-passkey-authentication.md) gave the site passkey accounts, and its item 11 says other routes can require a login. That leaves open who counts as allowed. Signup is open, so "signed in" only proves someone made an account; `requireUser` protects nothing from a stranger who signs up. An allowlist by username is no better: while signup is open, a stranger can register an allowlisted username before the owner does. [ADR 0004](0004-apis.md) item 5 also still says every API is public and anything protected needs its own ADR. This is that ADR, for `api/` routes only. Static pages in `web/` are not covered and need a later ADR.

## Decision

1. **Public stays the default.** An API is protected only when its sub-app says so. Nothing is protected by being unlisted, by name or by obscurity.
2. **One line protects an API.** The first line of the sub-app is `app.use("*", protect)`, with `protect` from [`api/auth-lib/session.ts`](../api/auth-lib/session.ts), and the app is typed `new Hono<Env>()`. Handlers read the account from `c.get("auth")`. Protect the whole sub-app, not single routes, so a route added later is not left open.
3. **Who is allowed: account ids in `ALLOWED_USERS`.** A var of account ids separated by commas or whitespace, compared case-insensitively. The id is the random UUID that `/account/` shows under "Account id", so it cannot be claimed by registering a name. Usernames never grant access. The check runs on every request against the current value, so a change takes effect on the next request.
4. **Fails closed.** If `ALLOWED_USERS` is unset or empty, nobody is allowed: every protected API answers 403 to everyone, including the owner, until the id is added.
5. **Answers.** No session: `401 {"error": ...}`. Session but not on the list: `403 {"error": ...}`. APIs never redirect to the login page (ADR 0004 item 3). A backup-code recovery session counts as signed in; an ended or expired session is a 401 on its next request.
6. **Never cached.** Protected responses are `Cache-Control: private, no-store`, set again after the handler runs so a handler cannot make one public. The `Cache-Control: public` convention in ADR 0004 item 4 does not apply to them.
7. **No CORS.** A protected API does not use `hono/cors`. The session cookie is `SameSite=Lax` and host-only, and other origins' browsers should not call it.
8. **Writes refuse other sites.** `protect` rejects a write with `Sec-Fetch-Site: cross-site`, or an `Origin` that is not the request's, with `403` before anything else runs. Pages on the same origin can still call it, so it protects against other sites only.
9. **`requireUser` stays but is not authorization.** It means any signed-in user and is for routes where open signup is acceptable. APIs use `protect`.
10. **Previews have their own accounts.** `junk-preview` is a different database ([ADR 0012](0012-d1-storage.md)), so ids differ. `ALLOWED_USERS` is set separately in the `previews` block of `wrangler.jsonc`, and a preview with it empty protects its APIs from everyone. Ids are not secrets: an id alone grants nothing, because the account still needs a passkey or backup code. The ids are committed in `wrangler.jsonc`.
11. **Tests.** Each protected API has tests for: signed out (401), signed in but not allowed (403), allowed (200), and, if it writes, a cross-site write (403). [`api/protect.test.mjs`](../api/protect.test.mjs) covers the guard itself (fail closed, list parsing, username not accepted, changes taking effect, no public caching).
12. **Document it in the API.** The comment at the top of the API file says it is protected, as ADR 0004's file header comments do for parameters.

## Consequences

- Protecting an API is one line, one var entry and four tests.
- Adding the first allowed account is a manual step: sign up, copy the id from `/account/`, commit it to `wrangler.jsonc`. Until then, protected APIs refuse everyone.
- Access control is a flat list: everyone on it can use every protected API. There are no per-API lists, roles or scopes.
- Removing someone is deleting their id and deploying; their session stays valid for the public pages but passes no protected API.
- Cookie-only auth means no scripts, cron jobs or other servers can call a protected API; there are no API keys or tokens.
- Open signup is still on, so strangers can have accounts; they just pass nothing. `SIGNUP=closed` is a separate choice.
- The account id is shown on `/account/` to that account's signed-in owner. It is not a secret.
- A forgotten `app.use("*", protect)` leaves an API public, and nothing in CI checks that an API meant to be protected is. Review APIs against the tests in item 11.

## Alternatives considered

- **Allowlist by username.** Easier to read, but squattable while signup is open.
- **Close signup and treat every account as allowed.** Simple, but one stray account, or reopening signup later, silently grants access to everything protected.
- **An `is_admin` column in D1.** Survives account recreation and needs no deploy to change, but needs a way to set it (a manual SQL statement or an admin UI), and puts authorization in a mutable table no PR reviews.
- **Per-API or per-role allowlists.** More precise, more to maintain; not needed for one owner.
- **API keys or bearer tokens.** Would let scripts call APIs, but adds secret storage, rotation and a second login path. Out of scope.
- **Redirecting unauthorized API calls to the login page.** Breaks JSON clients and ADR 0004 item 3.
