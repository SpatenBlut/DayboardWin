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
| Notizen, Stati, Todos | `%APPDATA%\HUB\dayboard` | **nein** |
| KI-Chats (je Chat eine Datei) | `%APPDATA%\HUB\chats` | **nein** |
| Chats der Ticket-KI (je Chat eine Datei) | `%APPDATA%\HUB\ticket-ai\chats` | **nein** |
| Eigener Obsidian-Vault der Ticket-KI (deine Notizen, die KI liest nur) | `%APPDATA%\HUB\ticket-ai\vault` | **nein** |
| Gedächtnis der Ticket-KI (gelöste Tickets mit deinen Antworten, nur lokal) | `%APPDATA%\HUB\dayboard\ticket-memory.json` | **nein** |
| Tägliche Sicherung (30 Tage) | `%APPDATA%\HUB\backup` | nein |
| Jira-Anmeldung im Ticket-Fenster | `%LOCALAPPDATA%\Dayboard-WebView2` | nein |
| Lokale KI (llama.cpp, Modelle, Wahl der Engine und Strata-Einstellungen in `ai.json`), Cloud-Anbieter (Schlüssel mit DPAPI verschlüsselt in `ai.json`) | `%LOCALAPPDATA%\HUB\ai` | nein |
| Kopie der Confluence-Seiten für die Ticket-KI (nur lokal, jederzeit neu ladbar) | `%LOCALAPPDATA%\HUB\ticket-ai\knowledge.json.gz` | nein |
| Strata (zweite Engine, eigenes Programm samt Modell – der HUB installiert es nie) | `~/.strata`, `%LOCALAPPDATA%\Strata` (bei Strata) | nein |
| Programm | `%LOCALAPPDATA%\Dayboard\current` | ja – nur das |

Dieselben Dateien und Formate wie die macOS-App (und die frühere Electron-Fassung)
(`config.json`, `todos.json`, `ticket-status.json`,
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
| **Werkzeuge** | Kacheln für Tickets, KI-Chat, Ticket-KI und den Wochenbericht |
| **Desktop** | Rechtsklick auf die freie Fläche öffnet Fenster: Kalender, Tickets, Todos, Termine |
| `Strg + R` / `Strg + ,` | Aktualisieren / Einstellungen |
| Klick auf den Status-Chip | Status, meine Notiz und Vorlagen |
| Notizen im Ticket | mehrere Einträge mit Datum und Herkunft; ✦ KI-Notiz lässt die Ticket-KI einen schreiben |

Grösse und Position des Fensters (`window.json`) und des Ticket-Fensters bleiben
über Neustarts erhalten.

## Websuche im KI-Chat

Mit dem Schalter „Web“ darf ein lokales Modell im Web suchen und Seiten lesen; er gilt
je Chat. Dafür unter *Einstellungen → KI* einen Schlüssel der Brave Search API eintragen.
Das ist ein Webdienst, dein Brave-Browser bleibt unberührt. Cloud-Modelle und die
Ticket-KI nutzen die Suche nie. Suchanfragen gehen an Brave, und gelesene Seiten sehen
deine Adresse; Vertrauliches gehört also nicht in einen Chat mit Web.

## Ticket-KI

Beantwortet Fragen zu Tickets und zur Firmendokumentation, ausschliesslich mit der
lokalen KI. Confluence-Zugang unter *Einstellungen → Verbindungen* eintragen.

Die Grenze steckt im Code: kein Weg zu Cloud-Anbietern, Jira und Confluence nur
lesend (alles ausser GET/HEAD wird blockiert, bevor es das Netz erreicht), und die
KI kann nur lokal Notizen, den eigenen Status, Zusammenfassungen und Todos ändern.
Kommentieren und Senden bleibt bei dir. Details in `doku.md`.

Dazu legt der HUB einen eigenen Obsidian-Vault an (`%APPDATA%\HUB\ticket-ai\vault`,
Schalter unter *Einstellungen → Verbindungen*, standardmässig an). Die Ticket-KI
durchsucht die Markdown-Notizen darin und ändert nichts. In Obsidian öffnest du den
Ordner einmalig mit „Ordner als Vault öffnen“.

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
                   API-Schlüssel), ChatReply (gestreamte Antworten), ChatStore,
                   TicketAi, Knowledge, Confluence, ReadOnlyHttp (Ticket-KI),
                   WebSearch (Websuche im KI-Chat)
  ui/              index.html, css/ und js/ (je eine Datei pro Bereich,
                   z. B. tickets-tool.js, ticket-ai.js, settings-lists.js)
release.ps1        Bauen, verpacken, auf GitHub veröffentlichen
```
