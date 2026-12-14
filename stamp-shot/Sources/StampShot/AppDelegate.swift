import AppKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var statusItem: NSStatusItem!
    private var panel: StampPanel!
    private var settingsWindow: NSWindow?
    private var toggleItem: NSMenuItem!
    private var taking = false
    private let hotKeys = HotKeyCenter()

    func applicationDidFinishLaunching(_ notification: Notification) {
        Prefs.register()
        if UserDefaults.standard.bool(forKey: Prefs.locationEnabled) {
            LocationProvider.shared.requestAccess()
        }

        panel = StampPanel { [weak self] in self?.takeStamp() }
        panel.orderFrontRegardless()

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = NSImage(systemSymbolName: "camera.viewfinder",
                                           accessibilityDescription: "Stamp Shot")

        let menu = NSMenu()
        menu.delegate = self
        let takeItem = menu.addItem(withTitle: "Take Stamp", action: #selector(takeStampAction), keyEquivalent: "7")
        takeItem.keyEquivalentModifierMask = [.command, .shift]
        takeItem.target = self
        toggleItem = menu.addItem(withTitle: "Hide Stamp", action: #selector(toggleStamp), keyEquivalent: "")
        toggleItem.target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Settings…", action: #selector(showSettings), keyEquivalent: ",").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Stamp Shot", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        statusItem.menu = menu

        if !hotKeys.register(.stampShot, action: { [weak self] in self?.takeStamp() }) {
            NSLog("Stamp Shot: could not register ⇧⌘7; another app may be using it")
        }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        toggleItem.title = panel.isVisible ? "Hide Stamp" : "Show Stamp"
    }

    @objc private func toggleStamp() {
        if panel.isVisible { panel.orderOut(nil) } else { panel.orderFrontRegardless() }
    }

    @objc private func takeStampAction() { takeStamp() }

    private func takeStamp() {
        guard !taking else { return }
        guard CGPreflightScreenCaptureAccess() else {
            CGRequestScreenCaptureAccess()
            alert("Stamp Shot needs permission to record your screen.",
                  detail: "Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording, then quit and reopen Stamp Shot.")
            return
        }
        if !panel.isVisible { panel.orderFrontRegardless() }
        guard let screen = panel.screen ?? NSScreen.main else { return }

        taking = true
        let photoFrame = panel.frame
        let number = UserDefaults.standard.integer(forKey: Prefs.stampCount) + 1
        // Read the window title before anything can move.
        let shutter = StampInfo.now(number: number, frame: photoFrame, screen: screen)
        Task {
            defer { taking = false }
            do {
                let stamp = try await Capturer.captureStamp(photoFrame: photoFrame, on: screen)
                let defaults = UserDefaults.standard
                var info = shutter
                info.remove(windowTitle: !defaults.bool(forKey: Prefs.recordWindowTitle),
                            computer: !defaults.bool(forKey: Prefs.recordComputer))
                info.colors = StampMetadata.dominantColors(in: stamp)
                if defaults.bool(forKey: Prefs.recordText) {
                    info.text = await StampMetadata.recognizedText(in: stamp)
                }
                if let fix = await LocationProvider.shared.current() {
                    info.location = StampInfo.Place(
                        latitude: fix.coordinate.latitude, longitude: fix.coordinate.longitude,
                        horizontalAccuracy: fix.horizontalAccuracy,
                        altitude: fix.verticalAccuracy > 0 ? fix.altitude : nil)
                }
                try Output.deliver(stamp, info: info)
                UserDefaults.standard.set(number, forKey: Prefs.stampCount)
                NSSound(named: "Tink")?.play()
                panel.flash()
            } catch {
                alert("Couldn't take the stamp.", detail: error.localizedDescription)
            }
        }
    }

    @objc private func showSettings() {
        if settingsWindow == nil {
            let window = NSWindow(contentViewController: NSHostingController(rootView: SettingsView()))
            window.title = "Stamp Shot Settings"
            window.styleMask = [.titled, .closable]
            window.isReleasedWhenClosed = false
            window.center()
            settingsWindow = window
        }
        NSApp.activate(ignoringOtherApps: true)
        settingsWindow?.makeKeyAndOrderFront(nil)
    }

    private func alert(_ message: String, detail: String) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = message
        alert.informativeText = detail
        alert.runModal()
    }
}
