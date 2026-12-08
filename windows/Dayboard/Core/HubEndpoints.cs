using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Die Endpunkte, über die eine KI oder eine Automation den HUB steuert – eine Liste für alle:
/// Ticket-KI (<c>ticket</c>), KI-Chat (<c>chat</c>) und Automationen der Pipelines (<c>auto</c>).
/// Aus ihr entstehen die Regeln im Prompt (<see cref="Rules"/>), und <see cref="TicketAi.ParseActions"/>
/// weist alles ab, was hier fehlt oder ausgeschaltet ist.
///
/// Arten:
/// - <c>read</c>: liest Daten, läuft sofort, das Ergebnis geht ans Modell zurück.
/// - <c>local</c>: lokale Einträge (Notiz, Status, Todo, Schritt …), laufen sofort in der Oberfläche.
/// - <c>vault</c>: Ordner AI im Vault der Ticket-KI.
/// - <c>proposal</c>: nur als Karte; erst der Klick des Menschen führt sie aus. Automationen haben
///   niemanden, der klickt – dort gibt es keine Vorschläge.
///
/// Ein- und ausschalten unter Einstellungen → KI-Endpunkte (config.json „aiEndpoints“):
/// { chatControl, ticket: { id: bool }, chat: { … }, auto: { … }, custom: [ … ] }. Gespeichert
/// werden nur Abweichungen vom Standard. Eigene Endpunkte (custom) sind JavaScript, das in der
/// Oberfläche in einem Sandkasten läuft und selbst nur diese Endpunkte aufrufen kann.
/// </summary>
internal static partial class HubEndpoints
{
    public const string Ticket = "ticket";
    public const string Chat = "chat";
    public const string Auto = "auto";
    public static readonly string[] Clients = [Ticket, Chat, Auto];

    /// <param name="ChatOn">Standard im KI-Chat. Was Ticket- oder Firmendaten liest, ist dort aus: der Chat kann an einen Cloud-Anbieter gehen.</param>
    /// <param name="Auto">In Automationen möglich (Vorschläge nie).</param>
    internal sealed record Endpoint(string Id, string Kind, string Label, string Rule, bool ChatOn, bool Auto = true);

    public static readonly Endpoint[] All =
    [
        new("read.computer", "read", "Computerdaten: CPU, RAM, GPU, Laufwerke, Prozesse",
            "{\"type\":\"read\",\"what\":\"computer\"} CPU, RAM, GPU, disks, load, biggest processes of this PC\n", true),
        new("read.settings", "read", "Alle HUB-Einstellungen (Geheimnisse verborgen) und die Version",
            "{\"type\":\"read\",\"what\":\"settings\"} all HUB settings with their paths and the app version (secrets are hidden)\n", true),
        new("read.prompts", "read", "System-Prompts auflisten und lesen",
            "{\"type\":\"read\",\"what\":\"prompts\"} list of the system prompts\n" +
            "{\"type\":\"read\",\"what\":\"prompt\",\"id\":\"<id>\"} full text of one system prompt\n", true),
        new("read.models", "read", "Lokale KI-Modelle und Download",
            "{\"type\":\"read\",\"what\":\"models\"} local AI models, the active one, a running download\n", true),
        new("read.hf", "read", "Modelle auf Hugging Face suchen",
            "{\"type\":\"read\",\"what\":\"hf_search\",\"query\":\"<text>\"} searches models on Hugging Face\n" +
            "{\"type\":\"read\",\"what\":\"hf_files\",\"repo\":\"owner/name\"} files and sizes of a model on Hugging Face\n", true),
        new("read.pipelines", "read", "Pipelines mit Schritten und Automationen",
            "{\"type\":\"read\",\"what\":\"pipelines\"} the agent's ticket pipelines with their steps and automations (code included)\n", true),
        new("read.ticket", "read", "Beliebiges Ticket samt Kommentaren aus Jira",
            "{\"type\":\"read\",\"what\":\"ticket\",\"ticket\":\"KEY\"} any ticket with its comments\n", false),
        new("read.docs", "read", "Firmendokumentation, Vault und Ticket-Verläufe durchsuchen",
            "{\"type\":\"read\",\"what\":\"docs\",\"query\":\"<text>\"} searches the company documentation, the vault and the archived ticket histories again\n", false),
        new("read.vault", "read", "Obsidian-Vault der Ticket-KI lesen",
            "{\"type\":\"read\",\"what\":\"vault\",\"path\":\"Work\"} lists a folder of the agent's Obsidian vault (empty path = top level); a path ending in .md returns that note in full\n", false),
        new("read.calendar", "read", "Termine",
            "{\"type\":\"read\",\"what\":\"calendar\"} the agent's appointments\n", false),
        new("read.notifications", "read", "Benachrichtigungen",
            "{\"type\":\"read\",\"what\":\"notifications\"} the agent's notifications\n", false),
        new("read.web", "read", "Websuche (Brave) und Seiten aus den Treffern lesen", "", false),

        new("note", "local", "Notiz an ein Ticket hängen",
            "{\"type\":\"note\",\"ticket\":\"KEY\",\"text\":\"short note\"} adds a local note to a ticket\n", false),
        new("status", "local", "Eigenen Status eines Tickets setzen",
            "{\"type\":\"status\",\"ticket\":\"KEY\",\"status\":\"<letter>\",\"reason\":\"one short sentence\"} sets the agent's own status\n", false),
        new("summary", "local", "Zusammenfassung am Ticket speichern",
            "{\"type\":\"summary\",\"ticket\":\"KEY\",\"text\":\"…\"} stores a short summary at the ticket, only when the agent asks for one\n", false),
        new("step", "local", "Schritt der Pipeline eines Tickets abhaken",
            "{\"type\":\"step\",\"ticket\":\"KEY\",\"step\":\"<step id or label>\",\"done\":true} checks (or with false unchecks) a step of the ticket's pipeline\n", false),
        new("ticket_pipeline", "local", "Ticket in eine Pipeline stellen oder herausnehmen",
            "{\"type\":\"ticket_pipeline\",\"ticket\":\"KEY\",\"pipeline\":\"<pipeline id or name, empty = none>\"} puts a ticket into a pipeline\n", false),
        new("todo", "local", "Todo anlegen",
            "{\"type\":\"todo\",\"text\":\"short task\"} adds a todo\n", true),
        new("mail", "local", "Mail-Entwurf im Mailprogramm öffnen (senden tust du)",
            "{\"type\":\"mail\",\"to\":\"name@firma.ch\",\"subject\":\"…\",\"text\":\"…\"} opens a mail draft in the agent's mail program; the agent sends it\n", true),
        new("notify", "local", "Meldung im HUB zeigen",
            "{\"type\":\"notify\",\"ticket\":\"KEY or empty\",\"text\":\"short message\"} shows the agent a short HUB notification\n", false),

        new("vault_write", "vault", "Notizen im eigenen Ordner AI des Vaults schreiben",
            "{\"type\":\"vault_write\",\"path\":\"AI/memory.md\",\"mode\":\"append\",\"text\":\"- 2026-01-31 Kunden immer siezen\"} writes a Markdown note in YOUR folder AI of the vault; mode append adds at the end, replace overwrites the note\n", false),
        new("vault_delete", "vault", "Notizen im eigenen Ordner AI löschen",
            "{\"type\":\"vault_delete\",\"path\":\"AI/solutions/old.md\"} deletes one of your notes\n", false),

        new("comment", "proposal", "Kommentar in Jira (intern oder an den Kunden)",
            "{\"type\":\"comment\",\"ticket\":\"KEY\",\"public\":false,\"text\":\"the reply\"} comments on a ticket. public false = internal, public true = visible to the customer, who gets a mail. Use true only if the user wants to answer the customer. Write the text ready to send, in the ticket's language\n", false, false),
        new("setting", "proposal", "Einstellung ändern (keine Zugangsdaten, keine Server-Adressen)",
            "{\"type\":\"setting\",\"path\":\"refreshMinutes\",\"value\":15} changes a setting; path and value type exactly as in the settings you read\n", true, false),
        new("prompt", "proposal", "System-Prompt ändern",
            "{\"type\":\"prompt\",\"id\":\"<id>\",\"text\":\"the complete new text\"} changes a system prompt; empty text restores the default\n", true, false),
        new("model_download", "proposal", "KI-Modell herunterladen",
            "{\"type\":\"model_download\",\"link\":\"owner/name or a huggingface.co link, optionally to one .gguf file\"} downloads and selects a local model\n", true, false),
        new("model_select", "proposal", "KI-Modell wählen",
            "{\"type\":\"model_select\",\"name\":\"<name from models>\"} switches the local model\n", true, false),
        new("model_remove", "proposal", "KI-Modell entfernen",
            "{\"type\":\"model_remove\",\"name\":\"<name from models>\"} deletes a local model\n", true, false),
        new("model_unload", "proposal", "KI-Modell aus dem Speicher nehmen",
            "{\"type\":\"model_unload\"} frees the memory of the loaded model\n", true, false),
        new("pipeline_save", "proposal", "Pipeline anlegen oder ändern",
            "{\"type\":\"pipeline_save\",\"id\":\"<existing id, or empty for a new one>\",\"name\":\"Notebook-Antrag\",\"match\":\"words in the ticket title, comma separated\",\"steps\":[\"Genehmigt\",\"Bestellt\"]} creates or changes a ticket pipeline; steps is the complete new list, steps with the same label keep their checks\n", true, false),
        new("pipeline_delete", "proposal", "Pipeline entfernen",
            "{\"type\":\"pipeline_delete\",\"id\":\"<pipeline id>\"} removes a pipeline\n", true, false),
        new("automation_save", "proposal", "Automation einer Pipeline anlegen oder ändern",
            "{\"type\":\"automation_save\",\"pipeline\":\"<pipeline id>\",\"id\":\"<existing id, or empty>\",\"name\":\"…\",\"trigger\":\"enter|step|done|comment|refresh\",\"step\":\"<step id or label, only for trigger step>\",\"mode\":\"code|ai\",\"code\":\"JavaScript, only for mode code\",\"instruction\":\"what the AI shall do, only for mode ai\"} " +
            "creates or changes an automation. Triggers: enter = ticket comes into the pipeline, step = that step gets checked, done = all steps checked, comment = new comment in the ticket, refresh = every refresh (code only). " +
            "mode ai: HUB gives the instruction and the ticket to the Ticket-KI, which may only use reads and local actions. mode code: " + CodeApi + "\n", true, false),
        new("automation_delete", "proposal", "Automation entfernen",
            "{\"type\":\"automation_delete\",\"pipeline\":\"<pipeline id>\",\"id\":\"<automation id>\"} removes an automation\n", true, false)
    ];

    /// <summary>Was Code in einer Automation oder einem eigenen Endpunkt aufrufen kann (läuft im Sandkasten, hub-worker.js).</summary>
    internal const string CodeApi =
        "the body of an async JavaScript function with the variables ticket ({ key, summary, status, reporter, assignee, lastComment, url }), pipeline ({ id, name, steps }), step (the checked step or null), args (parameters of a custom endpoint) and hub. " +
        "hub has only these async functions, each one runs only when its endpoint is switched on: hub.note(key, text), hub.status(key, statusIdOrLabel), hub.summary(key, text), hub.todo(text), hub.step(key, stepIdOrLabel, done = true), " +
        "hub.pipeline(key, pipelineIdOrName), hub.mail(to, subject, text) opens a draft, hub.notify(text, key), hub.read(what, params) returns the text of a read (what as in the reads, e.g. 'ticket' with { ticket: key }), " +
        "hub.call(name, args) calls a custom endpoint, hub.log(text). There is no network access, no DOM and no other API. Example: if (step?.label === 'Bestellt') await hub.todo(`${ticket.key}: Lieferung prüfen`)";

    /// <summary>Kinds, die Automationen als Auslöser kennen.</summary>
    public static readonly string[] Triggers = ["enter", "step", "done", "comment", "refresh"];

    [GeneratedRegex(@"^[a-z][a-z0-9_]{1,31}$")] private static partial Regex CustomNameRx();

    private static JsonObject Options(JsonObject? config = null) => (config ?? ConfigService.Load())["aiEndpoints"] as JsonObject ?? new JsonObject();

    /// <summary>Darf der KI-Chat den HUB überhaupt steuern? Standard: ja.</summary>
    public static bool ChatControl(JsonObject? config = null) => Options(config).Bool(true, "chatControl");

    public static Endpoint? Find(string id) => All.FirstOrDefault(e => e.Id == id);

    /// <summary>Endpunkt für einen read-Wunsch (prompt gehört zu prompts, webpage zu web …).</summary>
    public static string ReadId(string what) => what switch
    {
        "prompt" => "read.prompts",
        "hf_search" or "hf_files" => "read.hf",
        "webpage" => "read.web",
        _ => $"read.{what}"
    };

    private static bool Default(Endpoint endpoint, string client) => client switch
    {
        Chat => endpoint.ChatOn,
        Auto => endpoint.Auto,
        _ => true
    };

    /// <summary>Ist der Endpunkt (eingebaut oder eigener: „x.name“) für diesen Client an?</summary>
    public static bool Enabled(string client, string id, JsonObject? config = null)
    {
        var options = Options(config);
        if (id.StartsWith("x.", StringComparison.Ordinal))
            return CustomList(options).Any(c => c.Str("name") == id[2..]) && options.Bool(true, client, id);
        var endpoint = Find(id);
        if (endpoint is null) return false;
        if (client == Auto && !endpoint.Auto) return false;
        return options.Bool(Default(endpoint, client), client, id);
    }

    private static IEnumerable<JsonObject> CustomList(JsonObject options) =>
        (options["custom"] as JsonArray ?? []).OfType<JsonObject>().Where(c => CustomNameRx().IsMatch(c.Str("name")) && Find(c.Str("name")) is null && !IsBuiltInType(c.Str("name")));

    private static bool IsBuiltInType(string name) => All.Any(e => e.Id == name) || name is "read" or "custom";

    /// <summary>Eigener Endpunkt mit diesem Namen, wenn er für den Client an ist.</summary>
    public static JsonObject? Custom(string client, string name, JsonObject? config = null)
    {
        var options = Options(config);
        var found = CustomList(options).FirstOrDefault(c => c.Str("name") == name);
        return found is not null && options.Bool(true, client, $"x.{name}") ? found : null;
    }

    /// <summary>Namen aller eigenen Endpunkte – fürs Erkennen eines Aktions-Blocks.</summary>
    public static IEnumerable<string> CustomNames(JsonObject? config = null) => CustomList(Options(config)).Select(c => c.Str("name"));

    private static string CustomRule(JsonObject custom)
    {
        var line = new StringBuilder($"{{\"type\":\"{custom.Str("name")}\"");
        foreach (var param in custom.Str("params").Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries).Take(8))
            line.Append($",\"{param.Trim()}\":\"…\"");
        line.Append($"}} {TicketMemory.Cut(custom.Str("description").Replace('\n', ' ').Trim(), 300)} (the agent's own endpoint)\n");
        return line.ToString();
    }

    /// <summary>
    /// Die Regeln für den Prompt eines Clients: nur Endpunkte, die an sind. Die Websuche
    /// (read.web) hat eigene Regeln (TicketAiWeb.cs) und fehlt hier.
    /// </summary>
    public static (string Reads, string Local, string Vault, string Proposals) Rules(string client, JsonObject? config = null)
    {
        config ??= ConfigService.Load();
        string Lines(string kind) => string.Concat(All.Where(e => e.Kind == kind && e.Id != "read.web" && Enabled(client, e.Id, config)).Select(e => e.Rule));
        var readText = Lines("read");
        var customs = CustomList(Options(config)).Where(c => Options(config).Bool(true, client, $"x.{c.Str("name")}")).ToList();
        var local = Lines("local") + string.Concat(customs.Where(c => !c.Bool(false, "confirm")).Select(CustomRule));
        var proposals = client == Auto ? "" : Lines("proposal") + string.Concat(customs.Where(c => c.Bool(false, "confirm")).Select(CustomRule));
        return (readText, local, Lines("vault"), proposals);
    }

    /// <summary>Für Einstellungen → KI-Endpunkte: alle eingebauten Endpunkte mit Standard je Client.</summary>
    public static JsonObject List()
    {
        return new JsonObject
        {
            ["endpoints"] = new JsonArray(All.Select(e => (JsonNode?)new JsonObject
            {
                ["id"] = e.Id,
                ["kind"] = e.Kind,
                ["label"] = e.Label,
                ["rule"] = e.Rule.Trim(),
                ["defaults"] = new JsonObject { [Ticket] = true, [Chat] = e.ChatOn, [Auto] = e.Auto },
                ["auto"] = e.Auto
            }).ToArray()),
            ["triggers"] = Triggers.ToJsonArray(),
            ["codeApi"] = CodeApi
        };
    }
}
