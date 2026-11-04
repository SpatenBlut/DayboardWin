using System.Text.Json.Nodes;
using Dayboard.Core;

namespace Dayboard;

/// <summary>
/// Brücken-Methoden der lokalen KI (alle „ai.*“, ausser der Dateiauswahl, die
/// das Fenster braucht – siehe Bridge). Fehler kommen als { ok: false, error }
/// zurück, damit die Oberfläche sie zeigt.
/// </summary>
internal static class AiModule
{
    public const string Prefix = "ai.";

    /// <summary>„Verbindung testen“: Strata finden und, wenn der Server läuft (oder schon läuft), eine Mini-Anfrage stellen.</summary>
    private static async Task<string> StrataTest()
    {
        var exe = StrataServer.FindCli(true) ?? throw new Exception("Strata nicht gefunden");
        if (!StrataServer.Running)
        {
            // Nicht dazwischenfunken, wenn Strata gerade startet oder eingerichtet wird.
            var adopted = await StrataServer.TryStatus();
            if (adopted is null) return "Strata startet gerade …";
            if (adopted == false)
            {
                var ready = StrataServer.IsReady(StrataServer.Selected());
                return $"Strata gefunden ({exe}) – Server läuft nicht, " + (ready ? "startet bei der ersten Anfrage" : "noch nicht eingerichtet");
            }
        }
        var (seconds, tps) = await StrataServer.Ping();
        var rate = tps > 0 ? $", ~{tps:0} tok/s" : "";
        return $"Klappt ✓ – Strata antwortet ({seconds:0.0} s{rate})";
    }

    public static async Task<JsonNode?> Handle(string method, JsonArray args)
    {
        string Arg(int i) => i < args.Count ? args[i].Str() : "";
        try
        {
            switch (method)
            {
                case "ai.state":
                    return LocalAi.State();
                case "ai.improve":
                    return new JsonObject { ["ok"] = true, ["text"] = await LocalAi.Improve(Arg(0)) };
                case "ai.reply":
                {
                    var ticket = args.Count > 0 && args[0] is JsonObject t ? (JsonObject)t.DeepClone() : throw new Exception("Ticket fehlt");
                    var (text, examples) = await LocalAi.Reply(ticket);
                    return new JsonObject { ["ok"] = true, ["text"] = text, ["examples"] = examples };
                }
                // Eigener Status per KI: Ticket samt Kommentaren frisch aus Jira, Stati und Notizen aus der Config,
                // deine bisherigen Entscheidungen von der Oberfläche (LocalAi.SuggestStatus).
                case "ai.status":
                {
                    var config = ConfigService.Load();
                    var ticket = await new JiraClient(config).TicketDetail(Arg(0));
                    var statuses = config["ownStatuses"] as JsonArray ?? new JsonArray();
                    var notes = config["noteTemplates"] as JsonArray ?? new JsonArray();
                    var hints = args.Count > 1 && args[1] is JsonObject h ? (JsonObject)h.DeepClone() : new JsonObject();
                    var result = await LocalAi.SuggestStatus(ticket, statuses, notes, hints);
                    result["ok"] = true;
                    return result;
                }
                case "ai.chat":
                {
                    var history = (args.Count > 1 ? args[1] as JsonArray : null)?.DeepClone() as JsonArray ?? new JsonArray();
                    var result = await LocalAi.Chat(Arg(0), history, args.Count > 2 && args[2].Bool(false), args.Count > 3 && args[3].Bool(false), Arg(4));
                    result["ok"] = true;
                    return result;
                }
                case "ai.prompts":
                    return new JsonObject { ["ok"] = true, ["prompts"] = AiPrompts.List() };
                case "ai.promptSet":
                    AiPrompts.Set(Arg(0), Arg(1));
                    return new JsonObject { ["ok"] = true, ["prompts"] = AiPrompts.List() };
                case "ai.setContext":
                    LocalAi.SetContext(args.Count > 0 ? args[0].Int(0) : 0);
                    break;
                case "ai.setOptions":
                    LocalAi.SetOptions(args.Count > 0 && args[0] is JsonObject options ? (JsonObject)options.DeepClone() : new JsonObject());
                    break;
                case "ai.unload":
                    // Strata beendet seinen Server über die CLI (bis zu 20 s) – nicht auf dem UI-Thread.
                    await Task.Run(LocalAi.Unload);
                    break;
                case "ai.setEngine":
                    LocalAi.SetEngine(Arg(0));
                    break;
                case "ai.strataOptions":
                    LocalAi.SetStrataOptions(args.Count > 0 && args[0] is JsonObject strata ? (JsonObject)strata.DeepClone() : new JsonObject());
                    break;
                case "ai.strataStart":
                    StrataServer.BeginSetup();
                    break;
                case "ai.strataStop":
                    _ = Task.Run(() => StrataServer.Stop("von Hand", true));
                    break;
                case "ai.strataCancel":
                    StrataServer.Cancel();
                    break;
                case "ai.strataDetect":
                    StrataServer.FindCli(true);
                    LocalAi.NotifyChanged();
                    break;
                case "ai.strataTest":
                    return new JsonObject { ["ok"] = true, ["text"] = await StrataTest() };
                case "ai.webKeySave":
                    await WebSearch.SaveKey(Arg(0));
                    break;
                case "ai.webKeyRemove":
                    WebSearch.RemoveKey();
                    break;
                // Links aus der Websuche: in Firefox, nicht im Browser für Tickets.
                case "ai.webOpen":
                    Browser.OpenWeb(Arg(0));
                    break;
                case "ai.chatList":
                    return new JsonObject { ["ok"] = true, ["chats"] = ChatStore.List() };
                case "ai.chatGet":
                    return new JsonObject { ["ok"] = true, ["chat"] = ChatStore.Get(Arg(0)) };
                case "ai.chatSave":
                    ChatStore.Save(args.Count > 0 && args[0] is JsonObject chat ? (JsonObject)chat.DeepClone() : throw new Exception("Chat fehlt"));
                    break;
                case "ai.chatDelete":
                    ChatStore.Delete(Arg(0));
                    break;
                case "ai.chatStop":
                    LocalAi.StopChat();
                    break;
                case "ai.hfSearch":
                {
                    var found = await LocalAi.SearchHuggingFace(Arg(0));
                    found["ok"] = true;
                    return found;
                }
                case "ai.hfFiles":
                {
                    var files = await LocalAi.HuggingFaceFiles(Arg(0));
                    files["ok"] = true;
                    return files;
                }
                case "ai.providerSave":
                    await CloudAi.Save(args.Count > 0 && args[0] is JsonObject provider ? (JsonObject)provider.DeepClone() : new JsonObject());
                    break;
                case "ai.providerRefresh":
                    await CloudAi.Refresh(Arg(0));
                    break;
                case "ai.providerRemove":
                    CloudAi.Remove(Arg(0));
                    break;
                case "ai.providerShow":
                    CloudAi.Show(Arg(0), Arg(1), args.Count > 2 && args[2].Bool(false));
                    break;
                case "ai.chatModel":
                    CloudAi.SetChatModel(Arg(0));
                    break;
                case "ai.ticketModel":
                    ClaudeCli.SetTicketModel(Arg(0));
                    break;
                case "ai.claudeRefresh":
                    await ClaudeCli.Refresh();
                    break;
                case "ai.claudeLogin":
                    ClaudeCli.Login();
                    break;
                case "ai.claudeLogout":
                    await ClaudeCli.Logout();
                    break;
                case "ai.claudeTest":
                    return new JsonObject { ["ok"] = true, ["text"] = await ClaudeCli.Test() };
                case "ai.claudeKeySave":
                    ClaudeCli.SaveKey(Arg(0));
                    break;
                case "ai.claudeKeyRemove":
                    ClaudeCli.RemoveKey();
                    break;
                case "ai.download":
                    await LocalAi.DownloadFromHuggingFace(Arg(0));
                    break;
                case "ai.setup":
                    LocalAi.EnsureInstalled();
                    break;
                case "ai.cancel":
                    LocalAi.Cancel();
                    break;
                case "ai.select":
                    LocalAi.Select(Arg(0));
                    break;
                case "ai.remove":
                    LocalAi.Remove(Arg(0));
                    break;
                case "ai.openFolder":
                    Directory.CreateDirectory(LocalAi.Directory);
                    Browser.OpenFolder(LocalAi.Directory);
                    break;
                default:
                    throw new Exception($"Unbekannte Funktion: {method}");
            }
            return new JsonObject { ["ok"] = true };
        }
        catch (Exception err)
        {
            Log.Line($"{method} FEHLER: {err.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = err.Message };
        }
    }
}
