# 0010: Slide decks

- Status: Accepted
- Date: 2026-12-12

## Context

[Five Minute Studio](../five-minute-studio/README.md) records a talking-head video over an HTML slide deck (`upload/deck.html`) and a bottom bar (`upload/bottom.html`). Decks were written by hand each time, in whatever style the session defaulted to, and the sample's cream background is low contrast on a recording. Decks are not webpages: they are served as static files from `web/decks/` so they can be opened and previewed in a browser, but they are not installed, and are exempt from the icon, manifest, service worker and version string rules (the one emoji `icon.svg` for the index card is allowed) of [ADR 0002](0002-webpages.md). Each is listed under Decks in the site index. They are authored here and uploaded to the studio. Procedure and templates: the [`new-deck` skill](../skill/new-deck/SKILL.md).

## Decision

1. **Layout.** `web/decks/<name>/`, `<name>` in lowercase kebab-case, one directory per deck:
   - `index.html`: the deck, one file with inline CSS and script, modeled on the studio's sample `upload/deck.html`.
   - `bottom.html`: the bottom bar snippet, modeled on the studio's sample `upload/bottom.html`.
   - Supporting media (images, looping GIFs, logos) beside them, referenced relatively. Media stays under 2 MB each.
   - Optionally `icon.svg`, one emoji, which only the site index uses for the deck's card (`data-icon="icon.svg"`). The deck itself never loads it.
2. **No third-party code.** No library, framework, CDN, web font or remote media. System fonts, plain CSS and a few lines of script. A deck must work when its folder is copied into the studio's `upload/`. A deck may link to a source with a plain `<a>` (opened in a new tab); nothing loads from it.
3. **Random golden-angle seed per deck** ([ADR 0003](0003-look.md)), recorded as `/* golden-angle seed: #RRGGBB cw|ccw */`. Seeds are not tracked.
4. **Simple and high contrast.** Ask the API for `ratio=7`; every `meets` must be true. The background is pure (`#111111` with `#FFFFFF` text, or `#FFFFFF` with `#111111` text); the author picks one and the deck is that single mode, not light and dark, because a recording has no viewer setting. This is the one departure from ADR 0003's two modes. Flat color: `primary` for headings, `accent` for one job (the current emphasis), `support` for rules. No gradients, shadows or blur ([ADR 0004](0004-interface.md)). Type is large: body text at least 3.4vmin.
5. **Keys.** Right and left arrows, Page Down and Page Up, Home and End move between slides. On a touch screen, a swipe left or a tap on the right two thirds goes forward and a swipe right or a tap on the left third goes back, so a deck works on a phone. The deck never binds Space, `L`, `D` or Esc, which the studio uses.
6. **The bottom bar is a row of slots.** Each slot is an element with `data-widget="<kind>"`. The default is one `text` slot holding static content (name and topic, and the date), matching the studio's sample bar. Other kinds (a scrolling ticker, content that rotates on a timer, a timer or countdown) are added later as self-contained script in `bottom.html`, each bound to its own slot; the bar's colors and layout do not change for them. A kind is not built until a deck needs it.
7. **Same palette in both files.** `bottom.html` repeats the deck's seed comment and colors, because the studio injects it into its own page.
8. **Notes about the deck go in the content, not the page.** Slide text is what the audience reads ([ADR 0004](0004-interface.md)); no slide describes how it was made.

## Consequences

- Decks look consistent in contrast and are quick to start, and differ in hue.
- Each deck repeats about 60 lines of CSS and script. Nothing shares them, so a fix to the template does not reach existing decks.
- Nothing in CI checks decks; contrast is verified at authoring time.
- A single mode means a deck ignores the operating system's dark-mode setting.
- Widget kinds are a convention, not code: the first deck that needs one defines it, and this ADR is edited then.

## Alternatives considered

- **A slide framework (reveal.js and similar).** Needs a library, which a single file should not.
- **Light and dark modes per deck.** Doubles the contrast checks for a setting nobody toggles while recording.
- **Decks outside `web/`.** Would not be served, so no browser or branch preview; the index could only link to GitHub. The Worker serves a single assets directory, so another one would need a copy step ([ADR 0001](0001-site-delivery.md)).
- **Treating decks as full webpages.** Would add icons, a manifest and a service worker to something that is recorded, not installed.
- **A shared bar script.** Couples decks and breaks copying a folder into `upload/`.
