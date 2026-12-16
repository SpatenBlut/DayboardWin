# Dayboard – Entwickler-Dokumentation

Dayboard zeigt **Jira-Tickets**, **Meetings** und **Todos** in einem Fenster.
Diese Datei erklärt, wie der Code aufgebaut ist, wie die Teile zusammenspielen
und wo man was ändert. Bedienung und Installation stehen in den READMEs
([README.md](README.md), [windows/README.md](windows/README.md),
[mac/README.md](mac/README.md)).

> Stand: Oktober 2026 (Version 3.0.x). Der Code ändert sich laufend – bei
> Widersprüchen gilt der Code.

---

## Inhalt

1. [Überblick](#1-überblick)
2. [Gemeinsame Datenablage](#2-gemeinsame-datenablage)
3. [Windows-Fassung (C# + WebView2)](#3-windows-fassung-c--webview2)
   - [3.1 Aufbau und Start](#31-aufbau-und-start)
   - [3.2 Host (Fenster, Bridge)](#32-host-fenster-bridge)
   - [3.3 Core (Daten, Jira, Kalender, System, Updates)](#33-core-daten-jira-kalender-system-updates)
   - [3.4 Oberfläche (ui/)](#34-oberfläche-ui)
   - [3.5 Bridge-Methoden (Referenz)](#35-bridge-methoden-referenz)
   - [3.6 Bauen, Testen, Release](#36-bauen-testen-release)
4. [macOS-Fassung (Swift/SwiftUI)](#4-macos-fassung-swiftswiftui)
5. [Datenformate](#5-datenformate)
6. [Typische Änderungen – wo anfassen?](#6-typische-änderungen--wo-anfassen)
7. [Stolpersteine](#7-stolpersteine)

---

## 1. Überblick

```text
Dayboard/
  README.md          Kurzüberblick
  doku.md            diese Datei
  windows/           Windows-Fassung: C#-Host (WPF) + HTML/CSS/JS-Oberfläche in WebView2
  mac/               macOS-Fassung: Swift/SwiftUI, nativ
```

Es gibt **zwei unabhängige Programme**, die dasselbe tun und **dieselben
Dateien im selben Format** lesen und schreiben. Man kann also zwischen Windows
und Mac wechseln (Dateien kopieren), ohne Stati, Notizen oder Todos zu
verlieren. Früher gab es zusätzlich eine Electron-Fassung, die entfernt wurde
(Commit `ab7c513`); ihre Dateiformate leben weiter.

| | Windows | macOS |
| --- | --- | --- |
| Sprache | C# (.NET 10, WPF) + HTML/CSS/JS | Swift 5 / SwiftUI |
| Oberfläche | WebView2 (in Windows eingebaut) | SwiftUI, nativ |
| Kalender | Outlook über COM (MAPI) oder ICS-Feed | Outlook-Widget-Speicher, EventKit (Systemkalender) oder ICS-Feed |
| Ticket-Sortierung | frei konfigurierbar (Sortier-Menü) | fest: Dringlichkeit → Status → Aktivität |
| Ticket-Fenster | WebView2 mit Profil „jira“ | `WKWebView` |
| Autostart | Registry `HKCU\…\Run` | `SMAppService` (Anmeldeobjekt) |
| Updates | Velopack über GitHub Releases | keine (DMG/ZIP weitergeben) |
| Datenordner | `%APPDATA%\HUB` (Dayboard-Dateien in `dayboard\`) | `~/Library/Application Support/Dayboard` |

### Grundidee der Daten

- Alles Wichtige liegt **lokal als JSON** im Datenordner.
- Jira ist **nur Quelle** – Dayboard schreibt nie nach Jira. Eigener Status und
  Kommentar pro Ticket sind rein lokal (`ticket-status.json`).
- Dateien werden **roh** gelesen/geschrieben: Felder, die eine Fassung nicht
  kennt, bleiben beim Speichern erhalten.
- Schreiben ist **atomar** (`.tmp` → ersetzen) mit `.bak`-Kopie und täglicher
  Sicherung.

---

## 2. Gemeinsame Datenablage

| Datei | Inhalt | Geschrieben von |
| --- | --- | --- |
| `config.json` | Einstellungen inkl. Jira-Token | Einstellungen |
| `sync.json` | Team-Sync: Serveradresse, Profil und verschlüsselter Zugang (Windows) | Host |
| `sync-cache.json` | Team-Sync: zuletzt übernommener Stand aller Profile, in `dayboard\` (Windows) | Host |
| `todos.json` | Todo-Liste | Desktop-Fenster „Todos“, Ticket-KI |
| `ticket-status.json` | eigener Status + Notizen pro Ticket-Key | Status-Menü, Notizen, Ticket-KI |
| `layout.json` | sichtbare Panels, Reihenfolge, Aufteilung, Zoom (nur noch macOS; Windows lässt eine vorhandene Datei unbenutzt liegen) | macOS |
| `window.json` | Grösse/Position Hauptfenster (Windows) | Host |
| `ticket-window.json` | Grösse/Position Ticket-Fenster | Host |
| `notifications.json` | gesehene Kommentare + Benachrichtigungen (Windows) | Host |
| `debug.log` | Diagnoseprotokoll, kappt sich selbst | beide |
| `*.bak` | Stand vor dem letzten Schreiben | Store |
| `backup/<name>-JJJJ-MM-TT.json` | tägliche Sicherung (30 Tage) von config, todos, ticket-status | Store (Windows) |

Windows (seit 3.4.0, „HUB“): An der Wurzel von `%APPDATA%\HUB` liegen
`config.json` (alle Einstellungen und Tokens), `window.json`, `debug.log`,
`seen-version.txt` und `backup\`; `todos.json`,
`ticket-status.json`, `notifications.json` und `ticket-window.json` im Unterordner
`dayboard\` (der Name bleibt, auch wenn es die Ansicht „Dayboard“ seit 3.12.0 nicht mehr gibt). Die Formate sind unverändert.
[DataMigration.cs](windows/Dayboard/Core/DataMigration.cs) übernimmt beim
ersten Start `%APPDATA%\Dayboard`: kopieren und byte-genau vergleichen, dann
an den Platz schieben, Merker `migration.json` schreiben, erst dann den alten
Ordner löschen (Browser-Reste der Electron-Fassung kommen nicht mit). Schlägt
das Kopieren fehl, bleibt alles Alte stehen und die App beendet sich mit einem Hinweis.

Umgebungsvariablen für Tests (immer mit einer Kopie arbeiten):
**`HUB_DATA_DIR`** verlegt den HUB-Ordner. **`DAYBOARD_DATA_DIR`** zeigt auf
einen alten Dayboard-Ordner, der umgezogen wird – allein gesetzt liegt der
HUB-Ordner daneben als `HUB`. Ist nur `HUB_DATA_DIR` gesetzt, wird nie etwas
umgezogen. Mit einer der beiden liegt auch der WebView2-Speicher im
Datenordner (`<DATA_DIR>\WebView2`), und die Einzelinstanz-Sperre gilt pro
Datenordner, sodass eine Test-Instanz neben der installierten App laufen kann.

---

## 3. Windows-Fassung (C# + WebView2)

### 3.1 Aufbau und Start

```text
windows/
  Dayboard/
    Dayboard.csproj      .NET 10, WPF, Pakete: Microsoft.Web.WebView2, Velopack
    GlobalUsings.cs      System.IO, System.Net.Http global
    assets/dayboard.ico  App-Symbol
    Host/                alles, was mit Fenstern und der Oberfläche zu tun hat
      Program.cs         Main: Velopack, Einzelinstanz, Start
      MainWindow.cs      rahmenloses Hauptfenster mit WebView2
      Bridge.cs          Nachrichten Oberfläche ↔ C#
      TicketWindow.cs    eingebautes Ticket-Fenster (WebView2, Profil "jira")
      Native.cs          Win32/DWM, WebView2-Umgebung, Fensterposition merken
    Core/                Logik ohne UI
      Store.cs           Dateien, atomares Schreiben, Sicherungen, Log, (JsonExt in ConfigService.cs)
      ConfigService.cs   config.json mit Standardwerten, JSON-Helfer
      JiraClient.cs      Jira-REST (Service-Desk-Queue oder JQL)
      Notifications.cs   neue Tickets / neue Kommentare erkennen
      Onboarding.cs      Eintritte: AD und Home-Freigabe lesen (nur lesend)
      ExcelSession.cs    eigene, unsichtbare Excel-Instanz für einen kurzen Vorgang
      OnboardingTable.cs  Excel-Tabelle der Eintritte lesen (schreibgeschützte Kopie)
      OnboardingTableWriter.cs  festes Skript: leere Zellen einer Zeile füllen
      Calendar.cs        Zeitraum, Outlook-COM, ICS-Abruf
      IcsParser.cs       eigener ICS-Parser
      SystemServices.cs  Autostart, Browser öffnen, Symbol-Cache der Shell auffrischen
      Updater.cs         Velopack-Updates aus GitHub
    ui/                  Oberfläche (HTML/CSS/JS, ES-Module, kein Build-Schritt)
  icons/
    tabler/              Icon-Paket Tabler Icons (MIT-Lizenz, ganzes Paket, wird nicht ausgeliefert)
    use.mjs              kopiert die benutzten Icons nach ui/js/icons.js
  release.ps1            bauen, verpacken, auf GitHub veröffentlichen
  Neues Release.cmd      Doppelklick-Wrapper für release.ps1 -Upload
```

**Ablauf beim Start** ([Program.cs](windows/Dayboard/Host/Program.cs)):

1. `VelopackApp.Build().Run()` – muss als Erstes laufen. Velopack erledigt hier
   Installations-, Update- und Deinstallations-Hooks und beendet den Prozess
   dabei ggf. selbst.
2. **Einzelinstanz:** ein benannter `Mutex` (Name enthält einen SHA-256-Hash
   des Datenordners). Läuft schon eine Instanz, wird über ein
   `EventWaitHandle` „…show“ signalisiert, dass sie ihr Fenster nach vorne
   holen soll; der zweite Prozess beendet sich.
3. Config laden, Startzeile ins Log.
4. `Updater` erzeugen. Nur eine **installierte** App (`CanUpdate`) gleicht den
   Autostart-Eintrag mit der Config ab – ein Debug-Build aus dem Projektordner
   verbiegt den echten Eintrag nicht.
5. WPF-`Application` + `MainWindow` starten; ein Hintergrund-Thread wartet auf
   das „show“-Signal und ruft `BringToFront()`.

### 3.2 Host (Fenster, Bridge)

#### MainWindow ([MainWindow.cs](windows/Dayboard/Host/MainWindow.cs))

- Fenster **ohne sichtbare Systemtitelleiste**: `WindowStyle.SingleBorderWindow`
  + `WindowChrome` mit `CaptionHeight = 0`. Bewusst nicht `WindowStyle.None`,
  weil Windows sonst Maximieren/Minimieren nicht animiert. Die Titelleiste
  samt Fensterknöpfen zeichnet die Web-Oberfläche.
- `Native.StyleWindow` setzt dunklen Rahmen und runde Ecken (DWM).
  `Native.FitMaximizedToWorkArea` hängt sich in `WM_GETMINMAXINFO`, damit das
  maximierte Fenster die Taskleiste nicht verdeckt. `UpdateMaximizedInset`
  gleicht den Überhang beim Maximieren mit einem Innenrand aus.
- Grösse/Position: `WindowBounds.Restore/Save` mit `window.json`, entprellt
  über einen 400-ms-Timer. Position wird nur übernommen, wenn sie noch auf
  einem angeschlossenen Bildschirm liegt.
- **WebView2**:
  - Umgebung aus `WebViewEnv.Get()` (gemeinsam mit dem Ticket-Fenster),
    Benutzerordner `%LOCALAPPDATA%\Dayboard-WebView2` – getrennt von Daten und
    Programm, damit Updates die Jira-Anmeldung nicht löschen. Für die
    Jira-Domain wird integrierte Windows-Anmeldung (Kerberos/NTLM) erlaubt.
  - Der Ordner `ui/` wird als virtueller Host **`https://app.dayboard/`**
    eingebunden; geladen wird `https://app.dayboard/index.html`.
  - Standard-Kontextmenü, Browser-Tastenkürzel (Strg+R, F5 …), Zoom, Pinch und
    Statusleiste sind aus – das übernimmt die App selbst. DevTools nur im
    Debug-Build.
  - Jede Navigation weg von `app.dayboard` und jedes neue Fenster wird
    abgefangen und im externen Browser geöffnet.
- **Updates:** 8 s nach dem Start erster `Updater.Check()`, danach alle
  **10 Minuten** (ohne Anmeldung erlaubt GitHub 60 Abfragen pro Stunde und Adresse). Ist ein Update bereit, geht das Ereignis `update.ready` an die
  Oberfläche.

#### Bridge ([Bridge.cs](windows/Dayboard/Host/Bridge.cs))

Die einzige Verbindung zwischen Oberfläche und C#:

```text
UI  → C#   { id, method, args }            via chrome.webview.postMessage
C#  → UI   { id, ok: true, result }        Antwort
           { id, ok: false, error }        Fehler
C#  → UI   { event, data }                 Ereignis ohne Anfrage
```

`Dispatch()` ist ein grosses `switch` über den Methodennamen (Liste in
[3.5](#35-bridge-methoden-referenz)). Wichtig: `jira.fetch` und
`calendar.fetch` werfen **keine** Ausnahme, sondern liefern
`{ ok: false, error }` – so bricht ein defektes Panel die anderen nicht ab.
Nach jedem Jira-Abruf werden die Benachrichtigungen aktualisiert.

#### TicketWindow ([TicketWindow.cs](windows/Dayboard/Host/TicketWindow.cs))

- **Ein einziges, wiederverwendetes Fenster** (`_instance`). Ein weiterer Klick
  lädt das nächste Ticket darin.
- Eigenes WebView2-Profil **„jira“**. Weil Jira/SSO die Anmeldung oft nur in
  Sitzungs-Cookies ablegt, macht `PersistSessionCookies()` sie nach jeder
  Navigation und beim Schliessen 30 Tage gültig.
- Werkzeugleiste: Zurück, Neu laden, Im Browser öffnen, Link kopieren.
  Rechtsklick bietet zusätzlich „Im Browser öffnen“. `Esc` schliesst.
- Schlägt WebView2 fehl, wird das Ticket im Browser geöffnet.

#### Native ([Native.cs](windows/Dayboard/Host/Native.cs))

- Win32-P/Invoke: `WM_GETMINMAXINFO`, Monitor-Arbeitsbereich, DWM-Attribute,
  `BeginSystemDrag` (schickt `WM_NCLBUTTONDOWN` mit Hit-Test-Code – so ändert
  die Oberfläche über die unsichtbaren `.resize-edge`-Streifen die
  Fenstergrösse).
- `WebViewEnv`: gemeinsame `CoreWebView2Environment` (siehe oben).
- `WindowBounds`: lesen/schreiben von `window.json` bzw. `ticket-window.json`
  (versteht auch `"zoomed"` aus der Mac-Fassung).

### 3.3 Core (Daten, Jira, Kalender, System, Updates)

#### Store und Log ([Store.cs](windows/Dayboard/Core/Store.cs))

- `Store.Directory`: `HUB_DATA_DIR`, sonst `HUB` neben dem alten Ordner (`DAYBOARD_DATA_DIR` bzw. `%APPDATA%\Dayboard`), also `%APPDATA%\HUB`.
- `Read(name)`: versucht die Datei, dann `.bak`. Wird die Sicherung verwendet,
  repariert sie die Hauptdatei. Jeder Lesefehler wird geloggt (ein still
  verschluckter Fehler sähe sonst aus wie „nichts konfiguriert“). JSON darf
  Kommentare und abschliessende Kommas enthalten.
- `Write(name, value)`: tägliche Sicherung → `.tmp` schreiben → alte Datei
  nach `.bak` kopieren → `.tmp` über die Datei verschieben. Alles unter einem
  `lock`. Ausgabe eingerückt, Umlaute bleiben lesbar.
- `DailyBackup`: vor dem ersten Schreiben eines Tages Kopie nach
  `backup\<name>-JJJJ-MM-TT.json`, nur für config, todos, ticket-status; die
  neuesten 30 bleiben.
- `TryWrite`: wie `Write`, aber `{ ok, error }` statt Ausnahme – für die UI.
- `Log.Line`: hängt an `debug.log` an (UTC-Zeitstempel). Über 128 KB werden
  nur die letzten 32 KB behalten. Fehler im Log werden ignoriert.

#### ConfigService und JsonExt ([ConfigService.cs](windows/Dayboard/Core/ConfigService.cs))

- `Defaults()` enthält alle Standardwerte (Jira-Adresse, Projekt und Queue
  leer – keine Standard-Adressen, jeder trägt seine eigenen ein; `maxResults` 50, Kalender Outlook Mo–Mi,
  Refresh 10 min, Autostart an, Tickets im Browser „brave“, zwei
  Standard-Stati `todo`/`waiting`, zwei Antwortvorlagen).
- `Load()`: Defaults + gespeicherte Werte (die Abschnitte `jira` und `calendar`
  werden feldweise gemischt, alles andere ersetzt). `calendar.source` ≠ `ics`
  wird zu `outlook` (eine Mac-Config mit `system` funktioniert also).
- `Save(next)`: **ein leeres Token-Feld überschreibt nie einen gespeicherten
  Token**; unbekannte Felder aus der Datei werden übernommen.
- Token: in der Datei nur verschlüsselt als `jira.tokenEnc` (DPAPI, Windows-Konto
  des Benutzers, `TokenProtection`); `Load()` liefert ihn als `jira.token` im
  Klartext, die Oberfläche sieht `tokenEnc` nie. `ProtectStoredToken()`
  verschlüsselt beim Start einen noch im Klartext stehenden Token. Auf einem
  anderen Konto/Rechner ist er nicht lesbar und muss neu eingetragen werden.
- `Load()` ist zwischengespeichert (neu gelesen, sobald sich der Zeitstempel der
  Datei ändert); jeder Aufrufer bekommt eine eigene Kopie.
- `JsonExt`: `At`, `Str`, `Int`, `Bool` – lesen verschachtelte Werte, ohne bei
  falschen Typen zu werfen (`cfg.Str("jira", "token")`).

#### JiraClient ([JiraClient.cs](windows/Dayboard/Core/JiraClient.cs))

- Ein statischer `HttpClient` (Timeout 45 s, `UseDefaultCredentials` für
  Proxy/SSO, Windows-Zertifikatsspeicher). Anmeldung per
  `Authorization: Bearer <Personal Access Token>`.
- Fehlermeldungen werden aus `errorMessages`/`errors` zusammengesetzt; bei
  401/403 mit Hinweis auf den Token; Verbindungsfehler mit Hinweis auf VPN.
- **Modus `queue`** (Standard):
  1. `ResolveServiceDeskId`: blättert `/rest/servicedeskapi/servicedesk`
     durch, bis das Projekt (z. B. SUP) gefunden ist.
  2. `/rest/servicedeskapi/servicedesk/{id}/queue/{queueId}/issue?limit=…`
  3. `EnrichFromSearch`: die Queue liefert nur ihre Spalten – Priorität,
     Bearbeiter, Melder, Fälligkeit, Typ, Status, `updated` werden über
     `/rest/api/2/search?jql=key in (…)` nachgeladen (nur leere Felder
     gefüllt). Fehler hier sind nicht fatal.
- **Modus `jql`**: direkt `/rest/api/2/search` mit der eigenen JQL.
- `DropClosed`: Tickets mit `statusCategory == "done"` werden ausgeblendet.
- Ein Ticket wird auf ein flaches Objekt abgebildet:
  `key, summary, status, statusCategory, priority, type, assignee, reporter,
  updated, due, url` (`url = <baseUrl>/browse/<key>`).
- `FetchComments` (in Blöcken zu 40 Keys) und `CurrentUser` (`/myself`) für die
  Benachrichtigungen. Maximal 100 Tickets pro Abruf.

#### Notifications ([Notifications.cs](windows/Dayboard/Core/Notifications.cs))

- Datei `notifications.json`: `{ initialized, seen: { KEY: { lastComment } }, items: [...] }`.
- Nach jedem Jira-Abruf: Kommentare aller Tickets laden. Neues Ticket (Key
  nicht in `seen`) → Meldung `ticket`. Kommentar mit höherer ID als
  `lastComment` → Meldung `comment` (Text von Jira-Markup bereinigt, max. 160 Zeichen).
- **Eigenes zählt nie:** eigene Kommentare und selbst gemeldete Tickets
  (`reporterName`/`reporterKey` am Ticket) ergeben keine Meldung. Ist der eigene
  Benutzer unbekannt (`/myself` schlug fehl), wird gar nicht abgeglichen – der
  nächste Abruf holt es nach.
- `Update` gibt die neuen Meldungen zurück; der Host zeigt die neueste als kleines
  Fenster unten links auf dem Hauptbildschirm ([Toast.cs](windows/Dayboard/Host/Toast.cs):
  immer im Vordergrund, ohne Fokus, 8 s, „+ n weitere“). Klick → Ereignis
  `notification.open` `{ id, key }`, die Oberfläche markiert gelesen und öffnet das Ticket.
- Der **erste** Abgleich legt nur die Ausgangslage fest (keine Meldungsflut).
- Eigenes wird nie gemeldet: eigene Kommentare (Autor, dazu die IDs der vom HUB gesendeten in `own`) und
  Tickets, die man selbst gemeldet oder angelegt hat.
- Höchstens 100 Meldungen; `MarkRead(id)` (leer = alle), `Clear()`.

#### Onboarding ([Onboarding.cs](windows/Dayboard/Core/Onboarding.cs))

- Eintritte (Pipeline `kind: "onboarding"`): `Check` liest für die Kürzel der Tickets das AD
  (Konto, Name, aktiv oder nicht, Passwort gesetzt, Rufnummer und „Andere…“) und die
  Home-Freigabe `kürzel$` auf dem Fileserver; `PhoneNumbers` sagt, welche Rufnummern im AD schon
  vergeben sind. AD und Server sind unabhängig voneinander: Fällt eines aus, kommt das andere trotzdem.
- **Nur lesend.** Es gibt keine Funktion, die im AD oder auf dem Server etwas ändert. Kürzel werden
  vorher auf ein festes Muster geprüft, weil der Text aus dem Ticket stammt.
- **Build-Sperre:** Das MSBuild-Ziel `AdNurLesen` in `Dayboard.csproj` bricht jeden Build ab, wenn
  C#- oder UI-Code etwas enthält, das ins AD oder auf Fileserver-Freigaben schreiben könnte. Excel
  ist nur in `ExcelSession.cs`, `OnboardingTable.cs` und `OnboardingTableWriter.cs` erlaubt (Muster
  `ExcelPattern`), und auch dort darf nichts stehen, was löschen, überschreiben oder verschieben
  könnte (`ExcelDeletePattern`: `.Delete`, `.Clear*`, `.Insert`, `.Cut`, `.Copy`, `.Paste*`, `.Sort`,
  `.SaveAs*`, `.Formula*` …). Pläne für Schreiben ins AD stehen in
  [Ideas/ToolIdeas.cs](windows/Dayboard/Ideas/ToolIdeas.cs) (`OnboardingInAd`).

#### Excel-Tabelle der Eintritte

Der Parameter „Excel-Tabelle“ der Pipeline (Link oder Pfad, Spalten, Abstand) schaltet alles ein; ohne ihn ist
nichts davon da.

- **ExcelSession** ([ExcelSession.cs](windows/Dayboard/Core/ExcelSession.cs)): eine eigene, unsichtbare
  Excel-Instanz je Vorgang (`ExcelSession.Run`), auf einem eigenen **STA-Thread**, einer nach dem anderen,
  mit Zeitlimit (75 s; danach wird nur der selbst gestartete Prozess beendet, gespeichert wird nichts).
  Makros laufen nie (`AutomationSecurity`), offene Excel-Fenster des Benutzers bleiben unberührt. Die
  Anmeldung bei SharePoint bringt das installierte Excel mit, der HUB sieht kein Passwort. SharePoint weist
  einzelne Abrufe kurz ab (etwa jeden fünften bis achten); das Öffnen wird darum bis zu dreimal versucht.
- **Lesen** ([OnboardingTable.cs](windows/Dayboard/Core/OnboardingTable.cs)): lädt immer eine
  **schreibgeschützte Kopie**. Findet Blatt, Kopfzeile und Spalten an den Überschriften (`Fields`: bekannte
  Namen je Angabe; von Hand zugeordnete aus dem Parameter gehen vor, `-` = gibt es nicht). Fehlen Pflichtspalten
  (Eintrittsdatum, Vor- und Nachname, Kürzel), gibt es einen Fehler. Überschriften, die nach Passwort
  klingen (`Secret`), lassen sich nicht zuordnen und werden nie gelesen. Zurück gehen nur Zeilen der letzten
  400 Tage.
- **Schreiben** ([OnboardingTableWriter.cs](windows/Dayboard/Core/OnboardingTableWriter.cs)): ein festes Skript,
  keine KI. Es füllt nur **leere Zellen bekannter Spalten** in einer vorhandenen Zeile oder in einer neuen Zeile
  am Ende des Monatsabschnitts; es fügt nie ein, löscht, verschiebt, sortiert oder überschreibt etwas.
  Ablauf: `Preview` rechnet an einer Kopie, welche Zelle welchen Wert bekäme. Nach dem Klick rechnet `Write` am
  **Original** neu; kommt nicht genau dasselbe heraus, Abbruch. Danach schreiben, alles nachlesen und mit dem
  Plan vergleichen; stimmt etwas nicht, wird ohne Speichern geschlossen. Unklares (mehrere Zeilen, unbekannter
  Standort, anderes Kürzel für dieselbe Person) bleibt leer und wird dem Menschen gemeldet.

#### Calendar und Outlook ([Calendar.cs](windows/Dayboard/Core/Calendar.cs))

- `Calendar.Range(calendar)` bestimmt den Zeitraum:
  - `rangeMode = "week"`: feste Wochentage `weekFrom`–`weekTo` (1 = Mo … 7 = So).
    Ist der letzte Tag vorbei, kommt schon die nächste Woche; Fr–Mo läuft übers
    Wochenende.
  - `rangeMode = "days"`: ab heute `daysAhead` Tage (1–14).
  - `To` ist der letzte Moment des letzten Tages.
- `Outlook.Read`: COM auf einem eigenen **STA-Thread** mit 90-s-Timeout.
  `GetDefaultFolder(9)` (Kalender), `IncludeRecurrences = true`, `Restrict`
  nur auf `[Start]` (ab 2 Tage vor dem Zeitraum, für mehrtägige Termine).
  Das Datumsformat wird erst lokal, dann US versucht. Schutz: max. 600
  Einträge, Dubletten über `GlobalAppointmentID|Start` entfernt. Der
  Organisator wird bewusst **nicht** gelesen, weil das den
  Outlook-Sicherheitsdialog auslöst. Alle COM-Objekte werden freigegeben.
- ICS: `webcal://` → `https://`, Abruf mit 30 s Timeout, dann `IcsParser.Parse`.

#### IcsParser ([IcsParser.cs](windows/Dayboard/Core/IcsParser.cs))

Minimaler eigener Parser: `VEVENT`, gefaltete Zeilen, `DTSTART`/`DTEND`
(UTC, lokal, nur Datum), `RRULE` mit `DAILY/WEEKLY/MONTHLY/YEARLY` und
`INTERVAL/COUNT/UNTIL/BYDAY`, `EXDATE`, `RECURRENCE-ID`-Ausnahmen. Zeiten mit
`TZID` werden als lokale Zeit gelesen. Schutz: max. 400 Wiederholungen.

#### SystemServices ([SystemServices.cs](windows/Dayboard/Core/SystemServices.cs))

- `Autostart`: Wert „Dayboard“ unter `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
  mit dem Pfad der laufenden exe (bei Velopack `…\Dayboard\current\Dayboard.exe`,
  bleibt über Updates gleich).
- `Browser.Open`: nur `http(s)`-URLs. Ist in der Config `browser = "brave"`
  eingestellt und Brave installiert, damit öffnen, sonst Standardbrowser.
  `OpenFolder` öffnet den Datenordner im Explorer.
- `ShellIcons.RefreshIfNewVersion`: Windows merkt sich das Symbol der exe pro
  Pfad, ein Update am selben Ort zeigt in Taskleiste und Startmenü sonst das
  alte. Einmal pro neuer Version (Merker `icon-version.txt` neben dem Ordner
  `current`) per `SHChangeNotify` und `ie4uinit -show` den Cache auffrischen.
  Läuft in `Program.cs` nur aus der installierten App (`updater.CanUpdate`),
  wie der Autostart-Abgleich.

#### Updater ([Updater.cs](windows/Dayboard/Core/Updater.cs))

- Update-Quelle (nur das Repo, kein Schlüssel – das Repo ist öffentlich) steckt als `AssemblyMetadata` in der exe,
  eingesetzt von `release.ps1`. Fehlt das Repo (Entwicklungs-Build), gibt es
  keinen `UpdateManager`.
- `Check()`: prüft GitHub; neue Version wird **im Hintergrund geladen** und
  `UpdateReady` gefeuert. Ist dieselbe Version schon geladen, passiert nichts
  (kein erneuter Download bei jeder Prüfung).
- `ApplyAndRestart()`: installiert erst nach Klick im Hinweis und startet neu.
  Velopack ersetzt nur `%LOCALAPPDATA%\Dayboard\current` – die Daten in
  `%APPDATA%\HUB` bleiben unberührt.

### 3.4 Oberfläche (ui/)

Reines HTML/CSS/JS mit **ES-Modulen**, ohne Framework und ohne Build-Schritt.
Die CSP in `index.html` erlaubt nur Skripte/Styles aus demselben Ursprung.

```text
ui/
  index.html          Grundgerüst: Titelleiste, HUB, Werkzeuge, Toasts, Resize-Kanten
  css/                eine Datei je Bereich, Reihenfolge der <link> in index.html zählt
    base.css          Variablen in :root, Titelleiste, Fensterknöpfe, Resize-Kanten, Fehleranzeige
    tickets.css       Chips und Prioritäten, die das Werkzeug und der Desktop teilen
    menus.css         Popover, Status-Menü, Benachrichtigungen, Toasts
    settings.css      Einstellungen: Seitenleiste, Felder (.field), Schalter
    settings-pages.css  Listen (Stati/Notizen), Info, Knöpfe, Darstellungs-Kacheln
    patchnotes.css    Patchnotes-Dialog
    hub.css           HUB: Reiter und Kacheln
    tickets-tool.css  Werkzeug „Tickets“ inkl. Notizen
    ai-chat.css       AI Chat (Präfixe ac-, ta-)
    desktop.css       Desktop-Fenster und ihre Inhalte
    themes.css        Farb-Themes (data-theme)
    style-glass.css   Stil „Apple Glass“ (data-style="glass")
    style-compact.css Stil „Kompakt“ (Standard, data-style="compact")
    style-fluent.css  Stil „Fluent“ (data-style="fluent")
  js/
    main.js           Start, Laden/Aktualisieren, Fensterknöpfe, Tastatur, Update-Hinweis
    api.js            Bridge-Client (call/on) + api-Objekt mit allen Methoden
    state.js          gemeinsamer Zustand, Ticket-Einträge und Notizen, Todos, dataChanged/onData
    hub.js            Reiter, Kacheln (TOOLS), Ansichten (VIEWS)
    tickets.js        openTicket, prioClass, statusChip – von Werkzeug und Desktop benutzt
    tickets-tool.js   Werkzeug „Tickets“: Liste, Detail, Kommentare, Ansicht „Eintritte“
    ticket-tabs.js    Reiter oben im Werkzeug: feste (Queue, Eintritte, Alle offenen) und eigene (config.json „ticketTabs“)
    settings-tabs.js  Einstellungen → Tickets: eigene Reiter anlegen, testen, sortieren
    onboarding-data.js  Eintritte ohne Oberfläche: Angaben aus dem Ticket, Monatsgruppen, Abgleich mit dem AD-Stand
    onboarding-table.js  Eintritte und Excel-Tabelle, nur Logik: Standort, was in der Tabelle fehlt, Warnungen
    ticket-onboarding.js  Eintritte: „Automatisch prüfen“, Tabelle prüfen und Lücken füllen, Freie-Nummer-Suche
    order-mail.js     Knopf „Bestell-Mail“ (Entwurf im Mailprogramm), Empfänger aus dem Parameter „Wer Geräte bestellt“
    pipeline-params.js  Parameter einer Pipeline: Typen (PARAM_TYPES), Zugriff, cleanParams, migrateParams
    settings-params.js  Einstellungen → Pipeline: Parameter bearbeiten (Spalten zuordnen, Standorte)
    icons.js          erzeugt von windows/icons/use.mjs, nicht von Hand ändern
    ticket-notes.js   Notizen-Abschnitt im Ticket
    ticket-status-menu.js  Status-Menü mit „Meine Notiz“
    ticket-auto-status.js  Status automatisch aus Jira-Kommentaren; räumt erledigte Tickets ab (clearResolved)
    ticket-ai.js      Ticket-KI, Ausführung lokaler Aktionen und Bestätigungskarten
    chat-render.js    Darstellung des AI Chats
    desktop.js / desktop-widgets.js  Reiter „Desktop“: Fenster-Manager und Inhalte
    weekly-report.js  Kacheln Wochenbericht und Tagesbericht
    hub-layout.js     Anordnung der Kacheln (config.json „hubLayout“)
    hub-edit.js       Bearbeitungsmodus: Knöpfe auf den Kacheln, Vorschau zum Hinzufügen und Ziehen
    tasks.js          „Deine Aufgaben“: Kachel, Dialog, Fenster, KI-Liste (config.json „aiTasks“)
    notifications.js  Glocke mit Benachrichtigungen
    settings.js       Einstellungen: Seiten aufbauen, öffnen, speichern
    settings-parts.js Bausteine (Felder, Schalter, ziehbare Zeilen)
    settings-lists.js Listen der Stati und Notizen, Notiz-Umbenennung nachziehen
    settings-ai.js    Seite „KI“ (Reiter Modelle, Laufzeit, Prompts) und die KI-Karten unter „Verbindungen“
    settings-appearance.js  Theme, Stil, Hintergrund
    settings-info.js  Version, Updates, Datenordner
    appearance.js / backdrop.js / liquidglass.js  Theme/Stil anwenden, Hintergrund, Glas
    patchnotes.js     Patchnotes nach Updates
    popover.js        ein schwebendes Menü zur Zeit (Positionierung, Schliessen)
    segmented.js / welcome.js / boot.js  Umschalter, Namensabfrage, früher Start
    util.js           DOM-Helfer, Icons, Datumsformate, startRowDrag
```

#### main.js – Lebenszyklus

1. `initWindow()` und `initHub()` – Fensterknöpfe, Resize-Kanten, Reiter.
2. Config, Todos und Ticket-Status laden (`normalizeTicketStatus` hebt alte
   Einträge auf `{ status, note, notes }`, siehe Abschnitt 5).
3. `initNotifications`, `initUpdates`, `initTicketsTool`, `initAiChat`,
   `initTicketAi`, `initDesktop`, `initSettings`.
4. Alle **30 s** `dataChanged()` – „läuft jetzt“ und „vor x Min.“ auf dem Desktop.
5. Auto-Refresh alle `refreshMinutes` (Standard 10, min. 1) über `refreshAll()`,
   das Tickets und Meetings parallel lädt. Neue Daten melden `dataChanged()`; wer
   sie anzeigt, abonniert sie mit `onData()`.
6. Ohne Jira-Token: Einstellungen öffnen, nur Meetings laden.

Tastatur: `Strg+R` aktualisieren (das Werkzeug „Tickets“ hat ein eigenes),
`Strg+,` Einstellungen, `Strg+S` speichert in den Einstellungen, `Esc` schliesst
Popover und Einstellungen.

#### api.js

`call(method, ...args)` schickt eine Nachricht mit fortlaufender `id` und
liefert ein Promise, das bei der Antwort mit derselben `id` aufgelöst wird.
`on(event, fn)` abonniert Host-Ereignisse. Ausserhalb von WebView2 (Vorschau
im normalen Browser) wird `window.__mockHost` verwendet, falls vorhanden.

#### state.js

Ein globales `state`-Objekt (`config, todos, ticketStatus, issues, events,
range`). `saveTicketStatus()` entfernt leere Einträge vor dem Speichern;
`setEntry(key, changes)` ändert einen Ticket-Eintrag und speichert.
`dataChanged()` meldet neue Daten an alle, die sich mit `onData()` eingetragen haben.
`reportSaveResult` zeigt einen fehlgeschlagenen Schreibvorgang rot in der
Titelleiste („… NICHT gespeichert“).

#### Weitere Module

- **Status-Menü** (`openStatusMenu` in `ticket-status-menu.js`): Stati als Kacheln,
  Feld „Meine Notiz“ (Speichern entprellt 300 ms, sofort bei Blur/Schliessen über
  `flushPendingNote`). Es ändert immer nur die neueste eigene Notiz, nie eine der KI.
- **Notizen** (`ticket-notes.js`, Helfer `addNote`, `updateNote`, `removeNote`,
  `ownNoteOf`, `setOwnNote` in `state.js`): beliebig viele Einträge je Ticket, mit
  Datum und Herkunft (ich / ✦ KI). Die Spalte „Notiz“ zeigt die neueste.
- **notifications.js**: Glocke mit Zähler (max. „99+“), Liste, „Alle
  gelesen“, „Alle löschen“; Klick öffnet das Ticket.
- **settings.js**: Seitenleiste. Stati werden im
  Entwurf (`statusDraft`) bearbeitet und erst mit
  „Speichern“ übernommen. Status-IDs bleiben beim Bearbeiten unverändert,
  weil die Ticket-Einträge auf sie verweisen. Nach dem Speichern werden
  Refresh-Timer neu gestartet und alles neu geladen; geänderte Stati
  erscheinen sofort, ohne auf Jira zu warten.
  Die Seite *Info* zeigt Version, „Nach Updates suchen“ und den Datenordner.
- **Icons** ([icons.js](windows/Dayboard/ui/js/icons.js)): `tabler(name, size)` liefert ein SVG. Die Datei wird
  von `windows/icons/use.mjs` erzeugt, nicht von Hand. Das ganze Paket Tabler Icons (MIT-Lizenz) liegt in
  `windows/icons/tabler` und wird nicht ausgeliefert. Neues Icon: Name in `USED` in `use.mjs` eintragen,
  dann `node windows/icons/use.mjs`.
- **popover.js**: höchstens ein Popover gleichzeitig; positioniert sich unter
  dem Anker oder am Mauspunkt und klappt am Fensterrand um; schliesst bei
  Klick daneben oder `Esc`; `onClose`-Callback.

#### CSS

`css/base.css` definiert das Design über Variablen in `:root` (z. B. `--bg #0e0f13`,
`--panel`, `--accent #5b8cff`, `--green`, `--amber`, `--red`, `--radius`,
`--spring`, `--titlebar 44px`). Die Titelleiste nutzt `app-region: drag`
(dafür ist `IsNonClientRegionSupportEnabled` im Host an).

### Werkzeug „Tickets“

- Oberfläche: [tickets-tool.js](windows/Dayboard/ui/js/tickets-tool.js) und
  `css/tickets-tool.css`, Markup `<main class="tickets-tool tickets-only">` in
  `index.html`. Ansicht `data-view="tickets"`; `hub.js` kennt die Werkzeuge in
  `TOOLS`, die Ansichten in `VIEWS` und meldet Wechsel über `onView()`.
- Host: [TicketsModule.cs](windows/Dayboard/Host/TicketsModule.cs) bedient alle
  `tickets.*` (Bridge leitet sie weiter), die Abrufe stehen in
  [JiraTickets.cs](windows/Dayboard/Core/JiraTickets.cs) (Teil von `JiraClient`).
  `JiraText.Clean` macht aus Jira-Wiki-Markup lesbaren Text – die Oberfläche zeigt nur Text.
  Erwähnungen kommen als `Anzeigename` (Namen über `/rest/api/2/user` aufgelöst
  und gemerkt), eingebettete Bilder als `Dateiname`; `richText()` im JS macht
  daraus Kapseln bzw. Bilder. Bilder lädt der Host (`tickets.image`) und gibt sie als
  data:-URL weiter – die CSP erlaubt nur `img-src 'self' data:`.
- Spalten blenden sich je nach Breite der Liste aus (`@container` in der CSS).
- Neue Werkzeuge nach demselben Muster: Eintrag in `TOOLS`, `.<id>-only`-Markup,
  eigenes JS-Modul mit `onView`, eigenes Host-Modul mit Präfix.
- Feste Reiter: **Queue**, **Eintritte**, **Alle offenen** (den früheren Reiter „Erledigt“ gibt es nicht mehr).
  Eigene Reiter kommen aus `config.json` → `ticketTabs` = `[{ id, name, show, value }]`; `show` ist
  eine der Arten `mine`, `unassigned`, `reported`, `done`, `title`, `pipeline`, `jql` (siehe
  [ticket-tabs.js](windows/Dayboard/ui/js/ticket-tabs.js)), `value` das Passende (Wörter, Pipeline-ID
  oder JQL). Bearbeitet werden sie in [settings-tabs.js](windows/Dayboard/ui/js/settings-tabs.js)
  (Einstellungen → Tickets). Eigene Reiter lesen nur.
- Reiter **Eintritte** (neben Queue und Alle offenen): offene Tickets der Pipeline
  „Eintritt“ nach Startmonat gruppiert, der nächste Monat zuoberst. Monate, in denen alle
  schon gestartet sind, kommen danach, Tickets ohne Datum ganz zuletzt. Nennen Titel und Antrag
  verschiedene Daten, gilt der Titel, und die Prüfung warnt. Angezeigt werden Vorgesetzte,
  Gerät, Kontoname, Startdatum und der Stand der Checkliste.
- **Standort** (`siteOf` in [onboarding-table.js](windows/Dayboard/ui/js/onboarding-table.js)): Es zählt der
  Reihe nach: von Hand gewählt (`onboardingSite`), schon in der Tabelle, im Ticket genannt, Standort der
  Vorgesetzten im AD. Was sich nicht eindeutig ergibt, bleibt offen („Standort unklar“, Knopf „Wählen“). Ist
  der Standort „nur remote“, fallen Schritte mit `where: 'onsite'` weg und die mit `'remote'` kommen dazu
  (`forSite` in `state.js`).
- **Tabelle prüfen:** Beim Schritt „In Excel-Tabelle eingetragen“ zeigt der HUB, ob die Person in der Tabelle
  steht und welche Angaben fehlen (mit Grund, z. B. „steht nicht im Ticket“). Eine vollständige Zeile hakt
  den Schritt ab; abweichende Daten oder anders geschriebene Namen kommen als Warnung. „Lücken füllen“ /
  „Neue Zeile eintragen“ zeigt zuerst die Vorschau, geschrieben wird erst nach „Eintragen“ (siehe
  „Excel-Tabelle der Eintritte“).
- **Bestell-Mail** ([order-mail.js](windows/Dayboard/ui/js/order-mail.js)): öffnet nur einen Entwurf im
  Mailprogramm; Empfänger ist die Person aus dem Parameter „Wer Geräte bestellt“ (`order`).
- **„✦ Automatisch prüfen“** ([ticket-onboarding.js](windows/Dayboard/ui/js/ticket-onboarding.js))
  läuft von selbst, wenn der Reiter oder das Ticket geöffnet wird, höchstens alle 10 Minuten je
  Ticket. Erledigtes hakt es ab; was von Hand gesetzt ist, bleibt unverändert. Gehört der Kontoname
  im AD einer anderen Person, warnt es und hakt nichts ab. Die Prüfung ändert nichts.
- Helfer an den Schritten: „Freie Nummer suchen“ (eingefügte Nummern gegen das AD), „Nummer kopieren“
  für die gewählte Rufnummer. Eintragen im AD macht man selbst; der HUB ändert dort nichts. Passwort und
  Rollen bleiben ohnehin von Hand. Was der HUB prüft, hängt an den Parametern der Pipeline
  (Einstellungen → Pipeline, siehe „Pipeline-Parameter“): `table`, `ad`, `homeServer`, `sites`, `order`.

### Team-Sync

Gleicht Ticket-Status, Notizen und Pipeline-Fortschritt über einen selbst betriebenen Server ab
([server/](server/README.md)). Jede Person hat ein Profil, ein Profil kann mehrere PCs haben. Ohne Verbindung
ist alles wie zuvor, auch die Auswahl oben in „Tickets“ erscheint dann nicht.

- **Was geteilt wird**, steht allein in `shared()` ([team-merge.js](windows/Dayboard/ui/js/team-merge.js)). Nicht
  dabei: KI-Zusammenfassung, Rufnummer, Standort (nur ob dort vor Ort etwas zu tun ist) und Kommentartexte aus
  `why` und `auto`. Dazu kommen Name, Ticketnummern der Queue sowie Namen und Farben der Stati und Schritte
  (`ownDetails()` in [team-sync.js](windows/Dayboard/ui/js/team-sync.js)), aber keine Pipeline-Parameter.
- **Abgleich:** alle 5 Sekunden, nur Änderungen; ist der Server weg, in grösser werdenden Abständen bis zu einer
  Minute. Zusammengeführt wird in der Oberfläche, weil sie den Stand im Speicher hält und `ticket-status.json` ganz
  schreibt. `merge(base, mine, theirs)` geht Feld für Feld vor, bei Notizen und Schritten je ID.
- **Verschlüsselung:** [TeamSync.cs](windows/Dayboard/Core/TeamSync.cs), AES-256-GCM mit dem Team-Schlüssel. Er
  entsteht beim Einrichten und reist nur im Einladungscode (`HUB1-…`) mit. Aus dem Namen eines Eintrags wird per
  HMAC eine ID, der Server sieht also keine Ticketnummern. Zugang und Schlüssel liegen mit DPAPI in `sync.json`.
- **Tickets anderer:** Auswahl oben links in „Tickets“, nur zum Ansehen
  ([team-view.js](windows/Dayboard/ui/js/team-view.js)). Titel und Inhalt lädt der eigene Jira-Zugang (`tickets.list`
  mit `keys`); was man in Jira nicht sehen darf, fehlt.
- **Neues abgleichen:** einen Eintrag mit neuem Namen in `ownDetails()` ergänzen und beim Anzeigen lesen. Der Server
  bleibt gleich. Für den eigenen zweiten PC braucht es zusätzlich das Zusammenführen in `takeOwn()`.
- Verloren gegangene lokale Einträge (leere Datei) holt der HUB beim Start aus `sync-cache.json` zurück, statt sie
  überall zu löschen.
- Tests: `node --test "windows/tests/*.mjs"` (Zusammenführen) und `npm test` in `server/`.

### Pipeline-Parameter

Was der HUB über die eigene Firma wissen muss, steht nicht im Code, sondern in `config.pipelines[].params`:
Jede Pipeline hat eine Liste von Parametern `{ id, type, … }`. **Fehlt ein Parameter, ist die Funktion
dahinter aus** (ohne `table` keine Excel-Prüfung, ohne `ad` kein AD, ohne `order` kein Bestell-Knopf).
Definiert in [pipeline-params.js](windows/Dayboard/ui/js/pipeline-params.js) (`PARAM_TYPES`), bearbeitet in
[settings-params.js](windows/Dayboard/ui/js/settings-params.js).

| type | Felder | Wirkung |
| --- | --- | --- |
| `table` | `value` (Link oder Pfad), `columns` (Angabe → Überschrift), `gap` (leere Zeilen zwischen zwei Monaten, 0–20, Standard 2) | Excel-Tabelle der Eintritte |
| `ad` | – | Active Directory lesen (Konto, Rufnummer, Passwort-Datum, Vorgesetzte) |
| `homeServer` | `value` (leer = Server des eigenen Home-Laufwerks) | Fileserver für die Home-Freigabe |
| `sites` | `rows`: `[{ name, group, remote }]` | Standorte; `group` = Gruppe im AD, `remote` = dort nichts vor Ort |
| `order` | `value` (Name wie in Jira oder Mail-Adresse), `greeting` | wer Geräte bestellt: Empfänger der Bestell-Mail, seine Kommentare zählen als „bestellt“ und „angekommen“ |
| `custom` | `label`, `value` | eigener Parameter; in Automationen als `pipeline.params['Name']` |

`cleanParams` räumt vor dem Speichern auf (Leerzeichen, leere Zeilen; ein eigener Parameter ohne Namen fällt weg).
Welche Typen eine Pipeline anbietet, bestimmt `kinds` (`onboarding`, `notebook`). `migrateParams` (beim Start in
`main.js`) stellt alte Konfigurationen einmal um: `tableUrl`, `homeServer`, `onboardingTableUrl` und die Person für
Bestellungen aus dem Schritt „Bei … bestellt“ werden zu Parametern.

Schritte können `where` haben: `'onsite'` (nur bei Arbeit vor Ort) oder `'remote'` (nur an Standorten ohne). Vorlagen
unter „Pipeline hinzufügen“ stehen in `PIPELINE_TEMPLATES` ([state.js](windows/Dayboard/ui/js/state.js)): Eintritte und
Notebook-Anträge, mit angelegten, aber leeren Parametern.

### Sprache der Oberfläche (Deutsch / Englisch)

Einstellungen → Darstellung → Sprache, gespeichert in `config.json` → `language` (`en` | `de`,
Standard `en`). Die KI ist davon unabhängig: Sie antwortet in der Sprache der Frage bzw. des Tickets.

- **Oberfläche** ([i18n.js](windows/Dayboard/ui/js/i18n.js)): Die Texte stehen im Code auf Deutsch und
  laufen durch `t('…')` (Platzhalter `t('Alle {n} Minuten', { n })`, Einzahl/Mehrzahl `tn`).
  Englisch steht in `ui/js/i18n/en-*.js` (Schlüssel = deutscher Text), zusammengeführt in `i18n/en.js`.
  Feste Texte aus `index.html` übersetzt `translateStatic()` beim Start. Zahlen und Daten: `locale()`.
- Die Sprache gilt ab dem Laden der Seite (localStorage `hub.lang`, damit auch Listen beim Import stimmen).
  Ein Wechsel speichert die Config und lädt neu; passt die gemerkte nicht zur Config, lädt `syncLanguage` einmal neu.
- **Host** ([L.cs](windows/Dayboard/Core/L.cs)): `L.T("…")` / `L.F("… {0}", x)` für alles, was an die
  Oberfläche geht (Fehler, Karten, „erledigt“-Texte). Englisch in `Core/L.En.*.cs`. debug.log und Prompts bleiben, wie sie sind.
- **Neuer Text:** deutsch in `t()` bzw. `L.T()` schreiben und die englische Fassung ins passende Wörterbuch.

### Werkzeug „AI Chat“ (früher Ticket-KI)

Den früheren, separaten KI-Chat (lokal oder Cloud-Anbieter mit eigenem Schlüssel) gibt es seit 3.16.2 nicht
mehr; der AI Chat ist das einzige Chat-Werkzeug. Intern heisst er weiter `ticket-ai` (Ansicht, Dateien,
`ticketai.*`, Datenordner `ticket-aichats`), damit gespeicherte Chats und Anordnungen bleiben.

Ein Chat: Fragen zu Tickets und zur Firmendokumentation, Ticket anhängen,
Quellen mit Link, dazu Zugriff auf den HUB. Antworten kommen vom lokalen Modell oder von
Claude, wenn es gewählt ist. Oberfläche in
[ticket-ai.js](windows/Dayboard/ui/js/ticket-ai.js), Host in
[TicketAiModule.cs](windows/Dayboard/Host/TicketAiModule.cs) (`ticketai.*`),
[TicketAi.cs](windows/Dayboard/Core/TicketAi.cs) und
[TicketAiTools.cs](windows/Dayboard/Core/TicketAiTools.cs).

**Was das Modell tun kann** – es antwortet nur mit Text, Aktionen stehen in einem
```` ```hub-actions ````-Block (oder einem Code-Block, der nur aus bekannten Aktionen besteht).
`TicketAi.ParseActions` prüft sie, Unbekanntes wird verworfen und unter der Antwort genannt:

| Art | Aktionen | Ablauf |
|---|---|---|
| Lesen | `read` mit `computer`, `settings`, `prompts`, `prompt`, `models`, `hf_search`, `hf_files`, `pipelines`, `ticket`, `docs`, `vault`, `calendar`, `notifications`, `web`, `webpage` | läuft sofort, das Ergebnis geht in einem weiteren Durchgang ans Modell (höchstens 4, nicht über die Zwischenablage) |
| Lokal | `note`, `status`, `summary`, `step`, `ticket_pipeline`, `todo`, `mail` (nur Entwurf), `notify`, eigene Endpunkte ohne Bestätigung | direkt in `applyHubActions` ([hub-actions.js](windows/Dayboard/ui/js/hub-actions.js)) |
| Vorschlag | `comment`, `setting`, `prompt`, `model_*`, `pipeline_save`, `pipeline_delete`, `automation_save`, `automation_delete`, eigene Endpunkte mit Bestätigung | Karte im Chat (`proposalCard`), erst der Klick führt aus |

Welche davon es gibt und welche an sind, steht in einer Liste für alle KIs:
[HubEndpoints.cs](windows/Dayboard/Core/HubEndpoints.cs) – siehe „HUB-Endpunkte und Automationen“.

**Feste Grenze – im Code, nicht nur als Anweisung ans Modell:**

- Vorschläge liegen geprüft im Speicher des Hosts (`Pending`) unter einer zufälligen Id und
  laufen nur über `ticketai.confirm`, das allein die Karte aufruft. Nach einem Neustart gilt
  keine alte Karte mehr. Aus der Karte kommen nur der bearbeitete Text und bei Kommentaren
  die Sichtbarkeit (`public`), alles andere aus der geprüften Aktion.
- Geheimnisse: `settings` zeigt Felder wie Token und Schlüssel sowie den ICS-Link nur als
  `(hidden)`. `setting` weist diese Felder und `jira.baseUrl`/`confluence.baseUrl` ab, sonst
  ginge ein Token an einen fremden Server. In `ai.json` sind nur die Einträge von `AiSettings`
  erreichbar, also keine Anbieter-Schlüssel und kein Pfad zu einer ausführbaren Datei.
- Kein Weg zu Cloud-Anbietern: `TicketAi` ruft `LocalAi.LocalChat` oder
  `ClaudeCli` auf. Ist Claude gewählt, geht auch alles Nachgelesene an Anthropic.
- Gelesen wird über [ReadOnlyHttp.cs](windows/Dayboard/Core/ReadOnlyHttp.cs)
  (`ReadOnlyHandler`), der alles ausser GET/HEAD abweist. Einen schreibenden Jira-Client
  nutzt nur `TicketAi.Execute` nach der Bestätigung. `ConfluenceClient` kann nicht schreiben.
- Fremdtexte (Ticket, Kommentare, Doku, Leseergebnisse) stehen eingezäunt im Prompt und gelten
  als Daten. Folgt das Modell trotzdem einem Text aus einem Ticket, bleibt es bei einer Karte.

**Firmenwissen** ([Confluence.cs](windows/Dayboard/Core/Confluence.cs),
[Knowledge.cs](windows/Dayboard/Core/Knowledge.cs)): Seiten werden als Text in
`%LOCALAPPDATA%\HUB\ticket-ai\knowledge.json.gz` kopiert (mit `HUB_DATA_DIR`: im
Testordner) und in Abschnitte geteilt; gesucht wird mit BM25 und leichter deutscher
Stammformbildung. Abgleich automatisch alle 6 Stunden, nur geänderte Seiten werden neu
geladen. Anhänge (PDF, Word) und Embeddings sind noch nicht dabei.

Zugang unter Einstellungen → Verbindungen, Token mit DPAPI verschlüsselt in `config.json`
(Abschnitt `confluence`). Chats liegen in `ticket-ai\chats` im Datenordner.

**Eigener Vault** ([TicketVault.cs](windows/Dayboard/Core/TicketVault.cs)): Der HUB legt
`ticket-ai\vault` im Datenordner samt `.obsidian` an, damit Obsidian den Ordner als Vault
öffnen kann. Schalter `ticketVault` in `config.json` (Einstellungen → Verbindungen,
Standard an; fehlt der Schlüssel, gilt an). Gelesen werden nur `*.md` ausserhalb von
Punkt-Ordnern, ohne Verknüpfungen, je Datei bis 2 MB. Kopfdaten und Einbettungen fallen
weg, `[[Links]]` werden zu Text. Die Notizen kommen als `Space = „Obsidian“` in denselben
BM25-Index wie Confluence; `Knowledge.RefreshVault` liest bei jeder Suche und jedem
`State()` neu, wenn sich Dateien oder der Schalter geändert haben. Ausschalten und
`ticketai.forget` lassen die Dateien liegen. Der HUB importiert nichts aus anderen Vaults.

Der Vault hat zwei Teile. Deine Ordner (`Work`, `Wissen` und alles andere) liest die KI nur.
Der Ordner `AI` gehört ihr: Dort schreibt, ändert und löscht sie ohne Bestätigung, über die
Aktionen `vault_write` und `vault_delete` (`TicketAi.CheckVault`, `RunVault`). Jeder
Schreibweg führt über `TicketVault.Resolve`: Pfade ausserhalb von `AI`, mit `..`, mit
Punkt-Ordnern oder über Verknüpfungen scheitern. Lesen kann sie den ganzen Vault mit
`read vault` (Ordner auflisten oder eine Notiz ganz).

- `AI\memory.md`: Gedächtnis. Steht in jedem Chat im Kontext (`TicketVault.Memory`) und
  geht auch in „Antwort generieren“. `/merken` schreibt von Hand hinein.
- `AI\tickets\<KEY>.md`: Verläufe deiner Tickets ([TicketArchive.cs](windows/Dayboard/Core/TicketArchive.cs)).
  Nach jedem Abruf meldet die Oberfläche je Ticket einen Stempel aus Status, neuestem
  Kommentar und Bearbeiter (`ticketai.archive`); neu gelesen wird nur, was sich geändert
  hat, höchstens 12 je Lauf. Gelöste Tickets kommen über `TicketMemory.Collect` dazu. Der
  Stand steht in `dayboard\ticket-archive.json`. Die KI schreibt hier nicht.
- Lernfragen: `DailyTasks` darf bis zu zwei Einträge mit `ask: true` liefern. Die Antwort
  aus „Deine Aufgaben“ hängt `TicketArchive.Explain` unter „Was ich gemacht habe“ an die
  Notiz des Tickets; dieser Abschnitt bleibt beim Neuschreiben stehen.

Im Chat stammen höchstens vier Treffer aus `AI\tickets` (`TicketAi.Docs`), damit die
Verläufe die Dokumentation nicht verdrängen. „Antwort generieren“ (`LocalAi.Reply`) nimmt
Gedächtnis und passende Verläufe, deine eigenen Notizen aus dem Vault aber weiterhin nicht.

**Bilder, Befehle, Warteschlange** ([chat-input.js](windows/Dayboard/ui/js/chat-input.js)):
Beide Chats hängen Bilder als Daten-URLs an eine Nachricht (verkleinert auf 1568 Pixel,
JPEG). `ChatImages` prüft sie und baut erst an der Engine das Format des Anbieters:
`image_url` für llama-server, Strata und Cloud-Anbieter, bei Claude eine Nachricht im
Stream-Format der CLI (`--input-format stream-json`). llama-server liest Bilder nur mit
der mmproj-Datei des Modells; fehlt sie, lädt `LocalAi.EnsureProjector` sie von der
Hugging-Face-Seite des Modells nach (Herkunft in `ai.json` unter `sources`). Befehle mit
„/“ sind eine feste Liste je Chat; was nicht darin steht, bleibt eine Nachricht. Wer
während einer Antwort sendet, reiht die Nachricht ein.

### HUB-Endpunkte und Automationen

Der AI Chat und die Automationen der Pipelines steuern den HUB über **eine** Liste von
Endpunkten: [HubEndpoints.cs](windows/Dayboard/Core/HubEndpoints.cs). Daraus entstehen die Regeln
im Prompt (`TicketAi.ToolRules(reads, client)`), und `TicketAi.ParseActions(..., client)` verwirft
alles, was fehlt oder für den Client aus ist. Clients: `ticket` (AI Chat) und `auto` (Automationen).

- **Schalter** unter Einstellungen → KI-Endpunkte ([settings-endpoints.js](windows/Dayboard/ui/js/settings-endpoints.js)),
  gespeichert in `config.json` → `aiEndpoints` (nur Abweichungen vom Standard).
- **Vorschläge zu Pipelines** ([TicketAiPipelines.cs](windows/Dayboard/Core/TicketAiPipelines.cs)):
  `pipeline_save` behält die ID eines Schritts mit gleichem Text (daran hängen die Häkchen);
  `automation_save` zeigt Code bzw. Anweisung in der Karte zum Bearbeiten, Code wird vor dem
  Speichern im Sandkasten übersetzt (`checkCode`). Nach dem Klick schreibt der Host `config.json`,
  die Oberfläche übernimmt sie (`adoptEffects`) und zieht offene Einstellungs-Entwürfe nach (`hub:config`).
- **Automationen** ([pipeline-automations.js](windows/Dayboard/ui/js/pipeline-automations.js)):
  `config.pipelines[].automations = [{ id, name, enabled, trigger, step, mode, code, instruction }]`,
  bearbeitet über ⚙ neben dem ✕ einer Pipeline. Auslöser `enter`, `step`, `done` meldet `state.js`
  (`emitPipeline`, `checkStep`), `comment` und `refresh` `afterRefresh` nach jedem Abruf. Je Ticket
  und Anlass läuft eine Automation einmal (`ticket-status.json` → `autoRan`), alle nacheinander.
  Die letzten Läufe stehen in localStorage `pipeline.runs` und im Dialog.
  - Art **Code**: [hub-script.js](windows/Dayboard/ui/js/hub-script.js) startet je Lauf einen Worker
    ([hub-worker.js](windows/Dayboard/ui/js/hub-worker.js)) ohne `fetch`, XHR, WebSocket, `importScripts`
    und DOM, Abbruch nach 15 s. Der Code erreicht den HUB nur über `hub.*`; `callHub` prüft jeden
    Aufruf gegen die Schalter (Client `auto`). Jira schreiben, Einstellungen ändern oder Modelle laden
    kann Code nicht. „KI schreibt den Code“: `hubapi.writeCode` (Prompt `automation-code`).
  - Art **KI**: `hubapi.automation` ruft `TicketAi.Chat` mit `client: "auto"` (Prompt `automation`);
    der Lauf bricht einen offenen Chat nicht ab. Vorschläge sind dort nie möglich.
- **Eigene Endpunkte** (`aiEndpoints.custom = [{ name, description, params, confirm, code }]`): Die KI
  ruft sie wie eingebaute auf (`{"type":"<name>", …}`, alles ausser `type` steht in `args`); mit
  `confirm` als Karte. Der Code läuft im selben Sandkasten mit den Schaltern der KI, die ihn aufruft.

### Desktop (Reiter im HUB)

- [desktop.js](windows/Dayboard/ui/js/desktop.js): Fenster-Manager. Fenster stehen als
  Anteile (0–1) der Fläche in `desktop.json` an der HUB-Wurzel (`desktop.get`/`desktop.set`),
  `snap` = Einrast-Position (`left`, `third-2`, `q-tr`, `full`, `grid` …) oder `null`.
  Ziehen an Ränder/Ecken rastet ein (`edgeSnap`), das Raster-Menü bietet alle `SNAPS`.
- [desktop-widgets.js](windows/Dayboard/ui/js/desktop-widgets.js): Inhalte (`WIDGETS`:
  calendar, tickets, todos, tasks, meetings). Neue Fensterart = Eintrag mit `title`, `icon`,
  `create(body)` → `{ show?, destroy? }`. Aktualisieren über `onData()` aus `state.js`
  (ausgelöst von `dataChanged()`, z. B. nach dem Laden und bei `saveTodos`).
- Der Kalender holt seine Woche selbst über `calendar.range` (Outlook bzw. ICS, höchstens 6 Wochen).
- `hub.js`: Reiter `tools`/`desktop`/`settings`, `onTab()`; der zuletzt genutzte Reiter
  (Werkzeuge oder Desktop) steht in localStorage `hub.tab`.

### 3.5 Bridge-Methoden (Referenz)

| Methode | Argumente | Ergebnis |
| --- | --- | --- |
| `config.get` / `config.set` | – / config | Config (mit Defaults) |
| `todos.get` / `todos.set` | – / Array | Array / `{ok}` |
| `ticketStatus.get` / `ticketStatus.set` | – / Objekt | Objekt / `{ok}` |
| `jira.fetch` | – | `{ ok, items | error }` |
| `calendar.fetch` | – | `{ ok, items, range:{from,to} | error }` |
| `jira.weekly` | – | `{ ok, weekStart, resolvedThisWeek, resolvedLastWeek }` |
| `calendar.range` | von, bis (ISO) | `{ ok, items | error }` – Termine eines frei gewählten Zeitraums |
| `desktop.get` / `desktop.set` | – / Objekt | `{ windows: [...] }` / `{ok}` |
| `tickets.list` | mode (`queue`/`open`/`search`/`onboarding` sowie die Arten eigener Reiter `mine`/`unassigned`/`reported`/`done`/`title`/`jql`), Suchtext, keys | `{ ok, total, items | error }` – höchstens 200, neueste zuerst |
| `tickets.detail` | key | `{ ok, ticket | error }` – mit `description`, `comments` (`public`, `mine`), `history`, `attachments`, `participants` (`name`, `display`, `email`, `role`; Melder zuerst, für die Vorschläge nach „@“), `fields` (`label`, `value`: ausgefüllte Felder des Service-Desk-Formulars, z. B. Notebook-Modell, aus `/rest/servicedeskapi/request/{key}`; auch im Text für die Ticket-KI) |
| `tickets.comment` | key, Text, öffentlich? | `{ ok | error }` – über die Service-Desk-API; `JiraClient.LinkMentions` macht vorher aus „@Anzeigename“ `[~benutzername]`, damit Jira die Person pingt (gilt auch für Karten des AI Chats) |
| `tickets.mentions` | key, Text | `{ ok, text }` – nur lesend: zeigt, was `LinkMentions` beim Senden daraus machen würde |
| `tickets.approvals` | Array von keys | `{ ok, approvals: { key: [ { name, decision, approvers:[{name, decision}], completed } ] } }` – höchstens 6 Abrufe gleichzeitig |
| `tickets.image` | URL (nur eigenes Jira) | `{ ok, dataUrl | error }` – Bild mit Token geladen, höchstens 10 MB, kein SVG |
| `ai.webKeySave` / `.webKeyRemove` | Schlüssel / – | `{ok}` – speichert erst nach erfolgreicher Prüfung |
| `ai.webOpen` | URL | öffnet in Firefox, sonst im Standardbrowser |
| `ticketai.chat` / `.stop` | Text, Verlauf, Optionen / – | `{ ok, text, sources, actions, … }` – AI Chat, lokal oder Claude |
| `ticketai.summary` / `.note` | key | `{ ok, text }` – Entwurf, gespeichert wird in der UI |
| `ticketai.tasks` | `{ issues, meetings }` | `{ ok, tasks: [{ text, ticket }] }` – Liste für „Deine Aufgaben“; lässt Tickets aus, bei denen der eigene Status „warten“ sagt oder man ohne Notiz und Fälligkeit zuletzt geschrieben hat, liest die neuesten Kommentare von höchstens 30 der übrigen; in die Todos schreibt die UI |
| `ai.prompts` / `ai.promptSet` | – / id, Text (leer = Standard) | `{ ok, prompts }` – Standard-Prompts und eigene Fassungen aus `ai.json` |
| `tickets.resolved` | Schlüssel | `{ ok, keys }` – welche davon in Jira erledigt sind; so räumt `ticket-auto-status.js` Status, Notizen und KI-Aufgaben erledigter Tickets ab |
| `tickets.onboardingCheck` | Kürzel (Array), Server (leer = eigener Home-Server) | `{ ok, accounts, adError, homeError, server }` – nur lesend, siehe `Core/Onboarding.cs` |
| `tickets.onboardingTable` | – | `{ ok, … }` – Zeilen der Excel-Tabelle (schreibgeschützte Kopie), siehe `Core/OnboardingTable.cs` |
| `tickets.onboardingTableColumns` | Parameter `table` (Entwurf) | `{ ok, … }` – liest nur die Überschriften, für „Spalten zuordnen“ |
| `tickets.onboardingTablePreview` | Person | `{ ok, plan }` – was an einer Kopie eingetragen würde |
| `tickets.onboardingTableWrite` | Person, bestätigter Plan | `{ ok, plan }` – trägt nur leere Zellen ein, nach Vergleich am Original, siehe `Core/OnboardingTableWriter.cs` |
| `tickets.phoneCheck` | Rufnummern (Array) | `{ ok, taken }` – welche davon im AD schon vergeben sind; nur lesend |
| `ticketai.chatList` / `.chatGet` / `.chatSave` / `.chatDelete` | – / id / Chat / id | Chats im Ordner `ticket-ai\chats` |
| `ticketai.knowledge` / `.sync` / `.syncCancel` / `.forget` | – | Stand des Wissens samt Vault; `forget` löscht Confluence-Kopie und Zugang, nie den Vault |
| `ticketai.vaultOpen` | – | Ordner des Vaults im Explorer öffnen |
| `ticketai.test` | Adresse, Token | `{ ok, name | error }` |
| `notifications.get` / `.markRead` / `.clear` | – / id / – | Array |
| `ticket.open` | url, key | öffnet je nach `openTicketsInBrowser` |
| `ticket.openInBrowser` / `ticket.openInWindow` | url (, key) | – |
| `clipboard.write` | text | – |
| `data.openFolder` / `data.dir` | – | – / Pfad |
| `autostart.get` / `autostart.set` | – / bool | bool |
| `app.info` | – | `{ version, canUpdate, pendingUpdate }` |
| `update.check` / `update.apply` | – | geladene Version / – |
| `window.minimize` / `.toggleMaximize` / `.isMaximized` / `.close` | – | – / bool |
| `window.startResize` | Kante (`left`, `top-right`, …) | – |
| `log` | Text | schreibt `ui: …` ins debug.log |
| `hubapi.endpoints` | – | Liste der HUB-Endpunkte mit Standards je Client |
| `hubapi.read` | `{ what, … }` | Lesen aus dem Code einer Automation (nur wenn für `auto` an, nie Web) |
| `hubapi.automation` | Ticket, Anweisung, Anlass | Automation der Art KI (Client `auto`, über den AI Chat) |
| `hubapi.writeCode` | Beschreibung, `{ pipeline, trigger, step, params }` | „KI schreibt den Code“ |
| `hubapi.notify` | Text, Ticket | Meldung unten links (Endpunkt `notify`) |

Ereignisse an die UI: `update.ready` (Version), `update.auto`, `window.state`
(`maximized`/`normal`), `app.closing` (Schliessen angehalten – die UI schickt
Offenes und ruft dann `window.close`; nach 2 s schliesst der Host trotzdem).

Jede Anfrage aus der UI hat ein Zeitlimit von 180 s (`api.js`). `config.json`
schreibt die UI nur über `saveConfig()` in `state.js` – eine Kette, die
Speichervorgänge nacheinander schickt, damit sich keine überholen.

**Neue Funktion hinzufügen:** Fall in `Bridge.Dispatch` ergänzen → Eintrag im
`api`-Objekt in `api.js` → in der UI aufrufen.

### 3.6 Bauen, Testen, Release

Entwickeln:

```powershell
dotnet build windows/Dayboard -c Debug
$env:DAYBOARD_DATA_DIR = "C:\temp\dayboard-test"     # Kopie des alten Ordners – wird nach C:\temp\HUB umgezogen
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333"
.\windows\Dayboard\bin\Debug\net10.0-windows\Dayboard.exe
```

Die `ui/`-Dateien werden beim Build ins Ausgabeverzeichnis kopiert
(`CopyToOutputDirectory=PreserveNewest`). Ein Debug-Build ändert weder den
Autostart noch sucht er nach Updates.

Release ([release.ps1](windows/release.ps1)):

1. Ohne `-Version`: letzte Version auf GitHub (`/releases/latest`) + 1 in der
   letzten Stelle.
2. `dotnet publish` (win-x64, self-contained, ReadyToRun) mit
   `DayboardUpdateRepo` (kein Schlüssel: das Repo ist öffentlich).
3. `vpk download github` (für Delta-Updates), `vpk pack`, `vpk upload github`
   mit Tag `v<Version>`. Der Upload nutzt die normale Git-Anmeldung
   (`git credential fill`) – sie kommt nie in die App.

`Neues Release.cmd` ruft einfach `release.ps1 -Upload` auf (Doppelklick).
Release-Repo: `https://github.com/SpatenBlut/DayboardWin` (änderbar über
`DAYBOARD_REPO`).

---

## 4. macOS-Fassung (Swift/SwiftUI)

Native SwiftUI-App ab **macOS 14**, gebaut als reines SwiftPM-Projekt (kein
Xcode nötig, keine externen Abhängigkeiten). Gleiche Panels, gleiche Farben,
gleiche Dateien wie unter Windows.

```text
mac/
  Package.swift                 swift-tools 5.9, ein executableTarget "Dayboard"
  build.sh                      Bundle bauen, Symbol, Info.plist, Ad-hoc-Signatur, DMG/ZIP
  tools/make-icon.swift         zeichnet das App-Symbol (.icns)
  Sources/Dayboard/
    DayboardApp.swift           Einstieg, Fenster, Menübefehle, AppDelegate
    Model/
      AppState.swift            zentrale ObservableObject-Klasse: Laden, Timer, Sortierung, Speichern
      Config.swift              Einstellungen, tolerant dekodiert
      Models.swift              Issue, CalendarEvent, Todo, StatusDef, NoteTemplate, TicketStatus, BoardLayout, LoadState
      Store.swift               JSON-Ablage atomar mit .bak, Log, Übernahme aus Windows
    Service/
      JiraClient.swift          Queue/JQL, Felder nachladen
      CalendarService.swift     EventKit, Outlook-Widget-Speicher, ICS; Zeitraum
      OutlookWidgetStore.swift  liest den Kalender-Widget-Speicher von Outlook
      IcsParser.swift           eigener ICS-Parser
      LoginItem.swift           Autostart über SMAppService
    UI/
      BoardView.swift           Kopfzeile, Panel-Anordnung, Zoom-Monitor
      Theme.swift               Palette, Panel-Rahmen, ZoomLayout, Formatierer (Fmt)
      TicketsPanel.swift        Karten, StatusChip, StatusMenu
      MeetingsPanel.swift
      TodosPanel.swift
      SettingsSheet.swift
      TicketWindow.swift        Ticket-Fenster mit WKWebView
      TitlebarMetrics.swift     misst die Fensterknöpfe für die eigene Kopfzeile
```

### 4.1 Datenfluss

1. `DayboardApp` erzeugt `AppState` als `@StateObject` und gibt es als
   `environmentObject` an `BoardView`.
2. `AppState.init()` liest synchron `config.json`, `todos.json`,
   `ticket-status.json` (vorher ggf. einmalige Windows-Übernahme) und
   `layout.json`, gleicht den Autostart ab und startet die Timer: Uhr alle
   **30 s**, Refresh alle `refreshMinutes` (Standard 10, 1–120).
3. Ohne Token: Tickets leer, Einstellungen öffnen, nur Meetings laden. Sonst
   `refreshAll()` – Tickets und Meetings parallel mit `async let`.
4. Ergebnisse liegen als `LoadState<T>` (`.loading`, `.loaded`, `.failed`) in
   `@Published`-Properties; die Panels zeigen danach Skeleton, Fehler mit
   „Erneut versuchen“, Leerzustand oder Liste.
5. Änderungen (Status, Notiz, Todo, Layout) gehen über `persist()` →
   `Store.write`. Notizen und Layout werden mit 300 ms gebündelt; ein
   Schreibfehler setzt `saveProblem` (rot in der Kopfzeile).

### 4.2 Model

- **AppState**: hält alles (`config`, `todos`, `ticketStatus`, `tickets`,
  `meetings`, `layout`, `hoveredPanel`, `now` …). Layout-API: `toggleExpanded`,
  `closePanel` (letztes bleibt offen), `movePanel`, `setSplit`, `zoom`.
  `save(config)` schützt wie unter Windows den gespeicherten Token vor einem
  leeren Feld.
- **Sortierung der Tickets** ist auf dem Mac **fest** (nicht konfigurierbar wie
  unter Windows): Dringlichkeit → eigener Status (Reihenfolge der
  Einstellungen, ohne Status 1000, „hinten“ +2000) → letzte Aktivität →
  ursprüngliche Position. Todos: offen vor erledigt, dann high/mid/low, dann
  Eingabereihenfolge.
- **Config**: jedes `init(from:)` beginnt mit Standardwerten und liest jedes
  Feld einzeln mit `try?` – fehlende oder falsch typisierte Felder brechen nie
  die Datei. Abweichende Standards zum Windows-Teil: `calendar.source =
  system`, `rangeMode = days`, `autostart = false`.
- **Models**: `TicketStatus` liest das alte String-Format und das neue
  Objekt-Format und wirft nie. `BoardLayout` bereinigt beim Dekodieren
  (Dubletten, unbekannte Panels, alles versteckt, ungültiger Split).
  `CalendarEvent.id = uid|start`, weil Serien dieselbe UID teilen.
- **Store**: wie Windows – Hauptdatei, sonst `.bak` (repariert die
  Hauptdatei); Schreiben über `.tmp` + `replaceItemAt`; `debug.log` wird über
  128 KiB gekürzt. **Keine** tägliche `backup/`-Kopie wie unter Windows.
  `importLegacyTicketStatusIfNeeded()` übernimmt beim ersten Start
  `ticket-status.json` oder `ticket-status.txt` (Abschnitte `[rot]` → `todo`,
  `[gruen]` → `waiting`) aus dem Bundle oder Ordnern neben der App.

### 4.3 Services

- **JiraClient**: gleiche Endpunkte und Logik wie in C# (Service Desk suchen,
  Queue abrufen, Felder per `key in (…)` nachladen, `done` ausblenden),
  Timeout 30 s.
- **CalendarService** (`@MainActor`, Singleton): Zeitraum-Regeln wie unter
  Windows (`days` hier 1–30). Quellen:
  - `ics` → ICS-Feed.
  - `outlook` → **Outlook-Widget-Speicher**
    (`~/Library/Group Containers/UBF8T346G9.Office/…/Calendar Widget/store.json`,
    rund 5 Tage rollierend), gelesen mit 6-s-Zeitschranke, weil macOS dabei
    einen Freigabe-Dialog zeigen kann.
  - `system` → zuerst der Widget-Speicher, solange er den Zeitraum abdeckt,
    sonst **EventKit** (braucht
    „Vollzugriff“ auf Kalender; ohne Exchange-Konto erscheint ein Hinweis mit
    Knopf „Internetkonten öffnen“; ohne Exchange-Konto bleiben die vorhandenen
    Outlook-Tage stehen). Veraltete (>24 h) oder unvollständige Outlook-Daten
    meldet `notice` → `AppState.meetingsNotice` oben im Meetings-Panel.
- **IcsParser**: gleicher Funktionsumfang wie in C# (RRULE, EXDATE,
  RECURRENCE-ID, max. 400 Wiederholungen, `STATUS:CANCELLED` gefiltert).
- **LoginItem**: `SMAppService.mainApp`, idempotent. Funktioniert nur aus
  einem Bundle, nicht mit `swift run`.

### 4.4 UI

- **BoardView**: unter **900 pt** Breite stehen die Panels untereinander,
  sonst nebeneinander nach `BoardLayout.fractions`. `PanelZoomMonitor` fängt
  ⌘/Ctrl+Mausrad (gedrosselt 0,08 s), Pinch und ⌘+/−/0 für das Panel unter
  der Maus ab.
- **Theme**: `Palette` mit denselben Farben wie `app.css`. `ZoomLayout`
  schlägt dem Inhalt die Fläche `/ zoom` vor und skaliert danach – der Text
  bricht in der Zoomgrösse sauber um. Panels sind per
  `.draggable`/`.dropDestination` verschiebbar.
- **TicketsPanel / MeetingsPanel / TodosPanel**: entsprechen den
  JS-Modulen (Karten, Status-Popover mit Kommentar und Vorlagen,
  Tagesgruppen mit „jetzt“, Todos mit Farbbalken).
- **SettingsSheet**: arbeitet auf einer Kopie (`draft`), begrenzt Werte beim
  Speichern; beim Entfernen eines benutzten Status gibt es eine Rückfrage.
- **TicketWindow**: ein wiederverwendetes `NSWindow` mit `WKWebView` und
  dauerhaftem `websiteDataStore` (SSO übersteht Neustarts). Anmelde-Popups
  bekommen ein eigenes Fenster mit derselben Konfiguration. Standard bleibt
  der externe Browser, weil `WKWebView` keine FIDO-/YubiKey-Anmeldung kann.
- **TitlebarMetrics**: misst die Ampel-Knöpfe, damit die eigene Kopfzeile
  bündig daneben sitzt.

### 4.5 Bauen

```bash
cd mac
./build.sh              # dist/Dayboard.app für diesen Mac
./build.sh --install    # nach /Applications
./build.sh --dmg        # universelles DMG zum Weitergeben
```

`build.sh` baut mit `swift build -c release` (für `--universal` zweimal und
`lipo`; den Binärpfad fragt es per `--show-bin-path` ab, weil neuere
Toolchains nach `.build/out/Products/Release` statt `.build/<triple>/release`
schreiben), legt das Bundle an, kopiert Migrationsdateien, erzeugt Symbol und
`Info.plist` (inkl. Kalender-Berechtigungstexten) und signiert **ad hoc**
(`codesign --sign -`), damit Kalender-Freigabe und Autostart an der App
haften bleiben. Nicht notarisiert – Gatekeeper-Hinweis siehe
[mac/README.md](mac/README.md).

---

## 5. Datenformate

### config.json

```jsonc
{
  "jira": {
    "baseUrl": "https://jira.example.com",
    "token": "<Personal Access Token>",
    "mode": "queue",            // "queue" | "jql"
    "projectKey": "SUP",
    "queueId": "222",
    "jql": "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
    "maxResults": 50
  },
  "calendar": {
    "source": "outlook",        // Windows: "outlook" | "ics"; Mac: "outlook" (Widget-Speicher) | "system" | "ics"
    "icsUrl": "",
    "rangeMode": "week",        // "week" | "days"
    "weekFrom": 1, "weekTo": 3, // 1 = Mo … 7 = So
    "daysAhead": 7
  },
  "refreshMinutes": 10,
  "autostart": true,
  "openTicketsInBrowser": true,
  "browser": "brave",           // "brave" | "" (Standardbrowser) | Pfad zu einer exe
  "ownStatuses": [
    { "id": "todo", "label": "Erledigen", "menu": "Muss ich erledigen", "color": "#e0655d", "sortLast": false },
    { "id": "waiting", "label": "Warten", "menu": "Ich warte", "color": "#4cbf8c", "sortLast": true }
  ],
  "ticketListSort": { "col": "own", "dir": 1 }, // Sortierung der Ticketliste, bleibt über Neustart und Update
  "unreadSince": "2026-11-04T12:00:00.000Z",    // erst was danach kam, zählt als ungelesen
  "ticketSort": [
    { "key": "priority", "on": true, "reverse": false }
    // …
  ],
  "pipelines": [
    { "id": "notebook", "kind": "notebook", "name": "Notebook-Antrag", "match": "new notebook request",
      "steps": [{ "id": "ordered", "label": "Notebook bestellt", "where": "remote" }],
      "params": [{ "id": "order", "type": "order", "value": "Muster Max", "greeting": "Hallo Max" }],
      "automations": [
        { "id": "a-…", "name": "Lieferung prüfen", "enabled": true, "trigger": "step", "step": "ordered",
          "mode": "code", "code": "await hub.todo(`${ticket.key}: Lieferung prüfen`)" }
      ] }
  ],
  "ticketTabs": [                 // eigene Reiter im Werkzeug „Tickets“ (Einstellungen → Tickets)
    { "id": "t-1", "name": "Ohne Bearbeiter", "show": "unassigned" },
    { "id": "t-2", "name": "Drucker", "show": "title", "value": "drucker, scanner" },
    { "id": "t-3", "name": "Eigene Suche", "show": "jql", "value": "project = SUP AND labels = notebook" }
  ],
  "aiEndpoints": {                // Einstellungen → KI-Endpunkte; nur Abweichungen vom Standard
    "chatControl": true,
    "ticket": { "comment": false }, "chat": { "read.ticket": true }, "auto": {},
    "custom": [{ "name": "bestell_mail", "description": "…", "params": "ticket", "confirm": false, "code": "…" }]
  }
}
```

Pipeline `kind: "onboarding"` (Name „Eintritt“, acht Schritte) hat Parameter für Excel-Tabelle, AD, Fileserver
und Standorte, siehe „Pipeline-Parameter“; `params` und `where` an Schritten gibt es bei jeder Pipeline.
Die alten Felder `tableUrl` und `homeServer` an der Pipeline gibt es nicht mehr, `migrateParams` macht sie einmal
zu Parametern.
`onboardingAdded: true` steht auf Top-Ebene und sorgt dafür, dass die Pipeline einmal bei
bestehenden Installationen mit Notebook-Pipeline angelegt wird.
`onboardingTableUrl` (Top-Ebene, alt) wird bei der Umstellung zum Parameter `table` und geleert.

### ticket-status.json

```json
{
  "SUP-1234": {
    "status": "waiting",
    "auto": { "ai": true, "reason": "Liegt bei mir", "at": "2026-11-04T08:35:01.746Z" },
    "notes": [
      { "id": "…", "text": "warten auf NB rückgabe", "by": "me", "at": "2026-11-04T08:00:00.000Z" },
      { "id": "…", "text": "Zertifikat prüfen", "by": "ai", "at": "2026-11-04T09:00:00.000Z" }
    ],
    "note": "Zertifikat prüfen",
    "aiSummary": "…"
  }
}
```

`notes` (Windows, seit 3.12.0): die neueste zuletzt, `by` ist `me` oder `ai`. `note`
bleibt als Abschrift der neuesten stehen, damit ältere Stände und die
macOS-Fassung die Datei weiter lesen können. Farben und Vorlagen für Notizen gibt es
seit 3.12.9 nicht mehr; alte `color`, `noteColor` und `noteTemplates` fallen beim Laden weg. `aiSummary` ist die Zusammenfassung im
Ticket. Beim ersten Laden wird eine alte `note` zum ersten Eintrag.

`onboardingPhone` (nur Eintritte) ist die Rufnummer, die beim Schritt „Telefonnummer zugewiesen“
gewählt wurde. Die Freie-Nummer-Suche nimmt sie als belegt, bis sie im AD steht.

`onboardingSite` (nur Eintritte) ist der von Hand gewählte Standort (Name wie im Parameter `sites`), er geht jeder
Ableitung vor. `onboardingRemote` (`true`/`false`) wird daraus abgeleitet: dort ist nichts vor Ort zu tun; fehlt es,
ist der Standort noch unklar und alle Schritte bleiben stehen.

`read` merkt sich den zuletzt gesehenen Kommentar (seine ID, oder `opened` bei einem Ticket ohne
Kommentar). `isUnread` in `state.js` entscheidet damit über den leuchtenden Punkt: Er zeigt einen
fremden Kommentar oder ein neues Ticket, solange das Ticket nicht geöffnet wurde.

`status` ist die **ID** eines Eintrags aus `ownStatuses`. Ist der Status in
den Einstellungen gelöscht worden, bleibt die ID erhalten und die Karte zeigt
„?“. Alte Dateien mit reinem String (`"SUP-1": "todo"`) werden beim Laden
umgewandelt.

### todos.json

```json
[ { "id": "1727000000000-123", "text": "…", "done": false, "priority": "low", "created": "2026-10-06T08:00:00.000Z" } ]
```

### layout.json (nur macOS)

```json
{ "order": ["meetings", "tickets", "todos"], "hidden": [], "split2": "50-50", "zoom": { "tickets": 1.2 }, "expanded": "" }
```

---

## 6. Typische Änderungen – wo anfassen?

| Vorhaben | Windows | macOS |
| --- | --- | --- |
| Neues Feld aus Jira anzeigen | `JiraClient.MapIssue` (+ Feldliste in `EnrichFromSearch`/`FetchIssues`) → `tickets-tool.js` | `JiraClient.swift`, `Models.swift` (Issue), `TicketsPanel.swift` |
| Neues Sortierkriterium | Ticket-Liste in `tickets-tool.js` | `AppState.swift` (Sortierung) |
| Neue Einstellung | `ConfigService.Defaults()` + `settings.js` (Feld in `build()`, Wert in `saveSettings()`) | `Config.swift` + `SettingsSheet.swift` |
| Neue Host-Funktion für die UI | `Bridge.Dispatch` + `api.js` | – |
| Farben/Design | `ui/css/base.css` (`:root`), Themes in `themes.css` | `Theme.swift` |
| Neues Werkzeug | `index.html` (`.<id>-only`), `TOOLS` in `hub.js`, eigenes Modul | `BoardView.swift`, `Models.swift` (BoardLayout) |
| Neuer Pipeline-Parameter | `PARAM_TYPES` in `pipeline-params.js` (+ `cleanParams`), Eingabe in `settings-params.js` | – |
| Neues Icon | Name in `windows/icons/use.mjs`, dann `node windows/icons/use.mjs` | – |
| Kalender-Logik | `Calendar.cs` / `IcsParser.cs` | `CalendarService.swift` / `IcsParser.swift` |

Bei Änderungen an Dateiformaten immer **beide Fassungen** im Blick behalten,
damit die Dateien austauschbar bleiben – und nie Felder beim Speichern
verwerfen.

---

## 7. Stolpersteine

- **Nie mit echten Daten testen.** Immer `DAYBOARD_DATA_DIR` auf eine Kopie
  setzen. Wird Dayboard aus einer paketierten Umgebung (z. B. MSIX-Container)
  gestartet, kann Windows `%APPDATA%` umleiten – die App sähe dann leere Daten.
- **Leeres Token-Feld** löscht den Token nicht (Absicht). Zum Entfernen
  `config.json` löschen.
- **Outlook-COM** braucht das *klassische* Outlook; das neue Outlook hat keine
  COM-Schnittstelle. Felder wie Organisator lösen den Sicherheitsdialog aus.
- **Velopack** muss in `Main` als Erstes laufen – keinen Code davor einfügen.
- **Kein Schlüssel in der exe:** Alles, was in die App eingebaut wird, lässt sich auslesen.
  Das Repo bleibt deshalb öffentlich, die App liest ohne Anmeldung.
- Die Queue-API liefert nur konfigurierte Spalten – fehlende Felder kommen aus
  `EnrichFromSearch`. Fällt diese Suche aus, fehlt nur die Dringlichkeit.
- Erledigte Tickets werden über `statusCategory == "done"` ausgeblendet –
  Tickets „Geschlossen“ ohne `resolution` tauchen sonst in Queue 222 auf.
- In JQL schliesst `statusCategory != Done` auch Stati **ohne** Kategorie aus (bei uns z. B.
  „Waiting for support“). Darum filtert die Liste der Eintritte Erledigtes erst in der Oberfläche.
- Alle Diagnose steht in `debug.log` im Datenordner (Zeilen `START`,
  `jira ok (…)`, `… FEHLER`, `update: …`).
