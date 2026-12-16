// Patchnotes: nach einem Update einmal auflisten, was seit der zuletzt gesehenen Version neu ist.
// Neue Einträge oben anfügen – die Versionsnummer ist die des Releases.
// Ein Punkt ist [Titel, Erklärung].

import { api } from './api.js'
import { $, el } from './util.js'
import { t, language, locale } from './i18n.js'

const PATCHNOTES = [
  {
    version: '3.20.0',
    date: '16.12.2026',
    items: [
      ['Einer Firma beitreten', 'Beim ersten Start fragt der HUB, ob du einer Firma beitreten willst. Du gibst die Adresse des Servers und einen Code ein, dann richtet er sich ein: Name und Logo oben links, Reiter, Pipelines, Stati und Adressen. Wer den HUB schon nutzt, wird einmal gefragt. Ohne Firma geht alles wie bisher.'],
      ['Dein Profil und deine Zugänge', 'Nach dem Beitritt gibst du deinen Namen und die Angaben ein, die deine Firma haben will. Danach verbindest du Jira und Confluence. Beides kannst du überspringen. Der Token wird geprüft, bevor er gespeichert wird, und ein vorhandener Zugang wird nur kontrolliert.'],
      ['Dein Stand bleibt', 'Beim Beitritt bleiben der Stand deiner Tickets, deine Notizen, deine Zugänge sowie eigene Reiter und Pipelines. Vorher legt der HUB eine Kopie deiner Einstellungen im Ordner „backup“ ab. Ändert die Firma später etwas, betrifft das nur, was du nicht selbst geändert oder entfernt hast.'],
      ['Firmenprofil für Admins', 'Unter Einstellungen → Team-Sync → Firmenprofil legst du Name und Logo fest, was von deinen Einstellungen geteilt wird und was neue Leute ausser dem Namen angeben müssen. „Für alle aktualisieren“ schickt den neuen Stand ans Team. Zugänge werden nie geteilt, und Automationen der Firma kommen ausgeschaltet an.'],
      ['Wer zugewiesen ist, bestimmt den Status', 'Ist ein Ticket in Jira jemand anderem aus deinem Team zugewiesen, siehst du in allen Listen dessen Status und Fortschritt. Ändern kann beides nur diese Person, auch die KI nicht. Eigene Notizen dazu bleiben möglich.'],
      ['Einfachere Einladungen', 'Eine Einladung ist jetzt ein kurzer Code (XXXXX-XXXXX-XXXXX-XXXXX) mit der Adresse des Servers oder ein Link. Der Code entsteht auf deinem PC und geht nie an den Server. Server und PCs sollten aktualisiert werden: Der Server liegt im Ordner „server“ auf GitHub.'],
      ['Wissensdatenbank', 'Der AI Chat kann in deinen Notizen suchen, zum Beispiel in einem Obsidian-Vault. Sie ist standardmässig aus. Unter Einstellungen → Wissensdatenbank schaltest du sie ein, wählst den Ordner und legst fest, welche Ordner die KI lesen darf. Was du nicht freigibst, sieht sie nicht. In deinem Ordner legt der HUB nur den Ordner AI an. Wer sie bisher genutzt hat, behält sie.'],
      ['Dein privates Profil auf allen PCs', 'Deine Einstellungen, die erlaubten Ordner, die Notizen der KI, die Ticket-Verläufe samt Kommentaren und die gelösten Tickets mit deinen Antworten liegen komprimiert und verschlüsselt auf dem Sync-Server. Lesen kannst nur du: Den Schlüssel haben nur deine PCs, nicht dein Team, kein Admin und nicht der Server. Auf allen deinen PCs ist alles gleich. Zugänge, der Link zum Kalender und der Ordner der Wissensdatenbank gehören nicht dazu, Automationen kommen ausgeschaltet an. Einen weiteren PC verbindest du mit „Weiteren PC verbinden“, nur so kommt der Schlüssel dorthin.'],
      ['Was du schon hast, wird übernommen', 'Nach dem Beitritt kommen deine Einstellungen von selbst ins Profil. Bei den Notizen zeigt dir der HUB zuerst, welche Ordner er mit wie vielen Notizen gefunden hat. Du kannst Ordner abwählen und bestätigst einmal, oder du lässt sie nur auf diesem PC. Bis dahin geht keine Notiz hinauf. Die Dateien auf dem PC bleiben immer liegen. Ausschalten kannst du es unter Einstellungen → Wissensdatenbank → Ins Profil übernehmen.'],
      ['Prompts von der Firma', 'Admins können auch die Prompts der KI teilen, die sie angepasst haben. Es gilt deine eigene Fassung, sonst die der Firma, sonst die des HUB. Beim Beitritt gilt die der Firma, eine Kopie deiner eigenen liegt im Ordner „backup“. Was die KI tun darf, hängt nicht an den Prompts.']
    ]
  },
  {
    version: '3.19.0',
    date: '16.12.2026',
    items: [
      ['Team-Sync', 'Status, Notizen und Fortschritt der Pipelines gleichen sich alle 5 Sekunden mit deinem Team und deinen anderen PCs ab. Dafür braucht ihr einen eigenen kleinen Server; die Vorlage liegt im Ordner „server“ auf GitHub. Einrichten und einladen kannst du unter Einstellungen → Team-Sync. Ohne Server bleibt alles wie bisher.'],
      ['Tickets der anderen ansehen', 'Oben links in „Tickets“ wählst du, wessen Tickets du siehst: mit Status, Notizen und Fortschritt, nur zum Ansehen. Die Titel lädt dein eigener Jira-Zugang, du siehst also nur, was du in Jira auch sehen darfst.'],
      ['Verschlüsselt, auch für den Server', 'Alles wird verschlüsselt, bevor es deinen PC verlässt. Den Schlüssel hat nur dein Team, der Server kann nichts lesen. AI Chat, Zugänge, Rufnummern und Tickettexte werden nicht abgeglichen.'],
      ['Auch ohne Verbindung', 'Ist der Server nicht erreichbar, arbeitest du normal weiter. Danach führt der HUB beides zusammen: Habt ihr dasselbe Ticket auf zwei PCs geändert, bleiben beide Notizen erhalten.']
    ]
  },
  {
    version: '3.18.0',
    date: '16.12.2026',
    items: [
      ['Pipelines haben Parameter', 'Unter Einstellungen → Pipeline gibst du einer Pipeline Parameter und nimmst sie wieder weg: Excel-Tabelle, Standorte, Fileserver, wer Geräte bestellt, oder eigene mit Name und Wert für deine Automationen. Ohne Parameter ist die Funktion dahinter aus. Was bisher eingetragen war, ist übernommen.'],
      ['Eintritte: was fehlt in der Tabelle?', 'Beim Schritt „In Excel-Tabelle eingetragen“ steht, ob die Person schon drin ist und welche Angaben noch fehlen. Ist die Zeile vollständig, hakt der HUB den Schritt ab. Auch anders geschriebene Namen und abweichende Daten meldet er. Was du selbst abhakst, gilt immer.'],
      ['Lücken füllen', 'Auf Wunsch trägt der HUB die fehlenden Angaben ein. Zuerst siehst du, welche Zelle welchen Wert bekommt, geschrieben wird erst nach deinem Klick. Das Skript füllt nur leere Zellen; überschreiben, verschieben oder löschen kann es nichts. Spalten mit Passwörtern liest es nie.'],
      ['Standort von selbst', 'Den Standort nimmt der HUB aus dem Ticket oder von den Vorgesetzten im AD; ändern kannst du ihn mit einem Klick. Schritte lassen sich auf Standorte mit oder ohne Arbeit vor Ort beschränken.'],
      ['Vorlagen für Pipelines', '„Pipeline hinzufügen“ bietet neben einer leeren auch die Vorlagen „Eintritte“ und „Notebook-Anträge“.'],
      ['Neue Symbole', 'Die selbst gezeichneten Symbole sind durch ein einheitliches Paket ersetzt (Tabler Icons). Das Zahnrad sieht jetzt auch aus wie eines.']
    ]
  },
  {
    version: '3.17.1',
    date: '16.12.2026',
    items: [
      ['Eigene Reiter bei „Tickets“', 'Unter Einstellungen → Tickets legst du eigene Reiter an: mir zugewiesen, ohne Bearbeiter, von mir gemeldet, von mir erledigt, Titel enthält bestimmte Wörter, eine Pipeline oder eine eigene JQL-Suche. „Testen“ zeigt gleich, wie viele Tickets es sind. Den festen Reiter „Erledigt“ gibt es nicht mehr – wer ihn möchte, legt ihn mit „Von mir erledigt“ wieder an.'],
      ['Eintritte: nur noch lesen', 'Der HUB liest das Active Directory nur und ändert dort nichts. Die PowerShell-Befehle zum Kopieren sind wieder weg; stattdessen kopierst du die gewählte Nummer und trägst sie selbst ein. Eine Sperre im Build verhindert, dass Code zum Schreiben je versehentlich mitkommt.']
    ]
  },
  {
    version: '3.17.0',
    date: '16.12.2026',
    items: [
      ['Eintritte nach Monat', 'Im Werkzeug „Tickets“ gibt es neben der Queue den Reiter „Eintritte“: alle offenen Eintritte, gruppiert nach Startmonat, der nächste Monat zuoberst. Wer schon gestartet ist und noch ein offenes Ticket hat, steht weiter unten. Gerät, Kürzel, Startdatum und der Stand der Checkliste stehen direkt in der Liste.'],
      ['Checkliste mit automatischer Prüfung', 'Eintritts-Tickets haben statt Notizen die Pipeline „Eintritt“ mit sieben Schritten. „✦ Automatisch prüfen“ sieht im Active Directory nach, ob die Rufnummer in beiden Feldern steht und das Passwort neu gesetzt wurde, und auf dem Fileserver, ob es die Home-Freigabe gibt – und hakt Erledigtes ab. Das passiert auch von selbst beim Öffnen. Gehört das Kürzel im AD jemand anderem, warnt der HUB und hakt nichts ab. Er liest nur, geändert wird nichts; was du von Hand setzt, gilt immer.'],
      ['Helfer an den Schritten', 'Excel-Zeile kopieren, freie Nummer suchen (Nummern aus der Tabelle einfügen, der HUB streicht die im AD vergebenen) und fertige PowerShell-Befehle für die Rufnummer im AD und den Home-Ordner. Wie bei der Bestell-Mail bereitet der HUB nur vor – ausführen tust du. Den Link der Excel-Tabelle trägst du einmal unter Einstellungen → Pipeline → Eintritt ein.'],
      ['Die Glocke meldet Eigenes nicht mehr', 'Kommentare, die du selbst geschrieben hast, und Tickets, die du selbst gemeldet oder angelegt hast, erscheinen nicht mehr als Benachrichtigung. Schon vorhandene solche Meldungen räumt der HUB weg.']
    ]
  },
  {
    version: '3.16.2',
    date: '08.12.2026',
    items: [
      ['Englisch oder Deutsch', 'Die Oberfläche ist jetzt standardmässig auf Englisch. Unter Settings → Appearance → Language bzw. Einstellungen → Darstellung → Sprache stellst du auf Deutsch um. Die KI erkennt die Sprache weiterhin selbst: Sie antwortet in der Sprache deiner Frage bzw. des Tickets.'],
      ['Ticket-KI heisst jetzt AI Chat', 'Es gibt nur noch einen Chat: Der frühere separate KI-Chat samt Cloud-Anbietern (OpenAI, DeepSeek …) ist weg. Der AI Chat (bisher Ticket-KI) kann alles Wichtige – Tickets, Dokumentation, Websuche, Pipelines und Automationen, lokal oder mit Claude.'],
      ['Befehle auf Englisch', 'In der englischen Oberfläche heissen die Befehle im AI Chat /new, /remember, /summary, /reply, /learn, /tasks, /improve, /image, /file und /folder.']
    ]
  },
  {
    version: '3.16.1',
    date: '08.12.2026',
    items: [
      ['@-Erwähnungen pingen wieder', 'Ein „@Name“ im Kommentar wird beim Senden wieder zur echten Jira-Erwähnung – die Person bekommt ihre Benachrichtigung wie in Jira selbst. Das gilt auch für Text aus „Antwort generieren“, „Mit KI verbessern“ und für Kommentare, die der AI Chat über eine Karte sendet. Unter „Erwähnt“ stehen nur noch die Leute, die im Ticket wirklich erwähnt sind.'],
      ['Pipelines übersichtlicher', 'Jede Pipeline ist eine Zeile mit kurzer Zusammenfassung; aufgeklappt wird immer nur eine. Name und Titel-Wörter stehen nebeneinander, die Schritte sind niedriger – viel weniger Scrollen.'],
      ['Automationen für Pipelines', 'Das Zahnrad neben dem ✕ einer Pipeline öffnet ihre Automationen: Wenn ein Ticket hineinkommt, ein bestimmter Schritt abgehakt wird, alles erledigt ist oder ein Kommentar kommt, passiert etwas – selbst geschrieben (JavaScript im Sandkasten, ohne Netz) oder als Anweisung an die KI. „KI schreibt den Code“ und „Jetzt testen“ helfen dabei.'],
      ['Der KI-Chat kann den HUB steuern', 'Wie der AI Chat kann jetzt auch der KI-Chat Pipelines und Automationen anlegen, Einstellungen ändern und Todos setzen. Alles, was etwas umstellt, erscheint als Karte und passiert erst nach deinem Klick.'],
      ['Neu: Einstellungen → KI-Endpunkte', 'Eine Liste von allem, was AI Chat, KI-Chat und Automationen im HUB dürfen – je Endpunkt ein Schalter. Dazu eigene Endpunkte: ein Stück Code, das die KI wie einen eingebauten aufrufen kann.']
    ]
  },
  {
    version: '3.16.0',
    date: '08.12.2026',
    items: [
      ['Neuer Stil: Fluent', 'Unter Einstellungen → Darstellung gibt es den Stil „Fluent“: ruhige, deckende Flächen, feine Kanten, kleine Rundungen und ein schmaler Akzentbalken für das, was ausgewählt ist – passend zu Windows 11. Er funktioniert mit allen Themes.'],
      ['Kompakt ist der Standard', 'Die Stile „Standard“ und „Flach“ gibt es nicht mehr. Wer einen davon gewählt hatte, sieht jetzt Kompakt: der bisherige Look, nur dichter gesetzt, damit mehr Tickets auf einen Blick passen.'],
      ['Eigene Pipelines', 'Unter Einstellungen → Pipeline legst du feste Abläufe für eine Art Ticket an: einen Namen, Wörter aus dem Titel und die Schritte. Passende Tickets bekommen die Schritte als Checkliste statt Notizen; per Rechtsklick in der Liste geht das auch von Hand. Die bisherige Notebook-Checkliste ist jetzt eine solche Pipeline und bleibt erhalten.']
    ]
  },
  {
    version: '3.15.7',
    date: '08.12.2026',
    items: [
      ['Tippen wird nicht mehr unterbrochen – überall', 'Holt der HUB im Hintergrund neue Daten, bleiben Text, Fokus und Cursor in jedem Eingabefeld stehen: Notizen, Kommentare, Suche, Todos, Aufgaben, Ticket-KI, Chat und die Fenster auf dem Desktop. Vorher verlor zum Beispiel das Notizfeld beim Aktualisieren den Fokus, und Weitertippen ging ins Leere.']
    ]
  },
  {
    version: '3.15.6',
    date: '08.12.2026',
    items: [
      ['Zugänge bleiben erhalten', 'Die Tokens für Jira und Confluence und die Schlüssel der KI-Anbieter werden beim Start einmal auf die neue Verschlüsselung umgestellt – nichts muss neu eingetragen werden. Wer unter 3.15.5 „Jira noch nicht verbunden“ gesehen hat: Mit diesem Update ist alles wieder da.']
    ]
  },
  {
    version: '3.15.5',
    date: '08.12.2026',
    items: [
      ['Keine vorgegebenen Adressen mehr', 'Jira-Adresse, Projekt und Queue sind bei einer neuen Installation leer – jeder trägt seine eigenen ein. Bestehende Einstellungen bleiben unverändert.'],
      ['Updates ohne eingebauten Schlüssel', 'Der HUB holt Updates jetzt ohne Anmeldung bei GitHub und sieht dafür alle 10 Minuten nach statt alle 30 Sekunden.']
    ]
  },
  {
    version: '3.15.4',
    date: '08.12.2026',
    items: [
      ['Tickets (gross) auf dem Desktop aufgeräumt', 'Im Desktop-Fenster hat der Tabellenkopf keinen dunklen Balken mehr, die Ticketnummern stehen ganz da, und die Status-Kapseln bleiben in ihrer Zeile (lange werden mit „…“ gekürzt). Im schmalen Fenster deckt das geöffnete Ticket die Liste, statt sie durchscheinen zu lassen.']
    ]
  },
  {
    version: '3.15.3',
    date: '07.12.2026',
    items: [
      ['Ticketliste: Kopf bleibt stehen', 'Der Tabellenkopf der Ticketliste steht jetzt fest, nur die Tickets darunter scrollen. Keine Zeilen mehr, die unter dem Kopf durchscheinen, und die Scrollbar ragt oben und unten nicht mehr über die runden Ecken der Box.']
    ]
  },
  {
    version: '3.15.2',
    date: '07.12.2026',
    items: [
      ['Kommentar bleibt beim Aktualisieren', 'Was du im Kommentarfeld eines Tickets angefangen hast, bleibt stehen, wenn der HUB im Hintergrund neue Daten holt – auch beim Wechsel zu einem anderen Ticket und zurück. Fokus und Cursor bleiben, wo sie waren.']
    ]
  },
  {
    version: '3.15.1',
    date: '02.12.2026',
    items: [
      ['Fokus-Modus', 'Strg+Umschalt+F (oder Rechtsklick auf den Desktop → Fokus-Modus) macht den Desktop zum ganzen Bildschirm, auch über der Windows-Taskleiste. Alt+Tab wechselt dort zwischen den HUB-Fenstern statt zwischen den Windows-Fenstern; Alt+Umschalt+Tab geht rückwärts, Esc bricht den Wechsel ab. Strg+Tab geht auch. Beenden: nochmals Strg+Umschalt+F oder der Knopf „Fokus“ in der Taskleiste.'],
      ['Taskleiste im Fokus-Modus', 'Im Fokus-Modus sitzt unten eine Taskleiste mit den Icons deiner Fenster, Startmenü und Uhr. Ein Klick holt ein Fenster nach vorn oder minimiert es. Ausserhalb des Fokus-Modus bleibt der Desktop ohne Taskleiste, und minimierte Fenster kommen beim Beenden zurück.'],
      ['Automatisches Anordnen neu gebaut', 'Die Fenster liegen als Kacheln ohne Lücken nebeneinander. Ziehst du ein Fenster auf ein anderes, tauschen die beiden den Platz, und die Trennlinien dazwischen lassen sich ziehen.'],
      ['Fenster weniger rund', 'Die Fenster im Desktop haben kleinere Rundungen und lassen sich maximieren (im Fokus-Modus auch minimieren).'],
      ['KI-Chat, Ticket-KI und Tickets als Fenster', 'Die drei Werkzeuge öffnest du jetzt auch als Fenster im Desktop, neben den bisherigen Fenstern.'],
      ['Tickets-Fenster sortieren und filtern', 'Im Tickets-Fenster wählst du, wonach sortiert wird, und grenzt die Liste mit Filtern ein.'],
      ['Aktualisierung an eigenem Ort', 'Wie oft der HUB Tickets, Termine und Benachrichtigungen neu holt, stellst du unter Einstellungen → Aktualisierung ein statt unter System. Schneller geht es mit einem Rechtsklick auf den Aktualisieren-Knopf oben rechts: Abstand wählen oder sofort neu laden.']
    ]
  },
  {
    version: '3.14.10',
    date: '18.11.2026',
    items: [
      ['„Vice“ mit GTA-VI-Bildern', 'Das Theme „Vice“ zeigt jetzt sieben offizielle GTA-VI-Wallpaper im Hintergrund und wechselt jede Minute mit sanfter Überblendung. Die Farben sind heller und passen zu den Pastelltönen der Bilder, die Kacheln sind halb durchsichtig und leicht weichgezeichnet.'],
      ['Eigenes Hintergrundbild entfernt', 'Die Bildauswahl aus 3.14.9 ist wieder weg, die Bilder gehören jetzt fest zu „Vice“.']
    ]
  },
  {
    version: '3.14.9',
    date: '18.11.2026',
    items: [
      ['Eigenes Hintergrundbild', 'Unter Einstellungen → Darstellung → Hintergrundbild wählst du ein Bild von deinem PC, z. B. ein heruntergeladenes Wallpaper. Es wird in den Datenordner kopiert, bleibt nur auf diesem PC und liegt hell hinter der ganzen Oberfläche. „Entfernen“ schaltet es wieder ab.'],
      ['„Vice“ heller', 'Weniger Schleier über dem Bild und durchsichtigere Flächen, der Himmel ist heller.']
    ]
  },
  {
    version: '3.14.8',
    date: '18.11.2026',
    items: [
      ['Neues Theme „Vice“', 'Sonnenuntergang über dem Meer: Pink, Orange und Lila, dazu Palmen und Skyline als Hintergrundbild. Die Flächen sind leicht durchsichtig, damit das Bild durchscheint. Zu finden unter Einstellungen → Darstellung.']
    ]
  },
  {
    version: '3.14.7',
    date: '17.11.2026',
    items: [
      ['Dateien und Ordner auch in der Ticket-KI', 'Wie im KI-Chat kannst du jetzt auch in der Ticket-KI Dateien und ganze Ordner anhängen: hineinziehen, Büroklammer oder /datei und /ordner. Bisher hat die Ticket-KI beim Hineinziehen nur Bilder angenommen und alles andere still ignoriert. Mit Claude liest sie die Anhänge selbst, nur lesend.']
    ]
  },
  {
    version: '3.14.6',
    date: '17.11.2026',
    items: [
      ['Hineinziehen auf die ganze Chat-Fläche', 'Dateien und Ordner lassen sich jetzt überall im Chat ablegen, nicht nur auf dem Textfeld. Beim Ziehen zeigt ein Rahmen „Hier loslassen zum Anhängen“.'],
      ['Schlankere Anhänge', 'Angehängte Dateien und Ordner stehen als kleine Pillen in einer Zeile über dem Textfeld, mit passendem Symbol und × zum Entfernen.']
    ]
  },
  {
    version: '3.14.5',
    date: '17.11.2026',
    items: [
      ['Dateien und Ordner im KI-Chat', 'Mit der Büroklammer links vom Textfeld (oder /datei und /ordner) hängst du Dateien und ganze Ordner an, du kannst sie auch einfach hineinziehen. Claude liest sie selbst: Es verschafft sich einen Überblick, durchsucht sie und öffnet nur, was es für deine Frage braucht. So gehen auch sehr grosse Ordner. Claude darf dabei nur lesen und nur in den angehängten Ordnern, ändern kann es nichts. Lokale und andere Cloud-Modelle bekommen kleine Textdateien als Text, ganze Ordner liest nur Claude.']
    ]
  },
  {
    version: '3.14.4',
    date: '16.11.2026',
    items: [
      ['Kein Hänger mehr beim Hochfahren', 'Nach dem Start des PCs hat der HUB lange gebraucht und wurde manchmal von Windows geschlossen („reagiert nicht“), vor allem, wenn du währenddessen schon geklickt hast. Schuld war das Laden des Firmenwissens für die Ticket-KI (fast 10’000 Confluence-Seiten), das die Oberfläche blockiert hat. Es läuft jetzt ganz im Hintergrund und geht etwa doppelt so schnell. Die Oberfläche bleibt dabei bedienbar.']
    ]
  },
  {
    version: '3.14.3',
    date: '11.11.2026',
    items: [
      ['Schönere Checkliste', 'Die Schritte der Notebook-Checkliste sind runde Haken auf einer Linie, wie ein Ablauf. Erledigtes wird grün, der nächste offene Schritt ist hervorgehoben, und ein Balken oben zeigt den Fortschritt. „Erkannt“ steht als kleines Etikett daneben.']
    ]
  },
  {
    version: '3.14.2',
    date: '11.11.2026',
    items: [
      ['Ticket-KI hilft statt zu schwafeln', 'Die Anweisung an die Ticket-KI ist neu. Sie beginnt direkt mit der Lösung, in kurzen nummerierten Schritten mit genauen Menüpfaden. Sie gibt keine Zusammenfassung des Tickets mehr, keine Rückfragen-Listen und kein „Soll ich …?“, und sie schlägt von sich aus keine Entwürfe oder Notizen mehr vor. Deckt die Dokumentation das Problem nicht ab, löst sie es mit eigenem IT-Wissen, statt nur zu sagen, dass nichts dokumentiert ist. Hast du die Ticket-KI-Prompts unter Einstellungen → KI selbst geändert, gilt weiter deine Fassung. Setze sie zurück, um die neue zu bekommen.'],
      ['Ticket-KI sieht die Screenshots', 'Bild-Anhänge des Tickets gehen jetzt mit an die KI, verkleinert und höchstens vier (lokal zwei). So erkennt sie Betriebssystem, Dialog und Fehlermeldung. Das klappt mit Claude immer und mit einem lokalen Modell nur, wenn es Bilder lesen kann.'],
      ['Ticket-KI sucht im Web', 'Ist unter Einstellungen → Verbindungen ein Brave-Schlüssel gesetzt, darf die Ticket-KI im Web suchen und Seiten aus ihren Treffern lesen, zum Beispiel zu Fehlercodes oder Herstelleranleitungen. Namen, Mail-Adressen und Ticket-Nummern aus dem Ticket lässt der HUB nicht in die Suche.'],
      ['Eine Aufgabe pro Ticket', 'Ein Ticket ist ein Auftrag. „Deine Aufgaben“ führt darum pro Ticket höchstens einen Eintrag, und zwar den nächsten Schritt. Hat ein Ticket schon einen offenen Eintrag, kommt kein zweiter dazu.']
    ]
  },
  {
    version: '3.14.1',
    date: '11.11.2026',
    items: [
      ['Zurück und Vor mit der Maus', 'Die hintere Maustaste geht einen Schritt zurück, die vordere wieder vor, wie im Browser. Mit der Tastatur geht das mit Alt+← und Alt+→. Ein Schritt ist ein Wechsel zwischen HUB, Desktop, Einstellungen und den Werkzeugen und in „Tickets“ jedes geöffnete oder geschlossene Ticket. Mit den Pfeiltasten durch die Liste zu blättern, zählt als ein einziger Schritt. Ungespeicherte Einstellungen fragen wie gewohnt zuerst nach.']
    ]
  },
  {
    version: '3.14.0',
    date: '11.11.2026',
    items: [
      ['Ticket neu aufgebaut, wie in Jira', 'Links stehen Checkliste bzw. Notizen, Beschreibung, Angaben im Antrag, Anhänge und Aktivität. Rechts stehen die Details: Melder (Mail kopieren), Bearbeiter, Status, Anfragetyp, Priorität, Freigabe mit allen Genehmigern, Erstellt, Aktualisiert, Fällig und Lösung. Oben sind Nummer, Typ, Titel, Jira-Status, Prio und dein Status. Ist der Bereich schmal, stehen die Details oben. Die KI-Zusammenfassung ist weg, dafür gibt es die Ticket-KI.'],
      ['Halbe-halbe, selbst einstellbar', 'Liste und Ticket teilen sich den Platz zur Hälfte. Am Teiler dazwischen ziehst du die Breite, ein Doppelklick setzt sie zurück. Die Einstellung bleibt gespeichert und gilt auch in der Ticket-KI.'],
      ['Liste bei offenem Ticket', 'Ist ein Ticket offen, zeigt die Liste Nummer, Titel, Melder, deinen Status, Notiz und Aktivität. Freigabe, Bearbeiter, Prio und Erstellt stehen ja rechts im Ticket.'],
      ['Ticket-KI mit dem Ticket daneben', 'Öffnest du die Ticket-KI aus einem Ticket, steht der Chat links und das Ticket rechts. Über den HUB startet sie allein in voller Breite. Wählst du dort ein Ticket, kommt es rechts dazu, das × schliesst es wieder.'],
      ['Die KI sammelt deine Lösungswege', 'Was du in der Ticket-KI erklärst, und deine Antworten auf Lernfragen legt die KI als Lösungsweg im Vault unter AI/solutions ab, ein Thema je Datei. Steht es schon in Confluence, lässt sie es weg. Auch aus gelösten Tickets mit deinen Kommentaren zieht sie im Hintergrund solche Lösungswege, nach jedem Abruf höchstens drei.'],
      ['Notebook-Erkennung genauer', 'Die KI zählt Zubehör wie Docking-Stationen und Probleme am bisherigen Laptop nicht mehr als Notebook-Antrag. Ihre bisherigen Entscheide prüft sie einmal neu. Wo sie sich irrte, verschwindet die Checkliste wieder.'],
      ['Keine falschen Ungelesen-Punkte mehr', 'Kamen bei einem Abruf die Kommentare aus Jira nicht mit, leuchtete danach manchmal ein Punkt, obwohl nichts Neues da war. Jetzt zählt nur ein Kommentar, der neuer ist als der gelesene. Ein Ticket, das neben der Ticket-KI offen ist, gilt auch als gelesen.']
    ]
  },
  {
    version: '3.13.5',
    date: '11.11.2026',
    items: [
      ['Queue ohne Bearbeiter', 'In der Queue fehlt die Spalte „Bearbeiter“ (wie schon „Jira-Status“) – dort sind es ohnehin deine Tickets. Unter „Alle offenen“ und „Erledigt“ bleibt sie.'],
      ['Rechtsklick auf ein Ticket', 'Ein Rechtsklick in der Ticketliste öffnet ein Menü: Notebook-Antrag ein- oder ausschalten, öffnen, in Jira öffnen oder in der Ticket-KI fragen. Was du hier setzt, gilt – Titel und KI überstimmen es nicht.'],
      ['KI erkennt Notebook-Anträge', 'Heisst ein Ticket nicht „New notebook request“ (z. B. nur „MacBook“), liest die Ticket-KI es ganz – Antrag, Beschreibung, Kommentare – und entscheidet, ob es ein Notebook-Antrag ist. Jedes Ticket der Queue nur einmal, nacheinander im Hintergrund. Erkennt sie einen, bekommt er die Checkliste.']
    ]
  },
  {
    version: '3.13.4',
    date: '11.11.2026',
    items: [
      ['Notebook-Anträge ohne Notizen', 'Bei „New notebook request“ gibt es nur noch die Checkliste: Im Ticket fehlt der Notizbereich, das Status-Menü hat kein Notizfeld, und die Ticket-KI schreibt dort keine Notizen mehr. Notizen, die schon in solchen Tickets standen, sind weg.']
    ]
  },
  {
    version: '3.13.3',
    date: '11.11.2026',
    items: [
      ['Checkliste für Notebook-Anträge', 'Tickets „New notebook request“ haben im Werkzeug „Tickets“ statt Notizen eine Checkliste: Lifecycle, genehmigt, bei Thomas bestellt, angekommen, aufgesetzt, abgeholt, altes zurück. In der Liste steht in der Spalte „Notiz“, wie weit das Ticket ist und was als Nächstes kommt. Ältere Notizen bleiben darunter sichtbar.'],
      ['Einiges hakt der HUB selbst ab', 'Beim Öffnen des Tickets erkennt der HUB die Freigabe in Jira, eine Bestellung (Thomas schreibt „bestellt“ oder eine ERP-Nummer, oder ein Kommentar nennt Bestellung und Thomas) und eine Lieferung, die Thomas im Ticket meldet. Erkanntes ist mit ✦ markiert, der Grund steht im Tooltip. Was du von Hand setzt oder entfernst, gilt immer.'],
      ['Bestell-Mail an Thomas', 'Neben „Bei Thomas bestellt“ öffnet ein Klick einen Mail-Entwurf an Thomas mit Benutzer, Ticket, Modell, Tastatur und altem Gerät aus dem Antrag. Gesendet wird nichts – du schickst die Mail selbst ab.']
    ]
  },
  {
    version: '3.13.2',
    date: '10.11.2026',
    items: [
      ['Vault wählbar', 'Die Ticket-KI nutzt jetzt deinen Obsidian-Vault in Dokumente (Ordner „Obsidian Vault“), wenn es ihn gibt. Unter Einstellungen → Verbindungen kannst du einen anderen Ordner eintragen. Ihr Ordner AI liegt dann darin.'],
      ['Alles wird übernommen', 'Beim ersten Start mit dem neuen Ort kopiert der HUB Gedächtnis, Ticket-Verläufe und eigene Notizen der KI aus dem bisherigen Ordner in den Vault. Vorhandene Dateien dort bleiben unberührt, im alten Ordner wird nichts gelöscht.']
    ]
  },
  {
    version: '3.13.1',
    date: '10.11.2026',
    items: [
      ['Die KI fragt drei Mal am Tag', 'Ist „Automatisch erstellen“ in „Deine Aufgaben“ eingeschaltet, läuft die KI ab 07:00, ab 12:00 und ab 15:00 einmal, sobald der HUB läuft. Pro Tag stellt sie bis zu 5 Fragen. Offene Fragen bleiben stehen und stapeln sich; sie sieht sie bei jedem Lauf und fragt nicht doppelt.'],
      ['Frage anklicken öffnet ihren Chat', 'Ein Klick auf eine Frage öffnet in der Ticket-KI einen eigenen Chat dazu: Das Ticket ist angehängt, und die KI hat die Frage genauer formuliert. Deine erste Antwort dort kommt wie bisher in die Notiz des Tickets und hakt die Frage ab. Derselbe Chat öffnet sich beim nächsten Klick wieder.'],
      ['/verbessern', 'In beiden Chats verbessert „/verbessern“ den Text danach: Rechtschreibung, Grammatik und Ton, etwa für E-Mails oder Teams-Nachrichten. Mit Tickets hat das nichts zu tun. Alles andere im KI-Chat bleibt ein gewöhnlicher Chat.']
    ]
  },
  {
    version: '3.13.0',
    date: '10.11.2026',
    items: [
      ['Die Ticket-KI hat einen eigenen Ordner', 'Im Vault gibt es neben Work und Wissen neu den Ordner AI. Dort schreibt, ändert und löscht die KI selbst, ohne zu fragen. Deine eigenen Ordner liest sie immer, schreiben kann sie dort nicht. In der Seitenleiste der Ticket-KI öffnet „Ordner der KI öffnen“ ihn im Explorer.'],
      ['Gedächtnis', 'Sagst du der KI eine Vorgabe oder korrigierst sie, schreibt sie das in AI/memory.md. Diese Datei liest sie bei jeder Frage mit, und „Antwort generieren“ hält sich ebenfalls daran. Längeres Wissen legt sie in eigenen Notizen ab, etwa unter AI/solutions. Unter der Antwort steht, was sie geschrieben hat.'],
      ['Ticket-Verläufe werden gespeichert', 'Ab jetzt legt der HUB den Verlauf jedes deiner Tickets unter AI/tickets ab und führt ihn bei jeder Änderung nach. Der Chat und „Antwort generieren“ finden so ähnliche Fälle samt dem, was du dort geschrieben hast. Ist Claude gewählt, gehen passende Verläufe an Anthropic.'],
      ['Die KI fragt nach', 'In „Deine Aufgaben“ kann die KI bis zu zwei Fragen stellen, mit ? markiert und dem Ticket daneben: Was hast du hier gemacht? Deine Antwort tippst du direkt darunter. Sie landet beim Ticket im Vault und hilft bei ähnlichen Tickets.'],
      ['Befehle mit /', 'In beiden Chats zeigt „/“ eine Liste: in der Ticket-KI etwa /merken, /antwort, /zusammenfassung, /lernen und /neu, im KI-Chat /neu, /web, /entladen und /bild. Steht nach dem / etwas, das nicht in der Liste ist, geht es als gewöhnliche Nachricht an die KI.'],
      ['Bilder senden', 'In beiden Chats kannst du Bilder anhängen: mit dem Knopf links vom Textfeld, mit Strg+V oder durch Hineinziehen. Dem lokalen Modell lädt der HUB beim ersten Bild den nötigen Bildteil nach (rund 1 GB). Mit Claude ist der Weg eingebaut, aber noch nicht mit einem echten Konto geprüft.'],
      ['Weiterschreiben während der Antwort', 'Was du abschickst, solange die KI noch antwortet, wartet über dem Textfeld und geht danach der Reihe nach hinaus. Stop holt Wartendes zurück ins Textfeld.'],
      ['Ungelesen-Punkt in den Ticketlisten', 'Auch in den Listen des Ticket-Werkzeugs entscheidet neu der neueste Kommentar über den Punkt, wie in der Queue.']
    ]
  },
  {
    version: '3.12.12',
    date: '09.11.2026',
    items: [
      ['Angaben im Antrag', 'Im Ticket steht neu alles, was im Formular ausgefüllt wurde – beim Notebook-Antrag etwa Modell, Grösse, Tastatur und Lieferung. Die Ticket-KI liest diese Angaben mit.']
    ]
  },
  {
    version: '3.12.11',
    date: '04.11.2026',
    items: [
      ['Ticket-KI arbeitet im ganzen HUB', 'Sie liest selbst nach: Computerdaten wie Arbeitsspeicher und Auslastung, Einstellungen, System-Prompts, KI-Modelle, Hugging Face, weitere Tickets, Dokumentation, Termine und Benachrichtigungen. Unter der Antwort steht, was sie gelesen hat. Ist Claude gewählt, geht auch das an Anthropic.'],
      ['Handeln nur nach deiner Bestätigung', 'Sie kann Tickets intern oder dem Kunden beantworten, Einstellungen und System-Prompts ändern sowie KI-Modelle herunterladen, wählen, entfernen und entladen. Dazu erscheint im Chat eine Karte, und erst dein Klick führt es aus. Antworten und Prompts kannst du vorher bearbeiten, Antworten auch zwischen intern und Kunde umstellen.'],
      ['Zugangsdaten bleiben bei dir', 'Tokens und Schlüssel sieht die KI nicht. Tokens und Server-Adressen kann sie auch nicht ändern.'],
      ['Ticket direkt auf der Kachel', 'Gehört eine Aufgabe zu einem Ticket, steht die Nummer gleich auf der Kachel „Deine Aufgaben“. Ein Klick darauf öffnet das Ticket.']
    ]
  },
  {
    version: '3.12.10',
    date: '04.11.2026',
    items: [
      ['Deine Aufgaben: weniger Falsches', 'Tickets, bei denen du wartest oder ohne Notiz zuletzt geschrieben hast, kommen gar nicht mehr zur KI. Eine übergebene Bestellung heisst warten auf die Lieferung, eine offene Rückgabe heisst, das neue Gerät ist schon da. Hohe Priorität oder Alter allein ergeben keine Aufgabe mehr.'],
      ['Denkstufe bei den Modellen', 'Unter Einstellungen → KI → Modelle wählst du für die Ticket-Funktionen die Denkstufe von Claude und ob lokale Modelle denken. In den Chats bleibt die eigene Auswahl unter dem Textfeld.']
    ]
  },
  {
    version: '3.12.9',
    date: '04.11.2026',
    items: [
      ['@ schlägt sofort vor', 'Schon beim @ erscheinen die Leute im Ticket: zuerst der Melder, dann wer kommentiert hat, der Bearbeiter und Erwähnte. Ab zwei Buchstaben kommt die Jira-Suche dazu. Die Liste ist jetzt auch in Apple Glass gut lesbar.'],
      ['Deine Aufgaben liest die Tickets wirklich', 'Die KI prüft jedes Ticket auf „Waiting for support“ zuerst und liest dafür die neuesten Kommentare, auch interne und deine eigenen, sowie deine Notizen. Ein interner Hinweis wie „Bestellung übergeben“ oder deine Notiz „nb rückgabe“ ergibt keine Aufgabe zum Antworten mehr. Ist Claude gewählt, gehen auch diese Kommentare an Anthropic.'],
      ['Werkzeuge hinzufügen mit Vorschau', 'Im Bearbeitungsmodus zeigt ein Klick auf „Werkzeug hinzufügen“ alle entfernten Kacheln als scrollbare Vorschau. Ein Klick auf eine holt sie zurück, und du bleibst im Bearbeitungsmodus.'],
      ['Sortierung bleibt', '„Mein Status“ sortiert jetzt in der Reihenfolge aus den Einstellungen und nicht mehr nach dem Alphabet. Die gewählte Sortierung der Ticketliste bleibt auch nach Neustart und Update.'],
      ['Leuchten heisst ungelesen', 'Der leuchtende Punkt zeigt jetzt eine ungelesene Nachricht von jemand anderem oder ein neues, noch nie geöffnetes Ticket. Sobald du das Ticket öffnest, geht er weg.'],
      ['Notizen ohne Vorlagen und Farben', 'Die Seite „Notizen“ in den Einstellungen und die Vorlagen im Status-Menü sind weg, Notizen haben keine eigenen Farben mehr. Enter speichert eine Notiz, Shift+Enter macht eine neue Zeile. Das Feld hat keinen Griff mehr, wächst bis zur doppelten Höhe und scrollt dann.']
    ]
  },
  {
    version: '3.12.8',
    date: '04.11.2026',
    items: [
      ['Zoomen', 'Strg+Mausrad vergrössert oder verkleinert die ganze App, Strg+0 stellt 100 % wieder her. Der HUB merkt sich die Stufe.'],
      ['Werkzeuge bearbeiten', 'Die Kacheln wackeln ruhiger. Ein Klick auf × entfernt eine Kachel: Sie schrumpft und verblasst, die anderen rücken nach.'],
      ['Werkzeug hinzufügen', 'Die Kachel „Weitere Werkzeuge“ erscheint nur noch beim Bearbeiten. Dort holst du entfernte Werkzeuge mit einem Klick zurück.'],
      ['Einstellungen', 'Unter Verbindungen steht weniger Text und die Einträge haben oben genug Abstand. Die Reiter der Seite KI passen jetzt zum Stil Apple Glass.']
    ]
  },
  {
    version: '3.12.7',
    date: '04.11.2026',
    items: [
      ['Werkzeuge anordnen', 'Doppelklick auf eine freie Stelle unter Werkzeuge startet den Bearbeitungsmodus: Kacheln ziehen, Grösse Klein, Normal oder Gross wählen, ausblenden und wieder einblenden. Beim Wochenbericht und beim Tagesbericht bestimmst du, was darauf steht. „Standard“ stellt die Anordnung wieder her, „Fertig“ oder Esc beendet den Modus.'],
      ['Neu: Tagesbericht', 'Eine neue Kachel zeigt, was heute läuft: von dir erledigt, neue Tickets, wo du dran bist, Termine und Aufgaben.'],
      ['Neu: Deine Aufgaben', 'Die KI schreibt aus Tickets, Stati, Notizen und Terminen eine kurze Liste für den Tag. Ein Klick auf die Kachel öffnet sie, dort fügst du auch eigene Einträge hinzu. Auf dem Desktop gibt es sie als Fenster. Die Liste entsteht nur auf Knopfdruck oder, falls eingeschaltet, einmal täglich.'],
      ['Prompts bearbeiten', 'Unter Einstellungen → KI → Prompts siehst und änderst du alle Standard-Prompts und setzt sie einzeln zurück. Die festen Regeln für erlaubte Aktionen bleiben davon unberührt.'],
      ['KI-Einstellungen aufgeräumt', 'Die Seite KI hat jetzt die Reiter Modelle, Laufzeit und Prompts. Claude, Cloud-Anbieter und Websuche stehen unter Verbindungen. Der Abstand zwischen lokalen Modellen und Claude stimmt wieder.'],
      ['Erledigte Tickets räumen sich auf', 'Sobald ein Ticket erledigt ist, löscht der HUB deinen Status, deine Notizen und die KI-Aufgaben dazu. Beim ersten Abruf trifft das auch alle alten erledigten Tickets; die tägliche Sicherung bleibt 30 Tage liegen.'],
      ['Queue und Erledigt', 'Die Queue zeigt keine Jira-Status-Spalte mehr, und unter Erledigt stehen nur noch deine eigenen Tickets. Die Ecke oben links in der Liste wirkt ruhiger: Die Markierung der gewählten Zeile ist jetzt ein gerader Balken.'],
      ['Aktualisieren-Symbol', 'Das Symbol dreht sich jetzt sauber um seine Mitte.']
    ]
  },
  {
    version: '3.12.6',
    date: '04.11.2026',
    items: [
      ['Claude für alle Ticket-Funktionen', 'Unter Einstellungen → KI → Modelle steht jetzt auch Claude. Mit „Verwenden“ laufen Ticket-KI, Mit KI verbessern, Antwort generieren, Zusammenfassung, KI-Notiz und KI-Status darüber. Ihre Texte gehen dann an Anthropic, aber nur, wenn du einen dieser Knöpfe oder die Ticket-KI nutzt.'],
      ['Ausrufezeichen', 'Fehlt die Anmeldung oder die Claude-CLI, steht bei den Claude-Modellen ein Ausrufezeichen.'],
      ['Immer die neueste Version', 'Die Modelle laufen über Kurznamen und nehmen so die neueste Version. Unter der Antwort steht, welche geantwortet hat. Fable ist nicht mehr im Menü.'],
      ['Obsidian-Notizen immer dabei', 'In der Ticket-KI gehen passende Notizen jetzt immer mit, auch zu Claude und beim Kopieren. Der Schalter im Chat fällt weg. Ganz aus geht es weiter unter Einstellungen → Verbindungen.']
    ]
  },
  {
    version: '3.12.5',
    date: '04.11.2026',
    items: [
      ['Claude als Modell', 'Claude steht jetzt im Modell-Menü von KI-Chat und Ticket-KI. Unter Einstellungen → KI meldest du dich über die offizielle Claude-CLI an oder trägst einen API-Schlüssel ein. Die CLI muss dafür installiert sein, der HUB zeigt dir den Weg. DeepSeek bleibt nur im KI-Chat.'],
      ['Denkstufe unter dem Textfeld', 'Claude kennt fünf Stufen von Niedrig bis Max, die anderen Modelle An und Aus. Die Wahl bleibt gespeichert.'],
      ['Kontext und Verbrauch auf einen Blick', 'Neben der Denkstufe zeigen ein Ring und zwei Zahlen, wie voll der Kontext ist und wie viele Tokens der Chat bisher gebraucht hat.'],
      ['Seitenleiste einklappen', 'Das Symbol oben rechts im Chat blendet die Leiste mit den Messwerten aus und wieder ein.'],
      ['Ticket-KI mit Claude', 'Frage, Tickets und Dokumentation gehen an Anthropic, Obsidian-Notizen nur mit eigenem Schalter. Es gilt dieselbe Grenze wie lokal: nur lokale Notizen, eigener Status, Zusammenfassungen und Todos. Zusammenfassung und KI-Notiz im Ticket bleiben lokal.']
    ]
  },
  {
    version: '3.12.4',
    date: '04.11.2026',
    items: [
      ['Ticket-KI: Für Claude kopieren', 'Der neue Knopf legt deine Frage samt Ticket, Verlauf und Dokumentation in die Zwischenablage und öffnet Claude im Browser. Dort fügst du den Text mit deinem Firmenkonto ein und kopierst die Antwort zurück in den HUB.'],
      ['Gleiche Grenze wie die lokale KI', 'Auch aus einer eingefügten Antwort führt der HUB nur erlaubte Aktionen aus: lokale Notizen, eigener Status, Zusammenfassungen und Todos. Der Chat zeigt „Claude · von Hand“.'],
      ['Obsidian-Notizen bleiben draussen', 'Deine Notizen aus dem Vault kommen nur mit, wenn du den Schalter dafür einschaltest. Standardmässig ist er aus.'],
      ['Tickets aktualisieren sich von selbst', 'Ein offenes Ticket lädt neue Kommentare und Statuswechsel automatisch nach, dein Entwurf bleibt dabei stehen. Ein Klick auf eine Benachrichtigung öffnet das Ticket im Werkzeug statt im Browser.']
    ]
  },
  {
    version: '3.12.3',
    date: '04.11.2026',
    items: [
      ['Erledigte Tickets verschwinden sofort', 'Die Ticket-Liste übernimmt jeden neuen Abruf der Queue gleich. Öffnest du ein gelöstes Ticket, fällt es direkt aus „Queue“ und „Alle offenen“.'],
      ['KI-Notiz sagt, was zu tun ist', 'Statt einer Zusammenfassung schreibt die KI nur noch die nächste Aufgabe in wenigen Wörtern, immer auf Deutsch, und berücksichtigt dabei deine eigenen Notizen. Mac 16" kennt sie als Developer-, Mac 14" als Consultant-Gerät.'],
      ['Kommentarfeld wächst mit', 'Das Feld passt seine Höhe dem Text an, bis zur doppelten Grösse. Danach scrollt es.'],
      ['Stop', 'Der Knopf in den KI-Chats heisst jetzt „Stop“.']
    ]
  },
  {
    version: '3.12.2',
    date: '04.11.2026',
    items: [
      ['Eigener Obsidian-Vault für die Ticket-KI', 'Der HUB legt bei seinen Daten einen eigenen Vault an, und die Ticket-KI durchsucht die Notizen darin zusammen mit Confluence. Sie liest nur und ändert dort nichts.'],
      ['Schalter in den Einstellungen', 'Unter Verbindungen, standardmässig an. Ausgeschaltet bleiben die Dateien liegen und werden nur nicht mehr gelesen. „Ordner öffnen“ zeigt, wo der Vault liegt.']
    ]
  },
  {
    version: '3.12.1',
    date: '04.11.2026',
    items: [
      ['Websuche für lokale Modelle', 'Im KI-Chat gibt es den Schalter „Web“: Das lokale Modell darf dann im Web suchen und Seiten lesen, und du siehst jede Suchanfrage und die Quellen. Der Schalter gilt pro Chat und ist in einem neuen Chat aus. Bei Cloud-Modellen und in der Ticket-KI gibt es ihn nicht.'],
      ['Einrichten', 'Unter Einstellungen → KI trägst du einen Schlüssel der Brave Search API ein. Das ist ein Webdienst, dein Brave-Browser bleibt unberührt. Klickst du auf eine Quelle, öffnet sie sich in Firefox, ohne Firefox im Standardbrowser.'],
      ['Was den PC verlässt', 'Suchanfragen gehen an Brave, und gelesene Webseiten sehen deine Adresse. Vertrauliches gehört deshalb nicht in einen Chat mit eingeschaltetem Web. Interne Adressen öffnet der HUB nie.'],
      ['Denken aufgeräumt', 'Der Strich hinter dem Pfeil bei „Denkt nach“ ist weg. Er steht jetzt nur noch neben dem Text.']
    ]
  },
  {
    version: '3.12.0',
    date: '04.11.2026',
    items: [
      ['Ticket-KI ist jetzt ein Chat', 'Ein eigenes Werkzeug neben dem KI-Chat: Du fragst zu Tickets und zur Firmendokumentation und bekommst Antworten mit Quellen. Sie läuft immer nur mit der lokalen KI, auch wenn im KI-Chat ein Cloud-Anbieter gewählt ist.'],
      ['Eure Dokumentation aus Confluence', 'Unter Einstellungen → Verbindungen trägst du Adresse und Token ein. Der HUB legt eine Kopie der Seiten auf diesem PC an und gleicht sie alle 6 Stunden ab. Anhänge wie PDF oder Word sind noch nicht dabei.'],
      ['Feste Grenze', 'Die Ticket-KI kann Confluence und Jira nur lesen. Sie kommentiert und sendet nichts. Das ist im Code gesperrt: Schreibende Anfragen werden blockiert, bevor sie das Netz erreichen. Ändern kann sie nur Lokales: Notizen, deinen eigenen Status, Zusammenfassungen und Todos.'],
      ['Echte Notizen', 'Ein Ticket kann jetzt mehrere Notizen haben, mit Datum und Herkunft (Ich oder ✦ KI). Du kannst sie bearbeiten und löschen, und die Ticket-KI kann selbst welche schreiben, ohne deine zu überschreiben. Deine bisherige Notiz ist der erste Eintrag.'],
      ['Dayboard-Ansicht entfernt', 'Der Reiter „Desktop“ ersetzt sie: Kalender, Tickets, Todos und Termine öffnest du dort als Fenster. Deine Todos und Notizen bleiben erhalten.']
    ]
  },
  {
    version: '3.11.2',
    date: '03.11.2026',
    items: [
      ['Strata als zweite Engine', 'Unter Einstellungen → KI kannst du neben llama.cpp auch Strata wählen. Dann laufen KI-Chat, „Mit KI verbessern“, „Antwort generieren“ und „KI entscheiden lassen“ über Strata. llama.cpp bleibt der Standard.'],
      ['Grosse Modelle auf 12 GB', 'Strata lässt Qwen3.8-Flash-Next auf Grafikkarten mit 12 GB laufen – es braucht dafür aber 48–64 GB Arbeitsspeicher und rund 70 GB Platz. Die ~95 Token pro Sekunde gelten nur für die kleinste Stufe (Q2_0) auf einer RTX 5070 mit 64 GB.'],
      ['Einrichten in den Einstellungen', 'Der HUB findet Strata selbst oder zeigt, wie man es installiert. Die erste Einrichtung (Download, ca. 70 GB) startest du von Hand mit „Strata einrichten“; Chat und Ticket-Knöpfe lösen nie einen Download aus.'],
      ['Verbindung testen', 'Ein Knopf prüft, ob Strata antwortet und wie schnell. Die Karte zeigt auch, ob dein PC (Grafikkarte, Arbeitsspeicher) für jede Stufe reicht.']
    ]
  },
  {
    version: '3.11.1',
    date: '03.11.2026',
    items: [
      ['Status per KI', 'Im Status-Menü jedes Tickets gibt es „✦ KI entscheiden lassen“: Die lokale KI liest Ticket und Verlauf und setzt deinen eigenen Status – mit einem Satz, warum. Als Vorbild nimmt sie deine Wahl bei den anderen offenen Tickets und welcher Status bei dir meist zu einer Notiz gehört. Dein Kommentar bleibt stehen.'],
      ['Gut beschriebene Stati helfen', 'Die KI richtet sich nach Name und Beschreibung deiner Stati (Einstellungen → Stati). Je klarer dort steht, wann ein Status gilt, desto öfter trifft sie ihn.'],
      ['Lernen aus gelösten Tickets repariert', 'Das Gedächtnis für „Antwort generieren“ konnte gelöste Tickets nicht abrufen (Jira lehnte das Datum ab). Jetzt füllt es sich wie gedacht.']
    ]
  },
  {
    version: '3.11.0',
    date: '03.11.2026',
    items: [
      ['Antwort generieren', 'Ist das Kommentarfeld eines Tickets leer, heisst der KI-Knopf „✦ Antwort generieren“: Die lokale KI entwirft eine Antwort im Stil deiner früheren Antworten auf ähnliche Tickets. Der Entwurf steht nur im Feld – gesendet wird nie von selbst.'],
      ['Die KI lernt von dir', 'Ab jetzt merkt sich der HUB jedes Ticket, das dir zugewiesen war und gelöst wurde, samt deinen Antworten – nur lokal auf diesem PC. Steht etwa bei einem Notebook-Auftrag nichts weiter, schlägt die KI so deine übliche Antwort vor („Notebook ist abholbereit“).'],
      ['Kommentarfeld lesbar', 'Im Stil Glass ist das Kommentarfeld dunkler hinterlegt – Platzhalter und Text sind auch auf hellem Hintergrund gut lesbar.'],
      ['Speichern nur bei Änderungen', 'Die Leiste mit „Speichern“ in den Einstellungen erscheint erst, wenn du etwas geändert hast. Ein Punkt in der Seitenleiste zeigt, auf welcher Seite. Strg+S speichert.'],
      ['Verbindung testen', 'Unter Verbindungen und Kalender prüft „Verbindung testen“ Token, Adresse oder Outlook sofort – mit den eingetippten Werten, ohne zu speichern.'],
      ['Eingaben prüfen', 'Falsche Adressen, Queue-IDs oder Zahlen ausserhalb des Bereichs werden beim Tippen rot markiert und nicht gespeichert.']
    ]
  },
  {
    version: '3.10.1',
    date: '03.11.2026',
    items: [
      ['Mehr Kontext bei grossen Modellen', 'Passt ein Modell nicht ganz auf die Grafikkarte, behält die KI im automatischen Modus jetzt mindestens 32’768 Tokens Kontext und rechnet dafür einen Teil im Arbeitsspeicher – statt den Kontext auf 4’096 zu kürzen, wo kaum eine längere Frage hineinpasst.'],
      ['Warnung bei 1–3 Bit', 'In der Modellsuche sind stark verkleinerte Dateien (IQ1, Q2, Q3 …) als „wenige Bit – schwächer“ markiert.'],
      ['Ruhiger und lesbarer', '„Denkt nach …“ blinkt nicht mehr, und die Standard-Anweisung im Chat ist besser lesbar.']
    ]
  },
  {
    version: '3.10.0',
    date: '03.11.2026',
    items: [
      ['Modelle suchen', 'Unter Einstellungen → KI lassen sich Modelle direkt auf Hugging Face suchen. Ein Klick zeigt alle Grössen mit Einschätzung für diesen PC: passt auf die Grafikkarte, teils im Arbeitsspeicher (langsamer) oder zu gross – die empfohlene ist markiert. „Laden“ holt sie.'],
      ['Cloud-Anbieter', 'Mit eigenem API-Schlüssel lassen sich DeepSeek, OpenRouter, OpenAI oder jede OpenAI-kompatible Adresse einbinden. Deren Modelle stehen dann im KI-Chat oben in der Auswahl – mit denselben Messwerten.'],
      ['Klar, was den PC verlässt', 'Ist ein Cloud-Modell gewählt, steht oben im Chat, wohin die Texte gehen. „Mit KI verbessern“ bei Tickets bleibt immer lokal. Der Schlüssel wird mit Windows verschlüsselt gespeichert und nur gekürzt angezeigt.'],
      ['Codeblöcke kopieren', 'Beim Markieren einer Antwort wird die Kopfzeile von Codeblöcken nicht mehr mitkopiert.']
    ]
  },
  {
    version: '3.9.0',
    date: '03.11.2026',
    items: [
      ['Chats bleiben', 'Jede Unterhaltung im KI-Chat wird gespeichert und steht links in der Liste – anklicken öffnet sie wieder, auch nach einem Neustart. Mit × und „Löschen?“ entfernen. Der zuletzt offene Chat ist beim nächsten Mal wieder da.'],
      ['Modell im Chat wählen', 'Oben im Chat lässt sich das Modell direkt wechseln. „Entladen“ gibt den Speicher sofort frei.'],
      ['Anweisung und Temperatur', 'Rechts im Chat: eine eigene Anweisung (Systemprompt) für alle Chats und die Temperatur – niedrig für genaue, hoch für freiere Antworten. „Standard“ setzt die Anweisung zurück.'],
      ['Geladen halten', 'Unter Einstellungen → KI wählbar, wann das Modell ohne Nutzung entladen wird – nach 2 Minuten bis 1 Stunde oder nie.'],
      ['Grafikkarte und Arbeitsspeicher', 'Im Chat und in den Einstellungen steht, wie viele Schichten auf der Grafikkarte laufen und wie viel Grafik- und Arbeitsspeicher das Modell samt Kontext-Cache belegt.']
    ]
  },
  {
    version: '3.8.1',
    date: '03.11.2026',
    items: [
      ['Grosser Kontext', 'Die KI nutzt jetzt so viel Kontext, wie das Modell kann (Gemma 4 E4B: 131’072 Tokens statt 8’192) – lange Chats und Texte passen hinein. Reicht der Speicher nicht, wird der Kontext automatisch so weit verkleinert, bis es passt.'],
      ['Kontext einstellen', 'Unter Einstellungen → KI lässt sich ein eigener Wert setzen, „Automatisch“ führt zurück. Angezeigt wird auch, wie viel das Modell kann und mit wie viel es gerade geladen ist.'],
      ['KI-Chat schlichter', 'Ohne Symbole, Farbverläufe und Beispielfragen – nur Unterhaltung und Messwerte.']
    ]
  },
  {
    version: '3.8.0',
    date: '03.11.2026',
    items: [
      ['KI-Chat', 'Neues Werkzeug im HUB: mit der lokalen KI chatten. Die Antwort erscheint Wort für Wort, mit Tabellen, Listen und Code. Enter sendet, Shift+Enter macht eine neue Zeile, Esc oder „Stopp“ bricht ab, Strg+L beginnt einen neuen Chat.'],
      ['Tempo und Tokens', 'Unter jeder Antwort: Tokens pro Sekunde, Anzahl Tokens, Zeit bis zum ersten Zeichen, Gesamtzeit und – falls nötig – wie lange das Modell geladen wurde. Rechts die Summen der Unterhaltung und wie voll der Kontext ist.'],
      ['Denken', 'Mit „Denken“ überlegt das Modell vor der Antwort. Die Gedanken lassen sich aufklappen, dazu Denkzeit und Denk-Tokens. Ausgeschaltet antwortet es schneller.']
    ]
  },
  {
    version: '3.7.2',
    date: '30.10.2026',
    items: [
      ['Mit @ erwähnen', 'Im Kommentarfeld eines Tickets „@“ und die ersten Buchstaben tippen – passende Kolleginnen und Kollegen erscheinen. Pfeiltasten und Enter (oder Klick) übernehmen den Namen. Beim Senden wird daraus eine echte Jira-Erwähnung, die Person wird benachrichtigt.'],
      ['Neueste Kommentare oben', 'Der Verlauf im Ticket zeigt den neuesten Kommentar zuoberst, den ältesten zuunterst.']
    ]
  },
  {
    version: '3.7.1',
    date: '30.10.2026',
    items: [
      ['KI bleibt bei deiner Sprache', '„Mit KI verbessern“ antwortet in der Sprache, in der du geschrieben hast – Englisch bleibt Englisch, Deutsch bleibt Deutsch. Übersetzt wird nie.']
    ]
  },
  {
    version: '3.7.0',
    date: '30.10.2026',
    items: [
      ['Mit KI verbessern', 'Im Kommentarfeld eines Tickets korrigiert „✦ Mit KI verbessern“ Rechtschreibung und Formulierung. Der Text wird nur im Feld ersetzt – gesendet wird nichts, erst wenn du selbst auf „Intern senden“ oder „An Kunde senden“ klickst. „Rückgängig“ holt den ursprünglichen Text zurück.'],
      ['KI läuft auf deinem PC', 'Das Sprachmodell (Gemma 4 E4B) läuft lokal – Ticketinhalte verlassen den Rechner nicht. Beim ersten Start lädt der HUB es im Hintergrund herunter (ca. 5 GB). Es wird erst bei der ersten Nutzung geladen und nach 2 Minuten ohne Nutzung wieder aus dem Speicher entfernt.'],
      ['Einstellungen → KI', 'Zeigt den Download-Fortschritt und welches Modell aktiv ist. Eigene Modelle: Hugging-Face-Link einfügen und herunterladen oder eine .gguf-Datei vom PC wählen.']
    ]
  },
  {
    version: '3.6.3',
    date: '30.10.2026',
    items: [
      ['Lücken schliessen sich sofort', 'Zieht man ein eingerastetes Fenster auf dem Desktop heraus, rücken die anderen gleich nach – nicht erst beim Loslassen.']
    ]
  },
  {
    version: '3.6.2',
    date: '30.10.2026',
    items: [
      ['Desktop ordnet selbst an', 'Zieht man ein Fenster an den linken oder rechten Rand, wird es eine eigene Spalte und die anderen eingerasteten Fenster rücken zusammen, statt überdeckt zu werden – z. B. Kalender, Todos und Tickets nebeneinander in Dritteln. In einer Ecke abgelegt, teilt es sich die Randspalte oben/unten. Die Vorschau beim Ziehen zeigt schon den richtigen Platz.'],
      ['Lücken schliessen sich', 'Wird ein eingerastetes Fenster geschlossen oder herausgezogen, füllen die übrigen den Platz. Ein neues Fenster kommt als Spalte rechts dazu, wenn alle anderen eingerastet sind. Über das Raster-Symbol lässt sich jede Position weiterhin von Hand wählen.']
    ]
  },
  {
    version: '3.6.1',
    date: '28.10.2026',
    items: [
      ['Zwei Sende-Knöpfe', 'Unter dem Kommentarfeld eines Tickets gibt es jetzt „Intern senden“ und – grün – „An Kunde senden“ statt des Umschalters. Strg+Enter sendet sicherheitshalber intern.'],
      ['Platz für die KI', 'Links steht schon „✦ Mit KI verbessern“ – die Funktion kommt mit der Ticket-KI.'],
      ['Kleines Fenster repariert', 'Ist der HUB nicht im Vollbild, legt sich das Ticket-Detail über die Liste – jetzt undurchsichtig, statt dass die Liste durchscheint und alles übereinander steht.']
    ]
  },
  {
    version: '3.6.0',
    date: '28.10.2026',
    items: [
      ['Neu: Desktop', 'Im HUB gibt es zwischen Werkzeuge und Einstellungen den Reiter „Desktop“. Rechtsklick auf die freie Fläche öffnet Fenster: Kalender, Tickets, Todos und Termine. Fenster lassen sich frei ziehen und an den Rändern in der Grösse ändern; der HUB merkt sich die Anordnung.'],
      ['Einrasten wie bei Windows', 'Das Raster-Symbol im Fensterkopf (oder Rechtsklick darauf) rastet ein: Hälften, Drittel, zwei Drittel, Viertel oder ganze Fläche. Oder das Fenster an den Rand ziehen – links/rechts für Hälften, in die Ecken für Viertel, nach oben für die ganze Fläche. Doppelklick auf den Kopf: ganze Fläche und zurück.'],
      ['Kalender wie in Outlook', 'Das Kalender-Fenster zeigt deine Woche mit Stundenraster: ganztägige Termine oben, gleichzeitige Termine nebeneinander, eine Linie für jetzt. Heute, Woche vor/zurück, 5 oder 7 Tage. Ein Klick auf einen Termin zeigt Zeit und Ort.'],
      ['Alles verbunden', 'Tickets, Todos und Termine auf dem Desktop sind dieselben wie im Dayboard und im Werkzeug „Tickets“ – Änderungen erscheinen überall sofort. Ein Klick auf ein Ticket öffnet es im Werkzeug „Tickets“.']
    ]
  },
  {
    version: '3.5.3',
    date: '28.10.2026',
    items: [
      ['Umschalter wie bei iOS', 'Bei Werkzeuge/Einstellungen, Queue/Alle offenen/Erledigt und Intern/An Kunde gleitet die Markierung jetzt federnd zur Auswahl, statt zu springen.']
    ]
  },
  {
    version: '3.5.2',
    date: '28.10.2026',
    items: [
      ['Status-Menü verschieben', 'Das Menü für Status und Kommentar lässt sich an seiner Kopfzeile (mit der Ticketnummer) verschieben. Liegt es oben am Fensterrand, verschiebt ein Ziehen nicht mehr aus Versehen das ganze Fenster – das gilt auch für alle anderen Menüs und Dialoge.'],
      ['Freigabe schlichter', 'Noch nicht genehmigte Tickets heissen in der Liste einfach „Ausstehend“; wer noch genehmigen muss, steht beim Darüberfahren und im Detail.']
    ]
  },
  {
    version: '3.5.1',
    date: '28.10.2026',
    items: [
      ['Freigabe auf einen Blick', 'In „Tickets“ zeigt die neue Spalte „Freigabe“, ob ein Ticket genehmigt, abgelehnt oder noch ausstehend ist – und bei ausstehenden, wer noch genehmigen muss. Im Detail stehen alle Genehmigenden mit ihrem Entscheid.'],
      ['Wer es machen muss', 'Neue Spalte „Bearbeiter“ in der Liste.'],
      ['Bilder', 'Bilder aus Beschreibung und Kommentaren erscheinen direkt im Ticket, Bild-Anhänge als Vorschau. Ein Klick zeigt sie gross, Esc schliesst.'],
      ['Erwähnungen mit Namen', 'Aus „@tiz“ wird der richtige Name, hervorgehoben wie in Jira.'],
      ['Ruhigerer Verlauf', 'Im Verlauf stehen nur noch die Kommentare – keine Status- und Bearbeiterwechsel mehr.'],
      ['Kleinigkeiten', 'Die Zahl auf der Kachel „Tickets“ ist wieder ganz sichtbar, und die Punkte bei neuen Tickets werden nicht mehr abgeschnitten.']
    ]
  },
  {
    version: '3.5.0',
    date: '28.10.2026',
    items: [
      ['Neues Werkzeug: Tickets', 'Im HUB gibt es jetzt „Tickets“ – der Service Desk für grosse Bildschirme: alle Tickets dicht untereinander wie in Jira, neueste oben (frische mit Punkt markiert), mit Jira-Status, deinem Status, Notiz, Prio und Aktivität. Spalten zum Sortieren anklicken.'],
      ['Queue, alle offenen, erledigt', 'Oben umschalten zwischen deiner Queue, allen offenen Tickets im Projekt und den in 14 Tagen erledigten. Tippen filtert sofort, Enter sucht im ganzen Projekt – auch nach der Nummer.'],
      ['Ticket rechts im Detail', 'Ein Klick zeigt Melder (Mail mit einem Klick kopieren), Beschreibung, Anhänge und den ganzen Verlauf mit Kommentaren und Statuswechseln – intern und öffentlich markiert. Darunter direkt kommentieren: intern oder an den Kunden. Pfeiltasten wechseln das Ticket, Esc schliesst.'],
      ['Bereit für die Ticket-KI', 'Platz für ihre Zusammenfassung im Detail und ihre Notizen in der Liste ist schon da.']
    ]
  },
  {
    version: '3.4.4',
    date: '28.10.2026',
    items: [
      ['Einstellungen gehen nicht mehr verloren', 'Wer die Einstellungen mit ungespeicherten Änderungen verlässt, wird jetzt gefragt: Speichern, Verwerfen oder Abbrechen. Scheitert das Speichern, steht der Grund rot unten statt still nichts zu tun.'],
      ['Nichts geht beim Schliessen verloren', 'Auch mit Alt+F4 oder über die Taskleiste werden zuletzt verschobene Panels, Sortierung und offene Kommentare noch gespeichert.'],
      ['Outlook bleibt in Ruhe', 'Der HUB beendet nur noch ein Outlook, das er selbst gestartet hat und das hängt – nie mehr dein eigenes, auch wenn es im Infobereich liegt.'],
      ['Ehrliche Statuszeile', 'Klappt ein Abruf nicht, steht oben „Abruf fehlgeschlagen“ in Orange statt „aktualisiert“, und das Panel zeigt den Fehler statt ewig zu laden.'],
      ['Token verschlüsselt', 'Der Jira-Token liegt nicht mehr im Klartext in config.json, sondern verschlüsselt für dein Windows-Konto.'],
      ['Ruhiger und sparsamer', 'Kein doppelter Abruf mehr, wenn mehrere Aktualisierungen zusammentreffen; die Ticketliste wird nicht mehr alle 30 Sekunden neu aufgebaut; weniger Schreibvorgänge und Netzverkehr; Menüs mit Tastatur bedienbar; bei „Bewegung reduzieren“ flackert nichts mehr.']
    ]
  },
  {
    version: '3.4.3',
    date: '28.10.2026',
    items: [
      ['Wochenbericht im HUB', 'Direkt unter dem Dayboard: wie viele Tickets du diese Woche erledigt hast (mit Vergleich zur letzten Woche), wie viele offen sind und auf den Kunden warten, wie lange sie im Schnitt schon offen sind – und das älteste Ticket mit einem Klick zum Öffnen.']
    ]
  },
  {
    version: '3.4.2',
    date: '28.10.2026',
    items: [
      ['Persönliche Begrüssung', 'Beim ersten Start fragt der HUB nach deinem Namen und grüsst dich danach je nach Tageszeit – „Guten Morgen, …“, „Hi, …“, „Noch fleissig, …?“. Ändern unter Einstellungen → System.'],
      ['Update-Hinweis nur im HUB', '„Version … ist bereit“ erscheint nur noch auf der HUB-Startseite und in den Einstellungen – im Dayboard bleibt die Fläche frei.'],
      ['Updates alle 30 Sekunden', 'Der HUB sieht jetzt alle 30 Sekunden nach einer neuen Version statt alle 5 Minuten.']
    ]
  },
  {
    version: '3.4.1',
    date: '28.10.2026',
    items: [
      ['Fensterknöpfe zurück', 'Bei Apple Glass sitzen Minimieren, Maximieren und Schliessen jetzt als runde Knöpfe in einer eigenen Glaskapsel oben rechts – im HUB und im Dayboard.'],
      ['Einstellungen nur im HUB', 'Das Zahnrad im Dayboard ist weg – Einstellungen öffnest du über „HUB“ → „Einstellungen“ oder mit Strg+,. Die Werkzeugleiste ist dadurch schmaler.']
    ]
  },
  {
    version: '3.4.0',
    date: '28.10.2026',
    items: [
      ['Dayboard heisst jetzt HUB', 'Die App ist jetzt ein HUB für mehrere Werkzeuge. Die Startseite zeigt sie als Kacheln – das Dayboard ist das erste, mit Tickets, Todos und dem nächsten Meeting auf einen Blick. Ein Klick öffnet es, „HUB“ oben links führt zurück.'],
      ['Einstellungen als Reiter', 'Alle Einstellungen liegen jetzt im HUB unter „Einstellungen“: oben was für alle Werkzeuge gilt (Darstellung, Verbindungen mit dem Jira-Token, System, Info), darunter die des Dayboards. Das Zahnrad im Dayboard führt direkt dorthin.'],
      ['Daten umgezogen', 'Notizen, Stati, Todos und Einstellungen liegen jetzt in %APPDATA%\\HUB (die des Dayboards im Unterordner dayboard). Sie wurden beim ersten Start unverändert übernommen und der alte Ordner danach gelöscht.']
    ]
  },
  {
    version: '3.3.9',
    date: '19.10.2026',
    items: [
      ['Glas in Farbe statt Grau', 'Apple Glass liegt jetzt auf einer Grundfläche im Ton deines Themes – wie ein Wallpaper beim iPhone: Mitternacht wird Indigo, Grau × Pink ein tiefes Rosé. Panels, Köpfe und Karten nehmen diesen Farbton an statt grau-weiss zu wirken.']
    ]
  },
  {
    version: '3.3.8',
    date: '19.10.2026',
    items: [
      ['Nordlicht wie ein Wallpaper', 'Weicher, schwächer und durchsichtiger: Dein Desktop scheint wieder durch, das Licht liegt dahinter statt darüber.'],
      ['Immer neue Formen', 'Nordlicht und Wellen verändern ständig Lage, Höhe und Form – Vorhänge ziehen auf, verblassen und sehen nie zweimal gleich aus.']
    ]
  },
  {
    version: '3.3.7',
    date: '19.10.2026',
    items: [
      ['Licht hinter dem Glas', 'Die Farbe liegt jetzt wie dein Wallpaper hinter dem Glas: weich verwischt und gedämpft statt grell über allem.'],
      ['Drei Hintergründe zur Wahl', 'Unter Einstellungen → Darstellung → Hintergrund: Nordlicht (wehende Lichtvorhänge), Wellen (gleitende Farbwellen), Glühwürmchen (aufsteigende, pulsierende Lichtpunkte) – oder Aus.']
    ]
  },
  {
    version: '3.3.6',
    date: '19.10.2026',
    items: [
      ['Farbe in Bewegung', 'Hinter den Panels von Apple Glass ziehen jetzt langsam weiche Farbflächen in den Farben des Themes vorbei – so sieht man das Theme wieder, statt nur grauem Glas. Bei „Bewegung reduzieren“ in Windows stehen sie still.']
    ]
  },
  {
    version: '3.3.5',
    date: '19.10.2026',
    items: [
      ['Echtes Glas hinter dem Fenster', 'Apple Glass nutzt jetzt das Acrylglas von Windows 11: Desktop und Fenster dahinter scheinen verschwommen durch, wie bei macOS – auch wenn Dayboard gerade nicht im Vordergrund ist.'],
      ['Ruhiger und klarer', 'Kein Farbschleier mehr, feinere Lichtkanten statt dicker weisser Ränder, Karten als ruhige helle Flächen. Was unter die Panel-Köpfe scrollt, blendet weich aus statt dunkel zu werden.'],
      ['Werkzeuge ganz rechts', 'In Apple Glass sind Minimieren, Maximieren und Schliessen weg; Glocke, Ansicht, Aktualisieren und Einstellungen sitzen an ihrer Stelle. Schliessen mit Alt+F4, Maximieren per Doppelklick auf die Titelleiste.']
    ]
  },
  {
    version: '3.3.4',
    date: '16.10.2026',
    items: [
      ['Apple Glass deutlich schneller', 'Die teure Lichtbrechung läuft nur noch dort, wo wirklich etwas darunter durchscrollt: in den Panel-Köpfen und in Menüs. Die grossen Panels und der Hintergrund kommen ohne Echtzeit-Filter aus – das Scrollen ist viel leichter.'],
      ['Genauer wie bei Apple', 'Glanzkante rundherum (oben links am hellsten), konzentrische Rundungen von Panel zu Karte, ruhigerer Farbschein.'],
      ['Normale Fensterknöpfe', 'Die drei farbigen Punkte oben links sind weg; Minimieren, Maximieren und Schliessen sitzen wieder rechts.']
    ]
  },
  {
    version: '3.3.3',
    date: '16.10.2026',
    items: [
      ['Liquid Glass neu gebaut', 'Jede Glasfläche hat jetzt ihre eigene Linse in genau ihrer Form: keine eckigen Ränder mehr hinter den runden Kapseln. Panels, Kopfzeilen, Werkzeugleiste, Suche, Todo-Feld und Menüs biegen den Hintergrund am Rand wie Glas. Karten, Termine, Todos und Knöpfe sind Glaskacheln mit Lichtkante.'],
      ['Lesbare Kopfzeilen', 'Was unter eine Kopfzeile scrollt, wird wie bei macOS sanft abgedunkelt und verwischt – der Titel bleibt klar.']
    ]
  },
  {
    version: '3.3.2',
    date: '16.10.2026',
    items: [
      ['Liquid Glass', 'Apple Glass hat jetzt echtes Liquid Glass: Die Panel-Köpfe schweben als Glaskapseln über der Liste, gescrollte Karten laufen darunter durch und werden am Rand wie durch eine Linse gebogen. Dazu Glanzkanten an Kapseln, Menüs und Dialogen.'],
      ['Keine Farbe mehr über den Karten', 'Die Panels sind wieder ruhige, dunkle Flächen; vom Theme bleibt im Hintergrund nur noch ein Hauch Farbe. Die Werkzeugleiste oben rechts, die Ticketsuche, das Todo-Feld und „Erledigte entfernen“ sind Glaskapseln.']
    ]
  },
  {
    version: '3.3.1',
    date: '16.10.2026',
    items: [
      ['Apple Glass überarbeitet', 'Die Farbe liegt jetzt nur noch hinter den Panels und scheint durchs Milchglas – die Ecken und der Rand bleiben ruhig. Dazu Ampel-Knöpfe links wie am Mac, grosse Panel-Titel, Karten ohne Rahmen, Menüs mit farbiger Auswahl und Eingabefelder mit macOS-Fokusring.'],
      ['Darstellung aufgeräumt', 'Der Hinweistext unter den Stilen ist weg.']
    ]
  },
  {
    version: '3.3.0',
    date: '16.10.2026',
    items: [
      ['Themes und Stile', 'Unter Einstellungen › Darstellung gibt es neu Themes (Mitternacht, Grau × Pink, Graphit × Mint, Lila Nacht, Nord, Kupfer) und Stile (Standard, Apple Glass, Flach, Kompakt). Beides lässt sich frei kombinieren und wirkt sofort.'],
      ['Apple Glass', 'Durchscheinende Flächen mit Unschärfe vor einem farbigen Hintergrund, runde Ecken und Knöpfe wie bei macOS.'],
      ['Suche sauberer', 'Die Suchleiste hat jetzt eine eigene Zeile mit Trennlinie. Beim Scrollen verschwinden die Karten sauber darunter, statt am Suchfeld zu kleben.'],
      ['Ruhigere Gruppenköpfe', 'Der Beschreibungstext rechts im Gruppenkopf (z. B. „Muss ich machen“) ist weg.']
    ]
  },
  {
    version: '3.2.1',
    date: '16.10.2026',
    items: [
      ['Tickets suchen mit Ctrl+F', 'Ctrl+F (oder die Lupe im Ticket-Kopf) öffnet eine Suche über der Ticketliste. Gesucht wird in Nummer (auch nur die Zahl), Titel, Melder, Bearbeiter, Notiz und Status. Mehrere Wörter müssen alle vorkommen. Enter öffnet den obersten Treffer, Esc schliesst die Suche.']
    ]
  },
  {
    version: '3.2.0',
    date: '16.10.2026',
    items: [
      ['Neuer Ablauf für eigene Stati', 'Neu gibt es „Waiting for support“, „Need to do“, „Working on“, „Waiting on customer“ und „Done“. Bisher „Erledigen“ heisst jetzt „Need to do“, „Warten“ heisst „Waiting on customer“. Deine Kommentare und Notizen bleiben unverändert.'],
      ['Status passt sich selbst an', 'Schreibt jemand anderes im Ticket, springt es auf „Waiting for support“. Antwortest du danach selbst, geht es auf „Waiting on customer“. Wer was geschrieben hat, zeigt der Tooltip am Status. Im Sortier-Menü lässt sich das abschalten.'],
      ['Tickets nach Status gruppiert', 'Die Liste ist nach deinem Status gruppiert, jede Gruppe lässt sich auf- und zuklappen. „Done“ ist anfangs zugeklappt und abgedunkelt. Die Gruppierung lässt sich im Sortier-Menü ausschalten.']
    ]
  },
  {
    version: '3.1.9',
    date: '14.10.2026',
    items: [
      ['Hängendes Outlook wird jetzt wirklich beendet', 'Ein unsichtbar gestartetes Outlook, das keine Verbindung mehr annahm, blieb stehen, weil die Aufräum-Logik nie zum Zug kam (jeder Versuch dauert ~35 s, der zweite lag hinter der Frist). Es wird jetzt schon nach dem ersten Fehlschlag beendet und neu gestartet.']
    ]
  },
  {
    version: '3.1.8',
    date: '14.10.2026',
    items: [
      ['Meetings laden wieder zuverlässig', 'In 3.1.7 konnte der Outlook-Abruf ganz hängen bleiben („Outlook hat nicht rechtzeitig geantwortet“). Ursache war ein unsichtbar gestartetes Outlook, das sich nie meldete, und mehrere gleichzeitige Abrufe, die sich gegenseitig blockierten. Jetzt läuft immer nur ein Abruf, und ein hängendes Outlook ohne Fenster wird automatisch beendet und neu gestartet.']
    ]
  },
  {
    version: '3.1.7',
    date: '14.10.2026',
    items: [
      ['Outlook-Fehler bei den Meetings behoben', 'Wenn Outlook gerade startet oder beschäftigt ist, erschien „Outlook nicht erreichbar … 80080005“ und verschwand erst nach etwa einer Minute. Dayboard wartet jetzt selbst und versucht es automatisch neu, ausserdem nutzt es ein bereits laufendes Outlook.']
    ]
  },
  {
    version: '3.1.6',
    date: '07.10.2026',
    items: [
      ['Notiz-Farbe passt zum Text', 'Wer den Text einer Notiz aus der Liste abändert, bekommt jetzt auch die Farbe von „Custom“ – so wie das Sortieren die Notiz schon als eigenen Text behandelt hat. Bereits geänderte Notizen werden automatisch richtig eingefärbt.']
    ]
  },
  {
    version: '3.1.5',
    date: '06.10.2026',
    items: [
      ['Status- und Notizen-Menü bleibt offen', 'Wer einen Status oder eine Notiz wählt, bleibt im Menü: Die Markierung wandert mit, ein „Gespeichert“ erscheint kurz, und du kannst gleich weiter ändern. Geschlossen wird mit „Fertig“, Enter im Kommentar, Esc oder einem Klick daneben.'],
      ['Schöneres Menü', 'Das Menü hat mehr Luft, einen Kopf mit Schliessen-Knopf, eine eigene Fläche für die Notizen und eine Fusszeile mit „Fertig“.'],
      ['Einstellungen schliessen nicht mehr beim Speichern', 'Nach „Speichern“ bleibt das Fenster offen, du kannst weiterarbeiten. „Schliessen“ beendet es.']
    ]
  },
  {
    version: '3.1.4',
    date: '06.10.2026',
    items: [
      ['Patchnotes nach dem Update', 'Wer von einer älteren Version aktualisiert, sieht die Patchnotes jetzt auch beim ersten Start. Bei 3.1.3 blieben sie in diesem Fall aus.']
    ]
  },
  {
    version: '3.1.3',
    date: '06.10.2026',
    items: [
      ['Flüssigeres Hover bei den Tickets', 'Karten reagieren beim schnellen Darüberfahren mit der Maus ohne Nachlaufen oder Springen. Das Anheben ist kürzer, und der Schatten blendet nur ein, statt bei jedem Bild neu gezeichnet zu werden.'],
      ['Automatische Updates', 'Dayboard sucht beim Start nach einem Update und installiert es gleich. Ein offener Kommentar wird vorher gespeichert. Unter Einstellungen › System lässt sich „Updates automatisch installieren“ ausschalten, dann erscheint wie bisher nur ein Hinweis.'],
      ['Patchnotes', 'Nach einem Update zeigt Dayboard, was in allen Versionen seit deiner letzten dazugekommen ist. Unter Einstellungen › Info öffnet der Knopf „Patchnotes“ die ganze Liste.'],
      ['Sortieren in den Einstellungen', 'Stati und Notizen lassen sich zuverlässiger verschieben: Der Griff links ist grösser, Zeilen bleiben nicht mehr hängen, und in einem Zug sind mehrere Sprünge möglich.'],
      ['Standard-Einträge', 'Bei den Stati gibt es „Kein Status“, bei den Notizen „Custom“ (frei getippter Text). Beide lassen sich wie die anderen Einträge verschieben und umfärben, nur der Name ist fest. Die Stelle von „Kein Status“ bestimmt, wo Tickets ohne Status beim Sortieren landen. Der Link „Status entfernen“ im Menü ist durch die Kachel „Kein Status“ ersetzt.'],
      ['Antwortvorlagen heissen jetzt Notizen', 'Der Name ist in den Einstellungen, im Status-Menü und in der Sortierung angepasst.'],
      ['Zahnrad ohne Drehung', 'Das Zahnrad für die Einstellungen dreht sich beim Darüberfahren nicht mehr.']
    ]
  },
  {
    version: '3.1.2',
    date: '06.10.2026',
    items: [
      ['Umbenannte Vorlagen und Stati', 'Wenn du eine Antwortvorlage umbenennst oder umfärbst, übernehmen Tickets mit dem alten Kommentar Text und Farbe beim Speichern.'],
      ['Sofort sichtbar', 'Die Ticket-Karten werden nach dem Speichern der Einstellungen gleich neu gezeichnet und nicht erst nach der nächsten Antwort von Jira.']
    ]
  },
  {
    version: '3.1.1',
    date: '06.10.2026',
    items: [
      ['Taskleisten-Symbol nach Updates', 'Windows merkt sich das Symbol von Dayboard.exe und zeigte nach einem Update in Taskleiste und Startmenü noch das alte. Einmal pro neuer Version wird dieser Zwischenspeicher jetzt aufgefrischt.']
    ]
  },
  {
    version: '3.1.0',
    date: '06.10.2026',
    items: [
      ['Neues App-Symbol', 'Ein Kalender mit drei Board-Spalten im Blau-Violett-Verlauf, auch als Logo in der Titelleiste. Das Zahnrad für die Einstellungen ist ebenfalls neu.'],
      ['Einstellungen mit Seitenleiste', 'Die Einstellungen sind in Seiten mit Karten aufgeteilt, und Schalter ersetzen die Checkboxen. Stati und Antwortvorlagen lassen sich per Ziehen sortieren.'],
      ['Neues Status-Menü', 'Die Stati erscheinen als Kacheln, die Vorlagen als Liste mit vollem Text. Das Menü wird nie höher als das Fenster und scrollt bei vielen Vorlagen.'],
      ['Sortieren nach Notiz', 'Tickets lassen sich auch nach ihrer Notiz sortieren.']
    ]
  },
  {
    version: '3.0.5',
    date: '06.10.2026',
    items: [
      ['Updates alle 5 Minuten', 'Dayboard prüft häufiger auf neue Versionen. Ein schon geladenes Update wird nicht noch einmal heruntergeladen.']
    ]
  },
  {
    version: '3.0.4',
    date: '06.10.2026',
    items: [
      ['Sortier-Menü', 'Die Kriterien sind Boxen, die du an die richtige Stelle ziehst. Die Checkboxen sehen besser aus.']
    ]
  },
  {
    version: '3.0.3',
    date: '06.10.2026',
    items: [
      ['Sortierung selbst wählen', 'Bei den Tickets bestimmst du Kriterien, deren Reihenfolge und die Richtung selbst.'],
      ['Maximieren animiert wieder', 'Das Fenster wächst beim Maximieren wieder sanft.'],
      ['Nur noch eine Fassung', 'Die alte Electron-Variante ist entfernt. Dayboard läuft nur noch als Windows-App.']
    ]
  },
  {
    version: '3.0.2',
    date: '06.10.2026',
    items: [
      ['Eigene Windows-App', 'Dayboard ist jetzt in C# mit WebView2 geschrieben und braucht kein mitgeliefertes Chromium mehr. Updates kommen über GitHub.'],
      ['Ruhigeres Blau', 'Ticket-Nummern und das „Lowest“-Kennzeichen sind in gedämpfterem Blau gehalten.']
    ]
  }
]

// Datum der Einträge (TT.MM.JJJJ) auf Englisch als „8 Dec 2026“, auf Deutsch unverändert.
function formatDate (d) {
  if (language() !== 'en') return d
  const [day, month, year] = String(d).split('.').map((n) => parseInt(n, 10))
  if (!day || !month || !year) return d
  return new Date(year, month - 1, day).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })
}

const parse = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0)

function compare (a, b) {
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0)
  return 0
}

export async function showPatchNotes () {
  const { version } = await api.appInfo()
  const seen = await api.getSeenVersion()
  if (seen === version) return
  await api.setSeenVersion(version)
  // Erster Start nach der Installation: nichts „Neues“ zu zeigen.
  if (!seen) return

  const news = PATCHNOTES.filter((n) => compare(n.version, seen) > 0 && compare(n.version, version) <= 0)
  if (news.length) {
    newSince = seen
    present()
  }
}

/** Alle Versionen auflisten (Knopf unter Einstellungen › Info). */
export function showAllPatchNotes () {
  present()
}

// Letzte gesehene Version vor diesem Start: neuere Einträge bekommen „Neu“.
let newSince = null

function present () {
  const overlay = $('patchnotes')
  const close = () => {
    overlay.hidden = true
    overlay.replaceChildren()
    document.removeEventListener('keydown', onKey, true)
    overlay.removeEventListener('pointerdown', onDown)
  }
  const onKey = (e) => {
    if (e.key === 'Escape' || e.key === 'Enter') { e.stopPropagation(); close() }
  }
  const onDown = (e) => { if (e.target === overlay) close() }

  const body = el('div', 'patchnotes-body')
  let i = 0
  for (const n of PATCHNOTES) {
    const head = el('div', 'patchnotes-version', t('Version {version}', { version: n.version }))
    if (newSince && compare(n.version, newSince) > 0) head.appendChild(el('em', 'pn-new', t('Neu')))
    head.appendChild(el('span', '', formatDate(n.date)))
    const list = el('ul')
    for (const [title, text] of n.items) {
      const li = el('li')
      li.style.setProperty('--i', String(Math.min(i++, 12)))
      li.append(el('b', '', t(title)), el('span', 'pn-text', t(text)))
      list.appendChild(li)
    }
    body.append(head, list)
  }

  const modal = el('div', 'modal patchnotes')
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-label', t('Neuerungen'))
  const headBar = el('div', 'modal-head')
  headBar.appendChild(el('h2', '', t('Patchnotes')))
  const ok = el('button', 'btn btn-primary', t('Los geht’s'))
  ok.style.marginLeft = 'auto'
  ok.addEventListener('click', close)
  const foot = el('div', 'modal-foot')
  foot.appendChild(ok)
  modal.append(headBar, body, foot)
  overlay.replaceChildren(modal)

  overlay.addEventListener('pointerdown', onDown)
  document.addEventListener('keydown', onKey, true)
  overlay.hidden = false
  ok.focus()
}
