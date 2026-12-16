using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Excel-Tabelle der Eintritte lesen. Geladen wird immer eine schreibgeschützte Kopie, das Original
/// bleibt unberührt. Wo sie liegt und wie ihre Spalten heissen, steht im Parameter „Excel-Tabelle“ der
/// Pipeline. Gelesen werden nur die zugeordneten Spalten. In solchen Tabellen stehen oft auch Passwörter:
/// Spalten, die danach klingen (<see cref="Secret"/>), lassen sich nicht zuordnen und werden nie abgefragt.
/// </summary>
internal static partial class OnboardingTable
{
    /// <summary>
    /// Angaben, die der HUB kennt, mit den Überschriften, an denen er ihre Spalte von selbst findet. Heisst sie
    /// anders, ordnet man sie in den Einstellungen zu. Die ersten vier braucht es, der Rest ist freiwillig.
    /// </summary>
    internal static readonly IReadOnlyDictionary<string, string[]> Fields = new Dictionary<string, string[]>
    {
        ["start"] = ["Eintrittsdatum", "Eintritt", "Startdatum", "Start", "Start date", "Hire date"],
        ["first"] = ["Vorname", "First name"],
        ["last"] = ["Nachname", "Last name", "Surname"],
        ["account"] = ["Kürzel", "Benutzername", "Account", "Username", "Login"],
        ["site"] = ["Standort", "Arbeitsort", "Location", "Office", "Site"],
        ["device"] = ["Notebook-Typ", "Notebook", "Gerät", "Laptop", "Device"],
        ["managerFirst"] = ["VG Vorname", "Vorgesetzter Vorname", "Manager first name"],
        ["managerLast"] = ["VG Nachname", "Vorgesetzter Nachname", "Manager last name"],
        ["manager"] = ["Vorgesetzter", "Vorgesetzte", "Vorgesetzte/r", "VG", "Manager"],
        ["share"] = ["Share", "P share", "Home share"]
    };

    private static readonly string[] Required = ["start", "first", "last", "account"];

    /// <summary>Überschriften solcher Spalten fasst der HUB nie an.</summary>
    [GeneratedRegex("pass|kennw|pwd|\\bpw\\b|secret|geheim|\\bpin\\b", RegexOptions.IgnoreCase)]
    private static partial Regex Secret();

    /// <summary>Parameter „Excel-Tabelle“: Link, von Hand zugeordnete Spalten („-“ = keine) und leere Zeilen zwischen zwei Monaten.</summary>
    internal sealed record Settings(string Link, IReadOnlyDictionary<string, string> Titles, int Gap)
    {
        public static Settings From(JsonNode? parameter) => new(
            parameter.Str("value").Trim(),
            Fields.Keys.ToDictionary(f => f, f => Clean(parameter.Str("columns", f))),
            Math.Clamp(parameter.Int(2, "gap"), 0, 20));
    }

    /// <summary>So weit zurück gehen die Zeilen an die Oberfläche: genug für offene Eintritte und die üblichen Geräte-Namen.</summary>
    private const int DaysBack = 400;

    /// <summary>Blatt, Kopfzeile und wo welche Spalte liegt.</summary>
    internal sealed record Layout(dynamic Sheet, string Name, int Header, int LastRow, int LastColumn, IReadOnlyDictionary<string, int> Column, IReadOnlyDictionary<string, string> Title);

    internal sealed record Row(int Number, IReadOnlyDictionary<string, string> Values)
    {
        public string this[string column] => Values.GetValueOrDefault(column, "");
        public DateOnly? Start => DateOnly.TryParseExact(this["start"], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
        public bool IsEmpty => Values.Values.All(v => v.Length == 0);
    }

    /// <summary>Parameter aus der gespeicherten Config – Link und Spalten werden zum Schreiben nie von aussen übergeben.</summary>
    internal static Settings Load()
    {
        var pipeline = (ConfigService.Load()["pipelines"] as JsonArray ?? []).FirstOrDefault(p => p.Str("kind") == "onboarding");
        var parameter = (pipeline?["params"] as JsonArray ?? []).FirstOrDefault(p => p.Str("type") == "table");
        var settings = Settings.From(parameter);
        return settings.Link.Length > 0 ? settings : throw new Exception(L.T("Der Link der Excel-Tabelle fehlt – unter Einstellungen → Pipeline als Parameter eintragen."));
    }

    [GeneratedRegex(@"^(https://[^/]+)(?:/:x:/[a-z])?(/(?:sites|teams)/[^/]+)/.*sourcedoc=\{([0-9a-f-]{36})\}", RegexOptions.IgnoreCase)]
    private static partial Regex SharePointLink();

    /// <summary>Teile eines SharePoint-Links: Adresse der Website und ID der Datei. null bei einer Datei auf dem PC.</summary>
    internal static (string Site, string File)? Parse(string link)
    {
        if (File.Exists(link)) return null;
        if (!link.StartsWith("http", StringComparison.OrdinalIgnoreCase)) throw new Exception(L.F("Die Datei „{0}“ gibt es nicht.", link));
        var m = SharePointLink().Match(Uri.UnescapeDataString(link));
        return m.Success ? (m.Groups[1].Value + m.Groups[2].Value, m.Groups[3].Value)
            : throw new Exception(L.T("Diesen Link zur Tabelle versteht der HUB nicht. Öffne sie im Browser und kopiere die Adresse (mit „sourcedoc“)."));
    }

    /// <summary>
    /// Für die Einstellungen: welche Überschriften es gibt und welche der HUB von selbst zuordnet.
    /// { sheet, titles: [...], matched: { feld: überschrift } }. parameter ist der Entwurf, noch nicht gespeichert.
    /// </summary>
    public static async Task<JsonObject> Columns(JsonObject parameter)
    {
        var settings = Settings.From(parameter);
        if (settings.Link.Length == 0) throw new Exception(L.T("Trage zuerst den Link der Tabelle ein."));
        return await ExcelSession.Run(excel =>
        {
            var header = FindHeader((object)excel.Open(CopyAddress(settings.Link), readOnly: true), settings);
            var found = new JsonObject();
            foreach (var (field, column) in header.Matched) found[field] = header.Titles[column];
            return new JsonObject { ["sheet"] = (string)((dynamic)header.Sheet).Name, ["titles"] = header.Titles.Values.Distinct().ToJsonArray(), ["matched"] = found };
        });
    }

    /// <summary>{ sheet, columns: [felder mit spalte], rows: [{ row, start, first, … }] }</summary>
    public static async Task<JsonObject> Read()
    {
        var settings = Load();
        return await ExcelSession.Run(excel =>
        {
            Layout layout = FindSheet(excel.Open(CopyAddress(settings.Link), readOnly: true), settings);
            var oldest = DateOnly.FromDateTime(DateTime.Today.AddDays(-DaysBack));
            var rows = ReadRows(layout).SkipWhile(r => r.Start is not { } d || d < oldest).Where(r => !r.IsEmpty);
            return new JsonObject
            {
                ["sheet"] = layout.Name,
                ["columns"] = layout.Column.Keys.ToJsonArray(),
                ["rows"] = new JsonArray(rows.Select(r =>
                {
                    var o = new JsonObject { ["row"] = r.Number };
                    foreach (var (column, value) in r.Values) o[column] = value;
                    return (JsonNode?)o;
                }).ToArray())
            };
        });
    }

    /// <summary>Adresse der Download-Kopie. Die Zeit hintendran verhindert, dass Excel einen alten Stand aus dem Zwischenspeicher nimmt.</summary>
    internal static string CopyAddress(string link) =>
        Parse(link) is { } p ? $"{p.Site}/_layouts/15/download.aspx?UniqueId={p.File}&t={DateTimeOffset.UtcNow.ToUnixTimeSeconds()}" : link;

    private const int HeaderRows = 10; // so weit unten darf die Kopfzeile stehen

    /// <summary>Das erste Blatt mit allen nötigen Spalten. Reihenfolge und zusätzliche Spalten sind egal.</summary>
    internal static Layout FindSheet(object workbook, Settings settings)
    {
        var (found, header, titles, matched) = FindHeader(workbook, settings);
        dynamic sheet = found;
        var missing = Required.Where(f => !matched.ContainsKey(f)).ToList();
        if (missing.Count > 0) throw new Exception(L.F("In der Tabelle fehlen Spalten für: {0}. Ordne sie unter Einstellungen → Pipeline → Excel-Tabelle zu.", string.Join(", ", missing.Select(f => Fields[f][0]))));
        var lastRow = Math.Min((int)sheet.UsedRange.Row + (int)sheet.UsedRange.Rows.Count - 1, 20_000);
        var title = matched.ToDictionary(m => m.Key, m => titles[m.Value]);
        return new Layout(sheet, (string)sheet.Name, header, lastRow, (int)LastColumn(sheet), matched, title);
    }

    private static int LastColumn(dynamic sheet) => Math.Min((int)sheet.UsedRange.Column + (int)sheet.UsedRange.Columns.Count - 1, 100);

    private sealed record Header(object Sheet, int Row, Dictionary<int, string> Titles, Dictionary<string, int> Matched);

    /// <summary>
    /// Kopfzeile suchen, Zeile für Zeile, bis alle nötigen Spalten gefunden sind. Findet sich keine, kommt das Blatt
    /// mit den meisten Treffern zurück (für die Zuordnung von Hand). titles: Spalte → Überschrift, ohne geheime.
    /// </summary>
    private static Header FindHeader(object workbook, Settings settings)
    {
        Header? best = null;
        foreach (dynamic sheet in ((dynamic)workbook).Worksheets)
        {
            int lastColumn = LastColumn(sheet);
            for (var row = 1; row <= HeaderRows && lastColumn > 1; row++)
            {
                object raw = sheet.Range[sheet.Cells[row, 1], sheet.Cells[row, lastColumn]].Value2;
                if (raw is not object[,] cells) continue;
                var titles = Enumerable.Range(1, lastColumn).Select(c => (c, Text: cells[1, c] is string s ? Clean(s) : "")).Where(x => x.Text.Length is > 0 and <= 60 && !Secret().IsMatch(x.Text)).ToDictionary(x => x.c, x => x.Text);
                var header = new Header((object)sheet, row, titles, Match(titles, settings));
                if (Required.All(header.Matched.ContainsKey)) return header;
                if (best is null || header.Matched.Count > best.Matched.Count || (header.Matched.Count == best.Matched.Count && titles.Count > best.Titles.Count)) best = header;
            }
        }
        // Eine falsche Adresse beantwortet SharePoint mit einer Fehlerseite, die Excel wie ein leeres Blatt öffnet.
        return best is { Titles.Count: > 1 } ? best : throw new Exception(L.T("Dort ist keine Tabelle mit einer Kopfzeile. Stimmt der Link?"));
    }

    /// <summary>Feld → Spalte: was von Hand zugeordnet ist, sonst die erste bekannte Überschrift. Jede Spalte nur einmal.</summary>
    private static Dictionary<string, int> Match(Dictionary<int, string> titles, Settings settings)
    {
        var matched = new Dictionary<string, int>();
        foreach (var (field, known) in Fields)
        {
            var wanted = settings.Titles[field];
            if (wanted == "-") continue;
            foreach (var title in wanted.Length > 0 ? [wanted] : known)
            {
                var column = titles.FirstOrDefault(t => t.Value.Equals(title, StringComparison.OrdinalIgnoreCase) && !matched.ContainsValue(t.Key)).Key;
                if (column == 0) continue;
                matched[field] = column;
                break;
            }
        }
        return matched;
    }

    /// <summary>Alle Zeilen unter der Kopfzeile, Spalte für Spalte gelesen – nur die bekannten.</summary>
    internal static List<Row> ReadRows(Layout layout)
    {
        var count = layout.LastRow - layout.Header;
        var values = Enumerable.Range(0, Math.Max(0, count)).Select(_ => new Dictionary<string, string>()).ToList();
        foreach (var (column, index) in layout.Column)
        {
            if (count < 1) break;
            object raw = layout.Sheet.Range[layout.Sheet.Cells[layout.Header + 1, index], layout.Sheet.Cells[layout.LastRow, index]].Value2;
            for (var i = 0; i < count; i++)
            {
                var cell = raw is object[,] many ? many[i + 1, 1] : raw;
                values[i][column] = column == "start" ? Date(cell) : Clean(cell is double n ? n.ToString("0.####", CultureInfo.InvariantCulture) : cell?.ToString());
            }
        }
        return values.Select((v, i) => new Row(layout.Header + 1 + i, v)).ToList();
    }

    private static string Clean(string? text) => Whitespace().Replace(text ?? "", " ").Trim();

    [GeneratedRegex(@"[\s\p{Cc}]+")]
    private static partial Regex Whitespace();

    /// <summary>Datum als „2027-01-01“. Als Text Geschriebenes („01.01.2027“) zählt auch, alles andere bleibt, wie es ist.</summary>
    private static string Date(object? cell)
    {
        if (cell is double serial && serial is > 30_000 and < 100_000) return DateTime.FromOADate(serial).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var text = Clean(cell?.ToString());
        return DateTime.TryParseExact(text, ["d.M.yyyy", "d.M.yy"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : text;
    }
}
