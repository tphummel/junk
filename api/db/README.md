# Database (D1)

Decisions: [ADR 0007](../../adr/0007-server-data.md). This file holds the mechanics.

## Setup (once, by hand)

- `npx wrangler d1 create junk` and `npx wrangler d1 create junk-preview`, then commit both `database_id`s in `wrangler.jsonc` (`DB` at top level, and `DB` again in the `previews` block pointing at `junk-preview`). The IDs are not secrets.
- Workers Builds does not create databases; the build fails with error 10021 if `database_id` is missing.
- Preview data may be wiped at any time. A branch never touches production rows.

## Migrations

- The schema is a numbered, append-only list in [`schema.ts`](schema.ts). The first request that needs the database in each Worker instance calls `ensureSchema`, which creates `schema_migrations`, applies every migration not yet recorded (each as one atomic batch plus its record) and remembers it did. Production, previews and local dev set themselves up; there is no deploy step.
- A Wrangler `d1 migrations apply` step in the dashboard commands was tried and rejected: it lives outside the repo, and `--preview` targets a different database than the `previews` block.
- Ids are `NNNN_name`. Never edit, reorder or reuse one.
- Write statements idempotently where SQLite allows (`IF NOT EXISTS`, `INSERT OR IGNORE`). Two instances can race to apply a migration; a loser whose batch fails is fine if the winner recorded it.
- Stay backwards compatible with code still serving traffic: add, don't rename or drop in the same release.
- A failing migration stops every route that uses the database (logged, shown as a 500). There is no rollback; fix forward with a new migration.
- Migrations run inside a user request, so a slow or destructive one (a large table rewrite) does not belong here. Plan large data changes separately and by hand.

## Tables

Prefix tables by feature: `auth_users`, `auth_sessions`, `app_<name>_*` for per-user apps. Any API with the binding can read any table, so the prefix is a convention, not isolation. Other features reach a table through its owning module's exported functions.

## Tests

Tests do not use a real D1. `node:sqlite` (Node 22) runs the same `ensureSchema` path behind a small D1-shaped shim in [`../auth-lib/testing.mjs`](../auth-lib/testing.mjs).

## Not decided

Row-level backups or export of D1 (Time Travel is the only backup), a manual path for large migrations, and retention for events and ended sessions.
