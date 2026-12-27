import SwiftUI

func fitPieces(_ fit: JSONRecord, document: WardrobeDocument) -> [JSONRecord] {
    let snapshots = fit.array("pieces").compactMap(\.object)
    return snapshots.isEmpty ? fit.itemIDs.compactMap { id in document.garments.first { $0.recordID == id } } : snapshots
}

struct FitsView: View {
    @Binding var fitOpen: Bool
    @Binding var settingsOpen: Bool
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.colorScheme) private var scheme
    @State private var query = ""
    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 28) {
                    if store.document.looks.isEmpty {
                        EmptyMessage(title: "Keep a fit you love", message: "Choose pieces in your closet, open Your Fit, and save the combination. No generation needed.", symbol: "square.stack").frame(minHeight: 300)
                    }
                    ForEach(store.document.looks.filter { query.isEmpty || $0.recordName.localizedCaseInsensitiveContains(query) || $0.string("note").localizedCaseInsensitiveContains(query) }, id: \.recordID) { fit in
                        NavigationLink { FitDetail(id: fit.recordID, fitOpen: $fitOpen) } label: {
                            VStack(alignment: .leading, spacing: 10) {
                                FitPreview(pieces: fitPieces(fit, document: store.document)).frame(height: 220).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 16))
                                HStack { Text(fit.recordName).font(.headline); Spacer(); if fit["favorite"]?.bool == true { Image(systemName: "heart.fill").accessibilityLabel("Favorite") } }
                                Text(fitPieces(fit, document: store.document).map(\.recordName).joined(separator: ", ")).font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
                                if !fit.string("note").isEmpty { Text(fit.string("note")).font(.callout).foregroundStyle(.secondary).lineLimit(2) }
                            }.contentShape(Rectangle())
                        }.buttonStyle(.plain).accessibilityIdentifier("fit-\(fit.recordID)")
                    }
                }.padding(16)
            }.background(DayWearTheme.page(scheme)).navigationTitle("Saved fits")
                .searchable(text: $query, prompt: "Search saved fits")
                .toolbar { ToolbarItem(placement: .topBarLeading) { Button { settingsOpen = true } label: { Image(systemName: "person.crop.circle") }.accessibilityLabel("Account and settings") } }
                .safeAreaInset(edge: .bottom) { FitTray(open: $fitOpen) }
                .refreshable { await store.sync() }
        }
    }
}

struct FitPreview: View {
    let pieces: [JSONRecord]
    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let height = geometry.size.height
            let columns = pieces.count > 3 ? 3 : max(1, pieces.count)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: columns), spacing: 8) {
                ForEach(Array(pieces.prefix(6)), id: \.recordID) { piece in
                    GarmentImage(asset: piece.imageAsset, category: piece.category, thumbnail: true)
                        .frame(width: max(10, (width - 24) / CGFloat(columns) - 8), height: max(30, (height - 24) / (pieces.count > columns ? 2 : 1) - 8))
                }
            }.padding(12).frame(maxWidth: .infinity, maxHeight: .infinity)
        }.accessibilityLabel("Fit with \(pieces.count) pieces")
    }
}

struct FitSheet: View {
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var swapping: JSONRecord?
    @State private var saved = false
    var body: some View {
        NavigationStack {
            List {
                Section {
                    FitPreview(pieces: store.selectedPieces).frame(height: 240).listRowBackground(DayWearTheme.photo)
                }
                Section("Selected pieces") {
                    if store.selectedPieces.isEmpty { Text("Go to your closet and tap the plus on a piece to start.").foregroundStyle(.secondary) }
                    ForEach(store.selectedPieces, id: \.recordID) { piece in
                        HStack(spacing: 12) {
                            GarmentImage(asset: piece.imageAsset, category: piece.category, thumbnail: true).frame(width: 48, height: 60).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 8))
                            VStack(alignment: .leading) { Text(piece.recordName).font(.subheadline.weight(.medium)); Text(piece.category).font(.caption).foregroundStyle(.secondary) }
                            Spacer()
                            Menu {
                                Button("Swap piece", systemImage: "arrow.triangle.2.circlepath") { swapping = piece }
                                Button("Remove from fit", systemImage: "minus.circle") { store.toggle(piece.recordID) }
                            } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44) }.accessibilityLabel("Options for \(piece.recordName)")
                        }
                    }
                }
                if !store.selectedPieces.isEmpty {
                    Section("Save this combination") {
                        TextField("Fit name", text: $name).accessibilityIdentifier("fitName")
                        Button("Save fit") { store.saveFit(name); if store.error == nil { saved = true } }.accessibilityIdentifier("saveFit")
                        Text("This saves the pieces and their current images. It does not generate an outfit photo.").font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }.navigationTitle("Your Fit").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                .sheet(item: Binding(get: { swapping.map { RecordSelection(record: $0) } }, set: { swapping = $0?.record })) { selected in
                    SwapView(piece: selected.record).environmentObject(store)
                }
                .alert("Fit saved", isPresented: $saved) { Button("Done") { dismiss() } } message: { Text("Find your combination in Saved fits. \(store.sampleMode ? "This is a sample session." : "Changes will sync to your other devices.")") }
        }
    }
}

struct RecordSelection: Identifiable { let record: JSONRecord; var id: String { record.recordID } }

struct SwapView: View {
    let piece: JSONRecord
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List(store.document.garments.filter { $0.category == piece.category && $0.recordID != piece.recordID && !store.selectedIDs.contains($0.recordID) }, id: \.recordID) { alternative in
                Button {
                    store.replace(piece.recordID, with: alternative.recordID); if store.error == nil { dismiss() }
                } label: {
                    HStack(spacing: 12) {
                        GarmentImage(asset: alternative.imageAsset, category: alternative.category, thumbnail: true).frame(width: 62, height: 72).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 8))
                        VStack(alignment: .leading, spacing: 4) { Text(alternative.recordName); Text(alternative.string("wardrobeStatus") == "wishlist" ? "Wishlist" : "My Closet").font(.caption).foregroundStyle(.secondary) }
                    }
                }.buttonStyle(.plain)
            }.navigationTitle("Swap \(piece.category.lowercased())").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}

struct FitDetail: View {
    let id: String
    @Binding var fitOpen: Bool
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var note = ""
    @State private var removeConfirm = false
    @State private var initialized = false
    @State private var baseline: JSONRecord = [:]
    @State private var formError: String?
    @FocusState private var editingText: Bool
    private var fit: JSONRecord? { store.document.looks.first { $0.recordID == id } }
    var body: some View {
        if let fit {
            Form {
                Section {
                    FitPreview(pieces: fitPieces(fit, document: store.document)).frame(height: 250).listRowBackground(DayWearTheme.photo)
                }
                Section {
                    Button("Load into Your Fit") { store.loadFit(id); if store.error == nil { fitOpen = true } }
                }
                Section("Fit details") {
                    TextField("Name", text: $name).focused($editingText)
                    TextField("Notes", text: $note, axis: .vertical).lineLimit(3...8).focused($editingText).accessibilityIdentifier("fitNote")
                    Toggle("Favorite", isOn: Binding(get: { fit["favorite"]?.bool == true }, set: { store.patchFit(id, patch: ["favorite": .bool($0)]) }))
                    Button("Save details") {
                        do { try store.saveFitEdits(id, initial: baseline, edited: ["name": .string(name), "note": .string(note)]); if let current = self.fit { baseline = current } }
                        catch { formError = error.localizedDescription }
                    }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                Section("Pieces") {
                    ForEach(fitPieces(fit, document: store.document), id: \.recordID) { piece in
                        HStack(spacing: 12) { GarmentImage(asset: piece.imageAsset, category: piece.category, thumbnail: true).frame(width: 48, height: 56).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 6)); Text(piece.recordName).font(.subheadline) }
                    }
                }
                let frames = fit.array("frames").compactMap(\.object)
                if !frames.isEmpty {
                    Section("Saved generated views") {
                        ForEach(Array(frames.enumerated()), id: \.offset) { _, frame in
                            GarmentImage(asset: frame.string("url"), category: "Outfit").frame(height: 300).background(DayWearTheme.photo)
                        }
                        Text("Previously generated images. No new generation runs here.").font(.footnote).foregroundStyle(.secondary)
                    }
                }
                Section {
                    Button("Remove saved fit", role: .destructive) { removeConfirm = true }
                }
            }.navigationTitle(fit.recordName).navigationBarTitleDisplayMode(.inline)
                .scrollDismissesKeyboard(.interactively)
                .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Done") { editingText = false } } }
                .onAppear { if !initialized { name = fit.recordName; note = fit.string("note"); baseline = fit; initialized = true } }
                .alert("Details need review", isPresented: Binding(get: { formError != nil }, set: { if !$0 { formError = nil } })) {
                    Button("Keep editing", role: .cancel) { formError = nil }
                    Button("Reload latest details") { if let current = self.fit { name = current.recordName; note = current.string("note"); baseline = current }; formError = nil }
                } message: { Text(formError ?? "") }
                .confirmationDialog("Remove this saved fit?", isPresented: $removeConfirm, titleVisibility: .visible) {
                    Button("Remove saved fit", role: .destructive) { store.removeFit(id); dismiss() }
                } message: { Text("The clothing stays in your wardrobe. This fit removal will sync to your other devices.") }
        } else { EmptyMessage(title: "Fit no longer available", message: "Your other saved fits are unchanged.", symbol: "square.stack") }
    }
}
