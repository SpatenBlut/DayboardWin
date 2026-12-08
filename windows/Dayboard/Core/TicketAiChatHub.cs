using System.Text;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Der KI-Chat steuert den HUB über dieselben Endpunkte wie die Ticket-KI (<see cref="HubEndpoints"/>,
/// Client „chat“): Regeln im Prompt, Lesen in weiteren Durchgängen, Aktionen geprüft durch
/// <see cref="ParseActions"/>, Vorschläge nur als Karte. Der Chat kann an einen Cloud-Anbieter
/// gehen; darum sind Endpunkte, die Ticket- oder Firmendaten lesen, dort im Standard aus.
/// </summary>
public static partial class TicketAi
{
    /// <summary>Kurzer Kontext für den KI-Chat: Datum, eigene Stati (für status) und Pipelines.</summary>
    private static string ChatContext(List<JsonNode?> statuses, JsonObject config)
    {
        var text = new StringBuilder();
        text.AppendLine($"TODAY: {DateTime.Now:yyyy-MM-dd}");
        if (HubEndpoints.Enabled(HubEndpoints.Chat, "status", config))
        {
            text.AppendLine("OWN STATUSES:");
            for (var i = 0; i < statuses.Count; i++) text.AppendLine($"{Letter(i)}: {statuses[i].Str("label")}");
        }
        var pipelines = PipelineList(config).OfType<JsonObject>().ToList();
        if (pipelines.Count > 0)
        {
            text.AppendLine("TICKET PIPELINES (id: name, steps as id \"label\"):");
            foreach (var p in pipelines)
            {
                var steps = (p["steps"] as JsonArray ?? []).Select(s => $"{s.Str("id")} \"{s.Str("label")}\"");
                var autos = (p["automations"] as JsonArray ?? []).Count;
                text.AppendLine($"{p.Str("id")}: {p.Str("name")}; steps: {string.Join(", ", steps)}{(autos > 0 ? $"; {autos} automation(s)" : "")}");
            }
        }
        return text.ToString();
    }

    /// <summary>
    /// Eine Antwort des KI-Chats mit HUB-Aktionen. ask stellt eine Anfrage an das gewählte Modell
    /// (lokal, Cloud oder Claude) mit einer Kopie der Nachrichten. Ausgeführt wird hier nur das
    /// Lesen und der Ordner AI; lokale Aktionen führt die Oberfläche aus, Vorschläge erst nach dem Klick.
    /// </summary>
    internal static async Task<JsonObject> ChatWithHub(string id, JsonArray messages, Func<JsonArray, Task<JsonObject>> ask, int readLimit, CancellationToken ct)
    {
        const string client = HubEndpoints.Chat;
        var config = ConfigService.Load();
        var statuses = OwnStatuses(config);
        var system = messages[0]!.AsObject();
        system["content"] = system.Str("content") + "\n\nYou are built into HUB, the agent's desktop app, and can act in it.\n" +
            ToolRules(true, client) + "\n" + ChatContext(statuses, config) + RulesReminder;

        var allowed = new HashSet<string>(); // Tickets, die die KI hier gelesen hat
        var web = new WebScope([]);
        var parsed = new ParsedActions();
        var parts = new List<string>();
        var thoughts = new List<string>();
        var readLabels = new List<string>();
        JsonObject result;
        for (var round = 0; ; round++)
        {
            result = await ask((JsonArray)messages.DeepClone());
            var answer = result.Str("text");
            if (result.Str("thinking") is { Length: > 0 } thought) thoughts.Add(thought);
            if (StripActions(answer) is { Length: > 0 } written) parts.Add(written);
            if (result.Bool(false, "stopped")) break;

            ParseActions(answer, allowed, statuses, parsed, client: client);
            if (parsed.Reads.Count == 0 || round >= MaxReadRounds) break;

            var labels = parsed.Reads.Select(ReadLabel).Distinct().ToList();
            readLabels.AddRange(labels);
            LocalAi.EmitChat(new JsonObject { ["id"] = id, ["type"] = "round", ["reads"] = labels.ToJsonArray() });
            Log.Line($"ki-chat: liest {string.Join(", ", parsed.Reads.Select(r => r.Str("what")))}");
            messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = answer });
            messages.Add(new JsonObject { ["role"] = "user", ["content"] = await RunReads(parsed.Reads, allowed, web, readLimit, round + 1 >= MaxReadRounds, ct) });
        }

        result["text"] = string.Join("\n\n", parts);
        if (thoughts.Count > 0) result["thinking"] = string.Join("\n\n", thoughts);
        result["actions"] = parsed.Actions;
        result["proposals"] = parsed.Proposals;
        result["vault"] = (result.Bool(false, "stopped") ? [] : RunVault(parsed)).ToJsonArray();
        result["reads"] = readLabels.Distinct().ToJsonArray();
        if (parsed.Rejected.Count > 0)
        {
            result["rejected"] = parsed.Rejected.ToJsonArray();
            Log.Line($"ki-chat: {parsed.Rejected.Count} Aktion(en) verworfen: {string.Join(" | ", parsed.Rejected)}");
        }
        return result;
    }
}
