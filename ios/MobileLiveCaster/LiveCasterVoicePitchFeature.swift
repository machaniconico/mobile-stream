import Foundation

// Host-side view of the Signalsmith voice pitch build flag. The host never compiles the engine; it only reads the
// Info.plist value written from the build setting and normalizes the extension telemetry before it reaches JS.
enum LiveCasterVoicePitchFeature {
    static let infoPlistKey = "LiveCasterVoicePitchSignalsmithEnabled"
    static let signalsmithEnabledConstantKey = "voicePitchSignalsmithEnabled"

    private static let telemetryEngines: Set<String> = ["legacy", "signalsmith"]
    private static let telemetryFallbackReasons: Set<String> = [
        "build-flag-disabled",
        "publisher-unsupported",
        "native-library-unavailable",
        "engine-create-failed"
    ]
    private static let maximumTelemetryFailureCount = 2_147_483_647

    static func resolve(infoPlistValue: Any?) -> Bool {
        (infoPlistValue as? String) == "YES"
    }

    static let isSignalsmithEnabled: Bool = resolve(
        infoPlistValue: Bundle.main.object(forInfoDictionaryKey: infoPlistKey)
    )

    static func constants(enabled: Bool = isSignalsmithEnabled) -> [String: Any] {
        [signalsmithEnabledConstantKey: enabled]
    }

    static func telemetryEngine(_ value: Any?) -> String {
        guard let value else {
            return "legacy"
        }
        guard let engine = value as? String, telemetryEngines.contains(engine) else {
            return "unknown"
        }
        return engine
    }

    static func telemetryFallbackReason(_ value: Any?) -> String {
        guard let value else {
            return ""
        }
        guard let reason = value as? String else {
            return "unknown"
        }
        if reason.isEmpty {
            return ""
        }
        return telemetryFallbackReasons.contains(reason) ? reason : "unknown"
    }

    static func telemetryFailureCount(_ value: Any?) -> Int {
        guard
            let number = value as? NSNumber,
            CFGetTypeID(number) != CFBooleanGetTypeID()
        else {
            return 0
        }
        let rounded = number.doubleValue.rounded()
        guard rounded.isFinite, rounded > 0 else {
            return 0
        }
        return rounded >= Double(maximumTelemetryFailureCount) ? maximumTelemetryFailureCount : Int(rounded)
    }
}
