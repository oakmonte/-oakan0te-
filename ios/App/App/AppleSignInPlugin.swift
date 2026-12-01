import Foundation
import UIKit
import AuthenticationServices
import CryptoKit
import Capacitor

/// Native Sign in with Apple: the system sheet with Face ID, not Apple's web page.
///
/// The page calls `AppleSignIn.authorize({ nonce })` with a fresh random nonce and gets back an
/// identity token for Supabase's `signInWithIdToken`. Apple receives the nonce's SHA-256 and
/// writes it into the token; Supabase receives the raw nonce and checks the two match. It's the
/// same scheme signInWithGoogle uses in src/lib/auth.ts.
///
/// The token's audience is this app's bundle id (store.oakmonte.app), so Supabase's Apple
/// provider must list it under Client IDs next to the web Services ID (store.oakmonte.web). The
/// user id inside the token belongs to the Apple team, and the bundle id and the Services ID
/// have to share that team, or a person who signed in on the website arrives as a stranger.
@objc(AppleSignInPlugin)
public class AppleSignInPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppleSignInPlugin"
    public let jsName = "AppleSignIn"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise)
    ]

    /// The call waiting on Apple. Holding the controller too matters: ASAuthorizationController
    /// keeps only a weak reference to its delegate and nothing keeps the controller alive.
    private var pending: (call: CAPPluginCall, controller: ASAuthorizationController)?

    @objc func authorize(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce"), !nonce.isEmpty else {
            call.reject("A nonce is required.", "NONCE_MISSING")
            return
        }
        DispatchQueue.main.async {
            if let previous = self.pending {
                self.pending = nil
                previous.call.reject("Another Apple sign-in started.", "CANCELED")
            }
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.fullName, .email]
            request.nonce = Self.sha256Hex(nonce)

            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.pending = (call, controller)
            controller.performRequests()
        }
    }

    static func sha256Hex(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

extension AppleSignInPlugin: ASAuthorizationControllerDelegate {
    public func authorizationController(controller: ASAuthorizationController,
                                        didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let call = pending?.call else { return }
        pending = nil

        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let identityToken = String(data: tokenData, encoding: .utf8) else {
            call.reject("Apple didn't return an identity token.", "NO_TOKEN")
            return
        }

        var result: [String: Any] = [
            "identityToken": identityToken,
            "user": credential.user
        ]
        if let codeData = credential.authorizationCode,
           let code = String(data: codeData, encoding: .utf8) {
            result["authorizationCode"] = code
        }
        // Apple sends the name and email only the first time a person authorizes this team's
        // apps. Every later sign-in comes back without them; that is expected, not a bug.
        if let email = credential.email { result["email"] = email }
        if let givenName = credential.fullName?.givenName { result["givenName"] = givenName }
        if let familyName = credential.fullName?.familyName { result["familyName"] = familyName }
        call.resolve(result)
    }

    public func authorizationController(controller: ASAuthorizationController,
                                        didCompleteWithError error: Error) {
        guard let call = pending?.call else { return }
        pending = nil

        if (error as? ASAuthorizationError)?.code == .canceled {
            call.reject("Sign in with Apple was cancelled.", "CANCELED", error)
        } else {
            call.reject("Sign in with Apple didn't complete.", "FAILED", error)
        }
    }
}

extension AppleSignInPlugin: ASAuthorizationControllerPresentationContextProviding {
    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        presentationWindow()
    }
}

extension CAPPlugin {
    /// The window the bridge's web view sits in, for the system sheets these plugins present.
    func presentationWindow() -> UIWindow {
        if let window = bridge?.webView?.window {
            return window
        }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let window = scenes.first(where: { $0.activationState == .foregroundActive })?.keyWindow
            ?? scenes.first?.keyWindow {
            return window
        }
        return UIWindow()
    }
}
