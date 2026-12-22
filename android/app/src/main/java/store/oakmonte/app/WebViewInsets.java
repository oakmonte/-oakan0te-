package store.oakmonte.app;

import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

/** Keeps the entire Capacitor viewport inside the usable part of the Android window. */
final class WebViewInsets {
    private static final int OCCLUSIONS =
        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime();

    private WebViewInsets() {}

    static void install(Window window) {
        WindowCompat.enableEdgeToEdge(window);
        View decor = window.getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, WebViewInsets::apply);
        ViewCompat.requestApplyInsets(decor);
    }

    static WindowInsetsCompat apply(View view, WindowInsetsCompat insets) {
        // Android takes the maximum obstruction per edge. A keyboard and
        // navigation bar on the same edge should resize the app only once.
        Insets safe = insets.getInsets(OCCLUSIONS);
        view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
        // Deliver every update downstream, with the already-applied insets
        // zeroed so the WebView cannot reserve the same space a second time.
        return new WindowInsetsCompat.Builder(insets).setInsets(OCCLUSIONS, Insets.NONE).build();
    }
}
