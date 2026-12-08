using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using System.Windows.Threading;
using Dayboard.Core;

namespace Dayboard;

/// <summary>
/// Kleine Meldung unten links auf dem Hauptbildschirm: neues Ticket oder neuer
/// Kommentar einer anderen Person. Liegt über allem, nimmt aber nie den Fokus –
/// wer gerade tippt, tippt weiter. Klick öffnet das Ticket im HUB, nach ein paar
/// Sekunden verschwindet sie von selbst (nicht, solange die Maus darauf steht).
/// </summary>
internal sealed class Toast : Window
{
    private const double Edge = 16;
    private static readonly TimeSpan Stay = TimeSpan.FromSeconds(8);
    private static Toast? _current;

    private readonly DispatcherTimer _timer = new() { Interval = Stay };

    private static SolidColorBrush Solid(byte r, byte g, byte b)
    {
        var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
        brush.Freeze();
        return brush;
    }

    private static readonly Brush PanelBrush = Solid(0x1b, 0x1f, 0x28);
    private static readonly Brush LineBrush = Solid(0x2c, 0x31, 0x3d);
    private static readonly Brush TextColor = Solid(0xe6, 0xe8, 0xec);
    private static readonly Brush Muted = Solid(0x8b, 0x90, 0x9b);
    private static readonly Brush Accent = Solid(0x5b, 0x8c, 0xff);

    /// <summary>Zeigt die neueste Meldung; weitere aus demselben Abruf stehen als „+ n weitere“ darunter.</summary>
    public static void Notify(IReadOnlyList<JsonObject> fresh, Action<JsonObject> open)
    {
        if (fresh.Count == 0) return;
        try
        {
            _current?.Close();
            _current = new Toast(fresh[0], fresh.Count - 1, open);
            _current.Show();
        }
        catch (Exception err)
        {
            Log.Line($"meldung FEHLER: {err.Message}");
        }
    }

    private Toast(JsonObject notification, int more, Action<JsonObject> open)
    {
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        ShowActivated = false;
        Focusable = false;
        Topmost = true;
        Width = 340;
        SizeToContent = SizeToContent.Height;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Cursor = Cursors.Hand;
        // Bis die Höhe feststeht ausserhalb des Bildes, damit nichts an falscher Stelle aufblitzt.
        Left = -10000;
        Top = -10000;
        Opacity = 0;

        var isComment = notification.Str("type") == "comment";
        var author = notification.Str("author") is { Length: > 0 } a ? a : "?";

        var dot = new Ellipse { Width = 8, Height = 8, Fill = Accent, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 8, 0) };
        var key = new TextBlock { Text = notification.Str("key") is { Length: > 0 } k ? k : "HUB", Foreground = TextColor, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
        var kind = new TextBlock
        {
            Text = isComment ? L.F("Kommentar von {0}", author) : L.T(notification.Str("type") == "hub" ? "Meldung einer Automation" : "Neues Ticket"),
            Foreground = Muted,
            Margin = new Thickness(8, 0, 8, 0),
            TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center
        };
        var close = new TextBlock
        {
            Text = "✕",
            Foreground = Muted,
            FontSize = 11,
            Padding = new Thickness(6, 2, 0, 2),
            ToolTip = L.T("Schliessen"),
            VerticalAlignment = VerticalAlignment.Center
        };
        close.MouseLeftButtonUp += (_, e) =>
        {
            e.Handled = true; // nur schliessen, das Ticket nicht öffnen
            Close();
        };

        var head = new DockPanel { LastChildFill = true };
        DockPanel.SetDock(dot, Dock.Left);
        DockPanel.SetDock(key, Dock.Left);
        DockPanel.SetDock(close, Dock.Right);
        head.Children.Add(dot);
        head.Children.Add(key);
        head.Children.Add(close);
        head.Children.Add(kind);

        var body = new StackPanel();
        body.Children.Add(head);
        var text = notification.Str("text") is { Length: > 0 } t ? t : notification.Str("summary");
        if (text.Length > 0)
        {
            body.Children.Add(new TextBlock
            {
                Text = text,
                Foreground = TextColor,
                TextWrapping = TextWrapping.Wrap,
                TextTrimming = TextTrimming.CharacterEllipsis,
                MaxHeight = 54, // drei Zeilen
                LineHeight = 18,
                Margin = new Thickness(0, 6, 0, 0)
            });
        }
        if (more > 0)
        {
            body.Children.Add(new TextBlock
            {
                Text = more == 1 ? L.T("+ 1 weitere Meldung") : L.F("+ {0} weitere Meldungen", more),
                Foreground = Muted,
                FontSize = 12,
                Margin = new Thickness(0, 6, 0, 0)
            });
        }

        FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI");
        FontSize = 13;
        Content = new Border
        {
            Background = PanelBrush,
            BorderBrush = LineBrush,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            Padding = new Thickness(14, 11, 12, 12),
            Child = body
        };

        SourceInitialized += (_, _) => NoActivate();
        ContentRendered += (_, _) => Place();
        MouseLeftButtonUp += (_, _) =>
        {
            Close();
            open(notification);
        };
        MouseEnter += (_, _) => _timer.Stop();
        MouseLeave += (_, _) => _timer.Start();
        _timer.Tick += (_, _) => Close();
        Closed += (_, _) =>
        {
            _timer.Stop();
            if (ReferenceEquals(_current, this)) _current = null;
        };
    }

    /// <summary>Unten links im Arbeitsbereich des Hauptbildschirms (über der Taskleiste), dann einblenden.</summary>
    private void Place()
    {
        var work = SystemParameters.WorkArea;
        Left = work.Left + Edge;
        Top = work.Bottom - ActualHeight - Edge;
        BeginAnimation(OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(180)));
        _timer.Start();
    }

    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int WS_EX_NOACTIVATE = 0x08000000;
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr hwnd, int index, int value);

    /// <summary>Kein Fokus beim Klick, kein Eintrag in Alt+Tab.</summary>
    private void NoActivate()
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        SetWindowLong(hwnd, GWL_EXSTYLE, GetWindowLong(hwnd, GWL_EXSTYLE) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
    }
}
