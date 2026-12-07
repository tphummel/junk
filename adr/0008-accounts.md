# 0008: Passkey accounts for the whole site

- Status: Accepted
- Date: 2026-12-07

## Context

The owner wants one login for all of `junk.tomhummel.com`, with passkeys as the only normal credential and no email. Accounts live in the existing Worker ([ADR 0006](0006-worker-routes.md)) and store data in D1 ([ADR 0007](0007-server-data.md)). Limits, cookie settings, events and local-dev notes are in [`api/auth-lib/README.md`](../api/auth-lib/README.md).

## Decision

1. **Where it lives.** `api/auth.ts` holds the JSON WebAuthn ceremonies at `/api/auth`; `api/account.ts` renders `/account/`; shared code is in `api/auth-lib/`.
2. **Passkeys only.** Login uses discoverable credentials, with no username entry. Signup asks for a unique username label. There is no email, password, magic link or SMS, and pages say there is no email recovery. Signup is open unless `SIGNUP=closed`.
3. **Relying party.** `RP_ID` is `junk.tomhummel.com` and effectively permanent. Preview origins are accepted but use their own database, so a preview account does not exist in production.
4. **At most two active passkeys.** Deactivating one leaves a permanent tombstone that can never log in. The last active passkey cannot be deactivated.
5. **Sessions are server-side.** The cookie holds 32 random bytes; the database keeps only its SHA-256. The cookie is `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`, lasting 30 days absolute and 7 idle. Users can list and end sessions, and revocation applies on the next request.
6. **Sensitive actions need an unlock:** a passkey assertion within the last 10 minutes (login counts). That covers adding, renaming or deactivating a passkey, regenerating backup codes, and exporting or deleting data.
7. **Backup codes are the lockout fallback.** Ten random 80-bit codes, shown once and stored as SHA-256. Each works once with the username and starts a one-hour recovery session. Failed attempts are rate limited.
8. **Security events are recorded** (signup, login, failures, unlock, passkey and code changes, data export) and shown to the user.
9. **Other routes require login** with `requireUser` ([ADR 0006](0006-worker-routes.md)).
10. **Tests** use `node:test`, a software authenticator producing real attestation and assertion data, and the SQLite-backed D1 shim.

## Consequences

- Losing every passkey and backup code loses the account, by design.
- Open signup lets anyone create an account; per-app caps ([ADR 0007](0007-server-data.md)) limit abuse.
- Failed backup-code attempts lock that username's code login for 15 minutes, so a stranger who knows a username can block it. Passkey login is unaffected.
- Events and sessions have no retention policy and grow without bound.
- CSRF checks protect against other sites only.
- Locally, passkeys need `RP_ID=localhost` and `wrangler dev --local-upstream localhost:8787`.

## Alternatives considered

- **A separate Worker on its own subdomain.** Isolates auth, but the site chose one Worker.
- **Stateless signed cookies.** Cannot be revoked or listed.
- **Argon2 or PBKDF2 for codes.** Costly in a Worker and pointless for random 80-bit codes.
- **Email recovery.** Not wanted.
