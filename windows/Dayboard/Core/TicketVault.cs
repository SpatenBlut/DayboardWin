using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Wissensdatenbank der KI: ein Ordner mit Markdown-Notizen, zum Beispiel ein Obsidian-Vault. Aus, bis man
/// sie unter Einstellungen → Wissensdatenbank einschaltet. Sie hat zwei Teile:
/// - Deine Ordner: Die KI liest sie nur, und nur die, die du erlaubst (<see cref="MayRead"/>). Der HUB trägt dort
///   nur nach, was du auf einem anderen PC geändert hast (<see cref="UpdateNote"/>).
/// - Der Ordner „AI“: Er gehört der KI. Dort schreibt, ändert und löscht sie Notizen
///   selbst (<see cref="WriteAi"/>, <see cref="DeleteAi"/>), und der HUB legt unter
///   AI\tickets die Verläufe deiner Tickets ab (<see cref="TicketArchive"/>).
/// Jeder Schreibweg führt über <see cref="Resolve"/>: ausserhalb von „AI“ scheitert er.
/// Aus (config.json „ticketVault“) heisst: nicht mehr lesen und schreiben, die Dateien bleiben liegen.
/// Alles, was die KI lesen darf, gehört mit dem Team-Sync zum privaten Profil (<see cref="NoteSync"/>).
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

    /// <summary>Eigener Ordner des HUB, solange kein anderer gewählt ist.</summary>
    public static string DefaultFolder => Path.Combine(Store.Directory, "ticket-ai", "vault");

    /// <summary>Der in den Einstellungen gewählte Ordner (config.json „ticketVaultPath“), ohne Eintrag der des HUB.</summary>
    public static string Folder => FolderFor(ConfigService.Load().Str("ticketVaultPath"));

    private static string FolderFor(string chosen) =>
        chosen.Trim().Length > 0 ? Path.GetFullPath(Environment.ExpandEnvironmentVariables(chosen.Trim())) : DefaultFolder;

    public static string AiFolder => Path.Combine(Folder, AiName);

    public static bool Enabled => ConfigService.Load().Bool(false, "ticketVault");

    /// <summary>Gehört die Wissensdatenbank zum Profil auf dem Sync-Server? null: noch nicht entschieden, dann geht nichts hinauf.</summary>
    public static bool? SyncAllowed => ConfigService.Load() is var config && config.Bool(false, "ticketVault") && config["ticketVaultSync"] is not null
        ? config.Bool(false, "ticketVaultSync")
        : null;

    /// <summary>
    /// Einmalig nach dem Update auf 3.20. Bis dahin war die Wissensdatenbank immer an und nahm ungefragt den
    /// Obsidian-Vault in Dokumente. Wer sie so benutzt, behält sie, nur steht der Ordner jetzt in den Einstellungen.
    /// Ob sie zum Profil auf dem Sync-Server gehört, fragt der Assistent nach dem Beitritt (setup-wizard.js).
    /// </summary>
    public static void MigrateSettings()
    {
        var saved = Store.ReadObject(Store.ConfigFile);
        if (saved.Count == 0 || saved.ContainsKey("ticketVaultSync")) return;
        var folder = saved.Str("ticketVaultPath").Trim();
        var obsidian = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Obsidian Vault");
        var chosen = folder.Length > 0;
        if (!chosen && Directory.Exists(Path.Combine(obsidian, ".obsidian"))) folder = obsidian;
        var used = saved.Bool(true, "ticketVault") && (chosen || Directory.Exists(Path.Combine(FolderFor(folder), AiName)));
        var config = ConfigService.Load();
        config["ticketVault"] = used;
        config["ticketVaultPath"] = used ? folder : "";
        config["ticketVaultSync"] = null;
        ConfigService.Save(config);
        Log.Line($"wissensdatenbank: Einstellung übernommen ({(used ? "an" : "aus")})");
    }

    /* ------------------------------------------------------- erlaubte ordner */

    /// <summary>Oberste Ordner, die die KI lesen darf (config.json „ticketVaultFolders“, „“ = Notizen ohne Ordner). null = alle.</summary>
    private static HashSet<string>? Allowed() => ConfigService.Load()["ticketVaultFolders"] is JsonArray list
        ? list.Select(x => x.Str()).ToHashSet(StringComparer.OrdinalIgnoreCase)
        : null;

    /// <summary>Darf die KI das lesen? path: Notiz im Vault, mit isFolder ein Ordner. Der Ordner „AI“ gehört ihr, der geht immer.</summary>
    private static bool MayRead(HashSet<string>? allowed, string path, bool isFolder = false)
    {
        if (allowed is null) return true;
        var slash = path.IndexOf('/');
        var top = slash >= 0 ? path[..slash] : isFolder ? path : "";
        return top.Equals(AiName, StringComparison.OrdinalIgnoreCase) || allowed.Contains(top);
    }

    /// <summary><see cref="MayRead"/> mit dem jetzigen Stand der Einstellungen, für viele Notizen hintereinander.</summary>
    internal static Func<string, bool> Reader()
    {
        var allowed = Allowed();
        return path => MayRead(allowed, path);
    }

    /// <summary>Was freigegeben ist, als Text zum Vergleichen.</summary>
    internal static string Scope => Allowed() is { } allowed ? string.Join('\n', allowed.Select(x => x.ToLowerInvariant()).Order(StringComparer.Ordinal)) + "\n" : "*";

    private static List<string> TopFolders(DirectoryInfo root) => !root.Exists ? [] : root
        .EnumerateDirectories("*", new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = Walk.AttributesToSkip })
        .Select(d => d.Name)
        .Where(name => !name.StartsWith('.') && !name.Equals(AiName, StringComparison.OrdinalIgnoreCase))
        .Order(StringComparer.CurrentCultureIgnoreCase).Take(200).ToList();

    /// <summary>
    /// Die obersten Ordner zur Auswahl in den Einstellungen, ohne Verstecktes, samt Anzahl Notizen:
    /// { folders: [{ name, notes }], ai, loose, solved }. chosen: das noch nicht gespeicherte Feld.
    /// </summary>
    public static JsonObject Overview(string chosen)
    {
        var root = new DirectoryInfo(FolderFor(chosen));
        int Count(string folder) => new DirectoryInfo(Path.Combine(root.FullName, folder)) is { Exists: true } dir
            ? dir.EnumerateFiles("*.md", Walk).Take(MaxFiles).Count(f => !Path.GetRelativePath(root.FullName, f.FullName).Split(Path.DirectorySeparatorChar).Any(part => part.StartsWith('.')))
            : 0;
        return new JsonObject
        {
            ["folders"] = new JsonArray(TopFolders(root).Select(name => (JsonNode?)new JsonObject { ["name"] = name, ["notes"] = Count(name) }).ToArray()),
            ["ai"] = Count(AiName),
            ["loose"] = root.Exists ? root.EnumerateFiles("*.md").Count(f => !f.Name.StartsWith('.')) : 0,
            ["solved"] = TicketMemory.Solved().Count
        };
    }

    /// <summary>Ordner, die die KI ausser ihrem eigenen lesen darf, so wie es sie gerade gibt.</summary>
    internal static List<string> ReadableFolders()
    {
        if (!Enabled) return [];
        try
        {
            var allowed = Allowed();
            return TopFolders(new DirectoryInfo(Folder)).Where(name => MayRead(allowed, name, isFolder: true)).ToList();
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    private static readonly object WriteGate = new();

    private const string AiReadme =
        "# AI\n\n" +
        "Dieser Ordner gehört dem AI Chat des HUB. Er liest und schreibt hier selbst. Deine eigenen Ordner liest er nur, und nur die freigegebenen (siehe unten).\n\n" +
        "## Aufbau\n\n" +
        "- `memory.md`: Dauerhaftes Gedächtnis. Steht bei jeder Antwort im Kontext, darum kurz halten: eine Zeile je Regel oder Fakt.\n" +
        "- `tickets/<KEY>.md`: Verlauf eines Tickets. Der HUB schreibt die Datei bei jeder Änderung im Ticket neu. Nur der Abschnitt „Was ich gemacht habe“ bleibt stehen.\n" +
        "- Alles andere legt die KI selbst an, zum Beispiel `people/<Name>.md` oder `solutions/<Thema>.md`. Ein Thema je Datei, der Dateiname sagt, worum es geht.\n\n" +
        "## Regeln für Notizen\n\n" +
        "- Kurz und sachlich, Fakten statt Erzählung, mit Datum (JJJJ-MM-TT) und Ticketnummer, wo es eine gibt.\n" +
        "- „Ich“ in den Ticket-Verläufen ist der Agent, dem dieser Vault gehört.\n" +
        "- Keine Passwörter, Tokens oder Schlüssel.\n";

    private const string FoldersHeading = "## Ordner, die die KI lesen darf";
    private static string _foldersWritten = "";

    private const string AiMemoryStart =
        "# Gedächtnis\n\n" +
        "Was die Ticket-KI dauerhaft wissen soll: Vorgaben, Gewohnheiten, feste Fakten. Eine Zeile je Punkt.\n";

    /// <summary>
    /// Legt an, was fehlt: in einem gewählten Ordner nur „AI“. Der eigene Ordner des HUB bekommt dazu zwei leere
    /// Ordner für deine Notizen und „.obsidian“, damit Obsidian ihn als Vault erkennt.
    /// </summary>
    public static void EnsureCreated()
    {
        Directory.CreateDirectory(AiFolder);
        MigrateOldVault();
        string[] own = string.Equals(Path.GetFullPath(Folder), Path.GetFullPath(DefaultFolder), StringComparison.OrdinalIgnoreCase) ? [".obsidian", "Work", "Wissen"] : [];
        foreach (var name in own.Append(Path.Combine(AiName, "tickets"))) Directory.CreateDirectory(Path.Combine(Folder, name));
        WriteIfMissing(Path.Combine(AiFolder, "README.md"), AiReadme);
        WriteIfMissing(Path.Combine(Folder, MemoryNote), AiMemoryStart);
        ListFolders();
    }

    /// <summary>
    /// In der README stehen die freigegebenen Ordner zum Nachlesen. Festgelegt werden sie nur in den Einstellungen:
    /// Stünde die Regel selbst hier, könnte die KI sich weitere Ordner freigeben, denn im Ordner AI schreibt sie.
    /// </summary>
    private static void ListFolders()
    {
        var names = ReadableFolders();
        if (MayRead(Allowed(), "")) names.Add("(Notizen ohne Ordner)");
        var section = $"{FoldersHeading}\n\nNur lesen, nie ändern. Festgelegt in den Einstellungen des HUB unter „Wissensdatenbank“, eine Änderung hier bewirkt nichts.\n\n" +
            (names.Count > 0 ? string.Concat(names.Select(name => $"- {name}\n")) : "- keine\n");
        var file = Path.Combine(AiFolder, "README.md");
        if (_foldersWritten == file + section && File.Exists(file)) return;
        try
        {
            var text = File.ReadAllText(file).Replace("\r\n", "\n");
            var at = text.IndexOf(FoldersHeading, StringComparison.Ordinal);
            var next = at < 0 ? -1 : text.IndexOf("\n## ", at, StringComparison.Ordinal);
            var changed = at < 0 ? $"{text.TrimEnd('\n')}\n\n{section}" : text[..at] + section + (next < 0 ? "" : text[next..]);
            if (changed != text) lock (WriteGate) Put(file, changed.TrimEnd('\n'));
            _foldersWritten = file + section;
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            Log.Line($"vault: README nicht nachgeführt ({err.GetType().Name})");
        }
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
        if (!Enabled) throw new Exception(L.T("Die Wissensdatenbank ist ausgeschaltet. Einschalten kannst du sie unter Einstellungen → Wissensdatenbank."));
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
            if (append && File.Exists(file))
            {
                var before = File.ReadAllText(file).Replace("\r\n", "\n").TrimEnd('\n');
                body = before.Length > 0 ? $"{before}\n{body}" : body;
            }
            if (body.Length > MaxAiNoteChars) throw new Exception(L.F("Die Notiz {0} würde zu gross.", relative));
            Put(file, body);
        }
        return RelativeOf(file);
    }

    private static void Put(string file, string body)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var tmp = file + ".tmp";
        File.WriteAllText(tmp, body + "\n", new UTF8Encoding(false));
        File.Move(tmp, file, overwrite: true);
    }

    /* --------------------------------------------------- abgleich (NoteSync) */

    /// <summary>Text einer Notiz zum Vergleichen und Abgleichen: gleiche Zeilenenden, ohne Leerzeilen am Rand.</summary>
    internal static string Normalize(string text) => text.Replace("\r\n", "\n").Trim('\n');

    /// <summary>Das leere Gedächtnis, wie es <see cref="EnsureCreated"/> anlegt.</summary>
    internal static string EmptyMemory => Normalize(AiMemoryStart);

    private static readonly HashSet<string> Unsuitable = new(StringComparer.OrdinalIgnoreCase);
    private static readonly HashSet<string> Suitable = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Alle Notizen, die die KI lesen darf, ohne die README, die jeder PC selbst führt. Pfade ab dem Vault
    /// („AI/people/Max.md“, „Work/vpn.md“). TooBig: passt nicht ins Profil.
    /// </summary>
    internal static List<(string Path, FileInfo File, bool TooBig)> SharedNotes()
    {
        EnsureCreated();
        var mayRead = Reader();
        var root = Folder;
        var notes = new List<(string, FileInfo, bool)>();
        foreach (var file in new DirectoryInfo(root).EnumerateFiles("*.md", Walk).Take(MaxFiles))
        {
            var path = Path.GetRelativePath(root, file.FullName).Replace('\\', '/');
            if (path.Equals($"{AiName}/README.md", StringComparison.OrdinalIgnoreCase) || path.StartsWith('.') || !mayRead(path) || Unsuitable.Contains(file.FullName)) continue;
            if (!Suitable.Contains(file.FullName))
            {
                // Namen, die der HUB selbst nicht schreiben würde, liessen sich auf dem anderen PC nicht anlegen.
                try { Resolve(path, aiOnly: false); Suitable.Add(file.FullName); }
                catch (Exception) { Unsuitable.Add(file.FullName); continue; }
            }
            notes.Add((path, file, file.Length > MaxAiNoteChars * 3L));
        }
        return notes;
    }

    /// <summary>
    /// Nur für den Abgleich mit den eigenen anderen PCs, nie für die KI: eine Notiz in einem Zug lesen und ändern, damit
    /// der HUB dazwischen nichts hineinschreibt. change bekommt den Text (null: es gibt sie nicht) und liefert den neuen;
    /// null heisst löschen. Gelöschtes landet in „.trash“ im Vault, dem Papierkorb von Obsidian.
    /// </summary>
    internal static void UpdateNote(string path, Func<string?, string?> change)
    {
        var file = Resolve(path, aiOnly: false);
        lock (WriteGate)
        {
            var before = File.Exists(file) ? Normalize(File.ReadAllText(file)) : null;
            var after = change(before);
            if (after == before) return;
            if (after is not null)
            {
                Put(file, after);
                return;
            }
            var trash = Path.Combine(Folder, ".trash", RelativeOf(file).Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(trash)!);
            File.Move(file, trash, overwrite: true);
        }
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
        if (!MayRead(Allowed(), RelativeOf(file))) throw new Exception(L.F("{0} ist für die KI nicht freigegeben.", relative));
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
        var allowed = Allowed();
        if (RelativeOf(dir.FullName) is var top && top != "." && !MayRead(allowed, top, isFolder: true)) throw new Exception(L.F("{0} ist für die KI nicht freigegeben.", relative));
        if (!dir.Exists) throw new Exception(L.F("Den Ordner {0} gibt es nicht.", relative));
        var lines = dir.EnumerateFileSystemInfos("*", Walk)
            .Where(e => e is DirectoryInfo || e.Extension.Equals(".md", StringComparison.OrdinalIgnoreCase))
            .Select(e => (Path: Path.GetRelativePath(Folder, e.FullName).Replace('\\', '/'), Entry: e))
            .Where(e => !e.Path.Split('/').Any(part => part.StartsWith('.')) && MayRead(allowed, e.Path, e.Entry is DirectoryInfo))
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

    /// <summary>Alle Notizen, die die KI lesen darf, samt Kennung des Stands – ändert sich die, wird neu gelesen.</summary>
    internal static (string Signature, List<FileInfo> Files) Scan()
    {
        var allowed = Allowed();
        var files = new DirectoryInfo(Folder).EnumerateFiles("*.md", Walk)
            .Where(f => Relative(f) is var path && !path.Split('/').Any(part => part.StartsWith('.')) && MayRead(allowed, path) && f.Length <= MaxFileBytes)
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
