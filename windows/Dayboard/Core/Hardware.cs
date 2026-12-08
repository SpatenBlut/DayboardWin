using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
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

    private static readonly Lazy<(string Name, long Bytes, bool Exact)> Gpu = new(ReadGpu);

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

    /// <summary>"nvidia", "amd" oder "other" – nach dem Namen der grössten Grafikkarte.</summary>
    public static string GpuVendor()
    {
        var name = Gpu.Value.Name;
        if (Regex.IsMatch(name, "NVIDIA|GeForce|RTX|Quadro", RegexOptions.IgnoreCase)) return "nvidia";
        if (Regex.IsMatch(name, "Radeon|AMD", RegexOptions.IgnoreCase)) return "amd";
        return "other";
    }

    /// <summary>
    /// Passt eine Strata-Grösse auf diesen PC? Liefert "ok", "warn" oder "problem" mit einem Satz dazu.
    /// Strata legt die Experten des Modells in den Arbeitsspeicher, den Rest auf die Grafikkarte;
    /// 2 GiB Toleranz beim Arbeitsspeicher, Warnungen sperren nichts.
    /// </summary>
    public static (string Fit, string Text) StrataFit(int minRamGiB)
    {
        const double GiB = 1024.0 * 1024 * 1024;
        var vram = Gpu.Value.Bytes / GiB;
        var ram = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes / GiB;
        var vendor = GpuVendor();
        var name = Gpu.Value.Name;
        if (name.Length == 0 || Gpu.Value.Bytes == 0) return ("warn", L.T("Grafikkarte nicht erkannt"));
        if (vendor == "other") return ("problem", L.F("Strata braucht eine NVIDIA- (RTX 20–50) oder AMD-Grafikkarte (RX 7000/9000) – erkannt: {0}", name));
        if (vram < 11.5)
        {
            // Nur das 32-Bit-Feld der Registry (höchstens 4 GiB): der Wert sagt bei grossen Karten nichts.
            if (!Gpu.Value.Exact) return ("warn", L.F("Grafikspeicher nicht sicher erkannt ({0}) – Strata braucht 12 GB", name));
            return ("problem", L.F("Nur {0:0.#} GB Grafikspeicher erkannt ({1}) – Strata braucht 12 GB", vram, name));
        }
        if (ram < minRamGiB - 2) return ("problem", L.F("Zu wenig Arbeitsspeicher: {0:0} GB, nötig ca. {1} GB", ram, minRamGiB));
        if (vendor == "amd" && !Regex.IsMatch(Gpu.Value.Name, @"RX\s?[79]\d{3}", RegexOptions.IgnoreCase))
            return ("warn", L.T("AMD-Karte ausserhalb RX 7000/9000 – nicht sicher unterstützt"));
        return ("ok", L.F("Passt: {0:0} GB Arbeitsspeicher + {1:0} GB Grafikspeicher", ram, vram));
    }

    private static (string, long, bool) ReadGpu()
    {
        var best = ("", 0L, false);
        try
        {
            using var root = Registry.LocalMachine.OpenSubKey(DisplayClass);
            foreach (var name in root?.GetSubKeyNames() ?? [])
            {
                if (!int.TryParse(name, out _)) continue; // nur 0000, 0001, …
                using var key = root!.OpenSubKey(name);
                if (key is null) continue;
                var exact = Number(key.GetValue("HardwareInformation.qwMemorySize")) > 0;
                var bytes = exact ? Number(key.GetValue("HardwareInformation.qwMemorySize")) : Number(key.GetValue("HardwareInformation.MemorySize"));
                if (bytes > best.Item2) best = (key.GetValue("DriverDesc") as string ?? "", bytes, exact);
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
