import AppKit

/// The draggable, fixed-size stamp frame that floats above everything.
/// Everything inside the outline is captured. The tinted band around the edge
/// can be grabbed to move it; the middle is transparent. While it shows, Space
/// takes the stamp and Escape clears the frame.
final class StampPanel: NSPanel {
    private let onTake: () -> Void
    private let onCancel: () -> Void

    init(onTake: @escaping () -> Void, onCancel: @escaping () -> Void) {
        self.onTake = onTake
        self.onCancel = onCancel
        super.init(contentRect: NSRect(origin: .zero, size: Stamp.size),
                   styleMask: [.borderless, .nonactivatingPanel],
                   backing: .buffered, defer: false)
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        isMovableByWindowBackground = true
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        contentView = StampView(frame: NSRect(origin: .zero, size: Stamp.size), onTake: onTake)
        restorePosition()
        NotificationCenter.default.addObserver(
            forName: NSWindow.didMoveNotification, object: self, queue: .main
        ) { [weak self] _ in self?.savePosition() }
    }

    // Key, so Space and Escape reach it, without making Stamp Shot the active app.
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func keyDown(with event: NSEvent) {
        switch FrameKey.action(keyCode: event.keyCode,
                               modifiers: event.modifierFlags.intersection(.deviceIndependentFlagsMask),
                               isRepeat: event.isARepeat) {
        case .take: onTake()
        case .cancel: onCancel()
        case nil: break // other keys do nothing, and don't beep
        }
    }

    private func savePosition() {
        UserDefaults.standard.set(NSStringFromPoint(frame.origin), forKey: Prefs.panelOrigin)
    }

    private func restorePosition() {
        if let saved = UserDefaults.standard.string(forKey: Prefs.panelOrigin) {
            let origin = NSPointFromString(saved)
            let candidate = NSRect(origin: origin, size: Stamp.size)
            if NSScreen.screens.contains(where: { $0.visibleFrame.contains(candidate) }) {
                setFrameOrigin(origin)
                return
            }
        }
        center()
    }
}

final class StampView: NSView {
    private let onTake: () -> Void

    init(frame: NSRect, onTake: @escaping () -> Void) {
        self.onTake = onTake
        super.init(frame: frame)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let paper = Stamp.paperPath()

        // A light tint on the grip band, thin enough to see the picture through.
        // Fully transparent pixels would let clicks through, so it can't be clear.
        ctx.saveGState()
        ctx.addPath(paper)
        ctx.addRect(bounds.insetBy(dx: Stamp.gripWidth, dy: Stamp.gripWidth))
        ctx.setFillColor(CGColor(gray: 1, alpha: 0.25))
        ctx.fillPath(using: .evenOdd)
        ctx.restoreGState()

        // Dark under light, so the outline shows on any background.
        for (gray, width) in [(CGFloat(0), CGFloat(2)), (CGFloat(1), CGFloat(1))] {
            ctx.addPath(paper)
            ctx.setStrokeColor(CGColor(gray: gray, alpha: 0.8))
            ctx.setLineWidth(width)
            ctx.strokePath()
        }
    }

    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            onTake()
        } else {
            super.mouseDown(with: event)
        }
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        let item = NSMenuItem(title: "Take Stamp", action: #selector(takeFromMenu), keyEquivalent: "")
        item.target = self
        menu.addItem(item)
        return menu
    }

    @objc private func takeFromMenu() { onTake() }
}
