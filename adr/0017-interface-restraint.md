# 0017: Interface restraint: every visual element earns its place

- Status: Proposed
- Date: 2026-12-06
- Amends: [ADR 0001](0001-web-styling.md) (flat colors, restrained accent), [ADR 0009](0009-style-sheets.md) (motivated components), [ADR 0013](0013-passkey-authentication.md) and [ADR 0014](0014-worker-rendered-pages.md) (states on rendered pages)

## Context

ADRs [0001](0001-web-styling.md) and [0009](0009-style-sheets.md) say how a page is colored. Nothing says what a page may contain. Agent sessions write most of the pages here, and left unconstrained a model produces the statistical average of every template it has seen: pulsing status dots, monospace labels above every heading, blurred glass panels, glowing gradients, bordered cards inside cards, and emoji in every heading. These are the interface equivalent of an unmotivated camera move: they exist to look like modern software, not to help the person using the page.

The test used here is the **motivated move**. A visual element is justified only if it helps the user understand what the page does, where they are, what state things are in, or what to do next. If it does none of these, it is noise.

Copy has its own rules in [ADR 0018](0018-interface-copy.md).

## Decision

1. **Motivated move.** Every animation, gradient, border, shadow, badge and icon communicates state, hierarchy or an available action. "It looked too plain without it" is not a reason. When in doubt, leave it out.
2. **No eyebrows or tactical furniture.** Do not put small uppercase, tracked or monospace labels, `//` prefixes, or section numbers (`01 — OVERVIEW`) above or beside headings. A heading that needs an eyebrow to be understood needs a better heading. Monospace is for code, serial numbers, hashes and real terminal output.
3. **Badges and pills mark exceptions.** Use them for states that are unusual or that need attention: `Offline`, `Error`, `Syncing, 3 left`, `Backup overdue`. Do not show a badge for a normal, permanent state (`Active`, `Live`, `Ready`, `Verified`, `Synced`). Animate a badge only while it represents a process that is really running; a pulse on a static label is fake telemetry.
4. **No decorative effects by default.** That means no `backdrop-filter` blur, glassmorphism, aurora or orb backgrounds, glow shadows, parallax, scroll-triggered reveals, or animated borders. Gradients are not used where a flat color works.
   - **Exception for visual projects.** Games, toys and style sheets ([ADR 0009](0009-style-sheets.md)) may use effects that are the point of the project (a card flip, a can-label gradient). The page says why in a code comment next to the effect, so a later session does not copy it elsewhere.
5. **Motion respects the user.** Any animation or transition that remains has a `prefers-reduced-motion: reduce` fallback that removes it or reduces it to a fade. Motion shows a change of state (something added, moved, finished); it is not ambient.
6. **Structure with space, type and rules, not boxes.** Separate content with spacing, type size and weight, and thin divider rules. Do not wrap everything in a bordered, rounded, shadowed container. Never nest cards in cards.
   - Use a card only for an item in a repeated set that the user acts on independently (a record in a list, a tool on the index page).
   - Make the primary task large and the secondary detail compact. A grid of identical boxes (`repeat(auto-fit, minmax(280px, 1fr))`) is a sign that no priority was decided.
7. **Emoji are identity, not decoration.**
   - **Allowed:** one emoji per project as its mark. That covers the favicon and PWA icons made by `make-icons.mjs` ([ADR 0008](0008-pwa-for-all-offline-for-self-contained.md)), the `data-icon` on the `web/index.html` entry, and the same mark shown once in the page's own header if wanted.
   - **Chosen by the owner.** Agents add an emoji to the index only when asked, as the `new-webpage` skill says.
   - **Not allowed inside a page's interface:** emoji as prefixes on headings, buttons, navigation items, list bullets, callouts (`💡 Tip`) or empty states, and several emoji doing the job of one.
   - **Functional icons** inside a page (a close button, a sort direction) use one consistent single-weight set as inline SVG, which fits the no-build and offline rules ([ADR 0002](0002-no-web-build-step.md), [0008](0008-pwa-for-all-offline-for-self-contained.md)). The icon must add clarity; a label alone is often better.
   - **Test:** does the emoji name the thing (this tool, this project), or only add color? Naming passes; adding color fails.
8. **Color stays flat and sparing** (amends ADR 0001). Palette colors are applied as solid fills and text colors. The accent has one job per page, such as the primary action or a state, and is not spread across every border and heading. Do not add diagonal gradients or blurred color blobs to a palette.
9. **Style sheets justify their components** (amends ADR 0009 item 4). Each component in a storybook states, in a line beside its demo, what state or purpose it serves. A sheet does not default to the cream background, editorial serif and terracotta look that models fall into when avoiding purple; its look follows its source or subject, as `celebration` follows the can.
10. **States on rendered pages** (amends ADR 0013 and 0014). Account and other Worker-rendered pages show no badge for the signed-in or ordinary state. Errors say what happened and what to do next, in the user's terms.
11. **Review before finishing.** Run the checklist below on every new or changed page and fix any red flag.

| Check | Pass | Red flag |
| --- | --- | --- |
| Motivation | Every animation, gradient and border communicates state or hierarchy | "It looked too plain without it" |
| Eyebrows | Monospace is only for code and serial numbers | `01 // OVERVIEW` above an `h2` |
| Badges | Only for unusual or in-flight states | Pulsing green dot on a static label; `Verified` on an internal tool |
| Effects | None, or a commented exception for a visual project | Blur, glow, aurora, parallax |
| Motion | Has a reduced-motion fallback | Looping or scroll-driven animation |
| Containers | Space, type and rules structure the page | A grid of identical bordered cards; cards in cards |
| Emoji and icons | One identity emoji per project; functional icons are one SVG set | Emoji in headings, buttons or bullets |

## Consequences

- Pages look plainer by default and each remaining element has a reason a reviewer can ask for.
- A model told to follow this ADR still needs the checklist run, because nothing in CI checks it.
- Games and toys get a clear route to effects (a commented exception) instead of a blanket ban.
- The index page's per-tool emoji icons and every project's favicon are unaffected.
- Like ADR 0001, this applies to new and next-modified pages. Existing pages are exempt until they are next changed; nothing is retrofitted in bulk.
- Some judgment remains ("motivated", "unusual state"). The checklist narrows it but does not remove it.

## Alternatives considered

- **Ban emoji outright.** Simple to state, but it would undo the per-project identity icons the owner wants. Identity versus decoration is the line instead.
- **A linter for `backdrop-filter`, gradients and `//` labels.** Catches some smells, but adds tooling ([ADR 0002](0002-no-web-build-step.md)) and cannot judge motivation. It can be added later for the mechanical items.
- **Leave it to each session's taste.** That is how the smells arrive.
- **Put the rules in the style sheet ADR only.** Most pages do not use a style sheet, so the rules would miss them.
- **A fixed component library.** It would make pages alike and conflicts with [ADR 0001](0001-web-styling.md) and [0003](0003-webpages.md).
