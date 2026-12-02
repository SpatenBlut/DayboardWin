using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Interop;
using Dayboard.Core;
using Microsoft.Web.WebView2.Core;

namespace Dayboard;

/// <summary>Win32-Aufrufe für das eigene Fenster ohne Systemrahmen.</summary>
internal static class Native
{
    public const int WM_NCLBUTTONDOWN = 0x00A1;

    public static readonly Dictionary<string, int> HitTests = new()
    {
        ["left"] = 10, ["right"] = 11, ["top"] = 12, ["top-left"] = 13,
        ["top-right"] = 14, ["bottom"] = 15, ["bottom-left"] = 16, ["bottom-right"] = 17,
        ["caption"] = 2
    };

    private const int WM_GETMINMAXINFO = 0x0024;

    [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MINMAXINFO { public POINT Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }

    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);

    /// <summary>
    /// Ein rahmenloses Fenster würde beim Maximieren die Taskleiste verdecken.
    /// Windows bekommt hier den Arbeitsbereich des Bildschirms als Maximum.
    /// </summary>
    public static void FitMaximizedToWorkArea(Window window)
    {
        var source = HwndSource.FromHwnd(new WindowInteropHelper(window).Handle);
        source?.AddHook((IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled) =>
        {
            if (msg != WM_GETMINMAXINFO) return IntPtr.Zero;
            var monitor = MonitorFromWindow(hwnd, 2); // MONITOR_DEFAULTTONEAREST
            var info = new MONITORINFO { Size = Marshal.SizeOf<MONITORINFO>() };
            if (monitor == IntPtr.Zero || !GetMonitorInfo(monitor, ref info)) return IntPtr.Zero;

            var mmi = Marshal.PtrToStructure<MINMAXINFO>(lParam);
            mmi.MaxPosition.X = info.Work.Left - info.Monitor.Left;
            mmi.MaxPosition.Y = info.Work.Top - info.Monitor.Top;
            mmi.MaxSize.X = info.Work.Right - info.Work.Left;
            mmi.MaxSize.Y = info.Work.Bottom - info.Work.Top;
            Marshal.StructureToPtr(mmi, lParam, false);
            return IntPtr.Zero;
        });
    }

    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);

    /// <summary>
    /// Wie weit ragt das (maximierte) Fenster über den Arbeitsbereich hinaus?
    /// Fenster mit Titelleisten-Stil legt Windows beim Maximieren um die
    /// Rahmenbreite über den Rand – dieser Teil wird innen freigelassen.
    /// </summary>
    public static Thickness MaximizedOverhang(Window window)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        var monitor = MonitorFromWindow(hwnd, 2);
        var info = new MONITORINFO { Size = Marshal.SizeOf<MONITORINFO>() };
        if (hwnd == IntPtr.Zero || monitor == IntPtr.Zero || !GetMonitorInfo(monitor, ref info) || !GetWindowRect(hwnd, out var rect))
        {
            return new Thickness(0);
        }

        var dpi = System.Windows.Media.VisualTreeHelper.GetDpi(window);
        double Dip(int px, double scale) => Math.Max(0, px) / scale;
        return new Thickness(
            Dip(info.Work.Left - rect.Left, dpi.DpiScaleX),
            Dip(info.Work.Top - rect.Top, dpi.DpiScaleY),
            Dip(rect.Right - info.Work.Right, dpi.DpiScaleX),
            Dip(rect.Bottom - info.Work.Bottom, dpi.DpiScaleY));
    }

    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    /// <summary>Dunkler Rahmen, abgerundete Ecken (Windows 11) – passend zum Board.</summary>
    public static void StyleWindow(Window window)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;
        var dark = 1;
        DwmSetWindowAttribute(hwnd, 20, ref dark, sizeof(int)); // DWMWA_USE_IMMERSIVE_DARK_MODE
        var round = 2;
        DwmSetWindowAttribute(hwnd, 33, ref round, sizeof(int)); // DWMWA_WINDOW_CORNER_PREFERENCE = ROUND
    }

    /// <summary>Runde Fensterecken (Windows 11) an oder aus – im Fokus-Modus eckig bis an den Bildschirmrand.</summary>
    public static void SetRoundCorners(Window window, bool round)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;
        var value = round ? 2 : 1; // DWMWCP_ROUND : DWMWCP_DONOTROUND
        DwmSetWindowAttribute(hwnd, 33, ref value, sizeof(int)); // DWMWA_WINDOW_CORNER_PREFERENCE
    }

    private const int WM_NCACTIVATE = 0x0086;
    private const int WM_DEFNCACTIVATE = -1; // lParam: Rahmen nicht neu zeichnen

    /// <summary>
    /// Acrylglas von Windows 11 hinter dem ganzen Fenster (Stil „Apple Glass“):
    /// Der Desktop scheint verschwommen durch – wie bei macOS-Fenstern. Die
    /// Oberfläche muss dafür durchsichtig sein (siehe MainWindow.SetGlass).
    /// </summary>
    public static void SetAcrylic(Window window, bool on)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;
        var type = on ? 3 : 1; // DWMSBT_TRANSIENTWINDOW (Acryl) : DWMSBT_NONE
        DwmSetWindowAttribute(hwnd, 38, ref type, sizeof(int)); // DWMWA_SYSTEMBACKDROP_TYPE
        // Im Glasrahmen zeichnet Windows sonst seine eigenen (halb durchsichtigen)
        // Fensterknöpfe oben rechts. Ohne Systemmenü bleiben sie weg.
        var style = GetWindowLong(hwnd, GWL_STYLE);
        SetWindowLong(hwnd, GWL_STYLE, on ? style & ~WS_SYSMENU : style | WS_SYSMENU);
    }

    private const int GWL_STYLE = -16;
    private const int WS_SYSMENU = 0x00080000;
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr hwnd, int index, int value);

    /// <summary>
    /// Windows zeigt Acryl nur im aktiven Fenster und füllt sonst grau. Das
    /// Board steht aber meist im Hintergrund offen – darum meldet das Fenster
    /// sich gegenüber DWM immer als aktiv, solange <paramref name="keep"/> gilt.
    /// </summary>
    public static void KeepBackdropActive(Window window, Func<bool> keep)
    {
        var source = HwndSource.FromHwnd(new WindowInteropHelper(window).Handle);
        source?.AddHook((IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled) =>
        {
            if (msg != WM_NCACTIVATE || wParam != IntPtr.Zero || !keep()) return IntPtr.Zero;
            handled = true;
            // „Aktiv“ an DefWindowProc; den Fokuswechsel selbst lässt das unberührt.
            return DefWindowProc(hwnd, WM_NCACTIVATE, 1, WM_DEFNCACTIVATE);
        });
    }

    [DllImport("user32.dll")] private static extern IntPtr DefWindowProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);

    /// <summary>Startet die native Größenänderung/Verschiebung an der angegebenen Kante.</summary>
    public static void BeginSystemDrag(Window window, string edge)
    {
        if (!HitTests.TryGetValue(edge, out var hit)) return;
        var hwnd = new WindowInteropHelper(window).Handle;
        ReleaseCapture();
        SendMessage(hwnd, WM_NCLBUTTONDOWN, hit, IntPtr.Zero);
    }
}

/// <summary>
/// Gemeinsame WebView2-Umgebung. Der Browser-Speicher (Anmeldung im
/// Ticket-Fenster, Cache) liegt getrennt von den Daten und vom
/// Programmordner, damit weder ein Update noch eine Neuinstallation die
/// Jira-Anmeldung löscht.
/// </summary>
internal static class WebViewEnv
{
    private static Task<CoreWebView2Environment>? _env;

    /// <summary>
    /// Mit HUB_DATA_DIR/DAYBOARD_DATA_DIR (Tests) liegt auch der Browser-Speicher dort –
    /// zwei Instanzen dürfen sich keinen WebView2-Ordner mit anderen Optionen teilen.
    /// Der Name „Dayboard-WebView2“ bleibt: darin stecken die Jira-Anmeldung des
    /// Ticket-Fensters und der Zwischenspeicher der Oberfläche.
    /// </summary>
    public static string UserDataFolder { get; } =
        !Store.IsOverridden
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Dayboard-WebView2")
            : Path.Combine(Store.Directory, "WebView2");

    public static Task<CoreWebView2Environment> Get()
    {
        return _env ??= Create();

        static Task<CoreWebView2Environment> Create()
        {
            // Integrierte Windows-Anmeldung (Kerberos/NTLM) für die Firmendomain
            // zulassen – sonst fragt ein SSO-geschütztes Jira jedes Mal nach.
            var args = "";
            try
            {
                var host = new Uri(ConfigService.Load().Str("jira", "baseUrl")).Host;
                var parts = host.Split('.');
                var domain = "*." + string.Join('.', parts.Skip(Math.Max(0, parts.Length - 2)));
                args = $"--auth-server-allowlist={domain} --auth-negotiate-delegate-allowlist={domain}";
            }
            catch
            {
                // Keine gültige Jira-URL konfiguriert.
            }

            var options = new CoreWebView2EnvironmentOptions(args);
            return CoreWebView2Environment.CreateAsync(null, UserDataFolder, options);
        }
    }
}

/// <summary>Größe/Position eines Fensters merken – Format wie ticket-window.json bisher.</summary>
internal static class WindowBounds
{
    public static void Restore(Window window, string file, double width, double height)
    {
        var saved = Store.Read(file) as JsonObject;
        window.Width = Math.Max(window.MinWidth, saved?.Int((int)width, "width") ?? width);
        window.Height = Math.Max(window.MinHeight, saved?.Int((int)height, "height") ?? height);

        var x = saved?.At("x");
        var y = saved?.At("y");
        if (x is not null && y is not null)
        {
            var left = saved!.Int(0, "x");
            var top = saved.Int(0, "y");
            // Liegt die Position noch auf einem angeschlossenen Bildschirm?
            var visible = left < SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth &&
                          left + window.Width > SystemParameters.VirtualScreenLeft &&
                          top < SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight &&
                          top + window.Height > SystemParameters.VirtualScreenTop;
            if (visible)
            {
                window.WindowStartupLocation = WindowStartupLocation.Manual;
                window.Left = left;
                window.Top = top;
            }
        }
        else
        {
            window.WindowStartupLocation = WindowStartupLocation.CenterScreen;
        }

        // „zoomed“ schreibt die macOS-Fassung – dieselbe Datei bleibt beidseitig lesbar.
        if (saved is not null && (saved.Bool(false, "maximized") || saved.Bool(false, "zoomed")))
        {
            window.WindowState = WindowState.Maximized;
        }
    }

    public static void Save(Window window, string file)
    {
        Rect box;
        try
        {
            // Im maximierten Zustand die normale Größe behalten.
            box = window.WindowState == WindowState.Normal
                ? new Rect(window.Left, window.Top, window.Width, window.Height)
                : window.RestoreBounds;
        }
        catch (Exception err)
        {
            Log.Line($"{file} FEHLER: {err.Message}");
            return;
        }
        Save(file, box, window.WindowState == WindowState.Maximized);
    }

    /// <summary>Eine bestimmte Lage speichern – z. B. die von vor dem Fokus-Modus statt des Vollbilds.</summary>
    public static void Save(string file, Rect box, bool maximized)
    {
        try
        {
            if (box.IsEmpty || box.Width < 50) return;
            Store.Write(file, new JsonObject
            {
                ["width"] = (int)Math.Round(box.Width),
                ["height"] = (int)Math.Round(box.Height),
                ["x"] = (int)Math.Round(box.X),
                ["y"] = (int)Math.Round(box.Y),
                ["maximized"] = maximized
            });
        }
        catch (Exception err)
        {
            Log.Line($"{file} FEHLER: {err.Message}");
        }
    }
}
