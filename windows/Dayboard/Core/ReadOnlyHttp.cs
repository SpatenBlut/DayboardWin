namespace Dayboard.Core;

/// <summary>
/// Feste Grenze der Ticket-KI: Alles, was über diesen Handler läuft, kann nur
/// lesen. Jede andere Methode (POST, PUT, DELETE …) scheitert hier, bevor etwas
/// das Netz verlässt – egal, welcher Code sie versucht. Confluence kennt im HUB
/// nur diesen Weg, Jira hat ihn zusätzlich für alles, was die Ticket-KI abruft
/// (<see cref="JiraClient.ReadOnly"/>).
/// </summary>
internal sealed class ReadOnlyHandler(HttpMessageHandler inner) : DelegatingHandler(inner)
{
    public static bool Allows(HttpMethod method) => method == HttpMethod.Get || method == HttpMethod.Head;

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        if (!Allows(request.Method))
        {
            Log.Line($"nur-lesen: {request.Method} an {request.RequestUri?.Host} blockiert");
            throw new InvalidOperationException(L.F("Nur Lesen erlaubt – {0} wurde blockiert.", request.Method));
        }
        return base.SendAsync(request, ct);
    }
}
