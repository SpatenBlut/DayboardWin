namespace Dayboard.Core;

// Englische Texte zu den deutschen Meldungen (Host). Schlüssel = exakt der deutsche Text in L.T / L.F.
internal static partial class L
{
    static partial void AddHost(Dictionary<string, string> d)
    {
        AddTicketAi(d);

        // Mehrere Module
        d["Unbekannte Funktion: {0}"] = "Unknown function: {0}";

        // AiModule.cs
        d["Strata nicht gefunden"] = "Strata not found";
        d["Strata startet gerade …"] = "Strata is starting …";
        d["Strata gefunden ({0}) – Server läuft nicht, startet bei der ersten Anfrage"] = "Strata found ({0}) – server not running, starts with the first request";
        d["Strata gefunden ({0}) – Server läuft nicht, noch nicht eingerichtet"] = "Strata found ({0}) – server not running, not set up yet";
        d["Klappt ✓ – Strata antwortet ({0:0.0} s{1})"] = "Works ✓ – Strata responds ({0:0.0} s{1})";
        d["Ticket fehlt"] = "Ticket missing";

        // Bridge.cs
        d["Ungültige Nachricht"] = "Invalid message";
        d["Config fehlt"] = "Config missing";
        d["Todos fehlen"] = "To-dos missing";
        d["Ticket-Status fehlt"] = "Ticket status missing";
        d["KI-Modell wählen"] = "Choose AI model";
        d["GGUF-Modell (*.gguf)|*.gguf"] = "GGUF model (*.gguf)|*.gguf";
        d["Ordner anhängen"] = "Attach folders";
        d["Dateien anhängen"] = "Attach files";
        d["Ungültiger Zeitraum"] = "Invalid time range";

        // HubApiModule.cs
        d["Ungültiges Ticket: {0}"] = "Invalid ticket: {0}";
        d["Die Automation hat keine Anweisung."] = "The automation has no instruction.";

        // MainWindow.cs / Program.cs
        d["Die Oberfläche (Microsoft Edge WebView2) konnte nicht gestartet werden:"] = "The interface (Microsoft Edge WebView2) could not be started:";
        d["Deine Daten aus dem bisherigen Dayboard-Ordner konnten nicht in den HUB übernommen werden. Es wurde nichts gelöscht – beim nächsten Start wird es erneut versucht."] =
            "Your data from the previous Dayboard folder could not be moved into HUB. Nothing was deleted – it will be tried again at the next start.";

        // TicketAiModule.cs
        d["Chat fehlt"] = "Chat missing";

        // TicketWindow.cs
        d["‹  Zurück"] = "‹  Back";
        d["↻  Neu laden"] = "↻  Reload";
        d["Im Browser öffnen"] = "Open in browser";
        d["Link kopieren"] = "Copy link";
        d["Link im Browser öffnen"] = "Open link in browser";

        // Toast.cs
        d["Kommentar von {0}"] = "Comment from {0}";
        d["Meldung einer Automation"] = "Message from an automation";
        d["Neues Ticket"] = "New ticket";
        d["Schliessen"] = "Close";
        d["+ 1 weitere Meldung"] = "+ 1 more message";
        d["+ {0} weitere Meldungen"] = "+ {0} more messages";
    }
}
