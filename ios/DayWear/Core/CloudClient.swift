import Foundation
import CryptoKit

struct CloudAPIError: LocalizedError {
    let status: Int
    var errorDescription: String? {
        switch status {
        case 401: return "Please sign in again to sync."
        case 403: return "This account does not have DayWear access."
        case 409: return "Your wardrobe changed on another device. Your edits are retained."
        case 413: return "This wardrobe is too large to sync. Your local changes are retained."
        default: return "Cloud sync could not finish. Your local changes are retained."
        }
    }
}

final class CloudClient {
    let baseURL: URL
    private let getToken: () async throws -> String
    private let session: URLSession
    private let encoder: JSONEncoder

    init(baseURL: URL, getToken: @escaping () async throws -> String, session: URLSession? = nil) {
        self.baseURL = baseURL
        self.getToken = getToken
        let config = URLSessionConfiguration.ephemeral
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 30
        self.session = session ?? URLSession(configuration: config)
        self.encoder = JSONEncoder()
        self.encoder.outputFormatting = [.sortedKeys]
    }

    func cancel() { session.invalidateAndCancel() }

    private func request(path: String, method: String = "GET", body: Data? = nil, mimeType: String? = nil) async throws -> Data {
        guard (baseURL.scheme == "https" || (baseURL.scheme == "http" && ["localhost", "127.0.0.1"].contains(baseURL.host ?? ""))), baseURL.user == nil, baseURL.password == nil, baseURL.query == nil, baseURL.fragment == nil else { throw WardrobeError.invalid("Cloud sync requires a valid secure endpoint.") }
        try Task.checkCancellation()
        let token = try await getToken()
        try Task.checkCancellation()
        guard !token.isEmpty else { throw CloudAPIError(status: 401) }
        let url = baseURL.appendingPathComponent(path)
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let mimeType { request.setValue(mimeType, forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        guard let response = response as? HTTPURLResponse else { throw CloudAPIError(status: 503) }
        guard (200..<300).contains(response.statusCode) else { throw CloudAPIError(status: response.statusCode) }
        return data
    }

    func get() async throws -> CloudSnapshot { try JSONDecoder().decode(CloudSnapshot.self, from: await request(path: "v1/wardrobe")) }

    func push(expectedRevision: Int, document: WardrobeDocument) async throws -> CloudSnapshot {
        guard expectedRevision >= 0 else { throw WardrobeError.invalid("A valid sync revision is required.") }
        try CanonicalDocument.validate(document)
        struct Payload: Encodable { let expectedRevision: Int; let document: WardrobeDocument }
        let body = try encoder.encode(Payload(expectedRevision: expectedRevision, document: document))
        guard body.count <= 800 * 1024 else { throw CloudAPIError(status: 413) }
        return try JSONDecoder().decode(CloudSnapshot.self, from: await request(path: "v1/wardrobe", method: "PUT", body: body, mimeType: "application/json"))
    }

    func upload(data: Data, mimeType: String) async throws -> String {
        guard !data.isEmpty, data.count <= 32 * 1024 * 1024, ["image/png", "image/jpeg", "image/webp", "image/avif"].contains(mimeType) else { throw WardrobeError.invalid("Choose a supported clothing image smaller than 32 MB.") }
        let hash = Self.hash(data)
        struct Receipt: Decodable { let asset: String }
        let receipt = try JSONDecoder().decode(Receipt.self, from: await request(path: "v1/assets/\(hash)", method: "PUT", body: data, mimeType: mimeType))
        guard receipt.asset == "asset:\(hash)" else { throw WardrobeError.invalid("The image receipt did not match. Please retry the upload.") }
        return receipt.asset
    }

    static func hash(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
}

enum CanonicalDocument {
    static func isAsset(_ value: String) -> Bool { value.range(of: "^asset:[a-f0-9]{64}$", options: .regularExpression) != nil }

    static func validate(_ document: WardrobeDocument) throws {
        guard document.garments.count <= 2000, document.looks.count <= 2000 else { throw WardrobeError.invalid("The wardrobe has too many records to sync.") }
        for records in [document.garments, document.looks] {
            guard Set(records.map(\.recordID)).count == records.count, records.allSatisfy({ !$0.recordID.isEmpty && $0.recordID.count <= 200 }) else { throw WardrobeError.invalid("The wardrobe contains duplicate or missing IDs.") }
        }
        for garment in document.garments {
            guard ["Tops", "Layers", "Bottoms", "Shoes", "Accessories"].contains(garment.category), ["sample", "video", "link", "photo"].contains(garment.string("source")), CanonicalDocument.isAsset(garment.imageAsset), ["name", "subtype", "color", "material"].allSatisfy({ garment[$0]?.string != nil }) else { throw WardrobeError.invalid("A piece is missing clothing details or its uploaded image.") }
        }
        let imageKeys = Set(["image", "backImage", "inspirationImage", "angleImages", "rotation16Images", "url"])
        func walk(_ value: JSONValue, image: Bool = false, depth: Int = 0) throws {
            guard depth <= 30 else { throw WardrobeError.invalid("The wardrobe document is too deeply nested.") }
            switch value {
            case .string(let string):
                if image && !isAsset(string) { throw WardrobeError.invalid("Upload each clothing image before syncing. Temporary image links cannot be saved.") }
            case .array(let children): try children.forEach { try walk($0, image: image, depth: depth + 1) }
            case .object(let children):
                for (key, child) in children {
                    guard key != "originalImages" else { throw WardrobeError.invalid("Original recording frames must stay on their original device.") }
                    try walk(child, image: image || imageKeys.contains(key), depth: depth + 1)
                }
            default:
                if image { throw WardrobeError.invalid("A private image reference is invalid.") }
            }
        }
        try walk(.object(["garments": .array(document.garments.map(JSONValue.object)), "looks": .array(document.looks.map(JSONValue.object))]))
    }
}
