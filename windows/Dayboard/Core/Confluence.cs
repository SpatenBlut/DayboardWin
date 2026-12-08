using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Confluence nur lesend: Seiten auflisten und ihren Inhalt holen, für das lokale
/// Wissen der Ticket-KI (<see cref="Knowledge"/>). Bearbeiten ist hier unmöglich:
/// Es gibt keine schreibende Methode, und der einzige HttpClient läuft über den
/// <see cref="ReadOnlyHandler"/>, der alles ausser GET und HEAD abweist.
/// </summary>
public sealed class ConfluenceClient
{
    private static readonly HttpClient Http = CreateHttp();

    private readonly string _baseUrl;
    private readonly string _token;

    public ConfluenceClient(string baseUrl, string token)
    {
        _baseUrl = baseUrl.Trim().TrimEnd('/');
        _token = token.Trim();
        if (!Uri.TryCreate(_baseUrl, UriKind.Absolute, out var uri) || uri.Scheme is not ("https" or "http"))
            throw new Exception(L.T("Keine gültige Confluence-Adresse"));
    }

    private static HttpClient CreateHttp()
    {
        var handler = new HttpClientHandler
        {
            UseDefaultCredentials = true, // Windows-Anmeldung für Proxy/SSO
            AutomaticDecompression = DecompressionMethods.All
        };
        var http = new HttpClient(new ReadOnlyHandler(handler)) { Timeout = TimeSpan.FromSeconds(60) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("HUB");
        return http;
    }

    private async Task<JsonNode> Get(string pathAndQuery, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, _baseUrl + pathAndQuery);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        // Confluence Server/Data Center: Personal Access Token. Cloud: „mail:token“.
        if (_token.Contains(':'))
            request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes(_token)));
        else if (_token.Length > 0)
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _token);

        HttpResponseMessage response;
        try
        {
            response = await Http.SendAsync(request, ct);
        }
        catch (Exception err) when (err is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            throw new Exception(L.F("Verbindung fehlgeschlagen: {0} (URL erreichbar? VPN aktiv?)", err.Message));
        }
        using (response)
        {
            var text = await response.Content.ReadAsStringAsync(ct);
            if (!response.IsSuccessStatusCode)
            {
                var status = (int)response.StatusCode;
                var hint = status is 401 or 403 ? L.T(" (Token ungültig oder abgelaufen?)") : "";
                throw new Exception($"Confluence: HTTP {status}{hint}");
            }
            // Anmeldeseite statt JSON: Token greift nicht oder ein SSO steht davor.
            try
            {
                return JsonNode.Parse(text) ?? new JsonObject();
            }
            catch (System.Text.Json.JsonException)
            {
                throw new Exception(L.T("Confluence hat kein JSON geliefert – Adresse und Token prüfen."));
            }
        }
    }

    /// <summary>Anzeigename des Kontos („Verbindung testen“).</summary>
    public async Task<string> TestConnection(CancellationToken ct = default)
    {
        var me = await Get("/rest/api/user/current", ct);
        return me.Str("displayName") is { Length: > 0 } name ? name : me.Str("username");
    }

    /// <summary>Alle lesbaren Seiten ohne Inhalt: id, Version, Titel, Bereich, Link.</summary>
    public async Task<List<ConfluencePageRef>> ListPages(IReadOnlyList<string> spaces, Action<int> progress, CancellationToken ct)
    {
        var cql = "type=page";
        if (spaces.Count > 0) cql += $" AND space in ({string.Join(",", spaces.Select(s => $"\"{s.Replace("\"", "")}\""))})";
        var next = $"/rest/api/content/search?cql={Uri.EscapeDataString(cql)}&limit=100&expand=version,space";
        var pages = new List<ConfluencePageRef>();
        // Harte Obergrenze gegen eine Endlosschleife; so viele Seiten hat kaum ein Wiki.
        while (next is not null && pages.Count < 100_000)
        {
            var data = await Get(next, ct);
            var results = data["results"] as JsonArray ?? new JsonArray();
            foreach (var r in results)
            {
                if (r.Str("id") is not { Length: > 0 } id) continue;
                pages.Add(new ConfluencePageRef(id, r.Int(0, "version", "number"), r.Str("title"), r.Str("space", "key"), r.Str("_links", "webui")));
            }
            progress(pages.Count);
            next = results.Count == 0 ? null : NextLink(data.Str("_links", "next"));
        }
        return pages;
    }

    /// <summary>Nur relative Links des eigenen Servers folgen – der Token geht nie an eine andere Adresse.</summary>
    private static string? NextLink(string link) =>
        link.StartsWith('/') && !link.StartsWith("//", StringComparison.Ordinal) ? link : null;

    /// <summary>Inhalt einer Seite als lesbarer Text.</summary>
    public async Task<string> PageText(string id, CancellationToken ct)
    {
        if (!id.All(char.IsAsciiLetterOrDigit)) throw new Exception(L.T("Ungültige Seiten-ID"));
        var page = await Get($"/rest/api/content/{id}?expand=body.storage", ct);
        return ConfluenceText.Plain(page.Str("body", "storage", "value"));
    }

    public string LinkOf(ConfluencePageRef page) =>
        page.WebUi.StartsWith('/') && !page.WebUi.StartsWith("//", StringComparison.Ordinal) ? _baseUrl + page.WebUi : "";
}

public sealed record ConfluencePageRef(string Id, int Version, string Title, string Space, string WebUi);

/// <summary>Confluence-Speicherformat (XHTML mit eigenen Makros) als Text; Überschriften bleiben als „## “ erkennbar.</summary>
public static partial class ConfluenceText
{
    [GeneratedRegex(@"<ac:parameter\b[^>]*>.*?</ac:parameter>", RegexOptions.Singleline | RegexOptions.IgnoreCase)] private static partial Regex MacroParameter();
    [GeneratedRegex(@"<!\[CDATA\[(.*?)\]\]>", RegexOptions.Singleline)] private static partial Regex CData();
    [GeneratedRegex(@"<(style|script)\b[^>]*>.*?</\1>", RegexOptions.Singleline | RegexOptions.IgnoreCase)] private static partial Regex Hidden();
    [GeneratedRegex(@"<h([1-6])\b[^>]*>", RegexOptions.IgnoreCase)] private static partial Regex HeadingOpen();
    [GeneratedRegex(@"</h[1-6]>", RegexOptions.IgnoreCase)] private static partial Regex HeadingClose();
    [GeneratedRegex(@"<li\b[^>]*>", RegexOptions.IgnoreCase)] private static partial Regex ListItem();
    [GeneratedRegex(@"</t[dh]>", RegexOptions.IgnoreCase)] private static partial Regex Cell();
    [GeneratedRegex(@"<br\s*/?>|</(p|div|li|tr|table|ul|ol|pre|blockquote)>", RegexOptions.IgnoreCase)] private static partial Regex Break();
    [GeneratedRegex(@"<[^>]+>")] private static partial Regex Tag();
    [GeneratedRegex(@"[ \t ]+")] private static partial Regex Spaces();
    [GeneratedRegex(@"\n\s*\n\s*(\n\s*)*")] private static partial Regex BlankLines();

    public static string Plain(string storage)
    {
        if (string.IsNullOrWhiteSpace(storage)) return "";
        var t = MacroParameter().Replace(storage, "");
        t = CData().Replace(t, m => WebUtility.HtmlEncode(m.Groups[1].Value));
        t = Hidden().Replace(t, "");
        t = HeadingOpen().Replace(t, m => "\n\n" + new string('#', int.Parse(m.Groups[1].Value)) + " ");
        t = HeadingClose().Replace(t, "\n");
        t = ListItem().Replace(t, "\n- ");
        t = Cell().Replace(t, " | ");
        t = Break().Replace(t, "\n");
        t = Tag().Replace(t, "");
        t = WebUtility.HtmlDecode(t);
        t = Spaces().Replace(t, " ");
        t = BlankLines().Replace(t, "\n\n");
        return string.Join('\n', t.Split('\n').Select(l => l.Trim())).Trim();
    }
}
