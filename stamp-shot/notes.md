# Notes

- Environment was a Linux container, so nothing here was compiled or run. The Swift sources were written against the AppKit, SwiftUI, CoreGraphics and ScreenCaptureKit APIs from memory and need a first build on a Mac.
- Decisions: macOS 14 minimum (`SCScreenshotManager.captureImage` arrives in 14, so no `SCStream` plumbing), Swift package plus `build.sh` instead of an Xcode project (a hand-written `.pbxproj` is brittle), AppKit `NSStatusItem` instead of `MenuBarExtra` (opening a settings window from an accessory app is simpler this way).
- Size: 144 x 180 pt (4:5 portrait), 12 pt paper margin, so the picture is 120 x 156 pt. Perforations are 3.5 pt radius at about 11 pt pitch.
- The frame is the paper only; the middle is transparent. The picture area is captured from the screen and the paper is composited in software, so the output never contains the overlay.
- Fixed size is structural: borderless panel with no resize handles and a constant content size.
- Not done: global hotkey, launch at login, app icon, tests, notarization, stamps that straddle two displays (only the display under the stamp's centre is used).

## Second round

- Multi-display is out of scope; dropped from the todo list.
- Hot key: macOS owns Shift-Command-3 (full screen), 4 (selection), 5 (screenshot toolbar) and 6 (Touch Bar). Chose Shift-Command-7. Registered through Carbon `RegisterEventHotKey` because it needs no Accessibility or Input Monitoring permission. Fixed, not configurable. A failed registration (another app owns it) is only logged.
- Launch at login uses `SMAppService.mainApp`, toggled in Settings. It works best from a properly signed app in `/Applications`.
- Icon: no `iconutil` here (Linux), so `tools/make_icon.py` draws it with Pillow and writes the `.icns` container directly (PNG-compressed entries, 16 to 1024 px).
- Tests: XCTest with `@testable import` of the executable target. Pulled the pure bits (`Capturer.sourceRect`, `Output.fileName`, `Output.save`, `Output.pngData`) out so they can be tested without touching the clipboard or screen. Tests have not been run, since there is no Swift toolchain here.
