# Jigseer on Cloudflare: move the Docker app into the junk Worker

Status: phase 1 built (status, health, schema). Reconciled with `main` on 2026-12-19, after the ADRs were consolidated; section 3 lists what no longer fits and needs your decision.

Scope, as decided:
- **Hosted, anonymous (to be reconsidered, section 3).** Same product as today (a puzzle is a short code in a URL). No paid plans. This was decided before the site got passkey accounts.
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
| `GET /` , `GET /?code=X` | Home form; a code redirects to `/p/X/play` |
| `POST /puzzles` | Create a puzzle (name, optional piece count); 6-char code from an unambiguous alphabet |
| `GET /p/:id/{play,leaderboard,story,transcript,settings}` | Server-rendered tabs (`/p/:id` is `play`) |
| `POST /p/:id/hits` | Record a hit (player, connection count) |
| `POST /p/:id/settings`, `/settings/delete` | Update pieces and notes; delete the puzzle after typing `delete` |
| `GET /p/:id/settings/export` | ZIP of `puzzle.csv` and `hits.csv` |
| `POST /p/:id/transcript/delete` | Delete one hit |
| `GET /p/:id/qr` | QR code for the share URL, cached forever |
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
| SSE that polls the DB | Keep SSE polling (one indexed read per poll). Realtime with a Durable Object is open (section 3) |
| `api.qrserver.com` plus a GD fallback | QR generated in the Worker as SVG with a small pure-JS library, `Cache-Control: public, immutable` |
| Hand-rolled ZIP | Same stored-ZIP writer in TS (or `fflate`), CSV via a small escaper |
| `/health` with Fly env vars | `/jigseer/health`: D1 ping and `request.cf.colo` |

## 3. Check against the current ADRs and norms

Reviewed on 2026-12-19 against ADRs 0001 to 0010, `skill/new-api`, and `api/party-post` (the closest precedent: a Worker-rendered app whose guests use a link).

**Met, or fixed in this reconcile**
- One Worker, D1 binding `DB` with a `junk-preview` twin, tables prefixed `app_jigseer_`, migration in `api/db/schema.ts` (0001, 0007). No second binding and no `d1 migrations apply` step.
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

**Needs your decision**
1. **Anonymous versus owned puzzles.** ADR 0007 item 4 makes ownership the authorization: records belong to a signed-in user, another user's record is a `404`, and the one exception is a capability link that lets the holder change only their own reply on one record. Anonymous puzzles keyed by a short code let anyone with the code read everyone's hits and delete the puzzle, which no ADR allows. Options:
   - **A. Sign-in creators, link players (the `party-post` shape).** The creator signs in and owns the puzzle; players join by an unguessable link and add hits as themselves. Needs ADR 0007's exception widened by editing it in place: link holders can also read the puzzle's hits. Brings per-user caps, `registerUserData` export and delete, and `user_id` on puzzles. This is the conforming path.
   - **B. Stay anonymous.** Needs a new ADR (or an in-place edit of 0007) that allows capability-only data with no owner, and says how abuse is capped without accounts (per-puzzle caps, a creation rate limit). The short code is also weak as a secret (32^6, about 1e9); a 128-bit token would be needed to count as a capability link.
2. **Durable Object per puzzle for realtime.** ADR 0007 item 1 needs its own ADR for Durable Object uses other than the per-user kind in item 5. Options: keep SSE polling (no ADR), or write the ADR (a per-puzzle DO as a pure fan-out hub with no stored state).
3. **Rate limit of 1 write per second per client.** Not in any ADR; `party-post` shipped with caps and no per-IP limit. It needs a `ratelimits` binding and a `previews` twin. Keep it as a project decision here, drop it, or put it in 0006 for all anonymous writes.
4. **Storing IP and user agent.** Allowed, but `party-post` stores neither and says so. The README states what is kept; confirm you want it for a public, link-based app.

## 4. Phases (each one a PR)

1. **Skeleton (built).** Migration, `/jigseer/status`, `/jigseer/health`, `url()`, tests.
2. **Core parity.** Domain modules and tests, queries in `api/jigseer/db.ts` with the owner or code in every statement, home, create, play, hits, leaderboard, story, transcript, settings, delete; styled per 0003 and 0004; index entry; caps. Shape depends on decision 1.
3. **Remaining routes.** QR (SVG) and the export ZIP.
4. **Realtime**, if decision 2 says so.

`jigseer/` (the Docker image) stays; its README should say which is which and link here.

## 5. Risks

- **Shared deploy.** A bundling or schema failure blocks every page and API, and migrations cannot be rolled back (0007). Keep migrations additive.
- **Rows scanned.** D1 bills rows scanned: every hot query is covered by `app_jigseer_hits_created` or `_updated` (tested with `EXPLAIN QUERY PLAN`). The account is on Workers Paid, so abuse shows up as a bill: set a usage notification.
- **Base path.** Every link, redirect and form action goes through `url()`; add a test that scans rendered HTML for root-relative `href`/`action` values missing the prefix.
- **Old URLs.** The Fly app's links are not carried over; the app starts empty.
