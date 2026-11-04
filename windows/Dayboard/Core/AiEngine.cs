using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Eine lokale Engine, die Chat-Anfragen beantwortet: llama.cpp (<see cref="LlamaServer"/>)
/// oder Strata (<see cref="StrataServer"/>). <see cref="LocalAi"/> wählt nach ai.json „engine“.
/// </summary>
internal interface IAiEngine
{
    string Id { get; }
    bool Busy { get; }
    bool Loaded { get; }
    int LoadedContext { get; }
    JsonObject? Memory { get; }
    Task<string> Chat(string system, string user, int maxTokens, bool think = false);
    /// <param name="tools">Werkzeuge fürs Modell – nur die Websuche des KI-Chats setzt sie (siehe <see cref="WebSession"/>).</param>
    Task<JsonObject> ChatStream(JsonArray messages, bool think, double temperature, Action<JsonObject> onEvent, CancellationToken ct, JsonArray? tools = null);
    void Stop(string reason);
}

/// <summary>llama.cpp: Laufzeit, Modell und Kontext werden bei jeder Anfrage frisch aus den Einstellungen gelesen.</summary>
internal sealed class LlamaEngine(Func<string> exe, Func<string> model, Func<int> ctx) : IAiEngine
{
    public string Id => "llama";
    public bool Busy => LlamaServer.Busy;
    public bool Loaded => LlamaServer.LoadedModel is not null;
    public int LoadedContext => LlamaServer.LoadedContext;
    public JsonObject? Memory => LlamaServer.Memory;

    public Task<string> Chat(string system, string user, int maxTokens, bool think) =>
        LlamaServer.Chat(exe(), model(), ctx(), system, user, maxTokens, think);

    public Task<JsonObject> ChatStream(JsonArray messages, bool think, double temperature, Action<JsonObject> onEvent, CancellationToken ct, JsonArray? tools = null) =>
        LlamaServer.ChatStream(exe(), model(), ctx(), messages, think, temperature, onEvent, ct, tools);

    public void Stop(string reason) => LlamaServer.Stop(reason);
}
