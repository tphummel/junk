import AppKit

/// The draggable, fixed-size stamp frame that floats above everything.
/// The paper border can be grabbed to move it; the middle is transparent
/// so you can see what will be captured.
final class StampPanel: NSPanel {
    init(onTake: @escaping () -> Void) {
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

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    /// The part of the screen that gets captured, in global AppKit coordinates.
    var photoFrame: NSRect {
        NSRect(x: frame.minX + Stamp.photoRect.minX,
               y: frame.minY + Stamp.photoRect.minY,
               width: Stamp.photoRect.width, height: Stamp.photoRect.height)
    }

    /// A quick dip in opacity as shutter feedback.
    func flash() {
        alphaValue = 0.3
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.25
            animator().alphaValue = 1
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

        // Paper with the picture area cut out.
        ctx.saveGState()
        ctx.addPath(paper)
        ctx.addRect(Stamp.photoRect)
        ctx.setFillColor(CGColor(gray: 1, alpha: 0.92))
        ctx.fillPath(using: .evenOdd)
        ctx.restoreGState()

        ctx.addPath(paper)
        ctx.setStrokeColor(CGColor(gray: 0, alpha: 0.35))
        ctx.setLineWidth(0.75)
        ctx.strokePath()

        ctx.setStrokeColor(CGColor(gray: 0, alpha: 0.25))
        ctx.stroke(Stamp.photoRect)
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
