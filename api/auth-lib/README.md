# Accounts and per-user data

Decisions: [ADR 0008](../../adr/0008-accounts.md) (accounts), [ADR 0007](../../adr/0007-server-data.md) (per-user data) and [ADR 0006](../../adr/0006-worker-routes.md) (`requireUser`). This file holds the mechanics.

## Passkeys and signup

- `RP_ID` (a var) is `junk.tomhummel.com`. Accepted origins are `https://<RP_ID>` and `https://*.<RP_ID>` (preview branches), plus `http://localhost:<port>` when `RP_ID` is `localhost`.
- A username is 3-32 characters of `a-z 0-9 _ -`. `SIGNUP=closed` stops new accounts.
- The cap of two active passkeys is enforced in the insert statement, not only in code. Tombstones (`deactivated_at`) stay forever, show in the list and can still be identified.
- **Returning after sign-in.** A page that needs a session sends visitors to `loginPath(next)` (`api/auth-lib/util.ts`), which is `/account/login?next=<path>`. `safeNext` accepts only a same-site path (no scheme or host, no `//` or backslash, at most 300 characters); anything else is ignored. After a passkey sign-in the browser goes to `next`; after signup it lands on the backup codes page, which offers a Continue link to `next`. A backup-code sign-in ignores `next` and goes to the account page, where the recovery notice is. A page should pass the current path for a `GET` and a safe fallback for a form post.
- Login asks for user verification (`preferred`) but does not require it, because some keys and providers do not report it.
- The account page's identify tool asks for an assertion against all of the user's credentials, active and tombstoned, and reports nickname, status, provider (from a small built-in AAGUID table; unknown shows as "Unknown"), created and last used. It is recorded as `passkey_verify`, creates no session and changes no counter.

## Sessions

- Cookie: 32 random bytes (base64url), `__Host-` prefixed on https, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`. The database stores only the SHA-256.
- Lifetime 30 days absolute, 7 days idle. The list shows created, last seen, IP, user agent and login method. A user can end one or all sessions, including the current one.
- Unlock: a passkey assertion for an active passkey, valid 10 minutes. Ending sessions and logging out do not need it.

## Backup codes

- Ten codes of 16 characters (80 bits, `XXXX-XXXX-XXXX-XXXX`, Crockford base32), shown once as a page and a `.txt` download. Only SHA-256 hashes are stored; a slow hash adds nothing for 80-bit random codes.
- Status shows generated time and counts of unused and used codes. Regenerating replaces all codes and needs an unlock.
- A code with the username logs in once and creates a **recovery session**: one hour, always unlocked, so the user can add a passkey and deactivate a lost one.
- Rate limits: 5 failed attempts per user and 10 per IP in 15 minutes.

## Events and request safety

- `auth_events` records signup, login (passkey or backup code), failed login, logout, forced logout, unlock, passkey added, renamed, deactivated and verified, backup codes generated, and data exported. The account page lists the newest 100.
- State-changing requests are rejected when `Sec-Fetch-Site` is `cross-site` or `Origin` does not match the host (`sameOriginWrites` in `session.ts`). HTML sends `Cache-Control: no-store`. Errors are JSON `{ "error": ... }` for `/api/auth` and a plain page for `/account`.

## `requireUser`

First line of a sign-in API: `app.use("*", requireUser)`, with the app typed `new Hono<Env>()` (both from `session.ts`). It covers the whole sub-app so a later route is not left open. `c.get("auth")` holds:

- `user.id`: the account's random UUID; store and compare this.
- `user.username`: a unique label to display, never a key.
- `recovery`: true when the session came from a backup code.
- `session` and `unlocked`: for APIs that need them.

Responses are `Cache-Control: private, no-store`, set again after the handler so it cannot make one public. The guard does one session lookup per request, plus a write at most every five minutes to record last seen. Previews have their own database, so an account exists on production or on previews, not both. [`../require-user.test.mjs`](../require-user.test.mjs) covers the guard.

## Per-user data

- **Shared D1 (default):** tables `app_<name>_*`, `user_id TEXT NOT NULL` on every row, every index starting with `user_id`, schema in `MIGRATIONS` ([`../db/README.md`](../db/README.md)). All of an app's SQL is one module whose functions take the owner id first and put `user_id = ?` in every statement. Look records up with `WHERE user_id = ? AND id = ?`.
- **Durable Object per user:** one SQLite-backed class per app, reached with `env.<NAME>.getByName(auth.user.id)`; the object is never told the user by the request. Export the class from `api/index.ts`, add its `migrations` block (`new_sqlite_classes`) to `wrangler.jsonc` and `previews`, and apply its append-only, idempotent schema in the constructor under `blockConcurrencyWhile`. Choose it for ordered or real-time state, WebSockets, sensitive data or a schema that should not share a database.
- **Export and delete:** `registerUserData({ name, export, delete })` from [`user-data.ts`](user-data.ts), at the top level of `api/<name>.ts`.
  - `/account/data/export` downloads `account-backup-YYYY-MM-DD.json` in the [browser-data envelope](../../skill/browser-data/SKILL.md) (`app`, `schema`, `exportedAt`, `settings`) with the account, passkey list (no key material), code counts, sessions, events, and `apps.<name>` per app. It needs an unlock and records `data_exported`. An app's `export` returns plain JSON with a `schema` integer, everything the user created, nothing about anyone else and no secrets. If any export fails the whole export fails.
  - `/account/data/delete` needs an unlock and the username typed exactly. Every app's `delete` runs first (including Durable Object storage; safe to repeat), then the account, passkeys, codes, sessions, challenges and events go in one atomic batch, the cookie clears and the user lands on login. If any app's delete fails the account stays intact.
  - Apps that keep nothing per user do not register.
- **Caps:** each app sets a per-user cap (rows, bytes or both) and answers `413` or `429` JSON past it.
- **Tests:** A cannot read, list, change or delete B's data (404 or absent); signed out is 401; export holds only the caller's data and a `schema`; delete removes all of the caller's data and none of anyone else's; for Durable Objects, two users get different objects. [`../user-data.test.mjs`](../user-data.test.mjs) covers the registry with a fake app.
- **File comment:** the top of the app's file says it keeps per-user data, the store, the cap, and what export and delete cover.

## Local development

`wrangler dev` rewrites the request host to the route's host, so run it with `--local-upstream localhost:8787` and `RP_ID=localhost` in `.dev.vars` (see the [README](../../README.md#passkey-accounts-account)). Tests use `node:test`, a software authenticator that makes real attestation and assertion data, and the SQLite-backed D1 shim.
