using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Dayboard.Core;

/// <summary>
/// Das private Profil einer Person auf dem Sync-Server, gleich auf allen ihren PCs:
/// - die Wissensdatenbank (<see cref="TicketVault"/>): der Ordner „AI“ und die freigegebenen Ordner,
/// - die gelösten Tickets mit den eigenen Antworten (<see cref="TicketMemory"/>),
/// - die eigenen Einstellungen (<see cref="GetSettings"/>; zusammengeführt werden sie in ui/js/my-profile.js).
/// Die Notizen laufen nach jedem Abgleich von <see cref="TeamSync"/> mit.
///
/// Lesen kann das nur diese Person, nicht das Team und kein Admin: Verschlüsselt wird mit einem eigenen Schlüssel,
/// der nur über „Weiteren PC verbinden“ auf einen anderen PC kommt. Vorher wird komprimiert. Der Server gibt die
/// Einträge ausserdem nur an die PCs ihres Besitzers heraus (POST /v1/notes).
///
/// Der Stand (note-sync.json) hält je Eintrag Revision und Prüfsumme des zuletzt gemeinsamen Texts. So zeigt sich, wer
/// etwas geändert hat; haben es beide, bleiben die Zeilen von beiden. Die Dateien auf dem PC bleiben immer liegen:
/// Was ein anderer PC gelöscht hat, wandert in den Papierkorb „.trash“ des Vaults.
/// </summary>
internal static class NoteSync
{
    public const string StateFile = @"dayboard\note-sync.json";
    /// <summary>Einstellungen, die dieser PC zuletzt aus dem Profil übernommen oder dorthin gesendet hat.</summary>
    public const string SettingsFile = "my-profile.json";
    private const string KeyRecord = "notes-key";
    private const string SettingsRecord = "settings";
    private const string SolvedPrefix = "solved:"; // kein gültiger Dateiname, trifft also nie eine Notiz
    private const int ChangesPerRequest = 100;
    private const int CharsPerRequest = 1_200_000; // der Server nimmt 2 MiB je Anfrage
    private const int MaxRecordChars = 256 * 1024; // wie LIMITS.note in server.js
    private static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(1);

    /// <summary>Was zuletzt auf beiden Seiten gleich war. Hash leer: noch nicht auf dem Server oder dort überholt.</summary>
    private sealed record Known(string Path, long Rev, string Hash)
    {
        public bool IsSolved => Path.StartsWith(SolvedPrefix, StringComparison.Ordinal);
    }

    /// <summary>Was auf diesem PC liegt.</summary>
    private sealed record Local(string Path, string Hash, Func<string> Read);

    /// <summary>Eine Änderung für den Server und der gemeinsame Stand danach (null: hier nicht mehr abgeglichen).</summary>
    private sealed record Change(string Id, Known? Next, string Path, JsonObject Data);

    private sealed class State
    {
        public string User = "";
        public string Folder = "";
        public string Scope = "";
        public long Since;
        /// <summary>ID auf dem Server → Eintrag.</summary>
        public Dictionary<string, Known> Notes = [];
    }

    private static State? _state;
    private static long _serverRev;
    private static string _checkedKeyOf = ""; // Benutzer, dessen Schlüssel seit dem Start geprüft ist
    private static bool _keyMissing;
    private static DateTime _retryAt = DateTime.MinValue;
    private static string _error = "";
    private static bool _written; // beim letzten Abgleich kam etwas vom Server
    private static int _bigFiles;
    private static readonly Dictionary<string, string> TooLarge = []; // ID → Prüfsumme des zu grossen Texts
    private static readonly Dictionary<string, (long Length, DateTime Written, string Hash)> Hashes = new(StringComparer.OrdinalIgnoreCase);

    public static void Forget()
    {
        foreach (var name in new[] { StateFile, SettingsFile })
            foreach (var file in new[] { Store.PathOf(name), Store.PathOf(name) + ".bak" }) File.Delete(file);
        _state = null;
        _serverRev = 0;
        _checkedKeyOf = "";
        _keyMissing = false;
        _error = "";
        _retryAt = DateTime.MinValue;
        TooLarge.Clear();
    }

    /// <summary>
    /// Ein Abgleich. serverRev: höchste Revision des privaten Profils laut Server, null bei Servern, die es nicht kennen.
    /// Liefert { state: ok | ask | off | key | old | error, count, solved, skipped, error, rev }; ask: Die Übernahme ist
    /// noch nicht bestätigt (ui/js/setup-wizard.js). Wirft nie: Scheitert das hier, läuft der Abgleich der Tickets weiter.
    /// </summary>
    public static async Task<JsonObject> Run(TeamSync.Access access, long? serverRev)
    {
        if (serverRev is null) return Result("old", null);
        _serverRev = serverRev.Value;
        try
        {
            if (DateTime.UtcNow < _retryAt) return Result("error", serverRev);
            if (_checkedKeyOf != access.User) access = await CheckKey(access);
            if (_keyMissing) return Result("key", serverRev);
            if (TicketVault.SyncAllowed is not true) return Result(TicketVault.Enabled && TicketVault.SyncAllowed is null ? "ask" : "off", serverRev);
            _written = false;
            await Exchange(access);
            if (_written) Knowledge.CheckVaultInBackground();
            _error = "";
            return Result("ok", serverRev);
        }
        catch (Exception err)
        {
            if (_error != err.Message) Log.Line($"profil abgleichen FEHLER: {err.Message}");
            _error = err.Message;
            _retryAt = DateTime.UtcNow + RetryAfter;
            return Result("error", serverRev);
        }
    }

    private static JsonObject Result(string state, long? rev) => new()
    {
        ["state"] = state,
        ["count"] = _state?.Notes.Values.Count(n => n.Hash.Length > 0 && !n.IsSolved) ?? 0,
        ["solved"] = _state?.Notes.Values.Count(n => n.Hash.Length > 0 && n.IsSolved) ?? 0,
        ["skipped"] = _bigFiles + TooLarge.Count,
        ["error"] = state == "error" ? _error : null,
        ["rev"] = rev
    };

    /* ----------------------------------------------------------- schlüssel */

    /// <summary>
    /// Alle PCs einer Person brauchen denselben Schlüssel. Auf dem Server liegt darum ein Fingerabdruck davon
    /// (mit dem Team-Schlüssel verschlüsselt): Wer zuerst kommt, legt ihn an. Passt er nicht zum eigenen Schlüssel,
    /// muss dieser PC ihn von einem anderen bekommen, indem man ihn dort neu verbindet.
    /// </summary>
    private static async Task<TeamSync.Access> CheckKey(TeamSync.Access access)
    {
        var created = access.Own is null;
        if (created) access = TeamSync.SaveAccess(access with { Own = RandomNumberGenerator.GetBytes(32) });
        var fingerprint = Convert.ToHexStringLower(TeamSync.Derive(access.Own!, "hub-sync/fingerprint"))[..32];
        var id = TeamSync.RecordId(access.Key, KeyRecord);
        var context = $"{access.User}/{id}";
        var answer = await Send(access, _serverRev, [Row(id, 0, TeamSync.Encrypt(access.Key, context, Encoding.ASCII.GetBytes(fingerprint)))]);
        var known = Conflicts(answer).Contains(id)
            ? Encoding.ASCII.GetString(TeamSync.Decrypt(access.Key, context, Records(answer).First(r => r.Str("id") == id).Str("data")))
            : fingerprint;
        _keyMissing = known != fingerprint;
        if (_keyMissing && created) access = TeamSync.SaveAccess(access with { Own = null });
        if (_keyMissing) Log.Line("profil: Schlüssel liegt auf einem anderen PC – diesen PC von dort aus neu verbinden");
        _checkedKeyOf = access.User;
        return access;
    }

    /* ------------------------------------------------------- einstellungen */

    private static async Task<TeamSync.Access> WithKey(TeamSync.Access access)
    {
        if (_checkedKeyOf != access.User) access = await CheckKey(access);
        return _keyMissing ? throw new Exception(L.T("Dieser PC hat den Schlüssel für dein Profil noch nicht.")) : access;
    }

    /// <summary>Meine Einstellungen aus dem Profil: { rev, settings }, rev 0 und settings null, wenn es noch keine gibt.</summary>
    public static async Task<JsonObject> GetSettings(TeamSync.Access access)
    {
        access = await WithKey(access);
        var id = NoteId(access, SettingsRecord);
        var answer = await TeamSync.Send(HttpMethod.Post, access.Url, "/v1/notes/get", access.Token, new JsonObject { ["ids"] = new JsonArray(id) });
        var record = Records(answer).FirstOrDefault(r => r.Str("id") == id);
        var text = record.Str("data") is { Length: > 0 } data ? Open(access, id, data)?.Text : null;
        return new JsonObject { ["rev"] = record?["rev"]?.DeepClone() ?? 0, ["settings"] = text is null ? null : JsonNode.Parse(text) };
    }

    /// <summary>Meine Einstellungen ins Profil legen, wenn dort noch der Stand baseRev gilt. { saved, rev }.</summary>
    public static async Task<JsonObject> PutSettings(TeamSync.Access access, long baseRev, JsonObject settings)
    {
        access = await WithKey(access);
        var id = NoteId(access, SettingsRecord);
        var data = Seal(access, id, SettingsRecord, settings.ToJsonString());
        if (data.Length > MaxRecordChars) throw new Exception(L.T("Deine Einstellungen sind zu gross für den Sync-Server."));
        var answer = await Send(access, _serverRev, [Row(id, baseRev, data)]);
        if (Conflicts(answer).Contains(id)) return new JsonObject { ["saved"] = false };
        var rev = Records(answer).FirstOrDefault(r => r.Str("id") == id)?["rev"] ?? (await GetSettings(access))["rev"];
        return new JsonObject { ["saved"] = true, ["rev"] = rev!.DeepClone() };
    }

    /* ------------------------------------------------------------ abgleich */

    private static async Task Exchange(TeamSync.Access access)
    {
        var state = Load(access.User);
        var local = LocalNotes(access);
        var mayRead = TicketVault.Reader();

        // Andere Ordner freigegeben: noch einmal alles ansehen, es kann etwas dabei sein, das bisher nicht dazugehörte.
        if (state.Scope != TicketVault.Scope) (state.Scope, state.Since) = (TicketVault.Scope, 0);

        // Fast alle Notizen weg, oder alle und das Gedächtnis frisch angelegt: Der Ordner ging verloren oder wurde
        // geleert. Zurückholen statt überall löschen.
        var sent = state.Notes.Where(n => n.Value.Hash.Length > 0 && !n.Value.IsSolved && mayRead(n.Value.Path)).Select(n => n.Key).ToList();
        var gone = sent.Count(id => !local.ContainsKey(id));
        var memory = NoteId(access, TicketVault.MemoryNote);
        var freshMemory = local.TryGetValue(memory, out var mem) && mem.Hash == EmptyMemory && state.Notes.TryGetValue(memory, out var before) && before.Hash.Length > 0 && before.Hash != EmptyMemory;
        if (gone > 0 && (gone == sent.Count || (gone > 3 && gone * 2 > sent.Count)) || freshMemory && gone == sent.Count - 1)
        {
            Log.Line($"profil: {gone} von {sent.Count} Notizen fehlen, der Stand kommt vom Server zurück");
            foreach (var id in sent) state.Notes.Remove(id);
            state.Since = 0;
        }
        // Gelöste Tickets werden nie gelöscht; fehlt hier die ganze Datei, kommen sie ebenso zurück.
        var solved = state.Notes.Where(n => n.Value.IsSolved).Select(n => n.Key).ToList();
        if (solved.Count > 0 && !solved.Any(local.ContainsKey))
        {
            foreach (var id in solved) state.Notes.Remove(id);
            state.Since = 0;
        }

        if (_serverRev > state.Since || state.Since == 0)
        {
            while (await Pull(access, state, [])) { }
            local = LocalNotes(access);
        }

        var changes = new List<Change>();
        foreach (var (id, note) in local)
        {
            state.Notes.TryGetValue(id, out var known);
            if (known?.Hash == note.Hash || TooLarge.GetValueOrDefault(id) == note.Hash) continue;
            var text = note.Read();
            var data = Seal(access, id, note.Path, text);
            if (data.Length > MaxRecordChars)
            {
                TooLarge[id] = note.Hash; // passt nicht auf den Server und bleibt auf diesem PC
                continue;
            }
            TooLarge.Remove(id);
            changes.Add(new Change(id, new Known(note.Path, known?.Rev ?? 0, Hash(text)), note.Path, Row(id, known?.Rev ?? 0, data)));
        }
        foreach (var (id, known) in state.Notes.ToList())
        {
            if (known.IsSolved) continue;
            if (!mayRead(known.Path))
            {
                // Nicht mehr freigegeben: den Inhalt auf dem Server durch einen leeren Eintrag ersetzen. Dateien bleiben überall liegen.
                if (known.Hash.Length == 0) state.Notes.Remove(id);
                else changes.Add(new Change(id, null, known.Path, Row(id, known.Rev, Seal(access, id, known.Path, null))));
            }
            else if (known.Hash.Length > 0 && !local.ContainsKey(id)) changes.Add(new Change(id, known with { Hash = "" }, known.Path, Row(id, known.Rev, null)));
        }

        while (changes.Count > 0)
        {
            var size = 0;
            var batch = changes.Take(ChangesPerRequest).TakeWhile((c, i) => (size += c.Data.Str("data").Length) < CharsPerRequest || i == 0).ToList();
            changes.RemoveRange(0, batch.Count);
            if (await Pull(access, state, batch)) while (await Pull(access, state, [])) { }
        }
    }

    private static JsonObject Row(string id, long baseRev, string? data) => new() { ["id"] = id, ["base"] = baseRev, ["data"] = data };

    /// <summary>Eine Anfrage: Änderungen senden, Neues übernehmen. true, wenn der Server noch mehr hat.</summary>
    private static async Task<bool> Pull(TeamSync.Access access, State state, List<Change> batch)
    {
        var answer = await Send(access, state.Since, batch.Select(c => c.Data));
        if (answer.Bool(false, "reset"))
        {
            // Server aus einer Sicherung zurückgeholt: Sein Stand zählt, dazu kommt, was hier mehr steht.
            state.Notes.Clear();
        }
        else
        {
            // Angenommenes gilt ab jetzt als gemeinsamer Stand. Kommt es gleich als Eintrag zurück, zählt nur noch die Revision.
            var conflicts = Conflicts(answer);
            foreach (var change in batch)
            {
                if (conflicts.Contains(change.Id)) state.Notes.TryAdd(change.Id, new Known(change.Path, 0, ""));
                else if (change.Next is { } next) state.Notes[change.Id] = next;
                else state.Notes.Remove(change.Id);
            }
        }
        string[] other = [TeamSync.RecordId(access.Key, KeyRecord), NoteId(access, SettingsRecord)];
        var mayRead = TicketVault.Reader();
        foreach (var record in Records(answer)) if (!other.Contains(record.Str("id"))) Take(access, state, record, mayRead);
        state.Since = answer["rev"]!.GetValue<long>();
        Save(state);
        return answer.Bool(false, "more");
    }

    private static void Take(TeamSync.Access access, State state, JsonObject record, Func<string, bool> mayRead)
    {
        var (id, rev) = (record.Str("id"), record["rev"]!.GetValue<long>());
        state.Notes.TryGetValue(id, out var known);
        if (known is not null && rev <= known.Rev) return;

        if (record.Str("data") is not { Length: > 0 } data)
        {
            if (known is null) return;
            var keep = false;
            if (mayRead(known.Path))
            {
                TicketVault.UpdateNote(known.Path, mine =>
                {
                    keep = mine is not null && Hash(mine) != known.Hash; // hier inzwischen geändert: bleibt und geht wieder hinauf
                    return keep ? mine : null;
                });
            }
            if (keep) state.Notes[id] = new Known(known.Path, rev, "");
            else state.Notes.Remove(id);
            return;
        }

        if (Open(access, id, data) is not { } note)
        {
            Log.Line("profil: ein Eintrag ist nicht lesbar und bleibt auf dem Server");
            return;
        }
        if (note.Path.StartsWith(SolvedPrefix, StringComparison.Ordinal))
        {
            TicketMemory.Put(note.Text ?? "");
            state.Notes[id] = new Known(note.Path, rev, Hash(note.Text ?? ""));
            return;
        }
        if (!mayRead(note.Path))
        {
            if (known is not null) state.Notes[id] = known with { Rev = rev }; // hier nicht (mehr) freigegeben
            return;
        }
        if (note.Text is null)
        {
            // Ein anderer PC gibt die Notiz nicht mehr frei. Hier ist sie es noch: Liegt sie da, geht sie wieder hinauf.
            var here = false;
            TicketVault.UpdateNote(note.Path, mine => { here = mine is not null; return mine; });
            if (here) state.Notes[id] = new Known(note.Path, rev, "");
            else state.Notes.Remove(id);
            return;
        }
        var theirs = Hash(note.Text);
        if (known?.Hash != theirs)
        {
            _written = true;
            TicketVault.UpdateNote(note.Path, mine =>
                mine is null || Hash(mine) == known?.Hash || mine == TicketVault.EmptyMemory ? note.Text : Merge(note.Path, mine, note.Text));
        }
        state.Notes[id] = new Known(note.Path, rev, theirs);
    }

    /* -------------------------------------------------------- zusammenführen */

    private static string Merge(string path, string mine, string theirs)
    {
        if (mine == theirs) return theirs;
        return path.StartsWith(TicketVault.TicketsFolder + "/", StringComparison.OrdinalIgnoreCase) ? TicketArchive.Merge(mine, theirs) : Union(mine, theirs);
    }

    /// <summary>Ihr Text, ergänzt um meine Zeilen, die darin fehlen, jede hinter der Zeile, nach der sie bei mir steht.</summary>
    internal static string Union(string mine, string theirs)
    {
        var result = theirs.Split('\n').ToList();
        var at = 0;
        var gap = false;
        foreach (var line in mine.Split('\n'))
        {
            if (line.Trim().Length == 0)
            {
                gap = true;
                continue;
            }
            var found = result.IndexOf(line, at);
            if (found >= 0) at = found + 1;
            else if (!result.Contains(line))
            {
                if (gap && at > 0 && result[at - 1].Trim().Length > 0) result.Insert(at++, "");
                result.Insert(at++, line);
            }
            gap = false;
        }
        return string.Join('\n', result);
    }

    /* --------------------------------------------------------------- lokal */

    private static readonly string EmptyMemory = Hash(TicketVault.EmptyMemory);

    private static string Hash(string text) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    private static string ReadText(FileInfo file) => TicketVault.Normalize(File.ReadAllText(file.FullName));

    /// <summary>ID → was hier liegt. Gelesen wird nur, was sich seit dem letzten Mal geändert hat.</summary>
    private static Dictionary<string, Local> LocalNotes(TeamSync.Access access)
    {
        var notes = new Dictionary<string, Local>();
        _bigFiles = 0;
        foreach (var (path, file, tooBig) in TicketVault.SharedNotes())
        {
            if (tooBig)
            {
                _bigFiles++;
                continue;
            }
            if (!Hashes.TryGetValue(file.FullName, out var seen) || seen.Length != file.Length || seen.Written != file.LastWriteTimeUtc)
                Hashes[file.FullName] = seen = (file.Length, file.LastWriteTimeUtc, Hash(ReadText(file)));
            notes[NoteId(access, path)] = new Local(path, seen.Hash, () => ReadText(file));
        }
        foreach (var (key, text) in TicketMemory.Solved()) notes[NoteId(access, SolvedPrefix + key)] = new Local(SolvedPrefix + key, Hash(text), () => text);
        return notes;
    }

    private static State Load(string user)
    {
        var folder = Path.GetFullPath(TicketVault.Folder);
        if (_state is null)
        {
            var saved = Store.ReadObject(StateFile);
            _state = new State { User = saved.Str("user"), Folder = saved.Str("folder"), Scope = saved.Str("scope"), Since = saved["since"]?.GetValue<long>() ?? 0 };
            foreach (var (id, note) in saved["notes"] as JsonObject ?? [])
                _state.Notes[id] = new Known(note.Str("path"), note?["rev"]?.GetValue<long>() ?? 0, note.Str("hash"));
        }
        // Anderes Profil oder anderer Ordner: von vorn, sonst sähe alles wie gelöscht aus.
        if (_state.User != user || !_state.Folder.Equals(folder, StringComparison.OrdinalIgnoreCase)) _state = new State { User = user, Folder = folder };
        return _state;
    }

    private static void Save(State state) => Store.Write(StateFile, new JsonObject
    {
        ["user"] = state.User,
        ["folder"] = state.Folder,
        ["scope"] = state.Scope,
        ["since"] = state.Since,
        ["notes"] = new JsonObject(state.Notes.Select(n => KeyValuePair.Create<string, JsonNode?>(n.Key,
            new JsonObject { ["path"] = n.Value.Path, ["rev"] = n.Value.Rev, ["hash"] = n.Value.Hash })))
    });

    /* -------------------------------------------------------------- server */

    private static string NoteId(TeamSync.Access access, string path) => TeamSync.RecordId(access.Own!, path.ToLowerInvariant());

    /// <summary>Komprimiert und verschlüsselt. text null: Die Notiz ist hier nicht mehr freigegeben.</summary>
    private static string Seal(TeamSync.Access access, string id, string path, string? text)
    {
        using var packed = new MemoryStream();
        using (var brotli = new BrotliStream(packed, CompressionLevel.Optimal))
            brotli.Write(Encoding.UTF8.GetBytes(new JsonObject { ["n"] = path, ["v"] = text }.ToJsonString()));
        return TeamSync.Encrypt(access.Own!, $"{access.User}/{id}", packed.ToArray());
    }

    private static (string Path, string? Text)? Open(TeamSync.Access access, string id, string data)
    {
        try
        {
            using var brotli = new BrotliStream(new MemoryStream(TeamSync.Decrypt(access.Own!, $"{access.User}/{id}", data)), CompressionMode.Decompress);
            using var reader = new StreamReader(brotli, Encoding.UTF8);
            var content = JsonNode.Parse(reader.ReadToEnd());
            return (content.Str("n"), content?["v"] is null ? null : TicketVault.Normalize(content.Str("v")));
        }
        catch (Exception err) when (err is CryptographicException or FormatException or InvalidDataException or System.Text.Json.JsonException)
        {
            return null;
        }
    }

    private static Task<JsonObject> Send(TeamSync.Access access, long since, IEnumerable<JsonObject> changes) =>
        TeamSync.Send(HttpMethod.Post, access.Url, "/v1/notes", access.Token, new JsonObject
        {
            ["since"] = since,
            ["changes"] = new JsonArray(changes.Select(c => (JsonNode?)c).ToArray())
        });

    private static HashSet<string> Conflicts(JsonObject answer) => (answer["conflicts"] as JsonArray ?? []).Select(x => x.Str()).ToHashSet();

    private static IEnumerable<JsonObject> Records(JsonObject answer) => (answer["records"] as JsonArray ?? []).OfType<JsonObject>();
}
