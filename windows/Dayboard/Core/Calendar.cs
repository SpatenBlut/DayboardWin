using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

public sealed record CalendarEvent(string Uid, string Summary, string Location, string Organizer, bool AllDay, DateTime Start, DateTime End)
{
    public JsonObject ToJson() => new()
    {
        ["uid"] = Uid,
        ["summary"] = Summary,
        ["location"] = Location,
        ["organizer"] = Organizer,
        ["allDay"] = AllDay,
        ["start"] = Iso(Start),
        ["end"] = Iso(End)
    };

    public static string Iso(DateTime value) =>
        (value.Kind == DateTimeKind.Utc ? value : value.ToUniversalTime()).ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
}

public static class Calendar
{
    /// <summary>
    /// Zeitraum des Meetings-Panels:
    ///  - week: feste Wochentage (Standard Mo–Mi). Ist der letzte Tag vorbei,
    ///    wird schon der Bereich der kommenden Woche gezeigt; Fr–Mo läuft übers Wochenende.
    ///  - days: ab heute daysAhead Tage, heute mitgezählt.
    /// To ist der letzte Moment des letzten Tages.
    /// </summary>
    public static (DateTime From, DateTime To) Range(JsonNode? calendar, DateTime? now = null)
    {
        var today = (now ?? DateTime.Now).Date;
        DateTime start;
        int length;

        if (calendar.Str("rangeMode") == "days")
        {
            start = today;
            length = Math.Clamp(calendar.Int(7, "daysAhead"), 1, 14);
        }
        else
        {
            var fromDay = Math.Clamp(calendar.Int(1, "weekFrom"), 1, 7) - 1; // 0 = Mo
            var toDay = Math.Clamp(calendar.Int(3, "weekTo"), 1, 7) - 1;
            length = ((toDay - fromDay + 7) % 7) + 1;

            var todayIndex = ((int)today.DayOfWeek + 6) % 7; // 0 = Mo
            start = today.AddDays(-((todayIndex - fromDay + 7) % 7));
            if (start.AddDays(length - 1) < today) start = start.AddDays(7);
        }

        return (start, start.AddDays(length).AddMilliseconds(-1));
    }

    public static async Task<(List<CalendarEvent> Items, DateTime From, DateTime To)> Fetch(JsonObject config)
    {
        var (from, to) = Range(config["calendar"]);
        return (await FetchRange(config, from, to), from, to);
    }

    /// <summary>Termine in einem frei gewählten Zeitraum (z. B. die Woche im Kalender-Fenster des Desktops).</summary>
    public static async Task<List<CalendarEvent>> FetchRange(JsonObject config, DateTime from, DateTime to)
    {
        var calendar = config["calendar"];
        if (calendar.Str("source") != "ics")
        {
            return await Outlook.Read(from, to);
        }

        var url = calendar.Str("icsUrl").Trim();
        if (url.Length == 0) return new List<CalendarEvent>();
        if (url.StartsWith("webcal://", StringComparison.OrdinalIgnoreCase)) url = "https://" + url[9..];

        string text;
        try
        {
            text = await IcsFeed.Get(url);
        }
        catch (Exception err)
        {
            throw new Exception(L.F("ICS-Feed nicht erreichbar: {0}", err.Message));
        }
        return IcsParser.Parse(text, from, to);
    }
}

/// <summary>
/// ICS-Feed laden: ein HttpClient für alle Abrufe (ein neuer pro Abruf liesse
/// Verbindungen in TIME_WAIT liegen) und If-Modified-Since/ETag – unveränderte
/// Feeds kommen als 304 ohne Inhalt, der letzte Stand bleibt im Speicher.
/// </summary>
internal static class IcsFeed
{
    private static readonly HttpClient Http = CreateHttp();
    private static readonly object Gate = new();
    private static (string Url, string Text, DateTimeOffset? Modified, System.Net.Http.Headers.EntityTagHeaderValue? ETag)? cached;

    private static HttpClient CreateHttp()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Dayboard");
        return http;
    }

    public static async Task<string> Get(string url)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        var last = Snapshot();
        if (last is { } c && c.Url == url)
        {
            if (c.Modified is { } modified) request.Headers.IfModifiedSince = modified;
            if (c.ETag is { } etag) request.Headers.IfNoneMatch.Add(etag);
        }

        using var response = await Http.SendAsync(request);
        if (response.StatusCode == System.Net.HttpStatusCode.NotModified && last is { } unchanged && unchanged.Url == url)
        {
            return unchanged.Text;
        }
        response.EnsureSuccessStatusCode();
        var text = await response.Content.ReadAsStringAsync();
        lock (Gate) cached = (url, text, response.Content.Headers.LastModified, response.Headers.ETag);
        return text;
    }

    private static (string Url, string Text, DateTimeOffset? Modified, System.Net.Http.Headers.EntityTagHeaderValue? ETag)? Snapshot()
    {
        lock (Gate) return cached;
    }
}

/// <summary>
/// Lokaler Outlook-Kalender über COM (klassisches Outlook, MAPI) – direkt aus
/// C#, ohne PowerShell. Braucht weder Kalender-Veröffentlichung noch Token.
/// </summary>
public static class Outlook
{
    private static readonly object InflightGate = new();
    private static Task<List<CalendarEvent>>? inflight;
    private static (DateTime From, DateTime To) inflightRange;

    /// <summary>
    /// Es läuft immer nur ein Abruf: Mehrere gleichzeitige COM-Starts würden sich gegenseitig
    /// blockieren (Outlook ist ein einziger Prozess). Wer währenddessen fragt, wartet auf dasselbe Ergebnis.
    /// </summary>
    public static Task<List<CalendarEvent>> Read(DateTime from, DateTime to)
    {
        lock (InflightGate)
        {
            if (inflight is { IsCompleted: false } && inflightRange == (from, to)) return inflight;
            // Anderer Zeitraum: erst den laufenden Abruf zu Ende kommen lassen.
            var previous = inflight is { IsCompleted: false } ? inflight : null;
            inflightRange = (from, to);
            return inflight = previous is null ? ReadOnThread(from, to) : AfterPrevious(previous, from, to);
        }
    }

    private static async Task<List<CalendarEvent>> AfterPrevious(Task previous, DateTime from, DateTime to)
    {
        try { await previous; } catch { /* Fehler gehört dem anderen Aufrufer */ }
        return await ReadOnThread(from, to);
    }

    private static Task<List<CalendarEvent>> ReadOnThread(DateTime from, DateTime to)
    {
        // COM braucht einen STA-Thread; die Oberfläche soll dabei nicht hängen.
        var tcs = new TaskCompletionSource<List<CalendarEvent>>();
        var thread = new Thread(() =>
        {
            try { tcs.SetResult(ReadSta(from, to)); }
            catch (Exception err) { tcs.SetException(err); }
        })
        { IsBackground = true, Name = "Outlook" };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();

        return WithTimeout(tcs.Task, TimeSpan.FromSeconds(90));
    }

    private static async Task<List<CalendarEvent>> WithTimeout(Task<List<CalendarEvent>> task, TimeSpan timeout)
    {
        if (await Task.WhenAny(task, Task.Delay(timeout)) != task)
        {
            throw new Exception(L.T("Outlook hat nicht rechtzeitig geantwortet (läuft Outlook bzw. reagiert es?)"));
        }
        return await task;
    }

    // Outlook startet oder ist kurz beschäftigt (z. B. nach dem Aufwachen, beim Synchronisieren):
    // Dann scheitert der COM-Zugriff für etwa eine Minute. Statt sofort zu melden, kurz neu versuchen.
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(4);
    private static readonly TimeSpan Deadline = TimeSpan.FromSeconds(75); // unter dem 90-s-Timeout von Read

    private static List<CalendarEvent> ReadSta(DateTime start, DateTime end)
    {
        var clock = System.Diagnostics.Stopwatch.StartNew();
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return ReadOnce(start, end);
            }
            catch (COMException err) when (IsTransient(err))
            {
                Log.Line($"kalender: Outlook noch nicht bereit (Versuch {attempt}, {clock.Elapsed.TotalSeconds:0} s): {err.Message}");
                // Schon nach dem ersten Fehlschlag (ein Versuch kann selbst ~35 s dauern, ein zweiter
                // ginge über die Frist hinaus): ein hängender, unsichtbarer Outlook-Start blockiert sonst alles.
                KillStuckHeadlessOutlook();
                if (clock.Elapsed + RetryDelay > Deadline) throw new Exception(L.F("Outlook nicht erreichbar: {0}", err.Message));
                Thread.Sleep(RetryDelay);
            }
        }
    }

    /// <summary>
    /// PIDs der Outlook-Prozesse, die der HUB selbst per COM gestartet hat. Nur diese
    /// dürfen beendet werden: Ein Outlook, das der Benutzer geöffnet und in den
    /// Infobereich minimiert hat, hat ebenfalls kein Fenster-Handle – ein Abschuss
    /// träfe sein echtes Postfach (samt Postausgang).
    /// </summary>
    private static readonly HashSet<int> StartedByUs = new();

    private static HashSet<int> OutlookPids()
    {
        var pids = new HashSet<int>();
        foreach (var p in System.Diagnostics.Process.GetProcessesByName("OUTLOOK"))
        {
            pids.Add(p.Id);
            p.Dispose();
        }
        return pids;
    }

    /// <summary>Startet Outlook per COM und merkt sich, welcher Prozess dabei neu dazukam.</summary>
    private static object StartOutlook(Type type)
    {
        var before = OutlookPids();
        try
        {
            return Activator.CreateInstance(type)!;
        }
        finally
        {
            // Auch wenn der Start scheitert: der Prozess kann trotzdem entstanden sein.
            var started = OutlookPids();
            started.ExceptWith(before);
            lock (StartedByUs) StartedByUs.UnionWith(started);
        }
    }

    /// <summary>
    /// Ein per COM gestartetes Outlook (ohne Fenster) kann hängen bleiben und nimmt dann keine
    /// Verbindungen mehr an – jeder weitere Zugriff scheitert mit 80080005, bis es beendet wird.
    /// Beendet wird nur ein Outlook, das der HUB selbst gestartet hat, das kein Fenster hat und
    /// schon eine Weile läuft. Ein vom Benutzer geöffnetes Outlook bleibt immer unberührt.
    /// </summary>
    private static void KillStuckHeadlessOutlook()
    {
        foreach (var p in System.Diagnostics.Process.GetProcessesByName("OUTLOOK"))
        {
            try
            {
                lock (StartedByUs)
                {
                    if (!StartedByUs.Contains(p.Id)) continue;
                }
                if (p.MainWindowHandle != IntPtr.Zero) continue;
                if (DateTime.Now - p.StartTime < TimeSpan.FromSeconds(40)) continue;
                Log.Line($"kalender: beende hängendes Outlook ohne Fenster (PID {p.Id}, gestartet {p.StartTime:HH:mm:ss})");
                p.Kill();
                p.WaitForExit(5000);
                lock (StartedByUs) StartedByUs.Remove(p.Id);
            }
            catch
            {
                // Prozess weg oder kein Zugriff – dann eben nicht.
            }
            finally
            {
                p.Dispose();
            }
        }
    }

    private static bool IsTransient(COMException err) => (uint)err.HResult is
        0x80080005   // CO_E_SERVER_EXEC_FAILURE: Outlook startet noch / Server nicht startbar
        or 0x80010001 // RPC_E_CALL_REJECTED
        or 0x8001010A // RPC_E_SERVERCALL_RETRYLATER
        or 0x80010108 // RPC_E_DISCONNECTED
        or 0x800706BA // RPC-Server nicht verfügbar
        or 0x800706BE; // RPC-Aufruf fehlgeschlagen

    [DllImport("oleaut32.dll", PreserveSig = false)]
    private static extern void GetActiveObject(ref Guid rclsid, IntPtr reserved, [MarshalAs(UnmanagedType.IUnknown)] out object obj);

    /// <summary>Hängt sich an ein bereits laufendes Outlook; null, wenn keines läuft.</summary>
    private static object? TryGetRunning(Type type)
    {
        try
        {
            var clsid = type.GUID;
            GetActiveObject(ref clsid, IntPtr.Zero, out var obj);
            return obj;
        }
        catch (COMException)
        {
            return null;
        }
    }

    private static List<CalendarEvent> ReadOnce(DateTime start, DateTime end)
    {
        var type = Type.GetTypeFromProgID("Outlook.Application")
            ?? throw new Exception(L.T("Outlook ist nicht installiert (klassisches Outlook nötig)."));

        dynamic? app = null;
        dynamic? items = null;
        dynamic? found = null;
        try
        {
            try
            {
                // Ein laufendes Outlook wiederverwenden, nur sonst eines starten.
                app = TryGetRunning(type) ?? StartOutlook(type);
            }
            catch (COMException err) when (IsTransient(err))
            {
                throw; // wird in ReadSta neu versucht
            }
            catch (Exception err)
            {
                throw new Exception(L.F("Outlook nicht erreichbar: {0}", err.Message));
            }

            items = app!.GetNamespace("MAPI").GetDefaultFolder(9).Items; // 9 = olFolderCalendar
            items.Sort("[Start]");
            items.IncludeRecurrences = true;

            // Etwas vor dem Fenster beginnen, damit mehrtägige Termine nicht fehlen.
            var queryFrom = start.AddDays(-2);

            // Outlook erwartet das Datum im Kurzformat der Regionseinstellungen;
            // erst lokal, dann US-Format. Nur [Start] filtern: mit
            // IncludeRecurrences brächte [End] zusätzlich die Serien-Master.
            Func<DateTime, string>[] formats =
            {
                d => d.ToString("g", CultureInfo.CurrentCulture),
                d => d.ToString("MM/dd/yyyy hh:mm tt", CultureInfo.InvariantCulture)
            };
            foreach (var fmt in formats)
            {
                try
                {
                    found = items.Restrict($"[Start] >= '{fmt(queryFrom)}' AND [Start] <= '{fmt(end)}'");
                    if (found is not null) break;
                }
                catch
                {
                    found = null;
                }
            }
            if (found is null) throw new Exception(L.T("Termine konnten nicht gefiltert werden (Datumsformat)."));

            var events = new List<CalendarEvent>();
            var seen = new HashSet<string>();
            var scanned = 0;

            foreach (dynamic appt in found)
            {
                try
                {
                    if (++scanned > 600) break; // Schutz gegen endlose Serien

                    DateTime s = appt.Start;
                    DateTime e = appt.End;
                    if (s > end || e < start) continue;

                    string uid = appt.GlobalAppointmentID ?? "";
                    // Serien können dieselbe Instanz mehrfach liefern.
                    if (!seen.Add($"{uid}|{s:o}")) continue;

                    // Organizer & Co. lösen den Outlook-Sicherheitsdialog aus –
                    // das Feld bleibt deshalb leer (wird nicht angezeigt).
                    events.Add(new CalendarEvent(
                        uid,
                        (string?)appt.Subject ?? "",
                        (string?)appt.Location ?? "",
                        "",
                        (bool)appt.AllDayEvent,
                        DateTime.SpecifyKind(s, DateTimeKind.Local),
                        DateTime.SpecifyKind(e, DateTimeKind.Local)));
                }
                finally
                {
                    Marshal.ReleaseComObject(appt);
                }
            }

            return events.OrderBy(x => x.Start).ToList();
        }
        finally
        {
            if (found is not null) Marshal.ReleaseComObject(found);
            if (items is not null) Marshal.ReleaseComObject(items);
            if (app is not null) Marshal.ReleaseComObject(app);
        }
    }
}
