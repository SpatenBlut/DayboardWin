using System.Text;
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

    // Kein Standard-Projekt: ohne eigenes Projekt in den Einstellungen gibt es eine klare Meldung.
    private string ProjectKey => _jira.Str("projectKey") is { Length: > 0 } p ? p : throw new Exception(L.T("Kein Jira-Projekt eingetragen – unter Einstellungen → Verbindungen"));

    /// <summary>
    /// mode: „queue“ (wie im Dayboard), „open“ (alle offenen im Projekt),
    /// „search“ (Text oder Nummer), „onboarding“ (offene Eintritte samt ihren Angaben).
    /// Für eigene Reiter (Einstellungen → Tickets): „mine“, „unassigned“, „reported“, „done“ (deine, in den
    /// letzten 14 Tagen erledigt), „title“ (query: Wörter im Titel) und „jql“ (query: eigene Suche).
    /// Bei „onboarding“ und „title“ kommen die Tickets in keys dazu (schon in der Pipeline, Titel passt nicht).
    /// Neueste zuerst. Total: wie viele es insgesamt gibt (geladen werden höchstens 200).
    /// </summary>
    public async Task<(List<JsonObject> Items, int Total)> ListTickets(string mode, string query, IReadOnlyList<string>? keys = null)
    {
        if (_baseUrl.Length == 0 || _token.Length == 0) throw new Exception(L.T("Jira nicht verbunden – Token unter Einstellungen → Verbindungen"));
        if (mode == "queue")
        {
            var queue = await FetchIssues();
            return (queue, queue.Count);
        }

        var project = $"project = \"{ProjectKey}\"";
        var jql = mode switch
        {
            "done" => $"{project} AND assignee = currentUser() AND resolved >= -14d ORDER BY resolved DESC",
            "search" => SearchJql(project, query),
            "mine" => $"{project} AND assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
            "unassigned" => $"{project} AND assignee is EMPTY AND resolution = Unresolved ORDER BY created DESC",
            "reported" => $"{project} AND reporter = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
            "onboarding" or "title" => TitleJql(project, query, keys ?? []),
            "jql" => query.Trim(),
            // Tickets eines Teammitglieds (Team-Sync). Was ich in Jira nicht sehen darf, lässt Jira weg.
            "keys" => (keys ?? []).Where(IsIssueKey).Distinct().Take(200).ToList() is { Count: > 0 } list ? $"key in ({string.Join(",", list)}) ORDER BY updated DESC" : "",
            _ => $"{project} AND resolution = Unresolved ORDER BY created DESC"
        };
        // Nichts zu suchen (z. B. Pipeline ohne Wörter und ohne Tickets): leere Liste statt alles.
        if (jql.Length == 0) return ([], 0);
        // Mit den Kommentaren: Der neueste davon entscheidet über den Ungelesen-Punkt – wie in der Queue.
        var url = $"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(jql)}&maxResults=200&fields={ListFields},comment";
        // Ein inzwischen gelöschtes Ticket unter keys darf nicht die ganze Liste scheitern lassen.
        if (mode == "onboarding") url += ",description";
        if (mode is "onboarding" or "title" or "keys") url += "&validateQuery=warn";
        var result = await GetJson(url);
        var raw = (result["issues"] as JsonArray ?? new JsonArray()).Where(i => i is not null).Select(i => i!).ToList();
        var items = raw
            .Select(i =>
            {
                var issue = MapIssue(i);
                issue["resolved"] = NullIfEmpty(i["fields"].Str("resolutiondate"));
                return issue;
            })
            .ToList();
        if (await CurrentUser() is { } me)
        {
            var comments = raw.ToDictionary(i => i.Str("key"), i => i.At("fields", "comment", "comments") as JsonArray ?? new JsonArray());
            AttachLastComments(items, comments, me);
        }
        if (mode == "onboarding") await AttachOnboardingDetails(items, raw);
        return (items, Math.Max(items.Count, result.Int(items.Count, "total")));
    }

    /// <summary>
    /// Offene Tickets, in deren Titel einer der Begriffe vorkommt (durch Komma getrennt; mehrere Wörter: alle).
    /// Jira sucht nur nach Wortanfängen; was genau passt, prüft die Oberfläche. Leer, wenn es nichts zu suchen gibt.
    /// </summary>
    private static string TitleJql(string project, string words, IReadOnlyList<string> keys)
    {
        var terms = words.Split([',', ';', '\n'])
            .Select(term => Regex.Matches(term, @"[\p{L}\p{N}]+").Select(m => $"summary ~ \"{m.Value}*\"").ToList())
            .Where(w => w.Count > 0)
            .Select(w => $"({string.Join(" AND ", w)})").Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (keys.Where(IsIssueKey).Distinct().Take(100).ToList() is { Count: > 0 } extra) terms.Add($"key in ({string.Join(",", extra)})");
        if (terms.Count == 0) return "";
        // Ohne „statusCategory != Done“: Das liesse auch Stati ohne Kategorie weg (z. B. „Waiting for support“).
        return $"{project} AND resolution = Unresolved AND ({string.Join(" OR ", terms)}) ORDER BY created DESC";
    }

    /// <summary>Antragsfelder je Ticket, solange es sich nicht geändert hat: Schlüssel → (updated, Felder).</summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, (string Updated, JsonArray Fields)> OnboardingFields = new();

    /// <summary>Beschreibung und Antragsfelder dazu: Dort stehen Kürzel, Startdatum und Gerät. Höchstens 6 Abrufe gleichzeitig.</summary>
    private async Task AttachOnboardingDetails(List<JsonObject> items, List<JsonNode> raw)
    {
        using var gate = new SemaphoreSlim(6);
        await Task.WhenAll(items.Select(async (item, i) =>
        {
            var key = item.Str("key");
            var updated = item.Str("updated");
            item["description"] = JiraText.Clean(raw[i].Str("fields", "description"));
            if (!OnboardingFields.TryGetValue(key, out var known) || known.Updated != updated)
            {
                await gate.WaitAsync();
                try { known = (updated, await RequestFields(key)); }
                finally { gate.Release(); }
                // Leer heisst auch „gerade nicht lesbar“ – dann beim nächsten Mal noch einmal fragen.
                if (known.Fields.Count > 0) OnboardingFields[key] = known;
            }
            item["fields"] = known.Fields.DeepClone();
        }));
    }

    /// <summary>
    /// Die zuletzt gelösten Tickets, die mir zugewiesen sind (seit since, höchstens 100), älteste zuerst (für TicketMemory).
    /// Jira sortiert neueste zuerst: Bei aufsteigender Sortierung kämen nach 100 Tickets immer dieselben ältesten, und Neues fiele weg.
    /// </summary>
    public async Task<List<string>> ResolvedByMe(DateTimeOffset since)
    {
        if (_baseUrl.Length == 0 || _token.Length == 0 || _jira.Str("projectKey").Length == 0) return [];
        // Unveränderlich: mit de-CH würde „/“ zum Punkt, und Jira lehnt das Datum ab.
        var from = since.ToLocalTime().ToString("yyyy/MM/dd HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        var jql = $"project = \"{ProjectKey}\" AND assignee = currentUser() AND resolved >= \"{from}\" ORDER BY resolved DESC";
        var result = await GetJson($"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(jql)}&maxResults=100&fields=key");
        return (result["issues"] as JsonArray ?? new JsonArray()).Select(i => i.Str("key")).Where(IsIssueKey).Reverse().ToList();
    }

    /// <summary>
    /// Welche dieser Tickets in Jira erledigt sind (Lösung gesetzt oder Status der Kategorie „Done“).
    /// validateQuery=warn: Ein gelöschtes Ticket darf nicht die ganze Abfrage scheitern lassen.
    /// Bei einem Fehler wirft es: Dann wird lokal nichts gelöscht.
    /// </summary>
    public async Task<List<string>> ResolvedAmong(IReadOnlyList<string> keys)
    {
        if (_baseUrl.Length == 0 || _token.Length == 0) return [];
        var asked = keys.Where(IsIssueKey).Distinct().ToList();
        var done = new List<string>();
        foreach (var chunk in asked.Chunk(50))
        {
            var jql = $"key in ({string.Join(",", chunk)}) AND (resolution is not EMPTY OR statusCategory = Done)";
            var result = await GetJson($"{_baseUrl}/rest/api/2/search?jql={Uri.EscapeDataString(jql)}&validateQuery=warn&maxResults={chunk.Length}&fields=key");
            done.AddRange((result["issues"] as JsonArray ?? new JsonArray()).Select(i => i.Str("key")).Where(k => chunk.Contains(k)));
        }
        return done;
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
        if (!IsIssueKey(key)) throw new Exception(L.F("Ungültige Ticketnummer: {0}", key));
        const string fields = "summary,description,status,priority,issuetype,reporter,assignee,created,updated,duedate,resolution,resolutiondate,attachment,labels,comment";
        var issue = await GetJson($"{_baseUrl}/rest/api/2/issue/{key}?expand=changelog&fields={fields}");
        var f = issue["fields"];

        var detail = MapIssue(issue);
        var users = await ResolveMentions([f.Str("description"), .. (f.At("comment", "comments") as JsonArray ?? new JsonArray()).Select(c => c.Str("body"))]);
        detail["description"] = JiraText.Clean(f.Str("description"), users);
        detail["reporterEmail"] = NullIfEmpty(f.Str("reporter", "emailAddress"));
        detail["resolution"] = NullIfEmpty(f.Str("resolution", "name"));
        detail["resolved"] = NullIfEmpty(f.Str("resolutiondate"));
        detail["labels"] = (f.At("labels") as JsonArray ?? new JsonArray()).Select(l => l.Str()).ToJsonArray();

        detail["attachments"] = new JsonArray((f.At("attachment") as JsonArray ?? new JsonArray())
            .Where(a => a is not null)
            .Select(a => (JsonNode?)new JsonObject
            {
                ["name"] = a.Str("filename"),
                ["size"] = a.Int(0, "size"),
                ["url"] = a.Str("content"),
                ["thumbnail"] = NullIfEmpty(a.Str("thumbnail")),
                ["mime"] = a.Str("mimeType"),
                ["created"] = NullIfEmpty(a.Str("created")),
                ["author"] = a.Str("author", "displayName")
            }).ToArray());

        detail["approvals"] = await Approvals(key);
        detail["fields"] = await RequestFields(key, users);
        var me = await CurrentUser();
        detail["comments"] = await Comments(key, f, me, users);
        detail["history"] = History(issue);
        detail["participants"] = Participants(f, users, me);
        return detail;
    }

    /// <summary>
    /// Wer im Ticket vorkommt, für die Vorschläge nach „@“: zuerst der Melder, dann wer
    /// kommentiert hat (neueste zuerst), der Bearbeiter und wer erwähnt wurde. Ohne einen selbst.
    /// </summary>
    private static JsonArray Participants(JsonNode? f, IReadOnlyDictionary<string, string> mentioned, (string Name, string Key)? me)
    {
        var list = new JsonArray();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Add(string name, string display, string email, string role)
        {
            if (name.Length == 0 || !seen.Add(name)) return;
            if (me is { } self && string.Equals(name, self.Name, StringComparison.OrdinalIgnoreCase)) return;
            var shown = display.Length > 0 ? display : name;
            UserNames[name] = shown;
            list.Add(new JsonObject { ["name"] = name, ["display"] = shown, ["email"] = email, ["role"] = role });
        }
        void AddUser(JsonNode? user, string role)
        {
            if (user is not null && user.Bool(true, "active")) Add(user.Str("name"), user.Str("displayName"), user.Str("emailAddress"), role);
        }

        AddUser(f.At("reporter"), L.T("Melder"));
        foreach (var comment in (f.At("comment", "comments") as JsonArray ?? new JsonArray()).Reverse()) AddUser(comment.At("author"), L.T("Kommentar"));
        AddUser(f.At("assignee"), L.T("Bearbeiter"));
        foreach (var (name, display) in mentioned) Add(name, display, "", L.T("Erwähnt"));
        return list;
    }

    /// <summary>Nur der Verlauf eines Tickets, samt „intern“ und „von mir“: leichter als <see cref="TicketDetail"/>.</summary>
    public async Task<JsonArray> Conversation(string key, (string Name, string Key)? me)
    {
        if (!IsIssueKey(key)) throw new Exception(L.F("Ungültige Ticketnummer: {0}", key));
        var issue = await GetJson($"{_baseUrl}/rest/api/2/issue/{key}?fields=comment");
        var f = issue["fields"];
        var users = await ResolveMentions((f.At("comment", "comments") as JsonArray ?? new JsonArray()).Select(c => c.Str("body")));
        return await Comments(key, f, me, users);
    }

    /// <summary>
    /// Kommentare über die Service-Desk-Schnittstelle – nur sie sagt, ob ein
    /// Kommentar öffentlich (für den Kunden sichtbar) oder intern ist. Geht das
    /// nicht, die normalen Jira-Kommentare ohne diese Angabe.
    /// </summary>
    private async Task<JsonArray> Comments(string key, JsonNode? fields, (string Name, string Key)? me, IReadOnlyDictionary<string, string> users)
    {
        JsonObject Map(JsonNode c, string created, bool? isPublic) => new()
        {
            ["id"] = c.Str("id"),
            ["author"] = c.Str("author", "displayName"),
            ["mine"] = me is { } self && IsMine(c, self),
            ["created"] = created,
            ["public"] = isPublic is { } p ? p : null,
            ["body"] = JiraText.Clean(c.Str("body"), users)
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

    /* -------------------------------------------------------------- bilder */

    private const int MaxImageBytes = 10 * 1024 * 1024;

    /// <summary>
    /// Bild aus Jira (Anhang oder Vorschaubild) mit dem Token laden und als
    /// data:-URL zurückgeben – die Oberfläche darf nichts direkt aus dem Netz
    /// laden (CSP), und Jira verlangt ohnehin die Anmeldung. Nur Adressen dieses
    /// Jira und nur Bilder, höchstens 10 MB.
    /// </summary>
    public async Task<string> ImageDataUrl(string url)
    {
        var (type, bytes) = await ImageBytes(url);
        return $"data:{type};base64,{Convert.ToBase64String(bytes)}";
    }

    /// <summary>Wie <see cref="ImageDataUrl"/>, aber Typ und Bytes – für die Ticket-KI, die das Bild noch verkleinert.</summary>
    public async Task<(string Type, byte[] Bytes)> ImageBytes(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var target)
            || !Uri.TryCreate(_baseUrl, UriKind.Absolute, out var jira)
            || !string.Equals(target.Host, jira.Host, StringComparison.OrdinalIgnoreCase)
            || target.Scheme != Uri.UriSchemeHttps && target.Scheme != jira.Scheme)
        {
            throw new Exception(L.T("Nur Bilder aus dem eigenen Jira"));
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, target);
        if (_token.Length > 0) request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", _token);
        using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
        if (!response.IsSuccessStatusCode) throw new Exception(L.F("Bild nicht ladbar (HTTP {0})", (int)response.StatusCode));
        var type = response.Content.Headers.ContentType?.MediaType ?? "";
        if (!type.StartsWith("image/", StringComparison.OrdinalIgnoreCase) || type.Contains("svg", StringComparison.OrdinalIgnoreCase))
        {
            throw new Exception(L.T("Kein Bild"));
        }
        if (response.Content.Headers.ContentLength is > MaxImageBytes) throw new Exception(L.T("Bild zu gross"));
        var bytes = await response.Content.ReadAsByteArrayAsync();
        if (bytes.Length > MaxImageBytes) throw new Exception(L.T("Bild zu gross"));
        return (type, bytes);
    }

    /* ------------------------------------------------------ antragsfelder */

    /// <summary>Felder, die schon anderswo stehen (Titel, Beschreibung, Anhänge).</summary>
    private static readonly HashSet<string> SkippedRequestFields = new(StringComparer.OrdinalIgnoreCase) { "summary", "description", "attachment" };

    /// <summary>
    /// Was im Service-Desk-Formular ausgefüllt wurde (z. B. beim Notebook-Antrag Modell,
    /// Grösse, Tastatur, Lieferadresse) – mit der Beschriftung aus dem Formular.
    /// Leere Felder fallen weg. Kein Service-Desk-Ticket: leere Liste.
    /// </summary>
    public async Task<JsonArray> RequestFields(string key, IReadOnlyDictionary<string, string>? users = null)
    {
        if (!IsIssueKey(key)) return new JsonArray();
        try
        {
            var data = await GetJson($"{_baseUrl}/rest/servicedeskapi/request/{key}");
            var list = new JsonArray();
            foreach (var f in data["requestFieldValues"] as JsonArray ?? new JsonArray())
            {
                if (f is null || SkippedRequestFields.Contains(f.Str("fieldId"))) continue;
                var value = FieldText(f["value"]).Trim();
                if (value.Length == 0) continue;
                var label = f.Str("label") is { Length: > 0 } l ? l : f.Str("fieldId");
                list.Add(new JsonObject { ["label"] = label, ["value"] = JiraText.Clean(value, users) });
            }
            return list;
        }
        catch (Exception err)
        {
            Log.Line($"tickets: Antragsfelder für {key} nicht lesbar: {err.Message}");
            return new JsonArray();
        }
    }

    /// <summary>Feldwert als Text: Auswahl (value, auch mit Unterauswahl), Benutzer, Listen, Zahlen, Ja/Nein.</summary>
    private static string FieldText(JsonNode? node)
    {
        switch (node)
        {
            case null: return "";
            case JsonArray items: return string.Join(", ", items.Select(FieldText).Where(t => t.Length > 0));
            case JsonValue v:
                if (v.TryGetValue<bool>(out var b)) return b ? "Ja" : "Nein";
                return v.ToString();
            case JsonObject o:
                var main = o.Str("value") is { Length: > 0 } val ? val
                    : o.Str("displayName") is { Length: > 0 } dn ? dn
                    : o.Str("name") is { Length: > 0 } n ? n
                    : o.Str("label") is { Length: > 0 } lb ? lb
                    : o.Str("text") is { Length: > 0 } tx ? tx
                    : o.Str("key");
                var child = FieldText(o["child"]);
                return child.Length > 0 ? $"{main} – {child}" : main;
            default: return "";
        }
    }

    /* ---------------------------------------------------------- freigaben */

    /// <summary>
    /// Freigaben (Approvals) des Service Desks: je Freigabe der Entscheid
    /// (approved/declined/pending) und wer genehmigen muss bzw. entschieden hat.
    /// Tickets ohne Freigabe liefern eine leere Liste.
    /// </summary>
    public async Task<JsonArray> Approvals(string key)
    {
        if (!IsIssueKey(key)) return new JsonArray();
        try
        {
            var data = await GetJson($"{_baseUrl}/rest/servicedeskapi/request/{key}/approval?limit=50");
            return new JsonArray((data["values"] as JsonArray ?? new JsonArray())
                .Where(a => a is not null)
                .Select(a => (JsonNode?)new JsonObject
                {
                    ["name"] = a.Str("name"),
                    ["decision"] = a.Str("finalDecision") is { Length: > 0 } d ? d : "pending",
                    ["created"] = Millis(a!.At("createdDate", "epochMillis")),
                    ["completed"] = Millis(a.At("completedDate", "epochMillis")),
                    ["approvers"] = new JsonArray((a.At("approvers") as JsonArray ?? new JsonArray())
                        .Where(x => x is not null)
                        .Select(x => (JsonNode?)new JsonObject
                        {
                            ["name"] = x.Str("approver", "displayName"),
                            ["decision"] = x.Str("approverDecision") is { Length: > 0 } ad ? ad : "pending"
                        }).ToArray())
                }).ToArray());
        }
        catch (Exception err)
        {
            // Kein Service-Desk-Ticket oder keine Rechte – dann eben ohne Freigabe.
            Log.Line($"tickets: Freigaben für {key} nicht lesbar: {err.Message}");
            return new JsonArray();
        }
    }

    private static string? Millis(JsonNode? node) =>
        node is JsonValue v && v.TryGetValue<long>(out var ms) && ms > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(ms).ToString("o") : null;

    /// <summary>
    /// Kurzfassung der Freigaben für viele Tickets (Liste): höchstens 6 Abrufe
    /// gleichzeitig, damit Jira nicht überrannt wird.
    /// </summary>
    public async Task<JsonObject> ApprovalSummaries(IReadOnlyList<string> keys)
    {
        var result = new JsonObject();
        using var gate = new SemaphoreSlim(6);
        var tasks = keys.Where(IsIssueKey).Distinct().Select(async key =>
        {
            await gate.WaitAsync();
            try { return (key, list: await Approvals(key)); }
            finally { gate.Release(); }
        }).ToList();
        foreach (var (key, list) in await Task.WhenAll(tasks)) result[key] = list;
        return result;
    }

    /// <summary>Benutzername/-schlüssel → Anzeigename; über alle Abrufe gemerkt.</summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> UserNames = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Erwähnungen ([~name] bzw. [~JIRAUSER123]) in Anzeigenamen auflösen. Unbekannte
    /// bleiben, wie sie sind – lieber „@tiz“ als ein Fehler.
    /// </summary>
    private async Task<IReadOnlyDictionary<string, string>> ResolveMentions(IEnumerable<string> texts)
    {
        var wanted = texts.SelectMany(JiraText.Mentions).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        foreach (var name in wanted)
        {
            if (UserNames.ContainsKey(name)) continue;
            foreach (var param in new[] { "username", "key" })
            {
                try
                {
                    var user = await GetJson($"{_baseUrl}/rest/api/2/user?{param}={Uri.EscapeDataString(name)}");
                    if (user.Str("displayName") is { Length: > 0 } display)
                    {
                        UserNames[name] = display;
                        break;
                    }
                }
                catch
                {
                    // nächster Versuch bzw. Name bleibt stehen
                }
            }
        }
        // Nur die aus diesen Texten – nicht alle, die der HUB je aufgelöst hat (sonst stünden sie alle unter „Erwähnt“).
        var found = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in wanted)
            if (UserNames.TryGetValue(name, out var display)) found[name] = display;
        return found;
    }

    /// <summary>
    /// Benutzer zum Erwähnen (@ im Kommentarfeld): zuerst die, die das Ticket sehen
    /// dürfen – sonst bekäme der Erwähnte nur eine Mail ohne Zugriff –, ohne
    /// Treffer dort die allgemeine Suche. Höchstens 8.
    /// </summary>
    public async Task<JsonArray> SearchUsers(string key, string query)
    {
        var q = query.Trim();
        if (q.Length == 0) return new JsonArray();
        var term = Uri.EscapeDataString(q);
        var urls = new List<string>();
        if (IsIssueKey(key)) urls.Add($"{_baseUrl}/rest/api/2/user/viewissue/search?issueKey={key}&username={term}&maxResults=8");
        urls.Add($"{_baseUrl}/rest/api/2/user/search?username={term}&maxResults=8");

        foreach (var url in urls)
        {
            try
            {
                var users = (await GetJson(url) as JsonArray ?? new JsonArray())
                    .Where(u => u is not null && u.Str("name").Length > 0 && u.Bool(true, "active"))
                    .Take(8)
                    .Select(u =>
                    {
                        var name = u.Str("name");
                        var display = u.Str("displayName") is { Length: > 0 } d ? d : name;
                        UserNames[name] = display;
                        return (JsonNode?)new JsonObject { ["name"] = name, ["display"] = display, ["email"] = u.Str("emailAddress") };
                    })
                    .ToArray();
                if (users.Length > 0) return new JsonArray(users);
            }
            catch (Exception err)
            {
                Log.Line($"tickets: Benutzersuche FEHLER ({err.Message})");
            }
        }
        return new JsonArray();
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
        if (!IsIssueKey(key)) throw new Exception(L.F("Ungültige Ticketnummer: {0}", key));
        if (body.Trim().Length == 0) throw new Exception(L.T("Kommentar ist leer"));
        // Jira pingt nur bei [~benutzername]: „@Anzeigename“ aus Feld, KI-Entwurf oder Karte hier umwandeln.
        var text = body.Trim();
        try
        {
            text = await LinkMentions(key, text);
        }
        catch (Exception err)
        {
            Log.Line($"tickets: Erwähnungen in {key} nicht aufgelöst ({err.Message}) – Text geht unverändert");
        }
        var sent = await PostJson($"{_baseUrl}/rest/servicedeskapi/request/{key}/comment", new JsonObject
        {
            ["body"] = text,
            ["public"] = isPublic
        });
        // Selbst gesendet: nie in der Glocke melden, auch wenn der Autor-Abgleich einmal nicht greift.
        Notifications.RememberOwn(sent.Str("id"));
        Log.Line($"tickets: Kommentar zu {key} gesendet ({(isPublic ? "öffentlich" : "intern")}, {text.Length} Zeichen, {JiraText.Mentions(text).Count()} Erwähnung(en))");
    }

    [GeneratedRegex(@"(?<![\w.@])@(?=\p{L})")] private static partial Regex AtSign();

    /// <summary>
    /// „@Anzeigename“ (oder „@benutzername“) → [~benutzername], so wie Jira selbst erwähnt und
    /// die Person benachrichtigt. Gesucht wird unter den Leuten im Ticket (Melder, Bearbeiter,
    /// wer kommentiert hat), den schon bekannten Namen und – fehlt jemand – über die Benutzersuche
    /// mit dem ersten Wort nach dem @. Mail-Adressen (name@firma.ch) bleiben, wie sie sind;
    /// ein @, zu dem niemand passt, ebenfalls. Nur lesend in Jira.
    /// </summary>
    public async Task<string> LinkMentions(string key, string body)
    {
        var spots = AtSign().Matches(body).Select(m => m.Index).ToList();
        if (spots.Count == 0) return body;

        // Anzeigename bzw. Benutzername → Benutzername
        var known = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        void Learn(string name, string display)
        {
            if (name.Length == 0) return;
            known.TryAdd(display.Length > 0 ? display : name, name);
            known.TryAdd(name, name);
        }
        foreach (var (name, display) in UserNames) Learn(name, display);
        if (IsIssueKey(key))
        {
            var issue = await GetJson($"{_baseUrl}/rest/api/2/issue/{key}?fields=reporter,assignee,comment");
            var f = issue["fields"];
            foreach (var user in new[] { f.At("reporter"), f.At("assignee") }.Concat((f.At("comment", "comments") as JsonArray ?? []).Select(c => c.At("author"))))
                if (user is not null) Learn(user.Str("name"), user.Str("displayName"));
        }

        // Längster passender Name direkt nach dem @, danach kein Buchstabe und keine Ziffer.
        string? Match(int at)
        {
            var tail = body.AsSpan(at + 1);
            string? best = null;
            foreach (var (shown, _) in known)
            {
                if (shown.Length <= (best?.Length ?? 0) || !tail.StartsWith(shown, StringComparison.OrdinalIgnoreCase)) continue;
                if (tail.Length > shown.Length && char.IsLetterOrDigit(tail[shown.Length])) continue;
                best = shown;
            }
            return best;
        }

        var searched = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var replace = new List<(int At, int Length, string Name)>();
        foreach (var at in spots)
        {
            var shown = Match(at);
            if (shown is null)
            {
                var word = new string(body.Skip(at + 1).TakeWhile(c => char.IsLetter(c) || c is '-' or '\'').ToArray());
                if (word.Length >= 2 && searched.Add(word))
                {
                    foreach (var u in await SearchUsers(key, word)) Learn(u.Str("name"), u.Str("display"));
                    shown = Match(at);
                }
            }
            if (shown is not null) replace.Add((at, shown.Length + 1, known[shown]));
        }
        // Von hinten ersetzen, damit die Stellen davor gültig bleiben.
        var text = new StringBuilder(body);
        foreach (var (at, length, name) in replace.OrderByDescending(r => r.At)) text.Remove(at, length).Insert(at, $"[~{name}]");
        return text.ToString();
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

    /// <summary>Alle erwähnten Benutzer im Text (Name oder Schlüssel).</summary>
    public static IEnumerable<string> Mentions(string text) =>
        string.IsNullOrEmpty(text) ? [] : Mention().Matches(text).Select(m => m.Groups[1].Value);
    [GeneratedRegex(@"!([^!|\s]+)(\|[^!]*)?!")] private static partial Regex Image();
    [GeneratedRegex(@"^h[1-6]\.\s*", RegexOptions.Multiline)] private static partial Regex Heading();
    [GeneratedRegex(@"\n{3,}")] private static partial Regex BlankLines();

    /// <summary>
    /// Erwähnungen werden zu \u0001Anzeigename\u0002 – die Oberfläche zeichnet sie
    /// als Kapsel. Zeichen, die im Jira-Text nicht vorkommen.
    /// </summary>
    public static string Clean(string text, IReadOnlyDictionary<string, string>? users = null)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        var t = text.Replace("\r\n", "\n").Replace('\r', '\n');
        t = Blocks().Replace(t, "");
        t = NamedLink().Replace(t, "$1 ($2)");
        t = Mention().Replace(t, m =>
        {
            var name = m.Groups[1].Value;
            return $"\u0001{(users is not null && users.TryGetValue(name, out var display) ? display : name)}\u0002";
        });
        // Eingebettetes Bild: \u0003Dateiname\u0004 – die Oberfläche zeigt den passenden Anhang.
        t = Image().Replace(t, "\u0003$1\u0004");
        t = Heading().Replace(t, "");
        t = BlankLines().Replace(t, "\n\n");
        return t.Trim();
    }
}
