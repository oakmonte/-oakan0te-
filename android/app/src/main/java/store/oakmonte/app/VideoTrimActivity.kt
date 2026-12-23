package store.oakmonte.app

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.graphics.Color
import android.net.Uri
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.VideoView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import java.io.File
import java.util.Locale
import store.oakmonte.app.VideoCaptureFiles.MAX_CAPTURE_BYTES

/** Edits the private camera file, then returns a separate MP4 to Capacitor. */
@UnstableApi
class VideoTrimActivity : AppCompatActivity() {
    private lateinit var source: File
    private lateinit var output: File
    private lateinit var video: VideoView
    private lateinit var startSlider: SeekBar
    private lateinit var endSlider: SeekBar
    private lateinit var startLabel: TextView
    private lateinit var endLabel: TextView
    private lateinit var status: TextView
    private lateinit var previewButton: Button
    private lateinit var exportButton: Button
    private lateinit var originalButton: Button
    private var range: VideoTrimRange? = null
    private var transformer: Transformer? = null
    private var keepExport = false
    private val main = Handler(Looper.getMainLooper())
    private val stopAtEnd = object : Runnable {
        override fun run() {
            val selected = range ?: return
            if (!video.isPlaying) return
            if (video.currentPosition >= selected.endMs) {
                resetPreview()
            } else {
                main.postDelayed(this, 40)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getStringExtra(CAPTURE_ID)
        if (id == null || !VideoCaptureFiles.isCaptureId(id)) {
            finish()
            return
        }
        source = VideoCaptureFiles.original(this, id)
        output = VideoCaptureFiles.trimmed(this, id)
        if (!source.isFile || source.length() == 0L) {
            finish()
            return
        }
        setContentView(buildContent())
        video.setOnPreparedListener { player ->
            val duration = player.duration
            if (duration <= 0) {
                status.text = "Couldn’t load this recording for trimming."
                return@setOnPreparedListener
            }
            if (range == null) {
                range = VideoTrimRange(duration)
                startSlider.max = duration
                endSlider.max = duration
                showRange()
            }
            resetPreview()
            updateControls()
        }
        video.setOnCompletionListener { resetPreview() }
        video.setOnErrorListener { _, _, _ ->
            range = null
            status.text = "Couldn’t preview this recording. You can use the original."
            updateControls()
            true
        }
        video.setVideoURI(Uri.fromFile(source))
        updateControls()
    }

    private fun buildContent(): View {
        val spacing = (16 * resources.displayMetrics.density).toInt()
        val pane = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(spacing, spacing, spacing, spacing)
        }
        ViewCompat.setOnApplyWindowInsetsListener(pane) { view, insets ->
            val system = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(spacing + system.left, spacing + system.top, spacing + system.right, spacing + system.bottom)
            insets
        }
        pane.addView(TextView(this).apply {
            text = "Trim video"
            textSize = 23f
            setPadding(0, 0, 0, spacing)
            ViewCompat.setAccessibilityHeading(this, true)
        })
        val previewPane = android.widget.FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        video = VideoView(this)
        previewPane.addView(video, android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.CENTER,
        ))
        pane.addView(previewPane, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        previewButton = Button(this).apply {
            text = "Preview selection"
            setOnClickListener { togglePreview() }
        }
        pane.addView(previewButton)
        startLabel = TextView(this)
        pane.addView(startLabel)
        startSlider = slider(isStart = true)
        pane.addView(startSlider)
        endLabel = TextView(this)
        pane.addView(endLabel)
        endSlider = slider(isStart = false)
        pane.addView(endSlider)
        status = TextView(this).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            text = "Loading recording…"
        }
        pane.addView(status)

        val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        originalButton = Button(this).apply {
            text = "Use original"
            setOnClickListener { finish() }
        }
        exportButton = Button(this).apply {
            text = "Use trimmed video"
            setOnClickListener { export() }
        }
        buttons.addView(originalButton, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        buttons.addView(exportButton, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        pane.addView(buttons)
        return pane
    }

    private fun slider(isStart: Boolean) = SeekBar(this).apply {
        setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(slider: SeekBar, value: Int, fromUser: Boolean) {
                if (!fromUser) return
                val previous = range ?: return
                range = if (isStart) previous.withStart(value) else previous.withEnd(value)
                showRange()
                pausePreview()
                val selected = range ?: return
                video.seekTo(if (isStart) selected.startMs else (selected.endMs - 1).coerceAtLeast(selected.startMs))
            }

            override fun onStartTrackingTouch(slider: SeekBar) {}
            override fun onStopTrackingTouch(slider: SeekBar) {}
        })
    }

    private fun showRange() {
        val selected = range ?: return
        startSlider.progress = selected.startMs
        endSlider.progress = selected.endMs
        startLabel.text = "Start ${seconds(selected.startMs)}"
        endLabel.text = "End ${seconds(selected.endMs)}"
        startSlider.contentDescription = startLabel.text
        endSlider.contentDescription = endLabel.text
        status.text = "${seconds(selected.endMs - selected.startMs)} selected"
    }

    private fun pausePreview() {
        main.removeCallbacks(stopAtEnd)
        video.pause()
        previewButton.text = "Preview selection"
    }

    private fun resetPreview() {
        pausePreview()
        range?.let { video.seekTo(it.startMs) }
    }

    private fun togglePreview() {
        val selected = range ?: return
        if (video.isPlaying) {
            pausePreview()
            return
        }
        video.seekTo(selected.startMs)
        video.start()
        previewButton.text = "Pause"
        main.postDelayed(stopAtEnd, 40)
    }

    private fun export() {
        val selected = range ?: return
        if (transformer != null) return
        pausePreview()
        output.delete()

        val clipping = MediaItem.ClippingConfiguration.Builder()
            .setStartPositionMs(selected.startMs.toLong())
        if (selected.endMs < selected.durationMs) clipping.setEndPositionMs(selected.endMs.toLong())
        val media = MediaItem.Builder().setUri(Uri.fromFile(source))
            .setClippingConfiguration(clipping.build()).build()
        val listener = object : Transformer.Listener {
            override fun onCompleted(composition: Composition, result: ExportResult) {
                transformer = null
                if (output.length() !in 1L..MAX_CAPTURE_BYTES) {
                    exportFailed()
                    return
                }
                keepExport = true
                setResult(RESULT_OK)
                finish()
            }

            override fun onError(composition: Composition, result: ExportResult, exception: ExportException) {
                exportFailed()
            }
        }
        try {
            val export = Transformer.Builder(this)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                .addListener(listener)
                .build()
            transformer = export
            status.text = "Exporting video…"
            updateControls()
            export.start(EditedMediaItem.Builder(media).build(), output.path)
        } catch (error: RuntimeException) {
            exportFailed()
        }
    }

    private fun exportFailed() {
        transformer = null
        output.delete()
        status.text = "Couldn’t export this clip. Try again or use the original."
        updateControls()
    }

    private fun updateControls() {
        val editable = range != null && transformer == null
        startSlider.isEnabled = editable
        endSlider.isEnabled = editable
        previewButton.isEnabled = editable
        exportButton.isEnabled = editable
        originalButton.isEnabled = transformer == null
    }

    override fun onPause() {
        if (::video.isInitialized) pausePreview()
        super.onPause()
    }

    override fun onDestroy() {
        transformer?.cancel()
        if (::video.isInitialized) video.stopPlayback()
        if (::output.isInitialized && !keepExport) output.delete()
        super.onDestroy()
    }

    private fun seconds(milliseconds: Int) = String.format(Locale.getDefault(), "%.1f s", milliseconds / 1000.0)

    companion object {
        const val CAPTURE_ID = "captureId"
    }
}
