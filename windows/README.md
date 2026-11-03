# Dayboard für Windows (C#)

Jira-Tickets, Meetings und Todos in einem Fenster.

- **C#-Host** (.NET 10, WPF): Jira, Outlook (direkt über COM), Dateien,
  Autostart, Ticket-Fenster, Updates.
- **Oberfläche** in HTML/CSS/JS (`Dayboard/ui/`), angezeigt im in Windows
  eingebauten **WebView2** – kein mitgeliefertes Chromium.
- **Updates** über GitHub Releases (Velopack): Hinweis unten rechts, ein Klick
  installiert und startet neu.

## Deine Daten bleiben, wo sie sind

| Was | Wo | Von Updates berührt? |
| --- | --- | --- |
| Einstellungen und Tokens | `%APPDATA%\HUB\config.json` | **nein** |
| Notizen, Stati, Todos, Layout (Dayboard) | `%APPDATA%\HUB\dayboard` | **nein** |
| KI-Chats (je Chat eine Datei) | `%APPDATA%\HUB\chats` | **nein** |
| Gedächtnis der Ticket-KI (gelöste Tickets mit deinen Antworten, nur lokal) | `%APPDATA%\HUB\dayboard\ticket-memory.json` | **nein** |
| Tägliche Sicherung (30 Tage) | `%APPDATA%\HUB\backup` | nein |
| Jira-Anmeldung im Ticket-Fenster | `%LOCALAPPDATA%\Dayboard-WebView2` | nein |
| Lokale KI (llama.cpp, Modelle, Wahl der Engine und Strata-Einstellungen in `ai.json`), Cloud-Anbieter (Schlüssel mit DPAPI verschlüsselt in `ai.json`) | `%LOCALAPPDATA%\HUB\ai` | nein |
| Strata (zweite Engine, eigenes Programm samt Modell – der HUB installiert es nie) | `~/.strata`, `%LOCALAPPDATA%\Strata` (bei Strata) | nein |
| Programm | `%LOCALAPPDATA%\Dayboard\current` | ja – nur das |

Dieselben Dateien und Formate wie die macOS-App (und die frühere Electron-Fassung)
(`config.json`, `todos.json`, `ticket-status.json`, `layout.json`,
`notifications.json`, `ticket-window.json`). Die App liest und schreibt sie als
rohes JSON: Felder, die sie nicht kennt, bleiben beim Speichern erhalten.
Geschrieben wird atomar mit `.bak`-Sicherung; zusätzlich legt die App vor der
ersten Änderung eines Tages eine Kopie von `ticket-status.json`, `todos.json`
und `config.json` unter `backup\` ab.

## Installieren

```powershell
.\release.ps1 -Version 3.0.0
```

Danach `Releases\Dayboard-win-Setup.exe` doppelklicken. Die App landet in
`%LOCALAPPDATA%\Dayboard`, mit Startmenü- und Desktop-Verknüpfung, und
übernimmt den Autostart-Eintrag „Dayboard“.

## Updates über GitHub

### Einmalig einrichten

Das Repo ist `https://github.com/SpatenBlut/DayboardWin` (privat).

1. **Einen** *fine-grained* Token erstellen – nur zum Lesen
   (https://github.com/settings/personal-access-tokens/new):
   Repository access → *Only select repositories* → `DayboardWin`,
   Repository permissions → *Contents: Read-only*. Dieser Token wird in die App
   eingebaut, damit sie die Releases im privaten Repo sieht. Damit kann
   niemand etwas schreiben.
2. Als Windows-Benutzervariable `DAYBOARD_UPDATE_TOKEN` setzen (Startmenü →
   „Umgebungsvariablen für dieses Konto bearbeiten“). Danach eine neue
   PowerShell öffnen.
3. Eine Version mit eingebauter Update-Quelle bauen und **einmal** installieren:

   ```powershell
   .\release.ps1 -Version 3.0.1 -Upload
   ```

   Dann `Releases\Dayboard-win-Setup.exe` ausführen.

Zum Hochladen braucht es keinen weiteren Token: `release.ps1` verwendet deine
normale GitHub-Anmeldung aus Git (dieselbe wie bei `git push`). Sie bleibt auf
deinem Rechner und kommt nie in die App. Ein anderes Repo lässt sich über die
Variable `DAYBOARD_REPO` einstellen.

### Neue Version veröffentlichen

**`Neues Release.cmd` doppelklicken.** Das Skript nimmt die letzte Version auf
GitHub, zählt sie um eins hoch (3.0.2 → 3.0.3), baut, verpackt und
veröffentlicht. Kein Terminal nötig.

Mit eigener Nummer geht es auch von Hand:
`powershell -ExecutionPolicy Bypass -File .\release.ps1 -Version 3.1.0 -Upload`.

### Für Nutzer

`Dayboard-win-Setup.exe` weitergeben (liegt nach jedem Release unter
`Releases\` und im GitHub-Release). Doppelklick → Dayboard ist installiert,
mit Startmenü- und Desktop-Verknüpfung und Autostart. Die Setup-Datei kann
danach gelöscht werden; Updates holt sich die App selbst. Beim ersten Start
zeigt Windows evtl. „Der Computer wurde durch Windows geschützt“ (die App ist
nicht signiert) → „Weitere Informationen“ → „Trotzdem ausführen“.

Die Versionsnummer muss jedes Mal höher sein. Die installierte App prüft beim
Start und danach alle 30 Sekunden, lädt das Update im Hintergrund und zeigt unten
rechts im HUB „Version 3.0.2 ist bereit – Jetzt neu starten“. Erst der Klick
installiert. In den Einstellungen unter *Info* steht die aktuelle Version und
„Nach Updates suchen“.

Hinweis: Der Lese-Token steckt in der exe und lässt sich daraus auslesen. Er
darf deshalb nur dieses eine Repo lesen können – nie einen Token mit
Schreibrechten oder Zugriff auf andere Repos einbauen.

## Bedienung

| | |
| --- | --- |
| **Panel ziehen** (am Kopf) | Panel hängt am Mauszeiger, die anderen weichen aus; gestrichelter Rahmen = Zielplatz. `Esc` bricht ab. |
| **Doppelklick** auf einen Panel-Kopf | Panel wächst fliessend aufs ganze Fenster, nochmals: zurück |
| **×** im Panel-Kopf | Panel schliessen (das letzte bleibt offen) |
| **Ansicht** (Spalten-Symbol oben) | Panels ein-/ausblenden, Aufteilung 3 × 33 / 50 / 50 / 33 / 66 / 66 / 33, Zoom/Layout zurücksetzen |
| `Strg` + Mausrad, `Strg +` / `Strg -` / `Strg 0` | Panel unter der Maus zoomen (50–200 %) |
| `Strg + R` / `Strg + N` / `Strg + ,` | Aktualisieren / neues Todo / Einstellungen |
| Klick auf den Status-Chip | Status, Kommentar und Antwortvorlagen |
| Rechtsklick auf eine Karte | Browser / App-Fenster, Nummer oder Link kopieren |

Alles zum Layout bleibt in `layout.json` über Neustarts erhalten, ebenso Grösse
und Position des Fensters (`window.json`) und des Ticket-Fensters.

## Entwickeln

```powershell
dotnet build Dayboard -c Debug
```

`HUB_DATA_DIR` verlegt den Datenordner; `DAYBOARD_DATA_DIR` zeigt auf eine Kopie
eines alten Dayboard-Ordners, die beim Start daneben nach `HUB` umgezogen wird.
Zum Testen immer mit einer Kopie arbeiten, nie mit den echten Daten:

```powershell
$env:DAYBOARD_DATA_DIR = "C:\temp\dayboard-test"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333"
.\Dayboard\bin\Debug\net10.0-windows\Dayboard.exe
```

Ein Build aus dem Projektordner ändert weder den Autostart noch sucht er nach
Updates – das tut nur die installierte App.

## Aufbau

```text
Dayboard/
  Host/            Program (Start, Einzelinstanz, Velopack), MainWindow,
                   Bridge (Oberfläche ↔ C#), TicketWindow, Native (Fenster/Win32)
  Core/            Store (Dateien, Sicherung, Log), ConfigService, JiraClient,
                   Notifications, Calendar (Outlook COM, Zeitraum), IcsParser,
                   SystemServices (Autostart, Browser, Übernahme), Updater,
                   LocalAi/LlamaServer/StrataServer (lokale KI, Engine
                   llama.cpp oder Strata), CloudAi (Anbieter mit
                   API-Schlüssel), ChatReply (gestreamte Antworten), ChatStore
  ui/              index.html, css/ und js/ (je eine Datei pro Bereich,
                   z. B. tickets.js, ticket-sort.js, settings-lists.js)
release.ps1        Bauen, verpacken, auf GitHub veröffentlichen
```
