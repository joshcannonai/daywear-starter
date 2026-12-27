import SwiftUI

struct GarmentDetail: View {
    let id: String
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.colorScheme) private var scheme
    @State private var angle = 0.0
    @State private var editing = false
    private var piece: JSONRecord? { store.document.garments.first { $0.recordID == id } }
    private let names = ["Front", "Front right", "Right", "Back right", "Back", "Back left", "Left", "Front left"]
    private func views(_ piece: JSONRecord) -> [(name: String, asset: String?, estimated: Bool)] {
        let extended = piece["rotation16Images"]?.object ?? [:]
        let count = extended.isEmpty ? 8 : 16
        let anchors = piece["angleImages"]?.object ?? [:]
        return (0..<count).map { index in
            let anchor = count == 16 ? (index.isMultiple(of: 2) ? index / 2 : -1) : index
            let explicit = extended[String(index)]?.string
            let fallback = anchors[String(anchor)]?.string ?? (anchor == 0 ? piece.imageAsset : anchor == 4 ? piece["backImage"]?.string : nil)
            let name = count == 8 ? names[index] : index.isMultiple(of: 2) ? names[index / 2] : String(format: "%.1f degrees", Double(index) * 22.5)
            let estimated = explicit != nil ? piece["estimatedRotation16"]?.bool != false : anchors[String(anchor)] != nil && piece["estimatedAngles"]?.bool == true
            return (name, explicit ?? fallback, estimated)
        }
    }
    var body: some View {
        if let piece {
            let sequence = views(piece)
            let index = min(max(Int(angle), 0), sequence.count - 1)
            let view = sequence[index]
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(spacing: 12) {
                        if let asset = view.asset {
                            GarmentImage(asset: asset, category: piece.category).frame(height: 330).padding(20).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 18))
                        } else {
                            EmptyMessage(title: "View not available", message: "This angle has not been photographed or prepared.", symbol: "photo").frame(height: 330).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 18))
                        }
                        HStack { Text(view.name).font(.subheadline.weight(.medium)); Spacer(); if view.estimated { Text("AI estimated view").font(.caption).foregroundStyle(.secondary) } }
                        Slider(value: $angle, in: 0...Double(sequence.count - 1), step: 1).accessibilityLabel("Garment angle").accessibilityValue(view.name)
                        Text("\(sequence.filter { $0.asset != nil }.count) available views. Missing angles stay empty.").font(.caption).foregroundStyle(.secondary)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(piece.recordName).font(.title2.weight(.semibold))
                        Text([piece.string("brand"), piece.category, piece.string("color")].filter { !$0.isEmpty }.joined(separator: " · ")).foregroundStyle(.secondary)
                    }
                    Button { store.toggle(id) } label: { Label(store.selectedIDs.contains(id) ? "Remove from Your Fit" : "Add to Your Fit", systemImage: store.selectedIDs.contains(id) ? "checkmark" : "plus").frame(maxWidth: .infinity).padding(.vertical, 8) }.buttonStyle(.borderedProminent)
                    VStack(spacing: 12) {
                        LabeledContent("Collection", value: piece.string("wardrobeStatus") == "wishlist" ? "Wishlist" : "My Closet")
                        LabeledContent("Size", value: piece.string("size").isEmpty ? "Not recorded" : piece.string("size"))
                        LabeledContent("Material", value: piece.string("material").isEmpty ? "Not recorded" : piece.string("material"))
                        if !piece.string("purchasedAt").isEmpty { LabeledContent("Purchased", value: piece.string("purchasedAt")) }
                    }.font(.subheadline)
                    if !piece.string("sourceView").isEmpty { Text(piece.string("sourceView")).font(.footnote).foregroundStyle(.secondary) }
                    if let url = URL(string: piece.string("sourceUrl")), ["http", "https"].contains(url.scheme ?? "") { Link("View original listing", destination: url) }
                    let references = piece.array("retailerImages").compactMap(\.object)
                    if !references.isEmpty {
                        Text("Retailer references").font(.headline)
                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())]) {
                            ForEach(Array(references.enumerated()), id: \.offset) { _, reference in
                                VStack { GarmentImage(asset: reference.string("image"), category: piece.category).frame(height: 120).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 10)); Text(reference.string("view")).font(.caption) }
                            }
                        }
                    }
                }.padding(16)
            }.background(DayWearTheme.page(scheme)).navigationTitle("Piece details").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Edit") { editing = true } } }
                .sheet(isPresented: $editing) { GarmentEdit(piece: piece).environmentObject(store) }
        } else { EmptyMessage(title: "Piece no longer available", message: "Go back to your collection to choose another piece.", symbol: "tshirt") }
    }
}

struct GarmentEdit: View {
    let piece: JSONRecord
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.dismiss) private var dismiss
    @State private var size: String
    @State private var material: String
    @State private var ownership: String
    @State private var hasPurchaseDate: Bool
    @State private var purchaseDate: Date
    @State private var baseline: JSONRecord
    @State private var formError: String?
    init(piece: JSONRecord) {
        self.piece = piece
        _baseline = State(initialValue: piece)
        _size = State(initialValue: piece.string("size"))
        _material = State(initialValue: piece.string("material"))
        _ownership = State(initialValue: piece.string("wardrobeStatus") == "wishlist" ? "wishlist" : "owned")
        let date = PurchaseDate.parse(piece.string("purchasedAt"))
        _hasPurchaseDate = State(initialValue: date != nil)
        _purchaseDate = State(initialValue: date ?? Date())
    }
    var body: some View {
        NavigationStack {
            Form {
                Section(piece.recordName) {
                    Picker("Collection", selection: $ownership) { Text("My Closet").tag("owned"); Text("Wishlist").tag("wishlist") }
                    TextField("Size", text: $size)
                    TextField("Material", text: $material)
                    Toggle("Purchase date known", isOn: $hasPurchaseDate)
                    if hasPurchaseDate {
                        DatePicker("Purchased", selection: $purchaseDate, displayedComponents: .date)
                            .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)
                    }
                    if !PurchaseDate.isValid(baseline.string("purchasedAt")) {
                        Text("The existing purchase detail is retained unless you choose a date.").font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }.navigationTitle("Edit piece").navigationBarTitleDisplayMode(.inline)
                .scrollDismissesKeyboard(.interactively)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Save") {
                        var patch: JSONRecord = ["size": .string(size), "material": .string(material), "wardrobeStatus": .string(ownership)]
                        let originalDate = PurchaseDate.parse(baseline.string("purchasedAt"))
                        let dateWasEdited = hasPurchaseDate != (originalDate != nil) || (hasPurchaseDate && PurchaseDate.format(purchaseDate) != baseline.string("purchasedAt"))
                        if dateWasEdited || PurchaseDate.isValid(baseline.string("purchasedAt")) { patch["purchasedAt"] = .string(hasPurchaseDate ? PurchaseDate.format(purchaseDate) : "") }
                        do { try store.saveGarmentEdits(piece.recordID, initial: baseline, edited: patch); dismiss() }
                        catch { formError = error.localizedDescription }
                    } }
                }
                .alert("Details need review", isPresented: Binding(get: { formError != nil }, set: { if !$0 { formError = nil } })) {
                    Button("Keep editing", role: .cancel) { formError = nil }
                    Button("Reload latest details") {
                        if let current = store.document.garments.first(where: { $0.recordID == piece.recordID }) {
                            baseline = current; size = current.string("size"); material = current.string("material")
                            ownership = current.string("wardrobeStatus") == "wishlist" ? "wishlist" : "owned"
                            let date = PurchaseDate.parse(current.string("purchasedAt"))
                            hasPurchaseDate = date != nil; purchaseDate = date ?? Date()
                        }
                        formError = nil
                    }
                } message: { Text(formError ?? "") }
        }
    }
}
