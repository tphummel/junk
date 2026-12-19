# Jigseer (hosted)

A hosted version of [`jigseer/`](../../jigseer/README.md), the self-hosted Docker app for tracking a collaborative jigsaw puzzle. This one runs on the junk Worker at `https://junk.tomhummel.com/jigseer/`. The two share no code or data. Plan, route table and open decisions: [`PLAN.md`](PLAN.md).

Status: phase 1. Only `/jigseer/status` and `/jigseer/health` exist; `/jigseer/` is still a 404.

## Where things are

| Path | What |
| --- | --- |
| `api/jigseer.ts` | The Hono sub-app, mounted at `/jigseer/` in `api/index.ts` ([ADR 0006](../../adr/0006-worker-routes.md)) |
| `api/jigseer/url.ts` | `url()`: every link, redirect and form action goes through it |
| `api/jigseer/room.ts` | `JigseerRoom`, a Durable Object per puzzle that only broadcasts "refresh" to open pages (exported from `api/index.ts`) |
| `api/jigseer/live.ts` | Worker-side helpers: `notifyRoom`, the write limit (`writeLimited`), the same-origin WebSocket check |
| `api/jigseer/db.ts` | All SQL for owned puzzles: create, list, owner check, delete, export and delete for the account |
| `api/jigseer/id.ts` | Puzzle ids: `newPuzzleId()` (a random UUID), `parsePuzzleId()`, `puzzleIdFromText()` |
| `api/db/schema.ts` | Migrations `0003_jigseer` (`app_jigseer_puzzles`, `app_jigseer_hits`) and `0004_jigseer_owner` (`user_id`), applied by the Worker on first use ([ADR 0007](../../adr/0007-server-data.md)) |
| `api/jigseer.test.mjs`, `api/jigseer-db.test.mjs`, `api/jigseer-live.test.mjs`, `api/jigseer-owner.test.mjs` | Tests, on the shared D1 shim in `api/auth-lib/testing.mjs` and stub room and limit bindings |

There is no `web/jigseer/` directory: `/jigseer` and `/jigseer/*` are in `run_worker_first`, so a file there would be shadowed.

## Limits and realtime

- Anonymous writes are limited to about one per second per client address (`JIGSEER_WRITES`: 10 per 10 seconds, counted per Cloudflare location, so approximate). Over the limit the answer is `429` with `Retry-After`; reads are not limited.
- Open pages connect a WebSocket to `/jigseer/p/<id>/live`, which is forwarded to that puzzle's room (at most 50 per puzzle). The room stores nothing and sends only `refresh` messages; the page then reloads.
- A cross-site WebSocket handshake is refused with `403`. These two choices are not covered by an ADR yet.

## Develop

From the repo root, once per checkout: `npm ci && npm run types`.

```sh
npm run dev                  # http://localhost:8787/jigseer/health (the local D1 sets itself up)
npm run typecheck && npm test
```

Nothing to create by hand: the app uses the shared `DB` binding and `junk-preview` database that already exist.

## Access

A puzzle is named by a random UUID, and the link is the permission to use it. Anyone holding a puzzle's link, with no account, can view it, record hits, edit its settings and notes, and correct or remove individual hits. A junk account is needed to create puzzles (up to 20) and to delete them, and only the account that created a puzzle can delete it. A link cannot be revoked. A wrong or malformed id gets the same 404 page. Pages are `noindex` and send `Referrer-Policy: same-origin`. The account's puzzles are included in the account data export and removed when the account is deleted ([ADR 0007](../../adr/0007-server-data.md); this app's design is ahead of that ADR's item 4b, see `PLAN.md`).

## What it stores

Each hit stores the player name, connection count, client IP (`CF-Connecting-IP`), user agent and a timestamp. Deleting a puzzle deletes its hits. Unlike [`party-post`](../party-post/README.md), which stores no IP or user agent, this keeps both, as the self-hosted app does.
