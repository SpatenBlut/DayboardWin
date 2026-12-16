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

    private static JsonObject Done(Action run)
    {
        run();
        return new JsonObject();
    }

    public static async Task<JsonNode?> Handle(string method, JsonArray args)
    {
        string Arg(int i) => i < args.Count ? args[i].Str() : "";
        try
        {
            var result = method switch
            {
                "sync.open" => await TeamSync.Open(),
                "sync.exchange" => await TeamSync.Exchange(Bridge.ArgArray(args, 0)),
                "sync.join" => await TeamSync.Join(Arg(0), Arg(1)),
                "sync.company" => await TeamSync.Company(),
                "sync.companyPublish" => await TeamSync.PublishCompany(args.Count > 0 ? args[0]!.GetValue<long>() : 0, Bridge.ArgObject(args, 1)),
                "sync.companyApplied" => new JsonObject { ["applied"] = TeamSync.AppliedCompany() },
                "sync.companyRemember" => Done(() => TeamSync.RememberCompany(Bridge.ArgObject(args, 0))),
                "sync.backupConfig" => Done(TeamSync.BackupConfig),
                "sync.mine" => await TeamSync.MySettings(),
                "sync.mineSave" => await TeamSync.SaveMySettings(args.Count > 0 ? args[0]!.GetValue<long>() : 0, Bridge.ArgObject(args, 1)),
                "sync.mineApplied" => new JsonObject { ["applied"] = Store.ReadObject(NoteSync.SettingsFile) },
                "sync.mineRemember" => Done(() => Store.Write(NoteSync.SettingsFile, Bridge.ArgObject(args, 0))),
                "sync.companyPrompts" => Done(() => AiPrompts.UseCompany(args.Count > 0 && args[0].Bool(false))),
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
