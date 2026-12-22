import UIKit
import VueNativeCore

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    // vue-native-meta-glasses:start
    // Meta AI returns through the app's URL scheme; the MetaGlasses module hands the URL to the
    // SDK. Cold start: posted after the root view controller exists, so the module is there.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        URLContexts.forEach { Self.postMetaGlassesUrl($0.url) }
    }

    static func postMetaGlassesUrl(_ url: URL) {
        NotificationCenter.default.post(
            name: Notification.Name("VueNativeMetaGlassesOpenURL"), object: nil, userInfo: ["url": url])
    }
    // vue-native-meta-glasses:end

    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = AppViewController()
        window.makeKeyAndVisible()
        self.window = window
        // vue-native-meta-glasses:cold-start
        if let url = connectionOptions.urlContexts.first?.url {
            DispatchQueue.main.async { Self.postMetaGlassesUrl(url) }
        }
    }
}

class AppViewController: VueNativeViewController {
    override var bundleName: String { "vue-native-bundle" }

    #if DEBUG
    /// Injected at build time from the DEV_SERVER_URL build setting, which
    /// `vue-native run ios --port` overrides on the xcodebuild command line.
    /// The Info.plist value is `$(DEV_SERVER_URL)`, so it expands to whatever
    /// the build was given; the literal fallback keeps hand-written hosts and
    /// projects scaffolded before this setting existed working.
    override var devServerURL: URL? {
        if let configured = Bundle.main.object(forInfoDictionaryKey: "VueNativeDevServerURL") as? String,
           !configured.isEmpty,
           let url = URL(string: configured) {
            return url
        }
        return URL(string: "ws://localhost:8174")
    }
    #endif
}
