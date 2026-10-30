using System.Diagnostics;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;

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
    public static readonly TimeSpan IdleTimeout = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan StartTimeout = TimeSpan.FromMinutes(5);

    // Eine Anfrage nach der anderen – Start, Antwort und Entladen laufen nie gleichzeitig.
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(10) };
    private static readonly Timer IdleTimer = new(_ => UnloadIfIdle(), null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
    private static readonly Queue<string> Tail = new();

    private static Process? _process;
    private static string? _model;
    private static int _port;
    private static DateTime _lastUse = DateTime.UtcNow;
    private static volatile bool _busy;

    public static event Action? Changed;

    public static string? LoadedModel => _process is { HasExited: false } ? _model : null;
    public static bool Busy => _busy;

    /// <summary>Eine Chat-Anfrage (Systemanweisung + Text); startet den Server bei Bedarf.</summary>
    public static async Task<string> Chat(string exe, string model, string system, string user, int maxTokens)
    {
        await Gate.WaitAsync();
        _busy = true;
        Changed?.Invoke();
        try
        {
            await EnsureRunning(exe, model);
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

    private static async Task EnsureRunning(string exe, string model)
    {
        if (_process is { HasExited: false } && _model == model) return;
        StopLocked("anderes Modell");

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
        foreach (var arg in new[] { "-m", model, "--host", "127.0.0.1", "--port", _port.ToString(), "-c", "8192", "-np", "1" })
            info.ArgumentList.Add(arg);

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
        Log.Line($"ki: Modell geladen in {(DateTime.UtcNow - started).TotalSeconds:0.0} s");
        Changed?.Invoke();
    }

    private static void UnloadIfIdle()
    {
        if (_process is null || _busy || DateTime.UtcNow - _lastUse < IdleTimeout) return;
        if (!Gate.Wait(0)) return;
        try
        {
            if (DateTime.UtcNow - _lastUse >= IdleTimeout) StopLocked($"{IdleTimeout.TotalMinutes:0} Min. nicht benutzt");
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
        lock (Tail)
        {
            Tail.Enqueue(line);
            while (Tail.Count > 40) Tail.Dequeue();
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
