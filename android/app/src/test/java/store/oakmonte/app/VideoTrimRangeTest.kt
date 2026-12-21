package store.oakmonte.app

import org.junit.Assert.assertEquals
import org.junit.Test

class VideoTrimRangeTest {
    @Test
    fun handlesCannotCross() {
        val range = VideoTrimRange(5_000).withStart(2_000).withEnd(1_000)
        assertEquals(2_000, range.startMs)
        assertEquals(2_250, range.endMs)
        assertEquals(2_000, range.withStart(4_000).startMs)
    }

    @Test
    fun selectionStaysInsideTheRecording() {
        val range = VideoTrimRange(3_200).withStart(-1).withEnd(9_000)
        assertEquals(0, range.startMs)
        assertEquals(3_200, range.endMs)
    }

    @Test
    fun aShortRecordingCanStillBeUsed() {
        val range = VideoTrimRange(120).withStart(90).withEnd(10)
        assertEquals(0, range.startMs)
        assertEquals(120, range.endMs)
    }
}
