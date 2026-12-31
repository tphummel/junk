---
name: new-show-journal
description: Add a journal page for a favorite TV show to the junk repo, or change an existing one: an episode guide for every season with cast and synopses, plus your viewings, ratings, tags and notes. Use when asked to start a journal for a show, to refresh a show's episode data, or to change what show journals do. Only for the few shows the owner returns to; one-time watches stay in Yamtrack.
metadata:
  version: "1.0.0"
---

# Show journals

Decisions: [ADR 0011](../../adr/0011-show-journals.md). A show journal is a webpage ([`new-webpage`](../new-webpage/SKILL.md), [ADR 0002](../../adr/0002-webpages.md)) that keeps its data in the browser ([`browser-data`](../browser-data/SKILL.md), [ADR 0005](../../adr/0005-browser-data.md)). Friends (`web/friends/`) is the first.

## Is this show a journal?

Only a show the owner says they return to, the few that earn a service of their own. A show watched once belongs in Yamtrack in the homelab. If it is not clear which this is, ask before building anything.

## What a show gets

| File in `web/<show>/` | Whose | Notes |
| --- | --- | --- |
| `data.js` | generated | The show, main cast, seasons and regular episodes from TVmaze. Never edited by hand. |
| `app.js`, `logic.js`, `storage.js`, `sw.js` | shared | Identical in every show; copied from [`template/`](template/). Never edited in a show. |
| `browser-data.js` | shared | Copied from `skill/browser-data/` (listed in its `COPIES`). |
| `index.html`, `manifest.webmanifest`, icons | the show's | Made once from [`template/`](template/); edited in service after. |

## Start a show

1. **Branch** (the session's branch is fine) and pick the folder name: the show's name in lowercase kebab-case (`friends`, `the-office`). It is also the app name in backups, so it never changes.
2. **Find the TVmaze id** in the show's page URL (`https://www.tvmaze.com/shows/431/friends` is 431). Your network must allow `api.tvmaze.com`; if it does not, ask for it (`update_environment`). Node's `fetch` ignores the proxy unless `NODE_USE_ENV_PROXY=1` (the scaffold sets it).
3. **Scaffold.** Takes a few minutes: one request per episode for guest casts.
   ```sh
   node skill/new-show-journal/scripts/scaffold.mjs <show> "<Title>" <tvmaze-id> <emoji> [--seed #RRGGBB]
   ```
   It writes `data.js`, `index.html` with a random-seed palette checked at 4.5:1 in both modes ([ADR 0003](../../adr/0003-look.md); the seed is recorded in the page), and the manifest, and adds the show to `SHOWS` in [`scripts/sync-copies.mjs`](scripts/sync-copies.mjs).
4. **Copy the shared code, icons and register.**
   ```sh
   # add { to: "web/<show>/browser-data.js", mode: "file" } to COPIES in skill/browser-data/scripts/sync-copies.mjs, then:
   node skill/browser-data/scripts/sync-copies.mjs
   node skill/new-show-journal/scripts/sync-copies.mjs
   node skill/new-webpage/scripts/make-icons.mjs <show> <emoji> '#111111'
   ```
   Raise the `COPIES.length` count in `api/browser-data.test.mjs` by one. Add one `<li>` under *Show journals* in `web/index.html`, in alphabetical order, as in [`new-webpage`](../new-webpage/SKILL.md) step 5.
5. **Check.** `npm test && npm run typecheck`. Serve `web/` and open `/<show>/`: browse, add a viewing, rate, tag, add and edit a note, search, export, delete everything, import, reload, go offline and reload, and look at both color schemes. The test `api/show-journal.test.mjs` covers the data, the logic, the service worker file list and that the copies are current; a new show is picked up from `SHOWS`.
6. **Version string.** Rewrite `#version` in the show's `index.html` ([ADR 0002](../../adr/0002-webpages.md)).

## Change shared behavior

Edit `template/*.js`, run `node skill/new-show-journal/scripts/sync-copies.mjs`, run the tests, and rewrite `#version` in **every** show's `index.html` in the same commit. A test fails while any copy is out of date. Never edit a show's copy.

Changes to the record shapes follow [ADR 0005](../../adr/0005-browser-data.md): add fields and keep `schema`, or bump `SCHEMA`, fill in `upgrade` in `logic.js`, and keep importing every older file.

Per-show changes (look, wording, a show-only feature) go in that show's `index.html`. Something two shows want belongs in the template.

## Refresh a show's data

```sh
NODE_USE_ENV_PROXY=1 node skill/new-show-journal/scripts/fetch-tvmaze.mjs <show> <tvmaze-id>
```

Review `git diff web/<show>/data.js` (one episode per line). Episode ids are `s01e01` from season and episode numbers, so a refresh keeps every journal record attached. Rewrite `#version`. A gap in the data (a missing guest, a thin synopsis) is fixed upstream on TVmaze, not by hand here.

## Data file shape

```js
export default {
  app, title,                          // app is the folder name
  source: { name, url, licence, licenceUrl },
  network, premiered, ended,           // YYYY-MM-DD
  cast: [[person, character], …],     // main cast
  seasons: [{ number, premiere, finale, episodes: [
    { id: "s01e01", number, title, aired, minutes, synopsis, guests: [[person, character], …] },
  ] }],
};
```

## Backup file shape

`{ app, schema: 2, exportedAt, device, settings, episodes, viewings, notes }`. `settings` is `{ services?: string[], defaultService?: string }`, left out when empty; they live in `localStorage` as `<app>:services` and `<app>:defaultService`. `episodes` holds one record per episode that has tags (`id` is the episode id). Schema 1 also had a `rating` there; `parseBackup` and the page's start-up move it onto a viewing with `migrateRatings`. Viewings and notes have their own `id`, `episode`, `at`, `offset`, `updatedAt`, `deviceId` and, once removed, `deleted: true`; a viewing may also have a `rating` (1 to 10) and a `service`. Everything merges by `id`, the later `updatedAt` wins.

## Navigation

Browse, Journal, Search and Settings, in that order. Browse is the seasons and episodes; Settings holds the services (add, remove, choose the default), backup and the device name. Search holds every way of finding episodes: its filters live in the address (`#/search?tag=holiday&sort=best`), and tag chips, guest names and services link to it. The old `#/rankings`, `#/tags`, `#/tag/<tag>` and `#/service/<service>` addresses still open Search with the matching filters. Journal shows the list or the calendar of viewings. A new way to find or filter episodes is a new filter in `findEpisodes` (`logic.js`), not a new nav item.

## Interface rules for these pages

- The look is the page's own palette and plain structure ([ADR 0004](../../adr/0004-interface.md)): headings, rules and space, no cards.
- Emoji carry meaning and keep it: ✅ watched, ⭐ rated, 📝 has notes, each with words for screen readers. The show's emoji is the page icon and appears once in the header.
- The footer credits TVmaze and its licence (required by CC BY-SA 4.0). It is the only mention of where content came from.
- No location is recorded; the Settings view says so.
- Wording is about the show and the person's journal, never about how the page was built.

## Offline

The shared `sw.js` saves every file listed in its `PRECACHE` on the first visit and serves from those copies, refreshing in the background; an update shows on the next open. A new file the page loads must be added to `PRECACHE` in the template (a test checks the list), and `VERSION` raised when a file is removed or renamed. The page must make no network requests of its own; a test checks that.

## Known limits

- Only regular, numbered episodes are kept. Specials and a season zero are left out until a show needs them.
- The main cast shown on an episode is the show's cast, not checked per episode.
- A rating (1 to 10) belongs to a viewing; an episode's rating, used by search and rankings, is its latest rated viewing's, and an episode with no viewing cannot be rated. A rank is the rating's order; there is no manual drag-to-order.
- A viewing is a date and an optional service. Who watched with you goes in a note or a tag.
- A service can be removed only while no viewing uses it. Services that differ only in capital letters are one service.
