# junk

A place for things without a home: unfinished, out of date, broken things. Inspired by <https://github.com/jessfraz/junk>.

## Layout

| Path | What |
| --- | --- |
| `<project>/` | One experiment or tool per folder, each with its own `README.md`. Some have a workflow in `.github/workflows/`. |
| `web/` | Static webpages, served at `https://junk.tomhummel.com/<name>/`. Style sheets other pages can link live in `web/styles/<name>/` ([ADR 0003](adr/0003-look.md)). |
| `api/` | The Worker behind `https://junk.tomhummel.com/api/<name>/`. |
| `web/decks/` | Slide decks for [five-minute-studio](five-minute-studio/README.md), one folder per deck, served at `https://junk.tomhummel.com/decks/<name>/`: `index.html`, `bottom.html` and media ([ADR 0010](adr/0010-slide-decks.md)). |
| `adr/` | [Architecture decision records](https://adr.github.io/): short documents that record one decision, its context and consequences. |
| `skill/` | [Agent skills](https://agentskills.io/): instructions an AI agent loads for a specific task. `.claude/skills` links here so Claude Code loads them automatically. |
| `AGENTS.md` | Pointer for agents to this README, `skill/` and `adr/`. |

## Site and API

`web/` and `api/` deploy together as one Cloudflare Worker. Develop locally with:

```sh
npm ci && npm run types        # once per checkout; generates worker-configuration.d.ts
npm run dev                    # http://localhost:8787
npm run typecheck && npm test  # CI runs both on PRs
```

Pages that import ES modules need the dev server; they do not load from `file://`.

### Passkey accounts (`/account/`)

[ADR 0008](adr/0008-accounts.md); storage is [ADR 0007](adr/0007-server-data.md); mechanics in [`api/auth-lib/README.md`](api/auth-lib/README.md). Passkeys are bound to the relying party `junk.tomhummel.com`, so for local work:

```sh
echo 'RP_ID=localhost' > .dev.vars                 # gitignored; overrides the var in wrangler.jsonc
npx wrangler dev --local-upstream localhost:8787   # without this, dev rewrites the host to junk.tomhummel.com
```

The Worker creates its own tables on the first request ([ADR 0007](adr/0007-server-data.md)); there is nothing to migrate by hand. Open `http://localhost:8787/account/signup`. Chrome DevTools → WebAuthn can add a virtual authenticator if you have no passkey provider. An API can require sign-in with `app.use("*", requireUser)` as its first line ([ADR 0006](adr/0006-worker-routes.md)). That is authentication only; any account passes, so authorization is up to the API.

## Deployment

Decisions: [ADR 0001](adr/0001-site-delivery.md). Cloudflare Workers Builds deploys from the GitHub app; these dashboard settings cannot live in the repo and are set by hand under Workers & Pages → `junk` → Settings → Build:

| Setting | Value |
| --- | --- |
| Repository / branch | `tphummel/junk` / `main` |
| Root directory, build command | _(blank)_ |
| Deploy command | `npx wrangler deploy` |
| Preview command | `npx wrangler preview` (non-production branches) |
| Build watch paths (include) | `web/*, api/*, wrangler.jsonc, package.json, package-lock.json, tsconfig.json` |

The Worker's name in the dashboard must equal `name` in `wrangler.jsonc`. Changes outside the watch paths, such as docs, do not deploy; a new path that affects the deploy must be added. Test resources for previews (D1, KV and so on) are created by hand ([`api/db/README.md`](api/db/README.md)).

## Working here

- Work on a branch and open a PR; don't push to `main`.
- Commit only the files for your change; leave unrelated uncommitted files alone.
- After every push, re-read the PR title and description against `git diff main...HEAD` and fix anything stale.
- Before changing anything, check [`skill/`](skill/) for a skill that matches the task and read the ADRs that apply. Edit an ADR in place while its decision still holds; supersede it with a new ADR only when you reverse it.
