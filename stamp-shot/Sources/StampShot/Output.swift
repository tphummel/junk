import AppKit

enum Output {
    /// Puts the stamp on the clipboard and, if enabled in settings, saves it as a PNG.
    /// Returns the saved file's URL, if any.
    @discardableResult
    static func deliver(_ image: CGImage) throws -> URL? {
        let rep = NSBitmapImageRep(cgImage: image)
        guard let png = rep.representation(using: .png, properties: [:]) else {
            throw CaptureError.renderFailed
        }

        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setData(png, forType: .png)
        if let tiff = rep.tiffRepresentation { pasteboard.setData(tiff, forType: .tiff) }

        let defaults = UserDefaults.standard
        guard defaults.bool(forKey: Prefs.saveEnabled),
              let path = defaults.string(forKey: Prefs.folderPath), !path.isEmpty
        else { return nil }

        let folder = URL(fileURLWithPath: path, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd-HHmmss"
        let file = folder.appendingPathComponent("stamp-\(formatter.string(from: Date())).png")
        try png.write(to: file)
        return file
    }
}
