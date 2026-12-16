using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;
using Dayboard.Core;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Dayboard;

/// <summary>
/// Hauptfenster: ein rahmenloses Fenster, das vollständig von der
/// Web-Oberfläche gezeichnet wird – auch Titelleiste und Fensterknöpfe. Die
/// Oberfläche ruft über <see cref="Bridge"/> alles auf, was C# erledigt.
/// </summary>
public sealed class MainWindow : Window
{
    private const string WindowFile = "window.json";
    private const string ZoomFile = "zoom.json";
    private static readonly Color WindowColor = Color.FromRgb(0x0e, 0x0f, 0x13);

    private readonly WebView2 _web = new();
    private readonly Grid _root = new();
    private readonly Updater _updater;
    private Bridge? _bridge;
    private readonly DispatcherTimer _boundsTimer = new() { Interval = TimeSpan.FromMilliseconds(400) };
    // Alle 10 Minuten nach Updates sehen.
    // Ohne Anmeldung erlaubt GitHub 60 Abfragen pro Stunde und Adresse (alle im Büro teilen sie sich).
    private readonly DispatcherTimer _updateTimer = new() { Interval = TimeSpan.FromMinutes(10) };
    // Firmenwissen der Ticket-KI: jede Stunde nachsehen, abgeglichen wird nur, wenn es fällig ist.
    private readonly DispatcherTimer _knowledgeTimer = new() { Interval = TimeSpan.FromHours(1) };
    private readonly WindowChrome _chrome = new()
    {
        CaptionHeight = 0,
        ResizeBorderThickness = new Thickness(0),
        CornerRadius = new CornerRadius(0),
        UseAeroCaptionButtons = false
    };
    private bool _glass;
    // Schliessen in zwei Schritten: erst die Oberfläche Offenes sichern lassen, dann wirklich zu.
    private bool _closeRequested;
    // Fokus-Modus: randlos über den ganzen Bildschirm, Alt+Tab wechselt im HUB.
    private readonly FocusMode _focus;

    /// <summary>Name und Symbol des Fensters (Taskleiste, Alt+Tab): die der Firma, leer = HUB. icon: PNG als data:-URL.</summary>
    public void SetBrand(string title, string icon)
    {
        Title = title.Length > 0 ? title : "HUB";
        const string png = "data:image/png;base64,";
        try
        {
            if (icon.StartsWith(png, StringComparison.Ordinal))
            {
                using var stream = new MemoryStream(Convert.FromBase64String(icon[png.Length..]));
                Icon = System.Windows.Media.Imaging.BitmapFrame.Create(stream, System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
                return;
            }
        }
        catch (Exception err)
        {
            Log.Line($"firmenlogo FEHLER: {err.Message}");
        }
        Icon = System.Windows.Media.Imaging.BitmapFrame.Create(new Uri("pack://application:,,,/assets/dayboard.ico"));
    }

    public MainWindow(Updater updater)
    {
        _updater = updater;
        _focus = new FocusMode(this, (name, data) => _bridge?.Emit(name, data));
        SetBrand("", "");
        MinWidth = 720;
        MinHeight = 520;
        // Bewusst NICHT WindowStyle.None: Windows animiert Maximieren,
        // Wiederherstellen und Minimieren nur bei Fenstern mit Titelleisten-Stil.
        // Die sichtbare Titelleiste entfernt stattdessen WindowChrome – die
        // Oberfläche zeichnet ihre eigene.
        WindowStyle = WindowStyle.SingleBorderWindow;
        ResizeMode = ResizeMode.CanResize;

        // Kein sichtbarer Systemrahmen, aber Andocken, Schatten und Animationen von Windows.
        WindowChrome.SetWindowChrome(this, _chrome);

        WindowBounds.Restore(this, WindowFile, 1180, 820);

        _root.Children.Add(_web);
        Content = _root;
        // Schon vor dem ersten Bild im richtigen Stil, damit nichts aufblitzt.
        SetGlass(ConfigService.Load().Str("style") == "glass");

        SourceInitialized += (_, _) =>
        {
            Native.StyleWindow(this);
            Native.FitMaximizedToWorkArea(this);
            Native.KeepBackdropActive(this, () => _glass);
            Native.SetAcrylic(this, _glass);
            _focus.Attach();
        };
        Loaded += async (_, _) =>
        {
            UpdateMaximizedInset(); // falls maximiert gestartet
            await InitWebView();
        };
        // Wechsel auf einen anderen Bildschirm im maximierten Zustand.
        DpiChanged += (_, _) => UpdateMaximizedInset();
        StateChanged += (_, _) => OnStateChanged();
        SizeChanged += (_, _) => RememberBounds();
        LocationChanged += (_, _) => RememberBounds();
        Closing += (_, e) =>
        {
            // Erster Versuch (Alt+F4, Taskleiste, Knopf): die Oberfläche schickt noch
            // gebündelte Speichervorgänge und offene Kommentare und ruft dann selbst
            // window.close. Antwortet sie nicht, schliesst der Zeitgeber nach 2 s trotzdem.
            if (!_closeRequested && _bridge is not null)
            {
                _closeRequested = true;
                e.Cancel = true;
                _bridge.Emit("app.closing", null);
                var fallback = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
                fallback.Tick += (_, _) =>
                {
                    fallback.Stop();
                    Log.Line("schliessen: Oberfläche hat nicht geantwortet – schliesse trotzdem");
                    Close();
                };
                fallback.Start();
                return;
            }
            _boundsTimer.Stop();
            SaveBounds();
            _focus.Dispose();
            _bridge?.FlushOnExit();
        };
        // Tastaturhook sicher entfernen, auch wenn das Fenster anders zugeht.
        Closed += (_, _) => _focus.Dispose();

        _boundsTimer.Tick += (_, _) =>
        {
            _boundsTimer.Stop();
            SaveBounds();
        };

        _updater.UpdateReady += version => Dispatcher.BeginInvoke(() => _bridge?.Emit("update.ready", version));
        // Den Stand im Hintergrund zusammenstellen (Dateien, Modelle, CLI-Suche) – der UI-Thread
        // darf dabei nie warten, sonst meldet Windows „reagiert nicht“ und schliesst den HUB.
        LocalAi.Changed += () => EmitInBackground("ai.state", LocalAi.State);
        LocalAi.ChatProgress += e => Dispatcher.BeginInvoke(() => _bridge?.Emit("ai.chat", e));
        Knowledge.Changed += () => EmitInBackground("ticketai.knowledge", Knowledge.State);
        _updateTimer.Tick += async (_, _) => await _updater.Check();
        _knowledgeTimer.Tick += (_, _) => _ = Task.Run(Knowledge.SyncIfDue);
    }

    private void EmitInBackground(string name, Func<System.Text.Json.Nodes.JsonObject> state) => _ = Task.Run(() =>
    {
        try
        {
            var data = state();
            Dispatcher.BeginInvoke(() => _bridge?.Emit(name, data));
        }
        catch (Exception err)
        {
            Log.Line($"{name} FEHLER: {err.Message}");
        }
    });

    private void RememberBounds()
    {
        if (!IsLoaded) return;
        _boundsTimer.Stop();
        _boundsTimer.Start();
    }

    /// <summary>Fenstergrösse speichern – im Fokus-Modus die Lage von vorher, nie das Vollbild.</summary>
    private void SaveBounds()
    {
        if (_focus.Active) WindowBounds.Save(WindowFile, _focus.SavedBounds, _focus.SavedMaximized);
        else WindowBounds.Save(this, WindowFile);
    }

    private void OnStateChanged()
    {
        _focus.OnStateChanged();
        UpdateMaximizedInset();
        _bridge?.Emit("window.state", WindowState == WindowState.Maximized ? "maximized" : "normal");
        RememberBounds();
    }

    /// <summary>Den über den Bildschirmrand ragenden Teil eines maximierten Fensters freilassen.</summary>
    private void UpdateMaximizedInset()
    {
        if (WindowState != WindowState.Maximized)
        {
            _root.Margin = new Thickness(0);
            return;
        }
        // Erst messen, wenn Windows das Fenster platziert hat.
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, () =>
        {
            if (WindowState == WindowState.Maximized) _root.Margin = Native.MaximizedOverhang(this);
        });
    }

    /// <summary>Zoom von Strg+Mausrad: bleibt über den Neustart erhalten, Strg+0 stellt 100 % wieder her.</summary>
    private void RestoreZoom()
    {
        var saved = (Store.ReadObject(ZoomFile)["factor"] as System.Text.Json.Nodes.JsonValue)?.TryGetValue<double>(out var factor) == true ? factor : 1;
        _web.ZoomFactor = Math.Clamp(saved, 0.5, 2.5);
        _web.ZoomFactorChanged += (_, _) => Store.TryWrite(ZoomFile, new System.Text.Json.Nodes.JsonObject { ["factor"] = Math.Round(_web.ZoomFactor, 3) }, "zoom");
        _web.PreviewKeyDown += (_, e) =>
        {
            if (System.Windows.Input.Keyboard.Modifiers == System.Windows.Input.ModifierKeys.Control && e.Key is System.Windows.Input.Key.D0 or System.Windows.Input.Key.NumPad0)
            {
                _web.ZoomFactor = 1;
                e.Handled = true;
            }
        };
    }

    private async Task InitWebView()
    {
        try
        {
            var env = await WebViewEnv.Get();
            await _web.EnsureCoreWebView2Async(env);
        }
        catch (Exception err)
        {
            Log.Line($"webview FEHLER: {err.Message}");
            MessageBox.Show(this,
                L.T("Die Oberfläche (Microsoft Edge WebView2) konnte nicht gestartet werden:") + "\n\n" + err.Message,
                "HUB", MessageBoxButton.OK, MessageBoxImage.Error);
            Close();
            return;
        }

        var core = _web.CoreWebView2;
        var settings = core.Settings;
        settings.AreDefaultContextMenusEnabled = false; // eigene Menüs in der Oberfläche
        settings.AreBrowserAcceleratorKeysEnabled = false; // Strg+R, F5 … übernimmt die App selbst
        settings.IsZoomControlEnabled = true; // Strg+Mausrad zoomt die ganze Oberfläche
        settings.IsPinchZoomEnabled = false;
        settings.IsStatusBarEnabled = false;
        settings.IsNonClientRegionSupportEnabled = true; // app-region: drag in der Titelleiste
#if DEBUG
        settings.AreDevToolsEnabled = true;
#else
        settings.AreDevToolsEnabled = false;
#endif

        var ui = Path.Combine(AppContext.BaseDirectory, "ui");
        core.SetVirtualHostNameToFolderMapping("app.dayboard", ui, CoreWebView2HostResourceAccessKind.DenyCors);

        // Links aus der Oberfläche nie in einem App-Fenster öffnen.
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            Browser.Open(e.Uri);
        };
        core.NavigationStarting += (_, e) =>
        {
            if (!e.Uri.StartsWith("https://app.dayboard/", StringComparison.OrdinalIgnoreCase))
            {
                e.Cancel = true;
                Browser.Open(e.Uri);
            }
        };

        RestoreZoom();

        _bridge = new Bridge(this, core, _updater);
        core.Navigate("https://app.dayboard/index.html");

        // Erst nach dem Start nach Updates sehen – der Start soll nicht warten.
        _ = Dispatcher.InvokeAsync(async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(3));
            var auto = ConfigService.Load().Bool(true, "autoUpdate");
            await _updater.Check();
            // Beim Start gleich installieren; die Oberfläche sichert vorher offene Kommentare.
            if (auto && _updater.PendingVersion is { } pending) _bridge?.Emit("update.auto", pending);
            _updateTimer.Start();
            // Beim ersten Start KI-Laufzeit und Standardmodell im Hintergrund holen.
            _ = Task.Run(LocalAi.EnsureInstalled);
            _ = Task.Run(StrataServer.Reattach);
            // Firmenwissen gleich im Hintergrund laden: sonst wartet die erste Ticket-KI-Frage darauf.
            Knowledge.WarmInBackground();
            _ = Task.Run(Knowledge.SyncIfDue);
            _knowledgeTimer.Start();
        });
    }

    public void BringToFront()
    {
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Show();
        Activate();
        Topmost = true;
        Topmost = false;
        Focus();
    }

    /// <summary>
    /// Stil „Apple Glass“: Fenster und Oberfläche durchsichtig, dahinter
    /// Acrylglas von Windows. Sonst die gewohnte dunkle Fläche.
    /// </summary>
    public void SetGlass(bool on)
    {
        _glass = on;
        Background = on ? Brushes.Transparent : new SolidColorBrush(WindowColor);
        _web.DefaultBackgroundColor = on
            ? System.Drawing.Color.Transparent
            : System.Drawing.Color.FromArgb(WindowColor.R, WindowColor.G, WindowColor.B);
        // Acryl braucht einen Glasrahmen über das ganze Fenster; sonst reicht
        // eine Zeile, damit Windows den Fensterschatten zeichnet.
        _chrome.GlassFrameThickness = on ? new Thickness(-1) : new Thickness(0, 0, 0, 1);
        Native.SetAcrylic(this, on);
    }

    public void ToggleMaximize()
    {
        // Im Fokus-Modus ist das Fenster schon bildschirmfüllend.
        if (_focus.Active) return;
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
    }

    /// <summary>Fokus-Modus ein/aus (siehe <see cref="FocusMode"/>). Liefert den neuen Zustand.</summary>
    public bool SetFocusMode(bool on) => _focus.Set(on);

    public bool IsFocusMode => _focus.Active;
}
