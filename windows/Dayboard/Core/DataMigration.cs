using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Einmaliger Umzug %APPDATA%\Dayboard → %APPDATA%\HUB beim ersten Start als HUB.
///
/// Die Dateien des Dayboards (Todos, Ticket-Stati mit Notizen, Layout,
/// Benachrichtigungen, Ticket-Fenster) wandern nach dayboard\, alles andere
/// (config.json mit Einstellungen und Tokens, Sicherungen, Fenster, Log) an
/// die Wurzel. Der Inhalt bleibt Byte für Byte gleich – es wird nichts
/// umgeschrieben.
///
/// Ablauf, damit nie etwas verloren geht:
///   1. alles nach HUB\.umzug kopieren und jede Kopie mit dem Original vergleichen
///   2. HUB\.umzug\fertig anlegen – ab jetzt ist die Kopie vollständig und geprüft
///   3. die Dateien an ihren Platz verschieben (gleiches Laufwerk: nur umbenennen)
///   4. Merker migration.json schreiben, erst dann den alten Ordner löschen
/// Bricht der Start mittendrin ab, macht der nächste an der richtigen Stelle
/// weiter. Schlägt Schritt 1 fehl, bleibt der alte Ordner unangetastet.
/// </summary>
public static class DataMigration
{
    private const string MarkerFile = "migration.json";
    private const string StagingDir = ".umzug";
    private const string StagingDone = "fertig";

    /// <summary>Dateien, die zum Dayboard gehören (je mit ihrer .bak-Sicherung).</summary>
    private static readonly HashSet<string> DayboardFiles = new(StringComparer.OrdinalIgnoreCase)
    {
        "todos.json", "ticket-status.json", "layout.json", "notifications.json", "ticket-window.json"
    };

    /// <summary>
    /// Führt den Umzug aus, falls nötig. Gibt Protokollzeilen zurück – das Log
    /// liegt selbst im Zielordner und darf erst danach beschrieben werden.
    /// Wirft, wenn die Daten nicht sicher übernommen werden konnten.
    /// </summary>
    public static List<string> Run()
    {
        var log = new List<string>();
        var legacy = Store.LegacyDirectory;
        var root = Store.Directory;
        var staging = Path.Combine(root, StagingDir);
        var marker = Path.Combine(root, MarkerFile);

        // Unterbrochener Umzug: geprüfte Kopie liegt bereit → fertig verschieben.
        if (File.Exists(Path.Combine(staging, StagingDone)))
        {
            MoveIntoPlace(staging, root);
            Finish(legacy, marker, log, "unterbrochener Umzug abgeschlossen");
            return log;
        }
        if (Directory.Exists(staging)) Directory.Delete(staging, recursive: true); // halbe Kopie – neu beginnen

        if (legacy is null || !Directory.Exists(legacy) || SamePath(legacy, root)) return log;

        if (File.Exists(marker))
        {
            CleanupLeftover(legacy, marker, log);
            return log;
        }
        if (File.Exists(Path.Combine(root, Store.ConfigFile)) || Directory.Exists(Path.Combine(root, "dayboard")))
        {
            log.Add($"umzug: {root} hat schon Daten – {legacy} bleibt unangetastet");
            return log;
        }

        var files = LegacyFiles(legacy).ToList();
        if (files.Count == 0)
        {
            TryDelete(legacy, log);
            return log;
        }

        try
        {
            foreach (var file in files)
            {
                var target = Path.Combine(staging, Target(Path.GetRelativePath(legacy, file)));
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                File.Copy(file, target);
                if (!File.ReadAllBytes(file).AsSpan().SequenceEqual(File.ReadAllBytes(target)))
                {
                    throw new IOException($"Kopie von {Path.GetFileName(file)} weicht vom Original ab");
                }
            }
            File.WriteAllText(Path.Combine(staging, StagingDone), DateTime.Now.ToString("O"));
        }
        catch
        {
            try { Directory.Delete(staging, recursive: true); } catch { /* nächster Start räumt auf */ }
            throw;
        }

        MoveIntoPlace(staging, root);
        Finish(legacy, marker, log, $"{files.Count} Dateien von {legacy} übernommen");
        return log;
    }

    /// <summary>
    /// Browser-Speicher, der nicht mitkommt: Reste der früheren Electron-Fassung
    /// (Cache, Local Storage …, seit der C#-Fassung unbenutzt) und der
    /// WebView2-Ordner eines Tests. Alles andere – auch Unbekanntes – wird übernommen.
    /// </summary>
    private static readonly HashSet<string> BrowserLeftovers = new(StringComparer.OrdinalIgnoreCase)
    {
        "WebView2", "blob_storage", "Cache", "Code Cache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache",
        "GPUCache", "Local Storage", "Session Storage", "IndexedDB", "Service Worker", "Network", "Partitions",
        "Shared Dictionary", "Crashpad", "databases", "Dictionaries", "VideoDecodeStats", "WebStorage",
        "DIPS", "DIPS-journal", "Local State", "Preferences", "SharedStorage", "Cookies", "Cookies-journal",
        "TransportSecurity", "Trust Tokens", "Trust Tokens-journal", "Network Persistent State", "lockfile"
    };

    /// <summary>Alle Dateien des alten Ordners – ohne halbe Schreibvorgänge und ohne Browser-Speicher.</summary>
    private static IEnumerable<string> LegacyFiles(string legacy) =>
        Directory.EnumerateFiles(legacy, "*", SearchOption.AllDirectories)
            .Where(f => !BrowserLeftovers.Contains(Path.GetRelativePath(legacy, f).Split(Path.DirectorySeparatorChar)[0]))
            .Where(f => !f.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase));

    /// <summary>Neuer Platz relativ zum HUB-Ordner: Dayboard-Dateien nach dayboard\, der Rest bleibt, wo er war.</summary>
    private static string Target(string relative)
    {
        if (Path.GetDirectoryName(relative) is { Length: > 0 }) return relative; // z. B. backup\…
        var name = relative.EndsWith(".bak", StringComparison.OrdinalIgnoreCase) ? relative[..^4] : relative;
        return DayboardFiles.Contains(name) ? Path.Combine("dayboard", relative) : relative;
    }

    private static void MoveIntoPlace(string staging, string root)
    {
        foreach (var file in Directory.EnumerateFiles(staging, "*", SearchOption.AllDirectories).ToList())
        {
            var relative = Path.GetRelativePath(staging, file);
            if (relative == StagingDone) continue;
            var target = Path.Combine(root, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Move(file, target, overwrite: true);
        }
        Directory.Delete(staging, recursive: true);
    }

    private static void Finish(string? legacy, string marker, List<string> log, string message)
    {
        File.WriteAllText(marker, new JsonObject
        {
            ["from"] = legacy,
            ["at"] = DateTime.Now.ToString("O")
        }.ToJsonString());
        log.Add($"umzug: {message}");
        if (legacy is not null && Directory.Exists(legacy)) TryDelete(legacy, log);
    }

    /// <summary>
    /// Alter Ordner nach dem Umzug noch da (Löschen ging nicht): nur löschen,
    /// wenn seither nichts mehr hineingeschrieben wurde – sonst lieber stehen lassen.
    /// </summary>
    private static void CleanupLeftover(string legacy, string marker, List<string> log)
    {
        var migratedAt = File.GetLastWriteTime(marker);
        var newer = LegacyFiles(legacy).Where(f => File.GetLastWriteTime(f) > migratedAt).ToList();
        if (newer.Count > 0)
        {
            log.Add($"umzug: {legacy} enthält Neueres als der Umzug ({Path.GetFileName(newer[0])} …) – bleibt stehen");
            return;
        }
        TryDelete(legacy, log);
    }

    private static void TryDelete(string legacy, List<string> log)
    {
        try
        {
            Directory.Delete(legacy, recursive: true);
            log.Add($"umzug: alter Ordner {legacy} gelöscht");
        }
        catch (Exception err)
        {
            log.Add($"umzug: alter Ordner {legacy} nicht gelöscht ({err.Message}) – nächster Start versucht es wieder");
        }
    }

    private static bool SamePath(string a, string b) =>
        string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
}
