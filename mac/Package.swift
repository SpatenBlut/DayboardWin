// swift-tools-version:5.9
import PackageDescription

// Reines SwiftPM-Projekt: baut auch ohne Xcode, nur mit den Command Line Tools.
// Das fertige .app-Bundle erzeugt ./build.sh.
let package = Package(
  name: "Dayboard",
  platforms: [.macOS(.v14)],
  targets: [
    .executableTarget(
      name: "Dayboard",
      path: "Sources/Dayboard"
    )
  ]
)
