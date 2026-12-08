using System.Text;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Eigener Obsidian-Vault der Ticket-KI: ein Ordner bei den Daten des HUB
/// (ticket-ai\vault), den man in Obsidian öffnen kann. Er hat zwei Teile:
/// - Deine Ordner (Work, Wissen und alles andere): Die KI liest sie nur. Der HUB schreibt,
///   ändert und löscht dort nichts ausser dem leeren Grundgerüst.
/// - Der Ordner „AI“: Er gehört der KI. Dort schreibt, ändert und löscht sie Notizen
///   selbst (<see cref="WriteAi"/>, <see cref="DeleteAi"/>), und der HUB legt unter
///   AI\tickets die Verläufe deiner Tickets ab (<see cref="TicketArchive"/>).
/// Jeder Schreibweg führt über <see cref="Resolve"/>: ausserhalb von „AI“ scheitert er.
/// Der Schalter in den Einstellungen (config.json „ticketVault“) ist standardmässig an;
/// aus heisst: nicht mehr lesen und schreiben, die Dateien bleiben liegen.
/// </summary>
public static partial class TicketVault
{
    public const string SpaceName = "Obsidian";
    public const string AiName = "AI";
    public const string MemoryNote = "AI/memory.md";
    public const string TicketsFolder = "AI/tickets";
    private const long MaxFileBytes = 2_000_000;
    private const int MaxFiles = 20_000;
    private const int MaxAiNoteChars = 200_000;
    private const int MaxListed = 300;

    /// <summary>Eigener Ordner des HUB, solange kein Vault gewählt ist und kein Obsidian-Vault in Dokumente liegt.</summary>
    public static string DefaultFolder => Path.Combine(Store.Directory, "ticket-ai", "vault");

    /// <summary>
    /// Der Vault: der in den Einstellungen gewählte Ordner (config.json „ticketVaultPath“). Ohne Eintrag der
    /// Obsidian-Vault in Dokumente (Documents\Obsidian Vault, falls er existiert), sonst der Ordner des HUB.
    /// </summary>
    public static string Folder
    {
        get
        {
            var chosen = ConfigService.Load().Str("ticketVaultPath").Trim();
            if (chosen.Length > 0) return Path.GetFullPath(Environment.ExpandEnvironmentVariables(chosen));
            var obsidian = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Obsidian Vault");
            return Directory.Exists(Path.Combine(obsidian, ".obsidian")) ? obsidian : DefaultFolder;
        }
    }

    public static string AiFolder => Path.Combine(Folder, AiName);

    public static bool Enabled => ConfigService.Load().Bool(true, "ticketVault");

    private static readonly object WriteGate = new();

    private const string AiReadme =
        "# AI\n\n" +
        "Dieser Ordner gehört dem AI Chat des HUB. Er liest und schreibt hier selbst. Deine eigenen Ordner (Work, Wissen …) liest er nur.\n\n" +
        "## Aufbau\n\n" +
        "- `memory.md`: Dauerhaftes Gedächtnis. Steht bei jeder Antwort im Kontext, darum kurz halten: eine Zeile je Regel oder Fakt.\n" +
        "- `tickets/<KEY>.md`: Verlauf eines Tickets. Der HUB schreibt die Datei bei jeder Änderung im Ticket neu. Nur der Abschnitt „Was ich gemacht habe“ bleibt stehen.\n" +
        "- Alles andere legt die KI selbst an, zum Beispiel `people/<Name>.md` oder `solutions/<Thema>.md`. Ein Thema je Datei, der Dateiname sagt, worum es geht.\n\n" +
        "## Regeln für Notizen\n\n" +
        "- Kurz und sachlich, Fakten statt Erzählung, mit Datum (JJJJ-MM-TT) und Ticketnummer, wo es eine gibt.\n" +
        "- „Ich“ in den Ticket-Verläufen ist der Agent, dem dieser Vault gehört.\n" +
        "- Keine Passwörter, Tokens oder Schlüssel.\n";

    private const string AiMemoryStart =
        "# Gedächtnis\n\n" +
        "Was die Ticket-KI dauerhaft wissen soll: Vorgaben, Gewohnheiten, feste Fakten. Eine Zeile je Punkt.\n";

    /// <summary>Legt das Grundgerüst an; mit „.obsidian“ erkennt Obsidian den Ordner als Vault. Vorhandenes bleibt unberührt.</summary>
    public static void EnsureCreated()
    {
        Directory.CreateDirectory(Path.Combine(Folder, ".obsidian"));
        MigrateOldVault();
        foreach (var name in new[] { "Work", "Wissen", AiName, Path.Combine(AiName, "tickets") })
            Directory.CreateDirectory(Path.Combine(Folder, name));
        WriteIfMissing(Path.Combine(AiFolder, "README.md"), AiReadme);
        WriteIfMissing(Path.Combine(Folder, MemoryNote), AiMemoryStart);
    }

    /// <summary>
    /// Wechselt der Vault vom Ordner des HUB in einen anderen (zum Beispiel deinen Obsidian-Vault), werden die
    /// bisherigen Notizen der KI einmal dorthin kopiert: Gedächtnis, Ticket-Verläufe, eigene Notizen und alles,
    /// was im alten Ordner sonst lag. Vorhandene Dateien im neuen Vault bleiben unberührt, im alten wird nichts
    /// gelöscht. Danach markiert „.migrated“ den alten Ordner, damit nichts erneut kopiert wird.
    /// </summary>
    private static void MigrateOldVault()
    {
        try
        {
            var old = Path.GetFullPath(DefaultFolder);
            var target = Path.GetFullPath(Folder);
            var marker = Path.Combine(old, ".migrated");
            if (string.Equals(old, target, StringComparison.OrdinalIgnoreCase) || !Directory.Exists(old) || File.Exists(marker)) return;

            var copied = 0;
            foreach (var file in Directory.EnumerateFiles(old, "*", SearchOption.AllDirectories))
            {
                var relative = Path.GetRelativePath(old, file);
                if (relative.StartsWith(".obsidian", StringComparison.OrdinalIgnoreCase) || relative == ".migrated") continue;
                var destination = Path.Combine(target, relative);
                if (File.Exists(destination)) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                File.Copy(file, destination);
                copied++;
            }
            File.WriteAllText(marker, $"Nach {target} kopiert am {DateTime.Now:yyyy-MM-dd HH:mm}. Dieser Ordner wird nicht mehr benutzt.\n", new UTF8Encoding(false));
            Log.Line($"ticket-vault: {copied} Datei(en) in {target} übernommen");
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            Log.Line($"ticket-vault: Übernahme in den neuen Vault nicht fertig ({err.Message}), nächster Versuch beim nächsten Start");
        }
    }

    private static void WriteIfMissing(string file, string text)
    {
        try
        {
            if (!File.Exists(file)) File.WriteAllText(file, text, new UTF8Encoding(false));
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            Log.Line($"vault: {Path.GetFileName(file)} nicht anlegbar ({err.GetType().Name})");
        }
    }

    /* ------------------------------------------------------- lesen und schreiben */

    /// <summary>
    /// Pfad im Vault („AI/people/Max.md“) zur Datei auf der Platte. Abgewiesen wird alles,
    /// was aus dem Vault hinausführt, versteckt ist oder über eine Verknüpfung läuft; mit
    /// aiOnly auch alles ausserhalb von „AI“.
    /// </summary>
    internal static string Resolve(string relative, bool aiOnly, bool note = true)
    {
        var parts = relative.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (parts.Length == 0 && !note && !aiOnly) return Folder;
        var invalid = Path.GetInvalidFileNameChars();
        if (parts.Length == 0 || parts.Length > 8 || parts.Any(p => p.StartsWith('.') || p.EndsWith('.') || p.Length > 120 || p.IndexOfAny(invalid) >= 0))
            throw new Exception(L.F("Ungültiger Pfad im Vault: {0}", relative));
        if (aiOnly && !parts[0].Equals(AiName, StringComparison.OrdinalIgnoreCase))
            throw new Exception(L.F("Die KI schreibt nur im Ordner {0}. {1} gehört dir.", AiName, relative));
        if (aiOnly && parts.Length < 2) throw new Exception(L.F("Es fehlt der Name der Notiz in {0}.", AiName));
        if (note && !parts[^1].EndsWith(".md", StringComparison.OrdinalIgnoreCase)) parts[^1] += ".md";

        var root = Path.GetFullPath(Folder);
        var full = Path.GetFullPath(Path.Combine([root, .. parts]));
        if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new Exception(L.F("Ungültiger Pfad im Vault: {0}", relative));
        // Eine Verknüpfung im Vault könnte sonst auf einen Ordner ausserhalb zeigen.
        for (var dir = new DirectoryInfo(note ? Path.GetDirectoryName(full)! : full); dir is not null && dir.FullName.Length > root.Length; dir = dir.Parent)
        {
            if (dir.Exists && dir.Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new Exception(L.F("Ungültiger Pfad im Vault: {0}", relative));
        }
        if (note && File.Exists(full) && File.GetAttributes(full).HasFlag(FileAttributes.ReparsePoint)) throw new Exception(L.F("Ungültiger Pfad im Vault: {0}", relative));
        return full;
    }

    private static void RequireEnabled()
    {
        if (!Enabled) throw new Exception(L.T("Der Vault ist in den Einstellungen ausgeschaltet."));
        EnsureCreated();
    }

    /// <summary>Notiz im Ordner „AI“ schreiben: ersetzen oder unten anhängen. Liefert den Pfad im Vault.</summary>
    public static string WriteAi(string relative, string text, bool append)
    {
        RequireEnabled();
        var file = Resolve(relative, aiOnly: true);
        var body = text.Replace("\r\n", "\n").Trim('\n');
        if (body.Trim().Length == 0) throw new Exception(L.T("Die Notiz ist leer."));
        lock (WriteGate)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            if (append && File.Exists(file))
            {
                var before = File.ReadAllText(file).Replace("\r\n", "\n").TrimEnd('\n');
                body = before.Length > 0 ? $"{before}\n{body}" : body;
            }
            if (body.Length > MaxAiNoteChars) throw new Exception(L.F("Die Notiz {0} würde zu gross.", relative));
            var tmp = file + ".tmp";
            File.WriteAllText(tmp, body + "\n", new UTF8Encoding(false));
            File.Move(tmp, file, overwrite: true);
        }
        return RelativeOf(file);
    }

    /// <summary>Notiz im Ordner „AI“ löschen. Das Grundgerüst (README, memory) bleibt.</summary>
    public static string DeleteAi(string relative)
    {
        RequireEnabled();
        var file = Resolve(relative, aiOnly: true);
        var name = RelativeOf(file);
        if (name.Equals(MemoryNote, StringComparison.OrdinalIgnoreCase) || name.Equals($"{AiName}/README.md", StringComparison.OrdinalIgnoreCase))
            throw new Exception(L.F("{0} gehört zum Grundgerüst und bleibt. Der Inhalt lässt sich ersetzen.", name));
        lock (WriteGate)
        {
            if (!File.Exists(file)) throw new Exception(L.F("Die Notiz {0} gibt es nicht.", name));
            File.Delete(file);
        }
        return name;
    }

    /// <summary>Eine Notiz aus dem ganzen Vault lesen, so wie sie dasteht.</summary>
    public static string ReadNote(string relative)
    {
        RequireEnabled();
        var file = Resolve(relative, aiOnly: false);
        if (!File.Exists(file)) throw new Exception(L.F("Die Notiz {0} gibt es nicht.", relative));
        if (new FileInfo(file).Length > MaxFileBytes) throw new Exception(L.F("Die Notiz {0} ist zu gross.", relative));
        return File.ReadAllText(file);
    }

    /// <summary>Das Gedächtnis der KI für den Kontext, ohne die Kopfzeilen des Grundgerüsts. Leer, wenn noch nichts drinsteht.</summary>
    public static string Memory(int maxChars)
    {
        try
        {
            if (!Enabled) return "";
            var file = Path.Combine(Folder, MemoryNote);
            if (!File.Exists(file)) return "";
            var text = File.ReadAllText(file).Replace("\r\n", "\n").Replace(AiMemoryStart, "").Trim();
            // Das Neueste steht unten: Ist die Datei zu lang, fällt das Älteste weg.
            return text.Length <= maxChars ? text : "… " + text[^maxChars..];
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            return "";
        }
    }

    /// <summary>Ordner und Notizen unter einem Pfad im Vault, eine Zeile je Eintrag (leer = ganz oben).</summary>
    public static string List(string relative)
    {
        RequireEnabled();
        var dir = new DirectoryInfo(Resolve(relative, aiOnly: false, note: false));
        if (!dir.Exists) throw new Exception(L.F("Den Ordner {0} gibt es nicht.", relative));
        var lines = dir.EnumerateFileSystemInfos("*", Walk)
            .Where(e => e is DirectoryInfo || e.Extension.Equals(".md", StringComparison.OrdinalIgnoreCase))
            .Select(e => (Path: Path.GetRelativePath(Folder, e.FullName).Replace('\\', '/'), Entry: e))
            .Where(e => !e.Path.Split('/').Any(part => part.StartsWith('.')))
            .OrderBy(e => e.Path, StringComparer.OrdinalIgnoreCase)
            .Select(e => e.Entry is FileInfo f ? $"{e.Path} ({f.Length:N0} bytes, {f.LastWriteTime:yyyy-MM-dd})" : $"{e.Path}/")
            .ToList();
        if (lines.Count == 0) return "(empty)";
        return string.Join('\n', lines.Take(MaxListed)) + (lines.Count > MaxListed ? $"\n… and {lines.Count - MaxListed} more; list a subfolder to see them" : "");
    }

    private static string RelativeOf(string file) => Path.GetRelativePath(Folder, file).Replace('\\', '/');

    private static readonly EnumerationOptions Walk = new()
    {
        RecurseSubdirectories = true,
        IgnoreInaccessible = true,
        MatchCasing = MatchCasing.CaseInsensitive,
        // Verknüpfungen nicht folgen: gelesen wird nur, was wirklich im Vault liegt.
        AttributesToSkip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint
    };

    /// <summary>Alle Notizen samt Kennung des Stands – ändert sich die, wird neu gelesen.</summary>
    internal static (string Signature, List<FileInfo> Files) Scan()
    {
        var files = new DirectoryInfo(Folder).EnumerateFiles("*.md", Walk)
            .Where(f => !Relative(f).Split('/').Any(part => part.StartsWith('.')) && f.Length <= MaxFileBytes)
            .Take(MaxFiles)
            .OrderBy(f => f.FullName, StringComparer.OrdinalIgnoreCase)
            .ToList();
        var signature = new StringBuilder();
        foreach (var f in files) signature.Append(f.FullName).Append('|').Append(f.Length).Append('|').Append(f.LastWriteTimeUtc.Ticks).Append('\n');
        return (signature.ToString(), files);
    }

    internal static List<KnowledgePage> Read(List<FileInfo> files)
    {
        var pages = new List<KnowledgePage>();
        foreach (var file in files)
        {
            try
            {
                var text = Clean(File.ReadAllText(file.FullName));
                if (text.Length == 0) continue;
                var relative = Relative(file);
                // Der Pfad als Titel: Ordner und Dateiname sagen oft, worum es geht, und zeigen, wo die Notiz liegt.
                var title = relative[..^Path.GetExtension(relative).Length];
                pages.Add(new KnowledgePage($"vault:{relative}", 0, title, SpaceName, "", text));
            }
            catch (Exception err) when (err is IOException or UnauthorizedAccessException)
            {
                // Obsidian schreibt gerade oder die Datei ist gesperrt: beim nächsten Mal.
                Log.Line($"vault: Notiz nicht lesbar ({err.GetType().Name})");
            }
        }
        return pages;
    }

    private static string Relative(FileInfo file) => Path.GetRelativePath(Folder, file.FullName).Replace('\\', '/');

    /// <summary>Obsidian-Markdown für die Suche: ohne Kopfdaten und Einbettungen, Links als Text, Überschriften als eigene Absätze.</summary>
    internal static string Clean(string markdown)
    {
        var text = markdown.Replace("\r\n", "\n").Replace('\r', '\n');
        text = FrontMatter().Replace(text, "");
        text = Embed().Replace(text, "");
        text = ImageLink().Replace(text, "");
        text = WikiLink().Replace(text, m => m.Groups[2].Success ? m.Groups[2].Value : m.Groups[1].Value);
        text = Heading().Replace(text, "\n$1");
        return text.Trim();
    }

    [GeneratedRegex(@"\A---\n.*?\n---[ \t]*(\n|\z)", RegexOptions.Singleline)] private static partial Regex FrontMatter();
    [GeneratedRegex(@"!\[\[[^\]\n]*\]\]")] private static partial Regex Embed();
    [GeneratedRegex(@"!\[[^\]\n]*\]\([^)\n]*\)")] private static partial Regex ImageLink();
    [GeneratedRegex(@"\[\[([^\]|#\n]*)(?:#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]")] private static partial Regex WikiLink();
    [GeneratedRegex(@"(?m)^(#{1,6} )")] private static partial Regex Heading();
}
