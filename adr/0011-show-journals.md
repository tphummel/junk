# 0011: Show journals: a reference guide and a viewing journal for a favorite show

- Status: Accepted
- Date: 2026-12-29

## Context

A few shows are watched again and again, and deserve a home of their own: an episode guide that does not change, and a journal of what you thought each time. One-time watches do not; they stay in the Yamtrack instance in the homelab. Each journal is a webpage ([ADR 0002](0002-webpages.md)) that keeps its data in the browser ([ADR 0005](0005-browser-data.md)). The procedure and templates are in the [`new-show-journal` skill](../skill/new-show-journal/SKILL.md).

## Decision

1. **Only for favorites.** A show gets a journal when the owner says it is one of the few they return to. Other shows are tracked in Yamtrack. Ask before building one.
2. **One page per show:** `web/<show>/`, `<show>` in lowercase kebab-case, listed under *Show journals* on the index.
3. **Reference content is evergreen and fetched, not written.** `data.js` holds the show, its main cast, every season and every regular episode (title, air date, runtime, synopsis, guest cast), written by `fetch-tvmaze.mjs` from [TVmaze](https://www.tvmaze.com/api). It is committed; the page never calls TVmaze, so the page stays self-contained and works offline. Nothing in it is typed from memory. The page credits the source and its licence (CC BY-SA 4.0) in its footer; that credit is the one mention of where content came from ([ADR 0004](0004-interface.md) item 8).
4. **The journal is the person's own:** viewings (dates), a rating of 1 to 10 per episode, free-form tags, and any number of dated notes. The ranking is the ratings in order, equal ratings sharing a rank. Search covers reference text and the person's own tags and notes. Browse by season, episode, tag and rating.
5. **Identical code, per-show data.** `app.js`, `logic.js` and `storage.js` are the same in every show: they read the show's name and shape from `data.js`. The reference copy is `skill/new-show-journal/template/`; each show carries copies written by `sync-copies.mjs` and checked by a test ([ADR 0002](0002-webpages.md) item 2). `index.html` (palette, title, icon), manifest, service worker and icons belong to the show and are edited there.
6. **Data format.** App name is the show's folder name. The backup file has `episodes` (one record per episode with `rating` and `tags`, `id` the episode id such as `s03e05`), `viewings` and `notes`. Every record merges by `id`, the later `updatedAt` wins, and a viewing or note is removed by setting `deleted` so an older backup cannot bring it back. Episode ids come from season and episode numbers and do not change when `data.js` is refreshed. No location is recorded.
7. **Offline.** The page ships a service worker that caches its own files, since it has no external dependencies.

## Consequences

- A second show costs one scaffold run and one palette, not a rewrite; a fix to the shared code reaches every show by running the sync script and rewriting each page's `#version`.
- Episode data is as good as TVmaze's. It can have gaps (a missing guest, a one-line synopsis) and is corrected upstream, then fetched again. The main cast shown on an episode page is the show's, not checked per episode.
- Deleting is a record, not an erasure, so a backup keeps deleted viewings and notes. "Delete everything" does remove them from the device.
- Shows with unusual structure (specials, a season zero, episodes with no number) are out of scope until one is needed; the fetch script keeps only regular, numbered episodes.

## Alternatives considered

- **Track every show here.** Yamtrack already does this for one-time watches, with a better catalog and sync.
- **One page for all shows.** One bad data refresh or schema change would touch every journal, and a show could not move to a site of its own.
- **Fetch episode data in the page.** Needs the network, breaks offline use and sends what the person looks at to a third party.
- **Write the episode guide by hand.** Slow and wrong in places, with no way to refresh it.
