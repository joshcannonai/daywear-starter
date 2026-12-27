import Foundation
import CryptoKit

struct WardrobeCache: Codable, Equatable {
    var document: WardrobeDocument
    var base: WardrobeDocument
    var revision: Int
    var selectedIDs: [String]
    var hasPendingChanges: Bool { document != base }
}

struct AccountCache {
    private let root: URL

    init(root: URL? = nil) throws {
        self.root = try root ?? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("DayWear/accounts", isDirectory: true)
        try FileManager.default.createDirectory(at: self.root, withIntermediateDirectories: true)
        var folder = self.root
        var resources = URLResourceValues()
        resources.isExcludedFromBackup = true
        try folder.setResourceValues(resources)
    }

    private func path(uid: String) throws -> URL {
        guard !uid.isEmpty, uid.count <= 128, uid.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { throw WardrobeError.invalid("The account cache identifier is invalid.") }
        return root.appendingPathComponent(CloudClient.hash(Data(uid.utf8)) + ".json")
    }

    func load(uid: String) throws -> WardrobeCache? {
        let url = try path(uid: uid)
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        let bytes = try Data(contentsOf: url)
        do { return try JSONDecoder().decode(WardrobeCache.self, from: bytes) }
        catch {
            let recovery = root.appendingPathComponent("recovery-" + UUID().uuidString + ".json")
            try bytes.write(to: recovery, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            throw error
        }
    }

    func save(_ cache: WardrobeCache, uid: String) throws {
        let bytes = try JSONEncoder().encode(cache)
        try bytes.write(to: path(uid: uid), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
