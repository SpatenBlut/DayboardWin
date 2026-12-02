using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Interop;
using Dayboard.Core;

namespace Dayboard;

/// <summary>
/// Fokus-Modus des Desktop-Reiters: Das HUB-Fenster füllt randlos den ganzen
/// Bildschirm (auch über die Windows-Taskleiste) und wirkt wie ein eigener
/// Desktop. Alt+Tab, Alt+Umschalt+Tab und Alt+Esc wechseln dann zwischen den
/// Fenstern im HUB statt zwischen Windows-Programmen – aber nur, solange der
/// HUB im Vordergrund ist.
///
/// Die Tasten fängt ein Low-Level-Tastaturhook ab. Er läuft auf einem eigenen
/// Thread mit eigener Nachrichtenschleife: Ein beschäftigter UI-Thread würde
/// den Hook sonst ausbremsen, und Windows entfernt zu langsame Hooks still.
///
/// Ereignisse an die Oberfläche:
///   focus.switch {dir: 1|-1}  bei jedem Tab mit gehaltenem Alt (Umschalt: -1)
///   focus.commit null         Alt losgelassen nach mindestens einem focus.switch
///   focus.cancel null         Esc während des Wechselns
///   focus.exited null         der Host hat den Fokus-Modus selbst beendet (z. B. minimiert)
/// </summary>
internal sealed class FocusMode : IDisposable
{
    private readonly Window _window;
    private readonly Action<string, JsonNode?> _emit;
    // Als Feld halten: Sonst räumt der GC den Delegaten weg, während Windows ihn noch aufruft.
    private readonly LowLevelKeyboardProc _keyProc;

    private IntPtr _hwnd;
    private volatile bool _active;

    // Zustand vor dem Fokus-Modus
    private WINDOWPLACEMENT _placement;
    private bool _hasPlacement;
    // Nach dem Minimieren: beim Wiederherstellen wieder maximieren.
    private bool _maximizeOnRestore;

    // Zielrechteck in Pixeln (ganzer Bildschirm, nicht nur der Arbeitsbereich).
    private RECT _target;
    private bool _hasTarget;

    // Tastaturhook (nur auf dem Hook-Thread benutzt, ausser beim Starten/Beenden)
    private Thread? _hookThread;
    private uint _hookThreadId;
    private IntPtr _hook;
    private bool _switching;

    // Kennung für selbst eingespeiste Tasten (siehe SuppressMenu).
    private static readonly UIntPtr OwnInput = new(0x48554246); // "HUBF"

    public FocusMode(Window window, Action<string, JsonNode?> emit)
    {
        _window = window;
        _emit = emit;
        _keyProc = OnKey;
    }

    /// <summary>Ist der Fokus-Modus gerade an?</summary>
    public bool Active => _active;

    /// <summary>Fenstergrösse (WPF-Einheiten) vor dem Fokus-Modus – zum Speichern statt des Vollbilds.</summary>
    public Rect SavedBounds { get; private set; } = Rect.Empty;

    /// <summary>War das Fenster vor dem Fokus-Modus maximiert?</summary>
    public bool SavedMaximized { get; private set; }

    /// <summary>Nach SourceInitialized aufrufen: Fenstergriff merken und Fensternachrichten mitlesen.</summary>
    public void Attach()
    {
        _hwnd = new WindowInteropHelper(_window).Handle;
        HwndSource.FromHwnd(_hwnd)?.AddHook(WndProc);
    }

    /// <summary>Fokus-Modus ein- oder ausschalten. Liefert den neuen Zustand.</summary>
    public bool Set(bool on)
    {
        try
        {
            if (on && !_active) Enter();
            else if (!on && _active) Exit(minimized: false);
            else if (on) Apply(); // schon an: Lage auffrischen
        }
        catch (Exception err)
        {
            Log.Line($"fokus-modus FEHLER: {err.Message}");
        }
        return _active;
    }

    private void Enter()
    {
        if (_hwnd == IntPtr.Zero) return;
        // Ziel zuerst bestimmen (noch im alten Zustand, also auf dem richtigen Bildschirm).
        if (!MonitorRect(_hwnd, out var target)) return;
        _target = target;
        _hasTarget = true;

        var placement = new WINDOWPLACEMENT { Length = Marshal.SizeOf<WINDOWPLACEMENT>() };
        _hasPlacement = GetWindowPlacement(_hwnd, ref placement);
        _placement = placement;
        SavedMaximized = _window.WindowState == WindowState.Maximized;
        SavedBounds = _window.WindowState == WindowState.Normal
            ? new Rect(_window.Left, _window.Top,
                double.IsNaN(_window.Width) ? _window.ActualWidth : _window.Width,
                double.IsNaN(_window.Height) ? _window.ActualHeight : _window.Height)
            : _window.RestoreBounds;
        _maximizeOnRestore = false;

        // Ab hier gilt der Fokus-Modus: Bounds werden nicht mehr als normale Grösse gespeichert,
        // und WM_WINDOWPOSCHANGING hält das Fenster auf dem ganzen Bildschirm.
        _active = true;
        if (_window.WindowState != WindowState.Normal) _window.WindowState = WindowState.Normal;
        Native.SetRoundCorners(_window, false);
        MarkFullscreen(true);
        Apply();
        StartHook();
        _window.Activate();
        Log.Line("fokus-modus: an");
    }

    private void Exit(bool minimized)
    {
        if (!_active) return;
        _active = false;
        StopHook();
        MarkFullscreen(false);
        Native.SetRoundCorners(_window, true);

        if (_hasPlacement && _hwnd != IntPtr.Zero)
        {
            // Alte Lage in Pixeln zurück – genau wie vorher, auch über Bildschirme mit anderer Skalierung.
            var placement = _placement;
            placement.Length = Marshal.SizeOf<WINDOWPLACEMENT>();
            placement.Flags = 0;
            placement.ShowCmd = minimized ? SW_SHOWMINNOACTIVE : SavedMaximized ? SW_SHOWMAXIMIZED : SW_SHOWNORMAL;
            SetWindowPlacement(_hwnd, ref placement);
            _maximizeOnRestore = minimized && SavedMaximized;
        }
        else if (!SavedBounds.IsEmpty)
        {
            if (_window.WindowState != WindowState.Normal) _window.WindowState = WindowState.Normal;
            _window.Left = SavedBounds.Left;
            _window.Top = SavedBounds.Top;
            _window.Width = SavedBounds.Width;
            _window.Height = SavedBounds.Height;
            if (SavedMaximized && !minimized) _window.WindowState = WindowState.Maximized;
        }
        Log.Line("fokus-modus: aus");
    }

    /// <summary>Fenster exakt auf den ganzen Bildschirm legen (Pixel, kein Umrechnen nötig).</summary>
    private void Apply()
    {
        if (!_active || _hwnd == IntPtr.Zero) return;
        if (MonitorRect(_hwnd, out var target))
        {
            _target = target;
            _hasTarget = true;
        }
        if (!_hasTarget) return;
        SetWindowPos(_hwnd, IntPtr.Zero, _target.Left, _target.Top,
            _target.Right - _target.Left, _target.Bottom - _target.Top,
            SWP_NOOWNERZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    }

    /// <summary>Von MainWindow bei jeder Zustandsänderung (normal/maximiert/minimiert).</summary>
    public void OnStateChanged()
    {
        var state = _window.WindowState;
        if (_active)
        {
            if (state == WindowState.Minimized)
            {
                // Minimiert: Fokus-Modus beenden – ausserhalb der laufenden Fensternachricht.
                _window.Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (!_active) return;
                    try
                    {
                        Exit(minimized: _window.WindowState == WindowState.Minimized);
                    }
                    catch (Exception err)
                    {
                        Log.Line($"fokus-modus FEHLER: {err.Message}");
                    }
                    _emit("focus.exited", null);
                }));
            }
            else if (state == WindowState.Maximized)
            {
                // Maximieren (Doppelklick, Win+Pfeil) gibt es im Fokus-Modus nicht: zurück aufs Vollbild.
                _window.Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (!_active) return;
                    if (_window.WindowState == WindowState.Maximized) _window.WindowState = WindowState.Normal;
                    Apply();
                }));
            }
            return;
        }

        if (_maximizeOnRestore && state != WindowState.Minimized)
        {
            _maximizeOnRestore = false;
            if (state == WindowState.Normal)
            {
                _window.Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (!_active && _window.WindowState == WindowState.Normal) _window.WindowState = WindowState.Maximized;
                }));
            }
        }
    }

    /// <summary>Fensternachrichten: im Fokus-Modus nicht verschieben, nicht in der Grösse ändern, nicht maximieren.</summary>
    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (!_active) return IntPtr.Zero;
        try
        {
            switch (msg)
            {
                case WM_WINDOWPOSCHANGING:
                {
                    if (!_hasTarget || IsIconic(hwnd) || IsZoomed(hwnd)) break;
                    var pos = Marshal.PtrToStructure<WINDOWPOS>(lParam);
                    // Minimieren schiebt das Fenster nach -32000 – das nie festhalten.
                    if ((pos.Flags & SWP_NOMOVE) == 0 && pos.X <= -32000) break;
                    var changed = false;
                    if ((pos.Flags & SWP_NOMOVE) == 0 && (pos.X != _target.Left || pos.Y != _target.Top))
                    {
                        pos.X = _target.Left;
                        pos.Y = _target.Top;
                        changed = true;
                    }
                    if ((pos.Flags & SWP_NOSIZE) == 0 &&
                        (pos.Cx != _target.Right - _target.Left || pos.Cy != _target.Bottom - _target.Top))
                    {
                        pos.Cx = _target.Right - _target.Left;
                        pos.Cy = _target.Bottom - _target.Top;
                        changed = true;
                    }
                    if (changed) Marshal.StructureToPtr(pos, lParam, false);
                    break;
                }
                case WM_SYSCOMMAND:
                {
                    var command = (int)((long)wParam & 0xFFF0);
                    if (command is SC_MAXIMIZE or SC_MOVE or SC_SIZE)
                    {
                        handled = true;
                        return IntPtr.Zero;
                    }
                    break;
                }
                case WM_DISPLAYCHANGE:
                    // Auflösung/Bildschirme geändert: neu ausmessen.
                    _window.Dispatcher.BeginInvoke(new Action(Apply));
                    break;
            }
        }
        catch
        {
            // Fensternachrichten dürfen nie werfen.
        }
        return IntPtr.Zero;
    }

    /* ------------------------------------------------------- tastaturhook */

    private void StartHook()
    {
        if (_hookThread is not null) return;
        using var ready = new ManualResetEventSlim(false);
        var thread = new Thread(() =>
        {
            _hookThreadId = GetCurrentThreadId();
            _switching = false;
            // Nachrichtenwarteschlange anlegen, bevor jemand WM_QUIT schickt.
            PeekMessage(out _, IntPtr.Zero, 0, 0, PM_NOREMOVE);
            _hook = SetWindowsHookEx(WH_KEYBOARD_LL, _keyProc, GetModuleHandle(null), 0);
            if (_hook == IntPtr.Zero) Log.Line($"fokus-modus: Tastaturhook FEHLER {Marshal.GetLastWin32Error()}");
            try { ready.Set(); } catch (ObjectDisposedException) { /* Start hat nicht gewartet */ }

            // Low-Level-Hooks brauchen nur eine laufende Nachrichtenschleife.
            while (GetMessage(out _, IntPtr.Zero, 0, 0) > 0) { }

            if (_hook != IntPtr.Zero)
            {
                UnhookWindowsHookEx(_hook);
                _hook = IntPtr.Zero;
            }
        })
        { IsBackground = true, Name = "FocusModeKeys" };
        _hookThread = thread;
        thread.Start();
        ready.Wait(2000);
    }

    private void StopHook()
    {
        var thread = _hookThread;
        if (thread is null) return;
        _hookThread = null;
        PostThreadMessage(_hookThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
        if (!thread.Join(1000)) Log.Line("fokus-modus: Tastaturhook beendet sich nicht");
    }

    /// <summary>Hook-Rückruf (Hook-Thread). Muss schnell sein und darf nie werfen.</summary>
    private IntPtr OnKey(int code, IntPtr wParam, IntPtr lParam)
    {
        try
        {
            if (code >= 0 && HandleKey((int)wParam, Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(lParam))) return (IntPtr)1;
        }
        catch
        {
            // Nie werfen – sonst hängt die Tastatur.
        }
        return CallNextHookEx(_hook, code, wParam, lParam);
    }

    /// <summary>true = Taste schlucken (Windows sieht sie nicht).</summary>
    private bool HandleKey(int message, KBDLLHOOKSTRUCT key)
    {
        if (key.DwExtraInfo == OwnInput) return false;
        var down = message is WM_KEYDOWN or WM_SYSKEYDOWN;
        var up = message is WM_KEYUP or WM_SYSKEYUP;
        var vk = (int)key.VkCode;

        // Alt los: Auswahl übernehmen (auch wenn der Vordergrund inzwischen gewechselt hat).
        if (up && vk is VK_MENU or VK_LMENU or VK_RMENU)
        {
            if (_switching)
            {
                _switching = false;
                Post("focus.commit", 0);
            }
            return false;
        }

        if (!_active || GetForegroundWindow() != _hwnd)
        {
            if (_switching)
            {
                _switching = false;
                Post("focus.cancel", 0);
            }
            return false;
        }

        var alt = (key.Flags & LLKHF_ALTDOWN) != 0 || GetAsyncKeyState(VK_MENU) < 0;

        if (vk == VK_TAB)
        {
            if (down && alt)
            {
                var dir = GetAsyncKeyState(VK_SHIFT) < 0 ? -1 : 1;
                if (!_switching) SuppressMenu();
                _switching = true;
                Post("focus.switch", dir);
                return true;
            }
            // Das Loslassen von Tab gehört zum geschluckten Druck.
            return up && _switching;
        }

        if (vk == VK_ESCAPE)
        {
            if (down && _switching)
            {
                _switching = false;
                Post("focus.cancel", 0);
                return true;
            }
            // Alt+Esc (Windows-Fensterwechsel) im Fokus-Modus schlucken.
            if (alt) return true;
        }
        return false;
    }

    /// <summary>
    /// Alt allein gedrückt und wieder losgelassen öffnet in Windows das Fenstermenü.
    /// Weil Tab geschluckt wird, sähe es genau so aus – eine unbelegte Taste dazwischen verhindert das.
    /// </summary>
    private static void SuppressMenu()
    {
        keybd_event(VK_UNASSIGNED, 0, 0, OwnInput);
        keybd_event(VK_UNASSIGNED, 0, KEYEVENTF_KEYUP, OwnInput);
    }

    /// <summary>Ereignis auf dem UI-Thread an die Oberfläche schicken (dir 0 = ohne Daten).</summary>
    private void Post(string name, int dir)
    {
        _window.Dispatcher.BeginInvoke(new Action(() =>
        {
            try
            {
                _emit(name, dir == 0 ? null : new JsonObject { ["dir"] = dir });
            }
            catch (Exception err)
            {
                Log.Line($"fokus-modus FEHLER: {err.Message}");
            }
        }));
    }

    /* ----------------------------------------------------- taskleiste */

    private ITaskbarList2? _taskbar;

    /// <summary>Der Windows-Taskleiste sagen, dass das Fenster Vollbild ist – sie tritt dann zurück.</summary>
    private void MarkFullscreen(bool on)
    {
        if (_hwnd == IntPtr.Zero) return;
        try
        {
            if (_taskbar is null)
            {
                var list = (ITaskbarList2)new TaskbarList();
                list.HrInit();
                _taskbar = list;
            }
            _taskbar.MarkFullscreenWindow(_hwnd, on);
        }
        catch (Exception err)
        {
            Log.Line($"fokus-modus: Taskleiste FEHLER: {err.Message}");
        }
    }

    public void Dispose()
    {
        try
        {
            _active = false;
            StopHook();
        }
        catch
        {
            // Beim Beenden nichts mehr melden.
        }
    }

    /* ---------------------------------------------------------- win32 */

    private static bool MonitorRect(IntPtr hwnd, out RECT rect)
    {
        rect = default;
        var monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        var info = new MONITORINFO { Size = Marshal.SizeOf<MONITORINFO>() };
        if (monitor == IntPtr.Zero || !GetMonitorInfo(monitor, ref info)) return false;
        rect = info.Monitor;
        return rect.Right > rect.Left && rect.Bottom > rect.Top;
    }

    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const uint WM_QUIT = 0x0012;
    private const uint PM_NOREMOVE = 0x0000;

    private const int VK_TAB = 0x09;
    private const int VK_SHIFT = 0x10;
    private const int VK_MENU = 0x12;
    private const int VK_ESCAPE = 0x1B;
    private const int VK_LMENU = 0xA4;
    private const int VK_RMENU = 0xA5;
    private const byte VK_UNASSIGNED = 0xE8; // von Windows nicht belegt
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint LLKHF_ALTDOWN = 0x20;

    private const int WM_WINDOWPOSCHANGING = 0x0046;
    private const int WM_SYSCOMMAND = 0x0112;
    private const int WM_DISPLAYCHANGE = 0x007E;
    private const int SC_SIZE = 0xF000;
    private const int SC_MOVE = 0xF010;
    private const int SC_MAXIMIZE = 0xF030;

    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_FRAMECHANGED = 0x0020;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const uint SWP_NOOWNERZORDER = 0x0200;

    private const int SW_SHOWNORMAL = 1;
    private const int SW_SHOWMAXIMIZED = 3;
    private const int SW_SHOWMINNOACTIVE = 7;
    private const uint MONITOR_DEFAULTTONEAREST = 2;

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT
    {
        public uint VkCode;
        public uint ScanCode;
        public uint Flags;
        public uint Time;
        public UIntPtr DwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINDOWPLACEMENT
    {
        public int Length;
        public int Flags;
        public int ShowCmd;
        public POINT MinPosition;
        public POINT MaxPosition;
        public RECT NormalPosition;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINDOWPOS
    {
        public IntPtr Hwnd;
        public IntPtr HwndInsertAfter;
        public int X, Y, Cx, Cy;
        public uint Flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr Hwnd;
        public uint Message;
        public IntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public POINT Pt;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc fn, IntPtr hMod, uint threadId);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string? name);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] private static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extraInfo);
    [DllImport("user32.dll")] private static extern bool PeekMessage(out MSG msg, IntPtr hwnd, uint min, uint max, uint remove);
    [DllImport("user32.dll")] private static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] private static extern bool PostThreadMessage(uint threadId, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("user32.dll")] private static extern bool GetWindowPlacement(IntPtr hwnd, ref WINDOWPLACEMENT placement);
    [DllImport("user32.dll")] private static extern bool SetWindowPlacement(IntPtr hwnd, ref WINDOWPLACEMENT placement);
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hwnd);

    [ComImport, Guid("602D4995-B13A-429b-A66E-1935E44F4317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ITaskbarList2
    {
        [PreserveSig] int HrInit();
        [PreserveSig] int AddTab(IntPtr hwnd);
        [PreserveSig] int DeleteTab(IntPtr hwnd);
        [PreserveSig] int ActivateTab(IntPtr hwnd);
        [PreserveSig] int SetActiveAlt(IntPtr hwnd);
        [PreserveSig] int MarkFullscreenWindow(IntPtr hwnd, [MarshalAs(UnmanagedType.Bool)] bool fullscreen);
    }

    [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090"), ClassInterface(ClassInterfaceType.None)]
    private class TaskbarList { }
}
