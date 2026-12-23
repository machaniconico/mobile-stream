package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidDeviceCapabilitiesTest {
    @Test
    fun `AD-01 payload has exactly the ten contract keys`() {
        assertEquals(
            setOf(
                "schemaVersion",
                "platform",
                "sampledAt",
                "totalMemoryBytes",
                "cpuCoreCount",
                "lowRamDevice",
                "apiLevel",
                "osMajorVersion",
                "lowPowerMode",
                "thermalState"
            ),
            payload().keys
        )
    }

    @Test
    fun `AD-02 payload identifies Android and passes sampled values through`() {
        val payload = payload()

        assertEquals("android", payload["platform"])
        assertEquals(1L, payload.long("schemaVersion"))
        assertEquals(-1L, payload.long("osMajorVersion"))
        assertEquals(1_720_000_000_000L, payload.long("sampledAt"))
        assertEquals(8_000_000_000L, payload.long("totalMemoryBytes"))
        assertEquals(8L, payload.long("cpuCoreCount"))
        assertEquals(34L, payload.long("apiLevel"))
    }

    @Test
    fun `AD-03 invalid memory and core counts become minus one`() {
        for (memory in listOf(-5L, 0L)) {
            assertEquals(-1L, payload(totalMemoryBytes = memory).long("totalMemoryBytes"))
        }
        for (cores in listOf(0, -3)) {
            assertEquals(-1L, payload(cpuCoreCount = cores).long("cpuCoreCount"))
        }
    }

    @Test
    fun `AD-04 unknown booleans stay null and known booleans are preserved`() {
        val unknown = payload(lowRamDevice = null, lowPowerMode = null)

        assertTrue(unknown.containsKey("lowRamDevice"))
        assertTrue(unknown.containsKey("lowPowerMode"))
        assertNull(unknown["lowRamDevice"])
        assertNull(unknown["lowPowerMode"])

        val known = payload(lowRamDevice = true, lowPowerMode = true)
        assertEquals(true, known["lowRamDevice"])
        assertEquals(true, known["lowPowerMode"])
    }

    @Test
    fun `AD-05 thermal status is normalized through the shared helper`() {
        assertEquals("unknown", payload(thermalStatusCode = null)["thermalState"])
        // PowerManager.THERMAL_STATUS_SEVERE = 3, THERMAL_STATUS_SHUTDOWN = 6
        assertEquals("serious", payload(thermalStatusCode = 3)["thermalState"])
        assertEquals("critical", payload(thermalStatusCode = 6)["thermalState"])
        for (code in 0..6) {
            assertEquals(normalizeAndroidThermalState(code), payload(thermalStatusCode = code)["thermalState"])
        }
    }

    private fun Map<String, Any?>.long(key: String): Long = (getValue(key) as Number).toLong()

    private fun payload(
        totalMemoryBytes: Long = 8_000_000_000L,
        cpuCoreCount: Int = 8,
        lowRamDevice: Boolean? = false,
        lowPowerMode: Boolean? = false,
        thermalStatusCode: Int? = 0
    ): Map<String, Any?> = AndroidDeviceCapabilities.payload(
        AndroidDeviceCapabilitiesInput(
            totalMemoryBytes = totalMemoryBytes,
            cpuCoreCount = cpuCoreCount,
            lowRamDevice = lowRamDevice,
            apiLevel = 34,
            lowPowerMode = lowPowerMode,
            thermalStatusCode = thermalStatusCode,
            sampledAt = 1_720_000_000_000L
        )
    )
}
