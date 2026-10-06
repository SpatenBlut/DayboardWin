import AppKit
import SwiftUI

struct BoardView: View {
  @EnvironmentObject private var state: AppState
  @State private var titlebar = TitlebarMetrics()
  @State private var zoomMonitor = PanelZoomMonitor()

  private let gap: CGFloat = 14

  var body: some View {
    VStack(spacing: 0) {
      TitleBar(metrics: titlebar)

      GeometryReader { geometry in
        if let expanded = state.expandedPanel {
          // Ein Panel allein im ganzen Fenster – Doppelklick auf seinen Kopf
          // holt die Aufteilung zurück.
          panel(expanded)
            .padding(gap)
            .transition(.scale(scale: 0.98).combined(with: .opacity))
        } else if geometry.size.width < 900 {
          // Unter 900 Punkten Breite untereinander statt nebeneinander –
          // gleiche Schwelle wie im Original. Die Aufteilung gilt hier nicht.
          ScrollView(.vertical) {
            VStack(spacing: 12) {
              ForEach(state.layout.visible, id: \.self) { kind in
                panel(kind)
              }
            }
            .frame(minHeight: geometry.size.height - 24)
            .padding(12)
          }
        } else {
          // Sichtbare Panels in gespeicherter Reihenfolge, Breiten nach der
          // gewählten Aufteilung (3 × 33, 50/50, 33/66, 66/33).
          let visible = state.layout.visible
          let fractions = state.layout.fractions
          let total = max(fractions.reduce(0, +), 1)
          let available = max(0, geometry.size.width - gap * 2 - gap * CGFloat(max(visible.count - 1, 0)))

          HStack(alignment: .top, spacing: gap) {
            ForEach(Array(visible.enumerated()), id: \.element) { index, kind in
              panel(kind)
                .frame(width: available * (index < fractions.count ? fractions[index] : 1) / total)
            }
          }
          .padding(gap)
          .transition(.scale(scale: 1.01).combined(with: .opacity))
        }
      }
    }
    // Prozentanzeige beim Zoomen, oben mittig wie im Browser.
    .overlay(alignment: .top) {
      if let toast = state.zoomToast {
        Text(toast)
          .font(.system(size: 12, weight: .medium))
          .monospacedDigit()
          .padding(.horizontal, 14)
          .padding(.vertical, 6)
          .background(Capsule().fill(Palette.panel2))
          .overlay(Capsule().strokeBorder(Palette.border, lineWidth: Palette.hairline))
          .shadow(color: .black.opacity(0.4), radius: 12, y: 4)
          .padding(.top, titlebar.barHeight + 8)
          .transition(.opacity)
          .allowsHitTesting(false)
      }
    }
    .animation(.easeOut(duration: 0.15), value: state.zoomToast)
    .onAppear { zoomMonitor.install(state) }
    // Milchglas plus dunkler Ton darüber: die Tiefe eines macOS-Fensters,
    // ohne dass der dunkle Charakter des Boards verloren geht.
    .background {
      WindowBackdrop()
        .overlay(Palette.bg.opacity(0.62))
        .overlay(DriftingGlow())
        .ignoresSafeArea()
    }
    .background(TitlebarReader(metrics: $titlebar).frame(width: 0, height: 0))
    .foregroundStyle(Palette.text)
    .font(.body13)
    // Trotz versteckter Titelleiste reserviert SwiftUI deren Zone als Safe
    // Area und schiebt alles nach unten – dann hinge die eigene Kopfzeile ein
    // Stockwerk unter den Fensterknöpfen. Von ganz oben zeichnen; die Höhe
    // der Zeile ist ohnehin an der Knopfmitte ausgerichtet.
    .ignoresSafeArea(.container, edges: .top)
    .sheet(isPresented: $state.settingsOpen) {
      SettingsSheet()
        .environmentObject(state)
    }
  }

  @ViewBuilder
  private func panel(_ kind: PanelKind) -> some View {
    switch kind {
    case .meetings: MeetingsPanel()
    case .tickets: TicketsPanel()
    case .todos: TodosPanel()
    }
  }
}

/// Zoom pro Panel, wie im Browser – aber nur für das Panel unter der Maus:
/// ⌘ (oder ctrl) + Mausrad, Trackpad-Pinch und ⌘ + / ⌘ − / ⌘ 0.
final class PanelZoomMonitor {
  private var monitor: Any?
  private var lastStep = Date.distantPast
  private var pinch: CGFloat = 0

  @MainActor
  func install(_ state: AppState) {
    guard monitor == nil else { return }
    monitor = NSEvent.addLocalMonitorForEvents(matching: [.scrollWheel, .magnify, .keyDown]) {
      [weak self, weak state] event in
      guard let self, let state else { return event }
      // Lokale Monitore laufen immer auf dem Main-Thread.
      let consumed = MainActor.assumeIsolated { self.handle(event, state) }
      return consumed ? nil : event
    }
  }

  /// true = Ereignis verbraucht.
  @MainActor
  private func handle(_ event: NSEvent, _ state: AppState) -> Bool {
    // Nur im Board-Fenster selbst – nicht in den Einstellungen (Sheet), nicht
    // im Ticket-Fenster und nicht, solange ein Sheet darüber liegt.
    guard let panel = state.hoveredPanel, let window = event.window,
          window.sheetParent == nil, window.attachedSheet == nil,
          window.identifier != TicketWindow.identifier else { return false }
    let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)

    switch event.type {
    case .scrollWheel:
      guard flags.contains(.command) || flags.contains(.control) else { return false }
      let delta = event.scrollingDeltaY
      guard delta != 0 else { return true }
      // Ein Trackpad liefert pro Geste Dutzende Ereignisse – sonst springt
      // der Zoom gleich ans Ende.
      guard Date().timeIntervalSince(lastStep) > 0.08 else { return true }
      lastStep = Date()
      state.zoom(panel, direction: delta > 0 ? 1 : -1)
      return true

    case .magnify:
      pinch += event.magnification
      if abs(pinch) >= 0.08 {
        state.zoom(panel, direction: pinch > 0 ? 1 : -1)
        pinch = 0
      }
      if event.phase == .ended || event.phase == .cancelled { pinch = 0 }
      return true

    case .keyDown:
      // Shift zulassen: auf der Schweizer Tastatur ist „+“ Shift+1.
      guard flags.subtracting([.shift, .capsLock, .numericPad, .function]) == .command else { return false }
      switch event.charactersIgnoringModifiers {
      case "+", "=": state.zoom(panel, direction: 1)
      case "-": state.zoom(panel, direction: -1)
      case "0": state.zoom(panel, direction: 0)
      default: return false
      }
      return true

    default:
      return false
    }
  }
}

/// Zwei weiche Farbnebel, die ganz langsam über den Grund wandern – gibt dem
/// Fenster Tiefe, ohne abzulenken. Respektiert „Bewegung reduzieren“.
private struct DriftingGlow: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var drift = false

  var body: some View {
    GeometryReader { geo in
      let w = geo.size.width
      let h = geo.size.height

      ZStack {
        Circle()
          .fill(Palette.accent.opacity(0.16))
          .frame(width: w * 0.75)
          .blur(radius: 110)
          .offset(x: drift ? -w * 0.28 : w * 0.3,
                  y: drift ? -h * 0.28 : h * 0.12)

        Circle()
          .fill(Color(hex: 0x7A5BFF).opacity(0.12))
          .frame(width: w * 0.6)
          .blur(radius: 100)
          .offset(x: drift ? w * 0.32 : -w * 0.25,
                  y: drift ? h * 0.3 : -h * 0.2)
      }
      .animation(reduceMotion ? nil : .easeInOut(duration: 34).repeatForever(autoreverses: true),
                 value: drift)
      .onAppear { if !reduceMotion { drift = true } }
    }
    .allowsHitTesting(false)
  }
}

/// Eigene Kopfzeile – das Fenster läuft ohne Systemtitelleiste, links bleibt
/// Platz für die Fensterknöpfe.
private struct TitleBar: View {
  let metrics: TitlebarMetrics

  @EnvironmentObject private var state: AppState

  var body: some View {
    HStack(spacing: 16) {
      Text(Fmt.fullDate(state.now))
        .font(.system(size: 11))
        .foregroundStyle(Palette.muted)

      Spacer(minLength: 8)

      if let problem = state.saveProblem {
        Text(problem)
          .font(.meta11)
          .foregroundStyle(Palette.red)
      } else if let synced = state.lastSync {
        Text("aktualisiert \(Fmt.time(synced))")
          .font(.meta11)
          .foregroundStyle(Palette.faint)
          .contentTransition(.numericText())
          .animation(.snappy(duration: 0.3), value: synced)
      }

      ViewMenu()

      IconButton(systemName: "arrow.clockwise", help: "Aktualisieren (⌘R)",
                 size: 18, spinning: state.isRefreshing) {
        Task { await state.refreshAll() }
      }
      IconButton(systemName: "gearshape", help: "Einstellungen (⌘,)", size: 18) {
        state.settingsOpen = true
      }
    }
    // Höhe und linker Freiraum kommen von den Fensterknöpfen: dadurch liegt
    // die ganze Kopfzeile auf einer Linie mit Schliessen/Minimieren/Vollbild.
    .padding(.leading, metrics.leadingInset)
    .padding(.trailing, 12)
    .frame(height: metrics.barHeight)
    // Verhalten einer echten Titelleiste: ziehen verschiebt das Fenster,
    // Doppelklick maximiert (bzw. was in den Systemeinstellungen unter
    // „Beim Doppelklicken auf Titelleiste“ gewählt ist).
    .background { TitlebarBehavior() }
  }
}

/// „Ansicht“ in der Kopfzeile: Panels ein-/ausblenden, Aufteilung wählen,
/// Zoom und Layout zurücksetzen.
private struct ViewMenu: View {
  @EnvironmentObject private var state: AppState

  var body: some View {
    Menu {
      Section("Panels") {
        ForEach(state.layout.panels, id: \.self) { kind in
          let shown = state.layout.visible.contains(kind)
          Toggle(kind.title, isOn: Binding(
            get: { shown },
            set: { state.setPanelVisible(kind, $0) }
          ))
          // Das letzte offene Panel lässt sich nicht ausblenden.
          .disabled(shown && !state.canClosePanel)
        }
      }

      Section("Aufteilung") {
        if state.layout.visible.count == 2 {
          Picker("Aufteilung", selection: Binding(
            get: { state.layout.split },
            set: { state.setSplit($0) }
          )) {
            ForEach(Split2.allCases, id: \.self) { split in
              Text(split.label).tag(split)
            }
          }
          .pickerStyle(.inline)
          .labelsHidden()
        } else if state.layout.visible.count == 3 {
          Text("3 × 33 % – für 50 / 50 oder 33 / 66 ein Panel schliessen")
        } else {
          Text("Volle Breite")
        }
      }

      Divider()
      Button("Zoom zurücksetzen") { state.resetZoom() }
        .disabled(state.layout.zoom.isEmpty)
      Button("Layout zurücksetzen") { state.resetLayout() }
    } label: {
      Image(systemName: "rectangle.split.3x1")
        .font(.system(size: 13, weight: .medium))
        .foregroundStyle(Palette.muted)
    }
    .menuStyle(.borderlessButton)
    .menuIndicator(.hidden)
    .fixedSize()
    .frame(width: 26, height: 18)
    .help("Ansicht: Panels und Aufteilung")
  }
}

/// AppKit-Fläche hinter der Kopfzeile. Die eigene Zeile verdeckt die
/// (unsichtbare) System-Titelleiste – Ziehen und Doppelklick kämen sonst nie
/// dort an. Knöpfe liegen darüber und fangen ihre Klicks weiterhin selbst.
private struct TitlebarBehavior: NSViewRepresentable {
  func makeNSView(context: Context) -> NSView { Handle() }
  func updateNSView(_ view: NSView, context: Context) {}

  private final class Handle: NSView {
    override func mouseDown(with event: NSEvent) {
      guard let window else { return }
      if event.clickCount == 2 {
        // Systemeinstellung respektieren; Standard ist Maximieren (Zoom).
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "Minimize": window.miniaturize(nil)
        case "None": break
        default: window.zoom(nil)
        }
      } else {
        window.performDrag(with: event)
      }
    }
  }
}
