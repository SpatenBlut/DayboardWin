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

        // Knopf „✦ Mit KI verbessern“ im Kommentarfeld (Werkzeug „Tickets“, schon sichtbar):
        //  - Entwurf umformulieren, Rechtschreibung, freundlicher/kürzer; Ergebnis erst als
        //    Vorschlag ins Feld, gesendet wird nur per „Intern senden“/„An Kunde senden“.
        //  - Anbieter noch offen: Firmen-KI (Copilot / Azure OpenAI) oder Claude-API mit
        //    Schlüssel unter Einstellungen → Verbindungen. Ticketinhalte verlassen dabei den PC.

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
