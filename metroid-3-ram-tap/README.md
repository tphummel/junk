# Metroid 3 RAM Tap: design

Status: **draft, not built.** Nothing here has been run against a live emulator. Every RAM address is from memory of the community RAM map and must be verified (see [Verification](#verification)). The [Unknowns](#unknowns) section lists what has to be settled before this design is complete.

## Goal

Track a running Super Metroid game (Snes9x core in RetroArch, on Linux) in near real time and keep a durable record of progress:

- where Samus is (area, room, map position)
- timestamps (wall clock and the game's own clock)
- items, beams, suits and tanks collected
- current and maximum ammo, energy and reserve
- bosses defeated

The record feeds the [Metroid 3](../web/metroid-3/) tracker, which today is filled in by hand.

## Requirements

1. **Every item, tank, pack, beam, suit and boss event carries both clocks**: the wall-clock time and the in-game time (hours, minutes, seconds, plus frames for precision). No pickup or boss event may be recorded without them.
2. **Poll four times a second.**
3. **Pausing and resuming the emulator is supported.** Fast-forward, rewind, save-state loading and special death handling are not.
4. **A `clock` event for every in-game minute** (see [In-game clock](#in-game-clock-and-minute-events)).
5. **A `room` event every time Samus enters a room**, with both clocks (see [Room and menu events](#room-and-menu-events)).
6. **Menu events when the in-game Start menu (map and equipment screens) is opened and closed**, with both clocks.
7. **Progress is read from live RAM**, never from the save file, so nothing waits for a save room.
8. **Game gates and story events are recorded as events**, for example breaking the glass tube that opens the way into Maridia, with both clocks (see [Game gates and story events](#game-gates-and-story-events)).
9. **Session start and session end events** bracket every capture, with the initial state, both clocks and the reason it ended (see [Capture sessions](#capture-sessions-initial-load-and-end)).

## Non-goals

- Writing to the emulator's memory, cheating, or changing the game.
- Netplay, randomizer support, or ROM hacks. Vanilla only for now.
- Shipping the ROM, or anything extracted directly from it, in this repo.
- Real-time rendering at game frame rate. A few polls per second is enough.
- Reading the `.srm` save file or RetroArch save states. Progress comes from live RAM, so nothing waits for a save room.
- Special handling for fast-forward, rewind, save-state loading or run-ahead. The player does not use them, so the design does not support them. Pausing and resuming the game is expected and supported.
- Special handling for dying. The design only keeps it harmless (see [Reading rules](#reading-rules)); it does not try to model it.

## Overview

```
RetroArch + Snes9x core
        │  UDP localhost:55355  (READ_CORE_RAM / GET_STATUS)
        ▼
 poller (Go, one binary)  ──►  append-only diff log  (JSONL, raw source of truth)
        │                                   │
        │                                   ▼
        │                           event deriver (separate pass)
        │                                   │
        ▼                                   ▼
  live bridge (optional)  ───────────►  Metroid 3 (live) or file import (batch)
```

Three layers, kept apart so each can be fixed without redoing the others:

1. **Poller**: reads a whitelist of addresses, writes only what changed.
2. **Deriver**: turns raw diffs into meaningful events ("Missile collected, Norfair, Cathedral"), using lookup tables.
3. **Bridge**: delivers events to Metroid 3.

## Where the game's state lives

Three different things get called "the save", and only one of them is live. This design reads only the live one.

| What | Where | When it changes | Used here? |
|---|---|---|---|
| **Live work RAM** | The emulated console's 128 KB of RAM, held in memory by the running core | Every frame. An item pickup, a missile fired or a boss kill is visible the instant it happens. | **Yes.** This is what is polled. |
| **Save file** (`.srm`) | A file on disk holding the cartridge's battery-backed save RAM: three save slots | Only when the game saves (at a save station) *and* the frontend flushes it, which RetroArch does at an interval or on exit. | No. Too slow, and it only holds what you last saved. |
| **Save state** (RetroArch's state slot) | A snapshot of the whole emulator: CPU registers, all RAM, video memory | When you make one | No. Core-specific blob format, and nothing here needs it. |

How they relate: the game keeps the player's progress (items, tanks, boss and event flags) in a block of **live RAM**, around `$7ED7C0` to `$7ED91A` (M confidence). It is updated the moment something happens. Saving at a save station just *copies that block into the save slot*, and loading a game copies it back. So live RAM is always at least as current as the save file, and you never need to save to see progress.

The emulator's own internals (CPU registers, the core's data structures) are not read directly. The libretro core hands RetroArch a pointer to the emulated work RAM and save RAM, and RetroArch's network commands read through that. Scanning the emulator process's memory instead would be fragile and is not needed.

One consequence, shared with the death case: after a death the game reloads the last *saved* data into live RAM, so unsaved progress disappears from live RAM too (U7).

## RetroArch side

- Enable Settings > Network > Network Commands (config key `network_cmd_enable`, port `network_cmd_port`, default 55355). It listens on localhost.
- Commands used: `READ_CORE_RAM <hex offset> <byte count>` (reply is the same prefix plus hex bytes) and `GET_STATUS` (playing or paused, content, core). `READ_CORE_MEMORY` is the alternative if the offsets don't line up. Exact semantics must be confirmed on the target build (U1).
- Use the current Snes9x libretro core. The old 2002/2005/2010 ports may not expose RAM the same way.
- Alternatives if the raw UDP route is awkward: SNI or QUSB2SNES (which I believe can drive RetroArch and give a websocket a browser can use), or Mesen2 with Lua for address discovery.

## What to read

Work RAM offset equals the `$7Exxxx` address minus `$7E0000`. Confidence: **H** = confident, **M** = verify first, **L** = low, find it empirically (U16, U17).

| Address | Meaning | Conf. |
|---|---|---|
| `$7E0998` | Game state (`08` = normal gameplay) | H |
| `$7E079B` | Current room: 16-bit pointer to the room header in ROM bank `$8F` | H |
| `$7E078D` | Door pointer for the door being used in a transition: which door the room was entered by | L |
| `$7E0727` | Which pause screen is showing (map or equipment) | L |
| `$7E079F` | Area: 0 Crateria, 1 Brinstar, 2 Norfair, 3 Wrecked Ship, 4 Maridia, 5 Tourian, 6 Ceres | H |
| `$7E09C2` / `$09C4` | Energy / max energy | H |
| `$7E09D6` / `$09D4` | Reserve energy / max reserve | H |
| `$7E09C6` / `$09C8` | Missiles / max | H |
| `$7E09CA` / `$09CC` | Super missiles / max | H |
| `$7E09CE` / `$09D0` | Power bombs / max | H |
| `$7E09A2` / `$09A4` | Items equipped / collected (bitmask) | H |
| `$7E09A6` / `$09A8` | Beams equipped / collected (bitmask) | H |
| `$7E0AF6` / `$0AFA` | Samus X / Y position in the room | H |
| `$7E09DA`..`$09E0` | Game clock: frames, seconds, minutes, hours | M |
| `$7ED820`..`$D82F` | Event and boss flags (one byte per area from `$D828`) | M |
| `$7ED8B0`..`$D8EF` | Opened-door bits (doors that stay open once opened) | L |
| `$7ED908`..`$D91A` | Map-explored and map-station bits | L |
| `$7ED870`..`$D8AF` | Item-collected bits, one per pickup location | M |

Item mask bits (`$09A4`): Varia `0001`, Spring Ball `0002`, Morph Ball `0004`, Screw Attack `0008`, Gravity `0020`, Hi-Jump `0100`, Space Jump `0200`, Bombs `1000`, Speed Booster `2000`, Grapple `4000`, X-Ray `8000`.
Beam mask bits (`$09A8`): Wave `0001`, Ice `0002`, Spazer `0004`, Plasma `0008`, Charge `1000`.

The poller reads a handful of contiguous blocks per tick (`$079B`..`$07A0`, `$0998`, `$09A2`..`$09D6`, `$09DA`..`$09E1`, `$0AF6`..`$0AFB`, `$D820`..`$D8AF`, and the door and map bits), not one request per address. The whitelist lives in a config file, not in code, so a corrected address needs no code change.

## The diff log

Append-only JSON Lines, one record per poll that saw a change, flushed on every write so a crash loses nothing. Raw diffs are the source of truth; events are derived from them later.

```json
{"t":"2026-12-27T15:03:12.4Z","igt":[0,41,12],"changes":[{"addr":"09C8","name":"maxMissiles","old":45,"new":50}]}
```

- A full whitelist **snapshot** inside the `session_start` record, and again every few minutes, so state can be rebuilt from any point.
- Both clocks on every record: wall time and in-game time. If they diverge, the emulator was paused.
- Whitelist only. Diffing all 128 KB would log tens of KB a second of frame counters, scroll, sprites and RNG.
- **The clock is read every tick but not diffed byte for byte.** The frames and seconds fields change on every poll, so diffing them would write four records a second. They are used to fill in the `igt` field on each record, and the log gets a clock record only when the minute changes (see [In-game clock](#in-game-clock-and-minute-events)).
- **Research mode** is separate: diff all of RAM with a noise mask (bytes that change during a minute of idle play are masked out). Used only to find addresses, never in normal play.

## Reading rules

- Classify the game state (`$0998`) on every tick into a **mode**: `play` (normal gameplay), `door` (room transition), `menu` (the in-game Start menu, including its fade in and out), `title` (title, file select, loading) and `other` (death, cutscenes). The exact state values for each mode are an open item (U16). Mode changes are logged as `mode` records; they are the source of the room and menu events below.
- Item, ammo, boss and clock values are only trusted in `play`, `door` and `menu`. In `title` and `other` the work RAM is mid-load and holds junk, so those ticks are skipped.
- Debounce: a new value must hold for two consecutive polls before it is logged.
- **Pause and resume are expected.** `GET_STATUS` is polled on every tick; a change between playing and paused writes a `status` record (`{"t":...,"status":"PAUSED"}` and `PLAYING`). While paused, RAM does not change and the in-game clock stops, so no game diffs appear. If RetroArch stops answering reads while paused, a timeout during a paused status is a normal gap, not an error (U1).
- The in-game Start menu is a different game state from normal gameplay (`08`), and its values are not junk: RAM is stable and valid while it is open. Only the player-equipment toggles on the equipment screen change anything (the "equipped" masks), and those are ordinary diffs.
- **Death and reloads get no special handling.** RAM returning to an older save shows up as ordinary diffs (values going down). The log stores them raw. The deriver only reacts to increases and newly set bits, and records each item, tank, boss flag or location once (see [Derived events](#derived-events)), so nothing is un-collected and nothing is double-counted.
- **Poll four times a second** (every 250 ms). A tick is a handful of small block reads over localhost, well under a few milliseconds. A pickup is timestamped to within a quarter second and reaches the tracker within a quarter second. Only changes are written. The interval is configurable.
- Reading several blocks takes a few milliseconds, so a read can straddle a game frame and see two blocks from slightly different moments. The debounce rule (a value must hold for two polls) absorbs this; at 4/s it is rare and harmless.
- Do not use "the room at poll time" to say where an item was found. A one-second poll credits the next room if the player leaves quickly. Use the item's own bit index (see tables).

## Capture sessions: initial load and end

A **capture session** is one continuous stretch of the tool watching a running game. It gets a `session_start` event and a `session_end` event. They are the bounds the rest of the log hangs on, and they map directly onto Metroid 3's session start and stop events.

### Session start (initial load)

Emitted on the first successful read of a running game: when the poller starts while RetroArch is already running, or when RetroArch is launched later and the poller was waiting. It is the first line of the session's log file, and carries:

```json
{"type":"session_start","sessionId":"20261227T150000Z","t":"2026-12-27T15:00:00.1Z","igt":[0,41,12],"frames":31,"reason":"attach","mode":"play","initial":true,
 "tool":{"version":"0.1.0","whitelist":"sha256:..."},
 "retroarch":{"status":"PLAYING","core":"...","content":"...","crc":"..."},
 "snapshot":{"...":"every whitelisted value, decoded and raw"}}
```

- **Both clocks** (requirement 1), and the first room, marked `initial`.
- **What it is watching:** whatever `GET_STATUS` returns (core and content name, and a checksum if it provides one). The checksum can confirm it is the expected ROM without storing the ROM (U10, U20).
- **Tool identity:** the version and a hash of the whitelist, so a log can be tied to the code and address table that wrote it.
- **The snapshot is the baseline.** If the tool attaches mid-game, everything already collected is already set. The deriver must **not** turn that into a burst of item events stamped "now". Items, tanks and bosses present in the start snapshot are reported once as "already had at start" with no timestamp, and only changes after it become timed events. This is the main reason the start event exists (U21).

### Loading a game inside a session

Starting a game in RetroArch is not the same as a capture session starting. When the mode goes from `title` (title screen, file select, loading) into `play`, a `load` event is emitted with the save slot and the clock the game restarted from (slot variable: M-L confidence). It is also how a death or reset shows up: the clock jumps back and a `load` follows. This keeps the once-only rule honest without any rollback code, and tells you where the "unsaved progress lost" case happened (U7).

### Session end

Emitted once, when any of these happens:

| Reason | How it is detected | Timestamp used |
|---|---|---|
| `stop` | the poller is stopped (Ctrl-C, SIGTERM, service stop) | now |
| `content_unloaded` | `GET_STATUS` reports no content | now |
| `emulator_unreachable` | no reply for 5 seconds (configurable) | the **last successful poll**, with the detection time as `detectedAt` |
| `crash_recovered` | at the next start, the previous log has a `session_start` and no `session_end` | the last record's time in that log |

A `session_end` carries both clocks as of the last good read, the reason, and a short summary: polls made, polls missed, events by type, and the in-game minutes played. It is the last line of the file.

- RetroArch closing mid-game leaves no warning, so `emulator_unreachable` is stamped with the last time it was actually seen, not the moment the timeout fired.
- Crash recovery means the start-up scan reads only the tail of the most recent log file. If a `session_start` has no matching end, a repair `session_end` is appended to that file before the new session opens.
- Pausing the emulator does **not** end a session. A paused game answers reads normally (U1, U20) and only adds `status` records.

### Layout

One JSONL file per capture session, named by its start time (`ramtap-20261227T150000Z.jsonl`), so an import is "give me this file" and a session can be deleted or archived whole.

### How this maps into Metroid 3

- `session_start` and `session_end` become a Metroid 3 session start and stop, at their `t`.
- `status` `PAUSED` and `PLAYING` inside a capture session can become a stop and a start as well (the open decision U11), so paused time is not counted as played.
- `load` events mark where an in-game restart happened, for the death case.

## Derived events

The deriver reads the log and emits:

| Source diff | Event |
|---|---|
| bit set in `$09A4` / `$09A8` | item, suit or beam collected |
| max missiles/supers/power bombs +5 | ammo pack collected |
| max energy +100 / max reserve +100 | energy tank / reserve tank |
| bit set in `$D8xx` item region | pickup at a specific location index |
| bit set in boss flags | boss defeated |
| `$079B` / `$079F` change | room / area change |
| `status` record (`PAUSED` / `PLAYING`) | pause and resume markers, used for play-time and sessions |
| `session_start` / `session_end` records | capture bounds, with the initial state and the reason for ending |
| mode enters `play` from `title` | `load` event: a game was loaded or continued, with the save slot and the clock it started from |
| bit set in the event, door or map regions | `gate` event, named from `flags.json`; unnamed bits still emit an `unnamed` gate event (see Game gates) |
| minute change in the game clock | `clock` event, one per in-game minute (see below) |
| `$079B` changes while in `play` or `door` | `room` event: entered room (see below) |
| mode enters / leaves `menu` | `menu` open and close events; screen changes inside the menu |

Rule: each item bit, pack, tank, boss flag and location index produces **one** event, the first time it is seen set. Decreases in the log are ignored. That makes death and reloading harmless without any rollback logic, but it also means that an item picked up and then lost to a death before saving stays recorded as collected, at its first timestamp (U7).

It needs two lookup tables (below). Without them it can still report *what* was collected and *when*, but not *where*.

## In-game clock and minute events

Yes: every time the in-game clock rolls over to a new minute, there is an event.

- **Source:** the game clock at `$7E09DA` (frames), `$09DC` (seconds), `$09DE` (minutes), `$09E0` (hours). M confidence (U2, U15).
- **Detection:** the poller reads the clock on every tick (4 a second). A minute is 60 in-game seconds, so a rollover is seen within 250 ms of it happening. No tick is needed more often.
- **The event** carries both clocks:
  ```json
  {"type":"clock","t":"2026-12-27T15:04:12.5Z","igt":[0,42,0],"wallOffsetMs":-300}
  ```
  `igt` is hours, minutes, seconds. `t` is when the poller saw it. `wallOffsetMs` is the optional refinement: the seconds and frames fields say how far past the exact rollover the poll landed, so the true rollover time is `t` plus that offset (when no pause happened in between).
- **It is the game's clock, not wall time.** It stops when the game is paused, so minute events stop too. While RetroArch reports `PLAYING`, a gap with no minute events means the game is not in gameplay (menus, a long transition). That makes the minute event a heartbeat as well as a counter.
- **If polls are missed** (a lost UDP reply), the next poll may see the minute jump by two. The deriver emits one event per skipped minute, marked `"filled":true`, so the series has no holes.
- **After a death** the game reloads an earlier clock value (the game time is part of the saved data). The deriver keeps a high-water mark and emits only minutes above it, the same once-only rule as for items. Minutes replayed after the death add no new events.
- **The gameplay gate:** clock records follow the same rule as everything else (only logged while `$0998` says gameplay). A minute that rolls over during a door transition is therefore reported on the first poll after it, a second or two late, with the correct `igt`.
- **Volume:** about 60 events an hour. Negligible.
- **Delivery:** the SSE stream sends `clock` events, and the log import carries them. In Metroid 3 each completed step can then be given its in-game time (total minutes, the field already used for saves and the finish) automatically instead of by hand, and the clock heartbeat can start and stop sessions (U11).
- **Region:** the game counts frames, 60 to a "second" regardless of region. On a 50 Hz PAL ROM a game minute is longer than a real minute (U10, U15). NTSC at normal speed: game time and wall time advance together.

## Room and menu events

### Every event carries both clocks (requirement 1)

Each derived event, whatever its kind, has this shape:

```json
{"type":"item","name":"Spazer","t":"2026-12-27T15:03:12.4Z","igt":[0,41,12],"frames":31,"window":{"t":["2026-12-27T15:03:12.15Z","2026-12-27T15:03:12.40Z"],"igt":[[0,41,12],[0,41,12]]}}
```

- `t` and `igt` (with `frames`) are from the first poll that saw the change.
- `window` gives the previous poll as well, so the true moment is bracketed to within 250 ms on both clocks. At 60 frames a second that is about 15 frames.
- The clock is read in the same tick as the value that changed, so the two always belong together. This holds for items, packs, tanks, beams, suits, bosses, rooms, menu events and clock events alike.

### Entering a room

- A `room` event is emitted when the room pointer `$079B` changes. It carries: the new room pointer (name and map position once the table is built), the previous room, the area, and both clocks.
- Optional extras, each marked for verification: the door used (`$078D`, L confidence), and Samus's X and Y on the first poll in the room.
- **Entry, not exit.** Leaving a room is the next entry. Time spent in a room, in game time and wall time, is computed from consecutive events.
- **Timing:** the pointer changes during the door transition, and the transition takes about a second or two, so a `room` event is stamped at the first poll that sees the new pointer, within a quarter second of it changing. Rooms cannot be entered and left between two polls through doors. Elevators and other transitions need checking (U17).
- **Also emitted:** the first room read when the poller starts, and after loading a game, marked `"initial":true` so it is not counted as an entry.
- **Volume:** a few hundred room events per hour of play.
- **In the tracker:** Metroid 3 has no concept of room events yet. They are in the log and the stream. The natural consumers are a room trail on the map view and per-room time spent, not the checklist.

### Opening and closing the Start menu

- The Start menu is a game state, not an emulator pause, and it is separate from the RetroArch `PAUSED` status. Both are recorded, as different event types: `status` (emulator paused or playing) and `menu` (in-game Start menu opened or closed).
- A `menu` open is emitted at the first poll where the mode becomes `menu` (the fade-out into the pause screen counts as the start of opening). A `menu` close is emitted at the first poll back in `play` after the fade-in.
- A `screen` event records the map screen and the equipment screen being shown (`$0727`, L confidence), for opening the map versus checking equipment. Switching between the screens inside the menu is recorded the same way.
- **Both clocks matter here.** If the game clock stops while the menu is open (to confirm, U15), the in-game time at open and at close is the same, while the wall time is not. The difference is the time spent in the menu. That is a clean measure of menu time that the emulator pause alone could not give.
- **Equipment toggles** made in the equipment screen change the equipped masks and show up as ordinary raw diffs, which the deriver can turn into `equipment` events if wanted. Not required.
- **Four-per-second caveat:** the menu fade states last a few frames each, so a very short open and close (under about a quarter second) can be missed. A deliberate open takes longer than that.

## Game gates and story events

"Gates" here means the one-off changes that open up the game or mark the story: breaking the Maridia glass tube, powering up the Wrecked Ship, the Tourian statues, Mother Brain's glass, the escape timer starting, saving the animals, and similar. Each should be an event with both clocks, like items and bosses.

### Why a generic design

The game keeps most of these as **persistent flag bits** in the same live RAM block as the boss flags, so they can be treated like any other latched bit. I do not have a trustworthy list of which bit is which gate, and getting that wrong would silently mislabel events. So the design does not hard-code names. It records *every* change in the flag regions and names the bits from a data file.

- **Regions watched:** the event and boss flags (`$7ED820`..`$D82F`), the opened-door bits and the map bits. Together a few hundred bytes. The exact regions and sizes are verified in the research step (U18).
- **`flags.json`** maps a byte, a bit and a name, with a category (`gate`, `boss`, `map`, `door`) and a description. It is loaded at start, so a new name is a data edit, not a code change.
- **The event:** when a watched bit becomes set, a `gate` event is emitted with the name and both clocks, in the same shape as every other event. A bit with no name still emits, as `unnamed` with its address and bit (for example `D82A.3`), so nothing is lost while the table is incomplete.
- **Once only**, like items: the first time a bit is seen set. A bit cleared by a reload does not un-fire it.

### Naming a gate: the workflow

You find the bit by doing the thing once:

1. Run the poller. Do the action in game (break the tube).
2. Right then, run `ram-tap mark "broke maridia tube"` (or press a Mark button in the Metroid 3 page, via `POST /mark`).
3. The log now has a marker and, within a second, a diff showing one or two new bits. `ram-tap research --suggest` lists the bits that changed within a few seconds of each marker and proposes `flags.json` entries with your label as the name.
4. Review, accept, commit the data file. From then on that gate is a named event.

This is the same snapshot-diff method used for finding the boss bits and item bits, with the marker supplying the human label. It works for any gate that sets a persistent bit, including ones nobody has documented.

### What this will and will not catch

- **Caught:** anything that sets a persistent bit: events, bosses, opened colored doors, map stations.
- **Not caught:** things that are only room state and not saved. If breaking the tube changes only the room and sets no bit, it would not show in these regions; the research step shows which case it is (U18). The tube is believed to have an event bit, but that is unverified.
- **The full list is built during the build, not decided now.** `flags.json` starts empty (or with only the confirmed boss bits) and is filled in by the marker workflow above as each gate is found while playing, so nothing needs to be listed in advance. Unnamed bits are still captured meanwhile.
- **Starting points to check** (from general game knowledge, **not** verified and not a list from the ROM): Maridia tube broken, Wrecked Ship power on, the four Tourian statues, Mother Brain's glass broken, escape timer started, animals saved. Your own list wins.

### In the tracker

Metroid 3's route has items and bosses but no gate checkpoints. Two ways to use gate events, a decision (U19): show them in the Log tab as annotations on the timeline, or add them as new route checkpoints (a `Gate: ...` category next to the existing Ceres Escape milestone), which also means changing the built-in route and the 100% totals checks.

## Lookup tables (offline, from your own ROM)

The ROM is needed once, offline, never at runtime.

1. **Room table**: room header pointer to area, map X and Y, width and height. The room header stores the map position, so the same table is the coordinates database for a map view.
2. **Room names**: the ROM has no room names. They come from a community list keyed by header address. The route in Metroid 3 already uses community names ("Big Pink", "Green Hill Zone"), so this must match.
3. **Item-location table**: item bit index to room and item type, built by scanning the ROM's item data or from a community list.

Generated tables and any dump of ROM bytes stay out of this repo. The RAM addresses and the code that reads them are fine to commit.

## Getting events into Metroid 3

Metroid 3 is a browser-only app (no backend), so three options:

- **A. File import.** The deriver writes events as a Metroid 3 import. Simplest, no live updates. First milestone.
- **B. Local bridge.** The Go helper serves the events over **Server-Sent Events** (plain `net/http`, no extra dependency) on localhost and the page reads them with `EventSource`. The helper sends CORS headers for the Metroid 3 origin. Works in Chromium and Firefox from an https page; Safari blocks it, and newer Chromium may show a local-network permission prompt (U8). SSE is one-way, which is all the page needs; a websocket would add a third-party dependency for nothing.
- **C. The page speaks QUSB2SNES itself.** No helper of mine to run, if that bridge works with RetroArch.

Matching a derived event to a route step: same category and same room or location index completes that planned step with the event's timestamp. Anything off-route becomes an unplanned step, using the existing "add step" path. Sessions could start and stop from `GET_STATUS` (playing or paused), using the existing session events.

## Implementation (Go)

Decision: the helper is a **Go** program that builds to one static binary per platform. No container: it runs directly next to RetroArch, which also avoids the networking problem of reaching the emulator from inside one.

Why Go here: standard library covers everything needed (UDP client, JSON, HTTP and SSE, signals), no runtime to install, easy cross-compilation, and `go test` can run an in-process fake RetroArch UDP server, so the poller is tested without an emulator.

**Layout** (follows the package structure of the repo's `artifact-cache` Go app, described in [`skill/new-docker-app`](../skill/new-docker-app/SKILL.md); that skill's Docker parts do not apply here, the [`misc-project`](../skill/misc-project/SKILL.md) conventions do):

```
metroid-3-ram-tap/
  cmd/ram-tap/main.go        subcommands: run, research, mark, derive, verify, version
  internal/config/           environment variables with defaults
  internal/retroarch/        UDP client: READ_CORE_RAM, GET_STATUS, timeouts, retry once
  internal/ramstate/         decode the whitelist blocks into named fields
  internal/tap/              diff, debounce, snapshots, status records; writes the log
  internal/derive/           log to events (once-only rule), using the lookup tables
  internal/server/           /health, /state, /events (SSE), POST /mark, CORS for the Metroid 3 origin
  whitelist.json             addresses and names, loaded at start (not compiled in)
  build.sh                   cross-compile loop into dist/ (gitignored)
```

**Subcommands**
- `run`: poll, write the JSONL log, serve `/health`, `/state` and `/events`.
- `research`: full-RAM diff with the noise mask, for finding addresses.
- `mark "label"`: record a labelled marker at the current time, both clocks included (also `POST /mark`, so the Metroid 3 page can offer a button). Used to name gates, below.
- `derive`: read a log, write events and a Metroid 3 import file (option A).
- `verify`: read the current state and compare it with the 100% save expectations (see Verification).
- `version`: print the release version, commit and Go version baked into the binary.

**Configuration** is environment variables with defaults, as in the repo's other Go apps: `RAMTAP_RETROARCH_ADDR` (default `127.0.0.1:55355`), `RAMTAP_POLL_MS` (default `250`), `RAMTAP_DATA_DIR` (default `./data`, relative to where it is run), `RAMTAP_WHITELIST`, `RAMTAP_HTTP_ADDR` (default `127.0.0.1:8080`), `RAMTAP_ALLOW_ORIGIN` (the Metroid 3 origin). Logs are structured JSON via `slog`; the key settings are logged at startup.

**State is a JSONL file, not SQLite.** The repo's server-app conventions default to SQLite, but the raw log is append-only and wants to be readable with `grep` and `jq`. SQLite in Go means cgo or a large pure-Go driver, which works against the single static binary. A different store can be added later if querying the log gets awkward.

**Build and release: one codebase, several platforms**

The helper uses only the standard library and no cgo, so Go cross-compiles it from any machine with no extra toolchain.

| Target | Why |
|---|---|
| `linux/amd64` | Your main machine |
| `linux/arm64` | Raspberry Pi and similar |
| `darwin/arm64`, `darwin/amd64` | Mac, Apple silicon and Intel |
| `windows/amd64` | RetroArch on Windows has the same network commands |

The list is a proposal (U14).

- **Local build:** `build.sh` loops over the targets, running `CGO_ENABLED=0 GOOS=<os> GOARCH=<arch> go build -trimpath -ldflags "-s -w -X main.version=<version>" -o dist/ram-tap_<version>_<os>_<arch>[.exe] ./cmd/ram-tap`. `dist/` is gitignored.
- **Packaging:** each release asset is a `tar.gz` (a `zip` for Windows) holding the binary, the README and an example `whitelist.json`, named `ram-tap_<version>_<os>_<arch>`. A `SHA256SUMS` file covers all of them.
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
3. Snapshot-diff RAM before and after defeating one boss, and before and after one item. That confirms the boss bits and the item bit region, and which bit is which.
4. Test the poller and deriver against a fake RetroArch UDP server replaying recorded RAM, so the logic is tested without an emulator.

## Failure modes

- UDP replies lost or duplicated: retry once, then skip the tick; never block.
- RetroArch closed or content unloaded: the session ends (see Capture sessions) and the poller waits; a new session starts when RetroArch answers again. Paused is not a failure (see Reading rules).
- The poller itself crashes or the machine loses power: there is no `session_end`; the next start repairs it (see Capture sessions).
- Rewind, save-state loading and fast-forward: unsupported. If they happen, the log still holds raw diffs, but timestamps and ordering may mislead.
- Death: RAM goes back to the last save. Harmless to the log; see the once-only rule and U7.
- Region or ROM revision differences: RAM addresses are the same; ROM table offsets may not be (U10).

## Unknowns

What has to be settled before this design can be called complete. "Needs your machine" means it cannot be resolved without a running RetroArch and your ROM.

| # | Unknown | Blocks | How to resolve |
|---|---|---|---|
| U1 | RetroArch command semantics on your build: `READ_CORE_RAM` vs `READ_CORE_MEMORY`, how Snes9x maps `$7E0000`, max bytes per UDP reply, whether reads and `GET_STATUS` still answer while the game is paused, and differences in Flatpak/AppImage/distro builds. | the transport, everything | 10-minute experiment (Verification step 1). Needs your machine. |
| U2 | Correctness of the M-confidence addresses: clock, boss flag layout and which bit is which boss, item-bit region layout. Also which `$0998` values occur during door transitions, pause and save screens. | event decoding | Snapshot-diff method and the 100% save (Verification 2 and 3). Needs your machine. |
| U3 | Item-location table: the order of the 100 item bits and whether tanks, items and chozo/hidden items share one array. Source: ROM scan or community list. | "where was it collected" | Write the ROM scan, or learn the table by playing. Needs your ROM. |
| U4 | Room names keyed by header address: which source, its license, and whether it matches the route's names; rooms with several states. | room names, step matching | Choose a source, then script a cross-check against the 80 room names in the route. |
| U5 | Map coordinates: whether the room header's map X/Y are enough for the map view, and how Ceres and Tourian are drawn. | map view | Extract headers from the ROM and plot them. Needs your ROM. |
| U6 | When each boss flag is set: at death animation start or end, and how that compares with when you mark "Boss Clear" in the route. | boss timestamps | Observe during step 3 of Verification. |
| U7 | After a death, an item picked up since the last save is lost in the game but stays recorded (once-only rule, first timestamp wins). Is that what you want, or should the re-collection time replace it? | timestamps after a death | Decision (yours). |
| U8 | Delivery path into Metroid 3: file import first, or live; if live, bridge (B, SSE) vs QUSB2SNES (C). Whether QUSB2SNES or SNI work with your RetroArch version. Browser support for a localhost event stream from an https page. | the bridge | Decision, then a small spike. |
| U9 | ~~Language and home of the helper.~~ **Resolved: Go, in this top-level folder.** See [Implementation](#implementation-go). | | Done. |
| U10 | Which ROM you have: region (NTSC-US, PAL, JP), header or headerless, hash. Affects ROM table extraction, not RAM reads. | tables | `sha1sum` the file and compare with known-good dumps. Needs your ROM. |
| U11 | Pause handling: should `PAUSED` and `PLAYING` automatically stop and start Metroid 3 sessions, and should play time come from session events or from the in-game clock? | timestamps, sessions | Decision (yours), then a short test. |
| U12 | Scope of "location": room-level is cheap. Pixel position (`$0AF6`/`$0AFA` plus scroll) is a bigger feature. | map view | Decision (yours). |
| U13 | Success criteria: how fresh "near real time" has to be, and which fields are must-have for a first version. | milestones | Decision (yours). |
| U14 | ~~Release scope.~~ **Resolved:** all five platforms (linux amd64/arm64, macOS arm64/amd64, windows amd64); unsigned macOS and Windows binaries; GitHub Releases; tag scheme `metroid-3-ram-tap/vX.Y.Z`. | | Done. |
| U15 | The game clock: that `$09DA`..`$09E0` really are frames, seconds, minutes and hours; whether they tick through door transitions, the pause menu, item pickups and the Ceres sequence; how far the clock runs against wall time at 1x speed on your ROM; and the hours range. | minute events, IGT on steps | Watch the four fields for a few minutes in each situation, and compare against a stopwatch. Needs your machine. |
| U16 | Game states and menu: the `$0998` values for each of normal play, door transitions, the Start menu (fade out, loaded, fade in), death, title and loading; which variable tells the map screen from the equipment screen; whether the game clock stops while the menu is open. | mode classification, menu events | Step through each situation while reading `$0998`, and note the values. Needs your machine. |
| U17 | Room entry: that `$079B` changes at a sensible moment in the door transition, how elevators and the Ceres and Zebes transitions behave, whether the door pointer `$078D` identifies the entry door, and whether the clock ticks during transitions. | room events | Walk through a few doors, an elevator and a boss room while logging. Needs your machine. |
| U18 | Which gates set a persistent bit, and where: the exact flag, door and map regions and their sizes, the glass tube in particular, and whether any gate you care about is room state only. | gate events | The marker-and-diff workflow (above). Needs your machine. |
| U19 | Whether gate events become route checkpoints in Metroid 3 or only annotations in the Log. (The list of gates is **resolved**: it is filled in during the build with the marker workflow.) | the tracker integration | Decision (yours). |
| U20 | RetroArch lifecycle details: the exact reply to `GET_STATUS` (content name, core, checksum), how it reports no content, whether the UDP listener answers while paused and while content is loading, what happens to it on quit, and the save-slot variable used by `load` events. | start and end detection | Part of the U1 experiment. Needs your machine. |
| U21 | How a mid-game attach appears in Metroid 3: items already collected at the start have no timestamp. Leave their route steps unmarked and list them in the import report, or mark them done with an unknown time? | the import | Decision (yours). |

Items U1, U2, U3, U5, U6, U10, U15, U16, U17, U18 and U20 need a real emulator or the ROM. U4, U7, U8, U11, U12, U13, U19 and U21 are decisions that cost nothing to make. Everything else (the poller, the deriver, the fake-emulator test harness, the Metroid 3 import) can be built and tested without either.

## Build order

1. Spike (U1): enable network commands and read one value.
2. Go poller (`go test`-able against an in-process fake RetroArch) with a config whitelist, debouncing, snapshots, pause and resume status records, JSONL log, and the fake RetroArch server for tests (including a paused phase).
3. Verification on the 100% save and snapshot-diffs (U2, U6).
   - Also in this step, and continuing while playing: fill in `flags.json` with the full list of game gates using the marker workflow (U18).
4. Deriver, with file import into Metroid 3 (option A).
5. ROM-derived tables (U3, U4, U5, U10), kept outside the repo.
6. Live bridge (option B, SSE, or C), after the decision in U8.
7. Release workflow: cross-compile matrix, checksums, GitHub Release on a tag (see Implementation).
