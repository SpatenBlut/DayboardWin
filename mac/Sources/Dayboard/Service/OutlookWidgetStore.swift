import Foundation

/// Liest die Termine aus dem Datenspeicher, den Outlook für sein
/// Kalender-Widget pflegt (Group Container, `Calendar Widget/store.json`).
///
/// Das ist der direkte Draht zum neuen Outlook: AppleScript liefert dort keine
/// Daten mehr und die Datenbank ist ein undokumentiertes Binärformat – dieser
/// Widget-Speicher aber ist schlichtes JSON mit Apple-Epoch-Zeitstempeln (UTC)
/// und wird von Outlook selbst aktuell gehalten. Er deckt ein rollierendes
/// Fenster von rund fünf Tagen ab Heute ab.
enum OutlookWidgetStore {
  static var url: URL {
    FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent("Library/Group Containers/UBF8T346G9.Office")
      .appendingPathComponent("Library/Application Support/Calendar Widget/store.json")
  }

  static var exists: Bool { FileManager.default.fileExists(atPath: url.path) }

  /// Was der Speicher hergibt – plus, wie weit und wie frisch er ist.
  struct Snapshot {
    var events: [CalendarEvent]
    /// Mitternacht nach dem letzten Tag, den Outlook mitliefert. `nil`, wenn
    /// sich das nicht ablesen lässt (dann als vollständig behandeln).
    var coveredUntil: Date?
    /// Letzte Änderung der Datei – Outlook schreibt sie nur, solange es läuft.
    var updated: Date?

    /// Deckt der Speicher den Zeitraum bis `to` (exklusiv) ab? Etwas Spiel,
    /// weil die Tagesmarken UTC- oder lokale Mitternacht sein können.
    func covers(until to: Date) -> Bool {
      guard let coveredUntil else { return true }
      return coveredUntil.addingTimeInterval(3 * 3600) >= to
    }

    var isStale: Bool {
      guard let updated else { return false }
      return Date().timeIntervalSince(updated) > 24 * 3600
    }
  }

  static func fetch(from: Date, to: Date) throws -> Snapshot {
    guard exists else {
      throw AppError("Outlook-Termine nicht gefunden – Outlook einmal starten "
        + "(die App liest den Kalender-Zwischenspeicher von Outlook).")
    }

    let data: Data
    do {
      data = try Data(contentsOf: url)
    } catch {
      throw AppError("Outlook-Termine nicht lesbar: \(error.localizedDescription)")
    }

    // `dayToAppointments` wechselt Tag-Zeitstempel und Termin-Listen ab:
    // [Zahl, [Termin], Zahl, [Termin], …]. Über JSONSerialization gelesen,
    // damit ein einzelnes unerwartetes Element nie den ganzen Abruf kippt.
    guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let list = root["dayToAppointments"] as? [Any] else {
      throw AppError("Outlook-Termine in unerwartetem Format")
    }

    var seen = Set<String>()
    var events: [CalendarEvent] = []
    var lastDay: Double?

    for element in list {
      if let day = element as? Double { // Tag-Zeitstempel
        lastDay = max(lastDay ?? day, day)
        continue
      }
      guard let items = element as? [[String: Any]] else { continue }
      for a in items {
        if a["isCancelled"] as? Bool == true { continue }
        guard let startRaw = a["startTime"] as? Double else { continue }
        let endRaw = a["endTime"] as? Double ?? startRaw + 3600

        // Apple-Referenzdatum (2001-01-01 UTC) – exakt Foundations Referenz.
        let start = Date(timeIntervalSinceReferenceDate: startRaw)
        let end = Date(timeIntervalSinceReferenceDate: endRaw)
        guard start <= to, end >= from else { continue }

        let subject = a["subject"] as? String ?? "(ohne Titel)"
        let key = "\(a["stableAppointmentID"] as? String ?? subject)|\(startRaw)"
        guard seen.insert(key).inserted else { continue } // Serien liefern Duplikate

        events.append(CalendarEvent(
          uid: key,
          summary: subject,
          location: a["location"] as? String ?? "",
          organizer: (a["calendar"] as? [String: Any])?["name"] as? String ?? "",
          allDay: a["isAllDay"] as? Bool ?? false,
          start: start,
          end: end
        ))
      }
    }

    // Tagesmarken nur glauben, wenn sie plausibel sind (Apple-Epoch) – sonst
    // lieber „unbekannt“ als ein falscher Hinweis auf fehlende Tage.
    var coveredUntil: Date?
    if let lastDay {
      let end = Date(timeIntervalSinceReferenceDate: lastDay + 86_400)
      if abs(end.timeIntervalSinceNow) < 400 * 86_400 { coveredUntil = end }
    }

    // Veraltete Daten erkennen: Outlook schreibt die Datei nur, solange es
    // gelegentlich läuft.
    let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
    let snapshot = Snapshot(
      events: events.sorted { $0.start < $1.start },
      coveredUntil: coveredUntil,
      updated: attributes?[.modificationDate] as? Date
    )

    let until = coveredUntil.map { "\($0)" } ?? "?"
    let stand = snapshot.updated.map { "\($0)" } ?? "?"
    Store.log("outlook-widget: \(events.count) Termine gelesen, Daten bis \(until), Stand \(stand)"
      + (snapshot.isStale ? " – VERALTET (Outlook länger nicht gelaufen?)" : ""))
    return snapshot
  }
}
