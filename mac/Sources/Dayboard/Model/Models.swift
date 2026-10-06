import Foundation

/* ------------------------------------------------------------------ jira */

/// Ein Jira-Ticket, so wie es das Board braucht – bewusst flach gehalten.
struct Issue: Identifiable, Hashable {
  var key: String
  var summary: String
  var status: String
  /// new | indeterminate | done | undefined – nur "done" wird ausgeblendet.
  var statusCategory: String
  var priority: String
  var type: String
  var assignee: String?
  var reporter: String?
  var updated: Date?
  var due: Date?
  var url: URL?

  var id: String { key }

  var isOpen: Bool { statusCategory != "done" }
}

/* -------------------------------------------------------------- calendar */

struct CalendarEvent: Identifiable, Hashable {
  var uid: String
  var summary: String
  var location: String
  var organizer: String
  var allDay: Bool
  var start: Date
  var end: Date

  /// Serientermine teilen die UID – der Start macht die Instanz eindeutig.
  var id: String { "\(uid)|\(start.timeIntervalSince1970)" }
}

/* ----------------------------------------------------------------- todos */

enum TodoPriority: String, Codable, CaseIterable {
  case low, mid, high

  var label: String {
    switch self {
    case .low: return "Nicht dringend"
    case .mid: return "Dringend"
    case .high: return "Sehr dringend"
    }
  }

  /// Reihenfolge des Farbbalkens beim Weiterklicken.
  var next: TodoPriority {
    switch self {
    case .low: return .mid
    case .mid: return .high
    case .high: return .low
    }
  }
}

struct Todo: Identifiable, Codable, Hashable {
  var id: String
  var text: String
  var done: Bool
  var priority: TodoPriority
  var created: String?

  init(id: String = "\(Int(Date().timeIntervalSince1970 * 1000))-\(Int.random(in: 0..<1000))",
       text: String, done: Bool = false, priority: TodoPriority = .low) {
    self.id = id
    self.text = text
    self.done = done
    self.priority = priority
    self.created = ISO8601DateFormatter().string(from: Date())
  }

  // Tolerant lesen: Dateien der Windows-Version haben teils keine Priorität,
  // und eine unbekannte Stufe darf nicht die ganze Liste unlesbar machen.
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
    text = (try? c.decode(String.self, forKey: .text)) ?? ""
    done = (try? c.decode(Bool.self, forKey: .done)) ?? false
    priority = (try? c.decode(TodoPriority.self, forKey: .priority)) ?? .low
    created = try? c.decode(String.self, forKey: .created)
  }
}

/* --------------------------------------------------------- ticket status */

/// Ein eigener Bearbeitungsstatus – in den Einstellungen pflegbar, gleiche
/// Felder wie `ownStatuses` in der config.json der Windows-Version.
///
/// Tickets speichern nur die `id`. Die beiden Standard-Stati heissen
/// weiterhin `todo` und `waiting`, damit bestehende Einträge passen.
struct StatusDef: Codable, Hashable, Identifiable {
  var id: String
  /// Kurzform auf der Karte.
  var label: String
  /// Langform im Menü (leer = Kurzform).
  var menu: String
  /// Farbe als `#rrggbb`.
  var color: String
  /// Nach den Tickets ohne Status einsortieren (wie „Warten“).
  var sortLast: Bool

  init(id: String = "s-\(Int(Date().timeIntervalSince1970 * 1000))",
       label: String = "", menu: String = "", color: String = "#5B8CFF", sortLast: Bool = false) {
    self.id = id
    self.label = label
    self.menu = menu
    self.color = color
    self.sortLast = sortLast
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
    label = (try? c.decode(String.self, forKey: .label)) ?? ""
    menu = (try? c.decode(String.self, forKey: .menu)) ?? ""
    color = (try? c.decode(String.self, forKey: .color)) ?? "#878D99"
    sortLast = (try? c.decode(Bool.self, forKey: .sortLast)) ?? false
  }

  var menuLabel: String { menu.isEmpty ? label : menu }

  static let defaults: [StatusDef] = [
    StatusDef(id: "todo", label: "Erledigen", menu: "Muss ich erledigen", color: "#E2685F"),
    StatusDef(id: "waiting", label: "Warten", menu: "Ich warte", color: "#45C08A", sortLast: true)
  ]
}

/// Vordefinierte Antwort unter dem Kommentarfeld; die Farbe färbt die Notiz.
struct NoteTemplate: Codable, Hashable, Identifiable {
  /// Nur für SwiftUI-Listen, wird nicht gespeichert.
  var id = UUID()
  var text: String
  var color: String

  init(text: String = "", color: String = "#878D99") {
    self.text = text
    self.color = color
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    text = (try? c.decode(String.self, forKey: .text)) ?? ""
    color = (try? c.decode(String.self, forKey: .color)) ?? "#878D99"
  }

  enum CodingKeys: String, CodingKey { case text, color }

  static let defaults: [NoteTemplate] = [
    NoteTemplate(text: "warten auf NB rückgabe", color: "#E0A44A"),
    NoteTemplate(text: "abholbereit", color: "#45C08A")
  ]
}

/// Status + Kommentar pro Ticket. Gleiche Struktur wie in der Windows-Version,
/// damit eine kopierte ticket-status.json direkt weiterverwendet werden kann.
///
/// Der Status ist bewusst eine freie Zeichenkette: Ein Status, den es (noch)
/// nicht in den Einstellungen gibt, bleibt erhalten statt beim nächsten
/// Speichern zu verschwinden.
struct TicketStatus: Codable, Hashable {
  var status: String?
  var note: String
  /// Farbe der Notiz (`#rrggbb`), gesetzt über eine Antwortvorlage.
  var noteColor: String?

  init(status: String? = nil, note: String = "", noteColor: String? = nil) {
    self.status = status
    self.note = note
    self.noteColor = noteColor
  }

  var isEmpty: Bool { (status ?? "").isEmpty && note.isEmpty }

  // Die erste Fassung der App speicherte pro Ticket nur den Status als
  // Zeichenkette. Beide Formen lesen, damit alte Einträge erhalten bleiben.
  init(from decoder: Decoder) throws {
    if let raw = try? decoder.singleValueContainer().decode(String.self) {
      status = raw.isEmpty ? nil : raw
      note = ""
      noteColor = nil
      return
    }
    // Nie werfen: Ein einzelner kaputter Eintrag (z. B. null) darf nicht die
    // ganze Datei unlesbar machen – das nächste Speichern hätte sonst alle
    // Stati und Kommentare überschrieben. Leere Einträge räumt das Speichern weg.
    guard let c = try? decoder.container(keyedBy: CodingKeys.self) else {
      status = nil
      note = ""
      noteColor = nil
      return
    }
    let raw = try? c.decode(String.self, forKey: .status)
    status = (raw ?? "").isEmpty ? nil : raw
    note = (try? c.decode(String.self, forKey: .note)) ?? ""
    noteColor = try? c.decode(String.self, forKey: .noteColor)
  }

  func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(status, forKey: .status)
    try c.encode(note, forKey: .note)
    try c.encodeIfPresent(noteColor, forKey: .noteColor)
  }

  enum CodingKeys: String, CodingKey { case status, note, noteColor }
}

/* ---------------------------------------------------------------- layout */

/// Die drei Bereiche des Boards.
enum PanelKind: String, CaseIterable, Codable {
  case meetings, tickets, todos

  var title: String {
    switch self {
    case .meetings: return "Meetings"
    case .tickets: return "Tickets"
    case .todos: return "Todos"
    }
  }
}

/// Aufteilung bei zwei sichtbaren Panels; drei sind immer gleich breit.
enum Split2: String, CaseIterable, Codable {
  case even = "50-50"
  case narrowWide = "33-66"
  case wideNarrow = "66-33"

  var parts: [CGFloat] {
    switch self {
    case .even: return [1, 1]
    case .narrowWide: return [1, 2]
    case .wideNarrow: return [2, 1]
    }
  }

  var label: String {
    switch self {
    case .even: return "50 / 50"
    case .narrowWide: return "33 / 66"
    case .wideNarrow: return "66 / 33"
    }
  }
}

/// Anordnung der Panels – gleiches Format wie `layout.json` der Windows-Version.
struct BoardLayout: Codable, Equatable {
  var order: [String] = PanelKind.allCases.map(\.rawValue)
  var hidden: [String] = []
  var split2: String = Split2.even.rawValue
  /// Zoom je Panel, 1 = 100 %. Fehlender Eintrag = 100 %.
  var zoom: [String: Double] = [:]
  /// Panel, das gerade das ganze Fenster füllt ("" = keines).
  var expanded: String = ""

  static let zoomRange: ClosedRange<Double> = 0.5...2
  static let zoomStep = 0.1

  init() {}

  /// Tolerant lesen und gleich bereinigen: Unbekanntes oder Kaputtes fällt
  /// auf den Standard zurück, nie sind alle Panels zu.
  init(from decoder: Decoder) throws {
    self.init()
    guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
    let all = PanelKind.allCases.map(\.rawValue)

    var seen: [String] = []
    for name in (try? c.decode([String].self, forKey: .order)) ?? [] where all.contains(name) && !seen.contains(name) {
      seen.append(name)
    }
    order = seen + all.filter { !seen.contains($0) }

    let rawHidden = ((try? c.decode([String].self, forKey: .hidden)) ?? []).filter(all.contains)
    hidden = Array(Set(rawHidden)).sorted()
    if hidden.count >= all.count { hidden = [] }

    if let v = try? c.decode(String.self, forKey: .split2), Split2(rawValue: v) != nil { split2 = v }

    for (name, value) in (try? c.decode([String: Double].self, forKey: .zoom)) ?? [:]
    where all.contains(name) {
      let z = Self.clampZoom(value)
      if z != 1 { zoom[name] = z }
    }

    if let v = try? c.decode(String.self, forKey: .expanded), all.contains(v), !hidden.contains(v) {
      expanded = v
    }
  }

  static func clampZoom(_ value: Double) -> Double {
    (min(max(value, zoomRange.lowerBound), zoomRange.upperBound) * 10).rounded() / 10
  }

  var panels: [PanelKind] { order.compactMap(PanelKind.init(rawValue:)) }
  var visible: [PanelKind] { panels.filter { !hidden.contains($0.rawValue) } }
  var split: Split2 { Split2(rawValue: split2) ?? .even }
  var expandedPanel: PanelKind? { PanelKind(rawValue: expanded) }

  func zoom(for panel: PanelKind) -> Double { zoom[panel.rawValue] ?? 1 }

  /// Spaltenanteile der sichtbaren Panels, in deren Reihenfolge.
  var fractions: [CGFloat] {
    switch visible.count {
    case 2: return split.parts
    default: return Array(repeating: 1, count: visible.count)
    }
  }
}

/* ------------------------------------------------------------ load state */

enum LoadState<Value> {
  case loading
  case loaded(Value)
  case failed(String)
}
