import Foundation
import WebKit
import Capacitor

/// Keeps Paystack payments and public storefront links inside the app, like Android's
/// OakmonteWebViewClient.
///
/// capacitor.config.ts leaves allowNavigation empty on purpose: every host listed there also
/// gets the native bridge. Without this, Capacitor would send any top-level navigation off
/// oakmonte.store to Safari, so Paystack's checkout, and the bank's 3-D Secure page after it,
/// would open outside the app, and the payment would come back to Safari instead of the order.
///
/// A payment flow starts at a Paystack host and lasts until a navigation is back on our own
/// site. Inside it, every https page loads in the web view. Outside it, Capacitor's default
/// applies. Frame navigations fall through to Capacitor.
@objc(PaymentNavigationPlugin)
public class PaymentNavigationPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PaymentNavigationPlugin"
    public let jsName = "OakmontePaymentNavigation"
    public let pluginMethods: [CAPPluginMethod] = []

    private var inPaymentFlow = false
    private static let storeSuffix = ".oakmonte.store"
    // Keep in step with src/lib/store-host.ts.
    private static let reservedSubdomains: Set<String> = [
        "www", "app", "api", "cdn", "admin", "mail", "email", "staging", "test", "dev",
        "help", "support", "blog", "status", "shop", "store",
    ]

    static func isPaystackHost(_ host: String) -> Bool {
        let host = host.lowercased()
        return ["paystack.com", "paystack.co"].contains { host == $0 || host.hasSuffix(".\($0)") }
    }

    static func storefrontDestination(_ url: URL, appURL: URL) -> URL? {
        guard let link = URLComponents(url: url, resolvingAgainstBaseURL: false),
              var destination = URLComponents(url: appURL, resolvingAgainstBaseURL: false),
              link.scheme?.lowercased() == "https",
              destination.scheme?.lowercased() == "https",
              link.user == nil, link.password == nil,
              destination.user == nil, destination.password == nil,
              link.port == nil || link.port == 443,
              let linkHost = link.host?.lowercased(),
              let appHost = destination.host?.lowercased(),
              linkHost != appHost else { return nil }

        let host = linkHost.hasSuffix(".") ? String(linkHost.dropLast()) : linkHost
        guard host.hasSuffix(storeSuffix) else { return nil }
        let handle = String(host.dropLast(storeSuffix.count))
        guard handle.range(of: "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", options: .regularExpression) != nil,
              !reservedSubdomains.contains(handle) else { return nil }

        // Keep the store's cart, orders and auth on their own origin.
        let storefront = "/shop/\(handle)"
        let path = link.percentEncodedPath
        guard path.isEmpty || path == "/" || path == storefront || path == storefront + "/" else { return nil }
        destination.percentEncodedPath = storefront
        destination.percentEncodedQuery = link.percentEncodedQuery
        destination.percentEncodedFragment = link.percentEncodedFragment
        return destination.url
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
        if navigationAction.request.httpMethod == "GET",
           let appURL = bridge?.config.serverURL,
           let destination = Self.storefrontDestination(url, appURL: appURL),
           let webView = bridge?.webView {
            // Cancel the old navigation before opening the page on our origin.
            DispatchQueue.main.async { [weak webView] in
                webView?.load(URLRequest(url: destination))
            }
            return true
        }
        return nil
    }
}
