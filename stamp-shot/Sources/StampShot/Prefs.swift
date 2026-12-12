import Foundation

enum Prefs {
    static let saveEnabled = "saveEnabled"
    static let folderPath = "folderPath"
    static let panelOrigin = "panelOrigin"

    static var defaultFolder: String {
        (NSHomeDirectory() as NSString).appendingPathComponent("Pictures/Stamps")
    }

    static func register() {
        UserDefaults.standard.register(defaults: [
            saveEnabled: true,
            folderPath: defaultFolder,
        ])
    }
}
