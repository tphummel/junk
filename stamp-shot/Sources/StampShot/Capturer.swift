import AppKit
import ScreenCaptureKit

enum CaptureError: LocalizedError {
    case noDisplay
    case renderFailed

    var errorDescription: String? {
        switch self {
        case .noDisplay: return "Couldn't find the display under the stamp."
        case .renderFailed: return "Couldn't build the stamp image."
        }
    }
}

enum Capturer {
    /// Converts a rect in global AppKit coordinates (bottom-left origin) to
    /// ScreenCaptureKit's display-relative coordinates (top-left origin).
    static func sourceRect(photoFrame: CGRect, screenFrame: CGRect) -> CGRect {
        CGRect(x: photoFrame.minX - screenFrame.minX,
               y: screenFrame.maxY - photoFrame.maxY,
               width: photoFrame.width, height: photoFrame.height)
    }

    /// Captures `photoFrame` (global AppKit coordinates) from `screen`,
    /// leaving this app's own windows out, and returns the finished stamp.
    @MainActor
    static func captureStamp(photoFrame: NSRect, on screen: NSScreen) async throws -> CGImage {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let displayID = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
        guard let display = content.displays.first(where: { $0.displayID == displayID }) else {
            throw CaptureError.noDisplay
        }

        let myPID = ProcessInfo.processInfo.processIdentifier
        let ownWindows = content.windows.filter { $0.owningApplication?.processID == myPID }
        let filter = SCContentFilter(display: display, excludingWindows: ownWindows)

        let scale = screen.backingScaleFactor
        let config = SCStreamConfiguration()
        // ScreenCaptureKit wants a top-left origin relative to the display.
        config.sourceRect = sourceRect(photoFrame: photoFrame, screenFrame: screen.frame)
        config.width = Int((photoFrame.width * scale).rounded())
        config.height = Int((photoFrame.height * scale).rounded())
        config.showsCursor = false

        let photo = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard let stamp = Stamp.render(photo: photo, scale: scale) else { throw CaptureError.renderFailed }
        return stamp
    }
}
