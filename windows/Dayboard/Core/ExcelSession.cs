using System.Runtime.InteropServices;

namespace Dayboard.Core;

/// <summary>
/// Eine eigene, unsichtbare Excel-Instanz für einen kurzen Vorgang. Die Anmeldung bei SharePoint bringt
/// das installierte Excel mit, der HUB sieht kein Passwort. Offene Excel-Fenster des Benutzers bleiben
/// unberührt: Beendet wird nur der Prozess, der hier gestartet wurde.
///
/// Nur OnboardingTable.cs (lesen) und OnboardingTableWriter.cs (Lücken füllen) benutzen sie; die Sperre
/// „AdNurLesen“ in Dayboard.csproj lässt Excel nirgends sonst zu.
/// </summary>
internal sealed class ExcelSession : IDisposable
{
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(75);
    private static readonly SemaphoreSlim Gate = new(1); // ein Vorgang nach dem anderen

    private readonly dynamic _app;
    private readonly int _process;
    private readonly List<object> _books = [];

    private ExcelSession()
    {
        var type = Type.GetTypeFromProgID("Excel.Application") ?? throw new Exception(L.T("Excel ist auf diesem PC nicht installiert."));
        _app = Activator.CreateInstance(type) ?? throw new Exception(L.T("Excel liess sich nicht starten."));
        _ = GetWindowThreadProcessId((IntPtr)(int)_app.Hwnd, out _process);
        _app.Visible = false;
        _app.DisplayAlerts = false;
        _app.AutomationSecurity = 3; // Makros in geöffneten Dateien nie ausführen
    }

    public dynamic App => _app;

    /// <summary>Einen Vorgang mit Excel ausführen: eigener STA-Thread, Zeitlimit, danach ist Excel wieder weg.</summary>
    public static async Task<T> Run<T>(Func<ExcelSession, T> work)
    {
        await Gate.WaitAsync();
        try
        {
            var done = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            ExcelSession? session = null;
            var thread = new Thread(() =>
            {
                try
                {
                    using (session = new ExcelSession()) done.TrySetResult(work(session));
                }
                catch (Exception err)
                {
                    done.TrySetException(err);
                }
            })
            { IsBackground = true, Name = "Excel" };
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            if (await Task.WhenAny(done.Task, Task.Delay(Patience)) == done.Task) return await done.Task;
            // Hängt, z. B. in einer unsichtbaren Anmeldung: den eigenen Prozess beenden, gespeichert wurde nichts.
            session?.Kill();
            throw new Exception(L.T("Excel hat nicht rechtzeitig geantwortet. Öffne die Tabelle einmal von Hand, falls Excel eine Anmeldung braucht."));
        }
        finally
        {
            Gate.Release();
        }
    }

    public dynamic Open(string address, bool readOnly) => Retry(address, () => _app.Workbooks.Open(address, 0, readOnly));

    private const int Attempts = 3;
    private static readonly TimeSpan Pause = TimeSpan.FromSeconds(1.5);

    /// <summary>SharePoint weist einzelne Abrufe kurz ab, der nächste geht wieder. Öffnen ändert nichts, darf also wiederholt werden.</summary>
    private dynamic Retry(string address, Func<object> open)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var book = open();
                _books.Add(book);
                return book;
            }
            catch (COMException err)
            {
                Log.Line($"excel öffnen, Versuch {attempt}: {err.Message.Split('\n')[0]}");
                if (File.Exists(address)) throw new Exception(L.T("Excel kann die Datei nicht öffnen – ist sie beschädigt oder durch ein Passwort geschützt?"));
                if (attempt == Attempts) throw new Exception(L.T("Excel kommt nicht an die Tabelle: keine Verbindung, keine Berechtigung, oder SharePoint antwortet gerade nicht."));
                Thread.Sleep(Pause);
            }
        }
    }

    /// <summary>Kleine XML-Antwort von SharePoint lesen (gleiche Anmeldung wie die Datei), Zellen als Text.</summary>
    public List<string> ReadXml(string address)
    {
        dynamic book = Retry(address, () => _app.Workbooks.OpenXML(address));
        object raw = book.Worksheets[1].UsedRange.Value2;
        return raw is object[,] cells ? cells.Cast<object?>().Select(c => c?.ToString() ?? "").ToList() : [raw?.ToString() ?? ""];
    }

    /// <summary>Alles ohne Speichern schliessen und Excel beenden. Gespeichert wird nur ausdrücklich in OnboardingTableWriter.</summary>
    public void Dispose()
    {
        foreach (dynamic book in _books)
        {
            try { book.Close(false); } catch (Exception err) when (err is COMException or InvalidComObjectException) { /* schon zu */ }
            Marshal.FinalReleaseComObject(book);
        }
        var adopted = false;
        try
        {
            // Wer genau jetzt eine Datei doppelklickt, kann in dieser unsichtbaren Instanz landen: dann gehört sie ihm.
            adopted = (int)_app.Workbooks.Count > 0;
            if (adopted) { _app.DisplayAlerts = true; _app.UserControl = true; _app.Visible = true; }
            else _app.Quit();
        }
        catch (COMException) { /* schon weg */ }
        Marshal.FinalReleaseComObject(_app);
        GC.Collect();
        GC.WaitForPendingFinalizers();
        if (!adopted) Kill(wait: true);
    }

    private void Kill(bool wait = false)
    {
        try
        {
            using var process = System.Diagnostics.Process.GetProcessById(_process);
            if (_process == 0 || !process.ProcessName.Equals("EXCEL", StringComparison.OrdinalIgnoreCase)) return;
            if (wait && process.WaitForExit(5000)) return;
            process.Kill();
        }
        catch (Exception err) when (err is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            // schon beendet
        }
    }

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
}
