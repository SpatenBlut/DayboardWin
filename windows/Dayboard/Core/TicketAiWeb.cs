using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Websuche der Ticket-KI über <see cref="WebSearch"/> (Brave, nur wenn ein Schlüssel gesetzt ist).
/// Die Suchwörter verlassen die Firma, darum prüft der HUB sie: keine Ticket-Schlüssel, keine
/// Mail-Adressen und keine Namen der Personen aus den Tickets dieses Chats. Seiten liest die KI
/// nur, wenn sie in ihren eigenen Treffern standen – eine Adresse aus dem Ticket-Text (etwa mit
/// Daten im Link) kann sie so nicht aufrufen.
/// </summary>
public static partial class TicketAi
{
    private const int MaxWebSearches = 4;
    private const int MaxWebPages = 4;
    private const int MaxWebPageChars = 8000;

    private const string RulesWeb =
        "{\"type\":\"read\",\"what\":\"web\",\"query\":\"<a few generic search terms>\"} searches the public web (titles, links, snippets). Use it when the documentation does not cover a technical problem, for exact error codes or vendor steps. " +
        "The query leaves the company: only generic technical terms, product names, versions and error codes; never names of people, e-mail addresses, ticket keys, company or internal server names, or text copied from the ticket\n" +
        "{\"type\":\"read\",\"what\":\"webpage\",\"url\":\"<link from your web results>\"} reads one page from your web results\n";

    private const string RulesNoWeb =
        "(A web search is not set up in HUB. Use your own technical knowledge instead.)\n";

    /// <summary>Was die Websuche in einer Antwort darf: Begriffe, die nicht hinaus dürfen, und die Links aus den eigenen Treffern.</summary>
    internal sealed class WebScope
    {
        public HashSet<string> Urls { get; } = new(StringComparer.Ordinal);
        public List<string> Private { get; } = [];
        public int Searches { get; set; }
        public int Pages { get; set; }

        public WebScope(IEnumerable<JsonObject> tickets)
        {
            foreach (var ticket in tickets)
            {
                Private.Add(ticket.Str("key"));
                foreach (var field in new[] { "reporter", "assignee", "reporterEmail" })
                {
                    foreach (var word in Regex.Split(ticket.Str(field), @"[\s,;()<>]+"))
                        if (word.Length >= 4) Private.Add(word);
                }
            }
        }
    }

    private static async Task<string> WebRead(string query, HashSet<string> tickets, WebScope web, CancellationToken ct)
    {
        if (!WebSearch.Configured) throw new Exception("No web search is set up in HUB. Answer with your own knowledge.");
        query = Regex.Replace(query ?? "", @"\s+", " ").Trim();
        if (query.Length == 0) throw new Exception("Empty query.");
        if (query.Length > 160) throw new Exception("Query too long. Search with a few generic terms.");
        var blocked = query.Contains('@')
            || tickets.Any(k => query.Contains(k, StringComparison.OrdinalIgnoreCase))
            || web.Private.Any(term => Regex.IsMatch(query, $@"(?<![\w]){Regex.Escape(term)}(?![\w])", RegexOptions.IgnoreCase));
        if (blocked) throw new Exception("The query contains a name, e-mail address or ticket key from the ticket. Search again with generic technical terms only.");
        if (++web.Searches > MaxWebSearches) throw new Exception("No more web searches for this answer.");

        var hits = await WebSearch.Search(query, ct);
        Log.Line($"ticket-ki: Websuche ({hits.Count} Treffer)");
        if (hits.Count == 0) return "Nothing found.";
        var text = new StringBuilder();
        for (var i = 0; i < hits.Count; i++)
        {
            var hit = hits[i];
            web.Urls.Add(hit.Url);
            text.AppendLine($"{i + 1}. {hit.Title}").AppendLine($"   {hit.Url}").AppendLine($"   {TicketMemory.Cut(hit.Text, 400)}");
        }
        return text.ToString();
    }

    private static async Task<string> WebPageRead(string url, WebScope web, CancellationToken ct)
    {
        url = (url ?? "").Trim();
        if (!web.Urls.Contains(url)) throw new Exception("Only links from your own web results can be read. Search first.");
        if (++web.Pages > MaxWebPages) throw new Exception("No more pages for this answer.");
        var page = await WebSearch.ReadPage(url, MaxWebPageChars, ct);
        return $"{page.Title}\n{url}\n\n{page.Text}";
    }
}
