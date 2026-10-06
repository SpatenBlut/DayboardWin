#!/bin/bash
# Baut Dayboard.app – ohne Xcode, nur mit den Command Line Tools.
#
#   ./build.sh              schnell für diesen Mac      -> dist/Dayboard.app
#   ./build.sh --install    zusätzlich nach /Applications
#   ./build.sh --run        zusätzlich starten
#   ./build.sh --universal  Intel + Apple Silicon in einem Bundle
#   ./build.sh --dmg        Weitergabe-Image (universal)  -> dist/Dayboard-<v>.dmg
#   ./build.sh --zip        Weitergabe-Archiv (universal) -> dist/Dayboard-<v>.zip
set -euo pipefail

cd "$(dirname "$0")"

APP_NAME="Dayboard"
BUNDLE_ID="hub.dayboard"
VERSION="2.0.0"
DIST="dist"
APP="$DIST/$APP_NAME.app"

UNIVERSAL=0
for arg in "$@"; do
  case "$arg" in
    --universal|--dmg|--zip) UNIVERSAL=1 ;;
  esac
done

# Xcode fehlt hier, deshalb kein `--arch arm64 --arch x86_64` (das braucht
# xcbuild). Stattdessen je Architektur bauen und mit lipo zusammenlegen.

# Den Ausgabeordner fragt das Skript SwiftPM selbst: ältere Toolchains legen
# das Programm unter .build/<triple>/release ab, neuere (swift-build) unter
# .build/out/Products/Release. Jedes Binary wird sofort beiseitegelegt, weil
# beim neuen Layout beide Architekturen denselben Ordner nutzen können.
BIN_STAGE=".build/dayboard-bin"
rm -rf "$BIN_STAGE"
mkdir -p "$BIN_STAGE"

echo "› kompiliere (release)"
swift build -c release
cp "$(swift build -c release --show-bin-path)/$APP_NAME" "$BIN_STAGE/$APP_NAME-native"
BINARIES=("$BIN_STAGE/$APP_NAME-native")

if [ "$UNIVERSAL" = "1" ]; then
  OTHER_ARCH="x86_64"
  [ "$(uname -m)" = "x86_64" ] && OTHER_ARCH="arm64"
  OTHER_TRIPLE="$OTHER_ARCH-apple-macosx14.0"
  echo "› kompiliere zusätzlich für $OTHER_ARCH"
  swift build -c release --triple "$OTHER_TRIPLE"
  cp "$(swift build -c release --triple "$OTHER_TRIPLE" --show-bin-path)/$APP_NAME" \
    "$BIN_STAGE/$APP_NAME-$OTHER_ARCH"
  BINARIES+=("$BIN_STAGE/$APP_NAME-$OTHER_ARCH")
fi

echo "› baue Bundle"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

if [ "${#BINARIES[@]}" -gt 1 ]; then
  lipo -create "${BINARIES[@]}" -output "$APP/Contents/MacOS/$APP_NAME"
  echo "  $(lipo -archs "$APP/Contents/MacOS/$APP_NAME")"
else
  cp "${BINARIES[0]}" "$APP/Contents/MacOS/$APP_NAME"
fi

# Ticket-Stati mitnehmen: beim ersten Start übernimmt die App sie daraus,
# solange im Datenordner noch keine eigene Datei liegt.
for seed in ticket-status.json ticket-status.txt; do
  [ -f "../$seed" ] && cp "../$seed" "$APP/Contents/Resources/$seed"
done

echo "› zeichne Symbol"
if swift tools/make-icon.swift "$APP/Contents/Resources/$APP_NAME.icns" >/dev/null 2>&1; then
  ICON_ENTRY="<key>CFBundleIconFile</key><string>$APP_NAME</string>"
else
  echo "  (Symbol konnte nicht erzeugt werden – App läuft trotzdem)"
  ICON_ENTRY=""
fi

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleExecutable</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSSupportsAutomaticTermination</key><false/>
  <key>NSSupportsSuddenTermination</key><false/>
  <!-- Ohne diese Texte verweigert macOS den Kalenderzugriff. -->
  <key>NSCalendarsUsageDescription</key>
  <string>Dayboard zeigt die Termine der nächsten Tage im Board an.</string>
  <key>NSCalendarsFullAccessUsageDescription</key>
  <string>Dayboard zeigt die Termine der nächsten Tage im Board an.</string>
  $ICON_ENTRY
</dict>
</plist>
PLIST

# Ad-hoc-Signatur: nötig, damit macOS die einmal erteilte Kalender-Freigabe
# dauerhaft der App zuordnet und der Autostart-Eintrag stabil bleibt.
echo "› signiere (ad hoc)"
codesign --force --sign - --identifier "$BUNDLE_ID" "$APP" >/dev/null 2>&1 \
  || echo "  (Signieren fehlgeschlagen – App läuft, macOS fragt evtl. erneut nach dem Kalender)"

echo "✓ fertig: $APP"

for arg in "$@"; do
  case "$arg" in
    --install)
      echo "› installiere nach /Applications"
      # Läuft die alte Version noch, lässt sie sich nicht ersetzen.
      pkill -x "$APP_NAME" 2>/dev/null || true
      sleep 1
      rm -rf "/Applications/$APP_NAME.app"
      cp -R "$APP" "/Applications/$APP_NAME.app"
      echo "✓ /Applications/$APP_NAME.app"
      ;;
    --run)
      open "$APP"
      ;;
    --dmg)
      DMG="$DIST/$APP_NAME-$VERSION.dmg"
      echo "› baue $DMG"
      STAGE="$(mktemp -d)"
      cp -R "$APP" "$STAGE/"
      ln -s /Applications "$STAGE/Applications"   # Ziel zum Hineinziehen
      rm -f "$DMG"
      hdiutil create -volname "$APP_NAME $VERSION" -srcfolder "$STAGE" \
        -ov -format UDZO -quiet "$DMG"
      rm -rf "$STAGE"
      echo "✓ $DMG ($(du -h "$DMG" | cut -f1))"
      echo "  Beim Empfänger: DMG öffnen, App nach „Programme“ ziehen, dann einmal"
      echo "  Systemeinstellungen → Datenschutz & Sicherheit → „Trotzdem öffnen“."
      ;;
    --zip)
      ZIP="$DIST/$APP_NAME-$VERSION.zip"
      echo "› baue $ZIP"
      rm -f "$ZIP"
      # ditto statt zip: erhält Signatur und Ressourcen des Bundles.
      ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP"
      echo "✓ $ZIP ($(du -h "$ZIP" | cut -f1))"
      ;;
  esac
done
