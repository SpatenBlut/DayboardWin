using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Die Standardprompts der KI an einem Ort: ansehen und ändern unter Einstellungen → KI →
/// Prompts. Eigene Fassungen stehen in ai.json („prompts“), der Standard bleibt im Code. Dazwischen
/// kann die Firma ihre Fassung vorgeben (Firmenprofil, Bereich „prompts“ in company.json): Es gilt die
/// eigene, sonst die der Firma, sonst der Standard. „Zurücksetzen“ geht eine Stufe zurück.
/// Was das Modell darf, hängt nicht am Prompt: Die Liste der
/// erlaubten Aktionen (<see cref="TicketAi.ParseActions"/>) gilt immer und ist hier nicht änderbar,
/// und was hinausgeht, bestätigt der Mensch.
/// </summary>
public static class AiPrompts
{
    public const string Language = "{language}";
    private const int MaxLength = 20_000;

    private sealed record Prompt(string Id, string Group, string Title, string Description, string Default);

    private static readonly Prompt[] All =
    [
        new("improve", "Tickets", "Mit KI verbessern", $"Verbessert den Text im Kommentarfeld. {Language} ersetzt der HUB durch die erkannte Sprache.", LocalAi.ImprovePrompt),
        new("reply", "Tickets", "Antwort generieren", $"Entwirft die nächste Antwort im Stil deiner früheren Antworten. {Language} ersetzt der HUB durch die Sprache des Tickets.", LocalAi.ReplyPrompt + " " + TicketAi.DeviceFacts),
        new("note", "Tickets", "KI-Notiz", "Schreibt eine Notiz zum Ticket.", TicketAi.NotePrompt),
        new("summary", "Tickets", "Zusammenfassung", "Fasst ein Ticket für dich zusammen.", TicketAi.SummaryPrompt),
        new("status", "Tickets", "KI-Status", "Wählt deinen eigenen Status. Die Antwort muss das JSON am Ende des Prompts bleiben, sonst meldet der HUB einen Fehler.", LocalAi.StatusPrompt),
        new("tasks", "HUB", "Deine Aufgaben", "Erstellt die Liste im Feld „Deine Aufgaben“. Die Antwort muss das JSON am Ende des Prompts bleiben.", TicketAi.TasksPrompt),
        new("ticket-ai", "AI Chat", "AI Chat mit lokalem Modell", "Anweisung für den Chat. Die Regeln für erlaubte Aktionen hängt der HUB immer an.", TicketAi.SystemPrompt),
        new("ticket-ai-claude", "AI Chat", "AI Chat mit Claude", "Anweisung für den Chat. Die Regeln für erlaubte Aktionen hängt der HUB immer an.", TicketAi.ClaudePrompt),
        new("ticket-ai-bridge", "AI Chat", "Für Claude kopieren", "Steht am Anfang des kopierten Texts. Die Regeln für erlaubte Aktionen hängt der HUB immer an.", TicketAi.BridgeInstructions),
        new("automation", "Pipeline", "Automation mit KI", "Anweisung, wenn eine Automation einer Pipeline den AI Chat arbeiten lässt. Die Regeln für erlaubte Aktionen (ohne Vorschläge) hängt der HUB immer an.", TicketAi.AutomationPrompt),
        new("automation-code", "Pipeline", "KI schreibt Automations-Code", "Schreibt den Code einer Automation oder eines eigenen Endpunkts aus deiner Beschreibung.", TicketAi.CodePrompt),
    ];

    private static Prompt Find(string id) => All.FirstOrDefault(p => p.Id == id) ?? throw new Exception(L.F("Unbekannter Prompt: {0}", id));

    private static JsonNode? FromCompany() => TeamSync.AppliedCompany().At("profile", "settings", "prompts");

    /// <summary>Was ohne eigene Fassung gilt: die der Firma, sonst der Standard.</summary>
    private static string Base(Prompt prompt, JsonNode? company) =>
        company.Str(prompt.Id) is { } text && text.Trim().Length is > 0 and <= MaxLength ? text : prompt.Default;

    /// <summary>Der gültige Text: die eigene Fassung, sonst die der Firma, sonst der Standard.</summary>
    public static string Text(string id)
    {
        var own = LocalAi.Settings().Str("prompts", id);
        return own.Trim().Length > 0 ? own : Base(Find(id), FromCompany());
    }

    /// <summary>Alle Prompts für die Einstellungen, in der Reihenfolge von <see cref="All"/>.</summary>
    public static JsonArray List()
    {
        var saved = LocalAi.Settings()["prompts"] as JsonObject;
        var company = FromCompany();
        return new JsonArray(All.Select(p =>
        {
            var own = saved.Str(p.Id);
            var basis = Base(p, company);
            var custom = own.Trim().Length > 0 && own != basis;
            return (JsonNode?)new JsonObject
            {
                ["id"] = p.Id,
                ["group"] = L.T(p.Group),
                ["title"] = L.T(p.Title),
                ["description"] = L.T(p.Description),
                ["text"] = custom ? own : basis,
                ["default"] = basis,
                ["hub"] = p.Default, // der mitgelieferte, auch wenn die Firma etwas anderes vorgibt
                ["company"] = basis != p.Default,
                ["custom"] = custom
            };
        }).ToArray());
    }

    /// <summary>
    /// Nach dem Beitritt oder Veröffentlichen gelten die Prompts der Firma, eigene Fassungen davon fallen weg.
    /// all: auch die übrigen eigenen („Auf Firmenstandard zurücksetzen“).
    /// </summary>
    public static void UseCompany(bool all)
    {
        var company = FromCompany();
        var own = LocalAi.Settings()["prompts"] as JsonObject;
        foreach (var prompt in All)
        {
            var basis = Base(prompt, company);
            if (own.Str(prompt.Id).Length > 0 && (all || basis != prompt.Default || own.Str(prompt.Id) == basis)) Set(prompt.Id, "");
        }
    }

    /// <summary>Eigene Fassung speichern. Leer oder gleich wie das, was sonst gilt: keine eigene mehr.</summary>
    public static void Set(string id, string text)
    {
        var prompt = Find(id);
        if (text.Length > MaxLength) throw new Exception(L.F("Der Prompt ist zu lang (höchstens {0:N0} Zeichen).", MaxLength));
        var settings = LocalAi.Settings();
        var saved = settings["prompts"] as JsonObject ?? new JsonObject();
        if (text.Trim().Length == 0 || text == Base(prompt, FromCompany())) saved.Remove(id);
        else saved[id] = text;
        if (saved.Count > 0) settings["prompts"] = saved.DeepClone();
        else settings.Remove("prompts");
        LocalAi.SaveSettings(settings);
    }
}
