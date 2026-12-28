# Notes

- 2026-12-27: design doc written (README.md) and checked against the author's ROM dumps.
- Go skeleton added: `go.mod`, a `ram-tap` command whose subcommands are stubs (only `version` works), empty
  package placeholders under `internal/`, `build.sh`, and the CI workflow. **No tool functionality yet.**
- The build starts on the author's workstation, where the emulator runs. Start with README.md "Build order"
  step 1 (the RetroArch spike) and step 2 (the poller against a fake RetroArch).

## 2026-12-27: spike and poller

Spike against RetroArch 1.22.2 (Flatpak), Snes9x core, ROM CRC32 `d63ed5f8`, on Linux.

- Headless works: `video_driver`, `input_driver` and `menu_driver` set to `null`, in a throwaway config with
  `config_save_on_exit` off. Keep an audio driver (muted, `audio_sync` on): with none the game runs about 37x fast.
- The game can be driven from a script with `network_remote_enable` (the network gamepad, UDP port 55400):
  `struct { int port, device, index, id; uint16 state; }`. Useful for repeatable live tests.
- Progress values read from a loaded 100% file match the save decode exactly (clock, energy, ammo, items, beams,
  100 item bits, 84 door bits, events, bosses).
- `GET_STATUS` replies `GET_STATUS PLAYING super_nes,<content>,crc32=d63ed5f8`.
- Title and attract demo RAM holds plausible but false values, as the reading rules assume.
- Input is ignored for a few seconds while Samus appears after a load.
- The selected file is stored in SRAM, so restore the `.srm` copy before each scripted run.
- `QUIT` and `RESET` over the command port did not take effect; restart the process instead.

Built (build order step 2): `internal/retroarch` (and a fake server for tests), `internal/ramstate` with
`whitelist.json`, `internal/tap`, `internal/config`, and `ram-tap run`. Logs go to `data/runs/unassigned/` until
the tracker assigns run ids. Checked live: session start and end, mode changes, pause and resume, menu screens,
missile changes, clock minute.

Added before the first manual session: a `state` record for each game state change within a mode, `at` (room,
area, x, y) on records, and `clock_jump` when the clock goes backwards or leaps (a loaded state or save).
Outside play, door and menu, `igt` and `at` are from the last trusted read.

Seen live: `SAVE_STATE` then `LOAD_STATE` in play puts the clock back to where the state was made with no mode
change; only the `clock_jump` record shows it. A state made on the file map reloads as a mode change to title.
The project now uses Go 1.27 (`.tool-versions` pins 1.27.5).

### First manual session, and a scripted Ceres escape

- A new game to the first super missiles: all 8 pickups matched the ROM item table, event 0 is "Zebes awake",
  door transitions are states `09` to `0B`, and rooms and elevators all logged.
- **Leaving Ceres passes through loading states** (`20`, `21`, `22`, then `06`, `07`, `08`). The tracker must not
  treat this as loading a game, or it would run the resume check in the middle of a new run.
- A countdown that runs out goes through states `23`, `24`, `25`.
- Positions are signed; `65521` meant -15.
- Ceres escape, driven by script: the timer reads `01:00.00` as it starts and freezes at the exit (`00:39.08`),
  still readable after landing on Zebes. Jump is `A` on a new file, but this cartridge's new game kept `B`.
- `READ_CORE_RAM` sent one at a time is answered about once a frame (128 KB took 340 ms); sent together, 16 ms.

The `escape` record and `--full-ram` are covered by tests against the fake. A live Ceres escape is recorded below.

First full-RAM playthrough (to Speed Booster): the Ceres `escape` record came through (`0:27.87`), and all 797
snapshots opened and agreed with the log. It showed that `snapshot` and `session_end` records held the clock,
position, map and countdown from the start of the session; fixed. Logs written before the fix have the stale values.

Added `mapStations` (`$7ED908`, one byte per area) to the whitelist: seen live when the Norfair map station set
`$7ED90A` to `ff`.

Not yet: crash recovery of an unfinished log, the content-CRC check, faster polling on the title screen.
Not seen live: room changes, door transition states, death, loading a RetroArch state with different progress.
