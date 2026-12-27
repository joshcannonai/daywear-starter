import SwiftUI
import CryptoKit

actor GarmentImageRepository {
    static let shared = GarmentImageRepository()
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }()
    func load(uid: String, asset: String, thumbnail: Bool, url: URL?) async throws -> Data? {
        if asset.hasPrefix("bundle:"), let file = Bundle.main.url(forResource: String(asset.dropFirst(7)), withExtension: "png") { return try Data(contentsOf: file) }
        guard asset.hasPrefix("asset:") else {
            guard let url, url.scheme == "https" else { return nil }
            let (bytes, response) = try await session.data(from: url)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return nil }
            return bytes
        }
        let key = CloudClient.hash(Data("\(uid)|\(asset)|\(thumbnail)".utf8))
        let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("DayWearImages", isDirectory: true)
        let cached = folder.appendingPathComponent(key)
        if let bytes = try? Data(contentsOf: cached), UIImage(data: bytes) != nil { return bytes }
        guard let url else { return nil }
        if url.isFileURL { return try Data(contentsOf: url) }
        let (bytes, response) = try await session.data(from: url)
        guard let http = response as? HTTPURLResponse else { return nil }
        if http.statusCode == 403 { throw CloudAPIError(status: 403) }
        guard http.statusCode == 200, UIImage(data: bytes) != nil else { return nil }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try bytes.write(to: cached, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return bytes
    }
}

struct GarmentImage: View {
    let asset: String
    let category: String
    var thumbnail = false
    @EnvironmentObject private var store: WardrobeStore
    @State private var image: UIImage?
    @State private var loading = false
    @State private var unavailable = false
    private var symbol: String {
        switch category { case "Bottoms": return "figure.walk"; case "Shoes": return "shoe"; case "Accessories": return "eyeglasses"; case "Layers": return "jacket"; default: return "tshirt" }
    }
    var body: some View {
        GeometryReader { geometry in
            Group {
                if let image { Image(uiImage: image).resizable().scaledToFit().frame(width: geometry.size.width, height: geometry.size.height) }
                else if loading { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
                else {
                    VStack(spacing: 8) {
                        Image(systemName: symbol).font(.system(size: min(geometry.size.width / 3, 52), weight: .light))
                        if unavailable && !store.sampleMode { Text("Photo unavailable").font(.caption2) }
                    }.foregroundStyle(Color(red: 70/255, green: 81/255, blue: 96/255)).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .task(id: asset + (store.imageURL(asset, thumbnail: thumbnail)?.absoluteString ?? "")) {
            image = nil; loading = true; unavailable = false
            defer { loading = false }
            do {
                let data = try await GarmentImageRepository.shared.load(uid: store.uid, asset: asset, thumbnail: thumbnail, url: store.imageURL(asset, thumbnail: thumbnail))
                guard !Task.isCancelled else { return }
                image = data.flatMap(UIImage.init(data:)); unavailable = image == nil
            } catch {
                unavailable = true
                if let request = error as? CloudAPIError, request.status == 403 { await store.sync() }
            }
        }
        .accessibilityHidden(true)
    }
}
