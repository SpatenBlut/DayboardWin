using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Abrufe für das Werkzeug „Tickets“: Listen (Queue, alle offenen, kürzlich
/// erledigt, Suche), ein Ticket mit allem Drum und Dran (Beschreibung,
/// Kommentare samt intern/öffentlich, Verlauf, Anhänge) und Kommentare schreiben.
/// </summary>
public sealed partial class JiraClient
{
    private const string ListFields = "summary,status,priority,issuetype,assignee,reporter,updated,duedate,created,resolutiondate";

    private string ProjectKey => _jira.Str("projectKey") is { Length: > 0 } p ? p : "SUP";

    /// <summary>
    /// mode: „queue“ (wie im Dayboard), „open“ (alle offenen im Projekt),
    /// „done“ (in den letzten 14 Tagen erledigt), „search“ (Text oder Nummer).
    /// Neueste zuerst. Total: wie viele es insgesamt gibt (geladen werden höchstens 200).
    /// </summary>
    public async Task<(List<JsonObject> Items, int Total)> ListTickets(string mode, string query)
    {
        if (_baseUrl.Length == 0 || _token.Length == 0) throw new Exception("Jira nicht verbunden – Token unter Einstellungen → Verbindungen");
        if (mode == "queue")
        {
            var queue = await FetchIssues();
            return (queue, queue.Count);
        }

        var project = $"project = \"{ProjectKey}\"";
        var jql = mode switch
        {
            "done" => $"{project} AND resolved >= -14d ORDER BY resolved DESC",
            "search" => SearchJql(project, query),
            _ => $"{project} AND resolution = Unresolved ORDER BY created DESC"
        };
        var url = $"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(jql)}&maxResults=200&fields={ListFields}";
        var result = await GetJson(url);
        var items = (result["issues"] as JsonArray ?? new JsonArray())
            .Where(i => i is not null)
            .Select(i =>
            {
                var issue = MapIssue(i!);
                issue["resolved"] = NullIfEmpty(i!["fields"].Str("resolutiondate"));
                return issue;
            })
            .ToList();
        return (items, Math.Max(items.Count, result.Int(items.Count, "total")));
    }

    /// <summary>Nummer („96100“), Schlüssel („SUP-96100“) oder Volltext.</summary>
    private string SearchJql(string project, string query)
    {
        var q = query.Trim();
        if (q.Length == 0) return $"{project} ORDER BY created DESC";
        if (Regex.IsMatch(q, @"^\d+$")) q = $"{ProjectKey}-{q}";
        var escaped = q.Replace("\\", "\\\\").Replace("\"", "\\\"");
        return IsIssueKey(q.ToUpperInvariant())
            ? $"{project} AND (key = \"{escaped.ToUpperInvariant()}\" OR text ~ \"{escaped}\") ORDER BY updated DESC"
            : $"{project} AND text ~ \"{escaped}\" ORDER BY updated DESC";
    }

    /* ------------------------------------------------------------ details */

    public async Task<JsonObject> TicketDetail(string key)
    {
        if (!IsIssueKey(key)) throw new Exception($"Ungültige Ticketnummer: {key}");
        const string fields = "summary,description,status,priority,issuetype,reporter,assignee,created,updated,duedate,resolution,resolutiondate,attachment,labels,comment";
        var issue = await GetJson($"{_baseUrl}/rest/api/2/issue/{key}?expand=changelog&fields={fields}");
        var f = issue["fields"];

        var detail = MapIssue(issue);
        detail["description"] = JiraText.Clean(f.Str("description"));
        detail["reporterEmail"] = NullIfEmpty(f.Str("reporter", "emailAddress"));
        detail["resolution"] = NullIfEmpty(f.Str("resolution", "name"));
        detail["resolved"] = NullIfEmpty(f.Str("resolutiondate"));
        detail["labels"] = new JsonArray((f.At("labels") as JsonArray ?? new JsonArray())
            .Select(l => (JsonNode?)JsonValue.Create(l.Str())).ToArray());

        detail["attachments"] = new JsonArray((f.At("attachment") as JsonArray ?? new JsonArray())
            .Where(a => a is not null)
            .Select(a => (JsonNode?)new JsonObject
            {
                ["name"] = a.Str("filename"),
                ["size"] = a.Int(0, "size"),
                ["url"] = a.Str("content"),
                ["created"] = NullIfEmpty(a.Str("created")),
                ["author"] = a.Str("author", "displayName")
            }).ToArray());

        var me = await CurrentUser();
        detail["comments"] = await Comments(key, f, me);
        detail["history"] = History(issue);
        return detail;
    }

    /// <summary>
    /// Kommentare über die Service-Desk-Schnittstelle – nur sie sagt, ob ein
    /// Kommentar öffentlich (für den Kunden sichtbar) oder intern ist. Geht das
    /// nicht, die normalen Jira-Kommentare ohne diese Angabe.
    /// </summary>
    private async Task<JsonArray> Comments(string key, JsonNode? fields, (string Name, string Key)? me)
    {
        JsonObject Map(JsonNode c, string created, bool? isPublic) => new()
        {
            ["id"] = c.Str("id"),
            ["author"] = c.Str("author", "displayName"),
            ["mine"] = me is { } self && IsMine(c, self),
            ["created"] = created,
            ["public"] = isPublic is { } p ? p : null,
            ["body"] = JiraText.Clean(c.Str("body"))
        };

        try
        {
            var list = new JsonArray();
            var start = 0;
            for (var page = 0; page < 10; page++)
            {
                var data = await GetJson($"{_baseUrl}/rest/servicedeskapi/request/{key}/comment?start={start}&limit=100");
                var values = data["values"] as JsonArray ?? new JsonArray();
                foreach (var c in values)
                {
                    if (c is null) continue;
                    var millis = c.At("created", "epochMillis") is JsonValue v && v.TryGetValue<long>(out var ms) ? ms : 0;
                    var created = millis > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(millis).ToString("o") : c.Str("created", "iso8601");
                    list.Add(Map(c, created, c.Bool(true, "public")));
                }
                if (data.Bool(true, "isLastPage") || values.Count == 0) break;
                start += values.Count;
            }
            return list;
        }
        catch (Exception err)
        {
            Log.Line($"tickets: Service-Desk-Kommentare für {key} nicht lesbar ({err.Message}) – nehme Jira-Kommentare");
            return new JsonArray((fields.At("comment", "comments") as JsonArray ?? new JsonArray())
                .Where(c => c is not null)
                .Select(c => (JsonNode?)Map(c!, c!.Str("created"), null)).ToArray());
        }
    }

    /// <summary>Verlauf: nur die Änderungen, die für die Bearbeitung zählen.</summary>
    private static JsonArray History(JsonNode issue)
    {
        string[] relevant = ["status", "assignee", "priority", "resolution", "Queue"];
        var list = new JsonArray();
        foreach (var h in issue.At("changelog", "histories") as JsonArray ?? new JsonArray())
        {
            if (h is null) continue;
            foreach (var item in h["items"] as JsonArray ?? new JsonArray())
            {
                var field = item.Str("field");
                if (!relevant.Contains(field, StringComparer.OrdinalIgnoreCase)) continue;
                list.Add(new JsonObject
                {
                    ["created"] = h.Str("created"),
                    ["author"] = h.Str("author", "displayName"),
                    ["field"] = field,
                    ["from"] = NullIfEmpty(item.Str("fromString")),
                    ["to"] = NullIfEmpty(item.Str("toString"))
                });
            }
        }
        return list;
    }

    /* ---------------------------------------------------------- schreiben */

    /// <summary>Kommentar über den Service Desk: public = für den Kunden sichtbar (er bekommt eine Mail).</summary>
    public async Task AddComment(string key, string body, bool isPublic)
    {
        if (!IsIssueKey(key)) throw new Exception($"Ungültige Ticketnummer: {key}");
        if (body.Trim().Length == 0) throw new Exception("Kommentar ist leer");
        await PostJson($"{_baseUrl}/rest/servicedeskapi/request/{key}/comment", new JsonObject
        {
            ["body"] = body.Trim(),
            ["public"] = isPublic
        });
        Log.Line($"tickets: Kommentar zu {key} gesendet ({(isPublic ? "öffentlich" : "intern")}, {body.Trim().Length} Zeichen)");
    }
}

/// <summary>
/// Jira-Wiki-Markup grob in lesbaren Text verwandeln – die Oberfläche zeigt
/// nur Text (kein HTML), Zeilenumbrüche bleiben.
/// </summary>
public static partial class JiraText
{
    [GeneratedRegex(@"\{(color|panel|quote|noformat|code)(:[^}]*)?\}", RegexOptions.IgnoreCase)] private static partial Regex Blocks();
    [GeneratedRegex(@"\[([^\]|]+)\|([^\]]+)\]")] private static partial Regex NamedLink();
    [GeneratedRegex(@"\[~([^\]]+)\]")] private static partial Regex Mention();
    [GeneratedRegex(@"!([^!|\s]+)(\|[^!]*)?!")] private static partial Regex Image();
    [GeneratedRegex(@"^h[1-6]\.\s*", RegexOptions.Multiline)] private static partial Regex Heading();
    [GeneratedRegex(@"\n{3,}")] private static partial Regex BlankLines();

    public static string Clean(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        var t = text.Replace("\r\n", "\n").Replace('\r', '\n');
        t = Blocks().Replace(t, "");
        t = NamedLink().Replace(t, "$1 ($2)");
        t = Mention().Replace(t, "@$1");
        t = Image().Replace(t, "[Bild: $1]");
        t = Heading().Replace(t, "");
        t = BlankLines().Replace(t, "\n\n");
        return t.Trim();
    }
}
