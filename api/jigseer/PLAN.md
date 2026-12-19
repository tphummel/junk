# Jigseer on Cloudflare: move the Docker app into the junk Worker

Status: phase 1 built (status, health, schema), plus the realtime room and the write limit. Reconciled with `main` on 2026-12-19, after the ADRs were consolidated; section 3 lists what no longer fits and needs your decision.

Scope, as decided:
- **Hosted, no accounts.** A puzzle is named by a random UUID that replaces the old short code. Anyone holding the link can add and edit its data, but nobody can delete a puzzle through the app. No paid plans.
- **Hangs off junk.** It is served at `https://junk.tomhummel.com/jigseer/` by the existing `junk` Worker, not a separate Worker or hostname.
- **No admin.** `/admin` and the SQLite download are dropped, not ported.
- **Starts empty.** No data migration from the Fly app.
- **`jigseer/` stays.** The self-hosted Docker image (PHP, SQLite, GHCR workflow, `fly.toml`) remains in the repo and is not retired. The hosted app is a separate project, `api/jigseer.ts` and `api/jigseer/`, that reimplements it on Cloudflare; the two do not share code or data.

Goal: everything `jigseer/` does today, except admin, runs in the junk Worker on D1, with no container and no volume.

## 1. What exists today

| Piece | Where | Size |
| --- | --- | --- |
| Router and all handlers | `src/Application.php` | 889 lines |
| SQLite layer, two tables (`puzzles`, `hits`) | `src/Database.php` | 315 lines |
| Request/Response helpers, templating | `src/Http/*`, `src/TemplateRenderer.php`, `src/support.php` | ~380 lines |
| Server-rendered views | `templates/` | ~1,200 lines |
| Tests | `tests/run.php` (PHP, no PHPUnit) | 635 lines |
| Delivery | `Dockerfile`, `Caddyfile`, `fly.toml`, `.github/workflows/jigseer.yml` (GHCR image) | |

Routes to port (all under `/jigseer` in the new home):

| Route | Behavior |
| --- | --- |
| `GET /` , `GET /?code=X` | Home form; a pasted puzzle link or UUID (`puzzleIdFromText`) redirects to `/p/<uuid>/play`; anything else re-renders with a notice |
| `POST /puzzles` | Create a puzzle (name, optional piece count); the id is `crypto.randomUUID()` and the response redirects to its link |
| `GET /p/:id/{play,leaderboard,story,transcript,settings}` | Server-rendered tabs (`/p/:id` is `play`) |
| `POST /p/:id/hits` | Record a hit (player, connection count) |
| `POST /p/:id/settings` | Update pieces and notes. ~~`/settings/delete`~~ is dropped: no one can delete a puzzle in the app |
| `GET /p/:id/settings/export` | ZIP of `puzzle.csv` and `hits.csv` |
| `POST /p/:id/transcript/delete` | Delete one hit (a correction, which counts as editing data; confirm) |
| `GET /p/:id/qr` | QR code for the share URL, cached forever. Made in the Worker: the old app sent the puzzle URL to `api.qrserver.com`, which would now leak the secret |
| `GET /p/:id/events` | SSE: one "refresh" event when a newer hit exists, else keep-alive; the client reconnects |
| `GET /status`, `/health` | Health JSON |
| ~~`/admin`, `/admin/database`~~ | Dropped |

Logic to keep as-is, with its tests ported: the leaderboard SQL (window `LAG`, 20-minute activity gap, recent-100 hits), story session grouping (20-minute gaps, sessions under 2 connections dropped, "current" if the last hit was within 20 minutes), `format_duration`, progress (`total_pieces - 1` connections), stable player colors by first hit.

## 2. Target architecture

```
Browser ──► junk Worker (api/index.ts)
              ├─ /jigseer/*   api/jigseer.ts, Worker-rendered (ADR 0006)
              └─ D1 "DB"      tables app_jigseer_puzzles, app_jigseer_hits (migration 0003, ADR 0007)
```

| Today | Cloudflare |
| --- | --- |
| FrankenPHP + Caddy | The junk Worker; sub-app `api/jigseer.ts`, with `/jigseer` and `/jigseer/*` in `run_worker_first` and no `web/jigseer/` |
| PHP templates | The repo's escaping tagged template, `h` in `api/auth-lib/html.ts` (not `hono/html`, not JSX), with page code in `api/jigseer/` |
| SQLite file on a Fly volume | The shared D1 `DB`. Times are epoch milliseconds like the other tables, so the leaderboard gap math is integer subtraction instead of `strftime` |
| Migrations | Appended to `MIGRATIONS` in `api/db/schema.ts`; the Worker applies them on first use. Nothing runs at deploy |
| SSE that polls the DB | A hibernating WebSocket room per puzzle (Durable Object `JigseerRoom`, binding `JIGSEER_ROOM`, `api/jigseer/room.ts`). It stores nothing: after a write the Worker calls `notify()` and every open page reloads. Pages that cannot open the socket (or are past 50 per puzzle) fall back to a polling `GET /p/:id/events`, one indexed read per poll |
| `api.qrserver.com` plus a GD fallback | QR generated in the Worker as SVG with a small pure-JS library, `Cache-Control: public, immutable` |
| Hand-rolled ZIP | Same stored-ZIP writer in TS (or `fflate`), CSV via a small escaper |
| `/health` with Fly env vars | `/jigseer/health`: D1 ping and `request.cf.colo` |

## 3. Check against the current ADRs and norms

Reviewed on 2026-12-19 against ADRs 0001 to 0010, `skill/new-api`, and `api/party-post` (the closest precedent: a Worker-rendered app whose guests use a link).

**Met, or fixed in this reconcile**
- One Worker, D1 binding `DB` with a `junk-preview` twin, tables prefixed `app_jigseer_`, migration in `api/db/schema.ts` (0001, 0007). No second D1 binding and no `d1 migrations apply` step.
- Mounted at `/jigseer/` with a `301` from bare `/jigseer`, `run_worker_first` entries, no `web/jigseer/` (0006).
- Code in `api/jigseer.ts` and `api/jigseer/`, tests in `api/*.test.mjs` on the shared D1 shim (0006, `new-api`). The earlier top-level project folder, its own test glob, its own migrations folder, two ADRs and a `new-worker-app` skill are gone; they duplicated or contradicted 0006 and 0007.
- Writes refuse other sites (`sameOriginWrites`), responses are `no-store`, errors are pages or JSON with the right status (0006).

**Still to do in phase 2 (not decisions)**
- List the page in `web/index.html` and show `#version` (0002, 0006). Not listed yet because `/jigseer/` is still a 404.
- Style per 0003: a random-seed palette in light and dark, contrast checked, flat and sparing color (the `golden-angle-styling` skill). The PHP pages use a gradient toast and per-player colors from a 246-line palette partial; both need rework.
- Interface per 0004: audit the ported copy and visuals; every element must show state or hierarchy.
- State the per-puzzle caps in the file comment of `api/jigseer.ts` and enforce them with `413`/`429` (0007 items 7 and 9). The comment says "none yet".
- Notices after redirects travel as keys mapped to fixed text (0006). Tests cover escaping, `no-store`, cross-site `403`, and every notice key.
- ADR 0005 (browser data) applies only if the play page remembers the player's name in the browser; if it does, it needs export/import and the backup reminder. The PHP templates store nothing in the browser today.

**Decided on 2026-12-19: ownerless UUID links.** ADR 0007 item 4b (edited in place, with an `Updated` line) allows a record with no owner, named by a random UUID: anyone holding the link can read it and add to or change it, never delete it, and the link cannot be revoked. Consequences, all handled in phase 2:
- **Ids.** `api/jigseer/id.ts`: `crypto.randomUUID()` (122 random bits), `parsePuzzleId` for route params, `puzzleIdFromText` for the home form (accepts a pasted link). The table's `id TEXT` is unchanged. A malformed id and an unknown id get the same 404 page, so ids cannot be probed.
- **Secrecy.** `noindex` and `Referrer-Policy: same-origin` are already set (not `no-referrer`, which makes browsers send `Origin: null` and breaks the same-site write check; `party-post` found the same). The id sits in the path, so it is also in Cloudflare's request logs, visible to the account owner only. No third party gets it: QR is generated in the Worker.
- **No delete.** The settings page loses its danger zone; no route deletes a puzzle. The site owner removes one by hand with `wrangler d1 execute`. Child rows still cascade. No `registerUserData`.
- **Abuse without accounts.** Anyone can create puzzles and write to a puzzle they have a link to. Phase 2 sets caps (answering `413`/`429`) and states them in the file comment: puzzle name 100 characters, notes 2,000, player name 40, at most 20 players and 20,000 hits per puzzle, and a limit on puzzle creation. Open: the creation limit (decision 2 below).
- **A leaked link is permanent.** Anyone with it can add or delete hits and change settings, and there is no rotate. Rotation could be added later by giving a puzzle a second, secret write link; not planned.
- **No expiry.** Puzzles live until the owner removes them; Time Travel keeps removed rows for its window.

**Decided on 2026-12-19, not yet in an ADR (on purpose; a later ADR may capture them)**
- **A Durable Object per puzzle**, as a fan-out hub only. D1 stays the store, so queries, caps and hand removal stay plain SQL. The object is addressed by `getByName(<puzzle uuid>)` after the Worker has checked the puzzle exists, so a random UUID never creates a room. ADR 0007 item 1 says other Durable Object uses need their own ADR; this one does not have it yet.
- **Anonymous write limit.** Every non-`GET` request is checked against `JIGSEER_WRITES` (10 per 10 seconds per client address, about one write per second; the binding only offers 10 or 60 second windows and counts per Cloudflare location). Over the limit: `429` with `Retry-After`. It fails open if the binding is missing or errors. Reads are not limited. This is also the brake on puzzle-creation spam.

**Still open**
1. **Storing IP and user agent.** Allowed, but `party-post` stores neither and says so. The README states what is kept.
2. **Unverified until the first preview and deploy:** that `wrangler preview` applies the top-level `migrations` block (`new_sqlite_classes`) to the preview Durable Object, since the `previews` config has no `migrations` key; and that the rate-limit `namespace_id`s (`1001`, `1002`) are accepted.

## 4. Phases (each one a PR)

1. **Skeleton (built).** Migration, `/jigseer/status`, `/jigseer/health`, `url()`, puzzle ids, the room (`/jigseer/p/:id/live`), the write limit, tests. Checked in `wrangler dev` with a real WebSocket: ping gets pong, and a `notify()` reaches the open page.
2. **Core parity.** Domain modules and tests, queries in `api/jigseer/db.ts` with the puzzle id in every statement, home, create, play, hits, leaderboard, story, transcript, settings; every write calls `notifyRoom`; the page script opens the socket and reloads on `refresh`; styled per 0003 and 0004; index entry; caps. Ids are UUIDs and no route deletes a puzzle.
3. **Remaining routes.** QR (SVG) and the export ZIP.

`jigseer/` (the Docker image) stays; its README should say which is which and link here.

## 5. Risks

- **Shared deploy.** A bundling or schema failure blocks every page and API, and migrations cannot be rolled back (0007). Keep migrations additive.
- **Rows scanned.** D1 bills rows scanned: every hot query is covered by `app_jigseer_hits_created` or `_updated` (tested with `EXPLAIN QUERY PLAN`). The account is on Workers Paid, so abuse shows up as a bill: set a usage notification.
- **Base path.** Every link, redirect and form action goes through `url()`; add a test that scans rendered HTML for root-relative `href`/`action` values missing the prefix.
- **Old URLs.** The Fly app's links are not carried over; the app starts empty.
