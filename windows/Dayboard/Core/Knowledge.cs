using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dayboard.Core;

/// <summary>
/// Firmenwissen der Ticket-KI: eine lokale Kopie der Confluence-Seiten mit einem
/// Suchindex. Die ganze Dokumentation passt in kein Modell – je Frage bekommt die
/// KI nur die passenden Abschnitte (BM25, ohne Embedding-Modell).
///
/// Die Kopie liegt nur auf diesem PC: %LOCALAPPDATA%\HUB\ticket-ai\knowledge.json.gz
/// (nicht im Roaming-Profil), bei Tests im Datenordner. Abgeglichen wird über die
/// Versionsnummern: nur geänderte Seiten werden neu geladen, gelöschte verschwinden –
/// aber nur nach einer vollständigen Liste, nie nach einem halben Abruf.
/// </summary>
public static partial class Knowledge
{
    private static readonly TimeSpan AutoInterval = TimeSpan.FromHours(6);
    private const int SaveEvery = 200;

    private static string Folder { get; } = Store.IsOverridden
        ? Path.Combine(Store.Directory, "ticket-ai")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HUB", "ticket-ai");

    private static string DataFile => Path.Combine(Folder, "knowledge.json.gz");

    /// <summary>Stand hat sich geändert (Abgleich läuft, fertig, Fehler) – die Oberfläche holt sich <see cref="State"/>.</summary>
    public static event Action? Changed;

    private static readonly object Gate = new();
    private static CancellationTokenSource? _sync;
    private static string _phase = "";
    private static int _done, _total;
    private static string _error = "";
    private static DateTime _lastNotify = DateTime.MinValue;

    private static Dictionary<string, KnowledgePage>? _pages;
    private static string _lastSync = "";
    private static SearchIndex? _index;

    // Notizen aus dem eigenen Vault der Ticket-KI (TicketVault): gleicher Index, damit die Treffer vergleichbar sind.
    private static List<KnowledgePage> _vaultPages = [];
    private static string _vaultSignature = "";
    private static string _vaultError = "";

    // Laden der Kopie und Bauen des Index dauern Sekunden (beim Hochfahren deutlich länger) –
    // dafür eine eigene Sperre, damit Gate nur kurz gehalten wird und State() nie wartet.
    private static readonly object LoadGate = new();
    private static int _warming, _vaultChecking;

    /* ----------------------------------------------------------------- vault */

    /// <summary>Vault anlegen und neu lesen, wenn sich Dateien oder der Schalter geändert haben. Löscht dort nie etwas.</summary>
    private static void RefreshVault()
    {
        lock (LoadGate)
        {
            RefreshVaultLocked();
        }
    }

    private static void RefreshVaultLocked()
    {
        try
        {
            var enabled = TicketVault.Enabled;
            var signature = "";
            List<FileInfo> files = [];
            if (enabled)
            {
                TicketVault.EnsureCreated();
                (signature, files) = TicketVault.Scan();
            }
            lock (Gate)
            {
                _vaultError = "";
                if (signature == _vaultSignature) return;
            }
            var pages = TicketVault.Read(files);
            Dictionary<string, KnowledgePage>? seen;
            List<KnowledgePage> confluence;
            lock (Gate)
            {
                seen = _pages;
                confluence = (_pages ?? []).Values.ToList();
            }
            var index = SearchIndex.Build(confluence.Concat(pages));
            lock (Gate)
            {
                // Abgleich oder Vergessen kam dazwischen: nicht mit dem alten Stand überschreiben, beim nächsten Mal neu.
                if (!ReferenceEquals(seen, _pages)) return;
                _vaultPages = pages;
                _vaultSignature = signature;
                _index = index;
            }
            Log.Line($"vault: {pages.Count} Notizen gelesen");
        }
        catch (Exception err) when (err is IOException or UnauthorizedAccessException)
        {
            Log.Line($"vault: nicht lesbar: {err.Message}");
            lock (Gate) _vaultError = L.T("Die Wissensdatenbank ist nicht lesbar.");
        }
    }

    /* --------------------------------------------------------------- stand */

    private static (string Url, string Token, List<string> Spaces) Source()
    {
        var config = ConfigService.Load();
        var spaces = config.Str("confluence", "spaces")
            .Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return (config.Str("confluence", "baseUrl").Trim(), config.Str("confluence", "token").Trim(), spaces);
    }

    /// <summary>
    /// Stand für die Oberfläche. Läuft auch auf dem UI-Thread – darum hier nie laden oder
    /// den Index bauen: fehlt die Kopie noch oder hat sich der Vault geändert, geschieht das
    /// im Hintergrund, und <see cref="Changed"/> meldet den neuen Stand.
    /// </summary>
    public static JsonObject State()
    {
        var (url, token, _) = Source();
        bool loaded;
        lock (Gate) loaded = _pages is not null;
        if (!loaded) WarmInBackground();
        else CheckVaultInBackground();
        lock (Gate)
        {
            return new JsonObject
            {
                ["vaultEnabled"] = TicketVault.Enabled,
                ["vaultPath"] = TicketVault.Folder,
                ["vaultPages"] = _vaultPages.Count,
                ["vaultError"] = _vaultError.Length > 0 ? _vaultError : null,
                ["configured"] = url.Length > 0 && token.Length > 0,
                ["pages"] = _pages?.Count ?? 0,
                ["chunks"] = _index?.Count ?? 0,
                ["lastSync"] = _lastSync.Length > 0 ? _lastSync : null,
                ["running"] = _sync is not null,
                ["phase"] = _phase,
                ["done"] = _done,
                ["total"] = _total,
                ["error"] = _error.Length > 0 ? _error : null
            };
        }
    }

    /// <summary>Kopie laden und Index bauen, ohne dass jemand darauf wartet.</summary>
    public static void WarmInBackground()
    {
        if (Interlocked.Exchange(ref _warming, 1) == 1) return;
        _ = Task.Run(() =>
        {
            try
            {
                EnsureLoaded();
            }
            catch (Exception err)
            {
                Log.Line($"wissen: laden FEHLER: {err.Message}");
            }
            finally
            {
                Volatile.Write(ref _warming, 0);
            }
            Notify(true);
        });
    }

    /// <summary>Notizen neu lesen, wenn sich welche geändert haben, ohne dass jemand darauf wartet.</summary>
    internal static void CheckVaultInBackground()
    {
        if (Interlocked.Exchange(ref _vaultChecking, 1) == 1) return;
        _ = Task.Run(() =>
        {
            try
            {
                string before;
                lock (Gate) before = _vaultSignature;
                RefreshVault();
                bool changed;
                lock (Gate) changed = before != _vaultSignature;
                if (changed) Notify(true);
            }
            finally
            {
                Volatile.Write(ref _vaultChecking, 0);
            }
        });
    }

    private static void Notify(bool force = false)
    {
        // Beim Abgleich höchstens alle 300 ms an die Oberfläche.
        if (!force && DateTime.UtcNow - _lastNotify < TimeSpan.FromMilliseconds(300)) return;
        _lastNotify = DateTime.UtcNow;
        Changed?.Invoke();
    }

    /* ------------------------------------------------------------- abgleich */

    /// <summary>Abgleich im Hintergrund starten (läuft schon einer: nichts tun).</summary>
    public static void BeginSync()
    {
        var (url, token, spaces) = Source();
        if (url.Length == 0 || token.Length == 0) throw new Exception(L.T("Confluence ist noch nicht eingerichtet – Adresse und Token unter Verbindungen."));
        CancellationTokenSource cancel;
        lock (Gate)
        {
            if (_sync is not null) return;
            cancel = _sync = new CancellationTokenSource();
            _error = "";
            _phase = L.T("Seiten auflisten");
            _done = _total = 0;
        }
        Notify(true);
        _ = Task.Run(async () =>
        {
            try
            {
                await Sync(new ConfluenceClient(url, token), spaces, cancel.Token);
            }
            catch (OperationCanceledException) when (cancel.IsCancellationRequested)
            {
                Log.Line("wissen: Abgleich abgebrochen");
            }
            catch (Exception err)
            {
                Log.Line($"wissen: Abgleich FEHLER: {err.Message}");
                lock (Gate) _error = err.Message;
            }
            finally
            {
                lock (Gate)
                {
                    _sync = null;
                    _phase = "";
                }
                cancel.Dispose();
                Notify(true);
            }
        });
    }

    /// <summary>Automatisch, wenn eingerichtet und der letzte Abgleich zu lange her ist.</summary>
    public static void SyncIfDue()
    {
        try
        {
            EnsureLoaded();
            var (url, token, _) = Source();
            if (url.Length == 0 || token.Length == 0) return;
            string last;
            lock (Gate) last = _lastSync;
            if (DateTimeOffset.TryParse(last, out var at) && DateTimeOffset.Now - at < AutoInterval) return;
            BeginSync();
        }
        catch (Exception err)
        {
            Log.Line($"wissen: automatischer Abgleich FEHLER: {err.Message}");
        }
    }

    public static void Cancel()
    {
        lock (Gate)
        {
            try { _sync?.Cancel(); }
            catch (ObjectDisposedException) { /* gerade fertig */ }
        }
    }

    /// <summary>Lokale Kopie löschen. Auf einen laufenden Abgleich wird nicht gewartet – er bricht ab und schreibt nichts mehr.</summary>
    public static void Forget()
    {
        Cancel();
        lock (Gate)
        {
            _pages = [];
            _lastSync = "";
            // Nur die Confluence-Kopie: Der Vault gehört dir und bleibt samt seinen Treffern.
            _index = _vaultPages.Count > 0 ? SearchIndex.Build(_vaultPages) : null;
            _error = "";
            if (File.Exists(DataFile)) File.Delete(DataFile);
        }
        Log.Line("wissen: lokale Kopie gelöscht");
        Notify(true);
    }

    private static async Task Sync(ConfluenceClient client, List<string> spaces, CancellationToken ct)
    {
        EnsureLoaded();
        var list = await client.ListPages(spaces, count =>
        {
            lock (Gate) _done = count;
            Notify();
        }, ct);

        Dictionary<string, KnowledgePage> pages;
        lock (Gate) pages = new Dictionary<string, KnowledgePage>(_pages ?? []);

        // Liste vollständig: Was nicht mehr darin steht, ist gelöscht oder nicht mehr lesbar.
        var listed = list.Select(p => p.Id).ToHashSet();
        var removed = pages.Keys.Where(id => !listed.Contains(id)).ToList();
        foreach (var id in removed) pages.Remove(id);

        var changed = list.Where(p => !pages.TryGetValue(p.Id, out var known) || known.Version != p.Version).ToList();
        lock (Gate)
        {
            _phase = L.T("Seiten laden");
            _total = changed.Count;
            _done = 0;
        }
        Notify(true);

        using var gate = new SemaphoreSlim(4);
        var results = new object();
        var failed = 0;
        var loaded = 0;
        var tasks = changed.Select(async page =>
        {
            await gate.WaitAsync(ct);
            try
            {
                var text = await client.PageText(page.Id, ct);
                var entry = new KnowledgePage(page.Id, page.Version, page.Title, page.Space, client.LinkOf(page), text);
                lock (results)
                {
                    pages[page.Id] = entry;
                    loaded++;
                    // Zwischenstand sichern: ein grosses Wiki muss nach einem Abbruch nicht von vorn.
                    if (loaded % SaveEvery == 0) Save(pages, null, ct);
                }
            }
            catch (Exception err) when (err is not OperationCanceledException)
            {
                Interlocked.Increment(ref failed);
                Log.Line($"wissen: Seite {page.Id} nicht lesbar ({err.Message})");
            }
            finally
            {
                gate.Release();
                lock (Gate) _done++;
                Notify();
            }
        }).ToList();
        await Task.WhenAll(tasks);

        lock (Gate) _phase = L.T("Suchindex bauen");
        Notify(true);
        List<KnowledgePage> vault;
        lock (Gate) vault = _vaultPages;
        var index = SearchIndex.Build(pages.Values.Concat(vault));
        var now = DateTimeOffset.Now.ToString("o");
        ct.ThrowIfCancellationRequested();
        lock (Gate)
        {
            _pages = pages;
            _index = index;
            // Der Vault hat sich während des Abgleichs geändert: beim nächsten Mal neu aufbauen.
            if (!ReferenceEquals(vault, _vaultPages)) _vaultSignature = "?";
            _lastSync = now;
            if (failed > 0) _error = L.F("{0} Seiten konnten nicht gelesen werden.", failed);
            Save(pages, now, ct);
        }
        Log.Line($"wissen: {pages.Count} Seiten ({changed.Count - failed} neu oder geändert, {removed.Count} entfernt, {failed} Fehler)");
    }

    /* ---------------------------------------------------------------- datei */

    private static readonly object FileGate = new();

    private static void Save(Dictionary<string, KnowledgePage> pages, string? syncedAt, CancellationToken ct)
    {
        if (ct.IsCancellationRequested) return; // nach „Löschen“ nichts zurückschreiben
        lock (FileGate)
        {
            Directory.CreateDirectory(Folder);
            var temp = DataFile + ".tmp";
            using (var file = File.Create(temp))
            using (var gzip = new GZipStream(file, CompressionLevel.Fastest))
            using (var json = new Utf8JsonWriter(gzip))
            {
                json.WriteStartObject();
                // Zwischenstand ohne Zeit: der nächste Start gleicht sofort weiter ab.
                json.WriteString("lastSync", syncedAt ?? "");
                json.WriteStartArray("pages");
                foreach (var p in pages.Values)
                {
                    json.WriteStartObject();
                    json.WriteString("id", p.Id);
                    json.WriteNumber("version", p.Version);
                    json.WriteString("title", p.Title);
                    json.WriteString("space", p.Space);
                    json.WriteString("url", p.Url);
                    json.WriteString("text", p.Text);
                    json.WriteEndObject();
                }
                json.WriteEndArray();
                json.WriteEndObject();
            }
            File.Move(temp, DataFile, true);
        }
    }

    private static void EnsureLoaded()
    {
        lock (Gate)
        {
            if (_pages is not null) return;
        }
        lock (LoadGate)
        {
            lock (Gate)
            {
                if (_pages is not null) return;
            }
            var pages = new Dictionary<string, KnowledgePage>();
            var lastSync = "";
            var clock = System.Diagnostics.Stopwatch.StartNew();
            try
            {
                if (File.Exists(DataFile))
                {
                    using var file = File.OpenRead(DataFile);
                    using var gzip = new GZipStream(file, CompressionMode.Decompress);
                    using var doc = JsonDocument.Parse(gzip);
                    lastSync = doc.RootElement.TryGetProperty("lastSync", out var at) ? at.GetString() ?? "" : "";
                    foreach (var p in doc.RootElement.GetProperty("pages").EnumerateArray())
                    {
                        var page = new KnowledgePage(p.GetProperty("id").GetString() ?? "", p.GetProperty("version").GetInt32(),
                            p.GetProperty("title").GetString() ?? "", p.GetProperty("space").GetString() ?? "",
                            p.GetProperty("url").GetString() ?? "", p.GetProperty("text").GetString() ?? "");
                        pages[page.Id] = page;
                    }
                }
            }
            catch (Exception err)
            {
                // Kaputte Kopie: der nächste Abgleich holt alles neu.
                Log.Line($"wissen: lokale Kopie nicht lesbar: {err.Message}");
                pages = [];
                lastSync = "";
            }
            lock (Gate)
            {
                _pages = pages;
                _lastSync = lastSync;
                // Index einmal für Confluence und Vault zusammen bauen (gleich unten).
                _vaultSignature = "?";
            }
            RefreshVaultLocked();
            if (pages.Count > 0) Log.Line($"wissen: {pages.Count} Seiten geladen ({clock.ElapsedMilliseconds} ms)");
        }
    }

    /* ---------------------------------------------------------------- suche */

    /// <summary>Die passendsten Abschnitte zu einem Text – höchstens zwei je Seite, damit die KI mehrere Quellen sieht.</summary>
    public static List<KnowledgeHit> Search(string query, int count)
    {
        EnsureLoaded();
        RefreshVault();
        SearchIndex? index;
        lock (Gate) index = _index;
        return index is null ? [] : index.Search(query, count);
    }

    /* ---------------------------------------------------------------- index */

    private sealed class SearchIndex
    {
        private const double K1 = 1.4, B = 0.75;
        private const int ChunkChars = 1400;

        private readonly List<KnowledgeHit> _chunks = [];
        private readonly Dictionary<string, List<(int Chunk, int Count)>> _postings = [];
        private readonly List<int> _lengths = [];
        private double _average;

        public int Count => _chunks.Count;

        public static SearchIndex Build(IEnumerable<KnowledgePage> pages)
        {
            var index = new SearchIndex();
            foreach (var page in pages)
            {
                foreach (var (heading, text) in Chunks(page.Text))
                {
                    var id = index._chunks.Count;
                    index._chunks.Add(new KnowledgeHit(page.Id, page.Title, page.Space, page.Url, heading, text));
                    // Titel und Überschrift zählen doppelt: Sie sagen am ehesten, worum es geht.
                    var terms = Terms($"{page.Title} {page.Title} {heading} {heading} {text}");
                    index._lengths.Add(terms.Count);
                    foreach (var group in terms.GroupBy(t => t))
                    {
                        if (!index._postings.TryGetValue(group.Key, out var list)) index._postings[group.Key] = list = [];
                        list.Add((id, group.Count()));
                    }
                }
            }
            index._average = index._lengths.Count > 0 ? index._lengths.Average() : 1;
            return index;
        }

        public List<KnowledgeHit> Search(string query, int count)
        {
            var scores = new Dictionary<int, double>();
            foreach (var term in Terms(query).Distinct())
            {
                // Genau passend zählt voll; zusätzlich Wörter, die den Begriff enthalten („Drucker“ findet „Netzwerkdrucker“).
                Score(term, 1, scores);
                if (term.Length < 5) continue;
                foreach (var other in _postings.Keys.Where(k => k != term && k.Contains(term, StringComparison.Ordinal)).Take(30))
                    Score(other, 0.6, scores);
            }
            var perPage = new Dictionary<string, int>();
            var hits = new List<KnowledgeHit>();
            foreach (var (chunk, _) in scores.OrderByDescending(s => s.Value))
            {
                var hit = _chunks[chunk];
                perPage.TryGetValue(hit.PageId, out var seen);
                if (seen >= 2) continue;
                perPage[hit.PageId] = seen + 1;
                hits.Add(hit);
                if (hits.Count >= count) break;
            }
            return hits;
        }

        private void Score(string term, double weight, Dictionary<int, double> scores)
        {
            if (!_postings.TryGetValue(term, out var list)) return;
            var idf = Math.Log(1 + (_chunks.Count - list.Count + 0.5) / (list.Count + 0.5));
            foreach (var (chunk, tf) in list)
            {
                var norm = tf * (K1 + 1) / (tf + K1 * (1 - B + B * _lengths[chunk] / _average));
                scores[chunk] = scores.GetValueOrDefault(chunk) + weight * idf * norm;
            }
        }

        /// <summary>Abschnitte an Überschriften und Absätzen trennen, jeder kennt seine Überschrift.</summary>
        private static IEnumerable<(string Heading, string Text)> Chunks(string text)
        {
            var heading = "";
            var current = new System.Text.StringBuilder();
            foreach (var paragraph in text.Split("\n\n", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                var lines = paragraph;
                if (paragraph.StartsWith('#'))
                {
                    if (current.Length > 0) yield return (heading, current.ToString().Trim());
                    current.Clear();
                    var end = paragraph.IndexOf('\n');
                    heading = (end < 0 ? paragraph : paragraph[..end]).TrimStart('#', ' ');
                    lines = end < 0 ? "" : paragraph[(end + 1)..];
                }
                foreach (var piece in Pieces(lines))
                {
                    if (current.Length > 0 && current.Length + piece.Length > ChunkChars)
                    {
                        yield return (heading, current.ToString().Trim());
                        current.Clear();
                    }
                    current.Append(piece).Append("\n\n");
                }
            }
            if (current.Length > 0) yield return (heading, current.ToString().Trim());
        }

        /// <summary>Sehr lange Absätze (Tabellen, Protokolle) in handliche Stücke.</summary>
        private static IEnumerable<string> Pieces(string text)
        {
            for (var at = 0; at < text.Length; at += ChunkChars)
                yield return text.Substring(at, Math.Min(ChunkChars, text.Length - at));
        }
    }

    [GeneratedRegex(@"\p{L}[\p{L}\d]*|\d[\d.]*")] private static partial Regex WordRx();

    private static readonly HashSet<string> Stop = new(StringComparer.Ordinal)
    {
        "und", "oder", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "ist", "sind", "mit", "für", "von",
        "auf", "bei", "im", "in", "an", "am", "zu", "zum", "zur", "nicht", "wie", "was", "wer", "wo", "ich", "du", "wir", "sie", "es", "er",
        "bitte", "danke", "hallo", "kann", "können", "muss", "the", "and", "for", "with", "this", "that", "from", "are", "was", "you", "how", "what"
    };

    /// <summary>Wörter klein, ß als ss, einfache deutsche Endungen ab – „Druckern“ und „Drucker“ treffen sich so.</summary>
    private static List<string> Terms(string text)
    {
        var terms = new List<string>();
        foreach (Match m in WordRx().Matches(text.ToLowerInvariant().Replace("ß", "ss")))
        {
            var word = m.Value;
            if (word.Length < 2 || Stop.Contains(word)) continue;
            terms.Add(Stem(word));
        }
        return terms;
    }

    private static string Stem(string word)
    {
        if (word.Length < 6) return word;
        foreach (var ending in new[] { "ern", "en", "er", "es", "e", "n", "s" })
        {
            if (word.EndsWith(ending, StringComparison.Ordinal) && word.Length - ending.Length >= 4)
                return word[..^ending.Length];
        }
        return word;
    }
}

public sealed record KnowledgePage(string Id, int Version, string Title, string Space, string Url, string Text);

public sealed record KnowledgeHit(string PageId, string Title, string Space, string Url, string Heading, string Text);
