package com.mobilelivecaster.streaming

import android.app.ActivityManager
import org.junit.Assert.assertEquals
import org.junit.Test

class DeviceResourceMonitorTest {
    @Test
    fun classifyNetworkTelemetryMapsStatusAndTransportPriority() {
        assertEquals(
            NetworkTelemetry("available", "vpn", false, false, false, 12_000, 3_000),
            classifyNetworkTelemetry(
                NetworkClassificationInput(
                    hasInternet = true,
                    validated = true,
                    vpn = true,
                    wifi = true,
                    cellular = true,
                    notMetered = true,
                    notRestricted = true,
                    downstreamKbps = 12_000,
                    upstreamKbps = 3_000
                )
            )
        )
        assertEquals(
            "wifi",
            classifyNetworkTelemetry(NetworkClassificationInput(wifi = true, cellular = true)).transport
        )
        assertEquals(
            "cellular",
            classifyNetworkTelemetry(NetworkClassificationInput(cellular = true, ethernet = true)).transport
        )
        assertEquals(
            "ethernet",
            classifyNetworkTelemetry(NetworkClassificationInput(ethernet = true, bluetooth = true)).transport
        )
        assertEquals(
            "bluetooth",
            classifyNetworkTelemetry(NetworkClassificationInput(bluetooth = true)).transport
        )
        assertEquals("other", classifyNetworkTelemetry(NetworkClassificationInput()).transport)
    }

    @Test
    fun classifyNetworkTelemetryMapsUnavailableLimitedAndUnknown() {
        assertEquals(
            "unknown",
            classifyNetworkTelemetry(NetworkClassificationInput(managerAvailable = false)).status
        )
        assertEquals(
            "unavailable",
            classifyNetworkTelemetry(NetworkClassificationInput(networkAvailable = false)).status
        )
        assertEquals(
            "unavailable",
            classifyNetworkTelemetry(NetworkClassificationInput(hasInternet = false)).status
        )
        assertEquals(
            "limited",
            classifyNetworkTelemetry(NetworkClassificationInput(hasInternet = true)).status
        )
    }

    @Test
    fun classifyNetworkTelemetryMapsCostConstraintAndUnknownBandwidth() {
        assertEquals(
            NetworkTelemetry("limited", "cellular", true, true, true, -1, -1),
            classifyNetworkTelemetry(
                NetworkClassificationInput(
                    hasInternet = true,
                    cellular = true,
                    downstreamKbps = 0,
                    upstreamKbps = -20
                )
            )
        )
    }

    @Test
    fun networkRouteTrackerCountsOnlyNormalizedRouteChanges() {
        val tracker = NetworkRouteTracker()
        val initial = tracker.record(
            NetworkTelemetry("available", "wifi", false, false, false, 10_000, 2_000),
            sampledAt = 100
        )
        val bandwidthUpdate = tracker.record(
            NetworkTelemetry("available", "wifi", false, false, false, 20_000, 4_000),
            sampledAt = 200
        )
        val routeUpdate = tracker.record(
            NetworkTelemetry("available", "cellular", true, false, true, 20_000, 4_000),
            sampledAt = 300
        )
        val duplicate = tracker.record(
            NetworkTelemetry("available", "cellular", true, false, true, 18_000, 3_000),
            sampledAt = 400
        )

        assertEquals(0, initial.changeCount)
        assertEquals(100, initial.changedAt)
        assertEquals(0, bandwidthUpdate.changeCount)
        assertEquals(100, bandwidthUpdate.changedAt)
        assertEquals(200, bandwidthUpdate.sampledAt)
        assertEquals(1, routeUpdate.changeCount)
        assertEquals(300, routeUpdate.changedAt)
        assertEquals(1, duplicate.changeCount)
        assertEquals(300, duplicate.changedAt)
    }

    @Test
    fun classifyMemoryTelemetryReturnsUnknownForInvalidValues() {
        assertEquals(MemoryTelemetry(), classifyMemoryTelemetry(-1, 1, lowMemory = false))
        assertEquals(MemoryTelemetry(), classifyMemoryTelemetry(1, -1, lowMemory = false))
    }

    @Test
    fun classifyMemoryTelemetryReturnsCriticalWhenLowMemoryOrAtThreshold() {
        assertEquals(
            MemoryTelemetry(
                memoryPressureState = "critical",
                availableMemoryBytes = 512,
                memoryThresholdBytes = 256
            ),
            classifyMemoryTelemetry(512, 256, lowMemory = true)
        )
        assertEquals(
            MemoryTelemetry(
                memoryPressureState = "critical",
                availableMemoryBytes = 256,
                memoryThresholdBytes = 256
            ),
            classifyMemoryTelemetry(256, 256, lowMemory = false)
        )
    }

    @Test
    fun classifyMemoryTelemetryReturnsWarningWithinTwiceThresholdWithoutOverflow() {
        assertEquals(
            MemoryTelemetry(
                memoryPressureState = "warning",
                availableMemoryBytes = 513,
                memoryThresholdBytes = 257
            ),
            classifyMemoryTelemetry(513, 257, lowMemory = false)
        )
        assertEquals(
            MemoryTelemetry(
                memoryPressureState = "warning",
                availableMemoryBytes = Long.MAX_VALUE,
                memoryThresholdBytes = (Long.MAX_VALUE / 2) + 1
            ),
            classifyMemoryTelemetry(Long.MAX_VALUE, (Long.MAX_VALUE / 2) + 1, lowMemory = false)
        )
    }

    @Test
    fun classifyMemoryTelemetryReturnsNormalAboveWarningBand() {
        assertEquals(
            MemoryTelemetry(
                memoryPressureState = "normal",
                availableMemoryBytes = 1_024,
                memoryThresholdBytes = 256
            ),
            classifyMemoryTelemetry(1_024, 256, lowMemory = false)
        )
    }

    @Test
    fun sampleMemoryTelemetryReadsActivityManagerMemoryInfo() {
        val info = ActivityManager.MemoryInfo().apply {
            availMem = 700
            threshold = 400
            lowMemory = false
        }

        assertEquals(
            MemoryTelemetry(
                memoryPressureState = "warning",
                availableMemoryBytes = 700,
                memoryThresholdBytes = 400
            ),
            sampleMemoryTelemetry(info)
        )
    }

    @Test
    fun sampleMemoryTelemetryReturnsUnknownWhenActivityManagerIsUnavailable() {
        assertEquals(MemoryTelemetry(), sampleMemoryTelemetry(null))
    }
}
