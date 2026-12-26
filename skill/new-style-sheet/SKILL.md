---
name: new-style-sheet
description: Add a named, hand-designed style sheet and its storybook page under web/styles/ in the junk repo, or change an existing one. Use when asked to create or revise a reusable look that several pages can link.
metadata:
  version: "1.0.0"
---

# New style sheet

Decisions: [ADR 0003](../../adr/0003-look.md) (looks) and [ADR 0004](../../adr/0004-interface.md) (restraint). Copy the structure of `web/styles/celebration/`.

## Layout

`web/styles/<name>/` (lowercase kebab-case, the look's name), served at `/styles/<name>/`:

- `<name>.css`: the sheet. Pages link it at `/styles/<name>/<name>.css`.
- `index.html`: the storybook, one page showing every token and component rendered live with its markup beside it. Its CSS includes `html { touch-action: manipulation; }` like every installable page ([ADR 0002](../../adr/0002-webpages.md)). The sheet itself leaves `html` to the page.
- Icons, a manifest, and a service worker whose `PRECACHE` lists the sheet ([ADR 0002](../../adr/0002-webpages.md)). Make icons with `skill/new-webpage/scripts/make-icons.mjs styles/<name> <emoji> [#background]`.

## The sheet

Plain CSS, no build step. No `@import`, no web fonts or images from other origins (system font stacks), no script.

- **Prefixed.** Classes start with a short prefix (`cel-`), custom properties with `--<prefix>-`, so linking cannot collide with a page's CSS.
- **Opt in.** The only element selectors sit under one page class (`.cel`); linking changes nothing until a page adds the class.
- **Light and dark.** Tokens are custom properties on `:root`: light by default, dark in `@media (prefers-color-scheme: dark)`. Also honor `data-theme="light"` or `"dark"` on `<html>` so the storybook can preview each.
- **Contrast per mode.** Text 4.5:1, lines and controls 3:1, against what they sit on. Record the ratios in comments beside the tokens; the storybook computes and shows them from live values.
- **Context variables.** Components read `--<prefix>-fg`, `-line`, `-accent`, `-heading` and `-field` rather than palette colors, so the same markup works on the page and inside a reversed panel.
- **Flat and motivated.** Follow ADR 0004: effects only when they are the point of the look, with a comment. The look follows its subject, not the cream, serif, terracotta default.

## The storybook

- Complete: every class in the sheet appears, and the markup shown is taken from the rendered demo so it cannot drift.
- Each component notes, in a line beside its demo, the state or purpose it serves.
- Loads only its own directory's sheet, by relative path, with a light, dark and auto switch.

## Consuming a sheet

A page links the sheet by root-absolute path and records `/* style sheet: <name> */` where the seed comment would go. A consumer with a service worker adds the sheet to `PRECACHE` and to the paths its `fetch` handler serves, or it loses its styling offline.

## Changing a sheet

Edits go live on every consumer at once. Additive changes (new classes or tokens) are fine in place. A breaking change (renaming or removing a class or token, or changing what one means) goes in `<name>-2.css`. The old file stays until `grep -r "styles/<name>/<name>.css" web` finds no consumer.

## Register it

One `<li>` under a **Style sheets** heading in `web/index.html`, alphabetical, naming the sheet path:

```html
<li data-icon="icon.svg"><a href="/styles/<name>/">name</a>: short description</li>
```
