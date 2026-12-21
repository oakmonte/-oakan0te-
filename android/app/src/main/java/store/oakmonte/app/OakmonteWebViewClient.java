package store.oakmonte.app;

import android.graphics.Bitmap;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.util.Locale;

/**
 * Capacitor's navigation rules adapted for a live website.
 *
 * Capacitor sends every navigation to a host other than oakmonte.store out to
 * the phone's browser, and swaps any page that fails for the bundled offline
 * page. Both are right for external links and a dead connection, and wrong in
 * four places:
 *
 * 1. Frames. Capacitor applies the rule to iframes too, so an embed or a card
 *    payment's 3-D Secure step navigating inside its own frame would be thrown
 *    out to Chrome. Frames now navigate in place, as in a browser.
 *
 * 2. Paystack. Checkout sends the whole page to checkout.paystack.com, which
 *    may pass the buyer through their bank's 3-D Secure pages before returning
 *    to the order page. Opened in Chrome, the buyer would pay and land on the
 *    website instead of back in the app. So from the moment a page goes to
 *    Paystack until it is back on our own host, every page loads in the app.
 *    Not done through server.allowNavigation: Capacitor also grants every host
 *    listed there the native bridge, and payment pages have no business
 *    calling native code.
 *
 * 3. HTTP errors. A 404 or 500 from the site is a real page (the site's own
 *    "not found"); only failing to reach the site at all is "offline", which
 *    onReceivedError still handles. The only WebViewListener in the app
 *    (Capacitor's SystemBars) doesn't listen for HTTP errors, so nothing is
 *    lost by not forwarding them.
 *
 * 4. Oakmonte storefronts. An HTTPS store link opens the matching /shop page
 *    on the app's own origin, so the store stays in the app.
 */
class OakmonteWebViewClient extends BridgeWebViewClient {

    private final String appHost;
    private final String appUrl;
    private boolean inPaymentFlow = false;

    OakmonteWebViewClient(Bridge bridge) {
        super(bridge);
        this.appHost = bridge.getHost();
        this.appUrl = bridge.getServerUrl();
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String scheme = url.getScheme();
        boolean web = "https".equals(scheme) || "http".equals(scheme);

        if (web && !request.isForMainFrame()) {
            return false;
        }
        if (web) {
            String host = url.getHost();
            if (isPaymentHost(host)) {
                inPaymentFlow = true;
                return false;
            }
            if (isAppHost(host)) {
                inPaymentFlow = false;
            } else if (inPaymentFlow) {
                return false;
            } else if ("GET".equals(request.getMethod())) {
                String storefront = StorefrontNavigation.destination(url.toString(), appUrl);
                if (storefront != null) {
                    view.loadUrl(storefront);
                    return true;
                }
            }
        }
        return super.shouldOverrideUrlLoading(view, request);
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        super.onPageStarted(view, url, favicon);
        // Back/forward never passes through shouldOverrideUrlLoading, so a
        // buyer who backs out of checkout is caught here instead.
        if (url != null && isAppHost(Uri.parse(url).getHost())) {
            inPaymentFlow = false;
        }
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
        // Deliberately not super: see 3 above.
    }

    private boolean isAppHost(String host) {
        return host != null && host.equalsIgnoreCase(appHost);
    }

    static boolean isPaymentHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.equals("paystack.com") || h.endsWith(".paystack.com") || h.equals("paystack.co") || h.endsWith(".paystack.co");
    }
}
