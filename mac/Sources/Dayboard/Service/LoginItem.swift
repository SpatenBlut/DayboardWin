import Foundation
import ServiceManagement

/// Automatischer Start bei der Anmeldung. Ersetzt den Registry-Eintrag der
/// Windows-Version; macOS verwaltet das über das App-Bundle selbst.
enum LoginItem {
  static var isEnabled: Bool {
    SMAppService.mainApp.status == .enabled
  }

  /// Gibt eine Meldung zurück, falls es nicht geklappt hat – ohne Bundle
  /// (z. B. bei `swift run`) lehnt macOS die Registrierung ab.
  @discardableResult
  static func set(_ enabled: Bool) -> String? {
    do {
      if enabled {
        // Doppeltes register() wirft; ein bereits aktiver Eintrag ist ok.
        if SMAppService.mainApp.status != .enabled { try SMAppService.mainApp.register() }
      } else if SMAppService.mainApp.status == .enabled {
        try SMAppService.mainApp.unregister()
      }
      Store.log("autostart(\(enabled)): status=\(SMAppService.mainApp.status.rawValue)")
      return nil
    } catch {
      Store.log("autostart(\(enabled)) FEHLER: \(error.localizedDescription)")
      return "Autostart konnte nicht gesetzt werden: \(error.localizedDescription)"
    }
  }
}
