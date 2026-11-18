namespace Dayboard.Core;

/// <summary>
/// Eigenes Hintergrundbild: eine Kopie im Datenordner (Unterordner „wallpaper“), die die
/// Oberfläche über https://wall.dayboard/ lädt. Das Bild gehört dem Nutzer und bleibt auf
/// diesem PC – es wird nie mit der App ausgeliefert oder hochgeladen.
/// </summary>
public static class Wallpaper
{
    public const string Host = "wall.dayboard";
    private static readonly string[] Extensions = [".jpg", ".jpeg", ".png", ".webp"];
    private const long MaxBytes = 40 * 1024 * 1024;

    private static string Folder => Store.PathOf("wallpaper");

    public static string EnsureFolder()
    {
        System.IO.Directory.CreateDirectory(Folder);
        return Folder;
    }

    /// <summary>Kopiert das Bild und gibt den neuen Dateinamen zurück (neuer Name je Wahl, damit nichts aus dem Cache kommt).</summary>
    public static string Set(string source)
    {
        var ext = Path.GetExtension(source).ToLowerInvariant();
        if (!Extensions.Contains(ext)) throw new Exception("Nur JPG, PNG oder WebP.");
        if (new FileInfo(source).Length > MaxBytes) throw new Exception("Das Bild ist grösser als 40 MB.");
        EnsureFolder();
        var name = $"wallpaper-{DateTime.Now:yyyyMMddHHmmss}{ext}";
        File.Copy(source, Path.Combine(Folder, name), overwrite: true);
        foreach (var old in System.IO.Directory.GetFiles(Folder))
            if (!string.Equals(Path.GetFileName(old), name, StringComparison.OrdinalIgnoreCase)) TryDelete(old);
        Log.Line($"wallpaper: {Path.GetFileName(source)} übernommen");
        return name;
    }

    public static void Clear()
    {
        if (!System.IO.Directory.Exists(Folder)) return;
        foreach (var file in System.IO.Directory.GetFiles(Folder)) TryDelete(file);
        Log.Line("wallpaper: entfernt");
    }

    private static void TryDelete(string file)
    {
        try { File.Delete(file); }
        catch (IOException) { /* noch geöffnet – beim nächsten Wechsel */ }
    }
}
