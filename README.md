# Dayboard

Jira-Tickets, Meetings und Todos in einem Fenster.

| Ordner | Inhalt |
| --- | --- |
| [`windows/`](windows/README.md) | Windows-Fassung in **C#** (WPF + WebView2) mit Auto-Update über GitHub. Bauen/Installieren: `.\release.ps1 -Version 3.0.0`, dann `Releases\Dayboard-win-Setup.exe` |
| [`mac/`](mac/README.md) | macOS-Fassung (Swift/SwiftUI). Bauen auf einem Mac: `./build.sh --install` |
| [`windows-electron/`](windows-electron/README.md) | Bisherige Windows-Fassung (Electron), als Rückfall. Nicht gleichzeitig mit der C#-Fassung laufen lassen. |

Alle Fassungen verwenden dieselben Dateiformate (`config.json`, `todos.json`,
`ticket-status.json`, `layout.json`) im selben Datenordner
(`%APPDATA%\Dayboard` bzw. `~/Library/Application Support/Dayboard`) – ein
Wechsel zwischen ihnen verliert keine Notizen oder Stati.
