# 0011: Show journals: a guide and a viewing journal for a favorite show

- Status: Accepted
- Date: 2026-12-29

## Context

A few shows are rewatched for life and deserve a home of their own. One-time watches stay in Yamtrack in the homelab. A show journal is a webpage ([ADR 0002](0002-webpages.md)) keeping its data in the browser ([ADR 0005](0005-browser-data.md)). Procedure: the [`new-show-journal` skill](../skill/new-show-journal/SKILL.md).

## Decision

1. **Favorites only.** Build one only when the owner says the show is one they return to. Ask first.
2. **One page per show:** `web/<show>/`, under *Show journals* on the index.
3. **Reference data is fetched, not written.** `data.js` (cast, and every regular episode with air date, synopsis and guest cast) comes from TVmaze by `fetch-tvmaze.mjs` and is committed. Episodes are in air order. The footer credits TVmaze and its licence (CC BY-SA 4.0), the one mention of a source ([ADR 0004](0004-interface.md)).
4. **The journal is the person's:** viewing dates with an optional service (chosen from the person's own list, with a default they pick) and an optional 1 to 10 rating, free-form tags and dated notes. A rating belongs to a viewing; an episode's rating is its latest one. Services are not tags. The nav is Browse (seasons and episodes), Journal (a list and a calendar of viewings), Search and Settings (services and the default, backup, this device). Search filters by words, season, tag, guest cast, service, watched, rating and notes, and sorts, with the filters in the address; every tag, guest name and service links to it. Pick an episode at random from the home page.
5. **Shared code, per-show data.** `app.js`, `logic.js`, `storage.js` and `sw.js` are identical in every show. The reference copy is `skill/new-show-journal/template/`; a script writes each copy and a test fails when one is stale. `index.html`, manifest and icons belong to the show.
6. **Backup:** the app name is the folder name; the file (schema 2) has `episodes` (tags), `viewings` (with their rating) and `notes`; `settings` holds the services and the default. A merge unions the services and keeps this device's default; replace takes the file's. Records merge by `id`, later `updatedAt` wins, and removal sets `deleted` so an old backup cannot restore it. Episode ids (`s03e05`) survive a data refresh. No location is recorded. Schema 1 files, which rated the episode, still import: the rating moves onto its latest viewing.
7. **No network after the first visit.** The service worker saves every file on first load, serves from the copies and refreshes them in the background. The page makes no requests.

## Consequences

- A new show is one scaffold run and a palette. A shared-code fix reaches every show after a sync and a `#version` rewrite in each.
- Data is as good as TVmaze's; gaps are fixed there and refetched. Episode pages list the show's main cast, unchecked per episode. Specials are not kept.
- An update shows on the second open.

## Alternatives considered

- **Every show here:** Yamtrack covers one-time watches.
- **One page for all shows:** one bad refresh hits every journal.
- **Fetch in the page:** breaks offline use.
- **Write the guide by hand:** slow, wrong in services, never refreshed.
