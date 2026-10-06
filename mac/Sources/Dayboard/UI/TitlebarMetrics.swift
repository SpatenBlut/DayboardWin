import AppKit
import SwiftUI

/// Masse der Fensterknöpfe (Schliessen/Minimieren/Vollbild).
struct TitlebarMetrics: Equatable {
  /// Höhe der Kopfzeile, sodass ihre Mitte genau auf der Knopfmitte liegt.
  var barHeight: CGFloat = 28
  /// Freiraum links, damit die Kopfzeile nicht unter den Knöpfen beginnt.
  var leadingInset: CGFloat = 78
}

/// Unsichtbare Brücke nach AppKit: misst, wo die Fensterknöpfe tatsächlich
/// sitzen. Feste Werte wären geraten – Höhe und Position unterscheiden sich je
/// macOS-Version, und im Vollbild verschwinden die Knöpfe ganz.
struct TitlebarReader: NSViewRepresentable {
  @Binding var metrics: TitlebarMetrics

  func makeNSView(context: Context) -> NSView {
    let view = ReaderView()
    view.report = { [self] new in if new != metrics { metrics = new } }
    return view
  }

  func updateNSView(_ view: NSView, context: Context) {
    guard let reader = view as? ReaderView else { return }
    reader.report = { [self] new in if new != metrics { metrics = new } }
    reader.measure()
  }

  private final class ReaderView: NSView {
    var report: ((TitlebarMetrics) -> Void)?
    private var observers: [NSObjectProtocol] = []
    private var last: TitlebarMetrics?

    /// Nie Klicks abfangen – sonst liesse sich das Fenster nicht mehr ziehen.
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()

      for observer in observers { NotificationCenter.default.removeObserver(observer) }
      observers.removeAll()

      guard let window else { return }
      for name in [NSWindow.didEnterFullScreenNotification,
                   NSWindow.didExitFullScreenNotification,
                   NSWindow.didResizeNotification,
                   NSWindow.didBecomeKeyNotification,
                   NSWindow.didResignKeyNotification,
                   NSWindow.didMiniaturizeNotification,
                   NSWindow.didDeminiaturizeNotification] {
        observers.append(NotificationCenter.default.addObserver(
          forName: name, object: window, queue: .main
        ) { [weak self] _ in self?.measure() })
      }

      measure()
      // Direkt nach dem Einhängen ist das Fenster teils noch nicht fertig
      // ausgelegt – einmal nachmessen, sobald der Durchlauf durch ist.
      DispatchQueue.main.async { [weak self] in self?.measure() }
    }

    func measure() {
      guard let window, let content = window.contentView else { return }

      let buttons: [NSButton] = [.closeButton, .miniaturizeButton, .zoomButton]
        .compactMap { window.standardWindowButton($0) }
        .filter { !$0.isHidden }

      // Vollbild: keine Knöpfe, also auch kein Freiraum nötig.
      guard !buttons.isEmpty, !window.styleMask.contains(.fullScreen) else {
        emit(TitlebarMetrics(barHeight: 28, leadingInset: 14))
        return
      }

      // Die Knöpfe bleiben, wo macOS sie hinsetzt – samt der Luft darüber.
      // Die Zeile wird genau so hoch, dass ihre Mitte auf der Knopfmitte liegt:
      // alles sitzt auf einer Linie.
      let frames = buttons.map { $0.convert($0.bounds, to: content) }
      let centerY = frames.map(\.midY).reduce(0, +) / CGFloat(frames.count)
      let fromTop = content.isFlipped ? centerY : content.bounds.height - centerY
      let rightEdge = frames.map(\.maxX).max() ?? 70

      emit(TitlebarMetrics(
        barHeight: max(24, (fromTop * 2).rounded()),
        leadingInset: (rightEdge + 14).rounded()
      ))
    }

    private func emit(_ next: TitlebarMetrics) {
      guard next != last else { return }
      last = next
      Store.log("titelzeile: höhe=\(next.barHeight) links=\(next.leadingInset)")
      report?(next)
    }
  }
}
