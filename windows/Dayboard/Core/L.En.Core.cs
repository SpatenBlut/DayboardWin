namespace Dayboard.Core;

// Englische Texte zu den deutschen Meldungen (Core A–K). Schlüssel = exakt der deutsche Text in L.T / L.F.
internal static partial class L
{
    static partial void AddCore(Dictionary<string, string> d)
    {
        // AiPrompts.cs
        d["Unbekannter Prompt: {0}"] = "Unknown prompt: {0}";
        d["Der Prompt ist zu lang (höchstens {0:N0} Zeichen)."] = "The prompt is too long (at most {0:N0} characters).";
        d["Tickets"] = "Tickets";
        d["HUB"] = "HUB";
        d["AI Chat"] = "AI Chat";
        d["Pipeline"] = "Pipeline";
        d["Mit KI verbessern"] = "Improve with AI";
        d["Antwort generieren"] = "Generate reply";
        d["KI-Notiz"] = "AI note";
        d["Zusammenfassung"] = "Summary";
        d["KI-Status"] = "AI status";
        d["Deine Aufgaben"] = "Your tasks";
        d["AI Chat mit lokalem Modell"] = "AI Chat with local model";
        d["AI Chat mit Claude"] = "AI Chat with Claude";
        d["Für Claude kopieren"] = "Copy for Claude";
        d["Automation mit KI"] = "Automation with AI";
        d["KI schreibt Automations-Code"] = "AI writes automation code";
        d["Verbessert den Text im Kommentarfeld. {language} ersetzt der HUB durch die erkannte Sprache."] = "Improves the text in the comment field. The HUB replaces {language} with the detected language.";
        d["Entwirft die nächste Antwort im Stil deiner früheren Antworten. {language} ersetzt der HUB durch die Sprache des Tickets."] = "Drafts the next reply in the style of your earlier replies. The HUB replaces {language} with the ticket's language.";
        d["Schreibt eine Notiz zum Ticket."] = "Writes a note on the ticket.";
        d["Fasst ein Ticket für dich zusammen."] = "Summarizes a ticket for you.";
        d["Wählt deinen eigenen Status. Die Antwort muss das JSON am Ende des Prompts bleiben, sonst meldet der HUB einen Fehler."] = "Picks your own status. The answer must stay the JSON at the end of the prompt, otherwise the HUB reports an error.";
        d["Erstellt die Liste im Feld „Deine Aufgaben“. Die Antwort muss das JSON am Ende des Prompts bleiben."] = "Builds the list in the \"Your tasks\" field. The answer must stay the JSON at the end of the prompt.";
        d["Anweisung für den Chat. Die Regeln für erlaubte Aktionen hängt der HUB immer an."] = "Instructions for the chat. The HUB always appends the rules for allowed actions.";
        d["Steht am Anfang des kopierten Texts. Die Regeln für erlaubte Aktionen hängt der HUB immer an."] = "Goes at the start of the copied text. The HUB always appends the rules for allowed actions.";
        d["Anweisung, wenn eine Automation einer Pipeline den AI Chat arbeiten lässt. Die Regeln für erlaubte Aktionen (ohne Vorschläge) hängt der HUB immer an."] = "Instructions when a pipeline automation lets the AI Chat work. The HUB always appends the rules for allowed actions (without proposals).";
        d["Schreibt den Code einer Automation oder eines eigenen Endpunkts aus deiner Beschreibung."] = "Writes the code of an automation or a custom endpoint from your description.";

        // Calendar.cs
        d["ICS-Feed nicht erreichbar: {0}"] = "ICS feed not reachable: {0}";
        d["Outlook hat nicht rechtzeitig geantwortet (läuft Outlook bzw. reagiert es?)"] = "Outlook did not answer in time (is Outlook running and responding?)";
        d["Outlook nicht erreichbar: {0}"] = "Outlook not reachable: {0}";
        d["Outlook ist nicht installiert (klassisches Outlook nötig)."] = "Outlook is not installed (classic Outlook required).";
        d["Termine konnten nicht gefiltert werden (Datumsformat)."] = "Could not filter appointments (date format).";

        // IcsParser.cs
        d["(ohne Titel)"] = "(no title)";

        // ChatImages.cs
        d["Dieses lokale Modell kann keine Bilder lesen. Wähle Claude oder ein lokales Modell, das Bilder versteht (zum Beispiel Gemma). Bei einem von Hand abgelegten Modell gehört sein Bildteil dazu: die mmproj-Datei von derselben Hugging-Face-Seite, im selben Ordner."] = "This local model cannot read images. Choose Claude or a local model that understands images (for example Gemma). For a model you placed by hand, its image part belongs with it: the mmproj file from the same Hugging Face page, in the same folder.";

        // ChatReply.cs
        d["API-Schlüssel ungültig oder abgelaufen"] = "API key invalid or expired";
        d["Kein Guthaben mehr beim Anbieter"] = "No credit left with the provider";
        d["Zu viele Anfragen – kurz warten"] = "Too many requests – wait a moment";
        d["Anbieter überlastet – später nochmals versuchen"] = "Provider overloaded – try again later";

        // ChatStore.cs
        d["Ungültige Chat-Kennung"] = "Invalid chat ID";
        d["Chat nicht gefunden"] = "Chat not found";
        d["Chat ohne Nachrichten"] = "Chat without messages";

        // Hardware.cs
        d["Grafikkarte nicht erkannt"] = "Graphics card not detected";
        d["Strata braucht eine NVIDIA- (RTX 20–50) oder AMD-Grafikkarte (RX 7000/9000) – erkannt: {0}"] = "Strata needs an NVIDIA (RTX 20–50) or AMD graphics card (RX 7000/9000) – detected: {0}";
        d["Grafikspeicher nicht sicher erkannt ({0}) – Strata braucht 12 GB"] = "Graphics memory not reliably detected ({0}) – Strata needs 12 GB";
        d["Nur {0:0.#} GB Grafikspeicher erkannt ({1}) – Strata braucht 12 GB"] = "Only {0:0.#} GB graphics memory detected ({1}) – Strata needs 12 GB";
        d["Zu wenig Arbeitsspeicher: {0:0} GB, nötig ca. {1} GB"] = "Not enough RAM: {0:0} GB, about {1} GB needed";
        d["AMD-Karte ausserhalb RX 7000/9000 – nicht sicher unterstützt"] = "AMD card outside RX 7000/9000 – support not certain";
        d["Passt: {0:0} GB Arbeitsspeicher + {1:0} GB Grafikspeicher"] = "Fits: {0:0} GB RAM + {1:0} GB graphics memory";

        // ClaudeCli.cs
        d["Claude-CLI fehlt"] = "Claude CLI missing";
        d["Nicht angemeldet"] = "Not signed in";
        d["gesetzt"] = "set";
        d["Die Claude-CLI fehlt auf diesem PC. Einstellungen → Verbindungen → Claude zeigt, wie du sie installierst."] = "The Claude CLI is missing on this PC. Settings → Connections → Claude shows how to install it.";
        d["Das sieht nicht nach einem API-Schlüssel aus – bitte nochmals kopieren."] = "That does not look like an API key – please copy it again.";
        d["Im AI Chat gibt es neben den lokalen Modellen nur Claude."] = "Besides the local models, AI Chat only offers Claude.";
        d["Claude hat in 90 Sekunden nicht geantwortet."] = "Claude did not answer within 90 seconds.";
        d["Klappt ✓ – Claude antwortet ({0:0.0} s)"] = "Works ✓ – Claude answers ({0:0.0} s)";
        d["Claude hat in {0} Minuten nicht geantwortet."] = "Claude did not answer within {0} minutes.";
        d["Dieses Claude-Modell gibt es nicht."] = "This Claude model does not exist.";
        d["Der Claude-Schlüssel ist nicht lesbar (anderes Windows-Konto?) – bitte unter Einstellungen → Verbindungen neu eingeben."] = "The Claude key cannot be read (different Windows account?) – please enter it again under Settings → Connections.";
        d["Dieser Chat ist für Claude zu lang – bitte einen neuen beginnen."] = "This chat is too long for Claude – please start a new one.";
        d["Die Claude-CLI liess sich nicht starten."] = "The Claude CLI could not be started.";
        d["Die CLI wurde ohne Antwort beendet (Code {0})."] = "The CLI exited without an answer (code {0}).";
        d["Keine Frage zum Beantworten."] = "No question to answer.";
        d["Bei Claude nicht angemeldet – bitte unter Einstellungen → Verbindungen → Claude anmelden."] = "Not signed in to Claude – please sign in under Settings → Connections → Claude.";

        // CloudAi.cs
        d["Eigene Adresse"] = "Custom address";
        d["Unbekannter Anbieter."] = "Unknown provider.";
        d["Bitte den API-Schlüssel eingeben."] = "Please enter the API key.";
        d["Der Schlüssel enthält Leerzeichen – bitte nochmals kopieren."] = "The key contains spaces – please copy it again.";
        d["Anbieter nicht gefunden."] = "Provider not found.";
        d["Modell „{0}“ gibt es bei {1} nicht."] = "Model \"{0}\" does not exist at {1}.";
        d["Dieses Modell gibt es nicht (mehr)."] = "This model does not exist (any more).";
        d["Bitte die Adresse der Schnittstelle angeben, z. B. https://api.example.com/v1"] = "Please enter the API address, e.g. https://api.example.com/v1";
        d["Nur https – http geht nur für Adressen auf diesem PC (localhost)."] = "Only https – http works only for addresses on this PC (localhost).";
        d["{0} nicht erreichbar: {1}"] = "{0} not reachable: {1}";
        d["{0} liefert keine Modellliste – ist die Adresse richtig (meist mit /v1 am Ende)?"] = "{0} returns no model list – is the address correct (usually ending in /v1)?";
        d["{0} meldet keine Modelle."] = "{0} reports no models.";
        d["Das gewählte Cloud-Modell gibt es nicht mehr – bitte ein anderes wählen."] = "The selected cloud model no longer exists – please choose another one.";
        d["Der Schlüssel für {0} ist nicht lesbar (anderes Windows-Konto?) – bitte unter Einstellungen → Verbindungen neu eingeben."] = "The key for {0} cannot be read (different Windows account?) – please enter it again under Settings → Connections.";

        // Confluence.cs
        d["Keine gültige Confluence-Adresse"] = "Not a valid Confluence address";
        d["Verbindung fehlgeschlagen: {0} (URL erreichbar? VPN aktiv?)"] = "Connection failed: {0} (URL reachable? VPN on?)";
        d[" (Token ungültig oder abgelaufen?)"] = " (token invalid or expired?)";
        d["Confluence hat kein JSON geliefert – Adresse und Token prüfen."] = "Confluence did not return JSON – check address and token.";
        d["Ungültige Seiten-ID"] = "Invalid page ID";

        // JiraClient.cs
        d[" (Token ungültig oder abgelaufen? Siehe Einstellungen)"] = " (token invalid or expired? See Settings)";
        d["(kein Titel)"] = "(no title)";
        d["Kein Service Desk für Projekt {0} gefunden"] = "No service desk found for project {0}";
        d["Keine Jira-URL konfiguriert"] = "No Jira URL configured";
        d["Kein Jira-Token hinterlegt – bitte in den Einstellungen setzen"] = "No Jira token stored – please set it in Settings";
        d["Keine Queue-ID eingetragen – unter Einstellungen → Verbindungen"] = "No queue ID entered – under Settings → Connections";
        d["Jira nicht verbunden"] = "Jira not connected";
        d["Die Basis-URL ist keine gültige Adresse (https://…)."] = "The base URL is not a valid address (https://…).";
        d["Kein Token eingetragen."] = "No token entered.";

        // JiraTickets.cs
        d["Kein Jira-Projekt eingetragen – unter Einstellungen → Verbindungen"] = "No Jira project entered – under Settings → Connections";
        d["Jira nicht verbunden – Token unter Einstellungen → Verbindungen"] = "Jira not connected – token under Settings → Connections";
        d["Ungültige Ticketnummer: {0}"] = "Invalid ticket number: {0}";
        d["Melder"] = "Reporter";
        d["Kommentar"] = "Comment";
        d["Bearbeiter"] = "Assignee";
        d["Erwähnt"] = "Mentioned";
        d["Nur Bilder aus dem eigenen Jira"] = "Only images from your own Jira";
        d["Bild nicht ladbar (HTTP {0})"] = "Image could not be loaded (HTTP {0})";
        d["Kein Bild"] = "Not an image";
        d["Bild zu gross"] = "Image too large";
        d["Kommentar ist leer"] = "Comment is empty";

        // Knowledge.cs
        d["Die Wissensdatenbank ist nicht lesbar."] = "The knowledge base cannot be read.";
        d["Confluence ist noch nicht eingerichtet – Adresse und Token unter Verbindungen."] = "Confluence is not set up yet – address and token under Connections.";
        d["Seiten auflisten"] = "Listing pages";
        d["Seiten laden"] = "Loading pages";
        d["Suchindex bauen"] = "Building search index";
        d["{0} Seiten konnten nicht gelesen werden."] = "{0} pages could not be read.";

        // HubEndpoints.cs
        d["Computerdaten: CPU, RAM, GPU, Laufwerke, Prozesse"] = "Computer data: CPU, RAM, GPU, drives, processes";
        d["Alle HUB-Einstellungen (Geheimnisse verborgen) und die Version"] = "All HUB settings (secrets hidden) and the version";
        d["System-Prompts auflisten und lesen"] = "List and read system prompts";
        d["Lokale KI-Modelle und Download"] = "Local AI models and download";
        d["Modelle auf Hugging Face suchen"] = "Search models on Hugging Face";
        d["Pipelines mit Schritten und Automationen"] = "Pipelines with steps and automations";
        d["Beliebiges Ticket samt Kommentaren aus Jira"] = "Any ticket with its comments from Jira";
        d["Firmendokumentation, Wissensdatenbank und Ticket-Verläufe durchsuchen"] = "Search company documentation, knowledge base and ticket histories";
        d["Wissensdatenbank lesen (nur freigegebene Ordner)"] = "Read the knowledge base (allowed folders only)";
        d["Termine"] = "Appointments";
        d["Benachrichtigungen"] = "Notifications";
        d["Websuche (Brave) und Seiten aus den Treffern lesen"] = "Web search (Brave) and reading pages from the results";
        d["Notiz an ein Ticket hängen"] = "Attach a note to a ticket";
        d["Eigenen Status eines Tickets setzen"] = "Set your own status of a ticket";
        d["Zusammenfassung am Ticket speichern"] = "Save a summary on the ticket";
        d["Schritt der Pipeline eines Tickets abhaken"] = "Check off a step of a ticket's pipeline";
        d["Ticket in eine Pipeline stellen oder herausnehmen"] = "Put a ticket into a pipeline or take it out";
        d["Todo anlegen"] = "Create a todo";
        d["Mail-Entwurf im Mailprogramm öffnen (senden tust du)"] = "Open a mail draft in the mail program (you send it)";
        d["Meldung im HUB zeigen"] = "Show a message in the HUB";
        d["Notizen im eigenen Ordner AI der Wissensdatenbank schreiben"] = "Write notes in its own AI folder of the knowledge base";
        d["Notizen im eigenen Ordner AI löschen"] = "Delete notes in its own AI folder";
        d["Kommentar in Jira (intern oder an den Kunden)"] = "Comment in Jira (internal or to the customer)";
        d["Einstellung ändern (keine Zugangsdaten, keine Server-Adressen)"] = "Change a setting (no credentials, no server addresses)";
        d["System-Prompt ändern"] = "Change a system prompt";
        d["KI-Modell herunterladen"] = "Download an AI model";
        d["KI-Modell wählen"] = "Choose an AI model";
        d["KI-Modell entfernen"] = "Remove an AI model";
        d["KI-Modell aus dem Speicher nehmen"] = "Unload the AI model from memory";
        d["Pipeline anlegen oder ändern"] = "Create or change a pipeline";
        d["Pipeline entfernen"] = "Remove a pipeline";
        d["Automation einer Pipeline anlegen oder ändern"] = "Create or change a pipeline automation";
        d["Automation entfernen"] = "Remove an automation";
    }
}
