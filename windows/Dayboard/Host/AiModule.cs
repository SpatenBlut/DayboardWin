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
                case "ai.chat":
                {
                    var history = (args.Count > 1 ? args[1] as JsonArray : null)?.DeepClone() as JsonArray ?? new JsonArray();
                    var result = await LocalAi.Chat(Arg(0), history, args.Count > 2 && args[2].Bool(false));
                    result["ok"] = true;
                    return result;
                }
                case "ai.setContext":
                    LocalAi.SetContext(args.Count > 0 ? args[0].Int(0) : 0);
                    break;
                case "ai.setOptions":
                    LocalAi.SetOptions(args.Count > 0 && args[0] is JsonObject options ? (JsonObject)options.DeepClone() : new JsonObject());
                    break;
                case "ai.unload":
                    LocalAi.Unload();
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
