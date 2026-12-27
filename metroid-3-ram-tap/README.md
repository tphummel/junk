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

## Non-goals

- Writing to the emulator's memory, cheating, or changing the game.
- Netplay, randomizer support, or ROM hacks. Vanilla only for now.
- Shipping the ROM, or anything extracted directly from it, in this repo.
- Real-time rendering at game frame rate. A few polls per second is enough.
- Special handling for fast-forward, rewind, save-state loading or run-ahead. The player does not use them, so the design does not support them. Pausing and resuming the game is expected and supported.
- Special handling for dying. The design only keeps it harmless (see [Reading rules](#reading-rules)); it does not try to model it.

## Overview

```
RetroArch + Snes9x core
        │  UDP localhost:55355  (READ_CORE_RAM / GET_STATUS)
        ▼
 poller (Linux, small script)  ──►  append-only diff log  (JSONL, raw source of truth)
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

## RetroArch side

- Enable Settings > Network > Network Commands (config key `network_cmd_enable`, port `network_cmd_port`, default 55355). It listens on localhost.
- Commands used: `READ_CORE_RAM <hex offset> <byte count>` (reply is the same prefix plus hex bytes) and `GET_STATUS` (playing or paused, content, core). `READ_CORE_MEMORY` is the alternative if the offsets don't line up. Exact semantics must be confirmed on the target build (U1).
- Use the current Snes9x libretro core. The old 2002/2005/2010 ports may not expose RAM the same way.
- Alternatives if the raw UDP route is awkward: SNI or QUSB2SNES (which I believe can drive RetroArch and give a websocket a browser can use), or Mesen2 with Lua for address discovery.

## What to read

Work RAM offset equals the `$7Exxxx` address minus `$7E0000`. Confidence: **H** = confident, **M** = verify first.

| Address | Meaning | Conf. |
|---|---|---|
| `$7E0998` | Game state (`08` = normal gameplay) | H |
| `$7E079B` | Current room: 16-bit pointer to the room header in ROM bank `$8F` | H |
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
| `$7ED870`..`$D8AF` | Item-collected bits, one per pickup location | M |

Item mask bits (`$09A4`): Varia `0001`, Spring Ball `0002`, Morph Ball `0004`, Screw Attack `0008`, Gravity `0020`, Hi-Jump `0100`, Space Jump `0200`, Bombs `1000`, Speed Booster `2000`, Grapple `4000`, X-Ray `8000`.
Beam mask bits (`$09A8`): Wave `0001`, Ice `0002`, Spazer `0004`, Plasma `0008`, Charge `1000`.

The poller reads a handful of contiguous blocks per tick (`$079B`..`$07A0`, `$0998`, `$09A2`..`$09D6`, `$09DA`..`$09E1`, `$0AF6`..`$0AFB`, `$D820`..`$D8AF`), not one request per address. The whitelist lives in a config file, not in code, so a corrected address needs no code change.

## The diff log

Append-only JSON Lines, one record per poll that saw a change, flushed on every write so a crash loses nothing. Raw diffs are the source of truth; events are derived from them later.

```json
{"t":"2026-12-27T15:03:12.4Z","igt":[0,41,12],"changes":[{"addr":"09C8","name":"maxMissiles","old":45,"new":50}]}
```

- A full whitelist **snapshot** at start and every few minutes, so state can be rebuilt from any point.
- Both clocks on every record: wall time and in-game time. If they diverge, the emulator was paused.
- Whitelist only. Diffing all 128 KB would log tens of KB a second of frame counters, scroll, sprites and RNG.
- **Research mode** is separate: diff all of RAM with a noise mask (bytes that change during a minute of idle play are masked out). Used only to find addresses, never in normal play.

## Reading rules

- Only log while `$0998` says gameplay. Menus, room loads and the title screen hold junk.
- Debounce: a new value must hold for two consecutive polls before it is logged.
- **Pause and resume are expected.** `GET_STATUS` is polled on every tick; a change between playing and paused writes a `status` record (`{"t":...,"status":"PAUSED"}` and `PLAYING`). While paused, RAM does not change and the in-game clock stops, so no game diffs appear. If RetroArch stops answering reads while paused, a timeout during a paused status is a normal gap, not an error (U1).
- The in-game pause menu (the Start-button screen) is a different game state from `08`. It is not logged as gameplay but it is not junk either; the poller keeps its last good values through it.
- **Death and reloads get no special handling.** RAM returning to an older save shows up as ordinary diffs (values going down). The log stores them raw. The deriver only reacts to increases and newly set bits, and records each item, tank, boss flag or location once (see [Derived events](#derived-events)), so nothing is un-collected and nothing is double-counted.
- Poll interval is configurable. One second is enough for flags that stay set (items, bosses, tanks). Four a second gives tighter timestamps and costs nothing locally. Only changes are written either way.
- Do not use "the room at poll time" to say where an item was found. A one-second poll credits the next room if the player leaves quickly. Use the item's own bit index (see tables).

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

Rule: each item bit, pack, tank, boss flag and location index produces **one** event, the first time it is seen set. Decreases in the log are ignored. That makes death and reloading harmless without any rollback logic, but it also means that an item picked up and then lost to a death before saving stays recorded as collected, at its first timestamp (U7).

It needs two lookup tables (below). Without them it can still report *what* was collected and *when*, but not *where*.

## Lookup tables (offline, from your own ROM)

The ROM is needed once, offline, never at runtime.

1. **Room table**: room header pointer to area, map X and Y, width and height. The room header stores the map position, so the same table is the coordinates database for a map view.
2. **Room names**: the ROM has no room names. They come from a community list keyed by header address. The route in Metroid 3 already uses community names ("Big Pink", "Green Hill Zone"), so this must match.
3. **Item-location table**: item bit index to room and item type, built by scanning the ROM's item data or from a community list.

Generated tables and any dump of ROM bytes stay out of this repo. The RAM addresses and the code that reads them are fine to commit.

## Getting events into Metroid 3

Metroid 3 is a browser-only app (no backend), so three options:

- **A. File import.** The deriver writes events as a Metroid 3 import. Simplest, no live updates. First milestone.
- **B. Local bridge.** The poller runs a small websocket server on localhost and the page connects to it. Works in Chromium and Firefox on an https page; Safari blocks it, and newer Chromium may show a local-network permission prompt (U8).
- **C. The page speaks QUSB2SNES itself.** No helper of mine to run, if that bridge works with RetroArch.

Matching a derived event to a route step: same category and same room or location index completes that planned step with the event's timestamp. Anything off-route becomes an unplanned step, using the existing "add step" path. Sessions could start and stop from `GET_STATUS` (playing or paused), using the existing session events.

## Verification

1. Read `$7E09C2` over UDP and compare with the energy on screen. This proves the offset scheme.
2. Load the completed 100% save. Expected: 230 max missiles, 50 supers, 50 power bombs, 14 energy tanks (1499 max energy), 400 max reserve, every item and beam bit set, 10 bosses, game clock about 2h 17m (matches the run's final IGT).
3. Snapshot-diff RAM before and after defeating one boss, and before and after one item. That confirms the boss bits and the item bit region, and which bit is which.
4. Test the poller and deriver against a fake RetroArch UDP server replaying recorded RAM, so the logic is tested without an emulator.

## Failure modes

- UDP replies lost or duplicated: retry once, then skip the tick; never block.
- RetroArch closed: log a gap marker, resume on its own when it comes back. Paused is not a failure (see Reading rules).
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
| U8 | Delivery path into Metroid 3: file import first, or live; if live, bridge (B) vs QUSB2SNES (C). Whether QUSB2SNES or SNI work with your RetroArch version. Browser support for localhost websockets from an https page. | the bridge | Decision, then a small spike. |
| U9 | Where the helper lives and what it is written in (Python, Node or Go). The repo's web rules do not cover a local helper, so it would be a top-level project folder like this one. | implementation | Decision (yours). |
| U10 | Which ROM you have: region (NTSC-US, PAL, JP), header or headerless, hash. Affects ROM table extraction, not RAM reads. | tables | `sha1sum` the file and compare with known-good dumps. Needs your ROM. |
| U11 | Pause handling: should `PAUSED` and `PLAYING` automatically stop and start Metroid 3 sessions, and should play time come from session events or from the in-game clock? | timestamps, sessions | Decision (yours), then a short test. |
| U12 | Scope of "location": room-level is cheap. Pixel position (`$0AF6`/`$0AFA` plus scroll) is a bigger feature. | map view | Decision (yours). |
| U13 | Success criteria: how fresh "near real time" has to be, and which fields are must-have for a first version. | milestones | Decision (yours). |

Items U1, U2, U3, U5, U6 and U10 need a real emulator or the ROM. U4, U7, U8, U9, U11, U12 and U13 are decisions that cost nothing to make. Everything else (the poller, the deriver, the fake-emulator test harness, the Metroid 3 import) can be built and tested without either.

## Build order

1. Spike (U1): enable network commands and read one value.
2. Poller with a config whitelist, debouncing, snapshots, pause and resume status records, JSONL log, and the fake RetroArch server for tests (including a paused phase).
3. Verification on the 100% save and snapshot-diffs (U2, U6).
4. Deriver, with file import into Metroid 3 (option A).
5. ROM-derived tables (U3, U4, U5, U10), kept outside the repo.
6. Live bridge (option B or C), after the decision in U8.
