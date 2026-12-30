# web/

Static webpages, one directory each ([ADR 0002](../adr/0002-webpages.md)). Before changing one, check the [`skill/`](../skill/) that matches the task.

**Refresh the page's version when you change it.** Any change under `web/<name>/` that a visitor could notice (code, markup, styles, data, icons) means rewriting the `#version` string in that page's `index.html` in the same commit, with the current UTC time:

```sh
date -u +%Y-%m-%dT%H:%M:%SZ
```

A change to `skill/browser-data/browser-data.js` changes the copy in every page listed in `skill/browser-data/scripts/sync-copies.mjs`: run that script, and rewrite `#version` in each of those pages in the same commit.

A change to `skill/new-show-journal/template/` changes the copy in every show listed in `skill/new-show-journal/scripts/sync-copies.mjs`: run that script, and rewrite `#version` in each of those pages in the same commit.

A page without a `#version` element gets one the next time you change it. Reasoning and format are in [ADR 0002](../adr/0002-webpages.md).
