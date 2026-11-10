using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Bilder in den Chats. Die Oberfläche hängt sie als Daten-URLs an eine Nachricht
/// ({ role, content, images: ["data:image/jpeg;base64,…"] }), verkleinert auf höchstens
/// 1568 Pixel. So bleiben sie bis zur Engine an der Nachricht; erst dort entsteht das Format
/// des Anbieters: <see cref="ForOpenAi"/> für llama-server, Strata und die Cloud-Anbieter,
/// <see cref="ForClaude"/> für die Claude-CLI. Geprüft wird hier, was die Oberfläche schickt:
/// nur Bilder, nur bis zu einer festen Grösse und Anzahl.
/// </summary>
internal static partial class ChatImages
{
    /// <summary>Steht als Text da, wenn jemand nur ein Bild schickt.</summary>
    public const string NoText = "(siehe Bild)";

    private const int MaxPerChat = 8;
    private const int MaxChars = 8_000_000; // rund 6 MB je Bild

    [GeneratedRegex(@"^data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$")] private static partial Regex DataUrl();

    /// <summary>Die gültigen Bilder einer Nachricht.</summary>
    public static List<string> Of(JsonNode? message) =>
        (message?["images"] as JsonArray ?? [])
            .Select(i => i.Str())
            .Where(url => url.Length is > 0 and <= MaxChars && DataUrl().IsMatch(url))
            .ToList();

    public static bool Any(JsonArray messages) => messages.Any(m => Of(m).Count > 0);

    /// <summary>Nur die neuesten Bilder bleiben: Jedes kostet Kontext, und ältere hat das Modell schon beschrieben.</summary>
    public static void Limit(JsonArray messages)
    {
        var left = MaxPerChat;
        foreach (var message in messages.Reverse().OfType<JsonObject>())
        {
            var images = Of(message);
            if (images.Count == 0)
            {
                message.Remove("images");
                continue;
            }
            var keep = images.TakeLast(Math.Max(0, left)).ToList();
            left -= keep.Count;
            if (keep.Count > 0) message["images"] = keep.ToJsonArray();
            else message.Remove("images");
        }
    }

    /// <summary>Kopie für eine OpenAI-artige Schnittstelle: Nachrichten mit Bildern bekommen Text und image_url als Teile.</summary>
    public static JsonArray ForOpenAi(JsonArray messages)
    {
        var list = new JsonArray();
        foreach (var message in messages)
        {
            var copy = message?.DeepClone();
            if (copy is JsonObject obj)
            {
                var images = Of(obj);
                obj.Remove("images");
                if (images.Count > 0)
                {
                    var parts = new JsonArray { new JsonObject { ["type"] = "text", ["text"] = obj.Str("content") } };
                    foreach (var url in images)
                        parts.Add(new JsonObject { ["type"] = "image_url", ["image_url"] = new JsonObject { ["url"] = url } });
                    obj["content"] = parts;
                }
            }
            list.Add(copy);
        }
        return list;
    }

    /// <summary>Alle Bilder des Verlaufs als Inhaltsblöcke der Anthropic-Schnittstelle, in der Reihenfolge des Verlaufs.</summary>
    public static List<JsonObject> ForClaude(JsonArray messages) =>
        messages.SelectMany(Of).Select(url =>
        {
            var match = DataUrl().Match(url);
            return new JsonObject
            {
                ["type"] = "image",
                ["source"] = new JsonObject { ["type"] = "base64", ["media_type"] = match.Groups[1].Value, ["data"] = match.Groups[2].Value }
            };
        }).ToList();

    /// <summary>Lokale Modelle ohne Bildteil lehnen die Anfrage ab: aus der Meldung des Servers eine verständliche machen.</summary>
    public static bool IsUnsupported(string message) =>
        message.Contains("mmproj", StringComparison.OrdinalIgnoreCase)
        || message.Contains("image input is not supported", StringComparison.OrdinalIgnoreCase)
        || message.Contains("does not support image", StringComparison.OrdinalIgnoreCase);

    public const string UnsupportedHint =
        "Dieses lokale Modell kann keine Bilder lesen. Wähle Claude, ein Cloud-Modell mit Bilderkennung oder ein lokales Modell, das Bilder versteht (zum Beispiel Gemma). " +
        "Bei einem von Hand abgelegten Modell gehört sein Bildteil dazu: die mmproj-Datei von derselben Hugging-Face-Seite, im selben Ordner.";
}
