import CoreGraphics
import ImageIO
import XCTest
@testable import StampShot

final class MetadataTests: XCTestCase {
    func testPNGCarriesTheWholeRecord() throws {
        var info = makeInfo()
        info.window = .init(app: "Safari", bundleID: "com.apple.Safari", title: "A \"quoted\" title")
        info.text = ["Open", "Filter changes"]
        info.colors = ["#FF0000"]
        info.location = .init(latitude: 37.5, longitude: -122.25, horizontalAccuracy: 65, altitude: 12)

        let png = try StampMetadata.pngData(from: try redImage(), info: info)
        let source = try XCTUnwrap(CGImageSourceCreateWithData(png as CFData, nil))
        let metadata = try XCTUnwrap(CGImageSourceCopyMetadataAtIndex(source, 0, nil))
        let json = try XCTUnwrap(CGImageMetadataCopyStringValueWithPath(
            metadata, nil, StampMetadata.jsonPath as CFString)) as String

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        XCTAssertEqual(try decoder.decode(StampInfo.self, from: Data(json.utf8)), info)

        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        let exif = try XCTUnwrap(properties[kCGImagePropertyExifDictionary] as? [CFString: Any])
        XCTAssertEqual(exif[kCGImagePropertyExifDateTimeOriginal] as? String, "2026:12:12 06:30:05")
        let gps = try XCTUnwrap(properties[kCGImagePropertyGPSDictionary] as? [CFString: Any])
        XCTAssertEqual(gps[kCGImagePropertyGPSLongitudeRef] as? String, "W")
    }

    func testNoGPSTagsWithoutALocation() throws {
        let png = try StampMetadata.pngData(from: try redImage(), info: makeInfo())
        let source = try XCTUnwrap(CGImageSourceCreateWithData(png as CFData, nil))
        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        XCTAssertNil(properties[kCGImagePropertyGPSDictionary])
    }

    func testSwitchedOffDetailsAreLeftOut() throws {
        var info = makeInfo()
        info.window = .init(app: "Safari", bundleID: nil, title: "Private title")
        info.remove(windowTitle: true, computer: true)

        XCTAssertEqual(info.window?.app, "Safari")
        let json = try StampMetadata.json(for: info)
        XCTAssertFalse(json.contains("Private title"))
        XCTAssertFalse(json.contains("Test Mac"))

        let png = try StampMetadata.pngData(from: try redImage(), info: info)
        XCTAssertNil(png.range(of: Data("Private title".utf8)))
        XCTAssertNil(png.range(of: Data("Test Mac".utf8)))
    }

    func testPicksTheFrontmostOrdinaryWindowUnderTheStamp() {
        let bounds = CGRect(x: 0, y: 0, width: 100, height: 100)
        let windows = [
            OnScreenWindow(pid: 1, layer: 0, bounds: bounds, app: "Stamp Shot", title: nil),
            OnScreenWindow(pid: 2, layer: 25, bounds: bounds, app: "Menu bar", title: nil),
            OnScreenWindow(pid: 3, layer: 0, bounds: CGRect(x: 200, y: 0, width: 50, height: 50),
                           app: "Elsewhere", title: nil),
            OnScreenWindow(pid: 4, layer: 0, bounds: bounds, app: "Safari", title: nil),
            OnScreenWindow(pid: 5, layer: 0, bounds: bounds, app: "Behind", title: nil),
        ]
        let found = StampMetadata.window(under: CGPoint(x: 10, y: 10), in: windows, excluding: 1)
        XCTAssertEqual(found?.app, "Safari")
    }

    func testDominantColor() throws {
        XCTAssertEqual(StampMetadata.dominantColors(in: try redImage()), ["#FF0000"])
    }

    // MARK: helpers

    private func makeInfo() -> StampInfo {
        StampInfo(id: "test", number: 7,
                  // 2026-12-12 14:30:05 UTC
                  capturedAt: Date(timeIntervalSince1970: 1_797_085_805),
                  timeZone: "America/Los_Angeles", appVersion: "0.1.0", macOS: "14.0",
                  computer: "Test Mac", screen: "Test Display", scale: 2,
                  frame: .init(x: 1, y: 2, width: 144, height: 180))
    }

    private func redImage() throws -> CGImage {
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        let ctx = try XCTUnwrap(CGContext(data: nil, width: 40, height: 40, bitsPerComponent: 8, bytesPerRow: 0,
                                          space: space,
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        ctx.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: 40, height: 40))
        return try XCTUnwrap(ctx.makeImage())
    }
}
