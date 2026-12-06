package com.mobilelivecaster.streaming

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import kotlin.math.roundToInt

data class NativeRuntimeDevice(
    val thermalState: String = "unknown",
    val thermalStatusCode: Int = -1,
    val batteryLevelPercent: Int = -1,
    val charging: Boolean = false,
    val lowPowerMode: Boolean = false,
    val powerSource: String = "unknown",
    val memoryPressureState: String = "unknown",
    val availableMemoryBytes: Long = -1,
    val memoryThresholdBytes: Long = -1,
    val sampledAt: Long = 0,
    val network: NativeRuntimeNetwork? = null
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("thermalState", thermalState)
        putInt("thermalStatusCode", thermalStatusCode)
        putInt("batteryLevelPercent", batteryLevelPercent)
        putBoolean("charging", charging)
        putBoolean("lowPowerMode", lowPowerMode)
        putString("powerSource", powerSource)
        putString("memoryPressureState", memoryPressureState)
        putDouble("availableMemoryBytes", availableMemoryBytes.toDouble())
        putDouble("memoryThresholdBytes", memoryThresholdBytes.toDouble())
        network?.let { putMap("network", it.asWritableMap()) }
        putDouble("sampledAt", sampledAt.toDouble())
    }
}

data class NativeRuntimeNetwork(
    val status: String = "unknown",
    val transport: String = "unknown",
    val expensive: Boolean = false,
    val constrained: Boolean = false,
    val metered: Boolean = false,
    val downstreamKbps: Int = -1,
    val upstreamKbps: Int = -1,
    val changeCount: Long = 0,
    val changedAt: Long = 0,
    val sampledAt: Long = 0
) {
    fun asWritableMap(): WritableMap = Arguments.createMap().apply {
        putString("status", status)
        putString("transport", transport)
        putBoolean("expensive", expensive)
        putBoolean("constrained", constrained)
        putBoolean("metered", metered)
        putInt("downstreamKbps", downstreamKbps)
        putInt("upstreamKbps", upstreamKbps)
        putDouble("changeCount", changeCount.toDouble())
        putDouble("changedAt", changedAt.toDouble())
        putDouble("sampledAt", sampledAt.toDouble())
    }
}

internal data class NetworkClassificationInput(
    val managerAvailable: Boolean = true,
    val networkAvailable: Boolean = true,
    val capabilitiesAvailable: Boolean = true,
    val hasInternet: Boolean = false,
    val validated: Boolean = false,
    val vpn: Boolean = false,
    val wifi: Boolean = false,
    val cellular: Boolean = false,
    val ethernet: Boolean = false,
    val bluetooth: Boolean = false,
    val notMetered: Boolean = false,
    val notRestricted: Boolean = false,
    val downstreamKbps: Int = -1,
    val upstreamKbps: Int = -1
)

internal data class NetworkTelemetry(
    val status: String,
    val transport: String,
    val expensive: Boolean,
    val constrained: Boolean,
    val metered: Boolean,
    val downstreamKbps: Int,
    val upstreamKbps: Int
)

internal fun classifyNetworkTelemetry(input: NetworkClassificationInput): NetworkTelemetry {
    if (!input.managerAvailable) {
        return NetworkTelemetry("unknown", "unknown", false, false, false, -1, -1)
    }
    if (!input.networkAvailable || !input.capabilitiesAvailable) {
        return NetworkTelemetry("unavailable", "unknown", false, false, false, -1, -1)
    }

    val status = when {
        !input.hasInternet -> "unavailable"
        input.validated -> "available"
        else -> "limited"
    }
    val transport = when {
        input.vpn -> "vpn"
        input.wifi -> "wifi"
        input.cellular -> "cellular"
        input.ethernet -> "ethernet"
        input.bluetooth -> "bluetooth"
        else -> "other"
    }
    val metered = !input.notMetered
    return NetworkTelemetry(
        status = status,
        transport = transport,
        expensive = metered,
        constrained = !input.notRestricted,
        metered = metered,
        downstreamKbps = input.downstreamKbps.takeIf { it > 0 } ?: -1,
        upstreamKbps = input.upstreamKbps.takeIf { it > 0 } ?: -1
    )
}

private data class NetworkRouteSignature(
    val status: String,
    val transport: String,
    val expensive: Boolean,
    val constrained: Boolean,
    val metered: Boolean
)

internal class NetworkRouteTracker {
    private var lastSignature: NetworkRouteSignature? = null
    private var lastSnapshot: NativeRuntimeNetwork? = null

    @Synchronized
    fun record(telemetry: NetworkTelemetry, sampledAt: Long): NativeRuntimeNetwork {
        val signature = NetworkRouteSignature(
            status = telemetry.status,
            transport = telemetry.transport,
            expensive = telemetry.expensive,
            constrained = telemetry.constrained,
            metered = telemetry.metered
        )
        val previous = lastSnapshot
        val routeChanged = lastSignature != null && lastSignature != signature
        val next = NativeRuntimeNetwork(
            status = telemetry.status,
            transport = telemetry.transport,
            expensive = telemetry.expensive,
            constrained = telemetry.constrained,
            metered = telemetry.metered,
            downstreamKbps = telemetry.downstreamKbps,
            upstreamKbps = telemetry.upstreamKbps,
            changeCount = (previous?.changeCount ?: 0) + if (routeChanged) 1 else 0,
            changedAt = if (previous == null || routeChanged) sampledAt else previous.changedAt,
            sampledAt = sampledAt
        )
        lastSignature = signature
        lastSnapshot = next
        return next
    }
}

internal data class MemoryTelemetry(
    val memoryPressureState: String = "unknown",
    val availableMemoryBytes: Long = -1,
    val memoryThresholdBytes: Long = -1
)

internal fun classifyMemoryTelemetry(
    availableMemoryBytes: Long,
    memoryThresholdBytes: Long,
    lowMemory: Boolean
): MemoryTelemetry {
    if (availableMemoryBytes < 0 || memoryThresholdBytes < 0) {
        return MemoryTelemetry()
    }
    if (lowMemory || availableMemoryBytes <= memoryThresholdBytes) {
        return MemoryTelemetry(
            memoryPressureState = "critical",
            availableMemoryBytes = availableMemoryBytes,
            memoryThresholdBytes = memoryThresholdBytes
        )
    }
    val warningThreshold = (availableMemoryBytes / 2) + (availableMemoryBytes % 2)
    val memoryPressureState = if (memoryThresholdBytes >= warningThreshold) "warning" else "normal"
    return MemoryTelemetry(
        memoryPressureState = memoryPressureState,
        availableMemoryBytes = availableMemoryBytes,
        memoryThresholdBytes = memoryThresholdBytes
    )
}

internal fun sampleMemoryTelemetry(memoryInfo: ActivityManager.MemoryInfo?): MemoryTelemetry {
    val info = memoryInfo ?: return MemoryTelemetry()
    return classifyMemoryTelemetry(
        availableMemoryBytes = info.availMem,
        memoryThresholdBytes = info.threshold,
        lowMemory = info.lowMemory
    )
}

class DeviceResourceMonitor(
    context: Context,
    private val networkStatusListener: ((NativeRuntimeNetwork) -> Unit)? = null
) {
    private data class BatterySnapshot(
        val levelPercent: Int,
        val charging: Boolean,
        val powerSource: String
    )

    private val applicationContext = context.applicationContext
    private val powerManager = applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
    private val activityManager = applicationContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    private val connectivityManager = runCatching {
        applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    }.getOrNull()
    private val networkRouteTracker = NetworkRouteTracker()
    @Volatile
    private var networkCallbackRegistered = false
    @Volatile
    private var currentDefaultNetwork: Network? = null
    private var lastSnapshot: NativeRuntimeDevice? = null
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            currentDefaultNetwork = network
        }

        override fun onLost(network: Network) {
            if (currentDefaultNetwork != network) {
                return
            }
            currentDefaultNetwork = null
            recordNetworkTelemetry(
                classifyNetworkTelemetry(NetworkClassificationInput(networkAvailable = false)),
                notifyListener = true
            )
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            currentDefaultNetwork = network
            recordNetworkTelemetry(
                classifyNetworkTelemetry(networkCapabilities.toClassificationInput()),
                notifyListener = true
            )
        }
    }

    @Synchronized
    fun start() {
        if (networkCallbackRegistered) {
            return
        }
        val manager = connectivityManager
        if (manager != null) {
            networkCallbackRegistered = runCatching {
                manager.registerDefaultNetworkCallback(networkCallback)
                true
            }.getOrDefault(false)
        }
        refreshNetworkTelemetry(notifyListener = true)
    }

    @Synchronized
    fun stop() {
        if (!networkCallbackRegistered) {
            return
        }
        runCatching { connectivityManager?.unregisterNetworkCallback(networkCallback) }
        networkCallbackRegistered = false
        currentDefaultNetwork = null
    }

    @Synchronized
    fun snapshot(): NativeRuntimeDevice {
        val previous = lastSnapshot
        val thermalStatusCode = readThermalStatusCode() ?: previous?.thermalStatusCode ?: -1
        val battery = readBatterySnapshot()
        val memory = readMemoryTelemetry()
        val sampledAt = System.currentTimeMillis()
        val network = refreshNetworkTelemetry(sampledAt, notifyListener = false)
        val next = NativeRuntimeDevice(
            thermalState = normalizeThermalState(thermalStatusCode),
            thermalStatusCode = thermalStatusCode,
            batteryLevelPercent = battery?.levelPercent ?: previous?.batteryLevelPercent ?: -1,
            charging = battery?.charging ?: previous?.charging ?: false,
            lowPowerMode = runCatching { powerManager?.isPowerSaveMode }
                .getOrNull()
                ?: previous?.lowPowerMode
                ?: false,
            powerSource = battery?.powerSource ?: previous?.powerSource ?: "unknown",
            memoryPressureState = memory.memoryPressureState,
            availableMemoryBytes = memory.availableMemoryBytes,
            memoryThresholdBytes = memory.memoryThresholdBytes,
            network = network,
            sampledAt = sampledAt
        )
        lastSnapshot = next
        return next
    }

    private fun refreshNetworkTelemetry(
        sampledAt: Long = System.currentTimeMillis(),
        notifyListener: Boolean = false
    ): NativeRuntimeNetwork = recordNetworkTelemetry(
        telemetry = readNetworkTelemetry(),
        sampledAt = sampledAt,
        notifyListener = notifyListener
    )

    private fun recordNetworkTelemetry(
        telemetry: NetworkTelemetry,
        sampledAt: Long = System.currentTimeMillis(),
        notifyListener: Boolean
    ): NativeRuntimeNetwork {
        val snapshot = networkRouteTracker.record(telemetry, sampledAt)
        if (notifyListener && networkCallbackRegistered) {
            runCatching { networkStatusListener?.invoke(snapshot) }
        }
        return snapshot
    }

    private fun readNetworkTelemetry(): NetworkTelemetry {
        val manager = connectivityManager
            ?: return classifyNetworkTelemetry(NetworkClassificationInput(managerAvailable = false))
        val input = runCatching {
            val network = manager.activeNetwork
                ?: return@runCatching NetworkClassificationInput(networkAvailable = false)
            val capabilities = manager.getNetworkCapabilities(network)
                ?: return@runCatching NetworkClassificationInput(capabilitiesAvailable = false)
            capabilities.toClassificationInput()
        }.getOrElse {
            NetworkClassificationInput(managerAvailable = false)
        }
        return classifyNetworkTelemetry(input)
    }

    private fun NetworkCapabilities.toClassificationInput(): NetworkClassificationInput =
        NetworkClassificationInput(
            hasInternet = hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET),
            validated = hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
            vpn = hasTransport(NetworkCapabilities.TRANSPORT_VPN),
            wifi = hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
            cellular = hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
            ethernet = hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET),
            bluetooth = hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH),
            notMetered = hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED),
            notRestricted = hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_RESTRICTED),
            downstreamKbps = linkDownstreamBandwidthKbps,
            upstreamKbps = linkUpstreamBandwidthKbps
        )

    private fun readThermalStatusCode(): Int? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return null
        }
        return runCatching { powerManager?.currentThermalStatus }.getOrNull()
    }

    private fun readBatterySnapshot(): BatterySnapshot? {
        val intent = runCatching {
            applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }.getOrNull() ?: return null
        val batteryPresent = intent.getBooleanExtra(BatteryManager.EXTRA_PRESENT, true)
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        val levelPercent = if (batteryPresent && level >= 0 && scale > 0) {
            (level * 100f / scale).roundToInt().coerceIn(0, 100)
        } else {
            -1
        }
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
        val plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1)
        return BatterySnapshot(
            levelPercent = levelPercent,
            charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL,
            powerSource = normalizePowerSource(plugged)
        )
    }

    private fun readMemoryTelemetry(): MemoryTelemetry {
        val manager = activityManager ?: return MemoryTelemetry()
        val info = runCatching { ActivityManager.MemoryInfo().also(manager::getMemoryInfo) }.getOrNull()
        return sampleMemoryTelemetry(info)
    }

    private fun normalizeThermalState(statusCode: Int): String = when (statusCode) {
        PowerManager.THERMAL_STATUS_NONE -> "nominal"
        PowerManager.THERMAL_STATUS_LIGHT,
        PowerManager.THERMAL_STATUS_MODERATE -> "fair"
        PowerManager.THERMAL_STATUS_SEVERE -> "serious"
        PowerManager.THERMAL_STATUS_CRITICAL,
        PowerManager.THERMAL_STATUS_EMERGENCY,
        PowerManager.THERMAL_STATUS_SHUTDOWN -> "critical"
        else -> "unknown"
    }

    private fun normalizePowerSource(plugged: Int): String = when (plugged) {
        0 -> "battery"
        BatteryManager.BATTERY_PLUGGED_AC,
        BatteryManager.BATTERY_PLUGGED_USB -> "wired"
        BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"
        else -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && plugged == BatteryManager.BATTERY_PLUGGED_DOCK) {
            "wired"
        } else {
            "unknown"
        }
    }
}
