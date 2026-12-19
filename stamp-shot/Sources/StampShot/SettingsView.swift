import AppKit
import SwiftUI

@MainActor
struct SettingsView: View {
    @AppStorage(Prefs.saveEnabled) private var saveEnabled = true
    @AppStorage(Prefs.folderPath) private var folderPath = Prefs.defaultFolder

    @AppStorage(Prefs.locationEnabled) private var locationEnabled = false
    @AppStorage(Prefs.recordWindowTitle) private var recordWindowTitle = true
    @AppStorage(Prefs.recordText) private var recordText = true
    @AppStorage(Prefs.recordComputer) private var recordComputer = true

    @State private var launchAtLogin = LaunchAtLogin.isEnabled
    @State private var launchError: String?

    var body: some View {
        Form {
            Toggle("Open Stamp Shot at login", isOn: $launchAtLogin)
                .onChange(of: launchAtLogin) { _, wanted in
                    guard wanted != LaunchAtLogin.isEnabled else { return }
                    do {
                        try LaunchAtLogin.set(wanted)
                        launchError = nil
                    } catch {
                        launchError = error.localizedDescription
                        launchAtLogin = LaunchAtLogin.isEnabled
                    }
                }
            if let launchError {
                Text(launchError).font(.caption).foregroundStyle(.red)
            }
            Divider()
            Toggle("Also save each stamp to a folder", isOn: $saveEnabled)
            HStack {
                Text(folderPath)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .foregroundStyle(saveEnabled ? .primary : .secondary)
                Spacer()
                Button("Choose…", action: chooseFolder)
                Button("Show in Finder") {
                    NSWorkspace.shared.open(URL(fileURLWithPath: folderPath))
                }
            }
            .disabled(!saveEnabled)
            Divider()
            Toggle("Record the window title", isOn: $recordWindowTitle)
            Toggle("Record text found in the picture", isOn: $recordText)
            Toggle("Record this computer's name", isOn: $recordComputer)
            Toggle("Add my location to each stamp", isOn: $locationEnabled)
                .onChange(of: locationEnabled) { _, on in
                    if on { LocationProvider.shared.requestAccess() }
                }
            if locationEnabled && LocationProvider.shared.isDenied {
                Text("Turn on Stamp Shot in System Settings › Privacy & Security › Location Services.")
                    .font(.caption)
                    .foregroundStyle(.red)
            }
            Text("Stamp files also record the time, screen, app and colors. Anyone you send a file to can read what it records.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Divider()
            Text("Stamps are always copied to the clipboard. Shortcut: ⇧⌘7")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(20)
        .frame(width: 460)
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "Choose"
        panel.directoryURL = URL(fileURLWithPath: folderPath)
        if panel.runModal() == .OK, let url = panel.url {
            folderPath = url.path
        }
    }
}
