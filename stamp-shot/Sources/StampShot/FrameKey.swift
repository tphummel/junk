import AppKit
import Carbon.HIToolbox

/// What a key press means while the stamp frame is showing.
enum FrameKey {
    enum Action: Equatable {
        case take
        case cancel
    }

    /// Space takes the stamp and Escape clears the frame. Held-down repeats and
    /// shortcuts with Command, Control or Option (Command-Space is Spotlight) don't count.
    static func action(keyCode: UInt16, modifiers: NSEvent.ModifierFlags, isRepeat: Bool) -> Action? {
        guard !isRepeat, modifiers.intersection([.command, .control, .option]).isEmpty else { return nil }
        switch Int(keyCode) {
        case kVK_Space: return .take
        case kVK_Escape: return .cancel
        default: return nil
        }
    }
}
