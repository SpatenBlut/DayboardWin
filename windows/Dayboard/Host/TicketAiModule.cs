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
                    var history = (args.Count > 1 ? args[1] as JsonArray : null)?.DeepClone() as JsonArray ?? new JsonArray();
                    var options = args.Count > 2 && args[2] is JsonObject o ? (JsonObject)o.DeepClone() : new JsonObject();
                    var result = await TicketAi.Chat(Arg(0), history, options);
                    result["ok"] = true;
                    return result;
                }
                case "ticketai.stop":
                    TicketAi.Stop();
                    break;
                case "ticketai.confirm":
                {
                    var edits = args.Count > 1 && args[1] is JsonObject e ? (JsonObject)e.DeepClone() : new JsonObject();
                    var result = await TicketAi.Confirm(Arg(0), edits);
                    result["ok"] = true;
                    return result;
                }
                case "ticketai.decline":
                    TicketAi.Decline(Arg(0));
                    break;
                case "ticketai.summary":
                    return new JsonObject { ["ok"] = true, ["text"] = await TicketAi.Summarize(Arg(0)) };
                case "ticketai.note":
                    return new JsonObject { ["ok"] = true, ["text"] = await TicketAi.WriteNote(Arg(0)) };

                case "ticketai.tasks":
                {
                    var input = args.Count > 0 && args[0] is JsonObject o ? (JsonObject)o.DeepClone() : new JsonObject();
                    return new JsonObject { ["ok"] = true, ["tasks"] = await TicketAi.DailyTasks(input) };
                }

                case "ticketai.bridgePrompt":
                {
                    var history = (args.Count > 0 ? args[0] as JsonArray : null)?.DeepClone() as JsonArray ?? new JsonArray();
                    var options = args.Count > 1 && args[1] is JsonObject o ? (JsonObject)o.DeepClone() : new JsonObject();
                    var result = await TicketAi.BridgePrompt(history, options);
                    result["ok"] = true;
                    return result;
                }
                case "ticketai.bridgeAnswer":
                {
                    var options = args.Count > 2 && args[2] is JsonObject o ? (JsonObject)o.DeepClone() : new JsonObject();
                    var result = TicketAi.BridgeAnswer(Arg(0), Arg(1), options);
                    result["ok"] = true;
                    return result;
                }

                case "ticketai.chatList":
                    return new JsonObject { ["ok"] = true, ["chats"] = ChatStore.List(TicketAi.ChatFolder) };
                case "ticketai.chatGet":
                    return new JsonObject { ["ok"] = true, ["chat"] = ChatStore.Get(Arg(0), TicketAi.ChatFolder) };
                case "ticketai.chatSave":
                    ChatStore.Save(args.Count > 0 && args[0] is JsonObject chat ? (JsonObject)chat.DeepClone() : throw new Exception("Chat fehlt"), TicketAi.ChatFolder);
                    break;
                case "ticketai.chatDelete":
                    ChatStore.Delete(Arg(0), TicketAi.ChatFolder);
                    break;

                case "ticketai.knowledge":
                    return Knowledge.State();
                case "ticketai.sync":
                    Knowledge.BeginSync();
                    break;
                case "ticketai.vaultOpen":
                    TicketVault.EnsureCreated();
                    Browser.OpenFolder(TicketVault.Folder);
                    break;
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

    /// <summary>Leeres Feld: mit dem gespeicherten Token testen.</summary>
    private static string TestToken(string typed) =>
        typed.Trim().Length > 0 ? typed : ConfigService.Load().Str("confluence", "token");
}
