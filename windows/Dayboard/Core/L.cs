using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Sprache der Meldungen, die der Host an die Oberfläche gibt (Fehler, „erledigt“-Texte,
/// Beschriftungen in Listen) – wie in der Oberfläche (ui/js/i18n.js): config.json „language“,
/// „en“ (Standard) oder „de“. Die Texte stehen im Code auf Deutsch; die englischen kommen aus
/// den Wörterbüchern in L.En.*.cs. Nicht übersetzt werden debug.log, Prompts an die KI (die sind
/// englisch) und was die KI schreibt – sie antwortet in der Sprache der Frage bzw. des Tickets.
/// </summary>
internal static partial class L
{
    private static readonly Dictionary<string, string> En = Build();

    private static Dictionary<string, string> Build()
    {
        var d = new Dictionary<string, string>(StringComparer.Ordinal);
        AddCore(d);
        AddCore2(d);
        AddHost(d);
        return d;
    }

    // Je Bereich eine Datei (L.En.Core.cs, L.En.Core2.cs, L.En.Host.cs); fehlt eine, bleibt es beim Deutschen.
    static partial void AddCore(Dictionary<string, string> d);
    static partial void AddCore2(Dictionary<string, string> d);
    static partial void AddHost(Dictionary<string, string> d);

    private static string _lang = "en";
    private static long _readAt;

    /// <summary>Gewählte Sprache, höchstens alle paar Sekunden aus der Config gelesen.</summary>
    public static string Lang
    {
        get
        {
            var now = Environment.TickCount64;
            if (now - Interlocked.Read(ref _readAt) > 3000)
            {
                try
                {
                    _lang = ConfigService.Load().Str("language") == "de" ? "de" : "en";
                }
                catch
                {
                    // Config gerade nicht lesbar: letzte Sprache behalten.
                }
                Interlocked.Exchange(ref _readAt, now);
            }
            return _lang;
        }
    }

    /// <summary>Sprache beim nächsten Zugriff neu lesen (nach dem Speichern der Config).</summary>
    public static void Forget() => Interlocked.Exchange(ref _readAt, long.MinValue / 2);

    /// <summary>Text in der gewählten Sprache.</summary>
    public static string T(string german) => Lang == "en" && En.TryGetValue(german, out var english) ? english : german;

    /// <summary>Wie string.Format, mit übersetzter Vorlage: L.F("Ticket {0} fehlt.", key).</summary>
    public static string F(string german, params object?[] args) => string.Format(T(german), args);
}
