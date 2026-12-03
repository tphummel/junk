# 0016: Owner-scoped data for apps that require sign-in

- Status: Proposed
- Date: 2026-11-30
- Extends: [ADR 0012](0012-d1-storage.md) (storage) and [ADR 0015](0015-requiring-sign-in.md) (sign-in)

## Context

[ADR 0015](0015-requiring-sign-in.md) tells an API who is calling and leaves authorization to the API. Most apps here are simple: one person keeps their own records. For those, ownership is all the authorization needed: **a user sees and changes only data that they own**. This ADR makes that a pattern, with two storage options, and adds what ADR 0012 did not require: every app that keeps per-user data must let the user export it and delete it. [ADR 0011](0011-web-project-data-management.md) sets that expectation for data kept in the browser; this applies it to data kept by the Worker. Apps that share data between users, or have an admin, are not covered and need their own ADR.

## Decision

1. **Ownership is the authorization.** An app that keeps per-user data starts with `app.use("*", requireUser)` (ADR 0015) and reads and writes only rows or objects owned by `c.get("auth").user.id`.
2. **Rules that make it hold**, whichever store is used:
   - The owner comes only from `c.get("auth").user.id`, never from the path, query or body.
   - A record is looked up by owner and id together (`WHERE user_id = ? AND id = ?`), never by id alone. Someone else's record is a `404`, the same as one that does not exist, never a `403`.
   - Data is keyed by `user.id`, never by username.
   - There are no cross-user reads. Anything shared or administrative is a deliberate exception that needs its own ADR.
   - Ownership does not change: no transfer, no reassigning a `user_id`.
3. **Two stores, chosen per use case.** The default is A. Use B when a reason below applies. Do not create a D1 database per app: ADR 0012's one `DB` stays.

   **A. Shared D1** (`DB`, ADR 0012):
   - Tables are `app_<name>_*` and every row has `user_id TEXT NOT NULL`; each index starts with `user_id`. The schema is added to `MIGRATIONS` in `api/db/schema.ts`.
   - All of an app's SQL lives in one module whose functions take the owner's id as the first argument and put `user_id = ?` in every statement, so a handler never writes a bare query.
   - Choose it for tabular data, lists, sorting and filtering, and low write contention.
   - The isolation is by convention: one statement without the filter leaks across users, so the isolation tests in item 6 are the safeguard.

   **B. A Durable Object per user** (SQLite-backed):
   - One class per app. The Worker reaches the user's object with `env.<NAME>.getByName(auth.user.id)`, and the object holds only that user's data, so data is separated physically and a missing filter cannot cross users.
   - The class is exported from `api/index.ts`, its `migrations` block (`new_sqlite_classes`) is in `wrangler.jsonc` and in the `previews` block, and its schema follows the same append-only, idempotent rules as ADR 0012 item 4, applied in the constructor under `blockConcurrencyWhile`.
   - Choose it for ordered or real-time per-user state, WebSockets, sensitive data where structural isolation is worth the cost, or a schema that should not share a database with other apps.
   - The object is never told who the user is by the request; the Worker derives it from the session.
   - This resolves the Durable Objects item in ADR 0012's open list for per-user apps only. Other uses still need their own ADR.
4. **Export and delete are required** for every app that keeps per-user data. The app registers an owner with `registerUserData({ name, export, delete })` from [`api/auth-lib/user-data.ts`](../api/auth-lib/user-data.ts), at the top level of its `api/<name>.ts`, and `/account/data` does the rest:
   - **Export** (`/account/data/export`): one JSON download, `account-backup-YYYY-MM-DD.json`, in the ADR 0011 envelope (`app`, `schema`, `exportedAt`, `settings`), with the account, passkey list (no key material), backup code counts, sessions and events, and one section per app under `apps.<name>`. It requires an unlock and is recorded as a `data_exported` event. An app's `export` returns plain JSON with a `schema` integer, everything the user created, nothing about anyone else, and no secrets. If any app's export fails the whole export fails; there is no partial file.
   - **Delete** (`/account/data/delete`): requires an unlock and the username typed exactly. Every app's `delete` runs first, then the account, passkeys, backup codes, sessions, challenges and events are removed in one atomic batch, the cookie is cleared, and the user lands on the login page. An app's `delete` removes everything it holds (including Durable Object storage) and is safe to run again. If any app's delete fails, the account is left intact and the user can retry.
   - Passkeys and backup codes are never exported: they are checked, not held in a movable form, and there is no import for the account. Apps should make their own export importable where it is easy, as ADR 0011 does for browser data, but that is not required.
   - An app that keeps nothing per user does not register.
5. **Abuse limits.** Signup is open, so any visitor can create an account and store data. Each app sets and documents a per-user cap (rows, bytes or both) and answers `413` or `429` JSON past it, or the deployment closes signup (`SIGNUP=closed`).
6. **Tests for each app**: user A cannot read, list, change or delete user B's data (404 or absent); a signed-out call is 401; the app's export contains only the caller's data and a `schema`; its delete removes all of the caller's data and none of anyone else's; and, for option B, two users get different objects. [`api/user-data.test.mjs`](../api/user-data.test.mjs) covers the registry, export and delete with a fake app.
7. **Say it in the file.** The comment at the top of the app's file says it keeps per-user data, which store it uses, its cap, and what its export and delete cover.

## Consequences

- A simple per-user app gets its authorization from one rule and its export and delete from one registration.
- Deleting an account frees the username, so someone else can register it. The passkeys stay on the owner's devices but stop working here.
- Deleted data can survive in D1 Time Travel and Durable Object backups until their retention ends; delete is not an instant purge of every backup.
- Option A relies on every statement carrying `user_id`; nothing in CI catches a forgotten filter beyond the per-app isolation tests.
- Option B costs more to set up (class export, migrations block, test fakes) and cannot query across users, which is the point.
- An export that fails, or an app whose `delete` does not finish, blocks account deletion until fixed; a broken app can trap its users' accounts.
- Account deletion is permanent. There is no grace period or undo.
- Without a per-user cap an app is an open storage service for anyone who signs up.

## Alternatives considered

- **A D1 database per app.** Isolation by database, but a manual `wrangler d1 create`, ids for production and previews, and one `ensureSchema` per database. ADR 0012 chose one database.
- **Authorization lists or roles in the guard.** More than these apps need, and not authentication; ADR 0015 leaves it to each API.
- **Row-level security in the database.** SQLite and D1 have none.
- **Export and delete as per-app features.** Each app would reinvent it and a user would have to find them all. One page and one registry keep it complete.
- **A grace period before deletion.** Safer against mistakes, but needs a scheduled job and a way to cancel with no email.
