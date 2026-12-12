import AppKit
import SwiftUI

struct SettingsView: View {
    @AppStorage(Prefs.saveEnabled) private var saveEnabled = true
    @AppStorage(Prefs.folderPath) private var folderPath = Prefs.defaultFolder

    var body: some View {
        Form {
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
            Text("Stamps are always copied to the clipboard.")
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
