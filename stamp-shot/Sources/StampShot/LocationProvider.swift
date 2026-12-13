import CoreLocation

/// Finds where the Mac is, only when location is turned on in Settings.
@MainActor
final class LocationProvider: NSObject, CLLocationManagerDelegate {
    static let shared = LocationProvider()

    private let manager = CLLocationManager()
    private var waiting: CheckedContinuation<CLLocation?, Never>?
    private var timeout: Task<Void, Never>?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    var isDenied: Bool { [.denied, .restricted].contains(manager.authorizationStatus) }

    private var isAuthorized: Bool { !isDenied && manager.authorizationStatus != .notDetermined }

    private var isEnabled: Bool { UserDefaults.standard.bool(forKey: Prefs.locationEnabled) }

    /// Asks for permission if needed, and gets a first fix ready.
    func requestAccess() {
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        } else if isAuthorized {
            manager.requestLocation()
        }
    }

    /// A recent location, waiting up to three seconds for one. Nil when
    /// location is off, not permitted or unavailable.
    func current() async -> CLLocation? {
        guard isEnabled, isAuthorized, waiting == nil else { return nil }
        if let recent = lastFix(newerThan: 300) { return recent }
        return await withCheckedContinuation { continuation in
            waiting = continuation
            timeout = Task {
                try? await Task.sleep(for: .seconds(3))
                if !Task.isCancelled { finish() }
            }
            manager.requestLocation()
        }
    }

    private func lastFix(newerThan seconds: TimeInterval) -> CLLocation? {
        guard let fix = manager.location, -fix.timestamp.timeIntervalSinceNow < seconds else { return nil }
        return fix
    }

    private func finish() {
        timeout?.cancel()
        waiting?.resume(returning: lastFix(newerThan: 3600))
        waiting = nil
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated {
            if isEnabled, isAuthorized { self.manager.requestLocation() }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        MainActor.assumeIsolated { finish() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        MainActor.assumeIsolated { finish() }
    }
}
