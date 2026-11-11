using System.IO;
using System.Text;
using System.Text.Json.Nodes;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Dayboard.Core;

/// <summary>
/// Bilder aus den Tickets für die Ticket-KI: Screenshots der Melder zeigen oft mehr als der
/// Text (Betriebssystem, Dialog, genaue Fehlermeldung). Der HUB lädt die Bild-Anhänge mit dem
/// Jira-Token, verkleinert sie auf höchstens 1568 Pixel und hängt sie an die letzte Frage – wie
/// ein eingefügtes Bild. Nur wenn das Modell Bilder lesen kann: Claude immer, ein lokales Modell
/// nur mit vorhandenem Bildteil. Welche Anhänge die KI sieht, steht im Ticket-Kontext.
/// </summary>
public static partial class TicketAi
{
    private const int MaxShotsClaude = 4;
    private const int MaxShotsLocal = 2;
    private const int MaxShotSide = 1568;

    // Jede Frage im Chat braucht die Bilder wieder: die verkleinerten merken (Adresse -> data-URL), höchstens 24.
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> ShotCache = new();

    private static bool IsImageAttachment(JsonNode? a)
    {
        var mime = a.Str("mime").ToLowerInvariant();
        if (mime.Length == 0) mime = Path.GetExtension(a.Str("name")).ToLowerInvariant() switch
        {
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".gif" => "image/gif",
            ".bmp" => "image/bmp",
            _ => ""
        };
        return mime.StartsWith("image/") && !mime.Contains("svg");
    }

    /// <summary>
    /// Lädt die Bild-Anhänge (älteste zuerst: meist der Screenshot zur Meldung) und markiert jeden
    /// Bild-Anhang mit „shown“ = true/false. Ein Fehler kostet nur das eine Bild.
    /// </summary>
    private static async Task<List<string>> TicketShots(List<JsonObject> tickets, bool canSee, int max, CancellationToken ct)
    {
        var shots = new List<string>();
        if (tickets.Count == 0) return shots;
        var jira = JiraClient.ReadOnly(ConfigService.Load());
        foreach (var ticket in tickets)
        {
            var images = (ticket["attachments"] as JsonArray ?? new JsonArray())
                .OfType<JsonObject>()
                .Where(IsImageAttachment)
                .OrderBy(a => a.Str("created"))
                .ToList();
            foreach (var image in images)
            {
                image["shown"] = false;
                if (!canSee || shots.Count >= max || image.Str("url").Length == 0) continue;
                ct.ThrowIfCancellationRequested();
                try
                {
                    var source = image.Str("url");
                    if (!ShotCache.TryGetValue(source, out var url))
                    {
                        var (_, bytes) = await jira.ImageBytes(source);
                        url = await Shrink(bytes);
                        if (url is not null)
                        {
                            if (ShotCache.Count >= 24) ShotCache.Clear();
                            ShotCache[source] = url;
                        }
                    }
                    if (url is not null)
                    {
                        shots.Add(url);
                        image["shown"] = true;
                    }
                }
                catch (Exception err) when (err is not OperationCanceledException)
                {
                    Log.Line($"ticket-ki: Bild {image.Str("name")} aus {ticket.Str("key")} nicht ladbar ({err.Message})");
                }
            }
        }
        if (shots.Count > 0) Log.Line($"ticket-ki: {shots.Count} Bild(er) aus dem Ticket angehängt");
        return shots;
    }

    /// <summary>Die Ticket-Bilder vor die Bilder der letzten Frage – die eingefügten bleiben bei zu vielen erhalten.</summary>
    private static void AttachShots(JsonArray messages, List<string> shots)
    {
        if (shots.Count == 0) return;
        if (messages.OfType<JsonObject>().LastOrDefault(m => m.Str("role") == "user") is not { } last) return;
        last["images"] = shots.Concat(ChatImages.Of(last)).ToJsonArray();
        ChatImages.Limit(messages);
    }

    /// <summary>Zeile „Attachments“ im Ticket-Kontext: was es gibt und welche Bilder die KI sieht.</summary>
    private static void AppendAttachments(StringBuilder text, JsonObject ticket)
    {
        var list = (ticket["attachments"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().Take(20).ToList();
        if (list.Count == 0) return;
        var parts = list.Select(a => IsImageAttachment(a)
            ? $"{a.Str("name")} (image, {(a.Bool(false, "shown") ? "attached to the agent's latest message: look at it" : "not visible to you")})"
            : a.Str("name"));
        text.AppendLine($"Attachments: {string.Join(", ", parts)}");
    }

    /// <summary>Verkleinert auf <see cref="MaxShotSide"/> und kodiert neu (JPEG, mit Transparenz PNG). WPF-Bilder auf einem eigenen STA-Thread.</summary>
    private static Task<string?> Shrink(byte[] bytes)
    {
        var done = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            try
            {
                done.SetResult(ShrinkNow(bytes));
            }
            catch (Exception err)
            {
                Log.Line($"ticket-ki: Bild nicht lesbar ({err.Message})");
                done.SetResult(null);
            }
        })
        {
            IsBackground = true
        };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        return done.Task;
    }

    private static string ShrinkNow(byte[] bytes)
    {
        using var input = new MemoryStream(bytes);
        var decoder = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat | BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.OnLoad);
        BitmapSource frame = decoder.Frames[0];
        var scale = Math.Min(1.0, (double)MaxShotSide / Math.Max(frame.PixelWidth, frame.PixelHeight));
        if (scale < 1) frame = new TransformedBitmap(frame, new ScaleTransform(scale, scale));
        var alpha = frame.Format == PixelFormats.Bgra32 || frame.Format == PixelFormats.Pbgra32
            || frame.Format == PixelFormats.Prgba64 || frame.Format == PixelFormats.Rgba64 || frame.Format == PixelFormats.Rgba128Float
            || frame.Format == PixelFormats.Prgba128Float;
        BitmapEncoder encoder = alpha ? new PngBitmapEncoder() : new JpegBitmapEncoder { QualityLevel = 88 };
        if (!alpha && frame.Format != PixelFormats.Bgr24 && frame.Format != PixelFormats.Bgr32 && frame.Format != PixelFormats.Gray8)
            frame = new FormatConvertedBitmap(frame, PixelFormats.Bgr24, null, 0);
        encoder.Frames.Add(BitmapFrame.Create(frame));
        using var output = new MemoryStream();
        encoder.Save(output);
        return $"data:{(alpha ? "image/png" : "image/jpeg")};base64,{Convert.ToBase64String(output.ToArray())}";
    }
}
