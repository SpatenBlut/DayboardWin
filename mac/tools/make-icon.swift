// Zeichnet das App-Symbol (dunkle Kachel mit leuchtendem Punkt) in allen von
// macOS erwarteten Grössen und baut daraus Dayboard.icns.
// Aufruf: swift tools/make-icon.swift <ziel.icns>

import AppKit
import Foundation

let target = CommandLine.arguments.count > 1
  ? CommandLine.arguments[1]
  : "Dayboard.icns"

let bg = NSColor(red: 0x0E / 255, green: 0x0F / 255, blue: 0x13 / 255, alpha: 1)
let panel = NSColor(red: 0x1A / 255, green: 0x1D / 255, blue: 0x23 / 255, alpha: 1)
let accent = NSColor(red: 0x5B / 255, green: 0x8C / 255, blue: 0xFF / 255, alpha: 1)
let muted = NSColor(red: 0x5C / 255, green: 0x62 / 255, blue: 0x6D / 255, alpha: 1)

func draw(size: CGFloat) -> NSBitmapImageRep {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!

  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

  let inset = size * 0.06
  let tile = NSRect(x: inset, y: inset, width: size - 2 * inset, height: size - 2 * inset)
  let path = NSBezierPath(roundedRect: tile, xRadius: size * 0.22, yRadius: size * 0.22)
  bg.setFill()
  path.fill()
  panel.setStroke()
  path.lineWidth = max(1, size * 0.012)
  path.stroke()

  // Drei Spalten wie die drei Panels des Boards.
  let columnWidth = tile.width * 0.2
  let gap = tile.width * 0.07
  let totalWidth = 3 * columnWidth + 2 * gap
  var x = tile.midX - totalWidth / 2
  let heights: [CGFloat] = [0.42, 0.56, 0.34]

  for height in heights {
    let bar = NSRect(x: x, y: tile.minY + tile.height * 0.16,
                     width: columnWidth, height: tile.height * height)
    let barPath = NSBezierPath(roundedRect: bar, xRadius: size * 0.03, yRadius: size * 0.03)
    muted.withAlphaComponent(0.32).setFill()
    barPath.fill()
    x += columnWidth + gap
  }

  // Leuchtender Punkt – dasselbe Zeichen wie in der Kopfzeile der App.
  let dotSize = tile.width * 0.2
  let dot = NSRect(x: tile.midX - dotSize / 2,
                   y: tile.minY + tile.height * 0.66,
                   width: dotSize, height: dotSize)
  let glow = NSShadow()
  glow.shadowColor = accent.withAlphaComponent(0.85)
  glow.shadowBlurRadius = size * 0.09
  glow.shadowOffset = .zero
  glow.set()
  accent.setFill()
  NSBezierPath(ovalIn: dot).fill()

  NSGraphicsContext.restoreGraphicsState()
  return rep
}

let iconset = URL(fileURLWithPath: NSTemporaryDirectory())
  .appendingPathComponent("Dayboard-\(UUID().uuidString).iconset")
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)

// Namensschema von iconutil: name_<pt>x<pt>[@2x].png
let variants: [(String, CGFloat)] = [
  ("icon_16x16", 16), ("icon_16x16@2x", 32),
  ("icon_32x32", 32), ("icon_32x32@2x", 64),
  ("icon_128x128", 128), ("icon_128x128@2x", 256),
  ("icon_256x256", 256), ("icon_256x256@2x", 512),
  ("icon_512x512", 512), ("icon_512x512@2x", 1024)
]

for (name, size) in variants {
  let rep = draw(size: size)
  guard let data = rep.representation(using: .png, properties: [:]) else { continue }
  try data.write(to: iconset.appendingPathComponent("\(name).png"))
}

let iconutil = Process()
iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
iconutil.arguments = ["-c", "icns", iconset.path, "-o", target]
try iconutil.run()
iconutil.waitUntilExit()
try? FileManager.default.removeItem(at: iconset)

exit(iconutil.terminationStatus)
