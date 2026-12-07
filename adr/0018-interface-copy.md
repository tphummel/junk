# 0018: Interface copy: plain words about the user's task

- Status: Proposed
- Date: 2026-12-06
- Amends: [ADR 0011](0011-web-project-data-management.md) and [ADR 0008](0008-pwa-for-all-offline-for-self-contained.md) (when privacy or offline notes are worth showing), [ADR 0013](0013-passkey-authentication.md) and [ADR 0014](0014-worker-rendered-pages.md) (wording on rendered pages)

## Context

Models write interface text in two bad ways. First, they leak what they were told: a brief that says "run it in the browser" becomes "100% client-side processing" in a header, and a build tool or a database field name ends up as a label. The model cannot tell instructions given to it from words the user should read. Second, they fill space with startup-landing-page copy (*supercharge*, *seamless*, *it's not just X, it's Y*), because enthusiastic prose reads as polished.

Neither helps a person use a small tool. [ADR 0017](0017-interface-restraint.md) covers what a page may show; this covers what it may say.

## Decision

1. **Say what it does, plainly.** Use direct nouns and verbs: "Assign bugs, track progress, ship updates." Do not use *elevate, supercharge, unleash, streamline, empower, unlock, transform, seamless, intuitive, cutting-edge, next-generation*, or the "it's not just X, it's Y" formula. No taglines and no welcome slogans.
2. **No context leakage.** Do not mention the stack, how the page was built or hosted, the architecture, or the brief ("Built with a named framework", "100% client-side", "Real services, no mocks", a client's slogan). One exception: a statement about where the user's data lives is allowed when it affects a decision they are about to make, and then it sits beside that control, not in the header. Examples: "Data stays on this device" next to an export button ([ADR 0011](0011-web-project-data-management.md)); "Works offline" in an install prompt ([ADR 0008](0008-pwa-for-all-offline-for-self-contained.md)).
3. **Describe the user's state, not the system's.** "Saved", not "Row persisted"; "Not uploaded yet", not "Not processed"; "Waiting for connection", not "Your upload is in the queue".
4. **Labels use the user's words, not field names.** A control for `relation: known` reads "Add a known value", not "Save 3 contacts as known people" or "Set relation".
5. **A button label is enough.** Do not add a sentence that restates the control next to it. Add help text only when it carries information the label cannot (a format, a limit, a consequence).
6. **A disabled control says what it does.** Do not label a disabled button with an instruction ("Select items to import"). Label it "Import" and disable it, and let the page show what is missing if that is not obvious.
7. **Titles and empty states are literal.** Page titles name the thing: "Projects", "Open tasks". No greeting ("Welcome back, Alex! Ready to unleash today's potential?"). An empty state says what is missing and the action that fills it: "No records yet. Add one."
8. **Errors say what happened and what to do next,** in the user's terms. Never a stack trace, a status code alone, or a blame-the-user phrase.
9. **Instructions are not content (for agents).** What a session was told to build is not text for the page. Before finishing, read every user-visible string as the person using it and delete any that describes how the page was made. The `new-webpage` skill includes this as a step.
10. **Write the headings and button labels first.** If a session cannot write the `h1` and the labels in plain words, it does not yet know what the page does.

## Consequences

- Pages read as short and literal, and the copy stays correct if the implementation changes.
- Privacy or offline claims appear only where they matter, so they are more likely to be read.
- Nothing checks this automatically. A reviewer or the finishing step has to catch it.
- Existing pages are exempt until next changed, as in [ADR 0001](0001-web-styling.md). Pages with leaked copy get fixed when touched.
- Plain copy can read as dry. That is the intended trade.

## Alternatives considered

- **A word blocklist only.** Catches the clichés but not leakage, state wording or field-name labels.
- **A tone guide ("friendly but professional").** Vague, and it invites exactly the enthusiastic voice this is meant to remove.
- **Review copy only on pages with sign-in.** The smells appear on every page, so the rule applies to all.
- **Ban all mentions of privacy and offline.** Those statements help when they sit next to the decision they affect, so item 2 allows them there.
