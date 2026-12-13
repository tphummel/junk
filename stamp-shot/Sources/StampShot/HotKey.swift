import Carbon.HIToolbox

/// A global keyboard shortcut. Fixed for now, not configurable.
struct HotKey: Equatable {
    let keyCode: UInt32
    let modifiers: UInt32

    /// macOS uses Shift-Command-3, 4, 5 and (on Touch Bar Macs) 6 for its own
    /// screenshots, so Stamp Shot takes the next free number: Shift-Command-7.
    static let stampShot = HotKey(keyCode: UInt32(kVK_ANSI_7), modifiers: UInt32(cmdKey | shiftKey))

    static let reservedBySystem: [HotKey] = [
        kVK_ANSI_3, kVK_ANSI_4, kVK_ANSI_5, kVK_ANSI_6,
    ].map { HotKey(keyCode: UInt32($0), modifiers: UInt32(cmdKey | shiftKey)) }
}

/// Registers one global hot key with Carbon, which needs no extra permission.
@MainActor
final class HotKeyCenter {
    private var hotKeyRef: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?
    private var action: (() -> Void)?

    /// Returns false if the shortcut couldn't be registered, for example
    /// because another app already owns it.
    @discardableResult
    func register(_ hotKey: HotKey, action: @escaping () -> Void) -> Bool {
        unregister()
        self.action = action

        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let installed = InstallEventHandler(GetApplicationEventTarget(), { _, _, userData in
            guard let userData else { return noErr }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    Unmanaged<HotKeyCenter>.fromOpaque(userData).takeUnretainedValue().action?()
                }
            }
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), &handlerRef)
        guard installed == noErr else { return false }

        let id = EventHotKeyID(signature: 0x5354_4D50 /* "STMP" */, id: 1)
        let registered = RegisterEventHotKey(hotKey.keyCode, hotKey.modifiers, id,
                                             GetApplicationEventTarget(), 0, &hotKeyRef)
        return registered == noErr
    }

    func unregister() {
        if let hotKeyRef { UnregisterEventHotKey(hotKeyRef) }
        if let handlerRef { RemoveEventHandler(handlerRef) }
        hotKeyRef = nil
        handlerRef = nil
    }
}
