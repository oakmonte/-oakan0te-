package store.oakmonte.app

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.io.IOException
import java.util.UUID
import store.oakmonte.app.VideoCaptureFiles.MAX_CAPTURE_BYTES

@CapacitorPlugin(
    name = "OakmonteVideoCapture",
    permissions = [Permission(alias = "camera", strings = [Manifest.permission.CAMERA])]
)
class VideoCapturePlugin : Plugin() {
    @Volatile
    private var activeId: String? = null

    @PluginMethod
    fun record(call: PluginCall) {
        if (activeId != null) {
            call.reject("The camera is already open.")
            return
        }
        activeId = UUID.randomUUID().toString()
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            launchCamera(call)
        } else {
            requestPermissionForAlias("camera", call, "cameraPermission")
        }
    }

    @PermissionCallback
    private fun cameraPermission(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            launchCamera(call)
        } else {
            activeId = null
            call.reject("Allow camera access in Oakmonte’s phone settings.", "PERMISSION_DENIED")
        }
    }

    private fun launchCamera(call: PluginCall) {
        val id = activeId ?: return call.reject("This camera request expired.")
        val output = VideoCaptureFiles.original(context, id)
        try {
            val captureDirectory = VideoCaptureFiles.directory(context)
            captureDirectory.mkdirs()
            val expiry = System.currentTimeMillis() - 24 * 60 * 60 * 1000
            captureDirectory.listFiles()?.filter { it.lastModified() < expiry }?.forEach { it.delete() }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", output)
            val intent = Intent(MediaStore.ACTION_VIDEO_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                putExtra(MediaStore.EXTRA_DURATION_LIMIT, (call.getInt("maxSeconds") ?: 60).coerceIn(1, 60))
                putExtra(MediaStore.EXTRA_SIZE_LIMIT, MAX_CAPTURE_BYTES)
                putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1)
                clipData = ClipData.newRawUri("Oakmonte video", uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            }
            startActivityForResult(call, intent, "cameraResult")
        } catch (error: Exception) {
            output.delete()
            activeId = null
            val message = if (error is ActivityNotFoundException) "This phone has no video camera app."
                else "Couldn’t open the camera."
            call.reject(message)
        }
    }

    @ActivityCallback
    private fun cameraResult(call: PluginCall?, result: ActivityResult) {
        bridge.execute {
            val id = activeId ?: return@execute
            val output = VideoCaptureFiles.original(context, id)
            var waitingForTrim = false
            try {
                if (call == null || result.resultCode != Activity.RESULT_OK) {
                    output.delete()
                    call?.resolve()
                    return@execute
                }
                // Some camera apps return a URI instead of writing EXTRA_OUTPUT.
                if (output.length() == 0L) {
                    val source = result.data?.data ?: throw IOException("Missing capture URI")
                    if (source.scheme != "content") throw IOException("Unexpected capture URI")
                    val input = context.contentResolver.openInputStream(source) ?: throw IOException("Missing capture")
                    input.use {
                        output.outputStream().use { target ->
                            val buffer = ByteArray(64 * 1024)
                            var total = 0L
                            while (true) {
                                val read = it.read(buffer)
                                if (read < 0) break
                                total += read
                                if (total > MAX_CAPTURE_BYTES) throw IOException("Capture too large")
                                target.write(buffer, 0, read)
                            }
                        }
                    }
                }
                if (output.length() !in 1L..MAX_CAPTURE_BYTES) throw IOException("Invalid capture size")
                if (call.getBoolean("offerTrim", false) == true) {
                    val trim = Intent(context, VideoTrimActivity::class.java)
                        .putExtra(VideoTrimActivity.CAPTURE_ID, id)
                    waitingForTrim = true
                    bridge.executeOnMainThread {
                        try {
                            startActivityForResult(call, trim, "trimResult")
                        } catch (error: RuntimeException) {
                            activeId = null
                            resolveVideo(call, id, output)
                        }
                    }
                } else {
                    resolveVideo(call, id, output)
                }
            } catch (error: Exception) {
                output.delete()
                call?.reject("Couldn’t read the video. Try recording a shorter clip.")
            } finally {
                if (!waitingForTrim) activeId = null
            }
        }
    }

    @ActivityCallback
    private fun trimResult(call: PluginCall?, result: ActivityResult) {
        bridge.execute {
            val id = activeId ?: return@execute
            activeId = null
            if (call == null) {
                VideoCaptureFiles.release(context, id)
                return@execute
            }
            val trimmed = VideoCaptureFiles.trimmed(context, id)
            if (result.resultCode == Activity.RESULT_OK && trimmed.length() in 1L..MAX_CAPTURE_BYTES) {
                resolveVideo(call, id, trimmed)
                return@execute
            }
            trimmed.delete()
            val original = VideoCaptureFiles.original(context, id)
            if (original.length() > 0L) {
                resolveVideo(call, id, original)
            } else {
                call.reject("This recording is no longer available.")
            }
        }
    }

    private fun resolveVideo(call: PluginCall, id: String, file: File) {
        call.resolve(JSObject().put("video", JSObject()
            .put("id", id).put("uri", Uri.fromFile(file).toString())
            .put("mimeType", "video/mp4")))
    }

    @PluginMethod
    fun release(call: PluginCall) {
        val id = call.getString("id")
        if (id != null && VideoCaptureFiles.isCaptureId(id) && id != activeId) {
            VideoCaptureFiles.release(context, id)
        }
        call.resolve()
    }
}

internal object VideoCaptureFiles {
    const val MAX_CAPTURE_BYTES = 150L * 1024 * 1024
    private val idPattern = Regex("[a-f0-9-]{36}")

    fun isCaptureId(id: String) = idPattern.matches(id)
    fun directory(context: Context) = File(context.cacheDir, "video-captures")
    fun original(context: Context, id: String) = File(directory(context), "$id.mp4")
    fun trimmed(context: Context, id: String) = File(directory(context), "$id-trim.mp4")
    fun release(context: Context, id: String) {
        original(context, id).delete()
        trimmed(context, id).delete()
    }
}
