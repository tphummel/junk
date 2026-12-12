import CoreGraphics
import XCTest
@testable import StampShot

final class StampTests: XCTestCase {
    func testPortraitFourByFive() {
        XCTAssertEqual(Stamp.size.width / Stamp.size.height, 0.8, accuracy: 0.001)
    }

    func testPaperOutlineFillsTheStampRect() {
        let box = Stamp.paperPath().boundingBoxOfPath
        XCTAssertEqual(box.minX, 0, accuracy: 0.001)
        XCTAssertEqual(box.minY, 0, accuracy: 0.001)
        XCTAssertEqual(box.width, Stamp.size.width, accuracy: 0.001)
        XCTAssertEqual(box.height, Stamp.size.height, accuracy: 0.001)
    }

    func testPhotoRectIsCenteredInsideThePaper() {
        let photo = Stamp.photoRect
        XCTAssertEqual(photo.minX, Stamp.margin)
        XCTAssertEqual(photo.minY, Stamp.margin)
        XCTAssertEqual(photo.maxX, Stamp.size.width - Stamp.margin)
        XCTAssertEqual(photo.maxY, Stamp.size.height - Stamp.margin)
        XCTAssertTrue(Stamp.paperPath().contains(CGPoint(x: photo.minX, y: photo.minY)))
        XCTAssertTrue(Stamp.paperPath().contains(CGPoint(x: photo.maxX, y: photo.maxY)))
    }

    func testPaperContainsCentreAndExcludesOutside() {
        let path = Stamp.paperPath()
        XCTAssertTrue(path.contains(CGPoint(x: 72, y: 90)))
        XCTAssertFalse(path.contains(CGPoint(x: -1, y: -1)))
        XCTAssertFalse(path.contains(CGPoint(x: Stamp.size.width + 1, y: 90)))
    }

    func testPerforationsAreCutIntoEveryEdge() {
        let path = Stamp.paperPath()
        let w = Stamp.size.width, h = Stamp.size.height
        let bottomStep = w / (w / Stamp.perforationPitch).rounded()
        let sideStep = h / (h / Stamp.perforationPitch).rounded()
        let bx = bottomStep / 2, sy = sideStep / 2

        // Just inside each edge at a notch centre: cut away.
        XCTAssertFalse(path.contains(CGPoint(x: bx, y: 1)))
        XCTAssertFalse(path.contains(CGPoint(x: bx, y: h - 1)))
        XCTAssertFalse(path.contains(CGPoint(x: 1, y: sy)))
        XCTAssertFalse(path.contains(CGPoint(x: w - 1, y: sy)))

        // Between notches the paper reaches the edge.
        XCTAssertTrue(path.contains(CGPoint(x: bottomStep, y: 1)))
        XCTAssertTrue(path.contains(CGPoint(x: 1, y: sideStep)))
        // Corners keep their paper.
        XCTAssertTrue(path.contains(CGPoint(x: 1, y: 1)))
    }

    func testRenderedStampPixels() throws {
        let photo = try XCTUnwrap(solidImage(red: 255, green: 0, blue: 0, size: 240))
        let scale: CGFloat = 2
        let stamp = try XCTUnwrap(Stamp.render(photo: photo, scale: scale))

        XCTAssertEqual(stamp.width, Int(Stamp.size.width * scale))
        XCTAssertEqual(stamp.height, Int(Stamp.size.height * scale))

        let pixels = try XCTUnwrap(RGBAPixels(stamp))
        func at(_ x: CGFloat, _ y: CGFloat) -> (r: UInt8, g: UInt8, b: UInt8, a: UInt8) {
            // x, y in stamp points, bottom-left origin.
            pixels.pixel(x: Int(x * scale), y: stamp.height - 1 - Int(y * scale))
        }

        // Picture area shows the captured colour.
        XCTAssertEqual(at(72, 90).r, 255)
        XCTAssertEqual(at(72, 90).g, 0)
        XCTAssertEqual(at(72, 90).a, 255)
        // Paper margin is opaque white.
        let margin = at(Stamp.margin / 2, 90)
        XCTAssertEqual([margin.r, margin.g, margin.b, margin.a], [255, 255, 255, 255])
        // A perforation notch is transparent.
        let w = Stamp.size.width
        let notchX = (w / (w / Stamp.perforationPitch).rounded()) / 2
        XCTAssertEqual(at(notchX, 0.75).a, 0)
    }

    // MARK: helpers

    private func solidImage(red: UInt8, green: UInt8, blue: UInt8, size: Int) -> CGImage? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        ctx.setFillColor(CGColor(srgbRed: CGFloat(red) / 255, green: CGFloat(green) / 255,
                                 blue: CGFloat(blue) / 255, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))
        return ctx.makeImage()
    }
}

/// Reads RGBA pixels back out of an image; row 0 is the top row.
struct RGBAPixels {
    private let data: [UInt8]
    private let width: Int

    init?(_ image: CGImage) {
        width = image.width
        var buffer = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let drawn = buffer.withUnsafeMutableBytes { raw -> Bool in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let ctx = CGContext(data: raw.baseAddress, width: image.width, height: image.height,
                                      bitsPerComponent: 8, bytesPerRow: image.width * 4, space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { return false }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
            return true
        }
        guard drawn else { return nil }
        data = buffer
    }

    func pixel(x: Int, y: Int) -> (r: UInt8, g: UInt8, b: UInt8, a: UInt8) {
        let i = (y * width + x) * 4
        return (data[i], data[i + 1], data[i + 2], data[i + 3])
    }
}
