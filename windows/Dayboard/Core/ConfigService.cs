using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// config.json – Standardwerte werden nur ergänzt, nie überschrieben. Unbekannte
/// Felder (z. B. von der macOS-Fassung) bleiben erhalten.
/// </summary>
public static class ConfigService
{
    private static JsonObject Defaults() => new()
    {
        ["jira"] = new JsonObject
        {
            ["baseUrl"] = "https://jira.example.com",
            ["token"] = "",
            ["mode"] = "queue", // 'queue' | 'jql'
            ["projectKey"] = "SUP",
            ["queueId"] = "222",
            ["jql"] = "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
            ["maxResults"] = 50
        },
        ["calendar"] = new JsonObject
        {
            ["source"] = "outlook", // 'outlook' = lokales Outlook, 'ics' = veröffentlichter Feed
            ["icsUrl"] = "",
            // 'week' = Wochentage weekFrom–weekTo (1 = Mo … 7 = So), 'days' = ab heute daysAhead Tage
            ["rangeMode"] = "week",
            ["weekFrom"] = 1,
            ["weekTo"] = 3,
            ["daysAhead"] = 7
        },
        ["refreshMinutes"] = 10,
        ["autostart"] = true,
        ["autoUpdate"] = true,
        ["openTicketsInBrowser"] = true,
        ["browser"] = "brave",
        // Eigene Ticket-Stati. Die IDs „todo“ und „waiting“ sind die der
        // ursprünglich fest eingebauten Stati – bestehende Einträge verweisen darauf.
        ["ownStatuses"] = new JsonArray
        {
            new JsonObject { ["id"] = "todo", ["label"] = "Erledigen", ["menu"] = "Muss ich erledigen", ["color"] = "#e0655d", ["sortLast"] = false },
            new JsonObject { ["id"] = "waiting", ["label"] = "Warten", ["menu"] = "Ich warte", ["color"] = "#4cbf8c", ["sortLast"] = true }
        },
        ["noteTemplates"] = new JsonArray
        {
            new JsonObject { ["text"] = "warten auf NB rückgabe", ["color"] = "#d9a548" },
            new JsonObject { ["text"] = "abholbereit", ["color"] = "#4cbf8c" }
        }
    };

    /// <summary>Gespeicherte Config mit Standardwerten ergänzt.</summary>
    public static JsonObject Load()
    {
        var saved = Store.ReadObject(Store.ConfigFile);
        var cfg = Defaults();

        foreach (var (key, value) in saved)
        {
            if ((key == "jira" || key == "calendar") && value is JsonObject section && cfg[key] is JsonObject defaults)
            {
                foreach (var (k, v) in section) defaults[k] = v?.DeepClone();
            }
            else
            {
                cfg[key] = value?.DeepClone();
            }
        }

        // „system“ aus einer kopierten macOS-Config ist hier das lokale Outlook.
        var calendar = (JsonObject)cfg["calendar"]!;
        if (calendar.Str("source") != "ics") calendar["source"] = "outlook";
        if (cfg["ownStatuses"] is not JsonArray) cfg["ownStatuses"] = Defaults()["ownStatuses"]!.DeepClone();
        if (cfg["noteTemplates"] is not JsonArray) cfg["noteTemplates"] = Defaults()["noteTemplates"]!.DeepClone();
        return cfg;
    }

    /// <summary>
    /// Speichert, was die Oberfläche schickt. Schutz vor Datenverlust: Ein leeres
    /// Token-Feld überschreibt einen gespeicherten Token nie. Zum bewussten
    /// Entfernen config.json löschen.
    /// </summary>
    public static JsonObject Save(JsonObject next)
    {
        var current = Load();
        var currentToken = current.Str("jira", "token");
        var nextJira = next["jira"] as JsonObject;

        if (string.IsNullOrEmpty(nextJira?.Str("token")) && !string.IsNullOrEmpty(currentToken))
        {
            nextJira ??= new JsonObject();
            nextJira["token"] = currentToken;
            next["jira"] = nextJira;
            Log.Line("config:set: leeres Token-Feld ignoriert, gespeicherten Token behalten");
        }

        // Felder, die die Oberfläche nicht kennt, aus der gespeicherten Datei übernehmen.
        var saved = Store.ReadObject(Store.ConfigFile);
        foreach (var (key, value) in saved)
        {
            if (!next.ContainsKey(key)) next[key] = value?.DeepClone();
        }

        Store.Write(Store.ConfigFile, next);
        return Load();
    }
}

/// <summary>Kleine Helfer für den Zugriff auf JSON-Knoten, ohne bei falschen Typen zu werfen.</summary>
public static class JsonExt
{
    public static JsonNode? At(this JsonNode? node, params string[] path)
    {
        foreach (var key in path)
        {
            if (node is not JsonObject obj || !obj.TryGetPropertyValue(key, out node)) return null;
        }
        return node;
    }

    public static string Str(this JsonNode? node, params string[] path)
    {
        var value = node.At(path);
        if (value is JsonValue v)
        {
            if (v.TryGetValue<string>(out var s)) return s;
            if (v.TryGetValue<double>(out var d)) return d.ToString(System.Globalization.CultureInfo.InvariantCulture);
            if (v.TryGetValue<bool>(out var b)) return b ? "true" : "false";
        }
        return "";
    }

    public static int Int(this JsonNode? node, int fallback, params string[] path)
    {
        var value = node.At(path);
        if (value is JsonValue v)
        {
            if (v.TryGetValue<int>(out var i)) return i;
            if (v.TryGetValue<double>(out var d) && double.IsFinite(d)) return (int)Math.Round(d);
            if (v.TryGetValue<string>(out var s) && int.TryParse(s, out var p)) return p;
        }
        return fallback;
    }

    public static bool Bool(this JsonNode? node, bool fallback, params string[] path)
    {
        var value = node.At(path);
        if (value is JsonValue v && v.TryGetValue<bool>(out var b)) return b;
        return fallback;
    }
}
