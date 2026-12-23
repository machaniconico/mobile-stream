package com.mobilelivecaster.streaming

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.PowerManager

internal data class AndroidDeviceCapabilitiesInput(
    val totalMemoryBytes: Long,
    val cpuCoreCount: Int,
    val lowRamDevice: Boolean?,
    val apiLevel: Int,
    val lowPowerMode: Boolean?,
    val thermalStatusCode: Int?,
    val sampledAt: Long
)

internal object AndroidDeviceCapabilities {
    fun payload(input: AndroidDeviceCapabilitiesInput): Map<String, Any?> = with(input) {
        mapOf(
            "schemaVersion" to 1,
            "platform" to "android",
            "sampledAt" to sampledAt,
            "totalMemoryBytes" to (totalMemoryBytes.takeIf { it > 0 } ?: -1L),
            "cpuCoreCount" to (cpuCoreCount.takeIf { it > 0 } ?: -1),
            "lowRamDevice" to lowRamDevice,
            "apiLevel" to apiLevel,
            "osMajorVersion" to -1,
            "lowPowerMode" to lowPowerMode,
            "thermalState" to (thermalStatusCode?.let(::normalizeAndroidThermalState) ?: "unknown")
        )
    }

    fun sample(context: Context): Map<String, Any?> {
        val activity = runCatching { context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager }.getOrNull()
        val power = runCatching { context.getSystemService(Context.POWER_SERVICE) as PowerManager }.getOrNull()
        return payload(
            AndroidDeviceCapabilitiesInput(
                totalMemoryBytes = runCatching {
                    activity?.let { ActivityManager.MemoryInfo().also(it::getMemoryInfo).totalMem }
                }.getOrNull() ?: -1L,
                cpuCoreCount = runCatching { Runtime.getRuntime().availableProcessors() }.getOrDefault(-1),
                lowRamDevice = runCatching { activity?.isLowRamDevice }.getOrNull(),
                apiLevel = runCatching { Build.VERSION.SDK_INT }.getOrDefault(-1),
                lowPowerMode = runCatching { power?.isPowerSaveMode }.getOrNull(),
                thermalStatusCode = runCatching {
                    if (Build.VERSION.SDK_INT >= 29) power?.currentThermalStatus else null
                }.getOrNull(),
                sampledAt = System.currentTimeMillis()
            )
        )
    }
}
