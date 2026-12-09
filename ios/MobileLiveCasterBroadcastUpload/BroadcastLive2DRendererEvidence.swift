import Foundation

struct BroadcastLive2DRendererEvidence: Equatable {
    var backendAvailable = false
    var status = "unavailable"
    var backend = "none"
    var modelLoadedCount = 0
    var renderedSourceCount = 0
    var renderMissingCount = 0
    var renderFailureCount = 0
    var renderAttemptCount = 0
    var renderSuccessCount = 0
    var renderedPixelCount = 0
    var poseAppliedSourceCount = 0
    var coalescedRequestCount = 0
    var lastRenderDurationMs = 0
    var maxRenderDurationMs = 0
    var lastFailureCode = "none"
}

struct BroadcastLive2DSdkStatus: Equatable {
    let available: Bool
    let coreVersion: Int
    let fingerprint: String
    let mode: String
    let releaseTrustVerified: Bool

    static let none = Self(available: false, coreVersion: 0, fingerprint: "", mode: "none", releaseTrustVerified: false)

    fileprivate var fingerprintVerified: Bool {
        fingerprint.utf8.count == 64 && fingerprint.utf8.allSatisfy {
            (48...57).contains($0) || (97...102).contains($0)
        }
    }

    static func normalized(
        compiledWithSdk: Bool, coreVersion: Int, fingerprint: String, mode: String, releaseTrustVerified: Bool
    ) -> Self {
        guard compiledWithSdk else { return .none }
        let normalizedMode = mode.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let status = Self(
            available: false,
            coreVersion: coreVersion,
            fingerprint: fingerprint,
            mode: ["development", "release"].contains(normalizedMode) ? normalizedMode : "none",
            releaseTrustVerified: releaseTrustVerified && normalizedMode == "release"
        )
        let available = coreVersion > 0 && status.fingerprintVerified
        // Release trust is meaningful only for an SDK that is actually available.
        return Self(
            available: available,
            coreVersion: status.coreVersion,
            fingerprint: status.fingerprint,
            mode: status.mode,
            releaseTrustVerified: available && status.releaseTrustVerified
        )
    }
}

struct BroadcastLive2DRendererSummaryFields: Equatable {
    let rendererStatus: String
    let rendererBackend: String
    let sdkAvailable: Bool
    let sdkCoreVersion: Int
    let sdkFingerprintVerified: Bool
    let sdkMode: String
    let sdkReleaseTrustVerified: Bool
    let modelLoadedCount: Int
    let renderedSourceCount: Int
    let renderMissingCount: Int
    let renderFailureCount: Int
    let renderAttemptCount: Int
    let renderSuccessCount: Int
    let renderedPixelCount: Int
    let poseAppliedSourceCount: Int
    let renderCoalescedRequestCount: Int
    let lastRenderDurationMs: Int
    let maxRenderDurationMs: Int
    let lastRenderFailureCode: String
}

enum BroadcastLive2DEvidenceMerge {
    static func merge(
        sourceCount: Int, evidence: BroadcastLive2DRendererEvidence, sdk: BroadcastLive2DSdkStatus
    ) -> BroadcastLive2DRendererSummaryFields {
        let hasSources = sourceCount > 0
        let sdk = hasSources ? sdk : .none
        let active = hasSources && evidence.backendAvailable
            ? evidence
            : BroadcastLive2DRendererEvidence(renderMissingCount: max(0, sourceCount))
        let unavailable = sdk.available ? "sdk-bound-renderer-missing" : "unavailable"

        let status: String
        if !hasSources {
            status = "not-required"
        } else if !active.backendAvailable ||
                    (active.status == "ready" && (!sdk.available || active.backend != BroadcastLive2DRenderBackendNames.cubismMetal)) {
            status = unavailable
        } else {
            status = active.status
        }

        let backend = active.backendAvailable ? active.backend
            : sdk.available ? BroadcastLive2DRenderBackendNames.cubismMetalBinding : "none"
        return BroadcastLive2DRendererSummaryFields(
            rendererStatus: status,
            rendererBackend: backend,
            sdkAvailable: sdk.available,
            sdkCoreVersion: sdk.coreVersion,
            sdkFingerprintVerified: sdk.fingerprintVerified,
            sdkMode: sdk.mode,
            sdkReleaseTrustVerified: sdk.releaseTrustVerified,
            modelLoadedCount: active.modelLoadedCount,
            renderedSourceCount: active.renderedSourceCount,
            renderMissingCount: active.renderMissingCount,
            renderFailureCount: active.renderFailureCount,
            renderAttemptCount: active.renderAttemptCount,
            renderSuccessCount: active.renderSuccessCount,
            renderedPixelCount: active.renderedPixelCount,
            poseAppliedSourceCount: active.poseAppliedSourceCount,
            renderCoalescedRequestCount: active.coalescedRequestCount,
            lastRenderDurationMs: active.lastRenderDurationMs,
            maxRenderDurationMs: active.maxRenderDurationMs,
            lastRenderFailureCode: active.lastFailureCode
        )
    }

    static func jsonLine(
        fields: BroadcastLive2DRendererSummaryFields,
        sourceCount: Int, posePayloadCount: Int, activePoseCount: Int, missingPoseCount: Int
    ) -> String {
        let values: [String: Any] = [
            "sourceCount": sourceCount,
            "posePayloadCount": posePayloadCount,
            "activePoseCount": activePoseCount,
            "missingPoseCount": missingPoseCount,
            "rendererStatus": fields.rendererStatus,
            "rendererBackend": fields.rendererBackend,
            "sdkAvailable": fields.sdkAvailable,
            "sdkCoreVersion": fields.sdkCoreVersion,
            "sdkFingerprintVerified": fields.sdkFingerprintVerified,
            "sdkMode": fields.sdkMode,
            "sdkReleaseTrustVerified": fields.sdkReleaseTrustVerified,
            "modelLoadedCount": fields.modelLoadedCount,
            "renderedSourceCount": fields.renderedSourceCount,
            "renderMissingCount": fields.renderMissingCount,
            "renderFailureCount": fields.renderFailureCount,
            "renderAttemptCount": fields.renderAttemptCount,
            "renderSuccessCount": fields.renderSuccessCount,
            "renderedPixelCount": fields.renderedPixelCount,
            "poseAppliedSourceCount": fields.poseAppliedSourceCount,
            "renderCoalescedRequestCount": fields.renderCoalescedRequestCount,
            "lastRenderDurationMs": fields.lastRenderDurationMs,
            "maxRenderDurationMs": fields.maxRenderDurationMs,
            "lastRenderFailureCode": fields.lastRenderFailureCode
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: values, options: [.sortedKeys]) else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }
}
