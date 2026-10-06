import AppKit
import SwiftUI

struct MeetingsPanel: View {
  @EnvironmentObject private var state: AppState

  private var events: [CalendarEvent] {
    if case .loaded(let items) = state.meetings { return items }
    return []
  }

  var body: some View {
    Panel(kind: .meetings, count: events.count) {
      PanelBody {
        switch state.meetings {
        case .loading:
          SkeletonRows()
        case .failed(let message):
          ErrorNote(message: message) { Task { await state.loadMeetings() } }
        case .loaded(let items):
          if let notice = state.meetingsNotice {
            Label(notice, systemImage: "exclamationmark.triangle")
              .font(.meta11)
              .foregroundStyle(Palette.muted)
              .fixedSize(horizontal: false, vertical: true)
              .padding(.horizontal, 4)
              .padding(.bottom, 4)
          }
          if items.isEmpty {
            // Fehlt das Konto in macOS, führt der Knopf direkt dorthin –
            // suchen muss man es nicht.
            EmptyNote(
              text: emptyText,
              actionTitle: state.meetingsHint == nil ? nil : "Internetkonten öffnen",
              action: state.meetingsHint == nil ? nil : {
                guard let url = URL(string:
                  "x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension")
                else { return }
                NSWorkspace.shared.open(url)
              }
            )
          } else {
            list(items)
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var emptyText: String {
    if let hint = state.meetingsHint { return hint }
    return state.config.calendar.source == .ics && state.config.calendar.icsUrl.isEmpty
      ? "Kalender noch nicht verbunden – ICS-URL in den Einstellungen hinterlegen."
      : "Keine Termine im gewählten Zeitraum."
  }

  @ViewBuilder
  private func list(_ items: [CalendarEvent]) -> some View {
    let calendar = Calendar.current
    // Tagesüberschrift nur beim ersten Termin des jeweiligen Tages.
    let grouped = Dictionary(grouping: items) { calendar.startOfDay(for: $0.start) }

    ForEach(grouped.keys.sorted(), id: \.self) { day in
      Text(Fmt.dayLabel(day, now: state.now))
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(Palette.muted)
        .padding(.horizontal, 4)
        .padding(.top, 12)
        .padding(.bottom, 2)

      ForEach(grouped[day] ?? []) { event in
        MeetingRow(event: event, now: state.now)
      }
    }
  }
}

private struct MeetingRow: View {
  let event: CalendarEvent
  let now: Date

  @State private var hovering = false

  private var running: Bool { now >= event.start && now < event.end }
  private var past: Bool { event.end < now }

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Text(event.allDay ? "ganztägig" : Fmt.time(event.start))
        .font(.system(size: 11.5, weight: .medium))
        .monospacedDigit()
        .foregroundStyle(running ? Palette.accent : Palette.muted)
        // Eine Zeile erzwingen: „ganztägig“ ist breiter als die Spalte und
        // würde sonst mitten im Wort umbrechen.
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(width: 52, alignment: .leading)
        .padding(.top, 1)

      VStack(alignment: .leading, spacing: 2) {
        Text(event.summary)
          .font(.body13)
          .lineLimit(2)
          .fixedSize(horizontal: false, vertical: true)

        if let sub = subtitle {
          Text(sub)
            .font(.meta11)
            .foregroundStyle(Palette.faint)
            .lineLimit(1)
            .truncationMode(.tail)
        }
      }
      Spacer(minLength: 0)
    }
    .padding(.leading, 12)
    .padding(.trailing, 10)
    .padding(.vertical, 9)
    .background {
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .fill(running ? Palette.accentSoft : Palette.panel2.opacity(hovering ? 0.95 : 0.55))
    }
    .animation(.easeOut(duration: 0.15), value: hovering)
    .onHover { hovering = $0 }
    // Farbbalken als Kapsel mit Abstand, wie die Termineinträge in Apples Kalender.
    .overlay(alignment: .leading) {
      Capsule()
        .fill(running ? Palette.accent : Palette.border)
        .frame(width: 3)
        .padding(.vertical, 7)
        .padding(.leading, 4)
    }
    .overlay(alignment: .topTrailing) {
      if running {
        HStack(spacing: 4) {
          Circle().fill(Palette.accent).frame(width: 5, height: 5)
          Text("jetzt")
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(Palette.accent)
        }
        .padding(.top, 9)
        .padding(.trailing, 10)
      }
    }
    .opacity(past ? 0.42 : 1)
  }

  private var subtitle: String? {
    let parts = [
      event.allDay ? nil : "\(Fmt.time(event.start))–\(Fmt.time(event.end))",
      event.location.isEmpty ? nil : event.location
    ].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: "  ·  ")
  }
}
