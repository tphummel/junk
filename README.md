# junk

A place for things without a home: unfinished, out of date, broken things. Inspired by <https://github.com/jessfraz/junk>.

## Layout

| Path | What |
| --- | --- |
| `<project>/` | One experiment or tool per folder, each with its own `README.md`. Some have a workflow in `.github/workflows/`. |
| `web/` | Static webpages, served at `https://junk.tomhummel.com/<name>/`. Style sheets other pages can link live in `web/styles/<name>/` ([ADR 0009](adr/0009-style-sheets.md)). |
| `api/` | The Worker behind `https://junk.tomhummel.com/api/<name>/`. |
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

[ADR 0013](adr/0013-passkey-authentication.md); storage is [ADR 0012](adr/0012-d1-storage.md). Passkeys are bound to the relying party `junk.tomhummel.com`, so for local work:

```sh
echo 'RP_ID=localhost' > .dev.vars                 # gitignored; overrides the var in wrangler.jsonc
npx wrangler dev --local-upstream localhost:8787   # without this, dev rewrites the host to junk.tomhummel.com
```

The Worker creates its own tables on the first request ([ADR 0012](adr/0012-d1-storage.md)); there is nothing to migrate by hand. Open `http://localhost:8787/account/signup`. Chrome DevTools → WebAuthn can add a virtual authenticator if you have no passkey provider. An API can require sign-in with `app.use("*", requireUser)` as its first line ([ADR 0015](adr/0015-requiring-sign-in.md)). That is authentication only; any account passes, so authorization is up to the API.

## Working here

- Work on a branch and open a PR; don't push to `main`.
- Commit only the files for your change; leave unrelated uncommitted files alone.
- After every push, re-read the PR title and description against `git diff main...HEAD` and fix anything stale.
- Before changing anything, check [`skill/`](skill/) for a skill that matches the task and read the ADRs that apply. Don't edit an accepted ADR's decision; add a new ADR that supersedes it.
