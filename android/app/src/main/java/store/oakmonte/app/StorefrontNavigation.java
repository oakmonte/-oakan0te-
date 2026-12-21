package store.oakmonte.app;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** Maps a public store link to the same storefront on the app's configured origin. */
final class StorefrontNavigation {
    private static final String STORE_SUFFIX = ".oakmonte.store";
    private static final Pattern HANDLE = Pattern.compile("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?");
    // Keep in step with src/lib/store-host.ts, which owns the public domain rules.
    private static final Set<String> RESERVED = new HashSet<>(Arrays.asList(
        "www", "app", "api", "cdn", "admin", "mail", "email", "staging", "test", "dev",
        "help", "support", "blog", "status", "shop", "store"
    ));

    private StorefrontNavigation() {}

    static String destination(String linkUrl, String appUrl) {
        if (appUrl == null) return null;

        try {
            URI link = new URI(linkUrl);
            URI app = new URI(appUrl);
            if (!isHttpsHost(link) || !isHttpsHost(app) || link.getHost().equalsIgnoreCase(app.getHost())) {
                return null;
            }
            if (link.getPort() != -1 && link.getPort() != 443) return null;

            String host = link.getHost().toLowerCase(Locale.ROOT);
            if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
            if (!host.endsWith(STORE_SUFFIX)) return null;
            String handle = host.substring(0, host.length() - STORE_SUFFIX.length());
            if (!HANDLE.matcher(handle).matches() || RESERVED.contains(handle)) return null;

            // Subdomains have their own cart, orders and auth sessions. Only move
            // the storefront itself across origins.
            String storefront = "/shop/" + handle;
            String path = link.getRawPath();
            if (!path.isEmpty() && !path.equals("/") && !path.equals(storefront) && !path.equals(storefront + "/")) {
                return null;
            }
            String query = link.getRawQuery() == null ? "" : "?" + link.getRawQuery();
            String fragment = link.getRawFragment() == null ? "" : "#" + link.getRawFragment();
            return app.getScheme() + "://" + app.getRawAuthority() + storefront + query + fragment;
        } catch (URISyntaxException error) {
            return null;
        }
    }

    private static boolean isHttpsHost(URI address) {
        return "https".equalsIgnoreCase(address.getScheme()) &&
            address.getHost() != null && address.getRawUserInfo() == null;
    }
}
