# 0006: Worker routes: JSON APIs and rendered pages

- Status: Accepted
- Date: 2026-12-07

## Context

All Worker code is one [Hono](https://hono.dev) router in `api/index.ts` ([ADR 0001](0001-site-delivery.md)). Most routes are small public JSON APIs; a few pages depend on who is asking and cannot be static. Procedure: the [`new-api` skill](../skill/new-api/SKILL.md).

## Decision

1. **One file per route set.** `api/<name>.ts` default-exports a Hono sub-app, registered in `api/index.ts` with one import and one `app.route("/api/<name>", sub)` line, alphabetical. `<name>` is kebab-case and matches the paired `web/<name>/`.
2. **JSON in, JSON out.** Validate all input. Bad input returns `400 {"error": "<what to use instead>"}`; never a stack trace.
3. **HTTP is chosen per API.** `GET` for reads; `Cache-Control: public` only for deterministic responses; CORS only when other origins should call.
4. **Public by default.** An API requires sign-in only when its first line is `app.use("*", requireUser)` and its top comment says so. Signed-out calls get `401` JSON, never a redirect. Handlers key data by `c.get("auth").user.id`, never username. Responses are `private, no-store`, without CORS. Accounts: [ADR 0008](0008-accounts.md).
5. **Authentication is not authorization.** Signup is open, so signed in means anyone. An API that must restrict users decides that itself; the owner-only pattern is [ADR 0007](0007-server-data.md).
6. **Writes refuse other sites.** `Sec-Fetch-Site: cross-site`, or an `Origin` that differs from the request's, gets `403`. This does not protect against other pages on the same origin.
7. **Rendered pages are the exception.** Static pages stay the default; render HTML only when content depends on the session or must not be public. The sub-app is served at `/<name>/`, with `/<name>` and `/<name>/*` added to `run_worker_first` and no `web/<name>/` directory. HTML is escaped by construction (a tagged template, `raw()` marked). Responses are `no-store`. State changes are `POST` answered with a `303` to a `GET`; notices are keys mapped to fixed text. Failures render a page with the right status. Pages follow [ADR 0003](0003-look.md) and show `#version`, with no manifest or worker.
8. **Tests** in `api/<name>.test.mjs` use `node:test` and `app.request()` with no network: the happy path, every validation error, promised headers. Sign-in routes add signed-out `401`, signed-in `200` with the right `user.id`, and a cross-site write `403`. Rendered pages add escaping, the signed-out redirect and `no-store`.
9. **Shared logic** with a page is a plain ES module under `web/<name>/`. Bindings and secrets come from `c.env`.

## Consequences

- Adding an API is one file, one test file and one registry line. `api/index.ts` is a registry parallel sessions conflict on; keep both entries.
- Until an API adds authorization, any account holder can use it. A forgotten `requireUser` leaves an API public and CI will not notice; the tests are the safeguard.
- Each rendered prefix adds `run_worker_first` entries, can shadow a static directory, and runs Worker code per request.

## Alternatives considered

- **Roles or allowlists in the guard.** Authorization differs per API.
- **Render under `/api/<name>/`.** Breaks "JSON in, JSON out".
- **A separate Worker for rendered pages.** Contradicts one Worker, one deploy.
