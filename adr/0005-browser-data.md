# 0005: Data kept in the browser can be exported, imported and is backed up weekly

- Status: Accepted
- Date: 2026-12-07
- Updated: 2026-12-17, device identity and shared backup code

## Context

Some pages keep data the user cares about. With no backend it sits in `localStorage` or IndexedDB on one device, where browsers can clear it and it does not move to a new phone. Formats and rules are in the [`browser-data` skill](../skill/browser-data/SKILL.md); data kept by the Worker is [ADR 0007](0007-server-data.md).

## Decision

Applies to pages that store user data in the browser; pages storing nothing or only disposable UI state are exempt.

1. **Storage.** IndexedDB for logs and anything large, `localStorage` for small settings. Keys are prefixed `<name>:`, since pages share an origin. Request `navigator.storage.persist()` once real data exists; the page loads even if storage is blocked.
2. **One export format.** A single JSON file, `<name>-backup-YYYY-MM-DD-<device>.json`, with fixed `app`, `schema` (an integer; older schemas always upgrade), `exportedAt`, `device` and `settings`, plus the page's own keys. `<device>` is the device's label or id as a short slug. No page-specific binary formats. Full-data downloads (the backup, or any export of all of a page's data) are compact JSON, with no indentation (`JSON.stringify(data)`); pretty-printing roughly triples the file. An export of a single item, such as one game, round or card, may be pretty-printed so it reads well.
3. **Import** is a local file picker that validates before writing: wrong `app` or newer `schema` is rejected. It offers merge (the default; idempotent by `id`, later `updatedAt` wins) or replace (says what it deletes, offers an export first).
4. **Weekly backup reminder.** `<name>:lastBackupAt` is set only by a full export (or replace-import). When data exists and the last backup is missing or over 7 days old, a non-blocking banner offers Export or "Remind me tomorrow". The last backup time always shows beside the export button. No push or background work; reminder state is device-local.
5. **Records** have a unique `id`, a time in epoch milliseconds, the UTC `offset` in minutes where the user was, the `deviceId` of the device that made them, and `updatedAt` if editable.
6. **Every page knows its own device.** A random UUID is made on first use and kept as `<name>:deviceId`; it is mandatory and is never read from a file. An optional label (`<name>:deviceLabel`, at most 40 characters) lets a person tell devices apart. The export carries both as `device` (`{ "id", "label" }`, label only when set), and each new record carries `deviceId`. The file name carries the label as a slug of lower case letters, digits and single hyphens, at most 16 characters, or the first 6 characters of the id when there is no label. A device keeps no list of other devices: importing ignores the file's `device`, and a record keeps the `deviceId` it was made with. Records made before this was tracked have none, and are not given one. Device state is not exported as data, so an import never changes it.
7. **Location is opt-in through the browser's own prompt,** and only where knowing it is part of the page's purpose. It is looked up on a user action, never on load, and omitted when unavailable. It stays on the device and leaves only in an export file the user saves; never to an API, analytics or third-party map service.
8. **Backups are the user's.** Pages never send them anywhere.
9. **Each page carries its own copy** of the shared code ([ADR 0002](0002-webpages.md)): device identity and the backup helpers (reminder, file checks, merge by id, share or download). A page can then move to a site of its own. `skill/browser-data/browser-data.js` is the reference copy, a script writes the copies into the pages, and a test fails when one is out of date.

## Consequences

- A user can move data between devices and recover from cleared site data, with no server.
- Backups still depend on the user acting; `lastBackupAt` records that an export started, not that the file was kept.
- Location data is sensitive; anyone holding an export has the coordinates.
- Files can be loaded into one warehouse. A record is identified by `app` and `id`, whichever file or device it came from; the same record can appear in several files. `deviceId` says where it was made, and the file's `device` says which device wrote the file. A record without `deviceId` was made before devices were tracked, so its origin is unknown: the file's `device` only says who held it.
- Clearing a browser's site data, or a browser that evicts it, gives the page a new device id. That is a new device as far as files can tell.
- Rolling a page back past a schema change may need a fresh start.
- A test fails when a page's copy of the shared code is out of date. Nothing else is checked: a new page can still write its own reminder or file check. Every page that stores data must be listed in `COPIES` in `skill/browser-data/scripts/sync-copies.mjs` and use the shared functions rather than its own. Older pages are exempt until next modified.

## Alternatives considered

- **Server storage through an API.** Durable and syncable, but needs accounts and makes offline pages network-bound. Right when data is shared between people.
- **Third-party cloud sync.** OAuth, a dependency and a privacy trade-off on every page.
- **File System Access API.** Chromium desktop only.
- **Push reminders.** Needs a backend or worker.
