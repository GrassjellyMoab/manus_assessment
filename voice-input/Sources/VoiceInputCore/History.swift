import Foundation

public struct HistoryEntry: Codable, Equatable, Identifiable {
    public let id: UUID
    public let date: Date
    public let text: String
    public let appName: String

    public init(id: UUID = UUID(), date: Date = Date(), text: String, appName: String) {
        self.id = id
        self.date = date
        self.text = text
        self.appName = appName
    }
}

/// The last `limit` dictations, newest first, saved as JSON. Audio is never stored.
public final class HistoryStore {
    public private(set) var entries: [HistoryEntry]
    let url: URL
    let limit: Int

    public init(url: URL, limit: Int = 50) {
        self.url = url
        self.limit = limit
        let data = try? Data(contentsOf: url)
        let loaded = data.flatMap { try? JSONDecoder().decode([HistoryEntry].self, from: $0) } ?? []
        entries = Array(loaded.prefix(max(0, limit)))
    }

    public func add(_ entry: HistoryEntry) {
        entries.insert(entry, at: 0)
        if entries.count > limit { entries.removeLast(entries.count - max(0, limit)) }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(entries) {
            try? data.write(to: url, options: [.atomic, .completeFileProtection])
        }
    }

    public func clear() {
        entries = []
        try? FileManager.default.removeItem(at: url)
    }
}
