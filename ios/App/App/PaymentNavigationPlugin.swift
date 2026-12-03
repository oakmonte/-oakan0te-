import Foundation
import WebKit
import Capacitor

/// Keeps a Paystack payment inside the app, the iOS twin of Android's OakmonteWebViewClient.
///
/// capacitor.config.ts leaves allowNavigation empty on purpose: every host listed there also
/// gets the native bridge. Without this, Capacitor would send any top-level navigation off
/// oakmonte.store to Safari, so Paystack's checkout, and the bank's 3-D Secure page after it,
/// would open outside the app, and the payment would come back to Safari instead of the order.
///
/// A payment flow starts at a Paystack host and lasts until a navigation is back on our own
/// site. Inside it, every https page loads in the web view. Outside it, Capacitor's default
/// applies. Frames never reach this: Capacitor already lets them navigate in place.
@objc(PaymentNavigationPlugin)
public class PaymentNavigationPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PaymentNavigationPlugin"
    public let jsName = "OakmontePaymentNavigation"
    public let pluginMethods: [CAPPluginMethod] = []

    private var inPaymentFlow = false

    static func isPaystackHost(_ host: String) -> Bool {
        let host = host.lowercased()
        return ["paystack.com", "paystack.co"].contains { host == $0 || host.hasSuffix(".\($0)") }
    }

    override public func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        let topLevel = navigationAction.targetFrame == nil || navigationAction.targetFrame?.isMainFrame == true
        guard topLevel, let url = navigationAction.request.url, let host = url.host else { return nil }

        if let siteHost = bridge?.config.serverURL.host, host.lowercased() == siteHost.lowercased() {
            inPaymentFlow = false
            return nil
        }
        if Self.isPaystackHost(host) {
            inPaymentFlow = true
            return false // false = allow in the web view
        }
        if inPaymentFlow, url.scheme?.lowercased() == "https" {
            return false // the bank's 3-D Secure pages, on the way back to us
        }
        return nil
    }
}
