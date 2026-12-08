using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// KI-Chat über einen Cloud-Anbieter mit OpenAI-kompatibler Schnittstelle
/// (DeepSeek, OpenRouter, OpenAI oder eine eigene Adresse) – mit eigenem API-Schlüssel.
/// Nur für den KI-Chat: „Mit KI verbessern“ bleibt immer lokal.
///
/// Die Anbieter stehen in ai.json unter "providers", der Schlüssel mit DPAPI
/// verschlüsselt (nur dieses Windows-Konto kann ihn lesen) und nie im Protokoll
/// oder in der Oberfläche – dort steht nur sein Ende. "chatModel" = "anbieter/modell"
/// heisst: der Chat läuft über diesen Anbieter, leer = lokal.
/// </summary>
public static class CloudAi
{
    private sealed record Preset(string Kind, string Name, string Url);

    private static readonly Preset[] Presets =
    [
        new("deepseek", "DeepSeek", "https://api.deepseek.com"),
        new("openrouter", "OpenRouter", "https://openrouter.ai/api/v1"),
        new("openai", "OpenAI", "https://api.openai.com/v1"),
        new("custom", "Eigene Adresse", "")
    ];

    // Bei so vielen Modellen erscheinen erst die im Chat, die man auswählt (OpenRouter hat Hunderte).
    private const int ShowAllUpTo = 12;

    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("hub.ai-key");
    private static readonly HttpClient Http = CreateHttp();
    private static volatile bool _busy;

    public static bool Busy => _busy;

    private static HttpClient CreateHttp()
    {
        var handler = new SocketsHttpHandler
        {
            ConnectTimeout = TimeSpan.FromSeconds(30),
            DefaultProxyCredentials = CredentialCache.DefaultCredentials // Firmen-Proxy
        };
        // Kein Gesamt-Zeitlimit: lange Antworten mit Denken dauern Minuten; Abbrechen geht über den Chat.
        var http = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("HUB");
        http.DefaultRequestHeaders.Add("X-Title", "HUB"); // OpenRouter zeigt damit, woher die Anfrage kam
        return http;
    }

    /* ----------------------------------------------------------------- stand */

    public static JsonArray PresetList() =>
        new(Presets.Select(p => (JsonNode)new JsonObject { ["kind"] = p.Kind, ["name"] = L.T(p.Name), ["url"] = p.Url }).ToArray());

    private static JsonArray Providers(JsonObject settings)
    {
        if (settings["providers"] is JsonArray list) return list;
        list = new JsonArray();
        settings["providers"] = list;
        return list;
    }

    private static JsonObject? Find(JsonObject settings, string id) =>
        Providers(settings).OfType<JsonObject>().FirstOrDefault(p => p.Str("id") == id);

    private static string Host(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) ? uri.Host : url;

    /// <summary>Anbieter für die Oberfläche – ohne Schlüssel, nur dessen letzte vier Zeichen.</summary>
    public static JsonArray State(JsonObject settings)
    {
        var list = new JsonArray();
        foreach (var p in Providers(settings).OfType<JsonObject>())
        {
            var key = Unprotect(p.Str("key"));
            list.Add(new JsonObject
            {
                ["id"] = p.Str("id"),
                ["kind"] = p.Str("kind"),
                ["name"] = p.Str("name"),
                ["url"] = p.Str("url"),
                ["host"] = Host(p.Str("url")),
                ["keyHint"] = key is { Length: > 8 } k ? $"…{k[^4..]}" : key is { Length: > 0 } ? L.T("gesetzt") : "",
                ["keyLost"] = p.Str("key").Length > 0 && key is null, // anderes Windows-Konto/anderer PC
                ["models"] = p["models"]?.DeepClone() ?? new JsonArray(),
                ["shown"] = p["shown"]?.DeepClone() ?? new JsonArray()
            });
        }
        return list;
    }

    /// <summary>Gewähltes Cloud-Modell für die Oberfläche – null, wenn der Chat lokal läuft.</summary>
    public static JsonObject? Target(JsonObject settings)
    {
        if (Resolve(settings, settings.Str("chatModel")) is not ({ } provider, { } model)) return null;
        return new JsonObject
        {
            ["id"] = $"{provider.Str("id")}/{model.Str("id")}",
            ["label"] = $"{provider.Str("name")} · {model.Str("id")}",
            ["host"] = Host(provider.Str("url")),
            ["ctx"] = model.Int(0, "ctx")
        };
    }

    /// <summary>"anbieter/modell" → Anbieter und Modell (das Modell darf selbst „/“ enthalten).</summary>
    private static (JsonObject Provider, JsonObject Model)? Resolve(JsonObject settings, string target)
    {
        var slash = target.IndexOf('/');
        if (slash <= 0) return null;
        if (Find(settings, target[..slash]) is not { } provider) return null;
        var id = target[(slash + 1)..];
        return (provider["models"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(m => m.Str("id") == id) is { } model
            ? (provider, model)
            : null;
    }

    /* ------------------------------------------------------------ verwalten */

    /// <summary>
    /// Anbieter hinzufügen oder ändern: { kind, key?, url?, name?, id? }. Holt dabei
    /// die Modellliste – ist der Schlüssel falsch, wird nichts gespeichert.
    /// Ohne neuen Schlüssel bleibt der bisherige.
    /// </summary>
    public static async Task Save(JsonObject input)
    {
        var kind = input.Str("kind");
        var preset = Presets.FirstOrDefault(p => p.Kind == kind) ?? throw new Exception(L.T("Unbekannter Anbieter."));
        var custom = kind == "custom";
        var url = (custom ? input.Str("url").Trim() : preset.Url).TrimEnd('/');
        CheckUrl(url);

        var settings = LocalAi.Settings();
        var existing = custom
            ? Find(settings, input.Str("id")) ?? Providers(settings).OfType<JsonObject>().FirstOrDefault(p => p.Str("kind") == "custom" && p.Str("url") == url)
            : Providers(settings).OfType<JsonObject>().FirstOrDefault(p => p.Str("kind") == kind);
        var key = input.Str("key").Trim();
        if (key.Length == 0 && existing is not null) key = Unprotect(existing.Str("key")) ?? "";
        if (key.Length == 0 && !custom) throw new Exception(L.T("Bitte den API-Schlüssel eingeben."));
        if (key.Any(char.IsWhiteSpace)) throw new Exception(L.T("Der Schlüssel enthält Leerzeichen – bitte nochmals kopieren."));

        var models = await FetchModels(kind, url, key);
        var available = models.Select(m => m.Str("id")).ToHashSet();
        var shown = existing?["shown"] is JsonArray before
            ? before.Select(s => s.Str()).Where(available.Contains).ToList()
            : models.Count <= ShowAllUpTo ? available.ToList() : [];

        var name = custom ? (input.Str("name").Trim() is { Length: > 0 } n ? n : Host(url)) : preset.Name;
        var entry = new JsonObject
        {
            ["id"] = existing?.Str("id") ?? (custom ? $"custom-{Guid.NewGuid().ToString("N")[..6]}" : kind),
            ["kind"] = kind,
            ["name"] = name,
            ["url"] = url,
            ["key"] = key.Length > 0 ? Protect(key) : "",
            ["models"] = models,
            ["shown"] = new JsonArray(shown.Select(s => (JsonNode)s).ToArray())
        };
        var list = Providers(settings);
        if (existing is not null) list[list.IndexOf(existing)] = entry;
        else list.Add(entry);
        LocalAi.SaveSettings(settings);
        Log.Line($"ki: Anbieter {name} gespeichert ({models.Count} Modelle)");
        LocalAi.NotifyChanged();
    }

    /// <summary>Modellliste neu holen (der Anbieter hat neue Modelle).</summary>
    public static async Task Refresh(string id)
    {
        var provider = Find(LocalAi.Settings(), id) ?? throw new Exception(L.T("Anbieter nicht gefunden."));
        await Save(new JsonObject { ["kind"] = provider.Str("kind"), ["url"] = provider.Str("url"), ["name"] = provider.Str("name"), ["id"] = id });
    }

    public static void Remove(string id)
    {
        var settings = LocalAi.Settings();
        if (Find(settings, id) is { } provider) Providers(settings).Remove(provider);
        if (settings.Str("chatModel").StartsWith(id + "/", StringComparison.Ordinal)) settings.Remove("chatModel");
        LocalAi.SaveSettings(settings);
        Log.Line($"ki: Anbieter {id} entfernt");
        LocalAi.NotifyChanged();
    }

    /// <summary>Modell im Chat anbieten (show) oder nicht.</summary>
    public static void Show(string id, string model, bool show)
    {
        var settings = LocalAi.Settings();
        var provider = Find(settings, id) ?? throw new Exception(L.T("Anbieter nicht gefunden."));
        if (show && !(provider["models"] as JsonArray ?? []).Any(m => m.Str("id") == model)) throw new Exception(L.F("Modell „{0}“ gibt es bei {1} nicht.", model, provider.Str("name")));
        var shown = provider["shown"] as JsonArray ?? new JsonArray();
        provider["shown"] = shown;
        foreach (var entry in shown.Where(s => s.Str() == model).ToList()) shown.Remove(entry);
        if (show) shown.Add(model);
        else if (settings.Str("chatModel") == $"{id}/{model}") settings.Remove("chatModel");
        LocalAi.SaveSettings(settings);
        LocalAi.NotifyChanged();
    }

    /// <summary>Modell für den Chat: "anbieter/modell" oder leer für die lokale KI.</summary>
    public static void SetChatModel(string target)
    {
        var settings = LocalAi.Settings();
        if (target.Length == 0) settings.Remove("chatModel");
        else if (!ClaudeCli.IsTarget(target) && Resolve(settings, target) is null) throw new Exception(L.T("Dieses Modell gibt es nicht (mehr)."));
        else settings["chatModel"] = target;
        LocalAi.SaveSettings(settings);
        Log.Line($"ki: Chat-Modell {(target.Length == 0 ? "lokal" : target)}");
        LocalAi.NotifyChanged();
    }

    private static void CheckUrl(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("https" or "http"))
            throw new Exception(L.T("Bitte die Adresse der Schnittstelle angeben, z. B. https://api.example.com/v1"));
        // Schlüssel nie unverschlüsselt übers Netz – http nur zu diesem PC.
        if (uri.Scheme == "http" && !uri.IsLoopback) throw new Exception(L.T("Nur https – http geht nur für Adressen auf diesem PC (localhost)."));
    }

    // Was OpenAI sonst noch auflistet, aber kein Chat-Modell ist.
    private static readonly Regex NotChat = new("embed|whisper|tts|dall-e|moderation|image|audio|realtime|transcribe|davinci|babbage|search|computer-use|codex", RegexOptions.IgnoreCase);

    private static async Task<JsonArray> FetchModels(string kind, string url, string key)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{url}/models");
        Authorize(request, key);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        HttpResponseMessage response;
        try
        {
            response = await Http.SendAsync(request, timeout.Token);
        }
        catch (Exception err) when (err is HttpRequestException or TaskCanceledException)
        {
            throw new Exception(L.F("{0} nicht erreichbar: {1}", Host(url), err.Message));
        }
        using (response)
        {
            var body = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
                throw new Exception($"{Host(url)}: {ChatReply.ErrorText(response.StatusCode, body, response.ReasonPhrase)}");
            JsonNode? node;
            try
            {
                node = JsonNode.Parse(body);
            }
            catch (System.Text.Json.JsonException)
            {
                throw new Exception(L.F("{0} liefert keine Modellliste – ist die Adresse richtig (meist mit /v1 am Ende)?", Host(url)));
            }
            var data = (node as JsonObject)?["data"] as JsonArray ?? node as JsonArray ?? [];
            var models = data.OfType<JsonObject>()
                .Select(m => (Id: m.Str("id"), Ctx: m.Int(m.Int(0, "top_provider", "context_length"), "context_length")))
                .Where(m => m.Id.Length > 0 && !(kind == "openai" && NotChat.IsMatch(m.Id)))
                .DistinctBy(m => m.Id)
                .OrderBy(m => m.Id, StringComparer.OrdinalIgnoreCase)
                .Select(m => (JsonNode)new JsonObject { ["id"] = m.Id, ["ctx"] = m.Ctx })
                .ToArray();
            if (models.Length == 0) throw new Exception(L.F("{0} meldet keine Modelle.", Host(url)));
            return new JsonArray(models);
        }
    }

    private static void Authorize(HttpRequestMessage request, string key)
    {
        if (key.Length > 0) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
    }

    internal static string Protect(string key) => TokenProtection.Protect(key, Entropy);

    internal static string? Unprotect(string stored) => stored.Length == 0 ? "" : TokenProtection.Unprotect(stored, Entropy);

    /// <summary>Schlüssel mit der alten Entropie (bis 3.15.4) einmalig neu verschlüsseln.</summary>
    internal static void MigrateLegacyKeys()
    {
        var settings = LocalAi.Settings();
        var changed = 0;
        foreach (var p in Providers(settings).OfType<JsonObject>())
        {
            var stored = p.Str("key");
            if (!TokenProtection.IsLegacy(stored, Entropy) || Unprotect(stored) is not { } key) continue;
            p["key"] = Protect(key);
            changed++;
        }
        if (changed == 0) return;
        LocalAi.SaveSettings(settings);
        Log.Line($"ki: {changed} Schlüssel auf die neue Verschlüsselung umgestellt");
    }

    /* ------------------------------------------------------------------ chat */

    /// <summary>
    /// Chat über den Anbieter (target = "anbieter/modell"), Antwort als Stream wie lokal.
    /// Denken: DeepSeek über „thinking“, OpenRouter über „reasoning“; bei anderen
    /// entscheidet das Modell. Lehnt ein Modell die Temperatur ab, ein zweiter Versuch ohne.
    /// </summary>
    public static async Task<JsonObject> Chat(string target, JsonArray messages, bool think, double temperature,
        Action<JsonObject> onEvent, CancellationToken ct)
    {
        var settings = LocalAi.Settings();
        if (Resolve(settings, target) is not ({ } provider, { } model)) throw new Exception(L.T("Das gewählte Cloud-Modell gibt es nicht mehr – bitte ein anderes wählen."));
        var key = Unprotect(provider.Str("key")) ?? throw new Exception(L.F("Der Schlüssel für {0} ist nicht lesbar (anderes Windows-Konto?) – bitte unter Einstellungen → Verbindungen neu eingeben.", provider.Str("name")));
        var kind = provider.Str("kind");
        var url = provider.Str("url");

        HttpRequestMessage Build(bool withTemperature)
        {
            var body = new JsonObject
            {
                ["model"] = model.Str("id"),
                ["messages"] = ChatImages.ForOpenAi(messages),
                ["stream"] = true,
                ["stream_options"] = new JsonObject { ["include_usage"] = true }
            };
            if (withTemperature) body["temperature"] = temperature;
            if (kind == "deepseek") body["thinking"] = new JsonObject { ["type"] = think ? "enabled" : "disabled" };
            else if (kind == "openrouter" && think) body["reasoning"] = new JsonObject { ["enabled"] = true };
            var request = new HttpRequestMessage(HttpMethod.Post, $"{url}/chat/completions")
            {
                Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json")
            };
            Authorize(request, key);
            return request;
        }

        _busy = true;
        LocalAi.NotifyChanged();
        try
        {
            var label = provider.Str("name");
            JsonObject stats;
            try
            {
                using var request = Build(true);
                stats = await ChatReply.Read(Http, request, label, onEvent, ct);
            }
            catch (ChatHttpException err) when (err.Status is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity
                                                && err.Message.Contains("temperature", StringComparison.OrdinalIgnoreCase))
            {
                using var request = Build(false);
                stats = await ChatReply.Read(Http, request, label, onEvent, ct);
            }
            catch (HttpRequestException err)
            {
                throw new Exception(L.F("{0} nicht erreichbar: {1}", Host(url), err.Message));
            }
            if (model.Int(0, "ctx") is > 0 and var ctx) stats["ctxSize"] = ctx;
            stats["cloud"] = Host(url);
            return stats;
        }
        finally
        {
            _busy = false;
            LocalAi.NotifyChanged();
        }
    }
}
