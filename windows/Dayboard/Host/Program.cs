using System.Windows;
using Dayboard.Core;
using Velopack;

namespace Dayboard;

public static class Program
{
    private const string InstanceName = "hub.dayboard";

    [STAThread]
    public static void Main(string[] args)
    {
        // Muss als Erstes laufen: Velopack erledigt hier Installation,
        // Update-Schritte und Deinstallation und beendet den Prozess dabei selbst.
        VelopackApp.Build().Run();

        // Nur eine Instanz (wichtig mit Autostart): ein zweiter Start holt das
        // bestehende Fenster nach vorn.
        // Pro Datenordner eine Instanz: ein Test mit DAYBOARD_DATA_DIR stört die
        // installierte App nicht (und umgekehrt).
        var instance = InstanceName + "." + Convert.ToHexString(
            System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Store.Directory.ToLowerInvariant())))[..12];
        using var mutex = new Mutex(true, instance + ".single", out var isFirst);
        using var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, instance + ".show");
        if (!isFirst)
        {
            showSignal.Set();
            return;
        }

        // Vor allem anderen (auch vor dem Log): Daten aus %APPDATA%\Dayboard übernehmen.
        List<string> migrated;
        try
        {
            migrated = DataMigration.Run();
        }
        catch (Exception err)
        {
            Log.Line($"umzug FEHLER: {err}");
            MessageBox.Show(
                L.T("Deine Daten aus dem bisherigen Dayboard-Ordner konnten nicht in den HUB übernommen werden. Es wurde nichts gelöscht – beim nächsten Start wird es erneut versucht.") +
                "\n\n" + err.Message,
                "HUB", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        foreach (var line in migrated) Log.Line(line);
        try
        {
            ConfigService.ProtectStoredToken();
            ConfigService.MigrateLegacyTokens();
            TicketVault.MigrateSettings();
        }
        catch (Exception err)
        {
            Log.Line($"config: Token verschlüsseln FEHLER: {err.Message}");
        }

        var config = ConfigService.Load();
        Log.Line($"START datenordner={Store.Directory} tokenLen={config.Str("jira", "token").Length} " +
                 $"version={typeof(Program).Assembly.GetName().Version?.ToString(3)} exe={Environment.ProcessPath}");

        var updater = new Updater();

        // Autostart und Symbole nur aus der installierten App abgleichen – ein
        // Test-Build aus dem Projektordner soll den echten Eintrag nicht umbiegen.
        if (updater.CanUpdate)
        {
            Autostart.Set(config.Bool(true, "autostart"));
            ShellIcons.RefreshIfNewVersion();
        }

        var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
        // Fehler im UI-Thread (z. B. Zwischenablage gerade gesperrt) sollen im Log stehen und den HUB nicht beenden.
        app.DispatcherUnhandledException += (_, e) =>
        {
            Log.Line($"FEHLER im UI-Thread: {e.Exception}");
            e.Handled = true;
        };
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Log.Line($"FEHLER, der HUB wird beendet: {e.ExceptionObject}");
        var window = new MainWindow(updater);

        var listener = new Thread(() =>
        {
            while (showSignal.WaitOne())
            {
                app.Dispatcher.BeginInvoke(window.BringToFront);
            }
        })
        { IsBackground = true, Name = "SingleInstance" };
        listener.Start();

        app.Run(window);
        LocalAi.Shutdown();
    }
}
