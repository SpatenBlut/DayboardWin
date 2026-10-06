using System.Diagnostics;
using System.Text.Json.Nodes;
using Microsoft.Win32;

namespace Dayboard.Core;

/// <summary>Autostart über HKCU\…\Run – erscheint im Task-Manager unter „Autostart“.</summary>
public static class Autostart
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string Name = "Dayboard";

    /// <summary>
    /// Pfad, den Windows beim Anmelden startet. Bei einer Velopack-Installation
    /// ist das %LOCALAPPDATA%\Dayboard\current\Dayboard.exe – der Ordner
    /// „current“ bleibt über Updates gleich.
    /// </summary>
    private static string ExePath => Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "Dayboard.exe");

    public static bool IsEnabled()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey);
        return key?.GetValue(Name) is string value && value.Length > 0;
    }

    public static void Set(bool enabled)
    {
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey, writable: true);
            if (enabled) key.SetValue(Name, $"\"{ExePath}\"");
            else key.DeleteValue(Name, throwOnMissingValue: false);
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

    public static void OpenFolder(string path) =>
        Process.Start(new ProcessStartInfo("explorer.exe") { ArgumentList = { path }, UseShellExecute = false });
}
