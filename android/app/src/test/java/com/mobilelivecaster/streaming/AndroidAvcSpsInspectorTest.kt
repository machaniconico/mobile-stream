package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Test

class AndroidAvcSpsInspectorTest {
    @Test
    fun `reads the profile behind a four byte start code`() {
        assertProfile("baseline", bytes(0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xC0, 0x1F))
        assertProfile("main", bytes(0x00, 0x00, 0x00, 0x01, 0x67, 0x4D, 0x40, 0x1F))
        assertProfile("high", bytes(0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x1F))
    }

    @Test
    fun `reads the profile behind a three byte start code and raw nal`() {
        assertProfile("high", bytes(0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x28))
        assertProfile("main", bytes(0x67, 0x4D, 0x40, 0x1F))
    }

    @Test
    fun `returns unknown for malformed or foreign data`() {
        listOf(
            null,
            bytes(),
            bytes(0x00, 0x00, 0x00, 0x01),
            bytes(0x00, 0x00, 0x00, 0x01, 0x68, 0x64),
            bytes(0x00, 0x00, 0x00, 0x01, 0x67),
            bytes(0x00, 0x00, 0x00, 0x01, 0x67, 0x58, 0x00)
        ).forEach { data -> assertProfile("unknown", data) }
    }

    private fun assertProfile(expected: String, data: ByteArray?) {
        assertEquals(data?.joinToString(), expected, AndroidAvcSpsInspector.profileName(data))
    }

    private fun bytes(vararg values: Int): ByteArray = ByteArray(values.size) { values[it].toByte() }
}
