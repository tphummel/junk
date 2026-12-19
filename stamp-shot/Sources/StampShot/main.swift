import AppKit

// Top-level code runs on the main thread, but not every toolchain treats it as
// main-actor isolated, so say so before creating the @MainActor delegate.
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    // NSApplication holds its delegate weakly.
    withExtendedLifetime(delegate) {
        app.run()
    }
}
