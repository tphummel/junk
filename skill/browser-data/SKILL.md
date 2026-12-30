---
name: browser-data
description: Add export, import, a weekly backup reminder, record identity and optional location to a webpage in this repo that keeps user data in the browser (localStorage or IndexedDB). Use when a page under web/ stores logs, scores, trackers or notes, or when adding backup or import to one.
metadata:
  version: "1.0.0"
---

# Browser-stored data

Decisions: [ADR 0005](../../adr/0005-browser-data.md). Each page carries its own copy of this code ([ADR 0002](../../adr/0002-webpages.md)); a page that wants to share it follows the shared-file rules there. Pages that store nothing, or only disposable UI state such as a remembered tab, need none of it.

## Storage

- IndexedDB for logs and anything over a few hundred KB; `localStorage` for small settings.
- Prefix keys and database names with `<name>:`, because pages share an origin.
- Call `navigator.storage.persist()` once the page holds real data, and ignore a refusal.
- Wrap every storage call so the page still loads when storage is blocked.

## Export

One JSON file, `<name>-backup-YYYY-MM-DD-<device>.json` (see "Device"):

```json
{
  "app": "<name>",
  "schema": 1,
  "exportedAt": "2026-11-25T14:03:11.250Z",
  "device": { "id": "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10", "label": "Kitchen iPad" },
  "settings": {},
  "players": [],
  "sessions": []
}
```

- `app`, `schema`, `exportedAt`, `device` and `settings` are fixed. The page's own data sits beside them under top-level keys it documents.
- `schema` is an integer bumped when the shape changes. Keep a function that upgrades older schemas so old backups always import.
- Times are ISO 8601 UTC strings (`exportedAt`, `lastBackupAt`); record times follow "Records" below. No page-specific binary formats.
- Write full-data exports as compact JSON: `JSON.stringify(data)`, no `null, 2`. Only a single-item export (one game, round, card) may be indented.
- Export is a button that builds a `Blob` and downloads it through `<a download>`. Where `navigator.share` accepts files (phones), offer that too.
- A CSV export of records is an optional extra; JSON stays the backup of record.

## Import

- A file picker (and drop target) that reads JSON locally. Nothing is uploaded.
- Reject files whose `app` differs or whose `schema` is newer than the page knows, with a plain message. Validate before writing anything; a bad file changes nothing. Drop malformed records and normalize the rest.
- Ask whether to **merge** or **replace**. Merge is the default and safe to repeat: records are keyed by `id`, so importing a file twice adds nothing. Where records can be edited, they carry `updatedAt` and merge keeps the later copy. A page must say which side's settings win. Replace says what it will delete and offers to export current data first.

## Shared code

[`browser-data.js`](browser-data.js) is the one reference copy of what every page needs: the device functions above, `backupDue`, `backupAgo`, `backupLastText`, `backupRemindAfter` (the weekly reminder), `backupProblem` (is this file one the page can read), `mergeById` (merge by `id`, safe to repeat) and `saveBackupFile` (share sheet or download; it says whether the backup completed). It has no page state and touches no storage itself: the page passes in its storage and key prefix, so each page's data stays its own. Pages keep their own screens, wording, record shapes and merge rules.

Each page still carries its own copy (ADR 0002), made by a script rather than by hand:

1. Add a line for the page to `COPIES` in [`scripts/sync-copies.mjs`](scripts/sync-copies.mjs). A page that imports modules gets the whole file as `browser-data.js` (in `src/ui/` or beside its other scripts). A page with an inline script holds the code between `// browser-data:begin` and `// browser-data:end`; put those two lines where it should go first.
2. Run `node skill/browser-data/scripts/sync-copies.mjs`. Add `browser-data.js` to the page's service worker file list and bump its cache name.
3. Never edit a copy. Change `browser-data.js`, run the script again, and `api/browser-data.test.mjs` fails if any copy is out of date (`--check` does the same by hand).

Changing the shared code changes every page's copy, so the pages that carry it need their `#version` refreshed in the same commit.

## Weekly backup reminder

- Store `<name>:lastBackupAt` (ISO timestamp), set only when a full export completes (download started or share sheet succeeded) and on import with replace. A partial export (one session, a CSV, a report) does not set it. Reminder state is device-local and not exported; an import does not carry another device's value.
- When the page holds data and `lastBackupAt` is missing or over 7 days old, show a non-blocking banner on load: "Last backup: 9 days ago (or never). Export now." It has an Export button and "Remind me tomorrow", stored as `<name>:remindAfter`; it returns after that time, not on the next reload.
- Always show the last backup time (absolute and relative) beside the export button.
- No push notifications, background sync or periodic tasks: the reminder only needs to reach someone who opens the page.

## Device

Every page knows which device it is on, so backups from a household of devices can be told apart and loaded into one warehouse later. [`browser-data.js`](browser-data.js) holds the code.

- `<name>:deviceId`: a random version 4 UUID, made on first use. Mandatory. Never read from an import, never overwritten by one. With storage blocked it lasts until the page closes.
- `<name>:deviceLabel`: optional, at most 40 characters, no control characters. Offer a "This device" field beside the export button, with the first 6 characters of the id shown as a device code.
- The export's `device` is `{ "id", "label" }`, with `label` left out when empty. Export it in every JSON file the page writes, partial exports included. HTML reports and CSV need only the file name.
- File names end `-<slug>`: the label as lower case letters, digits and single hyphens, at most 16 characters, else the first 6 characters of the id. Use `deviceBackupName` for the full backup.
- Each new record gets `deviceId`. Do not give older records one: nothing says where they were made. Imports keep a record's own `deviceId` after checking it with `cleanDeviceId`, and keep nothing from the file's `device`. A device never learns about other devices and never shows a reminder about them.
- The code is in `browser-data.js`; see "Shared code" below for how a page gets it.
- A page that rebuilds records on import (copies named fields) must copy `deviceId` too, or imports will drop it.

## Warehouse

Backup files are meant to be loaded together later, so keep these true:

- A record's identity is `app` plus its `id`. The same record can arrive in files from several devices; later `updatedAt` wins, otherwise they are equal. The exception is yahtzee, whose records have no `id`: one game per puzzle date, so a record is `date` plus `deviceId`.
- `deviceId` is where a record was made. The file's `device` is who exported it. They differ after one device imports another's file.
- A record with no `deviceId` was made before devices were tracked. Its origin is unknown; do not guess it from the file.
- Changes to the file shape add fields and keep `schema` unless an old reader would misread the file. A page must keep importing every shape it has ever exported.

## Records

- Every saved record (a game, a log entry) has a unique `id` and a time in epoch milliseconds for when it happened. An `id` made from values a second device could also produce (a date alone) is not unique enough; add something random or the device.
- Store `offset`, the UTC offset in minutes (east positive) where the user was then, so the local day can be recomputed after travel.
- A record that can be edited gets `updatedAt` (epoch milliseconds) when it changes.
- Whether to keep an append-only event log or a snapshot of nested records is the page's choice.

## Location (only where it is part of the page's purpose)

- Most pages should not record location. Decide when writing the page and say so in its text.
- The opt-in is the browser's own permission prompt, not a page setting. Look up location when a record is created by a user action, never on load. Skip it if `navigator.permissions` reports `denied`; otherwise call `navigator.geolocation.getCurrentPosition`. A refusal ends it quietly; there is no toggle.
- Use a short timeout, run it in the background and never block recording. A record never gets a position from later.
- Store `lat` and `lon` as decimal degrees rounded to 6 places and `acc` as whole meters (coarser rounding is fine). Omit the fields when location is unavailable; good coordinates with no usable accuracy keep only `lat` and `lon`.
- Location stays on the device and leaves only in an export file the user saves. Never send it to an API, analytics or a third-party map or geocoder; offer a plain link the user opens instead.
- The export includes the location fields.

## Fixtures

Backup files are the user's: never commit real ones. Test fixtures use made-up data.
