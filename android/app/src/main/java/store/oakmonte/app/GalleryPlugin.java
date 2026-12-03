package store.oakmonte.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * "Save to phone" for photos and videos made in the app.
 *
 * A web page can only save through a download or the share sheet; a WebView
 * has neither a download manager nor Chrome's share sheet. This copies a file
 * the page has already written to the app's cache (via @capacitor/filesystem)
 * into the phone's gallery, under Pictures/Oakmonte or Movies/Oakmonte.
 *
 * Android 10+ only: from there MediaStore lets an app add its own media with
 * no storage permission, which keeps the app clear of Google Play's photo and
 * video permission declarations. Older phones get "unavailable" and the page
 * falls back to the share sheet (src/lib/native/save-file.ts).
 *
 * JS: OakmonteGallery.save({ path, fileName, mimeType }) -> { uri }
 */
@CapacitorPlugin(name = "OakmonteGallery")
public class GalleryPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String path = call.getString("path");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType");
        if (path == null || fileName == null || mimeType == null) {
            call.reject("path, fileName and mimeType are required");
            return;
        }
        boolean video = mimeType.startsWith("video/");
        if (!video && !mimeType.startsWith("image/")) {
            call.reject("Only photos and videos can be saved to the gallery");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.unavailable("Saving to the gallery needs Android 10 or later");
            return;
        }

        getBridge()
            .execute(() -> {
                File source;
                try {
                    source = cacheFile(path);
                } catch (Exception e) {
                    call.reject("Only files in the app's cache can be saved", e);
                    return;
                }

                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                values.put(
                    MediaStore.MediaColumns.RELATIVE_PATH,
                    (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES) + "/Oakmonte"
                );
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri collection = video
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);

                Uri item = resolver.insert(collection, values);
                if (item == null) {
                    call.reject("Couldn't add the file to the gallery");
                    return;
                }
                try (InputStream in = new FileInputStream(source); OutputStream out = resolver.openOutputStream(item)) {
                    if (out == null) throw new IllegalStateException("No output stream");
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                } catch (Exception e) {
                    resolver.delete(item, null, null);
                    call.reject("Couldn't save to the gallery", e);
                    return;
                }

                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(item, done, null, null);

                JSObject result = new JSObject();
                result.put("uri", item.toString());
                call.resolve(result);
            });
    }

    /** The page may only hand over files it wrote to the cache, never other app data. */
    private File cacheFile(String path) throws Exception {
        String filePath = path.startsWith("file:") ? Uri.parse(path).getPath() : path;
        if (filePath == null) throw new IllegalArgumentException("No path");
        File file = new File(filePath).getCanonicalFile();
        String cache = getContext().getCacheDir().getCanonicalPath() + File.separator;
        if (!file.getPath().startsWith(cache) || !file.isFile()) {
            throw new SecurityException("Not a cache file: " + path);
        }
        return file;
    }
}
