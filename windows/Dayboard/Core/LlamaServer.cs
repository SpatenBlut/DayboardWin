using System.Diagnostics;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// llama-server als Kindprozess: startet mit dem Modell bei der ersten Anfrage,
/// beantwortet sie über seine OpenAI-kompatible Schnittstelle (nur 127.0.0.1)
/// und wird nach <see cref="IdleTimeout"/> ohne Anfrage beendet – das gibt die
/// mehreren GB Arbeits- und Grafikspeicher wieder frei.
///
/// Der Prozess hängt an einem Job-Objekt: stürzt der HUB ab, beendet Windows
/// ihn mit, statt dass ein Modell verwaist im Speicher bleibt.
/// </summary>
internal static class LlamaServer
{
    /// <summary>Nach so langer Zeit ohne Anfrage entladen – null = nie (bleibt geladen, bis der HUB endet).</summary>
    public static TimeSpan? IdleTimeout { get; set; } = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan StartTimeout = TimeSpan.FromMinutes(5);

    // Eine Anfrage nach der anderen – Start, Antwort und Entladen laufen nie gleichzeitig.
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(10) };
    private static readonly Timer IdleTimer = new(_ => UnloadIfIdle(), null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
    private static readonly Queue<string> Tail = new();

    private static Process? _process;
    private static string? _model;
    private static int _ctxSetting; // gewünschter Kontext beim Start (0 = automatisch)
    private static int _ctx; // tatsächlicher Kontext laut Server
    private static int _ctxTrain; // trainierter Kontext des geladenen Modells
    private static int _port;
    private static DateTime _lastUse = DateTime.UtcNow;
    private static volatile bool _busy;

    public static event Action? Changed;

    public static string? LoadedModel => _process is { HasExited: false } ? _model : null;
    /// <summary>Kontext in Tokens (Verlauf + Antwort), den der laufende Server hat – 0, wenn nichts geladen ist.</summary>
    public static int LoadedContext => LoadedModel is null ? 0 : _ctx;

    /// <summary>Wo das geladene Modell liegt (Grafikkarte/Arbeitsspeicher) – null, wenn nichts geladen ist.</summary>
    public static JsonObject? Memory
    {
        get
        {
            if (LoadedModel is null) return null;
            lock (MemoryGate)
            {
                return new JsonObject
                {
                    ["gpu"] = _memory.Gpu,
                    ["layers"] = _memory.Layers,
                    ["layersTotal"] = _memory.LayersTotal,
                    ["gpuMiB"] = Math.Round(_memory.GpuMiB),
                    ["ramMiB"] = Math.Round(_memory.RamMiB),
                    ["kvMiB"] = Math.Round(_memory.KvMiB)
                };
            }
        }
    }

    private sealed class MemoryInfo
    {
        public string Gpu = "";
        public int Layers, LayersTotal;
        public double GpuMiB, RamMiB, KvMiB;
    }

    private static readonly object MemoryGate = new();
    private static MemoryInfo _memory = new();
    // Zeilen aus dem Protokoll von llama-server (ab -lv 4) beim Laden des Modells.
    private static readonly Regex OffloadedLine = new(@"offloaded (\d+)/(\d+) layers to GPU");
    private static readonly Regex BufferLine = new(@"(\S+)\s+(model|KV|compute|output) buffer size\s*=\s*([\d.]+) MiB");
    private static readonly Regex DeviceLine = new(@"using device \S+ \((.+?)\) \(");

    private static bool IsRunning(string model, int ctx) => _process is { HasExited: false } && _model == model && _ctxSetting == ctx;
    public static bool Busy => _busy;

    /// <summary>Eine Chat-Anfrage (Systemanweisung + Text); startet den Server bei Bedarf.</summary>
    public static async Task<string> Chat(string exe, string model, int ctx, string system, string user, int maxTokens)
    {
        await Gate.WaitAsync();
        _busy = true;
        Changed?.Invoke();
        try
        {
            await EnsureRunning(exe, model, ctx);
            var body = new JsonObject
            {
                ["messages"] = new JsonArray
                {
                    new JsonObject { ["role"] = "system", ["content"] = system },
                    new JsonObject { ["role"] = "user", ["content"] = user }
                },
                ["temperature"] = 0.3,
                ["max_tokens"] = Math.Clamp(maxTokens, 256, 4096),
                ["stream"] = false,
                // Ohne „Nachdenken“: schneller, und die Antwort ist nur der Text.
                ["chat_template_kwargs"] = new JsonObject { ["enable_thinking"] = false }
            };
            using var content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
            using var response = await Http.PostAsync($"http://127.0.0.1:{_port}/v1/chat/completions", content);
            var json = JsonNode.Parse(await response.Content.ReadAsStringAsync());
            if (!response.IsSuccessStatusCode)
                throw new Exception($"KI-Fehler: {(json.Str("error", "message") is { Length: > 0 } m ? m : response.ReasonPhrase)}");
            return json?["choices"]?[0]?["message"]?["content"]?.GetValue<string>() ?? "";
        }
        finally
        {
            _lastUse = DateTime.UtcNow;
            _busy = false;
            Gate.Release();
            Changed?.Invoke();
        }
    }

    /// <summary>
    /// Chat mit Verlauf, Antwort als Stream: jedes Stück geht sofort an onDelta
    /// (think: true = Denkspur). Liefert am Ende Text, Denkspur und Messwerte
    /// (Laden, erstes Token, Denkzeit, Tokens, Tempo). Abbrechen über ct liefert
    /// das bis dahin Erhaltene mit stopped = true.
    /// </summary>
    public static async Task<JsonObject> ChatStream(string exe, string model, int ctx, JsonArray messages, bool think, double temperature,
        Action<JsonObject> onEvent, CancellationToken ct)
    {
        await Gate.WaitAsync(ct);
        _busy = true;
        Changed?.Invoke();
        var clock = Stopwatch.StartNew();
        var text = new StringBuilder();
        var thinking = new StringBuilder();
        var stats = new JsonObject();
        try
        {
            if (!IsRunning(model, ctx))
            {
                onEvent(new JsonObject { ["type"] = "loading" });
                await EnsureRunning(exe, model, ctx);
                stats["loadMs"] = clock.Elapsed.TotalMilliseconds;
            }

            stats["ctxSize"] = _ctx;
            stats["ctxTrain"] = _ctxTrain;
            var body = new JsonObject
            {
                ["messages"] = messages,
                ["temperature"] = temperature,
                ["stream"] = true,
                ["stream_options"] = new JsonObject { ["include_usage"] = true },
                // Zeiten in jedem Stück – so stimmt das Tempo schon während der Antwort.
                ["timings_per_token"] = true,
                ["cache_prompt"] = true,
                ["chat_template_kwargs"] = new JsonObject { ["enable_thinking"] = think }
            };
            using var request = new HttpRequestMessage(HttpMethod.Post, $"http://127.0.0.1:{_port}/v1/chat/completions")
            {
                Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json")
            };
            var sent = clock.Elapsed;
            TimeSpan? firstToken = null, thinkStart = null, thinkEnd = null;
            var thinkTokens = 0;
            var inThinkTag = false; // Modelle ohne reasoning_content schreiben <think>…</think> in den Text
            JsonObject? timings = null, usage = null;
            var finish = "";

            void Add(string piece, bool isThink, int predicted)
            {
                if (piece.Length == 0) return;
                firstToken ??= clock.Elapsed;
                if (isThink)
                {
                    thinkStart ??= clock.Elapsed;
                    thinking.Append(piece);
                    thinkTokens = predicted > 0 ? predicted : thinkTokens + 1;
                }
                else
                {
                    if (thinkStart is not null) thinkEnd ??= clock.Elapsed;
                    text.Append(piece);
                }
                onEvent(new JsonObject
                {
                    ["type"] = "delta",
                    ["think"] = isThink,
                    ["text"] = piece,
                    ["tokens"] = predicted,
                    ["tps"] = timings?["predicted_per_second"]?.DeepClone()
                });
            }

            try
            {
                using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
                if (!response.IsSuccessStatusCode)
                {
                    var error = JsonNode.Parse(await response.Content.ReadAsStringAsync(ct));
                    throw new Exception($"KI-Fehler: {(error.Str("error", "message") is { Length: > 0 } m ? m : response.ReasonPhrase)}");
                }
                using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(ct), Encoding.UTF8);
                while (await reader.ReadLineAsync(ct) is { } line)
                {
                    if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
                    var data = line[5..].Trim();
                    if (data == "[DONE]") break;
                    var chunk = JsonNode.Parse(data);
                    if (chunk.Str("error", "message") is { Length: > 0 } failed) throw new Exception($"KI-Fehler: {failed}");
                    if (chunk?["timings"] is JsonObject t) timings = t;
                    if (chunk?["usage"] is JsonObject u) usage = u;
                    // Das letzte Stück (usage) kommt mit leerer choices-Liste.
                    var choice = chunk?["choices"] is JsonArray { Count: > 0 } choices ? choices[0] : null;
                    if (choice.Str("finish_reason") is { Length: > 0 } reason) finish = reason;
                    var predicted = timings.Int(0, "predicted_n");

                    Add(choice.Str("delta", "reasoning_content"), true, predicted);
                    var content = choice.Str("delta", "content");
                    if (!inThinkTag && content.Contains("<think>") && text.ToString().Trim().Length == 0)
                    {
                        inThinkTag = true;
                        content = content.Replace("<think>", "");
                    }
                    if (inThinkTag)
                    {
                        var close = content.IndexOf("</think>", StringComparison.Ordinal);
                        if (close < 0)
                        {
                            Add(content, true, predicted);
                            continue;
                        }
                        Add(content[..close], true, predicted);
                        content = content[(close + "</think>".Length)..].TrimStart();
                        inThinkTag = false;
                    }
                    Add(content, false, predicted);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // Abgebrochen: llama-server hört mit dem Schliessen der Verbindung auf.
                stats["stopped"] = true;
            }

            var end = clock.Elapsed;
            if (thinkStart is not null) thinkEnd ??= end;
            stats["finish"] = finish;
            stats["totalMs"] = (end - sent).TotalMilliseconds;
            if (firstToken is { } first) stats["ttftMs"] = (first - sent).TotalMilliseconds;
            if (thinkStart is { } ts && thinkEnd is { } te)
            {
                stats["thinkMs"] = (te - ts).TotalMilliseconds;
                stats["thinkTokens"] = thinkTokens;
            }
            if (timings is not null)
            {
                stats["promptTokens"] = timings["prompt_n"]?.DeepClone();
                stats["promptMs"] = timings["prompt_ms"]?.DeepClone();
                stats["promptTps"] = timings["prompt_per_second"]?.DeepClone();
                stats["cachedTokens"] = timings["cache_n"]?.DeepClone();
                stats["genTokens"] = timings["predicted_n"]?.DeepClone();
                stats["genMs"] = timings["predicted_ms"]?.DeepClone();
                stats["genTps"] = timings["predicted_per_second"]?.DeepClone();
            }
            // Belegter Kontext: ganzer Verlauf (auch der zwischengespeicherte Teil) plus Antwort.
            var promptAll = usage.Int(timings.Int(0, "prompt_n") + timings.Int(0, "cache_n"), "prompt_tokens");
            var completion = usage.Int(timings.Int(0, "predicted_n"), "completion_tokens");
            stats["ctxUsed"] = promptAll + completion;
            stats["text"] = text.ToString().Trim();
            stats["thinking"] = thinking.ToString().Trim();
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

    /// <summary>
    /// Startet llama-server mit dem Modell. ctx 0 = automatisch: ohne -c nimmt der
    /// Server den trainierten Kontext des Modells und verkleinert ihn (--fit, Standard)
    /// nur so weit, wie es der Speicher verlangt. Sonst genau ctx – passt das nicht
    /// auf die Grafikkarte, legt --fit Schichten in den Arbeitsspeicher.
    /// </summary>
    private static async Task EnsureRunning(string exe, string model, int ctx)
    {
        if (IsRunning(model, ctx)) return;
        StopLocked(_model == model ? "anderer Kontext" : "anderes Modell");

        _port = FreePort();
        lock (Tail) Tail.Clear();
        var info = new ProcessStartInfo(exe)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            WorkingDirectory = Path.GetDirectoryName(exe)!
        };
        lock (MemoryGate) _memory = new MemoryInfo();
        // -lv 4: dann meldet llama-server, was auf der Grafikkarte und was im Arbeitsspeicher liegt.
        foreach (var arg in new[] { "-m", model, "--host", "127.0.0.1", "--port", _port.ToString(), "-np", "1", "-lv", "4" })
            info.ArgumentList.Add(arg);
        if (ctx > 0)
        {
            info.ArgumentList.Add("-c");
            info.ArgumentList.Add(ctx.ToString());
        }

        var started = DateTime.UtcNow;
        Log.Line($"ki: lade Modell {Path.GetFileName(model)} (Port {_port})");
        var process = Process.Start(info) ?? throw new Exception("KI konnte nicht gestartet werden.");
        KillWithHub.Add(process);
        process.OutputDataReceived += (_, e) => Remember(e.Data);
        process.ErrorDataReceived += (_, e) => Remember(e.Data);
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        _process = process;
        _model = model;
        _ctxSetting = ctx;

        // Bis das Modell geladen ist, meldet /health 503.
        while (true)
        {
            if (process.HasExited)
            {
                _process = null;
                _model = null;
                process.Dispose();
                throw new Exception($"Die KI konnte das Modell nicht laden. {LastError()}".Trim());
            }
            if (DateTime.UtcNow - started > StartTimeout)
            {
                StopLocked("Zeitlimit beim Laden");
                throw new Exception("Die KI brauchte zu lange zum Laden des Modells.");
            }
            try
            {
                using var health = await Http.GetAsync($"http://127.0.0.1:{_port}/health");
                if (health.IsSuccessStatusCode) break;
            }
            catch (HttpRequestException)
            {
                // Server hört noch nicht.
            }
            await Task.Delay(300);
        }
        await ReadContext();
        Log.Line($"ki: Modell geladen in {(DateTime.UtcNow - started).TotalSeconds:0.0} s, Kontext {_ctx} (Modell max. {_ctxTrain}, gewünscht {(ctx > 0 ? ctx : "auto")})");
        Changed?.Invoke();
    }

    /// <summary>Welchen Kontext der Server tatsächlich hat (nach --fit) und welchen das Modell kann.</summary>
    private static async Task ReadContext()
    {
        _ctx = _ctxSetting;
        _ctxTrain = 0;
        try
        {
            using var models = await Http.GetAsync($"http://127.0.0.1:{_port}/v1/models");
            var meta = JsonNode.Parse(await models.Content.ReadAsStringAsync())?["data"]?[0]?["meta"];
            _ctx = meta.Int(_ctx, "n_ctx");
            _ctxTrain = meta.Int(0, "n_ctx_train");
            using var props = await Http.GetAsync($"http://127.0.0.1:{_port}/props");
            _ctx = JsonNode.Parse(await props.Content.ReadAsStringAsync()).Int(_ctx, "default_generation_settings", "n_ctx");
        }
        catch (Exception err)
        {
            Log.Line($"ki: Kontext nicht lesbar: {err.Message}");
        }
    }

    private static void UnloadIfIdle()
    {
        if (IdleTimeout is not { } idle || _process is null || _busy || DateTime.UtcNow - _lastUse < idle) return;
        if (!Gate.Wait(0)) return;
        try
        {
            if (DateTime.UtcNow - _lastUse >= idle) StopLocked($"{idle.TotalMinutes:0} Min. nicht benutzt");
        }
        finally
        {
            Gate.Release();
        }
    }

    /// <summary>Modell entladen (Prozess beenden). Wartet eine laufende Anfrage nicht ab.</summary>
    public static void Stop(string reason)
    {
        var locked = Gate.Wait(TimeSpan.FromSeconds(2));
        try
        {
            StopLocked(reason);
        }
        finally
        {
            if (locked) Gate.Release();
        }
    }

    private static void StopLocked(string reason)
    {
        var process = _process;
        if (process is null) return;
        _process = null;
        _model = null;
        try
        {
            if (!process.HasExited)
            {
                process.Kill(true);
                process.WaitForExit(5000);
            }
        }
        catch (Exception err)
        {
            Log.Line($"ki: beenden FEHLER: {err.Message}");
        }
        process.Dispose();
        Log.Line($"ki: Modell entladen ({reason})");
        Changed?.Invoke();
    }

    private static void Remember(string? line)
    {
        if (string.IsNullOrWhiteSpace(line)) return;
        NoteMemory(line);
        lock (Tail)
        {
            Tail.Enqueue(line);
            while (Tail.Count > 40) Tail.Dequeue();
        }
    }

    /// <summary>Speicherangaben beim Laden mitlesen: Grafikkarte, Schichten, Puffer je Gerät.</summary>
    private static void NoteMemory(string line)
    {
        if (!line.Contains("offloaded", StringComparison.Ordinal) && !line.Contains("buffer size", StringComparison.Ordinal)
            && !line.Contains("using device", StringComparison.Ordinal)) return;
        lock (MemoryGate)
        {
            if (DeviceLine.Match(line) is { Success: true } device) _memory.Gpu = device.Groups[1].Value;
            else if (OffloadedLine.Match(line) is { Success: true } offloaded)
            {
                _memory.Layers = int.Parse(offloaded.Groups[1].Value);
                _memory.LayersTotal = int.Parse(offloaded.Groups[2].Value);
            }
            else if (BufferLine.Match(line) is { Success: true } buffer
                     && double.TryParse(buffer.Groups[3].Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var mib))
            {
                // CPU, CPU_Mapped, CPU_REPACK, Vulkan_Host/CUDA_Host: Arbeitsspeicher; alles andere: Grafikkarte.
                var name = buffer.Groups[1].Value;
                if (name.StartsWith("CPU", StringComparison.Ordinal) || name.EndsWith("_Host", StringComparison.Ordinal)) _memory.RamMiB += mib;
                else _memory.GpuMiB += mib;
                if (buffer.Groups[2].Value == "KV") _memory.KvMiB += mib;
            }
        }
    }

    /// <summary>Die aufschlussreichste Zeile aus der Ausgabe von llama-server (für die Fehlermeldung).</summary>
    private static string LastError()
    {
        lock (Tail)
        {
            var lines = Tail.ToList();
            foreach (var line in lines) Log.Line($"ki: llama-server: {line}");
            return lines.LastOrDefault(l => l.Contains("error", StringComparison.OrdinalIgnoreCase)
                                            || l.Contains("failed", StringComparison.OrdinalIgnoreCase)) ?? "";
        }
    }

    private static int FreePort()
    {
        var listener = new TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    /// <summary>Job-Objekt mit „beim Schliessen alle beenden“ – der HUB hält den einzigen Griff.</summary>
    private static class KillWithHub
    {
        private const int ExtendedLimitInformation = 9;
        private const uint KillOnJobClose = 0x2000;

        [StructLayout(LayoutKind.Sequential)]
        private struct BasicLimits
        {
            public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ExtendedLimits
        {
            public BasicLimits Basic;
            public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateJobObject(IntPtr attributes, string? name);
        [DllImport("kernel32.dll")] private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimits info, int length);
        [DllImport("kernel32.dll")] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        private static readonly IntPtr Job = Create();

        private static IntPtr Create()
        {
            var job = CreateJobObject(IntPtr.Zero, null);
            var limits = new ExtendedLimits { Basic = { LimitFlags = KillOnJobClose } };
            if (job != IntPtr.Zero) SetInformationJobObject(job, ExtendedLimitInformation, ref limits, Marshal.SizeOf<ExtendedLimits>());
            return job;
        }

        public static void Add(Process process)
        {
            if (Job == IntPtr.Zero || !AssignProcessToJobObject(Job, process.Handle))
                Log.Line("ki: Job-Objekt nicht verfügbar – llama-server endet nur mit dem normalen Beenden");
        }
    }
}
