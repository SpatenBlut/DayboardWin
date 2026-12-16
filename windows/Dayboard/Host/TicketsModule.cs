using System.Text.Json.Nodes;
using Dayboard.Core;

namespace Dayboard;

/// <summary>
/// Brücken-Methoden des Werkzeugs „Tickets“ (alle „tickets.*“). Eigene Datei,
/// damit Bridge.Dispatch nicht jedes Werkzeug einzeln kennen muss – weitere
/// Werkzeuge bekommen ihr eigenes Modul nach demselben Muster.
/// Fehler kommen als { ok: false, error } zurück, damit die Oberfläche sie zeigt.
/// </summary>
internal static class TicketsModule
{
    public const string Prefix = "tickets.";

    public static async Task<JsonNode?> Handle(string method, JsonArray args)
    {
        string Arg(int i) => i < args.Count ? args[i].Str() : "";
        try
        {
            var jira = new JiraClient(ConfigService.Load());
            switch (method)
            {
                case "tickets.list":
                {
                    var keys = Bridge.ArgArray(args, 2).Select(k => k.Str()).ToList();
                    var (items, total) = await jira.ListTickets(Arg(0), Arg(1), keys);
                    return new JsonObject { ["ok"] = true, ["total"] = total, ["items"] = new JsonArray(items.Select(i => (JsonNode)i).ToArray()) };
                }
                case "tickets.detail":
                {
                    var detail = await jira.TicketDetail(Arg(0));
                    // Nebenher den Verlauf im Vault nachführen; die Anzeige wartet nicht darauf.
                    var copy = (JsonObject)detail.DeepClone();
                    _ = Task.Run(() => { if (TicketArchive.IsMine(copy)) TicketArchive.Save(copy); });
                    return new JsonObject { ["ok"] = true, ["ticket"] = detail };
                }
                case "tickets.approvals":
                {
                    var keys = ((args.Count > 0 ? args[0] as JsonArray : null) ?? new JsonArray()).Select(k => k.Str()).ToList();
                    return new JsonObject { ["ok"] = true, ["approvals"] = await jira.ApprovalSummaries(keys) };
                }
                case "tickets.resolved":
                {
                    var keys = ((args.Count > 0 ? args[0] as JsonArray : null) ?? new JsonArray()).Select(k => k.Str()).ToList();
                    return new JsonObject { ["ok"] = true, ["keys"] = (await jira.ResolvedAmong(keys)).ToJsonArray() };
                }
                // Eintritte: Konto, Rufnummer, Passwort und Home-Freigabe nachsehen – nur lesend (Core/Onboarding.cs).
                case "tickets.onboardingCheck":
                {
                    var check = await Onboarding.Check(Bridge.ArgArray(args, 0).Select(a => a.Str()), Bridge.ArgObject(args, 1));
                    check["ok"] = true;
                    return check;
                }
                // Excel-Tabelle der Eintritte: lesen (Kopie), Vorschau (Kopie) und – nach dem Klick – Lücken einer Zeile füllen.
                case "tickets.onboardingTable":
                {
                    var table = await OnboardingTable.Read();
                    table["ok"] = true;
                    return table;
                }
                case "tickets.onboardingTableColumns":
                {
                    var columns = await OnboardingTable.Columns(Bridge.ArgObject(args, 0));
                    columns["ok"] = true;
                    return columns;
                }
                case "tickets.onboardingTablePreview":
                    return new JsonObject { ["ok"] = true, ["plan"] = await OnboardingTableWriter.Preview(Bridge.ArgObject(args, 0)) };
                case "tickets.onboardingTableWrite":
                    return new JsonObject { ["ok"] = true, ["plan"] = await OnboardingTableWriter.Write(Bridge.ArgObject(args, 0), Bridge.ArgObject(args, 1)) };
                case "tickets.phoneCheck":
                {
                    var check = await Onboarding.PhoneNumbers(Bridge.ArgArray(args, 0).Select(n => n.Str()));
                    check["ok"] = true;
                    return check;
                }
                // Wer ich in Jira bin, in derselben Schreibweise wie assigneeKey; leer, wenn Jira nicht antwortet.
                case "tickets.me":
                    return new JsonObject { ["ok"] = true, ["key"] = (await jira.CurrentUser())?.Key ?? "" };
                case "tickets.image":
                    return new JsonObject { ["ok"] = true, ["dataUrl"] = await jira.ImageDataUrl(Arg(0)) };
                case "tickets.users":
                    return new JsonObject { ["ok"] = true, ["users"] = await jira.SearchUsers(Arg(0), Arg(1)) };
                case "tickets.learn":
                    return await TicketMemory.Collect(jira);
                // Nur lesend: wie „@Name“ beim Senden zu [~benutzername] würde (Test, ohne etwas zu senden).
                case "tickets.mentions":
                    return new JsonObject { ["ok"] = true, ["text"] = await jira.LinkMentions(Arg(0), Arg(1)) };
                case "tickets.comment":
                    await jira.AddComment(Arg(0), Arg(1), args.Count > 2 && args[2].Bool(false));
                    return new JsonObject { ["ok"] = true };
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
