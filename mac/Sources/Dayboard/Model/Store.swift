import Foundation

/// Ablage in ~/Library/Application Support/Dayboard – Namen und Dateiformate
/// sind identisch zur Windows-Version, eine kopierte Datei läuft direkt weiter.
enum Store {
  static let configFile = "config.json"
  static let todosFile = "todos.json"
  static let ticketStatusFile = "ticket-status.json"
  static let ticketWindowFile = "ticket-window.json"
  static let layoutFile = "layout.json"

  static let directory: URL = {
    // Für Tests und einen portablen Datenordner überschreibbar.
    if let override = ProcessInfo.processInfo.environment["DAYBOARD_DATA_DIR"], !override.isEmpty {
      let dir = URL(fileURLWithPath: (override as NSString).expandingTildeInPath, isDirectory: true)
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      return dir
    }

    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
    let dir = base.appendingPathComponent("Dayboard", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }()

  static func url(_ name: String) -> URL { directory.appendingPathComponent(name) }

  private static let decoder = JSONDecoder()

  private static let encoder: JSONEncoder = {
    let e = JSONEncoder()
    e.outputFormatting = [.prettyPrinted, .sortedKeys]
    return e
  }()

  /* --------------------------------------------------------------- lesen */

  /// Liest die Datei, bei Defekt die Sicherungskopie. Ein stillschweigend
  /// verschluckter Lesefehler sähe exakt aus wie "noch nichts konfiguriert" –
  /// so verschwände der Jira-Token scheinbar aus dem Nichts.
  static func read<T: Decodable>(_ name: String, as type: T.Type, fallback: T) -> T {
    let file = url(name)

    for candidate in [file, URL(fileURLWithPath: file.path + ".bak")] {
      guard let data = try? Data(contentsOf: candidate) else { continue }
      do {
        let value = try decoder.decode(T.self, from: data)
        if candidate != file {
          // Defekte Hauptdatei ersetzen, sonst läuft jeder weitere Zugriff
          // wieder über die Sicherung.
          try? data.write(to: file, options: .atomic)
          log("read(\(name)): Hauptdatei defekt – aus Sicherung wiederhergestellt")
        }
        return value
      } catch {
        log("read(\(candidate.lastPathComponent)) FEHLER: \(error.localizedDescription)")
      }
    }
    return fallback
  }

  /* -------------------------------------------------------------- schreiben */

  /// Atomar schreiben: erst in eine temporäre Datei, dann ersetzen. Ein direktes
  /// Überschreiben kürzt die Zieldatei zuerst – wer in diesem Fenster liest,
  /// sieht eine leere Config.
  static func write<T: Encodable>(_ name: String, _ value: T) throws {
    let fm = FileManager.default
    try fm.createDirectory(at: directory, withIntermediateDirectories: true)

    let file = url(name)
    let data = try encoder.encode(value)

    if fm.fileExists(atPath: file.path) {
      let tmp = URL(fileURLWithPath: file.path + ".tmp")
      try data.write(to: tmp, options: .atomic)
      // Ohne Sicherung weitermachen ist besser als gar nicht speichern.
      try? fm.removeItem(at: URL(fileURLWithPath: file.path + ".bak"))
      try? fm.copyItem(at: file, to: URL(fileURLWithPath: file.path + ".bak"))
      _ = try fm.replaceItemAt(file, withItemAt: tmp)
    } else {
      try data.write(to: file, options: .atomic)
    }
  }

  /* -------------------------------------------------------------------- log */

  /// Mini-Diagnoselog in Application Support/Dayboard/debug.log. Kappt sich selbst.
  static func log(_ message: String) {
    let file = url("debug.log")
    let line = "\(ISO8601DateFormatter().string(from: Date())) \(message)\n"

    guard let handle = try? FileHandle(forWritingTo: file) else {
      try? line.data(using: .utf8)?.write(to: file)
      return
    }
    defer { try? handle.close() }

    if let size = try? handle.seekToEnd(), size > 128 * 1024,
       let text = try? String(contentsOf: file, encoding: .utf8) {
      try? String(text.suffix(32_000) + line).write(to: file, atomically: true, encoding: .utf8)
      return
    }
    try? handle.write(contentsOf: Data(line.utf8))
  }
}

/* ------------------------------------------------------------ übernahme */

extension Store {
  /// Einmalige Übernahme der Ticket-Stati aus der Windows-Version.
  ///
  /// Bevorzugt eine mitgelieferte `ticket-status.json` (die enthält auch die
  /// Kommentare), sonst den Textauszug `ticket-status.txt` neben der App.
  /// Läuft nur, wenn noch keine eigene Datei existiert – eine bereits
  /// gepflegte Liste wird also nie überschrieben.
  static func importLegacyTicketStatusIfNeeded() -> [String: TicketStatus]? {
    guard !FileManager.default.fileExists(atPath: url(ticketStatusFile).path) else { return nil }

    for candidate in legacyCandidates(named: "ticket-status", ext: "json") {
      guard let data = try? Data(contentsOf: candidate),
            let parsed = try? decoder.decode([String: TicketStatus].self, from: data),
            !parsed.isEmpty else { continue }
      log("Übernahme: \(parsed.count) Ticket-Stati aus \(candidate.lastPathComponent)")
      try? write(ticketStatusFile, parsed)
      return parsed
    }

    for candidate in legacyCandidates(named: "ticket-status", ext: "txt") {
      guard let text = try? String(contentsOf: candidate, encoding: .utf8) else { continue }
      let parsed = parseStatusText(text)
      guard !parsed.isEmpty else { continue }
      log("Übernahme: \(parsed.count) Ticket-Stati aus \(candidate.lastPathComponent)")
      try? write(ticketStatusFile, parsed)
      return parsed
    }
    return nil
  }

  /// Im Bundle, neben der App und im Projektordner suchen – deckt sowohl die
  /// installierte App als auch `swift run` aus dem Projekt ab.
  private static func legacyCandidates(named name: String, ext: String) -> [URL] {
    var urls: [URL] = []
    if let bundled = Bundle.main.url(forResource: name, withExtension: ext) { urls.append(bundled) }

    let file = "\(name).\(ext)"
    var dir = Bundle.main.bundleURL.deletingLastPathComponent()
    for _ in 0..<3 {
      urls.append(dir.appendingPathComponent(file))
      dir = dir.deletingLastPathComponent()
    }
    urls.append(URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
      .appendingPathComponent(file))
    return urls.filter { FileManager.default.fileExists(atPath: $0.path) }
  }

  /// Liest den Textauszug: `[rot] Erledigen` / `[gruen] Warten` als Abschnitts-
  /// überschrift, darunter eingerückt `SUP-1234  Titel`.
  static func parseStatusText(_ text: String) -> [String: TicketStatus] {
    var out: [String: TicketStatus] = [:]
    var current: String?
    let key = try? NSRegularExpression(pattern: "^\\s+([A-Z][A-Z0-9_]*-[0-9]+)\\b")

    for line in text.components(separatedBy: .newlines) {
      let lower = line.lowercased()
      if lower.contains("[rot]") { current = "todo"; continue }
      if lower.contains("[gruen]") || lower.contains("[grün]") { current = "waiting"; continue }
      if lower.hasPrefix("legende") { continue } // erklärt die Farben, listet keine Tickets

      guard let current, let key,
            let match = key.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)),
            let range = Range(match.range(at: 1), in: line) else { continue }
      out[String(line[range])] = TicketStatus(status: current)
    }
    return out
  }
}
