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

One JSON file, `<name>-backup-YYYY-MM-DD.json`:

```json
{
  "app": "<name>",
  "schema": 1,
  "exportedAt": "2026-11-25T14:03:11.250Z",
  "settings": {},
  "players": [],
  "sessions": []
}
```

- `app`, `schema`, `exportedAt` and `settings` are fixed. The page's own data sits beside them under top-level keys it documents.
- `schema` is an integer bumped when the shape changes. Keep a function that upgrades older schemas so old backups always import.
- Times are ISO 8601 UTC strings (`exportedAt`, `lastBackupAt`); record times follow "Records" below. No page-specific binary formats.
- Export is a button that builds a `Blob` and downloads it through `<a download>`. Where `navigator.share` accepts files (phones), offer that too.
- A CSV export of records is an optional extra; JSON stays the backup of record.

## Import

- A file picker (and drop target) that reads JSON locally. Nothing is uploaded.
- Reject files whose `app` differs or whose `schema` is newer than the page knows, with a plain message. Validate before writing anything; a bad file changes nothing. Drop malformed records and normalize the rest.
- Ask whether to **merge** or **replace**. Merge is the default and safe to repeat: records are keyed by `id`, so importing a file twice adds nothing. Where records can be edited, they carry `updatedAt` and merge keeps the later copy. A page must say which side's settings win. Replace says what it will delete and offers to export current data first.

## Weekly backup reminder

- Store `<name>:lastBackupAt` (ISO timestamp), set only when a full export completes (download started or share sheet succeeded) and on import with replace. A partial export (one session, a CSV, a report) does not set it. Reminder state is device-local and not exported; an import does not carry another device's value.
- When the page holds data and `lastBackupAt` is missing or over 7 days old, show a non-blocking banner on load: "Last backup: 9 days ago (or never). Export now." It has an Export button and "Remind me tomorrow", stored as `<name>:remindAfter`; it returns after that time, not on the next reload.
- Always show the last backup time (absolute and relative) beside the export button.
- No push notifications, background sync or periodic tasks: the reminder only needs to reach someone who opens the page.

## Records

- Every saved record (a game, a log entry) has a unique `id` and a time in epoch milliseconds for when it happened.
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
