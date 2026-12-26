# 0002: How webpages are built

- Status: Accepted
- Date: 2026-12-07
- Updated: 2026-12-17, code is shared only as generated per-page copies

## Context

`web/` holds many small, unrelated pages at `https://junk.tomhummel.com/<name>/`, written by different people and agent sessions. They are often used from a phone or a home-screen icon. The rules below keep them independent and alike enough to maintain. The procedure and templates are in the [`new-webpage` skill](../skill/new-webpage/SKILL.md).

## Decision

1. **One directory per page:** `web/<name>/index.html`, `<name>` in lowercase kebab-case.
2. **Self-contained.** Everything a page needs is in its directory, referenced relatively. It imports from no other page and has no shared layout or navigation, except style sheets ([ADR 0003](0003-look.md)). Code is shared only as a copy kept in each page, written by a script from one reference file and checked by a test; a page never loads another page's or a shared file at runtime. The first such code is [`skill/browser-data/browser-data.js`](../skill/browser-data/browser-data.js) ([ADR 0005](0005-browser-data.md)). Link to other pages and APIs with root-absolute paths. Only served files go in `web/`; tests live in `api/`.
3. **Registered.** One `<li>` in `web/index.html` under its class heading (the groups on the index: Video game trackers, Dice games, Fidgets and so on), in alphabetical order, with extra links (`api`, image) on the same line.
4. **Paired API.** A page with an API uses the same `<name>` for `web/<name>/` and `api/<name>.ts` and calls it by same-origin path ([ADR 0006](0006-worker-routes.md)).
5. **Installable.** Every page but the index ships `icon.svg`, `apple-touch-icon.png` (180px), `icon-192.png` and `icon-512.png`, rendered from one emoji by `make-icons.mjs`; a manifest scoped to `/<name>/` using the page's palette; and the matching `<head>` tags.
6. **Offline only when self-contained.** A page that calls no API or other origin and loads no CDN code ships a service worker that caches its own files. Any other page ships none, since a cached shell would only show errors. A page that gains such a dependency first deploys a worker that unregisters itself, then deletes the file.
7. **Version string.** `<small id="version">` is the last element, holding an ISO 8601 UTC timestamp to the second (`2026-11-22T14:37:09Z`). Whoever changes anything a visitor could notice rewrites it by hand in the same commit.
8. **Migrating from the blog:** copy files unchanged, then make only the edits needed here, each stated in its commit message. Redirects are Cloudflare rules, not repo files.
9. **No double-tap zoom, on installable pages.** A page with a manifest (every page but the index, item 5) sets `html { touch-action: manipulation; }` in its own CSS, so quick repeated taps in games and counters do not zoom, while pinch and browser zoom still work. Pages that are not apps (the index, style sheet storybooks, Worker-rendered pages, Docker apps) leave browser behavior alone, and slide decks set `touch-action: none` instead ([ADR 0010](0010-slide-decks.md)).
10. **Older pages are exempt** from any rule added after they were written, until next modified.

## Consequences

- A page can be added, moved or deleted without touching another, apart from its index line.
- Boilerplate repeats across pages. `web/index.html` is a registry that parallel sessions conflict on; keep both entries. A forgotten entry leaves an unlisted page.
- Nothing in CI checks any of this. A change that forgets the version string looks identical to the one before; two branches touching a page conflict on the version line (take either, write a fresh one). A squash merge keeps the branch's last string, so it identifies the work, not the deploy.
- Shared code costs a copy in every page that uses it. Changing the reference file changes all of them, so each of those pages needs its `#version` rewritten in the same commit, and the test that checks the copies fails until the script has been run.
- An installed network-bound page opens, then shows the browser's error offline.

## Alternatives considered

- **A generated index or shared layout.** Needs a build step or couples pages.
- **A worker on every page.** Caches shells that cannot work offline.
- **A shared script served from one path, like the style sheets.** Pages deployed earlier depend on it, so the path must be versioned and frozen, and a page can only move to a site of its own by vendoring the file and rewriting its imports. Pages with an inline script would have to become modules. Style sheets get away with it because they are data, not logic.
- **A commit hash or git hook for the version.** A commit cannot contain its own hash, and hooks are local-only.
