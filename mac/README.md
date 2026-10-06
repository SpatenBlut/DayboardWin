# Dayboard für macOS

Leichtgewichtiges Dark-Mode-Dashboard für den Arbeitstag: Jira-Tickets aus der
SUP-Service-Desk-Queue, die eigenen Termine und lokale Todos in einem Fenster.

Native Fassung in Swift und SwiftUI – keine
Runtime, kein Chromium, ein einzelnes Programm von rund 2 MB.

## Bauen

Es braucht **kein Xcode**, die Command Line Tools genügen
(`xcode-select --install`):

```bash
./build.sh
```

Ergebnis: `dist/Dayboard.app`. Meldet das Terminal „Permission denied“ (die
Datei kam ohne Ausführungsrecht an, z. B. aus einem ZIP), geht es genauso mit
`bash build.sh` – oder einmalig `chmod +x build.sh`.

| Schalter | Wirkung |
| --- | --- |
| *(keiner)* | schneller Build nur für diesen Mac |
| `--run` | danach starten |
| `--install` | nach `/Applications` kopieren |
| `--universal` | Intel **und** Apple Silicon in einem Bundle |
| `--dmg` | Weitergabe-Image `dist/Dayboard-<version>.dmg` (universal) |
| `--zip` | Weitergabe-Archiv `dist/Dayboard-<version>.zip` (universal) |

## Installieren

```bash
./build.sh --install
```

Danach liegt sie als `/Applications/Dayboard.app` und lässt sich normal aus dem
Launchpad oder per Spotlight starten. Der Pfad ist wichtig: macOS bindet sowohl
die Kalender-Freigabe als auch den Autostart-Eintrag an den Ort der App. Wird sie
später verschoben, fragt macOS erneut nach dem Kalender, und der Autostart muss
einmal aus- und wieder eingeschaltet werden.

Beim ersten Start aus einem neuen Ort fragt macOS nach dem Kalenderzugriff –
einmal **Erlauben**, dann bleibt es so.

## Tickets öffnen

Ein Klick auf eine Karte öffnet das Ticket im **Standardbrowser**. Das ist die
Voreinstellung, weil `WKWebView` keine Sicherheitsschlüssel unterstützt: Eine
Anmeldung mit FIDO/YubiKey ist im eingebauten Fenster grundsätzlich nicht
möglich (Apple gibt die WebAuthn-Schnittstelle nur Safari selbst). Mit einer
Authenticator-App klappt es dort, mit Schlüssel nicht.

Wer das eingebaute Fenster bevorzugt: *Einstellungen → System →* Haken bei
„Tickets im Standardbrowser öffnen" entfernen. Das Fenster merkt sich Grösse und
Position, hält die Anmeldung über Neustarts und hat rechts in der Titelzeile
einen Knopf **Im Browser öffnen** – der Ausweg, wenn doch ein Schlüssel-Login
fällig wird. Beide Wege stehen ausserdem im Rechtsklick-Menü jeder Karte.

## Weitergeben

```bash
./build.sh --dmg
```

Das erzeugt ein rund 1.6 MB grosses Image mit universellem Binary, läuft also
auf Intel- und Apple-Silicon-Macs. `--zip` tut dasselbe als Archiv (`ditto`
statt `zip`, damit Signatur und Bundle-Struktur erhalten bleiben).

Die App ist **ad hoc signiert und nicht notarisiert** – dafür bräuchte es eine
Apple-Developer-ID (kostenpflichtig). Deshalb blockiert Gatekeeper sie beim
ersten Öffnen. Beim Empfänger:

1. DMG öffnen, `Dayboard` nach **Programme** ziehen.
2. App starten → macOS meldet, sie könne nicht auf Schadsoftware geprüft werden.
3. **Systemeinstellungen → Datenschutz & Sicherheit** → unten bei der Meldung
   auf **Trotzdem öffnen**, dann bestätigen.

Schneller geht es im Terminal – das entfernt die Quarantäne-Markierung, die beim
Download gesetzt wurde:

```bash
xattr -dr com.apple.quarantine /Applications/Dayboard.app
```

Jeder Empfänger braucht seinen eigenen Jira-Token (Einstellungen). Wer die
Ticket-Stati nicht erben will, löscht vor dem Bauen die `ticket-status.json` im
Projektordner – sonst übernimmt jede Neuinstallation diesen Stand.

## Was gleich geblieben ist

* Drei Panels: **Meetings**, **Tickets**, **Todos**, dieselbe Farbwelt.
* **Panels wie Fenster:** **×** rechts im Kopf schliesst ein Panel (das letzte
  bleibt offen), das **Ansicht**-Menü in der Kopfzeile blendet es wieder ein und
  wählt die **Aufteilung** (3 × 33 %, bei zwei Panels 50 / 50, 33 / 66,
  66 / 33). **Ziehen** am Panel-Kopf verschiebt ein Panel, **Doppelklick** füllt
  das ganze Fenster und wieder zurück. **⌘ + Mausrad**, Trackpad-Pinch oder
  **⌘ + / ⌘ − / ⌘ 0** zoomen nur das Panel unter der Maus (50–200 %), oben
  erscheint kurz die Prozentzahl. Alles bleibt nach einem Neustart erhalten
  (`layout.json`).
* **Eigener Ticket-Status** – Standard `Erledigen` (rot) und `Warten` (grün) –
  plus **Kommentar** pro Ticket. Klick auf den Chip neben der Ticket-Nummer
  öffnet Status-Auswahl und Kommentarfeld. Der Kommentar erscheint mit `»` auf
  der Karte.
* **Stati selbst pflegen:** *Einstellungen → Ticket-Status* – Farbe, Kürzel,
  Menütext, Reihenfolge, „hinten“ (nach den Unmarkierten einsortieren),
  hinzufügen und entfernen. Tickets speichern nur die ID des Status; ein
  entfernter Status bleibt im Eintrag erhalten und erscheint als **?**.
* **Antwortvorlagen** unter dem Kommentarfeld: ein Klick setzt den Text als
  Kommentar und färbt ihn. Gepflegt in *Einstellungen → Antwortvorlagen*.
* Sortierung: innerhalb derselben Jira-Dringlichkeit zuerst die Stati in der
  Reihenfolge der Einstellungen, dann Nicht-Eingeordnetes, zuletzt Stati mit
  „hinten“ (wie Warten).
* Todos mit Farbbalken für die Dringlichkeit (klicken schaltet weiter),
  Häkchen, Inline-Bearbeitung, „Erledigte entfernen“.
* Erledigte Jira-Tickets (Status-Kategorie `done`) werden ausgeblendet.
* Service-Desk-Queue **oder** eigene JQL, Nachladen von Priorität und
  Bearbeiter, weil die Queue-API diese Felder nicht liefert.
* Ein einziges, wiederverwendetes Ticket-Fenster; Grösse und Position bleiben
  erhalten, `Esc` schliesst es.
* Dieselben Dateinamen und Formate im Datenordner.

## Was anders ist als unter Windows

| Thema | Windows | macOS |
| --- | --- | --- |
| Kalender | Outlook über COM/MAPI (PowerShell) | Widget-Speicher von Outlook, sonst Systemkalender über EventKit (mit Auswahl einzelner Kalender) |
| Ticket-Fenster | WebView2-Fenster, eigenes Profil „jira“ | `WKWebView`, dauerhafter Cookie-Speicher (SSO übersteht Neustarts) |
| Autostart | Registry-Eintrag | Anmeldeobjekt über `SMAppService` |
| Datenordner | `%APPDATA%\Dayboard` | `~/Library/Application Support/Dayboard` |
| Autostart-Standard | ein | **aus** – macOS meldet neue Anmeldeobjekte sichtbar, das soll nicht ungefragt beim ersten Start passieren |

### Outlook auf dem Mac

Unter Windows liest die App Outlook direkt über COM. Auf dem Mac gibt es dazu
kein Gegenstück: Das neue Outlook (ab 16.9x) liefert per **AppleScript** keine
Termine mehr (`count of calendar events` ergibt 0), und seine Datenbank
`HxStore.hxd` ist ein undokumentiertes Binärformat.

Was Outlook aber selbst pflegt, ist der Datenspeicher seines Kalender-Widgets:
`~/Library/Group Containers/UBF8T346G9.Office/Library/Application Support/Calendar Widget/store.json`
– schlichtes JSON mit den Terminen von rund fünf Tagen ab heute. Den liest
Dayboard direkt, **ohne Konto und ohne Token**. Voraussetzungen:

* Outlook ist installiert, mit dem Geschäftskonto angemeldet und läuft ab und
  zu (die Datei wird nur aktualisiert, solange Outlook läuft). Sind die Daten
  älter als einen Tag, sagt das Meetings-Panel das oben an.
* Beim ersten Zugriff fragt macOS „Dayboard möchte auf Daten anderer Apps
  zugreifen“ – **Erlauben**. Kommt kein Dialog und das Panel meldet eine
  Blockade: *Systemeinstellungen → Datenschutz & Sicherheit →
  Festplattenvollzugriff → Dayboard* einschalten. Nach jedem Neubau ist die App
  neu (ad hoc) signiert, dann fragt macOS unter Umständen erneut.

Die Quelle **Systemkalender** (Standard) nimmt ebenfalls zuerst diese
Outlook-Daten. Nur wenn der gewählte Zeitraum über die fünf Tage hinausgeht
(z. B. Mo–Mi der *nächsten* Woche), weicht sie auf den macOS-Kalender aus –
und braucht dafür das Exchange-Konto **zusätzlich** in den Systemeinstellungen
(Outlook bleibt dabei unverändert, beide greifen auf dasselbe Postfach zu):

1. *Systemeinstellungen → Allgemein → Internetkonten → Konto hinzufügen*
2. **Microsoft Exchange** wählen, Geschäftsadresse eintragen, anmelden
3. Bei den Diensten nur **Kalender** aktivieren (Mail ruhig aus, Outlook macht das)
4. In Dayboard: *Einstellungen → Kalender → Systemkalender*, den neuen Kalender
   ankreuzen

Ohne dieses Konto zeigt Dayboard die Outlook-Tage, die es gibt, und sagt oben
im Panel, ab wann Termine fehlen.

Was geklappt hat, steht in `debug.log`: `outlook-widget: … Termine gelesen,
Daten bis …, Stand …` für den Outlook-Weg, `kalender: … [Titel (Konto)]` für
jeden Kalender aus macOS.

Der ICS-Feed als Alternative ist unverändert vorhanden, inklusive des eigenen
ICS-Parsers (Serien, EXDATE, RECURRENCE-ID) – der Weg funktioniert ohne
Kontoeinrichtung, setzt aber voraus, dass die Firma das Veröffentlichen von
Kalendern erlaubt.

## Einrichtung

Beim ersten Start öffnen sich die Einstellungen (später über das Zahnrad oder
`⌘,`).

### Jira

| Feld | Wert |
| --- | --- |
| Basis-URL | `https://jira.example.com` |
| Token | Personal Access Token |
| Quelle | `Service-Desk-Queue` (Projekt `SUP`, Queue `222`) oder eigene JQL |

Token erstellen: in Jira oben rechts auf das Profilbild → **Profil** →
**Personal Access Tokens** → **Create token**. Der Token liegt nur lokal in
`config.json` und wird ausschliesslich an `jira.example.com` gesendet.

Die Queue-ID `222` stammt aus der URL `…/projects/SUP/queues/custom/222`.
Queue 222 heisst in SUP *„My open tickets"* und ist definiert als
`project = SUP AND assignee = currentUser() AND resolution = Unresolved` –
liefert also genau die eigenen offenen Tickets. Erledigte, die trotzdem in der
Queue auftauchen (Status `Geschlossen`, aber `resolution` leer), blendet
Dayboard zusätzlich aus. Welche Tickets tatsächlich kamen, steht in `debug.log`
in der Zeile `jira ok (…)` samt Jira-Status je Ticket.

### Kalender

*Outlook* (direkt aus der Outlook-App, siehe oben) oder *Systemkalender* – dort
optional die Kalender ankreuzen, die im Board
erscheinen sollen (keine Auswahl = alle). Oder *Veröffentlichter ICS-Feed* mit
der ICS-URL aus Outlook Web.

**Zeitraum:** *Feste Wochentage* (Von/Bis, z. B. Montag bis Mittwoch – ist der
letzte Tag vorbei, kommt schon die nächste Woche; Fr–Mo läuft übers
Wochenende) oder *Ab heute* mit einer Anzahl Tage. Standard auf dem Mac bleibt
„ab heute, 7 Tage“; eine aus Windows kopierte `config.json` bringt ihre Wahl
mit.

## Tastenkürzel

| Kürzel | Wirkung |
| --- | --- |
| `⌘R` | Aktualisieren |
| `⌘N` | Cursor ins Todo-Feld |
| `⌘,` | Einstellungen |
| `⌘ +` / `⌘ −` / `⌘ 0` | Panel unter der Maus zoomen / zurücksetzen |
| `⌘` + Mausrad, Pinch | Panel unter der Maus zoomen |
| `Esc` | Ticket-Fenster schliessen |

Rechtsklick auf eine Ticketkarte: im Browser öffnen, Nummer oder Link kopieren.

## Daten

Alles liegt in `~/Library/Application Support/Dayboard`:

| Datei | Inhalt |
| --- | --- |
| `config.json` | Einstellungen samt Jira-Token |
| `todos.json` | Todos |
| `ticket-status.json` | eigener Status und Kommentar pro Ticket |
| `ticket-window.json` | Grösse/Position des Ticket-Fensters |
| `layout.json` | offene Panels, Reihenfolge, Aufteilung, Zoom |
| `debug.log` | Diagnoseprotokoll, kappt sich selbst |

Geschrieben wird atomar (temporäre Datei + Ersetzen) mit `.bak`-Sicherung; ein
Lesefehler greift automatisch auf die Sicherung zurück. Ein leeres Token-Feld
überschreibt einen gespeicherten Token nie – zum bewussten Entfernen
`config.json` löschen.

`DAYBOARD_DATA_DIR` verlegt den Datenordner (praktisch für Tests oder einen
portablen Ordner).

### Übernahme aus der Windows-Version

Beim ersten Start – und nur, wenn noch keine eigene `ticket-status.json`
existiert – übernimmt die App die Ticket-Stati automatisch:

1. aus einer `ticket-status.json` neben der App oder im Projektordner
   (enthält auch die Kommentare), sonst
2. aus dem Textauszug `ticket-status.txt` (Stati ohne Kommentare) – der liegt
   im Projekt und wird von `build.sh` ins Bundle kopiert.

Wer die Windows-Dateien direkt weiterverwenden will: `config.json`,
`todos.json` und `ticket-status.json` aus `%APPDATA%\Dayboard` nach
`~/Library/Application Support/Dayboard` kopieren. Die Formate sind identisch,
`"source": "outlook"` in der Kalender-Config liest auf dem Mac den Outlook-Widget-Speicher.

## Aufbau

```
Sources/Dayboard/
  DayboardApp.swift            Einstiegspunkt, Fenster, Menübefehle
  Model/
    Models.swift               Issue, CalendarEvent, Todo, TicketStatus, StatusDef, BoardLayout
    Config.swift               Einstellungen, tolerant gelesen
    Store.swift                JSON-Ablage, atomar, plus Übernahme aus Windows
    AppState.swift             Laden, Speichern, Sortierung, Timer
  Service/
    JiraClient.swift           Queue- und JQL-Abfragen, Felder nachladen
    CalendarService.swift      Outlook, EventKit und ICS-Feed
    OutlookWidgetStore.swift   Termine aus dem Outlook-Widget-Speicher
    IcsParser.swift            eigener ICS-Parser
    LoginItem.swift            Autostart
  UI/
    Theme.swift                Farben, Panel-Rahmen, Formate
    BoardView.swift            Kopfzeile und Drei-Spalten-Layout
    MeetingsPanel.swift
    TicketsPanel.swift         Karten, Status-Chip, Status-/Kommentarmenü
    TodosPanel.swift
    SettingsSheet.swift
    TicketWindow.swift         Ticket-Fenster mit WKWebView
tools/make-icon.swift          zeichnet das App-Symbol
build.sh                       Bundle bauen, Symbol, Ad-hoc-Signatur
```

Die Windows-Fassung (C#) liegt im Nachbarordner `../windows`.
