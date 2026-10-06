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
| Notizen, Stati, Todos, Einstellungen, Layout | `%APPDATA%\Dayboard` | **nein** |
| Tägliche Sicherung (30 Tage) | `%APPDATA%\Dayboard\backup` | nein |
| Jira-Anmeldung im Ticket-Fenster | `%LOCALAPPDATA%\Dayboard-WebView2` | nein |
| Programm | `%LOCALAPPDATA%\Dayboard\current` | ja – nur das |

Dieselben Dateien und Formate wie die Electron-Fassung und die macOS-App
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
übernimmt den Autostart-Eintrag „Dayboard“. **Vorher die alte Electron-App
schliessen** – beide gleichzeitig würden in dieselben Dateien schreiben.

## Updates über GitHub

### Einmalig einrichten

1. Auf GitHub ein **privates** Repo anlegen, z. B. `dayboard`.
2. Zwei *fine-grained* Tokens erstellen (GitHub → Settings → Developer settings
   → Personal access tokens → Fine-grained), jeweils **nur für dieses Repo**:
   - **Lese-Token**: Repository permissions → *Contents: Read-only*. Wird in die
     App eingebaut, damit sie die Releases sieht.
   - **Schreib-Token**: *Contents: Read and write*. Nur zum Hochladen, bleibt
     auf deinem Rechner.
3. Als Windows-Benutzervariablen setzen (Startmenü → „Umgebungsvariablen für
   dieses Konto bearbeiten“):

   | Variable | Wert |
   | --- | --- |
   | `DAYBOARD_REPO` | `https://github.com/<konto>/dayboard` |
   | `DAYBOARD_UPDATE_TOKEN` | Lese-Token |
   | `DAYBOARD_GITHUB_TOKEN` | Schreib-Token |

4. Eine Version mit eingebauter Update-Quelle bauen und **einmal** installieren:

   ```powershell
   .\release.ps1 -Version 3.0.0 -Upload
   ```

   Dann `Releases\Dayboard-win-Setup.exe` ausführen.

### Neue Version veröffentlichen

```powershell
.\release.ps1 -Version 3.0.1 -Upload
```

Die Versionsnummer muss jedes Mal höher sein. Die installierte App prüft beim
Start und danach alle 3 Stunden, lädt das Update im Hintergrund und zeigt unten
rechts „Version 3.0.1 ist bereit – Jetzt neu starten“. Erst der Klick
installiert. In den Einstellungen unter *Info* steht die aktuelle Version und
„Nach Updates suchen“.

Hinweis: Der Lese-Token steckt in der exe und lässt sich daraus auslesen. Er
darf deshalb nur dieses eine Repo lesen können – nie einen Token mit
Schreibrechten oder Zugriff auf andere Repos einbauen.

## Bedienung

| | |
| --- | --- |
| **Panel ziehen** (am Kopf) | Panel hängt am Mauszeiger, die anderen weichen aus; gestrichelter Rahmen = Zielplatz. `Esc` bricht ab. |
| **Doppelklick** auf einen Panel-Kopf | Panel füllt das Fenster, nochmals: zurück |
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

`DAYBOARD_DATA_DIR` verlegt den Datenordner – zum Testen immer mit einer Kopie
arbeiten, nie mit den echten Daten:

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
                   SystemServices (Autostart, Browser, Übernahme), Updater
  ui/              index.html, css/app.css, js/ (Module je Bereich)
release.ps1        Bauen, verpacken, auf GitHub veröffentlichen
```
