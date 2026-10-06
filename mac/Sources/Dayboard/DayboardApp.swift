import AppKit
import SwiftUI

@main
struct DayboardApp: App {
  @StateObject private var state = AppState()
  @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

  var body: some Scene {
    WindowGroup("Dayboard") {
      BoardView()
        .environmentObject(state)
        .frame(minWidth: 720, minHeight: 520)
        .preferredColorScheme(.dark)
    }
    .windowStyle(.hiddenTitleBar)
    .windowResizability(.contentMinSize)
    .defaultSize(width: 1180, height: 820)
    .commands {
      // „Neu“ und „Tab“ ergeben für ein einzelnes Board keinen Sinn.
      CommandGroup(replacing: .newItem) {}
      CommandGroup(replacing: .appSettings) {
        Button("Einstellungen …") { state.settingsOpen = true }
          .keyboardShortcut(",", modifiers: .command)
      }
      CommandMenu("Board") {
        Button("Aktualisieren") { Task { await state.refreshAll() } }
          .keyboardShortcut("r", modifiers: .command)
        Button("Neues Todo") { state.focusTodoRequest += 1 }
          .keyboardShortcut("n", modifiers: .command)
        Divider()
        Button("Datenordner im Finder zeigen") {
          NSWorkspace.shared.selectFile(nil, inFileViewerRootedAtPath: Store.directory.path)
        }
      }
    }
  }
}

/// Ein Fenster, eine Instanz: ein zweiter Start holt das bestehende Fenster nach
/// vorn, statt ein weiteres zu öffnen (wichtig mit Autostart).
final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.regular)
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if !hasVisibleWindows {
      NSApp.windows.first?.makeKeyAndOrderFront(nil)
    }
    return true
  }
}
