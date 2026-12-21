# 0011: Guest free play (demo) mode

- Status: Proposed
- Date: 2026-12-20
- Updated: 2026-12-21, rewritten to the owner's stated intent; guest mode lasts until the app is force closed

## Context

The owner wants a demo or kiosk mode: a page that can be handed to their children to play as a toy, without touching the owner's own tracking. Pages keep data in the browser under `<name>:` keys and export it as one file ([ADR 0005](0005-browser-data.md)). Daily games allow one puzzle a day, which suits the owner and not a child who wants to keep playing.

## Decision

Applies only to pages that opt in; most pages will not.

1. **A ghost icon in the upper right** of an opting-in page turns on guest free play mode, a demo or kiosk mode, for that page. Once on, the mode stays on, across reloads and across opting-in pages, until the owner force closes the app or browser tab. The page offers no way to turn it off.
2. **Free play.** In guest mode a daily game drops its one-puzzle-a-day limit and lets the player start another puzzle whenever they like.
3. **Nothing reaches the owner's data.** Guest mode never writes to the page's normal keys or databases, never updates the owner's scores, streaks, logs or `lastBackupAt`, and never calls routes that write to the owner's account.
4. **Not in the main export.** The owner's export file contains no guest data, and importing never brings guest data in.
5. **Usage may be kept, separately.** A page may record details of guest play for posterity (for example, which puzzles were played and when). These are stored under their own `<name>:guest:` keys or database, in their own record format, and are never mixed with the owner's records. If they can be exported, it is a separate file named for guest play, which the page's main import rejects.
6. **Ends only by force close.** The mode is held in `sessionStorage`, which the browser clears when the tab or app is closed, so the next launch is the owner's normal page. There is no passcode and no exit control; a child would have to know to force close. This keeps data apart; it is not a security measure.

## Consequences

- Children can replay daily games freely and the owner's streaks and totals stay as they were.
- Every opting-in page needs a guest path through its storage, so pages are converted one at a time.
- Guest usage needs its own export and backup story if it is to be kept; until then it is as fragile as any browser data.
- A child who force closes the app returns to the owner's normal page and can play into the owner's data. Accepted.
- Closing a tab or app by accident also ends guest mode.

## Open questions

- Does a browser restore the session after a force close on the owner's devices? If so, guest mode would outlive it.
- Which usage details are worth keeping, and should guest play ever have its own backup reminder?
- Which pages opt in first?
