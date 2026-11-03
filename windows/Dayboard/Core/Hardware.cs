using System.Text.Json.Nodes;
using Microsoft.Win32;

namespace Dayboard.Core;

/// <summary>
/// Grafikkarte und Arbeitsspeicher dieses PCs – um bei Modellen von Hugging Face
/// abzuschätzen, ob sie auf die Grafikkarte passen. Der Grafikspeicher steht in
/// der Registry beim Anzeigetreiber (HardwareInformation.qwMemorySize); die
/// grösste Karte zählt.
/// </summary>
internal static class Hardware
{
    private const string DisplayClass = @"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";

    private static readonly Lazy<(string Name, long Bytes)> Gpu = new(ReadGpu);

    public static JsonObject Info() => new()
    {
        ["gpu"] = Gpu.Value.Name,
        ["vram"] = Gpu.Value.Bytes,
        ["ram"] = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes
    };

    /// <summary>
    /// Wo ein Modell dieser Grösse läuft: "gpu" (ganz auf der Grafikkarte, schnell),
    /// "mixed" (teils im Arbeitsspeicher, langsamer) oder "big" (zu gross).
    /// Gerechnet mit etwas Platz für Kontext-Cache und Rechenpuffer.
    /// </summary>
    public static string Fit(long fileBytes)
    {
        const long GB = 1L << 30;
        var need = fileBytes * 1.1;
        var vram = Gpu.Value.Bytes;
        var ram = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;
        if (vram > 0 && need + 1 * GB <= vram) return "gpu";
        if (need + 1.5 * GB <= vram + ram * 0.7) return "mixed";
        return "big";
    }

    private static (string, long) ReadGpu()
    {
        var best = ("", 0L);
        try
        {
            using var root = Registry.LocalMachine.OpenSubKey(DisplayClass);
            foreach (var name in root?.GetSubKeyNames() ?? [])
            {
                if (!int.TryParse(name, out _)) continue; // nur 0000, 0001, …
                using var key = root!.OpenSubKey(name);
                if (key is null) continue;
                var bytes = Number(key.GetValue("HardwareInformation.qwMemorySize")) is > 0 and var q ? q
                    : Number(key.GetValue("HardwareInformation.MemorySize"));
                if (bytes > best.Item2) best = (key.GetValue("DriverDesc") as string ?? "", bytes);
            }
        }
        catch (Exception err)
        {
            Log.Line($"ki: Grafikkarte nicht lesbar: {err.Message}");
        }
        return best;
    }

    private static long Number(object? value) => value switch
    {
        long l => l,
        int i => (uint)i,
        byte[] { Length: >= 8 } b => BitConverter.ToInt64(b, 0),
        byte[] { Length: >= 4 } b => BitConverter.ToUInt32(b, 0),
        _ => 0
    };
}
