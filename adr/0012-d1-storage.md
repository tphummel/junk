# 0012: Stateful APIs store data in one D1 database

- Status: Accepted. Per-user data must also support export and account deletion, and may live in a Durable Object per user: see [0016](0016-owner-scoped-data.md).
- Date: 2026-11-30

## Context

[ADR 0004](0004-apis.md) and [ADR 0005](0005-cloudflare-workers-deployment.md) leave storage open: which of KV, D1, R2 and Durable Objects, shared or per-API, and how previews are isolated. The first stateful feature, passkey accounts ([ADR 0013](0013-passkey-authentication.md)), needs relational data (users, credentials, sessions, events, backup codes), listing, and immediate consistency (a forced logout must take effect on the next request).

## Decision

1. **One D1 database, binding `DB`**, declared in `wrangler.jsonc` with `database_name: "junk"` and its `database_id`. The database is created once by hand (`npx wrangler d1 create junk`); Workers Builds does not auto-provision, and the build fails with error 10021 if `database_id` is missing. The ID is not a secret and is committed. KV is eventually consistent (wrong for sessions), and Durable Objects and R2 are not needed yet; each gets its own ADR when first needed.
2. **Tables are prefixed by feature** (`auth_users`, `auth_sessions`, ...), because the binding is shared and any API can read any table. Cross-feature access goes through the owning module's exported functions, not raw SQL.
3. **The Worker migrates its own database.** The schema is a numbered, append-only list of migrations in [`api/db/schema.ts`](../api/db/schema.ts). The first request that needs the database in each Worker instance calls `ensureSchema`, which creates a `schema_migrations` table, applies any migration not yet recorded (each as one atomic batch plus its record) and remembers that it did. There is no deploy-time or dashboard step: production, every preview and local dev set themselves up, and nothing can be forgotten or drift. (A Wrangler `d1 migrations apply` step in the dashboard deploy and preview commands was tried first and rejected: it lives outside the repo, and `--preview` targets a different database than the `previews` block.)
4. **Rules for migrations.** Append only: never edit, reorder or reuse an id (`NNNN_name`). Write statements idempotently where SQLite allows (`IF NOT EXISTS`, `INSERT OR IGNORE`). Two instances can race to apply a migration; a loser whose batch fails is treated as fine if the winner has recorded it. Stay backwards compatible with code still serving traffic: add, don't rename or drop in the same release.
5. **Previews use their own database.** Created by hand the same way (`npx wrangler d1 create junk-preview`); the `previews` block declares `DB` as `junk-preview` with its ID, so a branch never touches production rows. Preview data may be wiped at any time.
6. **Tests do not use a real D1.** `node:sqlite` (built into Node 22) runs the same `ensureSchema` path behind a small D1-shaped shim in tests ([`api/auth-lib/testing.mjs`](../api/auth-lib/testing.mjs)).

## Consequences

- Setup by hand is two `wrangler d1 create` commands and committing the IDs. Nothing else, ever, per migration.
- The first request after a deploy that adds a migration pays for applying it, and a migration that fails stops every route that uses the database until it is fixed (the error is logged and shown as a 500).
- Migrations run with the Worker's own database access: a destructive or slow migration (a big table rewrite) runs in a user request and is not a good fit. Large data changes need a separate, manual plan.
- There is no way to roll a migration back; fix forward with a new one.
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
- A manual path for large or destructive migrations.
- Retention (how long events and ended sessions are kept).
