using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Endpunkte rund um Pipelines (config.json „pipelines“) und eigene Endpunkte: lesen, lokale
/// Aktionen prüfen (Schritt, Pipeline eines Tickets, Mail-Entwurf, Meldung) und Vorschläge,
/// die erst nach dem Klick in der Karte die Config ändern. Ausgeführt werden lokale Aktionen
/// in der Oberfläche (hub-actions.js), Automationen in pipeline-automations.js.
/// </summary>
public static partial class TicketAi
{
    private const int MaxCode = 20_000;
    private const int MaxSteps = 40;

    [GeneratedRegex(@"^[^@\s;,]+@[^@\s;,]+(\s*[;,]\s*[^@\s;,]+@[^@\s;,]+)*$")] private static partial Regex MailRx();

    private static string NewId(string prefix) =>
        $"{prefix}-{DateTimeOffset.Now.ToUnixTimeMilliseconds():x}{Random.Shared.Next(4096):x3}";

    private static JsonArray PipelineList(JsonObject config) => config["pipelines"] as JsonArray ?? [];

    /// <summary>Pipeline nach ID, sonst nach Name (ohne Gross-/Kleinschreibung).</summary>
    private static JsonObject? FindPipeline(JsonObject config, string idOrName)
    {
        var wanted = idOrName.Trim();
        if (wanted.Length == 0) return null;
        var list = PipelineList(config).OfType<JsonObject>().ToList();
        return list.FirstOrDefault(p => p.Str("id") == wanted)
            ?? list.FirstOrDefault(p => p.Str("name").Equals(wanted, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Schritt nach ID, sonst nach Text.</summary>
    private static JsonObject? FindStep(JsonObject pipeline, string idOrLabel)
    {
        var wanted = idOrLabel.Trim();
        if (wanted.Length == 0) return null;
        var steps = (pipeline["steps"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        return steps.FirstOrDefault(s => s.Str("id") == wanted)
            ?? steps.FirstOrDefault(s => s.Str("label").Equals(wanted, StringComparison.OrdinalIgnoreCase));
    }

    private static string TriggerText(string trigger, string stepLabel) => trigger switch
    {
        "enter" => "wenn ein Ticket in die Pipeline kommt",
        "step" => $"wenn „{stepLabel}“ abgehakt wird",
        "done" => "wenn alle Schritte erledigt sind",
        "comment" => "bei einem neuen Kommentar",
        "refresh" => "bei jedem Abruf",
        _ => trigger
    };

    /// <summary>read pipelines: alles, was die KI zum Anlegen und Ändern braucht.</summary>
    private static JsonObject PipelinesView() => new()
    {
        ["pipelines"] = PipelineList(ConfigService.Load()).DeepClone(),
        ["triggers"] = "enter = ticket comes into the pipeline, step = that step gets checked, done = all steps checked, comment = new comment in the ticket, refresh = every refresh (code only)",
        ["codeApi"] = HubEndpoints.CodeApi
    };

    /* ------------------------------------------------------------- lokal */

    /// <summary>Prüft step, ticket_pipeline, mail und notify. Ausgeführt werden sie in der Oberfläche.</summary>
    private static JsonObject ValidateHubLocal(JsonNode item, string ticket, bool known)
    {
        var type = item.Str("type");
        if (type is "step" or "ticket_pipeline" && !known) throw new Exception($"Das Ticket {ticket} ist hier nicht bekannt.");
        switch (type)
        {
            case "step":
            {
                var entry = Store.ReadObject(Store.TicketStatusFile)[ticket];
                var pipelineId = entry?["checklist"] is null ? "" : entry.Str("pipeline") is { Length: > 0 } own ? own : "notebook";
                var pipeline = FindPipeline(ConfigService.Load(), pipelineId) ?? throw new Exception($"{ticket} steht in keiner Pipeline.");
                var step = FindStep(pipeline, item.Str("step")) ?? throw new Exception($"Den Schritt „{item.Str("step")}“ gibt es in „{pipeline.Str("name")}“ nicht.");
                return new JsonObject { ["type"] = "step", ["ticket"] = ticket, ["step"] = step.Str("id"), ["label"] = step.Str("label"), ["done"] = item.Bool(true, "done") };
            }
            case "ticket_pipeline":
            {
                var wanted = item.Str("pipeline").Trim();
                if (wanted is "" or "none" or "null") return new JsonObject { ["type"] = type, ["ticket"] = ticket, ["pipeline"] = null, ["name"] = "" };
                var pipeline = FindPipeline(ConfigService.Load(), wanted) ?? throw new Exception($"Die Pipeline „{wanted}“ gibt es nicht.");
                return new JsonObject { ["type"] = type, ["ticket"] = ticket, ["pipeline"] = pipeline.Str("id"), ["name"] = pipeline.Str("name") };
            }
            case "mail":
            {
                var to = item.Str("to").Trim();
                if (to.Length > 0 && !MailRx().IsMatch(to)) throw new Exception($"„{TicketMemory.Cut(to, 80)}“ ist keine Mail-Adresse.");
                var subject = Clean(item.Str("subject").Replace('\n', ' '), 200);
                var text = Clean(item.Str("text"), 8000);
                if (subject.Length + text.Length == 0) throw new Exception("Die Mail ist leer.");
                return new JsonObject { ["type"] = type, ["to"] = to, ["subject"] = subject, ["text"] = text };
            }
            case "notify":
            {
                var text = Clean(item.Str("text"), 300);
                if (text.Length == 0) throw new Exception("Die Meldung ist leer.");
                return new JsonObject { ["type"] = type, ["ticket"] = JiraClient.IsIssueKey(ticket) ? ticket : "", ["text"] = text };
            }
            default:
                throw new Exception($"Unbekannte Aktion: {type}");
        }
    }

    /* -------------------------------------------------------- vorschläge */

    /// <summary>Prüft einen Vorschlag zu Pipeline oder Automation und füllt Aktion und Karte.</summary>
    private static void ProposePipeline(JsonNode item, JsonObject action, JsonObject card)
    {
        var config = ConfigService.Load();
        card["confirm"] = "Speichern";
        switch (item.Str("type"))
        {
            case "pipeline_save":
            {
                var id = item.Str("id").Trim();
                var existing = id.Length > 0 ? FindPipeline(config, id) ?? throw new Exception($"Die Pipeline „{id}“ gibt es nicht.") : null;
                var name = Clean(item.Str("name").Replace('\n', ' '), 80);
                if (name.Length == 0) name = existing.Str("name");
                if (name.Length == 0) throw new Exception("Die Pipeline braucht einen Namen.");
                var match = item["match"] is null ? existing.Str("match") : Clean(item.Str("match"), 300);
                var steps = item["steps"] is JsonArray list
                    ? list.Select(s => Clean((s is JsonObject o ? o.Str("label") : s.Str()).Replace('\n', ' '), 120)).Where(s => s.Length > 0).Distinct().Take(MaxSteps).ToList()
                    : (existing?["steps"] as JsonArray ?? []).Select(s => s.Str("label")).ToList();
                if (steps.Count == 0) throw new Exception("Die Pipeline braucht mindestens einen Schritt.");
                action["id"] = existing?.Str("id") ?? "";
                action["name"] = name;
                action["match"] = match;
                action["steps"] = steps.ToJsonArray();

                var detail = new StringBuilder();
                if (existing is not null && existing.Str("name") != name) detail.Append($"Name: {existing.Str("name")} → {name}\n");
                detail.Append($"Titel enthält: {(match.Length > 0 ? match : "(nur von Hand)")}\n");
                detail.Append("Schritte: ").Append(string.Join(" · ", steps.Select((s, i) => $"{i + 1}. {s}")));
                var gone = (existing?["steps"] as JsonArray ?? []).Select(s => s.Str("label")).Where(l => !steps.Contains(l, StringComparer.OrdinalIgnoreCase)).ToList();
                if (gone.Count > 0) detail.Append($"\nEntfällt: {string.Join(", ", gone)}");
                card["title"] = existing is null ? $"Pipeline anlegen: {name}" : $"Pipeline ändern: {existing.Str("name")}";
                card["detail"] = detail.ToString();
                break;
            }
            case "pipeline_delete":
            {
                var pipeline = FindPipeline(config, item.Str("id")) ?? throw new Exception($"Die Pipeline „{item.Str("id")}“ gibt es nicht.");
                action["id"] = pipeline.Str("id");
                card["title"] = $"Pipeline entfernen: {pipeline.Str("name")}";
                card["detail"] = "Tickets darin zeigen wieder Notizen; ihre Häkchen bleiben gespeichert. Die Automationen der Pipeline fallen weg.";
                card["danger"] = true;
                card["confirm"] = "Entfernen";
                break;
            }
            case "automation_save":
            {
                var pipeline = FindPipeline(config, item.Str("pipeline")) ?? throw new Exception($"Die Pipeline „{item.Str("pipeline")}“ gibt es nicht.");
                var autos = pipeline["automations"] as JsonArray ?? [];
                var id = item.Str("id").Trim();
                var existing = id.Length > 0 ? autos.FirstOrDefault(a => a.Str("id") == id) ?? throw new Exception($"Die Automation „{id}“ gibt es nicht.") : null;
                var trigger = item.Str("trigger").Trim() is { Length: > 0 } t ? t : existing.Str("trigger");
                if (!HubEndpoints.Triggers.Contains(trigger)) throw new Exception($"Den Auslöser „{trigger}“ gibt es nicht (enter, step, done, comment, refresh).");
                var mode = item.Str("mode") is "ai" or "code" ? item.Str("mode")
                    : existing.Str("mode") is { Length: > 0 } before ? before
                    : item.Str("instruction").Trim().Length > 0 ? "ai" : "code";
                if (mode == "ai" && trigger == "refresh") throw new Exception("Bei jedem Abruf geht nur Code – die KI wäre dafür zu langsam.");
                var stepLabel = "";
                if (trigger == "step")
                {
                    var step = FindStep(pipeline, item.Str("step") is { Length: > 0 } s ? s : existing.Str("step"))
                        ?? throw new Exception($"Für den Auslöser „Schritt“ fehlt ein Schritt von „{pipeline.Str("name")}“.");
                    action["step"] = step.Str("id");
                    stepLabel = step.Str("label");
                }
                var field = mode == "code" ? "code" : "instruction";
                var body = item.Str(field).Trim().Length > 0 ? item.Str(field) : existing.Str(field);
                if (body.Trim().Length == 0) throw new Exception(mode == "code" ? "Der Code der Automation fehlt." : "Die Anweisung an die KI fehlt.");
                if (body.Length > MaxCode) throw new Exception("Die Automation ist zu lang.");
                var name = Clean(item.Str("name").Replace('\n', ' '), 80) is { Length: > 0 } n ? n : existing.Str("name") is { Length: > 0 } old ? old : "Automation";

                action["pipeline"] = pipeline.Str("id");
                action["id"] = existing.Str("id");
                action["name"] = name;
                action["trigger"] = trigger;
                action["mode"] = mode;
                action["body"] = body;
                action["enabled"] = item.Bool(existing.Bool(true, "enabled"), "enabled");
                card["title"] = existing is null ? $"Automation anlegen: {name}" : $"Automation ändern: {name}";
                card["detail"] = $"Pipeline „{pipeline.Str("name")}“ · {TriggerText(trigger, stepLabel)} · {(mode == "code" ? "eigener Code (Sandkasten)" : "die KI führt die Anweisung aus")}";
                card["text"] = body;
                card["editable"] = true;
                card["code"] = mode == "code";
                break;
            }
            case "automation_delete":
            {
                var pipeline = FindPipeline(config, item.Str("pipeline")) ?? throw new Exception($"Die Pipeline „{item.Str("pipeline")}“ gibt es nicht.");
                var auto = (pipeline["automations"] as JsonArray ?? []).FirstOrDefault(a => a.Str("id") == item.Str("id").Trim())
                    ?? throw new Exception($"Die Automation „{item.Str("id")}“ gibt es nicht.");
                action["pipeline"] = pipeline.Str("id");
                action["id"] = auto.Str("id");
                card["title"] = $"Automation entfernen: {auto.Str("name")}";
                card["detail"] = $"Aus der Pipeline „{pipeline.Str("name")}“.";
                card["danger"] = true;
                card["confirm"] = "Entfernen";
                break;
            }
        }
    }

    /// <summary>Führt einen bestätigten Vorschlag zu Pipeline oder Automation aus. Der Stand kann sich seither geändert haben.</summary>
    private static JsonObject ExecutePipeline(JsonObject action, JsonObject edits)
    {
        var config = ConfigService.Load();
        if (config["pipelines"] is not JsonArray pipelines) config["pipelines"] = pipelines = [];
        string done;
        switch (action.Str("type"))
        {
            case "pipeline_save":
            {
                var id = action.Str("id");
                var existing = id.Length > 0 ? FindPipeline(config, id) ?? throw new Exception("Die Pipeline gibt es nicht mehr.") : null;
                var oldSteps = (existing?["steps"] as JsonArray ?? []).OfType<JsonObject>().ToList();
                var steps = new JsonArray((action["steps"] as JsonArray ?? []).Select(s =>
                {
                    var label = s.Str();
                    var old = oldSteps.FirstOrDefault(o => o.Str("label").Equals(label, StringComparison.OrdinalIgnoreCase));
                    // Gleicher Text: gleiche ID, daran hängen die Häkchen.
                    return (JsonNode?)new JsonObject { ["id"] = old?.Str("id") ?? NewId("s"), ["label"] = label };
                }).ToArray());
                if (existing is not null)
                {
                    existing["name"] = action.Str("name");
                    existing["match"] = action.Str("match");
                    existing["steps"] = steps;
                    done = $"Pipeline „{action.Str("name")}“ geändert";
                }
                else
                {
                    pipelines.Add(new JsonObject { ["id"] = NewId("p"), ["name"] = action.Str("name"), ["match"] = action.Str("match"), ["steps"] = steps, ["automations"] = new JsonArray() });
                    done = $"Pipeline „{action.Str("name")}“ angelegt";
                }
                break;
            }
            case "pipeline_delete":
            {
                var pipeline = FindPipeline(config, action.Str("id")) ?? throw new Exception("Die Pipeline gibt es nicht mehr.");
                pipelines.Remove(pipeline);
                done = $"Pipeline „{pipeline.Str("name")}“ entfernt";
                break;
            }
            case "automation_save":
            {
                var pipeline = FindPipeline(config, action.Str("pipeline")) ?? throw new Exception("Die Pipeline gibt es nicht mehr.");
                if (pipeline["automations"] is not JsonArray autos) pipeline["automations"] = autos = [];
                var mode = action.Str("mode");
                var body = edits["text"] is not null ? edits.Str("text") : action.Str("body");
                if (body.Trim().Length == 0) throw new Exception("Die Automation ist leer.");
                if (body.Length > MaxCode) throw new Exception("Die Automation ist zu lang.");
                var auto = new JsonObject
                {
                    ["id"] = action.Str("id") is { Length: > 0 } id ? id : NewId("a"),
                    ["name"] = action.Str("name"),
                    ["enabled"] = action.Bool(true, "enabled"),
                    ["trigger"] = action.Str("trigger"),
                    ["step"] = action.Str("step"),
                    ["mode"] = mode,
                    [mode == "code" ? "code" : "instruction"] = body,
                    ["by"] = "ai"
                };
                var index = autos.ToList().FindIndex(a => a.Str("id") == auto.Str("id"));
                if (index >= 0)
                {
                    // Was die KI nicht kennt (z. B. die andere Art), bleibt stehen.
                    var old = autos[index]!.AsObject();
                    foreach (var (key, value) in auto) old[key] = value?.DeepClone();
                }
                else autos.Add(auto);
                done = $"Automation „{auto.Str("name")}“ {(index >= 0 ? "geändert" : "angelegt")}";
                break;
            }
            case "automation_delete":
            {
                var pipeline = FindPipeline(config, action.Str("pipeline")) ?? throw new Exception("Die Pipeline gibt es nicht mehr.");
                var autos = pipeline["automations"] as JsonArray ?? [];
                var auto = autos.FirstOrDefault(a => a.Str("id") == action.Str("id")) ?? throw new Exception("Die Automation gibt es nicht mehr.");
                autos.Remove(auto);
                done = $"Automation „{auto.Str("name")}“ entfernt";
                break;
            }
            default:
                throw new Exception("Unbekannte Aktion.");
        }
        return new JsonObject { ["done"] = done, ["config"] = ConfigService.Save(config) };
    }

    /* ------------------------------------------------------ für den code */

    [GeneratedRegex(@"^\s*```[a-zA-Z]*\s*\r?\n(.*?)\r?\n?```\s*$", RegexOptions.Singleline)] private static partial Regex CodeFenceRx();

    /// <summary>„KI schreibt den Code“: aus der Beschreibung den Rumpf einer Automation. Mit dem Modell der Ticket-KI.</summary>
    public static async Task<string> WriteCode(string description, JsonObject context)
    {
        if (description.Trim().Length == 0) throw new Exception("Beschreibe zuerst, was passieren soll.");
        var user = new StringBuilder();
        user.AppendLine("WHAT THE CODE SHALL DO:").AppendLine(Clean(description, 4000)).AppendLine();
        if (context["pipeline"] is JsonObject pipeline) user.AppendLine("PIPELINE (id, name, steps):").AppendLine(Json(pipeline)).AppendLine();
        if (context.Str("trigger") is { Length: > 0 } trigger) user.AppendLine($"TRIGGER: {trigger}{(context.Str("step") is { Length: > 0 } s ? $" (step {s})" : "")}");
        if (context.Str("params") is { Length: > 0 } args) user.AppendLine($"This is a custom endpoint; its parameters are in args: {args}");
        var statuses = OwnStatuses(ConfigService.Load());
        user.AppendLine("OWN STATUSES (id: label): " + string.Join(", ", statuses.Select(st => $"{st.Str("id")}: {st.Str("label")}")));
        var answer = (await LocalAi.TicketRaw(AiPrompts.Text("automation-code"), user.ToString(), 2000)).Trim();
        answer = Regex.Replace(answer, @"<think>.*?</think>", "", RegexOptions.Singleline).Trim();
        if (CodeFenceRx().Match(answer) is { Success: true } fenced) answer = fenced.Groups[1].Value.Trim();
        if (answer.Length == 0) throw new Exception("Die KI hat keinen Code geliefert.");
        return TicketMemory.Cut(answer, MaxCode);
    }

    /// <summary>hub.read(...) aus Code: wie ein read der KI, nur wenn der Endpunkt für Automationen an ist.</summary>
    public static async Task<string> ReadForCode(JsonObject read)
    {
        var what = read.Str("what");
        if (what is "web" or "webpage") throw new Exception("Code darf nicht ins Web.");
        if (!HubEndpoints.Enabled(HubEndpoints.Auto, HubEndpoints.ReadId(what))) throw new Exception($"Lesen „{what}“ ist für Automationen ausgeschaltet (Einstellungen → KI-Endpunkte).");
        return await RunRead(read, [], new WebScope([]), CancellationToken.None);
    }

    /* ---------------------------------------------------- eigene endpunkte */

    /// <summary>Aufruf eines eigenen Endpunkts: alle Felder ausser type gehen als args an seinen Code.</summary>
    private static JsonObject CustomAction(JsonObject custom, JsonNode item)
    {
        var args = new JsonObject();
        if (item is JsonObject fields)
            foreach (var (key, value) in fields)
                if (key != "type" && args.Count < 12) args[key] = value?.DeepClone();
        if (args.ToJsonString().Length > MaxCode) throw new Exception($"Die Angaben für „{custom.Str("name")}“ sind zu lang.");
        return new JsonObject { ["type"] = "custom", ["name"] = custom.Str("name"), ["args"] = args };
    }

    /// <summary>Eigener Endpunkt mit Bestätigung: Karte wie bei den eingebauten Vorschlägen.</summary>
    private static JsonObject ProposeCustom(JsonObject custom, JsonObject action)
    {
        var card = new JsonObject
        {
            ["id"] = Guid.NewGuid().ToString("N"),
            ["type"] = "custom",
            ["title"] = $"Eigener Endpunkt: {custom.Str("name")}",
            ["detail"] = $"{TicketMemory.Cut(custom.Str("description"), 300)}\n{TicketMemory.Cut(Json(action["args"]), 600)}".Trim(),
            ["confirm"] = "Ausführen"
        };
        Pending[card.Str("id")] = action;
        return card;
    }
}
