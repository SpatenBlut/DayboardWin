using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Dayboard.Core;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Dayboard;

/// <summary>
/// Ein einziges, wiederverwendetes Ticket-Fenster: ein weiterer Klick lädt das
/// nächste Ticket darin nach. Eigenes WebView2-Profil „jira“ – die Anmeldung
/// bleibt zwischen Fenstern und Neustarts erhalten.
/// </summary>
public sealed class TicketWindow : Window
{
    private static TicketWindow? _instance;
    private static readonly SolidColorBrush Bg = new(Color.FromRgb(0x11, 0x12, 0x15));
    private static readonly SolidColorBrush Bar = new(Color.FromRgb(0x17, 0x18, 0x1c));
    private static readonly SolidColorBrush Text = new(Color.FromRgb(0xc4, 0xc8, 0xd0));

    private readonly WebView2 _web = new();
    private readonly DispatcherTimer _boundsTimer = new() { Interval = TimeSpan.FromMilliseconds(400) };
    private string _key;
    private string _url; // Das zuletzt verlangte Ticket: Init navigiert erst, wenn WebView2 bereit ist.

    public static void Open(string url, string key)
    {
        if (!Browser.IsWebUrl(url)) return;

        if (_instance is { } existing)
        {
            if (existing._key != key)
            {
                existing._key = key;
                existing.Title = key;
                existing.Navigate(url);
            }
            if (existing.WindowState == WindowState.Minimized) existing.WindowState = WindowState.Normal;
            existing.Activate();
            return;
        }

        _instance = new TicketWindow(url, key);
        _instance.Show();
    }

    private TicketWindow(string url, string key)
    {
        _key = key;
        _url = url;
        Title = key;
        Icon =System.Windows.Media.Imaging.BitmapFrame.Create(new Uri("pack://application:,,,/assets/dayboard.ico"));
        MinWidth = 480;
        MinHeight = 360;
        Background = Bg;
        WindowBounds.Restore(this, Store.TicketWindowFile, 1100, 860);

        var toolbar = new StackPanel { Orientation = Orientation.Horizontal, Background = Bar, Height = 34 };
        toolbar.Children.Add(ToolButton(L.T("‹  Zurück"), () => { if (_web.CanGoBack) _web.GoBack(); }));
        toolbar.Children.Add(ToolButton(L.T("↻  Neu laden"), () => _web.Reload()));
        toolbar.Children.Add(ToolButton(L.T("Im Browser öffnen"), () => Browser.Open(_web.Source?.ToString())));
        toolbar.Children.Add(ToolButton(L.T("Link kopieren"), () => Clipboard.SetText(_web.Source?.ToString() ?? "")));

        var layout = new DockPanel();
        DockPanel.SetDock(toolbar, Dock.Top);
        layout.Children.Add(toolbar);
        layout.Children.Add(_web);
        Content = layout;

        _web.DefaultBackgroundColor = System.Drawing.Color.FromArgb(0x11, 0x12, 0x15);

        SourceInitialized += (_, _) => Native.StyleWindow(this);
        Loaded += async (_, _) => await Init();
        SizeChanged += (_, _) => RememberBounds();
        LocationChanged += (_, _) => RememberBounds();
        StateChanged += (_, _) => RememberBounds();
        PreviewKeyDown += (_, e) => { if (e.Key == Key.Escape) Close(); };
        Closing += async (_, _) =>
        {
            _boundsTimer.Stop();
            WindowBounds.Save(this, Store.TicketWindowFile);
            await PersistSessionCookies();
        };
        Closed += (_, _) => _instance = null;
        _boundsTimer.Tick += (_, _) =>
        {
            _boundsTimer.Stop();
            WindowBounds.Save(this, Store.TicketWindowFile);
        };
    }

    private static Button ToolButton(string label, Action action)
    {
        var button = new Button
        {
            Content = label,
            Foreground = Text,
            Background = Brushes.Transparent,
            BorderThickness = new Thickness(0),
            Padding = new Thickness(12, 0, 12, 0),
            Cursor = Cursors.Hand,
            FontSize = 12.5,
            FocusVisualStyle = null
        };
        button.Click += (_, _) => action();
        return button;
    }

    private void RememberBounds()
    {
        if (!IsLoaded) return;
        _boundsTimer.Stop();
        _boundsTimer.Start();
    }

    private void Navigate(string url)
    {
        _url = url;
        // Noch nicht bereit: nicht über Source gehen, das startet WebView2 ohne das Profil „jira“.
        _web.CoreWebView2?.Navigate(url);
    }

    private async Task Init()
    {
        try
        {
            var env = await WebViewEnv.Get();
            var options = env.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "jira";
            await _web.EnsureCoreWebView2Async(env, options);
        }
        catch (Exception err)
        {
            Log.Line($"ticket-fenster FEHLER: {err.Message}");
            Browser.Open(_url);
            Close();
            return;
        }

        var core = _web.CoreWebView2;
        // Titel bleibt die Ticket-Nummer, auch wenn die Seite ihren eigenen setzt.
        core.DocumentTitleChanged += (_, _) => Title = _key;
        // Anmelde-Cookies laufend dauerhaft machen – nicht erst beim Schliessen.
        core.NavigationCompleted += async (_, _) => await PersistSessionCookies();

        // Rechtsklick: „Im Browser öffnen“ als Ausweg, falls die Anmeldung hakt.
        core.ContextMenuRequested += (_, e) =>
        {
            var target = e.ContextMenuTarget.HasLinkUri ? e.ContextMenuTarget.LinkUri : core.Source;
            var item = core.Environment.CreateContextMenuItem(
                L.T(e.ContextMenuTarget.HasLinkUri ? "Link im Browser öffnen" : "Im Browser öffnen"),
                null, CoreWebView2ContextMenuItemKind.Command);
            item.CustomItemSelected += (_, _) => Dispatcher.BeginInvoke(() => Browser.Open(target));
            e.MenuItems.Insert(0, item);
            e.MenuItems.Insert(1, core.Environment.CreateContextMenuItem("", null, CoreWebView2ContextMenuItemKind.Separator));
        };

        core.Navigate(_url);
    }

    /// <summary>
    /// Jira/SSO legen die Anmeldung oft nur in Session-Cookies ab, die beim
    /// Beenden verloren gehen. Sie bekommen hier ein Ablaufdatum (30 Tage) und
    /// überleben damit den Neustart. Läuft die Sitzung serverseitig ab, ist
    /// trotzdem eine neue Anmeldung nötig.
    /// </summary>
    private async Task PersistSessionCookies()
    {
        try
        {
            var manager = _web.CoreWebView2?.CookieManager;
            if (manager is null) return;
            var cookies = await manager.GetCookiesAsync(null);
            var changed = 0;
            foreach (var cookie in cookies.Where(c => c.IsSession))
            {
                cookie.Expires = DateTime.Now.AddDays(30);
                manager.AddOrUpdateCookie(cookie);
                changed++;
            }
            if (changed > 0) Log.Line($"jira-cookies: {changed} Sitzungs-Cookies dauerhaft gemacht");
        }
        catch (Exception err)
        {
            Log.Line($"jira-cookies FEHLER: {err.Message}");
        }
    }
}
