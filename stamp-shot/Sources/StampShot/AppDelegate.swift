import AppKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var statusItem: NSStatusItem!
    private var panel: StampPanel!
    private var settingsWindow: NSWindow?
    private var showItem: NSMenuItem!
    private var takeItem: NSMenuItem!
    private var taking = false
    private let hotKeys = HotKeyCenter()

    func applicationDidFinishLaunching(_ notification: Notification) {
        Prefs.register()
        if UserDefaults.standard.bool(forKey: Prefs.locationEnabled) {
            LocationProvider.shared.requestAccess()
        }

        // The frame stays hidden until the hot key or the menu shows it.
        panel = StampPanel(onTake: { [weak self] in self?.takeStamp() },
                           onCancel: { [weak self] in self?.hideFrame() })

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = NSImage(systemSymbolName: "camera.viewfinder",
                                           accessibilityDescription: "Stamp Shot")

        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        showItem = menu.addItem(withTitle: "Show Stamp", action: #selector(toggleFrame), keyEquivalent: "7")
        showItem.keyEquivalentModifierMask = [.command, .shift]
        showItem.target = self
        takeItem = menu.addItem(withTitle: "Take Stamp", action: #selector(takeStampAction), keyEquivalent: "")
        takeItem.target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Settings…", action: #selector(showSettings), keyEquivalent: ",").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Stamp Shot", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        statusItem.menu = menu

        if !hotKeys.register(.stampShot, action: { [weak self] in self?.showFrame() }) {
            NSLog("Stamp Shot: could not register ⇧⌘7; another app may be using it")
        }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        let showing = panel.isVisible
        showItem.title = showing ? "Hide Stamp" : "Show Stamp"
        showItem.keyEquivalent = showing ? "" : "7"
        takeItem.isEnabled = showing
    }

    /// Shows the frame so it can be positioned. Space then takes the stamp; Escape clears it.
    private func showFrame() {
        panel.makeKeyAndOrderFront(nil)
        // If macOS didn't hand the panel the keyboard, activate the app so Space and Escape arrive.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            guard let self, self.panel.isVisible, !self.panel.isKeyWindow else { return }
            NSApp.activate(ignoringOtherApps: true)
            self.panel.makeKey()
        }
    }

    private func hideFrame() {
        panel.orderOut(nil)
        // Give the keyboard back to the app that had it, if we had to take it.
        if NSApp.isActive, settingsWindow?.isVisible != true { NSApp.hide(nil) }
    }

    @objc private func toggleFrame() {
        if panel.isVisible { hideFrame() } else { showFrame() }
    }

    @objc private func takeStampAction() { takeStamp() }

    private func takeStamp() {
        guard !taking, panel.isVisible else { return }
        guard CGPreflightScreenCaptureAccess() else {
            hideFrame()
            CGRequestScreenCaptureAccess()
            alert("Stamp Shot needs permission to record your screen.",
                  detail: "Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording, then quit and reopen Stamp Shot.")
            return
        }
        guard let screen = panel.screen ?? NSScreen.main else { return }

        taking = true
        let photoFrame = panel.frame
        let number = UserDefaults.standard.integer(forKey: Prefs.stampCount) + 1
        // Read the window title before anything can move.
        let shutter = StampInfo.now(number: number, frame: photoFrame, screen: screen)
        // Clear the frame now that its place and the window under it are recorded.
        hideFrame()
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
