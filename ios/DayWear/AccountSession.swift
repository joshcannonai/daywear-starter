import SwiftUI
import FirebaseCore
import FirebaseAuth
import GoogleSignIn

@MainActor
final class AccountSession: ObservableObject {
    @Published var uid: String?
    @Published var email: String?
    @Published var busy = false
    @Published var error: String?
    @Published var setupMessage: String?
    private var listener: AuthStateDidChangeListenerHandle?
    let sampleMode: Bool

    init() {
        #if DEBUG
        sampleMode = ProcessInfo.processInfo.arguments.contains("--daywear-sample")
        #else
        sampleMode = false
        #endif
        if sampleMode { uid = "sample-only"; email = "Sample workspace"; return }
        guard let path = Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist"),
              let options = FirebaseOptions(contentsOfFile: path),
              let projectID = options.projectID, !projectID.isEmpty,
              let clientID = options.clientID, !clientID.isEmpty else {
            setupMessage = "This installation needs its DayWear iPhone sign-in configuration. Your wardrobe stays in your existing private cloud account."
            return
        }
        let schemes = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]])?.flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] } ?? []
        let reversed = clientID.split(separator: ".").reversed().joined(separator: ".")
        guard schemes.contains(reversed) else {
            setupMessage = "The Google callback scheme needs to match this iPhone app configuration. No wardrobe data has been changed."
            return
        }
        if FirebaseApp.app() == nil { FirebaseApp.configure(options: options) }
        GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: clientID)
        listener = Auth.auth().addStateDidChangeListener { [weak self] _, user in
            Task { @MainActor in
                self?.uid = user?.uid
                self?.email = user?.email
            }
        }
    }

    func signIn() async {
        guard !busy, setupMessage == nil, !sampleMode else { return }
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive }),
              let root = scene.windows.first(where: \.isKeyWindow)?.rootViewController else {
            error = "The sign-in window is not ready. Try again."; return
        }
        var presenter = root
        while let presented = presenter.presentedViewController { presenter = presented }
        busy = true; error = nil
        defer { busy = false }
        do {
            let result = try await GIDSignIn.sharedInstance.signIn(withPresenting: presenter)
            guard let idToken = result.user.idToken?.tokenString else { throw NativeError.message("Google did not return a usable sign-in. Please try again.") }
            let credential = GoogleAuthProvider.credential(withIDToken: idToken, accessToken: result.user.accessToken.tokenString)
            _ = try await Auth.auth().signIn(with: credential)
        } catch { self.error = "Google sign-in did not finish. \(error.localizedDescription)" }
    }

    func token() async throws -> String {
        guard !sampleMode, let user = Auth.auth().currentUser, user.uid == uid else { throw NativeError.message("Sign in again to sync your wardrobe.") }
        return try await user.getIDToken()
    }

    @discardableResult
    func signOut() -> Bool {
        guard !sampleMode, FirebaseApp.app() != nil else { return false }
        do { try Auth.auth().signOut(); GIDSignIn.sharedInstance.signOut(); uid = nil; email = nil; return true }
        catch { self.error = "Sign-out did not finish. Try again."; return false }
    }
}

enum NativeError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let value) = self { return value }; return nil }
}
