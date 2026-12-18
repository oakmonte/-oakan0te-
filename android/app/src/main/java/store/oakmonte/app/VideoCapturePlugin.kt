package store.oakmonte.app

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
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

@CapacitorPlugin(
    name = "OakmonteVideoCapture",
    permissions = [Permission(alias = "camera", strings = [Manifest.permission.CAMERA])]
)
class VideoCapturePlugin : Plugin() {
    @Volatile
    private var activeId: String? = null
    private val captureDirectory get() = File(context.cacheDir, "video-captures")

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
        val output = captureFile(id)
        try {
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
            val output = captureFile(id)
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
                call.resolve(JSObject().put("video", JSObject()
                    .put("id", id).put("uri", Uri.fromFile(output).toString())
                    .put("mimeType", "video/mp4")))
            } catch (error: Exception) {
                output.delete()
                call?.reject("Couldn’t read the video. Try recording a shorter clip.")
            } finally {
                activeId = null
            }
        }
    }

    @PluginMethod
    fun release(call: PluginCall) {
        val id = call.getString("id")
        if (id != null && ID_PATTERN.matches(id) && id != activeId) captureFile(id).delete()
        call.resolve()
    }

    private fun captureFile(id: String) = File(captureDirectory, "$id.mp4")

    private companion object {
        const val MAX_CAPTURE_BYTES = 150L * 1024 * 1024
        val ID_PATTERN = Regex("[a-f0-9-]{36}")
    }
}
