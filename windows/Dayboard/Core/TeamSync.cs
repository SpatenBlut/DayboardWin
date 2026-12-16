using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Team-Sync: gleicht Einträge (Name → JSON) mit einem eigenen Sync-Server ab (Ordner server/ im Repo).
/// Hier sind nur Verbindung, Verschlüsselung und die lokale Kopie; was abgeglichen und wie
/// zusammengeführt wird, entscheidet die Oberfläche (ui/js/team-sync.js).
///
/// Verschlüsselt wird hier, vor dem Senden (AES-256-GCM): Der Server sieht nur undurchsichtige IDs.
/// Der Team-Schlüssel entsteht beim Einrichten auf diesem PC. Wer eingeladen wird, bekommt ihn vom Server,
/// aber verschlüsselt mit dem Einladungscode, den der Server nicht kennt. Dazu hat jede Person einen eigenen
/// Schlüssel für die Notizen ihrer KI (<see cref="NoteSync"/>); er geht nur an ihre weiteren PCs. Token und Schlüssel
/// liegen mit DPAPI verschlüsselt in sync.json.
/// </summary>
internal static class TeamSync
{
    internal const string AccessFile = "sync.json";
    private const string CacheFile = @"dayboard\sync-cache.json";
    private const string CompanyFile = "company.json";
    private const string LegacyPrefix = "HUB1-";
    private const int ChangesPerRequest = 100;
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("hub.team-sync");

    private static readonly HttpClient Http = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false, // der Token geht nur an die eingetragene Adresse
        PooledConnectionLifetime = TimeSpan.FromMinutes(10)
    }) { Timeout = TimeSpan.FromSeconds(20) };

    private static readonly SemaphoreSlim Gate = new(1, 1);

    /// <summary>Key: Schlüssel des Teams. Own: eigener Schlüssel, null solange dieser PC ihn nicht hat.</summary>
    internal sealed record Access(string Url, string User, string Role, string Token, byte[] Key, byte[]? Own);

    /// <summary>Was der Server geschickt hat. Entries: Benutzer → Eintrags-ID → { name, rev, value }.</summary>
    private sealed record Cache(long Since, JsonObject Entries);

    private static Access? _access;
    private static bool _accessRead;
    /// <summary>Stand auf der Platte: von der Oberfläche übernommen.</summary>
    private static Cache? _cache;
    /// <summary>Neuester Stand, den die Oberfläche bekommen, aber vielleicht noch nicht gespeichert hat.</summary>
    private static Cache? _next;

    /// <summary>Antwort des Servers mit Fehlercode, z. B. 401 (entfernt) oder 403 (Code abgelaufen).</summary>
    internal sealed class ServerException(HttpStatusCode status, string message) : Exception(message)
    {
        public HttpStatusCode Status { get; } = status;
    }

    /* ---------------------------------------------------------- zugang */

    private static Access? Load()
    {
        if (_accessRead) return _access;
        _accessRead = true;
        var saved = Store.ReadObject(AccessFile);
        if (saved.Str("secretEnc") is not { Length: > 0 } enc) return _access = null;
        var parts = TokenProtection.Unprotect(enc, Entropy)?.Split(' ');
        if (parts is not { Length: 2 or 3 }) // ohne eigenen Schlüssel: verbunden mit 3.19.0
        {
            Log.Line("team-sync: Zugang nicht lesbar (anderes Windows-Konto?) – bitte neu verbinden");
            return _access = null;
        }
        return _access = new Access(saved.Str("url"), saved.Str("user"), saved.Str("role"), parts[0],
            Convert.FromBase64String(parts[1]), parts.Length > 2 ? Convert.FromBase64String(parts[2]) : null);
    }

    internal static Access SaveAccess(Access access)
    {
        Store.Write(AccessFile, new JsonObject
        {
            ["url"] = access.Url,
            ["user"] = access.User,
            ["role"] = access.Role,
            ["secretEnc"] = TokenProtection.Protect($"{access.Token} {Convert.ToBase64String(access.Key)}{(access.Own is null ? "" : $" {Convert.ToBase64String(access.Own)}")}", Entropy)
        });
        _accessRead = true;
        return _access = access;
    }

    private static void Forget()
    {
        foreach (var name in new[] { AccessFile, CacheFile, CompanyFile })
        {
            // Auch die Sicherungskopie: Store.Read holte den Zugang sonst von dort zurück.
            foreach (var file in new[] { Store.PathOf(name), Store.PathOf(name) + ".bak" }) File.Delete(file);
        }
        _access = null;
        _accessRead = true;
        _cache = _next = null;
        NoteSync.Forget();
    }

    private static JsonObject Describe(Access? access) => access is null
        ? new JsonObject { ["connected"] = false }
        : new JsonObject { ["connected"] = true, ["url"] = access.Url, ["user"] = access.User, ["role"] = access.Role };

    /* ------------------------------------------------- beitreten, verlassen */

    /// <summary>
    /// Einem Team beitreten: Adresse des Servers und ein Code, der einmal gilt. Der Code ist entweder eine Einladung
    /// (dann kommt der Team-Schlüssel verschlüsselt vom Server, siehe <see cref="Invite"/>) oder der Einrichtungscode
    /// aus dem Protokoll eines neuen Servers (dann entsteht der Team-Schlüssel hier, und first ist true).
    /// </summary>
    public static Task<JsonObject> Join(string url, string code) => Locked(async () =>
    {
        if (Load() is not null) throw new Exception(L.T("Dieser PC ist schon verbunden – zuerst trennen."));
        (url, code) = (url.Trim(), code.Trim());
        // Kopierte Einladung „https://server/#CODE“ in einem der beiden Felder.
        foreach (var text in new[] { url, code })
        {
            if (text.IndexOf('#') is > 0 and var hash) (url, code) = (text[..hash], text[(hash + 1)..]);
        }
        byte[]? key = null;
        if (code.StartsWith(LegacyPrefix, StringComparison.Ordinal)) (url, code, key) = ReadLegacyInvite(code);
        if (url.Length == 0 || code.Length == 0) throw new Exception(L.T("Adresse und Code eintragen."));
        url = NormalizeUrl(url);

        var invite = InviteCode(code);
        var answer = await Send(HttpMethod.Post, url, "/v1/join", null, new JsonObject { ["code"] = invite is null ? code : JoinProof(invite) });
        if (invite is not null)
        {
            try { key = Decrypt(Derive(Encoding.ASCII.GetBytes(invite), "hub-sync/box"), "box", answer.Str("box")); }
            catch (Exception err) when (err is CryptographicException or FormatException) { key = null; }
            if (key is not { Length: 32 or 64 }) throw new Exception(L.T("Der Sync-Server hat eine unbrauchbare Antwort geschickt."));
        }
        var first = key is null;
        Forget(); // Reste einer früheren Verbindung
        key ??= RandomNumberGenerator.GetBytes(32);
        // Einladung für einen weiteren PC: dahinter kommt der eigene Schlüssel mit.
        SaveAccess(new Access(url, answer.Str("user"), answer.Str("role"), answer.Str("token"), key[..32], key.Length == 64 ? key[32..] : null));
        Log.Line($"team-sync: verbunden{(first ? ", neues Team" : "")}");
        var result = Describe(_access);
        result["first"] = first;
        return result;
    });

    /// <summary>
    /// Einladung erstellen. kind: „member“ (neues Profil, nur Admins) oder „device“ (weiterer PC für das eigene Profil).
    /// Der Code entsteht hier und bleibt hier: Der Server bekommt nur einen daraus abgeleiteten Nachweis und den
    /// Team-Schlüssel, verschlüsselt mit einem zweiten abgeleiteten Wert. 100 Bit Zufall lassen sich nicht durchprobieren.
    /// Der eigene Schlüssel geht nur bei „device“ mit, nie an ein neues Mitglied.
    /// </summary>
    public static Task<JsonObject> Invite(string kind) => Locked(async () =>
    {
        var access = Require();
        var code = new string(RandomNumberGenerator.GetItems<char>(CodeAlphabet, CodeLength));
        var answer = await Send(HttpMethod.Post, access.Url, "/v1/invites", access.Token, new JsonObject
        {
            ["kind"] = kind,
            ["code"] = JoinProof(code),
            ["box"] = Encrypt(Derive(Encoding.ASCII.GetBytes(code), "hub-sync/box"), "box", kind == "device" && access.Own is not null ? [.. access.Key, .. access.Own] : access.Key)
        });
        // Server vor 1.1 kennen eigene Codes nicht und schicken stattdessen ihren – der gilt hier nicht.
        if (answer.Str("code").Length > 0) throw new Exception(L.T("Der Sync-Server ist zu alt – bitte zuerst aktualisieren."));
        var shown = string.Join('-', code.Chunk(5).Select(part => new string(part)));
        return new JsonObject { ["url"] = access.Url, ["code"] = shown, ["link"] = $"{access.Url}/#{shown}", ["expires"] = answer["expires"]?.DeepClone() };
    });

    // Ohne I, L, O und U: leicht abzutippen, nichts zu verwechseln.
    private const string CodeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    private const int CodeLength = 20;

    /// <summary>Eingetippte Einladung vereinheitlicht (Striche, Kleinbuchstaben, O statt 0), null wenn es keine ist.</summary>
    internal static string? InviteCode(string text)
    {
        var code = new string(text.Where(c => c != '-' && !char.IsWhiteSpace(c)).Select(char.ToUpperInvariant)
            .Select(c => c switch { 'O' => '0', 'I' or 'L' => '1', _ => c }).ToArray());
        return code.Length == CodeLength && code.All(CodeAlphabet.Contains) ? code : null;
    }

    private static string JoinProof(string code) =>
        Convert.ToBase64String(Derive(Encoding.ASCII.GetBytes(code), "hub-sync/join")).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    /// <summary>Einladungen aus 3.19.0 („HUB1-…“) enthalten Adresse, Code und Schlüssel in einem.</summary>
    private static (string Url, string Code, byte[] Key) ReadLegacyInvite(string invite)
    {
        try
        {
            var base64 = string.Concat(invite[LegacyPrefix.Length..].Where(c => !char.IsWhiteSpace(c))).Replace('-', '+').Replace('_', '/');
            var data = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(base64.PadRight((base64.Length + 3) / 4 * 4, '='))));
            var key = Convert.FromBase64String(data.Str("k"));
            if (key.Length == 32) return (data.Str("u"), data.Str("c"), key);
        }
        catch (Exception err) when (err is FormatException or System.Text.Json.JsonException) { /* unten gemeldet */ }
        throw new Exception(L.T("Das ist kein gültiger Einladungscode – bitte vollständig einfügen."));
    }

    /* ----------------------------------------------------- firmenprofil */

    /// <summary>Firmenprofil vom Server: { rev, profile } – Name, Logo und Standardeinstellungen; profile null, wenn es keines gibt.</summary>
    public static Task<JsonObject> Company() => Locked(async () =>
    {
        var access = Require();
        var answer = await Send(HttpMethod.Get, access.Url, "/v1/company", access.Token, null);
        JsonNode? profile = null;
        if (answer.Str("data") is { Length: > 0 } data)
        {
            try { profile = JsonNode.Parse(Decrypt(access.Key, "company", data)); }
            catch (Exception err) when (err is CryptographicException or FormatException or System.Text.Json.JsonException)
            {
                throw new Exception(L.T("Das Firmenprofil lässt sich nicht lesen (anderer Team-Schlüssel?)."));
            }
        }
        return new JsonObject { ["rev"] = answer["rev"]?.DeepClone(), ["profile"] = profile };
    });

    /// <summary>Firmenprofil veröffentlichen (nur Admins). rev: der Stand, auf dem die Änderung beruht.</summary>
    public static Task<JsonObject> PublishCompany(long rev, JsonObject profile) => Locked(async () =>
    {
        var access = Require();
        var data = Encrypt(access.Key, "company", Encoding.UTF8.GetBytes(profile.ToJsonString()));
        var answer = await Send(HttpMethod.Put, access.Url, "/v1/company", access.Token, new JsonObject { ["base"] = rev, ["data"] = data });
        return new JsonObject { ["rev"] = answer["rev"]?.DeepClone() };
    });

    /// <summary>Zuletzt übernommenes Firmenprofil { rev, profile } – Grundlage, um Eigenes von Vorgaben zu unterscheiden.</summary>
    public static JsonObject AppliedCompany() => Store.ReadObject(CompanyFile);

    public static void RememberCompany(JsonObject applied) => Store.Write(CompanyFile, applied);

    /// <summary>Kopie der Einstellungen und Prompts, bevor die der Firma dazukommen. Tokens darin sind wie immer verschlüsselt.</summary>
    public static void BackupConfig()
    {
        var dir = Path.Combine(Store.Directory, "backup");
        Directory.CreateDirectory(dir);
        foreach (var (file, name) in new[] { (Store.PathOf(Store.ConfigFile), "config"), (LocalAi.SettingsFile, "ai") })
        {
            if (File.Exists(file)) File.Copy(file, Path.Combine(dir, $"{name}-vor-firma-{DateTime.Now:yyyy-MM-dd-HHmmss}.json"), overwrite: true);
        }
    }

    /* ----------------------------------------------- eigene einstellungen */

    public static Task<JsonObject> MySettings() => Locked(() => NoteSync.GetSettings(Require()));

    public static Task<JsonObject> SaveMySettings(long rev, JsonObject settings) => Locked(() => NoteSync.PutSettings(Require(), rev, settings));

    public static Task<JsonObject> RemoveUser(string user) => Locked(async () =>
    {
        var access = Require();
        if (!Guid.TryParseExact(user, "D", out _)) throw new Exception(L.T("Unbekanntes Profil"));
        await Send(HttpMethod.Delete, access.Url, $"/v1/users/{user}", access.Token, null);
        return new JsonObject();
    });

    /// <summary>Diesen PC trennen. Die eigenen Tickets und Notizen bleiben lokal, das Profil bleibt auf dem Server.</summary>
    public static Task<JsonObject> Leave() => Locked(async () =>
    {
        if (Load() is { } access)
        {
            try
            {
                await Send(HttpMethod.Delete, access.Url, "/v1/device", access.Token, null);
            }
            catch (Exception err)
            {
                // Server weg oder Zugang schon entfernt: trotzdem trennen.
                Log.Line($"team-sync: Abmelden beim Server fehlgeschlagen: {err.Message}");
            }
        }
        Forget();
        return Describe(null);
    });

    /* ----------------------------------------------------------- abgleich */

    /// <summary>
    /// Beim Start der Oberfläche: Verbindung und der Stand, den sie zuletzt übernommen hat. Was sie
    /// bekommen, aber nicht mehr bestätigt hat, verfällt – es kommt beim nächsten Abgleich noch einmal.
    /// </summary>
    public static Task<JsonObject> Open() => Locked(() =>
    {
        var result = Describe(Load());
        _next = null;
        if (_access is not null) result["records"] = ForUi(ReadCache().Entries);
        return Task.FromResult(result);
    });

    /// <summary>
    /// Eigene Änderungen [{ name, value }] (value null = gelöscht) senden und holen, was neu ist. Der Aufruf
    /// bestätigt zugleich, dass die Oberfläche die vorige Antwort übernommen hat. Gesendet wird mit der
    /// Revision, die sie kennt: War ein anderer PC schneller, kommt dessen Stand zurück und sie führt zusammen.
    /// </summary>
    public static Task<JsonObject> Exchange(JsonArray changes) => Locked(async () =>
    {
        var access = Require();
        Commit();
        var cache = ReadCache();
        var entries = (JsonObject)cache.Entries.DeepClone();
        var since = cache.Since;
        var mine = entries[access.User] as JsonObject;
        var queue = new Queue<JsonObject>(changes.OfType<JsonObject>().Select(change =>
        {
            var name = change.Str("name");
            var id = RecordId(access.Key, name);
            return new JsonObject
            {
                ["id"] = id,
                ["base"] = mine?[id]?["rev"]?.GetValue<long>() ?? 0,
                ["data"] = change["value"] is { } value ? Encrypt(access, id, new JsonObject { ["n"] = name, ["v"] = value.DeepClone() }) : null
            };
        }));

        var fresh = new JsonObject();
        var reset = false;
        var unreadable = 0;
        JsonArray users;
        JsonNode? company;
        long? notesRev;
        bool more;
        do
        {
            var batch = new JsonArray();
            while (batch.Count < ChangesPerRequest && queue.TryDequeue(out var change)) batch.Add((JsonNode)change);
            var answer = await Send(HttpMethod.Post, access.Url, "/v1/sync", access.Token, new JsonObject { ["since"] = since, ["changes"] = batch });
            if (answer.Bool(false, "reset"))
            {
                // Server aus einer Sicherung zurückgeholt: Sein Stand zählt, alles neu übernehmen.
                reset = true;
                entries.Clear();
                fresh.Clear();
            }
            foreach (var record in (answer["records"] as JsonArray ?? []).OfType<JsonObject>())
            {
                var (user, id) = (record.Str("user"), record.Str("id"));
                var known = entries[user]?[id] as JsonObject;
                JsonObject? entry;
                if (record.Str("data") is { Length: > 0 } data)
                {
                    var content = Decrypt(access, user, id, data);
                    if (content is null) unreadable++;
                    entry = new JsonObject { ["name"] = content?.Str("n") ?? "", ["value"] = content?["v"]?.DeepClone() };
                }
                else
                {
                    entry = new JsonObject { ["name"] = known?.Str("name") ?? "", ["value"] = null };
                }
                entry["rev"] = record["rev"]?.DeepClone();
                Put(entries, user, id, entry);
                if (entry.Str("name").Length > 0) Put(fresh, user, id, (JsonObject)entry.DeepClone());
            }
            since = answer["rev"]!.GetValue<long>();
            users = answer["users"] as JsonArray ?? [];
            company = answer["company"]; // Stand des Firmenprofils, fehlt bei Servern vor 1.1
            notesRev = answer["notes"]?.GetValue<long>(); // Stand der eigenen KI-Notizen, fehlt dort ebenso
            more = answer.Bool(false, "more");
        } while (more || queue.Count > 0);

        // Entfernte Mitglieder: auch die lokale Kopie ihrer Einträge geht.
        var present = users.Select(u => u.Str("id")).ToHashSet();
        foreach (var gone in entries.Select(e => e.Key).Where(user => !present.Contains(user)).ToList()) entries.Remove(gone);
        if (users.FirstOrDefault(u => u.Str("id") == access.User).Str("role") is { Length: > 0 } role && role != access.Role) SaveAccess(access with { Role = role });
        if (unreadable > 0) Log.Line($"team-sync: {unreadable} Einträge nicht lesbar (anderer Team-Schlüssel?)");

        _next = new Cache(since, entries);
        var notes = await Task.Run(() => NoteSync.Run(_access!, notesRev)); // liest Dateien, darum nicht auf dem UI-Thread
        return new JsonObject { ["notes"] = notes, ["reset"] = reset, ["users"] = users.DeepClone(), ["records"] = ForUi(fresh), ["role"] = _access!.Role, ["company"] = company?.DeepClone() };
    });

    private static void Put(JsonObject entries, string user, string id, JsonObject entry)
    {
        if (entries[user] is not JsonObject own) entries[user] = own = new JsonObject();
        own[id] = entry;
    }

    private static Cache ReadCache()
    {
        if (_cache is not null) return _cache;
        var saved = Store.ReadObject(CacheFile);
        return _cache = saved["entries"] is JsonObject entries && saved["since"] is JsonValue since && since.TryGetValue(out long rev)
            ? new Cache(rev, (JsonObject)entries.DeepClone())
            : new Cache(0, new JsonObject());
    }

    private static void Commit()
    {
        if (_next is null) return;
        if (_next.Since != ReadCache().Since || _next.Entries.Count != ReadCache().Entries.Count)
        {
            Store.Write(CacheFile, new JsonObject { ["since"] = _next.Since, ["entries"] = _next.Entries.DeepClone() });
        }
        _cache = _next;
        _next = null;
    }

    /// <summary>Für die Oberfläche: [{ user, name, value }].</summary>
    private static JsonArray ForUi(JsonObject entries) => new(entries
        .SelectMany(user => ((JsonObject)user.Value!).Select(e => e.Value!).Where(e => e.Str("name").Length > 0)
            .Select(e => (JsonNode)new JsonObject { ["user"] = user.Key, ["name"] = e.Str("name"), ["value"] = e["value"]?.DeepClone() }))
        .ToArray());

    /* ----------------------------------------------------- verschlüsselung */

    internal static byte[] Derive(byte[] key, string purpose) => HKDF.DeriveKey(HashAlgorithmName.SHA256, key, 32, info: Encoding.UTF8.GetBytes(purpose));

    /// <summary>Aus dem Namen wird eine ID, aus der niemand ohne Schlüssel z. B. eine Ticketnummer ablesen kann.</summary>
    internal static string RecordId(byte[] key, string name) =>
        Convert.ToHexStringLower(HMACSHA256.HashData(Derive(key, "hub-sync/id"), Encoding.UTF8.GetBytes(name)))[..32];

    private static string Encrypt(Access access, string id, JsonObject content) =>
        Encrypt(access.Key, $"{access.User}/{id}", Encoding.UTF8.GetBytes(content.ToJsonString()));

    private static JsonObject? Decrypt(Access access, string user, string id, string data)
    {
        try
        {
            return JsonNode.Parse(Decrypt(access.Key, $"{user}/{id}", data)) as JsonObject;
        }
        catch (Exception err) when (err is CryptographicException or FormatException or ArgumentException or System.Text.Json.JsonException)
        {
            return null;
        }
    }

    /// <summary>Base64 von Nonce (12) + Prüfsumme (16) + Inhalt. context bindet den Inhalt an Benutzer und Eintrag.</summary>
    internal static string Encrypt(byte[] key, string context, byte[] plain)
    {
        var box = new byte[28 + plain.Length];
        RandomNumberGenerator.Fill(box.AsSpan(0, 12));
        using var aes = new AesGcm(Derive(key, "hub-sync/data"), 16);
        aes.Encrypt(box.AsSpan(0, 12), plain, box.AsSpan(28), box.AsSpan(12, 16), Encoding.UTF8.GetBytes(context));
        return Convert.ToBase64String(box);
    }

    internal static byte[] Decrypt(byte[] key, string context, string data)
    {
        var box = Convert.FromBase64String(data);
        if (box.Length < 28) throw new FormatException();
        var plain = new byte[box.Length - 28];
        using var aes = new AesGcm(Derive(key, "hub-sync/data"), 16);
        aes.Decrypt(box.AsSpan(0, 12), box.AsSpan(28), box.AsSpan(12, 16), plain, Encoding.UTF8.GetBytes(context));
        return plain;
    }

    /* --------------------------------------------------------------- http */

    internal static async Task<JsonObject> Send(HttpMethod method, string url, string path, string? token, JsonObject? body)
    {
        using var request = new HttpRequestMessage(method, url + path);
        if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null) request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        HttpResponseMessage response;
        try
        {
            response = await Http.SendAsync(request);
        }
        catch (Exception err) when (err is HttpRequestException or TaskCanceledException)
        {
            throw new Exception(L.T("Sync-Server nicht erreichbar"), err);
        }
        using (response)
        {
            JsonObject? answer = null;
            try { answer = JsonNode.Parse(await response.Content.ReadAsStringAsync()) as JsonObject; }
            catch (System.Text.Json.JsonException) { /* keine Antwort eines Sync-Servers, siehe unten */ }
            if (response.IsSuccessStatusCode && answer is not null) return answer;
            throw new ServerException(response.StatusCode, answer.Str("error") switch
            {
                "invalid_code" => L.T("Der Code ist abgelaufen oder wurde schon benutzt."),
                "unauthorized" => L.T("Dieser PC wurde vom Sync-Server entfernt."),
                "admin_only" => L.T("Das dürfen nur Admins des Teams."),
                "company_changed" => L.T("Jemand anderes hat das Firmenprofil inzwischen geändert – bitte noch einmal versuchen."),
                "company_too_large" => L.T("Das Firmenprofil ist zu gross – bitte ein kleineres Logo nehmen."),
                "not_found" when path.StartsWith("/v1/company", StringComparison.Ordinal) || path.StartsWith("/v1/notes", StringComparison.Ordinal) => L.T("Der Sync-Server ist zu alt – bitte zuerst aktualisieren."),
                "storage_full" or "team_full" or "too_many_invites" => L.T("Der Sync-Server ist voll."),
                "" => L.F("Unter dieser Adresse antwortet kein Sync-Server (HTTP {0}).", (int)response.StatusCode),
                var code => L.F("Der Sync-Server meldet einen Fehler: {0}", code)
            });
        }
    }

    /// <summary>Nur HTTPS, damit niemand unterwegs den Zugang mitliest; ohne geht es nur zum eigenen PC (Entwicklung).</summary>
    internal static string NormalizeUrl(string url)
    {
        var text = url.Trim().TrimEnd('/');
        if (!text.Contains("://")) text = "https://" + text;
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri) || uri.UserInfo.Length > 0 || uri.Query.Length > 0 ||
            !(uri.Scheme == Uri.UriSchemeHttps || (uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback)))
        {
            throw new Exception(L.T("Keine gültige Adresse – sie beginnt mit https://"));
        }
        return uri.GetLeftPart(UriPartial.Path).TrimEnd('/');
    }

    private static Access Require() => Load() ?? throw new Exception(L.T("Nicht mit einem Sync-Server verbunden"));

    private static async Task<JsonObject> Locked(Func<Task<JsonObject>> run)
    {
        await Gate.WaitAsync();
        try { return await run(); }
        finally { Gate.Release(); }
    }
}
