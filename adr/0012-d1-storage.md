# 0012: Stateful APIs store data in one D1 database

- Status: Proposed
- Date: 2026-11-30

## Context

[ADR 0004](0004-apis.md) and [ADR 0005](0005-cloudflare-workers-deployment.md) leave storage open: which of KV, D1, R2 and Durable Objects, shared or per-API, and how previews are isolated. The first stateful feature, passkey accounts ([ADR 0013](0013-passkey-authentication.md)), needs relational data (users, credentials, sessions, events, backup codes), listing, and immediate consistency (a forced logout must take effect on the next request).

## Decision

1. **One D1 database, binding `DB`**, declared in `wrangler.jsonc` with `database_name: "junk"` and its `database_id`. The database is created once by hand (`npx wrangler d1 create junk`); Workers Builds does not auto-provision, and the build fails with error 10021 if `database_id` is missing. The ID is not a secret and is committed. KV is eventually consistent (wrong for sessions), and Durable Objects and R2 are not needed yet; each gets its own ADR when first needed.
2. **Tables are prefixed by feature** (`auth_users`, `auth_sessions`, ...), because the binding is shared and any API can read any table. Cross-feature access goes through the owning module's exported functions, not raw SQL.
3. **Migrations** are numbered SQL files in `migrations/` (`0001_auth.sql`). They are append-only: a shipped migration is never edited.
4. **Migrations run before every deploy.** The dashboard deploy command (ADR 0005's table) becomes `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy`, and the preview command `npx wrangler d1 migrations apply DB --preview && npx wrangler preview`. `migrations/*` is added to the build watch paths. Migrations must be backwards compatible with the code still serving traffic (add, don't rename or drop in the same release).
5. **Previews use their own database.** Created by hand the same way (`npx wrangler d1 create junk-preview`); the `previews` block declares `DB` as `junk-preview` with its ID, and the top-level binding carries the same ID as `preview_database_id`, because that is what `wrangler d1 migrations apply DB --preview` targets, so a branch never touches production rows. Preview data may be wiped at any time.
6. **Tests do not use a real D1.** `node:sqlite` (built into Node 22) runs the same migration files behind a small D1-shaped shim in tests ([`api/auth-lib/testing.mjs`](../api/auth-lib/testing.mjs)).

## Consequences

- Setup by hand is two `wrangler d1 create` commands, the two dashboard commands, and committing the IDs.
- A bad migration blocks the deploy of every page and API (one Worker, ADR 0005).
- D1 is single-region primary with read replication off; latency from far away is higher than KV.
- Any API with the binding can read auth tables; the prefix is a convention, not isolation.
- D1 point-in-time recovery ("Time Travel") is the only backup; there is no export in the repo.

## Alternatives considered

- **KV for sessions.** Eventually consistent, so "force logout" can lag by up to a minute.
- **A Durable Object per user.** Strong consistency, but more moving parts, a class and migration block, and no cross-user queries.
- **A database per feature.** Isolation, but one binding, one preview database and one migration flow per feature to maintain.

## Open

- Row-level backups or export of D1.
- Retention (how long events and ended sessions are kept).
