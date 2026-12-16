using System.DirectoryServices;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Eintritte (Pipeline der Art „onboarding“): nachsehen, wie weit ein Konto vorbereitet ist –
/// im Active Directory (Konto, Rufnummer, Passwort) und auf dem Fileserver (Home-Freigabe „kürzel$“).
///
/// Hier wird NUR GELESEN – ein Fehler beim Schreiben könnte im AD alles lahmlegen. Es gibt absichtlich
/// keine Funktion, die im AD oder auf dem Server etwas ändert; die Sperre „AdNurLesen“ in
/// Dayboard.csproj bricht den Build ab, sobald irgendwo Code dafür auftaucht.
/// </summary>
internal static partial class Onboarding
{
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(20);

    /// <summary>Nur solche Kürzel kommen in eine Abfrage – der Text stammt aus dem Ticket.</summary>
    public static bool IsAccount(string account) => AccountPattern().IsMatch(account);

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$")]
    private static partial Regex AccountPattern();

    /// <summary>
    /// Stand der Konten: { accounts: { kürzel: { found, name, first, last, enabled, created, passwordSet,
    /// mustChange, phone, others, home } }, managers: { name: { first, last, sites } }, adError, homeError,
    /// server }. what sagt, was zu prüfen ist (aus den Parametern der Pipeline): { ad, homes, server, managers:
    /// [namen wie im Ticket], sites: [{ name, group }] } – server leer = der meines Home-Laufwerks, group die
    /// AD-Gruppe eines Standorts. AD und Fileserver sind unabhängig: Fällt eines aus, kommt das andere trotzdem.
    /// home ist null, wenn es nicht zu prüfen war.
    /// </summary>
    public static async Task<JsonObject> Check(IEnumerable<string> accounts, JsonObject what)
    {
        var (ad, home) = (what.Bool(false, "ad"), what.Bool(false, "homes"));
        var wanted = accounts.Select(a => a.Trim().ToLowerInvariant()).Where(IsAccount).Distinct().Take(200).ToList();
        var homes = what.Str("server").Trim().TrimStart('\\');
        if (home && homes.Length == 0) homes = OwnHomeServer();

        var names = (what["managers"] as JsonArray ?? []).Select(m => m.Str().Trim()).Where(m => m.Length is > 2 and < 80).Distinct().Take(100).ToList();
        var sites = (what["sites"] as JsonArray ?? []).Select(s => (Name: s.Str("name").Trim(), Group: s.Str("group").Trim())).Where(s => s.Name.Length > 0 && s.Group.Length > 0).ToList();
        var directory = Guard(() => ad ? ReadAccounts(wanted) : []);
        var bosses = Guard(() => ad ? ReadManagers(names, sites) : []);
        var shares = Guard(() => home ? ReadShares(homes, wanted) : []);
        var (users, adError) = await directory;
        var (found, homeError) = await shares;
        var (people, _) = await bosses; // scheitert es, steht der Grund schon in adError

        var result = new JsonObject();
        foreach (var account in wanted)
        {
            var entry = users?.GetValueOrDefault(account) ?? new JsonObject { ["found"] = users is null || !ad ? null : false };
            entry["home"] = found is not null && found.TryGetValue(account, out var exists) ? exists : null;
            result[account] = entry;
        }
        return new JsonObject
        {
            ["accounts"] = result,
            ["managers"] = people ?? new JsonObject(),
            ["adError"] = adError,
            ["homeError"] = homeError,
            ["server"] = homes
        };
    }

    /// <summary>Im Hintergrund mit Zeitlimit: Ohne VPN hängt sonst jede Abfrage minutenlang.</summary>
    private static async Task<(T? Value, string? Error)> Guard<T>(Func<T> read) where T : class
    {
        try
        {
            return (await Task.Run(read).WaitAsync(Patience), null);
        }
        catch (Exception err)
        {
            var reason = err is TimeoutException ? L.T("keine Antwort – VPN verbunden?") : err.Message.Trim();
            Log.Line($"eintritte: {reason}");
            return (null, reason);
        }
    }

    /* ---------------------------------------------------- active directory */

    private static string Text(ResultPropertyCollection p, string name) => p[name] is { Count: > 0 } v ? v[0]?.ToString() ?? "" : "";

    private static DirectorySearcher Searcher(string filter, params string[] properties)
    {
        // Ohne Pfad: die Domäne, in der dieser PC und dieser Benutzer angemeldet sind.
        var searcher = new DirectorySearcher(filter, properties) { PageSize = 500, ClientTimeout = Patience, ServerTimeLimit = Patience };
        return searcher;
    }

    private static Dictionary<string, JsonObject> ReadAccounts(IReadOnlyList<string> accounts)
    {
        var users = new Dictionary<string, JsonObject>(StringComparer.OrdinalIgnoreCase);
        if (accounts.Count == 0) return users;
        // Die Kürzel sind geprüft (IsAccount), enthalten also keine Zeichen mit Bedeutung im LDAP-Filter.
        var filter = $"(&(objectCategory=person)(objectClass=user)(|{string.Concat(accounts.Select(a => $"(sAMAccountName={a})"))}))";
        using var searcher = Searcher(filter, "sAMAccountName", "displayName", "givenName", "sn", "userAccountControl", "whenCreated", "pwdLastSet", "telephoneNumber", "otherTelephone");
        using var results = searcher.FindAll();
        foreach (SearchResult hit in results)
        {
            var p = hit.Properties;
            var created = p["whenCreated"] is { Count: > 0 } w && w[0] is DateTime at ? DateTime.SpecifyKind(at, DateTimeKind.Utc) : (DateTime?)null;
            var password = p["pwdLastSet"] is { Count: > 0 } l && l[0] is long ticks ? ticks : 0;
            var control = p["userAccountControl"] is { Count: > 0 } c && c[0] is int flags ? flags : 0;
            users[Text(p, "sAMAccountName")] = new JsonObject
            {
                ["found"] = true,
                ["name"] = Text(p, "displayName"),
                ["first"] = Text(p, "givenName"),
                ["last"] = Text(p, "sn"),
                ["enabled"] = (control & 0x2) == 0, // ACCOUNTDISABLE
                ["created"] = created?.ToString("o"),
                ["passwordSet"] = password > 0 ? DateTime.FromFileTimeUtc(password).ToString("o") : null,
                ["mustChange"] = password == 0,
                ["phone"] = Text(p, "telephoneNumber"),
                ["others"] = p["otherTelephone"].Cast<object>().Select(o => o.ToString() ?? "").ToJsonArray()
            };
        }
        return users;
    }

    /// <summary>Name einer Gruppe aus ihrer vollen Adresse: „CN=firma-Bern,OU=…“ → „firma-Bern“.</summary>
    [GeneratedRegex(@"^CN=((?:\\.|[^,\\])+)", RegexOptions.IgnoreCase)]
    private static partial Regex CommonName();

    private static string GroupName(string address) => CommonName().Match(address).Groups[1].Value.Replace("\\", "");

    private static string Escape(string text) => string.Concat(text.Select(c => c is '*' or '(' or ')' or '\\' or '/' or '\0' ? $"\\{(int)c:x2}" : c.ToString()));

    /// <summary>Vorgesetzte nach Namen: Im Ticket steht „Vorname Nachname“ oder „Nachname Vorname“, im AD das zweite.</summary>
    private static JsonObject ReadManagers(IReadOnlyList<string> names, List<(string Name, string Group)> sites)
    {
        var result = new JsonObject();
        if (names.Count == 0) return result;
        // Alle Drehungen der Wörter: „Jan van Berg“ → „van Berg Jan“, „Berg Jan van“.
        static IEnumerable<string> Turns(string name)
        {
            var words = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return Enumerable.Range(0, words.Length).Select(i => string.Join(' ', words[i..].Concat(words[..i])));
        }
        var filter = $"(&(objectCategory=person)(objectClass=user)(|{string.Concat(names.SelectMany(Turns).Distinct().Select(n => $"(displayName={Escape(n)})"))}))";
        using var searcher = Searcher(filter, "displayName", "givenName", "sn", "memberOf");
        using var hits = searcher.FindAll();
        var people = hits.Cast<SearchResult>().Select(h => h.Properties).ToList();
        foreach (var name in names)
        {
            var turns = Turns(name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var match = people.Where(p => turns.Contains(Text(p, "displayName"))).ToList();
            if (match.Count != 1) continue; // nicht gefunden oder nicht eindeutig: lieber keine Angabe
            var groups = match[0]["memberOf"].Cast<object>().Select(g => GroupName(g.ToString() ?? "")).ToHashSet(StringComparer.OrdinalIgnoreCase);
            result[name] = new JsonObject
            {
                ["first"] = Text(match[0], "givenName"),
                ["last"] = Text(match[0], "sn"),
                ["sites"] = sites.Where(s => groups.Contains(s.Group)).Select(s => s.Name).Distinct().ToJsonArray()
            };
        }
        return result;
    }

    private static string Digits(string text) => new(text.Where(char.IsAsciiDigit).ToArray());

    /// <summary>Vergleich über die letzten neun Ziffern: „+41 44 …“, „0041…“ und „044…“ sind dieselbe Nummer. Zu kurze zählen nicht.</summary>
    private static string PhoneKey(string text) => Digits(text) is { Length: >= 8 } d ? d[^Math.Min(9, d.Length)..] : "";

    /// <summary>
    /// Welche dieser Nummern im AD schon jemandem gehören: { taken: { nummer: name } }. Die Liste aller
    /// Nummern wird hier gefiltert statt im LDAP-Filter, weil dort verschiedene Schreibweisen stehen.
    /// </summary>
    public static async Task<JsonObject> PhoneNumbers(IEnumerable<string> numbers)
    {
        var asked = numbers.Where(n => PhoneKey(n).Length > 0).Distinct().Take(500).ToList();
        var (owners, error) = await Guard(ReadPhoneOwners);
        if (owners is null) throw new Exception(L.F("Active Directory nicht erreichbar: {0}", error));
        var taken = new JsonObject();
        foreach (var number in asked)
            if (owners.TryGetValue(PhoneKey(number), out var owner)) taken[number] = owner;
        return new JsonObject { ["taken"] = taken, ["checked"] = asked.Count };
    }

    private static Dictionary<string, string> ReadPhoneOwners()
    {
        string[] fields = ["telephoneNumber", "otherTelephone", "ipPhone", "otherIpPhone", "mobile", "msRTCSIP-Line"];
        var owners = new Dictionary<string, string>();
        using var searcher = Searcher($"(|{string.Concat(fields.Select(f => $"({f}=*)"))})", [.. fields, "displayName", "cn", "sAMAccountName"]);
        using var results = searcher.FindAll();
        foreach (SearchResult hit in results)
        {
            var p = hit.Properties;
            var name = Text(p, "displayName") is { Length: > 0 } display ? display : Text(p, "cn");
            var account = Text(p, "sAMAccountName");
            foreach (var field in fields)
                foreach (var value in p[field])
                    if (PhoneKey(value?.ToString() ?? "") is { Length: > 0 } key) owners.TryAdd(key, account.Length > 0 ? $"{name} ({account})" : name);
        }
        // Eine leere Antwort hiesse „alles frei“ – das kann nicht stimmen.
        if (owners.Count == 0) throw new Exception(L.T("das AD lieferte keine einzige Nummer"));
        return owners;
    }

    /* ---------------------------------------------------------- fileserver */

    private static Dictionary<string, bool> ReadShares(string server, IReadOnlyList<string> accounts)
    {
        if (server.Length == 0) throw new Exception(L.T("Fileserver unbekannt – unter Einstellungen → Pipeline eintragen"));
        var found = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        foreach (var account in accounts)
        {
            var code = NetShareGetInfo($@"\\{server}", $"{account}$", 1, out var buffer);
            if (buffer != IntPtr.Zero) _ = NetApiBufferFree(buffer);
            found[account] = code switch
            {
                0 => true,
                2310 => false, // NERR_NetNameNotFound
                _ => throw new Exception(L.F("{0} nicht erreichbar (Fehler {1})", server, code))
            };
        }
        return found;
    }

    /// <summary>
    /// Der Server mit den Home-Ordnern: dort, wo auch mein eigenes Laufwerk liegt („\\server\meinkürzel$“).
    /// So braucht es keine Einstellung. Leer, wenn kein solches Laufwerk verbunden ist.
    /// </summary>
    private static string OwnHomeServer()
    {
        var mine = $"{Environment.UserName}$";
        foreach (var drive in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Network))
        {
            var buffer = new char[1024];
            var length = buffer.Length;
            if (WNetGetConnection(drive.Name[..2], buffer, ref length) != 0) continue;
            var parts = new string(buffer).Split('\0')[0].TrimStart('\\').Split('\\');
            if (parts.Length >= 2 && string.Equals(parts[1], mine, StringComparison.OrdinalIgnoreCase)) return parts[0];
        }
        return "";
    }

    [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
    private static extern int NetShareGetInfo(string server, string share, int level, out IntPtr buffer);

    [DllImport("netapi32.dll")]
    private static extern int NetApiBufferFree(IntPtr buffer);

    [DllImport("mpr.dll", CharSet = CharSet.Unicode)]
    private static extern int WNetGetConnection(string localName, [Out] char[] remoteName, ref int length);
}
