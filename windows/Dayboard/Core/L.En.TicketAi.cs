namespace Dayboard.Core;

// Englische Texte zu den deutschen Meldungen (Core TicketAi*.cs, aufgerufen aus AddHost). Schlüssel = exakt der deutsche Text in L.T / L.F.
internal static partial class L
{
    private static void AddTicketAi(Dictionary<string, string> d)
    {
        // TicketAi.cs
        d["Keine Frage zum Beantworten."] = "No question to answer.";
        d["Keine klare Antwort der KI zu {0}."] = "No clear answer from the AI for {0}.";

        // TicketAiBridge.cs
        d["Keine Frage zum Kopieren."] = "No question to copy.";
        d["Bitte zuerst die Antwort von Claude einfügen."] = "Please paste Claude's answer first.";
        d["Diese Antwort ist zu lang. Bitte nur die Antwort von Claude einfügen."] = "This answer is too long. Please paste only Claude's answer.";

        // TicketAiTasks.cs
        d["Die KI hat keine brauchbare Liste geliefert – bitte nochmals versuchen."] = "The AI did not return a usable list – please try again.";

        // TicketAiTools.cs
        d["Die KI hat eine Aktion unlesbar geschrieben."] = "The AI wrote an action that could not be read.";
        d["Über die Zwischenablage kann die KI nichts nachlesen."] = "Via the clipboard the AI cannot look anything up.";
        d["Lesen „{0}“ ist ausgeschaltet (Einstellungen → KI-Endpunkte)."] = "Reading “{0}” is turned off (Settings → AI endpoints).";
        d["Zu viele Aktionen auf einmal."] = "Too many actions at once.";
        d["Der Endpunkt „{0}“ braucht eine Bestätigung – in einer Automation geht das nicht."] = "The endpoint “{0}” needs a confirmation – that is not possible in an automation.";
        d["Der eigene Endpunkt „{0}“ ist ausgeschaltet (Einstellungen → KI-Endpunkte)."] = "The custom endpoint “{0}” is turned off (Settings → AI endpoints).";
        d["Die Aktion „{0}“ gibt es nicht."] = "The action “{0}” does not exist.";
        d["„{0}“ braucht eine Bestätigung – in einer Automation geht das nicht."] = "“{0}” needs a confirmation – that is not possible in an automation.";
        d["Der Endpunkt „{0}“ ist ausgeschaltet (Einstellungen → KI-Endpunkte)."] = "The endpoint “{0}” is turned off (Settings → AI endpoints).";
        d["Aktion „{0}“ passt nicht zu diesem Chat."] = "Action “{0}” does not fit this chat.";
        d["Die Verläufe unter {0} schreibt der HUB."] = "The histories under {0} are written by HUB.";
        d["Die Notiz {0} ist leer."] = "The note {0} is empty.";
        d["Notiz {0} gelöscht"] = "Note {0} deleted";
        d["Notiz {0} ergänzt"] = "Note {0} extended";
        d["Notiz {0} geschrieben"] = "Note {0} written";
        d["Was soll sich die KI merken?"] = "What should the AI remember?";
        d["Computerdaten"] = "Computer data";
        d["Einstellungen"] = "Settings";
        d["System-Prompts"] = "System prompts";
        d["KI-Modelle"] = "AI models";
        d["Dokumentation"] = "Documentation";
        d["Webseite"] = "Web page";
        d["Termine"] = "Appointments";
        d["Benachrichtigungen"] = "Notifications";
        d["HUB-Daten"] = "HUB data";
        d["(leer)"] = "(empty)";
        d["Modell der Ticket-Funktionen (claude/…, leer = lokal)"] = "Model for the ticket features (claude/…, empty = local)";
        d["Lokale Engine (llama oder strata)"] = "Local engine (llama or strata)";
        d["Grösse des Strata-Modells"] = "Size of the Strata model";
        d["Kontext in Tokens (0 = automatisch)"] = "Context in tokens (0 = automatic)";
        d["Minuten bis zum Entladen (0 = nie)"] = "Minutes until unloading (0 = never)";
        d["Temperatur (0–2)"] = "Temperature (0–2)";
        d["Denkstufe von Claude (low, medium, high, xhigh, max)"] = "Claude's thinking level (low, medium, high, xhigh, max)";
        d["Denken lokaler Modelle (auto, on, off)"] = "Thinking of local models (auto, on, off)";
        d["Für {0} fehlt der neue Wert."] = "The new value for {0} is missing.";
        d["Die Einstellung {0} kann die KI nicht ändern."] = "The AI cannot change the setting {0}.";
        d["Einstellung ändern: {0}"] = "Change setting: {0}";
        d["Die Einstellung {0} kann die KI nicht ändern (Zugangsdaten und Server-Adressen bleiben bei dir)."] = "The AI cannot change the setting {0} (credentials and server addresses stay with you).";
        d["Die Einstellung {0} gibt es nicht."] = "The setting {0} does not exist.";
        d["Der Wert für {0} hat den falschen Typ."] = "The value for {0} has the wrong type.";
        d["Ungültiger Kontext."] = "Invalid context.";
        d["Ausführen"] = "Run";
        d["Das Ticket {0} ist in diesem Chat nicht bekannt."] = "The ticket {0} is not known in this chat.";
        d["Der Kommentar zu {0} ist leer."] = "The comment on {0} is empty.";
        d["Der Kommentar zu {0} ist zu lang."] = "The comment on {0} is too long.";
        d["Antwort in {0}"] = "Reply in {0}";
        d["Den System-Prompt {0} gibt es nicht."] = "The system prompt {0} does not exist.";
        d["System-Prompt zurücksetzen: {0}"] = "Reset system prompt: {0}";
        d["System-Prompt ändern: {0}"] = "Change system prompt: {0}";
        d["Speichern"] = "Save";
        d["Für den Download fehlt der Link."] = "The link for the download is missing.";
        d["KI-Modell herunterladen"] = "Download AI model";
        d["{0}\nVon Hugging Face, danach wird es als lokales Modell gewählt."] = "{0}\nFrom Hugging Face, then it is selected as the local model.";
        d["Herunterladen"] = "Download";
        d["KI-Modell entfernen: {0}"] = "Remove AI model: {0}";
        d["KI-Modell wählen: {0}"] = "Select AI model: {0}";
        d["Die Datei wird von diesem PC gelöscht."] = "The file is deleted from this PC.";
        d["Es verschwindet aus der Liste, die Datei bleibt liegen."] = "It disappears from the list; the file stays where it is.";
        d["Entfernen"] = "Remove";
        d["KI-Modell aus dem Speicher nehmen"] = "Unload AI model from memory";
        d["Es lädt bei der nächsten Anfrage wieder."] = "It loads again with the next request.";
        d["Unbekannte Aktion: {0}"] = "Unknown action: {0}";
        d["Das Modell {0} gibt es nicht."] = "The model {0} does not exist.";
        d["Diese Anfrage gilt nicht mehr. Bitte die KI nochmals fragen."] = "This request is no longer valid. Please ask the AI again.";
        d["An Kunde gesendet in {0}"] = "Sent to customer in {0}";
        d["Interner Kommentar in {0}"] = "Internal comment in {0}";
        d["{0} geändert"] = "{0} changed";
        d["System-Prompt zurückgesetzt"] = "System prompt reset";
        d["System-Prompt gespeichert"] = "System prompt saved";
        d["Download gestartet (Einstellungen → KI zeigt den Fortschritt)"] = "Download started (Settings → AI shows the progress)";
        d["Modell gewählt"] = "Model selected";
        d["Modell entfernt"] = "Model removed";
        d["Modell entladen"] = "Model unloaded";
        d["{0} ausgeführt"] = "{0} executed";
        d["Unbekannte Aktion."] = "Unknown action.";

        // TicketAiPipelines.cs
        d["wenn ein Ticket in die Pipeline kommt"] = "when a ticket enters the pipeline";
        d["wenn „{0}“ abgehakt wird"] = "when “{0}” is checked off";
        d["wenn alle Schritte erledigt sind"] = "when all steps are done";
        d["bei einem neuen Kommentar"] = "on a new comment";
        d["bei jedem Abruf"] = "on every refresh";
        d["Das Ticket {0} ist hier nicht bekannt."] = "The ticket {0} is not known here.";
        d["{0} steht in keiner Pipeline."] = "{0} is not in any pipeline.";
        d["Den Schritt „{0}“ gibt es in „{1}“ nicht."] = "The step “{0}” does not exist in “{1}”.";
        d["Die Pipeline „{0}“ gibt es nicht."] = "The pipeline “{0}” does not exist.";
        d["„{0}“ ist keine Mail-Adresse."] = "“{0}” is not an e-mail address.";
        d["Die Mail ist leer."] = "The e-mail is empty.";
        d["Die Meldung ist leer."] = "The notification is empty.";
        d["Die Pipeline braucht einen Namen."] = "The pipeline needs a name.";
        d["Die Pipeline braucht mindestens einen Schritt."] = "The pipeline needs at least one step.";
        d["Name: {0} → {1}"] = "Name: {0} → {1}";
        d["Titel enthält: {0}"] = "Title contains: {0}";
        d["(nur von Hand)"] = "(manual only)";
        d["Schritte: "] = "Steps: ";
        d["Entfällt: {0}"] = "Dropped: {0}";
        d["Pipeline anlegen: {0}"] = "Create pipeline: {0}";
        d["Pipeline ändern: {0}"] = "Change pipeline: {0}";
        d["Pipeline entfernen: {0}"] = "Remove pipeline: {0}";
        d["Tickets darin zeigen wieder Notizen; ihre Häkchen bleiben gespeichert. Die Automationen der Pipeline fallen weg."] = "Tickets in it show notes again; their check marks stay saved. The pipeline's automations are removed.";
        d["Die Automation „{0}“ gibt es nicht."] = "The automation “{0}” does not exist.";
        d["Den Auslöser „{0}“ gibt es nicht (enter, step, done, comment, refresh)."] = "The trigger “{0}” does not exist (enter, step, done, comment, refresh).";
        d["Bei jedem Abruf geht nur Code – die KI wäre dafür zu langsam."] = "On every refresh only code is possible – the AI would be too slow for that.";
        d["Für den Auslöser „Schritt“ fehlt ein Schritt von „{0}“."] = "The trigger “Step” needs a step of “{0}”.";
        d["Der Code der Automation fehlt."] = "The automation's code is missing.";
        d["Die Anweisung an die KI fehlt."] = "The instruction for the AI is missing.";
        d["Die Automation ist zu lang."] = "The automation is too long.";
        d["Automation anlegen: {0}"] = "Create automation: {0}";
        d["Automation ändern: {0}"] = "Change automation: {0}";
        d["Pipeline „{0}“ · {1} · {2}"] = "Pipeline “{0}” · {1} · {2}";
        d["eigener Code (Sandkasten)"] = "custom code (sandbox)";
        d["die KI führt die Anweisung aus"] = "the AI carries out the instruction";
        d["Automation entfernen: {0}"] = "Remove automation: {0}";
        d["Aus der Pipeline „{0}“."] = "From the pipeline “{0}”.";
        d["Die Pipeline gibt es nicht mehr."] = "The pipeline no longer exists.";
        d["Pipeline „{0}“ geändert"] = "Pipeline “{0}” changed";
        d["Pipeline „{0}“ angelegt"] = "Pipeline “{0}” created";
        d["Pipeline „{0}“ entfernt"] = "Pipeline “{0}” removed";
        d["Die Automation ist leer."] = "The automation is empty.";
        d["Automation „{0}“ geändert"] = "Automation “{0}” changed";
        d["Automation „{0}“ angelegt"] = "Automation “{0}” created";
        d["Automation „{0}“ entfernt"] = "Automation “{0}” removed";
        d["Die Automation gibt es nicht mehr."] = "The automation no longer exists.";
        d["Beschreibe zuerst, was passieren soll."] = "First describe what should happen.";
        d["Die KI hat keinen Code geliefert."] = "The AI did not return any code.";
        d["Code darf nicht ins Web."] = "Code may not access the web.";
        d["Lesen „{0}“ ist für Automationen ausgeschaltet (Einstellungen → KI-Endpunkte)."] = "Reading “{0}” is turned off for automations (Settings → AI endpoints).";
        d["Die Angaben für „{0}“ sind zu lang."] = "The arguments for “{0}” are too long.";
        d["Eigener Endpunkt: {0}"] = "Custom endpoint: {0}";
    }
}
