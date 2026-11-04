using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Win32;

namespace Dayboard.Core;

/// <summary>
/// Momentaufnahme dieses PCs für die Ticket-KI: Prozessor, Arbeitsspeicher, Grafikkarte,
/// Laufwerke und die grössten Prozesse. Nur lesen; was nicht lesbar ist, fehlt einfach.
/// </summary>
internal static class ComputerStats
{
    private const double GiB = 1024.0 * 1024 * 1024;

    public static async Task<JsonObject> Snapshot(CancellationToken ct)
    {
        var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        var memoryKnown = GlobalMemoryStatusEx(ref memory);
        var hardware = Hardware.Info();
        var stats = new JsonObject
        {
            ["system"] = RuntimeInformation.OSDescription,
            ["uptimeHours"] = Math.Round(Environment.TickCount64 / 3_600_000.0, 1),
            ["cpu"] = new JsonObject
            {
                ["name"] = CpuName(),
                ["logicalCores"] = Environment.ProcessorCount,
                ["loadPercent"] = await CpuLoad(ct)
            },
            ["ram"] = memoryKnown
                ? new JsonObject
                {
                    ["totalGB"] = Rounded((long)memory.TotalPhysical),
                    ["usedGB"] = Rounded((long)(memory.TotalPhysical - memory.AvailablePhysical)),
                    ["freeGB"] = Rounded((long)memory.AvailablePhysical),
                    ["usedPercent"] = memory.MemoryLoad
                }
                : null,
            ["gpu"] = hardware["gpu"]?.DeepClone(),
            ["gpuMemoryGB"] = Rounded(hardware["vram"]?.GetValue<long>() ?? 0),
            ["disks"] = Disks(),
            ["topProcessesByMemory"] = TopProcesses()
        };
        if (await NvidiaLive(ct) is { } nvidia) stats["gpuLive"] = nvidia;
        return stats;
    }

    private static double Rounded(long bytes) => Math.Round(bytes / GiB, 1);

    private static string CpuName()
    {
        try
        {
            using var key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
            return (key?.GetValue("ProcessorNameString") as string ?? "").Trim();
        }
        catch (Exception err)
        {
            Log.Line($"computer: Prozessor nicht lesbar: {err.Message}");
            return "";
        }
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetSystemTimes(out long idle, out long kernel, out long user);

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus
    {
        public uint Length;
        public uint MemoryLoad;
        public ulong TotalPhysical;
        public ulong AvailablePhysical;
        public ulong TotalPageFile;
        public ulong AvailablePageFile;
        public ulong TotalVirtual;
        public ulong AvailableVirtual;
        public ulong AvailableExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);

    /// <summary>Auslastung über eine halbe Sekunde. Kernel-Zeit enthält die Leerlauf-Zeit.</summary>
    private static async Task<double?> CpuLoad(CancellationToken ct)
    {
        if (!GetSystemTimes(out var idle1, out var kernel1, out var user1)) return null;
        await Task.Delay(500, ct);
        if (!GetSystemTimes(out var idle2, out var kernel2, out var user2)) return null;
        var total = kernel2 - kernel1 + (user2 - user1);
        return total > 0 ? Math.Round(100.0 * (total - (idle2 - idle1)) / total, 0) : null;
    }

    private static JsonArray Disks()
    {
        var disks = new JsonArray();
        foreach (var drive in DriveInfo.GetDrives())
        {
            try
            {
                if (drive.DriveType != DriveType.Fixed || !drive.IsReady) continue;
                disks.Add(new JsonObject { ["drive"] = drive.Name, ["totalGB"] = Rounded(drive.TotalSize), ["freeGB"] = Rounded(drive.AvailableFreeSpace) });
            }
            catch (Exception err) when (err is IOException or UnauthorizedAccessException)
            {
                // Laufwerk gerade nicht lesbar: weglassen.
            }
        }
        return disks;
    }

    private static JsonArray TopProcesses()
    {
        var sizes = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        foreach (var process in Process.GetProcesses())
        {
            try
            {
                sizes[process.ProcessName] = sizes.GetValueOrDefault(process.ProcessName) + process.WorkingSet64;
            }
            catch (Exception err) when (err is InvalidOperationException or System.ComponentModel.Win32Exception)
            {
                // Beendet oder geschützt: weglassen.
            }
            finally
            {
                process.Dispose();
            }
        }
        return new JsonArray(sizes.OrderByDescending(p => p.Value).Take(8)
            .Select(p => (JsonNode?)new JsonObject { ["name"] = p.Key, ["memoryGB"] = Math.Round(p.Value / GiB, 2) }).ToArray());
    }

    /// <summary>Auslastung, Speicher und Temperatur der NVIDIA-Karte, wenn nvidia-smi da ist.</summary>
    private static async Task<JsonObject?> NvidiaLive(CancellationToken ct)
    {
        if (Hardware.GpuVendor() != "nvidia") return null;
        try
        {
            using var process = Process.Start(new ProcessStartInfo("nvidia-smi", "--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits")
            {
                CreateNoWindow = true,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            });
            if (process is null) return null;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(3));
            var output = await process.StandardOutput.ReadToEndAsync(timeout.Token);
            await process.WaitForExitAsync(timeout.Token);
            var values = output.Split('\n')[0].Split(',').Select(v => v.Trim()).ToArray();
            if (values.Length < 4) return null;
            return new JsonObject { ["loadPercent"] = values[0], ["memoryUsedMB"] = values[1], ["memoryTotalMB"] = values[2], ["temperatureC"] = values[3] };
        }
        catch (Exception err) when (err is System.ComponentModel.Win32Exception or OperationCanceledException or InvalidOperationException)
        {
            ct.ThrowIfCancellationRequested();
            return null; // nvidia-smi fehlt oder hängt: dann eben ohne
        }
    }
}
