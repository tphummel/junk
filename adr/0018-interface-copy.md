# 0018: Interface copy: plain words about the user's task

- Status: Accepted
- Date: 2026-12-06
- Amends: [ADR 0008](0008-pwa-for-all-offline-for-self-contained.md), [ADR 0011](0011-web-project-data-management.md), [ADR 0013](0013-passkey-authentication.md) and [ADR 0014](0014-worker-rendered-pages.md) as noted below

## Context

Models write interface text badly in two ways. They leak what they were told (a brief saying "run it in the browser" becomes "100% client-side processing" in a header; a field name becomes a label), because they cannot tell instructions from words the user should read. And they fill space with landing-page copy (*supercharge*, *seamless*, "it's not just X, it's Y"). Neither helps someone use a small tool. [ADR 0017](0017-interface-restraint.md) covers what a page shows; this covers what it says.

## Decision

1. **Plain nouns and verbs.** "Assign bugs, track progress, ship updates." No *elevate, supercharge, unleash, streamline, empower, unlock, transform, seamless, intuitive, cutting-edge*, no "it's not just X, it's Y", no taglines or welcome slogans.
2. **No context leakage.** Do not mention the stack, hosting, architecture or the brief. One exception: where the user's data lives, when it bears on a decision they are about to make, placed beside that control ("Data stays on this device" next to export, [ADR 0011](0011-web-project-data-management.md); "Works offline" in an install prompt, [ADR 0008](0008-pwa-for-all-offline-for-self-contained.md)).
3. **The user's state, not the system's.** "Saved", not "Row persisted"; "Not uploaded yet", not "Not processed".
4. **The user's words for labels, not field names.** "Add a known value", not "Set relation".
5. **A label is enough.** No sentence restating the control beside it; help text only for what the label cannot say (a format, a limit, a consequence).
6. **Disabled controls keep their name.** "Import", disabled, not "Select items to import".
7. **Literal titles and empty states.** "Open tasks", not "Welcome back! Ready to unleash your day?". An empty state names what is missing and the action: "No records yet. Add one."
8. **Errors say what happened and what to do next,** in the user's terms; no stack traces. This applies to Worker-rendered pages ([ADR 0013](0013-passkey-authentication.md), [0014](0014-worker-rendered-pages.md)).
9. **Instructions are not content.** Before finishing, read every visible string as the person using the page and delete any that describes how it was made.
10. **Write the `h1` and button labels first.** If they cannot be said plainly, the page's purpose is not yet clear.

## Consequences

- Copy stays short, literal and correct when the implementation changes; privacy and offline notes appear only where they matter.
- Nothing checks this automatically; the finishing step has to catch it. Plain copy can read as dry, which is intended.
- Applies to new and next-modified pages, as in [ADR 0001](0001-web-styling.md).

## Alternatives considered

- **A word blocklist only.** Misses leakage, state wording and field-name labels.
- **A tone guide ("friendly but professional").** Vague; invites the enthusiastic voice this removes.
- **Ban all privacy and offline mentions.** They help beside the decision they affect.
