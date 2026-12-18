package com.mobilelivecaster.streaming

import java.io.ByteArrayInputStream
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class LayeredRigIllustrationIngressTest {
    @Test
    fun jpegAllowsTrailingDataAfterEndMarkerAndRejectsMissingEndMarker() {
        val jpeg = checkNotNull(javaClass.getResourceAsStream("/layered-rig/illustration.jpg")).use { it.readBytes() }
        assertEquals(listOf(0xff.toByte(), 0xd9.toByte()), jpeg.takeLast(2))
        val trailer = byteArrayOf(1, 2, 3, 4) + "SEFT".toByteArray()

        LayeredRigIllustrationIngress.validateJpeg(jpeg + trailer)
        assertThrows(IllegalArgumentException::class.java) {
            LayeredRigIllustrationIngress.validateJpeg(jpeg.copyOf(jpeg.size - 2) + trailer)
        }
    }

    @Test
    fun sourceBoundsApplyToEachAxisAndThePixelProduct() {
        assertTrue(LayeredRigIllustrationIngress.validSourceSize(4096, 2048))
        assertTrue(LayeredRigIllustrationIngress.validSourceSize(2048, 4096))
        assertFalse(LayeredRigIllustrationIngress.validSourceSize(4096, 2049))
        assertFalse(LayeredRigIllustrationIngress.validSourceSize(4097, 1))
        assertFalse(LayeredRigIllustrationIngress.validSourceSize(1, 4097))
        assertFalse(LayeredRigIllustrationIngress.validSourceSize(0, 1))
        assertFalse(LayeredRigIllustrationIngress.validSourceSize(Int.MAX_VALUE, Int.MAX_VALUE))
    }

    @Test
    fun snapshotStopsAtTheByteLimitAndChecksCancellation() {
        val maximum = LayeredRigIllustrationIngress.SOURCE_BYTE_LIMIT
        assertEquals(maximum, LayeredRigIllustrationIngress.snapshot(zeroStream(maximum)) { true }.size)
        val excessive = assertThrows(LayeredRigIllustrationIngress.Rejected::class.java) {
            LayeredRigIllustrationIngress.snapshot(zeroStream(maximum + 1)) { true }
        }
        assertEquals("E_IMAGE_TOO_LARGE", excessive.code)
        assertThrows(IllegalStateException::class.java) {
            LayeredRigIllustrationIngress.snapshot(ByteArrayInputStream(byteArrayOf(1))) { false }
        }
    }

    @Test
    fun zipBase64RequiresCanonicalPaddedStandardAlphabet() {
        for ((encoded, size) in listOf("AA==" to 1, "AAA=" to 2, "AA+/" to 3, "/w==" to 1, "//8=" to 2)) {
            assertEquals(encoded, size, LayeredRigIllustrationIngress.zipDecodedLength(encoded))
        }
        for (encoded in listOf("", "AA", "AA=\n", "AA_=", "AA-=", "A=AA", "A===", "AB==", "AAB=", "ＡA==", "AA==AAAA")) {
            assertNull(encoded, LayeredRigIllustrationIngress.zipDecodedLength(encoded))
        }
    }

    @Test
    fun zipBase64ChecksEncodedAndDecodedLimitsBeforeReturningLength() {
        val groups = "AAAA".repeat(LayeredRigIllustrationIngress.ZIP_BASE64_LIMIT / 4 - 1)
        assertEquals(LayeredRigIllustrationIngress.ZIP_BYTE_LIMIT, LayeredRigIllustrationIngress.zipDecodedLength(groups + "AA=="))
        for (suffix in listOf("AAA=", "AAAA", "AAAAAAAA")) {
            val excessive = assertThrows(LayeredRigIllustrationIngress.Rejected::class.java) {
                LayeredRigIllustrationIngress.zipDecodedLength(groups + suffix)
            }
            assertEquals("E_RIG_GENERATED_ZIP_TOO_LARGE", excessive.code)
        }
    }

    private fun zeroStream(size: Int): InputStream = object : InputStream() {
        private var remaining = size

        override fun read(): Int = if (remaining > 0) {
            remaining--
            0
        } else {
            -1
        }

        override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
            if (remaining == 0) return -1
            val count = minOf(remaining, length)
            bytes.fill(0, offset, offset + count)
            remaining -= count
            return count
        }
    }
}
