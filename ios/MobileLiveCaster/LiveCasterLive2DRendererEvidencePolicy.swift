import Foundation

enum LiveCasterLive2DRendererEvidencePolicy {
    static func compositionFields(
        sceneComposition: [String: Any],
        sourceCount: Int,
        stale: Bool
    ) -> [String: Any] {
        let evidence = stale ? [:] : sceneComposition

        func allowedString(_ key: String, _ allowed: Set<String>, fallback: String) -> String {
            guard let value = evidence[key] as? String, allowed.contains(value) else { return fallback }
            return value
        }

        func boolean(_ key: String) -> Bool {
            guard let value = evidence[key] as? NSNumber,
                  CFGetTypeID(value) == CFBooleanGetTypeID() else { return false }
            return value.boolValue
        }

        func integer(_ key: String, fallback: Int = 0) -> Int {
            guard let value = evidence[key] as? NSNumber,
                  CFGetTypeID(value) != CFBooleanGetTypeID() else { return fallback }
            let number = value.doubleValue
            guard number >= 0, number <= 9_007_199_254_740_991,
                  let result = Int(exactly: number) else { return fallback }
            // A fractional decimal can round to an integer when converted to Double.
            if let decimal = value as? NSDecimalNumber, decimal.decimalValue != Decimal(result) {
                return fallback
            }
            return result
        }

        let failureCodeKey = "live2dLastRenderFailureCode"
        return [
            "live2dRendererStatus": allowedString(
                "live2dRendererStatus", ["not-required", "unavailable", "sdk-bound-renderer-missing", "loading", "ready", "failed"],
                fallback: sourceCount > 0 ? "unavailable" : "not-required"
            ),
            "live2dRendererBackend": allowedString(
                "live2dRendererBackend", ["none", "cubism-native-metal", "cubism-native-metal-binding"], fallback: "none"
            ),
            "live2dSdkAvailable": boolean("live2dSdkAvailable"),
            "live2dSdkCoreVersion": integer("live2dSdkCoreVersion"),
            "live2dSdkFingerprintVerified": boolean("live2dSdkFingerprintVerified"),
            "live2dSdkMode": allowedString("live2dSdkMode", ["none", "development", "release"], fallback: "none"),
            "live2dSdkReleaseTrustVerified": boolean("live2dSdkReleaseTrustVerified"),
            "live2dModelLoadedCount": integer("live2dModelLoadedCount"),
            "live2dRenderedSourceCount": integer("live2dRenderedSourceCount"),
            "live2dRenderMissingCount": integer("live2dRenderMissingCount", fallback: sourceCount),
            "live2dRenderFailureCount": integer("live2dRenderFailureCount"),
            "live2dRenderAttemptCount": integer("live2dRenderAttemptCount"),
            "live2dRenderSuccessCount": integer("live2dRenderSuccessCount"),
            "live2dRenderedPixelCount": integer("live2dRenderedPixelCount"),
            "live2dPoseAppliedSourceCount": integer("live2dPoseAppliedSourceCount"),
            "live2dRenderCoalescedRequestCount": integer("live2dRenderCoalescedRequestCount"),
            "live2dLastRenderDurationMs": integer("live2dLastRenderDurationMs"),
            "live2dMaxRenderDurationMs": integer("live2dMaxRenderDurationMs"),
            failureCodeKey: allowedString(
                failureCodeKey,
                ["none", "invalid-input", "model-not-found", "model-io", "asset-access", "memory-pressure", "renderer-state", "render-failure"],
                fallback: evidence[failureCodeKey] == nil ? "none" : "render-failure"
            )
        ]
    }
}
