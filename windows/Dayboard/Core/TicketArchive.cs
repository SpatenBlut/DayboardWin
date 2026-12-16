using System.Text;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Verläufe deiner Tickets als Notizen im Vault der Ticket-KI: AI\tickets\&lt;KEY&gt;.md, eine
/// Datei je Ticket mit Antrag, Beschreibung und allen Kommentaren. Gesammelt wird ab dem
/// ersten Start dieser Funktion, nichts davor. Die Notizen liegen im Suchindex
/// (<see cref="Knowledge"/>): Der Chat und „Antwort generieren“ finden so ähnliche Fälle
/// samt dem, was du dort geschrieben hast.
///
/// Der HUB schreibt eine Datei neu, sobald sich im Ticket etwas ändert. Stehen bleibt nur
/// der Abschnitt „Was ich gemacht habe“: Dort landen deine Antworten auf die Lernfragen
/// aus „Deine Aufgaben“ (<see cref="Explain"/>).
/// Welcher Stand schon abgelegt ist, steht in dayboard\ticket-archive.json.
/// </summary>
public static class TicketArchive
{
    public const string IndexFile = @"dayboard\ticket-archive.json";

    private const string ExplainHeading = "## Was ich gemacht habe";
    private const int PerRun = 12; // Details je Lauf, der Rest folgt beim nächsten Abruf
    private const int MaxComment = 6000;
    private static readonly TimeSpan AskAgainAfter = TimeSpan.FromDays(30);

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly object IndexGate = new();

    private static string NoteOf(string key) => $"{TicketVault.TicketsFolder}/{key}.md";

    private static JsonObject Tickets(JsonObject index)
    {
        if (index["tickets"] is not JsonObject tickets) index["tickets"] = tickets = new JsonObject();
        return tickets;
    }

    private static void Update(string key, Action<JsonObject> change)
    {
        lock (IndexGate)
        {
            var index = Store.ReadObject(IndexFile);
            var tickets = Tickets(index);
            if (tickets[key] is not JsonObject entry) tickets[key] = entry = new JsonObject();
            change(entry);
            Store.Write(IndexFile, index);
        }
    }

    /// <summary>
    /// Die Verläufe der offenen Tickets nachführen. issues: [{ key, stamp }], stamp ändert
    /// sich mit jedem neuen Kommentar oder Status. Gelesen wird nur, was neu oder geändert ist.
    /// Läuft schon einer: nichts tun.
    /// </summary>
    public static async Task<JsonObject> Sync(JiraClient jira, JsonArray issues)
    {
        var saved = 0;
        if (!TicketVault.Enabled || !await Gate.WaitAsync(0)) return new JsonObject { ["ok"] = true, ["saved"] = 0 };
        try
        {
            JsonObject known;
            lock (IndexGate) known = Tickets(Store.ReadObject(IndexFile));
            var due = issues
                .Where(i => JiraClient.IsIssueKey(i.Str("key")) && known[i.Str("key")].Str("stamp") != i.Str("stamp"))
                .Take(PerRun)
                .ToList();
            foreach (var issue in due)
            {
                var key = issue.Str("key");
                try
                {
                    Save(await jira.TicketDetail(key), issue.Str("stamp"));
                    saved++;
                }
                catch (Exception err)
                {
                    Log.Line($"ticket-archiv: {key} nicht ablegbar ({err.Message})");
                }
            }
            if (saved > 0) Log.Line($"ticket-archiv: {saved} Verläufe unter {TicketVault.TicketsFolder} abgelegt");
            return new JsonObject { ["ok"] = true, ["saved"] = saved };
        }
        finally
        {
            Gate.Release();
        }
    }

    /// <summary>Gehört das Ticket ins Archiv? Schon abgelegte, mir zugewiesene und solche, in denen ich geschrieben habe.</summary>
    public static bool IsMine(JsonObject detail)
    {
        lock (IndexGate)
        {
            if (Tickets(Store.ReadObject(IndexFile)).ContainsKey(detail.Str("key"))) return true;
        }
        return (detail["comments"] as JsonArray ?? []).Any(c => c.Bool(false, "mine"));
    }

    /// <summary>Verlauf eines Tickets ablegen. Scheitert das Schreiben, bleibt nur ein Eintrag im Protokoll: Das Ticket selbst geht vor.</summary>
    public static void Save(JsonObject detail, string? stamp = null)
    {
        var key = detail.Str("key");
        if (!JiraClient.IsIssueKey(key) || !TicketVault.Enabled) return;
        try
        {
            var note = NoteOf(key);
            var kept = Explanations(note);
            TicketVault.WriteAi(note, Markdown(detail) + (kept.Length > 0 ? $"\n{ExplainHeading}\n\n{kept}\n" : ""), append: false);
            Update(key, entry =>
            {
                if (stamp is not null) entry["stamp"] = stamp;
                entry["summary"] = detail.Str("summary");
                entry["saved"] = DateTimeOffset.Now.ToString("o");
                if (detail.Str("resolved") is { Length: > 0 } resolved) entry["resolved"] = resolved;
                else entry.Remove("resolved");
                entry["documented"] = (detail["comments"] as JsonArray ?? []).Any(c => c.Bool(false, "mine"));
                // Schon auf einem anderen PC erklärt: nicht noch einmal fragen.
                if (kept.Length > 0 && entry.Str("explained").Length == 0) entry["explained"] = DateTimeOffset.Now.ToString("o");
            });
        }
        catch (Exception err)
        {
            Log.Line($"ticket-archiv: {key} nicht ablegbar ({err.Message})");
        }
    }

    private static string Explanations(string note)
    {
        try { return Split(TicketVault.ReadNote(note).Replace("\r\n", "\n")).Explained; }
        catch (Exception) { return ""; } // noch keine Notiz
    }

    private static (string History, string Explained) Split(string text)
    {
        var at = text.LastIndexOf(ExplainHeading, StringComparison.Ordinal);
        return at < 0 ? (text, "") : (text[..at], text[(at + ExplainHeading.Length)..].Trim());
    }

    /// <summary>
    /// Zwei PCs haben dieselbe Notiz geändert (NoteSync). Den Verlauf schreibt der HUB selbst: Es gilt der längere,
    /// also der mit mehr Kommentaren. Von den Erklärungen bleiben beide.
    /// </summary>
    internal static string Merge(string mine, string theirs)
    {
        var ((history, said), (other, also)) = (Split(mine), Split(theirs));
        var explained = NoteSync.Union(said, also).Trim('\n');
        return (history.Trim().Length > other.Trim().Length ? history : other).TrimEnd('\n') + (explained.Length > 0 ? $"\n\n{ExplainHeading}\n\n{explained}" : "");
    }

    private static string Day(string iso) => iso.Length > 9 ? iso[..10] : iso;

    private static string OneLine(string text) => text.Replace("\r", "").Replace("\n", " ").Trim();

    /// <summary>Kompakt und immer gleich aufgebaut: Kopfdaten, Antrag, Beschreibung, Verlauf.</summary>
    private static string Markdown(JsonObject t)
    {
        var text = new StringBuilder("---\n");
        foreach (var (name, field) in new[] { ("key", "key"), ("type", "type"), ("status", "status"), ("priority", "priority"), ("reporter", "reporter"), ("assignee", "assignee"), ("resolution", "resolution") })
        {
            if (OneLine(t.Str(field)) is { Length: > 0 } value) text.Append($"{name}: \"{value.Replace("\"", "'")}\"\n");
        }
        foreach (var (name, field) in new[] { ("created", "created"), ("resolved", "resolved") })
        {
            if (t.Str(field) is { Length: > 0 } value) text.Append($"{name}: {Day(value)}\n");
        }
        text.Append("---\n");
        text.Append($"# {t.Str("key")} {OneLine(t.Str("summary"))}\n");

        var fields = t["fields"] as JsonArray ?? [];
        if (fields.Count > 0)
        {
            text.Append("\n## Antrag\n\n");
            foreach (var f in fields) text.Append($"- {OneLine(f.Str("label"))}: {OneLine(TicketMemory.Cut(TicketMemory.Plain(f.Str("value")), 500))}\n");
        }

        if (TicketMemory.Plain(t.Str("description")) is { Length: > 0 } description)
            text.Append("\n## Beschreibung\n\n").Append(TicketMemory.Cut(description, 8000)).Append('\n');

        var comments = (t["comments"] as JsonArray ?? []).OrderBy(c => c.Str("created")).ToList();
        if (comments.Count > 0)
        {
            text.Append("\n## Verlauf\n");
            foreach (var c in comments)
            {
                var who = c.Bool(false, "mine") ? "Ich" : OneLine(c.Str("author"));
                var body = TicketMemory.Cut(TicketMemory.Plain(c.Str("body")), MaxComment);
                if (body.Length == 0) continue;
                text.Append($"\n### {Day(c.Str("created"))} {who}{(c.Bool(true, "public") ? "" : " (intern)")}\n\n{body}\n");
            }
        }
        return text.ToString();
    }

    /* ------------------------------------------------------------ lernfragen */

    /// <summary>
    /// Kürzlich von mir gelöste Tickets, bei denen im Verlauf nichts von mir steht und die
    /// noch nicht erklärt oder kürzlich gefragt wurden: Kandidaten für eine Lernfrage.
    /// </summary>
    public static List<(string Key, string Summary)> Undocumented(int count)
    {
        lock (IndexGate)
        {
            return Tickets(Store.ReadObject(IndexFile))
                .Where(t => t.Value.Str("resolved").Length > 0 && !t.Value.Bool(false, "documented") && MayAsk(t.Value))
                .OrderByDescending(t => t.Value.Str("resolved"), StringComparer.Ordinal)
                .Take(count)
                .Select(t => (t.Key, t.Value.Str("summary")))
                .ToList();
        }
    }

    private static bool MayAsk(JsonNode? entry) =>
        entry.Str("explained").Length == 0
        && !(DateTimeOffset.TryParse(entry.Str("asked"), out var asked) && DateTimeOffset.Now - asked < AskAgainAfter);

    /// <summary>Darf die KI zu diesem Ticket (noch einmal) eine Lernfrage stellen?</summary>
    public static bool MayAsk(string key)
    {
        lock (IndexGate) return MayAsk(Tickets(Store.ReadObject(IndexFile))[key]);
    }

    public static void MarkAsked(string key) => Update(key, entry => entry["asked"] = DateTimeOffset.Now.ToString("o"));

    /// <summary>
    /// Gelöste Tickets, in denen von mir etwas steht (Kommentar oder Erklärung) und aus denen die KI
    /// noch keinen Lösungsweg gezogen hat – die neuesten zuerst.
    /// </summary>
    public static List<string> ToLearn(int count)
    {
        lock (IndexGate)
        {
            return Tickets(Store.ReadObject(IndexFile))
                .Where(t => t.Value.Str("resolved").Length > 0 && t.Value.Str("learned").Length == 0
                    && (t.Value.Bool(false, "documented") || t.Value.Str("explained").Length > 0))
                .OrderByDescending(t => t.Value.Str("resolved"), StringComparer.Ordinal)
                .Take(count)
                .Select(t => t.Key)
                .ToList();
        }
    }

    public static void MarkLearned(string key) => Update(key, entry => entry["learned"] = DateTimeOffset.Now.ToString("o"));

    /// <summary>
    /// Deine Antwort auf eine Lernfrage in die Notiz des Tickets schreiben. Gibt es die
    /// Notiz noch nicht, wird der Verlauf zuerst abgelegt.
    /// </summary>
    public static async Task Explain(JiraClient jira, string key, string question, string answer)
    {
        if (!JiraClient.IsIssueKey(key)) throw new Exception(L.F("Ungültige Ticketnummer: {0}", key));
        var said = answer.Trim();
        if (said.Length == 0) throw new Exception(L.T("Die Antwort ist leer."));
        if (!TicketVault.Enabled) throw new Exception(L.T("Die Wissensdatenbank ist ausgeschaltet. Einschalten kannst du sie unter Einstellungen → Wissensdatenbank."));

        var note = NoteOf(key);
        string before;
        try
        {
            before = TicketVault.ReadNote(note).Replace("\r\n", "\n");
        }
        catch (Exception)
        {
            Save(await jira.TicketDetail(key));
            before = TicketVault.ReadNote(note).Replace("\r\n", "\n");
        }
        var entry = new StringBuilder();
        if (!before.Contains(ExplainHeading, StringComparison.Ordinal)) entry.Append($"\n{ExplainHeading}\n");
        entry.Append($"\n### {DateTime.Now:yyyy-MM-dd}\n\n");
        if (OneLine(question) is { Length: > 0 } asked) entry.Append($"Frage: {asked}\n\n");
        entry.Append(TicketMemory.Cut(said, 6000));
        TicketVault.WriteAi(note, entry.ToString(), append: true);
        Update(key, e => e["explained"] = DateTimeOffset.Now.ToString("o"));
        Log.Line($"ticket-archiv: Erklärung zu {key} gespeichert");
        // Im Hintergrund: Was davon ein wiederverwendbarer Lösungsweg ist, kommt nach AI/solutions.
        _ = Task.Run(async () =>
        {
            try
            {
                await TicketAi.LearnSolution(key, said);
                MarkLearned(key);
            }
            catch (Exception err)
            {
                Log.Line($"ki lösungsweg {key} FEHLER: {err.Message}");
            }
        });
    }
}
