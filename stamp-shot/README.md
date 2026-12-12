# Stamp Shot

A Mac menu bar app that screenshots through a postage-stamp-shaped frame.

- A fixed-size, portrait stamp (144 x 180 pt) floats over your screen. Drag it by its paper border; it can't be resized. It remembers where you left it.
- **Take Stamp** captures what's inside the frame, puts a perforated-edge PNG with transparent corners on the clipboard, and optionally saves it to a folder.
- Take a stamp from the menu bar icon, by double-clicking the paper border, or from the stamp's right-click menu.
- Settings: turn saving on or off, and choose the folder (default `~/Pictures/Stamps`). Files are named `stamp-YYYY-MM-DD-HHMMSS.png`.

## Build

Needs macOS 14 or later and the Swift toolchain (Xcode or Command Line Tools).

```
./build.sh
open build/StampShot.app
```

On first use macOS asks for Screen Recording permission; after enabling it, quit and reopen the app. The default ad-hoc signature changes with every build, which makes macOS forget the permission. Set `SIGN_IDENTITY` to a stable signing certificate to avoid that.

## Layout

- `Sources/StampShot/Stamp.swift` stamp geometry, perforated outline and image compositing
- `Sources/StampShot/StampPanel.swift` the draggable overlay
- `Sources/StampShot/Capturer.swift` ScreenCaptureKit capture
- `Sources/StampShot/Output.swift` clipboard and file output
- `Sources/StampShot/SettingsView.swift`, `Prefs.swift`, `AppDelegate.swift`, `main.swift`
- `bundle/Info.plist` app bundle metadata (menu bar only, no Dock icon)

## Status

First draft, written without access to a Mac: it has not been compiled or run, so expect small API fixes on first build. See `notes.md` for decisions and what's missing (hotkey, launch at login, icon, notarization, multi-display stamps).
