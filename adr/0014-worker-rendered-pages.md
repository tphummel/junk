# 0014: The Worker may render HTML pages outside /api

- Status: Accepted
- Date: 2026-11-30
- Supersedes in part: [ADR 0004](0004-apis.md) (every Worker route is JSON and lives under `/api/*`; one file per API) and [ADR 0005](0005-cloudflare-workers-deployment.md) item 1 (`run_worker_first` is only `/api/*`)
- Amended by: [ADR 0017](0017-interface-restraint.md) (no badge for ordinary states) and [ADR 0018](0018-interface-copy.md) (wording)

## Context

[ADR 0003](0003-webpages.md) makes pages static files in `web/`, and [ADR 0004](0004-apis.md) puts all Worker code under `/api/*` returning JSON. That fits pages whose content does not depend on who is asking. Passkey accounts ([ADR 0013](0013-passkey-authentication.md)) do: every page depends on the session, forms post to the server, and sensitive pages must never be cached or shipped as static files. ADR 0013 shipped `/account/` as the first such page. Without a rule, the next such page would need another exception, and nothing says how Worker-rendered pages are built, escaped, protected from cross-site posts or tested.

## Decision

1. **Static stays the default.** A page that does not need per-request server state is a static page under ADR 0003, with at most a JSON API behind it. Worker-rendered HTML is for pages whose content or behavior depends on the visitor's session or on data that must not be public.
2. **Where they live.** A rendered page set is a Hono sub-app in `api/<name>.ts`, served at `/<name>/` (top level, with a trailing slash; bare `/<name>` redirects there). `<name>` follows ADR 0003's naming. It is mounted in `api/index.ts` like an API, in alphabetical order, with the redirect beside it.
3. **Routing.** `wrangler.jsonc` adds `/<name>` and `/<name>/*` to `assets.run_worker_first`, so the Worker answers them instead of the static assets. A `web/<name>/` directory must not exist, since it would be shadowed. This replaces ADR 0005's "only `/api/*`".
4. **HTML is escaped by construction.** Pages are built with a tagged template that escapes every interpolation unless explicitly marked raw (as in [`api/auth-lib/html.ts`](../api/auth-lib/html.ts)). Never concatenate user data into markup. No build step, no JSX, no template engine ([ADR 0002](0002-no-web-build-step.md)).
5. **Behavior in the page** is a small inline ES module in the response, written like any `web/` script. Anything that must also run in the Worker follows ADR 0004 item 7.
6. **Looks.** Rendered pages follow [ADR 0001](0001-web-styling.md) (a baked-in palette, light and dark) and show a `#version` string ([ADR 0010](0010-page-version-string.md)), refreshed in the same commit as any visible change. They have no manifest or service worker, because they need the network ([ADR 0008](0008-pwa-for-all-offline-for-self-contained.md)).
7. **Caching.** Responses are `Cache-Control: no-store` unless the page is deterministic for its URL.
8. **Forms.** State changes are `POST` forms (or JSON `fetch`) that answer with a `303` redirect to a `GET` page, never a rendered page, except where the result must not be repeatable (for example one-time secrets), which is rendered directly with `no-store`. Every write route rejects cross-site requests: `Sec-Fetch-Site: cross-site`, or an `Origin` that differs from the request's, gets `403` (see `sameOriginWrites` in `api/auth-lib/session.ts`). Same-site pages on the same origin can still post, so this is not protection against other pages on the site.
9. **Messages.** Notices and errors shown after a redirect travel as a short key in the query string that the server maps to fixed text, never as text.
10. **Errors and 404s.** Failures render a page with the matching status, not JSON, and never a stack trace. Unknown paths under the prefix still get the global JSON 404.
11. **Helpers** may live in `api/<name>-lib/` (several sub-apps per feature are fine, such as a JSON `api/auth.ts` beside the HTML `api/account.ts`). Code shared with a static page still goes in `web/<name>/` (ADR 0004 item 7).
12. **Tests** use `node:test` and `app.request()` like ADR 0004 item 6, and also cover: escaping of user text, the redirect for signed-out visitors, `no-store`, cross-site write refusal and every notice or error key. Where a flow spans sub-apps, a test helper may mount them together.
13. **Index.** A rendered page set is listed in `web/index.html` like any page (ADR 0003 item 3).

## What this leaves of ADR 0004 and ADR 0005

- ADR 0004 (all of its items) still governs JSON APIs under `/api/*`, and ADR 0005 item 1 still governs the static site; this ADR adds the HTML routes beside them. What it supersedes is the claim that Worker routes are only JSON under `/api/*`.
- ADR 0004 item 1 (one file per API) holds for each sub-app; item 5 (public by default) holds unless a route uses `requireUser` ([ADR 0013](0013-passkey-authentication.md)).
- The status lines of ADR 0004 and ADR 0005 point here, and their decisions are otherwise unchanged.

## Consequences

- A second kind of Worker route exists. Each new top-level prefix adds two `run_worker_first` entries and can shadow a static directory with the same name.
- `run_worker_first` patterns bypass the static asset cache for those paths, so each request runs Worker code.
- Auto-escaping removes the usual mistake but not all of it: a `raw()` call with user data, or user data inside a script or attribute that needs different escaping, is still a bug. Review `raw()` uses.
- Worker-rendered pages are not offline, not installable and not cached.
- Nothing in CI checks that a rendered page follows this ADR.

## Alternatives considered

- **Keep one-off exceptions.** Cheap now, but each page repeats the same arguments about escaping, caching and forms.
- **Render under `/api/<name>/`.** No `run_worker_first` change, but HTML under an API path breaks "JSON in, JSON out" and the paired-name rule (`web/<name>/` and `api/<name>/`), and mixes error formats.
- **Static pages plus a JSON API only.** Fits the old ADRs, but the page cannot know the session before it loads, cannot be kept out of public static files, and needs an extra round trip for every view.
- **A separate Worker for rendered pages.** Isolation from the public APIs, but ADR 0005 chose one Worker, one deploy and one set of bindings.
