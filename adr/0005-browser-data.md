# 0005: Data kept in the browser can be exported, imported and is backed up weekly

- Status: Accepted
- Date: 2026-12-07

## Context

Some pages keep data the user cares about. With no backend it sits in `localStorage` or IndexedDB on one device, where browsers can clear it and it does not move to a new phone. Formats and rules are in the [`browser-data` skill](../skill/browser-data/SKILL.md); data kept by the Worker is [ADR 0007](0007-server-data.md).

## Decision

Applies to pages that store user data in the browser; pages storing nothing or only disposable UI state are exempt.

1. **Storage.** IndexedDB for logs and anything large, `localStorage` for small settings. Keys are prefixed `<name>:`, since pages share an origin. Request `navigator.storage.persist()` once real data exists; the page loads even if storage is blocked.
2. **One export format.** A single JSON file, `<name>-backup-YYYY-MM-DD.json`, with fixed `app`, `schema` (an integer; older schemas always upgrade), `exportedAt` and `settings`, plus the page's own keys. No page-specific binary formats.
3. **Import** is a local file picker that validates before writing: wrong `app` or newer `schema` is rejected. It offers merge (the default; idempotent by `id`, later `updatedAt` wins) or replace (says what it deletes, offers an export first).
4. **Weekly backup reminder.** `<name>:lastBackupAt` is set only by a full export (or replace-import). When data exists and the last backup is missing or over 7 days old, a non-blocking banner offers Export or "Remind me tomorrow". The last backup time always shows beside the export button. No push or background work; reminder state is device-local.
5. **Records** have a unique `id`, a time in epoch milliseconds, the UTC `offset` in minutes where the user was, and `updatedAt` if editable.
6. **Location is opt-in through the browser's own prompt,** and only where knowing it is part of the page's purpose. It is looked up on a user action, never on load, and omitted when unavailable. It stays on the device and leaves only in an export file the user saves; never to an API, analytics or third-party map service.
7. **Backups are the user's.** Pages never send them anywhere.
8. **Each page carries its own copy** of this code ([ADR 0002](0002-webpages.md)).

## Consequences

- A user can move data between devices and recover from cleared site data, with no server.
- Backups still depend on the user acting; `lastBackupAt` records that an export started, not that the file was kept.
- Location data is sensitive; anyone holding an export has the coordinates.
- Rolling a page back past a schema change may need a fresh start.
- Nothing in CI checks this. Older pages are exempt until next modified.

## Alternatives considered

- **Server storage through an API.** Durable and syncable, but needs accounts and makes offline pages network-bound. Right when data is shared between people.
- **Third-party cloud sync.** OAuth, a dependency and a privacy trade-off on every page.
- **File System Access API.** Chromium desktop only.
- **Push reminders.** Needs a backend or worker.
