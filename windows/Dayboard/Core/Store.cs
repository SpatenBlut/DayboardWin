using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Datenordner %APPDATA%\HUB. An der Wurzel liegt, was dem ganzen HUB gehört
/// (config.json mit allen Einstellungen und Tokens, Fenster, Sicherungen),
/// jedes Werkzeug hat seinen Unterordner – das Dayboard dayboard\. Die
/// Dateiformate sind dieselben wie früher in %APPDATA%\Dayboard (siehe
/// <see cref="DataMigration"/>) und wie in der macOS-Fassung.
///
/// Grundsatz: Dateien werden als rohes JSON gelesen und geschrieben. Die App
/// greift nur auf die Felder zu, die sie braucht, alles andere wandert
/// unverändert mit. So kann beim Speichern kein Feld verloren gehen – auch
/// keines, das eine andere Fassung (Mac, ältere Version) angelegt hat.
///
/// Updates (Velopack) liegen in %LOCALAPPDATA%\Dayboard und berühren diesen
/// Ordner nie.
/// </summary>
public static class Store
{
    public const string ConfigFile = "config.json";
    public const string TodosFile = @"dayboard\todos.json";
    public const string TicketStatusFile = @"dayboard\ticket-status.json";
    public const string LayoutFile = @"dayboard\layout.json";
    public const string NotificationsFile = @"dayboard\notifications.json";
    public const string TicketWindowFile = @"dayboard\ticket-window.json";
    /// <summary>Fenster auf dem Desktop des HUB (Art, Lage, Grösse) – gehört dem HUB, nicht einem Werkzeug.</summary>
    public const string DesktopFile = "desktop.json";

    private static readonly object Gate = new();

    /// <summary>
    /// Bisheriger Ordner des Dayboards – Quelle für <see cref="DataMigration"/>.
    /// DAYBOARD_DATA_DIR verlegt ihn wie früher (Tests mit einer Kopie). Ist nur
    /// HUB_DATA_DIR gesetzt, gibt es keinen: ein Test darf nie die echten Daten umziehen.
    /// </summary>
    public static string? LegacyDirectory { get; } = ResolveLegacy();

    /// <summary>
    /// HUB_DATA_DIR verlegt den Ordner (Tests, portabel). Mit DAYBOARD_DATA_DIR
    /// allein liegt er daneben als „HUB“ – genau wie %APPDATA%\HUB neben %APPDATA%\Dayboard.
    /// </summary>
    public static string Directory { get; } = ResolveDirectory();

    public static bool IsOverridden => Env("HUB_DATA_DIR").Length > 0 || Env("DAYBOARD_DATA_DIR").Length > 0;

    private static string Env(string name) => (Environment.GetEnvironmentVariable(name) ?? "").Trim();

    private static string? ResolveLegacy()
    {
        var legacy = Env("DAYBOARD_DATA_DIR");
        if (legacy.Length > 0) return Path.GetFullPath(legacy);
        if (Env("HUB_DATA_DIR").Length > 0) return null;
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Dayboard");
    }

    private static string ResolveDirectory()
    {
        var hub = Env("HUB_DATA_DIR");
        var dir = hub.Length > 0
            ? Path.GetFullPath(hub)
            : Path.Combine(Path.GetDirectoryName(LegacyDirectory!.TrimEnd('\\'))!, "HUB");
        System.IO.Directory.CreateDirectory(dir);
        return dir;
    }

    public static string PathOf(string name) => Path.Combine(Directory, name);

    public static bool Exists(string name) => File.Exists(PathOf(name));

    private static readonly JsonSerializerOptions WriteOptions = new()
    {
        WriteIndented = true,
        // Umlaute lesbar lassen statt ü – die Dateien werden auch von Hand angeschaut.
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly JsonDocumentOptions ReadOptions = new()
    {
        AllowTrailingCommas = true,
        CommentHandling = JsonCommentHandling.Skip
    };

    /* ------------------------------------------------------------- lesen */

    /// <summary>
    /// Liest die Datei, bei Defekt die Sicherungskopie (und repariert damit die
    /// Hauptdatei). Ein still verschluckter Lesefehler sähe aus wie „noch nichts
    /// konfiguriert“ – deshalb wird jeder Fehler protokolliert.
    /// </summary>
    public static JsonNode? Read(string name)
    {
        lock (Gate)
        {
            var file = PathOf(name);
            foreach (var candidate in new[] { file, file + ".bak" })
            {
                try
                {
                    if (!File.Exists(candidate)) continue;
                    var node = JsonNode.Parse(File.ReadAllText(candidate, Encoding.UTF8), documentOptions: ReadOptions);
                    if (node is null) continue;
                    if (candidate != file)
                    {
                        try
                        {
                            File.Copy(candidate, file, overwrite: true);
                            Log.Line($"read({name}): Hauptdatei defekt – aus Sicherung wiederhergestellt");
                        }
                        catch (Exception copyErr)
                        {
                            Log.Line($"read({name}): Sicherung verwendet, Reparatur fehlgeschlagen: {copyErr.Message}");
                        }
                    }
                    return node;
                }
                catch (Exception err)
                {
                    Log.Line($"read({Path.GetFileName(candidate)}) FEHLER: {err.Message}");
                }
            }
            return null;
        }
    }

    public static JsonObject ReadObject(string name) => Read(name) as JsonObject ?? new JsonObject();

    public static JsonArray ReadArray(string name) => Read(name) as JsonArray ?? new JsonArray();

    /* ---------------------------------------------------------- schreiben */

    /// <summary>
    /// Atomar schreiben: erst in eine temporäre Datei, dann ersetzen – mit
    /// .bak-Sicherung des vorherigen Stands. Ein direktes Überschreiben kürzt
    /// die Datei zuerst; wer in diesem Moment liest, sähe eine leere Datei.
    /// </summary>
    public static void Write(string name, JsonNode? value)
    {
        lock (Gate)
        {
            var file = PathOf(name);
            System.IO.Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            var tmp = file + ".tmp";

            var json = value?.ToJsonString(WriteOptions) ?? "null";
            DailyBackup(name, file);
            File.WriteAllText(tmp, json, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            try
            {
                if (File.Exists(file)) File.Copy(file, file + ".bak", overwrite: true);
            }
            catch
            {
                // Ohne Sicherung weitermachen ist besser als gar nicht speichern.
            }
            File.Move(tmp, file, overwrite: true);
        }
    }

    /// <summary>Dateien, von denen es zusätzlich eine tägliche Sicherung gibt.</summary>
    private static readonly HashSet<string> BackedUp = new() { TicketStatusFile, TodosFile, ConfigFile };
    private const int BackupDays = 30;

    /// <summary>
    /// Zusätzliches Sicherheitsnetz: vor dem ersten Schreiben eines Tages wird
    /// der bisherige Stand nach backup\&lt;name&gt;-JJJJ-MM-TT.json kopiert. Die
    /// letzten 30 Stände bleiben liegen – ein versehentlich geleerter
    /// Kommentar lässt sich so auch Tage später noch zurückholen.
    /// </summary>
    private static void DailyBackup(string name, string file)
    {
        if (!BackedUp.Contains(name) || !File.Exists(file)) return;
        try
        {
            var dir = Path.Combine(Directory, "backup");
            System.IO.Directory.CreateDirectory(dir);
            var stem = Path.GetFileNameWithoutExtension(name);
            var target = Path.Combine(dir, $"{stem}-{DateTime.Now:yyyy-MM-dd}.json");
            if (File.Exists(target)) return;

            File.Copy(file, target);
            foreach (var old in System.IO.Directory.GetFiles(dir, $"{stem}-????-??-??.json")
                         .OrderByDescending(f => f).Skip(BackupDays))
            {
                File.Delete(old);
            }
        }
        catch (Exception err)
        {
            Log.Line($"backup({name}) FEHLER: {err.Message}");
        }
    }

    /// <summary>Wie <see cref="Write"/>, aber Fehler als Ergebnis statt Ausnahme – für die Oberfläche.</summary>
    public static JsonObject TryWrite(string name, JsonNode? value, string label)
    {
        try
        {
            Write(name, value);
            return new JsonObject { ["ok"] = true };
        }
        catch (Exception err)
        {
            Log.Line($"{label} FEHLER: {err.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = err.Message };
        }
    }
}

/// <summary>Mini-Diagnoselog in debug.log – kappt sich selbst.</summary>
public static class Log
{
    private static readonly object Gate = new();

    public static void Line(string message)
    {
        try
        {
            lock (Gate)
            {
                var file = Path.Combine(Store.Directory, "debug.log");
                if (File.Exists(file) && new FileInfo(file).Length > 128 * 1024)
                {
                    var text = File.ReadAllText(file, Encoding.UTF8);
                    File.WriteAllText(file, text[^Math.Min(text.Length, 32 * 1024)..], Encoding.UTF8);
                }
                File.AppendAllText(file, $"{DateTime.UtcNow:yyyy-MM-ddTHH:mm:ss.fffZ} {message}\n", new UTF8Encoding(false));
            }
        }
        catch
        {
            // Diagnose darf nie die App stören.
        }
    }
}
