import Foundation

enum JiraMode: String, Codable { case queue, jql }

/// Kalenderquelle.
///
/// `outlook` liest den Datenspeicher, den Outlook für sein Kalender-Widget
/// pflegt – kein Konto, kein Token, Outlook muss nur installiert sein und
/// gelegentlich laufen. `system` ist EventKit (Exchange-Konto in macOS),
/// `ics` ein veröffentlichter Feed.
enum CalendarSource: String, Codable { case outlook, system, ics }

/// Zeitraum des Meetings-Panels: feste Wochentage (z. B. Mo–Mi, danach schon
/// die kommende Woche) oder ab heute eine Anzahl Tage.
enum MeetingRangeMode: String, Codable { case week, days }

struct JiraConfig: Codable, Equatable {
  var baseUrl = "https://jira.example.com"
  var token = ""
  var mode: JiraMode = .queue
  var projectKey = "SUP"
  var queueId = "222"
  var jql = "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC"
  var maxResults = 50

  init() {}

  // Fehlende Felder mit den Standardwerten füllen – so fehlt nach einem
  // Update kein neu hinzugekommener Schlüssel.
  init(from decoder: Decoder) throws {
    self.init()
    guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
    if let v = try? c.decode(String.self, forKey: .baseUrl) { baseUrl = v }
    if let v = try? c.decode(String.self, forKey: .token) { token = v }
    if let v = try? c.decode(JiraMode.self, forKey: .mode) { mode = v }
    if let v = try? c.decode(String.self, forKey: .projectKey) { projectKey = v }
    if let v = try? c.decode(String.self, forKey: .queueId) { queueId = v }
    if let v = try? c.decode(String.self, forKey: .jql) { jql = v }
    if let v = try? c.decode(Int.self, forKey: .maxResults) { maxResults = v }
  }
}

struct CalendarConfig: Codable, Equatable {
  var source: CalendarSource = .system
  var icsUrl = ""
  /// Standard bleibt „ab heute“ wie bisher auf dem Mac; die Windows-Version
  /// startet mit Mo–Mi. Eine kopierte Config bringt ihre Wahl mit.
  var rangeMode: MeetingRangeMode = .days
  /// Wochentage 1 = Mo … 7 = So.
  var weekFrom = 1
  var weekTo = 3
  var daysAhead = 7
  /// Leer = alle Kalender. Sonst nur die ausgewählten (EventKit-Identifier).
  var calendarIds: [String] = []

  init() {}

  init(from decoder: Decoder) throws {
    self.init()
    guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
    // "outlook" aus der Windows-Version landet damit automatisch auf dem
    // Widget-Weg – eine kopierte config.json funktioniert direkt weiter.
    if let raw = try? c.decode(String.self, forKey: .source) {
      source = CalendarSource(rawValue: raw) ?? .system
    }
    if let v = try? c.decode(String.self, forKey: .icsUrl) { icsUrl = v }
    if let v = try? c.decode(MeetingRangeMode.self, forKey: .rangeMode) { rangeMode = v }
    if let v = try? c.decode(Int.self, forKey: .weekFrom) { weekFrom = min(max(v, 1), 7) }
    if let v = try? c.decode(Int.self, forKey: .weekTo) { weekTo = min(max(v, 1), 7) }
    if let v = try? c.decode(Int.self, forKey: .daysAhead) { daysAhead = v }
    if let v = try? c.decode([String].self, forKey: .calendarIds) { calendarIds = v }
  }
}

struct Config: Codable, Equatable {
  var jira = JiraConfig()
  var calendar = CalendarConfig()
  var refreshMinutes = 10
  /// Bewusst aus: macOS meldet das Eintragen eines Anmeldeobjekts sichtbar,
  /// das soll nicht ungefragt beim ersten Start passieren. Einschalten in den
  /// Einstellungen unter „System“.
  var autostart = false
  /// Tickets im Standardbrowser statt im App-Fenster öffnen. Standard ist der
  /// Browser, weil WKWebView keine Sicherheitsschlüssel (FIDO/YubiKey) kann –
  /// eine Anmeldung damit ist im App-Fenster grundsätzlich nicht möglich.
  var openTicketsInBrowser = true
  /// Eigene Ticket-Stati, Reihenfolge = Menü und Sortierung.
  var ownStatuses: [StatusDef] = StatusDef.defaults
  /// Antwortvorlagen unter dem Kommentarfeld.
  var noteTemplates: [NoteTemplate] = NoteTemplate.defaults

  init() {}

  init(from decoder: Decoder) throws {
    self.init()
    guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return }
    if let v = try? c.decode(JiraConfig.self, forKey: .jira) { jira = v }
    if let v = try? c.decode(CalendarConfig.self, forKey: .calendar) { calendar = v }
    if let v = try? c.decode(Int.self, forKey: .refreshMinutes) { refreshMinutes = v }
    if let v = try? c.decode(Bool.self, forKey: .autostart) { autostart = v }
    if let v = try? c.decode(Bool.self, forKey: .openTicketsInBrowser) { openTicketsInBrowser = v }
    if let v = try? c.decode([StatusDef].self, forKey: .ownStatuses) { ownStatuses = v }
    if let v = try? c.decode([NoteTemplate].self, forKey: .noteTemplates) { noteTemplates = v }
  }
}
