import AppKit
import SwiftUI

struct TicketsPanel: View {
  @EnvironmentObject private var state: AppState

  private var issues: [Issue] {
    if case .loaded(let items) = state.tickets { return items }
    return []
  }

  var body: some View {
    Panel(kind: .tickets, count: issues.count) {
      PanelBody {
        switch state.tickets {
        case .loading:
          SkeletonRows()
        case .failed(let message):
          ErrorNote(message: message) { Task { await state.loadTickets() } }
        case .loaded(let items):
          if items.isEmpty {
            EmptyNote(text: state.config.jira.token.isEmpty
              ? "Jira noch nicht verbunden – Token in den Einstellungen hinterlegen."
              : "Keine offenen Tickets. 🎉")
          } else {
            let sorted = state.sorted(items)
            ForEach(Array(sorted.enumerated()), id: \.element.id) { position, issue in
              TicketCard(issue: issue, index: position)
            }
            // Statuswechsel sortieren die Liste um – Karten gleiten an ihren
            // neuen Platz statt zu springen.
            .animation(.spring(response: 0.4, dampingFraction: 0.8),
                       value: sorted.map(\.key))
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/* ------------------------------------------------------------------ karte */

private struct TicketCard: View {
  let issue: Issue
  var index = 0

  @EnvironmentObject private var state: AppState
  @State private var hovering = false
  @State private var menuOpen = false
  @State private var appeared = false

  private var entry: TicketStatus { state.status(for: issue.key) }

  var body: some View {
    // Zwei Spalten, beide oben angeschlagen: links Nummer/Status, Titel und
    // Kommentar dicht untereinander – rechts Dringlichkeit und Aktivität.
    // So wächst die Kopfzeile nie in die Höhe und drückt den Titel weg.
    HStack(alignment: .top, spacing: 10) {
      VStack(alignment: .leading, spacing: 3) {
        head

        Text(issue.summary)
          .font(.system(size: 13, weight: .medium))
          .lineLimit(2)
          .lineSpacing(2)
          .fixedSize(horizontal: false, vertical: true)

        if !entry.note.isEmpty { noteLine }
        if !meta.isEmpty { metaLine }
      }
      .frame(maxWidth: .infinity, alignment: .leading)

      VStack(alignment: .trailing, spacing: 4) {
        if !issue.priority.isEmpty {
          Text(issue.priority)
            .font(.tag10)
            .foregroundStyle(priorityColor.text)
            .padding(.horizontal, 7)
            .frame(height: 17)
            .background(Capsule().fill(priorityColor.background))
        }
        if let updated = issue.updated {
          Text(Fmt.relative(updated))
            .font(.system(size: 11.5, weight: .medium))
            .foregroundStyle(Palette.muted)
            .monospacedDigit()
            .help("Letzte Aktivität in Jira: \(Fmt.shortDate(updated)) \(Fmt.time(updated))")
        }
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background {
      RoundedRectangle(cornerRadius: 12, style: .continuous)
        .fill(hovering ? Color(hex: 0x2A3040) : Palette.panel2)
        .shadow(color: .black.opacity(hovering ? 0.35 : 0.12), radius: hovering ? 10 : 4, y: hovering ? 4 : 1)
    }
    .overlay {
      RoundedRectangle(cornerRadius: 12, style: .continuous)
        .strokeBorder(hovering ? Palette.accent.opacity(0.5) : Palette.border.opacity(0.55),
                      lineWidth: hovering ? 1 : Palette.hairline)
    }
    .scaleEffect(hovering ? 1.006 : 1)
    .animation(.spring(response: 0.3, dampingFraction: 0.75), value: hovering)
    .contentShape(Rectangle())
    .onHover { hovering = $0 }
    .help(issue.status.isEmpty ? "" : "Jira-Status: \(issue.status)")
    .onTapGesture { open() }
    .contextMenu { menu }
    // Gestaffelter Einzug beim Laden: jede Karte gleitet kurz nacheinander herein.
    .opacity(appeared ? 1 : 0)
    .offset(y: appeared ? 0 : 10)
    .onAppear {
      withAnimation(.spring(response: 0.45, dampingFraction: 0.8)
        .delay(Double(min(index, 12)) * 0.035)) { appeared = true }
    }
  }

  /// Nummer und eigener Status – dicht am Titel darunter.
  private var head: some View {
    HStack(spacing: 8) {
      Text(issue.key)
        .font(.system(size: 11.5, weight: .medium, design: .monospaced))
        .foregroundStyle(Palette.accent)

      StatusChip(status: entry.status, def: state.statusDef(entry.status),
                 hasNote: !entry.note.isEmpty) { menuOpen = true }
        .popover(isPresented: $menuOpen, arrowEdge: .bottom) {
          StatusMenu(key: issue.key, close: { menuOpen = false })
            .environmentObject(state)
        }
    }
    .padding(.bottom, 2)
  }


  /// Eigener Kommentar, auf zwei Zeilen begrenzt – in der Farbe der
  /// Antwortvorlage, falls eine gewählt wurde.
  private var noteLine: some View {
    HStack(alignment: .top, spacing: 5) {
      Text("»").foregroundStyle(Palette.accent)
      Text(entry.note)
        .lineLimit(2)
        .fixedSize(horizontal: false, vertical: true)
    }
    .font(.meta11)
    .foregroundStyle(Color(hexString: entry.noteColor) ?? Palette.muted)
  }

  /// Nur die Fälligkeit – Typ und Bearbeiter sind bewusst weg, unter dem
  /// Titel sollen die eigenen Kommentare stehen.
  private var metaLine: some View {
    HStack(spacing: 8) {
      ForEach(meta, id: \.text) { item in
        Text(item.text).foregroundStyle(item.color)
      }
    }
    .font(.meta11)
  }

  @ViewBuilder private var menu: some View {
    let inBrowser = state.config.openTicketsInBrowser
    Button(inBrowser ? "Im Browser öffnen" : "Im Fenster öffnen") { open() }
    Button(inBrowser ? "Im Fenster öffnen" : "Im Browser öffnen") {
      guard let url = issue.url else { return }
      if inBrowser {
        TicketWindow.shared.open(url: url, key: issue.key)
      } else {
        NSWorkspace.shared.open(url)
      }
    }
    Divider()
    Button("\(issue.key) kopieren") {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(issue.key, forType: .string)
    }
    Button("Link kopieren") {
      guard let url = issue.url else { return }
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(url.absoluteString, forType: .string)
    }
  }

  private func open() {
    guard let url = issue.url else { return }
    // Der Browser ist der Standardweg: nur dort funktioniert die Anmeldung
    // mit Sicherheitsschlüssel.
    if state.config.openTicketsInBrowser {
      NSWorkspace.shared.open(url)
    } else {
      TicketWindow.shared.open(url: url, key: issue.key)
    }
  }

  /// Jira-Prioritäten auf drei Farbstufen abbilden.
  private var priorityColor: (text: Color, background: Color) {
    let p = issue.priority
    func matches(_ pattern: String) -> Bool {
      p.range(of: "^(\(pattern))$", options: [.regularExpression, .caseInsensitive]) != nil
    }
    if matches("highest|blocker|critical|high") {
      return (Palette.red, Color(hex: 0xE2685F, alpha: 0.16))
    }
    if matches("medium|normal") {
      return (Palette.amber, Color(hex: 0xE0A44A, alpha: 0.16))
    }
    if matches("low|lowest|minor|trivial") {
      return (Color(hex: 0x8FB0FF), Palette.accentSoft)
    }
    return (Palette.faint, Palette.tag)
  }

  private var meta: [(text: String, color: Color)] {
    guard let due = issue.due else { return [] }
    let overdue = due < Calendar.current.startOfDay(for: Date())
    return [("fällig \(Fmt.shortDate(due))", overdue ? Palette.red : Palette.amber)]
  }
}

/* ------------------------------------------------------------ statuschip */

/// Eigener Status statt des Jira-Status; ohne Auswahl steht dort ein Plus.
/// Farbe und Text kommen aus den Einstellungen. Ein Status, der dort entfernt
/// wurde, erscheint als „?“ – der Eintrag des Tickets bleibt erhalten.
private struct StatusChip: View {
  let status: String?
  let def: StatusDef?
  let hasNote: Bool
  let action: () -> Void

  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      Group {
        if let def {
          // Symbol für die beiden Standard-Stati: auf einen Blick erkennbar,
          // ohne den Text zu lesen.
          HStack(spacing: 3.5) {
            if let symbol {
              Image(systemName: symbol)
                .font(.system(size: 8.5, weight: .bold))
            }
            Text(def.label)
              .font(.system(size: 11, weight: .medium))
          }
          .padding(.horizontal, 8)
          .frame(height: 19)
        } else if status != nil {
          Text("?")
            .font(.system(size: 11, weight: .semibold))
            .frame(width: 19, height: 19)
        } else {
          Image(systemName: hasNote ? "text.bubble" : "plus")
            .font(.system(size: 9, weight: .bold))
            .frame(width: 19, height: 19)
        }
      }
      .foregroundStyle(color)
      .background(Capsule().fill(def == nil ? Palette.tag : color.opacity(0.16)))
      .brightness(hovering ? 0.12 : 0)
      .contentShape(Capsule())
    }
    .buttonStyle(TapStyle(scale: 0.9))
    .onHover { hovering = $0 }
    .help(help)
  }

  private var symbol: String? {
    switch def?.id {
    case "todo": return "exclamationmark"
    case "waiting": return "hourglass"
    default: return nil
    }
  }

  private var color: Color {
    guard let def else { return status == nil ? Palette.faint : Palette.muted }
    return Color(hexString: def.color) ?? Palette.muted
  }

  private var help: String {
    if let def { return def.menuLabel }
    if status != nil { return "Status wurde in den Einstellungen entfernt – neu wählen" }
    return "Eigenen Status oder Kommentar setzen"
  }
}

/* --------------------------------------------------------------- menü */

/// Kleines Menü am Statuschip: Status setzen, Kommentar schreiben und darunter
/// die Antwortvorlagen.
private struct StatusMenu: View {
  let key: String
  let close: () -> Void

  @EnvironmentObject private var state: AppState
  @State private var note = ""
  @FocusState private var noteFocused: Bool

  private var templates: [NoteTemplate] {
    state.config.noteTemplates.filter { !$0.text.isEmpty }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      ForEach(state.config.ownStatuses) { status in
        MenuRow(dot: Color(hexString: status.color) ?? Palette.muted, label: status.menuLabel) {
          state.setStatus(status.id, for: key)
          close()
        }
      }
      if state.status(for: key).status != nil {
        MenuRow(dot: Palette.faint, label: "Status entfernen") {
          state.setStatus(nil, for: key)
          close()
        }
      }

      Rectangle()
        .fill(Palette.border)
        .frame(height: 1)
        .padding(.vertical, 4)
        .padding(.horizontal, 2)

      ZStack(alignment: .topLeading) {
        if note.isEmpty {
          Text("Kommentar …")
            .font(.system(size: 12))
            .foregroundStyle(Palette.faint)
            .padding(.horizontal, 8)
            .padding(.vertical, 7)
            .allowsHitTesting(false)
        }
        TextEditor(text: $note)
          .font(.system(size: 12))
          .scrollContentBackground(.hidden)
          .focused($noteFocused)
          .frame(height: 44)
          .padding(.horizontal, 4)
          .padding(.vertical, 3)
      }
      .background(RoundedRectangle(cornerRadius: 6).fill(Palette.panel))
      .overlay(
        RoundedRectangle(cornerRadius: 6)
          .strokeBorder(noteFocused ? Color(hex: 0x33405C) : Palette.border, lineWidth: 1)
      )
      // Beim Tippen gebündelt speichern, beim Schliessen sofort – so geht auch
      // bei schnellem Zuklicken kein Kommentar verloren.
      .onChange(of: note) { _, value in state.setNote(value, for: key) }

      // Vordefinierte Antworten: Klick ersetzt den Kommentar, übernimmt die
      // Farbe der Vorlage und schliesst das Menü.
      if !templates.isEmpty {
        FlowLayout(spacing: 4) {
          ForEach(templates) { template in
            TemplateChip(template: template) {
              state.applyTemplate(template, for: key)
              close()
            }
          }
        }
        .padding(.top, 6)
      }
    }
    .frame(width: 240)
    .padding(6)
    .background(Palette.panel2)
    .onAppear {
      note = state.status(for: key).note
      noteFocused = true
    }
    .onDisappear { state.flushNote() }
  }
}

/// Vorlage als kleine Kapsel mit Farbpunkt.
private struct TemplateChip: View {
  let template: NoteTemplate
  let action: () -> Void

  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      HStack(spacing: 5) {
        Circle()
          .fill(Color(hexString: template.color) ?? Palette.muted)
          .frame(width: 6, height: 6)
        Text(template.text)
          .font(.system(size: 11))
          .lineLimit(1)
          .truncationMode(.tail)
      }
      .foregroundStyle(hovering ? Palette.text : Palette.muted)
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .background(Capsule().fill(hovering ? Color(hex: 0x262B35) : Palette.panel))
      .overlay(Capsule().strokeBorder(hovering ? Palette.muted : Palette.border, lineWidth: 1))
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    .help(template.text)
  }
}

/// Reiht Elemente nebeneinander und bricht in die nächste Zeile um, wenn der
/// Platz nicht reicht – für die Vorlagen-Kapseln.
private struct FlowLayout: Layout {
  var spacing: CGFloat = 4

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
    let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0))
    let width = rows.map(\.width).max() ?? 0
    return CGSize(width: proposal.width ?? width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in arrange(width: bounds.width, subviews: subviews) {
      var x = bounds.minX
      for index in row.indices {
        let size = subviews[index].sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: size.width, height: size.height))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Row {
    var indices: [Int] = []
    var width: CGFloat = 0
    var height: CGFloat = 0
  }

  private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
    var rows: [Row] = []
    var current = Row()
    for index in subviews.indices {
      // Eine einzelne, zu lange Vorlage wird auf die Zeilenbreite gekürzt.
      let size = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil))
      let needed = current.indices.isEmpty ? size.width : current.width + spacing + size.width
      if needed > width && !current.indices.isEmpty {
        rows.append(current)
        current = Row()
      }
      current.width = current.indices.isEmpty ? size.width : current.width + spacing + size.width
      current.height = max(current.height, size.height)
      current.indices.append(index)
    }
    if !current.indices.isEmpty { rows.append(current) }
    return rows
  }
}

private struct MenuRow: View {
  let dot: Color
  let label: String
  let action: () -> Void

  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      HStack(spacing: 9) {
        Circle().fill(dot).frame(width: 8, height: 8)
        Text(label).font(.system(size: 12))
        Spacer(minLength: 0)
      }
      .padding(.horizontal, 8)
      .padding(.vertical, 7)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(RoundedRectangle(cornerRadius: 6).fill(hovering ? Color(hex: 0x262B35) : .clear))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
  }
}
