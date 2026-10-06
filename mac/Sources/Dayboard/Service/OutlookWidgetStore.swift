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

  static func fetch(from: Date, to: Date) throws -> [CalendarEvent] {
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

    for element in list {
      guard let items = element as? [[String: Any]] else { continue } // Tag-Zeitstempel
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

    // Veraltete Daten erkennen: Outlook schreibt die Datei nur, solange es
    // gelegentlich läuft.
    if let modified = try? FileManager.default.attributesOfItem(atPath: url.path)[.modificationDate] as? Date,
       Date().timeIntervalSince(modified) > 48 * 3600 {
      Store.log("outlook-widget: Daten älter als 2 Tage (Outlook länger nicht gelaufen?)")
    }

    Store.log("outlook-widget: \(events.count) Termine gelesen")
    return events.sorted { $0.start < $1.start }
  }
}
