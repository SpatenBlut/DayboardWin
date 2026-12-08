using System.Reflection;
using Velopack;
using Velopack.Sources;

namespace Dayboard.Core;

/// <summary>
/// Updates über GitHub Releases (Velopack).
///
/// Ablauf: beim Start und danach alle 10 Minuten nachsehen (MainWindow). Ist eine neue
/// Version da, wird sie im Hintergrund geladen und die Oberfläche zeigt einen
/// Hinweis. Installiert wird erst nach dem Klick darauf.
///
/// Sicher für die Daten: Velopack ersetzt nur den Programmordner
/// (%LOCALAPPDATA%\Dayboard\current – Paketname und exe heissen weiter
/// „Dayboard“, sonst fänden installierte Apps ihre Updates nicht mehr).
/// Notizen, Stati, Todos und Einstellungen liegen in %APPDATA%\HUB und werden
/// dabei nie angefasst.
/// </summary>
public sealed class Updater
{
    private readonly UpdateManager? _manager;
    private UpdateInfo? _ready;

    public event Action<string>? UpdateReady;

    public Updater()
    {
        var repo = Metadata("UpdateRepo");
        if (repo.Length == 0) return; // Entwicklungs-Build ohne Update-Quelle

        // Öffentliches Repo: ohne Anmeldung (kein Schlüssel in der App).
        _manager = new UpdateManager(new GithubSource(repo, null, false, null), null, null);
    }

    private static string Metadata(string key) =>
        typeof(Updater).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => a.Key == key)?.Value?.Trim() ?? "";

    public string CurrentVersion =>
        _manager?.IsInstalled == true
            ? _manager.CurrentVersion?.ToString() ?? "?"
            : typeof(Updater).Assembly.GetName().Version?.ToString(3) ?? "?";

    /// <summary>Nur eine installierte App (nicht ein Build aus dem Projektordner) kann sich aktualisieren.</summary>
    public bool CanUpdate => _manager?.IsInstalled == true;

    public string? PendingVersion => _ready?.TargetFullRelease.Version.ToString();

    public async Task Check()
    {
        if (!CanUpdate || _manager is null) return;
        try
        {
            var info = await _manager.CheckForUpdatesAsync();
            if (info is null) return;
            // Schon geladen und gemeldet – nicht bei jeder Prüfung erneut herunterladen.
            if (_ready is not null && _ready.TargetFullRelease.Version == info.TargetFullRelease.Version) return;

            await _manager.DownloadUpdatesAsync(info, null, CancellationToken.None);
            _ready = info;
            var version = info.TargetFullRelease.Version.ToString();
            Log.Line($"update: Version {version} geladen, wartet auf Neustart");
            UpdateReady?.Invoke(version);
        }
        catch (Exception err)
        {
            // Kein Netz, GitHub nicht erreichbar … – nächstes Mal wieder.
            Log.Line($"update: Prüfung fehlgeschlagen: {err.Message}");
        }
    }

    /// <summary>Installiert die geladene Version und startet neu. Daten vorher sichern lassen!</summary>
    public void ApplyAndRestart()
    {
        if (_manager is null || _ready is null) return;
        Log.Line($"update: installiere {_ready.TargetFullRelease.Version}");
        _manager.ApplyUpdatesAndRestart(_ready.TargetFullRelease, Array.Empty<string>());
    }
}
