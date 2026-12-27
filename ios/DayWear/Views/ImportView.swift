import SwiftUI
import PhotosUI

struct ImportView: View {
    let ownership: String
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.dismiss) private var dismiss
    @State private var selection: PhotosPickerItem?
    @State private var preparedPhoto: PreparedPhoto?
    @State private var photoLoading = false
    @State private var selectionID = UUID()
    @State private var photoTask: Task<Void, Never>?
    @State private var preview: UIImage?
    @State private var name = ""
    @State private var category = "Tops"
    @State private var color = ""
    @State private var material = ""
    @State private var brand = ""
    @State private var size = ""
    @State private var collection = "owned"
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        NavigationStack {
            Form {
                Section("Garment photo") {
                    if let preview { Image(uiImage: preview).resizable().scaledToFit().frame(maxWidth: .infinity).frame(height: 240).listRowBackground(DayWearTheme.photo) }
                    PhotosPicker(selection: $selection, matching: .images, photoLibrary: .shared()) { Label(preparedPhoto == nil ? "Choose a garment photo" : "Choose another photo", systemImage: "photo.on.rectangle") }.disabled(busy)
                    if photoLoading { ProgressView("Preparing photo") }
                    Text("Choose a garment-only photo or screenshot. DayWear removes photo metadata and keeps a smaller cloud copy.").font(.footnote).foregroundStyle(.secondary)
                }
                Section("Details") {
                    TextField("Name", text: $name)
                    Picker("Collection", selection: $collection) { Text("My Closet").tag("owned"); Text("Wishlist").tag("wishlist") }
                    Picker("Category", selection: $category) { ForEach(["Tops", "Layers", "Bottoms", "Shoes", "Accessories"], id: \.self) { Text($0).tag($0) } }
                    TextField("Brand", text: $brand)
                    TextField("Color", text: $color)
                    TextField("Size", text: $size)
                    TextField("Material", text: $material)
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
                Section { Text("Nothing is uploaded until you tap Add piece. Your existing wardrobe and fits are kept.").font(.footnote).foregroundStyle(.secondary) }
            }.navigationTitle("Add a piece").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
                    ToolbarItem(placement: .confirmationAction) { Button { Task { await add() } } label: { if busy { ProgressView() } else { Text("Add piece") } }.disabled(preparedPhoto == nil || photoLoading || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy) }
                }
                .onAppear { collection = ownership }
                .onChange(of: selection) { _, selected in load(selected) }
                .onDisappear { photoTask?.cancel(); selectionID = UUID() }
                .interactiveDismissDisabled(busy)
        }
    }
    private func load(_ selected: PhotosPickerItem?) {
        photoTask?.cancel()
        let requestID = UUID(); selectionID = requestID
        preparedPhoto = nil; preview = nil; error = nil
        guard let selected else { photoLoading = false; return }
        photoLoading = true
        photoTask = Task {
            do {
                guard let data = try await selected.loadTransferable(type: Data.self) else { throw NativeError.message("The photo could not be loaded.") }
                try Task.checkCancellation()
                let prepared = try await Task.detached(priority: .userInitiated) { try PhotoPreparation.prepare(data: data) }.value
                try Task.checkCancellation()
                guard requestID == selectionID else { return }
                preparedPhoto = prepared; preview = UIImage(data: prepared.data); photoLoading = false
            } catch {
                guard !Task.isCancelled, requestID == selectionID else { return }
                photoLoading = false
                self.error = "That photo could not be opened. Choose a supported image below 32 MB."
            }
        }
    }
    private func add() async {
        guard let preparedPhoto, !photoLoading else { return }
        busy = true; error = nil
        defer { busy = false }
        do {
            try await store.importPhoto(prepared: preparedPhoto, name: name, category: category, material: material, color: color, ownership: collection, size: size, brand: brand)
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
