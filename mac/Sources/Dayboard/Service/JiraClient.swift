import Foundation

struct AppError: LocalizedError {
  let message: String
  var errorDescription: String? { message }
  init(_ message: String) { self.message = message }
}

/// Zahl oder Zeichenkette – die Service-Desk-API liefert IDs je Version anders.
private struct LooseID: Decodable {
  let value: String
  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if let s = try? c.decode(String.self) { value = s }
    else if let i = try? c.decode(Int.self) { value = String(i) }
    else { value = "" }
  }
}

private struct Named: Decodable { let name: String? }

private struct StatusField: Decodable {
  struct Category: Decodable { let key: String? }
  let name: String?
  let statusCategory: Category?
}

private struct Person: Decodable { let displayName: String? }

private struct Fields: Decodable {
  let summary: String?
  let status: StatusField?
  let priority: Named?
  let issuetype: Named?
  let assignee: Person?
  let reporter: Person?
  let updated: String?
  let duedate: String?
}

private struct RawIssue: Decodable {
  let key: String?
  let fields: Fields?
}

private struct SearchResponse: Decodable { let issues: [RawIssue]? }

private struct QueueResponse: Decodable {
  let values: [RawIssue]?
  let size: Int?
  let isLastPage: Bool?
}

private struct ServiceDesk: Decodable {
  let id: LooseID?
  let projectKey: String?
}

private struct ServiceDeskResponse: Decodable {
  let values: [ServiceDesk]?
  let size: Int?
  let isLastPage: Bool?
}

private struct JiraErrorBody: Decodable {
  let errorMessages: [String]?
  let errors: [String: String]?
}

/// Redet mit Jira: entweder mit einer Service-Desk-Queue oder mit einer
/// eigenen JQL-Abfrage. Authentisiert per Personal Access Token.
struct JiraClient {
  let config: JiraConfig

  private static let dueDateFormatter: DateFormatter = {
    let f = DateFormatter()
    f.dateFormat = "yyyy-MM-dd"
    f.timeZone = .current
    return f
  }()

  /// Jira liefert "2026-08-19T09:12:34.000+0200".
  private static let updatedFormatter: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSSZ"
    return f
  }()

  private var baseUrl: String {
    var url = config.baseUrl.trimmingCharacters(in: .whitespaces)
    while url.hasSuffix("/") { url.removeLast() }
    return url
  }

  private var limit: Int { min(max(config.maxResults, 1), 100) }

  /* -------------------------------------------------------------------- http */

  private func get(_ urlString: String) async throws -> Data {
    guard let url = URL(string: urlString) else {
      throw AppError("Ungültige URL: \(urlString)")
    }

    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("Dayboard", forHTTPHeaderField: "User-Agent")
    request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
    request.timeoutInterval = 30

    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await URLSession.shared.data(for: request)
    } catch {
      throw AppError("Verbindung fehlgeschlagen: \(error.localizedDescription) (URL erreichbar? VPN aktiv?)")
    }

    guard let http = response as? HTTPURLResponse else { return data }
    guard (200..<300).contains(http.statusCode) else {
      throw AppError("HTTP \(http.statusCode)\(hint(for: http.statusCode)): \(detail(from: data))")
    }
    return data
  }

  private func hint(for status: Int) -> String {
    status == 401 || status == 403
      ? " (Token ungültig oder abgelaufen? Siehe Einstellungen)"
      : ""
  }

  /// Jiras Fehlermeldung herausziehen, sonst den Rohtext gekürzt zeigen.
  private func detail(from data: Data) -> String {
    if let body = try? JSONDecoder().decode(JiraErrorBody.self, from: data) {
      let messages = (body.errorMessages ?? []) + (body.errors?.values.map { $0 } ?? [])
      if !messages.isEmpty { return messages.joined(separator: " | ") }
    }
    return String(decoding: data.prefix(300), as: UTF8.self)
  }

  /* ------------------------------------------------------------------ laden */

  func fetchIssues() async throws -> [Issue] {
    guard !baseUrl.isEmpty else { throw AppError("Keine Jira-URL konfiguriert") }
    guard !config.token.isEmpty else {
      throw AppError("Kein Jira-Token hinterlegt – bitte in den Einstellungen setzen")
    }

    if config.mode == .queue {
      let deskId = try await resolveServiceDeskId()
      let queue = config.queueId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? config.queueId
      let data = try await get("\(baseUrl)/rest/servicedeskapi/servicedesk/\(deskId)/queue/\(queue)/issue?limit=\(limit)")
      let raw = try JSONDecoder().decode(QueueResponse.self, from: data).values ?? []
      return dropClosed(await enrich(raw.compactMap(mapIssue)))
    }

    let fields = "summary,status,priority,issuetype,assignee,reporter,updated,duedate"
    let jql = config.jql.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
    let data = try await get("\(baseUrl)/rest/api/2/search?jql=\(jql)&maxResults=\(limit)&fields=\(fields)")
    let raw = try JSONDecoder().decode(SearchResponse.self, from: data).issues ?? []
    return dropClosed(raw.compactMap(mapIssue))
  }

  private func mapIssue(_ raw: RawIssue) -> Issue? {
    guard let key = raw.key, !key.isEmpty else { return nil }
    let f = raw.fields
    return Issue(
      key: key,
      summary: f?.summary ?? "(kein Titel)",
      status: f?.status?.name ?? "",
      statusCategory: f?.status?.statusCategory?.key ?? "undefined",
      priority: f?.priority?.name ?? "",
      type: f?.issuetype?.name ?? "",
      assignee: f?.assignee?.displayName,
      reporter: f?.reporter?.displayName,
      updated: f?.updated.flatMap { Self.updatedFormatter.date(from: $0) },
      due: f?.duedate.flatMap { Self.dueDateFormatter.date(from: $0) },
      url: URL(string: "\(baseUrl)/browse/\(key)")
    )
  }

  /// Erledigte Tickets ausblenden. "done" ist die einzige Kategorie, die Jira
  /// für abgeschlossene Vorgänge vergibt; Status ohne zugeordnete Kategorie
  /// (z. B. "Waiting for support") bleiben bewusst drin. Das Feld "resolution"
  /// taugt nicht – es ist auch bei erledigten Tickets leer.
  private func dropClosed(_ issues: [Issue]) -> [Issue] {
    let open = issues.filter(\.isOpen)
    let removed = issues.count - open.count
    if removed > 0 { Store.log("jira: \(removed) erledigte Tickets ausgeblendet") }
    return open
  }

  /// Service-Desk-Queues haben eine eigene API – die Queue-ID aus der URL
  /// (/queues/custom/222) gilt pro Service Desk, den wir erst suchen müssen.
  private func resolveServiceDeskId() async throws -> String {
    guard !config.projectKey.isEmpty else { throw AppError("Kein Jira-Projekt eingetragen – bitte in den Einstellungen setzen") }
    let project = config.projectKey.uppercased()
    var start = 0

    for _ in 0..<20 {
      let data = try await get("\(baseUrl)/rest/servicedeskapi/servicedesk?start=\(start)&limit=50")
      let page = try JSONDecoder().decode(ServiceDeskResponse.self, from: data)
      let values = page.values ?? []

      if let hit = values.first(where: { ($0.projectKey ?? "").uppercased() == project }),
         let id = hit.id?.value, !id.isEmpty {
        return id
      }
      if page.isLastPage == true || values.isEmpty { break }
      start += page.size ?? 50
    }
    throw AppError("Kein Service Desk für Projekt \(project) gefunden")
  }

  /// Die Queue liefert nur die Felder aus ihrer Spaltenkonfiguration – Priorität
  /// und Bearbeiter fehlen dort schlicht. Sie werden über die normale Such-API
  /// für dieselben Tickets nachgeladen und ergänzt.
  private func enrich(_ issues: [Issue]) async -> [Issue] {
    guard !issues.isEmpty else { return issues }

    let pattern = try? NSRegularExpression(pattern: "^[A-Z][A-Z0-9_]*-[0-9]+$")
    let keys = issues.map(\.key).filter { key in
      guard let pattern else { return false }
      return pattern.firstMatch(in: key, range: NSRange(key.startIndex..., in: key)) != nil
    }
    guard !keys.isEmpty else { return issues }

    let jql = "key in (\(keys.joined(separator: ",")))"
    let encoded = jql.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
    let fields = "priority,assignee,duedate,issuetype,status,updated"

    do {
      let data = try await get("\(baseUrl)/rest/api/2/search?jql=\(encoded)&maxResults=\(keys.count)&fields=\(fields)")
      let raw = try JSONDecoder().decode(SearchResponse.self, from: data).issues ?? []
      var byKey: [String: Fields] = [:]
      for item in raw { if let key = item.key, let fields = item.fields { byKey[key] = fields } }

      var result = issues
      for index in result.indices {
        guard let f = byKey[result[index].key] else { continue }
        // Nur füllen, was die Queue nicht geliefert hat.
        if result[index].priority.isEmpty { result[index].priority = f.priority?.name ?? "" }
        if result[index].assignee == nil { result[index].assignee = f.assignee?.displayName }
        if result[index].due == nil { result[index].due = f.duedate.flatMap { Self.dueDateFormatter.date(from: $0) } }
        if result[index].type.isEmpty { result[index].type = f.issuetype?.name ?? "" }
        if result[index].status.isEmpty { result[index].status = f.status?.name ?? "" }
        if result[index].statusCategory == "undefined",
           let category = f.status?.statusCategory?.key { result[index].statusCategory = category }
        if result[index].updated == nil {
          result[index].updated = f.updated.flatMap { Self.updatedFormatter.date(from: $0) }
        }
      }
      Store.log("jira: \(byKey.count) Tickets um Priorität/Bearbeiter ergänzt")
      return result
    } catch {
      // Ohne Ergänzung bleibt die Liste brauchbar – nur ohne Dringlichkeit.
      Store.log("jira: Nachladen der Felder fehlgeschlagen: \(error.localizedDescription)")
      return issues
    }
  }
}
