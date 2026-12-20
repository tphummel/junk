# 0001: Deckard stays small: finding things, and what belongs elsewhere

- Status: Accepted
- Date: 2026-12-17
- Scope: Deckard only (`web/deckard/`). The repo-wide [ADRs](../../../adr/README.md) still apply.

## Context

Deckard is carried on a phone and used through the day: write on today's card, glance back over recent days, find something written earlier. Everything it ships loads on that phone, and every control competes for attention. Questions about a whole year, filters and charts are better asked on a laptop, from a copy of the data. The line is drawn once so requests do not reopen it.

## Decision

1. **The test.** A capability goes in Deckard only if you need it on the phone in the middle of the day and it is all of: read-only; a pure function of the cards already in memory; one control; no new stored state, index or file format.
2. **Included: search.** One box in History. Plain words, every word on the same card, case and accents ignored. A phrase in double quotes is matched as that exact run of text. It searches only single line, text area and multi entry items. A type is searched only if it is listed in `SEARCHABLE` in `logic.js`, beside `TYPES`, so a new type opts in with one line there. Choices, tags, reference notes, numbers, checkboxes and pictures are left out. It lists the newest 200 cards, up to three matching items on each with the words marked. A result opens its card, and the words stay when you come back.
3. **Included: one item over time.** An item picker in History lists every day from the first card that has the item through today, newest first. A day with something in the item shows a check and its text; a missed day is shown dimmed (it opens its card when there is one). The header reads "10 of 47 days". A calendar above the list lights only the days that have a value. The plain list has the same calendar, lit for starred days when Starred only is on. A Clear link beside Starred only drops the search, the item and the box. The same picker lists the stamp's sections too, in a second group: a section's list shows the items with a value on each day, and a day counts when any of them has one. It exports the same list as Markdown, CSV or JSON, a missed day as "Not entered", an empty cell or an empty list. These are partial exports, not backups: they do not reset the backup reminder ([ADR 0005](../../../adr/0005-browser-data.md)).
4. **Both live in History,** not a new tab. Typing a search or picking an item replaces the day list below the two controls, and clearing them brings it back.
5. **Not included, and not to be added here:** regular expressions, operators (beyond the double quotes), fuzzy matching or ranking; filters by date, item, stamp or star; saved searches; an index or any stored search state; streak counts, charts or heat maps; combining items; export formats beyond Markdown, CSV and JSON. A request that needs one goes to a separate page that loads a backup file, or to another tool.
6. **Changing this.** A feature that fails the test needs a new ADR that amends this one, not a quiet addition.

## Consequences

- The two capabilities add no files, no precache entries and no format change. A scan of five years of cards takes milliseconds, so there is no index to keep in step.
- Items are matched by id, so a renamed item stays together, and an item since removed from the stamp still shows on the cards that have it.
- Learning what the data shows happens elsewhere. The backup file is the interface: it carries a version number, and older versions always import.

## Alternatives considered

- **Search only in another tool.** Right for analysis, wrong for finding a reference quickly on the phone.
- **A Search tab.** More navigation for something used occasionally.
- **An inverted index.** Complexity with no benefit at this size.
- **Another page reading Deckard's IndexedDB directly.** Ties it to internal storage, risks writes to the real data, and does not work on preview branches, which each have their own origin.
