import Combine
import Foundation
import SwiftUI

/// Hält alles, was das Board anzeigt, und kümmert sich ums Laden und Speichern.
@MainActor
final class AppState: ObservableObject {
  @Published var config: Config
  @Published var todos: [Todo]
  @Published var ticketStatus: [String: TicketStatus]

  @Published var tickets: LoadState<[Issue]> = .loading
  @Published var meetings: LoadState<[CalendarEvent]> = .loading

  /// Zusatzhinweis, wenn Termine fehlen, weil kein Geschäftskonto in macOS liegt.
  @Published var meetingsHint: String?
  /// Hinweis über den Terminen, z. B. wenn die Outlook-Daten veraltet sind.
  @Published var meetingsNotice: String?
  @Published var lastSync: Date?
  @Published var isRefreshing = false
  /// Sichtbarer Hinweis, wenn ein Schreibvorgang fehlgeschlagen ist.
  @Published var saveProblem: String?
  @Published var settingsOpen = false
  /// Anordnung der Panels (sichtbar, Reihenfolge, Aufteilung, Zoom, maximiert).
  @Published var layout: BoardLayout
  /// Panel unter der Maus – Ziel für ⌘ + Mausrad und ⌘ +/−/0.
  @Published var hoveredPanel: PanelKind?
  /// Kurze Prozentanzeige beim Zoomen, wie im Browser.
  @Published var zoomToast: String?
  /// Zähler statt Flag: jede Erhöhung setzt den Fokus erneut ins Todo-Feld
  /// (Cmd+N), auch wenn er schon einmal dort war.
  @Published var focusTodoRequest = 0
  /// Tick für Uhrzeit im Kopf und die „läuft jetzt“-Markierung.
  @Published var now = Date()

  private var refreshTimer: Timer?
  private var clockTimer: Timer?
  private var noteSaveTask: Task<Void, Never>?
  private var layoutSaveTask: Task<Void, Never>?
  private var zoomToastTask: Task<Void, Never>?

  init() {
    config = Store.read(Store.configFile, as: Config.self, fallback: Config())
    todos = Store.read(Store.todosFile, as: [Todo].self, fallback: [])
    ticketStatus = Store.importLegacyTicketStatusIfNeeded()
      ?? Store.read(Store.ticketStatusFile, as: [String: TicketStatus].self, fallback: [:])
    layout = Store.read(Store.layoutFile, as: BoardLayout.self, fallback: BoardLayout())

    Store.log("START datenordner=\(Store.directory.path) tokenLen=\(config.jira.token.count) "
      + "tickets=\(ticketStatus.count) todos=\(todos.count)")

    // Registrierten Autostart mit der gespeicherten Einstellung abgleichen.
    LoginItem.set(config.autostart)

    startClock()
    scheduleRefresh()

    if config.jira.token.isEmpty {
      tickets = .loaded([])
      settingsOpen = true
      Task { await loadMeetings() }
    } else {
      Task { await refreshAll() }
    }
  }

  /* --------------------------------------------------------------- laden */

  func refreshAll() async {
    isRefreshing = true
    // Beide Panels unabhängig laden: ein Fehler auf einer Seite darf die
    // andere nicht mit abschiessen.
    async let ticketsDone: Void = loadTickets()
    async let meetingsDone: Void = loadMeetings()
    _ = await (ticketsDone, meetingsDone)
    isRefreshing = false
    lastSync = Date()
  }

  func loadTickets() async {
    guard !config.jira.token.isEmpty else {
      tickets = .loaded([])
      return
    }
    tickets = .loading
    let client = JiraClient(config: config.jira)
    do {
      let items = try await client.fetchIssues()
      tickets = .loaded(items)
      // Schlüssel und Jira-Status mitschreiben: nur so lässt sich später
      // nachvollziehen, welche Tickets die Queue geliefert hat.
      let listing = items.map { "\($0.key)=\($0.status)" }.joined(separator: " ")
      Store.log("jira ok (\(items.count) Tickets): \(listing)")
    } catch {
      tickets = .failed(error.localizedDescription)
      Store.log("jira FEHLER: \(error.localizedDescription)")
    }
  }

  func loadMeetings() async {
    if config.calendar.source == .ics && config.calendar.icsUrl.isEmpty {
      meetings = .loaded([])
      return
    }
    meetings = .loading
    do {
      let items = try await CalendarService.shared.fetch(config.calendar)
      meetings = .loaded(items)
      meetingsNotice = CalendarService.shared.notice
      meetingsHint = (items.isEmpty && config.calendar.source == .system
                      && !CalendarService.shared.hasWorkAccount)
        ? "In macOS ist kein Exchange-Konto eingerichtet – Outlook-Termine bleiben "
          + "deshalb unsichtbar. Konto in den Systemeinstellungen unter "
          + "„Internetkonten“ hinzufügen (Outlook selbst bleibt, wie es ist)."
        : nil
    } catch {
      meetings = .failed(error.localizedDescription)
      Store.log("kalender FEHLER: \(error.localizedDescription)")
    }
  }

  func scheduleRefresh() {
    refreshTimer?.invalidate()
    let minutes = max(1, config.refreshMinutes)
    refreshTimer = Timer.scheduledTimer(withTimeInterval: Double(minutes) * 60, repeats: true) { [weak self] _ in
      Task { @MainActor in await self?.refreshAll() }
    }
  }

  private func startClock() {
    clockTimer?.invalidate()
    clockTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
      Task { @MainActor in self?.now = Date() }
    }
  }

  /* -------------------------------------------------------------- layout */

  /// Panel, das gerade das ganze Fenster füllt.
  var expandedPanel: PanelKind? { layout.expandedPanel }

  /// Doppelklick auf einen Panel-Kopf zeigt das Panel allein im ganzen
  /// Fenster; erneuter Doppelklick holt die vorherige Aufteilung zurück.
  func toggleExpanded(_ panel: PanelKind) {
    updateLayout(animated: true) { $0.expanded = $0.expanded == panel.rawValue ? "" : panel.rawValue }
  }

  /// Das letzte sichtbare Panel bleibt offen.
  var canClosePanel: Bool { layout.visible.count > 1 }

  func closePanel(_ panel: PanelKind) {
    guard canClosePanel else { return }
    // Ein ausgeblendetes Panel meldet kein „Maus weg“ mehr – sonst zöge
    // ⌘ + / − danach das unsichtbare Panel.
    if hoveredPanel == panel { hoveredPanel = nil }
    updateLayout(animated: true) { layout in
      if !layout.hidden.contains(panel.rawValue) { layout.hidden.append(panel.rawValue) }
      if layout.expanded == panel.rawValue { layout.expanded = "" }
    }
  }

  func setPanelVisible(_ panel: PanelKind, _ visible: Bool) {
    if !visible { return closePanel(panel) }
    updateLayout(animated: true) { layout in
      layout.hidden.removeAll { $0 == panel.rawValue }
      layout.expanded = "" // ein neu geöffnetes Panel soll man auch sehen
    }
  }

  func setSplit(_ split: Split2) {
    updateLayout(animated: true) { layout in
      layout.split2 = split.rawValue
      layout.expanded = ""
    }
  }

  /// `panel` an die Stelle von `target` setzen – von links kommend dahinter,
  /// von rechts davor.
  func movePanel(_ panel: PanelKind, to target: PanelKind) {
    guard let from = layout.order.firstIndex(of: panel.rawValue),
          let to = layout.order.firstIndex(of: target.rawValue), from != to else { return }
    updateLayout(animated: true) { layout in
      var order = layout.order.filter { $0 != panel.rawValue }
      let index = (order.firstIndex(of: target.rawValue) ?? order.count) + (from < to ? 1 : 0)
      order.insert(panel.rawValue, at: min(index, order.count))
      layout.order = order
    }
  }

  func resetLayout() {
    updateLayout(animated: true) { $0 = BoardLayout() }
  }

  func resetZoom() {
    updateLayout { $0.zoom = [:] }
  }

  /// Zoom des Panels um eine Stufe ändern (`direction` +1/−1) oder mit 0 auf 100 %.
  func zoom(_ panel: PanelKind, direction: Int) {
    let current = layout.zoom(for: panel)
    let next = direction == 0 ? 1 : BoardLayout.clampZoom(current + Double(direction) * BoardLayout.zoomStep)
    updateLayout { layout in
      if next == 1 { layout.zoom.removeValue(forKey: panel.rawValue) } else { layout.zoom[panel.rawValue] = next }
    }

    zoomToast = "\(panel.title)  \(Int((next * 100).rounded())) %"
    zoomToastTask?.cancel()
    zoomToastTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: 1_200_000_000)
      guard !Task.isCancelled else { return }
      self?.zoomToast = nil
    }
  }

  /// Ändern und gebündelt speichern – beim Zoomen per Trackpad kommen viele
  /// Änderungen kurz hintereinander.
  private func updateLayout(animated: Bool = false, _ change: (inout BoardLayout) -> Void) {
    var next = layout
    change(&next)
    guard next != layout else { return }
    if animated {
      withAnimation(.spring(response: 0.38, dampingFraction: 0.82)) { layout = next }
    } else {
      layout = next
    }

    layoutSaveTask?.cancel()
    layoutSaveTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: 300_000_000)
      guard !Task.isCancelled, let self else { return }
      self.persist(Store.layoutFile, self.layout, label: "Layout")
    }
  }

  /* ------------------------------------------------------- ticket status */

  func status(for key: String) -> TicketStatus {
    ticketStatus[key] ?? TicketStatus()
  }

  /// Status-Definition zu einer ID; nil, wenn der Status in den Einstellungen
  /// entfernt wurde – der Eintrag des Tickets bleibt trotzdem erhalten.
  func statusDef(_ id: String?) -> StatusDef? {
    guard let id else { return nil }
    return config.ownStatuses.first { $0.id == id }
  }

  func setStatus(_ status: String?, for key: String) {
    var entry = self.status(for: key)
    entry.status = status
    ticketStatus[key] = entry
    saveTicketStatus()
  }

  /// Antwortvorlage übernehmen: ersetzt den Kommentar und färbt ihn.
  func applyTemplate(_ template: NoteTemplate, for key: String) {
    noteSaveTask?.cancel()
    noteSaveTask = nil
    var entry = status(for: key)
    entry.note = template.text
    entry.noteColor = template.color
    ticketStatus[key] = entry
    saveTicketStatus()
  }

  /// Kommentare werden beim Tippen gebündelt gespeichert; `flushNote()` schreibt
  /// sofort, damit beim Zuklicken des Menüs nichts verloren geht.
  func setNote(_ note: String, for key: String) {
    var entry = status(for: key)
    entry.note = note
    // Die Farbe bleibt beim Weitertippen, nur ein geleertes Feld verliert sie.
    if note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { entry.noteColor = nil }
    ticketStatus[key] = entry

    noteSaveTask?.cancel()
    noteSaveTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: 300_000_000)
      guard !Task.isCancelled else { return }
      self?.saveTicketStatus()
    }
  }

  func flushNote() {
    guard noteSaveTask != nil else { return }
    noteSaveTask?.cancel()
    noteSaveTask = nil
    saveTicketStatus()
  }

  private func saveTicketStatus() {
    // Leere Einträge nicht mitschleppen.
    for (key, value) in ticketStatus where value.isEmpty { ticketStatus.removeValue(forKey: key) }
    persist(Store.ticketStatusFile, ticketStatus, label: "Ticket-Status")
  }

  /* --------------------------------------------------------------- todos */

  func addTodo(_ text: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    todos.insert(Todo(text: trimmed), at: 0)
    saveTodos()
  }

  func toggleDone(_ todo: Todo) {
    update(todo) { $0.done.toggle() }
  }

  func cyclePriority(_ todo: Todo) {
    update(todo) { $0.priority = $0.priority.next }
  }

  func rename(_ todo: Todo, to text: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    update(todo) { $0.text = trimmed }
  }

  func delete(_ todo: Todo) {
    todos.removeAll { $0.id == todo.id }
    saveTodos()
  }

  func clearDone() {
    todos.removeAll(where: \.done)
    saveTodos()
  }

  private func update(_ todo: Todo, _ change: (inout Todo) -> Void) {
    guard let index = todos.firstIndex(where: { $0.id == todo.id }) else { return }
    change(&todos[index])
    saveTodos()
  }

  private func saveTodos() {
    persist(Store.todosFile, todos, label: "Todos")
  }

  /* ------------------------------------------------------------ settings */

  /// Speichert die Einstellungen und lädt danach neu.
  func save(_ next: Config) async {
    var next = next

    // Schutz vor Datenverlust: Ein leeres Token-Feld darf ein gespeichertes
    // Token nie überschreiben. Sonst genügte ein Fehlstart mit automatisch
    // geöffneten Einstellungen plus Klick auf „Speichern“, um den Token
    // dauerhaft zu löschen. Zum bewussten Entfernen: config.json löschen.
    if next.jira.token.isEmpty && !config.jira.token.isEmpty {
      next.jira.token = config.jira.token
      Store.log("speichern: leeres Token-Feld ignoriert, gespeicherten Token behalten")
    }

    if let problem = LoginItem.set(next.autostart) { saveProblem = problem }

    carryTemplateChanges(from: config.noteTemplates, to: next.noteTemplates)
    config = next
    persist(Store.configFile, next, label: "Einstellungen")
    scheduleRefresh()
    await refreshAll()
  }

  /// Tickets speichern den Text einer Vorlage, nicht ihre ID. Wird eine
  /// Vorlage umbenannt („Mac“ → „Mac 16"“) oder umgefärbt, übernehmen alle
  /// Tickets, deren Kommentar noch dem alten Text entspricht, Text und Farbe.
  /// Entfernte Vorlagen lassen die Kommentare stehen.
  private func carryTemplateChanges(from old: [NoteTemplate], to new: [NoteTemplate]) {
    func norm(_ text: String) -> String {
      text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    var changes: [String: NoteTemplate] = [:]
    for template in new {
      guard let before = old.first(where: { $0.id == template.id }),
            !norm(before.text).isEmpty,
            before.text != template.text || before.color != template.color
      else { continue }
      changes[norm(before.text)] = template
    }
    guard !changes.isEmpty else { return }

    var touched = 0
    for (key, entry) in ticketStatus {
      guard let template = changes[norm(entry.note)] else { continue }
      var updated = entry
      updated.note = template.text
      updated.noteColor = template.color
      ticketStatus[key] = updated
      touched += 1
    }
    if touched > 0 {
      Store.log("vorlagen geändert: \(touched) Ticket-Kommentar(e) nachgezogen")
      saveTicketStatus()
    }
  }

  /* ------------------------------------------------------------ speichern */

  private func persist<T: Encodable>(_ file: String, _ value: T, label: String) {
    do {
      try Store.write(file, value)
      if saveProblem != nil { saveProblem = nil }
    } catch {
      // Früher still verschluckt – ein fehlgeschlagener Schreibvorgang war
      // im Fenster nicht zu erkennen.
      Store.log("\(file) FEHLER: \(error.localizedDescription)")
      saveProblem = "\(label) NICHT gespeichert"
    }
  }
}

/* ------------------------------------------------------------ sortierung */

extension AppState {
  /// Erst nach Jira-Dringlichkeit, innerhalb davon nach eigenem Status
  /// (Erledigen, dann ohne Status, dann Warten), zuletzt nach der letzten
  /// Aktualisierung in Jira – das Jüngste zuoberst.
  func sorted(_ issues: [Issue]) -> [Issue] {
    issues.enumerated().sorted { lhs, rhs in
      let left = (Self.priorityRank(lhs.element.priority), statusRank(lhs.element.key),
                  Self.recencyRank(lhs.element.updated), lhs.offset)
      let right = (Self.priorityRank(rhs.element.priority), statusRank(rhs.element.key),
                   Self.recencyRank(rhs.element.updated), rhs.offset)
      return left < right
    }.map(\.element)
  }

  /// Stati vor den Unmarkierten in der Reihenfolge der Einstellungen, dann
  /// Unmarkiertes (auch gelöschte Stati), zuletzt Stati mit „hinten“.
  private func statusRank(_ key: String) -> Int {
    guard let id = status(for: key).status,
          let index = config.ownStatuses.firstIndex(where: { $0.id == id }) else { return 1000 }
    return (config.ownStatuses[index].sortLast ? 2000 : 0) + index
  }

  /// Jüngere Aktivität zuerst; Tickets ohne Datum ganz nach hinten.
  private static func recencyRank(_ updated: Date?) -> TimeInterval {
    guard let updated else { return .greatestFiniteMagnitude }
    return -updated.timeIntervalSince1970
  }

  /// Feinere Abstufung als die Farbe – nur zum Sortieren.
  static func priorityRank(_ priority: String) -> Int {
    let patterns: [(String, Int)] = [
      ("highest|blocker", 0),
      ("high|critical", 1),
      ("medium|normal|major", 2),
      ("low|minor", 3),
      ("lowest|trivial", 4)
    ]
    for (pattern, rank) in patterns {
      if priority.range(of: "^(\(pattern))$", options: [.regularExpression, .caseInsensitive]) != nil {
        return rank
      }
    }
    return 5 // unbekannt oder leer ganz nach hinten
  }

  /// Todos: Erledigtes nach unten, sonst nach Dringlichkeit; innerhalb einer
  /// Stufe bleibt die Eingabereihenfolge erhalten.
  var sortedTodos: [Todo] {
    let rank: (TodoPriority) -> Int = { priority in
      switch priority {
      case .high: return 0
      case .mid: return 1
      case .low: return 2
      }
    }
    return todos.enumerated().sorted { lhs, rhs in
      (lhs.element.done ? 1 : 0, rank(lhs.element.priority), lhs.offset)
        < (rhs.element.done ? 1 : 0, rank(rhs.element.priority), rhs.offset)
    }.map(\.element)
  }
}
