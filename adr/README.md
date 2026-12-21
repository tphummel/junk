# Architecture decision records

How the site (`web/`), API (`api/`) and Docker image projects are built and shipped. Read these before changing them; they exist so parallel sessions make the same choices. Each is under about 500 words and states the current rule; step-by-step detail lives in the [`skill/`](../skill/) files and folder READMEs they link.

| # | Decision |
| --- | --- |
| [0001](0001-site-delivery.md) | One Worker serves `web/` and `api/`; no build step for `web/`; Workers Builds deploys, previews per branch, config in `wrangler.jsonc`; CI checks only |
| [0002](0002-webpages.md) | A webpage is one self-contained directory, registered in the index, installable, offline only if self-contained, with a hand-rewritten `#version` timestamp |
| [0003](0003-look.md) | Each page gets a random-seed palette in light and dark mode with contrast checked, in flat sparing color; named hand-designed style sheets are the one shared exception |
| [0004](0004-interface.md) | Every visual element must communicate state or hierarchy; plain copy about the user's task; emoji only as a project's identity icon |
| [0005](0005-browser-data.md) | Browser-stored data: one JSON export and import format, weekly backup reminder, record ids and times, opt-in location |
| [0006](0006-worker-routes.md) | Worker routes: JSON APIs and session-dependent rendered pages; public by default, sign-in with one line, cross-site writes refused |
| [0007](0007-server-data.md) | Server data: one D1 database with migrations the Worker applies; per-user data owner-scoped, exportable and deletable, capped |
| [0008](0008-accounts.md) | Passkey accounts for the whole site: server-side sessions, unlock for sensitive actions, backup codes |
| [0009](0009-docker-images.md) | Docker image projects: one folder and workflow each, tested then built, tagged by metadata-action, pushed to GHCR |
| [0010](0010-slide-decks.md) | Slide decks: one `web/decks/<name>/` folder with a single-file `index.html` and a `bottom.html` bar of widget slots, no third-party code, a random seed at 7:1 contrast in one mode |
| [0011](0011-guest-profile.md) | Guest free play (demo/kiosk) mode: a ghost icon on opting-in pages lifts daily limits, writes nothing to the owner's data or main export, and keeps any usage record separate |

## Adding or changing one

1. Statuses are `Proposed`, `Accepted` or `Superseded by NNNN`.
2. While a decision still holds, edit the ADR in place, in the same change as the code or skill that depends on it. Supersede it with a new ADR only when you reverse it.
   When an in-place edit changes what the ADR requires (not a typo or a clearer sentence), add or replace an `Updated: YYYY-MM-DD, what changed` line under `Date`. Git has the detail; the line tells a reader the text has moved since it was first accepted.
3. Keep each ADR to about 500 words of Context, Decision, Consequences and Alternatives. Move procedures, templates, limits and recipes to a skill or a README next to the code.
4. Take the next number, `NNNN-short-name.md`, and add it to the table above.
5. A project's own decisions go in `web/<name>/adr/` with their own numbering, narrowing these and never overriding them (see [`web/deckard/adr/`](../web/deckard/adr/README.md)).

## Numbers before 2026-12-07

In December 2026 eighteen ADRs were consolidated into the nine above. Old commit messages and PRs use the old numbers; git history has the old text.

| Old | Now | Old | Now |
| --- | --- | --- | --- |
| 0001 web styling | 0003 | 0010 version string | 0002 |
| 0002 no build step | 0001 | 0011 browser data | 0005 |
| 0003 webpages | 0002 | 0012 D1 storage | 0007 |
| 0004 APIs | 0006 | 0013 passkeys | 0008 |
| 0005 deployment | 0001 | 0014 rendered pages | 0006 |
| 0006 Docker images | 0009 | 0015 requiring sign-in | 0006 |
| 0007, 0008 icons, PWA, offline | 0002 | 0016 owner-scoped data | 0007 |
| 0009 style sheets | 0003 | 0017, 0018 interface restraint, copy | 0004 |
