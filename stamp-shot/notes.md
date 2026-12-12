# Notes

- Environment was a Linux container, so nothing here was compiled or run. The Swift sources were written against the AppKit, SwiftUI, CoreGraphics and ScreenCaptureKit APIs from memory and need a first build on a Mac.
- Decisions: macOS 14 minimum (`SCScreenshotManager.captureImage` arrives in 14, so no `SCStream` plumbing), Swift package plus `build.sh` instead of an Xcode project (a hand-written `.pbxproj` is brittle), AppKit `NSStatusItem` instead of `MenuBarExtra` (opening a settings window from an accessory app is simpler this way).
- Size: 144 x 180 pt (4:5 portrait), 12 pt paper margin, so the picture is 120 x 156 pt. Perforations are 3.5 pt radius at about 11 pt pitch.
- The frame is the paper only; the middle is transparent. The picture area is captured from the screen and the paper is composited in software, so the output never contains the overlay.
- Fixed size is structural: borderless panel with no resize handles and a constant content size.
- Not done: global hotkey, launch at login, app icon, tests, notarization, stamps that straddle two displays (only the display under the stamp's centre is used).
