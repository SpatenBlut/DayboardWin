using System.Text.Json.Nodes;
using System.Windows;
using Dayboard.Core;
using Microsoft.Web.WebView2.Core;

namespace Dayboard;

/// <summary>
/// Verbindung Oberfläche ↔ C#. Die Oberfläche schickt
/// <c>{ id, method, args }</c>, die Antwort kommt als <c>{ id, ok, result | error }</c>.
/// Ereignisse ohne Anfrage (Update bereit, Fensterzustand) als <c>{ event, data }</c>.
/// </summary>
public sealed class Bridge
{
    private readonly MainWindow _window;
    private readonly CoreWebView2 _core;
    private readonly Updater _updater;

    public Bridge(MainWindow window, CoreWebView2 core, Updater updater)
    {
        _window = window;
        _core = core;
        _updater = updater;
        _core.WebMessageReceived += async (_, e) => await OnMessage(e.WebMessageAsJson, DroppedPaths(e));
    }

    public void Emit(string name, JsonNode? data)
    {
        try
        {
            _core.PostWebMessageAsJson(new JsonObject { ["event"] = name, ["data"] = data }.ToJsonString());
        }
        catch
        {
            // Oberfläche (noch) nicht bereit.
        }
    }

    /// <summary>
    /// Beim Schliessen. Die Oberfläche hat ihre letzten Änderungen bereits geschickt
    /// (MainWindow wartet darauf, siehe „app.closing“), und jeder Schreibvorgang läuft
    /// synchron auf diesem Thread – hier ist also nichts mehr offen.
    /// </summary>
    public void FlushOnExit() => Log.Line("ENDE");

    /// <summary>Hineingezogene Dateien und Ordner: Die Oberfläche schickt die File-Objekte mit, nur der Host sieht ihren Pfad.</summary>
    private static List<string> DroppedPaths(CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            return e.AdditionalObjects?.OfType<CoreWebView2File>().Select(f => f.Path).Where(p => p.Length > 0).ToList() ?? [];
        }
        catch (Exception err) when (err is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            return [];
        }
    }

    private async Task OnMessage(string json, List<string> dropped)
    {
        JsonNode? id = null;
        try
        {
            var message = JsonNode.Parse(json) as JsonObject ?? throw new Exception(L.T("Ungültige Nachricht"));
            id = message["id"]?.DeepClone();
            var method = message.Str("method");
            var args = message["args"] as JsonArray ?? new JsonArray();

            var result = method == "ai.droppedPaths" ? ChatPaths.Describe(dropped) : await Dispatch(method, args);
            Reply(new JsonObject { ["id"] = id, ["ok"] = true, ["result"] = result });
        }
        catch (Exception err)
        {
            Log.Line($"bridge FEHLER: {err.Message}");
            Reply(new JsonObject { ["id"] = id, ["ok"] = false, ["error"] = err.Message });
        }
    }

    private void Reply(JsonObject message)
    {
        try { _core.PostWebMessageAsJson(message.ToJsonString()); }
        catch { /* Fenster wird gerade geschlossen */ }
    }

    private static JsonNode? Arg(JsonArray args, int index) => index < args.Count ? args[index]?.DeepClone() : null;
    private static string ArgStr(JsonArray args, int index) => index < args.Count ? args[index].Str() : "";

    /// <summary>Objekt-Argument als eigene Kopie, fehlt es: ein leeres (die Argumente hängen noch an der Nachricht).</summary>
    internal static JsonObject ArgObject(JsonArray args, int index) =>
        index < args.Count && args[index] is JsonObject value ? (JsonObject)value.DeepClone() : new JsonObject();

    /// <summary>Listen-Argument als eigene Kopie, fehlt es: eine leere.</summary>
    internal static JsonArray ArgArray(JsonArray args, int index) =>
        index < args.Count && args[index] is JsonArray value ? (JsonArray)value.DeepClone() : new JsonArray();

    private async Task<JsonNode?> Dispatch(string method, JsonArray args)
    {
        switch (method)
        {
            /* ------------------------------------------------------ daten */
            case "config.get":
                return ConfigService.Load();
            case "config.set":
                return ConfigService.Save(Arg(args, 0) as JsonObject ?? throw new Exception(L.T("Config fehlt")));

            case "todos.get":
                return Store.ReadArray(Store.TodosFile);
            case "todos.set":
                return Store.TryWrite(Store.TodosFile, Arg(args, 0) as JsonArray ?? throw new Exception(L.T("Todos fehlen")), "todos:set");

            case "ticketStatus.get":
                return Store.ReadObject(Store.TicketStatusFile);
            case "ticketStatus.set":
            {
                var statuses = Arg(args, 0) as JsonObject ?? throw new Exception(L.T("Ticket-Status fehlt"));
                var result = Store.TryWrite(Store.TicketStatusFile, statuses, "ticketStatus:set");
                var counts = statuses
                    .GroupBy(kv => kv.Value.Str("status") is { Length: > 0 } s ? s : "ohne")
                    .Select(g => $"\"{g.Key}\":{g.Count()}");
                Log.Line($"ticketStatus:set gespeichert: {{{string.Join(",", counts)}}}");
                return result;
            }

            case "desktop.get":
                return Store.Read(Store.DesktopFile);
            case "desktop.set":
                return Store.TryWrite(Store.DesktopFile, Arg(args, 0), "desktop:set");
            case "calendar.range":
                return await FetchCalendarRange(ArgStr(args, 0), ArgStr(args, 1));

            /* ------------------------------------------------ jira/kalender */
            case "jira.fetch":
                return await FetchJira();
            case "calendar.fetch":
                return await FetchCalendar();
            // „Verbindung testen“ in den Einstellungen – mit den eingetippten, noch nicht gespeicherten Werten.
            case "jira.test":
                try
                {
                    var config = new JsonObject { ["jira"] = new JsonObject { ["baseUrl"] = ArgStr(args, 0).Trim(), ["token"] = ArgStr(args, 1).Trim() } };
                    return new JsonObject { ["ok"] = true, ["name"] = await new JiraClient(config).TestConnection() };
                }
                catch (Exception err)
                {
                    return new JsonObject { ["ok"] = false, ["error"] = err.Message };
                }
            case "calendar.test":
                try
                {
                    var config = new JsonObject { ["calendar"] = new JsonObject { ["source"] = ArgStr(args, 0), ["icsUrl"] = ArgStr(args, 1).Trim() } };
                    var today = DateTime.Today;
                    var events = await Calendar.FetchRange(config, today, today.AddDays(14));
                    return new JsonObject { ["ok"] = true, ["count"] = events.Count };
                }
                catch (Exception err)
                {
                    return new JsonObject { ["ok"] = false, ["error"] = err.Message };
                }
            case "jira.weekly":
                try
                {
                    return await new JiraClient(ConfigService.Load()).WeeklyReport();
                }
                catch (Exception err)
                {
                    Log.Line($"wochenbericht FEHLER: {err.Message}");
                    return new JsonObject { ["ok"] = false, ["error"] = err.Message };
                }

            case "notifications.get":
                return Notifications.Items();
            case "notifications.markRead":
                return Notifications.MarkRead(ArgStr(args, 0));
            case "notifications.clear":
                return Notifications.Clear();

            /* ------------------------------------------------------ tickets */
            case "ticket.open":
                if (ConfigService.Load().Bool(true, "openTicketsInBrowser")) Browser.Open(ArgStr(args, 0));
                else TicketWindow.Open(ArgStr(args, 0), ArgStr(args, 1));
                return null;
            case "ticket.openInBrowser":
                Browser.Open(ArgStr(args, 0));
                return null;
            case "mail.compose":
                // Nur ein Entwurf im Mailprogramm – gesendet wird dort von Hand.
                Browser.ComposeMail(ArgStr(args, 0), ArgStr(args, 1), ArgStr(args, 2));
                return null;

            case "clipboard.write":
                Clipboard.SetText(ArgStr(args, 0));
                return null;

            /* ------------------------------------------------------- system */
            case "data.openFolder":
                Browser.OpenFolder(Store.Directory);
                return null;
            case "data.dir":
                return Store.Directory;
            case "autostart.get":
                return Autostart.IsEnabled();
            case "autostart.set":
                // Nur die installierte App trägt sich ein – ein Test-Build aus dem
                // Projektordner würde sonst den echten Autostart auf sich umbiegen.
                if (_updater.CanUpdate) Autostart.Set(args.Count > 0 && args[0].Bool(false));
                else Log.Line("autostart: Test-Build – Eintrag nicht geändert");
                return Autostart.IsEnabled();

            case "app.info":
                return new JsonObject
                {
                    ["version"] = _updater.CurrentVersion,
                    ["canUpdate"] = _updater.CanUpdate,
                    ["pendingUpdate"] = _updater.PendingVersion
                };
            case "app.seenVersion.get":
            {
                var file = Store.PathOf("seen-version.txt");
                if (File.Exists(file)) return File.ReadAllText(file).Trim();
                // Kein Merker, aber schon Daten: Update von einer Version ohne Patchnotes –
                // alles zeigen. Ohne Daten ist es eine frische Installation.
                return File.Exists(Store.PathOf(Store.ConfigFile)) ? "0.0.0" : "";
            }
            case "app.seenVersion.set":
                File.WriteAllText(Store.PathOf("seen-version.txt"), ArgStr(args, 0));
                return null;
            case "update.check":
                await _updater.Check();
                return _updater.PendingVersion;
            case "update.apply":
                _ = _window.Dispatcher.BeginInvoke(_updater.ApplyAndRestart);
                return null;

            /* ------------------------------------------------------ fenster */
            case "window.minimize":
                _window.WindowState = WindowState.Minimized;
                return null;
            case "window.toggleMaximize":
                _window.ToggleMaximize();
                return _window.WindowState == WindowState.Maximized;
            case "window.isMaximized":
                return _window.WindowState == WindowState.Maximized;
            case "window.close":
                _window.Close();
                return null;
            case "window.setBrand":
                _window.SetBrand(ArgStr(args, 0), ArgStr(args, 1));
                return null;
            case "window.setGlass":
                _window.SetGlass(Arg(args, 0)?.GetValue<bool>() == true);
                return null;
            case "window.startResize":
                // Im Fokus-Modus bleibt das Fenster bildschirmfüllend.
                if (!_window.IsFocusMode) Native.BeginSystemDrag(_window, ArgStr(args, 0));
                return null;
            case "window.focusMode":
                return _window.SetFocusMode(args.Count > 0 && args[0].Bool(false));
            case "window.isFocusMode":
                return _window.IsFocusMode;

            case "log":
                Log.Line($"ui: {ArgStr(args, 0)}");
                return null;

            // Endpunkt „notify“ (KI oder Automation): kleine Meldung unten links, Klick öffnet das Ticket.
            case "hubapi.notify":
            {
                var note = new JsonObject { ["id"] = $"hub-{Guid.NewGuid():N}", ["type"] = "hub", ["key"] = ArgStr(args, 1), ["text"] = TicketMemory.Cut(ArgStr(args, 0), 300) };
                _ = _window.Dispatcher.BeginInvoke(() => Toast.Notify([note], OpenNotification));
                return null;
            }

            /* ----------------------------------------------------------- ki */
            case "ai.pickFile":
            {
                // Eigene Modelldatei auf dem PC – wird nur gewählt, nicht kopiert.
                var dialog = new Microsoft.Win32.OpenFileDialog
                {
                    Title = L.T("KI-Modell wählen"),
                    Filter = L.T("GGUF-Modell (*.gguf)|*.gguf")
                };
                if (dialog.ShowDialog(_window) != true) return new JsonObject { ["ok"] = false };
                try
                {
                    LocalAi.Select(dialog.FileName);
                    return new JsonObject { ["ok"] = true };
                }
                catch (Exception err)
                {
                    return new JsonObject { ["ok"] = false, ["error"] = err.Message };
                }
            }

            case "ai.pickFolder":
            {
                var folder = new Microsoft.Win32.OpenFolderDialog { Title = L.T("Ordner der Wissensdatenbank wählen") };
                return folder.ShowDialog(_window) == true ? folder.FolderName : "";
            }

            case "ai.pickPaths":
            {
                // Dateien oder Ordner für den KI-Chat: Nur die Pfade gehen an die Oberfläche, gelesen wird später.
                if (ArgStr(args, 0) == "folder")
                {
                    var folders = new Microsoft.Win32.OpenFolderDialog { Title = L.T("Ordner anhängen"), Multiselect = true };
                    return folders.ShowDialog(_window) == true ? ChatPaths.Describe(folders.FolderNames) : new JsonArray();
                }
                var files = new Microsoft.Win32.OpenFileDialog { Title = L.T("Dateien anhängen"), Multiselect = true };
                return files.ShowDialog(_window) == true ? ChatPaths.Describe(files.FileNames) : new JsonArray();
            }

            default:
                // Werkzeuge mit eigenem Modul
                if (method.StartsWith(TicketsModule.Prefix, StringComparison.Ordinal)) return await TicketsModule.Handle(method, args);
                if (method.StartsWith(AiModule.Prefix, StringComparison.Ordinal)) return await AiModule.Handle(method, args);
                if (method.StartsWith(TicketAiModule.Prefix, StringComparison.Ordinal)) return await TicketAiModule.Handle(method, args);
                if (method.StartsWith(HubApiModule.Prefix, StringComparison.Ordinal)) return await HubApiModule.Handle(method, args);
                if (method.StartsWith(SyncModule.Prefix, StringComparison.Ordinal)) return await SyncModule.Handle(method, args);
                throw new Exception(L.F("Unbekannte Funktion: {0}", method));
        }
    }

    /// <summary>Klick auf die Meldung unten links: HUB nach vorn, die Oberfläche öffnet das Ticket.</summary>
    private void OpenNotification(JsonObject notification)
    {
        _window.BringToFront();
        Emit("notification.open", new JsonObject { ["id"] = notification.Str("id"), ["key"] = notification.Str("key") });
    }

    // Fehler als Wert zurückgeben, damit ein defektes Panel die anderen nicht abschiesst.
    private async Task<JsonNode> FetchJira()
    {
        try
        {
            var config = ConfigService.Load();
            var jira = new JiraClient(config);
            var items = await Task.Run(jira.FetchIssues);
            // Kommentare einmal holen: für die Glocke und für den automatischen Status.
            try
            {
                var me = await jira.CurrentUser();
                var keys = items.Select(i => i.Str("key")).Where(JiraClient.IsIssueKey).ToList();
                var comments = await Task.Run(() => jira.FetchComments(keys));
                if (me is { } self)
                {
                    JiraClient.AttachLastComments(items, comments, self);
                    var fresh = Notifications.Update(items, comments, self);
                    if (fresh.Count > 0) _ = _window.Dispatcher.BeginInvoke(() => Toast.Notify(fresh, OpenNotification));
                }
                // Ohne bekannten Benutzer lässt sich Eigenes nicht erkennen: nichts abgleichen, statt
                // eigene Kommentare zu melden – der nächste Abruf mit Benutzer holt alles nach.
                else Log.Line("jira: eigener Benutzer unbekannt – kein automatischer Status, keine Benachrichtigungen");
            }
            catch (Exception err)
            {
                Log.Line($"kommentare/notifications FEHLER: {err.Message}");
            }
            Log.Line($"jira ok ({items.Count} Tickets): {string.Join(" ", items.Select(i => $"{i.Str("key")}={i.Str("status")}"))}");
            return new JsonObject { ["ok"] = true, ["items"] = new JsonArray(items.Select(i => (JsonNode)i).ToArray()) };
        }
        catch (Exception err)
        {
            Log.Line($"jira FEHLER: {err.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = err.Message };
        }
    }

    /// <summary>Termine von–bis (ISO-Zeitpunkte aus der Oberfläche), höchstens 6 Wochen.</summary>
    private static async Task<JsonNode> FetchCalendarRange(string fromIso, string toIso)
    {
        try
        {
            if (!DateTime.TryParse(fromIso, null, System.Globalization.DateTimeStyles.RoundtripKind, out var from)
                || !DateTime.TryParse(toIso, null, System.Globalization.DateTimeStyles.RoundtripKind, out var to)
                || to <= from || (to - from).TotalDays > 42)
            {
                throw new Exception(L.T("Ungültiger Zeitraum"));
            }
            var items = await Calendar.FetchRange(ConfigService.Load(), from.ToLocalTime(), to.ToLocalTime());
            return new JsonObject
            {
                ["ok"] = true,
                ["items"] = new JsonArray(items.Select(e => (JsonNode)e.ToJson()).ToArray())
            };
        }
        catch (Exception err)
        {
            Log.Line($"kalender (zeitraum) FEHLER: {err.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = err.Message };
        }
    }

    private static async Task<JsonNode> FetchCalendar()
    {
        try
        {
            var (items, from, to) = await Calendar.Fetch(ConfigService.Load());
            return new JsonObject
            {
                ["ok"] = true,
                ["items"] = new JsonArray(items.Select(e => (JsonNode)e.ToJson()).ToArray()),
                ["range"] = new JsonObject { ["from"] = CalendarEvent.Iso(from), ["to"] = CalendarEvent.Iso(to) }
            };
        }
        catch (Exception err)
        {
            Log.Line($"kalender FEHLER: {err.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = err.Message };
        }
    }
}
