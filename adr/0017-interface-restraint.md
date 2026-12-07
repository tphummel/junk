# 0017: Interface restraint: every visual element earns its place

- Status: Proposed
- Date: 2026-12-06
- Amends: [ADR 0001](0001-web-styling.md), [ADR 0009](0009-style-sheets.md), [ADR 0013](0013-passkey-authentication.md) and [ADR 0014](0014-worker-rendered-pages.md) as noted below

## Context

[ADR 0001](0001-web-styling.md) and [0009](0009-style-sheets.md) say how a page is colored, not what it may contain. Left unconstrained, agent sessions produce the average of every template they have seen: pulsing status dots, monospace labels over every heading, blurred glass panels, glowing gradients, cards inside cards, emoji in every heading. These exist to look like modern software, not to help the user.

The test is the **motivated move**: an element is justified only if it helps the user see what the page does, where they are, what state things are in, or what to do next. Copy is covered by [ADR 0018](0018-interface-copy.md).

## Decision

1. **Motivated move.** Every animation, gradient, border, shadow, badge and icon communicates state, hierarchy or an action. "It looked too plain" is not a reason.
2. **No eyebrows.** No small uppercase, tracked or monospace labels, `//` prefixes or section numbers beside headings. Monospace is for code, serial numbers and terminal output.
3. **Badges mark exceptions.** Use them for unusual or in-flight states (`Offline`, `Error`, `Syncing, 3 left`), never for normal permanent ones (`Active`, `Live`, `Verified`). Animate only while a process is actually running.
4. **No decorative effects.** No blur or glassmorphism, aurora backgrounds, glows, parallax, scroll reveals or animated borders, and no gradient where a flat color works. Games, toys and style sheets may use effects that are the point of the project, with a code comment saying why.
5. **Reduced motion.** Any remaining animation has a `prefers-reduced-motion: reduce` fallback and shows a change of state, not ambience.
6. **Space, type and rules, not boxes.** Separate content with spacing, type and thin dividers. Never nest cards. Use a card only for an item in a repeated set that is acted on independently, and make the primary task large and secondary detail compact.
7. **Emoji are identity, not decoration.** One emoji per project is allowed as its mark: favicon and PWA icons ([ADR 0008](0008-pwa-for-all-offline-for-self-contained.md)), the index entry's `data-icon`, and once in the page header. The owner chooses it; agents add one to the index only when asked. Not allowed: emoji on headings, buttons, navigation, bullets, callouts or empty states. Functional icons use one single-weight inline SVG set ([ADR 0002](0002-no-web-build-step.md)). Test: does it name the thing, or only add color?
8. **Flat, sparing color** (amends ADR 0001). Palette colors are solid fills and text colors; no diagonal gradients or color blobs. The accent has one job per page, such as the main action or a state.
9. **Style sheets state purpose** (amends ADR 0009 item 4). Each storybook component notes the state or purpose it serves. A sheet's look follows its subject, not the cream, editorial serif and terracotta default models drift to when avoiding purple.
10. **Rendered pages** (amends ADR 0013 and 0014). No badge for the signed-in or ordinary state.
11. **Check before finishing.** Run the checklist on every new or changed page.

| Check | Red flag |
| --- | --- |
| Motivation | "It looked too plain without it" |
| Eyebrows | `01 // OVERVIEW` above an `h2` |
| Badges | Pulsing green dot on a static label; `Verified` on an internal tool |
| Effects | Blur, glow, aurora, parallax without a commented exception |
| Motion | Looping or scroll-driven animation, no reduced-motion fallback |
| Containers | Identical bordered cards in a grid; cards in cards |
| Emoji and icons | Emoji in headings, buttons or bullets; mixed icon styles |

## Consequences

- Pages are plainer by default and each remaining element has a reason a reviewer can ask for.
- Nothing in CI enforces this; the checklist has to be run. "Motivated" and "unusual" still take judgment.
- Visual projects have a route to effects through a commented exception.
- Existing identity icons and index icons are unaffected.
- Applies to new and next-modified pages, as in ADR 0001.

## Alternatives considered

- **Ban emoji outright.** Would remove the per-project identity icons; identity versus decoration is the line instead.
- **A linter for blur, gradients and `//` labels.** Adds tooling ([ADR 0002](0002-no-web-build-step.md)) and cannot judge motivation; could be added later for the mechanical items.
- **Rules in the style sheet ADR only.** Most pages use no style sheet.
- **A fixed component library.** Makes pages alike, against [ADR 0001](0001-web-styling.md) and [0003](0003-webpages.md).
