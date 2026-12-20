# 0011: A guest profile keeps visitors' play apart from the owner's data

- Status: Proposed
- Date: 2026-12-20

## Context

The owner wants to hand a phone or tablet to their children and let them play the games without the play landing in the owner's scores, logs and backups. Pages keep data in the browser under `<name>:` keys ([ADR 0005](0005-browser-data.md)) and are self-contained, sharing only generated copies of code ([ADR 0002](0002-webpages.md)). Server data and accounts ([ADR 0007](0007-server-data.md), [ADR 0008](0008-accounts.md)) are the owner's and are not part of this.

## Decision

Applies to pages that store data in the browser; pages storing nothing are unaffected.

1. **Two profiles per browser:** `main` and `guest`. There is one guest, not one per child. Main is the default, so existing data and every page that has not adopted this behave as before.
2. **One switch for the whole site.** The active profile is `localStorage["junk:profile"]`, `"main"` or `"guest"`, shared by all pages because they share an origin. A missing or unknown value means main. It is device-local, never exported, and an import never changes it.
3. **Separate storage.** Main keeps its current keys and database names unchanged, so nothing migrates. Guest data lives under `<name>:guest:` keys and in IndexedDB databases named with a `-guest` suffix. A page never reads or writes the other profile's data. Device identity belongs to the device and is shared.
4. **Shared code does the work.** The storage helpers in `skill/browser-data/browser-data.js` take the key prefix and database name from the active profile, so a page asks for `<name>` and gets the right one. Pages are adopted as they are next modified ([ADR 0005](0005-browser-data.md)).
5. **Always visible.** While guest is active, every adopting page shows a persistent "Guest" label beside its title, with a link to switch back. The switch lives in a small control on the index and on each page's settings.
6. **No backups for guest.** No weekly reminder, no export or import; those apply to main only.
7. **Guest is disposable.** "Reset guest" deletes every guest key and database across all pages, after a confirmation, from the index. It cannot touch main data, because main's names never carry the guest marker.
8. **Less is collected.** Guest records are not given a location, and pages do not ask for the location permission in guest mode.
9. **No account or server data.** In guest mode pages do not call routes that need sign-in and do not show account links. A signed-in session is neither used nor ended; it is simply not consulted until main is active again.
10. **No lock.** Switching to main needs no passcode. This is a separation of data, not a security boundary.

## Consequences

- The owner can hand over a device, switch to guest, and later reset it, leaving main scores and exports as they were.
- A child can flip the switch back to main, and play will land in main data. Accepted; a lock needs its own design.
- Pages that have not adopted the helper ignore the switch and keep writing to main, even while guest is active. The index lists which pages honor it; until all do, hand over only those.
- Tests must cover that guest writes never appear under main keys and the reverse, and that main's keys are byte-for-byte what they were before.

## Alternatives considered

- **Per-page guest toggle.** No cross-page state, but it is easy to forget on one page and pollute main.
- **Several named profiles.** More than the use case needs.
- **A separate hostname or browser profile for the kids.** Perfect isolation, but needs a second origin, a second install and a device setup per tablet.
- **Tagging guest records inside main's storage.** Keeps one database, but every read and every export must filter, and one missed filter pollutes main.
