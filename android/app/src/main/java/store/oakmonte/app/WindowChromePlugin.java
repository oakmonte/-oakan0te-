package store.oakmonte.app;

import android.graphics.Color;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Paints the area around the inset WebView to match the page's theme. */
@CapacitorPlugin(name = "OakmonteWindowChrome")
public class WindowChromePlugin extends Plugin {
    @PluginMethod
    public void setBackground(PluginCall call) {
        String color = call.getString("color");
        if (color == null || !color.matches("#[0-9a-fA-F]{6}")) {
            call.reject("Expected a six-digit theme color.");
            return;
        }
        int background = Color.parseColor(color);
        bridge.executeOnMainThread(() -> {
            getActivity().getWindow().getDecorView().setBackgroundColor(background);
            call.resolve();
        });
    }
}
