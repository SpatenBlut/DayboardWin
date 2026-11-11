using System.Diagnostics;
using Microsoft.Win32;

namespace Dayboard.Core;

/// <summary>Autostart über HKCU\…\Run – erscheint im Task-Manager unter „Autostart“.</summary>
public static class Autostart
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string Name = "HUB";
    // So hiess der Eintrag vor dem HUB – wird beim nächsten Abgleich ersetzt.
    private const string LegacyName = "Dayboard";

    /// <summary>
    /// Pfad, den Windows beim Anmelden startet. Bei einer Velopack-Installation
    /// ist das %LOCALAPPDATA%\Dayboard\current\Dayboard.exe – der Ordner
    /// „current“ bleibt über Updates gleich.
    /// </summary>
    private static string ExePath => Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "Dayboard.exe");

    public static bool IsEnabled()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey);
        return new[] { Name, LegacyName }.Any(n => key?.GetValue(n) is string value && value.Length > 0);
    }

    public static void Set(bool enabled)
    {
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey, writable: true);
            if (enabled) key.SetValue(Name, $"\"{ExePath}\"");
            else key.DeleteValue(Name, throwOnMissingValue: false);
            key.DeleteValue(LegacyName, throwOnMissingValue: false);
            Log.Line($"autostart({enabled}) gesetzt: {ExePath}");
        }
        catch (Exception err)
        {
            Log.Line($"autostart({enabled}) FEHLER: {err.Message}");
        }
    }
}

/// <summary>Öffnet Links im eingestellten Browser (Brave), sonst im Standardbrowser.</summary>
public static class Browser
{
    private static readonly string[] BravePaths =
    {
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"BraveSoftware\Brave-Browser\Application\brave.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"BraveSoftware\Brave-Browser\Application\brave.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"BraveSoftware\Brave-Browser\Application\brave.exe")
    };

    public static bool IsWebUrl(string? url) =>
        url is not null && (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("http://", StringComparison.OrdinalIgnoreCase));

    private static string? Resolve(string setting)
    {
        var wanted = setting.Trim();
        if (wanted.Length == 0) return null;
        if (wanted.Equals("brave", StringComparison.OrdinalIgnoreCase)) return BravePaths.FirstOrDefault(File.Exists);
        return File.Exists(wanted) ? wanted : null;
    }

    public static void Open(string? url)
    {
        if (!IsWebUrl(url)) return;
        var browser = Resolve(ConfigService.Load().Str("browser"));
        if (browser is not null)
        {
            try
            {
                Process.Start(new ProcessStartInfo(browser) { ArgumentList = { url! }, UseShellExecute = false });
                return;
            }
            catch (Exception err)
            {
                Log.Line($"browser \"{browser}\" konnte nicht gestartet werden: {err.Message} – Standardbrowser");
            }
        }
        Process.Start(new ProcessStartInfo(url!) { UseShellExecute = true });
    }

    /// <summary>
    /// Öffnet einen Mail-Entwurf (mailto:) im Standard-Mailprogramm, meist Outlook.
    /// Es wird nichts gesendet – Empfänger, Betreff und Text stehen nur vorausgefüllt da.
    /// </summary>
    public static void ComposeMail(string? to, string? subject, string? body)
    {
        var address = (to ?? "").Trim();
        if (address.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(address, @"^[^\s@,;?&]+@[^\s@,;?&]+$")) address = "";
        var url = $"mailto:{Uri.EscapeDataString(address).Replace("%40", "@")}" +
            $"?subject={Uri.EscapeDataString(subject ?? "")}&body={Uri.EscapeDataString(body ?? "")}";
        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch (Exception err)
        {
            Log.Line($"mail-entwurf konnte nicht geöffnet werden: {err.Message}");
        }
    }

    /// <summary>
    /// Links aus der Websuche: in Firefox, damit der Browser für Tickets (oft Brave) unberührt bleibt.
    /// Ohne Firefox im Standardbrowser von Windows.
    /// </summary>
    public static void OpenWeb(string? url)
    {
        if (!IsWebUrl(url)) return;
        if (FindFirefox() is { } firefox)
        {
            try
            {
                Process.Start(new ProcessStartInfo(firefox) { ArgumentList = { url! }, UseShellExecute = false });
                return;
            }
            catch (Exception err)
            {
                Log.Line($"firefox konnte nicht gestartet werden: {err.Message} – Standardbrowser");
            }
        }
        Process.Start(new ProcessStartInfo(url!) { UseShellExecute = true });
    }

    private static string? FindFirefox()
    {
        const string AppPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe";
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using var key = hive.OpenSubKey(AppPath);
            if (key?.GetValue(null) is string path && File.Exists(path)) return path;
        }
        return new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)
        }.Select(root => Path.Combine(root, "Mozilla Firefox", "firefox.exe")).FirstOrDefault(File.Exists);
    }

    public static void OpenFolder(string path) =>
        Process.Start(new ProcessStartInfo("explorer.exe") { ArgumentList = { path }, UseShellExecute = false });
}

/// <summary>
/// Windows merkt sich das Symbol von Dayboard.exe pro Pfad. Nach einem Update
/// liegt die neue exe am selben Ort, Taskleiste und Startmenü zeigen aber das
/// alte Symbol. Einmal pro neuer Version den Symbol-Cache der Shell auffrischen.
/// </summary>
public static class ShellIcons
{
    [System.Runtime.InteropServices.DllImport("shell32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern void SHChangeNotify(int eventId, uint flags, string? item1, IntPtr item2);

    private const int SHCNE_UPDATEITEM = 0x00002000;
    private const int SHCNE_ASSOCCHANGED = 0x08000000;
    private const uint SHCNF_IDLIST = 0x0000;
    private const uint SHCNF_PATHW = 0x0005;
    private const uint SHCNF_FLUSHNOWAIT = 0x3000;

    public static void RefreshIfNewVersion()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (exe is null) return;
            var version = typeof(ShellIcons).Assembly.GetName().Version?.ToString(3) ?? "";
            // Merker neben dem Ordner „current“ (Installationsordner), nicht bei den Daten.
            var marker = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(exe)!)!, "icon-version.txt");
            if (File.Exists(marker) && File.ReadAllText(marker).Trim() == version) return;

            SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW | SHCNF_FLUSHNOWAIT, exe, IntPtr.Zero);
            foreach (var link in Shortcuts()) SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW | SHCNF_FLUSHNOWAIT, link, IntPtr.Zero);
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST | SHCNF_FLUSHNOWAIT, null, IntPtr.Zero);
            // Leert den Symbol-Cache von Explorer (dasselbe, was Windows nach Installationen macht).
            Process.Start(new ProcessStartInfo("ie4uinit.exe", "-show") { UseShellExecute = false, CreateNoWindow = true });

            File.WriteAllText(marker, version);
            Log.Line($"SYMBOLE aufgefrischt für {version}");
        }
        catch (Exception e)
        {
            Log.Line($"SYMBOLE nicht aufgefrischt: {e.Message}");
        }
    }

    private static IEnumerable<string> Shortcuts()
    {
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string[] folders =
        [
            Path.Combine(appData, @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
            Environment.GetFolderPath(Environment.SpecialFolder.Programs),
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)
        ];
        foreach (var folder in folders.Where(Directory.Exists))
            foreach (var pattern in new[] { "HUB*.lnk", "Dayboard*.lnk" })
                foreach (var link in Directory.EnumerateFiles(folder, pattern, SearchOption.AllDirectories))
                    yield return link;
    }
}
