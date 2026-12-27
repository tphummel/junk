# Notes

- 2026-12-27: design doc written (README.md) and checked against the author's ROM dumps.
- Go skeleton added: `go.mod`, a `ram-tap` command whose subcommands are stubs (only `version` works), empty
  package placeholders under `internal/`, `build.sh`, and the CI workflow. **No tool functionality yet.**
- The build starts on the author's workstation, where the emulator runs. Start with README.md "Build order"
  step 1 (the RetroArch spike) and step 2 (the poller against a fake RetroArch).
