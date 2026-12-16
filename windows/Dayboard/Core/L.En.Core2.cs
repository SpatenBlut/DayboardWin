namespace Dayboard.Core;

// Englische Texte zu den deutschen Meldungen (Core L–W ohne TicketAi*). Schlüssel = exakt der deutsche Text in L.T / L.F.
internal static partial class L
{
    static partial void AddCore2(Dictionary<string, string> d)
    {
        // ReadOnlyHttp.cs
        d["Nur Lesen erlaubt – {0} wurde blockiert."] = "Read-only – {0} was blocked.";

        // LlamaServer.cs
        d["KI-Fehler: {0}"] = "AI error: {0}";
        d["KI-Fehler"] = "AI error";
        d["KI konnte nicht gestartet werden."] = "The AI could not be started.";
        d["Die KI konnte das Modell nicht laden. {0}"] = "The AI could not load the model. {0}";
        d["Die KI brauchte zu lange zum Laden des Modells."] = "The AI took too long to load the model.";

        // LocalAi.cs
        d["Unbekannte Engine."] = "Unknown engine.";
        d["Unbekannte Grösse."] = "Unknown size.";
        d["Ungültiger Kontext."] = "Invalid context.";
        d["Datei nicht gefunden – erwartet wird strata.exe (oder .cmd/.bat/.ps1)."] = "File not found – expected strata.exe (or .cmd/.bat/.ps1).";
        d["Ungültige Zeit bis zum Entladen."] = "Invalid time until unloading.";
        d["Ungültige Denkstufe."] = "Invalid thinking level.";
        d["Ungültige Einstellung fürs Denken."] = "Invalid thinking setting.";
        d["Ungültige Temperatur."] = "Invalid temperature.";
        d["Mindestens 512 Tokens – oder 0 für automatisch."] = "At least 512 tokens – or 0 for automatic.";
        d["Modelldatei nicht gefunden"] = "Model file not found";
        d["Modell {0}"] = "Model {0}";
        d["Vorbereiten …"] = "Preparing …";
        d["KI-Laufzeit (llama.cpp)"] = "AI runtime (llama.cpp)";
        d["Bildteil des Modells"] = "Image part of the model";
        d["Es läuft schon ein Download – bitte warten oder abbrechen."] = "A download is already running – please wait or cancel it.";
        d["Der Bildteil des Modells wird noch heruntergeladen (Fortschritt unter Einstellungen → KI). Sende die Frage danach nochmals."] = "The image part of the model is still downloading (progress under Settings → AI). Send the question again afterwards.";
        d["Dem lokalen Modell fehlte der Bildteil. Der HUB lädt ihn jetzt herunter (rund 1 GB, Fortschritt unter Einstellungen → KI). Sende die Frage danach nochmals."] = "The local model was missing its image part. HUB is downloading it now (about 1 GB, progress under Settings → AI). Send the question again afterwards.";
        d["llama-server.exe fehlt im Download"] = "llama-server.exe is missing from the download";
        d["Kein Zugriff – das Modell ist geschützt (Anmeldung/Lizenz auf Hugging Face nötig)."] = "No access – the model is gated (sign-in/license on Hugging Face required).";
        d["Datei nicht gefunden (404)."] = "File not found (404).";
        d["Zu wenig Speicherplatz auf {0} ({1:0.0} GB nötig)."] = "Not enough disk space on {0} ({1:0.0} GB needed).";
        d["Keine Daten mehr vom Server – beim nächsten Versuch geht es dort weiter."] = "The server stopped sending data – the next attempt continues from there.";
        d["Download unvollständig – beim nächsten Versuch geht es dort weiter."] = "Download incomplete – the next attempt continues from there.";
        d["Die Datei ist kein GGUF-Modell."] = "The file is not a GGUF model.";
        d["Bitte einen Hugging-Face-Link einfügen."] = "Please paste a Hugging Face link.";
        d["Das ist kein Hugging-Face-Link."] = "That is not a Hugging Face link.";
        d["Link nicht erkannt – erwartet z. B. huggingface.co/owner/modell-GGUF"] = "Link not recognized – expected e.g. huggingface.co/owner/model-GGUF";
        d["Der Link zeigt nicht auf eine .gguf-Datei."] = "The link does not point to a .gguf file.";
        d["Modell „{0}/{1}“ nicht gefunden (oder nur mit Anmeldung zugänglich)."] = "Model “{0}/{1}” not found (or only accessible after signing in).";
        d["In diesem Repo gibt es keine .gguf-Datei – bitte ein GGUF-Repo wählen."] = "This repo has no .gguf file – please choose a GGUF repo.";
        d["Nur mehrteilige Modelle in diesem Repo – die werden nicht unterstützt."] = "This repo only has multi-part models – those are not supported.";
        d["Keine Datei mit „{0}“ in diesem Repo."] = "No file with “{0}” in this repo.";
        d["Suchbegriff zu lang."] = "Search term too long.";
        d["Ungültiges Modell."] = "Invalid model.";
        d["Nicht gefunden (oder nur mit Anmeldung auf Hugging Face zugänglich)."] = "Not found (or only accessible after signing in to Hugging Face).";
        d["Hugging Face nicht erreichbar: {0}"] = "Hugging Face not reachable: {0}";
        d["Kein Text zum Verbessern."] = "No text to improve.";
        d["Der Text ist zu lang für die KI."] = "The text is too long for the AI.";
        d["Es sind keine eigenen Stati eingerichtet."] = "No custom statuses are set up.";
        d["Die KI hat keinen gültigen Status geliefert – bitte nochmals versuchen."] = "The AI did not return a valid status – please try again.";
        d["Strata ist nicht installiert – unter Einstellungen → KI steht, wie."] = "Strata is not installed – Settings → AI explains how.";
        d["Strata richtet sich noch ein ({0}) – bitte warten."] = "Strata is still setting up ({0}) – please wait.";
        d["Die KI wird noch heruntergeladen ({0}) – bitte kurz warten."] = "The AI is still downloading ({0}) – please wait a moment.";
        d["Das gewählte Modell fehlt: {0} – unter Einstellungen → KI ein anderes wählen."] = "The selected model is missing: {0} – choose another one under Settings → AI.";
        d["Die KI wird gerade heruntergeladen – Fortschritt unter Einstellungen → KI."] = "The AI is being downloaded – progress under Settings → AI.";
        d["Die KI hat keinen Text geliefert – bitte nochmals versuchen."] = "The AI returned no text – please try again.";

        // StrataServer.cs
        d["Strata ist für Qwen3.8 {0} noch nicht eingerichtet – unter Einstellungen → KI einmal „Strata einrichten“ (lädt einmalig ca. 70 GB)."] = "Strata is not set up for Qwen3.8 {0} yet – under Settings → AI, click “Set up Strata” once (one-time download of about 70 GB).";
        d["Strata nicht gefunden"] = "Strata not found";
        d["Strata konnte nicht gestartet werden."] = "Strata could not be started.";
        d["Zeitlimit bei Strata"] = "Strata timed out";
        d["Strata verlangt einen API-Schlüssel – Strata läuft schon mit anderen Einstellungen. Im Terminal `strata launch --stop`, dann nochmals."] = "Strata requires an API key – Strata is already running with different settings. Run `strata launch --stop` in a terminal, then try again.";
        d["Der Strata-Server antwortet nicht."] = "The Strata server is not responding.";
        d["Wird eingerichtet …"] = "Setting up …";
        d["Startet …"] = "Starting …";
        d["Strata konnte nicht starten (Code {0}). {1}"] = "Strata could not start (code {0}). {1}";
        d["Warte auf den Server …"] = "Waiting for the server …";
        d["Strata braucht zu lange zum Starten – unter Einstellungen → KI von Hand starten."] = "Strata is taking too long to start – start it manually under Settings → AI.";
        d["Strata richtet sich schon ein."] = "Strata is already setting up.";
        d["Strata-Fehler: {0}"] = "Strata error: {0}";
        d["Strata-Fehler"] = "Strata error";
        d["Strata antwortet nicht – es startet bei der nächsten Anfrage neu."] = "Strata is not responding – it will restart with the next request.";
        d["Strata antwortet nicht rechtzeitig."] = "Strata did not respond in time.";
        d["ca. 66–76 GB + 6 GB"] = "approx. 66–76 GB + 6 GB";

        // WebSearch.cs
        d["Bitte den API-Schlüssel eingeben."] = "Please enter the API key.";
        d["Der Schlüssel enthält Leerzeichen – bitte nochmals kopieren."] = "The key contains spaces – please copy it again.";
        d["Für die Websuche fehlt der Brave-Schlüssel – Einstellungen → Verbindungen."] = "Web search needs a Brave key – Settings → Connections.";
        d["Brave-Schlüssel ungültig oder abgelaufen."] = "Brave key invalid or expired.";
        d["Brave: Kontingent aufgebraucht oder zu viele Anfragen."] = "Brave: quota used up or too many requests.";
        d["Brave antwortet nicht wie erwartet ({0})."] = "Brave did not respond as expected ({0}).";
        d["Keine gültige Adresse."] = "Not a valid address.";
        d["Die Seite antwortet mit {0}."] = "The page responded with {0}.";
        d["Dieser Dateityp wird nicht gelesen ({0})."] = "This file type is not read ({0}).";
        d["Diese Adresse wird nicht geöffnet."] = "This address is not opened.";
        d["Interne Adressen werden nicht geöffnet."] = "Internal addresses are not opened.";
        d["Nur Adressen aus der Suche oder aus deinen Nachrichten werden geöffnet."] = "Only addresses from the search or from your messages are opened.";
        d["Zeitüberschreitung."] = "Timed out.";

        // TicketVault.cs
        d["Ungültiger Pfad im Vault: {0}"] = "Invalid path in the vault: {0}";
        d["{0} ist für die KI nicht freigegeben."] = "The AI is not allowed to read {0}.";
        d["Dieser PC hat den Schlüssel für dein Profil noch nicht."] = "This PC doesn’t have the key for your profile yet.";
        d["Deine Einstellungen sind zu gross für den Sync-Server."] = "Your settings are too large for the sync server.";
        d["Ordner der Wissensdatenbank wählen"] = "Choose the knowledge base folder";
        d["Die KI schreibt nur im Ordner {0}. {1} gehört dir."] = "The AI only writes in the {0} folder. {1} belongs to you.";
        d["Es fehlt der Name der Notiz in {0}."] = "The note name in {0} is missing.";
        d["Die Wissensdatenbank ist ausgeschaltet. Einschalten kannst du sie unter Einstellungen → Wissensdatenbank."] = "The knowledge base is turned off. You can turn it on under Settings → Knowledge base.";
        d["Die Notiz ist leer."] = "The note is empty.";
        d["Die Notiz {0} würde zu gross."] = "The note {0} would get too large.";
        d["{0} gehört zum Grundgerüst und bleibt. Der Inhalt lässt sich ersetzen."] = "{0} is part of the basic structure and stays. Its content can be replaced.";
        d["Die Notiz {0} gibt es nicht."] = "The note {0} does not exist.";
        d["Die Notiz {0} ist zu gross."] = "The note {0} is too large.";
        d["Den Ordner {0} gibt es nicht."] = "The folder {0} does not exist.";

        // TicketArchive.cs
        d["Ungültige Ticketnummer: {0}"] = "Invalid ticket number: {0}";
        d["Die Antwort ist leer."] = "The answer is empty.";

        // Onboarding.cs
        d["keine Antwort – VPN verbunden?"] = "no response – VPN connected?";
        d["Active Directory nicht erreichbar: {0}"] = "Active Directory not reachable: {0}";
        d["das AD lieferte keine einzige Nummer"] = "AD returned no number at all";
        d["Fileserver unbekannt – unter Einstellungen → Pipeline eintragen"] = "File server unknown – enter it under Settings → Pipeline";
        d["{0} nicht erreichbar (Fehler {1})"] = "{0} not reachable (error {1})";
        // Excel-Tabelle der Eintritte (OnboardingTable.cs, OnboardingTableWriter.cs)
        d["Excel ist auf diesem PC nicht installiert."] = "Excel is not installed on this PC.";
        d["Excel kann die Datei nicht öffnen – ist sie beschädigt oder durch ein Passwort geschützt?"] = "Excel can't open the file – is it damaged or password-protected?";
        d["Excel kommt nicht an die Tabelle: keine Verbindung, keine Berechtigung, oder SharePoint antwortet gerade nicht."] = "Excel can't reach the table: no connection, no permission, or SharePoint isn't responding right now.";
        d["Excel liess sich nicht starten."] = "Excel could not be started.";
        d["Excel hat nicht rechtzeitig geantwortet. Öffne die Tabelle einmal von Hand, falls Excel eine Anmeldung braucht."] = "Excel did not respond in time. Open the table by hand once in case Excel needs you to sign in.";
        d["Der Link der Excel-Tabelle fehlt – unter Einstellungen → Pipeline als Parameter eintragen."] = "The link to the Excel table is missing – enter it as a parameter under Settings → Pipeline.";
        d["Diesen Link zur Tabelle versteht der HUB nicht. Öffne sie im Browser und kopiere die Adresse (mit „sourcedoc“)."] = "The HUB doesn't understand this link to the table. Open it in the browser and copy the address (with “sourcedoc”).";
        d["Trage zuerst den Link der Tabelle ein."] = "Enter the link to the table first.";
        d["In der Tabelle fehlen Spalten für: {0}. Ordne sie unter Einstellungen → Pipeline → Excel-Tabelle zu."] = "The table has no columns for: {0}. Assign them under Settings → Pipeline → Excel table.";
        d["Dort ist keine Tabelle mit einer Kopfzeile. Stimmt der Link?"] = "There is no table with a header row there. Is the link correct?";
        d["Die Datei „{0}“ gibt es nicht."] = "The file “{0}” doesn't exist.";
        d["Die Tabelle ist gerade gesperrt – später noch einmal versuchen. Es wurde nichts geändert."] = "The table is locked right now – try again later. Nothing was changed.";
        d["Die Tabelle hat sich seit der Vorschau geändert. Es wurde nichts eingetragen – bitte die Vorschau noch einmal ansehen."] = "The table has changed since the preview. Nothing was entered – please look at the preview again.";
        d["Es gibt nichts einzutragen."] = "There is nothing to enter.";
        d["Zelle {0} ist nicht leer. Es wurde nichts gespeichert."] = "Cell {0} is not empty. Nothing was saved.";
        d["Der Wert für {0} sieht nicht richtig aus – bitte von Hand eintragen."] = "The value for {0} doesn't look right – please enter it by hand.";
        d["Ohne Kürzel lässt sich die Zeile nicht sicher finden."] = "Without an account name the row can't be found reliably.";
        d["Vor- oder Nachname fehlt im Ticket."] = "First or last name is missing in the ticket.";
        d["Das Eintrittsdatum fehlt im Ticket."] = "The start date is missing in the ticket.";
        d["Den Standort „{0}“ gibt es in der Tabelle noch nicht – bitte von Hand eintragen."] = "The location “{0}” doesn't exist in the table yet – please enter it by hand.";
        d["Für „{0}“ gibt es mehrere Zeilen ({1}) – bitte von Hand eintragen."] = "There are several rows for “{0}” ({1}) – please enter it by hand.";
        d["Diese Person steht schon mit einem anderen Kürzel in der Tabelle."] = "This person is already in the table with a different account name.";
        d["Für diesen Monat gibt es noch keinen Abschnitt, und er läge zwischen zwei anderen – die erste Zeile bitte von Hand anlegen."] = "There is no section for this month yet, and it would sit between two others – please create the first row by hand.";
        d["Nach Zeile {0} ist kein Platz mehr, ohne den Abstand zum nächsten Monat zu verlieren – bitte dort von Hand Zeilen einfügen."] = "There is no room after row {0} without losing the gap to the next month – please insert rows there by hand.";
        d["Die Kontrolle nach dem Schreiben passte nicht. Es wurde nichts gespeichert."] = "The check after writing didn't match. Nothing was saved.";
        d["SharePoint nennt den Ort der Tabelle nicht. Es wurde nichts geändert."] = "SharePoint doesn't give the location of the table. Nothing was changed.";

        // Team-Sync
        d["Das ist kein gültiger Einladungscode – bitte vollständig einfügen."] = "This is not a valid invitation code – please paste all of it.";
        d["Dieser PC ist schon verbunden – zuerst trennen."] = "This PC is already connected – disconnect it first.";
        d["Unbekanntes Profil"] = "Unknown profile";
        d["Sync-Server nicht erreichbar"] = "Sync server not reachable";
        d["Der Code ist abgelaufen oder wurde schon benutzt."] = "The code has expired or was already used.";
        d["Dieser PC wurde vom Sync-Server entfernt."] = "This PC was removed from the sync server.";
        d["Das dürfen nur Admins des Teams."] = "Only team admins can do this.";
        d["Der Sync-Server ist voll."] = "The sync server is full.";
        d["Unter dieser Adresse antwortet kein Sync-Server (HTTP {0})."] = "No sync server answers at this address (HTTP {0}).";
        d["Der Sync-Server meldet einen Fehler: {0}"] = "The sync server reports an error: {0}";
        d["Keine gültige Adresse – sie beginnt mit https://"] = "Not a valid address – it starts with https://";
        d["Nicht mit einem Sync-Server verbunden"] = "Not connected to a sync server";
        d["Adresse und Code eintragen."] = "Enter the address and the code.";
        d["Der Sync-Server hat eine unbrauchbare Antwort geschickt."] = "The sync server sent an unusable answer.";
        d["Der Sync-Server ist zu alt – bitte zuerst aktualisieren."] = "The sync server is too old – please update it first.";
        d["Das Firmenprofil lässt sich nicht lesen (anderer Team-Schlüssel?)."] = "The company profile can't be read (different team key?).";
        d["Jemand anderes hat das Firmenprofil inzwischen geändert – bitte noch einmal versuchen."] = "Someone else has changed the company profile in the meantime – please try again.";
        d["Das Firmenprofil ist zu gross – bitte ein kleineres Logo nehmen."] = "The company profile is too large – please use a smaller logo.";
    }
}
