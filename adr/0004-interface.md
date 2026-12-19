# 0004: Interface: every element earns its place, in plain words

- Status: Accepted
- Date: 2026-12-07

## Context

Left unconstrained, agent sessions produce the average of every template they have seen: pulsing status dots, monospace labels, glass panels, glowing gradients, cards in cards, emoji headings, and copy that leaks the brief or reads like a landing page. These look like modern software without helping the user.

The test is the **motivated move**: an element is justified only if it shows the user what the page does, where they are, what state things are in, or what to do next. The review checklist is in the [`new-webpage` skill](../skill/new-webpage/SKILL.md).

## Decision

1. **Motivated move.** Every animation, gradient, border, shadow, badge and icon communicates state, hierarchy or an action. "It looked too plain" is not a reason.
2. **No eyebrows.** No small uppercase, tracked or monospace labels, `//` prefixes or section numbers beside headings. Monospace is for code.
3. **Badges mark exceptions** (`Offline`, `Error`, `Syncing, 3 left`), never normal states (`Active`, `Live`, `Verified`). Animate only a process that is running.
4. **No decorative effects:** blur, glass, aurora, glow, parallax, scroll reveals, animated borders. Games, toys and style sheets may use effects that are the point, with a code comment saying why. Remaining animation shows a state change and has a `prefers-reduced-motion` fallback.
5. **Space, type and rules, not boxes.** Never nest cards. A card is for an item in a repeated set that is acted on independently.
6. **Emoji are identity, not decoration.** One per project, chosen by the owner, as favicon and PWA icon, the index entry's `data-icon`, and once in the page header. None on headings, buttons, navigation, bullets or callouts. Functional icons are one inline SVG set.
7. **Plain nouns and verbs.** No *elevate, supercharge, unleash, seamless, intuitive*, "it's not just X, it's Y", taglines or greetings. Titles are literal ("Open tasks"); empty states name what is missing and the action.
8. **No leakage.** Never mention the stack, hosting, architecture or the brief. The exception is where the user's data lives, beside the control it affects ("Data stays on this device" next to export).
9. **The user's state and words,** not the system's: "Saved", not "Row persisted"; "Add a known value", not `relation: known`.
10. **A label is enough.** No sentence repeating a control. A disabled control keeps its name ("Import", not "Select items to import").
11. **Errors say what happened and what to do next,** never a stack trace.
12. **Instructions are not content.** Write the `h1` and button labels first; before finishing, read every visible string as the person using the page and delete any about how it was made.

## Consequences

- Pages are plainer by default and each element has a reason a reviewer can ask for. CI does not enforce it.
- Applies to new and next-modified pages.

## Alternatives considered

- **Ban emoji outright.** Removes the per-project identity icons.
- **A linter.** Cannot judge motivation, and adds tooling ([ADR 0001](0001-site-delivery.md)).
