import SwiftUI

struct RootView: View {
    @EnvironmentObject private var account: AccountSession
    var body: some View {
        Group {
            if let uid = account.uid { MainWorkspace(account: account, uid: uid).id(uid) }
            else { WelcomeView() }
        }
        .tint(.primary)
    }
}

struct WelcomeView: View {
    @EnvironmentObject private var account: AccountSession
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            BrandMark()
            Spacer()
            Image(systemName: "tshirt").font(.system(size: 72, weight: .light)).accessibilityHidden(true)
            Text("Your wardrobe.\nReady for the day.").font(.largeTitle.bold()).fixedSize(horizontal: false, vertical: true)
            Text("Choose pieces you already own, build a fit, and keep your favorites close.").font(.title3).foregroundStyle(.secondary)
            if let setup = account.setupMessage {
                Label("Installation setup needed", systemImage: "wrench.and.screwdriver").font(.headline)
                Text(setup).foregroundStyle(.secondary)
            } else {
                Button { Task { await account.signIn() } } label: {
                    HStack { if account.busy { ProgressView() }; Text(account.busy ? "Opening Google" : "Continue with Google").frame(maxWidth: .infinity) }
                        .padding(.vertical, 10)
                }.buttonStyle(.borderedProminent).disabled(account.busy).accessibilityIdentifier("googleSignIn")
                Text("Your private wardrobe and saved fits use the same account as the website.").font(.footnote).foregroundStyle(.secondary)
            }
            if let error = account.error { Text(error).foregroundStyle(.red).font(.callout) }
            Spacer()
        }.padding(28).frame(maxWidth: .infinity, alignment: .leading).background(DayWearTheme.page(scheme))
    }
}

struct MainWorkspace: View {
    @StateObject private var store: WardrobeStore
    @EnvironmentObject private var account: AccountSession
    @Environment(\.scenePhase) private var phase
    @State private var tab = 0
    @State private var fitOpen = false
    @State private var settingsOpen = false

    init(account: AccountSession, uid: String) { _store = StateObject(wrappedValue: WardrobeStore(account: account, uid: uid)) }
    var body: some View {
        TabView(selection: $tab) {
            CollectionView(ownership: "owned", fitOpen: $fitOpen, settingsOpen: $settingsOpen)
                .tabItem { Label("Closet", systemImage: "tshirt") }.tag(0)
            CollectionView(ownership: "wishlist", fitOpen: $fitOpen, settingsOpen: $settingsOpen)
                .tabItem { Label("Wishlist", systemImage: "heart") }.tag(1)
            FitsView(fitOpen: $fitOpen, settingsOpen: $settingsOpen)
                .tabItem { Label("Fits", systemImage: "square.stack") }.tag(2)
        }
        .environmentObject(store)
        .sheet(isPresented: $fitOpen) { FitSheet().environmentObject(store) }
        .sheet(isPresented: $settingsOpen) { SettingsView().environmentObject(store).environmentObject(account) }
        .alert("DayWear needs attention", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
            Button("OK", role: .cancel) { store.error = nil }
        } message: { Text(store.error ?? "") }
        .sheet(isPresented: Binding(get: { !store.conflictPaths.isEmpty }, set: { _ in })) {
            NavigationStack {
                List {
                    Section { Text("Both devices changed these details. Unrelated changes will be kept, and a recovery copy is saved before resolving.") }
                    Section("Conflicting details") { ForEach(store.conflictPaths, id: \.self) { Text($0).font(.caption).textSelection(.enabled) } }
                    Section {
                        Button("Keep this iPhone's conflicting values") { store.resolve("local") }
                        Button("Keep cloud's conflicting values") { store.resolve("remote") }
                    }
                }.navigationTitle("Resolve sync conflict").interactiveDismissDisabled()
            }
        }
        .task {
            await store.sync()
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) } catch { break }
                if phase == .active { await store.sync() }
            }
        }
        .onChange(of: phase) { _, value in if value == .active { Task { await store.sync() } } }
        .onDisappear { store.stop() }
    }
}

struct CollectionView: View {
    let ownership: String
    @Binding var fitOpen: Bool
    @Binding var settingsOpen: Bool
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.colorScheme) private var scheme
    @State private var query = ""
    @State private var category = "All"
    @State private var importOpen = false
    @Environment(\.dynamicTypeSize) private var textSize
    private let categories = ["All", "Tops", "Layers", "Bottoms", "Shoes", "Accessories"]
    private var pieces: [JSONRecord] {
        store.document.garments.filter {
            ($0.string("wardrobeStatus").isEmpty ? "owned" : $0.string("wardrobeStatus")) == ownership &&
            (category == "All" || $0.category == category) &&
            (query.isEmpty || [$0.recordName, $0.string("brand"), $0.string("color"), $0.string("material"), $0.string("subtype")].joined(separator: " ").localizedCaseInsensitiveContains(query))
        }
    }
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    HStack {
                        Text("\(pieces.count) pieces").font(.subheadline).foregroundStyle(.secondary)
                        Spacer()
                        Menu {
                            Picker("Category", selection: $category) { ForEach(categories, id: \.self) { Text($0).tag($0) } }
                        } label: { Label(category == "All" ? "Filter" : category, systemImage: "line.3.horizontal.decrease").font(.subheadline.weight(.medium)).padding(.vertical, 8) }
                    }
                    if store.sampleMode { Label("Sample workspace", systemImage: "testtube.2").font(.caption).foregroundStyle(.secondary) }
                    if pieces.isEmpty {
                        EmptyMessage(title: query.isEmpty ? (ownership == "owned" ? "Your closet starts here" : "Keep an eye on something") : "No matching pieces", message: query.isEmpty ? "Add a garment photo, or check your private cloud connection in Settings." : "Try another search or category.", symbol: "tshirt").frame(minHeight: 300)
                    } else {
                        LazyVGrid(columns: textSize.isAccessibilitySize ? [GridItem(.flexible())] : [GridItem(.flexible(), spacing: 16), GridItem(.flexible(), spacing: 16)], alignment: .leading, spacing: 24) {
                            ForEach(pieces, id: \.recordID) { piece in GarmentCard(piece: piece) }
                        }
                    }
                }.padding(.horizontal, 16).padding(.bottom, 20)
            }
            .background(DayWearTheme.page(scheme))
            .navigationTitle(ownership == "owned" ? "My Closet" : "Wishlist")
            .searchable(text: $query, prompt: "Search your pieces")
            .refreshable { await store.sync() }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button { settingsOpen = true } label: { Image(systemName: "person.crop.circle") }.accessibilityLabel("Account and settings") }
                ToolbarItem(placement: .topBarTrailing) { Button { importOpen = true } label: { Image(systemName: "plus") }.accessibilityLabel("Add a piece") }
            }
            .safeAreaInset(edge: .bottom) {
                FitTray(open: $fitOpen)
            }
            .sheet(isPresented: $importOpen) { ImportView(ownership: ownership).environmentObject(store) }
        }
    }
}

struct GarmentCard: View {
    let piece: JSONRecord
    @EnvironmentObject private var store: WardrobeStore
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .bottomTrailing) {
                NavigationLink { GarmentDetail(id: piece.recordID) } label: {
                    GarmentImage(asset: piece.imageAsset, category: piece.category, thumbnail: true)
                        .frame(height: 192).padding(8).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 14))
                }.buttonStyle(.plain).accessibilityLabel("Details for \(piece.recordName)")
                Button { store.toggle(piece.recordID) } label: {
                    Image(systemName: store.selectedIDs.contains(piece.recordID) ? "checkmark" : "plus")
                        .font(.body.weight(.semibold)).frame(width: 44, height: 44)
                        .foregroundStyle(.primary).background(.regularMaterial, in: Circle())
                }.buttonStyle(.plain).padding(8).accessibilityLabel("\(store.selectedIDs.contains(piece.recordID) ? "Remove" : "Add") \(piece.recordName) \(store.selectedIDs.contains(piece.recordID) ? "from" : "to") Your Fit")
                    .accessibilityAddTraits(store.selectedIDs.contains(piece.recordID) ? .isSelected : [])
                    .accessibilityIdentifier("select-\(piece.recordID)")
            }
            Text(piece.recordName).font(.subheadline.weight(.medium)).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            Text([piece.string("brand"), piece.string("size")].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(2)
        }.accessibilityElement(children: .contain)
    }
}

struct FitTray: View {
    @Binding var open: Bool
    @EnvironmentObject private var store: WardrobeStore
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 12) {
                HStack(spacing: -6) {
                    ForEach(Array(store.selectedPieces.prefix(3)), id: \.recordID) { piece in
                        GarmentImage(asset: piece.imageAsset, category: piece.category, thumbnail: true).frame(width: 38, height: 42).background(DayWearTheme.photo).clipShape(RoundedRectangle(cornerRadius: 7))
                    }
                    if store.selectedPieces.isEmpty { Image(systemName: "square.stack").frame(width: 38, height: 42) }
                }.accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Your Fit").font(.subheadline.weight(.semibold))
                    Text(store.selectedPieces.isEmpty ? "Start with a piece you love" : "\(store.selectedPieces.count) selected pieces").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "chevron.up").font(.caption.weight(.semibold))
            }.padding(12).frame(minHeight: 64).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .background { if reduceTransparency { DayWearTheme.raised(scheme) } else { Rectangle().fill(.regularMaterial) } }
            .clipShape(RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(.primary.opacity(0.08)))
            .padding(.horizontal, 12).padding(.vertical, 6).accessibilityIdentifier("yourFitTray")
    }
}

struct SettingsView: View {
    @EnvironmentObject private var store: WardrobeStore
    @EnvironmentObject private var account: AccountSession
    @Environment(\.dismiss) private var dismiss
    @State private var signOutConfirm = false
    var body: some View {
        NavigationStack {
            Form {
                Section("Account") {
                    Text(account.email ?? "Google account")
                    if let error = account.error { Text(error).foregroundStyle(.red).font(.callout) }
                    Text(store.sampleMode ? "Sample session. Your real wardrobe is not connected." : "Your wardrobe is private to your signed-in DayWear account.").font(.footnote).foregroundStyle(.secondary)
                }
                Section("Cloud sync") {
                    LabeledContent("Pieces", value: "\(store.document.garments.count)")
                    LabeledContent("Saved fits", value: "\(store.document.looks.count)")
                    LabeledContent("Cloud revision", value: "\(store.revision)")
                    Text(store.status).font(.callout).accessibilityIdentifier("syncStatus")
                    if let cacheError = store.cacheError { Label(cacheError, systemImage: "exclamationmark.triangle").foregroundStyle(.red).font(.callout) }
                    Button { Task { await store.sync() } } label: { HStack { Text("Sync now"); if store.syncing { Spacer(); ProgressView() } } }.disabled(store.syncing || store.sampleMode)
                }
                Section("Images and privacy") {
                    Text("Garment photos keep their original colors in light and dark mode. Additional estimated views are labeled in Details. New photos are resized and stripped of photo metadata before upload.")
                    Text("Image generation is not enabled in this app.").font(.footnote).foregroundStyle(.secondary)
                }
                if !store.sampleMode { Section { Button("Sign out on this iPhone", role: .destructive) { signOutConfirm = true } } }
            }
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .confirmationDialog("Sign out on this iPhone?", isPresented: $signOutConfirm, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { store.persist(); if account.signOut() { store.stop(); dismiss() } }
            } message: { Text(store.isPending ? "Unsynced edits stay in this account's private cache. Sign back into the same account to finish syncing." : "Your cloud wardrobe and saved fits are kept.") }
        }
    }
}
