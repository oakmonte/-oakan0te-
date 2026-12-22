package store.oakmonte.app;

import static org.junit.Assert.assertEquals;

import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.FutureTask;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
@SdkSuppress(minSdkVersion = 30)
public class WebViewInsetsTest {
    private static final int STATUS = WindowInsetsCompat.Type.statusBars();
    private static final int NAVIGATION = WindowInsetsCompat.Type.navigationBars();
    private static final int CUTOUT = WindowInsetsCompat.Type.displayCutout();
    private static final int CAPTION = WindowInsetsCompat.Type.captionBar();
    private static final int KEYBOARD = WindowInsetsCompat.Type.ime();

    @Test
    public void reservesTheLargestTopInsetAndTheNavigationBar() throws Exception {
        onMainThread(() -> {
            View viewport = new View(InstrumentationRegistry.getInstrumentation().getTargetContext());
            WindowInsetsCompat portrait = new WindowInsetsCompat.Builder()
                .setInsets(STATUS, Insets.of(0, 24, 0, 0))
                .setInsets(CUTOUT, Insets.of(0, 38, 0, 0))
                .setInsets(NAVIGATION, Insets.of(0, 0, 0, 48))
                .setVisible(STATUS | CUTOUT | NAVIGATION, true)
                .build();

            WindowInsetsCompat forwarded = WebViewInsets.apply(viewport, portrait);
            assertEquals(Insets.of(0, 38, 0, 48), padding(viewport));
            assertEquals(Insets.NONE, forwarded.getInsets(STATUS | CUTOUT | NAVIGATION));
        });
    }

    @Test
    public void updatesForSideInsetsCaptionBarAndKeyboardDismissal() throws Exception {
        onMainThread(() -> {
            View viewport = new View(InstrumentationRegistry.getInstrumentation().getTargetContext());
            WindowInsetsCompat landscape = new WindowInsetsCompat.Builder()
                .setInsets(CAPTION, Insets.of(0, 28, 0, 0))
                .setInsets(CUTOUT, Insets.of(26, 0, 0, 0))
                .setInsets(NAVIGATION, Insets.of(0, 0, 42, 20))
                .setVisible(CAPTION | CUTOUT | NAVIGATION, true)
                .build();
            WindowInsetsCompat typing = new WindowInsetsCompat.Builder(landscape)
                .setInsets(KEYBOARD, Insets.of(0, 0, 0, 240))
                .setVisible(KEYBOARD, true)
                .build();

            WindowInsetsCompat forwarded = WebViewInsets.apply(viewport, typing);
            assertEquals(Insets.of(26, 28, 42, 240), padding(viewport));
            assertEquals(Insets.NONE, forwarded.getInsets(KEYBOARD));

            WebViewInsets.apply(viewport, landscape);
            assertEquals(Insets.of(26, 28, 42, 20), padding(viewport));
        });
    }

    private static void onMainThread(Runnable assertions) throws Exception {
        FutureTask<Void> test = new FutureTask<>(assertions, null);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(test);
        test.get();
    }

    private static Insets padding(View view) {
        return Insets.of(view.getPaddingLeft(), view.getPaddingTop(), view.getPaddingRight(), view.getPaddingBottom());
    }
}
