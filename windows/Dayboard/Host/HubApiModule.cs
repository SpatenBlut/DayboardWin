using System.Text.Json.Nodes;
using Dayboard.Core;

namespace Dayboard;

/// <summary>
/// Brücken-Methoden der HUB-Endpunkte (alle „hubapi.*“, ausser hubapi.notify, das das Fenster
/// braucht – siehe Bridge): die Liste für Einstellungen → KI-Endpunkte, Lesen aus dem Code einer
/// Automation, eine Automation der Art „KI“ ausführen und „KI schreibt den Code“.
/// Was eine Automation tun darf, prüft derselbe Weg wie bei der Ticket-KI (<see cref="TicketAi.ParseActions"/>,
/// Client „auto“): nur Lesen und lokale Aktionen, nie Vorschläge.
/// </summary>
internal static class HubApiModule
{
    public const string Prefix = "hubapi.";

    public static async Task<JsonNode?> Handle(string method, JsonArray args)
    {
        string Arg(int i) => i < args.Count ? args[i].Str() : "";
        try
        {
            switch (method)
            {
                case "hubapi.endpoints":
                {
                    var list = HubEndpoints.List();
                    list["ok"] = true;
                    return list;
                }
                case "hubapi.read":
                    return new JsonObject { ["ok"] = true, ["text"] = await TicketAi.ReadForCode(Bridge.ArgObject(args, 0)) };
                // Automation der Art „KI“: Anweisung und Ticket an die Ticket-KI, Client „auto“.
                case "hubapi.automation":
                {
                    var key = Arg(0).Trim().ToUpperInvariant();
                    if (!JiraClient.IsIssueKey(key)) throw new Exception(L.F("Ungültiges Ticket: {0}", key));
                    var instruction = Arg(1).Trim();
                    if (instruction.Length == 0) throw new Exception(L.T("Die Automation hat keine Anweisung."));
                    var history = new JsonArray { new JsonObject { ["role"] = "user", ["content"] = $"INSTRUCTION OF THE AUTOMATION for ticket {key}:\n{instruction}\n\nWHAT HAPPENED: {Arg(2)}\n\nCarry out the instruction now for {key} with one hub-actions block." } };
                    var result = await TicketAi.Chat($"auto-{Guid.NewGuid():N}", history, new JsonObject { ["ticket"] = key, ["client"] = HubEndpoints.Auto });
                    result["ok"] = true;
                    return result;
                }
                case "hubapi.writeCode":
                    return new JsonObject { ["ok"] = true, ["code"] = await TicketAi.WriteCode(Arg(0), Bridge.ArgObject(args, 1)) };
                default:
                    throw new Exception(L.F("Unbekannte Funktion: {0}", method));
            }
        }
        catch (Exception err)
        {
            Log.Line($"{method} FEHLER: {err.Message}");
            return new JsonObject { ["ok"] = false, ["error"] = err.Message };
        }
    }
}
