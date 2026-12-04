import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // Built in code, with no storyboard behind it: Info.plist deliberately has no
        // UISceneStoryboardFile / UIMainStoryboardFile, which would make iOS build a second,
        // unused bridge (and a second web view loading the site) on every launch.
        window = UIWindow(windowScene: windowScene)
        // AppRootViewController keeps the page below the status bar, like the installed web app;
        // the Capacitor bridge (MainViewController) lives inside it.
        window?.rootViewController = AppRootViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    // Custom-scheme opens (store.oakmonte.app://...) and universal links reach the web page
    // through @capacitor/app's appUrlOpen event via these.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
