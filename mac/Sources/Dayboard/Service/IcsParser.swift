import Foundation

/// Minimaler ICS-Parser – bewusst ohne Abhängigkeiten.
///
/// Kann: VEVENT, gefaltete Zeilen, DTSTART/DTEND (UTC, lokal, DATE), einfache
/// RRULEs (DAILY/WEEKLY/MONTHLY/YEARLY mit INTERVAL/COUNT/UNTIL/BYDAY), EXDATE
/// und RECURRENCE-ID-Ausnahmen.
///
/// Kann nicht: echte Zeitzonen-Datenbank. TZID-Zeiten werden als lokale Zeit
/// gelesen. Für Feeds aus Outlook/Exchange (die in UTC liefern) ist das korrekt;
/// bei einem Feed mit fremder TZID kann die Uhrzeit abweichen.
enum IcsParser {
  private static let weekdays: [String: Int] = [
    "SU": 0, "MO": 1, "TU": 2, "WE": 3, "TH": 4, "FR": 5, "SA": 6
  ]
  private static let maxOccurrences = 400 // Schutz gegen endlose RRULEs

  private struct Stamp {
    let date: Date
    let allDay: Bool
  }

  private struct RRule {
    var freq = ""
    var interval = 1
    var count: Int?
    var until: Date?
    var byDay: [String] = []
  }

  private struct RawEvent {
    var uid: String?
    var summary: String?
    var location: String?
    var organizer: String?
    var status: String?
    var start: Stamp?
    var end: Stamp?
    var rrule: RRule?
    var recurrenceId: Stamp?
    var exdates: [Date] = []
  }

  /* ------------------------------------------------------------- zerlegen */

  private static func unfold(_ text: String) -> String {
    text
      .replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "\n")
      .replacingOccurrences(of: "\n ", with: "")
      .replacingOccurrences(of: "\n\t", with: "")
  }

  private static func unescape(_ value: String) -> String {
    var out = value
    for (from, to) in [("\\N", "\n"), ("\\n", "\n"), ("\\,", ","), ("\\;", ";"), ("\\\\", "\\")] {
      out = out.replacingOccurrences(of: from, with: to)
    }
    return out.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func parseLine(_ line: String) -> (name: String, params: [String: String], value: String)? {
    guard let colon = line.firstIndex(of: ":") else { return nil }

    let rawName = String(line[line.startIndex..<colon])
    let value = String(line[line.index(after: colon)...])
    let parts = rawName.components(separatedBy: ";")
    var params: [String: String] = [:]

    for part in parts.dropFirst() {
      guard let eq = part.firstIndex(of: "=") else { continue }
      let key = String(part[part.startIndex..<eq]).uppercased()
      params[key] = String(part[part.index(after: eq)...])
        .trimmingCharacters(in: CharacterSet(charactersIn: "\""))
    }
    return (parts.first?.uppercased() ?? "", params, value)
  }

  /// ICS-Datum → Date. Meldet zusätzlich, ob es ein reiner Tag ist.
  private static func parseDate(_ value: String, params: [String: String] = [:]) -> Stamp? {
    let v = value.trimmingCharacters(in: .whitespacesAndNewlines)

    func components(_ digits: [Int], utc: Bool) -> Date? {
      var c = DateComponents()
      c.year = digits[0]; c.month = digits[1]; c.day = digits[2]
      c.hour = digits.count > 3 ? digits[3] : 0
      c.minute = digits.count > 4 ? digits[4] : 0
      c.second = digits.count > 5 ? digits[5] : 0
      var calendar = Calendar(identifier: .gregorian)
      calendar.timeZone = utc ? TimeZone(identifier: "UTC")! : .current
      return calendar.date(from: c)
    }

    let digits = v.filter(\.isNumber)

    if v.count == 8, digits.count == 8, let date = components(chunks(digits, [4, 2, 2]), utc: false) {
      return Stamp(date: date, allDay: true)
    }

    guard v.count == 15 || v.count == 16, v.contains("T"), digits.count == 14 else { return nil }
    let isUTC = v.hasSuffix("Z")
    guard let date = components(chunks(digits, [4, 2, 2, 2, 2, 2]), utc: isUTC) else { return nil }
    return Stamp(date: date, allDay: params["VALUE"] == "DATE")
  }

  private static func chunks(_ digits: String, _ widths: [Int]) -> [Int] {
    var rest = Substring(digits)
    var out: [Int] = []
    for width in widths {
      let part = rest.prefix(width)
      out.append(Int(part) ?? 0)
      rest = rest.dropFirst(width)
    }
    return out
  }

  private static func parseRRule(_ value: String) -> RRule {
    var raw: [String: String] = [:]
    for part in value.components(separatedBy: ";") {
      let kv = part.components(separatedBy: "=")
      if kv.count == 2 { raw[kv[0].uppercased()] = kv[1] }
    }

    var rule = RRule()
    rule.freq = (raw["FREQ"] ?? "").uppercased()
    rule.interval = max(1, Int(raw["INTERVAL"] ?? "") ?? 1)
    rule.count = raw["COUNT"].flatMap { Int($0) }
    rule.until = raw["UNTIL"].flatMap { parseDate($0)?.date }
    rule.byDay = (raw["BYDAY"] ?? "")
      .components(separatedBy: ",")
      .map { $0.replacingOccurrences(of: "^[-+]?[0-9]+", with: "", options: .regularExpression) }
      .filter { weekdays[$0] != nil }
    return rule
  }

  private static func dayKey(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return "\(c.year ?? 0)-\(c.month ?? 0)-\(c.day ?? 0)"
  }

  /* ------------------------------------------------------------ serien */

  /// Erzeugt alle Starttermine einer Serie, die in [from, to] fallen.
  private static func expand(start: Date, rule: RRule, from: Date, to: Date) -> [Date] {
    let calendar = Calendar.current
    let limit = (rule.until.map { $0 < to ? $0 : to }) ?? to
    var out: [Date] = []
    var cursor = start
    var emitted = 0

    for _ in 0..<maxOccurrences {
      if cursor > limit { break }
      if let count = rule.count, emitted >= count { break }

      if rule.freq == "WEEKLY", !rule.byDay.isEmpty {
        // Innerhalb der Woche des Cursors alle gewünschten Wochentage ausgeben.
        let weekday = calendar.component(.weekday, from: cursor) - 1
        guard let weekStart = calendar.date(byAdding: .day, value: -weekday, to: cursor) else { break }
        let time = calendar.dateComponents([.hour, .minute, .second], from: start)

        for day in rule.byDay {
          guard let offset = weekdays[day],
                let shifted = calendar.date(byAdding: .day, value: offset, to: weekStart),
                let occurrence = calendar.date(bySettingHour: time.hour ?? 0,
                                               minute: time.minute ?? 0,
                                               second: time.second ?? 0,
                                               of: shifted) else { continue }
          if occurrence < start || occurrence > limit { continue }
          if let count = rule.count, emitted >= count { break }
          emitted += 1
          if occurrence >= from { out.append(occurrence) }
        }
        guard let next = calendar.date(byAdding: .day, value: 7 * rule.interval, to: cursor) else { break }
        cursor = next
        continue
      }

      emitted += 1
      if cursor >= from { out.append(cursor) }

      let step: (Calendar.Component, Int)
      switch rule.freq {
      case "DAILY": step = (.day, rule.interval)
      case "WEEKLY": step = (.day, 7 * rule.interval)
      case "MONTHLY": step = (.month, rule.interval)
      case "YEARLY": step = (.year, rule.interval)
      default: return out // unbekannte FREQ: nur der Ersttermin
      }
      guard let next = calendar.date(byAdding: step.0, value: step.1, to: cursor) else { break }
      cursor = next
    }
    return out
  }

  /* ------------------------------------------------------------- parsen */

  static func parse(_ text: String, from: Date, to: Date) -> [CalendarEvent] {
    var raw: [RawEvent] = []
    var current: RawEvent?

    for line in unfold(text).components(separatedBy: "\n") {
      if line == "BEGIN:VEVENT" { current = RawEvent(); continue }
      if line == "END:VEVENT" {
        if let current { raw.append(current) }
        current = nil
        continue
      }
      guard current != nil, let parsed = parseLine(line) else { continue }

      switch parsed.name {
      case "UID": current?.uid = parsed.value.trimmingCharacters(in: .whitespaces)
      case "SUMMARY": current?.summary = unescape(parsed.value)
      case "LOCATION": current?.location = unescape(parsed.value)
      case "ORGANIZER":
        current?.organizer = unescape(parsed.value)
          .replacingOccurrences(of: "^(?i)mailto:", with: "", options: .regularExpression)
      case "STATUS": current?.status = parsed.value.trimmingCharacters(in: .whitespaces).uppercased()
      case "DTSTART": current?.start = parseDate(parsed.value, params: parsed.params)
      case "DTEND": current?.end = parseDate(parsed.value, params: parsed.params)
      case "RRULE": current?.rrule = parseRRule(parsed.value)
      case "RECURRENCE-ID": current?.recurrenceId = parseDate(parsed.value, params: parsed.params)
      case "EXDATE":
        for part in parsed.value.components(separatedBy: ",") {
          if let stamp = parseDate(part, params: parsed.params) { current?.exdates.append(stamp.date) }
        }
      default: break
      }
    }

    // Einzelne geänderte Serientermine überschreiben die generierte Instanz.
    var overrides: [String: RawEvent] = [:]
    for event in raw {
      if let recurrence = event.recurrenceId, let uid = event.uid {
        overrides["\(uid)|\(dayKey(recurrence.date))"] = event
      }
    }

    var events: [CalendarEvent] = []

    for event in raw {
      guard let start = event.start, event.status != "CANCELLED" else { continue }
      if event.recurrenceId != nil { continue } // wird über die Serie eingesetzt

      let duration = event.end.map { $0.date.timeIntervalSince(start.date) }
        ?? (start.allDay ? 86_400 : 3_600)

      let starts: [Date]
      if let rule = event.rrule {
        starts = expand(start: start.date, rule: rule, from: from, to: to)
      } else {
        starts = (start.date >= from && start.date <= to) ? [start.date] : []
      }

      for occurrence in starts {
        let calendar = Calendar.current
        let hour = calendar.component(.hour, from: occurrence)
        if event.exdates.contains(where: {
          dayKey($0) == dayKey(occurrence) && calendar.component(.hour, from: $0) == hour
        }) { continue }

        if let uid = event.uid, let override = overrides["\(uid)|\(dayKey(occurrence))"] {
          if override.status == "CANCELLED" { continue }
          guard let overrideStart = override.start?.date, overrideStart >= from, overrideStart <= to else { continue }
          events.append(CalendarEvent(
            uid: uid,
            summary: override.summary ?? event.summary ?? "(ohne Titel)",
            location: override.location ?? event.location ?? "",
            organizer: override.organizer ?? event.organizer ?? "",
            allDay: override.start?.allDay ?? false,
            start: overrideStart,
            end: override.end?.date ?? overrideStart.addingTimeInterval(duration)
          ))
          continue
        }

        events.append(CalendarEvent(
          uid: event.uid ?? UUID().uuidString,
          summary: event.summary ?? "(ohne Titel)",
          location: event.location ?? "",
          organizer: event.organizer ?? "",
          allDay: start.allDay,
          start: occurrence,
          end: occurrence.addingTimeInterval(duration)
        ))
      }
    }

    return events.sorted { $0.start < $1.start }
  }
}
