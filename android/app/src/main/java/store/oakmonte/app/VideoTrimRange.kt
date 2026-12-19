package store.oakmonte.app

internal data class VideoTrimRange(
    val durationMs: Int,
    val startMs: Int = 0,
    val endMs: Int = durationMs,
) {
    private val minimumMs get() = minOf(250, durationMs)

    fun withStart(value: Int) = copy(startMs = value.coerceIn(0, endMs - minimumMs))
    fun withEnd(value: Int) = copy(endMs = value.coerceIn(startMs + minimumMs, durationMs))
}
