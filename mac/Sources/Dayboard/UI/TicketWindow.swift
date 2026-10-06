import AppKit
import WebKit

/// Ein einziges, wiederverwendetes Ticket-Fenster: weitere Tickets werden darin
/// nachgeladen statt ein zusätzliches Fenster zu öffnen. Grösse und Position
/// bleiben erhalten, die Jira-Anmeldung ebenso – WKWebView legt seine Cookies
/// dauerhaft ab, eine SSO-Anmeldung übersteht damit auch den Neustart.
@MainActor
final class TicketWindow: NSObject {
  static let shared = TicketWindow()
  /// Kennzeichnet Ticket- und Anmeldefenster – dort greift der Panel-Zoom nicht.
  static let identifier = NSUserInterfaceItemIdentifier("dayboard.ticket")

  private struct Bounds: Codable {
    var width: Double
    var height: Double
    var x: Double?
    var y: Double?
    var zoomed: Bool
  }

  private static let minSize = CGSize(width: 480, height: 360)
  private static let defaultSize = CGSize(width: 1100, height: 860)

  private static let windowBackground = NSColor(red: 14 / 255, green: 15 / 255, blue: 19 / 255, alpha: 1)

  private var window: NSWindow?
  private var webView: WKWebView?
  private var popups: [NSWindow] = []
  private var currentKey: String?
  private var currentURL: URL?
  private var keyMonitor: Any?
  private var saveWorkItem: DispatchWorkItem?

  private override init() { super.init() }

  /* -------------------------------------------------------------- öffnen */

  /// „Im Browser öffnen“ rechts in der Titelzeile.
  ///
  /// WKWebView kann keine Sicherheitsschlüssel (FIDO/YubiKey) – wer hier vor
  /// einer Anmeldung steht, kommt damit ohne Umweg in Safari weiter.
  private func addBrowserButton(to window: NSWindow) {
    let button = NSButton(title: " Im Browser öffnen", target: self,
                          action: #selector(openInBrowser))
    button.image = NSImage(systemSymbolName: "safari", accessibilityDescription: nil)
    button.imagePosition = .imageLeading
    button.bezelStyle = .accessoryBarAction
    button.controlSize = .small

    let holder = NSView(frame: NSRect(x: 0, y: 0, width: 190, height: 28))
    holder.addSubview(button)
    button.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      button.trailingAnchor.constraint(equalTo: holder.trailingAnchor, constant: -10),
      button.centerYAnchor.constraint(equalTo: holder.centerYAnchor)
    ])

    let accessory = NSTitlebarAccessoryViewController()
    accessory.view = holder
    accessory.layoutAttribute = .right
    window.addTitlebarAccessoryViewController(accessory)
  }

  @objc private func openInBrowser() {
    guard let url = webView?.url ?? currentURL else { return }
    NSWorkspace.shared.open(url)
  }

  func open(url: URL, key: String) {
    guard url.scheme == "https" || url.scheme == "http" else { return }

    if let window, let webView {
      if currentKey != key {
        currentKey = key
        currentURL = url
        window.title = key
        webView.load(URLRequest(url: url))
      }
      if window.isMiniaturized { window.deminiaturize(nil) }
      window.makeKeyAndOrderFront(nil)
      return
    }

    currentURL = url

    let configuration = WKWebViewConfiguration()
    // Standard-Datenspeicher = dauerhaft: Anmelde-Cookies überleben Neustarts.
    configuration.websiteDataStore = .default()

    let stored = loadBounds()
    let view = WKWebView(frame: NSRect(origin: .zero, size: stored.size), configuration: configuration)
    view.uiDelegate = self
    view.allowsBackForwardNavigationGestures = true
    view.underPageBackgroundColor = Self.windowBackground // kein weisses Aufblitzen

    let newWindow = NSWindow(
      contentRect: NSRect(origin: .zero, size: stored.size),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    newWindow.title = key
    newWindow.identifier = Self.identifier
    newWindow.minSize = Self.minSize
    newWindow.backgroundColor = Self.windowBackground
    newWindow.contentView = view
    newWindow.isReleasedWhenClosed = false
    newWindow.delegate = self
    newWindow.tabbingMode = .disallowed
    addBrowserButton(to: newWindow)

    if let origin = stored.origin {
      newWindow.setFrameOrigin(origin)
    } else {
      newWindow.center()
    }

    window = newWindow
    webView = view
    currentKey = key

    view.load(URLRequest(url: url))
    newWindow.makeKeyAndOrderFront(nil)
    if stored.zoomed, !newWindow.isZoomed { newWindow.zoom(nil) }

    installEscapeMonitor()
  }

  /// Escape schliesst das Fenster. Über einen lokalen Monitor, weil die
  /// Web-Ansicht Tastendrücke sonst selbst verschluckt.
  private func installEscapeMonitor() {
    guard keyMonitor == nil else { return }
    keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, let window = self.window, event.keyCode == 53 else { return event }
      guard event.window === window || self.popups.contains(where: { $0 === event.window }) else { return event }
      event.window?.performClose(nil)
      return nil
    }
  }

  /* ------------------------------------------------------- grösse merken */

  private var stateFile: String { Store.ticketWindowFile }

  private func loadBounds() -> (size: CGSize, origin: NSPoint?, zoomed: Bool) {
    let fallback = Bounds(width: Self.defaultSize.width, height: Self.defaultSize.height,
                          x: nil, y: nil, zoomed: false)
    let saved = Store.read(stateFile, as: Bounds.self, fallback: fallback)

    let size = CGSize(
      width: max(Self.minSize.width, saved.width),
      height: max(Self.minSize.height, saved.height)
    )

    // Liegt das Fenster noch auf einem angeschlossenen Bildschirm? Nach einem
    // Monitorwechsel wäre eine gespeicherte Position sonst ausserhalb des Bilds.
    guard let x = saved.x, let y = saved.y else { return (size, nil, saved.zoomed) }
    let frame = NSRect(x: x, y: y, width: size.width, height: size.height)
    let visible = NSScreen.screens.contains { $0.visibleFrame.intersects(frame) }
    return (size, visible ? NSPoint(x: x, y: y) : nil, saved.zoomed)
  }

  /// Beim Ziehen feuern die Ereignisse laufend – nur die Ruhelage speichern.
  private func rememberBoundsSoon() {
    saveWorkItem?.cancel()
    let item = DispatchWorkItem { [weak self] in
      MainActor.assumeIsolated { self?.saveBounds() }
    }
    saveWorkItem = item
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: item)
  }

  private func saveBounds() {
    guard let window else { return }
    let frame = window.frame

    // Im gezoomten Zustand die zuletzt gemerkte Grösse behalten – sonst würde
    // die Bildschirmgrösse zur neuen Standardgrösse für alle Tickets.
    if window.isZoomed {
      let fallback = Bounds(width: frame.width, height: frame.height,
                            x: frame.origin.x, y: frame.origin.y, zoomed: true)
      var previous = Store.read(stateFile, as: Bounds.self, fallback: fallback)
      previous.zoomed = true
      try? Store.write(stateFile, previous)
      return
    }

    try? Store.write(stateFile, Bounds(
      width: frame.width,
      height: frame.height,
      x: frame.origin.x,
      y: frame.origin.y,
      zoomed: false
    ))
  }
}

/* ------------------------------------------------------------- delegates */

extension TicketWindow: NSWindowDelegate {
  func windowDidResize(_ notification: Notification) { rememberBoundsSoon() }
  func windowDidMove(_ notification: Notification) { rememberBoundsSoon() }

  func windowWillClose(_ notification: Notification) {
    guard (notification.object as? NSWindow) === window else {
      popups.removeAll { $0 === (notification.object as? NSWindow) }
      return
    }
    saveWorkItem?.cancel()
    saveBounds()

    if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
    keyMonitor = nil
    for popup in popups { popup.close() }
    popups.removeAll()
    webView = nil
    window = nil
    currentKey = nil
  }
}

extension TicketWindow: WKUIDelegate {
  /// Popups (z. B. eine SSO-Anmeldung) im selben Kontext lassen, sonst bricht
  /// die Anmeldung ab.
  func webView(_ webView: WKWebView,
               createWebViewWith configuration: WKWebViewConfiguration,
               for navigationAction: WKNavigationAction,
               windowFeatures: WKWindowFeatures) -> WKWebView? {
    let size = CGSize(width: 620, height: 720)
    let popupView = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: configuration)
    popupView.uiDelegate = self

    let popup = NSWindow(
      contentRect: NSRect(origin: .zero, size: size),
      styleMask: [.titled, .closable, .resizable],
      backing: .buffered,
      defer: false
    )
    popup.title = "Anmeldung"
    popup.identifier = Self.identifier
    popup.backgroundColor = Self.windowBackground
    popup.contentView = popupView
    popup.isReleasedWhenClosed = false
    popup.delegate = self
    popup.center()
    popup.makeKeyAndOrderFront(nil)

    popups.append(popup)
    return popupView
  }

  func webViewDidClose(_ webView: WKWebView) {
    if let popup = popups.first(where: { $0.contentView === webView }) { popup.close() }
  }
}
