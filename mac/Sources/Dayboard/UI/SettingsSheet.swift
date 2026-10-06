import SwiftUI

struct SettingsSheet: View {
  @EnvironmentObject private var state: AppState
  @Environment(\.dismiss) private var dismiss

  @State private var draft = Config()
  @State private var autostart = false
  @State private var calendars: [CalendarChoice] = []
  @State private var saved = false
  /// Status, der nach Rückfrage entfernt werden soll (noch von Tickets benutzt).
  @State private var pendingDelete: StatusDef?

  private static let weekdays = ["Montag", "Dienstag", "Mittwoch", "Donnerstag",
                                 "Freitag", "Samstag", "Sonntag"]

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Text("Einstellungen").font(.system(size: 14, weight: .semibold))
        Spacer()
        IconButton(systemName: "xmark", help: "Schliessen") { dismiss() }
      }
      .padding(.horizontal, 14)
      .padding(.top, 14)
      .padding(.bottom, 10)
      .overlay(alignment: .bottom) { Rectangle().fill(Palette.borderSoft).frame(height: 1) }

      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          section("Ticket-Status")
          statusEditor

          section("Antwortvorlagen")
          templateEditor

          section("Jira")

          field("Basis-URL") {
            TextField("https://jira.example.com", text: $draft.jira.baseUrl)
          }
          field("Personal Access Token") {
            SecureField("Jira → Profil → Personal Access Tokens", text: $draft.jira.token)
          }
          picker("Quelle") {
            Picker("", selection: $draft.jira.mode) {
              Text("Service-Desk-Queue").tag(JiraMode.queue)
              Text("Eigene JQL-Abfrage").tag(JiraMode.jql)
            }
            .labelsHidden()
          }

          if draft.jira.mode == .queue {
            HStack(alignment: .bottom, spacing: 10) {
              field("Projekt") { TextField("SUP", text: $draft.jira.projectKey) }
              field("Queue-ID") { TextField("222", text: $draft.jira.queueId) }
            }
          } else {
            field("JQL") { TextField("", text: $draft.jira.jql) }
          }

          section("Kalender")

          picker("Quelle") {
            Picker("", selection: $draft.calendar.source) {
              Text("Outlook (direkt aus der Outlook-App)").tag(CalendarSource.outlook)
              Text("Systemkalender (Exchange-Konto in macOS)").tag(CalendarSource.system)
              Text("Veröffentlichter ICS-Feed").tag(CalendarSource.ics)
            }
            .labelsHidden()
          }

          switch draft.calendar.source {
          case .system:
            calendarPicker
          case .outlook:
            hint("Liest die Termine, die Outlook für sein Kalender-Widget bereitlegt – "
              + "ohne Konto oder Token. Outlook muss installiert sein und ab und zu laufen; "
              + "es liefert rund fünf Tage ab heute. Beim ersten Mal fragt macOS nach "
              + "„Daten anderer Apps“ – mit „Erlauben“ bestätigen.")
          case .ics:
            field("ICS-URL (Outlook → Kalender freigeben → ICS-Link)") {
              TextField("https://outlook.office365.com/owa/calendar/…/calendar.ics",
                        text: $draft.calendar.icsUrl)
            }
          }

          picker("Zeitraum") {
            Picker("", selection: $draft.calendar.rangeMode) {
              Text("Feste Wochentage").tag(MeetingRangeMode.week)
              Text("Ab heute").tag(MeetingRangeMode.days)
            }
            .labelsHidden()
          }

          if draft.calendar.rangeMode == .week {
            HStack(alignment: .bottom, spacing: 10) {
              picker("Von") { weekdayPicker($draft.calendar.weekFrom) }
              picker("Bis") { weekdayPicker($draft.calendar.weekTo) }
            }
          } else {
            field("Anzahl Tage (heute mitgezählt)") {
              TextField("", value: $draft.calendar.daysAhead, format: .number)
            }
          }
          hint(rangeHint)

          field("Auto-Refresh (Minuten)") {
            TextField("", value: $draft.refreshMinutes, format: .number)
          }

          section("System")

          Toggle(isOn: $autostart) {
            Text("Bei der Anmeldung starten")
              .font(.system(size: 12))
              .foregroundStyle(Palette.text)
          }
          .toggleStyle(.checkbox)
          .padding(.top, 10)

          Toggle(isOn: $draft.openTicketsInBrowser) {
            Text("Tickets im Standardbrowser öffnen")
              .font(.system(size: 12))
              .foregroundStyle(Palette.text)
          }
          .toggleStyle(.checkbox)
          .padding(.top, 8)

          Text("Nötig für die Anmeldung mit Sicherheitsschlüssel (FIDO/YubiKey): das "
            + "eingebaute Fenster unterstützt keine Schlüssel, Safari und Chrome schon. "
            + "Ausgeschaltet öffnen Tickets wieder im App-Fenster.")
            .font(.meta11)
            .foregroundStyle(Palette.faint)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, 4)

          Text("Token und Einstellungen liegen lokal in \(Store.directory.path) "
            + "und werden nirgends sonst hin gesendet.")
            .font(.meta11)
            .foregroundStyle(Palette.faint)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, 16)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 16)
      }

      HStack(spacing: 8) {
        if saved {
          Text("Gespeichert").font(.meta11).foregroundStyle(Palette.green)
        }
        Spacer()
        Button("Abbrechen") { dismiss() }
          .buttonStyle(GhostButton())
        Button("Speichern") { save() }
          .buttonStyle(PrimaryButton())
          .keyboardShortcut(.defaultAction)
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .overlay(alignment: .top) { Rectangle().fill(Palette.borderSoft).frame(height: 1) }
    }
    .frame(width: 540, height: 744)
    .background(Palette.panel)
    .foregroundStyle(Palette.text)
    .textFieldStyle(.plain)
    .onAppear {
      draft = state.config
      // Der registrierte Anmeldeeintrag ist die Wahrheit, nicht die Config.
      autostart = LoginItem.isEnabled
      Task { calendars = await CalendarService.shared.availableCalendars() }
    }
    .alert("Status entfernen?",
           isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
           presenting: pendingDelete) { def in
      Button("Entfernen", role: .destructive) { removeStatus(def) }
      Button("Abbrechen", role: .cancel) {}
    } message: { def in
      Text("\(usage(of: def)) Ticket(s) haben den Status „\(def.label)“. Sie behalten ihren "
        + "Kommentar und zeigen „?“, bis du einen anderen Status wählst.")
    }
  }

  /* ----------------------------------------------------------- ticket-status */

  /// Eigene Stati: Farbe, Kürzel auf der Karte, Text im Menü, Sortierung.
  /// Die Reihenfolge gilt für Menü und Sortierung.
  private var statusEditor: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach($draft.ownStatuses) { $status in
        HStack(spacing: 6) {
          colorWell($status.color)
          boxed { TextField("Kürzel", text: $status.label) }
            .frame(width: 96)
          boxed { TextField("Beschreibung im Menü", text: $status.menu) }
          Toggle(isOn: $status.sortLast) {
            Text("hinten").font(.meta11).foregroundStyle(Palette.muted)
          }
          .toggleStyle(.checkbox)
          .help("Nach den Tickets ohne Status einsortieren")
          rowButtons(id: status.id, in: \.ownStatuses) { requestRemove(status) }
        }
      }

      addButton("Status hinzufügen") {
        draft.ownStatuses.append(StatusDef())
      }
      hint("Reihenfolge = Reihenfolge im Menü und beim Sortieren. „hinten“ sortiert Tickets mit "
        + "diesem Status nach denen ohne Status ein.")
    }
    .padding(.top, 8)
  }

  /// Antwortvorlagen: erscheinen im Status-Menü unter dem Kommentarfeld.
  private var templateEditor: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach($draft.noteTemplates) { $template in
        HStack(spacing: 6) {
          colorWell($template.color)
          boxed { TextField("Antworttext", text: $template.text) }
          rowButtons(id: template.id, in: \.noteTemplates) {
            draft.noteTemplates.removeAll { $0.id == template.id }
          }
        }
      }

      addButton("Vorlage hinzufügen") {
        draft.noteTemplates.append(NoteTemplate())
      }
      hint("Ein Klick auf eine Vorlage setzt den Text als Kommentar und färbt ihn in der gewählten Farbe.")
    }
    .padding(.top, 8)
  }

  private func usage(of def: StatusDef) -> Int {
    state.ticketStatus.values.filter { $0.status == def.id }.count
  }

  /// Wird der Status noch benutzt, erst nachfragen. Die Einträge der Tickets
  /// bleiben in jedem Fall unangetastet.
  private func requestRemove(_ def: StatusDef) {
    if usage(of: def) > 0 { pendingDelete = def } else { removeStatus(def) }
  }

  private func removeStatus(_ def: StatusDef) {
    draft.ownStatuses.removeAll { $0.id == def.id }
  }

  /* -------------------------------------------------------- listen-bausteine */

  private func colorWell(_ hex: Binding<String>) -> some View {
    ColorPicker("", selection: Binding(
      get: { Color(hexString: hex.wrappedValue) ?? Palette.muted },
      set: { hex.wrappedValue = $0.hexString }
    ), supportsOpacity: false)
    .labelsHidden()
    .frame(width: 34)
  }

  private func boxed<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
    content()
      .font(.system(size: 12))
      .padding(.horizontal, 8)
      .padding(.vertical, 5)
      .background(RoundedRectangle(cornerRadius: 6).fill(Palette.panel2))
      .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Palette.border, lineWidth: 1))
  }

  /// ↑ ↓ × für eine Zeile einer Liste in `draft`.
  private func rowButtons<Item: Identifiable>(id: Item.ID, in list: WritableKeyPath<Config, [Item]>,
                                              remove: @escaping () -> Void) -> some View {
    let items = draft[keyPath: list]
    let index = items.firstIndex { $0.id == id } ?? 0
    return HStack(spacing: 2) {
      smallButton("chevron.up", help: "Nach oben", disabled: index == 0) {
        move(id, in: list, by: -1)
      }
      smallButton("chevron.down", help: "Nach unten", disabled: index >= items.count - 1) {
        move(id, in: list, by: 1)
      }
      smallButton("xmark", help: "Entfernen", disabled: false, action: remove)
    }
  }

  private func move<Item: Identifiable>(_ id: Item.ID, in list: WritableKeyPath<Config, [Item]>, by delta: Int) {
    guard let index = draft[keyPath: list].firstIndex(where: { $0.id == id }) else { return }
    let target = index + delta
    guard draft[keyPath: list].indices.contains(target) else { return }
    draft[keyPath: list].swapAt(index, target)
  }

  private func smallButton(_ symbol: String, help: String, disabled: Bool,
                           action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: symbol)
        .font(.system(size: 9, weight: .semibold))
        .foregroundStyle(Palette.muted)
        .frame(width: 22, height: 22)
        .background(RoundedRectangle(cornerRadius: 5).strokeBorder(Palette.border, lineWidth: 1))
        .contentShape(Rectangle())
    }
    .buttonStyle(TapStyle(scale: 0.9))
    .disabled(disabled)
    .opacity(disabled ? 0.3 : 1)
    .help(help)
  }

  private func addButton(_ title: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Label(title, systemImage: "plus")
        .font(.system(size: 11.5, weight: .medium))
        .foregroundStyle(Palette.accent)
    }
    .buttonStyle(TapStyle())
    .padding(.top, 2)
  }

  private func hint(_ text: String) -> some View {
    Text(text)
      .font(.meta11)
      .foregroundStyle(Palette.faint)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.top, 4)
  }

  /* --------------------------------------------------------------- zeitraum */

  private func weekdayPicker(_ selection: Binding<Int>) -> some View {
    Picker("", selection: selection) {
      ForEach(1...7, id: \.self) { day in
        Text(Self.weekdays[day - 1]).tag(day)
      }
    }
    .labelsHidden()
  }

  private var rangeHint: String {
    let calendar = draft.calendar
    if calendar.rangeMode == .days { return "Zeigt heute und die folgenden Tage." }
    let from = min(max(calendar.weekFrom, 1), 7)
    let to = min(max(calendar.weekTo, 1), 7)
    if from == to % 7 + 1 { return "Zeigt immer eine ganze Woche ab \(Self.weekdays[from - 1])." }
    return "Bis \(Self.weekdays[to - 1]) die laufende Woche, ab \(Self.weekdays[to % 7]) bereits die kommende."
  }

  /* -------------------------------------------------------------- kalender */

  @ViewBuilder
  private var calendarPicker: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Kalender (keine Auswahl = alle)")
        .font(.meta11)
        .foregroundStyle(Palette.muted)

      if calendars.isEmpty {
        Text("Noch kein Kalenderzugriff erteilt. Beim ersten Laden fragt macOS danach; "
          + "erlauben lässt sich das in den Systemeinstellungen unter „Datenschutz & Sicherheit → Kalender“.")
          .font(.meta11)
          .foregroundStyle(Palette.faint)
          .fixedSize(horizontal: false, vertical: true)
      } else {
        ScrollView {
          VStack(alignment: .leading, spacing: 4) {
            ForEach(calendars) { calendar in
              Toggle(isOn: binding(for: calendar)) {
                HStack(spacing: 7) {
                  Circle().fill(calendar.color).frame(width: 8, height: 8)
                  Text(calendar.title).font(.system(size: 12))
                  if !calendar.account.isEmpty {
                    Text(calendar.account).font(.tag10).foregroundStyle(Palette.faint)
                  }
                }
              }
              .toggleStyle(.checkbox)
            }
          }
          .padding(8)
        }
        .frame(height: 104)
        .background(RoundedRectangle(cornerRadius: 7).fill(Palette.panel2))
        .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Palette.border, lineWidth: 1))
      }
    }
    .padding(.top, 10)
  }

  private func binding(for calendar: CalendarChoice) -> Binding<Bool> {
    Binding(
      get: { draft.calendar.calendarIds.contains(calendar.id) },
      set: { selected in
        if selected {
          if !draft.calendar.calendarIds.contains(calendar.id) {
            draft.calendar.calendarIds.append(calendar.id)
          }
        } else {
          draft.calendar.calendarIds.removeAll { $0 == calendar.id }
        }
      }
    )
  }

  /* --------------------------------------------------------------- bausteine */

  private func section(_ title: String) -> some View {
    Text(title.uppercased())
      .font(.system(size: 10, weight: .semibold))
      .tracking(0.9)
      .foregroundStyle(Palette.muted)
      .padding(.top, 18)
      .padding(.bottom, 4)
  }

  /// Wie `field(_:)`, aber ohne eigenen Kasten – Picker bringen ihren mit.
  private func picker<Content: View>(_ label: String,
                                     @ViewBuilder content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label)
        .font(.meta11)
        .foregroundStyle(Palette.muted)
      content()
        .font(.body13)
    }
    .padding(.top, 10)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func field<Content: View>(_ label: String,
                                    @ViewBuilder content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label)
        .font(.meta11)
        .foregroundStyle(Palette.muted)
        .fixedSize(horizontal: false, vertical: true)
      content()
        .font(.body13)
        .padding(.horizontal, 9)
        .padding(.vertical, 7)
        .background(RoundedRectangle(cornerRadius: 7).fill(Palette.panel2))
        .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Palette.border, lineWidth: 1))
    }
    .padding(.top, 10)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func save() {
    var next = draft
    next.jira.baseUrl = next.jira.baseUrl.trimmingCharacters(in: .whitespaces)
    next.jira.token = next.jira.token.trimmingCharacters(in: .whitespaces)
    next.jira.projectKey = next.jira.projectKey.trimmingCharacters(in: .whitespaces)
    next.jira.queueId = next.jira.queueId.trimmingCharacters(in: .whitespaces)
    next.jira.jql = next.jira.jql.trimmingCharacters(in: .whitespaces)
    next.calendar.icsUrl = next.calendar.icsUrl.trimmingCharacters(in: .whitespaces)
    next.calendar.daysAhead = min(max(next.calendar.daysAhead, 1), 30)
    next.calendar.weekFrom = min(max(next.calendar.weekFrom, 1), 7)
    next.calendar.weekTo = min(max(next.calendar.weekTo, 1), 7)
    // IDs bleiben, wie sie sind – daran hängen die Einträge der Tickets.
    next.ownStatuses = next.ownStatuses.map { status in
      var s = status
      s.label = s.label.trimmingCharacters(in: .whitespaces)
      s.menu = s.menu.trimmingCharacters(in: .whitespaces)
      if s.label.isEmpty { s.label = s.menu.isEmpty ? "Status" : s.menu }
      if Color(hexString: s.color) == nil { s.color = "#878D99" }
      return s
    }
    next.noteTemplates = next.noteTemplates.compactMap { template in
      var t = template
      t.text = t.text.trimmingCharacters(in: .whitespacesAndNewlines)
      if Color(hexString: t.color) == nil { t.color = "#878D99" }
      return t.text.isEmpty ? nil : t
    }
    next.refreshMinutes = min(max(next.refreshMinutes, 1), 120)
    next.autostart = autostart

    saved = true
    Task {
      await state.save(next)
      try? await Task.sleep(nanoseconds: 400_000_000)
      dismiss()
    }
  }
}

/* -------------------------------------------------------------- knöpfe */

struct PrimaryButton: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 12, weight: .semibold))
      .foregroundStyle(Color(hex: 0x0B1020))
      .padding(.horizontal, 14)
      .padding(.vertical, 7)
      .background(RoundedRectangle(cornerRadius: 7).fill(Palette.accent))
      .brightness(configuration.isPressed ? -0.08 : 0)
  }
}

struct GhostButton: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 12))
      .foregroundStyle(Palette.muted)
      .padding(.horizontal, 14)
      .padding(.vertical, 7)
      .background(RoundedRectangle(cornerRadius: 7).strokeBorder(Palette.border, lineWidth: 1))
      .brightness(configuration.isPressed ? 0.1 : 0)
  }
}
