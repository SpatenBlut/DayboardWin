import EventKit
import os
import Foundation
import SwiftUI

/// Ein Kalender, wie ihn die Einstellungen zum Auswählen anzeigen.
struct CalendarChoice: Identifiable, Hashable {
  let id: String
  let title: String
  let account: String
  let color: Color
}

/// Termine kommen entweder aus dem Systemkalender (EventKit – dort liegen die
/// Exchange-/Outlook-Konten aus den Systemeinstellungen) oder aus einem
/// veröffentlichten ICS-Feed.
///
/// Das ersetzt den Outlook-COM-Weg der Windows-Version: Auf dem Mac braucht es
/// dafür weder ein laufendes Outlook noch ein Token – nur die einmalige
/// Kalender-Freigabe.
@MainActor
final class CalendarService {
  static let shared = CalendarService()

  private let store = EKEventStore()

  /// Liegt in macOS ein Exchange-Konto? Nur das zählt: iCloud ist zwar auch
  /// CalDAV, enthält aber keine Outlook-Termine – deshalb ausdrücklich nicht
  /// als Geschäftskonto werten.
  private(set) var hasWorkAccount = true

  private init() {}

  /* ------------------------------------------------------------- zugriff */

  private func ensureAccess() async throws {
    switch EKEventStore.authorizationStatus(for: .event) {
    case .fullAccess:
      return
    case .denied, .restricted, .writeOnly:
      throw AppError("Kein Zugriff auf den Kalender – in den Systemeinstellungen unter "
        + "„Datenschutz & Sicherheit → Kalender“ für Dayboard erlauben.")
    default:
      let granted = (try? await store.requestFullAccessToEvents()) ?? false
      if !granted {
        throw AppError("Kalenderzugriff wurde nicht erteilt. Freigabe in den Systemeinstellungen "
          + "unter „Datenschutz & Sicherheit → Kalender“ nachholen.")
      }
    }
  }

  /// Liste für die Einstellungen. Ohne erteilten Zugriff bleibt sie leer.
  func availableCalendars() async -> [CalendarChoice] {
    try? await ensureAccess()
    guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else { return [] }

    return store.calendars(for: .event)
      .map { calendar in
        CalendarChoice(
          id: calendar.calendarIdentifier,
          title: calendar.title,
          account: calendar.source?.title ?? "",
          color: Color(nsColor: calendar.color ?? .systemBlue)
        )
      }
      .sorted { ($0.account, $0.title) < ($1.account, $1.title) }
  }

  /* --------------------------------------------------------------- laden */

  /// Zeitraum des Meetings-Panels – gleiche Regeln wie in der Windows-Version:
  ///  - `.week`: feste Wochentage (Standard Mo–Mi). Ist der letzte Tag vorbei,
  ///    wird schon der Bereich der kommenden Woche gezeigt. Ein Bereich wie
  ///    Fr–Mo läuft über das Wochenende.
  ///  - `.days`: ab heute `daysAhead` Tage, heute mitgezählt.
  /// `to` ist exklusiv (Mitternacht nach dem letzten Tag).
  nonisolated static func range(_ config: CalendarConfig, now: Date = Date()) -> (from: Date, to: Date) {
    let calendar = Calendar.current
    let today = calendar.startOfDay(for: now)

    var start = today
    var length = min(max(config.daysAhead, 1), 30)

    if config.rangeMode == .week {
      let fromDay = min(max(config.weekFrom, 1), 7) - 1 // 0 = Mo
      let toDay = min(max(config.weekTo, 1), 7) - 1
      length = ((toDay - fromDay + 7) % 7) + 1

      // Calendar.weekday: 1 = So … 7 = Sa → 0 = Mo
      let todayIndex = (calendar.component(.weekday, from: today) + 5) % 7
      start = calendar.date(byAdding: .day, value: -((todayIndex - fromDay + 7) % 7), to: today) ?? today
      let lastDay = calendar.date(byAdding: .day, value: length - 1, to: start) ?? start
      if lastDay < today {
        start = calendar.date(byAdding: .day, value: 7, to: start) ?? start
      }
    }

    let end = calendar.date(byAdding: .day, value: length, to: start) ?? start
    return (start, end)
  }

  /// Hinweis zu den zuletzt geladenen Terminen, der auch bei vorhandenen
  /// Terminen sichtbar sein soll (Outlook-Daten veraltet oder unvollständig).
  private(set) var notice: String?

  func fetch(_ config: CalendarConfig) async throws -> [CalendarEvent] {
    let (from, to) = Self.range(config)
    notice = nil

    switch config.source {
    case .ics:
      return try await fetchIcs(config, from: from, to: to)
    case .outlook:
      let snapshot = try await Self.readWidget(from: from, to: to)
      notice = Self.outlookNotice(snapshot, to: to)
      return snapshot.events
    case .system:
      // Outlook-Daten zuerst: die liegen ohne jede Freigabe bereit. EventKit
      // erst danach – dessen Berechtigungsdialog kann den Abruf sonst beliebig
      // lange blockieren, und ohne Exchange-Konto käme ohnehin nichts.
      var partial: OutlookWidgetStore.Snapshot?
      if OutlookWidgetStore.exists {
        do {
          let snapshot = try await Self.readWidget(from: from, to: to)
          // Auch ein leerer Speicher ist eine gültige Antwort, solange er den
          // ganzen Zeitraum abdeckt – sonst fragte EventKit grundlos nach.
          if snapshot.covers(until: to) {
            Store.log("kalender: Termine direkt aus Outlook (Widget-Speicher)")
            notice = Self.outlookNotice(snapshot, to: to)
            return snapshot.events
          }
          Store.log("kalender: Outlook deckt den Zeitraum nicht ganz ab – versuche Systemkalender")
          partial = snapshot
        } catch let error as AppError where error.message.hasPrefix("macOS blockiert") {
          throw error // die Anleitung gehört ins Panel, nicht verschluckt
        } catch {
          Store.log("outlook-widget übersprungen: \(error.localizedDescription)")
        }
      }

      guard let partial else { return try await fetchSystem(config, from: from, to: to) }

      // Systemkalender nur, wenn dort wirklich die Geschäftstermine liegen;
      // sonst lieber die Outlook-Tage zeigen, die es gibt, samt Hinweis.
      do {
        let system = try await fetchSystem(config, from: from, to: to)
        if hasWorkAccount { return system }
      } catch {
        Store.log("systemkalender übersprungen: \(error.localizedDescription)")
      }
      hasWorkAccount = true // der Exchange-Hinweis passt hier nicht, Outlook liefert ja
      notice = Self.outlookNotice(partial, to: to)
      return partial.events
    }
  }

  /// Hinweis, wenn die Outlook-Daten veraltet sind oder nicht alle Tage abdecken.
  private nonisolated static func outlookNotice(_ snapshot: OutlookWidgetStore.Snapshot, to: Date) -> String? {
    if snapshot.isStale, let updated = snapshot.updated {
      return "Outlook-Daten vom \(updated.formatted(.dateTime.weekday(.wide).day().month(.wide).hour().minute())) – "
        + "Outlook einmal öffnen, damit die Termine aktuell werden."
    }
    if !snapshot.covers(until: to), let until = snapshot.coveredUntil {
      let lastDay = until.addingTimeInterval(-86_400)
      return "Outlook stellt Termine nur bis \(lastDay.formatted(.dateTime.weekday(.wide).day().month(.wide))) "
        + "bereit – spätere Tage fehlen. Für den ganzen Zeitraum: Exchange-Konto in macOS "
        + "einrichten und als Quelle „Systemkalender“ wählen."
    }
    return nil
  }

  /// Liest den Widget-Speicher abseits des Main-Threads – mit Zeitschranke.
  ///
  /// Beim allerersten Zugriff blockiert macOS den Aufruf in einem nicht
  /// abbrechbaren open(), bis die Freigabe „Daten anderer Apps“ beantwortet
  /// ist. Deshalb bewusst KEINE Task-Group: die wartet beim Verlassen auf alle
  /// Kinder und sässe damit selbst fest. Stattdessen eine Continuation, die
  /// der Schnellere von beiden auslöst; der blockierte Lese-Task läuft leer
  /// weiter und verpufft, sobald macOS ihn freigibt.
  private nonisolated static func readWidget(from: Date, to: Date) async throws -> OutlookWidgetStore.Snapshot {
    let result: Result<OutlookWidgetStore.Snapshot, Error>? = await withCheckedContinuation { continuation in
      let resumed = OSAllocatedUnfairLock(initialState: false)
      let finish: (Result<OutlookWidgetStore.Snapshot, Error>?) -> Void = { value in
        let isFirst = resumed.withLock { done in
          if done { return false }
          done = true
          return true
        }
        if isFirst { continuation.resume(returning: value) }
      }

      Task.detached(priority: .userInitiated) {
        finish(Result { try OutlookWidgetStore.fetch(from: from, to: to) })
      }
      Task.detached {
        try? await Task.sleep(for: .seconds(6))
        finish(nil)
      }
    }

    if let result { return try result.get() }
    Store.log("outlook-widget: blockiert – macOS-Freigabe „Daten anderer Apps“ unbeantwortet")
    throw AppError("macOS blockiert den Zugriff auf die Outlook-Termine. Entweder den Dialog "
      + "„Dayboard möchte auf Daten anderer Apps zugreifen“ mit „Erlauben“ beantworten "
      + "(er kann hinter anderen Fenstern liegen) – oder, falls keiner erscheint: "
      + "Systemeinstellungen → Datenschutz & Sicherheit → Festplattenvollzugriff → "
      + "Dayboard einschalten. Danach oben auf ↻.")
  }

  private func fetchSystem(_ config: CalendarConfig, from: Date, to: Date) async throws -> [CalendarEvent] {
    try await ensureAccess()

    let all = store.calendars(for: .event)
    // Leere Auswahl = alle Kalender. Verschwundene IDs (Konto entfernt) werden
    // ignoriert, statt die Liste stillschweigend leer zu lassen.
    let selected = config.calendarIds.isEmpty
      ? all
      : all.filter { config.calendarIds.contains($0.calendarIdentifier) }
    let calendars = selected.isEmpty ? all : selected

    guard !calendars.isEmpty else {
      throw AppError("Keine Kalender gefunden – ist in der Kalender-App ein Konto eingerichtet?")
    }

    hasWorkAccount = all.contains { $0.source?.sourceType == .exchange }

    let predicate = store.predicateForEvents(withStart: from, end: to, calendars: calendars)

    let events = store.events(matching: predicate)
      .filter { $0.status != .canceled }
      .map { event in
        CalendarEvent(
          uid: event.eventIdentifier ?? event.calendarItemIdentifier,
          summary: event.title ?? "(ohne Titel)",
          location: event.location ?? "",
          organizer: event.organizer?.name ?? "",
          allDay: event.isAllDay,
          start: event.startDate,
          end: event.endDate
        )
      }
      .sorted { $0.start < $1.start }

    // Titel mitloggen: bleiben Termine aus, ist meist der Arbeitskalender gar
    // nicht in der Kalender-App eingerichtet – das ist hier direkt ablesbar.
    let names = calendars.map { "\($0.title) (\($0.source?.title ?? "?"))" }.joined(separator: ", ")
    Store.log("kalender: \(events.count) Termine aus \(calendars.count) Kalender(n) [\(names)]")
    return events
  }

  private func fetchIcs(_ config: CalendarConfig, from: Date, to: Date) async throws -> [CalendarEvent] {
    let raw = config.icsUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !raw.isEmpty else { return [] }

    let normalized = raw.replacingOccurrences(
      of: "^(?i)webcal://", with: "https://", options: .regularExpression)
    guard let url = URL(string: normalized) else { throw AppError("ICS-URL ist ungültig") }

    var request = URLRequest(url: url)
    request.setValue("text/calendar, text/plain, */*", forHTTPHeaderField: "Accept")
    request.setValue("Dayboard", forHTTPHeaderField: "User-Agent")
    request.timeoutInterval = 30

    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await URLSession.shared.data(for: request)
    } catch {
      throw AppError("ICS-Feed nicht erreichbar: \(error.localizedDescription)")
    }

    if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
      throw AppError("HTTP \(http.statusCode) beim Laden des ICS-Feeds")
    }

    let text = String(data: data, encoding: .utf8)
      ?? String(decoding: data, as: UTF8.self)
    return IcsParser.parse(text, from: from, to: to)
  }
}
