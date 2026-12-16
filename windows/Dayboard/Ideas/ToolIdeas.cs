namespace Dayboard.Ideas;

/// <summary>
/// Ideensammlung für kommende Werkzeuge im HUB – noch nicht gebaut, nur
/// festgehalten. Jede Methode steht für ein Werkzeug bzw. einen Baustein; der
/// Kommentar beschreibt, was es tun soll. Wird nicht mitkompiliert
/// (Dayboard.csproj: Compile Remove) – reine Notiz, landet nicht in der App.
///
/// Grundsatz für alles, was in deinem Namen schreibt (Teams, Jira): erst ein
/// Vorschlag im HUB, gesendet wird erst nach deiner Bestätigung als Admin –
/// also von dir, der den HUB benutzt.
/// </summary>
internal static class ToolIdeas
{
    /// <summary>Ticket-KI – Kachel ist im HUB schon angekündigt („Bald“).</summary>
    public static void TicketKi()
    {
        // Idee 1: Rückgabe-Tracker
        //  - Erkennt Tickets, bei denen ein altes Notebook zurückkommen muss
        //    (Notiz „nb rückgabe“ / „warten auf NB rückgabe“, Status „Waiting on customer“).
        //  - Nach 14 Tagen ohne Rückgabe: Erinnerung an den Benutzer auf Teams vorschlagen.
        //  - Nach weiteren 7 Tagen ohne Antwort: zweite, deutlichere Erinnerung vorschlagen.
        //  - Vor jedem Senden fragt der HUB dich (Admin) um Bestätigung; Text vorher anpassbar.
        //  - Im HUB sichtbar: Liste aller offenen Rückgaben mit Tagen seit Ausgabe und
        //    Stand der Erinnerungen (keine / 1. gesendet / 2. gesendet).
        //  - Braucht: Zugriff auf Teams (Microsoft Graph, Chat an Benutzer senden).

        // Lokale KI (Core/LocalAi.cs) ist da – „✦ Mit KI verbessern“ im Kommentarfeld nutzt sie.
        // Weitere KI-Funktionen hier bauen auf LocalAi auf (eigene Aufgabe neben Improve).

        // Idee 5: Status automatisch setzen
        //  - Die KI liest Ticketverlauf und Kommentare und schaut auf Teams nach, ob du mit
        //    dem Benutzer schon etwas besprochen hast (z. B. Abholtermin, „kommt vorbei“).
        //  - Daraus setzt sie den eigenen Status und die Notiz im Dayboard selbst –
        //    du musst sie nicht mehr von Hand nachführen.
        //  - Jede automatische Änderung zeigt kurz, worauf sie sich stützt (Kommentar / Chat).
        //  - Braucht: Teams-Chats lesen (Graph), Jira-Kommentare (schon vorhanden).
    }

    /// <summary>Lifecycle-Tickets (Notebook-Ersatz) – Ideen 2 und 3 zusammengelegt.</summary>
    public static void LifecycleCheck()
    {
        // - Kommt ein neues Ticket rein: prüfen, ob es ein Lifecycle-Ticket ist
        //   (Notebook-Ersatz / „New notebook request“ aus dem Lifecycle-Prozess).
        // - Ist es vom Vorgesetzten genehmigt: Thomas automatisch auf Teams benachrichtigen
        //   (welches Ticket, welcher Benutzer, welches Gerät).
        // - Später: das Genehmigen selbst automatisch anstossen.
        // - Noch später (komplizierter): den ganzen Lifecycle-Ablauf automatisieren –
        //   Gerät vorbereiten (Setup-Checkliste je Modell: Mac 16", Dell 14"/16",
        //   Precision 5680), Lagerstand (vorbereitet / abholbereit / zurück), Rückgabe
        //   des alten Geräts an den Rückgabe-Tracker übergeben.
    }

    /// <summary>
    /// TODO Eintritte: Active Directory und Excel-Tabelle – nach dem Lesen (gebaut, Core/Onboarding.cs) die nächsten
    /// Stufen. Bis dahin gilt: Der HUB ändert weder im AD noch in der Excel-Datei etwas. Die Sperre „AdNurLesen“ in Dayboard.csproj bricht den Build
    /// ab, sobald Code dafür auftaucht.
    /// </summary>
    public static void OnboardingInAd()
    {
        // Stufe 1 – öffnen (zuerst zusammen anschauen, was genau):
        //  - Aus dem Ticket heraus das passende Fenster aufmachen, z. B. „AD-Benutzer und -Computer“ oder die
        //    Eigenschaften dieses Kontos. Der HUB öffnet nur, geändert wird dort von Hand.

        // Stufe 2 – ändern (später, im Moment verboten):
        //  - Rufnummer in „Rufnummer“ und „Andere…“ eintragen, Passwort zurücksetzen, Home-Ordner samt Freigabe, Rollen.
        //  - Nur fest im Code, nie durch die KI, eine Automation oder freien Text aus dem Ticket.
        //  - Du kennst und siehst den Code vorher und gibst jeden Schritt einzeln frei.
        //  - Vor dem Schreiben: Konto gehört der Person im Ticket, genau ein Treffer, vorher/nachher anzeigen,
        //    Klick zur Bestätigung, Protokoll mit altem Wert zum Zurücksetzen. Erst mit einem Testkonto.
        //  - Dann die Sperre gezielt für genau diese eine Datei öffnen, nicht abschalten.

        // Excel-Tabelle selber ändern (später, im Moment ebenfalls verboten):
        //  - Zeile des Eintritts eintragen, gewählte Nummer als vergeben markieren, „P share“ auf Ja setzen.
        //  - Heute: Der HUB kopiert die Zeile und öffnet die Tabelle, eingefügt wird von Hand.
        //  - Vorher klären: Zugang (Microsoft Graph), Spalten und Blätter je Standort, gleichzeitiges Bearbeiten,
        //    Versionsverlauf zum Zurücksetzen. Nur anfügen, nie bestehende Zeilen überschreiben.
    }

    /// <summary>Übergabe-Planer – Idee 4.</summary>
    public static void HandoverPlanner()
    {
        // - Liest Notizen und Kommentare wie „Nur Mittwoch verfügbar“, „kommt vorbei mit
        //   defektem Headset“, „Teams Call, muss noch abgemacht werden“.
        // - Schlägt einen Termin vor und trägt ihn nach Bestätigung in Outlook ein
        //   (mit Ticketnummer und Benutzer).
        // - Wenn möglich fest im Code (Regeln für Wochentage/Daten), sonst per KI –
        //   entscheiden, wenn es so weit ist.
    }
}
