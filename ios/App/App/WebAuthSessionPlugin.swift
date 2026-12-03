import Foundation
import AuthenticationServices
import Capacitor

/// Runs a web sign-in (Google) in ASWebAuthenticationSession and hands back the URL it ended on.
///
/// Google refuses to sign anyone in inside a WKWebView ("disallowed_useragent"), so the round
/// trip happens in this system sheet instead. It shares Safari's cookies, so someone already
/// signed in to Google there gets one tap. When the flow redirects to `callbackScheme://...` the
/// sheet closes and this call resolves with that URL: there's no "Open in Oakmonte?" prompt, and
/// no other app can intercept the redirect. That's the difference from @capacitor/browser
/// (SFSafariViewController).
///
/// The sheet has Safari's storage, not the app's, so the nonce and state must stay in the
/// app's web view and get checked there once this returns.
@objc(WebAuthSessionPlugin)
public class WebAuthSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WebAuthSessionPlugin"
    public let jsName = "WebAuthSession"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise)
    ]

    /// Held while the sheet is up: the session is cancelled if nothing keeps it alive.
    private var session: ASWebAuthenticationSession?

    @objc func start(_ call: CAPPluginCall) {
        guard let urlString = call.getString("url"),
              let url = URL(string: urlString),
              url.scheme?.lowercased() == "https" else {
            call.reject("An https url is required.", "BAD_URL")
            return
        }
        guard let callbackScheme = call.getString("callbackScheme"), !callbackScheme.isEmpty else {
            call.reject("callbackScheme is required.", "BAD_SCHEME")
            return
        }
        // true skips iOS's "Oakmonte wants to use google.com to sign in" alert, but starts with
        // no Safari cookies, so the person has to type their Google password again.
        let ephemeral = call.getBool("ephemeral") ?? false

        DispatchQueue.main.async {
            if self.session != nil {
                call.reject("A sign-in is already open.", "BUSY")
                return
            }
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { [weak self] callbackURL, error in
                self?.session = nil
                if let callbackURL {
                    call.resolve(["url": callbackURL.absoluteString])
                } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                    call.reject("Sign-in was cancelled.", "CANCELED", error)
                } else {
                    call.reject("Sign-in didn't complete.", "FAILED", error)
                }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = ephemeral
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("Couldn't open the sign-in sheet.", "FAILED")
            }
        }
    }
}

extension WebAuthSessionPlugin: ASWebAuthenticationPresentationContextProviding {
    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        presentationWindow()
    }
}
