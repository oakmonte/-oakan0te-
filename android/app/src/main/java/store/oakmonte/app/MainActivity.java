package store.oakmonte.app;

import android.os.Bundle;
import android.webkit.WebSettings;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;

/**
 * The app is https://oakmonte.store in a WebView (see capacitor.config.ts).
 * Everything here exists to make that WebView behave like the browser tab the
 * site was built for; product behaviour belongs in the web code, behind
 * isNativeApp().
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins register before super.onCreate, which starts the bridge.
        registerPlugin(WindowChromePlugin.class);
        registerPlugin(GalleryPlugin.class);
        registerPlugin(AppSettingsPlugin.class);
        registerPlugin(VideoCapturePlugin.class);
        super.onCreate(savedInstanceState);

        bridge.setWebViewClient(new OakmonteWebViewClient(bridge));
        WebViewInsets.install(getWindow());

        // Passkeys (WebAuthn) inside the WebView, answered by the phone's
        // credential manager for oakmonte.store. Android only allows it for an
        // app that public/.well-known/assetlinks.json vouches for (the
        // get_login_creds relation), so the fingerprints there must include
        // whichever key signed this build. Without that, the site's
        // isPasskeySupported() still says no and the passkey UI stays hidden.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettings settings = bridge.getWebView().getSettings();
            WebSettingsCompat.setWebAuthenticationSupport(settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP);
        }
    }
}
