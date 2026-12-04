import UIKit
import Capacitor

/// `OakmonteSettings.open()`: opens this app's page in the Settings app, where camera,
/// microphone, photos, location and notification permissions are switched back on.
/// The iOS half of android/.../AppSettingsPlugin.java, called from src/lib/native/settings.ts.
@objc(AppSettingsPlugin)
public class AppSettingsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppSettingsPlugin"
    public let jsName = "OakmonteSettings"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)
    ]

    @objc func open(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("Settings can't be opened.", "UNAVAILABLE")
                return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                opened ? call.resolve() : call.reject("Settings can't be opened.", "UNAVAILABLE")
            }
        }
    }
}
