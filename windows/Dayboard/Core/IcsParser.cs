using System.Globalization;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Minimaler ICS-Parser – gleiche Fähigkeiten wie die bisherige Fassung:
/// VEVENT, gefaltete Zeilen, DTSTART/DTEND (UTC, lokal, DATE), einfache RRULEs
/// (DAILY/WEEKLY/MONTHLY/YEARLY mit INTERVAL/COUNT/UNTIL/BYDAY), EXDATE und
/// RECURRENCE-ID-Ausnahmen. TZID-Zeiten werden als lokale Zeit gelesen.
/// </summary>
public static partial class IcsParser
{
    private const int MaxOccurrences = 400; // Schutz gegen endlose RRULEs

    private static readonly Dictionary<string, DayOfWeek> Days = new()
    {
        ["SU"] = DayOfWeek.Sunday, ["MO"] = DayOfWeek.Monday, ["TU"] = DayOfWeek.Tuesday,
        ["WE"] = DayOfWeek.Wednesday, ["TH"] = DayOfWeek.Thursday, ["FR"] = DayOfWeek.Friday,
        ["SA"] = DayOfWeek.Saturday
    };

    [GeneratedRegex(@"^(\d{4})(\d{2})(\d{2})$")] private static partial Regex DateOnly();
    [GeneratedRegex(@"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$")] private static partial Regex DateTimeRx();
    [GeneratedRegex(@"^[-+]?\d+")] private static partial Regex OrdinalPrefix();

    private sealed record IcsDate(DateTime Date, bool AllDay);

    private sealed class RRule
    {
        public string Freq = "";
        public int Interval = 1;
        public int? Count;
        public DateTime? Until;
        public List<DayOfWeek> ByDay = new();
    }

    private sealed class RawEvent
    {
        public string? Uid, Summary, Location, Organizer, Status;
        public IcsDate? Start, End, RecurrenceId;
        public RRule? Rule;
        public List<DateTime> ExDates = new();
    }

    private static string Unescape(string value) => value
        .Replace("\\n", "\n").Replace("\\N", "\n")
        .Replace("\\,", ",").Replace("\\;", ";").Replace("\\\\", "\\")
        .Trim();

    private static IcsDate? ParseDate(string value, Dictionary<string, string>? parameters = null)
    {
        var v = value.Trim();
        var d = DateOnly().Match(v);
        if (d.Success)
        {
            return new IcsDate(new DateTime(int.Parse(d.Groups[1].Value), int.Parse(d.Groups[2].Value), int.Parse(d.Groups[3].Value), 0, 0, 0, DateTimeKind.Local), true);
        }

        var dt = DateTimeRx().Match(v);
        if (!dt.Success) return null;

        int G(int i) => int.Parse(dt.Groups[i].Value, CultureInfo.InvariantCulture);
        var allDay = parameters is not null && parameters.TryGetValue("VALUE", out var kind) && kind == "DATE";
        var date = dt.Groups[7].Success
            ? new DateTime(G(1), G(2), G(3), G(4), G(5), G(6), DateTimeKind.Utc).ToLocalTime()
            : new DateTime(G(1), G(2), G(3), G(4), G(5), G(6), DateTimeKind.Local);
        return new IcsDate(date, allDay);
    }

    private static RRule ParseRule(string value)
    {
        var parts = value.Split(';')
            .Select(p => p.Split('=', 2))
            .Where(p => p.Length == 2)
            .GroupBy(p => p[0].ToUpperInvariant())
            .ToDictionary(g => g.Key, g => g.First()[1]);

        var rule = new RRule
        {
            Freq = parts.GetValueOrDefault("FREQ", "").ToUpperInvariant(),
            Interval = Math.Max(1, int.TryParse(parts.GetValueOrDefault("INTERVAL"), out var i) ? i : 1),
            Count = int.TryParse(parts.GetValueOrDefault("COUNT"), out var c) ? c : null,
            // Reines Datum: Der ganze Tag zählt noch dazu, sonst fiele dessen Termin weg.
            Until = parts.TryGetValue("UNTIL", out var u) && ParseDate(u) is { } end
                ? (end.AllDay ? end.Date.AddDays(1).AddTicks(-1) : end.Date)
                : null
        };
        if (parts.TryGetValue("BYDAY", out var byDay))
        {
            foreach (var day in byDay.Split(','))
            {
                if (Days.TryGetValue(OrdinalPrefix().Replace(day, ""), out var dow)) rule.ByDay.Add(dow);
            }
        }
        return rule;
    }

    private static string DayKey(DateTime d) => d.ToString("yyyy-M-d", CultureInfo.InvariantCulture);

    /// <summary>
    /// Alle Starttermine einer Serie, die in [from, to] fallen. Höchstens MaxOccurrences davon –
    /// gezählt werden nur Treffer: Eine tägliche Serie, die vor Jahren begann, läuft bis heute weiter.
    /// </summary>
    private static List<DateTime> Expand(DateTime start, RRule rule, DateTime from, DateTime to)
    {
        var result = new List<DateTime>();
        var limit = rule.Until is { } until && until < to ? until : to;
        var byWeekday = rule.Freq == "WEEKLY" && rule.ByDay.Count > 0;
        var emitted = 0;

        for (var step = 0; result.Count < MaxOccurrences; step++)
        {
            // Immer vom Ersttermin aus: Der 31. bleibt so der 31., auch nach einem kürzeren Monat.
            var cursor = rule.Freq switch
            {
                "DAILY" => start.AddDays(step * rule.Interval),
                "WEEKLY" => start.AddDays(7 * step * rule.Interval),
                "MONTHLY" => start.AddMonths(step * rule.Interval),
                "YEARLY" => start.AddYears(step * rule.Interval),
                _ => start
            };
            var weekStart = cursor.Date.AddDays(-(int)cursor.DayOfWeek);
            // Bei Wochentagen zählt die ganze Woche: Der Montag kann noch vor dem Ende liegen, der Mittwoch danach.
            if ((byWeekday ? weekStart : cursor) > limit) break;
            if (rule.Count is { } count && emitted >= count) break;

            if (byWeekday)
            {
                // Innerhalb der Woche des Cursors alle gewünschten Wochentage.
                foreach (var day in rule.ByDay)
                {
                    var occurrence = weekStart.AddDays((int)day).Add(start.TimeOfDay);
                    if (occurrence < start || occurrence > limit) continue;
                    if (rule.Count is { } max && emitted >= max) break;
                    emitted++;
                    if (occurrence >= from) result.Add(occurrence);
                }
                continue;
            }

            emitted++;
            if (cursor >= from) result.Add(cursor);
            if (rule.Freq is not ("DAILY" or "WEEKLY" or "MONTHLY" or "YEARLY")) break; // unbekannte FREQ: nur der Ersttermin
        }
        return result;
    }

    private static bool Overlaps(DateTime start, DateTime end, DateTime from) => start >= from || end > from;

    public static List<CalendarEvent> Parse(string text, DateTime from, DateTime to)
    {
        var lines = text.Replace("\r\n", "\n").Replace('\r', '\n').Replace("\n ", "").Replace("\n\t", "").Split('\n');
        var raw = new List<RawEvent>();
        RawEvent? current = null;

        foreach (var line in lines)
        {
            if (line == "BEGIN:VEVENT") { current = new RawEvent(); continue; }
            if (line == "END:VEVENT") { if (current is not null) raw.Add(current); current = null; continue; }
            if (current is null) continue;

            var colon = line.IndexOf(':');
            if (colon < 0) continue;
            var nameParts = line[..colon].Split(';');
            var name = nameParts[0].ToUpperInvariant();
            var value = line[(colon + 1)..];
            var parameters = new Dictionary<string, string>();
            foreach (var p in nameParts.Skip(1))
            {
                var eq = p.IndexOf('=');
                if (eq > 0) parameters[p[..eq].ToUpperInvariant()] = p[(eq + 1)..].Trim('"');
            }

            switch (name)
            {
                case "UID": current.Uid = value.Trim(); break;
                case "SUMMARY": current.Summary = Unescape(value); break;
                case "LOCATION": current.Location = Unescape(value); break;
                case "ORGANIZER": current.Organizer = Regex.Replace(Unescape(value), "^mailto:", "", RegexOptions.IgnoreCase); break;
                case "STATUS": current.Status = value.Trim().ToUpperInvariant(); break;
                case "DTSTART": current.Start = ParseDate(value, parameters); break;
                case "DTEND": current.End = ParseDate(value, parameters); break;
                case "RRULE": current.Rule = ParseRule(value); break;
                case "RECURRENCE-ID": current.RecurrenceId = ParseDate(value, parameters); break;
                case "EXDATE":
                    foreach (var v in value.Split(','))
                    {
                        if (ParseDate(v, parameters) is { } ex) current.ExDates.Add(ex.Date);
                    }
                    break;
            }
        }

        // Einzelne geänderte Serientermine überschreiben die generierte Instanz.
        var overrides = new Dictionary<string, RawEvent>();
        foreach (var ev in raw)
        {
            if (ev.RecurrenceId is not null && ev.Uid is not null) overrides[$"{ev.Uid}|{DayKey(ev.RecurrenceId.Date)}"] = ev;
        }

        var events = new List<CalendarEvent>();
        foreach (var ev in raw)
        {
            if (ev.Start is null || ev.Status == "CANCELLED" || ev.RecurrenceId is not null) continue;

            var duration = ev.End is not null ? ev.End.Date - ev.Start.Date : (ev.Start.AllDay ? TimeSpan.FromDays(1) : TimeSpan.FromHours(1));
            // Ein Termin, der vor „from“ beginnt und noch läuft, gehört dazu – wie im Outlook-Modus.
            var starts = ev.Rule is not null
                ? Expand(ev.Start.Date, ev.Rule, from - duration.Duration(), to)
                : (ev.Start.Date <= to ? new List<DateTime> { ev.Start.Date } : new List<DateTime>());

            foreach (var start in starts)
            {
                if (!Overlaps(start, start + duration, from)) continue;
                if (ev.ExDates.Any(ex => DayKey(ex) == DayKey(start) && ex.Hour == start.Hour)) continue;

                if (ev.Uid is not null && overrides.TryGetValue($"{ev.Uid}|{DayKey(start)}", out var o))
                {
                    if (o.Status == "CANCELLED" || o.Start is null) continue;
                    var oStart = o.Start.Date;
                    var oEnd = o.End?.Date ?? oStart + duration;
                    if (oStart > to || !Overlaps(oStart, oEnd, from)) continue;
                    events.Add(new CalendarEvent(
                        ev.Uid,
                        o.Summary ?? ev.Summary ?? L.T("(ohne Titel)"),
                        o.Location ?? ev.Location ?? "",
                        o.Organizer ?? ev.Organizer ?? "",
                        o.Start.AllDay,
                        oStart,
                        oEnd));
                    continue;
                }

                events.Add(new CalendarEvent(
                    ev.Uid ?? "",
                    ev.Summary ?? L.T("(ohne Titel)"),
                    ev.Location ?? "",
                    ev.Organizer ?? "",
                    ev.Start.AllDay,
                    start,
                    start + duration));
            }
        }

        return events.OrderBy(e => e.Start).ToList();
    }
}
