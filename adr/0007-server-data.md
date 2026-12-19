# 0007: Server data: one D1 database, owner-scoped, exportable and deletable

- Status: Accepted
- Date: 2026-12-07
- Updated: 2026-12-19, ownerless link data (item 4b)

## Context

Stateful features need relational data and immediate consistency (a forced logout must apply on the next request). Signup is open, so any visitor can store data. Most apps are simple: one person keeps their own records. Mechanics: [`api/db/README.md`](../api/db/README.md) and [`api/auth-lib/README.md`](../api/auth-lib/README.md).

## Decision

1. **One D1 database, binding `DB`.** Previews use a separate, wipeable `junk-preview` database. Both are created by hand, IDs committed. KV, R2 and other Durable Object uses need their own ADR.
2. **Tables are prefixed by feature** (`auth_`, `app_<name>_`). The binding is shared, so cross-feature access goes through the owning module's functions, not raw SQL.
3. **The Worker migrates its own database.** Migrations are a numbered, append-only list in `api/db/schema.ts`, applied on first use. Never edit, reorder or reuse one; keep them idempotent and backwards compatible. Fix forward.
4. **Ownership is the authorization** for per-user data. An app starts with `requireUser` ([ADR 0006](0006-worker-routes.md)); the owner comes only from `c.get("auth").user.id`; records are looked up by owner and id together; another user's record is `404`; there are no cross-user reads and ownership never transfers. The exception is a capability link ([party-post](../api/party-post/README.md)): the holder of an unguessable link can add or change only their own reply and comments on that one record, proven by a secret in their cookie, and reads nothing owned by anyone else.
4b. **Ownerless link data** ([jigseer](../api/jigseer/README.md)): a record named by a random UUID that anyone holding the link can read and change but never delete; the link cannot be revoked and only the site owner removes a record. No user id, so no export or delete registration. Details and headers are in the app's README.
5. **Two stores.** The default is shared D1: every row has `user_id`, and one module holds all of an app's SQL with the owner id in every statement. Use a **Durable Object per user** (SQLite-backed) for ordered or real-time state, WebSockets, or data worth structural isolation. Never a D1 database per app.
6. **Export and delete are required** for every app that keeps per-user data. The app registers with `registerUserData` and `/account/data` does the rest. Export is one JSON file in the [ADR 0005](0005-browser-data.md) envelope with one section per app, behind an unlock. Delete needs an unlock and the typed username, runs every app's delete, then removes the account atomically; a failing app leaves it intact. Passkeys and backup codes are never exported.
7. **Each app sets and documents a per-user cap** (per record for item 4b data), answering `413` or `429` past it, unless signup is closed.
8. **Tests** cover isolation (user A cannot read, list, change or delete B's data), signed-out `401`, an export holding only the caller's data, and a delete removing only theirs.
9. **The app's file comment** states its store, cap, and what export and delete cover (or that it has none).

## Consequences

- A bad migration blocks every page and API (one Worker), and none can be rolled back. Slow or destructive changes need a manual plan.
- The prefix is a convention, not isolation: one statement missing `user_id` leaks across users, and only the isolation tests catch it. A Durable Object cannot leak that way.
- D1 Time Travel is the only backup, so deleted data can survive in it. Account deletion is permanent. A leaked 4b link gives write access to everyone who has it.

## Alternatives considered

- **A database per app.** A binding, preview database and migration flow each.
- **Row-level security.** SQLite and D1 have none.
- **Per-app export and delete.** Each app would reinvent it and users would have to find them all.
