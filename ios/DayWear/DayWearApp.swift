import SwiftUI
import GoogleSignIn

@main
struct DayWearApp: App {
    @StateObject private var account = AccountSession()
    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(account)
                .preferredColorScheme(account.sampleMode ? (ProcessInfo.processInfo.arguments.contains("--daywear-dark") ? .dark : .light) : nil)
                .onOpenURL { url in
                    guard url.scheme?.hasPrefix("com.googleusercontent.apps.") == true else { return }
                    _ = GIDSignIn.sharedInstance.handle(url)
                }
        }
    }
}
