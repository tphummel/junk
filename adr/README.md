# Architecture decision records

How the site (`web/`), API (`api/`) and Docker image projects are built and shipped. Read these before changing them; they exist so parallel sessions make the same choices.

| # | Decision |
| --- | --- |
| [0001](0001-web-styling.md) | Each webpage gets its own random-seed palette, in light and dark mode, with contrast checked per mode |
| [0002](0002-no-web-build-step.md) | No build step for `web/`; what is committed is what is served |
| [0003](0003-webpages.md) | How a static webpage is structured, linked and migrated |
| [0004](0004-apis.md) | How an API is structured, validated, tested and given state |
| [0005](0005-cloudflare-workers-deployment.md) | `web/` and `api/` deploy to Cloudflare as one Worker through Workers Builds; previews per branch; config in `wrangler.jsonc` |
| [0006](0006-docker-image-projects.md) | Docker image projects: one folder and workflow each, tested then built, tagged by metadata-action, pushed to GHCR; no deploy from the repo |
| [0007](0007-web-icons-and-offline.md) | Superseded by 0008: icons, manifest and service worker for self-contained pages only |
| [0008](0008-pwa-for-all-offline-for-self-contained.md) | Every webpage ships icons and a manifest so it installs; only pages with no external dependencies add a service worker and work offline |
| [0009](0009-style-sheets.md) | Style sheets: a named, hand-designed look in `web/styles/<name>/` with a sheet other pages can link and a storybook page that documents it |
| [0010](0010-page-version-string.md) | Every webpage shows a version string (an ISO UTC timestamp to the second, `2026-11-22T14:37:09Z`) in `#version` at the end of the page, rewritten by hand with any change to the page |
| [0011](0011-web-project-data-management.md) | Browser-stored page data: one JSON export/import format, a weekly backup reminder with last backup time, an `id`, time and UTC offset on each record, and location opted into through the browser's permission prompt where the use case needs it |
| [0012](0012-d1-storage.md) | Stateful APIs use one D1 database (`DB`) with feature-prefixed tables, numbered migrations applied before every deploy, and a separate preview database |
| [0013](0013-passkey-authentication.md) | Passkey accounts for junk.tomhummel.com in the existing Worker: server-side sessions, two active passkeys, backup codes, and server-rendered `/account/` pages |
| [0014](0014-worker-rendered-pages.md) | The Worker may render HTML at `/<name>/` (outside `/api`) for session-dependent pages: escaped by construction, `no-store`, POST-redirect-GET with cross-site write checks; partly supersedes 0004 and 0005 |
| [0015](0015-requiring-sign-in.md) | An `api/` route requires sign-in with one line, `app.use("*", requireUser)`: 401 JSON if signed out, identity in `c.get("auth")`, never cached, no CORS, cross-site writes refused; authentication only, authorization is each API's job; partly supersedes 0004 item 5 |
| [0016](0016-owner-scoped-data.md) | Per-user data: ownership is the authorization (owner from `user.id` only, look up by owner and id, 404 for others), stored in shared D1 or a Durable Object per user, and every app must register export and delete for the account's Your data page; extends 0012 and 0015 |
| [0017](0017-interface-restraint.md) | Interface restraint (proposed): every animation, badge, gradient and border must communicate state or hierarchy; no eyebrows, fake status badges, blur or glow, nested cards; emoji only as a project's identity icon; a checklist before finishing |
| [0018](0018-interface-copy.md) | Interface copy (proposed): plain nouns and verbs about the user's task; no marketing voice, no leaked stack or brief, user's words for labels, no hint repeating a button |

## Adding one

1. Take the next number and write `NNNN-short-name.md` with Status, Date, Context, Decision, Consequences and Alternatives considered.
2. Status is `Proposed`, `Accepted` or `Superseded by NNNN`.
3. Don't change an accepted decision: write a new ADR that supersedes it, and update the old one's status.
4. Add it to the table above.
