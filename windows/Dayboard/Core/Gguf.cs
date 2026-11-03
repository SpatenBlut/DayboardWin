using System.Text;

namespace Dayboard.Core;

/// <summary>
/// Liest aus dem Kopf einer GGUF-Datei die Kontextlänge, mit der das Modell
/// trainiert wurde ({Architektur}.context_length) – ohne das Modell zu laden.
/// Das Ergebnis wird je Datei (Grösse, Änderungszeit) zwischengespeichert.
/// </summary>
internal static class Gguf
{
    private static readonly Dictionary<string, (long Length, DateTime Changed, int Context)> Cache = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Trainierte Kontextlänge in Tokens – 0, wenn unbekannt.</summary>
    public static int ContextLength(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists) return 0;
            lock (Cache)
            {
                if (Cache.TryGetValue(path, out var hit) && hit.Length == info.Length && hit.Changed == info.LastWriteTimeUtc) return hit.Context;
            }
            var context = Read(path);
            lock (Cache) Cache[path] = (info.Length, info.LastWriteTimeUtc, context);
            return context;
        }
        catch (Exception err)
        {
            Log.Line($"ki: gguf-kopf nicht lesbar ({Path.GetFileName(path)}): {err.Message}");
            return 0;
        }
    }

    private static int Read(string path)
    {
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 16);
        using var reader = new BinaryReader(file, Encoding.UTF8);
        if (reader.ReadUInt32() != 0x46554747 || reader.ReadUInt32() < 2) return 0; // „GGUF“, ab Version 2
        reader.ReadUInt64(); // Anzahl Tensoren
        var count = reader.ReadUInt64();
        var arch = "";
        var lengths = new Dictionary<string, long>();
        for (ulong i = 0; i < count; i++)
        {
            var key = ReadString(reader);
            var type = reader.ReadUInt32();
            if (type == 8 && key == "general.architecture") arch = ReadString(reader);
            else if (key.EndsWith(".context_length", StringComparison.Ordinal) && Size(type) > 0) lengths[key] = ReadInteger(reader, type);
            else Skip(reader, type);
            if (arch.Length > 0 && lengths.TryGetValue($"{arch}.context_length", out var length)) return (int)Math.Min(length, int.MaxValue);
        }
        return 0;
    }

    private static string ReadString(BinaryReader reader)
    {
        var length = reader.ReadUInt64();
        if (length > 1 << 20) throw new InvalidDataException("Text im Kopf zu lang");
        return Encoding.UTF8.GetString(reader.ReadBytes((int)length));
    }

    // Grösse der festen Typen in Bytes (8 = Text, 9 = Liste haben keine).
    private static int Size(uint type) => type switch
    {
        0 or 1 or 7 => 1,
        2 or 3 => 2,
        4 or 5 or 6 => 4,
        10 or 11 or 12 => 8,
        _ => 0
    };

    private static long ReadInteger(BinaryReader reader, uint type) => type switch
    {
        0 => reader.ReadByte(),
        1 => reader.ReadSByte(),
        2 => reader.ReadUInt16(),
        3 => reader.ReadInt16(),
        4 => reader.ReadUInt32(),
        5 => reader.ReadInt32(),
        10 => (long)Math.Min(reader.ReadUInt64(), long.MaxValue),
        11 => reader.ReadInt64(),
        _ => (long)ReadFloat(reader, type)
    };

    private static double ReadFloat(BinaryReader reader, uint type) => type == 6 ? reader.ReadSingle() : type == 12 ? reader.ReadDouble() : reader.ReadByte();

    private static void Skip(BinaryReader reader, uint type)
    {
        if (type == 8)
        {
            reader.BaseStream.Seek((long)reader.ReadUInt64(), SeekOrigin.Current);
            return;
        }
        if (type == 9)
        {
            var itemType = reader.ReadUInt32();
            var items = reader.ReadUInt64();
            if (Size(itemType) is > 0 and var size)
            {
                reader.BaseStream.Seek((long)items * size, SeekOrigin.Current);
                return;
            }
            for (ulong i = 0; i < items; i++) Skip(reader, itemType);
            return;
        }
        var fixedSize = Size(type);
        if (fixedSize == 0) throw new InvalidDataException($"Unbekannter Typ {type}");
        reader.BaseStream.Seek(fixedSize, SeekOrigin.Current);
    }
}
