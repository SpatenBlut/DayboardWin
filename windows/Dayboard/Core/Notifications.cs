using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Benachrichtigungen: neue Tickets und neue Kommentare anderer Personen.
/// Eigene Datei notifications.json – ticket-status.json bleibt unberührt. Der
/// erste Abgleich legt nur die Ausgangslage fest (keine Flut an Meldungen).
/// </summary>
public static partial class Notifications
{
    private const int MaxItems = 100;

    [GeneratedRegex(@"\{[^}]*\}")] private static partial Regex Markup();
    [GeneratedRegex(@"\[~?([^\]|]*)[^\]]*\]")] private static partial Regex Link();
    [GeneratedRegex(@"\s+")] private static partial Regex Spaces();

    private static string PlainText(string text) =>
        Spaces().Replace(Link().Replace(Markup().Replace(text, " "), "$1"), " ").Trim();

    private static JsonObject Load()
    {
        var state = Store.ReadObject(Store.NotificationsFile);
        if (state["seen"] is not JsonObject) state["seen"] = new JsonObject();
        if (state["items"] is not JsonArray) state["items"] = new JsonArray();
        return state;
    }

    public static JsonArray Items() => (JsonArray)Load()["items"]!.DeepClone();

    public static JsonArray MarkRead(string? id)
    {
        var state = Load();
        foreach (var item in (JsonArray)state["items"]!)
        {
            if (item is JsonObject n && (string.IsNullOrEmpty(id) || n.Str("id") == id)) n["read"] = true;
        }
        Store.Write(Store.NotificationsFile, state);
        return (JsonArray)state["items"]!.DeepClone();
    }

    public static JsonArray Clear()
    {
        var state = Load();
        state["items"] = new JsonArray();
        Store.Write(Store.NotificationsFile, state);
        return new JsonArray();
    }

    /// <summary>
    /// Gleicht den Abruf mit dem Gemerkten ab und gibt die neu entstandenen Meldungen
    /// zurück (neueste zuerst). Eigenes zählt nie: weder eigene Kommentare noch selbst
    /// gemeldete Tickets.
    /// </summary>
    public static List<JsonObject> Update(IReadOnlyList<JsonObject> issues, Dictionary<string, JsonArray> comments, (string Name, string Key) me)
    {
        var added = new List<JsonObject>();
        var state = Load();
        // Vergleichsstand: nur schreiben, wenn sich wirklich etwas geändert hat –
        // sonst entstünde bei jedem Jira-Abruf ein Schreibvorgang samt .bak.
        var before = state.ToJsonString();
        var seen = (JsonObject)state["seen"]!;
        var items = (JsonArray)state["items"]!;
        var first = !state.Bool(false, "initialized");
        var now = DateTime.UtcNow.ToString("o");

        void Add(JsonObject n)
        {
            if (first) return;
            n["id"] = $"{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Random.Shared.Next(1_000_000)}";
            n["read"] = false;
            n["at"] = now;
            items.Insert(0, n);
            added.Insert(0, (JsonObject)n.DeepClone());
        }

        bool ReportedByMe(JsonObject issue) =>
            (issue.Str("reporterName") is { Length: > 0 } name && name == me.Name) ||
            (issue.Str("reporterKey") is { Length: > 0 } reporterKey && reporterKey == me.Key);

        foreach (var issue in issues)
        {
            var key = issue.Str("key");
            var list = comments.TryGetValue(key, out var c) ? c : new JsonArray();
            var maxId = list.Select(x => long.TryParse(x.Str("id"), out var v) ? v : 0).DefaultIfEmpty(0).Max();
            var known = seen[key] as JsonObject;

            if (known is null)
            {
                if (!ReportedByMe(issue)) Add(new JsonObject { ["type"] = "ticket", ["key"] = key, ["summary"] = issue.Str("summary"), ["text"] = issue.Str("summary") });
            }
            else
            {
                var last = known.Int(0, "lastComment");
                var fresh = list.Where(x => long.TryParse(x.Str("id"), out var v) && v > last).ToList();
                foreach (var comment in fresh)
                {
                    if (JiraClient.IsMine(comment, me)) continue;
                    var text = PlainText(comment.Str("body"));
                    Add(new JsonObject
                    {
                        ["type"] = "comment",
                        ["key"] = key,
                        ["summary"] = issue.Str("summary"),
                        ["author"] = comment.Str("author", "displayName"),
                        ["text"] = text.Length > 160 ? text[..160] : text
                    });
                }
            }
            seen[key] = new JsonObject { ["lastComment"] = Math.Max(maxId, known?.Int(0, "lastComment") ?? 0) };
        }

        state["initialized"] = true;
        while (items.Count > MaxItems) items.RemoveAt(items.Count - 1);
        if (state.ToJsonString() != before) Store.Write(Store.NotificationsFile, state);
        return added;
    }
}
