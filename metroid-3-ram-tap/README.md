# Metroid 3 RAM Tap: design

Status: **build started.** The transport, the main RAM addresses, the menu states and the explored map have been checked against a running game (RetroArch 1.22.2, Snes9x core, 2026-12-27); see [notes.md](notes.md). `run` polls and logs raw diffs, every game state change and clock jumps, each with the game clock and Samus's room and position. The tracker, tables and report are not built. Addresses not marked verified are still from memory of the community RAM map (see [Verification](#verification)). The ROM-side assumptions (room headers, item locations, the map grid) have been checked against your two cartridge dumps; see [ROM check](#rom-check-what-was-verified-on-your-dumps). The [Unknowns](#unknowns) section lists what has to be settled before this design is complete.

## Goal

Track a running Super Metroid game (Snes9x core in RetroArch) in near real time and keep a durable, exact record of progress:

- where Samus is (area, room, map position)
- timestamps (wall clock and the game's own clock)
- items, beams, suits and tanks collected
- current and maximum ammo, energy and reserve
- bosses defeated and story gates passed

**This is a standalone tool.** It keeps its own record and shows its own display. It does not import from or export to the Metroid 3 web app or the spreadsheet, and nothing moves between them.

## Requirements

1. **Every item, tank, pack, beam, suit and boss event carries both clocks**: the wall-clock time and the in-game time (hours, minutes, seconds, plus frames for precision). No pickup or boss event may be recorded without them.
2. **Poll four times a second.**
3. **Pausing and resuming the emulator is supported.** Fast-forward and rewind are not.
4. **A `clock` event for every in-game minute** (see [In-game clock](#in-game-clock-and-minute-events)).
5. **A `room` event every time Samus enters a room**, with both clocks (see [Room and menu events](#room-and-menu-events)).
6. **Menu events when the in-game Start menu (map and equipment screens) is opened and closed**, with both clocks.
7. **Progress is read from live RAM**, never from the save file, so nothing waits for a save room.
8. **Game gates and story events are recorded as events**, for example breaking the glass tube that opens the way into Maridia, with both clocks. **The complete gate table is built and verified as part of the program build, before the tool ships.** The tool itself discovers nothing (see [Game gates and story events](#game-gates-and-story-events)).
9. **Session start and session end events** bracket every capture, with both clocks and the reason it ended (see [Capture sessions](#capture-sessions)). **Pausing the emulator and opening the in-game Start menu or map never start or end a session.** They are events inside it (`status` and `menu`).
10. **Strict resume.** A game in progress is resumed in RetroArch and the tool is re-attached. The tracker must match the game exactly. If it does not, that is raised **immediately**, before the game continues, for you to resolve (see [Resume and reconciliation](#resume-and-reconciliation)). The tool never starts tracking a game that is already in progress and never adjusts the tracker silently.
11. **Standalone.** No import or export with Metroid 3 or the spreadsheet.
12. **In-game save stations are not supported.** If one is used, it is logged as a `save` event, and nothing relies on it (see [Save stations](#save-stations)). The expected way to resume is a RetroArch save state.
13. **No web portal. The display is a terminal report that updates itself whenever something changes** (see [Display](#display)).
14. **Map progress is recorded on every event, compactly**: the count of explored map squares and a packed bitmap of which squares. Exploring a new square is not an event of its own (see [Map progress](#map-progress)).
15. **V1 includes names from the ROM table**: room names, item names and locations, resolved from your own ROM plus the speedrunning community's room names (see [Lookup tables](#lookup-tables-built-once-from-your-rom)).
16. **Every event carries the room and Samus's exact position** (pixel X and Y in the room), as well as both clocks.
17. **The report is read-only.** It takes no input. Ctrl-C ends it (see [Display](#display)).
18. **Door status is tracked like the map**: a count of opened doors and a packed mask of which, on every event, never as events of their own (see [Door status](#door-status)).

## Non-goals

- Writing to the emulator's memory, cheating, or changing the game. (Pausing the emulator on a mismatch is the one command the tool sends; it changes no game memory.)
- Netplay, randomizer support, or ROM hacks. Vanilla only for now.
- Shipping the ROM, or anything extracted directly from it, in this repo.
- Real-time rendering at game frame rate. A few polls per second is enough.
- Reading the `.srm` save file or RetroArch state files from disk. Progress comes from live RAM. (Loading a state *in* RetroArch is fine and is the expected way to resume.)
- Relying on in-game save stations for anything. Using one is logged; that is all.
- A web dashboard, an HTTP server, or any browser interface.
- Discovering anything. The tool has no research mode, no markers and no way to name an unknown bit. Every address, table and gate is established and verified before it ships.
- A live map view. The packed explored map is recorded on every event so one can be built later; it is not part of v1.
- Tracking a game that is already in progress when the tool has no record of it. The tool starts from a new game, or resumes a run it already has.
- Supporting fast-forward, rewind or run-ahead. Anything that makes the game differ from the tracker, rewinds included, simply shows as a mismatch.
- Any integration with the Metroid 3 web app, its route, or the spreadsheet.

## Overview

```
RetroArch + Snes9x core
        │  UDP localhost:55355  (READ_CORE_RAM / GET_STATUS / PAUSE_TOGGLE)
        ▼
 poller (Go, one binary)  ──►  append-only log per capture session  (JSONL, raw source of truth)
        │                                   │
        │                                   ▼
        │                       tracker: derive events, hold run state,
        │                       reconcile against the game on every attach
        ▼                                   │
 alerts (terminal banner, bell,             ▼
 optional hook, emulator pause)    terminal report: redraws itself on every change
```

Three layers, kept apart so each can be fixed without redoing the others:

1. **Poller**: reads a whitelist of addresses, writes only what changed.
2. **Tracker**: turns raw diffs into events, holds the run's state, and checks that state against the game.
3. **Display**: one terminal report that redraws itself when anything changes.

## Where the game's state lives

Three different things get called "the save", and only one of them is live. This design reads only the live one.

| What | Where | When it changes | Used here? |
|---|---|---|---|
| **Live work RAM** | The emulated console's 128 KB of RAM, held in memory by the running core | Every frame. An item pickup, a missile fired or a boss kill is visible the instant it happens. | **Yes.** This is what is polled. |
| **Save file** (`.srm`) | A file on disk holding the cartridge's battery-backed save RAM: three save slots | Only when the game saves (at a save station) *and* the frontend flushes it, which RetroArch does at an interval or on exit. | No. Too slow, and it only holds what you last saved. |
| **Save state** (RetroArch's state slot) | A snapshot of the whole emulator: CPU registers, all RAM, video memory | When you make one | No. Core-specific blob format, and nothing here needs it. |

How they relate: the game keeps the player's progress (items, tanks, boss and event flags) in a block of **live RAM**, around `$7ED7C0` to `$7ED91A` (M confidence). It is updated the moment something happens. Saving at a save station just *copies that block into the save slot*, and loading a game copies it back. So live RAM is always at least as current as the save file, and you never need to save to see progress.

The emulator's own internals (CPU registers, the core's data structures) are not read directly. The libretro core hands RetroArch a pointer to the emulated work RAM and save RAM, and RetroArch's network commands read through that. Scanning the emulator process's memory instead would be fragile and is not needed.

Resuming is done with a **RetroArch save state** (confirmed; the in-game continue screen is not used), which restores live RAM to exactly what it was when you made the state. The in-game save stations are not part of the plan. If the game is ever resumed from its own save instead, or after a death, the game loads the last *saved* data into live RAM, so progress made since that save is gone from the game while the tracker still has it. That is exactly what the [resume check](#resume-and-reconciliation) catches.

## RetroArch side

- Enable Settings > Network > Network Commands (config key `network_cmd_enable`, port `network_cmd_port`, default 55355). It listens on **all interfaces** (`0.0.0.0`), not only localhost, so anyone on the same network can send it commands.
- Commands used: `READ_CORE_RAM <hex offset> <byte count>` (reply is the same prefix, with the address's leading zeros dropped, plus hex bytes), `GET_STATUS` (playing or paused, content, core), and `PAUSE_TOGGLE` (only to pause on a mismatch, and only after `GET_STATUS` says `PLAYING`, since it is a toggle). `READ_CORE_MEMORY` does not work with Snes9x (`no memory map defined`).
- Use the current Snes9x libretro core. The old 2002/2005/2010 ports may not expose RAM the same way.
- Mesen2 with Lua is a useful second tool for address discovery, even if you play in RetroArch.

## What to read

Work RAM offset equals the `$7Exxxx` address minus `$7E0000`. Confidence: **H** = confident, **M** = verify first, **L** = low, find it empirically (U16, U17, U24).

| Address | Meaning | Conf. |
|---|---|---|
| `$7E0998` | Game state (`08` = normal gameplay) | H |
| `$7E079B` | Current room: 16-bit pointer to the room header in ROM bank `$8F` | H |
| `$7E078D` | Door pointer for the door being used in a transition: which door the room was entered by | L |
| `$7E0727` | Pause screen: `0` map, `1` equipment, other values during the switch | verified |
| `$7E0952` | Save slot in use (0 to 2) | verified |
| `$7E079F` | Area: 0 Crateria, 1 Brinstar, 2 Norfair, 3 Wrecked Ship, 4 Maridia, 5 Tourian, 6 Ceres | H |
| `$7E09C2` / `$09C4` | Energy / max energy | H |
| `$7E09D6` / `$09D4` | Reserve energy / max reserve | H |
| `$7E09C6` / `$09C8` | Missiles / max | H |
| `$7E09CA` / `$09CC` | Super missiles / max | H |
| `$7E09CE` / `$09D0` | Power bombs / max | H |
| `$7E09A2` / `$09A4` | Items equipped / collected (bitmask) | H |
| `$7E09A6` / `$09A8` | Beams equipped / collected (bitmask) | H |
| `$7E0AF6` / `$0AFA` | Samus X / Y position in the room | H |
| `$7E0943`, `$0945`..`$0947` | Escape countdown: status (`0` when none), then hundredths, seconds, minutes in binary-coded decimal. Freezes when Samus gets out | verified |
| `$7E09DA`..`$09E0` | Game clock: frames, seconds, minutes, hours. Matches the save to the frame; 60 frames a second | verified |
| `$7ED820`..`$D82F` | Event flags from `$D820`, boss flags one byte per area from `$D828` | verified |
| `$7ED8B0`.. | Opened-door bits, as the save holds them. The 100% file has **84** set, one (bit 27) not a door cap in the table built for the save report | verified address |
| `$7ED908`..`$D90F` | Map stations used, one byte per area (`ff` once used). Logged as `mapStations` | verified |
| `$7ECD52`.. (`0x700` bytes, 7 areas of `0x100`) | Explored map squares, one bit each. The current area's live copy is at `$7E07F7` (`0x100`). `$7ED908` is the map station flags (above), not the map | verified |
| `$7ED870`..`$D8AF` | Item-collected bits, one per pickup location (the 100% file has exactly 100 set) | verified |

Item mask bits (`$09A4`): Varia `0001`, Spring Ball `0002`, Morph Ball `0004`, Screw Attack `0008`, Gravity `0020`, Hi-Jump `0100`, Space Jump `0200`, Bombs `1000`, Speed Booster `2000`, Grapple `4000`, X-Ray `8000`.
Beam mask bits (`$09A8`): Wave `0001`, Ice `0002`, Spazer `0004`, Plasma `0008`, Charge `1000`.

The poller reads a handful of contiguous blocks per tick (`$079B`..`$07A0`, `$0998`, `$09A2`..`$09D6`, `$09DA`..`$09E1`, `$0AF6`..`$0AFB`, `$D820`..`$D8AF`, and the door and map bits), not one request per address. The whitelist lives in a config file, not in code, so a corrected address needs no code change.

## The diff log

Append-only JSON Lines, one record per poll that saw a change, flushed on every write so a crash loses nothing. Raw diffs are the source of truth; events and run state are derived from them.

```json
{"t":"2026-12-27T15:03:12.4Z","igt":[0,41,12],"changes":[{"addr":"09C8","name":"maxMissiles","old":45,"new":50}]}
```

- A full whitelist **snapshot** inside the `session_start` record, again at `session_end`, and every few minutes in between, so state can be rebuilt from any point.
- Both clocks on every record: wall time and in-game time. If they diverge, the emulator was paused.
- Whitelist only. Diffing all 128 KB would log tens of KB a second of frame counters, scroll, sprites and RNG.
- **The clock is read every tick but not diffed byte for byte.** The frames and seconds fields change on every poll, so diffing them would write four records a second. They are used to fill in the `igt` field on each record, and the log gets a clock record only when the minute changes (see [In-game clock](#in-game-clock-and-minute-events)).
- **The map region is read every tick but not diffed.** It is only counted and packed (see [Map progress](#map-progress)), so exploring a new square writes nothing.

## Reading rules

- Classify the game state (`$0998`) on every tick into a **mode**: `play` (normal gameplay), `door` (room transition), `menu` (the in-game Start menu, including its fade in and out), `title` (title, file select, loading) and `other` (death, cutscenes). The exact state values for each mode are an open item (U16). Mode changes are logged as `mode` records; they are the source of the room and menu events below.
- Item, ammo, boss and clock values are only trusted in `play`, `door` and `menu`. In `title` and `other` the work RAM is mid-load and holds junk, so those ticks are skipped. The one exception is the resume check, which runs the moment a loaded game reaches `play`, and the discontinuity check below, which runs every tick.
- Debounce: a new value must hold for two consecutive polls before it is logged.
- **Pause and resume are expected.** `GET_STATUS` is polled on every tick; a change between playing and paused writes a `status` record (`{"t":...,"status":"PAUSED"}` and `PLAYING`). While paused, RAM does not change and the in-game clock stops, so no game diffs appear. If RetroArch stops answering reads while paused, a timeout during a paused status is a normal gap, not an error (U1).
- The in-game Start menu is a different game state from normal gameplay (`08`), and its values are not junk: RAM is stable and valid while it is open. Only the player-equipment toggles on the equipment screen change anything (the "equipped" masks), and those are ordinary diffs.
- **Loading a RetroArch state mid-run** replaces RAM instantly, with no title screen in between, so the check cannot rely on a mode change. Every tick the tracker looks for a discontinuity: a progress bit that goes from set to clear, the in-game clock going backwards or jumping forward by more than a poll interval can explain, or the room and position changing implausibly. Any of these is treated as a `load` and runs the resume check.
- **Nothing is adjusted silently.** If the game's progress ever differs from the tracker, whether on attach, after a death and reload, or at any other moment, it is a mismatch and is raised (see [Resume and reconciliation](#resume-and-reconciliation)). The log keeps every raw diff either way.
- **Poll four times a second** (every 250 ms). A tick is a handful of small block reads over localhost, well under a few milliseconds. A pickup is timestamped to within a quarter second and reaches the display within a quarter second. Only changes are written. The interval is configurable. While the mode is `title` (the moment a game is being loaded) the poller can speed up, since that is when the resume check must fire.
- Reading several blocks takes a few milliseconds, so a read can straddle a game frame and see two blocks from slightly different moments. The debounce rule absorbs this; at 4/s it is rare and harmless.
- Do not use "the room at poll time" to say where an item was found. A one-second poll credits the next room if the player leaves quickly. Use the item's own bit index (see tables).

## Escape countdowns

Ceres gives one minute, Zebes three. The countdown is only in work RAM, not the save file. When it ends, an `escape`
record carries the time left and whether Samus got out: state `20` (Ceres blowing up) or `26` (leaving Zebes, not yet
verified) is `escaped`, and state `23` is `expired`. Every state change while a countdown is set also carries `timer`.

## Full RAM capture

Off by default. `run --full-ram` or `RAMTAP_FULL_RAM=true` saves all 128 KB of work RAM, gzipped (about 14 KB early
in the game), for every record written, clock minutes included. Each record names its file in `ram`, under
`ramtap-<sessionId>.ram/` beside the log. The read is made as the record is written, so for a `change` it is a poll
later than `t`. It is work RAM only: not save RAM or video memory. A read takes about a frame and is not frozen to
one frame.

## Capture sessions

A **capture session** is one continuous stretch of the tool watching a running game. It gets a `session_start` event and a `session_end` event. They are the bounds the rest of the log hangs on.

### Session start

Emitted on the first successful read of a running game: when the poller starts while RetroArch is already running, or when RetroArch is launched later and the poller was waiting. It is the first line of the session's log file, and carries:

```json
{"type":"session_start","sessionId":"20261227T150000Z","runId":"20261101T164840Z","t":"2026-12-27T15:00:00.1Z","igt":[0,41,12],"frames":31,"reason":"attach","mode":"play",
 "tool":{"version":"0.1.0","whitelist":"sha256:..."},
 "retroarch":{"status":"PLAYING","core":"...","content":"...","crc":"..."},
 "snapshot":{"...":"every whitelisted value, decoded and raw"},
 "resume":{"result":"match"}}
```

- **Both clocks** (requirement 1).
- **The run:** every session belongs to a **run** (one playthrough, from new game to the end). The `runId` is the one the tracker holds. The `resume` field is the result of the check against the tracker: `match`, `new_run`, or `mismatch` with its diff (see below).
- **What it is watching:** whatever `GET_STATUS` returns (core and content name, and a checksum if it provides one). The checksum can confirm it is the expected ROM without storing the ROM (U10, U20).
- **Tool identity:** the version and a hash of the whitelist, so a log can be tied to the code and address table that wrote it.

### Loading a game inside a session

Loading a state or a game is not the same as a capture session starting. A `load` event is emitted with the clock the game restarted from, and triggers the resume check below, when either:

- the mode goes from `title` (title screen, file select, loading) into `play`, as when a game is started or continued; or
- a discontinuity is seen while already in `play` (see Reading rules), which is how loading a RetroArch state while running shows up.

It is also how a death or reset shows up.

### Session end

Emitted once, when any of these happens:

| Reason | How it is detected | Timestamp used |
|---|---|---|
| `stop` | the poller is stopped (Ctrl-C, SIGTERM, service stop) | now |
| `content_unloaded` | `GET_STATUS` reports no content | now |
| `emulator_unreachable` | no reply for 5 seconds (configurable) | the **last successful poll**, with the detection time as `detectedAt` |
| `crash_recovered` | at the next start, the previous log has a `session_start` and no `session_end` | the last record's time in that log |

A `session_end` carries both clocks as of the last good read, the reason, a final snapshot of the run's progress state, and a short summary: polls made, polls missed, events by type, and the time figures below. It is the last line of the file.

- RetroArch closing mid-game leaves no warning, so `emulator_unreachable` is stamped with the last time it was actually seen, not the moment the timeout fired.
- Crash recovery means the start-up scan reads only the tail of the most recent log file. If a `session_start` has no matching end, a repair `session_end` is appended to that file before the new session opens.
- **Neither pausing nor the Start menu ever starts or ends a session.** Pausing the emulator adds `status` records (`PAUSED`, `PLAYING`). Opening or closing the Start menu, or switching between the map and equipment screens, adds `menu` and `screen` events. A session starts and ends only for the reasons in the table above. A paused game answers reads normally (U1, U20).

### Time figures (the tool's own stats)

The tool reports three separate numbers and does not merge them. They are statistics about a session, not boundaries of it; none of them starts or ends one:

- **Session length**: wall time from `session_start` to `session_end`.
- **Paused time**: the sum of all `PAUSED` intervals in the session.
- **Game time**: the in-game clock, which stops while the emulator is paused.

"Time at the controller" is session length minus paused time. Every pause counts, however short; there is no threshold and nothing to decide.

### Layout

One JSONL file per capture session, named by its start time (`ramtap-20261227T150000Z.jsonl`), grouped by run: `data/runs/<runId>/`. A run directory also holds `run.json` (run id, started-at, save slot, content checksum) and a cached `state.json` of the tracker's current progress state, which is always rebuildable by replaying the logs.

## Resume and reconciliation

This is the core safety rule: **the tracker's record of the game and the game must agree, and if they do not, you are told at once, before play continues.** The tool does not guess, patch over a difference, or try to catch up.

### What counts as the same

Two sets of values are compared on every attach and every game load:

| Set | Values | Rule |
|---|---|---|
| **Progress** | collected-items and beams masks, max energy and max reserve, max missiles/supers/power bombs, the item-location bits, the event, boss and gate bits | **Must match exactly.** Any difference is a mismatch. |
| **Identity** | content checksum | Must match the run. A different ROM is a mismatch. |
| **Clock** | in-game clock | Resuming from a RetroArch state made while the tool was watching, the game's clock equals the tracker's last clock. It may be *behind* (an older state, with the same progress; shown as informational). It may not be *ahead*: that means play the tracker never saw. Ahead is a mismatch. |
| **Informational** | save slot, room, position, current energy and ammo, equipped masks, selected HUD item, the map, the door mask | Shown, never a mismatch. The map is deliberately informational (see below). |

What belongs in which row is a decision for the build (U23). **Decided:** the map is informational, and the save slot is informational.

### When the check runs

- On the first successful read of a game in `play`. When you relaunch RetroArch and let it load your state, this is that read.
- On every `load` event: the first tick in `play` after the title screen, and any discontinuity seen while already playing (a state loaded mid-run).

For a state load the new RAM is complete on the first tick it appears, so the check fires on that tick. For a game started through the title screen, the progress block is already in RAM before gameplay begins and the poller speeds up while in `title` mode, so the check fires at most a tick or two after play starts. The check needs the mismatch to appear on two consecutive reads, so a half-loaded block does not raise a false alarm.

### Starting a run

A run begins at a **new game**. The tool recognises a new game as: the mode goes from `title` into `play`, and the progress set equals the fresh-game values (no items, 99 energy, no ammo, no flags; the exact values are U24). The tool then writes a `run_start` event and begins tracking.

- If there is no run and the game is **not** at fresh-game values, the tool refuses to track it. It says so and does nothing else. It does not begin tracking a game in progress.
- If a run is in progress and the game is at fresh-game values (a new game over an existing run), that is a mismatch like any other. You choose: `ram-tap new-run` to archive the current run and start the new one, or investigate.

### What happens on a mismatch

1. **A `mismatch` event is written**, with the full diff: each differing value by name, the tracker's value, the game's value, and both clocks. The direction is named:
   - **game behind tracker**: progress was lost. Typically unsaved progress after a death, or resuming from an older save.
   - **game ahead of tracker**: progress the tracker never saw. Play happened while the tool was not running, or in the last quarter second before the previous session ended.
   - **different**: another ROM, or a new game over a run in progress.
2. **It is raised immediately**: a loud banner at the top of the terminal report (with the bell) shows the diff, `status.json` reports `MISMATCH`, and an optional command runs (`RAMTAP_ON_MISMATCH_CMD`, for example `notify-send`).
3. **The emulator is paused**, if it was playing, with `PAUSE_TOGGLE` (`RAMTAP_PAUSE_ON_MISMATCH`, default on). This is how "before the game continues" is literally true. You unpause it yourself once you have resolved the difference; the tool never unpauses.
4. **The tracker halts.** It keeps polling and keeps logging raw diffs (marked `mismatch`), but it derives no progress events and changes no run state until you resolve it.

### How you resolve it

- **Fix the game.** Load the right save or state in RetroArch so the game matches the tracker. The tool re-checks every tick; when it matches it writes `mismatch_cleared` and resumes normally.
- **Accept the game's state:** `ram-tap reconcile --accept-game --reason "died before saving"`. The tracker adopts the game's progress as the truth and writes a `reconcile` record with the diff, your reason and both clocks. Items the tracker had but the game does not are marked superseded (their history stays in the logs). Items the game has that the tracker never saw are recorded as found at an **unknown time**, with no invented timestamp.
- **Start a new run:** `ram-tap new-run`, for a different playthrough.

An explicit `reconcile` is the only way the tracker's record changes other than by observed diffs.

### Cases this covers

| Situation | Result |
|---|---|
| Quit RetroArch (its state saved), relaunch with the state loaded | `match`. Carries on. |
| Loaded a different or older RetroArch state with the same progress | `match`, with the clock behind shown as informational |
| Loaded an older state, with progress the tracker has already recorded | Mismatch, game behind. Emulator paused. |
| Died, then loaded the last RetroArch state or continued | The same, caught the tick the new RAM appears |
| Resumed from the in-game save instead of a state | Mismatch if anything was lost since that save, otherwise `match` |
| Played with the tool not running, then attached | Mismatch, game ahead. |
| Started a new game over a run in progress | Mismatch, different. |
| Tool crashed, restarted | Crash recovery closes the old session, then the normal check runs. |
| First ever attach, game already well along | Refused: the tool only starts from a new game. |

### Why this replaces the earlier "once-only" rule

An earlier draft recorded each item once, ignored decreases, and treated attaching mid-game as a baseline with unknown times. That quietly hides exactly the cases you want to see. With strict reconciliation there is no baseline and no silent rule: any difference is raised, and an explicit `reconcile` is recorded when you decide.

## Save stations

In-game save stations are not supported and nothing relies on them.

- **Logged, not used.** If you save at a station, a `save` event is written (both clocks, the room, the save slot if readable). That is all.
- **Never a data source.** Progress comes from live RAM. The `.srm` file and the save slots are not read, and the resume check does not depend on whether you saved.
- **Detection** is by the game state or a variable that is set during the save sequence. Which one is unknown (U25). If it cannot be detected reliably, the `save` event is simply absent; nothing else is affected.
- **Resuming is expected to use a RetroArch save state**, made and loaded in RetroArch. The tool does not read state files; it only sees the RAM they restore, and checks it like any other resume.

## Map progress

The game records which map squares you have explored, one bit each, in a fixed grid for every area. Your decision: record it on **every event**, compactly, and never as an event of its own.

### Why the raw region looks large

The explored-map region is a grid of **64 columns by 32 rows for each of 6 areas**: 12,288 bits, or 1,536 bytes (`0x600`). That is fixed by the game, not by how much you have explored. Most of it can never be set: the ROM shows the largest area uses at most 58 columns and 22 rows, and across the whole game **only 1,286 squares exist** (the community room data lists which squares of each room appear on the map). So about 90% of the region is permanently zero.

### The compact form

Using the list of squares that exist (built once from the tables, below), the explored map is **one bit per existing square, in a fixed order: 1,286 bits, 161 bytes**, about 216 characters as base64.

- **Every event carries it:** `"map":{"n":312,"b":"<161 bytes, base64>"}`, where `n` is the count of explored squares and `b` is the packed bitmap. About 230 characters per event, so roughly 250 KB per hour at around a thousand events an hour. Small enough that nothing needs to be smarter.
- **Every event is self-contained:** any single event says exactly which squares were explored at that moment. A map view can be built later from any event, with no replay.
- **If size ever matters**, the fallback is a delta: each event carries only the squares newly explored since the previous event (usually none to three), plus a checksum, with the full packed bitmap in the session start, session end and periodic snapshots. Nothing in the design needs to change except the event field.

### Rules

- **Read every tick, never diffed.** The region is read and packed. Exploring a new square writes no record of its own; it shows up in the next event.
- **Informational only.** It takes no part in the resume check. Loading an older state simply gives an older map.
- **Needs the tables.** The packing needs the list of existing squares, which comes from the table build (so it comes with V1). The bit order inside the game's region (which bit is which column and row) has to be confirmed (U28). A good check: in a real game every set bit must fall inside the 1,286 existing squares, and in the 100% save the count should be at or near 1,286.
- **A live map view is not part of v1.** Because every event has the packed map, adding one later needs no change to the recording.
- **Cost of reading:** the region is a bit over a kilobyte, so a couple of UDP requests per tick. Negligible; the reply size limit decides how many (U1).

## Door status

Opened doors are tracked the same way as the map: **a count and a packed mask on every event, never as events of their own.** Opening a door is not a story gate and there are only so many of them, so it does not need its own event; the next event of any kind carries the new state.

### What the ROM says

Doors that stay open once opened keep one bit each in an array in RAM. The ROM tells us exactly which bits can ever be set. Scanning every room's object list for door caps (the red, green, yellow and grey door objects) on your ROM:

- **83 doors have a persistent bit**, with bit numbers spread over **0 to 169** (sparse, like the item bits). Each number belongs to exactly one door cap.
- By door-cap type, from the ROM's object families and cross-checked against the community door counts: **30 red, 13 yellow, 25 green, and 15 grey** doors that persist by bit. (The community data lists 23 green door nodes against 25 found, so one or two door caps are not what they seem; the build resolves this.)
- Other door objects exist whose parameter is not a plain bit number (the escape-sequence doors and event-driven grey doors, for example). Those are driven by events and bosses, which are already tracked as gates, so they are not part of the mask.

### The compact form

- **One bit per persistent door, in bit-number order: 83 bits, 11 bytes**, about 16 characters as base64. Per-color counts are derived from the table.
- Every event carries `"doors":{"n":41,"b":"<11 bytes, base64>"}`, where `n` is the number of opened doors and `b` the packed mask. The cost is a rounding error next to the map.
- **Read every tick, never diffed.** The region is 22 bytes. Opening a door writes no record of its own.
- **Informational only**, like the map. It is not in the resume check's progress set. A real difference in game state shows up in items, bosses and gates first. (If you want the door mask strict, it is a one-line move to the progress set.)

### What it needs

The door table (bit number to room, exact position in the room, color, and which way the door faces) is built from the ROM at table-build time, like the item table. Names are generated, not community names: for example "Parlor, red door, left side". The build verifies that the region address and the bit numbers are right (U29).

## Derived events

The tracker reads the log and emits:

| Source diff | Event |
|---|---|
| bit set in `$09A4` / `$09A8` | item, suit or beam collected |
| max missiles/supers/power bombs +5 | ammo pack collected |
| max energy +100 / max reserve +100 | energy tank / reserve tank |
| bit set in `$D8xx` item region | pickup at a specific location index |
| bit set in boss flags | boss defeated |
| `$079B` / `$079F` change | room / area change |
| `status` record (`PAUSED` / `PLAYING`) | pause and resume markers |
| `session_start` / `session_end` records | capture bounds |
| mode enters `play` from `title`, or a discontinuity while playing | `load` event: a game or state was loaded, with the clock it started from |
| a new game | `run_start` event |
| an in-game save is detected | `save` event (logged only; see Save stations) |
| progress differs from the tracker | `mismatch`, then `mismatch_cleared` or `reconcile` (see above) |
| a gate bit becomes set | `gate` event, named from `gates.json` (see Game gates) |
| minute change in the game clock | `clock` event, one per in-game minute (see below) |
| `$079B` changes while in `play` or `door` | `room` event: entered room (see below) |
| mode enters / leaves `menu` | `menu` open and close events; screen changes inside the menu |

Every event, whatever its kind, also carries the current `map` record: the count and the packed bitmap (see [Map progress](#map-progress)).

The tracker holds the run's progress set as state; an item, pack, tank, boss or gate event fires when a value goes from unset to set **in that state**. Because progress changes only through observed diffs or an explicit `reconcile`, an event never fires twice for the same item unless a reconcile first removed it.

It needs two lookup tables (below). Without them it can still report *what* was collected and *when*, but not *where*.

### Several items in one map square

Each item location has its **own bit**, so the item collected is identified exactly, whatever room or square it is in. The order is the order in which the bits appear in the log. At four polls a second two items would share a timestamp window only if both were collected within the same quarter second, and even then each is still named exactly. Checking against your ROM: 94 map squares hold items, only **6 squares hold two**, and none holds more. The item table also gives each item's exact position in its room, which can be compared with Samus's position on the tick it was picked up.

## In-game clock and minute events

Every time the in-game clock rolls over to a new minute, there is an event.

- **Source:** the game clock at `$7E09DA` (frames), `$09DC` (seconds), `$09DE` (minutes), `$09E0` (hours). M confidence (U2, U15).
- **Detection:** the poller reads the clock on every tick (4 a second). A minute is 60 in-game seconds, so a rollover is seen within 250 ms of it happening. No tick is needed more often.
- **The event** carries both clocks:
  ```json
  {"type":"clock","t":"2026-12-27T15:04:12.5Z","igt":[0,42,0],"wallOffsetMs":-300}
  ```
  `igt` is hours, minutes, seconds. `t` is when the poller saw it. `wallOffsetMs` is the optional refinement: the seconds and frames fields say how far past the exact rollover the poll landed, so the true rollover time is `t` plus that offset (when no pause happened in between).
- **It is the game's clock, not wall time.** It stops when the game is paused, so minute events stop too. While RetroArch reports `PLAYING`, a gap with no minute events means the game is not in gameplay (menus, a long transition). That makes the minute event a heartbeat as well as a counter.
- **If polls are missed** (a lost UDP reply), the next poll may see the minute jump by two. The tracker emits one event per skipped minute, marked `"filled":true`, so the series has no holes.
- **After a death or a load of an older state** the game's clock is behind the tracker's. That is not a mismatch by itself (clock behind is informational), but any progress lost with it is. After a `reconcile`, the tracker's clock continues from the game's value, and the replayed minutes emit their own events.
- **The gameplay gate:** clock records follow the same rule as everything else (only logged while `$0998` says gameplay). A minute that rolls over during a door transition is therefore reported on the first poll after it, a second or two late, with the correct `igt`.
- **Volume:** about 60 events an hour. Negligible.
- **Region:** the game counts frames, 60 to a "second" regardless of region. On a 50 Hz PAL ROM a game minute is longer than a real minute (U10, U15). NTSC at normal speed: game time and wall time advance together.

## Room and menu events

### Every event carries both clocks (requirement 1)

Each derived event, whatever its kind, has this shape:

```json
{"type":"item","name":"Spazer","t":"2026-12-27T15:03:12.4Z","igt":[0,41,12],"frames":31,"at":{"room":"Spazer Room","ptr":"A4A1","x":412,"y":96},"map":{"n":312,"b":"<packed bitmap>"},"doors":{"n":41,"b":"<packed mask>"},"window":{"t":["2026-12-27T15:03:12.15Z","2026-12-27T15:03:12.40Z"],"igt":[[0,41,12],[0,41,12]]}}
```

- `t` and `igt` (with `frames`) are from the first poll that saw the change.
- `window` gives the previous poll as well, so the true moment is bracketed to within 250 ms on both clocks. At 60 frames a second that is about 15 frames.
- The clock is read in the same tick as the value that changed, so the two always belong together. This holds for items, packs, tanks, beams, suits, bosses, rooms, menu events, gates and clock events alike.
- **`at`** is where Samus was on that tick: the room (name from the table, and the raw pointer) and her exact pixel position in the room (`$0AF6`, `$0AFA`). The map square she is on follows from it (room map origin plus pixel position divided by 256). **`map`** is the explored-map record (see [Map progress](#map-progress)) and **`doors`** the opened-door record (see [Door status](#door-status)).

### Entering a room

- A `room` event is emitted when the room pointer `$079B` changes. It carries: the new room pointer (name and map position once the table is built), the previous room, the area, and both clocks.
- The `at` field already gives Samus's exact position on every event, including the first poll in the room. The door used (`$078D`, L confidence) is an optional extra for verification.
- **Entry, not exit.** Leaving a room is the next entry. Time spent in a room, in game time and wall time, is computed from consecutive events.
- **Timing:** the pointer changes during the door transition, and the transition takes about a second or two, so a `room` event is stamped at the first poll that sees the new pointer, within a quarter second of it changing. Rooms cannot be entered and left between two polls through doors. Elevators and other transitions need checking (U17).
- **Also emitted:** the first room read in a session and after loading a game, marked `"initial":true` so it is not counted as an entry.
- **Volume:** a few hundred room events per hour of play.
- **In the tool:** the report shows the current room and area and the last few rooms; the log keeps all of them for per-room time spent and a future room trail.

### Opening and closing the Start menu

- The Start menu is a game state, not an emulator pause, and it is separate from the RetroArch `PAUSED` status. Both are recorded, as different event types: `status` (emulator paused or playing) and `menu` (in-game Start menu opened or closed).
- A `menu` open is emitted at the first poll where the mode becomes `menu` (the fade-out into the pause screen counts as the start of opening). A `menu` close is emitted at the first poll back in `play` after the fade-in.
- A `screen` event records the map screen and the equipment screen being shown (`$0727`, L confidence), for opening the map versus checking equipment. Switching between the screens inside the menu is recorded the same way.
- **Both clocks matter here.** If the game clock stops while the menu is open (to confirm, U15), the in-game time at open and at close is the same, while the wall time is not. The difference is the time spent in the menu. That is a clean measure of menu time that the emulator pause alone could not give.
- **Equipment toggles** made in the equipment screen change the equipped masks and show up as ordinary raw diffs, which the tracker can turn into `equipment` events if wanted. Not required.
- **Four-per-second caveat:** the menu fade states last a few frames each, so a very short open and close (under about a quarter second) can be missed. A deliberate open takes longer than that.

## Game gates and story events

"Gates" are the one-off changes that open the game up or mark the story: breaking the Maridia glass tube, the Tourian statues, Mother Brain's glass, the escape timer starting, saving the animals, and similar. Each is an event with both clocks, like items and bosses.

**The complete gate table is part of the build.** It is produced and verified before the tool ships, and committed as `gates.json`. The running tool only reads it. It does not discover gates, and there is no marker command or research mode.

### How the game stores gates

- **Events**: a numbered flag array in RAM. Event *n* is bit `n & 7` of byte `$7ED820 + (n >> 3)`. The ROM sets, clears and checks them only through three small routines (mark at `$80:81FA`, clear at `$80:8212`, check at `$80:8233`), which is how the full list can be found from the ROM.
- **Bosses**: a second array. The boss routines index it by the current area (`LDX $079F`, then `$7ED828,X`), so the byte is `$7ED828 + area` and each boss is a bit mask in it. Verified from the ROM's room-state conditions:

  | Boss | Area byte | Mask |
  |---|---|---|
  | Bomb Torizo | Crateria | `04` |
  | Spore Spawn | Brinstar | `02` |
  | Kraid | Brinstar | `01` |
  | Crocomire | Norfair | `02` |
  | Phantoon | Wrecked Ship | `01` |
  | Botwoon | Maridia | `02` |
  | Draygon | Maridia | `01` |
  | Golden Torizo | Norfair | `04` |
  | Ridley | Norfair | `01` |
  | Ceres Ridley | Ceres | `01` |
  | Mother Brain | Tourian | a separate condition in her room (still to resolve) |

### What the ROM shows today

A static scan of your ROM already pins down the event list:

- Room logic depends on events 0, 11, 13, 14, 16, 17, 18, 19 and 20. Event 11 is the one that changes the **Maridia Tube** room, and event 13 changes the **Shaktool** room; events 16 to 19 change the four **Metroid** rooms.
- Code sets events 0, 10, 12, 13, 14, 15, 16, 17, 18, 19 and 21 directly, and the level-object scripts set 2, 11 and 12. Three more set sites (an animated-tile script, an enemy routine and a generic object instruction) take their event number from data and are traced in the build.
- Code checks events 2 to 10, 14, 15 and 21.
- Together that is a closed list of about 22 event numbers (0 to 21). The community data names 19 non-boss flags and the 11 boss flags (30 in all).

### How the table is completed in the build

1. **Enumerate** every event the ROM can set, from the three routines and all their call sites, including the ones that take the number from data (a repeatable scan, run as part of the table build tooling, not of the tool).
2. **Name** them by joining two sources: the ROM says *where* an event is set or checked (which room or script), and the community list (`sm-json-data` `gameFlags`: `f_MaridiaTubeBroken`, `f_ZebesAwake`, `f_ZebesSetAblaze`, `f_TourianOpen`, `f_AnimalsSaved`, the four Metroid rooms, the four Zebetite groups, Shaktool, the two chozo statues, Mother Brain's glass, and the bosses) says what each flag means and in which room its strats set it. Joining by room gives the event number to name.
3. **Verify** each entry in a debugger (Mesen2's memory viewer, or RetroArch's), by the developer, against known states: a fresh new game (everything clear), the completed 100% save (everything expected set), and the cases in between where a gate is the difference. An event that cannot be named with confidence is not left blank: it is listed with its role from the ROM ("checked by room X", "set by script Y") until resolved, and resolving it is part of finishing the build.
4. **Commit** `gates.json`: event or boss bit, name, category, the ROM evidence, and the verification note. No ROM bytes are in it.

### What the tool does with it

- `gates.json` maps each gate bit to a name. When a named gate bit becomes set, a `gate` event is emitted with both clocks, in the same shape as every other event.
- The event and boss bytes are part of the **progress set** in the resume check, compared as raw bytes. A bit that is not in `gates.json` would still show up there as a difference, but it produces no event. The table is meant to be complete, so this should not happen; if it does, it is a build defect.

### Open points

- **Colored and grey doors** are not gate events. They are tracked as a mask on every event (see [Door status](#door-status)).
- **Whether event 14 is "Zebes awake"** and what events 20 and 21 are called. Resolved by steps 2 and 3 above.

## Lookup tables (built once from your ROM)

V1 shows room names, item names and item locations, so it needs these tables. They are **built once** from your ROM and a community names file, into a local `tables.json`. The ROM is read at build time only, never while tracking.

### ROM check: what was verified on your dumps

Both of your cartridge dumps are byte-for-byte identical: 3,145,728 bytes, no copier header, CRC32 `d63ed5f8`, MD5 `21f3e98df4780ee1c667b84e57d88675`, the standard Super Metroid (Japan, USA) NTSC release, LoROM. That settles U10. Checked against that ROM:

| Check | Result |
|---|---|
| Room headers (map position and size) are where the design expects them | Yes. 261 rooms. 260 match the community list by ROM address; the one difference each way is a debug room my scan found and Mother Brain's room, which it missed, so the community list is the authority for the room list. |
| The room pointer in RAM (`$079B`) gives the ROM address | Yes. Room ROM address = pointer + `0x70000`. The tool can name a room from `$079B` alone. |
| Item locations are in the ROM's room data, one entry per item | Yes. Exactly 100, with the right counts: 14 energy tanks, 46 missiles, 10 supers, 10 power bombs, 4 reserve tanks, and the 16 unique items once each. |
| Each item's type and style (visible, chozo statue, hidden) agree with the community data | 100 of 100 |
| Item bit numbers | **Sparse: 0 to 154**, not 0 to 99. 26 numbers in 0 to 99 are unused; some items have numbers above 99. The item bit region must cover 155 bits (20 bytes) at least, and the table is required to say which bit is which. |
| Map grid | Rooms fit inside 64 by 32 per area (largest extent 58 by 22). Only **1,286 squares exist** in total. |
| Items sharing a map square | 94 squares hold items; 6 hold two; none more. |
| Persistent doors | 83 doors with an opened-door bit, bit numbers 0 to 169, each used once: 30 red, 13 yellow, 25 green, 15 grey. |

The scan script and its output live in the working notes, not in the repo.

### Sources

- **From your ROM, at build time:** each room's map position and size, and for each item location its bit number, its type, and its exact position in the room.
- **From the community data:** the room names and the list of map squares that exist. The source is [`sm-json-data`](https://github.com/vg-json-data/sm-json-data), the Super Metroid data set from the speedrunning and randomizer communities. It is keyed by **ROM address** (`roomAddress`, and a `nodeAddress` for each item), which is what makes joining it to the ROM exact. **License: CC BY 4.0**, so it may be used and redistributed with attribution (see Credits). It is pinned to a specific commit; the data checked here is `90a10e7` (2026-12-26). Updating is a deliberate step.

### The tables

1. **Rooms**: pointer to name, area, subarea, map X and Y, size in screens, and the set of map squares that exist.
2. **Items**: bit number to type, style, room, exact position in the room, and name. This is also the tool's own **100-item checklist**: the progress display is "which of the 100 item locations are collected, and when", plus the 10 bosses and the named gates.
3. **Map squares**: the ordered list of the 1,286 squares, used to pack the explored map.
4. **Doors**: the ordered list of the 83 persistent doors (bit number, room, position, color, facing), used to pack the door mask.

### Building them

`ram-tap tables build --rom <your .sfc> --names <names file>` reads the ROM, checks its CRC32 (`d63ed5f8`; any other ROM is refused or warned), joins it with the names file, and writes `tables.json` to the data directory. A check at the end confirms: 261 rooms, 100 items with the counts above, 83 doors, 1,286 squares.

### What goes in the repo and what does not

- **Committed:** the names file (room name and ROM address, the existing map squares), with its attribution and the pinned commit; the code that reads the ROM.
- **Not committed:** the ROM, and `tables.json` (which contains values extracted from the ROM). Everything generated stays in your data directory.

## Display

There is **no web portal and no HTTP server.** The display is one terminal report that redraws itself whenever something changes.

- **Event-driven redraw.** The report is redrawn when a tick brings a change (a new event, a mode change, a pause, a mismatch, a clock minute), not on a fixed timer. Idle gameplay produces no flicker.
- **One screen.** The sketch below is the idea; the exact layout is open (U26).

```
 Metroid 3 RAM Tap  run 20261101T164840Z  PLAYING  play            OK
 ─────────────────────────────────────────────────────────────────────
 Room   Crateria · Bomb Torizo Room        wall 15:03:12   game 0:41:12
 Items  58/100   Missiles 25/46  Supers 3/10  PBs 6/10  ET 7/14  RT 2/4
 Bosses 4/10     Gates 3         Map 312 squares
 ─────────────────────────────────────────────────────────────────────
 Session 0:22:10   paused 0:03:41   game time 0:19:02
 ─────────────────────────────────────────────────────────────────────
 15:03:12  0:41:12  item     Spazer                    Brinstar · Spazer Room
 15:02:40  0:40:40  room     Spazer Room               from Red Tower
 15:01:55  0:40:00  clock    40 min
 ...
```

- **Status line:** run, emulator status (playing or paused), mode, and `OK` or `MISMATCH`.
- **Mismatch:** the whole report turns into the alert: a banner at the top with the diff (each value, the tracker's and the game's), the direction (game behind, game ahead, different), and the exact command to resolve it. The terminal bell rings once. The emulator is paused. The event feed below keeps scrolling.
- **Plain mode:** when output is not a terminal (a pipe or a file), the tool prints one line per event instead of redrawing, so it can be tee'd or logged.
- **Read-only, no input.** The report takes no keypresses. **Ctrl-C ends it** (the session ends with reason `stop`).
- **Actions are separate commands.** Anything that changes the tracker is a separate invocation in a second terminal, not input to the report: `ram-tap reconcile` and `ram-tap new-run`, through a small control directory (below). Both are decided for v1; there is no `mark`.

**Control directory.** The running tool watches `data/control/` once per tick. `reconcile` and `new-run` each drop a small JSON file there, which the tool consumes and logs. `status` reads a `status.json` the tool rewrites atomically whenever the report changes. This is plain files, so it needs no sockets, ports or extra dependencies and behaves the same on Linux, macOS and Windows. Keypresses inside the report would need a raw terminal mode and are not planned.

**Terminal support.** Standard ANSI escape codes only. Windows needs virtual-terminal mode switched on at start (a small build-tagged file). The terminal size comes from `COLUMNS` and `LINES` or falls back to 80 by 24; the report is laid out to fit 80 columns and uses more rows if they are available.

## Implementation (Go)

Decision: the helper is a **Go** program that builds to one static binary per platform. No container: it runs directly next to RetroArch, which also avoids the networking problem of reaching the emulator from inside one.

Why Go here: standard library covers everything needed (UDP client, JSON, ANSI terminal output, signals), no runtime to install, easy cross-compilation, and `go test` can run an in-process fake RetroArch UDP server, so the poller and the resume check are tested without an emulator.

**Layout** (follows the package structure of the repo's `artifact-cache` Go app, described in [`skill/new-docker-app`](../skill/new-docker-app/SKILL.md); that skill's Docker parts do not apply here, the [`misc-project`](../skill/misc-project/SKILL.md) conventions do):

```
metroid-3-ram-tap/
  cmd/ram-tap/main.go        subcommands: run, status, reconcile, new-run, tables build, events, verify, version
  internal/config/           environment variables with defaults
  internal/retroarch/        UDP client: READ_CORE_RAM, GET_STATUS, PAUSE_TOGGLE, timeouts, retry once
  internal/ramstate/         decode the whitelist blocks into named fields; pack the explored map
  internal/tables/           build and load tables.json: read the ROM, join the community names
  names/rooms.json           community room names and existing map squares, by ROM address (CC BY 4.0, committed)
  internal/tap/              diff, debounce, snapshots, status records; writes the log
  internal/tracker/          derive events, hold run state, the resume check and reconcile
  internal/report/           the terminal report: layout, redraw on change, plain mode, alert banner
  internal/control/          the control directory: reconcile, new-run in; status.json out
  whitelist.json             addresses and names, loaded at start (not compiled in)
  gates.json                 the complete, verified gate table (committed)
  build.sh                   cross-compile loop into dist/ (gitignored)
```

**Subcommands**
- `run`: poll, write the JSONL log, run the tracker and the resume check, and show the terminal report.
- `status`: print the current report once, from `status.json`, then exit.
- `reconcile --accept-game --reason "..."`: resolve a mismatch by adopting the game's progress (see above).
- `new-run`: archive the current run and start a new one.
- `tables build --rom <file> --names <file>`: read your ROM and the names file, write `tables.json` (see Lookup tables).
- `events`: read a run's logs and print the derived events as JSON or CSV, for your own use.
- `verify`: read the current state and compare it with the 100% save expectations (see Verification).
- `version`: print the release version, commit and Go version baked into the binary.

**Configuration** is environment variables with defaults, as in the repo's other Go apps: `RAMTAP_RETROARCH_ADDR` (default `127.0.0.1:55355`), `RAMTAP_POLL_MS` (default `250`), `RAMTAP_DATA_DIR` (default `./data`, relative to where it is run), `RAMTAP_WHITELIST`, `RAMTAP_TABLES` (default `$RAMTAP_DATA_DIR/tables.json`), `RAMTAP_ROM` (used by `tables build`), `RAMTAP_PAUSE_ON_MISMATCH` (default `true`), `RAMTAP_ON_MISMATCH_CMD` (optional command to run on a mismatch), `RAMTAP_PLAIN` (force plain line output). Logs are structured JSON via `slog` and go to a file in the data directory, not the terminal, because the terminal belongs to the report. The key settings are logged at startup.

**State is JSONL files, not SQLite.** The repo's server-app conventions default to SQLite, but the raw log is append-only and wants to be readable with `grep` and `jq`. SQLite in Go means cgo or a large pure-Go driver, which works against the single static binary. The run state is always rebuildable from the logs, with `state.json` as a cache. A different store can be added later if querying the log gets awkward.

**Build and release: one codebase, several platforms**

The helper uses only the standard library and no cgo, so Go cross-compiles it from any machine with no extra toolchain.

| Target | Why |
|---|---|
| `linux/amd64` | Your main machine |
| `linux/arm64` | Raspberry Pi and similar |
| `darwin/arm64`, `darwin/amd64` | Mac, Apple silicon and Intel |
| `windows/amd64` | RetroArch on Windows has the same network commands |

- **Local build:** `build.sh` loops over the targets, running `CGO_ENABLED=0 GOOS=<os> GOARCH=<arch> go build -trimpath -ldflags "-s -w -X main.version=<version>" -o dist/ram-tap_<version>_<os>_<arch>[.exe] ./cmd/ram-tap`. `dist/` is gitignored.
- **Packaging:** each release asset is a `tar.gz` (a `zip` for Windows) holding the binary, the README and example `whitelist.json`; `gates.json` and the names file are embedded or shipped alongside, named `ram-tap_<version>_<os>_<arch>`. A `SHA256SUMS` file covers all of them.
- **Version:** the release version is baked in with `-ldflags -X`, and `ram-tap version` also prints the commit (from `debug.ReadBuildInfo`) and the Go version.
- **CI workflow** `.github/workflows/metroid-3-ram-tap.yml`, limited to changes under this folder:
  - On pull requests: `go vet` and `go test ./...`, plus a cross-compile of every target as a build check. Nothing is published.
  - On a release tag: the same build, then `SHA256SUMS`, then a GitHub Release with the assets attached. The repo has no existing workflow for binaries (its other workflows build images), so this is a new pattern.
- **Tag name:** this is a monorepo, so tags must be project-specific. Go's module system looks for tags prefixed with the module's directory, so `metroid-3-ram-tap/v0.1.0` would also let `go install github.com/tphummel/junk/metroid-3-ram-tap/cmd/ram-tap@v0.1.0` work (if the `go.mod` module path matches the repo path). GitHub accepts a slash in a tag.
- **Platform differences the code must respect:** use `filepath` and `os.UserHomeDir` for paths, treat `os.Interrupt` as the stop signal everywhere (and `SIGTERM` on Unix), always write `\n` line endings in the JSONL log, and flush the log after every record on all platforms.
- **Downloaded binaries are unsigned.** macOS quarantines them (the fix is `xattr -d com.apple.quarantine ram-tap`, or `go install` to build locally); Windows shows a SmartScreen warning. Signing and notarization need paid developer accounts and are not planned. Linux has no such step.
- **Tests:** the fake RetroArch UDP server is OS-independent, so `go test` can also run on macOS and Windows runners to catch platform bugs. Optional.

## Verification

1. Read `$7E09C2` over UDP and compare with the energy on screen. This proves the offset scheme.
2. Load the completed 100% save. Expected: 230 max missiles, 50 supers, 50 power bombs, 14 energy tanks (1499 max energy), 400 max reserve, every item and beam bit set, 10 bosses, game clock about 2h 17m (matches the run's final IGT).
3. **Build-time verification, by the developer with a debugger, not with the tool**: compare RAM on a fresh new game and on the 100% save, and across a few known states, to confirm the boss bytes and masks, the item bit region (that bit *n* is item *n*), and each entry in `gates.json`.
4. Test the poller and tracker against a fake RetroArch UDP server replaying recorded RAM, so the logic is tested without an emulator.
5. **Resume scenarios**, first on the fake server and then for real:
   - make a RetroArch state, quit, relaunch and load it: expect `match`, no alert
   - load an older state with progress already recorded: expect a game-behind mismatch, emulator paused
   - load an older state mid-run (no title screen in between): expect the discontinuity to be caught on the tick the RAM changes
   - start the tool after playing without it: expect a game-ahead mismatch
   - die and load a state or continue: expect the mismatch when the new RAM appears
   - resume from the in-game save instead of a state, with something lost since: expect a game-behind mismatch
   - fix the game, then separately `reconcile`: expect `mismatch_cleared` and `reconcile` records respectively
   - first attach with a game already well along: expect refusal
6. **The terminal report**: golden-output tests that render the report from a scripted event stream (no emulator), including the mismatch banner and plain mode.
7. **The map**: confirm the explored-map region and its bit order; the count rises as squares are explored; every set bit falls inside the 1,286 existing squares; the 100% save gives a count at or near 1,286; and nothing is written for exploring except the field on other events.
8. **The tables**: `tables build` on your ROM gives 261 rooms, 100 items with the counts above, 83 doors, 1,286 squares, and refuses a ROM with a different CRC32. A room name resolves from a live `$079B`, and an item bit set in the game resolves to the right room and item.

## Failure modes

- UDP replies lost or duplicated: retry once, then skip the tick; never block.
- RetroArch closed or content unloaded: the session ends (see Capture sessions) and the poller waits; a new session starts when RetroArch answers again, and the resume check runs. Paused is not a failure (see Reading rules).
- The poller itself crashes or the machine loses power: there is no `session_end`; the next start repairs it, then the resume check runs. A change in the last quarter second before the crash may not be in the log; if the game has it, it shows as a small game-ahead mismatch.
- The terminal is closed or the tool receives an interrupt: the session ends with reason `stop` (see Capture sessions).
- `PAUSE_TOGGLE` is a toggle: the tool pauses only after `GET_STATUS` says `PLAYING`, and rechecks. If the pause cannot be confirmed, the alert says so.
- Rewind and fast-forward: unsupported. If they change progress, it is a mismatch; if they only move time, timestamps and ordering may mislead.
- Region or ROM revision differences: RAM addresses are the same; ROM table offsets may not be (U10).

## Unknowns

What has to be settled before this design can be called complete. "Needs your machine" means it cannot be resolved without a running RetroArch and your ROM.

| # | Unknown | Blocks | How to resolve |
|---|---|---|---|
| U1 | ~~RetroArch command semantics.~~ **Resolved** (1.22.2 Flatpak): `READ_CORE_RAM` offset is the `$7Exxxx` address minus `$7E0000`; 8 KB fits in one reply; reads and `GET_STATUS` answer while paused. | | Done. |
| U2 | Correctness of the M-confidence addresses: clock, boss flag layout, item-bit region layout. (The boss layout is now confirmed from the ROM, see Game gates.) Also which `$0998` values occur during door transitions, pause and save screens. | event decoding | Build-time verification with a debugger on your machine (Verification 2 and 3). |
| U3 | ~~Item-location table.~~ **Resolved (verified on your ROM):** exactly 100 item locations, the right counts and types, bit numbers sparse from 0 to 154. The table is built from the ROM plus the community data. Still to confirm in the game itself: that bit *n* in `$7ED870` is item *n*. | | Verification 3, in game. |
| U4 | ~~Room names.~~ **Resolved:** `sm-json-data` (speedrunning and randomizer communities), keyed by ROM address, 261 rooms, CC BY 4.0, pinned to commit `90a10e7`. | | Done. |
| U5 | ~~Map coordinates.~~ **Resolved:** the room headers carry the map position and size, rooms fit 64 by 32 per area, 1,286 squares exist. How Ceres and Tourian are drawn only matters for a future map view. | | Done for v1. |
| U6 | When each boss flag is set: at death animation start or end. | boss timestamps | Observed by the developer during build-time verification. |
| U7 | ~~What happens to progress lost in a death.~~ **Resolved:** it is a mismatch, the emulator pauses, and you either fix the game or `reconcile`. No silent rule. | | Done. |
| U8 | ~~Delivery path into Metroid 3.~~ **Resolved:** no Metroid 3 integration. The tool has its own terminal report. | | Done. |
| U9 | ~~Language and home of the helper.~~ **Resolved: Go, in this top-level folder.** See [Implementation](#implementation-go). | | Done. |
| U10 | ~~Which ROM.~~ **Resolved:** your two dumps are identical; 3 MiB, headerless, CRC32 `d63ed5f8`, NTSC Super Metroid (Japan, USA). | | Done. |
| U11 | ~~Pauses and sessions.~~ **Resolved:** session length, paused time and game time are reported separately; no thresholds. | | Done. |
| U12 | ~~Scope of "location".~~ **Resolved:** room and exact pixel position, on every event (requirement 16). | | Done. |
| U13 | ~~Success criteria for v1.~~ **Resolved:** v1 is the poller, the log, the tracker with the strict resume check, the terminal report, and names from the ROM table. Not v1: a map view, equipment events. | | Done. |
| U14 | ~~Release scope.~~ **Resolved:** all five platforms (linux amd64/arm64, macOS arm64/amd64, windows amd64); unsigned macOS and Windows binaries; GitHub Releases; tag scheme `metroid-3-ram-tap/vX.Y.Z`. | | Done. |
| U15 | The game clock: that `$09DA`..`$09E0` really are frames, seconds, minutes and hours; whether they tick through door transitions, the pause menu, item pickups and the Ceres sequence; how far the clock runs against wall time at 1x speed on your ROM; and the hours range. | minute events, the clock check | Watch the four fields for a few minutes in each situation, and compare against a stopwatch. Needs your machine. |
| U16 | Game states. **Seen:** `01` title, `04` file menu, `05` file map, `06`/`07` loading, `08` play, `0C`-`0F` menu opening and open, `10`-`12` menu closing, `1F` new game setup, `28`/`2A` attract demo. `$0727` tells map from equipment. The game clock stops while the menu is open. **Open:** door transition and death values. | mode classification | Walk through doors and die while logging. |
| U17 | Room entry: that `$079B` changes at a sensible moment in the door transition, how elevators and the Ceres and Zebes transitions behave, whether the door pointer `$078D` identifies the entry door, and whether the clock ticks during transitions. | room events | Walk through a few doors, an elevator and a boss room while logging. Needs your machine. |
| U18 | The gate table: finishing it. The event list is enumerable from the ROM (see Game gates); what remains is tracing the three data-driven set sites, naming each event by joining with the community flag list, verifying each in a debugger, and resolving Mother Brain's bit. (**Decided:** doors are not gate events; they are a mask, see U29.) | gate events | Build step 4 (tooling and verification). |
| U19 | ~~Gates as route checkpoints or annotations.~~ **Resolved:** the tool has no route; gates are events in the feed and a count in the report. The list itself is filled in during the build. | | Done. |
| U20 | RetroArch lifecycle details: the exact reply to `GET_STATUS` (content name, core, checksum), how it reports no content, whether the UDP listener answers while paused and while content is loading, what happens to it on quit, whether `PAUSE_TOGGLE` exists and behaves as a clean toggle (needed to pause on a mismatch), and the save-slot variable (`$0952`). | start and end detection, pausing on a mismatch | Part of the U1 experiment. Needs your machine. |
| U21 | ~~Mid-game attach baseline.~~ **Resolved:** there is no baseline. A game in progress must match the tracker exactly or it is a mismatch; the tool never starts tracking a game already in progress. | | Done. |
| U22 | ~~The display.~~ **Resolved:** terminal only. One report that redraws on every change; no web portal. The layout is U26. | | Done. |
| U23 | ~~The definition of "matches".~~ **Resolved (recommended defaults accepted):** the progress set as listed under Resume must match exactly; the clock may be behind but not ahead; the map and the save slot are informational; `reconcile --accept-game` records progress the tracker never saw at an unknown time, with no invented timestamp. | | Done. |
| U24 | New-game detection: the exact RAM values at the start of a new game (energy 99, no items, which flags are set), and how the tool tells a fresh game from a continue; what the Ceres start looks like. | starting a run, refusing a mid-game attach | Start a new game and snapshot it. Needs your machine. |
| U25 | Detecting an in-game save: which game state or variable is set during the save sequence, if any can be read reliably. If none, the `save` event is simply absent. | `save` events (nothing else) | Save at a station while watching `$0998` and the RAM diff. Needs your machine. |
| U26 | ~~The terminal report.~~ **Resolved:** read-only, no input, Ctrl-C to end; the action commands are `reconcile` and `new-run` (plus a read-only `status`). No `mark`, no research. | | Done. |
| U27 | ~~How you resume.~~ **Resolved:** a RetroArch save state, either way; the in-game continue screen is not used. You have not died in your last 10 playthroughs, so the death path is not a priority. Still to observe on your machine: how a state load looks in RAM (the clock landing exactly where it was saved, no mode change). | | Observe in Verification 5. |
| U28 | ~~The explored-map region.~~ **Resolved:** `$7ECD52` + area x `0x100`, live current area at `$7E07F7`; the layout matches the save for all 7 areas. | | Done. |
| U29 | The door mask: that the opened-door bits start at `$7ED8B0` and that bit *n* is the door cap whose object parameter is *n*; the color and facing of each of the 12 door-cap object families (inferred from counts, verified in game); the one or two extra green caps; and that no persistent door lies outside the 83. **Decided:** informational, a count and packed mask on every event. | the door mask | Build-time verification in a debugger: fresh game all clear, 100% save with a plausible set, a door opened in between. |

Items U1, U2, U3 (the in-game half), U6, U15, U16, U17, U18, U20, U24, U25, U27, U28 and U29 need a real emulator, done by the developer during the build. There are no open decisions. Everything else (the poller, the tracker with its resume check, the fake-emulator test harness, the terminal report) can be built and tested without either.

## Build order

1. Spike (U1, U20): enable network commands, read one value, check `GET_STATUS` and `PAUSE_TOGGLE`.
2. Go poller (`go test`-able against an in-process fake RetroArch) with a config whitelist, debouncing, snapshots, pause and resume status records, JSONL log, and the fake RetroArch server for tests (including a paused phase and scripted resumes).
3. Build-time verification against a debugger on the fresh game and the 100% save (U2, U6).
4. **The gate table (U18):** enumerate the events from the ROM, name them from the community flags, verify each, commit `gates.json`. Finished before the tracker is.
5. ROM tables (V1): `tables build` against your ROM and the pinned names file, with its checks (Verification 8). Needed before names, item locations and the packed map can appear.
6. Tracker: derived events, run state, the packed map, `run_start`, the resume check, `mismatch`, `reconcile` and `new-run`, tested with the fake server (Verification 5), then for real (U24, U27).
7. The terminal report: layout, redraw on change, plain mode, the mismatch banner, and the control directory for `reconcile` and `new-run`.

8. Release workflow: cross-compile matrix, checksums, GitHub Release on a tag (see Implementation).

## Credits and licenses

- **Room names and the list of existing map squares** come from [`sm-json-data`](https://github.com/vg-json-data/sm-json-data), "developed by the A Link to the Past Randomizer & Super Metroid Randomizer communities", licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The committed names file is a reduced extract of it (room name, ROM address, existing map squares), pinned to commit `90a10e7f75e00493f3a6568b2255ed4632b5e665` (2026-12-26), and changed from the original in being reduced and re-keyed. Any redistribution of the names file or the release binaries carries this notice.
- **The ROM** is not distributed. It is read from a cartridge you own, at table-build time only.

