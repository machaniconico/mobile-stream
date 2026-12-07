package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class LiveCasterEncoderInspectionProfileTest {
    @Test
    fun `inspection profile parses quality without destination`() {
        val profile = LiveCasterSession.parseProfileForInspection(
            """
            {
              "quality": {
                "width": 1280,
                "height": 720,
                "fps": 30,
                "videoBitrateKbps": 4500,
                "audioBitrateKbps": 160
              }
            }
            """.trimIndent()
        )

        assertEquals("", profile.endpoint)
        assertEquals("", profile.streamKey)
        assertEquals(1280, profile.width)
        assertEquals(720, profile.height)
        assertEquals(30, profile.fps)
        assertEquals(4_500_000, profile.videoBitrate)
        assertEquals(160_000, profile.audioBitrate)
    }

    @Test
    fun `inspection profile accepts every operator frame rate`() {
        SUPPORTED_STREAM_FRAME_RATES.forEach { fps ->
            val profile = LiveCasterSession.parseProfileForInspection(
                """
                {
                  "quality": {
                    "width": 1280,
                    "height": 720,
                    "fps": $fps,
                    "videoBitrateKbps": 4500,
                    "audioBitrateKbps": 160
                  }
                }
                """.trimIndent()
            )

            assertEquals(fps, profile.fps)
        }
    }

    @Test
    fun `inspection profile rejects in-range frame rates outside the operator contract`() {
        listOf(15, 23, 26, 48, 59).forEach { fps ->
            assertThrows(IllegalArgumentException::class.java) {
                LiveCasterSession.parseProfileForInspection(
                    """
                    {
                      "quality": {
                        "width": 1280,
                        "height": 720,
                        "fps": $fps,
                        "videoBitrateKbps": 4500,
                        "audioBitrateKbps": 160
                      }
                    }
                    """.trimIndent()
                )
            }
        }
    }

    @Test
    fun `inspection profile rejects values outside native encoder bounds`() {
        assertThrows(IllegalArgumentException::class.java) {
            LiveCasterSession.parseProfileForInspection(
                """
                {
                  "quality": {
                    "width": 1280,
                    "height": 720,
                    "fps": 240,
                    "videoBitrateKbps": 2147483647,
                    "audioBitrateKbps": 160
                  }
                }
                """.trimIndent()
            )
        }
    }

    @Test
    fun `inspection profile rejects missing coerced boolean and fractional quality values`() {
        val invalidQualityObjects = listOf(
            """{"height":720,"fps":30,"videoBitrateKbps":4500,"audioBitrateKbps":160}""",
            """{"width":"1280","height":720,"fps":30,"videoBitrateKbps":4500,"audioBitrateKbps":160}""",
            """{"width":true,"height":720,"fps":30,"videoBitrateKbps":4500,"audioBitrateKbps":160}""",
            """{"width":1280.5,"height":720,"fps":30,"videoBitrateKbps":4500,"audioBitrateKbps":160}"""
        )

        invalidQualityObjects.forEach { quality ->
            assertThrows(RuntimeException::class.java) {
                LiveCasterSession.parseProfileForInspection("""{"quality":$quality}""")
            }
        }
    }
}
