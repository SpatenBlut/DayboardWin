using System.Text.Json.Nodes;
using Dayboard.Core;

namespace Dayboard;

/// <summary>
/// Brücken-Methoden der Ticket-KI (alle „ticketai.*“): Chat, einzelne Aufgaben,
/// gespeicherte Chats und das Firmenwissen aus Confluence. Nach Jira geschrieben wird
/// nur über „ticketai.confirm“, also nach einem Klick des Menschen in der Karte. Einen
/// Weg zu den Cloud-Anbietern des KI-Chats gibt es nicht – siehe <see cref="TicketAi"/>.
/// Neben der lokalen KI antwortet nur Claude, wenn es hier gewählt ist. Die Brücke baut
/// und prüft nur Text; das Einfügen im Claude-Chat macht der Mensch.
/// </summary>
internal static class TicketAiModule
{
    public const string Prefix = "ticketai.";

    public static async Task<JsonNode?> Handle(string method, JsonArray args)
    {
        string Arg(int i) => i < args.Count ? args[i].Str() : "";
        try
        {
            switch (method)
            {
                case "ticketai.chat":
                {
                    var result = await TicketAi.Chat(Arg(0), Bridge.ArgArray(args, 1), Bridge.ArgObject(args, 2));
                    result["ok"] = true;
                    return result;
                }
                case "ticketai.stop":
                    TicketAi.Stop();
                    break;
                case "ticketai.confirm":
                {
                    var result = await TicketAi.Confirm(Arg(0), Bridge.ArgObject(args, 1));
                    result["ok"] = true;
                    return result;
                }
                case "ticketai.decline":
                    TicketAi.Decline(Arg(0));
                    break;
                case "ticketai.summary":
                    return new JsonObject { ["ok"] = true, ["text"] = await TicketAi.Summarize(Arg(0)) };
                case "ticketai.isNotebook":
                    return new JsonObject { ["ok"] = true, ["notebook"] = await TicketAi.IsNotebookRequest(Arg(0)) };
                case "ticketai.note":
                    return new JsonObject { ["ok"] = true, ["text"] = await TicketAi.WriteNote(Arg(0)) };

                case "ticketai.tasks":
                    return new JsonObject { ["ok"] = true, ["tasks"] = await TicketAi.DailyTasks(Bridge.ArgObject(args, 0)) };

                case "ticketai.bridgePrompt":
                {
                    var result = await TicketAi.BridgePrompt(Bridge.ArgArray(args, 0), Bridge.ArgObject(args, 1));
                    result["ok"] = true;
                    return result;
                }
                case "ticketai.bridgeAnswer":
                {
                    var result = TicketAi.BridgeAnswer(Arg(0), Arg(1), Bridge.ArgObject(args, 2));
                    result["ok"] = true;
                    return result;
                }

                case "ticketai.chatList":
                    return new JsonObject { ["ok"] = true, ["chats"] = ChatStore.List(TicketAi.ChatFolder) };
                case "ticketai.chatGet":
                    return new JsonObject { ["ok"] = true, ["chat"] = ChatStore.Get(Arg(0), TicketAi.ChatFolder) };
                case "ticketai.chatSave":
                    ChatStore.Save(args.Count > 0 && args[0] is JsonObject chat ? (JsonObject)chat.DeepClone() : throw new Exception(L.T("Chat fehlt")), TicketAi.ChatFolder);
                    break;
                case "ticketai.chatDelete":
                    ChatStore.Delete(Arg(0), TicketAi.ChatFolder);
                    break;

                case "ticketai.knowledge":
                    return await Task.Run(Knowledge.State);
                case "ticketai.sync":
                    Knowledge.BeginSync();
                    break;
                case "ticketai.vaultFolders":
                {
                    var overview = await Task.Run(() => TicketVault.Overview(Arg(0)));
                    overview["ok"] = true;
                    return overview;
                }
                case "ticketai.vaultOpen":
                    if (!TicketVault.Enabled) throw new Exception(L.T("Die Wissensdatenbank ist ausgeschaltet. Einschalten kannst du sie unter Einstellungen → Wissensdatenbank."));
                    TicketVault.EnsureCreated();
                    Browser.OpenFolder(Arg(0) == "ai" ? TicketVault.AiFolder : TicketVault.Folder);
                    break;
                // Verläufe der offenen Tickets unter AI	ickets nachführen (nur lesend in Jira).
                case "ticketai.archive":
                {
                    var synced = await TicketArchive.Sync(JiraClient.ReadOnly(ConfigService.Load()), Bridge.ArgArray(args, 0));
                    TicketAi.LearnFromResolvedInBackground();
                    return synced;
                }
                case "ticketai.explain":
                    await TicketArchive.Explain(JiraClient.ReadOnly(ConfigService.Load()), Arg(0).Trim().ToUpperInvariant(), Arg(1), Arg(2));
                    break;
                // „/merken“: Der Mensch schreibt selbst ins Gedächtnis der KI.
                case "ticketai.remember":
                    return new JsonObject { ["ok"] = true, ["path"] = TicketAi.Remember(Arg(0)) };
                case "ticketai.syncCancel":
                    Knowledge.Cancel();
                    break;
                case "ticketai.forget":
                    Knowledge.Forget();
                    return new JsonObject { ["ok"] = true, ["config"] = ConfigService.ForgetConfluence() };
                // „Verbindung testen“ – mit den eingetippten, noch nicht gespeicherten Werten.
                case "ticketai.test":
                    return new JsonObject { ["ok"] = true, ["name"] = await new ConfluenceClient(Arg(0), TestToken(Arg(1))).TestConnection() };

                default:
                    throw new Exception(L.F("Unbekannte Funktion: {0}", method));
            }
            return new JsonObject { ["ok"] = true };
        }
        catch (Exception err)
        {
            Log.Line($"{method} FEHLER: {err.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = err.Message };
        }
    }

    /// <summary>Leeres Feld: mit dem gespeicherten Token testen.</summary>
    private static string TestToken(string typed) =>
        typed.Trim().Length > 0 ? typed : ConfigService.Load().Str("confluence", "token");
}
