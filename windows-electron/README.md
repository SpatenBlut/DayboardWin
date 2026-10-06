# Dayboard

Leichtgewichtiges Dark-Mode-Dashboard für den Arbeitstag: Jira-Tickets aus der
SUP-Service-Desk-Queue, die eigenen Meetings und lokale Todos in einem Fenster.

Electron + Chromium, keine weiteren Runtime-Dependencies.

> **Version 2.0** – Rückportierung der nativen macOS-Fassung (Swift/SwiftUI,
> liegt im Nachbarordner `../mac/`): gleiches Design, gleiche Sortierung,
> gleiche Dateiformate. Was auf dem Mac anders ist, steht unten bei
> „Unterschiede zur macOS-Fassung“.

## Start

```bash
npm install
npm start
```

## Bauen (exe)

```bash
npm run build
```

Ergebnis: `dist\Dayboard-win32-x64\Dayboard.exe` (portabler Ordner, rund
360 MB, kein Installer). Den ganzen Ordner behalten, die exe braucht die
Dateien daneben. Beim ersten Start trägt sich genau diese exe als Autostart
ein; nach einem Neubau am selben Ort bleibt der Eintrag gültig. Wer den Ordner
verschiebt, einmal starten, damit der Autostart-Pfad nachzieht.

## Einrichtung

Beim ersten Start öffnen sich die Einstellungen (später über das Zahnrad oder `Strg + ,`).

### Jira

| Feld | Wert |
| --- | --- |
| Basis-URL | `https://jira.example.com` |
| Token | Personal Access Token, siehe unten |
| Quelle | `Service-Desk-Queue` (Projekt `SUP`, Queue `222`) oder eigene JQL |

Token erstellen: in Jira oben rechts auf das Profilbild → **Profil** →
**Personal Access Tokens** → **Create token**. Der Token wird nur lokal in
`config.json` abgelegt (Pfad siehe unten) und ausschliesslich an `jira.example.com` gesendet.

Die Queue-ID `222` stammt aus deiner URL
`…/projects/SUP/queues/custom/222`. Queue 222 heisst in SUP *„My open
tickets"* und ist definiert als `project = SUP AND assignee = currentUser()
AND resolution = Unresolved`. Für eine andere Queue einfach die Zahl am Ende
der URL eintragen.

Alternativ `Eigene JQL-Abfrage` wählen, z. B.:

```text
assignee = currentUser() AND resolution = Unresolved ORDER BY priority DESC
```

### Kalender

Zwei Quellen zur Auswahl.

**Lokales Outlook (Standard, empfohlen)** — nichts einzurichten. Die App liest den
Kalender des klassischen Outlook direkt über MAPI/COM
([outlook-calendar.ps1](src/outlook-calendar.ps1)). Kein Token, keine
App-Registrierung, keine Admin-Rechte, kein Freigeben des Kalenders — funktioniert
also auch dort, wo die Firma das Veröffentlichen gesperrt hat.

Voraussetzungen: Windows und ein eingerichtetes klassisches Outlook-Profil. Läuft
Outlook nicht, startet COM es unsichtbar im Hintergrund. Das *neue* Outlook
(Store-App) hat keine COM-Schnittstelle — solange das klassische Outlook mit
demselben Konto installiert ist, spielt das aber keine Rolle.

**Veröffentlichter ICS-Feed** — falls Outlook nicht lokal verfügbar ist:
Outlook Web → *Einstellungen → Kalender → Freigegebene Kalender →
Kalender veröffentlichen* → **ICS**-Link kopieren. `webcal://` wird automatisch zu
`https://`. Serientermine, Ausnahmen und verschobene Einzeltermine werden
berücksichtigt; Zeiten mit `TZID` werden als lokale Zeit interpretiert (bei
Outlook-Feeds in UTC korrekt, ein Feed mit fremder Zeitzone kann abweichen).

## Bedienung

| Taste | Aktion |
| --- | --- |
| `Strg + R` | Alles aktualisieren |
| `Strg + N` | Fokus ins Todo-Feld |
| `Strg + ,` | Einstellungen |
| `Esc` | Menü/Dialog schliessen, Ticket-Fenster schliessen |
| Doppelklick auf einen Panel-Kopf | Panel allein im ganzen Fenster zeigen, nochmals: zurück zur Aufteilung |
| `Strg` + Mausrad über einem Panel | Nur dieses Panel vergrössern/verkleinern (50–200 %) |
| `Strg + +` / `Strg + -` / `Strg + 0` | Dasselbe per Tastatur für das Panel unter der Maus; `0` = 100 % |

Automatischer Refresh alle 10 Minuten (einstellbar).

### Panels

Meetings, Tickets und Todos verhalten sich wie kleine Fenster:

- **×** rechts im Panel-Kopf schliesst das Panel. Das letzte offene Panel lässt
  sich nicht schliessen.
- Das **Ansicht**-Menü (Spalten-Symbol in der Titelleiste) blendet Panels wieder
  ein und wählt die **Aufteilung**: bei drei Panels 3 × 33 %, bei zwei
  50 / 50, 33 / 66 oder 66 / 33. Dort lassen sich auch Zoom und Layout
  zurücksetzen.
- **Ziehen** am Panel-Kopf verschiebt ein Panel an eine andere Stelle.
- **Strg + Mausrad** zoomt nur den Inhalt des Panels unter der Maus; oben
  erscheint kurz die Prozentzahl.

Alles davon (offene Panels, Reihenfolge, Aufteilung, Zoom, maximiertes Panel)
liegt in `layout.json` und bleibt nach einem Neustart erhalten.

### Meetings

Der Zeitraum ist in den **Einstellungen → Kalender → Zeitraum** wählbar:

- **Feste Wochentage** (Standard: **Montag bis Mittwoch**): bis zum letzten Tag
  die laufende Woche, danach bereits die kommende. Ein Bereich wie Fr–Mo läuft
  über das Wochenende.
- **Ab heute**: heute und die folgenden Tage (1–14 Tage).

Jeder Tag hat eine Überschrift mit Datum, auch ohne Termine. Das laufende
Meeting ist mit **jetzt** markiert, Vergangenes wird abgeblendet.

### Todos

Text eintippen, Enter — neue Todos starten blau. Der Farbbalken links schaltet
per Klick die Dringlichkeit weiter:

| Farbe | Bedeutung |
| --- | --- |
| 🔵 Blau | Nicht dringend (Standard) |
| 🟡 Gelb | Dringend |
| 🔴 Rot | Sehr dringend |

Die Liste sortiert nach Dringlichkeit, Erledigtes rutscht nach unten.
Klick auf den Text bearbeitet ihn, Klick auf den Kreis hakt ab.

### Tickets

Angezeigt werden nur **offene** Tickets. Ausgeblendet wird alles, dessen Status
in Jira der Kategorie `done` zugeordnet ist. Statuswerte ohne Kategorie
(`undefined`, im SUP-Projekt z. B. „Waiting for support") gelten bewusst als
offen — das Feld `resolution` taugt nicht als Kriterium, weil es dort auch bei
erledigten Tickets leer bleibt. Welche Tickets tatsächlich kamen, steht in
`debug.log` in der Zeile `jira ok (…)` samt Jira-Status je Ticket.

**Öffnen:** Klick auf eine Karte öffnet das Ticket in **Brave** (Voreinstellung;
unter *Einstellungen → System → Browser* auch der Standardbrowser). Ein
Doppelklick öffnet das Ticket nur einmal. Ohne den Haken „Tickets im Browser
öffnen" landet das Ticket im eigenen App-Fenster. Rechtsklick auf eine Karte
bietet beide Wege sowie *Nummer kopieren* und *Link kopieren*.

Im App-Fenster bleibt die Anmeldung in einer eigenen, dauerhaften Session
erhalten — also nur einmal einloggen. `Esc` schliesst das Fenster. In der
Menüleiste des Fensters stehen **Zurück**, **Neu laden**, **Im Browser
öffnen** und **Link kopieren**; dieselben Einträge gibt es per Rechtsklick in
der Seite. „Im Browser öffnen" ist der Ausweg, falls eine Anmeldung im
eingebauten Fenster hakt.

Es gibt nur **ein** Ticket-Fenster: Ein weiterer Klick lädt das nächste Ticket
darin nach, statt ein zusätzliches Fenster zu öffnen. Grösse und Position
werden gemerkt (`ticket-window.json`) und bleiben dadurch für jedes Ticket
gleich, bis du sie wieder änderst — auch der maximierte Zustand. Eine Position
auf einem nicht mehr angeschlossenen Monitor wird verworfen, die Grösse bleibt
erhalten.

**Eigener Status:** Statt des Jira-Status trägt jede Karte einen Status, den nur
diese App kennt. Der Chip neben der Ticket-Nummer zeigt ein **+** (noch nichts
gesetzt), eine **Sprechblase** (nur ein Kommentar) oder den Status:

| | Bedeutung |
| --- | --- |
| 🔴 **!** Erledigen | Braucht meinen Support |
| 🟢 ⏳ Warten | Ich warte auf jemanden |

Das sind die Voreinstellungen. In den **Einstellungen → Ticket-Status** lassen
sich Stati umbenennen, umfärben, umsortieren, hinzufügen und entfernen. Die
Reihenfolge dort gilt für Menü und Sortierung; „hinten“ sortiert einen Status
nach den Tickets ohne Status ein (wie Warten). Tickets speichern nur die ID des
Status — Umbenennen ändert also nichts an den Einträgen. Wird ein Status
entfernt, behalten betroffene Tickets ihren Eintrag und zeigen **?**, bis ein
neuer Status gewählt wird.

Ein Klick auf den Chip öffnet die Auswahl. Im selben Menü steht ein
**Kommentarfeld** — eine eigene Notiz zum Ticket, die nur lokal existiert und
nicht nach Jira geschrieben wird. Sie erscheint mit `»` unter dem Ticket-Titel
(auf zwei Zeilen gekürzt, vollständig im Tooltip). `Enter` speichert und
schliesst, `Shift+Enter` macht einen Zeilenumbruch; gespeichert wird ohnehin
schon beim Tippen.

Unter dem Kommentarfeld stehen **Antwortvorlagen**. Ein Klick setzt den Text
als Kommentar, färbt ihn in der Farbe der Vorlage und schliesst das Menü.
Vorlagen samt Farbe werden in den **Einstellungen → Antwortvorlagen** gepflegt.
Die Farbe bleibt beim Weiterbearbeiten des Kommentars erhalten und
verschwindet erst, wenn das Feld geleert wird.

**Rechts auf der Karte** stehen die Dringlichkeit aus Jira und die **letzte
Aktivität** („vor 3 Std.", „vor 5 Tg."; genaues Datum im Tooltip). Der
Jira-Status selbst erscheint als Tooltip, wenn man über die Karte fährt. Eine
Fälligkeit wird unter dem Titel angezeigt, überfällig in Rot.

**Sortierung** (wie in der macOS-Fassung): zuerst nach Jira-Dringlichkeit
(Highest → Lowest, ohne Priorität zuletzt); innerhalb derselben Dringlichkeit
zuerst alles, was du selbst erledigen musst (🔴), dann noch nicht
Eingeordnetes (+), zuletzt Wartendes (🟢); bei gleichem Rang das zuletzt in
Jira aktualisierte Ticket zuoberst. Ein Status-Wechsel sortiert die Liste
sofort neu.

Status und Kommentar liegen lokal in `ticket-status.json` und überstehen
Refresh und Neustart.

## Autostart

Die App trägt sich beim Start unter `HKCU\…\CurrentVersion\Run` als „Dayboard"
ein und erscheint damit im **Task-Manager → Autostart** und in den
**Windows-Einstellungen → Apps → Autostart**. Abschaltbar über die Checkbox in
den Einstellungen.

## Daten

Alles liegt lokal unter `%APPDATA%\Dayboard\` (Knopf „Datenordner öffnen" in
den Einstellungen):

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
überschreibt einen gespeicherten Token nie — zum bewussten Entfernen
`config.json` löschen.

`DAYBOARD_DATA_DIR` verlegt den Datenordner (praktisch für Tests oder einen
portablen Ordner):

```bash
set DAYBOARD_DATA_DIR=D:\Dayboard-Daten && npm start
```

### Übernahme von Ticket-Stati

Beim ersten Start — und nur, wenn im Datenordner noch keine eigene
`ticket-status.json` liegt — übernimmt die App vorhandene Ticket-Stati:

1. aus einer `ticket-status.json` im Projektordner (enthält auch die
   Kommentare), sonst
2. aus dem Textauszug `ticket-status.txt` (Stati ohne Kommentare).

Beide Dateien liegen im Projekt. Wer einen frischen Stand will, löscht sie vor
dem ersten Start. Dateien der macOS-Fassung (`config.json`, `todos.json`,
`ticket-status.json`) lassen sich direkt nach `%APPDATA%\Dayboard` kopieren —
die Formate sind identisch; `"source": "system"` in der Kalender-Config wird
als lokales Outlook gelesen.

## Unterschiede zur macOS-Fassung

| Thema | Windows (diese Fassung) | macOS |
| --- | --- | --- |
| Kalender | Outlook über COM/MAPI (PowerShell) | Outlook-Widget-Speicher oder EventKit |
| Ticket-Fenster | Electron-Fenster, `persist:jira`; kann Sicherheitsschlüssel | `WKWebView`; keine Sicherheitsschlüssel |
| Tickets öffnen (Standard) | in **Brave** | im **Standardbrowser** |
| Meetings-Zeitraum | einstellbar: Wochentage (Standard Mo–Mi) oder ab heute | „Tage voraus" ab heute |
| „Im Browser öffnen" im Ticket-Fenster | Menüleiste und Rechtsklick | Knopf in der Titelzeile |
| Autostart | Registry-Eintrag, Standard **ein** | Anmeldeobjekt, Standard aus |
| Datenordner | `%APPDATA%\Dayboard` | `~/Library/Application Support/Dayboard` |

## Struktur

```text
src/
  main.js              Fenster, IPC, Jira- und Kalender-Abruf, Ticket-Fenster, Übernahme
  preload.js           contextBridge-API
  ics.js               ICS-Parser inkl. Serientermine
  outlook-calendar.ps1 Liest den lokalen Outlook-Kalender via MAPI/COM
  renderer/
    index.html
    styles.css         Farben und Masse der macOS-Fassung
    renderer.js        Panels, Sortierung, Status-Menü, Einstellungen
tools/
  setup-shortcut.ps1   Startmenü-Eintrag und Taskleisten-Pin mit App-ID
ticket-status.json     Seed für die Übernahme beim ersten Start
ticket-status.txt      dito, Textform ohne Kommentare
```
