import Carbon.HIToolbox
import XCTest
@testable import StampShot

final class CaptureAndHotKeyTests: XCTestCase {
    func testSourceRectFlipsToTopLeftOrigin() {
        let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
        // A stamp photo area 100 pt from the left and 50 pt above the bottom.
        let photo = CGRect(x: 100, y: 50, width: 120, height: 156)
        let rect = Capturer.sourceRect(photoFrame: photo, screenFrame: screen)
        XCTAssertEqual(rect, CGRect(x: 100, y: 900 - 50 - 156, width: 120, height: 156))
    }

    func testSourceRectIsRelativeToTheDisplayOrigin() {
        // A display that isn't at the global origin, as AppKit reports secondary screens.
        let screen = CGRect(x: 1440, y: -200, width: 1920, height: 1080)
        let photo = CGRect(x: 1540, y: 100, width: 120, height: 156)
        let rect = Capturer.sourceRect(photoFrame: photo, screenFrame: screen)
        XCTAssertEqual(rect.minX, 100)
        XCTAssertEqual(rect.minY, 880 - 100 - 156)
        XCTAssertEqual(rect.size, photo.size)
    }

    func testHotKeyIsShiftCommandSeven() {
        XCTAssertEqual(HotKey.stampShot.keyCode, UInt32(kVK_ANSI_7))
        XCTAssertEqual(HotKey.stampShot.modifiers, UInt32(cmdKey | shiftKey))
    }

    func testHotKeyDoesNotClashWithSystemScreenshotShortcuts() {
        XCTAssertFalse(HotKey.reservedBySystem.contains(HotKey.stampShot))
        XCTAssertEqual(HotKey.reservedBySystem.count, 4)
    }
}
