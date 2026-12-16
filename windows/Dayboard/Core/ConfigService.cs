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
            ["baseUrl"] = "", // eigene Jira-Adresse, unter Einstellungen → Verbindungen
            ["token"] = "",
            ["mode"] = "queue", // 'queue' | 'jql'
            ["projectKey"] = "",
            ["queueId"] = "",
            ["jql"] = "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
            ["maxResults"] = 50
        },
        // Wissensdatenbank der KI (TicketVault)
        ["ticketVault"] = false,
        ["ticketVaultPath"] = "", // leer = Ordner des HUB
        ["ticketVaultFolders"] = null, // was die KI darin lesen darf: oberste Ordner, null = alle
        ["ticketVaultSync"] = null, // gehört sie zum privaten Profil auf dem Sync-Server? null = noch nicht entschieden
        // Nur lesend, für das lokale Wissen der Ticket-KI. spaces: Bereichs-Schlüssel, leer = alle lesbaren.
        ["confluence"] = new JsonObject
        {
            ["baseUrl"] = "",
            ["token"] = "",
            ["spaces"] = ""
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
        ["ticketTabs"] = new JsonArray(), // eigene Reiter im Werkzeug „Tickets“ (ui/js/ticket-tabs.js)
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
        }
    };

    private static readonly object CacheGate = new();
    private static (DateTime Stamp, JsonObject Config)? cache;

    /// <summary>
    /// Gespeicherte Config mit Standardwerten ergänzt. Zwischengespeichert –
    /// Load läuft an heissen Stellen (jeder Link, jedes Ticket). Neu gelesen wird,
    /// sobald die Datei sich ändert (auch von Hand bearbeitet); jeder Aufrufer
    /// bekommt eine eigene Kopie, darf sie also verändern.
    /// </summary>
    public static JsonObject Load()
    {
        var stamp = Stamp();
        lock (CacheGate)
        {
            if (cache is { } c && c.Stamp == stamp) return (JsonObject)c.Config.DeepClone();
        }
        var cfg = Read();
        lock (CacheGate) cache = (stamp, (JsonObject)cfg.DeepClone());
        return cfg;
    }

    private static DateTime Stamp()
    {
        var file = Store.PathOf(Store.ConfigFile);
        return File.Exists(file) ? File.GetLastWriteTimeUtc(file) : DateTime.MinValue;
    }

    private static JsonObject Read()
    {
        var saved = Store.ReadObject(Store.ConfigFile);
        var cfg = Defaults();

        foreach (var (key, value) in saved)
        {
            if ((key == "jira" || key == "calendar" || key == "confluence") && value is JsonObject section && cfg[key] is JsonObject defaults)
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
        cfg.Remove("noteTemplates"); // Notiz-Vorlagen gibt es seit 3.12.9 nicht mehr

        // Token: in der Datei verschlüsselt (tokenEnc), nach aussen im Klartext –
        // die Oberfläche und der Jira-Abruf kennen nur „token“.
        foreach (var section in new[] { "jira", "confluence" })
        {
            if (cfg[section] is not JsonObject access) continue;
            if (access.Str("tokenEnc") is { Length: > 0 } enc)
            {
                if (TokenProtection.Unprotect(enc) is { } plain) access["token"] = plain;
                else Log.Line($"config: verschlüsselter {section}-Token nicht lesbar (anderes Windows-Konto?) – bitte neu eintragen");
            }
            access.Remove("tokenEnc");
        }
        return cfg;
    }

    /// <summary>
    /// Einmalig nach dem Update: ein noch im Klartext gespeicherter Token wird
    /// verschlüsselt. Sonst bliebe er im Klartext, bis zum ersten Speichern.
    /// </summary>
    public static void ProtectStoredToken()
    {
        var raw = Store.ReadObject(Store.ConfigFile);
        if (raw.Str("jira", "token").Length == 0) return;
        Save(Load());
        Log.Line("config: Jira-Token verschlüsselt (DPAPI)");
    }

    /// <summary>
    /// Einmalig nach dem Update auf 3.15.6: Zugänge mit der alten Entropie (bis 3.15.4) werden
    /// mit der aktuellen neu verschlüsselt – Jira, Confluence und die Schlüssel der KI-Anbieter.
    /// Danach hängt nichts mehr an der Jira-Adresse.
    /// </summary>
    public static void MigrateLegacyTokens()
    {
        var raw = Store.ReadObject(Store.ConfigFile);
        if (new[] { "jira", "confluence" }.Any(s => TokenProtection.IsLegacy(raw.Str(s, "tokenEnc"))))
        {
            Save(Load());
            Log.Line("config: Zugänge auf die neue Verschlüsselung umgestellt");
        }
        CloudAi.MigrateLegacyKeys();
    }

    /// <summary>
    /// Speichert, was die Oberfläche schickt. Schutz vor Datenverlust: Ein leeres
    /// Token-Feld überschreibt einen gespeicherten Token nie. Zum bewussten
    /// Entfernen config.json löschen.
    /// </summary>
    public static JsonObject Save(JsonObject next)
    {
        var current = Load();
        foreach (var section in new[] { "jira", "confluence" })
        {
            var currentToken = current.Str(section, "token");
            var nextAccess = next[section] as JsonObject;
            if (string.IsNullOrEmpty(nextAccess?.Str("token")) && !string.IsNullOrEmpty(currentToken))
            {
                nextAccess ??= new JsonObject();
                nextAccess["token"] = currentToken;
                next[section] = nextAccess;
                Log.Line($"config:set: leeres {section}-Token-Feld ignoriert, gespeicherten Token behalten");
            }
        }

        return Persist(next);
    }

    /// <summary>Bewusst entfernen („Lokale Kopie und Zugang löschen“ der Ticket-KI) – das leere Feld von <see cref="Save"/> reicht dafür nicht.</summary>
    public static JsonObject ForgetConfluence()
    {
        var next = Load();
        next["confluence"] = new JsonObject { ["baseUrl"] = "", ["token"] = "", ["spaces"] = "" };
        return Persist(next);
    }

    private static JsonObject Persist(JsonObject next)
    {
        // Felder, die die Oberfläche nicht kennt, aus der gespeicherten Datei übernehmen.
        var saved = Store.ReadObject(Store.ConfigFile);
        foreach (var (key, value) in saved)
        {
            if (!next.ContainsKey(key)) next[key] = value?.DeepClone();
        }

        // Token nie im Klartext in die Datei: verschlüsselt für dieses Windows-Konto.
        foreach (var section in new[] { "jira", "confluence" })
        {
            if (next[section] is not JsonObject access) continue;
            access = (JsonObject)access.DeepClone();
            var token = access.Str("token");
            access.Remove("token");
            access.Remove("tokenEnc");
            if (token.Length > 0) access["tokenEnc"] = TokenProtection.Protect(token);
            next[section] = access;
        }

        Store.Write(Store.ConfigFile, next);
        lock (CacheGate) cache = null; // Zeitstempel kann innerhalb derselben Auflösung liegen
        L.Forget(); // Sprache der Meldungen neu lesen – ein Wechsel lädt die Oberfläche gleich neu
        return Load();
    }
}

/// <summary>
/// Token mit DPAPI verschlüsseln (Windows-Konto des Benutzers). Nur dieses
/// Konto auf diesem Rechner kann ihn wieder lesen – eine kopierte config.json
/// verrät ihn nicht. Auf einem anderen Konto muss er neu eingetragen werden.
/// Ohne eigene Entropie gilt die der Jira- und Confluence-Tokens; CloudAi hat eine eigene.
/// </summary>
internal static class TokenProtection
{
    private static readonly byte[] JiraEntropy = System.Text.Encoding.UTF8.GetBytes("hub.jira-token");

    public static string Protect(string token, byte[]? entropy = null) =>
        Convert.ToBase64String(System.Security.Cryptography.ProtectedData.Protect(
            System.Text.Encoding.UTF8.GetBytes(token), entropy ?? JiraEntropy, System.Security.Cryptography.DataProtectionScope.CurrentUser));

    /// <summary>Entschlüsselt mit der aktuellen Entropie, sonst mit der bis 3.15.4 (<see cref="LegacyEntropy"/>).</summary>
    public static string? Unprotect(string protectedToken, byte[]? entropy = null)
    {
        entropy ??= JiraEntropy;
        return TryUnprotect(protectedToken, entropy)
            ?? (LegacyEntropy(entropy) is { } legacy ? TryUnprotect(protectedToken, legacy) : null);
    }

    /// <summary>Nur mit der Entropie bis 3.15.4 lesbar – beim Start auf die aktuelle umschlüsseln.</summary>
    public static bool IsLegacy(string protectedToken, byte[]? entropy = null)
    {
        entropy ??= JiraEntropy;
        return protectedToken.Length > 0
            && TryUnprotect(protectedToken, entropy) is null
            && LegacyEntropy(entropy) is { } legacy && TryUnprotect(protectedToken, legacy) is not null;
    }

    /// <summary>
    /// Bis 3.15.4 begann die Entropie mit dem umgekehrten Domänennamen der Jira-Adresse
    /// („https://jira.firma.ch“ → „ch.firma.hub.jira-token“). Der Name steht bewusst nicht im
    /// Code: Er kommt aus der eigenen Einstellung, so bleiben gespeicherte Zugänge lesbar.
    /// </summary>
    private static byte[]? LegacyEntropy(byte[] entropy)
    {
        var raw = Store.ReadObject(Store.ConfigFile);
        if (!Uri.TryCreate(raw.Str("jira", "baseUrl").Trim(), UriKind.Absolute, out var uri)) return null;
        var labels = uri.Host.Split('.', StringSplitOptions.RemoveEmptyEntries);
        if (labels.Length < 3) return null; // braucht Rechner + Domäne, z. B. jira.firma.ch
        var prefix = string.Join('.', labels[1..].Reverse());
        return System.Text.Encoding.UTF8.GetBytes($"{prefix}.{System.Text.Encoding.UTF8.GetString(entropy)}");
    }

    private static string? TryUnprotect(string protectedToken, byte[] entropy)
    {
        try
        {
            return System.Text.Encoding.UTF8.GetString(System.Security.Cryptography.ProtectedData.Unprotect(
                Convert.FromBase64String(protectedToken), entropy, System.Security.Cryptography.DataProtectionScope.CurrentUser));
        }
        catch
        {
            return null;
        }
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

    public static JsonArray ToJsonArray(this IEnumerable<string> values) =>
        new(values.Select(v => (JsonNode?)JsonValue.Create(v)).ToArray());
}
