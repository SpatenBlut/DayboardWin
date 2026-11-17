using System.Text;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Dateien und Ordner im KI-Chat. Die Oberfläche hängt nur Pfade an eine Nachricht
/// ({ role, content, paths: [{ path, name, kind }] }); den Inhalt liest erst das Modell.
///
/// Claude bekommt dafür die Lese-Werkzeuge der CLI (Read, Glob, Grep), beschränkt auf die
/// angehängten Ordner – so gehen auch grosse Ordner, Claude schaut nur an, was es braucht.
/// Die anderen Modelle haben keine Werkzeuge: Kleine Textdateien kommen als Text in die
/// Nachricht, Ordner und grosse Dateien nur als Hinweis.
/// </summary>
internal static class ChatPaths
{
    private const int MaxPerChat = 40;
    private const int MaxInlineBytes = 200_000;
    private const int MaxInlineTotal = 400_000;

    /// <summary>Die gültigen Pfade einer Nachricht: absolut und noch vorhanden.</summary>
    public static List<(string Path, bool Folder)> Of(JsonNode? message) =>
        (message?["paths"] as JsonArray ?? [])
            .Select(p => p.Str("path"))
            .Where(p => p.Length is > 3 and < 1000 && Path.IsPathFullyQualified(p) && !p.StartsWith(@"\\", StringComparison.Ordinal))
            .Select(p => (Path: Path.GetFullPath(p), Folder: Directory.Exists(p)))
            .Where(p => p.Folder || File.Exists(p.Path))
            .DistinctBy(p => p.Path, StringComparer.OrdinalIgnoreCase)
            .Take(MaxPerChat)
            .ToList();

    public static bool Any(JsonArray messages) => messages.Any(m => Of(m).Count > 0);

    /// <summary>Angaben für die Oberfläche: Name und Art. Unbekanntes fällt weg.</summary>
    public static JsonArray Describe(IEnumerable<string> paths)
    {
        var list = new JsonArray();
        foreach (var path in paths.Where(p => p.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase))
        {
            var folder = Directory.Exists(path);
            if (!folder && !File.Exists(path)) continue;
            var name = Path.GetFileName(path.TrimEnd('\\', '/'));
            list.Add(new JsonObject
            {
                ["path"] = path,
                ["name"] = name.Length > 0 ? name : path,
                ["kind"] = folder ? "folder" : "file",
                ["size"] = folder ? null : JsonValue.Create(new FileInfo(path).Length)
            });
        }
        return list;
    }

    /// <summary>Ordner, die Claude lesen darf: die angehängten Ordner und die Ordner der angehängten Dateien.</summary>
    public static List<string> FoldersForClaude(JsonArray messages) =>
        messages.SelectMany(Of)
            .Select(p => p.Folder ? p.Path : Path.GetDirectoryName(p.Path) ?? "")
            .Where(p => p.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

    /// <summary>Zeile im Text der Nachricht für Claude: welche Pfade angehängt sind.</summary>
    public static string ForClaude(JsonNode? message)
    {
        var paths = Of(message);
        if (paths.Count == 0) return "";
        var text = new StringBuilder("\n\n[Attached by the user – read them with your tools:");
        foreach (var (path, folder) in paths) text.Append($"\n- {(folder ? "folder" : "file")}: {path}");
        return text.Append(']').ToString();
    }

    public const string ClaudeInstructions =
        "\n\nThe user can attach files and folders to messages; their paths are listed in the message. " +
        "You have read-only tools for them: Glob to list files, Grep to search contents, Read to open a file (also images and PDFs). " +
        "For a large folder, get an overview first and read only what the question needs. You cannot change, create or run anything.";

    /// <summary>Für Modelle ohne Werkzeuge: kleine Textdateien als Text, alles andere als Hinweis.</summary>
    public static string Inline(JsonNode? message, ref int budget)
    {
        var paths = Of(message);
        if (paths.Count == 0) return "";
        var text = new StringBuilder();
        foreach (var (path, folder) in paths)
        {
            var name = Path.GetFileName(path.TrimEnd('\\'));
            if (folder)
            {
                text.Append($"\n\n[Folder attached: {name} – this model cannot read folders, only Claude can.]");
                continue;
            }
            var content = ReadText(path, Math.Min(MaxInlineBytes, budget));
            if (content is null)
            {
                text.Append($"\n\n[File attached: {name} – too large or not a text file, its content is not included.]");
                continue;
            }
            budget -= content.Length;
            text.Append($"\n\n<file name=\"{name}\">\n{content}\n</file>");
        }
        return text.ToString();
    }

    public static int InlineBudget => MaxInlineTotal;

    private static string? ReadText(string path, int limit)
    {
        try
        {
            var info = new FileInfo(path);
            if (info.Length > limit) return null;
            var bytes = File.ReadAllBytes(path);
            if (bytes.AsSpan().Contains((byte)0)) return null; // binär
            return new UTF8Encoding(false).GetString(bytes);
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }
}
