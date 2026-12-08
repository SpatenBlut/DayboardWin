using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Die Standardprompts der KI an einem Ort: ansehen und ändern unter Einstellungen → KI →
/// Prompts. Eigene Fassungen stehen in ai.json („prompts“), der Standard bleibt im Code und
/// kommt mit „Zurücksetzen“ wieder. Was das Modell darf, hängt nicht am Prompt: Die Liste der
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
        new("ticket-ai", "Ticket-KI", "Ticket-KI mit lokalem Modell", "Anweisung für den Chat. Die Regeln für erlaubte Aktionen hängt der HUB immer an.", TicketAi.SystemPrompt),
        new("ticket-ai-claude", "Ticket-KI", "Ticket-KI mit Claude", "Anweisung für den Chat. Die Regeln für erlaubte Aktionen hängt der HUB immer an.", TicketAi.ClaudePrompt),
        new("ticket-ai-bridge", "Ticket-KI", "Für Claude kopieren", "Steht am Anfang des kopierten Texts. Die Regeln für erlaubte Aktionen hängt der HUB immer an.", TicketAi.BridgeInstructions),
        new("automation", "Pipeline", "Automation mit KI", "Anweisung, wenn eine Automation einer Pipeline die Ticket-KI arbeiten lässt. Die Regeln für erlaubte Aktionen (ohne Vorschläge) hängt der HUB immer an.", TicketAi.AutomationPrompt),
        new("automation-code", "Pipeline", "KI schreibt Automations-Code", "Schreibt den Code einer Automation oder eines eigenen Endpunkts aus deiner Beschreibung.", TicketAi.CodePrompt),
        new("chat", "KI-Chat", "KI-Chat lokal", "Gilt, solange im Chat keine eigene Anweisung gesetzt ist.", LocalAi.ChatPrompt),
        new("chat-cloud", "KI-Chat", "KI-Chat mit Cloud-Modell oder Claude", "Gilt, solange im Chat keine eigene Anweisung gesetzt ist.", LocalAi.CloudPrompt)
    ];

    private static Prompt Find(string id) => All.FirstOrDefault(p => p.Id == id) ?? throw new Exception($"Unbekannter Prompt: {id}");

    /// <summary>Der gültige Text: die eigene Fassung, sonst der Standard.</summary>
    public static string Text(string id)
    {
        var own = LocalAi.Settings().Str("prompts", id);
        return own.Trim().Length > 0 ? own : Find(id).Default;
    }

    /// <summary>Alle Prompts für die Einstellungen, in der Reihenfolge von <see cref="All"/>.</summary>
    public static JsonArray List()
    {
        var saved = LocalAi.Settings()["prompts"] as JsonObject;
        return new JsonArray(All.Select(p =>
        {
            var own = saved.Str(p.Id);
            var custom = own.Trim().Length > 0 && own != p.Default;
            return (JsonNode?)new JsonObject
            {
                ["id"] = p.Id,
                ["group"] = p.Group,
                ["title"] = p.Title,
                ["description"] = p.Description,
                ["text"] = custom ? own : p.Default,
                ["default"] = p.Default,
                ["custom"] = custom
            };
        }).ToArray());
    }

    /// <summary>Eigene Fassung speichern. Leer oder gleich wie der Standard: zurück zum Standard.</summary>
    public static void Set(string id, string text)
    {
        var prompt = Find(id);
        if (text.Length > MaxLength) throw new Exception($"Der Prompt ist zu lang (höchstens {MaxLength:N0} Zeichen).");
        var settings = LocalAi.Settings();
        var saved = settings["prompts"] as JsonObject ?? new JsonObject();
        if (text.Trim().Length == 0 || text == prompt.Default) saved.Remove(id);
        else saved[id] = text;
        if (saved.Count > 0) settings["prompts"] = saved.DeepClone();
        else settings.Remove("prompts");
        LocalAi.SaveSettings(settings);
    }
}
