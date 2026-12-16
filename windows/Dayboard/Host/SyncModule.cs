using System.Net;
using System.Text.Json.Nodes;
using Dayboard.Core;

namespace Dayboard;

/// <summary>
/// Brücken-Methoden des Team-Syncs (alle „sync.*“, Core/TeamSync.cs). Fehler kommen als
/// { ok: false, error } zurück; removed heisst: Der Server kennt diesen PC nicht mehr.
/// </summary>
internal static class SyncModule
{
    public const string Prefix = "sync.";
    private static string _lastError = "";

    public static async Task<JsonNode?> Handle(string method, JsonArray args)
    {
        string Arg(int i) => i < args.Count ? args[i].Str() : "";
        try
        {
            var result = method switch
            {
                "sync.open" => await TeamSync.Open(),
                "sync.exchange" => await TeamSync.Exchange(Bridge.ArgArray(args, 0)),
                "sync.setup" => await TeamSync.Setup(Arg(0), Arg(1)),
                "sync.join" => await TeamSync.JoinWithInvite(Arg(0)),
                "sync.invite" => await TeamSync.Invite(Arg(0)),
                "sync.removeUser" => await TeamSync.RemoveUser(Arg(0)),
                "sync.leave" => await TeamSync.Leave(),
                _ => throw new Exception(L.F("Unbekannte Funktion: {0}", method))
            };
            result["ok"] = true;
            if (method == "sync.exchange") _lastError = "";
            return result;
        }
        catch (Exception err)
        {
            // Der Abgleich läuft alle paar Sekunden: denselben Fehler nur einmal protokollieren.
            if (method != "sync.exchange" || _lastError != err.Message) Log.Line($"{method} FEHLER: {err.Message}");
            if (method == "sync.exchange") _lastError = err.Message;
            return new JsonObject { ["ok"] = false, ["error"] = err.Message, ["removed"] = err is TeamSync.ServerException { Status: HttpStatusCode.Unauthorized } };
        }
    }
}
