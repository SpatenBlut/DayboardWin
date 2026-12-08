using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Gespeicherte Unterhaltungen des KI-Chats: je Chat eine Datei
/// chats\&lt;id&gt;.json im Datenordner (atomar geschrieben wie alles andere).
/// Inhalt: { id, title, created, updated, model, messages: [{ role, content, thinking?, stats?, error? }] }.
/// Die Ticket-KI hat ihren eigenen Ordner (<see cref="TicketAi.ChatFolder"/>) – ihre
/// Chats enthalten Firmenwissen und erscheinen nie im KI-Chat mit seinen Cloud-Modellen.
/// </summary>
public static class ChatStore
{
    private const string DefaultFolder = "chats";
    private static readonly Regex ValidId = new("^[a-z0-9-]{4,64}$");

    private static string NameOf(string id, string folder) =>
        ValidId.IsMatch(id) ? Path.Combine(folder, id + ".json") : throw new Exception(L.T("Ungültige Chat-Kennung"));

    /// <summary>Alle Chats ohne Nachrichten, zuletzt geänderte zuerst.</summary>
    public static JsonArray List(string folder = DefaultFolder)
    {
        var dir = Store.PathOf(folder);
        var list = new List<JsonObject>();
        if (Directory.Exists(dir))
        {
            foreach (var file in Directory.GetFiles(dir, "*.json"))
            {
                if (Store.Read(Path.Combine(folder, Path.GetFileName(file))) is not JsonObject chat) continue;
                list.Add(new JsonObject
                {
                    ["id"] = chat.Str("id"),
                    ["title"] = chat.Str("title"),
                    ["updated"] = chat.Str("updated"),
                    ["count"] = (chat["messages"] as JsonArray)?.Count ?? 0
                });
            }
        }
        return new JsonArray(list.OrderByDescending(c => c.Str("updated"), StringComparer.Ordinal).Select(c => (JsonNode)c).ToArray());
    }

    public static JsonObject Get(string id, string folder = DefaultFolder) =>
        Store.Read(NameOf(id, folder)) as JsonObject ?? throw new Exception(L.T("Chat nicht gefunden"));

    public static void Save(JsonObject chat, string folder = DefaultFolder)
    {
        var id = chat.Str("id");
        if (chat["messages"] is not JsonArray) throw new Exception(L.T("Chat ohne Nachrichten"));
        Store.Write(NameOf(id, folder), chat);
    }

    public static void Delete(string id, string folder = DefaultFolder)
    {
        var file = Store.PathOf(NameOf(id, folder));
        foreach (var path in new[] { file, file + ".bak" })
        {
            if (File.Exists(path)) File.Delete(path);
        }
        Log.Line($"ki-chat: Chat {id} gelöscht");
    }
}
