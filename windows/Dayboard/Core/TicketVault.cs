using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Eigener Obsidian-Vault der Ticket-KI: ein Ordner bei den Daten des HUB
/// (ticket-ai\vault), den man in Obsidian öffnen kann. Die KI liest die Notizen nur –
/// der HUB schreibt, ändert und löscht dort nichts ausser dem leeren Grundgerüst.
/// Der Schalter in den Einstellungen (config.json „ticketVault“) ist standardmässig an;
/// aus heisst: nicht mehr lesen, die Dateien bleiben liegen.
/// </summary>
public static partial class TicketVault
{
    public const string SpaceName = "Obsidian";
    private const long MaxFileBytes = 2_000_000;
    private const int MaxFiles = 20_000;

    public static string Folder => Path.Combine(Store.Directory, "ticket-ai", "vault");

    public static bool Enabled => ConfigService.Load().Bool(true, "ticketVault");

    /// <summary>Legt den Ordner an; mit „.obsidian“ erkennt Obsidian ihn als Vault. Vorhandenes bleibt unberührt.</summary>
    public static void EnsureCreated() => Directory.CreateDirectory(Path.Combine(Folder, ".obsidian"));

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
