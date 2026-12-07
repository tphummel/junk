# 0001: One Worker, no build step, deployed by Workers Builds

- Status: Accepted
- Date: 2026-12-07

## Context

`web/` and `api/` ship together at `https://junk.tomhummel.com`. This is a junk drawer of unrelated pages: anything needing a toolchain needs upkeep, breaks when left alone, and makes moving or abandoning a page harder. The owner wants a deploy on every push to `main`, a preview per PR, configuration in the repo and little upkeep.

## Decision

1. **No build step for `web/`.** What is committed is exactly what is served. Nothing between a push and the deploy reads, transforms, bundles or generates files in `web/`.
2. **Browser-runnable files only:** HTML, CSS, JavaScript (including ES modules), SVG, images, JSON. No TypeScript or JSX; use JSDoc. No npm dependencies in `web/`: libraries load from a CDN at a pinned version or are committed as plain files.
3. **Shared code** between `web/` and `api/` is a plain ES module under `web/` that the API imports.
4. **One Worker with static assets.** `wrangler.jsonc` sets `main: api/index.ts` and `assets.directory: ./web`. Only `/api/*` and Worker-rendered pages ([ADR 0006](0006-worker-routes.md)) are in `run_worker_first`; everything else is static.
5. **Cloudflare Workers Builds deploys,** through its GitHub app. GitHub Actions deploys nothing and holds no Cloudflare credentials. Push to `main` runs `wrangler deploy`; other branches run `wrangler preview` at `https://<branch>.junk.tomhummel.com`. The build command is blank. Check a change on its preview before merging.
6. **Configuration lives in `wrangler.jsonc`,** bindings and vars included. Previews inherit nothing: every binding or var needs a `previews` entry pointing at test resources, never production. Settings that cannot live in the repo are listed in the [README](../README.md#deployment).
7. **CI checks and never deploys:** typecheck and tests.

## Consequences

- Merging to `main` is the release; rollback is a revert or a dashboard rollback.
- No minification, bundling, hashed filenames or client-side TypeScript. ES modules do not load from `file://`.
- One Worker means a bundling failure blocks every page and API.
- Dashboard settings are not reviewed in PRs and can drift. A failing check blocks a deploy only if branch protection requires it. Nothing enforces the no-build rule.
- Revisit, by superseding this ADR rather than quietly adding a build, when pages need npm dependencies, client-side TypeScript or shared code that cannot be a plain module.

## Alternatives considered

- **A generator or bundler** (Hugo, Astro, Vite). A toolchain and build failures for mostly single-file pages.
- **Cloudflare Pages.** Cannot define Durable Objects.
- **GitHub Actions deploy.** A token and secrets to maintain, and no GitHub-app previews.
- **One Worker per API.** Better isolation, but a route and config per API.
