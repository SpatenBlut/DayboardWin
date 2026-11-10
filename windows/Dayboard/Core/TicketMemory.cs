using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Gedächtnis der Ticket-KI: Tickets, die du gelöst hast, mit deinen Antworten –
/// nur lokal in dayboard\ticket-memory.json. Gesammelt wird ab dem ersten Start
/// dieser Funktion („since“), nichts davor. „Antwort generieren“ nimmt daraus die
/// ähnlichsten Fälle als Beispiele, damit der Entwurf so klingt wie du.
/// </summary>
public static partial class TicketMemory
{
    public const string FileName = @"dayboard\ticket-memory.json";

    private const int MaxTickets = 800;
    private const int PerRun = 20; // Details je Lauf – der Rest folgt beim nächsten
    private static readonly TimeSpan MinInterval = TimeSpan.FromMinutes(5);

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static DateTime _lastRun = DateTime.MinValue;

    /// <summary>Neu gelöste Tickets nachtragen. Läuft schon einer oder war es eben erst dran: nichts tun.</summary>
    public static async Task<JsonObject> Collect(JiraClient jira)
    {
        if (DateTime.UtcNow - _lastRun < MinInterval || !await Gate.WaitAsync(0)) return Info();
        try
        {
            _lastRun = DateTime.UtcNow;
            var memory = Store.ReadObject(FileName);
            if (!DateTimeOffset.TryParse(memory.Str("since"), out var since))
            {
                // Erster Lauf: ab jetzt sammeln.
                memory = new JsonObject { ["since"] = DateTimeOffset.Now.ToString("o"), ["tickets"] = new JsonArray() };
                Store.Write(FileName, memory);
                return Info(memory);
            }

            var tickets = memory["tickets"] as JsonArray ?? new JsonArray();
            var known = tickets.Select(t => t.Str("key")).ToHashSet();
            var keys = (await jira.ResolvedByMe(since)).Where(k => !known.Contains(k)).Take(PerRun).ToList();
            var added = 0;
            foreach (var key in keys)
            {
                try
                {
                    var detail = await jira.TicketDetail(key);
                    TicketArchive.Save(detail);
                    if (FromDetail(detail) is { } entry)
                    {
                        tickets.Add(entry);
                        added++;
                    }
                    else
                    {
                        // Ohne eigene Antwort nichts zu lernen – trotzdem merken, sonst käme es jedes Mal wieder.
                        tickets.Add(new JsonObject { ["key"] = key, ["skip"] = true });
                    }
                }
                catch (Exception err)
                {
                    Log.Line($"ticket-gedächtnis: {key} nicht lesbar ({err.Message})");
                }
            }
            if (keys.Count == 0) return Info(memory);

            while (tickets.Count > MaxTickets) tickets.RemoveAt(0);
            memory["tickets"] = tickets;
            Store.Write(FileName, memory);
            if (added > 0) Log.Line($"ticket-gedächtnis: {added} gelöste Tickets dazugelernt");
            return Info(memory);
        }
        finally
        {
            Gate.Release();
        }
    }

    public static JsonObject Info(JsonObject? memory = null)
    {
        memory ??= Store.ReadObject(FileName);
        var count = (memory["tickets"] as JsonArray ?? new JsonArray()).Count(t => !t.Bool(false, "skip"));
        return new JsonObject { ["ok"] = true, ["since"] = memory.Str("since") is { Length: > 0 } s ? s : null, ["count"] = count };
    }

    /// <summary>Aus einem gelösten Ticket das Lernbare: worum es ging und was du geantwortet hast.</summary>
    private static JsonObject? FromDetail(JsonObject t)
    {
        var replies = (t["comments"] as JsonArray ?? new JsonArray())
            .Where(c => c.Bool(false, "mine") && Plain(c.Str("body")).Length > 0)
            .OrderBy(c => c.Str("created"))
            .Select(c => (JsonNode?)new JsonObject
            {
                ["public"] = c?["public"]?.DeepClone(),
                ["text"] = Cut(Plain(c.Str("body")), 1500)
            })
            .ToArray();
        if (replies.Length == 0) return null;
        return new JsonObject
        {
            ["key"] = t.Str("key"),
            ["summary"] = t.Str("summary"),
            ["type"] = t.Str("type"),
            ["description"] = Cut(Plain(t.Str("description")), 1500),
            ["resolution"] = t.Str("resolution"),
            ["resolved"] = t.Str("resolved"),
            ["replies"] = new JsonArray(replies)
        };
    }

    /// <summary>Ein Kommentar als Zeile für die Prompts: „2026-01-31 [Autor, internal] Text“.</summary>
    public static string CommentLine(JsonNode? c, int maxLength, bool withDate = true)
    {
        var who = c.Bool(false, "mine") ? "Agent" : c.Str("author");
        var when = withDate && c.Str("created") is { Length: > 9 } at ? at[..10] + " " : "";
        return $"{when}[{who}{(c.Bool(true, "public") ? "" : ", internal")}] {Cut(Plain(c.Str("body")), maxLength)}";
    }

    /// <summary>Die ähnlichsten gelernten Tickets (Wörter in Titel und Beschreibung, gleicher Typ zählt mit), aufgefüllt mit den neuesten.</summary>
    public static List<JsonObject> Examples(string type, string summary, string description, int count)
    {
        var tickets = (Store.ReadObject(FileName)["tickets"] as JsonArray ?? new JsonArray())
            .OfType<JsonObject>()
            .Where(t => !t.Bool(false, "skip"))
            .ToList();
        var words = Words($"{summary} {summary} {description}");
        var scored = tickets
            .Select((t, i) =>
            {
                var other = Words($"{t.Str("summary")} {t.Str("summary")} {t.Str("description")}");
                var overlap = words.Count(other.Contains);
                var score = overlap / Math.Sqrt(Math.Max(1, other.Count)) + (type.Length > 0 && t.Str("type") == type ? 0.3 : 0);
                return (t, i, score);
            })
            .ToList();
        var similar = scored.Where(x => x.score > 0.35).OrderByDescending(x => x.score).Take(count).Select(x => x.t).ToList();
        foreach (var recent in scored.OrderByDescending(x => x.i).Select(x => x.t))
        {
            if (similar.Count >= count) break;
            if (!similar.Contains(recent)) similar.Add(recent);
        }
        return similar;
    }

    private static readonly HashSet<string> Stop = new(StringComparer.OrdinalIgnoreCase)
    {
        "und", "oder", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "ist", "sind", "mit", "für", "von", "auf", "bei",
        "nicht", "bitte", "danke", "hallo", "gruss", "grüsse", "freundliche", "the", "and", "for", "with", "please", "thanks", "hello"
    };

    private static HashSet<string> Words(string text) =>
        WordRx().Matches(text.ToLowerInvariant()).Select(m => m.Value).Where(w => w.Length >= 3 && !Stop.Contains(w)).ToHashSet();

    /// <summary>Marken der Oberfläche (Erwähnung, Bild) in Klartext.</summary>
    public static string Plain(string text) =>
        text.Replace("\u0001", "@").Replace("\u0002", "").Replace("\u0003", "[Bild: ").Replace("\u0004", "]").Trim();

    public static string Cut(string text, int max) => text.Length <= max ? text : text[..max].TrimEnd() + " …";

    [GeneratedRegex(@"\p{L}[\p{L}\d]+")] private static partial Regex WordRx();
}
