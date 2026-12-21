# Score Flow: requirements and design

Status: Proposed. Nothing is built yet. When it is, the app lives in `web/score-flow/` and is served at `https://junk.tomhummel.com/score-flow/`; this folder keeps the thinking.

Score Flow is a scorekeeping PWA for any game. It replaces a Notion database where each row is one finished game: a game name, a photo of the scoresheet, a line of result text, notes, tags and timestamps.

## 1. Where this comes from

The attached Notion export has one row, "New Scoresheet":

| Notion property | Example | Becomes |
| --- | --- | --- |
| Game Name | Hues and Cues | Game type |
| Scan Image | `IMG_8619.heic` | Photo attachment |
| Tags | _(empty)_ | Tags |
| Created At | 2026-11-17 7:42 PM | `createdAt` |
| Updated At | 2026-11-17 7:45 PM | `updatedAt` |
| Score/Result Data | `Nee 22 d. Otto 14, Nino 13, tom 12` | Result (free text) |
| Notes | _(empty)_ | Notes (free text) |

What the example shows: the result is a human sentence, not columns of numbers. The photo is a phone camera original (HEIC). The entry was made in about three minutes, at the table, mid-evening.

## 2. Principles

1. **Flexible first.** The only structure is a game type, free text, tags and attachments. Nothing is required except that an entry is not empty.
2. **Fast at the table.** The common path is: open, pick or type a game, type the result, save. Under ten seconds, one hand, no screen that blocks the next game.
3. **Rich later.** Everything beyond the quick path is collapsed, optional, and can be filled in after the evening ends.
4. **Game-specific fields are an add-on,** built only if wanted. The data model leaves room for them without a migration (section 5).
5. **Your data stays yours.** Local-first, exportable, importable ([ADR 0005](../adr/0005-browser-data.md)).

## 3. Goals and non-goals

Goals:

- Record a game result in seconds, then enrich it later.
- Reuse past game types, and add a new one without leaving the entry form.
- Attach photos and documents.
- Find old entries by game, tag, date or text.
- Bring the Notion history in.
- Work with no signal (game nights happen in basements).

Non-goals for v1:

- Live scoring, timers, turn tracking, rules engines.
- Computed standings, win rates, charts or player profiles. The result is text; the app does not parse it.
- Accounts, sync between devices, sharing with other players. Export and import move data.
- Per-game custom fields (section 9) and brackets and leagues (section 10). Both are planned; v1 only keeps room for them.

## 4. Requirements

IDs are stable so later work can cite them. Priority: **M** must (v1), **S** should (v1 if time, else v1.1), **C** could (later).

### Entry

| ID | Pri | Requirement |
| --- | --- | --- |
| E1 | M | An entry has: game type, result text, notes text, tags, photos, files, `createdAt`, `updatedAt`, optional `playedAt`. |
| E2 | M | An entry can be saved with any one of game type, result, notes, a photo or a file. It cannot be saved empty. |
| E3 | M | `createdAt` and `updatedAt` are set by the app; the user never types them. `updatedAt` changes on every edit, including adding or removing an attachment or tag. |
| E4 | M | `playedAt` is optional. When unset, the entry's played time is `createdAt`. Setting it overrides sorting and display; clearing it reverts. The picker defaults to now, so correcting "we played this yesterday" is two taps. |
| E5 | M | Result and notes are plain multi-line text, no length limit in the UI. Markdown is not rendered in v1; it stays as typed. |
| E6 | M | Entries can be edited and deleted after saving. Delete shows an Undo for a few seconds rather than a confirm dialog. |
| E7 | M | An unsaved new entry is kept as a draft (survives an app switch, a reload, the phone sleeping) and is offered again on next open. |
| E8 | S | "Same game again" on an entry opens a new entry with that game type and tags filled in and everything else empty. |

### Game types

| ID | Pri | Requirement |
| --- | --- | --- |
| G1 | M | A game type is a name. Types seen before are suggested as you type, ordered by most recently used, then most used. With an empty field the list shows the last few used. |
| G2 | M | Typing a name that does not exist offers "Add *name*" in the same list. Choosing it creates the type and selects it, with no separate screen. |
| G3 | M | Matching ignores case, accents, punctuation and "&" versus "and", so "Hues & Cues" finds "Hues and Cues". Creating a type that matches an existing one only after this normalisation is blocked in favour of selecting the existing one. |
| G4 | M | Game types can be renamed and merged (all entries of A move to B). Both are in a small management list; neither is needed on the quick path. |
| G5 | M | The Notion import creates one game type per distinct "Game Name". |
| G6 | C | A game type can be archived to hide it from suggestions without touching old entries. |

### Tags

| ID | Pri | Requirement |
| --- | --- | --- |
| T1 | M | Tags are arbitrary short text, any number per entry. |
| T2 | M | Typing suggests existing tags; Enter or comma adds a new one. Same normalisation as G3, display keeps the first spelling used. |
| T3 | M | Tags can be renamed and merged, and a tag with no entries disappears. |
| T4 | S | Tags are independent of game type, but the recent tags used with the chosen game type are suggested first. |

### Attachments

| ID | Pri | Requirement |
| --- | --- | --- |
| A1 | M | One or more photos per entry, from the camera or the photo library. |
| A2 | M | One or more files per entry. Accepted: `.csv`, `.json`, `.html`, `.pdf`, `.md`, `.txt`. Anything else is refused with the list of what is accepted. |
| A3 | M | Photos are downscaled on add to a 2000 px long edge as JPEG (quality about 0.85) to protect storage. If the browser cannot decode the file (for example HEIC outside Safari), the original is stored unchanged and shown as a file with its name. |
| A4 | M | Files are stored unchanged. Size cap per file (proposed 10 MB) and a total warning (section 7). |
| A5 | M | Photos show as thumbnails in the entry, open full-screen, and can be removed. Files show name, type and size, and open or download. |
| A6 | M | Opening a file never runs its code. Text types (`.csv`, `.json`, `.md`, `.txt`) show as plain text. `.pdf` opens in the browser's viewer in a new tab. `.html` is shown as plain source or downloaded, never rendered in the app's origin ([ADR 0006](../adr/0006-worker-routes.md) notes the site shares one origin with the passkey accounts). |
| A7 | S | Photos can be added from the share sheet of the phone (Web Share Target), so a photo taken in the camera roll goes straight into a new entry. Android only in practice. |

### Browsing and finding

| ID | Pri | Requirement |
| --- | --- | --- |
| B1 | M | Home is a list of entries, newest played-time first. Each row: game type, result text (first lines), tags, a photo thumbnail if present, date. |
| B2 | M | Filter by game type and by tag (one or more tags, all must match), and by date range. |
| B3 | M | Text search over game type, result, notes, tags and file names. |
| B4 | M | The list stays fast and keeps its scroll position with several thousand entries (paged or windowed, not rendered all at once). |
| B5 | C | A count and a last-played date per game type in the game management list. |

### Data, backup and import

| ID | Pri | Requirement |
| --- | --- | --- |
| D1 | M | Data lives on the device in IndexedDB, with photos and files as Blobs. No server, no account ([ADR 0005](../adr/0005-browser-data.md)). |
| D2 | M | Export is one JSON file in the ADR 0005 envelope (`app: "score-flow"`, `schema`, `exportedAt`, `device`, `settings`) plus `gameTypes`, `entries`. Attachments are embedded as base64 inside their entry so the file is a complete backup. |
| D3 | M | Import validates the envelope, offers merge (default, by `id`, later `updatedAt` wins) or replace, as ADR 0005 requires. |
| D4 | M | Weekly backup reminder and "last backed up" beside the export button, per ADR 0005. This matters more here than for other pages: a phone that evicts site data takes the photos with it. |
| D5 | M | Request persistent storage once the first entry exists. |
| D6 | S | Export without attachments, for a small file that carries only the text. It is labelled as partial and does not reset the weekly reminder. |
| D7 | S | Import from a Notion CSV export (columns as in section 1). Photos are not in the CSV; the import tells the user that and keeps the row's text, tags and times. `createdAt` and `updatedAt` come from the CSV, not the import time. |
| D8 | C | Attach the Notion photos in bulk by choosing the exported image folder; files are matched by name. |

### Interface and platform

| ID | Pri | Requirement |
| --- | --- | --- |
| U1 | M | Installable PWA with icons, manifest and a service worker so it opens and works offline ([ADR 0002](../adr/0002-webpages.md) item 5 and 6; the app calls no network). |
| U2 | M | Phone first, one hand: the primary button and the fields of the quick path are reachable in the lower half of the screen. Usable on a laptop. |
| U3 | M | A button to start a new entry is always visible on the list. |
| U4 | M | Light and dark mode from a seeded palette ([ADR 0003](../adr/0003-look.md)). Plain copy, no decoration without a job ([ADR 0004](../adr/0004-interface.md)). |
| U5 | M | Touch targets at least 44 px; text readable at the system font size; labels on every control. |
| U6 | M | Single `#version` timestamp as the last element ([ADR 0002](../adr/0002-webpages.md) item 7). |

## 5. Data model

IndexedDB database `score-flow:db`. Every record has `id` (UUID), `createdAt` and `updatedAt` as epoch milliseconds, `offset` (minutes from UTC where the user was) and `deviceId`, per [ADR 0005](../adr/0005-browser-data.md) item 5.

```
gameTypes   { id, name, key, createdAt, updatedAt, lastUsedAt, useCount, archived? }
entries     { id, gameTypeId?, result, notes, tags: [string], playedAt?,
              createdAt, updatedAt, offset, deviceId,
              eventId?,                      // reserved: league or bracket, see section 10
              extra? }                       // reserved: per-game fields, section 9, and match details, section 10
attachments { id, entryId, kind: "photo" | "file", name, mime, size,
              blob, width?, height?, createdAt }
settings    { key, value }                   // lastBackupAt, deviceLabel, remindAfter
drafts      { id: "new", ...entry fields, attachments }
```

Notes:

- `key` on a game type is the normalised name from G3, the unique index that makes "Hues & Cues" and "Hues and Cues" one type.
- `tags` are stored on the entry as display strings; a derived tag index (`key` to display, count) is rebuilt in memory. Tags have no table because renaming or merging one is a rewrite of the entries that hold it, and that is rare.
- The displayed time of an entry is `playedAt ?? createdAt`. The list is indexed on that value.
- Attachments are a separate store so a list query never loads blobs. Thumbnails are generated at add time (about 320 px) and stored on the attachment as `thumb`.
- `extra` and `eventId` are ignored in v1. `extra` is a free JSON object, the hook for sections 9 and 10; `eventId` will point at an `events` store that does not exist yet. Neither costs anything now, and no migration is needed to start using them. Unknown keys must survive import, export and edit.
- Export schema 1: `{ app, schema, exportedAt, device, settings, gameTypes, entries }` where each entry carries `attachments: [{ id, kind, name, mime, size, dataBase64 }]`.

## 6. Key flows

### Quick entry (the main path)

```
Open app ──▶ [New entry] ──▶ Game type ▢  (recent list shown, type to filter)
                              Result    ▢  (multi-line)
                              [Save]
                              ─ Add details ▾  (collapsed)
                                  Photo · File · Notes · Tags · Played at
```

1. Opening the app lands on the list with New entry within reach. If a draft exists, the list's top shows "Continue draft" before anything else.
2. The game type field takes focus. Tapping it with no text lists the last few used games; typing narrows it; "Add *name*" appears when nothing matches.
3. Result is the second field. Save returns to the list with the new entry on top.
4. "Add details" is a single disclosure holding photo, file, notes, tags and played-at. It stays collapsed on a new entry and opens on its own on an existing one that has details.
5. The photo button sits outside the disclosure, next to Save, because a photo of the scoresheet is the most common extra.

Saving is never blocked by a missing field (E2), and the draft (E7) is written as the user types, so leaving mid-game loses nothing.

### Add a photo

Photo button, then the system picker (camera or library, multiple). Each image is decoded, downscaled and thumbnailed in the background. The entry shows a placeholder tile until it is ready; Save does not wait on it, and a failure shows on its tile with Retry and Remove.

### Edit later

Tap an entry to see it whole: all text, photos, files, tags, times. "Played" shows the override if set, otherwise created time. Edit opens the same form as new, fully expanded.

### Back up and restore

Settings holds Export, Import, last backup time and the device label. The reminder banner follows ADR 0005 item 4. Import shows what it will add or change before writing.

### Notion import (D7)

User exports the Notion database as CSV and chooses the file. The app maps columns by header name (Game Name, Tags, Created At, Updated At, Score/Result Data, Notes), shows a count and the first few rows, and merges. A row's `id` is derived from its Notion row (title plus `createdAt`) so importing the same CSV twice is idempotent. The Notion date text ("November 17, 2026 7:42 PM") is parsed as local time.

## 7. Constraints and risks

| Risk | Consequence | Response |
| --- | --- | --- |
| Photos are large and browsers evict or cap site data. iOS Safari can clear storage for sites not used for a while. | Lost scoresheet photos. | Downscale (A3), `storage.persist()` (D5), prominent weekly backup (D4), show storage used and quota in settings. |
| A full export with base64 photos can reach hundreds of MB. JSON is one file with no streaming. | Export fails or is slow on a phone. | Cap per-attachment size, warn when the export would exceed about 150 MB, offer D6, and build the file with a `Blob` from parts rather than one giant string. Revisit with a zip, which would need its own decision since ADR 0005 allows only one JSON format. |
| HEIC cannot be decoded outside Safari. | The Notion photos (HEIC) do not show on Chrome or Android. | A3 fallback to store unchanged and offer download. Converting HEIC would need a third-party decoder, which ADR 0002 and the no-build rule discourage. |
| An uploaded HTML file could contain script. | Script runs in the `junk.tomhummel.com` origin, which holds passkey sessions. | A6: never render it in the origin. |
| Free-text game names drift ("Hues and Cues", "hues & cues", "Hues n Cues"). | History splits across spellings. | G3 normalisation, G4 merge. |
| Everything is on one device. | No cross-device view. | Accepted for v1; export and import is the sync. |

## 8. Design decisions

Each is a place where the requirements left a real choice. They are proposals; the ones that narrow a repo ADR should become the project's own ADRs under `web/score-flow/adr/` (the same pattern as Deckard) when the build starts.

1. **Local-first, no server.** Matches how the owner already uses it, needs no account, works offline, and keeps photos off the shared D1 (ADR 0007 would need its own ADR for R2). Cost: no sync.
2. **One game-type picker that creates on the fly** instead of a managed list. Managing lives behind a settings page so the entry form has one control for both choosing and adding.
3. **Text results.** Parsing "Nee 22 d. Otto 14, Nino 13, tom 12" would make stats possible and every other game's format impossible. Structure arrives with section 9, per game type, optionally.
4. **Attachments in IndexedDB, embedded in the JSON export.** Honours ADR 0005's single JSON format at the price of a large file.
5. **`playedAt` as an override, not a replacement.** `createdAt` stays the honest record of when the entry was made; sorting uses `playedAt ?? createdAt`.
6. **Drafts as a first-class store.** The product's main risk is a distracted user; losing a half-entered result is the failure to design out.
7. **Events wrap entries.** A league or bracket is a container around ordinary entries, so the quick path never changes and v1 data stays valid.
8. **No third-party code.** Image resizing uses `createImageBitmap` and canvas; the picker is a native `<input type="file">`; there is no framework requirement. This follows ADR 0001's no-build rule. A small vanilla module split (`app.js`, `db.js`, `ui.js`) is enough.
9. **Identity icon.** ADR 0004 gives each project one emoji chosen by its owner. To be chosen; the PWA icons are rendered from it by `make-icons.mjs`.

## 9. Extension: game-specific fields (not v1)

Later, a game type can carry a small template: a few named fields, each of text, number, player list or checkbox, shown in the entry form below the result when that game is chosen and stored in the entry's `extra`. The result and notes fields stay and stay optional, so a game with a template is never slower to log than one without.

Rules to keep it from becoming the main product:

- Templates are created from an existing entry ("Add fields for this game"), never as a prerequisite.
- Entries made before a template existed remain valid and unchanged.
- Nothing computed from `extra` is required for the app to work; any stats are a view over it.

Likely first candidates, only if wanted: a ranked player list with scores (covers most games, and would make "who won most" possible), and a rounds table.

## 10. Extension: brackets and leagues (not v1)

Planned for later. The idea is that a bracket or a league is a **container for entries**, not a new kind of thing to log. Each match is still an ordinary entry made in the quick flow; the container adds structure around them.

- **Event.** A new `events` store: `{ id, kind: "league" | "bracket", name, gameTypeId?, tags, startedAt, endedAt?, participants: [string], config, createdAt, updatedAt }`. An entry belongs to at most one event through `eventId`, and keeps its own game type, result, photos and notes. Deleting an event leaves its entries.
- **League.** A named season with participants. Matches are entries in the event. Standings are a view computed from them, with a points rule in `config` (for example 3 for a win, 1 for a draw). A schedule of expected matches is optional.
- **Bracket.** Participants are seeded into single elimination first; double elimination and round robin come after. The bracket is a set of match slots. Filling a slot creates an entry with the round and slot in `extra`; the winner advances to the next slot.
- **Match details.** `extra` carries `{ round, slot, home, away, score: [n, n], winner }` for entries in an event. The result text stays, so a match can still be logged as a sentence.

What this needs that v1 deliberately avoids:

1. **Structured results.** Standings and advancement need to know who played and who won. Section 9's ranked player list is the base. For an entry in an event the form asks for the two sides and a score, with the result text still optional.
2. **Participants.** A name list per event first. A shared list of people across events only if the typing becomes tedious (open question 5).
3. **Views.** An event page with its entries, standings or bracket, and a way to start a match from a slot or fixture.

Rules to keep the quick path fast:

- Event entry is optional. Logging a game outside any event is unchanged, and a match played first can be added to an event afterwards.
- Entries made before an event existed remain valid; "Add to event" attaches them.
- Standings and brackets are computed from entries, not stored, so editing a past result corrects everything downstream. A bracket stores only its seeding and slot layout.
- Export includes `events` in a schema bump with an upgrader; older files import with no events.

## 11. Build plan

| Milestone | Contents | Requirements |
| --- | --- | --- |
| 1. Quick log | Entry form, game type picker with create-on-the-fly, list, edit, delete with undo, drafts, `playedAt`, IndexedDB, PWA shell with icons and offline. | E1-E7, G1-G3, B1, D1, U1-U6 |
| 2. Attachments | Photos with downscale and thumbnails, files with type allow-list and safe viewing. | A1-A6 |
| 3. Backup | Export, import (merge, replace), reminder, persist, storage meter. | D2-D5 |
| 4. Find | Filters, search, tag and game management (rename, merge). | B2-B4, G4, T1-T3 |
| 5. Bring in the past | Notion CSV import, optional bulk photo match. | D7, D8 |
| 6. Polish | Same game again, partial export, tag suggestions by game, share target. | E8, D6, T4, A7 |
| Later | Per-game fields (section 9), then leagues, then brackets (section 10). | |

Milestone 1 plus a hand-made backup replaces the Notion database; the rest can follow while it is in use.

## 12. Testing

- Unit tests for the pure parts: name normalisation (G3), tag normalisation, `playedAt ?? createdAt` ordering, export envelope build and the schema upgrader, merge by `id` with later `updatedAt`, Notion CSV mapping and date parsing.
- Round trip: export a database with photos and files, import into an empty one, compare.
- Manual on a phone: the quick path is under ten seconds; airplane mode; add a camera photo and an HEIC from the library on Safari and Chrome; add each accepted file type; open an `.html` file containing a script and confirm nothing runs.
- Follow the repo's own checklists: [`new-webpage`](../skill/new-webpage/SKILL.md) for the page, [`browser-data`](../skill/browser-data/SKILL.md) for backup, and register the page in `web/index.html` and in `COPIES` in `skill/browser-data/scripts/sync-copies.mjs`.

## 13. Open questions

1. **Identity emoji** for icon and header.
2. **Attachment size limits:** is 10 MB per file and a 150 MB export warning right for you?
3. **Is a zip export acceptable** when a JSON with base64 photos gets too big? It needs a deviation from ADR 0005's single JSON format.
4. **Do old Notion photos matter?** The export keeps only the filename and HEIC original; D8 is only worth building if you want them in the app.
5. **Players:** do you want a list of people you play with (for suggestions in free text), or does that belong in the section 9 extension? Leagues and brackets (section 10) will need one.
6. **Markdown notes:** show rendered or as typed? v1 assumes as typed.
