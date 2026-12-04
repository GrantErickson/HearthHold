import UIKit
import WebKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = GameViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

/// Capacitor's web view, plus one thing the game can't find out by itself: whether this is a TestFlight install.
/// TestFlight (and Xcode) installs carry a sandbox receipt; App Store installs never do. The game reads
/// window.hearthholdChannel to show the testers' Skip ahead panel (src/insider.ts) and to tag their play stats apart
/// from players' (src/stats.ts). Local only: no network, no StoreKit call.
class GameViewController: CAPBridgeViewController {
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        if Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" {
            let script = WKUserScript(source: "window.hearthholdChannel = 'testflight';",
                                      injectionTime: .atDocumentStart,
                                      forMainFrameOnly: true)
            configuration.userContentController.addUserScript(script)
        }
        return configuration
    }
}
