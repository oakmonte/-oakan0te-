import UIKit
import WebKit

/// Lays the app out the way the installed web app is laid out on iPhone.
///
/// The site is built for apple-mobile-web-app-status-bar-style "default" (see __root.tsx):
/// iOS keeps the page below the status bar and paints that strip in the page's theme-color.
/// Most headers don't pad for env(safe-area-inset-top), because the web app never needed
/// them to. Capacitor draws its web view edge to edge, under the clock, so this container
/// pins the web view to the top safe area instead and colors the strip with the web view's
/// own `themeColor` (the active <meta name="theme-color">, light/dark pairs included).
/// The bottom stays edge to edge with env(safe-area-inset-bottom), exactly as in the web app.
final class AppRootViewController: UIViewController {
    let bridgeController = MainViewController()
    private var themeObservation: NSKeyValueObservation?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white

        addChild(bridgeController)
        let webContainer: UIView = bridgeController.view
        webContainer.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webContainer)
        NSLayoutConstraint.activate([
            webContainer.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webContainer.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        bridgeController.didMove(toParent: self)

        themeObservation = bridgeController.webView?.observe(\.themeColor, options: [.initial, .new]) { [weak self] webView, _ in
            let color = webView.themeColor
            DispatchQueue.main.async { self?.applyStrip(color) }
        }
    }

    private func applyStrip(_ color: UIColor?) {
        let strip = color ?? .white
        view.backgroundColor = strip
        // Dark clock on a light strip, light on a dark one (0.179: equal contrast, WCAG).
        bridgeController.setStatusBarStyle(Self.luminance(of: strip) > 0.179 ? .darkContent : .lightContent)
    }

    static func luminance(of color: UIColor) -> CGFloat {
        var red: CGFloat = 1, green: CGFloat = 1, blue: CGFloat = 1, alpha: CGFloat = 1
        guard color.getRed(&red, green: &green, blue: &blue, alpha: &alpha) else { return 1 }
        func linear(_ c: CGFloat) -> CGFloat { c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    // The bridge decides the status bar (Capacitor's SystemBars / setStatusBarStyle).
    override var childForStatusBarStyle: UIViewController? { bridgeController }
    override var childForStatusBarHidden: UIViewController? { bridgeController }
}
