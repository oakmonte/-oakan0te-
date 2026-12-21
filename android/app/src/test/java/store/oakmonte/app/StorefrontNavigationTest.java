package store.oakmonte.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class StorefrontNavigationTest {
    private static final String APP = "https://oakmonte.store";

    @Test
    public void opensStorefrontWithItsQueryAndAnchor() {
        assertEquals(
            APP + "/shop/ada-market?tab=messages&ref=a%2Bb#video",
            StorefrontNavigation.destination("https://Ada-Market.oakmonte.store/?tab=messages&ref=a%2Bb#video", APP)
        );
    }

    @Test
    public void opensStorefrontOnTheConfiguredPreview() {
        String preview = "https://oakmonte-preview.vercel.app";
        assertEquals(preview + "/shop/ada", StorefrontNavigation.destination("https://ada.oakmonte.store", preview));
        assertEquals(preview + "/shop/ada", StorefrontNavigation.destination("https://ada.oakmonte.store/shop/ada/", preview));
    }

    @Test
    public void leavesReservedAndExternalHostsAlone() {
        assertNull(StorefrontNavigation.destination("https://cdn.oakmonte.store/", APP));
        assertNull(StorefrontNavigation.destination("https://other.ada.oakmonte.store/", APP));
        assertNull(StorefrontNavigation.destination("https://example.com/", APP));
        assertNull(StorefrontNavigation.destination("http://ada.oakmonte.store/", APP));
        assertNull(StorefrontNavigation.destination("https://ada.oakmonte.store:8443/", APP));
    }

    @Test
    public void leavesCartAuthAndCrossStorePathsOnTheirOwnOrigin() {
        assertNull(StorefrontNavigation.destination("https://ada.oakmonte.store/cart", APP));
        assertNull(StorefrontNavigation.destination("https://ada.oakmonte.store/auth/callback", APP));
        assertNull(StorefrontNavigation.destination("https://ada.oakmonte.store/shop/other", APP));
        assertNull(StorefrontNavigation.destination("https://ada.oakmonte.store/", "https://ada.oakmonte.store"));
    }
}
