import XCTest
@testable import StampShot

final class OutputTests: XCTestCase {
    func testFileNameUsesTimestamp() {
        let utc = TimeZone(identifier: "UTC")!
        // 2026-12-12 14:30:05 UTC
        let date = Date(timeIntervalSince1970: 1_797_085_805)
        XCTAssertEqual(Output.fileName(for: date, in: utc), "stamp-2026-12-12-143005.png")
    }

    func testSaveCreatesMissingFolderAndWritesFile() throws {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("stampshot-\(UUID().uuidString)/nested", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder.deletingLastPathComponent()) }

        let png = Data([0x89, 0x50, 0x4E, 0x47])
        let file = try Output.save(png, to: folder, date: Date(timeIntervalSince1970: 0))

        XCTAssertEqual(file.deletingLastPathComponent().standardizedFileURL.path, folder.standardizedFileURL.path)
        XCTAssertEqual(try Data(contentsOf: file), png)
    }

    func testPNGDataHasPNGSignature() throws {
        let image = try XCTUnwrap(Stamp.render(photo: try makePhoto(), scale: 1))
        let png = try Output.pngData(from: image)
        XCTAssertEqual(Array(png.prefix(4)), [0x89, 0x50, 0x4E, 0x47])
    }

    private func makePhoto() throws -> CGImage {
        let ctx = try XCTUnwrap(CGContext(data: nil, width: 4, height: 4, bitsPerComponent: 8, bytesPerRow: 0,
                                          space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        return try XCTUnwrap(ctx.makeImage())
    }
}
