using System.Globalization;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Das feste Skript für die Excel-Tabelle der Eintritte: Es füllt LÜCKEN einer einzigen Zeile, sonst nichts.
///
/// Was es kann:  in leere Zellen der Spalten aus <see cref="Writable"/> schreiben, soweit sie zugeordnet sind.
/// Was es nie tut: etwas überschreiben, löschen, verschieben, sortieren oder Zeilen einfügen. Passwort-
/// und alle übrigen Spalten kennt es nicht.
///
/// Ablauf: 1. <see cref="Preview"/> zeigt an einer Kopie, welche Zelle welchen Wert bekäme.
///         2. Der Mensch klickt „Eintragen“.
///         3. <see cref="Write"/> rechnet am Original neu. Kommt nicht genau dasselbe heraus: Abbruch.
///         4. Schreiben, alles nachzählen und vergleichen. Stimmt etwas nicht: ohne Speichern schliessen.
///
/// Die Werte kommen nach festen Regeln aus Ticket und AD, nicht von der KI. Was unklar ist, bleibt leer.
/// Die Sperre „AdNurLesen“ in Dayboard.csproj bricht den Build ab, wenn hier etwas zum Löschen dazukäme.
/// </summary>
internal static class OnboardingTableWriter
{
    /// <summary>Nur diese Spalten, in dieser Reihenfolge.</summary>
    private static readonly string[] Writable = ["start", "first", "last", "account", "site", "device", "managerFirst", "managerLast", "manager"];

    private sealed record Fill(string Column, string Title, int Index, string Cell, string Value);

    private sealed record Plan(int Row, bool NewRow, bool Extend, List<Fill> Fills)
    {
        public JsonObject ToJson() => new()
        {
            ["row"] = Row,
            ["newRow"] = NewRow,
            ["extend"] = Extend,
            ["fills"] = new JsonArray(Fills.Select(f => (JsonNode?)new JsonObject { ["field"] = f.Column, ["header"] = f.Title, ["cell"] = f.Cell, ["value"] = f.Value }).ToArray())
        };
    }

    /// <summary>Was eingetragen würde – an einer schreibgeschützten Kopie berechnet.</summary>
    public static async Task<JsonObject> Preview(JsonObject person)
    {
        var values = Check(person);
        var settings = OnboardingTable.Load();
        return await ExcelSession.Run(excel =>
        {
            OnboardingTable.Layout layout = OnboardingTable.FindSheet(excel.Open(OnboardingTable.CopyAddress(settings.Link), readOnly: true), settings);
            Plan plan = MakePlan(excel.App, layout, OnboardingTable.ReadRows(layout), values, settings.Gap);
            return plan.ToJson();
        });
    }

    /// <summary>Eintragen, was in der Vorschau stand (confirmed) – nur wenn es am Original noch genau gleich herauskommt.</summary>
    public static async Task<JsonObject> Write(JsonObject person, JsonObject confirmed)
    {
        var values = Check(person);
        var settings = OnboardingTable.Load();
        return await ExcelSession.Run(excel =>
        {
            dynamic book = excel.Open(OriginalAddress(excel, settings.Link), readOnly: false);
            if ((bool)book.ReadOnly) throw new Exception(L.T("Die Tabelle ist gerade gesperrt – später noch einmal versuchen. Es wurde nichts geändert."));
            // Gespeichert wird erst nach der Kontrolle unten, nicht laufend. Excel merkt sich den Schalter je Datei, darum am Schluss zurück.
            bool autoSave = book.AutoSaveOn;
            if (autoSave) book.AutoSaveOn = false;

            OnboardingTable.Layout layout = OnboardingTable.FindSheet(book, settings);
            List<OnboardingTable.Row> before = OnboardingTable.ReadRows(layout);
            Plan plan = MakePlan(excel.App, layout, before, values, settings.Gap);
            if (!JsonNode.DeepEquals(plan.ToJson(), confirmed)) throw new Exception(L.T("Die Tabelle hat sich seit der Vorschau geändert. Es wurde nichts eingetragen – bitte die Vorschau noch einmal ansehen."));
            if (plan.Fills.Count == 0) throw new Exception(L.T("Es gibt nichts einzutragen."));

            double filledBefore = Filled(excel.App, layout.Sheet.Cells);
            if (plan.Extend) ExtendTable(layout, plan.Row);
            foreach (var fill in plan.Fills)
            {
                dynamic cell = layout.Sheet.Cells[plan.Row, fill.Index];
                if (Filled(excel.App, cell) != 0) throw new Exception(L.F("Zelle {0} ist nicht leer. Es wurde nichts gespeichert.", fill.Cell));
                if (fill.Column == "start")
                {
                    var day = DateTime.ParseExact(values["start"], "yyyy-MM-dd", CultureInfo.InvariantCulture);
                    // Format wie beim letzten Eintritt, sonst stünde dort eine Zahl. In einer leeren Tabelle wählt Excel das Datumsformat selbst.
                    if (before.LastOrDefault(r => r.Start is not null && r.Number != plan.Row) is { } model)
                    {
                        cell.NumberFormat = layout.Sheet.Cells[model.Number, fill.Index].NumberFormat;
                        cell.Value2 = day.ToOADate();
                    }
                    else cell.Value = day;
                }
                else cell.Value2 = fill.Value;
            }

            Verify(excel.App, OnboardingTable.FindSheet(book, settings), before, plan, filledBefore);
            book.Save();
            if (autoSave) book.AutoSaveOn = true;
            Log.Line($"eintritte: Excel Zeile {plan.Row}{(plan.NewRow ? " (neu)" : "")}, eingetragen: {string.Join(", ", plan.Fills.Select(f => f.Cell))}");
            return plan.ToJson();
        });
    }

    /* -------------------------------------------------------------- planen */

    /// <summary>Angaben prüfen. Sie stammen aus dem Ticket: kein Umbruch, nichts, womit Excel rechnen würde.</summary>
    private static Dictionary<string, string> Check(JsonObject person)
    {
        var values = Writable.ToDictionary(c => c, c => person.Str(c).Trim());
        foreach (var (column, value) in values)
            if (value.Length > 60 || value.Any(char.IsControl) || (value.Length > 0 && "=+-@\"'".Contains(value[0])))
                throw new Exception(L.F("Der Wert für {0} sieht nicht richtig aus – bitte von Hand eintragen.", OnboardingTable.Fields[column][0]));
        if (!Onboarding.IsAccount(values["account"])) throw new Exception(L.T("Ohne Kürzel lässt sich die Zeile nicht sicher finden."));
        if (values["first"].Length == 0 || values["last"].Length == 0) throw new Exception(L.T("Vor- oder Nachname fehlt im Ticket."));
        if (!DateOnly.TryParseExact(values["start"], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) throw new Exception(L.T("Das Eintrittsdatum fehlt im Ticket."));
        return values;
    }

    private static bool Same(string a, string b) => string.Compare(a, b, CultureInfo.InvariantCulture, CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace) == 0;

    private static Plan MakePlan(dynamic app, OnboardingTable.Layout layout, List<OnboardingTable.Row> rows, Dictionary<string, string> values, int gap)
    {
        var start = DateOnly.ParseExact(values["start"], "yyyy-MM-dd", CultureInfo.InvariantCulture);
        bool SameMonth(OnboardingTable.Row r) => r.Start is { } d && d.Year == start.Year && d.Month == start.Month;
        bool SameName(OnboardingTable.Row r) => Same(r["first"], values["first"]) || Same(r["last"], values["last"]);

        // Standort nur in der Schreibweise, die es in der Tabelle schon gibt.
        if (layout.Column.ContainsKey("site") && values["site"].Length > 0 && !rows.Any(r => r["site"] == values["site"])) throw new Exception(L.F("Den Standort „{0}“ gibt es in der Tabelle noch nicht – bitte von Hand eintragen.", values["site"]));

        // Dieselbe Zeile: gleiches Kürzel und dazu gleicher Monat oder Name (Kürzel werden nach Austritten wieder vergeben).
        var mine = rows.Where(r => Same(r["account"], values["account"]) && (SameMonth(r) || SameName(r))).ToList();
        if (mine.Count == 0) mine = rows.Where(r => r["account"].Length == 0 && SameMonth(r) && Same(r["first"], values["first"]) && Same(r["last"], values["last"])).ToList();
        if (mine.Count > 1) throw new Exception(L.F("Für „{0}“ gibt es mehrere Zeilen ({1}) – bitte von Hand eintragen.", values["account"], string.Join(", ", mine.Select(r => r.Number))));

        if (mine.Count == 1)
        {
            var row = mine[0];
            return new Plan(row.Number, false, false, Fills(layout, row.Number, values, c => row[c].Length == 0));
        }

        if (rows.Any(r => SameMonth(r) && Same(r["first"], values["first"]) && Same(r["last"], values["last"]))) throw new Exception(L.T("Diese Person steht schon mit einem anderen Kürzel in der Tabelle."));

        var last = rows.LastOrDefault(r => !r.IsEmpty)?.Number ?? layout.Header;
        var block = rows.Where(SameMonth).ToList();
        int target;
        if (block.Count > 0) target = block[^1].Number + 1;
        else if (rows.All(r => r.Start is not { } d || d < start)) target = last == layout.Header ? last + 1 : last + gap + 1;
        else throw new Exception(L.T("Für diesen Monat gibt es noch keinen Abschnitt, und er läge zwischen zwei anderen – die erste Zeile bitte von Hand anlegen."));

        // Die Zeile muss ganz leer sein (auch die Spalten, die der HUB nicht liest), und der Abstand zum nächsten Monat muss bleiben.
        for (var r = target; r <= target + (target < last ? gap : 0); r++)
            if (Filled(app, layout.Sheet.Range[layout.Sheet.Cells[r, 1], layout.Sheet.Cells[r, layout.LastColumn]]) != 0)
                throw new Exception(L.F("Nach Zeile {0} ist kein Platz mehr, ohne den Abstand zum nächsten Monat zu verlieren – bitte dort von Hand Zeilen einfügen.", target - 1));
        return new Plan(target, true, TableEnd(layout) is { } end && target > end, Fills(layout, target, values, _ => true));
    }

    private static List<Fill> Fills(OnboardingTable.Layout layout, int row, Dictionary<string, string> values, Func<string, bool> isEmpty) =>
        Writable.Where(c => layout.Column.ContainsKey(c) && values[c].Length > 0 && isEmpty(c))
            .Select(c => new Fill(c, layout.Title[c], layout.Column[c], $"{Letters(layout.Column[c])}{row}", c == "start" ? DateOnly.ParseExact(values[c], "yyyy-MM-dd", CultureInfo.InvariantCulture).ToString("dd.MM.yyyy", CultureInfo.InvariantCulture) : values[c]))
            .ToList();

    private static string Letters(int column) => column <= 26 ? $"{(char)('A' + column - 1)}" : $"{Letters((column - 1) / 26)}{Letters((column - 1) % 26 + 1)}";

    /* ----------------------------------------------------------- schreiben */

    /// <summary>Wie viele Zellen eines Bereichs gefüllt sind – zählt nur, ohne den Inhalt zu lesen.</summary>
    private static double Filled(dynamic app, dynamic range) => (double)app.WorksheetFunction.CountA(range);

    /// <summary>Letzte Zeile der formatierten Excel-Tabelle (mit Filter und Streifen), null wenn es keine ist.</summary>
    private static int? TableEnd(OnboardingTable.Layout layout)
    {
        if ((int)layout.Sheet.ListObjects.Count != 1) return null;
        dynamic range = layout.Sheet.ListObjects[1].Range;
        return (int)range.Row + (int)range.Rows.Count - 1;
    }

    /// <summary>Die formatierte Tabelle nach unten über leere Zeilen verlängern, damit die neue Zeile dazugehört.</summary>
    private static void ExtendTable(OnboardingTable.Layout layout, int toRow)
    {
        dynamic table = layout.Sheet.ListObjects[1];
        dynamic range = table.Range;
        int left = range.Column, right = left + (int)range.Columns.Count - 1;
        table.Resize(layout.Sheet.Range[layout.Sheet.Cells[(int)range.Row, left], layout.Sheet.Cells[toRow, right]]);
    }

    /// <summary>Vor dem Speichern: Genau die geplanten Zellen sind dazugekommen, alles andere ist unverändert.</summary>
    private static void Verify(dynamic app, OnboardingTable.Layout layout, List<OnboardingTable.Row> before, Plan plan, double filledBefore)
    {
        var problem = L.T("Die Kontrolle nach dem Schreiben passte nicht. Es wurde nichts gespeichert.");
        if (Filled(app, layout.Sheet.Cells) != filledBefore + plan.Fills.Count) throw new Exception(problem);
        var old = before.ToDictionary(r => r.Number);
        foreach (var row in OnboardingTable.ReadRows(layout))
        {
            foreach (var column in layout.Column.Keys)
            {
                var planned = row.Number == plan.Row && plan.Fills.Any(f => f.Column == column);
                var expected = planned ? plan.Fills.First(f => f.Column == column).Value : old.GetValueOrDefault(row.Number)?[column] ?? "";
                var now = planned && column == "start" ? row.Start?.ToString("dd.MM.yyyy", CultureInfo.InvariantCulture) ?? "" : row[column];
                if (now != expected) throw new Exception(problem);
            }
        }
    }

    /// <summary>Adresse des Originals. SharePoint kennt sie zur Datei-ID; gelesen wird sie mit der Anmeldung von Excel.</summary>
    private static string OriginalAddress(ExcelSession excel, string link)
    {
        if (OnboardingTable.Parse(link) is not { } p) return link;
        var path = excel.ReadXml($"{p.Site}/_api/web/GetFileById('{p.File}')/ServerRelativeUrl").FirstOrDefault(t => t.StartsWith('/') && t.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase));
        return path is null ? throw new Exception(L.T("SharePoint nennt den Ort der Tabelle nicht. Es wurde nichts geändert.")) : new Uri(p.Site).GetLeftPart(UriPartial.Authority) + path;
    }
}
