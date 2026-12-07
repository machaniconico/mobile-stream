package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AndroidCaptionPlaybackTest {
    @Test
    fun `expires caption stages without a scene update`() {
        val playback = AndroidCaptionPlayback(
            listOf(
                AndroidCaptionPlayback.Stage(8_000L, "first\nsecond"),
                AndroidCaptionPlayback.Stage(9_500L, "second")
            ),
            "fallback"
        )

        assertEquals("first\nsecond", playback.frameAt(7_999L))
        assertEquals("second", playback.frameAt(8_000L))
        assertEquals("second", playback.frameAt(9_499L))
        assertEquals("fallback", playback.frameAt(9_500L))
    }

    @Test
    fun `can be blank when the last cue has expired`() {
        val playback = AndroidCaptionPlayback(
            listOf(AndroidCaptionPlayback.Stage(8_000L, "caption")),
            null
        )
        assertEquals("caption", playback.firstAvailableFrame)
        assertNull(playback.frameAt(12_000L))
    }
}
