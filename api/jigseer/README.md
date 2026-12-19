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
| `api/jigseer/id.ts` | Puzzle ids: `newPuzzleId()` (a random UUID), `parsePuzzleId()`, `puzzleIdFromText()` |
| `api/db/schema.ts` | Migration `0003_jigseer` (`app_jigseer_puzzles`, `app_jigseer_hits`), applied by the Worker on first use ([ADR 0007](../../adr/0007-server-data.md)) |
| `api/jigseer.test.mjs`, `api/jigseer-db.test.mjs`, `api/jigseer-live.test.mjs` | Tests, on the shared D1 shim in `api/auth-lib/testing.mjs` and stub room and limit bindings |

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

A puzzle is named by a random UUID, and the link is the permission ([ADR 0007](../../adr/0007-server-data.md) item 4b). There are no accounts. Anyone holding a puzzle's link can view it, record hits, edit its settings and notes, and correct or remove individual hits. Nobody can delete a puzzle in the app, and a link cannot be revoked; the site owner removes a puzzle by hand. A wrong or malformed id gets the same 404 page. Pages are `noindex` and send `Referrer-Policy: same-origin`.

## What it stores

Each hit stores the player name, connection count, client IP (`CF-Connecting-IP`), user agent and a timestamp. Deleting a puzzle deletes its hits. Unlike [`party-post`](../party-post/README.md), which stores no IP or user agent, this keeps both, as the self-hosted app does.
