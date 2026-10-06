import AppKit
import SwiftUI

extension Color {
  init(hex: UInt32, alpha: Double = 1) {
    self.init(
      .sRGB,
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255,
      opacity: alpha
    )
  }

  /// Farbe aus `#rrggbb` (Format der Stati und Vorlagen in der config.json).
  init?(hexString: String?, alpha: Double = 1) {
    guard let raw = hexString?.trimmingCharacters(in: .whitespaces),
          raw.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil,
          let value = UInt32(raw.dropFirst(), radix: 16) else { return nil }
    self.init(hex: value, alpha: alpha)
  }

  /// `#rrggbb` für die Config – für den Farbwähler in den Einstellungen.
  var hexString: String {
    guard let rgb = NSColor(self).usingColorSpace(.sRGB) else { return "#878D99" }
    // P3-Farben aus dem Farbwähler liegen in sRGB teils ausserhalb 0…1.
    let channel = { (value: CGFloat) in Int((min(max(value, 0), 1) * 255).rounded()) }
    let r = channel(rgb.redComponent)
    let g = channel(rgb.greenComponent)
    let b = channel(rgb.blueComponent)
    return String(format: "#%02X%02X%02X", r, g, b)
  }
}

/// Farben und Masse aus der Windows-Version, damit das Board gleich aussieht.
enum Palette {
  static let bg = Color(hex: 0x0E0F13)
  static let panel = Color(hex: 0x1B1F28)
  static let panel2 = Color(hex: 0x262B37)
  static let border = Color(hex: 0x2C313D)
  static let borderSoft = Color(hex: 0x1D2027)
  static let borderHover = Color(hex: 0x2D323C)
  static let text = Color(hex: 0xE6E8EC)
  static let muted = Color(hex: 0x878D99)
  static let faint = Color(hex: 0x5C626D)
  static let accent = Color(hex: 0x5B8CFF)
  static let accentSoft = Color(hex: 0x5B8CFF, alpha: 0.14)
  static let green = Color(hex: 0x45C08A)
  static let amber = Color(hex: 0xE0A44A)
  static let red = Color(hex: 0xE2685F)
  static let tag = Color(hex: 0x22262E)
  static let radius: CGFloat = 14
  /// Haarlinie: auf Retina eine echte Gerätelinie, nicht zwei Pixel.
  static let hairline: CGFloat = 0.5
}

extension Font {
  static let body13 = Font.system(size: 13)
  static let meta11 = Font.system(size: 11)
  static let tag10 = Font.system(size: 10)
  static let mono11 = Font.system(size: 11, design: .monospaced)
}

/// Knopfstil für alle eigenen Flächen.
///
/// Wichtig ist `contentShape`: SwiftUI trifft nur, was tatsächlich gezeichnet
/// ist. Ein Rahmen reagiert deshalb nur auf seinem Strich, ein Symbol nur auf
/// seinen Glyphen und eine Fläche mit `fill(.clear)` überhaupt nicht – genau
/// daran waren die Todo-Knöpfe praktisch nicht zu treffen.
struct TapStyle: ButtonStyle {
  var scale: CGFloat = 0.94

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .contentShape(Rectangle())
      .scaleEffect(configuration.isPressed ? scale : 1)
      .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
  }
}

/// Milchglas-Untergrund des Fensters – gibt dem Board die Tiefe, die
/// macOS-Fenster üblicherweise haben.
struct WindowBackdrop: NSViewRepresentable {
  func makeNSView(context: Context) -> NSVisualEffectView {
    let view = NSVisualEffectView()
    view.material = .hudWindow
    view.blendingMode = .behindWindow
    view.state = .followsWindowActiveState
    return view
  }

  func updateNSView(_ view: NSVisualEffectView, context: Context) {}
}

/// Rahmen eines Panels: Kopfzeile mit Titel, Anzahl und Schliessen-Knopf,
/// darunter der Inhalt. Verhält sich wie ein kleines Fenster: Doppelklick auf
/// die Kopfzeile füllt das ganze Fenster, Ziehen an der Kopfzeile verschiebt
/// das Panel, der Inhalt lässt sich einzeln zoomen.
struct Panel<Content: View, Accessory: View>: View {
  let kind: PanelKind
  var count: Int?
  @ViewBuilder var accessory: () -> Accessory
  @ViewBuilder var content: () -> Content

  @EnvironmentObject private var state: AppState
  @State private var dropTargeted = false

  private var zoom: CGFloat { CGFloat(state.layout.zoom(for: kind)) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header

      ZoomBox(zoom: zoom) {
        VStack(alignment: .leading, spacing: 0) {
          accessory()

          // Haarlinie unter dem Kopf, wie sie macOS-Fenster zwischen Bereichen ziehen.
          Rectangle()
            .fill(Palette.borderSoft)
            .frame(height: Palette.hairline)

          content()
        }
      }
    }
    .background {
      RoundedRectangle(cornerRadius: Palette.radius, style: .continuous)
        .fill(Palette.panel.opacity(0.94))
        .shadow(color: .black.opacity(0.4), radius: 16, y: 5)
    }
    .overlay {
      RoundedRectangle(cornerRadius: Palette.radius, style: .continuous)
        .strokeBorder(dropTargeted ? Palette.accent : Palette.border,
                      lineWidth: dropTargeted ? 1.5 : Palette.hairline)
    }
    .onHover { inside in
      if inside { state.hoveredPanel = kind } else if state.hoveredPanel == kind { state.hoveredPanel = nil }
    }
    // Ziel für ein anderes, an seiner Kopfzeile gezogenes Panel.
    .dropDestination(for: String.self) { items, _ in
      guard let name = items.first, let source = PanelKind(rawValue: name), source != kind else { return false }
      state.movePanel(source, to: kind)
      return true
    } isTargeted: { targeted in
      dropTargeted = targeted
    }
  }

  /// Titel wie in aktuellen Apple-Apps: gross, gemischte Schreibweise, die
  /// Anzahl als ruhige Plakette daneben, rechts der Schliessen-Knopf.
  private var header: some View {
    HStack(spacing: 7) {
      Text(kind.title)
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(Palette.text)
      if let count, count > 0 {
        Text("\(count)")
          .font(.system(size: 11, weight: .medium))
          .monospacedDigit()
          .foregroundStyle(Palette.muted)
          .padding(.horizontal, 6)
          .padding(.vertical, 1.5)
          .background(Capsule().fill(Palette.panel2))
          .contentTransition(.numericText())
          .animation(.snappy(duration: 0.3), value: count)
      }
      Spacer(minLength: 0)
      PanelCloseButton(enabled: state.canClosePanel) { state.closePanel(kind) }
    }
    .padding(.leading, 16)
    .padding(.trailing, 10)
    .padding(.top, 12)
    .padding(.bottom, 10)
    .contentShape(Rectangle())
    .onTapGesture(count: 2) { state.toggleExpanded(kind) }
    .draggable(kind.rawValue) {
      Text(kind.title)
        .font(.system(size: 13, weight: .semibold))
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(Capsule().fill(Palette.panel2))
    }
    .help("Doppelklick: ganzes Fenster / zurück · Ziehen: verschieben")
  }
}

extension Panel where Accessory == EmptyView {
  init(kind: PanelKind, count: Int? = nil, @ViewBuilder content: @escaping () -> Content) {
    self.init(kind: kind, count: count, accessory: { EmptyView() }, content: content)
  }
}

/// × in der Panel-Kopfzeile – wird beim Darüberfahren rot wie bei Windows.
private struct PanelCloseButton: View {
  let enabled: Bool
  let action: () -> Void

  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      Image(systemName: "xmark")
        .font(.system(size: 9.5, weight: .semibold))
        .foregroundStyle(hovering && enabled ? Color.white : Palette.faint)
        .frame(width: 22, height: 22)
        .background {
          RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(hovering && enabled ? Color(hex: 0xC42B1C) : .clear)
        }
        .contentShape(Rectangle())
    }
    .buttonStyle(TapStyle(scale: 0.9))
    .disabled(!enabled)
    .opacity(enabled ? 1 : 0.35)
    .onHover { hovering = $0 }
    .help(enabled ? "Schliessen (über „Ansicht“ wieder öffnen)" : "Das letzte Panel bleibt offen")
  }
}

/// Zoomt den Inhalt: schlägt dem Inhalt eine um den Faktor kleinere Fläche
/// vor und skaliert ihn danach hoch – so bricht der Text in der neuen Grösse
/// sauber um und füllt das Panel. Als Layout statt Fallunterscheidung, damit
/// der Inhalt beim Zoomen seine Identität (Fokus, Scrollposition) behält.
struct ZoomBox<Content: View>: View {
  let zoom: CGFloat
  @ViewBuilder var content: () -> Content

  var body: some View {
    ZoomLayout(zoom: zoom) {
      content().scaleEffect(zoom, anchor: .topLeading)
    }
  }
}

private struct ZoomLayout: Layout {
  var zoom: CGFloat

  private func inner(_ proposal: ProposedViewSize) -> ProposedViewSize {
    ProposedViewSize(width: proposal.width.map { $0 / zoom }, height: proposal.height.map { $0 / zoom })
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let child = subviews.first else { return .zero }
    let size = child.sizeThatFits(inner(proposal))
    return CGSize(width: size.width * zoom, height: size.height * zoom)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, anchor: .topLeading,
                          proposal: ProposedViewSize(width: bounds.width / zoom, height: bounds.height / zoom))
  }
}

/// Inhaltsbereich eines Panels: scrollt, ohne den Rahmen zu sprengen.
struct PanelBody<Content: View>: View {
  @ViewBuilder var content: () -> Content

  var body: some View {
    ScrollView(.vertical) {
      VStack(alignment: .leading, spacing: 6) {
        content()
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 10)
      .padding(.top, 10)
      .padding(.bottom, 12)
    }
    .frame(maxHeight: .infinity)
    .scrollBounceBehavior(.basedOnSize)
  }
}

/// Ladeplatzhalter, wie die Skeleton-Kacheln im Original.
struct SkeletonRows: View {
  @State private var shift = false

  var body: some View {
    VStack(spacing: 4) {
      ForEach(0..<3, id: \.self) { _ in
        RoundedRectangle(cornerRadius: 8)
          .fill(
            LinearGradient(
              colors: [Color(hex: 0x16191F), Color(hex: 0x1D2027), Color(hex: 0x16191F)],
              startPoint: shift ? .trailing : .leading,
              endPoint: shift ? .init(x: 2, y: 0.5) : .init(x: -1, y: 0.5)
            )
          )
          .frame(height: 46)
      }
    }
    .onAppear {
      withAnimation(.easeInOut(duration: 1.3).repeatForever(autoreverses: false)) { shift = true }
    }
  }
}

/// Leerer Zustand – mittig, zurückhaltend.
struct EmptyNote: View {
  let text: String
  var actionTitle: String?
  var action: (() -> Void)?

  var body: some View {
    VStack(spacing: 10) {
      Text(text)
        .font(.system(size: 12))
        .foregroundStyle(Palette.faint)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)

      if let actionTitle, let action {
        Button(actionTitle, action: action)
          .buttonStyle(TapStyle())
          .font(.system(size: 12, weight: .medium))
          .foregroundStyle(Palette.accent)
          .padding(.horizontal, 12)
          .padding(.vertical, 5)
          .background(Capsule().fill(Palette.accentSoft))
      }
    }
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 12)
    .padding(.vertical, 18)
  }
}

/// Fehlermeldung mit „Erneut versuchen“, wie im Original.
struct ErrorNote: View {
  let message: String
  let retry: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(message)
        .font(.system(size: 12))
        .foregroundStyle(Color(hex: 0xF0A49E))
        .fixedSize(horizontal: false, vertical: true)
      Button("Erneut versuchen", action: retry)
        .buttonStyle(TapStyle())
        .font(.meta11)
        .foregroundStyle(Color(hex: 0xF0A49E))
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(Color(hex: 0xE2685F, alpha: 0.12)))
        .overlay(Capsule().strokeBorder(Color(hex: 0xE2685F, alpha: 0.35), lineWidth: Palette.hairline))
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(12)
    .background(RoundedRectangle(cornerRadius: 8).fill(Color(hex: 0xE2685F, alpha: 0.08)))
    .overlay(
      RoundedRectangle(cornerRadius: 8).strokeBorder(Color(hex: 0xE2685F, alpha: 0.22), lineWidth: 1)
    )
  }
}

/// Kleiner Knopf in der Kopfzeile (Aktualisieren, Einstellungen).
struct IconButton: View {
  let systemName: String
  let help: String
  var size: CGFloat = 28
  var spinning = false
  let action: () -> Void

  @State private var hovering = false
  @State private var angle = 0.0

  var body: some View {
    Button(action: action) {
      Image(systemName: systemName)
        .font(.system(size: 13, weight: .medium))
        .foregroundStyle(hovering ? Palette.text : Palette.muted)
        .rotationEffect(.degrees(angle))
        .frame(width: size, height: size)
        .background {
          RoundedRectangle(cornerRadius: 7, style: .continuous)
            .fill(Palette.panel2)
            .opacity(hovering ? 1 : 0)
        }
        // Ohne das trifft man nur die Striche des Symbols.
        .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
    .buttonStyle(TapStyle())
    .scaleEffect(hovering ? 1.08 : 1)
    .animation(.spring(response: 0.28, dampingFraction: 0.7), value: hovering)
    .help(help)
    .onHover { hovering = $0 }
    .onChange(of: spinning) { _, isSpinning in
      if isSpinning {
        withAnimation(.linear(duration: 0.7).repeatForever(autoreverses: false)) { angle = 360 }
      } else {
        withAnimation(.easeOut(duration: 0.2)) { angle = 0 }
      }
    }
  }
}

/* -------------------------------------------------------------- formate */

enum Fmt {
  static let locale = Locale(identifier: "de_CH")

  static func time(_ date: Date) -> String {
    let f = DateFormatter()
    f.locale = locale
    f.dateFormat = "HH:mm"
    return f.string(from: date)
  }

  static func fullDate(_ date: Date) -> String {
    let f = DateFormatter()
    f.locale = locale
    f.setLocalizedDateFormatFromTemplate("EEEE dd. MMMM yyyy")
    return f.string(from: date)
  }

  static func shortDate(_ date: Date) -> String {
    let f = DateFormatter()
    f.locale = locale
    f.dateFormat = "dd.MM."
    return f.string(from: date)
  }

  /// „vor 3 Std.“, „vor 5 Tagen“ – für die letzte Aktivität eines Tickets.
  static func relative(_ date: Date) -> String {
    let f = RelativeDateTimeFormatter()
    f.locale = locale
    f.unitsStyle = .short
    return f.localizedString(for: date, relativeTo: Date())
  }

  /// „Heute“, „Morgen“, sonst Wochentag mit Datum.
  static func dayLabel(_ date: Date, now: Date = Date()) -> String {
    let calendar = Calendar.current
    let days = calendar.dateComponents([.day],
                                       from: calendar.startOfDay(for: now),
                                       to: calendar.startOfDay(for: date)).day ?? 0
    if days == 0 { return "Heute" }
    if days == 1 { return "Morgen" }

    let f = DateFormatter()
    f.locale = locale
    f.dateFormat = "EEEE, dd. MMM"
    return f.string(from: date)
  }
}
