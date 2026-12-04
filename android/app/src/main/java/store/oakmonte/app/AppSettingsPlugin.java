package store.oakmonte.app;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens this app's page in Android Settings.
 *
 * Once someone refuses the camera or microphone twice, Android stops asking,
 * and a WebView has no "site settings" to turn it back on the way Chrome does.
 * The camera, voice notes and barcode scanner offer this instead
 * (src/lib/native/settings.ts).
 *
 * JS: OakmonteSettings.open()
 */
@CapacitorPlugin(name = "OakmonteSettings")
public class AppSettingsPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't open settings", e);
        }
    }
}
