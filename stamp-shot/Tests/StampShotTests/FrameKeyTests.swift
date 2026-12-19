import Carbon.HIToolbox
import XCTest
@testable import StampShot

final class FrameKeyTests: XCTestCase {
    private func action(_ key: Int, _ modifiers: NSEvent.ModifierFlags = [], isRepeat: Bool = false) -> FrameKey.Action? {
        FrameKey.action(keyCode: UInt16(key), modifiers: modifiers, isRepeat: isRepeat)
    }

    func testSpaceTakesTheStamp() {
        XCTAssertEqual(action(kVK_Space), .take)
    }

    func testEscapeClearsTheFrame() {
        XCTAssertEqual(action(kVK_Escape), .cancel)
    }

    func testOtherKeysDoNothing() {
        for key in [kVK_Return, kVK_ANSI_A, kVK_ANSI_7, kVK_LeftArrow, kVK_Tab, kVK_Delete] {
            XCTAssertNil(action(key), "key \(key)")
        }
    }

    func testHeldDownKeysDoNotRepeat() {
        XCTAssertNil(action(kVK_Space, isRepeat: true))
        XCTAssertNil(action(kVK_Escape, isRepeat: true))
    }

    func testShortcutsWithCommandControlOrOptionAreNotTheKey() {
        for modifier: NSEvent.ModifierFlags in [.command, .control, .option] {
            XCTAssertNil(action(kVK_Space, modifier))
            XCTAssertNil(action(kVK_Escape, modifier))
        }
    }

    func testShiftDoesNotChangeTheKey() {
        XCTAssertEqual(action(kVK_Space, .shift), .take)
    }
}
