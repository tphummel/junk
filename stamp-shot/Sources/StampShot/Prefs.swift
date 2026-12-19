import Foundation

enum Prefs {
    static let saveEnabled = "saveEnabled"
    static let folderPath = "folderPath"
    static let panelOrigin = "panelOrigin"
    static let locationEnabled = "locationEnabled"
    static let stampCount = "stampCount"
    static let recordWindowTitle = "recordWindowTitle"
    static let recordText = "recordText"
    static let recordComputer = "recordComputer"

    static var defaultFolder: String {
        (NSHomeDirectory() as NSString).appendingPathComponent("Pictures/Stamps")
    }

    static func register() {
        UserDefaults.standard.register(defaults: [
            saveEnabled: true,
            folderPath: defaultFolder,
            locationEnabled: false,
            recordWindowTitle: true,
            recordText: true,
            recordComputer: true,
        ])
    }
}
