using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Strata als zweite lokale Engine (https://github.com/Niko1221/Strata): ein eigenes Programm,
/// das grosse MoE-Modelle (Qwen3.8-Flash-Next) auf einer Grafikkarte mit 12 GB laufen lässt.
/// Der HUB installiert Strata nie selbst; er findet die CLI (<c>strata</c>), startet den Server
/// mit <c>strata launch …</c> (läuft danach im Hintergrund weiter), spricht ihn über die
/// OpenAI-kompatible Schnittstelle an (nur 127.0.0.1, ohne Schlüssel) und beendet ihn mit
/// <c>strata launch --stop</c> – aber nur einen Server, den der HUB selbst gestartet oder übernommen hat.
///
/// Die Ausgabe der CLI ist nicht dokumentiert und wird darum tolerant gelesen (JSON oder Text).
/// Den ersten Start (Engine und rund 70 GB Modell) löst nur der Nutzer von Hand aus
/// (<see cref="BeginSetup"/>); Chat und Ticket-Knöpfe starten nur bereits eingerichtete Grössen.
/// </summary>
internal static class StrataServer
{
    internal sealed record Variant(string Id, string Label, double NeedGB, int MinRamGiB, int Tps);

    public const string Family = "qwen";
    public const string ReleaseUrl = "https://github.com/Niko1221/Strata/releases/latest";
    public const string InstallCommand = "irm https://github.com/Niko1221/Strata/releases/latest/download/install.ps1 | iex";
    public const string DownloadHint = "ca. 66–76 GB + 6 GB";
    public const int DefaultPort = 18080;
    public static readonly int[] ContextChoices = [0, 32768, 65536, 131072, 262144];

    public static readonly Variant[] Variants =
    [
        new("q2_0", "Q2_0", 37.6, 48, 94),
        new("iq2_xs", "IQ2_XS", 39.2, 48, 79),
        new("iq3_xxs", "IQ3_XXS", 47.0, 64, 62),
        new("iq3_s", "IQ3_S", 54.8, 64, 53)
    ];

    /// <summary>Nach so langer Zeit ohne Anfrage entladen – null = nie.</summary>
    public static TimeSpan? IdleTimeout { get; set; } = TimeSpan.FromMinutes(2);
    // Ein normaler Start (Modell ist schon da) muss unter dem Zeitlimit von callAi (10 Min.) bleiben.
    private static readonly TimeSpan StartLimit = TimeSpan.FromMinutes(8);
    private static readonly TimeSpan ReadyLimit = TimeSpan.FromMinutes(10);

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly HttpClient Http = new() { Timeout = Timeout.InfiniteTimeSpan };
    private static readonly Timer IdleTimer = new(_ => UnloadIfIdle(), null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
    private static readonly Regex Ansi = new(@"\x1B\[[0-9;?]*[A-Za-z]", RegexOptions.Compiled);
    private static readonly Regex Percent = new(@"(\d{1,3}(?:[.,]\d+)?)\s?%", RegexOptions.Compiled);

    public static event Action? Changed;

    private static volatile bool _busy;
    private static volatile bool _running;
    private static bool _startedByHub; // nur dann beendet der HUB den Server (nie eine fremde Instanz)
    private static string _baseUrl = "";
    private static string _rootUrl = "";
    private static string? _modelId;
    private static string _runningModel = "";
    private static int _runningCtx;
    private static DateTime _lastUse = DateTime.UtcNow;

    // Einrichtung / Start (für die Oberfläche)
    private static volatile bool _starting;
    private static string _phase = "";
    private static int? _percent;
    private static string _error = "";
    private static DateTime _lastReport = DateTime.MinValue;
    private static CancellationTokenSource? _setupCancel;
    private static Task? _setupTask;

    public static bool Busy => _busy;
    public static bool Running => _running;
    public static bool Starting => _starting;
    /// <summary>Die erste Einrichtung (von Hand ausgelöst) läuft – anders als ein normaler Start, auf den Anfragen warten.</summary>
    public static bool SettingUp => _setupTask is { IsCompleted: false };
    public static string Phase => _phase;

    /* ------------------------------------------------------------ einstellungen */

    private static JsonObject Cfg(JsonObject? settings = null) => (settings ?? LocalAi.Settings())["strata"] as JsonObject ?? new JsonObject();

    private static void UpdateCfg(Action<JsonObject> change)
    {
        var settings = LocalAi.Settings();
        if (settings["strata"] is not JsonObject cfg)
        {
            cfg = new JsonObject();
            settings["strata"] = cfg;
        }
        change(cfg);
        LocalAi.SaveSettings(settings);
    }

    public static Variant Selected(JsonObject? settings = null) =>
        Variants.FirstOrDefault(v => v.Id == Cfg(settings).Str("model")) ?? Variants[0];

    public static int ContextSetting(JsonObject? settings = null)
    {
        var ctx = Cfg(settings).Int(0, "ctx");
        return ContextChoices.Contains(ctx) ? ctx : 0;
    }

    private static int PortSetting() => Cfg().Int(DefaultPort, "port") is > 0 and < 65536 and var p ? p : DefaultPort;

    public static bool IsReady(Variant v, JsonObject? settings = null) =>
        (Cfg(settings)["ready"] as JsonArray)?.Any(r => r.Str() == $"{Family}/{v.Id}") == true;

    public static string NotSetUpMessage(Variant v) =>
        $"Strata ist für Qwen3.8 {v.Label} noch nicht eingerichtet – unter Einstellungen → KI einmal „Strata einrichten“ (lädt einmalig ca. 70 GB).";

    /* --------------------------------------------------------------------- CLI */

    private static readonly object CliGate = new();
    private static string? _cli;
    private static DateTime _cliAt = DateTime.MinValue;

    /// <summary>Pfad zur strata-CLI oder null. Wirft nie. Ergebnis 30 s im Zwischenspeicher.</summary>
    public static string? FindCli(bool refresh)
    {
        lock (CliGate)
        {
            if (!refresh && DateTime.UtcNow - _cliAt < TimeSpan.FromSeconds(30)) return _cli;
            _cli = SearchCli();
            _cliAt = DateTime.UtcNow;
            return _cli;
        }
    }

    private static readonly string[] CliNames = ["strata.exe", "strata.cmd", "strata.bat", "strata.ps1"];

    private static string? SearchCli()
    {
        try
        {
            if (Cfg().Str("exe") is { Length: > 0 } own && File.Exists(own)) return own;

            var folders = FreshPath().Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
            var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            folders.AddRange([
                Path.Combine(local, "Strata", "bin"), Path.Combine(local, "Strata"),
                Path.Combine(local, "Programs", "Strata"), Path.Combine(local, "Programs", "Strata", "bin"),
                Path.Combine(home, ".strata", "bin")
            ]);
            if (Environment.GetEnvironmentVariable("STRATA_HOME") is { Length: > 0 } strataHome) folders.Add(Path.Combine(strataHome, "bin"));
            folders.Add(Path.Combine(home, ".local", "bin"));

            foreach (var folder in folders)
            {
                foreach (var name in CliNames)
                {
                    try
                    {
                        var path = Path.Combine(folder.Trim('"'), name);
                        if (File.Exists(path)) return path;
                    }
                    catch (ArgumentException)
                    {
                        // Ungültiger PATH-Eintrag.
                    }
                }
            }
        }
        catch (Exception err)
        {
            Log.Line($"strata: Suche FEHLER: {err.Message}");
        }
        return null;
    }

    /// <summary>PATH frisch aus Prozess, Benutzer und Computer – Strata wurde vielleicht erst nach dem HUB-Start installiert.</summary>
    private static string FreshPath()
    {
        var parts = new[]
        {
            Environment.GetEnvironmentVariable("PATH"),
            Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.User),
            Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.Machine)
        };
        return string.Join(';', parts.Where(p => !string.IsNullOrEmpty(p))
            .SelectMany(p => p!.Split(';', StringSplitOptions.RemoveEmptyEntries)).Distinct(StringComparer.OrdinalIgnoreCase));
    }

    public static bool IsValidCliName(string path) =>
        CliNames.Contains(Path.GetFileName(path), StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Startet die CLI und liefert Exit-Code und Ausgabe. Wartet nicht auf das Ende der Ausgabe:
    /// der Hintergrund-Server erbt eventuell die Pipes, dann käme nie ein EOF. Stattdessen wird
    /// alle 250 ms geprüft, ob die CLI selbst beendet ist, und danach höchstens 1 s nachgelesen.
    /// </summary>
    public static async Task<(int Exit, string Output)> RunCli(string[] args, Action<string>? onLine, CancellationToken ct, TimeSpan? timeout,
        Action<Process>? started = null, Func<bool>? detached = null)
    {
        var cli = FindCli(false) ?? throw new Exception("Strata nicht gefunden");
        var info = new ProcessStartInfo
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        switch (Path.GetExtension(cli).ToLowerInvariant())
        {
            case ".cmd":
            case ".bat":
                // Mit /s bleibt der Pfad in Anführungszeichen unberührt – auch bei ( ) & ^ im Pfad.
                // Die Argumente sind feste Tokens ohne Leerzeichen.
                info.FileName = "cmd.exe";
                info.Arguments = $"/d /s /c \"\"{cli}\" {string.Join(' ', args)}\"";
                break;
            case ".ps1":
                info.FileName = "powershell.exe";
                foreach (var a in new[] { "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", cli }) info.ArgumentList.Add(a);
                foreach (var a in args) info.ArgumentList.Add(a);
                break;
            default:
                info.FileName = cli;
                foreach (var a in args) info.ArgumentList.Add(a);
                break;
        }
        info.Environment["PYTHONUNBUFFERED"] = "1";
        info.Environment["PYTHONIOENCODING"] = "utf-8";
        info.Environment["NO_COLOR"] = "1";
        info.Environment["PATH"] = FreshPath();

        Log.Line($"strata: {Path.GetFileName(cli)} {string.Join(' ', args)}");
        var lines = new List<string>();
        var returned = false; // nach der Rückkehr (Hintergrund-Server hält die Pipes offen) nur noch ins Log
        var late = 0; // Zeilen im Log nach der Rückkehr – gekappt, damit Server-Logs das HUB-Log nicht aufblähen
        void Take(string raw)
        {
            var line = Ansi.Replace(raw, "").Trim();
            if (line.Length == 0) return;
            if (returned || detached?.Invoke() == true)
            {
                var n = Interlocked.Increment(ref late);
                if (n <= 200) Log.Line($"strata: {line}");
                else if (n == 201) Log.Line("strata: weitere Zeilen des Servers werden nicht protokolliert");
                return;
            }
            lock (lines)
            {
                lines.Add(line);
                if (lines.Count > 400) lines.RemoveAt(0);
            }
            try
            {
                onLine?.Invoke(line);
            }
            catch (Exception err)
            {
                Log.Line($"strata: Ausgabe FEHLER: {err.Message}");
            }
        }

        // Zeichenweise, getrennt an \r und \n – Fortschrittsanzeigen schreiben mit \r.
        async Task Pump(StreamReader reader)
        {
            var buffer = new char[512];
            var line = new StringBuilder();
            try
            {
                while (true)
                {
                    var n = await reader.ReadAsync(buffer.AsMemory()).ConfigureAwait(false);
                    if (n == 0) break;
                    for (var i = 0; i < n; i++)
                    {
                        if (buffer[i] is '\r' or '\n')
                        {
                            Take(line.ToString());
                            line.Clear();
                        }
                        else line.Append(buffer[i]);
                    }
                }
            }
            catch (Exception)
            {
                // Strom geschlossen.
            }
            Take(line.ToString());
        }

        var process = Process.Start(info) ?? throw new Exception("Strata konnte nicht gestartet werden.");
        // Eigenes Job-Objekt mit BREAKAWAY_OK: CLI, Vordergrund-Server und Download enden mit dem HUB (auch bei
        // einem Absturz); ein Daemon, der sich löst, läuft weiter und wird über „launch --stop“ beendet.
        try
        {
            ChildProcesses.KillWithHub.AddBreakawayAllowed(process);
        }
        catch (Exception)
        {
            // Best effort.
        }
        started?.Invoke(process);
        var pumps = Task.WhenAll(Pump(process.StandardOutput), Pump(process.StandardError));
        var clock = Stopwatch.StartNew();
        try
        {
            while (!process.HasExited)
            {
                if (ct.IsCancellationRequested)
                {
                    Kill(process);
                    throw new OperationCanceledException(ct);
                }
                if (timeout is { } limit && clock.Elapsed > limit)
                {
                    Kill(process);
                    throw new TimeoutException("Zeitlimit bei Strata");
                }
                await Task.Delay(250).ConfigureAwait(false);
            }
            await Task.WhenAny(pumps, Task.Delay(1000)).ConfigureAwait(false);
            int exit;
            try
            {
                exit = process.ExitCode;
            }
            catch (InvalidOperationException)
            {
                exit = -1;
            }
            string output;
            lock (lines) output = string.Join('\n', lines);
            return (exit, output);
        }
        finally
        {
            returned = true;
            // Erst bei EOF aufräumen: erbt der Hintergrund-Server die Pipes, würde ein sofortiges Dispose
            // sie schliessen, und der Server stürzte beim Schreiben ab.
            _ = pumps.ContinueWith(_ =>
            {
                try
                {
                    process.Dispose();
                }
                catch (Exception)
                {
                    // Egal.
                }
            });
        }
    }

    private static void Kill(Process process)
    {
        try
        {
            if (!process.HasExited) process.Kill(true);
        }
        catch (InvalidOperationException)
        {
            // Schon beendet und freigegeben.
        }
        catch (Exception err)
        {
            Log.Line($"strata: beenden FEHLER: {err.Message}");
        }
    }

    /* ----------------------------------------------------------- Ausgabe lesen */

    private static readonly string[] UrlKeys = ["base_url", "url", "address", "endpoint", "api_base"];
    private static readonly Regex UrlPattern = new(@"https?://(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(:\d+)?(/v1)?", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>Adresse des Servers aus der CLI-Ausgabe (JSON oder Text); sonst 127.0.0.1:port. Basis endet auf /v1, Wurzel nicht.</summary>
    internal static (string Base, string Root) ParseAddress(string output, int port) => Normalize(FindAddress(output), port);

    /// <summary>Die Adresse aus der Ausgabe oder null – auch für einzelne Zeilen, solange die CLI noch läuft.</summary>
    internal static string? FindAddress(string output)
    {
        string? url = null;
        var candidates = output.Split('\n').Append(output);
        foreach (var candidate in candidates)
        {
            var text = Ansi.Replace(candidate, "").Trim();
            if (!text.StartsWith('{') && !text.StartsWith('[')) continue;
            try
            {
                url ??= FindUrl(JsonNode.Parse(text));
            }
            catch (System.Text.Json.JsonException)
            {
                // Keine JSON-Zeile.
            }
            if (url is not null) break;
        }
        if (url is null && UrlPattern.Match(Ansi.Replace(output, "")) is { Success: true } m) url = m.Value;
        return url;
    }

    private static string? FindUrl(JsonNode? node)
    {
        if (node is JsonObject obj)
        {
            foreach (var key in UrlKeys)
            {
                if (obj[key] is JsonValue v && v.TryGetValue<string>(out var s) && Loopback(s) is not null) return s;
            }
            if (obj["host"] is JsonValue h && h.TryGetValue<string>(out var host) && obj["port"] is JsonValue p)
            {
                var port = p.TryGetValue<int>(out var pi) ? pi : p.TryGetValue<string>(out var ps) && int.TryParse(ps, out var pn) ? pn : 0;
                if (port > 0 && Loopback($"http://{host}:{port}") is not null) return $"http://{host}:{port}";
            }
            foreach (var child in obj)
            {
                if (FindUrl(child.Value) is { } found) return found;
            }
        }
        else if (node is JsonArray array)
        {
            foreach (var child in array)
            {
                if (FindUrl(child) is { } found) return found;
            }
        }
        return null;
    }

    /// <summary>Uri, wenn die Adresse auf diesen PC zeigt – andere Adressen aus der Ausgabe ignorieren wir.</summary>
    private static Uri? Loopback(string text)
    {
        var withScheme = text.Contains("://", StringComparison.Ordinal) ? text : "http://" + text;
        if (!Uri.TryCreate(withScheme, UriKind.Absolute, out var uri)) return null;
        return uri.Host is "127.0.0.1" or "localhost" or "[::1]" or "::1" or "0.0.0.0" or "[::]" ? uri : null;
    }

    private static (string Base, string Root) Normalize(string? url, int port)
    {
        var uri = url is null ? null : Loopback(url);
        var host = uri is null || uri.Host is "0.0.0.0" or "[::]" or "::" ? "127.0.0.1" : uri.Host;
        var number = uri is not null && !uri.IsDefaultPort ? uri.Port : port;
        var root = $"http://{host}:{number}";
        return ($"{root}/v1", root);
    }

    /// <summary>Fehlertext aus JSON-Zeilen („error“ / „message“) oder die aufschlussreichste Zeile der Ausgabe.</summary>
    internal static string LastError(string output)
    {
        var lines = output.Split('\n', StringSplitOptions.RemoveEmptyEntries).ToList();
        foreach (var line in lines.TakeLast(40)) Log.Line($"strata: {line}");
        foreach (var line in Enumerable.Reverse(lines))
        {
            if (!line.StartsWith('{')) continue;
            try
            {
                var node = JsonNode.Parse(line);
                var error = node?["error"] is JsonValue ev && ev.TryGetValue<string>(out var es) ? es : node.Str("error", "message");
                if (error.Length > 0) return error;
                if (node.Str("level").Equals("error", StringComparison.OrdinalIgnoreCase) && node.Str("message") is { Length: > 0 } msg) return msg;
            }
            catch (System.Text.Json.JsonException)
            {
                // Keine JSON-Zeile.
            }
        }
        return lines.LastOrDefault(l => l.Contains("error", StringComparison.OrdinalIgnoreCase) || l.Contains("failed", StringComparison.OrdinalIgnoreCase))
               ?? lines.LastOrDefault() ?? "";
    }

    /// <summary>Fortschritt aus einer Zeile der CLI: Text (höchstens 160 Zeichen) und Prozent. Meldet die Änderung höchstens alle 500 ms.</summary>
    private static void NoteProgress(string line)
    {
        var label = line;
        if (line.StartsWith('{'))
        {
            try
            {
                var node = JsonNode.Parse(line);
                foreach (var key in new[] { "message", "status", "stage", "progress" })
                {
                    if (node?[key] is JsonValue v && v.ToString() is { Length: > 0 } s)
                    {
                        label = s;
                        break;
                    }
                }
            }
            catch (System.Text.Json.JsonException)
            {
                // Als Text nehmen.
            }
        }
        if (label.Length > 160) label = label[..160];
        _phase = label;
        if (Percent.Match(line) is { Success: true } m
            && double.TryParse(m.Groups[1].Value.Replace(',', '.'), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var pct))
            _percent = (int)Math.Clamp(pct, 0, 100);
        if ((DateTime.UtcNow - _lastReport).TotalMilliseconds < 500) return;
        _lastReport = DateTime.UtcNow;
        Changed?.Invoke();
    }

    /* ---------------------------------------------------------------- Bereitschaft */

    private sealed class AuthRequired : Exception
    {
        public AuthRequired() : base("Strata verlangt einen API-Schlüssel – Strata läuft schon mit anderen Einstellungen. Im Terminal `strata launch --stop`, dann nochmals.") { }
    }

    private static async Task<HttpStatusCode?> Get(string url, CancellationToken ct, Action<string>? body = null)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            using var response = await Http.GetAsync(url, limit.Token).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) body?.Invoke(await response.Content.ReadAsStringAsync(limit.Token).ConfigureAwait(false));
            return response.StatusCode;
        }
        catch (Exception err) when (err is HttpRequestException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            return null;
        }
    }

    /// <summary>Ein Versuch, ob der Server antwortet: /models, /health, /metrics, zuletzt eine Mini-Anfrage. Das erste 2xx heisst bereit.</summary>
    private static async Task<bool> Probe(string baseUrl, string rootUrl, CancellationToken ct)
    {
        var statuses = new List<HttpStatusCode?>();
        var ready = false;
        statuses.Add(await Get($"{baseUrl}/models", ct, text =>
        {
            ready = true;
            try
            {
                _modelId = JsonNode.Parse(text)?["data"]?[0]?["id"]?.GetValue<string>() ?? _modelId;
            }
            catch (Exception)
            {
                // Modellname ist nur ein Zusatz.
            }
        }).ConfigureAwait(false));
        if (ready) return true;
        foreach (var path in new[] { "/health", "/metrics" })
        {
            var status = await Get(rootUrl + path, ct).ConfigureAwait(false);
            statuses.Add(status);
            if (status is { } s && (int)s is >= 200 and < 300) return true;
        }
        try
        {
            var body = new JsonObject
            {
                ["messages"] = new JsonArray { new JsonObject { ["role"] = "user", ["content"] = "Hi" } },
                ["max_tokens"] = 1,
                ["stream"] = false
            };
            if (_modelId is not null) body["model"] = _modelId;
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromSeconds(5));
            using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
            using var response = await Http.PostAsync($"{baseUrl}/chat/completions", content, limit.Token).ConfigureAwait(false);
            statuses.Add(response.StatusCode);
            if (response.IsSuccessStatusCode) return true;
        }
        catch (Exception err) when (err is HttpRequestException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            // Noch nicht bereit.
        }
        if (statuses.Any(s => s is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)) throw new AuthRequired();
        return false;
    }

    private static async Task WaitReady(string baseUrl, string rootUrl, TimeSpan limit, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        while (!await Probe(baseUrl, rootUrl, ct).ConfigureAwait(false))
        {
            if (clock.Elapsed > limit) throw new TimeoutException("Der Strata-Server antwortet nicht.");
            await Task.Delay(1000, ct).ConfigureAwait(false);
        }
    }

    /* ------------------------------------------------------------ Start / Stopp */

    private static bool PortFree(int port)
    {
        try
        {
            var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, port);
            listener.Start();
            listener.Stop();
            return true;
        }
        catch (System.Net.Sockets.SocketException)
        {
            return false;
        }
    }

    /// <summary>Startet den Server (Gate muss gehalten werden). setup: erste Einrichtung, ohne Gesamtlimit.</summary>
    private static async Task Start(Variant v, int ctx, bool setup, CancellationToken ct)
    {
        if (_running && _runningModel == v.Id && _runningCtx == ctx) return;
        if (_running) StopLocked(_runningModel == v.Id ? "anderer Kontext" : "andere Grösse");
        if (LlamaServer.LoadedModel is not null) LlamaServer.Stop("Engine gewechselt");
        if (FindCli(false) is null) throw new Exception("Strata ist nicht installiert – unter Einstellungen → KI steht, wie.");

        // Port: fest, damit der HUB einen Server nach einem Neustart wiederfindet. Belegt und kein Strata dort: freien nehmen.
        var port = PortSetting();
        var alreadyUp = false; // dort antwortet schon ein Server (alter Stand): dann nicht vorzeitig für bereit halten
        if (!PortFree(port))
        {
            alreadyUp = await Probe($"http://127.0.0.1:{port}/v1", $"http://127.0.0.1:{port}", ct).ConfigureAwait(false);
            if (!alreadyUp)
            {
                port = ChildProcesses.FreePort();
                UpdateCfg(c => c["port"] = port);
                Log.Line($"strata: Port belegt, neu {port}");
            }
        }

        var args = new List<string>
        {
            "launch", "--family", Family, "--model", v.Id, "--yes", "--no-tui", "--output", "json",
            "--access", "local", "--port", port.ToString(), "--no-api-key", "--parallel", "1"
        };
        if (ctx > 0) args.AddRange(["--context", ctx.ToString()]);

        _error = "";
        _percent = null;
        _phase = setup ? "Wird eingerichtet …" : "Startet …";
        _starting = true;
        Changed?.Invoke();
        var clock = Stopwatch.StartNew();
        TimeSpan? total = setup ? null : StartLimit;
        CancellationTokenSource? killCli = null;
        Task<(int Exit, string Output)>? cli = null;
        try
        {
            _modelId = null;
            // Das Zeitlimit prüft Start selbst (nicht RunCli): bleibt die CLI im Vordergrund, wird sie nicht beendet.
            killCli = CancellationTokenSource.CreateLinkedTokenSource(ct);
            string? seen = null; // Adresse, die die CLI in einer Zeile nennt
            var detached = false; // nach frühem Erfolg geht die Ausgabe der CLI nur noch ins Log
            cli = RunCli([.. args], line =>
            {
                NoteProgress(line);
                seen ??= FindAddress(line);
            }, killCli.Token, null, p => _cliProcess = p, () => detached);

            string baseUrl, rootUrl;
            var early = false;
            while (!cli.IsCompleted)
            {
                ct.ThrowIfCancellationRequested();
                await Task.WhenAny(cli, Task.Delay(TimeSpan.FromSeconds(5), ct)).ConfigureAwait(false);
                if (cli.IsCompleted) break;
                if (total is { } limit && clock.Elapsed > limit)
                {
                    killCli.Cancel();
                    try
                    {
                        await cli.ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        // Wie gewünscht beendet.
                    }
                    throw new TimeoutException("Zeitlimit beim Start von Strata");
                }
                // Bleibt die CLI im Vordergrund, solange der Server läuft: antwortet er schon, ist der Start geglückt.
                // Lief dort schon ein alter Server, erst proben, wenn die CLI ihre Adresse nennt (oder nach 30 s).
                if (alreadyUp && seen is null && clock.Elapsed < TimeSpan.FromSeconds(30)) continue;
                (baseUrl, rootUrl) = Normalize(seen, port);
                if (alreadyUp) _modelId = null;
                if (await Probe(baseUrl, rootUrl, ct).ConfigureAwait(false))
                {
                    // Antwortet nur der alte Server von vorher (keine Adresse von der CLI, Modell passt nicht), weiter warten.
                    if (alreadyUp && seen is null && !MatchesVariant(_modelId, v, true)) continue;
                    early = true;
                    break;
                }
            }

            ct.ThrowIfCancellationRequested(); // abgebrochen: dann hat killCli die CLI beendet, ihr Exit-Code zählt nicht
            if (early)
            {
                // Die CLI läuft weiter, ihre Ausgabe geht nur noch ins Log.
                detached = true;
                (baseUrl, rootUrl) = Normalize(seen, port);
                Log.Line("strata: Server antwortet, CLI läuft im Vordergrund weiter");
            }
            else
            {
                var (exit, output) = await cli.ConfigureAwait(false);
                _cliProcess = null; // beendet (und freigegeben)
                if (exit != 0) throw new Exception($"Strata konnte nicht starten (Code {exit}). {LastError(output)}".Trim());
                (baseUrl, rootUrl) = ParseAddress(output, port);
                _phase = "Warte auf den Server …";
                _percent = null;
                Changed?.Invoke();
                var wait = total is { } t ? TimeSpan.FromTicks(Math.Max(TimeSpan.FromSeconds(30).Ticks, (t - clock.Elapsed).Ticks)) : ReadyLimit;
                await WaitReady(baseUrl, rootUrl, wait, ct).ConfigureAwait(false);
            }

            _baseUrl = baseUrl;
            _rootUrl = rootUrl;
            _runningModel = v.Id;
            _runningCtx = ctx;
            _startedByHub = true;
            _running = true;
            _lastUse = DateTime.UtcNow;
            var finalPort = new Uri(rootUrl).Port;
            UpdateCfg(c =>
            {
                c["port"] = finalPort;
                var ready = c["ready"] as JsonArray;
                if (ready is null)
                {
                    ready = new JsonArray();
                    c["ready"] = ready;
                }
                if (!ready.Any(r => r.Str() == $"{Family}/{v.Id}")) ready.Add($"{Family}/{v.Id}");
            });
            Log.Line($"strata: bereit nach {clock.Elapsed.TotalSeconds:0} s ({baseUrl}, Modell {_modelId ?? "?"})");
        }
        catch (TimeoutException)
        {
            await StopCliQuiet().ConfigureAwait(false);
            throw new Exception("Strata braucht zu lange zum Starten – unter Einstellungen → KI von Hand starten.");
        }
        catch (OperationCanceledException)
        {
            await StopCliQuiet().ConfigureAwait(false);
            throw;
        }
        catch (Exception) when (cli is { IsCompleted: false })
        {
            // Unerwarteter Fehler (z. B. API-Schlüssel verlangt), während die CLI noch läuft: nicht unsichtbar weiterladen lassen.
            try
            {
                killCli?.Cancel();
            }
            catch (ObjectDisposedException)
            {
                // Schon fertig.
            }
            await StopCliQuiet().ConfigureAwait(false);
            throw;
        }
        finally
        {
            killCli?.Dispose();
            _starting = false;
            Changed?.Invoke();
        }
    }

    // Die laufende „launch“-CLI (Einrichtung oder Vordergrund-Server) – wird beim Stoppen mit beendet.
    private static volatile Process? _cliProcess;

    private static void KillCli()
    {
        var process = _cliProcess;
        _cliProcess = null;
        if (process is not null) Kill(process);
    }

    /// <summary>
    /// Gehört die Modell-ID vom Server zu dieser Grösse? strict: die ID muss die Grössen-ID enthalten.
    /// Sonst gilt auch eine ID ohne bekanntes Kürzel („default“) als passend, nur eine andere Grösse nicht.
    /// </summary>
    private static bool MatchesVariant(string? id, Variant v, bool strict)
    {
        if (id is null) return !strict;
        if (id.Contains(v.Id, StringComparison.OrdinalIgnoreCase)) return true;
        return !strict && !Variants.Any(o => o.Id != v.Id && id.Contains(o.Id, StringComparison.OrdinalIgnoreCase));
    }

    private static async Task StopCliQuiet()
    {
        try
        {
            await RunCli(["launch", "--stop"], null, CancellationToken.None, TimeSpan.FromSeconds(20)).ConfigureAwait(false);
        }
        catch (Exception err)
        {
            Log.Line($"strata: stoppen FEHLER: {err.Message}");
        }
        KillCli();
    }

    private static async Task EnsureRunning(Variant v, int ctx, CancellationToken ct)
    {
        if (_running && _runningModel == v.Id && _runningCtx == ctx) return;
        if (!IsReady(v)) throw new Exception(NotSetUpMessage(v));
        await Start(v, ctx, false, ct).ConfigureAwait(false);
    }

    /// <summary>Erste Einrichtung bzw. Start von Hand, im Hintergrund. Fortschritt über <see cref="Changed"/>.</summary>
    public static void BeginSetup()
    {
        if (_setupTask is { IsCompleted: false } || _starting) throw new Exception("Strata richtet sich schon ein.");
        if (FindCli(true) is null) throw new Exception("Strata nicht gefunden");
        var settings = LocalAi.Settings();
        var v = Selected(settings);
        var ctx = ContextSetting(settings);
        var cancel = new CancellationTokenSource();
        _setupCancel = cancel;
        _error = "";
        _starting = true;
        _phase = "Vorbereiten …";
        _percent = null;
        Changed?.Invoke();
        _setupTask = Task.Run(async () =>
        {
            var locked = false;
            try
            {
                await Gate.WaitAsync(cancel.Token).ConfigureAwait(false);
                locked = true;
                await Start(v, ctx, true, cancel.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancel.IsCancellationRequested)
            {
                Log.Line("strata: Einrichtung abgebrochen");
            }
            catch (Exception err)
            {
                Log.Line($"strata: Einrichtung FEHLER: {err.Message}");
                _error = err.Message;
            }
            finally
            {
                if (locked) Gate.Release();
                _starting = false;
                _setupCancel = null;
                cancel.Dispose();
                Changed?.Invoke();
            }
        });
    }

    /// <summary>Einrichtung abbrechen: die CLI wird beendet, danach <c>launch --stop</c> (in <see cref="Start"/>).</summary>
    public static void Cancel()
    {
        try
        {
            _setupCancel?.Cancel();
        }
        catch (ObjectDisposedException)
        {
            // Gerade fertig geworden.
        }
    }

    private static void UnloadIfIdle()
    {
        if (IdleTimeout is not { } idle || !_running || _busy || _starting || DateTime.UtcNow - _lastUse < idle) return;
        if (!Gate.Wait(0)) return;
        try
        {
            if (_running && DateTime.UtcNow - _lastUse >= idle) StopLocked($"{idle.TotalMinutes:0} Min. nicht benutzt");
        }
        finally
        {
            Gate.Release();
        }
    }

    /// <summary>Server beenden (<c>launch --stop</c>). Nur wenn der HUB ihn gestartet oder übernommen hat, ausser force.</summary>
    public static void Stop(string reason, bool force = false)
    {
        var locked = Gate.Wait(TimeSpan.FromSeconds(2));
        try
        {
            if (_running || force) StopLocked(reason, force);
        }
        finally
        {
            if (locked) Gate.Release();
        }
    }

    private static void StopLocked(string reason, bool force = false)
    {
        // Eine fremde Instanz (vom Nutzer im Terminal gestartet) fassen wir nicht an.
        if (!_startedByHub && !force) return;
        try
        {
            if (FindCli(false) is not null)
                Task.Run(() => RunCli(["launch", "--stop"], null, CancellationToken.None, TimeSpan.FromSeconds(20))).GetAwaiter().GetResult();
        }
        catch (Exception err)
        {
            Log.Line($"strata: stoppen FEHLER: {err.Message}");
        }
        KillCli();
        _running = false;
        _startedByHub = false;
        _runningModel = "";
        Log.Line($"strata: gestoppt ({reason})");
        try
        {
            if (!string.IsNullOrEmpty(_baseUrl) && Task.Run(() => Get($"{_baseUrl}/models", CancellationToken.None)).GetAwaiter().GetResult() is { } s && (int)s is >= 200 and < 300)
                Log.Line("strata: Warnung – der Server antwortet nach dem Stopp noch");
        }
        catch (Exception)
        {
            // Nur eine Kontrolle.
        }
        Changed?.Invoke();
    }

    /// <summary>Beim Beenden des HUB: laufende Einrichtung abbrechen, den eigenen Server stoppen.</summary>
    public static void Shutdown()
    {
        Cancel();
        // Läuft eine Einrichtung, abwarten: Abbruch, Kill der CLI und "launch --stop" geschehen auf anderen Threads
        // und kämen sonst nicht mehr dran, weil der Prozess endet.
        if (_setupTask is { IsCompleted: false } setup)
        {
            KillCli();
            try
            {
                setup.Wait(TimeSpan.FromSeconds(25));
            }
            catch (Exception)
            {
                // Fehler sind schon geloggt.
            }
        }
        if (_running && _startedByHub) Task.Run(() => Stop("HUB beendet")).Wait(TimeSpan.FromSeconds(25));
        KillCli();
    }

    /// <summary>
    /// Fragt die CLI nach dem Stand (<c>launch --status</c>). Antwortet der Server, gilt er als übernommen –
    /// so findet der HUB einen Server nach einem Neustart wieder.
    /// </summary>
    private static async Task<bool> Status()
    {
        if (FindCli(false) is null) return false;
        var (_, output) = await RunCli(["launch", "--status", "--output", "json"], null, CancellationToken.None, TimeSpan.FromSeconds(30)).ConfigureAwait(false);
        var (baseUrl, rootUrl) = ParseAddress(output, PortSetting());
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        bool ok;
        _modelId = null;
        try
        {
            ok = await Probe(baseUrl, rootUrl, limit.Token).ConfigureAwait(false);
        }
        catch (Exception)
        {
            ok = false;
        }
        if (!ok) return false;
        var settings = LocalAi.Settings();
        _baseUrl = baseUrl;
        _rootUrl = rootUrl;
        // Läuft dort eine andere Grösse (im Terminal gestartet), soll die nächste Anfrage neu starten.
        var wanted = Selected(settings).Id;
        _runningModel = MatchesVariant(_modelId, Selected(settings), false) ? wanted : "";
        _runningCtx = ContextSetting(settings);
        _startedByHub = true;
        _running = true;
        _lastUse = DateTime.UtcNow;
        Log.Line($"strata: Server übernommen ({baseUrl})");
        Changed?.Invoke();
        return true;
    }

    /// <summary>
    /// <see cref="Status"/> für „Verbindung testen“: null, wenn gerade etwas startet oder läuft (dann nicht dazwischenfunken).
    /// </summary>
    public static async Task<bool?> TryStatus()
    {
        if (_starting || !Gate.Wait(0)) return null;
        try
        {
            return await Status().ConfigureAwait(false);
        }
        finally
        {
            Gate.Release();
        }
    }

    /// <summary>Beim Start des HUB im Strata-Modus: läuft noch ein Server vom letzten Mal, wieder übernehmen.</summary>
    public static async Task Reattach()
    {
        try
        {
            if (LocalAi.Settings().Str("engine") != "strata" || FindCli(true) is null || !Gate.Wait(0)) return;
            try
            {
                if (!_running) await Status().ConfigureAwait(false);
            }
            finally
            {
                Gate.Release();
            }
        }
        catch (Exception err)
        {
            Log.Line($"strata: übernehmen FEHLER: {err.Message}");
        }
    }

    /// <summary>Mini-Anfrage für „Verbindung testen“ (Server muss laufen). Liefert Dauer und Tempo.</summary>
    public static async Task<(double Seconds, double Tps)> Ping()
    {
        var clock = Stopwatch.StartNew();
        var body = new JsonObject
        {
            ["messages"] = new JsonArray { new JsonObject { ["role"] = "user", ["content"] = "Reply with OK." } },
            ["max_tokens"] = 8,
            ["stream"] = false
        };
        if (_modelId is not null) body["model"] = _modelId;
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        using var response = await Http.PostAsync($"{_baseUrl}/chat/completions", content, limit.Token);
        var json = JsonNode.Parse(await response.Content.ReadAsStringAsync(limit.Token));
        if (!response.IsSuccessStatusCode) throw new Exception($"Strata-Fehler: {(json.Str("error", "message") is { Length: > 0 } m ? m : response.ReasonPhrase)}");
        var seconds = clock.Elapsed.TotalSeconds;
        var tokens = json.Int(0, "usage", "completion_tokens");
        return (seconds, tokens > 0 && seconds > 0 ? tokens / seconds : 0);
    }

    /* -------------------------------------------------------------------- Chat */

    private static JsonObject Body(JsonArray messages, double temperature, bool stream, bool think, int maxTokens, bool minimal)
    {
        var body = new JsonObject
        {
            ["messages"] = messages.DeepClone(),
            ["temperature"] = temperature,
            ["stream"] = stream
        };
        if (_modelId is not null) body["model"] = _modelId;
        if (minimal) return body;
        if (maxTokens > 0) body["max_tokens"] = maxTokens;
        if (stream) body["stream_options"] = new JsonObject { ["include_usage"] = true };
        body["chat_template_kwargs"] = new JsonObject { ["enable_thinking"] = think };
        return body;
    }

    private static HttpRequestMessage Request(JsonObject body) => new(HttpMethod.Post, $"{_baseUrl}/chat/completions")
    {
        Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json")
    };

    private static Exception Unreachable()
    {
        _running = false;
        _startedByHub = false;
        return new Exception("Strata antwortet nicht – es startet bei der nächsten Anfrage neu.");
    }

    public static async Task<string> Chat(string system, string user, int maxTokens, bool think)
    {
        await Gate.WaitAsync();
        _busy = true;
        Changed?.Invoke();
        try
        {
            var settings = LocalAi.Settings();
            await EnsureRunning(Selected(settings), ContextSetting(settings), CancellationToken.None);
            var messages = new JsonArray
            {
                new JsonObject { ["role"] = "system", ["content"] = system },
                new JsonObject { ["role"] = "user", ["content"] = user }
            };
            var max = Math.Clamp(maxTokens, 256, think ? 8192 : 4096);
            // Eigenes Zeitlimit: der Client hat keines (der Stream darf lange laufen).
            using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(10));
            try
            {
                using var first = Request(Body(messages, 0.3, false, think, max, false));
                var response = await Http.SendAsync(first, limit.Token);
                if (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity)
                {
                    response.Dispose();
                    using var second = Request(Body(messages, 0.3, false, think, max, true));
                    response = await Http.SendAsync(second, limit.Token);
                }
                using (response)
                {
                    var json = JsonNode.Parse(await response.Content.ReadAsStringAsync(limit.Token));
                    if (!response.IsSuccessStatusCode)
                        throw new Exception($"Strata-Fehler: {(json.Str("error", "message") is { Length: > 0 } m ? m : response.ReasonPhrase)}");
                    return json?["choices"]?[0]?["message"]?["content"]?.GetValue<string>() ?? "";
                }
            }
            catch (HttpRequestException)
            {
                // Noch unter dem Gate stoppen, sonst beendet ein spätes "--stop" den Neustart der nächsten Anfrage.
                var error = Unreachable();
                await StopCliQuiet();
                throw error;
            }
            catch (OperationCanceledException) when (limit.IsCancellationRequested)
            {
                throw new Exception("Strata antwortet nicht rechtzeitig.");
            }
        }
        finally
        {
            _lastUse = DateTime.UtcNow;
            _busy = false;
            Gate.Release();
            Changed?.Invoke();
        }
    }

    public static async Task<JsonObject> ChatStream(JsonArray messages, bool think, double temperature, Action<JsonObject> onEvent, CancellationToken ct, JsonArray? tools = null)
    {
        JsonObject WithTools(JsonObject body)
        {
            if (tools is not null) body["tools"] = tools.DeepClone();
            return body;
        }

        await Gate.WaitAsync(ct);
        _busy = true;
        Changed?.Invoke();
        try
        {
            var settings = LocalAi.Settings();
            var v = Selected(settings);
            var ctx = ContextSetting(settings);
            var load = Stopwatch.StartNew();
            double? loadMs = null;
            if (!(_running && _runningModel == v.Id && _runningCtx == ctx))
            {
                onEvent(new JsonObject { ["type"] = "loading" });
                await EnsureRunning(v, ctx, ct);
                loadMs = load.Elapsed.TotalMilliseconds;
            }

            JsonObject stats;
            try
            {
                try
                {
                    using var request = Request(WithTools(Body(messages, temperature, true, think, 0, false)));
                    stats = await ChatReply.Read(Http, request, "Strata-Fehler", onEvent, ct);
                }
                catch (ChatHttpException err) when (err.Status is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity)
                {
                    // Der Server lehnt Zusatzfelder ab (chat_template_kwargs, stream_options): einmal minimal.
                    using var request = Request(WithTools(Body(messages, temperature, true, think, 0, true)));
                    stats = await ChatReply.Read(Http, request, "Strata-Fehler", onEvent, ct);
                }
            }
            catch (HttpRequestException)
            {
                // Noch unter dem Gate stoppen, sonst beendet ein spätes "--stop" den Neustart der nächsten Anfrage.
                var error = Unreachable();
                await StopCliQuiet();
                throw error;
            }
            if (loadMs is { } ms) stats["loadMs"] = ms;
            stats["ctxSize"] = ctx;
            stats["ctxTrain"] = 0;
            return stats;
        }
        finally
        {
            _lastUse = DateTime.UtcNow;
            _busy = false;
            Gate.Release();
            Changed?.Invoke();
        }
    }

    /* ------------------------------------------------------------------- Stand */

    public static JsonObject StateJson(JsonObject settings)
    {
        var cfg = Cfg(settings);
        var selected = Selected(settings);
        var hardware = Hardware.Info();
        var variants = new JsonArray();
        foreach (var v in Variants)
        {
            var (fit, text) = Hardware.StrataFit(v.NeedGB, v.MinRamGiB);
            variants.Add(new JsonObject
            {
                ["id"] = v.Id, ["label"] = v.Label, ["needGB"] = v.NeedGB, ["minRamGiB"] = v.MinRamGiB, ["tps"] = v.Tps,
                ["fit"] = fit, ["fitText"] = text
            });
        }
        double freeDisk = 0;
        try
        {
            freeDisk = Math.Round(new DriveInfo(Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile))!).AvailableFreeSpace / 1e9);
        }
        catch (Exception)
        {
            // Unbekannt.
        }
        var exe = FindCli(false);
        return new JsonObject
        {
            ["found"] = exe is not null,
            ["exe"] = exe ?? "",
            ["customExe"] = cfg.Str("exe"),
            ["running"] = _running,
            ["starting"] = _starting,
            ["phase"] = _phase,
            ["percent"] = _percent,
            ["error"] = _error,
            ["baseUrl"] = _baseUrl,
            ["family"] = Family,
            ["model"] = selected.Id,
            ["label"] = selected.Label,
            ["ctx"] = ContextSetting(settings),
            ["port"] = PortSetting(),
            ["ready"] = new JsonArray((cfg["ready"] as JsonArray ?? new JsonArray()).Select(r => (JsonNode?)JsonValue.Create(r.Str())).ToArray()),
            ["variants"] = variants,
            ["contextChoices"] = new JsonArray(ContextChoices.Select(c => (JsonNode?)JsonValue.Create(c)).ToArray()),
            ["hardware"] = hardware,
            ["freeDiskGB"] = freeDisk,
            ["downloadHint"] = DownloadHint,
            ["releaseUrl"] = ReleaseUrl,
            ["installCommand"] = InstallCommand
        };
    }
}

/// <summary>Strata als <see cref="IAiEngine"/>: Grösse und Kontext aus ai.json „strata“.</summary>
internal sealed class StrataEngine : IAiEngine
{
    public string Id => "strata";
    public bool Busy => StrataServer.Busy;
    public bool Loaded => StrataServer.Running;
    public int LoadedContext => StrataServer.Running ? StrataServer.ContextSetting() : 0;
    public JsonObject? Memory => null;

    public Task<string> Chat(string system, string user, int maxTokens, bool think) =>
        StrataServer.Chat(system, user, maxTokens, think);

    public Task<JsonObject> ChatStream(JsonArray messages, bool think, double temperature, Action<JsonObject> onEvent, CancellationToken ct, JsonArray? tools = null) =>
        StrataServer.ChatStream(messages, think, temperature, onEvent, ct, tools);

    public void Stop(string reason) => StrataServer.Stop(reason);
}
