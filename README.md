# Dayboard

Jira-Tickets, Meetings und Todos in einem Fenster.

| Ordner | Inhalt |
| --- | --- |
| [`windows/`](windows/README.md) | Windows-Fassung in **C#** (WPF + WebView2) mit Auto-Update über GitHub. Installieren: `Dayboard-win-Setup.exe`; neue Version: `Neues Release.cmd` doppelklicken |
| [`mac/`](mac/README.md) | macOS-Fassung (Swift/SwiftUI). Bauen auf einem Mac: `./build.sh --install` |
| [`server/`](server/README.md) | Sync-Server zum Selbsthosten (Docker): gleicht Status, Notizen und Fortschritt im Team ab, Ende-zu-Ende verschlüsselt |
| [`windows/icons/`](windows/icons/use.mjs) | Icon-Paket Tabler Icons (MIT-Lizenz, wird nicht ausgeliefert); `node windows/icons/use.mjs` kopiert die benutzten Icons nach `ui/js/icons.js` |

Die Windows-App heisst seit 3.4.0 **HUB**: eine Startseite mit Werkzeugen als
Kacheln, das Dayboard ist eines davon. Exe, Velopack-Paket und Repo heissen
weiter „Dayboard“, damit Updates ankommen.

Beide Fassungen verwenden dieselben Dateiformate (`config.json`, `todos.json`,
`ticket-status.json`, `layout.json`). Windows legt sie in `%APPDATA%\HUB` ab
(Dayboard-Dateien im Unterordner `dayboard\`, beim ersten Start aus
`%APPDATA%\Dayboard` übernommen), macOS in `~/Library/Application Support/Dayboard`.

## Lizenz

[MIT](LICENSE)
