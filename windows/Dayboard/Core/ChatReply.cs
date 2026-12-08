using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>Antwort mit Fehlerstatus vom Server (vor dem ersten Stück).</summary>
internal sealed class ChatHttpException(HttpStatusCode status, string message) : Exception(message)
{
    public HttpStatusCode Status { get; } = status;
}

/// <summary>
/// Liest die gestreamte Antwort eines OpenAI-kompatiblen /chat/completions –
/// llama-server auf diesem PC oder ein Cloud-Anbieter. Jedes Stück geht sofort an
/// onEvent (think: true = Denkspur), am Ende kommen Text, Denkspur und Messwerte.
/// llama-server misst die Zeiten selbst (timings); bei Cloud-Anbietern kommen nur
/// Tokenzahlen (usage), die Zeiten misst der HUB ab dem Absenden.
/// Abbrechen über ct liefert das bis dahin Erhaltene mit stopped = true.
/// </summary>
internal static class ChatReply
{
    public static async Task<JsonObject> Read(HttpClient http, HttpRequestMessage request, string errorLabel,
        Action<JsonObject> onEvent, CancellationToken ct)
    {
        var clock = Stopwatch.StartNew();
        var text = new StringBuilder();
        var thinking = new StringBuilder();
        var stats = new JsonObject();
        TimeSpan? firstToken = null, thinkStart = null, thinkEnd = null;
        var thinkTokens = 0;
        var pieces = 0; // Stücke ≈ Tokens, wenn der Server nicht zählt
        var inThinkTag = false; // Modelle ohne reasoning_content schreiben <think>…</think> in den Text
        JsonObject? timings = null, usage = null;
        var finish = "";
        var toolCalls = new SortedDictionary<int, (string Id, string Name, StringBuilder Arguments)>();

        void Add(string piece, bool isThink, int predicted)
        {
            if (piece.Length == 0) return;
            firstToken ??= clock.Elapsed;
            pieces++;
            if (isThink)
            {
                thinkStart ??= clock.Elapsed;
                thinking.Append(piece);
                thinkTokens = predicted > 0 ? predicted : thinkTokens + 1;
            }
            else
            {
                if (thinkStart is not null) thinkEnd ??= clock.Elapsed;
                text.Append(piece);
            }
            onEvent(new JsonObject
            {
                ["type"] = "delta",
                ["think"] = isThink,
                ["text"] = piece,
                ["tokens"] = predicted,
                ["tps"] = timings?["predicted_per_second"]?.DeepClone()
            });
        }

        try
        {
            using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!response.IsSuccessStatusCode)
                throw new ChatHttpException(response.StatusCode, $"{errorLabel}: {ErrorText(response.StatusCode, await response.Content.ReadAsStringAsync(ct), response.ReasonPhrase)}");
            using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(ct), Encoding.UTF8);
            while (await reader.ReadLineAsync(ct) is { } line)
            {
                if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
                var data = line[5..].Trim();
                if (data == "[DONE]") break;
                JsonNode? chunk;
                try
                {
                    chunk = JsonNode.Parse(data);
                }
                catch (System.Text.Json.JsonException)
                {
                    continue; // Kommentar oder Keep-alive eines Anbieters
                }
                if (ErrorMessage(chunk) is { Length: > 0 } failed) throw new Exception($"{errorLabel}: {failed}");
                if (chunk?["timings"] is JsonObject t) timings = t;
                if (chunk?["usage"] is JsonObject u) usage = u;
                // Bei manchen kommt das letzte Stück (usage) mit leerer choices-Liste.
                var choice = chunk?["choices"] is JsonArray { Count: > 0 } choices ? choices[0] : null;
                if (choice.Str("finish_reason") is { Length: > 0 } reason) finish = reason;
                var predicted = timings.Int(0, "predicted_n");

                // Denkspur: reasoning_content (llama-server, DeepSeek) oder reasoning (OpenRouter).
                Add(choice.Str("delta", "reasoning_content"), true, predicted);
                Add(choice.Str("delta", "reasoning"), true, predicted);
                CollectToolCalls(choice?["delta"]?["tool_calls"] as JsonArray, toolCalls);
                var content = choice.Str("delta", "content");
                if (!inThinkTag && content.Contains("<think>") && text.ToString().Trim().Length == 0)
                {
                    inThinkTag = true;
                    content = content.Replace("<think>", "");
                }
                if (inThinkTag)
                {
                    var close = content.IndexOf("</think>", StringComparison.Ordinal);
                    if (close < 0)
                    {
                        Add(content, true, predicted);
                        continue;
                    }
                    Add(content[..close], true, predicted);
                    content = content[(close + "</think>".Length)..].TrimStart();
                    inThinkTag = false;
                }
                Add(content, false, predicted);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Abgebrochen: der Server hört mit dem Schliessen der Verbindung auf.
            stats["stopped"] = true;
        }

        var end = clock.Elapsed;
        if (thinkStart is not null) thinkEnd ??= end;
        stats["finish"] = finish;
        stats["totalMs"] = end.TotalMilliseconds;
        if (firstToken is { } first) stats["ttftMs"] = first.TotalMilliseconds;
        if (thinkStart is { } ts && thinkEnd is { } te)
        {
            stats["thinkMs"] = (te - ts).TotalMilliseconds;
            stats["thinkTokens"] = usage.Int(thinkTokens, "completion_tokens_details", "reasoning_tokens") is > 0 and var r ? r : thinkTokens;
        }
        if (timings is not null)
        {
            stats["promptTokens"] = timings["prompt_n"]?.DeepClone();
            stats["promptMs"] = timings["prompt_ms"]?.DeepClone();
            stats["promptTps"] = timings["prompt_per_second"]?.DeepClone();
            stats["cachedTokens"] = timings["cache_n"]?.DeepClone();
            stats["genTokens"] = timings["predicted_n"]?.DeepClone();
            stats["genMs"] = timings["predicted_ms"]?.DeepClone();
            stats["genTps"] = timings["predicted_per_second"]?.DeepClone();
        }
        else if (firstToken is { } start)
        {
            // Cloud: Tokens laut Anbieter, Zeit vom ersten bis zum letzten Stück.
            var cached = usage.Int(usage.Int(0, "prompt_tokens_details", "cached_tokens"), "prompt_cache_hit_tokens");
            var generated = usage.Int(pieces, "completion_tokens");
            var genMs = (end - start).TotalMilliseconds;
            if (usage is not null)
            {
                stats["promptTokens"] = Math.Max(0, usage.Int(0, "prompt_tokens") - cached);
                stats["cachedTokens"] = cached;
            }
            stats["genTokens"] = generated;
            stats["genMs"] = genMs;
            if (genMs > 0) stats["genTps"] = generated / (genMs / 1000);
        }
        // Belegter Kontext: ganzer Verlauf (auch der zwischengespeicherte Teil) plus Antwort.
        var promptAll = usage.Int(timings.Int(0, "prompt_n") + timings.Int(0, "cache_n"), "prompt_tokens");
        var completion = usage.Int(timings.Int(0, "predicted_n"), "completion_tokens");
        stats["ctxUsed"] = promptAll + completion;
        stats["text"] = text.ToString().Trim();
        stats["thinking"] = thinking.ToString().Trim();
        if (toolCalls.Count > 0)
        {
            stats["toolCalls"] = new JsonArray(toolCalls.Values.Select(c => (JsonNode?)new JsonObject
            {
                ["id"] = c.Id,
                ["name"] = c.Name,
                ["arguments"] = c.Arguments.ToString()
            }).ToArray());
        }
        return stats;
    }

    /// <summary>Werkzeug-Aufrufe kommen in Stücken: Name und Id zuerst, die Argumente nach und nach.</summary>
    private static void CollectToolCalls(JsonArray? pieces, SortedDictionary<int, (string Id, string Name, StringBuilder Arguments)> calls)
    {
        if (pieces is null) return;
        foreach (var piece in pieces)
        {
            var index = piece.Int(0, "index");
            var call = calls.TryGetValue(index, out var known) ? known : ("", "", new StringBuilder());
            if (piece.Str("id") is { Length: > 0 } id) call.Item1 = id;
            if (piece.Str("function", "name") is { Length: > 0 } name) call.Item2 = name;
            call.Item3.Append(piece.Str("function", "arguments"));
            calls[index] = call;
        }
    }

    /// <summary>Fehlermeldung aus { error: { message } }, { error: "…" } oder { message }.</summary>
    private static string ErrorMessage(JsonNode? node) =>
        node.Str("error", "message") is { Length: > 0 } m ? m
        : node is JsonObject o && o["error"] is JsonValue ? node.Str("error")
        : "";

    /// <summary>Verständlicher Text zu einer Fehlerantwort (Status und Inhalt, auch wenn er kein JSON ist).</summary>
    public static string ErrorText(HttpStatusCode status, string body, string? reason)
    {
        string detail;
        try
        {
            var node = JsonNode.Parse(body);
            detail = ErrorMessage(node) is { Length: > 0 } m ? m : node.Str("message");
        }
        catch (System.Text.Json.JsonException)
        {
            detail = "";
        }
        var known = status switch
        {
            HttpStatusCode.Unauthorized => L.T("API-Schlüssel ungültig oder abgelaufen"),
            HttpStatusCode.PaymentRequired => L.T("Kein Guthaben mehr beim Anbieter"),
            HttpStatusCode.TooManyRequests => L.T("Zu viele Anfragen – kurz warten"),
            HttpStatusCode.ServiceUnavailable => L.T("Anbieter überlastet – später nochmals versuchen"),
            _ => ""
        };
        if (known.Length > 0) return detail.Length > 0 ? $"{known} ({detail})" : known;
        return detail.Length > 0 ? detail : $"{(int)status} {reason}";
    }
}
