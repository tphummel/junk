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

## Hot key shows the frame; Space takes the stamp

- The frame is now hidden at launch. ⇧⌘7 shows it, Space takes the stamp and clears it, Esc clears it without a stamp. Pressing ⇧⌘7 while it shows just brings it back to the front and gives it the keyboard.
- To get Space and Esc without activating the app (which would change the frontmost app, its menu bar and window focus), the panel is a non-activating panel that can become key (`canBecomeKey = true`) and handles `keyDown` itself. `FrameKey.action` holds the key rules so they can be unit tested: Space and Esc only, no held-down repeats, nothing with Command, Control or Option (Command-Space is Spotlight).
- Fallback, untested on a real Mac: if the panel isn't key 0.1 s after showing, the app activates itself; hiding the frame then calls `NSApp.hide` to give focus back.
- Space clears the frame right after the window under it is recorded, before the capture, so the frame can't be in the picture. The capture still excludes the app's own windows.
- The shutter flash is gone: the frame disappearing and the Tink sound are the feedback.
- Left as is: if you click another app while the frame shows, the frame stays but no longer gets keys. Press ⇧⌘7 again or click the frame to give them back.
