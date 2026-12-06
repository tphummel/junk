# 0013: Passkey accounts for junk.tomhummel.com, rendered by the Worker

- Status: Accepted
- Date: 2026-11-30
- Amended by: [ADR 0017](0017-interface-restraint.md) (no badge for ordinary states) and [ADR 0018](0018-interface-copy.md) (wording)

## Context

[ADR 0004](0004-apis.md) makes every API public and says anything that must be protected needs its own ADR first. The owner wants one login for all of `junk.tomhummel.com`, with passkeys as the only normal credential and no email challenge. [ADR 0012](0012-d1-storage.md) provides storage. The existing Go service in `app-passkey/` is a separate, self-hosted implementation of a similar idea and stays as it is.

## Decision

1. **Where it lives.** The existing Worker. `api/auth.ts` (mounted at `/api/auth`) holds the JSON WebAuthn ceremonies; `api/account.ts` (mounted at `/account/`, with the trailing slash; bare `/account` redirects) renders the HTML pages. Shared code is in `api/auth-lib/`. `wrangler.jsonc` adds `/account` and `/account/*` to `assets.run_worker_first`. Worker-rendered pages follow [ADR 0014](0014-worker-rendered-pages.md).
2. **WebAuthn relying party.** `RP_ID` is `junk.tomhummel.com` (a var). Passkeys are bound to it for good, so it is hard to change. Accepted origins are `https://<RP_ID>` and `https://*.<RP_ID>` (preview branches), plus `http://localhost:<port>` when `RP_ID` is `localhost`. A passkey made on a preview does not exist in production, because previews use their own database.
3. **Passkeys are the only normal credential.** Login uses discoverable credentials (no username entry); signup asks for a username (a unique label, 3-32 of `a-z 0-9 _ -`). There is no email, password, magic link or SMS. Signup is open unless the `SIGNUP` var is `closed`. Pages say plainly that there is no email recovery.
4. **Two active passkeys at most.** Deactivating a passkey sets a tombstone (`deactivated_at`); tombstones stay forever, show in the list, can never log in or be reactivated, and can still be identified. The last active passkey cannot be deactivated. The cap is enforced in the insert statement, not just in code.
5. **Identify tool.** The account page can ask for a passkey assertion against all of the user's credentials (active and tombstoned) and report which stored passkey answered: nickname, status, provider (from AAGUID), created and last used. It is recorded as a `passkey_verify` event, creates no session and changes no counter.
6. **Sessions are server-side.** The cookie holds 32 random bytes (base64url); the database stores only its SHA-256. Cookie: `__Host-` prefixed on https, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`. Lifetime 30 days absolute and 7 days idle. Sessions are listed with created, last seen, IP, user agent and login method; a user can end one or all (including the current one). Revocation takes effect on the next request.
7. **Sensitive actions need an unlock.** Adding or deactivating a passkey, renaming one, and regenerating backup codes require the session to have been unlocked with a passkey in the last 10 minutes (login counts). Unlocking is a passkey assertion for an active passkey. Ending sessions and logging out do not need it.
8. **Backup codes are the lockout fallback.** Ten codes of 16 characters (80 bits, `XXXX-XXXX-XXXX-XXXX`, Crockford base32), shown once as a page and a `.txt` download at generation. Only SHA-256 hashes are stored: the codes are random with 80 bits, so a slow hash adds nothing. Status shows generated time and counts of unused and used codes. Regenerating replaces every code and needs an unlock. A code logs in with username and code, is single use, and creates a **recovery session**: one hour long, always unlocked, so the user can add a passkey and deactivate a lost one. Failed attempts are rate limited (5 per user and 10 per IP in 15 minutes).
9. **Events.** `auth_events` records signup, login (passkey or backup code), failed login, logout, forced logout, unlock, passkey added, renamed, deactivated and verified, and backup codes generated. The account page lists the newest 100.
10. **Request safety.** State-changing requests are rejected when `Sec-Fetch-Site` is `cross-site` or `Origin` does not match the request host. HTML pages send `Cache-Control: no-store`. Errors are JSON `{ "error": ... }` for `/api/auth`, and a plain page for `/account`.
11. **Other routes can require login** by importing `requireUser` from `api/auth-lib/session.ts`. Static pages in `web/` are public unless their path is added to `run_worker_first` and guarded in the Worker. `GET /api/auth/me` tells a page whether someone is signed in.
12. **Pages** are server-rendered template strings with HTML escaping (no build step, [ADR 0002](0002-no-web-build-step.md)) and a small inline ES module for the `navigator.credentials` calls. They follow [ADR 0001](0001-web-styling.md) (golden-angle palette, light and dark) and show a `#version` string ([ADR 0010](0010-page-version-string.md)). They have no manifest or service worker, because they need the network ([ADR 0008](0008-pwa-for-all-offline-for-self-contained.md)).
13. **Tests** use `node:test`, a software authenticator that makes real attestation and assertion data, and the SQLite-backed D1 shim from ADR 0012.

## Consequences

- One account works across the whole domain and previews can be tried against throwaway data.
- Losing every passkey and every backup code means losing the account: no email recovery exists by design.
- Open signup lets anyone create an account; nothing else yet uses accounts, and `SIGNUP=closed` stops new ones.
- Other pages on the same origin can make requests that look same-origin, so the CSRF checks protect against other sites only.
- Backup-code hashes without a secret are fine for 80-bit random codes but would not be for human-chosen ones.
- Failed backup-code attempts lock that username's backup-code login for 15 minutes, so someone who knows a username can block its backup-code login (passkey login is not affected by the per-user count, only by the per-IP one).
- Events and sessions have no retention policy and grow without bound.
- Locally, `wrangler dev` rewrites the request host to the route's host unless run with `--local-upstream localhost:8787`; with `RP_ID=localhost` in `.dev.vars` that is needed for passkeys to work (see the README).
- Passkey login asks for user verification (`preferred`) but does not require it, because some security keys and providers do not report it.
- Provider names come from a small built-in AAGUID table; unknown authenticators are shown as "Unknown".

## Alternatives considered

- **A separate Worker on its own subdomain.** Isolates auth from public APIs, but ADR 0005 and the new-api skill choose one Worker, and the RP ID would sit under a different host.
- **Stateless signed cookies** (as `app-passkey/` does). Cannot be revoked or listed.
- **Argon2 or PBKDF2 for backup codes.** Costly CPU per attempt in a Worker, and pointless for high-entropy random codes.
- **Email recovery.** Explicitly not wanted.
- **JSON-only API with a static `web/account/` page.** Fits ADR 0003, but the owner asked for server-rendered HTML.
