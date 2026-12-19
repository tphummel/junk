import AppKit

enum Output {
    static func pngData(from image: CGImage) throws -> Data {
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
            throw CaptureError.renderFailed
        }
        return png
    }

    static func fileName(for date: Date, in timeZone: TimeZone = .current) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "yyyy-MM-dd-HHmmss"
        return "stamp-\(formatter.string(from: date)).png"
    }

    /// Writes the PNG into `folder`, creating the folder if needed.
    static func save(_ png: Data, to folder: URL, date: Date = Date()) throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(fileName(for: date))
        try png.write(to: file)
        return file
    }

    /// Puts the stamp on the clipboard and, if enabled in settings, saves it as a PNG.
    /// Returns the saved file's URL, if any.
    @discardableResult
    static func deliver(_ image: CGImage, info: StampInfo) throws -> URL? {
        let png = try StampMetadata.pngData(from: image, info: info)

        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setData(png, forType: .png)
        if let tiff = NSBitmapImageRep(cgImage: image).tiffRepresentation {
            pasteboard.setData(tiff, forType: .tiff)
        }

        let defaults = UserDefaults.standard
        guard defaults.bool(forKey: Prefs.saveEnabled),
              let path = defaults.string(forKey: Prefs.folderPath), !path.isEmpty
        else { return nil }
        return try save(png, to: URL(fileURLWithPath: path, isDirectory: true))
    }
}
