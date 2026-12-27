import SwiftUI

@MainActor
final class WardrobeStore: ObservableObject {
    @Published var document = WardrobeDocument.empty
    @Published var selectedIDs: [String] = []
    @Published var media: [String: MediaLinks] = [:]
    @Published var status = "Opening your wardrobe"
    @Published var error: String?
    @Published var syncing = false
    @Published var conflictPaths: [String] = []
    @Published var revision = 0
    @Published var cacheError: String?
    private var revisionRetries = 0
    private var retryDelay = 1.0
    private var base = WardrobeDocument.empty
    private var conflictRemote: CloudSnapshot?
    private var running = false
    private var again = false
    private var stopped = false
    private var debounced: Task<Void, Never>?
    private let account: AccountSession
    let uid: String
    var sampleMode: Bool { account.sampleMode }
    var selectedPieces: [JSONRecord] { selectedIDs.compactMap { id in document.garments.first { $0.recordID == id } } }
    var isPending: Bool { document != base }
    private var root: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("DayWear/\(uid)", isDirectory: true)
    }
    private lazy var client = CloudClient(baseURL: URL(string: "https://daywear-sync-197199768594.us-central1.run.app")!, getToken: { [account, uid] in
            guard account.uid == uid else { throw CancellationError() }; return try await account.token()
        })

    init(account: AccountSession, uid: String) {
        self.account = account; self.uid = uid
        if account.sampleMode {
            document = Self.sampleDocument; base = document; status = "Sample workspace. Nothing is sent to your cloud account."
        } else {
            do {
                if let cache = try AccountCache().load(uid: uid) {
                    document = cache.document; base = cache.base; revision = cache.revision; selectedIDs = cache.selectedIDs
                    status = document == base ? "Saved on this iPhone. Checking for changes." : "Changes saved on this iPhone. Waiting to sync."
                }
            } catch { self.error = "The cached wardrobe could not open. Your cloud copy is unchanged." }
        }
    }

    func stop() { stopped = true; debounced?.cancel(); client.cancel() }
    func persist() {
        guard !sampleMode else { return }
        do { try AccountCache().save(WardrobeCache(document: document, base: base, revision: revision, selectedIDs: selectedIDs), uid: uid); cacheError = nil }
        catch { cacheError = "Changes could not be saved in the iPhone cache. Keep DayWear open and sync before closing." }
    }
    func changed() {
        persist()
        if sampleMode { status = "Sample workspace. Changes stay in this session."; return }
        status = cacheError == nil ? "Saved on this iPhone. Waiting to sync." : "Changes are in memory. The iPhone cache needs attention."
        debounced?.cancel()
        debounced = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled else { return }
            await self?.sync()
        }
    }
    func toggle(_ id: String) { selectedIDs = WardrobeMutation.select(id: id, in: document, selected: selectedIDs); persist() }
    func replace(_ oldID: String, with newID: String) {
        do { selectedIDs = try WardrobeMutation.replace(oldID: oldID, with: newID, in: document, selected: selectedIDs); persist() }
        catch { self.error = error.localizedDescription }
    }
    func clearFit() { selectedIDs = []; persist() }
    func saveFit(_ name: String) {
        do { _ = try WardrobeMutation.saveFit(name: name, selected: selectedIDs, document: &document); changed() }
        catch { self.error = error.localizedDescription }
    }
    func patchFit(_ id: String, patch: JSONRecord) {
        do { try WardrobeMutation.patchFit(id: id, patch: patch, document: &document); changed() }
        catch { self.error = error.localizedDescription }
    }
    func saveFitEdits(_ id: String, initial: JSONRecord, edited: JSONRecord) throws {
        guard let current = document.looks.first(where: { $0.recordID == id }) else { throw NativeError.message("This fit is no longer available.") }
        let patch = try FormEdit.patch(initial: initial, edited: edited, current: current)
        guard !patch.isEmpty else { return }
        try WardrobeMutation.patchFit(id: id, patch: patch, document: &document)
        changed()
    }
    func saveGarmentEdits(_ id: String, initial: JSONRecord, edited: JSONRecord) throws {
        guard let current = document.garments.first(where: { $0.recordID == id }) else { throw NativeError.message("This piece is no longer available.") }
        let patch = try FormEdit.patch(initial: initial, edited: edited, current: current)
        guard !patch.isEmpty else { return }
        try WardrobeMutation.patchGarment(id: id, patch: patch, document: &document)
        changed()
    }
    func removeFit(_ id: String) { WardrobeMutation.removeFit(id: id, document: &document); changed() }
    func loadFit(_ id: String) {
        do { selectedIDs = try WardrobeMutation.loadFit(id: id, document: &document); changed() }
        catch { self.error = error.localizedDescription }
    }
    func patchGarment(_ id: String, patch: JSONRecord) {
        do { try WardrobeMutation.patchGarment(id: id, patch: patch, document: &document); changed() }
        catch { self.error = error.localizedDescription }
    }

    func importPhoto(prepared: PreparedPhoto, name: String, category: String, material: String, color: String, ownership: String, size: String, brand: String) async throws {
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw NativeError.message("Give this piece a name.") }
        if !sampleMode {
            try FileManager.default.createDirectory(at: root.appendingPathComponent("uploads"), withIntermediateDirectories: true)
            try prepared.data.write(to: root.appendingPathComponent("uploads/\(prepared.hash).jpg"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
        document.garments.append([
            "id": .string(UUID().uuidString), "name": .string(String(name.prefix(120))), "category": .string(category),
            "subtype": .string(category), "material": .string(material), "color": .string(color), "brand": .string(brand),
            "wardrobeStatus": .string(ownership), "size": .string(size), "source": .string("photo"), "image": .string("asset:\(prepared.hash)")
        ])
        changed()
        await sync()
    }

    private func uploadPending() async throws {
        let folder = root.appendingPathComponent("uploads")
        guard FileManager.default.fileExists(atPath: folder.path) else { return }
        for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) where file.pathExtension == "jpg" {
            guard !stopped else { throw CancellationError() }
            let data = try Data(contentsOf: file)
            _ = try await client.upload(data: data, mimeType: "image/jpeg")
        }
    }

    func sync() async {
        guard !sampleMode, !stopped, conflictRemote == nil else { return }
        if running { again = true; return }
        running = true; syncing = true; error = nil
        status = "Syncing your private wardrobe"
        defer {
            running = false; syncing = false
            if again && !stopped && conflictRemote == nil {
                again = false
                let delay = retryDelay
                Task { [weak self] in try? await Task.sleep(for: .seconds(delay)); await self?.sync() }
            }
        }
        do {
            let remote = try await client.get()
            guard !stopped else { return }
            try await uploadPending()
            let prepared = document
            let merged: WardrobeDocument
            do { merged = try CloudMerge.merge(base: base, local: prepared, remote: remote.document ?? .empty) }
            catch let conflict as MergeConflict { conflictRemote = remote; conflictPaths = conflict.paths; throw conflict }
            let saved: CloudSnapshot
            if merged == (remote.document ?? .empty) { saved = remote }
            else { saved = try await client.push(expectedRevision: remote.revision, document: merged) }
            guard !stopped else { return }
            let next: WardrobeDocument
            do { next = try CloudMerge.merge(base: prepared, local: document, remote: saved.document ?? .empty) }
            catch let conflict as MergeConflict { conflictRemote = saved; conflictPaths = conflict.paths; throw conflict }
            document = next; base = saved.document ?? .empty; revision = saved.revision; media = saved.media
            revisionRetries = 0; retryDelay = 1
            persist()
            if document == base {
                status = cacheError == nil ? "Synced across your devices" : "Cloud synced. The iPhone cache could not be saved."
                let uploads = root.appendingPathComponent("uploads")
                if FileManager.default.fileExists(atPath: uploads.path) { try? FileManager.default.removeItem(at: uploads) }
            } else { status = "Changes saved on this iPhone. Syncing latest edits."; again = true }
        } catch {
            guard !stopped else { return }
            persist()
            if error is MergeConflict { status = "Both devices changed the same details. Choose which version to keep." }
            else if let requestError = error as? CloudAPIError, requestError.status == 409 {
                revisionRetries += 1; again = revisionRetries <= 3; retryDelay = pow(2, Double(min(revisionRetries - 1, 2)))
                status = again ? "Another device saved changes. Reconciling." : "Your wardrobe is changing on another device. Edits are retained. Try Sync now when it settles."
            }
            else { status = "Could not sync. Your changes remain on this iPhone."; self.error = error.localizedDescription }
        }
    }

    func resolve(_ preference: String) {
        guard let remote = conflictRemote else { return }
        do {
            try FileManager.default.createDirectory(at: root.appendingPathComponent("recovery"), withIntermediateDirectories: true)
            let recovery = root.appendingPathComponent("recovery/\(UUID().uuidString).json")
            try JSONEncoder().encode(WardrobeCache(document: document, base: base, revision: revision, selectedIDs: selectedIDs)).write(to: recovery, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            document = try CloudMerge.merge(base: base, local: document, remote: remote.document ?? .empty, preference: preference)
            base = remote.document ?? .empty; revision = remote.revision; media = remote.media
            conflictRemote = nil; conflictPaths = []; changed()
        } catch { self.error = "Conflict recovery could not finish. Both versions are retained." }
    }

    func imageURL(_ asset: String, thumbnail: Bool = false) -> URL? {
        if asset.hasPrefix("asset:") {
            let hash = String(asset.dropFirst(6))
            if let links = media[hash] { return URL(string: thumbnail ? links.thumbnail : links.full) }
            let local = root.appendingPathComponent("uploads/\(hash).jpg")
            return FileManager.default.fileExists(atPath: local.path) ? local : nil
        }
        return URL(string: asset)
    }

    static let sampleDocument = WardrobeDocument(garments: [
        ["id": .string("sample-tee"), "name": .string("Everyday tee"), "category": .string("Tops"), "subtype": .string("T-shirt"), "material": .string("Cotton"), "color": .string("Black"), "brand": .string("Sample"), "source": .string("sample"), "image": .string("bundle:sample-tee"), "wardrobeStatus": .string("owned")],
        ["id": .string("sample-shorts"), "name": .string("Easy shorts"), "category": .string("Bottoms"), "subtype": .string("Shorts"), "material": .string("Cotton"), "color": .string("Khaki"), "brand": .string("Sample"), "source": .string("sample"), "image": .string("bundle:sample-shorts"), "wardrobeStatus": .string("owned")],
        ["id": .string("sample-shoe"), "name": .string("Weekend sneakers"), "category": .string("Shoes"), "subtype": .string("Sneakers"), "material": .string("Canvas"), "color": .string("White"), "brand": .string("Sample"), "source": .string("sample"), "image": .string("bundle:sample-shoe"), "wardrobeStatus": .string("wishlist")]
    ], looks: [])
}
