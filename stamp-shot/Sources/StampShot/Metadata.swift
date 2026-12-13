import AppKit
import ImageIO
import UniformTypeIdentifiers
import Vision

/// Everything recorded about a stamp. Stored as JSON inside the PNG.
struct StampInfo: Codable, Equatable {
    struct Frame: Codable, Equatable {
        let x, y, width, height: Double
    }

    struct Window: Codable, Equatable {
        let app: String
        let bundleID: String?
        var title: String?
    }

    struct Place: Codable, Equatable {
        let latitude, longitude, horizontalAccuracy: Double
        let altitude: Double?
    }

    let id: String
    let number: Int
    let capturedAt: Date
    let timeZone: String
    let appVersion: String
    let macOS: String
    var computer: String?
    let screen: String
    let scale: Double
    /// Where the stamp was on the desktop, in AppKit coordinates.
    let frame: Frame
    var window: Window?
    var text: [String] = []
    var colors: [String] = []
    var location: Place?

    /// Removes the details that have been switched off in Settings.
    mutating func remove(windowTitle: Bool, computer removeComputer: Bool) {
        if windowTitle { window?.title = nil }
        if removeComputer { computer = nil }
    }
}

/// A window on screen, with bounds measured from the top left of the main display.
struct OnScreenWindow {
    let pid: pid_t
    let layer: Int
    let bounds: CGRect
    let app: String
    let title: String?
}

enum StampMetadata {
    static let namespace = "https://tomhummel.com/ns/stampshot/1.0/"
    static let jsonPath = "stampshot:data"

    // MARK: collecting

    /// The frontmost ordinary window at `point`. `windows` is ordered front to back.
    static func window(under point: CGPoint, in windows: [OnScreenWindow], excluding pid: pid_t) -> OnScreenWindow? {
        windows.first { $0.layer == 0 && $0.pid != pid && $0.bounds.contains(point) }
    }

    static func onScreenWindows() -> [OnScreenWindow] {
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { return [] }
        return list.compactMap { entry in
            guard let pid = entry[kCGWindowOwnerPID as String] as? pid_t,
                  let layer = entry[kCGWindowLayer as String] as? Int,
                  let dictionary = entry[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: dictionary as CFDictionary)
            else { return nil }
            return OnScreenWindow(pid: pid, layer: layer, bounds: bounds,
                                  app: entry[kCGWindowOwnerName as String] as? String ?? "",
                                  title: entry[kCGWindowName as String] as? String)
        }
    }

    /// Text found in the picture, read on this Mac.
    static func recognizedText(in image: CGImage) async -> [String] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        do {
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        } catch {
            NSLog("Stamp Shot: text recognition failed: \(error.localizedDescription)")
            return []
        }
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    }

    /// The most common colors, as hex strings, ignoring transparent pixels.
    static func dominantColors(in image: CGImage, count: Int = 3) -> [String] {
        let side = 40
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        pixels.withUnsafeMutableBytes { raw in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let ctx = CGContext(data: raw.baseAddress, width: side, height: side,
                                      bitsPerComponent: 8, bytesPerRow: side * 4, space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { return }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        }

        var buckets: [Int: (n: Int, r: Int, g: Int, b: Int)] = [:]
        for i in stride(from: 0, to: pixels.count, by: 4) where pixels[i + 3] == 255 {
            let r = Int(pixels[i]), g = Int(pixels[i + 1]), b = Int(pixels[i + 2])
            let key = (r >> 5) << 6 | (g >> 5) << 3 | (b >> 5)
            let old = buckets[key] ?? (0, 0, 0, 0)
            buckets[key] = (old.n + 1, old.r + r, old.g + g, old.b + b)
        }
        return buckets
            .sorted { ($0.value.n, $1.key) > ($1.value.n, $0.key) }
            .prefix(count)
            .map { String(format: "#%02X%02X%02X", $0.value.r / $0.value.n,
                          $0.value.g / $0.value.n, $0.value.b / $0.value.n) }
    }

    // MARK: writing

    static func json(for info: StampInfo) throws -> String {
        let dates = ISO8601DateFormatter()
        dates.timeZone = TimeZone(identifier: info.timeZone) ?? .current
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            try container.encode(dates.string(from: date))
        }
        return String(decoding: try encoder.encode(info), as: UTF8.self)
    }

    /// A PNG carrying the standard date, software and GPS tags, plus the whole
    /// record as JSON in a custom XMP field.
    static func pngData(from image: CGImage, info: StampInfo) throws -> Data {
        let metadata = CGImageMetadataCreateMutable()

        func set(_ dictionary: CFString, _ property: CFString, _ value: CFTypeRef) {
            CGImageMetadataSetValueMatchingImageProperty(metadata, dictionary, property, value)
        }

        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: info.timeZone) ?? .current
        formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
        let date = formatter.string(from: info.capturedAt) as CFString
        formatter.dateFormat = "xxx"
        let offset = formatter.string(from: info.capturedAt) as CFString

        set(kCGImagePropertyExifDictionary, kCGImagePropertyExifDateTimeOriginal, date)
        set(kCGImagePropertyExifDictionary, kCGImagePropertyExifOffsetTimeOriginal, offset)
        set(kCGImagePropertyTIFFDictionary, kCGImagePropertyTIFFDateTime, date)
        set(kCGImagePropertyTIFFDictionary, kCGImagePropertyTIFFSoftware,
            "Stamp Shot \(info.appVersion)" as CFString)
        if let computer = info.computer, !computer.isEmpty {
            set(kCGImagePropertyTIFFDictionary, kCGImagePropertyTIFFHostComputer, computer as CFString)
        }

        let description = [info.window?.app, info.window?.title]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: ": ")
        if !description.isEmpty {
            set(kCGImagePropertyTIFFDictionary, kCGImagePropertyTIFFImageDescription, description as CFString)
        }

        if let place = info.location {
            let gps = kCGImagePropertyGPSDictionary
            set(gps, kCGImagePropertyGPSLatitude, NSNumber(value: abs(place.latitude)))
            set(gps, kCGImagePropertyGPSLatitudeRef, (place.latitude < 0 ? "S" : "N") as CFString)
            set(gps, kCGImagePropertyGPSLongitude, NSNumber(value: abs(place.longitude)))
            set(gps, kCGImagePropertyGPSLongitudeRef, (place.longitude < 0 ? "W" : "E") as CFString)
            if let altitude = place.altitude {
                set(gps, kCGImagePropertyGPSAltitude, NSNumber(value: abs(altitude)))
                set(gps, kCGImagePropertyGPSAltitudeRef, NSNumber(value: altitude < 0 ? 1 : 0))
            }
        }

        let data = NSMutableData()
        guard CGImageMetadataRegisterNamespaceForPrefix(metadata, namespace as CFString,
                                                        "stampshot" as CFString, nil),
              CGImageMetadataSetValueWithPath(metadata, nil, jsonPath as CFString,
                                              try json(for: info) as CFString),
              let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)
        else { throw CaptureError.renderFailed }
        CGImageDestinationAddImageAndMetadata(destination, image, metadata, nil)
        guard CGImageDestinationFinalize(destination) else { throw CaptureError.renderFailed }
        return data as Data
    }
}

extension StampInfo {
    /// What's known at the moment the shutter is pressed.
    @MainActor
    static func now(number: Int, frame: NSRect, screen: NSScreen) -> StampInfo {
        var info = StampInfo(
            id: UUID().uuidString,
            number: number,
            capturedAt: Date(),
            timeZone: TimeZone.current.identifier,
            appVersion: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "dev",
            macOS: ProcessInfo.processInfo.operatingSystemVersionString,
            computer: Host.current().localizedName ?? "",
            screen: screen.localizedName,
            scale: Double(screen.backingScaleFactor),
            frame: Frame(x: Double(frame.minX), y: Double(frame.minY),
                         width: Double(frame.width), height: Double(frame.height)))

        // Window bounds count down from the top of the main display.
        let mainHeight = NSScreen.screens.first?.frame.height ?? 0
        let centre = CGPoint(x: frame.midX, y: mainHeight - frame.midY)
        if let found = StampMetadata.window(under: centre, in: StampMetadata.onScreenWindows(),
                                            excluding: ProcessInfo.processInfo.processIdentifier) {
            info.window = Window(app: found.app,
                                 bundleID: NSRunningApplication(processIdentifier: found.pid)?.bundleIdentifier,
                                 title: found.title)
        }
        return info
    }
}
