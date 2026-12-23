import UIKit
import WebKit
import Capacitor

/// The app's root view controller: Capacitor's bridge plus the plugins that live in this app
/// target rather than on npm (AppleSignInPlugin, WebAuthSessionPlugin,
/// GalleryPlugin, PaymentNavigationPlugin).
///
/// Camera and microphone need nothing here. Capacitor's web view delegate grants the page's
/// getUserMedia request itself, so the only prompt is iOS's own (Info.plist's
/// NSCameraUsageDescription), asked once and remembered. Safari asks again on every visit.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppleSignInPlugin())
        bridge?.registerPluginInstance(WebAuthSessionPlugin())
        bridge?.registerPluginInstance(GalleryPlugin())
        bridge?.registerPluginInstance(PaymentNavigationPlugin())
        bridge?.registerPluginInstance(AppSettingsPlugin())
        bridge?.registerPluginInstance(VideoCapturePlugin())
        bridge?.registerPluginInstance(PhotoCreatePlugin())
        bridge?.registerPluginInstance(BackgroundVideoUploadPlugin())

        // Swiping in from the left edge goes back, as it does in Safari and in the installed
        // web app. use-overlay-history.ts depends on it: every sheet pushes a history entry so
        // that this gesture closes the sheet instead of leaving the page.
        webView?.allowsBackForwardNavigationGestures = true
    }
}
