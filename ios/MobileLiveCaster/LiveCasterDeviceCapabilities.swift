import Foundation

enum LiveCasterDeviceCapabilities {
    static func payload(
        physicalMemoryBytes: UInt64,
        activeProcessorCount: Int,
        osMajorVersion: Int,
        lowPowerModeEnabled: Bool?,
        thermalState: ProcessInfo.ThermalState,
        nowMillis: Double
    ) -> [String: Any] {
        let thermal: String
        switch thermalState {
        case .nominal: thermal = "nominal"
        case .fair: thermal = "fair"
        case .serious: thermal = "serious"
        case .critical: thermal = "critical"
        @unknown default: thermal = "unknown"
        }
        return [
            "schemaVersion": 1,
            "platform": "ios",
            "sampledAt": nowMillis,
            "totalMemoryBytes": physicalMemoryBytes > 0 ? Double(physicalMemoryBytes) : -1,
            "cpuCoreCount": activeProcessorCount > 0 ? activeProcessorCount : -1,
            "lowRamDevice": NSNull(),
            "apiLevel": -1,
            "osMajorVersion": osMajorVersion,
            "lowPowerMode": lowPowerModeEnabled.map { NSNumber(value: $0) } as Any? ?? NSNull(),
            "thermalState": thermal
        ]
    }

    static func sample() -> [String: Any] {
        let process = ProcessInfo.processInfo
        let lowPower: Bool?
        if #available(macOS 12.0, *) {
            lowPower = process.isLowPowerModeEnabled
        } else {
            lowPower = nil
        }
        return payload(
            physicalMemoryBytes: process.physicalMemory,
            activeProcessorCount: process.activeProcessorCount,
            osMajorVersion: process.operatingSystemVersion.majorVersion,
            lowPowerModeEnabled: lowPower,
            thermalState: process.thermalState,
            nowMillis: Date().timeIntervalSince1970 * 1000
        )
    }
}
