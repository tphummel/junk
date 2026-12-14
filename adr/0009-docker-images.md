# 0009: Docker image projects

- Status: Accepted
- Date: 2026-12-07

## Context

Several top-level projects are server apps published as images at `ghcr.io/<owner>/<name>`. Their workflows had drifted into three styles: metadata-action tags with a test job first, plain `latest` plus commit SHA, and date plus SHA with a plain `docker build`. One style is easier to copy and reason about. Details are in the [`new-docker-app` skill](../skill/new-docker-app/SKILL.md).

## Decision

1. **Layout.** One top-level folder per project with a `Dockerfile` at its root and a `README.md`, and one workflow `.github/workflows/<name>.yml`. The image is built from the folder.
2. **Workflow.** Copy an existing project's workflow (`sworn.yml`) and change the name, paths, image and test steps. It runs on pushes to `main`, `v*` tags and PRs to `main`, filtered to the folder and the workflow file. A `test` job must pass before the image builds. PRs build without pushing; `main` and `v*` push, using `GITHUB_TOKEN` (`packages: write`) and no other secrets.
3. **Tags come from `docker/metadata-action`:** the branch name, `pr-<n>`, semver (`1.2.3`, `1.2`, `1`) for `v*` tags, and the commit SHA. `latest` moves with every push to `main`, not with releases. A release is a `v1.2.3` tag.
4. **Dockerfile:** pinned base images, a multi-stage build when there is a compile step, a non-root user, and state under an overridable volume path.
5. **No deploy from this repo.** Publishing the image ends the workflow.

## Consequences

- Every image has a traceable SHA tag and releases get semver tags, with no manual tagging.
- A failing test stops the image being published.
- Each project carries about 70 lines of workflow.
- `latest` is the newest `main` build, not the newest release; consumers who want stability pin a version or SHA.
- Whether images are public or private on GHCR, and how the homelab picks up new images, are undecided.

## Alternatives considered

- **`latest` plus SHA.** No release versions, and a silently moving tag.
- **Date plus SHA.** No cache and no PR build.
- **A shared reusable workflow.** Less duplication, but couples unrelated projects.
- **Deploying from the workflow.** Needs credentials for a private network and there is no common target.
