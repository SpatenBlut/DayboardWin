using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Jira-Abruf: Service-Desk-Queue oder eigene JQL. Gleiche Logik wie bisher,
/// nur ohne Umweg über Chromium – HttpClient nutzt den Windows-
/// Zertifikatsspeicher (Firmen-CA) und den System-Proxy ebenso.
/// </summary>
public sealed partial class JiraClient
{
    private static readonly HttpClient WriteHttp = CreateHttp(false);
    private static readonly HttpClient ReadHttp = CreateHttp(true);

    private readonly string _baseUrl;
    private readonly string _token;
    private readonly JsonObject _jira;
    private readonly HttpClient Http;

    [GeneratedRegex(@"^[A-Z][A-Z0-9_]*-\d+$")]
    private static partial Regex IssueKey();

    public JiraClient(JsonObject config) : this(config, false)
    {
    }

    private JiraClient(JsonObject config, bool readOnly)
    {
        _jira = config["jira"] as JsonObject ?? new JsonObject();
        _baseUrl = _jira.Str("baseUrl").TrimEnd('/');
        _token = _jira.Str("token");
        Http = readOnly ? ReadHttp : WriteHttp;
    }

    /// <summary>Für die Ticket-KI: kann nur lesen. Kommentieren scheitert im <see cref="ReadOnlyHandler"/>.</summary>
    public static JiraClient ReadOnly(JsonObject config) => new(config, true);

    private static HttpClient CreateHttp(bool readOnly)
    {
        var handler = new HttpClientHandler
        {
            UseDefaultCredentials = true, // Windows-Anmeldung für Proxy/SSO
            AutomaticDecompression = DecompressionMethods.All
        };
        var http = readOnly
            ? new HttpClient(new ReadOnlyHandler(handler)) { Timeout = TimeSpan.FromSeconds(45) }
            : new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(45) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Dayboard");
        return http;
    }

    public static bool IsIssueKey(string key) => IssueKey().IsMatch(key);

    /* -------------------------------------------------------------- http */

    public Task<JsonNode> GetJson(string url) => SendJson(HttpMethod.Get, url, null);

    public Task<JsonNode> PostJson(string url, JsonNode body) => SendJson(HttpMethod.Post, url, body);

    private async Task<JsonNode> SendJson(HttpMethod method, string url, JsonNode? body)
    {
        using var request = new HttpRequestMessage(method, url);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (body is not null) request.Content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
        if (_token.Length > 0) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _token);

        HttpResponseMessage response;
        try
        {
            response = await Http.SendAsync(request);
        }
        catch (Exception err)
        {
            throw new Exception(L.F("Verbindung fehlgeschlagen: {0} (URL erreichbar? VPN aktiv?)", err.Message));
        }

        using (response)
        {
            var text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                var detail = text.Length > 300 ? text[..300] : text;
                try
                {
                    var parsed = JsonNode.Parse(text);
                    var messages = new List<string>();
                    if (parsed?["errorMessages"] is JsonArray list) messages.AddRange(list.Select(m => m?.ToString() ?? ""));
                    if (parsed?["errors"] is JsonObject errors) messages.AddRange(errors.Select(e => e.Value?.ToString() ?? ""));
                    if (messages.Count > 0) detail = string.Join(" | ", messages);
                }
                catch
                {
                    // Body ist kein JSON – Rohtext behalten.
                }

                var status = (int)response.StatusCode;
                var hint = status is 401 or 403 ? L.T(" (Token ungültig oder abgelaufen? Siehe Einstellungen)") : "";
                throw new Exception($"HTTP {status}{hint}: {detail}");
            }
            return string.IsNullOrWhiteSpace(text) ? new JsonObject() : JsonNode.Parse(text) ?? new JsonObject();
        }
    }

    /* -------------------------------------------------------------- jira */

    private JsonObject MapIssue(JsonNode issue)
    {
        var key = issue.Str("key");
        var f = issue["fields"];
        return new JsonObject
        {
            ["key"] = key,
            ["summary"] = f.Str("summary") is { Length: > 0 } s ? s : L.T("(kein Titel)"),
            ["status"] = f.Str("status", "name"),
            ["statusCategory"] = f.Str("status", "statusCategory", "key") is { Length: > 0 } c ? c : "undefined",
            ["priority"] = f.Str("priority", "name"),
            ["type"] = f.Str("issuetype", "name"),
            ["assignee"] = NullIfEmpty(f.Str("assignee", "displayName")),
            // Wem das Ticket gehört – damit erkennt der Team-Sync, wessen Status gilt.
            ["assigneeKey"] = NullIfEmpty(UserKey(f?["assignee"])),
            ["reporter"] = NullIfEmpty(f.Str("reporter", "displayName")),
            // Nur für „von mir gemeldet?“ (Benachrichtigungen) – die Oberfläche zeigt sie nicht.
            ["reporterName"] = NullIfEmpty(f.Str("reporter", "name")),
            ["reporterKey"] = NullIfEmpty(UserKey(f?["reporter"])),
            // Wer das Ticket angelegt hat (im Service Desk oft ein Agent im Namen des Kunden).
            ["creatorName"] = NullIfEmpty(f.Str("creator", "name")),
            ["creatorKey"] = NullIfEmpty(UserKey(f?["creator"])),
            ["updated"] = NullIfEmpty(f.Str("updated")),
            ["created"] = NullIfEmpty(f.Str("created")),
            ["due"] = NullIfEmpty(f.Str("duedate")),
            ["url"] = $"{_baseUrl}/browse/{key}"
        };
    }

    private static string? NullIfEmpty(string value) => value.Length == 0 ? null : value;

    /// <summary>Die Queue-ID aus der URL gilt pro Service Desk, den wir erst suchen müssen.</summary>
    private async Task<string> ResolveServiceDeskId(string projectKey)
    {
        var start = 0;
        for (var page = 0; page < 20; page++)
        {
            var data = await GetJson($"{_baseUrl}/rest/servicedeskapi/servicedesk?start={start}&limit=50");
            var values = data["values"] as JsonArray ?? new JsonArray();
            var hit = values.FirstOrDefault(sd => string.Equals(sd.Str("projectKey"), projectKey, StringComparison.OrdinalIgnoreCase));
            if (hit is not null) return hit.Str("id");
            if (data.Bool(false, "isLastPage") || values.Count == 0) break;
            start += data.Int(50, "size");
        }
        throw new Exception(L.F("Kein Service Desk für Projekt {0} gefunden", projectKey));
    }

    /// <summary>
    /// Die Queue liefert nur die Felder ihrer Spaltenkonfiguration – Priorität,
    /// Bearbeiter und letzte Aktivität fehlen. Sie kommen über die Suche dazu.
    /// </summary>
    private async Task EnrichFromSearch(List<JsonObject> issues)
    {
        var keys = issues.Select(i => i.Str("key")).Where(IsIssueKey).ToList();
        if (keys.Count == 0) return;

        var jql = $"key in ({string.Join(",", keys)})";
        const string fields = "priority,assignee,reporter,creator,duedate,issuetype,status,updated,created";
        var url = $"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(jql)}&maxResults={keys.Count}&fields={fields}";

        try
        {
            var data = await GetJson(url);
            var byKey = (data["issues"] as JsonArray ?? new JsonArray())
                .Where(i => i is not null)
                .GroupBy(i => i.Str("key"))
                .ToDictionary(g => g.Key, g => g.First()!["fields"]);

            foreach (var issue in issues)
            {
                if (!byKey.TryGetValue(issue.Str("key"), out var f) || f is null) continue;
                // Nur füllen, was die Queue nicht geliefert hat.
                Fill(issue, "priority", f.Str("priority", "name"));
                Fill(issue, "assignee", f.Str("assignee", "displayName"));
                Fill(issue, "assigneeKey", UserKey(f["assignee"]));
                Fill(issue, "reporter", f.Str("reporter", "displayName"));
                Fill(issue, "reporterName", f.Str("reporter", "name"));
                Fill(issue, "reporterKey", UserKey(f["reporter"]));
                Fill(issue, "creatorName", f.Str("creator", "name"));
                Fill(issue, "creatorKey", UserKey(f["creator"]));
                Fill(issue, "due", f.Str("duedate"));
                Fill(issue, "type", f.Str("issuetype", "name"));
                Fill(issue, "status", f.Str("status", "name"));
                Fill(issue, "updated", f.Str("updated"));
                Fill(issue, "created", f.Str("created"));
                if (issue.Str("statusCategory") == "undefined" && f.Str("status", "statusCategory", "key") is { Length: > 0 } cat)
                {
                    issue["statusCategory"] = cat;
                }
            }
            Log.Line($"jira: {byKey.Count} Tickets um Priorität/Bearbeiter ergänzt");
        }
        catch (Exception err)
        {
            // Ohne Ergänzung bleibt die Liste brauchbar – nur ohne Dringlichkeit.
            Log.Line($"jira: Nachladen der Felder fehlgeschlagen: {err.Message}");
        }
    }

    private static void Fill(JsonObject issue, string field, string value)
    {
        if (string.IsNullOrEmpty(issue.Str(field)) && value.Length > 0) issue[field] = value;
    }

    /// <summary>
    /// Erledigte Tickets ausblenden. „done“ ist die einzige Kategorie für
    /// abgeschlossene Vorgänge; Status ohne Kategorie bleiben bewusst drin.
    /// </summary>
    private static List<JsonObject> DropClosed(List<JsonObject> issues)
    {
        var open = issues.Where(i => i.Str("statusCategory") != "done").ToList();
        var removed = issues.Count - open.Count;
        if (removed > 0) Log.Line($"jira: {removed} erledigte Tickets ausgeblendet");
        return open;
    }

    public async Task<List<JsonObject>> FetchIssues()
    {
        if (_baseUrl.Length == 0) throw new Exception(L.T("Keine Jira-URL konfiguriert"));
        if (_token.Length == 0) throw new Exception(L.T("Kein Jira-Token hinterlegt – bitte in den Einstellungen setzen"));

        var limit = Math.Min(_jira.Int(50, "maxResults"), 100);

        if (_jira.Str("mode") != "jql")
        {
            if (_jira.Str("queueId").Length == 0) throw new Exception(L.T("Keine Queue-ID eingetragen – unter Einstellungen → Verbindungen"));
            var sdId = await ResolveServiceDeskId(ProjectKey);
            var url = $"{_baseUrl}/rest/servicedeskapi/servicedesk/{sdId}/queue/{Uri.EscapeDataString(_jira.Str("queueId"))}/issue?limit={limit}";
            var data = await GetJson(url);
            var issues = (data["values"] as JsonArray ?? new JsonArray()).Where(i => i is not null).Select(i => MapIssue(i!)).ToList();
            await EnrichFromSearch(issues);
            return DropClosed(issues);
        }

        const string fields = "summary,status,priority,issuetype,assignee,reporter,creator,updated,duedate,created";
        var searchUrl = $"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(_jira.Str("jql"))}&maxResults={limit}&fields={fields}";
        var result = await GetJson(searchUrl);
        return DropClosed((result["issues"] as JsonArray ?? new JsonArray()).Where(i => i is not null).Select(i => MapIssue(i!)).ToList());
    }

    /* ------------------------------------------------------- wochenbericht */

    /// <summary>
    /// Zahlen für Wochen- und Tagesbericht im HUB (auch heute und gestern): wie viele Tickets du diese und letzte
    /// Woche erledigt hast (Bearbeiter = du, im Projekt der Queue). Die Woche
    /// beginnt am Montag – bewusst als Datum statt startOfWeek(), das in Jira je
    /// nach Spracheinstellung am Sonntag beginnt.
    /// </summary>
    public async Task<JsonObject> WeeklyReport()
    {
        if (_baseUrl.Length == 0 || _token.Length == 0) throw new Exception(L.T("Jira nicht verbunden"));
        var project = ProjectKey;
        var today = DateTime.Today;
        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        var lastMonday = monday.AddDays(-7);
        string Day(DateTime d) => d.ToString("yyyy-MM-dd");

        async Task<int> Count(string jql)
        {
            var data = await GetJson($"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(jql)}&maxResults=0");
            return data.Int(0, "total");
        }

        var mine = $"project = \"{project}\" AND assignee = currentUser()";
        var counts = await Task.WhenAll(
            Count($"{mine} AND resolved >= \"{Day(monday)}\""),
            Count($"{mine} AND resolved >= \"{Day(lastMonday)}\" AND resolved < \"{Day(monday)}\""),
            Count($"{mine} AND resolved >= \"{Day(today)}\""),
            Count($"{mine} AND resolved >= \"{Day(today.AddDays(-1))}\" AND resolved < \"{Day(today)}\""));
        return new JsonObject
        {
            ["ok"] = true,
            ["weekStart"] = Day(monday),
            ["resolvedThisWeek"] = counts[0],
            ["resolvedLastWeek"] = counts[1],
            ["resolvedToday"] = counts[2],
            ["resolvedYesterday"] = counts[3]
        };
    }

    /* ----------------------------------------------- für Benachrichtigungen */

    public async Task<Dictionary<string, JsonArray>> FetchComments(IReadOnlyList<string> keys)
    {
        var result = new Dictionary<string, JsonArray>();
        for (var i = 0; i < keys.Count; i += 40)
        {
            var chunk = keys.Skip(i).Take(40).ToList();
            var jql = $"key in ({string.Join(",", chunk)})";
            var data = await GetJson($"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(jql)}&maxResults={chunk.Count}&fields=comment");
            foreach (var issue in data["issues"] as JsonArray ?? new JsonArray())
            {
                if (issue is null) continue;
                result[issue.Str("key")] = issue.At("fields", "comment", "comments") as JsonArray ?? new JsonArray();
            }
        }
        return result;
    }

    /// <summary>Stammt der Kommentar vom Inhaber des Tokens?</summary>
    public static bool IsMine(JsonNode? comment, (string Name, string Key) me) => IsMe(comment?["author"], me);

    /// <summary>Ist dieses Jira-Benutzerobjekt (Autor, Melder) der Inhaber des Tokens? Jira Cloud kennt nur accountId.</summary>
    public static bool IsMe(JsonNode? user, (string Name, string Key) me)
    {
        var name = user.Str("name");
        return (name.Length > 0 && name == me.Name) || UserKey(user) is { Length: > 0 } key && key == me.Key;
    }

    private static string UserKey(JsonNode? user) => user.Str("key") is { Length: > 0 } key ? key : user.Str("accountId");

    /// <summary>
    /// Hängt jedem Ticket den neuesten Kommentar an (ID, von mir?, Autor, Zeit).
    /// Die Oberfläche stellt damit den eigenen Status automatisch um.
    /// </summary>
    public static void AttachLastComments(IEnumerable<JsonObject> issues, Dictionary<string, JsonArray> comments, (string Name, string Key) me)
    {
        foreach (var issue in issues)
        {
            if (!comments.TryGetValue(issue.Str("key"), out var list)) continue;
            var last = list
                .Where(c => c is not null && long.TryParse(c.Str("id"), out _))
                .MaxBy(c => long.Parse(c.Str("id")));
            if (last is null) continue;
            issue["lastComment"] = new JsonObject
            {
                ["id"] = last.Str("id"),
                ["mine"] = IsMine(last, me),
                ["author"] = last.Str("author", "displayName"),
                ["created"] = last.Str("created")
            };
        }
    }

    /// <summary>„Verbindung testen“: Anzeigename des Kontos hinter dem Token – oder eine verständliche Fehlermeldung.</summary>
    public async Task<string> TestConnection()
    {
        if (!Uri.TryCreate(_baseUrl, UriKind.Absolute, out var url) || url.Scheme is not ("https" or "http"))
            throw new Exception(L.T("Die Basis-URL ist keine gültige Adresse (https://…)."));
        if (_token.Length == 0) throw new Exception(L.T("Kein Token eingetragen."));
        var me = await GetJson($"{_baseUrl}/rest/api/2/myself");
        return me.Str("displayName") is { Length: > 0 } name ? name : me.Str("name");
    }

    public async Task<(string Name, string Key)?> CurrentUser()
    {
        try
        {
            var me = await GetJson($"{_baseUrl}/rest/api/2/myself");
            var user = (me.Str("name"), UserKey(me));
            // Ohne Namen und Schlüssel liesse sich nichts vergleichen – dann gilt der Benutzer als unbekannt.
            return user.Item1.Length == 0 && user.Item2.Length == 0 ? null : user;
        }
        catch
        {
            return null;
        }
    }
}
