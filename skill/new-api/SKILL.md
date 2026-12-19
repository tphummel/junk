---
name: new-api
description: Add a JSON API route to the junk repo's Hono Worker (api/, served at junk.tomhummel.com/api/<name>/), with tests. Use when asked to create an API, endpoint, or Worker route, or to give a webpage a backend, including APIs that need KV, D1, R2, or Durable Objects.
metadata:
  version: "1.0.0"
---

# New API

Rules are in [ADR 0006](../../adr/0006-worker-routes.md) (routes), [0007](../../adr/0007-server-data.md) (data) and [0001](../../adr/0001-site-delivery.md) (shared code, deploy). This is the procedure.

## Steps

1. **Branch** from an up-to-date `main`. In a fresh checkout, do the one-time setup in the [README](../../README.md#site-and-api). `<name>` is lowercase kebab-case, the same as the paired `web/<name>/` if there is one.
2. **Create `api/<name>.ts`:**
   ```ts
   import { Hono } from "hono";
   // import { cors } from "hono/cors";   // only if other origins' browsers should call it

   const app = new Hono();

   // GET /api/<name>/:value
   app.get("/:value", (c) => {
     const value = c.req.param("value");
     if (!/^[a-z]+$/.test(value)) {
       return c.json({ error: "value must be lowercase letters, e.g. /api/<name>/abc" }, 400);
     }
     return c.json({ value });
   });

   export default app;
   ```
   Routes are relative to the mount point.
3. **Register it** in `api/index.ts`: one import and one `app.route("/api/<name>", sub)` line, each in alphabetical order. Then list it in `web/index.html` under the heading for its class (the groups on the index: Video game trackers, Dice games, Fidgets and so on): one `<li>` with a link to an example URL and a short description, in alphabetical order. If the API belongs to a webpage, add an `api` link to that page's existing line instead of a new entry.
4. **Write `api/<name>.test.mjs`** with `node:test` and `app.request()`; no network:
   ```js
   import assert from "node:assert/strict";
   import test from "node:test";
   import app from "./<name>.ts";

   test("happy path", async () => {
     const res = await app.request("/abc");
     assert.equal(res.status, 200);
     assert.deepEqual(await res.json(), { value: "abc" });
   });

   test("bad input is a 400 with an error message", async () => {
     const res = await app.request("/ABC");
     assert.equal(res.status, 400);
     assert.ok((await res.json()).error);
   });
   ```
   Cover the happy path, every validation error, and any header the API promises. Test the sub-app directly (not through `api/index.ts`), so paths start at `/`.
5. **Run the checks** from the repo root: `npm run types && npm run typecheck && npm test`.
6. **Try it:** `npm run dev`, then `curl -s localhost:8787/api/<name>/abc`.
7. **PR.** Check the preview at `https://<branch>.junk.tomhummel.com/api/<name>/...`.

## Conventions

- **Errors:** 400 with `{ "error": "<what to use instead>" }`. Never return stack traces. Unknown paths already get the global JSON 404.
- **Methods:** `GET` for read-only calls.
- **Caching:** add `Cache-Control: public, max-age=...` only when the response is deterministic for the URL. If it depends on the current time or other changing state, send `Cache-Control: no-store`.
- **Request id:** Cloudflare sends one in the `cf-ray` request header. It is not guaranteed unique and is absent locally, so use `crypto.randomUUID()` where true uniqueness is needed.
- **CORS:** off unless wanted; then `app.use("*", cors())`.
- **Auth:** none by default; every route is public, including ones that write. To require sign-in: type the app as `new Hono<Env>()` (`Env` from `api/auth-lib/session.ts`), make `app.use("*", requireUser)` its first line, and say so in the file's top comment. Read the account with `c.get("auth").user` and key data by `user.id`, never username. That is authentication only: signup is open, so any account passes, and whether a given account may do something is your API's own decision. Do not add CORS or `Cache-Control: public`. Test 401 signed out, 200 signed in and, for writes, 403 cross-site (see `api/require-user.test.mjs`). Details of what `c.get("auth")` holds are in [`api/auth-lib/README.md`](../../api/auth-lib/README.md). Static pages are not covered.
- **Shared logic with a page:** a plain `.js` ES module in `web/<name>/` with JSDoc types, imported as `../web/<name>/x.js`. Wrangler bundles it for the Worker; the page loads it as-is. Add `web/<name>/x.js` to `include` in `tsconfig.json` so `checkJs` covers it.

## Needs storage or secrets

Storage is **D1** ([ADR 0007](../../adr/0007-server-data.md); mechanics in [`api/db/README.md`](../../api/db/README.md)): one shared database, binding `DB`, tables prefixed by feature, a numbered migration list in `api/db/schema.ts` that the Worker applies itself on first use, and a separate preview database. KV and R2 need their own ADR before first use. Per binding:

1. Add the binding to `wrangler.jsonc` **and** a matching entry under `previews` pointing at test resources, never production ones. Previews do not inherit production bindings or vars.
2. Run `npm run types`; type the app as `new Hono<{ Bindings: Env }>()`.
3. In tests, pass a stub env as the third argument: `app.request(path, init, { MY_KV: fakeKv })`.
4. D1: append a migration to `MIGRATIONS` in `api/db/schema.ts` (never edit a shipped one; idempotent statements; tables prefixed by feature) and call `ensureSchema(c.env.DB)` before the first query, for example in a middleware. No dashboard step. Durable Objects: the class must be exported from `api/index.ts`, with a `migrations` block in `wrangler.jsonc`.
5. Secrets: never committed. `wrangler secret put` for production, `.dev.vars` (gitignored) locally.
6. The namespace or database must exist before the first deploy. Create it by hand and note the steps in the PR.
7. Two bindings edits in `wrangler.jsonc` can conflict between sessions; keep both.

## Per-user data

An API that keeps data owned by each user ([ADR 0007](../../adr/0007-server-data.md); mechanics in [`api/auth-lib/README.md`](../../api/auth-lib/README.md)) uses `requireUser`, takes the owner only from `c.get("auth").user.id`, looks records up by owner and id together (404 for someone else's), and stores them in shared D1 (`app_<name>_*` tables with a `user_id` column; the default) or a Durable Object per user (`getByName(user.id)`). It must call `registerUserData({ name, export, delete })` from `api/auth-lib/user-data.ts` so `/account/data` can export and delete the data, set a per-user cap, and test isolation between two users (see `api/user-data.test.mjs`).

## Worker-rendered pages

A page that depends on the visitor's session is a Hono sub-app served at `/<name>/` rather than a static `web/` page ([ADR 0006](../../adr/0006-worker-routes.md); `api/account.ts` is the example). Static stays the default.

- Mount it in `api/index.ts` like an API, with a redirect from bare `/<name>` to `/<name>/`. Add `/<name>` and `/<name>/*` to `assets.run_worker_first`, and do not create `web/<name>/` (it would be shadowed). List the page in `web/index.html`.
- Build HTML with a tagged template that escapes every interpolation unless marked raw (see `api/auth-lib/html.ts`); never concatenate user data into markup, and review each `raw()`. No JSX or template engine.
- Behavior is a small inline ES module in the response. Helpers can live in `api/<name>-lib/`; code shared with a static page goes in `web/<name>/`.
- Responses are `Cache-Control: no-store` unless deterministic for the URL.
- State changes are `POST` forms (or JSON `fetch`) answered with a `303` to a `GET`, except where the result must not be repeatable (one-time secrets), which is rendered directly with `no-store`. Every write route rejects cross-site requests with `403` (`sameOriginWrites` in `api/auth-lib/session.ts`).
- Notices and errors after a redirect travel as a short query-string key the server maps to fixed text, never as text.
- Failures render a page with the matching status, never a stack trace.
- Style per [ADR 0003](../../adr/0003-look.md) and show `#version`; no manifest or service worker, because the page needs the network.
- Tests also cover escaping of user text, the redirect for signed-out visitors, `no-store`, cross-site write refusal and every notice or error key.

## Do not

- Add a second Worker or a `wrangler.jsonc` per API.
- Put tests or notes in `web/`, or a project folder or `notes.md` for this work.
- Contradict an ADR: change the ADR first (edit it in place while its decision still holds).
