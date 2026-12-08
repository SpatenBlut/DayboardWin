using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Claude als Modell im KI-Chat und in der Ticket-KI, über die offizielle Claude-CLI.
///
/// Die Anmeldung gehört der CLI: „claude auth login“ läuft in einem eigenen Fenster,
/// HUB sieht weder Passwort noch Sitzung und liest ihre Dateien nie. Sie liegt in einem
/// eigenen Ordner (CLAUDE_CONFIG_DIR), getrennt von einer privaten Anmeldung am selben
/// PC. Alternativ ein API-Schlüssel, der wie die anderen mit DPAPI verschlüsselt in
/// ai.json steht und nur als Umgebungsvariable an die CLI geht. Er hat Vorrang.
///
/// Claude bekommt hier keine Werkzeuge: --tools "" und keine MCP-Server. Es kann also nur
/// Text zurückgeben und nichts auf dem PC lesen oder ändern. Aktionen der Ticket-KI
/// laufen wie sonst durch <see cref="TicketAi.ParseActions"/>.
///
/// Auf der Befehlszeile stehen nur feste Werte: Bei einer claude.cmd läuft sie durch
/// cmd.exe, Ticket-Text hätte dort nichts verloren. Verlauf kommt über stdin, Anweisung
/// und Kontext über eine kurzlebige Datei (sie wäre für die Befehlszeile auch zu lang).
/// </summary>
public static class ClaudeCli
{
    private const string TargetPrefix = "claude/";
    private const string DefaultEffort = "medium";
    private const int MaxInputChars = 9_000_000; // die CLI nimmt über stdin höchstens 10 MB

    // Aliase statt fester Modellnamen: Sie zeigen immer auf die neueste Version.
    private static readonly (string Alias, string Name)[] Models =
        [("opus", "Opus"), ("sonnet", "Sonnet"), ("haiku", "Haiku")];

    private static readonly string[] Efforts = ["low", DefaultEffort, "high", "xhigh", "max"];

    // Geerbte Zugänge dürfen die gewählte Anmeldung nicht übersteuern.
    private static readonly string[] ForeignEnvironment =
    [
        "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
        "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"
    ];

    private static readonly TimeSpan CheckInterval = TimeSpan.FromMinutes(5);

    private static string BaseFolder => Path.Combine(LocalAi.Directory, "claude");
    private static string ConfigFolder => Path.Combine(BaseFolder, "config");
    private static string WorkFolder => Path.Combine(BaseFolder, "work"); // bleibt leer: keine Projektdateien für die CLI
    private static string RunFolder => Path.Combine(BaseFolder, "run");

    private static int _running;
    private static int _checking;
    private static volatile bool _loginRunning;
    private static string? _cli;
    private static DateTime _checkedAt = DateTime.MinValue;
    private static JsonObject? _account;

    public static bool Busy => Volatile.Read(ref _running) > 0;

    /* ----------------------------------------------------------------- stand */

    public static bool IsTarget(string target) => Alias(target) is not null;

    private static string? Alias(string target) =>
        target.StartsWith(TargetPrefix, StringComparison.Ordinal) && Models.Any(m => m.Alias == target[TargetPrefix.Length..])
            ? target[TargetPrefix.Length..]
            : null;

    private static string Label(string alias) => $"Claude · {Models.First(m => m.Alias == alias).Name}";

    /// <summary>Gewähltes Claude-Modell in der Form der Cloud-Modelle – null, wenn target keines ist.</summary>
    public static JsonObject? Target(string target) =>
        Alias(target) is { } alias
            ? new JsonObject { ["id"] = target, ["label"] = Label(alias), ["host"] = "Anthropic", ["ctx"] = 0 }
            : null;

    /// <summary>Stand für die Oberfläche, ohne Schlüssel. Ruft die CLI nie direkt auf: Die Prüfung läuft im Hintergrund.</summary>
    public static JsonObject State(JsonObject settings)
    {
        if (DateTime.UtcNow - _checkedAt > CheckInterval) _ = Refresh();
        var stored = settings.Str("claude", "key");
        var key = stored.Length > 0 ? CloudAi.Unprotect(stored) : "";
        var account = _account;
        var signedIn = account.Bool(false, "loggedIn");
        var ready = _cli is not null && (signedIn || key is { Length: > 0 });
        // Erst nach der ersten Prüfung: sonst stünde beim Start kurz ein falsches Ausrufezeichen da.
        var problem = _checkedAt == DateTime.MinValue || ready ? "" : _cli is null ? L.T("Claude-CLI fehlt") : L.T("Nicht angemeldet");
        return new JsonObject
        {
            ["found"] = _cli is not null,
            ["checked"] = _checkedAt != DateTime.MinValue,
            ["checking"] = Volatile.Read(ref _checking) > 0,
            ["loginRunning"] = _loginRunning,
            ["signedIn"] = signedIn,
            ["email"] = account.Str("email"),
            ["org"] = account.Str("orgName"),
            ["plan"] = account.Str("subscriptionType"),
            ["keyHint"] = key is { Length: > 8 } k ? $"…{k[^4..]}" : key is { Length: > 0 } ? L.T("gesetzt") : "",
            ["keyLost"] = stored.Length > 0 && key is null,
            ["ready"] = ready,
            ["models"] = new JsonArray(Models.Select(m => (JsonNode)new JsonObject { ["id"] = TargetPrefix + m.Alias, ["name"] = Label(m.Alias), ["problem"] = problem }).ToArray())
        };
    }

    /// <summary>CLI suchen und Anmeldung abfragen. „claude auth status“ liefert JSON, auch abgemeldet.</summary>
    public static async Task Refresh()
    {
        if (Interlocked.Exchange(ref _checking, 1) == 1) return;
        try
        {
            _checkedAt = DateTime.UtcNow;
            _cli = await Task.Run(FindCli);
            _account = _cli is null ? null : await ReadAccount(_cli);
        }
        catch (Exception err)
        {
            Log.Line($"claude: Stand nicht lesbar ({err.Message})");
            _account = null;
        }
        finally
        {
            Volatile.Write(ref _checking, 0);
            LocalAi.NotifyChanged();
        }
    }

    private static async Task<JsonObject?> ReadAccount(string cli)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        using var process = Process.Start(Start(cli, null, "auth", "status"))!;
        process.StandardInput.Close();
        var drain = process.StandardError.ReadToEndAsync(timeout.Token);
        try
        {
            var output = await process.StandardOutput.ReadToEndAsync(timeout.Token);
            await process.WaitForExitAsync(timeout.Token);
            await drain;
            return JsonNode.Parse(output) as JsonObject;
        }
        catch (OperationCanceledException)
        {
            Kill(process);
            return null;
        }
        catch (System.Text.Json.JsonException)
        {
            return null;
        }
    }

    private static string? FindCli()
    {
        var folders = new[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.User, EnvironmentVariableTarget.Machine }
            .SelectMany(scope => (Environment.GetEnvironmentVariable("PATH", scope) ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            .Append(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin"))
            .Append(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "npm"))
            .Where(Path.IsPathRooted);
        foreach (var folder in folders)
        {
            foreach (var name in new[] { "claude.exe", "claude.cmd" })
            {
                var path = Path.Combine(folder, name);
                if (File.Exists(path)) return path;
            }
        }
        return null;
    }

    private static string RequireCli() =>
        _cli is { } known && File.Exists(known) ? known
        : (_cli = FindCli()) ?? throw new Exception(L.T("Die Claude-CLI fehlt auf diesem PC. Einstellungen → Verbindungen → Claude zeigt, wie du sie installierst."));

    /* ----------------------------------------------------------- verwalten */

    /// <summary>Offizielle Anmeldung in einem eigenen Fenster; die CLI öffnet dafür den Browser.</summary>
    public static void Login()
    {
        if (_loginRunning) return;
        var start = Start(RequireCli(), null, "auth", "login");
        start.CreateNoWindow = false;
        start.RedirectStandardInput = start.RedirectStandardOutput = start.RedirectStandardError = false;
        start.StandardOutputEncoding = start.StandardErrorEncoding = null;
        start.StandardInputEncoding = null;
        var process = Process.Start(start)!;
        _loginRunning = true;
        LocalAi.NotifyChanged();
        Log.Line("claude: Anmeldung gestartet");
        _ = Task.Run(async () =>
        {
            try
            {
                using (process) await process.WaitForExitAsync();
            }
            finally
            {
                _loginRunning = false;
                await Refresh();
            }
        });
    }

    public static async Task Logout()
    {
        using var process = Process.Start(Start(RequireCli(), null, "auth", "logout"))!;
        process.StandardInput.Close();
        var error = process.StandardError.ReadToEndAsync();
        await process.StandardOutput.ReadToEndAsync();
        await process.WaitForExitAsync();
        await error;
        Log.Line("claude: abgemeldet");
        await Refresh();
    }

    public static void SaveKey(string key)
    {
        key = key.Trim();
        if (key.Length < 20 || key.Any(char.IsWhiteSpace)) throw new Exception(L.T("Das sieht nicht nach einem API-Schlüssel aus – bitte nochmals kopieren."));
        var settings = LocalAi.Settings();
        settings["claude"] = new JsonObject { ["key"] = CloudAi.Protect(key) };
        LocalAi.SaveSettings(settings);
        Log.Line("claude: API-Schlüssel gespeichert");
        LocalAi.NotifyChanged();
    }

    public static void RemoveKey()
    {
        var settings = LocalAi.Settings();
        settings.Remove("claude");
        LocalAi.SaveSettings(settings);
        Log.Line("claude: API-Schlüssel entfernt");
        LocalAi.NotifyChanged();
    }

    /// <summary>Modell der Ticket-KI und aller Ticket-Funktionen: leer = lokal. Andere Cloud-Anbieter sind hier nicht wählbar.</summary>
    public static void SetTicketModel(string target)
    {
        if (target.Length > 0 && !IsTarget(target)) throw new Exception(L.T("Im AI Chat gibt es neben den lokalen Modellen nur Claude."));
        var settings = LocalAi.Settings();
        if (target.Length == 0) settings.Remove("ticketModel");
        else settings["ticketModel"] = target;
        LocalAi.SaveSettings(settings);
        Log.Line($"ticket-ki: Modell {(target.Length == 0 ? "lokal" : target)}");
        LocalAi.NotifyChanged();
    }

    /// <summary>Kleine echte Anfrage: Zeigt, ob Konto oder Schlüssel wirklich antworten dürfen.</summary>
    public static async Task<string> Test()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var messages = new JsonArray
        {
            new JsonObject { ["role"] = "system", ["content"] = "Reply with exactly: OK" },
            new JsonObject { ["role"] = "user", ["content"] = "Test" }
        };
        var clock = Stopwatch.StartNew();
        var result = await Chat($"{TargetPrefix}haiku", messages, "low", _ => { }, timeout.Token);
        if (result.Bool(false, "stopped")) throw new Exception(L.T("Claude hat in 90 Sekunden nicht geantwortet."));
        return L.F("Klappt ✓ – Claude antwortet ({0:0.0} s)", clock.Elapsed.TotalSeconds);
    }

    /* ------------------------------------------------------------------ chat */

    /// <summary>Einzelne Aufgabe ohne Stream (Text verbessern, Zusammenfassung …). Liefert nur den Text. Hohe Denkstufen dürfen länger dauern.</summary>
    public static async Task<string> Complete(string target, string system, string user, string effort = DefaultEffort)
    {
        var minutes = effort is "xhigh" or "max" ? 15 : 5;
        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(minutes));
        var messages = new JsonArray
        {
            new JsonObject { ["role"] = "system", ["content"] = system },
            new JsonObject { ["role"] = "user", ["content"] = user }
        };
        var result = await Chat(target, messages, effort, _ => { }, timeout.Token);
        if (result.Bool(false, "stopped")) throw new Exception(L.F("Claude hat in {0} Minuten nicht geantwortet.", minutes));
        return result.Str("text");
    }

    /// <summary>
    /// Eine Antwort, gestreamt wie bei den anderen Modellen. messages: Rollen system, user,
    /// assistant, die letzte von user. Abbrechen über ct liefert das Erhaltene mit stopped = true.
    /// Schlägt es fehl, gibt es einen Fehler und nie still einen anderen Anbieter.
    /// </summary>
    public static async Task<JsonObject> Chat(string target, JsonArray messages, string effort, Action<JsonObject> onEvent, CancellationToken ct)
    {
        var alias = Alias(target) ?? throw new Exception(L.T("Dieses Claude-Modell gibt es nicht."));
        var cli = RequireCli();
        var stored = LocalAi.Settings().Str("claude", "key");
        var key = stored.Length > 0
            ? CloudAi.Unprotect(stored) ?? throw new Exception(L.T("Der Claude-Schlüssel ist nicht lesbar (anderes Windows-Konto?) – bitte unter Einstellungen → Verbindungen neu eingeben."))
            : null;
        var input = Transcript(messages);
        var images = ChatImages.ForClaude(messages);
        var folders = ChatPaths.FoldersForClaude(messages);
        var system = messages.FirstOrDefault(m => m.Str("role") == "system").Str("content");
        if (folders.Count > 0) system += ChatPaths.ClaudeInstructions;
        if (input.Length + system.Length > MaxInputChars) throw new Exception(L.T("Dieser Chat ist für Claude zu lang – bitte einen neuen beginnen."));

        var first = Interlocked.Increment(ref _running) == 1;
        LocalAi.NotifyChanged();
        var systemFile = "";
        var settingsFile = "";
        try
        {
            Directory.CreateDirectory(RunFolder);
            if (first) ClearRunFolder(); // Reste eines Absturzes: Darin können Ticketdaten stehen.
            systemFile = Path.Combine(RunFolder, $"{Guid.NewGuid():N}.txt");
            await File.WriteAllTextAsync(systemFile, system, new UTF8Encoding(false), ct);
            string[] args =
            [
                "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
                "--system-prompt-file", systemFile,
                "--strict-mcp-config", "--setting-sources", "",
                "--disable-slash-commands", "--no-session-persistence",
                "--model", alias, "--effort", Efforts.Contains(effort) ? effort : DefaultEffort
            ];
            if (folders.Count > 0)
            {
                // Angehängte Dateien und Ordner: nur lesen, nur dort. Die Pfade stehen in einer Datei,
                // nicht auf der Befehlszeile (bei einer claude.cmd liefe sie durch cmd.exe).
                // dontAsk lehnt alles ab, was eine Freigabe bräuchte – Lesen ausserhalb dieser Ordner auch.
                settingsFile = Path.Combine(RunFolder, $"{Guid.NewGuid():N}.json");
                // Lese-Regeln in der Schreibweise der CLI (C: → //c/a/b/**), falls die Ordner allein nicht reichen.
                var rules = folders.Select(f => $"Read(//{char.ToLowerInvariant(f[0])}{f[2..].Replace('\\', '/').TrimEnd('/')}/**)");
                var settings = new JsonObject
                {
                    ["permissions"] = new JsonObject { ["additionalDirectories"] = folders.ToJsonArray(), ["allow"] = rules.ToJsonArray() }
                };
                await File.WriteAllTextAsync(settingsFile, settings.ToJsonString(), new UTF8Encoding(false), ct);
                args = [.. args, "--tools", "Read,Glob,Grep", "--permission-mode", "dontAsk", "--settings", settingsFile];
            }
            else
            {
                args = [.. args, "--tools", ""];
            }
            if (images.Count > 0)
            {
                // Bilder gehen nicht als Text: eine Nachricht im Stream-Format, Text und Bilder als Teile.
                var content = new JsonArray { new JsonObject { ["type"] = "text", ["text"] = input } };
                foreach (var image in images) content.Add(image);
                input = new JsonObject
                {
                    ["type"] = "user",
                    ["message"] = new JsonObject { ["role"] = "user", ["content"] = content }
                }.ToJsonString() + "\n";
                args = [.. args, "--input-format", "stream-json"];
            }
            var start = Start(cli, key, args);
            var stats = await Run(start, input, onEvent, ct);
            if (key is not null) stats["costUsd"] = stats["cost"]?.DeepClone(); // bei einer Anmeldung nur eine Schätzung: nicht anzeigen
            stats.Remove("cost");
            stats["cloud"] = "Anthropic";
            stats["model"] = VersionLabel(stats.Str("resolvedModel")) ?? Label(alias);
            stats.Remove("resolvedModel");
            return stats;
        }
        catch (Exception err) when (err is not OperationCanceledException)
        {
            _ = Refresh(); // vielleicht abgelaufen: Die Einstellungen sollen das gleich zeigen
            throw;
        }
        finally
        {
            if (systemFile.Length > 0) TryDelete(systemFile);
            if (settingsFile.Length > 0) TryDelete(settingsFile);
            Interlocked.Decrement(ref _running);
            LocalAi.NotifyChanged();
        }
    }

    /// <summary>„claude-opus-5-5“ → „Claude · Opus 5.5“: zeigt unter der Antwort, welche Version wirklich geantwortet hat.</summary>
    private static string? VersionLabel(string model)
    {
        var match = System.Text.RegularExpressions.Regex.Match(model, @"^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)");
        if (!match.Success) return null;
        var name = char.ToUpperInvariant(match.Groups[1].Value[0]) + match.Groups[1].Value[1..];
        var version = match.Groups[3].Success ? $"{match.Groups[2].Value}.{match.Groups[3].Value}" : match.Groups[2].Value;
        return $"Claude · {name} {version}";
    }

    private static async Task<JsonObject> Run(ProcessStartInfo start, string input, Action<JsonObject> onEvent, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        var resolvedModel = "";
        var text = new StringBuilder();
        var thinking = new StringBuilder();
        TimeSpan? firstToken = null, thinkStart = null, thinkEnd = null;
        var sawDelta = false;
        JsonNode? result = null;
        var steps = new JsonArray();

        void Add(string piece, bool isThink)
        {
            if (piece.Length == 0) return;
            firstToken ??= clock.Elapsed;
            if (isThink)
            {
                thinkStart ??= clock.Elapsed;
                thinking.Append(piece);
            }
            else
            {
                if (thinkStart is not null) thinkEnd ??= clock.Elapsed;
                text.Append(piece);
            }
            onEvent(new JsonObject { ["type"] = "delta", ["think"] = isThink, ["text"] = piece, ["tokens"] = 0 });
        }

        using var process = Process.Start(start) ?? throw new Exception(L.T("Die Claude-CLI liess sich nicht starten."));
        using var stop = ct.Register(() => Kill(process));
        var errors = process.StandardError.ReadToEndAsync(CancellationToken.None);
        var feed = Task.Run(async () =>
        {
            try
            {
                await process.StandardInput.WriteAsync(input);
                process.StandardInput.Close();
            }
            catch (Exception err) when (err is IOException or ObjectDisposedException or InvalidOperationException)
            {
                // Die CLI ist schon beendet: Ihre Meldung steht in der Ausgabe.
            }
        }, CancellationToken.None);

        while (await process.StandardOutput.ReadLineAsync(CancellationToken.None) is { } line)
        {
            JsonNode? node;
            try
            {
                node = JsonNode.Parse(line);
            }
            catch (System.Text.Json.JsonException)
            {
                continue;
            }
            // Werkzeug-Aufrufe (nur bei angehängten Dateien): als Schritte zeigen, wie bei der Websuche.
            if (node.Str("type") == "assistant")
            {
                foreach (var block in (node?["message"]?["content"] as JsonArray ?? []).Where(b => b.Str("type") == "tool_use"))
                {
                    var step = ToolStep(block.Str("name"), block?["input"]);
                    steps.Add(step);
                    onEvent(new JsonObject { ["type"] = "web", ["running"] = true, ["step"] = step.DeepClone() });
                }
            }
            switch (node.Str("type"))
            {
                case "system" when node.Str("subtype") == "init":
                    resolvedModel = node.Str("model");
                    break;
                case "stream_event":
                    switch (node.Str("event", "delta", "type"))
                    {
                        case "text_delta":
                            sawDelta = true;
                            Add(node.Str("event", "delta", "text"), false);
                            break;
                        case "thinking_delta":
                            sawDelta = true;
                            Add(node.Str("event", "delta", "thinking"), true);
                            break;
                    }
                    break;
                // Ganze Nachricht: nur nötig, wenn keine Stücke kamen. Mit "error" ist sie eine Meldung der CLI, keine Antwort.
                case "assistant" when !sawDelta && node.Str("error").Length == 0:
                    foreach (var block in node?["message"]?["content"] as JsonArray ?? [])
                    {
                        Add(block.Str("text"), false);
                        Add(block.Str("thinking"), true);
                    }
                    break;
                case "result":
                    result = node;
                    break;
            }
        }
        await feed;
        await process.WaitForExitAsync(CancellationToken.None);
        var stderr = await errors;

        if (!ct.IsCancellationRequested)
        {
            if (result is null)
                throw new Exception(Friendly(stderr.Trim() is { Length: > 0 } said ? said : L.F("Die CLI wurde ohne Antwort beendet (Code {0}).", process.ExitCode)));
            if (result.Bool(false, "is_error")) throw new Exception(Friendly(result.Str("result")));
        }

        var end = clock.Elapsed;
        if (thinkStart is not null) thinkEnd ??= end;
        var usage = result?["usage"];
        var stats = new JsonObject
        {
            ["totalMs"] = end.TotalMilliseconds,
            ["finish"] = result.Str("stop_reason") == "max_tokens" ? "length" : result.Str("stop_reason"),
            ["text"] = (result.Str("result") is { Length: > 0 } final && !ct.IsCancellationRequested ? final : text.ToString()).Trim(),
            ["thinking"] = thinking.ToString().Trim(),
            ["resolvedModel"] = resolvedModel
        };
        if (ct.IsCancellationRequested) stats["stopped"] = true;
        if (steps.Count > 0) stats["webSteps"] = steps;
        if (firstToken is { } firstAt) stats["ttftMs"] = firstAt.TotalMilliseconds;
        if (thinkStart is { } ts && thinkEnd is { } te)
        {
            stats["thinkMs"] = (te - ts).TotalMilliseconds;
            stats["thinkTokens"] = usage.Int(0, "output_tokens_details", "thinking_tokens");
        }
        if (usage is not null)
        {
            var fresh = usage.Int(0, "input_tokens") + usage.Int(0, "cache_creation_input_tokens");
            var cached = usage.Int(0, "cache_read_input_tokens");
            var generated = usage.Int(0, "output_tokens");
            stats["promptTokens"] = fresh;
            stats["cachedTokens"] = cached;
            stats["genTokens"] = generated;
            stats["ctxUsed"] = fresh + cached + generated;
            if (firstToken is { } from && (end - from).TotalMilliseconds is > 0 and var genMs)
            {
                stats["genMs"] = genMs;
                stats["genTps"] = generated / (genMs / 1000);
            }
        }
        // Die Grösse des Kontexts meldet die CLI je Modell; ohne Angabe wird keine erfunden.
        if ((result?["modelUsage"] as JsonObject)?.Select(m => m.Value.Int(0, "contextWindow")).DefaultIfEmpty(0).Max() is > 0 and var window) stats["ctxSize"] = window;
        if (result?["total_cost_usd"] is { } cost) stats["cost"] = cost.DeepClone();
        return stats;
    }

    /// <summary>Ein Werkzeug-Aufruf als Schritt für die Oberfläche: „Gelesen: datei.txt“ oder „Gesucht: …“.</summary>
    private static JsonObject ToolStep(string tool, JsonNode? input)
    {
        static string Name(string path) => Path.GetFileName(path.TrimEnd('\\', '/')) is { Length: > 0 } name ? name : path;
        return tool switch
        {
            "Read" => new JsonObject { ["kind"] = "file", ["text"] = Name(input.Str("file_path")) },
            "Grep" => new JsonObject { ["kind"] = "find", ["text"] = input.Str("pattern") },
            "Glob" => new JsonObject { ["kind"] = "find", ["text"] = input.Str("pattern") },
            _ => new JsonObject { ["kind"] = "file", ["text"] = tool }
        };
    }

    /// <summary>Verlauf als Text: Die CLI nimmt im Print-Modus eine Eingabe, HUB speichert den Chat selbst.</summary>
    private static string Transcript(JsonArray messages)
    {
        var turns = messages.Where(m => m.Str("role") is "user" or "assistant").ToList();
        if (turns.Count == 0 || turns[^1].Str("role") != "user") throw new Exception(L.T("Keine Frage zum Beantworten."));
        var last = turns[^1].Str("content") + ChatPaths.ForClaude(turns[^1]);
        if (turns.Count == 1) return last;
        var text = new StringBuilder("The conversation so far:\n<conversation>\n");
        foreach (var turn in turns.SkipLast(1))
        {
            text.Append(turn.Str("role") == "user" ? "[User] " : "[Assistant] ").Append(turn.Str("content"));
            if (ChatImages.Of(turn).Count is > 0 and var count) text.Append($" [attached {count} image(s), included below in order]");
            text.Append(ChatPaths.ForClaude(turn));
            text.Append("\n\n");
        }
        return text.Append("</conversation>\n\nAnswer the user's latest message:\n").Append(last).ToString();
    }

    private static string Friendly(string said)
    {
        if (said.Contains("not logged in", StringComparison.OrdinalIgnoreCase) || said.Contains("/login", StringComparison.OrdinalIgnoreCase))
            return L.T("Bei Claude nicht angemeldet – bitte unter Einstellungen → Verbindungen → Claude anmelden.");
        return $"Claude: {(said.Length > 600 ? said[..600] + " …" : said)}";
    }

    private static ProcessStartInfo Start(string cli, string? apiKey, params string[] args)
    {
        Directory.CreateDirectory(ConfigFolder);
        Directory.CreateDirectory(WorkFolder);
        var start = new ProcessStartInfo(cli)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = WorkFolder,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false),
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        foreach (var arg in args) start.ArgumentList.Add(arg);
        foreach (var name in ForeignEnvironment) start.Environment.Remove(name);
        start.Environment["CLAUDE_CONFIG_DIR"] = ConfigFolder;
        if (apiKey is { Length: > 0 }) start.Environment["ANTHROPIC_API_KEY"] = apiKey;
        return start;
    }

    private static void Kill(Process process)
    {
        try
        {
            process.Kill(true); // bei einer claude.cmd samt cmd.exe und node
        }
        catch (Exception err) when (err is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException)
        {
            // Schon beendet.
        }
    }

    private static void ClearRunFolder()
    {
        foreach (var file in Directory.GetFiles(RunFolder)) TryDelete(file);
    }

    private static void TryDelete(string file)
    {
        try
        {
            File.Delete(file);
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            Log.Line($"claude: {Path.GetFileName(file)} nicht löschbar ({err.Message})");
        }
    }
}
