package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidAvcLevelPolicyTest {
    private data class Case(val width: Int, val height: Int, val fps: Int, val bitrate: Int, val level: Int)

    @Test
    fun `required level follows macroblock rate frame size and bitrate`() {
        val cases = listOf(
            Case(640, 360, 30, 900_000, 0x100),
            Case(640, 360, 60, 1_500_000, 0x200),
            Case(848, 480, 30, 1_500_000, 0x200),
            Case(960, 540, 30, 2_500_000, 0x200),
            Case(1_280, 720, 30, 3_500_000, 0x200),
            Case(1_280, 720, 60, 5_500_000, 0x400),
            Case(1_600, 900, 30, 5_000_000, 0x800),
            Case(1_600, 900, 60, 7_000_000, 0x2000),
            Case(1_920, 1_080, 30, 6_000_000, 0x800),
            Case(1_920, 1_080, 50, 8_000_000, 0x2000),
            Case(1_920, 1_080, 60, 9_000_000, 0x2000),
            Case(2_560, 1_440, 30, 12_000_000, 0x4000),
            Case(3_840, 2_160, 30, 20_000_000, 0x8000),
            Case(3_840, 2_160, 60, 20_000_000, 0x10000)
        )

        cases.forEach { case ->
            assertEquals(
                case.toString(),
                case.level,
                AndroidAvcLevelPolicy.requiredLevel(case.width, case.height, case.fps, case.bitrate)
            )
        }
    }

    @Test
    fun `bitrate alone can raise the level`() {
        assertEquals(0x200, AndroidAvcLevelPolicy.requiredLevel(1_280, 720, 30, 14_000_000))
        assertEquals(0x400, AndroidAvcLevelPolicy.requiredLevel(1_280, 720, 30, 14_000_001))
    }

    @Test
    fun `portrait and landscape need the same level`() {
        assertEquals(
            AndroidAvcLevelPolicy.requiredLevel(1_280, 720, 30, 3_500_000),
            AndroidAvcLevelPolicy.requiredLevel(720, 1_280, 30, 3_500_000)
        )
    }

    @Test
    fun `returns null beyond level 5_2`() {
        assertNull(AndroidAvcLevelPolicy.requiredLevel(3_840, 2_160, 120, 20_000_000))
    }

    @Test
    fun `supports requires the same profile at or above the level`() {
        val levels = listOf(8 to 0x800)

        assertTrue(AndroidAvcLevelPolicy.supports(levels, 8, 0x800))
        assertTrue(AndroidAvcLevelPolicy.supports(levels, 8, 0x200))
        assertFalse(AndroidAvcLevelPolicy.supports(levels, 8, 0x2000))
        assertFalse(AndroidAvcLevelPolicy.supports(levels, 2, 0x200))
        assertFalse(AndroidAvcLevelPolicy.supports(emptyList(), 8, 0x200))
    }
}
