---
name: new-deck
description: Add or change a slide deck under web/decks/ in the junk repo, a single-file index.html plus a bottom.html bar and media, for uploading to five-minute-studio. Use when asked to create, write, restyle or extend a slide deck or presentation, or its bottom bar.
metadata:
  version: "1.0.0"
---

# New slide deck

Rules are in [ADR 0010](../../adr/0010-slide-decks.md), with the palette from [ADR 0003](../../adr/0003-look.md) and the copy rules of [ADR 0004](../../adr/0004-interface.md). A deck lives in `web/decks/` but is not a webpage: do not add install icons, a manifest, a service worker or a version string. The one exception is an `icon.svg` holding a single emoji (copy any page's `icon.svg` and change the emoji) for the deck's card in `web/index.html`, listed with `data-icon="icon.svg"`. This is the procedure.

## Layout

```
web/decks/<name>/    lowercase kebab-case
  index.html         the deck: one file, inline CSS and script
  bottom.html        the bottom bar snippet
  logo.svg, ...      images, looping GIFs, logos (each under 2 MB), referenced relatively
```

To record it, copy the folder's `index.html` and `bottom.html` and its media into [five-minute-studio](../../five-minute-studio/README.md)'s `upload/` as `deck.html` and `bottom.html`. The studio serves media from `upload/` only, so a deck's media paths must be bare file names (`src="logo.svg"`).

## Steps

1. **Branch.** `git switch -c deck-<name>` from an up-to-date `main`.
2. **Write the slide text first,** a title and the points the audience should leave with, in plain words (ADR 0004). Keep a slide to one idea and about 25 words. Then create `web/decks/<name>/index.html` from the template below.
3. **Roll a seed and generate the palette** at 7:1:
   ```bash
   node skill/golden-angle-styling/scripts/random-seed.mjs        # prints e.g. #E4572E
   curl -s 'https://junk.tomhummel.com/api/golden-angle-palette/E4572E?ratio=7&light=FFFFFF&dark=111111' \
     | jq '{dark: (.dark | {primary: .primary.color, support: .support.color, accent: .accent.color, meets: [.primary.meets, .support.meets, .accent.meets]}),
            light: (.light | {primary: .primary.color, support: .support.color, accent: .accent.color, meets: [.primary.meets, .support.meets, .accent.meets]})}'
   ```
   Pick **one mode** for the deck: `dark` (`#111111` background, `#FFFFFF` text) or `light` (`#FFFFFF`, `#111111`). Use that mode's three colors only. Every `meets` must be true; if not, re-roll. Do not add `prefers-color-scheme`.
4. **Apply the colors** in the template's `:root`, with the seed comment. `primary` colors headings, `support` colors rules and secondary text, `accent` has one job (the current emphasis, such as the slide counter or a highlighted word). Flat fills only.
5. **Write `bottom.html`** from the template and give it the same seed comment and colors, since the studio injects it into its own page.
6. **Add media** beside the files. Use `<img>` with `alt` text, sized with `max-height` in `vh`, so a slide never overflows.
7. **Check it.** Open `web/decks/<name>/index.html` in a browser from `file://` (it needs no server). Step through every slide with the arrow keys, and by swipe and tap in a phone-sized window, at 1280x720 and at 1920x1080; nothing may scroll or clip. Open the console: no errors and no network requests. Read every visible string as the audience (ADR 0004).
8. **Check the bar** by loading `bottom.html` in a page with a 64px-high container: `<div style="height:64px"><!-- bottom.html --></div>`.
9. **List it.** Add one `<li>` under the Decks heading in `web/index.html`, alphabetical, linking to `/decks/<name>/` with a one-line description, and refresh that page's `#version` string.
10. **Push** and open a PR.

## Template: `index.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Deck title</title>
<style>
  :root {
    /* golden-angle seed: #E4572E cw */
    /* >= 7:1 on #111111 */
    --primary: #EB8060;
    --support: #BF9487;
    --accent:  #2EE48C;
    --bg: #111111;
    --text: #FFFFFF;
  }
  html, body { margin: 0; height: 100%; touch-action: none; user-select: none; background: var(--bg); color: var(--text);
               font-family: system-ui, sans-serif; }
  section { display: none; height: 100%; box-sizing: border-box; padding: 6vh 6vw; }
  section.on { display: flex; flex-direction: column; justify-content: center; }
  h1 { font-size: 7vmin; line-height: 1.1; margin: 0 0 3vmin; color: var(--primary); }
  p, li { font-size: 4vmin; line-height: 1.4; margin: 0 0 1.5vmin; }
  ul { margin: 0; padding-left: 1.2em; }
  hr { border: 0; border-top: 0.4vmin solid var(--support); width: 12vmin; margin: 0 0 3vmin; }
  strong { color: var(--accent); font-weight: 700; }
  img { max-width: 100%; max-height: 55vh; object-fit: contain; }
</style>
</head>
<body>
<section><h1>Deck title</h1><hr><p>One line saying what this is about.</p></section>
<section><h1>A point</h1><ul><li>First thing to remember</li><li>Second, with a <strong>highlight</strong></li></ul></section>
<section><h1>Last slide</h1><p>What to do next.</p></section>
<script>
  const slides = [...document.querySelectorAll("section")];
  let i = 0;
  const deckTitle = document.title;
  // The tab and history title for a slide: its data-title if it has one, else its first heading.
  function slideTitle(s) {
    const t = s.dataset.title || (s.querySelector("h1") || {}).textContent || "";
    return t.trim() && t.trim() !== deckTitle ? t.trim() + " \u2013 " + deckTitle : deckTitle;
  }
  function show(n) {
    i = Math.max(0, Math.min(slides.length - 1, n));
    slides.forEach((s, j) => s.classList.toggle("on", j === i));
    if (location.hash !== "#" + (i + 1)) location.hash = i + 1; // one history entry per slide
    document.title = slideTitle(slides[i]); // set after the hash so the new entry gets this title
  }
  // Back and Forward change the hash, so follow it.
  addEventListener("hashchange", () => {
    const n = (parseInt(location.hash.slice(1), 10) || 1) - 1;
    if (n !== i) show(n);
  });
  const keys = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 };
  addEventListener("keydown", (e) => {
    if (e.key in keys) show(i + keys[e.key]);
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(slides.length - 1);
  });
  // Touch and mouse: swipe left or tap the right side for next; swipe right or tap the left third for previous.
  let down = null;
  addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
  addEventListener("pointerup", (e) => {
    if (!down) return;
    if (e.target.closest("a")) { down = null; return; }
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    down = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) show(i + (dx < 0 ? 1 : -1));
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) show(i + (e.clientX < innerWidth / 3 ? -1 : 1));
  });
  addEventListener("pointercancel", () => { down = null; });
  if (!location.hash) history.replaceState(null, "", "#1"); // the first slide is the page's own entry
  show((parseInt(location.hash.slice(1), 10) || 1) - 1);
</script>
</body>
</html>
```

The deck never binds Space, `L`, `D` or Esc (the studio's keys). Add a slide by adding a `<section>`; there is no other registry. Each slide is one browser history entry, titled by its first `<h1>` (or a `data-title` on the `<section>`), and Back and Forward move between slides.

## Template: `bottom.html`

```html
<style>
  /* golden-angle seed: #E4572E cw */
  .bb { height: 100%; display: flex; align-items: center; justify-content: space-between;
        padding: 0 24px; box-sizing: border-box; background: #111111; color: #FFFFFF;
        border-top: 2px solid #BF9487; font: 20px system-ui, sans-serif; }
</style>
<div class="bb">
  <span data-widget="text">Your name · your topic</span>
  <span data-widget="text" id="bb-date"></span>
</div>
<script>
  document.getElementById("bb-date").textContent = new Date().toLocaleDateString();
</script>
```

Only the seed's `support` (top rule), the background and the text color change per deck. The default is two static `text` slots, matching the studio's sample bar.

## Adding a bar widget later

A bar is a row of slots; each slot is an element with `data-widget="<kind>"`. To add a kind (a scrolling ticker, content that rotates on a timer, a timer or countdown), put its CSS in the `<style>` block and its script after the slots in `bottom.html`, and have the script find only its own slots with `document.querySelectorAll('[data-widget="<kind>"]')`. Rules:

- Self-contained: no libraries, no network, no shared file between decks.
- Colors come from the deck's palette, flat, and the bar keeps its height.
- Motion shows a running process (a ticking timer, the next item arriving) and stops under `prefers-reduced-motion: reduce`.
- Clean up with a single `setInterval` or `requestAnimationFrame` per widget, and none for `text`.
- When the first deck needs a new kind, add a short template for it to this section and update ADR 0010 in the same change.

## Validate

- [ ] `web/decks/<name>/index.html` and `bottom.html` exist; media sits beside them with bare relative paths
- [ ] No `<script src>`, `<link>`, `@import`, `@font-face`, remote `src` or `url(http...)`
- [ ] Seed comment `golden-angle seed: #RRGGBB cw|ccw` in both files, with the same colors
- [ ] API called with `ratio=7`, every `meets` true, one mode only, no `prefers-color-scheme`
- [ ] Heading and body text 4.5:1 or better against the background (7:1 for palette colors); text on any fill checked
- [ ] Body text at least 3.4vmin; no slide scrolls or clips at 1280x720 and 1920x1080
- [ ] Arrow, Page and Home/End keys work, swiping and tapping move between slides (checked with touch emulation); Space, `L`, `D` and Esc are unbound
- [ ] No console errors, no network requests
- [ ] Every visible string reads as content for the audience (ADR 0004)
