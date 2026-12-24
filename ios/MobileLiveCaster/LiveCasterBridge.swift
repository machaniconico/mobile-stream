import UniformTypeIdentifiers
import Foundation
import AVFoundation
import React
import ReplayKit
import Security
import UIKit
import os

private let liveCasterAppGroup = "group.com.mobilelivecaster.app"
private let liveCasterBroadcastExtensionId = "com.mobilelivecaster.app.BroadcastUpload"
let broadcastConfigurationKey = "MobileLiveCaster.broadcastConfiguration.v1"
let broadcastRuntimeStateKey = "MobileLiveCaster.broadcastRuntimeState.v1"
private let broadcastRuntimeStateStaleMillis: Double = 10_000
private let broadcastRuntimeStateFutureSkewMillis: Double = 5_000
private let broadcastCredentialLifetimeMillis: Double = 10 * 60 * 1000
private let broadcastStopAcknowledgementTimeoutMillis: Double = 12_000
private let broadcastQualityUpdateTimeoutMillis: Double = 8_000
private let broadcastSceneUpdateTimeoutMillis: Double = 12_000
private let encoderPreflightEvidenceLifetimeMillis: Double = 10 * 60 * 1_000
private let liveCasterMemoryCriticalThresholdBytes: UInt64 = 64 * 1_024 * 1_024
private let liveCasterMemoryWarningThresholdBytes: UInt64 = 128 * 1_024 * 1_024

enum LiveCasterStatus: String {
    case idle
    case preparing
    case live
    case reconnecting
    case stopping
    case failed

    init?(runtimeStatus: String) {
        switch runtimeStatus {
        case "idle", "stopped":
            self = .idle
        case "preparing", "starting":
            self = .preparing
        case "live", "running", "paused":
            self = .live
        case "reconnecting":
            self = .reconnecting
        case "stopping":
            self = .stopping
        case "failed":
            self = .failed
        default:
            return nil
        }
    }
}

struct LiveCasterHealth {
    var bitrateKbps: Int = 0
    var droppedFrames: Int = 0
    var fps: Int = 0
    var elapsedSeconds: Int = 0
    var reconnectAttempts: Int = 0
    var message: String = "Ready"

    func asDictionary(elapsedSeconds: Int? = nil) -> [String: Any] {
        [
            "bitrateKbps": bitrateKbps,
            "droppedFrames": droppedFrames,
            "fps": fps,
            "elapsedSeconds": elapsedSeconds ?? self.elapsedSeconds,
            "reconnectAttempts": reconnectAttempts,
            "message": message
        ]
    }
}

enum LiveCasterNativeError: LocalizedError {
    case invalidProfile
    case streamKeyMissing
    case invalidDestination
    case sharedStoreUnavailable
    case profileMissing
    case presentationUnavailable
    case broadcastButtonUnavailable
    case qualityDestinationChange
    case qualityRestartRequired
    case broadcastStopPending
    case broadcastAlreadyActive
    case encoderPreflightFailed(String)
    case preparationCancelled

    var errorDescription: String? {
        switch self {
        case .invalidProfile:
            return "Stream profile JSON is invalid"
        case .streamKeyMissing:
            return "Stream key is required"
        case .invalidDestination:
            return "Only valid RTMP and RTMPS destinations are supported"
        case .sharedStoreUnavailable:
            return "App Group storage is unavailable for the broadcast extension"
        case .profileMissing:
            return "Prepare a stream profile before starting"
        case .presentationUnavailable:
            return "Could not present the iOS broadcast picker"
        case .broadcastButtonUnavailable:
            return "Could not open the iOS broadcast picker"
        case .qualityDestinationChange:
            return "Quality update cannot change the stream destination"
        case .qualityRestartRequired:
            return "Stop and restart the iOS broadcast to change width, height, frame rate, or audio bitrate"
        case .broadcastStopPending:
            return "Wait for the current iOS broadcast to finish stopping before starting again"
        case .broadcastAlreadyActive:
            return "Stop the current iOS broadcast before preparing another one"
        case .encoderPreflightFailed(let message):
            return message
        case .preparationCancelled:
            return "Native stream preparation was cancelled before it could be committed"
        }
    }

    var code: String {
        switch self {
        case .invalidProfile:
            return "invalid_profile"
        case .streamKeyMissing:
            return "stream_key_missing"
        case .invalidDestination:
            return "invalid_destination"
        case .sharedStoreUnavailable:
            return "shared_store_unavailable"
        case .profileMissing:
            return "profile_missing"
        case .presentationUnavailable:
            return "presentation_unavailable"
        case .broadcastButtonUnavailable:
            return "broadcast_button_unavailable"
        case .qualityDestinationChange:
            return "quality_destination_change"
        case .qualityRestartRequired:
            return "quality_restart_required"
        case .broadcastStopPending:
            return "broadcast_stop_pending"
        case .broadcastAlreadyActive:
            return "broadcast_already_active"
        case .encoderPreflightFailed:
            return "encoder_preflight_failed"
        case .preparationCancelled:
            return "prepare_cancelled"
        }
    }
}

struct LiveCasterLiveQualityUpdatePolicy {
    struct EncoderSettings: Equatable {
        let width: Int
        let height: Int
        let fps: Int
        let audioBitrateKbps: Int
        var keyframeIntervalSec = 2
        var videoProfile = "baseline"
        var bitrateMode = "cbr"
        var audioSampleRateHz = 44_100
        var audioChannels = 2
    }

    static func requiresRestart(
        current: EncoderSettings,
        next: EncoderSettings,
        isActive: Bool
    ) -> Bool {
        isActive && current != next
    }

    @discardableResult
    static func apply<Configuration>(
        current: inout Configuration,
        next: Configuration,
        currentSettings: EncoderSettings?,
        nextSettings: EncoderSettings,
        isActive: Bool
    ) -> Bool {
        if let currentSettings,
           requiresRestart(current: currentSettings, next: nextSettings, isActive: isActive) {
            return false
        }
        current = next
        return true
    }
}

struct LiveCasterQualityUpdateStatePolicy {
    enum Rejection: Equatable {
        case stopping
        case missingHandoff
    }

    struct Decision: Equatable {
        let rejection: Rejection?
        let locksImmutableEncoderSettings: Bool
        let requiresRuntimeAcknowledgement: Bool
    }

    private static let immutableSettingsLockedStatuses = Set([
        "preparing",
        "live",
        "reconnecting"
    ])
    private static let runtimeOwnedStatuses = Set([
        "live",
        "reconnecting"
    ])

    static func decision(
        status: String,
        hasBroadcastHandoff: Bool,
        stopPending: Bool
    ) -> Decision {
        if stopPending || status == "stopping" {
            return Decision(
                rejection: .stopping,
                locksImmutableEncoderSettings: true,
                requiresRuntimeAcknowledgement: false
            )
        }

        let locksImmutableEncoderSettings = immutableSettingsLockedStatuses.contains(status)
        if runtimeOwnedStatuses.contains(status), !hasBroadcastHandoff {
            return Decision(
                rejection: .missingHandoff,
                locksImmutableEncoderSettings: locksImmutableEncoderSettings,
                requiresRuntimeAcknowledgement: false
            )
        }
        return Decision(
            rejection: nil,
            locksImmutableEncoderSettings: locksImmutableEncoderSettings,
            requiresRuntimeAcknowledgement: locksImmutableEncoderSettings && hasBroadcastHandoff
        )
    }
}

struct LiveCasterPersistedHandoffRecoveryPolicy {
    enum Decision: Equatable {
        case adoptActiveRuntime
        case retainActiveOwnerGuard
        case discardOrphan
    }

    private static let runtimeFreshnessMillis: Double = 10_000
    private static let runtimeFutureSkewMillis: Double = 5_000
    private static let activeRuntimeStatuses = Set([
        "preparing",
        "starting",
        "live",
        "running",
        "paused",
        "reconnecting"
    ])
    private static let terminalRuntimeStatuses = Set(["idle", "failed"])

    static func decision(
        configurationHandoffID: String,
        runtimeHandoffID: String,
        runtimeStatus: String,
        runtimeUpdatedAt: Double,
        extensionFinishedAt: Double,
        publisherShutdownConfirmed: Bool?,
        extensionLeaseActive: Bool,
        hasPendingControlAction: Bool,
        nowMillis: Double
    ) -> Decision {
        guard extensionLeaseActive else {
            return .discardOrphan
        }
        guard
            nowMillis.isFinite,
            let configurationHandoffUUID = UUID(uuidString: configurationHandoffID),
            let runtimeHandoffUUID = UUID(uuidString: runtimeHandoffID),
            configurationHandoffUUID == runtimeHandoffUUID
        else {
            return .retainActiveOwnerGuard
        }
        if terminalRuntimeStatuses.contains(runtimeStatus) {
            return .retainActiveOwnerGuard
        }
        guard
            runtimeUpdatedAt.isFinite,
            runtimeUpdatedAt > 0,
            runtimeUpdatedAt <= nowMillis + runtimeFutureSkewMillis,
            nowMillis - runtimeUpdatedAt <= runtimeFreshnessMillis,
            activeRuntimeStatuses.contains(runtimeStatus),
            extensionFinishedAt <= 0,
            publisherShutdownConfirmed == nil,
            !hasPendingControlAction
        else {
            return .retainActiveOwnerGuard
        }
        return .adoptActiveRuntime
    }
}

struct LiveCasterPersistedConfigurationRecoveryPolicy {
    private static let runtimeFutureSkewMillis: Double = 5_000

    enum ConfigurationSource: Equatable {
        case proposed
        case baseline
    }

    static func configurationSource(
        configurationQualityUpdateRequestID: String?,
        hasQualityUpdateBaseline: Bool,
        runtimeQualityUpdateRequestID: String?,
        runtimeQualityUpdateStatus: String
    ) -> ConfigurationSource? {
        guard let configurationQualityUpdateRequestID else {
            return .proposed
        }
        guard
            UUID(uuidString: configurationQualityUpdateRequestID) != nil,
            hasQualityUpdateBaseline
        else {
            return nil
        }
        if runtimeQualityUpdateRequestID == configurationQualityUpdateRequestID,
           runtimeQualityUpdateStatus == "applied" {
            return .proposed
        }
        return .baseline
    }

    static func shouldFinalizeQualityUpdate(
        configurationQualityUpdateRequestID: String?,
        runtimeQualityUpdateRequestID: String?,
        runtimeQualityUpdateStatus: String
    ) -> Bool {
        guard
            let configurationQualityUpdateRequestID,
            runtimeQualityUpdateRequestID == configurationQualityUpdateRequestID
        else {
            return false
        }
        return runtimeQualityUpdateStatus == "applied" || runtimeQualityUpdateStatus == "failed"
    }

    static func permitsRecovery(
        configurationHandoffID: String,
        configurationCreatedAt: Double,
        configurationExpiresAt: Double,
        configurationQualityUpdateRequestID: String?,
        hasQualityUpdateBaseline: Bool,
        runtimeHandoffID: String,
        runtimeStatus: String,
        runtimeUpdatedAt: Double,
        runtimeQualityUpdateRequestID: String?,
        runtimeQualityUpdateStatus: String,
        extensionFinishedAt: Double,
        publisherShutdownConfirmed: Bool?,
        extensionLeaseActive: Bool,
        hasPendingControlAction: Bool,
        nowMillis: Double
    ) -> Bool {
        guard
            nowMillis.isFinite,
            configurationCreatedAt.isFinite,
            configurationCreatedAt > 0,
            configurationCreatedAt <= nowMillis + runtimeFutureSkewMillis,
            configurationExpiresAt.isFinite,
            configurationExpiresAt > 0,
            LiveCasterPersistedHandoffRecoveryPolicy.decision(
                configurationHandoffID: configurationHandoffID,
                runtimeHandoffID: runtimeHandoffID,
                runtimeStatus: runtimeStatus,
                runtimeUpdatedAt: runtimeUpdatedAt,
                extensionFinishedAt: extensionFinishedAt,
                publisherShutdownConfirmed: publisherShutdownConfirmed,
                extensionLeaseActive: extensionLeaseActive,
                hasPendingControlAction: hasPendingControlAction,
                nowMillis: nowMillis
            ) == .adoptActiveRuntime,
            configurationSource(
                configurationQualityUpdateRequestID: configurationQualityUpdateRequestID,
                hasQualityUpdateBaseline: hasQualityUpdateBaseline,
                runtimeQualityUpdateRequestID: runtimeQualityUpdateRequestID,
                runtimeQualityUpdateStatus: runtimeQualityUpdateStatus
            ) != nil
        else {
            return false
        }
        return true
    }
}

struct LiveCasterPendingQualityMetadataPolicy {
    static func sceneUpdatedPayload(
        persistedPayload: [String: Any],
        handoffID: String,
        renderGraphJSON: String,
        transitionJSON: String,
        updatedAt: Double
    ) -> [String: Any]? {
        guard
            updatedAt.isFinite,
            updatedAt > 0,
            (persistedPayload["schemaVersion"] as? NSNumber)?.intValue == 1,
            let persistedHandoffID = persistedPayload["handoffId"] as? String,
            let persistedHandoffUUID = UUID(uuidString: persistedHandoffID),
            let expectedHandoffUUID = UUID(uuidString: handoffID),
            persistedHandoffUUID == expectedHandoffUUID,
            let requestID = persistedPayload["qualityUpdateRequestId"] as? String,
            UUID(uuidString: requestID) != nil,
            let baselinePayload = persistedPayload["qualityUpdateBaseline"] as? [String: Any],
            (baselinePayload["schemaVersion"] as? NSNumber)?.intValue == 1
        else {
            return nil
        }

        var updatedPayload = persistedPayload
        updatedPayload["renderGraphUpdatedAt"] = updatedAt
        updatedPayload["renderGraph"] = renderGraphJSON
        updatedPayload["transitionJson"] = transitionJSON
        return updatedPayload
    }
}

struct LiveCasterQualityUpdateTransactionCoordinator<Value> {
    struct Pending {
        let requestID: String
        let handoffID: String
        let value: Value
    }

    enum Outcome: Equatable {
        case applied(appliedTargetKbps: Int)
        case failed(message: String, appliedTargetKbps: Int)
        case superseded
        case timedOut
        case cancelled(code: String, message: String)

        var persistedMetadataAction: PersistedMetadataAction {
            switch self {
            case .applied:
                return .commitProposal
            case .failed, .cancelled:
                return .rollbackBaseline
            case .superseded, .timedOut:
                return .preservePending
            }
        }
    }

    enum PersistedMetadataAction: Equatable {
        case commitProposal
        case rollbackBaseline
        case preservePending
    }

    struct Settlement {
        let transaction: Pending
        let outcome: Outcome
    }

    private(set) var pending: Pending?

    var hasPending: Bool {
        pending != nil
    }

    @discardableResult
    mutating func begin(requestID: String, handoffID: String, value: Value) -> Settlement? {
        let superseded = pending.map { Settlement(transaction: $0, outcome: .superseded) }
        pending = Pending(requestID: requestID, handoffID: handoffID, value: value)
        return superseded
    }

    mutating func acknowledge(
        requestID: String,
        handoffID: String,
        status: String,
        appliedTargetKbps: Int,
        failure: String,
        isFresh: Bool
    ) -> Settlement? {
        guard
            isFresh,
            let current = pending,
            current.requestID == requestID,
            current.handoffID == handoffID
        else {
            return nil
        }

        let outcome: Outcome
        switch status {
        case "applied":
            outcome = .applied(appliedTargetKbps: appliedTargetKbps)
        case "failed":
            outcome = .failed(message: failure, appliedTargetKbps: appliedTargetKbps)
        default:
            return nil
        }
        pending = nil
        return Settlement(transaction: current, outcome: outcome)
    }

    mutating func timeout(requestID: String) -> Settlement? {
        guard let current = pending, current.requestID == requestID else {
            return nil
        }
        pending = nil
        return Settlement(transaction: current, outcome: .timedOut)
    }

    mutating func cancel(outcome: Outcome) -> Settlement? {
        guard let current = pending else {
            return nil
        }
        pending = nil
        return Settlement(transaction: current, outcome: outcome)
    }
}

struct LiveCasterSceneUpdateTransactionCoordinator<Value> {
    struct Pending {
        let renderGraphUpdatedAt: Double
        let handoffID: String
        let value: Value
    }

    enum Outcome: Equatable {
        case applied
        case failed(message: String)
        case superseded
        case timedOut
        case cancelled(code: String, message: String)
    }

    struct Settlement {
        let transaction: Pending
        let outcome: Outcome
    }

    private(set) var pending: Pending?

    var hasPending: Bool {
        pending != nil
    }

    @discardableResult
    mutating func begin(
        renderGraphUpdatedAt: Double,
        handoffID: String,
        value: Value
    ) -> Settlement? {
        let superseded = pending.map { Settlement(transaction: $0, outcome: .superseded) }
        pending = Pending(
            renderGraphUpdatedAt: renderGraphUpdatedAt,
            handoffID: handoffID,
            value: value
        )
        return superseded
    }

    mutating func acknowledge(
        activeRenderGraphUpdatedAt: Double,
        rejectedRenderGraphUpdatedAt: Double,
        handoffID: String,
        failure: String,
        isFresh: Bool
    ) -> Settlement? {
        guard
            isFresh,
            let current = pending,
            current.handoffID == handoffID
        else {
            return nil
        }

        let outcome: Outcome
        if rejectedRenderGraphUpdatedAt == current.renderGraphUpdatedAt {
            outcome = .failed(message: failure)
        } else if activeRenderGraphUpdatedAt == current.renderGraphUpdatedAt {
            outcome = .applied
        } else {
            return nil
        }
        pending = nil
        return Settlement(transaction: current, outcome: outcome)
    }

    mutating func timeout(renderGraphUpdatedAt: Double) -> Settlement? {
        guard
            let current = pending,
            current.renderGraphUpdatedAt == renderGraphUpdatedAt
        else {
            return nil
        }
        pending = nil
        return Settlement(transaction: current, outcome: .timedOut)
    }

    mutating func cancel(outcome: Outcome) -> Settlement? {
        guard let current = pending else {
            return nil
        }
        pending = nil
        return Settlement(transaction: current, outcome: outcome)
    }
}

extension LiveCasterEncoderSettings: PreflightEncoderSettings {}
typealias LiveCasterEncoderPreflightConfiguration = EncoderProbeConfiguration<LiveCasterEncoderSettings>

struct LiveCasterPreparedConfiguration {
    let encoderSettings: LiveCasterEncoderSettings
    let destinationName: String
    let serverURL: String
    let streamKey: String
    let publishURL: String
    let width: Int
    let height: Int
    let fps: Int
    let videoBitrateKbps: Int
    let audioBitrateKbps: Int
    let micEffects: LiveCasterMicEffectsConfiguration
    let broadcastMixer: LiveCasterBroadcastMixerConfiguration

    init(profileJSON: String) throws {
        guard
            let data = profileJSON.data(using: .utf8),
            let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
            let destination = root["destination"] as? [String: Any],
            let encoderConfiguration = try? LiveCasterEncoderPreflightConfiguration(profileJSON: profileJSON)
        else {
            throw LiveCasterNativeError.invalidProfile
        }

        let rawServerURL = Self.stringValue(destination["serverUrl"])
        let rawStreamKey = Self.stringValue(destination["streamKey"])
        let normalizedDestination = Self.normalizeDestination(serverURL: rawServerURL, streamKey: rawStreamKey)
        guard !normalizedDestination.streamKey.isEmpty else {
            throw LiveCasterNativeError.streamKeyMissing
        }

        let endpoint = Self.buildPublishURL(serverURL: normalizedDestination.serverURL, streamKey: normalizedDestination.streamKey)
        guard
            let url = URL(string: endpoint),
            let scheme = url.scheme?.lowercased(),
            scheme == "rtmp" || scheme == "rtmps",
            url.host?.isEmpty == false
        else {
            throw LiveCasterNativeError.invalidDestination
        }

        destinationName = Self.stringValue(destination["presetId"], fallback: "custom-rtmps")
        serverURL = normalizedDestination.serverURL
        streamKey = normalizedDestination.streamKey
        publishURL = endpoint
        width = encoderConfiguration.width
        height = encoderConfiguration.height
        fps = encoderConfiguration.fps
        videoBitrateKbps = encoderConfiguration.videoBitrateKbps
        audioBitrateKbps = encoderConfiguration.audioBitrateKbps
        encoderSettings = encoderConfiguration.encoderSettings
        micEffects = LiveCasterMicEffectsConfiguration(payload: root["micEffects"] as? [String: Any])
        broadcastMixer = LiveCasterBroadcastMixerConfiguration(payload: root["broadcastMixer"] as? [String: Any])
    }

    fileprivate init(persistedPayload: [String: Any], recoveredPublishURL: String) throws {
        let normalizedPublishURL = recoveredPublishURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard
            (persistedPayload["schemaVersion"] as? NSNumber)?.intValue == 1,
            let destination = Self.splitPublishURL(normalizedPublishURL),
            Self.buildPublishURL(serverURL: destination.serverURL, streamKey: destination.streamKey) == normalizedPublishURL,
            let rawDestinationName = persistedPayload["destinationName"] as? String,
            !rawDestinationName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            let persistedWidth = Self.requiredInt(persistedPayload["width"], range: 360...3840),
            let persistedHeight = Self.requiredInt(persistedPayload["height"], range: 360...2160),
            let persistedFps = Self.requiredInt(persistedPayload["fps"], range: 15...60),
            let persistedVideoBitrateKbps = Self.requiredInt(
                persistedPayload["videoBitrateKbps"],
                range: 800...20000
            ),
            let persistedAudioBitrateKbps = Self.requiredInt(
                persistedPayload["audioBitrateKbps"],
                range: 64...320
            ),
            let persistedEncoderSettings = LiveCasterEncoderSettings.parse(persistedPayload),
            let persistedMicEffects = persistedPayload["micEffects"] as? [String: Any],
            let persistedBroadcastMixer = persistedPayload["broadcastMixer"] as? [String: Any]
        else {
            throw LiveCasterNativeError.invalidProfile
        }

        destinationName = rawDestinationName.trimmingCharacters(in: .whitespacesAndNewlines)
        serverURL = destination.serverURL
        streamKey = destination.streamKey
        publishURL = normalizedPublishURL
        width = persistedWidth
        height = persistedHeight
        fps = persistedFps
        videoBitrateKbps = persistedVideoBitrateKbps
        audioBitrateKbps = persistedAudioBitrateKbps
        encoderSettings = persistedEncoderSettings
        micEffects = LiveCasterMicEffectsConfiguration(payload: persistedMicEffects)
        broadcastMixer = LiveCasterBroadcastMixerConfiguration(payload: persistedBroadcastMixer)
    }

    func payload(
        renderGraphJSON: String,
        transitionJSON: String,
        handoffID: String,
        expiresAt: Double,
        qualityUpdateRequestID: String? = nil,
        qualityUpdateBaseline: LiveCasterPreparedConfiguration? = nil,
        renderGraphUpdatedAt: Double? = nil
    ) -> [String: Any] {
        let now = Date().timeIntervalSince1970 * 1000
        let resolvedRenderGraphUpdatedAt = renderGraphUpdatedAt.flatMap {
            $0.isFinite && $0 > 0 ? $0 : nil
        } ?? now
        var payload = persistedRecoveryMetadataPayload
        payload["createdAt"] = now
        payload["expiresAt"] = expiresAt
        payload["handoffId"] = handoffID
        payload["preferredExtension"] = liveCasterBroadcastExtensionId
        payload["renderGraphUpdatedAt"] = resolvedRenderGraphUpdatedAt
        payload["renderGraph"] = renderGraphJSON
        payload["transitionJson"] = transitionJSON
        if let qualityUpdateRequestID,
           let requestUUID = UUID(uuidString: qualityUpdateRequestID),
           let qualityUpdateBaseline {
            payload["qualityUpdateRequestId"] = requestUUID.uuidString.lowercased()
            payload["qualityUpdateBaseline"] = qualityUpdateBaseline.persistedRecoveryMetadataPayload
        }
        return payload
    }

    private var persistedRecoveryMetadataPayload: [String: Any] {
        [
            "schemaVersion": 1,
            "destinationName": destinationName,
            "width": width,
            "height": height,
            "fps": fps,
            "videoBitrateKbps": videoBitrateKbps,
            "audioBitrateKbps": audioBitrateKbps,
            "micEffects": micEffects.payload,
            "broadcastMixer": broadcastMixer.payload
        ].merging(encoderSettings.payload) { _, setting in setting }
    }

    func hasSameDestination(as other: LiveCasterPreparedConfiguration) -> Bool {
        publishURL == other.publishURL
    }

    var liveEncoderSettings: LiveCasterLiveQualityUpdatePolicy.EncoderSettings {
        LiveCasterLiveQualityUpdatePolicy.EncoderSettings(
            width: width,
            height: height,
            fps: fps,
            audioBitrateKbps: audioBitrateKbps,
            keyframeIntervalSec: encoderSettings.keyframeIntervalSec,
            videoProfile: encoderSettings.videoProfile.rawValue,
            bitrateMode: encoderSettings.bitrateMode.rawValue,
            audioSampleRateHz: encoderSettings.audioSampleRateHz,
            audioChannels: encoderSettings.audioChannels
        )
    }

    private static func normalizeDestination(serverURL: String, streamKey: String) -> (serverURL: String, streamKey: String) {
        let normalizedServerURL = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedStreamKey = streamKey.trimmingCharacters(in: .whitespacesAndNewlines).trimmingLeadingSlashes()
        if let splitURL = splitPublishURL(normalizedStreamKey) {
            return splitURL
        }
        return (normalizedServerURL, normalizedStreamKey)
    }

    private static func buildPublishURL(serverURL: String, streamKey: String) -> String {
        let normalizedServerURL = serverURL.trimmingCharacters(in: .whitespacesAndNewlines).trimmingTrailingSlashes()
        if let placeholderRange = normalizedServerURL.range(of: "{stream_key}", options: [.caseInsensitive]) {
            return normalizedServerURL.replacingCharacters(in: placeholderRange, with: streamKey)
        }
        if normalizedServerURL.hasSuffix("/\(streamKey)") {
            return normalizedServerURL
        }
        return "\(normalizedServerURL)/\(streamKey)"
    }

    private static func splitPublishURL(_ rawValue: String) -> (serverURL: String, streamKey: String)? {
        let normalized = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard
            normalized.lowercased().hasPrefix("rtmp://") || normalized.lowercased().hasPrefix("rtmps://"),
            let url = URL(string: normalized),
            let scheme = url.scheme?.lowercased(),
            scheme == "rtmp" || scheme == "rtmps",
            let host = url.host,
            !host.isEmpty,
            url.user == nil,
            url.password == nil,
            url.fragment == nil
        else {
            return nil
        }

        let segments = url.path.split(separator: "/").map(String.init)
        guard !segments.isEmpty else {
            return nil
        }

        let port = url.port.map { ":\($0)" } ?? ""
        let endpointPath = segments.dropLast().joined(separator: "/")
        let serverPath = endpointPath.isEmpty ? "" : "/\(endpointPath)"
        let query = url.query.map { "?\($0)" } ?? ""
        let streamKey = "\(segments.last ?? "")\(query)"
        let serverURL = "\(scheme)://\(host)\(port)\(serverPath)"
        guard buildPublishURL(serverURL: serverURL, streamKey: streamKey) == normalized else {
            return nil
        }
        return (serverURL, streamKey)
    }

    private static func stringValue(_ value: Any?, fallback: String = "") -> String {
        if let stringValue = value as? String {
            return stringValue
        }
        if let numberValue = value as? NSNumber {
            return numberValue.stringValue
        }
        return fallback
    }

    private static func intValue(_ value: Any?, fallback: Int, range: ClosedRange<Int>) -> Int {
        let parsed: Int?
        if let numberValue = value as? NSNumber {
            parsed = numberValue.intValue
        } else if let stringValue = value as? String {
            parsed = Int(stringValue)
        } else {
            parsed = nil
        }
        guard let parsed else {
            return fallback
        }
        return min(max(parsed, range.lowerBound), range.upperBound)
    }

    private static func requiredInt(_ value: Any?, range: ClosedRange<Int>) -> Int? {
        guard
            let numberValue = value as? NSNumber,
            CFGetTypeID(numberValue) != CFBooleanGetTypeID(),
            numberValue.doubleValue.isFinite,
            numberValue.doubleValue.rounded() == numberValue.doubleValue,
            numberValue.doubleValue >= Double(Int.min),
            numberValue.doubleValue <= Double(Int.max),
            range.contains(numberValue.intValue)
        else {
            return nil
        }
        return numberValue.intValue
    }
}

struct LiveCasterMicEffectsConfiguration {
    let enabled: Bool
    let presetId: String
    let inputGainDb: Double
    let noiseGateDb: Double
    let compression: Double
    let duckingEnabled: Bool
    let duckingThresholdDb: Double
    let duckingAttenuationDb: Double
    let duckingAttackMs: Double
    let duckingHoldMs: Double
    let duckingReleaseMs: Double
    let compressorAdvancedEnabled: Bool
    let compressorThresholdDb: Double
    let compressorRatio: Double
    let compressorKneeDb: Double
    let compressorAttackMs: Double
    let compressorReleaseMs: Double
    let compressorMakeupGainDb: Double
    let eqLowDb: Double
    let eqMidDb: Double
    let eqHighDb: Double
    let voicePitchSemitones: Double
    let reverbMix: Double
    let monitorEnabled: Bool
    let monitorVolume: Double
    let monitorHeadphonesOnly: Bool
    let voicePitchEngine: String

    init(payload: [String: Any]?) {
        enabled = Self.boolValue(payload?["enabled"], fallback: false)
        presetId = Self.stringValue(payload?["presetId"], fallback: "clean")
        inputGainDb = Self.doubleValue(payload?["inputGainDb"], fallback: 0, range: -12...12)
        noiseGateDb = Self.doubleValue(payload?["noiseGateDb"], fallback: -60, range: (-70)...(-25))
        compression = Self.doubleValue(payload?["compression"], fallback: 0.15, range: 0...1)
        duckingEnabled = Self.boolValue(payload?["duckingEnabled"], fallback: false)
        duckingThresholdDb = Self.doubleValue(payload?["duckingThresholdDb"], fallback: -32, range: (-60)...(-10))
        duckingAttenuationDb = Self.doubleValue(payload?["duckingAttenuationDb"], fallback: 12, range: 0...24)
        duckingAttackMs = Self.doubleValue(payload?["duckingAttackMs"], fallback: 20, range: 5...250)
        duckingHoldMs = Self.doubleValue(payload?["duckingHoldMs"], fallback: 180, range: 0...1_000)
        duckingReleaseMs = Self.doubleValue(payload?["duckingReleaseMs"], fallback: 350, range: 50...2_000)
        compressorAdvancedEnabled = Self.boolValue(payload?["compressorAdvancedEnabled"], fallback: false)
        compressorThresholdDb = Self.doubleValue(payload?["compressorThresholdDb"], fallback: -12, range: (-40)...(-3))
        compressorRatio = Self.doubleValue(payload?["compressorRatio"], fallback: 4, range: 1...20)
        compressorKneeDb = Self.doubleValue(payload?["compressorKneeDb"], fallback: 6, range: 0...12)
        compressorAttackMs = Self.doubleValue(payload?["compressorAttackMs"], fallback: 8, range: 1...100)
        compressorReleaseMs = Self.doubleValue(payload?["compressorReleaseMs"], fallback: 120, range: 20...1_000)
        compressorMakeupGainDb = Self.doubleValue(payload?["compressorMakeupGainDb"], fallback: 0, range: 0...12)
        eqLowDb = Self.doubleValue(payload?["eqLowDb"], fallback: 0, range: -12...12)
        eqMidDb = Self.doubleValue(payload?["eqMidDb"], fallback: 0, range: -12...12)
        eqHighDb = Self.doubleValue(payload?["eqHighDb"], fallback: 0, range: -12...12)
        voicePitchSemitones = Self.doubleValue(payload?["voicePitchSemitones"], fallback: 0, range: -12...12)
        reverbMix = Self.doubleValue(payload?["reverbMix"], fallback: 0, range: 0...0.5)
        monitorEnabled = Self.boolValue(payload?["monitorEnabled"], fallback: false)
        monitorVolume = Self.doubleValue(payload?["monitorVolume"], fallback: 0.45, range: 0...1)
        monitorHeadphonesOnly = Self.boolValue(payload?["monitorHeadphonesOnly"], fallback: true)
        voicePitchEngine = (payload?["voicePitchEngine"] as? String) == "signalsmith"
            ? "signalsmith"
            : "legacy"
    }

    var payload: [String: Any] {
        [
            "enabled": enabled,
            "presetId": presetId,
            "inputGainDb": inputGainDb,
            "noiseGateDb": noiseGateDb,
            "compression": compression,
            "duckingEnabled": duckingEnabled,
            "duckingThresholdDb": duckingThresholdDb,
            "duckingAttenuationDb": duckingAttenuationDb,
            "duckingAttackMs": duckingAttackMs,
            "duckingHoldMs": duckingHoldMs,
            "duckingReleaseMs": duckingReleaseMs,
            "compressorAdvancedEnabled": compressorAdvancedEnabled,
            "compressorThresholdDb": compressorThresholdDb,
            "compressorRatio": compressorRatio,
            "compressorKneeDb": compressorKneeDb,
            "compressorAttackMs": compressorAttackMs,
            "compressorReleaseMs": compressorReleaseMs,
            "compressorMakeupGainDb": compressorMakeupGainDb,
            "eqLowDb": eqLowDb,
            "eqMidDb": eqMidDb,
            "eqHighDb": eqHighDb,
            "voicePitchSemitones": voicePitchSemitones,
            "reverbMix": reverbMix,
            "monitorEnabled": monitorEnabled,
            "monitorVolume": monitorVolume,
            "monitorHeadphonesOnly": monitorHeadphonesOnly,
            "voicePitchEngine": voicePitchEngine
        ]
    }

    private static func stringValue(_ value: Any?, fallback: String) -> String {
        if let stringValue = value as? String {
            let normalized = stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            return normalized.isEmpty ? fallback : normalized
        }
        if let numberValue = value as? NSNumber {
            return numberValue.stringValue
        }
        return fallback
    }

    private static func boolValue(_ value: Any?, fallback: Bool) -> Bool {
        if let boolValue = value as? Bool {
            return boolValue
        }
        if let numberValue = value as? NSNumber {
            return numberValue.boolValue
        }
        if let stringValue = value as? String {
            switch stringValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            case "true", "1", "yes":
                return true
            case "false", "0", "no":
                return false
            default:
                break
            }
        }
        return fallback
    }

    private static func doubleValue(_ value: Any?, fallback: Double, range: ClosedRange<Double>) -> Double {
        let parsed: Double?
        if let numberValue = value as? NSNumber {
            parsed = numberValue.doubleValue
        } else if let stringValue = value as? String {
            parsed = Double(stringValue)
        } else {
            parsed = nil
        }
        guard let parsed, parsed.isFinite else {
            return fallback
        }
        return min(max(parsed, range.lowerBound), range.upperBound)
    }
}

struct LiveCasterBroadcastMixerConfiguration {
    let mic: LiveCasterBroadcastMixerChannelConfiguration
    let appAudio: LiveCasterBroadcastMixerChannelConfiguration
    let chatReadout: LiveCasterBroadcastMixerChannelConfiguration

    init(payload: [String: Any]?) {
        mic = LiveCasterBroadcastMixerChannelConfiguration(payload: payload?["mic"] as? [String: Any], fallbackVolume: 1)
        appAudio = LiveCasterBroadcastMixerChannelConfiguration(payload: payload?["appAudio"] as? [String: Any], fallbackVolume: 0.85)
        chatReadout = LiveCasterBroadcastMixerChannelConfiguration(payload: payload?["chatReadout"] as? [String: Any], fallbackVolume: 0.85)
    }

    var payload: [String: Any] {
        [
            "mic": mic.payload,
            "appAudio": appAudio.payload,
            "chatReadout": chatReadout.payload
        ]
    }
}

struct LiveCasterBroadcastMixerChannelConfiguration {
    let volume: Double
    let muted: Bool

    var effectiveVolume: Double {
        muted ? 0 : volume
    }

    init(payload: [String: Any]?, fallbackVolume: Double) {
        volume = Self.doubleValue(payload?["volume"], fallback: fallbackVolume, range: 0...1)
        muted = Self.boolValue(payload?["muted"], fallback: false)
    }

    var payload: [String: Any] {
        [
            "volume": volume,
            "muted": muted
        ]
    }

    private static func doubleValue(_ value: Any?, fallback: Double, range: ClosedRange<Double>) -> Double {
        let parsed: Double?
        if let doubleValue = value as? Double {
            parsed = doubleValue
        } else if let numberValue = value as? NSNumber {
            parsed = numberValue.doubleValue
        } else if let stringValue = value as? String {
            parsed = Double(stringValue.trimmingCharacters(in: .whitespacesAndNewlines))
        } else {
            parsed = nil
        }
        guard let parsed else {
            return fallback
        }
        return min(max(parsed, range.lowerBound), range.upperBound)
    }

    private static func boolValue(_ value: Any?, fallback: Bool) -> Bool {
        if let boolValue = value as? Bool {
            return boolValue
        }
        if let numberValue = value as? NSNumber {
            return numberValue.boolValue
        }
        if let stringValue = value as? String {
            let normalized = stringValue.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if ["true", "yes", "1"].contains(normalized) {
                return true
            }
            if ["false", "no", "0"].contains(normalized) {
                return false
            }
        }
        return fallback
    }
}

private struct LiveCasterHostRecoveryCredential: Codable {
    let schemaVersion: Int
    let handoffID: String
    let publishURL: String

    enum CodingKeys: String, CodingKey {
        case schemaVersion
        case handoffID = "handoffId"
        case publishURL = "publishUrl"
    }
}

private enum LiveCasterHostCredentialAccessGroupError: LocalizedError {
    case accessGroupProbeFailed(OSStatus)
    case accessGroupMissing
    case accessGroupProbeCleanupFailed(OSStatus)

    var errorDescription: String? {
        switch self {
        case .accessGroupProbeFailed(let status):
            return "Could not derive the host Keychain access group (status \(status))"
        case .accessGroupMissing:
            return "The host Keychain did not return its private access group"
        case .accessGroupProbeCleanupFailed(let status):
            return "Could not clean up the host Keychain access-group probe (status \(status))"
        }
    }
}

private enum LiveCasterHostRecoveryCredentialStore {
    private static let service = "com.mobilelivecaster.broadcast-host-recovery"
    private static let accessGroupProbeService = "com.mobilelivecaster.broadcast-host-recovery.access-group-probe"
    private static let accountPrefix = "publish-url."
    private static let schemaVersion = 1
    private static let hostPrivateAccessGroupResult: Result<String, Error> = Result {
        try discoverHostPrivateAccessGroup()
    }

    static func savePublishURL(_ publishURL: String, handoffID: String) throws {
        let normalizedHandoffID = try normalizeHandoffID(handoffID)
        guard !publishURL.isEmpty else {
            throw LiveCasterBroadcastCredentialStoreError.invalidPublishURL
        }
        let credential = LiveCasterHostRecoveryCredential(
            schemaVersion: schemaVersion,
            handoffID: normalizedHandoffID,
            publishURL: publishURL
        )
        guard let data = try? JSONEncoder().encode(credential) else {
            throw LiveCasterBroadcastCredentialStoreError.encodeFailed
        }

        try clearAll()
        var query = try baseQuery(account: accountName(handoffID: normalizedHandoffID))
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw LiveCasterBroadcastCredentialStoreError.saveFailed(status)
        }
    }

    static func loadPublishURL(handoffID: String) throws -> String? {
        let normalizedHandoffID = try normalizeHandoffID(handoffID)
        var query = try baseQuery(account: accountName(handoffID: normalizedHandoffID))
        query[kSecReturnData as String] = kCFBooleanTrue
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess, let data = result as? Data else {
            throw LiveCasterBroadcastCredentialStoreError.loadFailed(status)
        }
        guard let credential = try? JSONDecoder().decode(LiveCasterHostRecoveryCredential.self, from: data) else {
            try clear(handoffID: normalizedHandoffID)
            throw LiveCasterBroadcastCredentialStoreError.decodeFailed
        }
        guard
            credential.schemaVersion == schemaVersion,
            credential.handoffID == normalizedHandoffID,
            !credential.publishURL.isEmpty
        else {
            try clear(handoffID: normalizedHandoffID)
            throw LiveCasterBroadcastCredentialStoreError.handoffMismatch
        }
        return credential.publishURL
    }

    static func clear(handoffID: String) throws {
        let normalizedHandoffID = try normalizeHandoffID(handoffID)
        try delete(baseQuery(account: accountName(handoffID: normalizedHandoffID)))
    }

    private static func clearAll() throws {
        try delete(baseServiceQuery())
    }

    private static func delete(_ query: [String: Any]) throws {
        var lastStatus = errSecSuccess
        for attempt in 0..<3 {
            let status = SecItemDelete(query as CFDictionary)
            if status == errSecSuccess || status == errSecItemNotFound {
                return
            }
            lastStatus = status
            guard attempt < 2, status == errSecNotAvailable || status == errSecInteractionNotAllowed else {
                break
            }
            Thread.sleep(forTimeInterval: 0.05 * Double(attempt + 1))
        }
        throw LiveCasterBroadcastCredentialStoreError.clearFailed(lastStatus)
    }

    private static func normalizeHandoffID(_ handoffID: String) throws -> String {
        guard let uuid = UUID(uuidString: handoffID) else {
            throw LiveCasterBroadcastCredentialStoreError.invalidHandoffID
        }
        return uuid.uuidString.lowercased()
    }

    private static func accountName(handoffID: String) -> String {
        "\(accountPrefix)\(handoffID)"
    }

    private static func hostPrivateAccessGroup() throws -> String {
        try hostPrivateAccessGroupResult.get()
    }

    private static func discoverHostPrivateAccessGroup() throws -> String {
        let account = UUID().uuidString.lowercased()
        var addQuery = accessGroupProbeIdentityQuery(account: account)
        addQuery[kSecValueData as String] = Data("host-access-group-probe".utf8)
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        addQuery[kSecReturnAttributes as String] = kCFBooleanTrue

        var result: CFTypeRef?
        let addStatus = SecItemAdd(addQuery as CFDictionary, &result)
        guard addStatus == errSecSuccess else {
            throw LiveCasterHostCredentialAccessGroupError.accessGroupProbeFailed(addStatus)
        }
        guard
            let attributes = result as? [String: Any],
            let accessGroup = attributes[kSecAttrAccessGroup as String] as? String,
            !accessGroup.isEmpty
        else {
            _ = SecItemDelete(accessGroupProbeIdentityQuery(account: account) as CFDictionary)
            throw LiveCasterHostCredentialAccessGroupError.accessGroupMissing
        }

        var deleteQuery = accessGroupProbeIdentityQuery(account: account)
        deleteQuery[kSecAttrAccessGroup as String] = accessGroup
        let deleteStatus = SecItemDelete(deleteQuery as CFDictionary)
        guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
            throw LiveCasterHostCredentialAccessGroupError.accessGroupProbeCleanupFailed(deleteStatus)
        }
        return accessGroup
    }

    private static func accessGroupProbeIdentityQuery(account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: accessGroupProbeService,
            kSecAttrAccount as String: account
        ]
    }

    private static func baseServiceQuery() throws -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccessGroup as String: try hostPrivateAccessGroup()
        ]
    }

    private static func baseQuery(account: String) throws -> [String: Any] {
        var query = try baseServiceQuery()
        query[kSecAttrAccount as String] = account
        return query
    }
}

private struct LiveCasterPersistedBroadcastHandoff {
    let handoffID: String
    let createdAt: Double
    let expiresAt: Double
    let qualityUpdateRequestID: String?
    let qualityUpdateBaselinePayload: [String: Any]?
    let renderGraphJSON: String
    let transitionJSON: String
    let payload: [String: Any]
}

private struct LiveCasterQualityUpdateContext {
    let previousConfiguration: LiveCasterPreparedConfiguration
    let proposedConfiguration: LiveCasterPreparedConfiguration
    let expiresAt: Double
    let resolve: RCTPromiseResolveBlock
    let reject: RCTPromiseRejectBlock
}

private struct LiveCasterSceneUpdateContext {
    let resolve: RCTPromiseResolveBlock
    let reject: RCTPromiseRejectBlock
}

final class LiveCasterSharedStore {
    private var defaults: UserDefaults? {
        UserDefaults(suiteName: liveCasterAppGroup)
    }

    func saveConfiguration(
        _ configuration: LiveCasterPreparedConfiguration,
        renderGraphJSON: String,
        transitionJSON: String,
        handoffID: String,
        expiresAt: Double
    ) throws {
        guard let defaults else {
            throw LiveCasterNativeError.sharedStoreUnavailable
        }
        try LiveCasterBroadcastCredentialStore.savePublishURL(
            configuration.publishURL,
            handoffID: handoffID,
            expiresAt: expiresAt
        )
        try LiveCasterHostRecoveryCredentialStore.savePublishURL(
            configuration.publishURL,
            handoffID: handoffID
        )
        LiveCasterLayeredRigBroadcastRetention.withLock {
            defaults.set(
                configuration.payload(
                    renderGraphJSON: renderGraphJSON,
                    transitionJSON: transitionJSON,
                    handoffID: handoffID,
                    expiresAt: expiresAt
                ),
                forKey: broadcastConfigurationKey
            )
            defaults.synchronize()
        }
    }

    func saveConfigurationMetadata(
        _ configuration: LiveCasterPreparedConfiguration,
        renderGraphJSON: String,
        transitionJSON: String,
        handoffID: String,
        expiresAt: Double,
        qualityUpdateRequestID: String? = nil,
        qualityUpdateBaseline: LiveCasterPreparedConfiguration? = nil
    ) throws {
        guard let defaults else {
            throw LiveCasterNativeError.sharedStoreUnavailable
        }
        let storedPayload = defaults.dictionary(forKey: broadcastConfigurationKey)
        let preservedRenderGraphUpdatedAt: Double? = {
            guard
                storedPayload?["handoffId"] as? String == handoffID,
                storedPayload?["renderGraph"] as? String == renderGraphJSON,
                storedPayload?["transitionJson"] as? String == transitionJSON,
                let value = (storedPayload?["renderGraphUpdatedAt"] as? NSNumber)?.doubleValue,
                value.isFinite,
                value > 0
            else {
                return nil
            }
            return value
        }()
        var payload = configuration.payload(
            renderGraphJSON: renderGraphJSON,
            transitionJSON: transitionJSON,
            handoffID: handoffID,
            expiresAt: expiresAt,
            qualityUpdateRequestID: qualityUpdateRequestID,
            qualityUpdateBaseline: qualityUpdateBaseline,
            renderGraphUpdatedAt: preservedRenderGraphUpdatedAt
        )
        if storedPayload?["handoffId"] as? String == handoffID {
            let key = LiveCasterLayeredRigBroadcastRetention.pendingAckKey
            payload[key] = storedPayload?[key]
        }
        defaults.set(payload, forKey: broadcastConfigurationKey)
        defaults.synchronize()
    }

    func saveSceneMetadataPreservingPendingQualityUpdate(
        _ configuration: LiveCasterPreparedConfiguration,
        renderGraphJSON: String,
        transitionJSON: String,
        handoffID: String,
        expiresAt: Double
    ) throws -> Double {
        guard let defaults else {
            throw LiveCasterNativeError.sharedStoreUnavailable
        }
        let storedPayload = defaults.dictionary(forKey: broadcastConfigurationKey)
        let previousUpdatedAt = (storedPayload?["renderGraphUpdatedAt"] as? NSNumber)?.doubleValue ?? 0
        let wallClockNow = Date().timeIntervalSince1970 * 1_000
        let updatedAt = max(
            wallClockNow,
            previousUpdatedAt.isFinite && previousUpdatedAt > 0 ? previousUpdatedAt + 1 : wallClockNow
        )
        var payload = storedPayload.flatMap {
            LiveCasterPendingQualityMetadataPolicy.sceneUpdatedPayload(
                persistedPayload: $0,
                handoffID: handoffID,
                renderGraphJSON: renderGraphJSON,
                transitionJSON: transitionJSON,
                updatedAt: updatedAt
            )
        } ?? configuration.payload(
            renderGraphJSON: renderGraphJSON,
            transitionJSON: transitionJSON,
            handoffID: handoffID,
            expiresAt: expiresAt,
            renderGraphUpdatedAt: updatedAt
        )
        let pendingAckPackageIDs = storedPayload.flatMap { previous -> [String]? in
            guard previous["handoffId"] as? String == handoffID else { return nil }
            // Publish the previous IDs atomically with the new graph so they survive a Host restart.
            return LiveCasterLayeredRigBroadcastRetention.packageIDs(
                for: previous,
                runtimeState: loadRuntimeState()
            ).sorted()
        } ?? []
        payload[LiveCasterLayeredRigBroadcastRetention.pendingAckKey] =
            pendingAckPackageIDs.isEmpty ? nil : pendingAckPackageIDs
        defaults.set(payload, forKey: broadcastConfigurationKey)
        defaults.synchronize()
        return updatedAt
    }

    @discardableResult
    func replaceQualityUpdateMetadataIfCurrent(
        _ configuration: LiveCasterPreparedConfiguration,
        renderGraphJSON: String,
        transitionJSON: String,
        handoffID: String,
        expiresAt: Double,
        expectedQualityUpdateRequestID: String
    ) throws -> Bool {
        guard let defaults else {
            throw LiveCasterNativeError.sharedStoreUnavailable
        }
        guard
            let storedPayload = defaults.dictionary(forKey: broadcastConfigurationKey),
            storedPayload["handoffId"] as? String == handoffID,
            storedPayload["qualityUpdateRequestId"] as? String == expectedQualityUpdateRequestID
        else {
            return false
        }
        var payload = configuration.payload(
            renderGraphJSON: renderGraphJSON,
            transitionJSON: transitionJSON,
            handoffID: handoffID,
            expiresAt: expiresAt,
            renderGraphUpdatedAt: (storedPayload["renderGraphUpdatedAt"] as? NSNumber)?.doubleValue
        )
        let key = LiveCasterLayeredRigBroadcastRetention.pendingAckKey
        payload[key] = storedPayload[key]
        defaults.set(payload, forKey: broadcastConfigurationKey)
        defaults.synchronize()
        return true
    }

    func clearConfiguration(handoffID: String) throws {
        if let defaults {
            let storedHandoffID = defaults.dictionary(forKey: broadcastConfigurationKey)?["handoffId"] as? String
            if storedHandoffID == nil || storedHandoffID == handoffID {
                defaults.removeObject(forKey: broadcastConfigurationKey)
                defaults.synchronize()
            }
        }
        var firstError: Error?
        do {
            try LiveCasterBroadcastCredentialStore.clear(handoffID: handoffID)
        } catch {
            firstError = error
        }
        do {
            try LiveCasterHostRecoveryCredentialStore.clear(handoffID: handoffID)
        } catch {
            if firstError == nil {
                firstError = error
            }
        }
        if let firstError {
            throw firstError
        }
    }

    func clearCredential(handoffID: String) throws {
        try LiveCasterBroadcastCredentialStore.clear(handoffID: handoffID)
    }

    func cleanupExpiredCredentials() throws {
        let now = Date().timeIntervalSince1970 * 1000
        try LiveCasterBroadcastCredentialStore.clearExpiredCredentials(nowMillis: now)
        guard let defaults, let payload = defaults.dictionary(forKey: broadcastConfigurationKey) else {
            return
        }
        let handoffID = payload["handoffId"] as? String
        let expiresAt = (payload["expiresAt"] as? NSNumber)?.doubleValue ?? 0
        guard handoffID == nil || expiresAt < now else {
            return
        }
        defaults.removeObject(forKey: broadcastConfigurationKey)
        defaults.synchronize()
        if let handoffID {
            try LiveCasterHostRecoveryCredentialStore.clear(handoffID: handoffID)
        }
    }

    func loadRuntimeState() -> [String: Any]? {
        defaults?.dictionary(forKey: broadcastRuntimeStateKey)
    }

    fileprivate func loadPersistedBroadcastHandoff() -> LiveCasterPersistedBroadcastHandoff? {
        guard
            let payload = defaults?.dictionary(forKey: broadcastConfigurationKey),
            (payload["schemaVersion"] as? NSNumber)?.intValue == 1,
            payload["preferredExtension"] as? String == liveCasterBroadcastExtensionId,
            let rawHandoffID = payload["handoffId"] as? String,
            let handoffUUID = UUID(uuidString: rawHandoffID),
            let createdAt = (payload["createdAt"] as? NSNumber)?.doubleValue,
            createdAt.isFinite,
            createdAt > 0,
            let expiresAt = (payload["expiresAt"] as? NSNumber)?.doubleValue,
            expiresAt.isFinite,
            expiresAt > 0,
            let renderGraphJSON = payload["renderGraph"] as? String
        else {
            return nil
        }
        let qualityUpdateRequestID: String?
        let qualityUpdateBaselinePayload: [String: Any]?
        if let rawRequestID = payload["qualityUpdateRequestId"] as? String {
            guard
                let requestUUID = UUID(uuidString: rawRequestID),
                let baselinePayload = payload["qualityUpdateBaseline"] as? [String: Any],
                (baselinePayload["schemaVersion"] as? NSNumber)?.intValue == 1
            else {
                return nil
            }
            qualityUpdateRequestID = requestUUID.uuidString.lowercased()
            qualityUpdateBaselinePayload = baselinePayload
        } else if payload["qualityUpdateRequestId"] != nil {
            return nil
        } else if payload["qualityUpdateBaseline"] != nil {
            return nil
        } else {
            qualityUpdateRequestID = nil
            qualityUpdateBaselinePayload = nil
        }
        return LiveCasterPersistedBroadcastHandoff(
            handoffID: handoffUUID.uuidString.lowercased(),
            createdAt: createdAt,
            expiresAt: expiresAt,
            qualityUpdateRequestID: qualityUpdateRequestID,
            qualityUpdateBaselinePayload: qualityUpdateBaselinePayload,
            renderGraphJSON: renderGraphJSON,
            transitionJSON: payload["transitionJson"] as? String ?? "",
            payload: payload
        )
    }

    fileprivate func loadRecoveredConfiguration(
        for persistedHandoff: LiveCasterPersistedBroadcastHandoff,
        source: LiveCasterPersistedConfigurationRecoveryPolicy.ConfigurationSource
    ) throws -> LiveCasterPreparedConfiguration? {
        guard
            let recoveredPublishURL = try LiveCasterHostRecoveryCredentialStore.loadPublishURL(
                handoffID: persistedHandoff.handoffID
            )
        else {
            return nil
        }
        let persistedPayload: [String: Any]
        switch source {
        case .proposed:
            persistedPayload = persistedHandoff.payload
        case .baseline:
            guard let baselinePayload = persistedHandoff.qualityUpdateBaselinePayload else {
                return nil
            }
            persistedPayload = baselinePayload
        }
        return try LiveCasterPreparedConfiguration(
            persistedPayload: persistedPayload,
            recoveredPublishURL: recoveredPublishURL
        )
    }

    func clearRuntimeState() {
        guard let defaults else {
            return
        }
        defaults.removeObject(forKey: broadcastRuntimeStateKey)
        defaults.synchronize()
    }

    @discardableResult
    func saveControlAction(
        _ action: LiveCasterBroadcastControlAction,
        handoffID: String
    ) throws -> LiveCasterBroadcastControlCommand {
        try LiveCasterBroadcastControlStore.request(action, handoffID: handoffID)
    }

    func clearControlAction(handoffID: String, requestID: String) {
        LiveCasterBroadcastControlStore.clear(handoffID: handoffID, requestID: requestID)
    }

    func clearControlAction(handoffID: String) {
        guard let command = LiveCasterBroadcastControlStore.peek(expectedHandoffID: handoffID) else {
            return
        }
        LiveCasterBroadcastControlStore.clear(
            handoffID: handoffID,
            requestID: command.requestID
        )
    }
}

@objc(LiveCasterNative)
final class LiveCasterNative: RCTEventEmitter, UIDocumentPickerDelegate {
    private let testHost = LiveCasterTestRecordingHost()

    @objc(testRecordingStart:graph:profile:resolver:rejecter:)
    func testRecordingStart(_ json: String, graph: String, profile: String,
                            resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        stateQueue.async {
            guard self.status == .idle || self.status == .failed else { reject("stream-active", "stream-active", nil); return }
            guard !self.testHost.busy else { reject("recording-busy", "recording-busy", nil); return }
            guard !self.hasActiveBroadcastHandoffLocked() else { reject("stream-active", "stream-active", nil); return }
            self.testHost.emit = { [weak self] text in
                if self?.hasListeners == true { self?.sendEvent(withName: "liveCasterTestRecordingState", body: text) }
            }
            self.testHost.start(json, graph: graph, profile: profile, queue: self.stateQueue, resolve: resolve, reject: reject) {
                try self.openBroadcastPicker(microphone: $0)
            }
        }
    }

    @objc(testRecordingGetState:rejecter:)
    func testRecordingGetState(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        stateQueue.async { resolve(self.testHost.current) }
    }

    @objc(testRecordingAbort:resolver:rejecter:)
    func testRecordingAbort(_ json: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                             rejecter reject: @escaping RCTPromiseRejectBlock) {
        stateQueue.async { self.testHost.command(json, kind: "abort", resolve: resolve, reject: reject) }
    }

    @objc(testRecordingStop:resolver:rejecter:)
    func testRecordingStop(_ json: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                             rejecter reject: @escaping RCTPromiseRejectBlock) {
        stateQueue.async { self.testHost.command(json, kind: "stop", resolve: resolve, reject: reject) }
    }

    @objc(testRecordingDiscard:resolver:rejecter:)
    func testRecordingDiscard(_ json: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                             rejecter reject: @escaping RCTPromiseRejectBlock) {
        stateQueue.async { self.testHost.command(json, kind: "discard", resolve: resolve, reject: reject) }
    }

    private var preparedSoundboard = BroadcastSoundboardConfiguration()
    private var preparedSoundboardLastStopReason: String?
    private let clipQueue = DispatchQueue(label: "MobileLiveCaster.soundboard.storage")
    private lazy var clipStore = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: liveCasterAppGroup)
        .map { LiveCasterSoundboardClipStore(rootDirectory: $0.appendingPathComponent("soundboard")) }
    private var pendingClip: (String, String, RCTPromiseResolveBlock, RCTPromiseRejectBlock)?

    private static func soundboardJSON(_ object: Any) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: object) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private func sendSoundboard(_ json: String, configure: Bool, _ resolve: @escaping RCTPromiseResolveBlock,
                                _ reject: @escaping RCTPromiseRejectBlock) {
        stateQueue.async {
            guard var command = BroadcastSoundboardCommandChannel.object(Data(json.utf8)) else {
                reject("engine-failed", "engine-failed", nil); return
            }
            if configure {
                command = BroadcastSoundboardConfiguration(command, enabled: false).payload
                command["type"] = "configure"
            }
            let type = command["type"] as? String ?? ""
            guard configure || ["play-bgm", "pause-bgm", "resume-bgm", "stop-bgm",
                                "trigger-pad", "stop-all-se", "panic-stop"].contains(type) else {
                reject("engine-failed", "engine-failed", nil); return
            }
            let panicReason = command["reason"] as? String
            if type == "panic-stop" {
                guard let panicReason, ["privacy-shield", "stream-stop", "user"].contains(panicReason) else {
                    reject("engine-failed", "engine-failed", nil); return
                }
            }
            if ["play-bgm", "trigger-pad", "resume-bgm"].contains(type), self.status != .live {
                reject("not-live", "not-live", nil); return
            }
            guard let channel = BroadcastSoundboardCommandChannel(group: liveCasterAppGroup, handoff: self.broadcastHandoffID) else {
                if self.status == .live || self.status == .reconnecting {
                    reject("engine-failed", "engine-failed", nil); return
                }
                if configure {
                    let next = BroadcastSoundboardConfiguration(command, enabled: false)
                    let current = self.preparedSoundboard
                    if next.panicEpoch < current.panicEpoch ||
                        (next.panicEpoch == current.panicEpoch && next.revision <= current.revision) {
                        reject("stale-config", "stale-config", nil); return
                    }
                    self.preparedSoundboard = next
                } else if type == "panic-stop", let panicReason {
                    self.preparedSoundboard.panicEpoch += 1
                    self.preparedSoundboard.revision = 0
                    self.preparedSoundboardLastStopReason = panicReason
                    if panicReason == "privacy-shield" {
                        self.preparedSoundboard.bgmMuted = true
                        self.preparedSoundboard.seMuted = true
                    }
                }
                resolve(Self.soundboardJSON(["backend": "ios-replaykit-mixer", "panicEpoch": self.preparedSoundboard.panicEpoch,
                    "configRevision": self.preparedSoundboard.revision,
                    "bgm": ["lastStopReason": self.preparedSoundboardLastStopReason as Any],
                    "capability": ["supported": true, "userImport": true, "sidechain": "native-sidechain"]]))
                return
            }
            guard let payload = Self.soundboardJSON(command), let sequence = try? channel.enqueue(payload) else {
                reject("engine-failed", "engine-failed", nil); return
            }
            if configure {
                do {
                    try channel.updateSeed(.init(command, enabled: false), sequence: sequence)
                } catch {
                    reject("storage-failed", "storage-failed", nil); return
                }
            }
            DispatchQueue.global(qos: .userInitiated).async {
                let (state, error) = channel.awaitResult(sequence)
                if let error { reject(error, error, nil) } else { resolve(state) }
            }
        }
    }

    @objc(soundboardConfigure:resolver:rejecter:)
    func soundboardConfigure(_ json: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        sendSoundboard(json, configure: true, resolve, reject)
    }

    @objc(soundboardCommand:resolver:rejecter:)
    func soundboardCommand(_ json: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        sendSoundboard(json, configure: false, resolve, reject)
    }

    private func clipOperation(_ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock,
                               _ operation: @escaping (LiveCasterSoundboardClipStore) -> Bool) {
        clipQueue.async {
            guard let store = self.clipStore, operation(store) else { reject("storage-failed", "storage-failed", nil); return }
            resolve(nil)
        }
    }

    @objc(soundboardStageClipBegin:meta:resolver:rejecter:)
    func soundboardStageClipBegin(_ id: String, meta: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        clipOperation(resolve, reject) { store in
            guard id.hasPrefix("sb-builtin-"), let info = BroadcastSoundboardCommandChannel.object(Data(meta.utf8)),
                  let rate = info["sampleRate"] as? Int, let channels = info["channels"] as? Int else { return false }
            return store.begin(clipId: id, sampleRate: rate, channels: channels)
        }
    }

    @objc(soundboardStageClipAppend:base64:resolver:rejecter:)
    func soundboardStageClipAppend(_ id: String, base64: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        clipOperation(resolve, reject) { store in
            guard base64.utf8.count <= 349528, let bytes = Data(base64Encoded: base64), bytes.count <= 262144 else {
                store.abort(id); return false
            }
            return store.append(clipId: id, data: bytes)
        }
    }

    @objc(soundboardStageClipCommit:byteLength:checksum:resolver:rejecter:)
    func soundboardStageClipCommit(_ id: String, byteLength: NSNumber, checksum: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        clipOperation(resolve, reject) { $0.commit(clipId: id, byteLength: byteLength.intValue, checksum: checksum) }
    }

    @objc(soundboardDeleteClip:resolver:rejecter:)
    func soundboardDeleteClip(_ id: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        clipOperation(resolve, reject) { store in
            guard id.hasPrefix("sb-bgm-") || id.hasPrefix("sb-se-"),
                  let url = store.fileURL(clipId: id) else { return false }
            if !FileManager.default.fileExists(atPath: url.path) { return true }
            return store.delete(clipId: id)
        }
    }

    @objc(soundboardListClips:rejecter:)
    func soundboardListClips(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        clipQueue.async { resolve(Self.soundboardJSON(self.clipStore?.list() ?? [])) }
    }

    @objc(soundboardImportClip:clipId:resolver:rejecter:)
    func soundboardImportClip(_ kind: String, clipId: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            guard self.pendingClip == nil else { reject("import-busy", "import-busy", nil); return }
            guard ["bgm","se"].contains(kind), LiveCasterSoundboardClipStore.valid(clipId), clipId.hasPrefix("sb-" + kind + "-"),
                  let presenter = RCTPresentedViewController() else { reject("invalid-clip", "invalid-clip", nil); return }
            self.pendingClip = (kind, clipId, resolve, reject)
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.wav], asCopy: false)
            picker.delegate = self
            presenter.present(picker, animated: true)
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pendingClip?.3("cancelled", "cancelled", nil)
        pendingClip = nil
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let (kind, id, resolve, reject) = pendingClip, let url = urls.first else {
            documentPickerWasCancelled(controller); return
        }
        clipQueue.async {
            defer { DispatchQueue.main.async { self.pendingClip = nil } }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let limit = (kind == "bgm" ? 64 : 8) * 1024 * 1024
            guard url.isFileURL, let file = try? FileHandle(forReadingFrom: url) else { reject("read-failed", "read-failed", nil); return }
            defer { try? file.close() }
            guard let bytes = try? file.read(upToCount: limit + 1) else { reject("read-failed", "read-failed", nil); return }
            switch LiveCasterSoundboardWavImporter.parse(bytes, kind: kind) {
            case .failure(let code): reject(code, code, nil)
            case .success(let clip):
                guard let store = self.clipStore, !store.contains(clipId: id),
                      store.begin(clipId: id, sampleRate: clip.sampleRate, channels: clip.channels),
                      store.append(clipId: id, data: clip.pcm.withUnsafeBytes { Data($0) }),
                      store.commit(clipId: id, byteLength: clip.byteLength, checksum: clip.checksum) else {
                    reject("storage-failed", "storage-failed", nil); return
                }
                resolve(Self.soundboardJSON(["id": id, "sampleRate": clip.sampleRate, "channels": clip.channels,
                    "durationMs": clip.durationMs, "byteLength": clip.byteLength, "checksum": clip.checksum]))
            }
        }
    }


    private let stateQueue = DispatchQueue(label: "MobileLiveCaster.iosLiveCaster.state")
    private let preparationCancellationLock = NSLock()
    private let sharedStore = LiveCasterSharedStore()
    private var hasListeners = false
    private var status: LiveCasterStatus = .idle
    private var snapshotSequence = 0
    private var health = LiveCasterHealth()
    private var startedAt: Date?
    private var preparedConfiguration: LiveCasterPreparedConfiguration?
    private var cachedEncoderPreflightConfiguration: LiveCasterEncoderPreflightConfiguration?
    private var cachedEncoderPreflightResult: LiveCasterEncoderPreflightResult?
    private var cancelledPreparationIDs = Set<String>()
    private var currentPreparationID: String?
    private var renderGraphJSON = "[]"
    private var transitionJSON = ""
    private var runtimePoller: DispatchSourceTimer?
    private var broadcastHandoffID: String?
    private var broadcastHandoffExpiresAt: Double?
    private var publishSessionSequence: UInt64 = 0
    private var publishSessionHandoffID: String?
    private var credentialCleanupWorkItem: DispatchWorkItem?
    private var stopAcknowledgementWorkItem: DispatchWorkItem?
    private var pendingStopHandoffID: String?
    private var pendingStopRequestID: String?
    private var stopAcknowledgementTimedOut = false
    private var lastRuntimeUpdatedAt: Double = 0
    private var nativeRuntime: [String: Any]?
    private var qualityUpdateTransactions = LiveCasterQualityUpdateTransactionCoordinator<LiveCasterQualityUpdateContext>()
    private var qualityUpdateTimeoutWorkItem: DispatchWorkItem?
    private var sceneUpdateTransactions = LiveCasterSceneUpdateTransactionCoordinator<LiveCasterSceneUpdateContext>()
    private var sceneUpdateTimeoutWorkItem: DispatchWorkItem?
    private var layeredRigActivePose: (sourceID: String, pose: BroadcastLayeredRigPoseValues)?
    private var layeredRigPoseSessionHandoffID: String?
    private lazy var layeredRigPosePublisher: LiveCasterLayeredRigPosePublisher = {
        let queue = stateQueue
        return LiveCasterLayeredRigPosePublisher(
            write: { sample in
                UserDefaults(suiteName: liveCasterAppGroup)?.set(
                    sample,
                    forKey: BroadcastLayeredRigPoseChannel.defaultsKey
                )
            },
            nowMs: { Int64((Date().timeIntervalSince1970 * 1_000).rounded(.down)) },
            schedule: { delayMs, work in
                queue.asyncAfter(deadline: .now() + .milliseconds(Int(Swift.max(0, delayMs))), execute: work)
            },
            makeSessionID: { UUID().uuidString.lowercased() }
        )
    }()

    deinit {
        runtimePoller?.cancel()
        credentialCleanupWorkItem?.cancel()
        stopAcknowledgementWorkItem?.cancel()
        qualityUpdateTimeoutWorkItem?.cancel()
        sceneUpdateTimeoutWorkItem?.cancel()
        let teardownMessage = "The iOS native bridge was torn down before the quality update completed."
        if let settlement = qualityUpdateTransactions.cancel(
            outcome: .cancelled(code: "quality_update_cancelled", message: teardownMessage)
        ) {
            let transaction = settlement.transaction
            _ = try? sharedStore.replaceQualityUpdateMetadataIfCurrent(
                transaction.value.previousConfiguration,
                renderGraphJSON: renderGraphJSON,
                transitionJSON: transitionJSON,
                handoffID: transaction.handoffID,
                expiresAt: transaction.value.expiresAt,
                expectedQualityUpdateRequestID: transaction.requestID
            )
            transaction.value.reject("quality_update_cancelled", teardownMessage, nil)
        }
        let sceneTeardownMessage = "The iOS native bridge was torn down before the scene update completed."
        if let settlement = sceneUpdateTransactions.cancel(
            outcome: .cancelled(code: "scene_update_cancelled", message: sceneTeardownMessage)
        ) {
            settlement.transaction.value.reject("scene_update_cancelled", sceneTeardownMessage, nil)
        }
    }

    @objc
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func supportedEvents() -> [String]! {
        ["LiveCasterSnapshot", "liveCasterTestRecordingState"]
    }

    override func constantsToExport() -> [AnyHashable: Any]! {
        var constants: [AnyHashable: Any] = ["layeredRigEnabled": LiveCasterLayeredRigFeature.isEnabled]
        LiveCasterVoicePitchFeature.constants().forEach { constants[$0.key] = $0.value }
        constants["soundboardEnabled"] = true
        constants["testRecordingEnabled"] = true
        constants["chatOverlayRichEnabled"] = true
        return constants
    }

    override func startObserving() {
        hasListeners = true
    }

    override func stopObserving() {
        hasListeners = false
    }

    override func invalidate() {
        stateQueue.async { [testHost] in testHost.invalidate() }
        stateQueue.async { [weak self] in
            guard let self else {
                return
            }
            self.cancelPendingQualityUpdateLocked(
                code: "quality_update_cancelled",
                message: "The iOS native bridge was invalidated before the quality update completed.",
                emitSnapshot: false
            )
            self.cancelPendingSceneUpdateLocked(
                code: "scene_update_cancelled",
                message: "The iOS native bridge was invalidated before the scene update completed.",
                emitSnapshot: false
            )
            self.endLayeredRigPoseSessionLocked()
        }
        super.invalidate()
    }

    @objc(getSnapshot:rejecter:)
    func getSnapshot(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            _ = self.restorePersistedBroadcastStateLocked()
            _ = self.refreshRuntimeStateFromStoreLocked(allowStale: false, emitSnapshot: false)
            resolve(self.snapshotLocked())
        }
    }

    @objc(getAudioRoute:rejecter:)
    func getAudioRoute(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        resolve(Self.audioRouteMap())
    }

    @objc(getDeviceCapabilities:rejecter:)
    func getDeviceCapabilities(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        let sample = LiveCasterDeviceCapabilities.sample()
        guard JSONSerialization.isValidJSONObject(sample) else {
            reject("device_capabilities_failed", "Device capabilities could not be sampled.", nil)
            return
        }
        resolve(sample)
    }

    @objc(loadOnboardingState:rejecter:)
    func loadOnboardingState(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let stored = UserDefaults.standard.object(forKey: LiveCasterOnboardingStateStore.key) else {
            resolve(nil)
            return
        }
        guard let json = stored as? String, json.utf16.count <= LiveCasterOnboardingStateStore.maxLength else {
            reject("onboarding_state_unavailable", "Onboarding state could not be read.", nil)
            return
        }
        resolve(json.isEmpty ? nil : json)
    }

    @objc(saveOnboardingState:resolver:rejecter:)
    func saveOnboardingState(_ stateJson: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                             rejecter reject: @escaping RCTPromiseRejectBlock) {
        resolve(LiveCasterOnboardingStateStore.save(stateJson, defaults: .standard))
    }

    @objc(claimInitialQualityDiagnosis:rejecter:)
    func claimInitialQualityDiagnosis(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        let defaults = UserDefaults.standard
        let key = "mobileLiveCaster.initialQualityDiagnosisClaimed"
        guard !defaults.bool(forKey: key) else {
            resolve(false)
            return
        }
        defaults.set(true, forKey: key)
        resolve(defaults.bool(forKey: key))
    }

    @objc(inspectEncoder:resolver:rejecter:)
    func inspectEncoder(
        _ profileJSON: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        stateQueue.async {
            do {
                let configuration = try LiveCasterEncoderPreflightConfiguration(profileJSON: profileJSON)
                let result = LiveCasterEncoderPreflight.inspect(configuration)
                if result.passed {
                    self.cachedEncoderPreflightConfiguration = configuration
                    self.cachedEncoderPreflightResult = result
                } else {
                    self.cachedEncoderPreflightConfiguration = nil
                    self.cachedEncoderPreflightResult = nil
                }
                resolve(result.asNativeCompatibilityMap(configuration: configuration))
            } catch {
                self.cachedEncoderPreflightConfiguration = nil
                self.cachedEncoderPreflightResult = nil
                reject("encoder_inspection_failed", error.localizedDescription, error)
            }
        }
    }

    @objc(prepare:profileJson:preparationId:resolver:rejecter:)
    func prepare(
        _ nextRenderGraphJSON: String,
        profileJson: String,
        preparationId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let normalizedPreparationID = preparationId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.isValidPreparationID(normalizedPreparationID) else {
            let error = LiveCasterNativeError.invalidProfile
            reject("invalid_preparation_id", "Native preparation ID is invalid", error)
            return
        }
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            guard !self.testHost.busy else { reject("recording-busy", "recording-busy", nil); return }
            defer { self.clearPreparationCancellation(normalizedPreparationID) }
            _ = self.restorePersistedBroadcastStateLocked()
            guard self.pendingStopHandoffID == nil else {
                let error = LiveCasterNativeError.broadcastStopPending
                reject(error.code, error.localizedDescription, error)
                return
            }
            guard !self.hasActiveBroadcastHandoffLocked() else {
                let error = LiveCasterNativeError.broadcastAlreadyActive
                reject(error.code, error.localizedDescription, error)
                return
            }
            do {
                guard !self.isPreparationCancellationRequested(normalizedPreparationID) else {
                    throw LiveCasterNativeError.preparationCancelled
                }
                let configuration = try LiveCasterPreparedConfiguration(profileJSON: profileJson)
                let encoderConfiguration = LiveCasterEncoderPreflightConfiguration(
                    width: configuration.width,
                    height: configuration.height,
                    fps: configuration.fps,
                    videoBitrateKbps: configuration.videoBitrateKbps,
                    audioBitrateKbps: configuration.audioBitrateKbps,
                    encoderSettings: configuration.encoderSettings
                )
                let now = Date().timeIntervalSince1970 * 1_000
                guard
                    self.cachedEncoderPreflightConfiguration == encoderConfiguration,
                    let encoderPreflight = self.cachedEncoderPreflightResult,
                    encoderPreflight.passed,
                    encoderPreflight.checkedAt > 0,
                    encoderPreflight.checkedAt <= now + 60_000,
                    now - encoderPreflight.checkedAt <= encoderPreflightEvidenceLifetimeMillis
                else {
                    self.cachedEncoderPreflightConfiguration = nil
                    self.cachedEncoderPreflightResult = nil
                    throw LiveCasterNativeError.encoderPreflightFailed(
                        "Run the device encoder check again for the selected stream quality."
                    )
                }
                self.stopRuntimePollingLocked()
                self.sharedStore.clearRuntimeState()
                try self.clearBroadcastHandoffLocked()
                guard self.beginPreparationCommit(normalizedPreparationID) else {
                    throw LiveCasterNativeError.preparationCancelled
                }
                let profile = BroadcastSoundboardCommandChannel.object(Data(profileJson.utf8))
                self.preparedSoundboard = BroadcastSoundboardConfiguration(profile?["soundboard"] as? [String: Any] ?? [:], enabled: false)
                self.preparedSoundboardLastStopReason = nil
                self.preparedConfiguration = configuration
                let layeredRigSplit = LiveCasterLayeredRigSceneHandoff.split(
                    renderGraphJSON: nextRenderGraphJSON,
                    featureEnabled: LiveCasterLayeredRigFeature.isEnabled
                )
                self.renderGraphJSON = layeredRigSplit.structuralRenderGraphJSON
                self.recordLayeredRigActivePoseLocked(layeredRigSplit)
                self.transitionJSON = ""
                self.startedAt = nil
                self.lastRuntimeUpdatedAt = 0
                self.nativeRuntime = nil
                self.status = .preparing
                self.health = LiveCasterHealth(
                    bitrateKbps: 0,
                    droppedFrames: 0,
                    fps: configuration.fps,
                    elapsedSeconds: 0,
                    reconnectAttempts: 0,
                    message: "\(encoderPreflight.message) Ready to open iOS broadcast picker."
                )
                let snapshot = self.snapshotLocked()
                self.emitSnapshot(snapshot)
                resolve(snapshot)
            } catch {
                try? self.clearBroadcastHandoffLocked()
                let message = self.redactSensitiveTextLocked(error.localizedDescription)
                self.preparedConfiguration = nil
                self.renderGraphJSON = "[]"
                self.transitionJSON = ""
                self.nativeRuntime = nil
                if self.currentPreparationID == normalizedPreparationID {
                    self.currentPreparationID = nil
                }
                if (error as? LiveCasterNativeError)?.code == LiveCasterNativeError.preparationCancelled.code {
                    self.stopRuntimePollingLocked()
                    self.status = .idle
                    self.startedAt = nil
                    self.health = LiveCasterHealth(message: "Ready")
                    self.emitSnapshot(self.snapshotLocked())
                } else {
                    self.failLocked(message)
                }
                reject((error as? LiveCasterNativeError)?.code ?? "prepare_failed", message, error)
            }
        }
    }

    @objc(cancelPrepare:resolver:rejecter:)
    func cancelPrepare(
        _ preparationId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        let normalizedPreparationID = preparationId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.isValidPreparationID(normalizedPreparationID) else {
            let error = LiveCasterNativeError.invalidProfile
            reject("invalid_preparation_id", "Native preparation ID is invalid", error)
            return
        }
        self.requestPreparationCancellation(normalizedPreparationID)
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            defer { self.clearPreparationCancellation(normalizedPreparationID) }
            _ = self.restorePersistedBroadcastStateLocked()
            guard self.currentPreparationID == normalizedPreparationID else {
                resolve(self.snapshotLocked())
                return
            }
            guard self.broadcastHandoffID == nil, self.pendingStopHandoffID == nil else {
                resolve(self.snapshotLocked())
                return
            }
            self.stopRuntimePollingLocked()
            self.sharedStore.clearRuntimeState()
            self.preparedConfiguration = nil
            self.currentPreparationID = nil
            self.renderGraphJSON = "[]"
            self.transitionJSON = ""
            self.startedAt = nil
            self.lastRuntimeUpdatedAt = 0
            self.nativeRuntime = nil
            self.status = .idle
            self.health = LiveCasterHealth(message: "Ready")
            let snapshot = self.snapshotLocked()
            self.emitSnapshot(snapshot)
            resolve(snapshot)
        }
    }

    @objc(start:rejecter:)
    func start(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            guard self.pendingStopHandoffID == nil else {
                let error = LiveCasterNativeError.broadcastStopPending
                reject(error.code, error.localizedDescription, error)
                return
            }
            guard let preparedConfiguration = self.preparedConfiguration else {
                self.failLocked(LiveCasterNativeError.profileMissing.localizedDescription)
                reject(LiveCasterNativeError.profileMissing.code, LiveCasterNativeError.profileMissing.localizedDescription, nil)
                return
            }

            do {
                try self.beginBroadcastHandoffLocked(
                    preparedConfiguration,
                    renderGraphJSON: self.renderGraphJSON,
                    transitionJSON: self.transitionJSON
                )
            } catch {
                let message = self.redactSensitiveTextLocked(error.localizedDescription)
                self.failLocked(message)
                reject("broadcast_credential_save_failed", message, error)
                return
            }

            self.status = .preparing
            self.startedAt = nil
            self.health.message = "Opening iOS broadcast picker"
            self.sharedStore.clearRuntimeState()
            self.lastRuntimeUpdatedAt = 0
            self.nativeRuntime = nil
            let pendingSnapshot = self.snapshotLocked()
            self.emitSnapshot(pendingSnapshot)

            DispatchQueue.main.async { [weak self] in
                guard let self else {
                    resolve(nil)
                    return
                }
                do {
                    try self.openBroadcastPicker()
                    self.stateQueue.async {
                        self.health.message = "Broadcast picker opened; confirm Start Broadcast in iOS"
                        self.startRuntimePollingLocked()
                        let snapshot = self.snapshotLocked()
                        self.emitSnapshot(snapshot)
                        resolve(snapshot)
                    }
                } catch {
                    self.stateQueue.async {
                        try? self.clearBroadcastHandoffLocked()
                        let message = self.redactSensitiveTextLocked(error.localizedDescription)
                        self.failLocked(message)
                        reject((error as? LiveCasterNativeError)?.code ?? "start_failed", message, error)
                    }
                }
            }
        }
    }

    @objc(stop:rejecter:)
    func stop(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            _ = self.restorePersistedBroadcastStateLocked()
            guard let handoffID = self.broadcastHandoffID else {
                self.stopRuntimePollingLocked()
                self.transitionJSON = ""
                self.status = .idle
                self.startedAt = nil
                self.health = LiveCasterHealth(message: "Ready")
                let snapshot = self.snapshotLocked()
                self.emitSnapshot(snapshot)
                resolve(snapshot)
                return
            }
            do {
                let command = try self.sharedStore.saveControlAction(.stop, handoffID: handoffID)
                self.pendingStopRequestID = command.requestID
                self.endLayeredRigPoseSessionLocked()
            } catch {
                let message = self.redactSensitiveTextLocked(error.localizedDescription)
                reject("broadcast_stop_request_failed", message, error)
                return
            }
            self.cancelPendingQualityUpdateLocked(
                code: "quality_update_stopped",
                message: "The quality update was cancelled because the iOS broadcast is stopping.",
                emitSnapshot: false
            )
            self.cancelPendingSceneUpdateLocked(
                code: "scene_update_stopped",
                message: "The scene update was cancelled because the iOS broadcast is stopping.",
                emitSnapshot: false
            )
            self.pendingStopHandoffID = handoffID
            self.stopAcknowledgementTimedOut = false
            self.status = .stopping
            self.health.message = "Stopping iOS broadcast and waiting for extension confirmation"
            self.startRuntimePollingLocked()
            self.scheduleStopAcknowledgementTimeoutLocked(
                handoffID: handoffID,
                requestID: self.pendingStopRequestID
            )
            let snapshot = self.snapshotLocked()
            self.emitSnapshot(snapshot)
            resolve(snapshot)
        }
    }

    @objc(reconnect:rejecter:)
    func reconnect(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            _ = self.restorePersistedBroadcastStateLocked()
            _ = self.refreshRuntimeStateFromStoreLocked(allowStale: false, emitSnapshot: false)
            guard self.pendingStopHandoffID == nil else {
                let error = LiveCasterNativeError.broadcastStopPending
                reject(error.code, error.localizedDescription, error)
                return
            }
            guard let preparedConfiguration = self.preparedConfiguration else {
                self.failLocked(LiveCasterNativeError.profileMissing.localizedDescription)
                reject(LiveCasterNativeError.profileMissing.code, LiveCasterNativeError.profileMissing.localizedDescription, nil)
                return
            }
            self.cancelPendingQualityUpdateLocked(
                code: "quality_update_reconnect",
                message: "The quality update was cancelled because a new iOS broadcast handoff is reconnecting.",
                emitSnapshot: false
            )
            self.cancelPendingSceneUpdateLocked(
                code: "scene_update_reconnect",
                message: "The scene update was cancelled because a new iOS broadcast handoff is reconnecting.",
                emitSnapshot: false
            )
            do {
                self.transitionJSON = ""
                try self.beginBroadcastHandoffLocked(
                    preparedConfiguration,
                    renderGraphJSON: self.renderGraphJSON,
                    transitionJSON: self.transitionJSON
                )
            } catch {
                let message = self.redactSensitiveTextLocked(error.localizedDescription)
                self.failLocked(message)
                reject("broadcast_credential_save_failed", message, error)
                return
            }
            self.status = .reconnecting
            self.health.reconnectAttempts += 1
            self.health.message = "Reopening iOS broadcast picker"
            self.sharedStore.clearRuntimeState()
            self.lastRuntimeUpdatedAt = 0
            self.nativeRuntime = nil
            let snapshot = self.snapshotLocked()
            self.emitSnapshot(snapshot)
            DispatchQueue.main.async { [weak self] in
                guard let self else {
                    resolve(nil)
                    return
                }
                do {
                    try self.openBroadcastPicker()
                    self.stateQueue.async {
                        self.health.message = "Broadcast picker reopened"
                        self.startRuntimePollingLocked()
                        let snapshot = self.snapshotLocked()
                        self.emitSnapshot(snapshot)
                        resolve(snapshot)
                    }
                } catch {
                    self.stateQueue.async {
                        try? self.clearBroadcastHandoffLocked()
                        let message = self.redactSensitiveTextLocked(error.localizedDescription)
                        self.failLocked(message)
                        reject((error as? LiveCasterNativeError)?.code ?? "reconnect_failed", message, error)
                    }
                }
            }
        }
    }

    @objc(updateScene:transitionJson:resolver:rejecter:)
    func updateScene(
        _ nextRenderGraphJSON: String,
        transitionJson nextTransitionJSON: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            _ = self.restorePersistedBroadcastStateLocked()
            _ = self.refreshRuntimeStateFromStoreLocked(allowStale: false, emitSnapshot: false)
            if self.pendingStopHandoffID != nil || self.status == .stopping {
                reject(
                    "scene_update_stopping",
                    "The iOS broadcast is stopping and cannot accept a scene update.",
                    nil
                )
                return
            }
            let resolvedTransitionJSON = nextTransitionJSON.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? self.transitionJSON
                : nextTransitionJSON
            let structuralTransitionJSON = LiveCasterLayeredRigSceneHandoff.structuralTransitionJSON(
                resolvedTransitionJSON,
                featureEnabled: LiveCasterLayeredRigFeature.isEnabled
            )
            let transitionJSONIsEmpty = nextTransitionJSON.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            let layeredRigSplit = LiveCasterLayeredRigSceneHandoff.split(
                renderGraphJSON: nextRenderGraphJSON,
                featureEnabled: LiveCasterLayeredRigFeature.isEnabled
            )
            let structuralRenderGraphJSON = layeredRigSplit.structuralRenderGraphJSON
            let hasActiveHandoff = self.preparedConfiguration != nil &&
                self.broadcastHandoffID != nil &&
                self.broadcastHandoffExpiresAt != nil &&
                self.status != .idle &&
                self.status != .failed
            let layeredRigDecision = LiveCasterLayeredRigSceneHandoff.decideUpdate(
                previousStructuralJSON: self.renderGraphJSON,
                next: layeredRigSplit,
                transitionJSONIsEmpty: transitionJSONIsEmpty,
                hasActiveHandoff: hasActiveHandoff
            )
            if layeredRigDecision == .poseOnly {
                // Pose-only update: no persistence, no scene transaction, no ACK wait.
                self.publishLayeredRigPoseLocked(layeredRigSplit)
                resolve(self.snapshotLocked())
                return
            }
            let requiresRuntimeAcknowledgement = self.status == .live || self.status == .reconnecting
            if
                let preparedConfiguration = self.preparedConfiguration,
                let handoffID = self.broadcastHandoffID,
                let expiresAt = self.broadcastHandoffExpiresAt,
                self.status != .idle,
                self.status != .failed
            {
                do {
                    // Keep the incoming graph and its package retention atomic with staging's prune.
                    let renderGraphUpdatedAt = try LiveCasterLayeredRigBroadcastRetention.withLock {
                        try self.sharedStore.saveSceneMetadataPreservingPendingQualityUpdate(
                            preparedConfiguration,
                            renderGraphJSON: structuralRenderGraphJSON,
                            transitionJSON: structuralTransitionJSON,
                            handoffID: handoffID,
                            expiresAt: expiresAt
                        )
                    }
                    self.renderGraphJSON = structuralRenderGraphJSON
                    self.transitionJSON = structuralTransitionJSON
                    self.publishLayeredRigPoseLocked(layeredRigSplit)
                    if requiresRuntimeAcknowledgement {
                        let context = LiveCasterSceneUpdateContext(resolve: resolve, reject: reject)
                        let superseded = self.sceneUpdateTransactions.begin(
                            renderGraphUpdatedAt: renderGraphUpdatedAt,
                            handoffID: handoffID,
                            value: context
                        )
                        if let superseded {
                            self.completeSceneUpdateSettlementLocked(superseded, emitSnapshot: false)
                        }
                        self.scheduleSceneUpdateTimeoutLocked(renderGraphUpdatedAt: renderGraphUpdatedAt)
                        self.startRuntimePollingLocked()
                        self.health.message = "Waiting for the iOS broadcast extension to apply the scene update"
                        self.emitSnapshot(self.snapshotLocked())
                        return
                    }
                } catch {
                    let message = self.redactSensitiveTextLocked(error.localizedDescription)
                    reject("scene_update_persistence_failed", message, error)
                    return
                }
            } else if requiresRuntimeAcknowledgement {
                reject(
                    "scene_update_handoff_missing",
                    "The active iOS broadcast handoff is unavailable for the scene update.",
                    nil
                )
                return
            } else {
                self.renderGraphJSON = structuralRenderGraphJSON
                self.transitionJSON = structuralTransitionJSON
                self.publishLayeredRigPoseLocked(layeredRigSplit)
            }
            let snapshot = self.snapshotLocked()
            self.emitSnapshot(snapshot)
            resolve(snapshot)
        }
    }

    private func recordLayeredRigActivePoseLocked(_ split: LiveCasterLayeredRigSceneHandoff.Split) {
        if let sourceID = split.activeSourceID, let pose = split.activePose {
            layeredRigActivePose = (sourceID, pose)
        } else {
            layeredRigActivePose = nil
        }
    }

    private func publishLayeredRigPoseLocked(_ split: LiveCasterLayeredRigSceneHandoff.Split) {
        recordLayeredRigActivePoseLocked(split)
        guard let active = layeredRigActivePose else {
            return
        }
        layeredRigPosePublisher.publish(sourceID: active.sourceID, pose: active.pose)
    }

    private func scheduleSceneUpdateTimeoutLocked(renderGraphUpdatedAt: Double) {
        sceneUpdateTimeoutWorkItem?.cancel()
        let workItem = DispatchWorkItem { [weak self] in
            guard
                let self,
                let settlement = self.sceneUpdateTransactions.timeout(
                    renderGraphUpdatedAt: renderGraphUpdatedAt
                )
            else {
                return
            }
            self.completeSceneUpdateSettlementLocked(settlement, emitSnapshot: true)
        }
        sceneUpdateTimeoutWorkItem = workItem
        stateQueue.asyncAfter(
            deadline: .now() + .milliseconds(Int(broadcastSceneUpdateTimeoutMillis)),
            execute: workItem
        )
    }

    private func cancelPendingSceneUpdateLocked(
        code: String,
        message: String,
        emitSnapshot: Bool
    ) {
        guard let settlement = sceneUpdateTransactions.cancel(
            outcome: .cancelled(code: code, message: message)
        ) else {
            return
        }
        completeSceneUpdateSettlementLocked(settlement, emitSnapshot: emitSnapshot)
    }

    private func completeSceneUpdateSettlementLocked(
        _ settlement: LiveCasterSceneUpdateTransactionCoordinator<LiveCasterSceneUpdateContext>.Settlement,
        emitSnapshot shouldEmitSnapshot: Bool
    ) {
        sceneUpdateTimeoutWorkItem?.cancel()
        sceneUpdateTimeoutWorkItem = nil

        let context = settlement.transaction.value
        switch settlement.outcome {
        case .applied:
            health.message = "iOS broadcast extension applied the scene update"
            let snapshot = snapshotLocked()
            if shouldEmitSnapshot {
                emitSnapshot(snapshot)
            }
            context.resolve(snapshot)
        case .failed(let failure):
            let safeFailure = redactSensitiveTextLocked(failure)
            let message = safeFailure.isEmpty
                ? "The iOS broadcast extension rejected the scene update."
                : safeFailure
            health.message = message
            if shouldEmitSnapshot {
                emitSnapshot(snapshotLocked())
            }
            context.reject("scene_update_apply_failed", message, nil)
        case .superseded:
            context.reject(
                "scene_update_superseded",
                "A newer iOS scene update superseded this request.",
                nil
            )
        case .timedOut:
            let message = "Timed out waiting for the iOS broadcast extension to apply the scene update."
            health.message = message
            if shouldEmitSnapshot {
                emitSnapshot(snapshotLocked())
            }
            context.reject("scene_update_timeout", message, nil)
        case .cancelled(let code, let message):
            context.reject(code, message, nil)
        }
    }

    @objc(updateQuality:resolver:rejecter:)
    func updateQuality(
        _ profileJson: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        stateQueue.async { [weak self] in
            guard let self else {
                resolve(nil)
                return
            }
            _ = self.restorePersistedBroadcastStateLocked()
            _ = self.refreshRuntimeStateFromStoreLocked(allowStale: false, emitSnapshot: false)
            do {
                let stateDecision = LiveCasterQualityUpdateStatePolicy.decision(
                    status: self.status.rawValue,
                    hasBroadcastHandoff: self.broadcastHandoffID != nil,
                    stopPending: self.pendingStopHandoffID != nil
                )
                if let rejection = stateDecision.rejection {
                    switch rejection {
                    case .stopping:
                        throw LiveCasterNativeError.broadcastStopPending
                    case .missingHandoff:
                        throw LiveCasterNativeError.profileMissing
                    }
                }
                let nextConfiguration = try LiveCasterPreparedConfiguration(profileJSON: profileJson)
                if let currentConfiguration = self.preparedConfiguration,
                   !nextConfiguration.hasSameDestination(as: currentConfiguration) {
                    throw LiveCasterNativeError.qualityDestinationChange
                }
                let currentLiveEncoderSettings = self.preparedConfiguration?.liveEncoderSettings
                var candidateConfiguration = self.preparedConfiguration
                let qualityUpdateApplied = LiveCasterLiveQualityUpdatePolicy.apply(
                    current: &candidateConfiguration,
                    next: Optional(nextConfiguration),
                    currentSettings: currentLiveEncoderSettings,
                    nextSettings: nextConfiguration.liveEncoderSettings,
                    isActive: stateDecision.locksImmutableEncoderSettings
                )
                if !qualityUpdateApplied {
                    throw LiveCasterNativeError.qualityRestartRequired
                }

                if stateDecision.requiresRuntimeAcknowledgement {
                    guard
                        let previousConfiguration = self.preparedConfiguration,
                        let handoffID = self.broadcastHandoffID,
                        let expiresAt = self.broadcastHandoffExpiresAt
                    else {
                        throw LiveCasterNativeError.profileMissing
                    }
                    let requestID = UUID().uuidString.lowercased()
                    try self.sharedStore.saveConfigurationMetadata(
                        nextConfiguration,
                        renderGraphJSON: self.renderGraphJSON,
                        transitionJSON: self.transitionJSON,
                        handoffID: handoffID,
                        expiresAt: expiresAt,
                        qualityUpdateRequestID: requestID,
                        qualityUpdateBaseline: previousConfiguration
                    )
                    let context = LiveCasterQualityUpdateContext(
                        previousConfiguration: previousConfiguration,
                        proposedConfiguration: nextConfiguration,
                        expiresAt: expiresAt,
                        resolve: resolve,
                        reject: reject
                    )
                    let superseded = self.qualityUpdateTransactions.begin(
                        requestID: requestID,
                        handoffID: handoffID,
                        value: context
                    )
                    if let superseded {
                        self.completeQualityUpdateSettlementLocked(superseded, emitSnapshot: false)
                    }
                    self.scheduleQualityUpdateTimeoutLocked(requestID: requestID)
                    self.startRuntimePollingLocked()
                    self.health.message = "Waiting for the iOS broadcast extension to apply the quality update"
                    self.emitSnapshot(self.snapshotLocked())
                    return
                }

                if
                    let handoffID = self.broadcastHandoffID,
                    let expiresAt = self.broadcastHandoffExpiresAt,
                    self.status != .idle,
                    self.status != .failed
                {
                    try self.sharedStore.saveConfigurationMetadata(
                        nextConfiguration,
                        renderGraphJSON: self.renderGraphJSON,
                        transitionJSON: self.transitionJSON,
                        handoffID: handoffID,
                        expiresAt: expiresAt
                    )
                }
                self.preparedConfiguration = candidateConfiguration
                self.health.fps = nextConfiguration.fps
                self.health.message = "Quality target updated"
                let snapshot = self.snapshotLocked()
                self.emitSnapshot(snapshot)
                resolve(snapshot)
            } catch {
                let message = self.redactSensitiveTextLocked(error.localizedDescription)
                reject((error as? LiveCasterNativeError)?.code ?? "quality_update_failed", message, error)
            }
        }
    }

    private func scheduleQualityUpdateTimeoutLocked(requestID: String) {
        qualityUpdateTimeoutWorkItem?.cancel()
        let workItem = DispatchWorkItem { [weak self] in
            guard
                let self,
                let settlement = self.qualityUpdateTransactions.timeout(requestID: requestID)
            else {
                return
            }
            self.completeQualityUpdateSettlementLocked(settlement, emitSnapshot: true)
        }
        qualityUpdateTimeoutWorkItem = workItem
        stateQueue.asyncAfter(
            deadline: .now() + .milliseconds(Int(broadcastQualityUpdateTimeoutMillis)),
            execute: workItem
        )
    }

    private func cancelPendingQualityUpdateLocked(
        code: String,
        message: String,
        emitSnapshot: Bool
    ) {
        guard let settlement = qualityUpdateTransactions.cancel(
            outcome: .cancelled(code: code, message: message)
        ) else {
            return
        }
        completeQualityUpdateSettlementLocked(settlement, emitSnapshot: emitSnapshot)
    }

    private func completeQualityUpdateSettlementLocked(
        _ settlement: LiveCasterQualityUpdateTransactionCoordinator<LiveCasterQualityUpdateContext>.Settlement,
        emitSnapshot shouldEmitSnapshot: Bool
    ) {
        qualityUpdateTimeoutWorkItem?.cancel()
        qualityUpdateTimeoutWorkItem = nil

        let transaction = settlement.transaction
        let context = transaction.value
        let metadataConfiguration: LiveCasterPreparedConfiguration?
        switch settlement.outcome.persistedMetadataAction {
        case .commitProposal:
            metadataConfiguration = context.proposedConfiguration
        case .rollbackBaseline:
            metadataConfiguration = context.previousConfiguration
        case .preservePending:
            metadataConfiguration = nil
        }
        if let metadataConfiguration {
            _ = try? sharedStore.replaceQualityUpdateMetadataIfCurrent(
                metadataConfiguration,
                renderGraphJSON: renderGraphJSON,
                transitionJSON: transitionJSON,
                handoffID: transaction.handoffID,
                expiresAt: context.expiresAt,
                expectedQualityUpdateRequestID: transaction.requestID
            )
        }

        let snapshot: [String: Any]
        switch settlement.outcome {
        case .applied(let appliedTargetKbps):
            preparedConfiguration = context.proposedConfiguration
            health.message = "iOS broadcast extension applied the quality update at \(max(0, appliedTargetKbps)) kbps"
            snapshot = snapshotLocked()
            if shouldEmitSnapshot {
                emitSnapshot(snapshot)
            }
            context.resolve(snapshot)
        case .failed(let failure, _):
            let safeFailure = redactSensitiveTextLocked(failure)
            let message = safeFailure.isEmpty
                ? "The iOS broadcast extension could not apply the quality update."
                : safeFailure
            health.message = message
            snapshot = snapshotLocked()
            if shouldEmitSnapshot {
                emitSnapshot(snapshot)
            }
            context.reject("quality_update_apply_failed", message, nil)
        case .superseded:
            let message = "A newer iOS quality update superseded this request."
            context.reject("quality_update_superseded", message, nil)
        case .timedOut:
            let message = "Timed out waiting for the iOS broadcast extension to apply the quality update."
            health.message = message
            snapshot = snapshotLocked()
            if shouldEmitSnapshot {
                emitSnapshot(snapshot)
            }
            context.reject("quality_update_timeout", message, nil)
        case .cancelled(let code, let message):
            context.reject(code, message, nil)
        }
    }

    @discardableResult
    private func restorePersistedBroadcastStateLocked() -> Bool {
        if let currentHandoffID = broadcastHandoffID {
            if let persistedHandoff = sharedStore.loadPersistedBroadcastHandoff(),
               (preparedConfiguration == nil || persistedHandoff.qualityUpdateRequestID != nil),
               persistedHandoff.handoffID == currentHandoffID,
               let runtimeState = sharedStore.loadRuntimeState(),
               runtimeState.stringValue("handoffId") == currentHandoffID {
                _ = restorePreparedConfigurationLocked(
                    persistedHandoff: persistedHandoff,
                    runtimeState: runtimeState
                )
            }
            return true
        }
        guard let persistedHandoff = sharedStore.loadPersistedBroadcastHandoff() else {
            return false
        }

        let runtimeState = sharedStore.loadRuntimeState()
        let matchingRuntimeState = runtimeState.flatMap { state in
            state.stringValue("handoffId") == persistedHandoff.handoffID ? state : nil
        }
        let reportedStatus = matchingRuntimeState.flatMap { state in
            Self.effectiveRuntimeStatus(
                LiveCasterStatus(runtimeStatus: state.stringValue("status")),
                runtimeState: state
            )
        }
        let extensionLeaseActive = LiveCasterBroadcastControlStore.isExtensionLeaseActive()
        let hasPendingControlAction = LiveCasterBroadcastControlStore.peek(
            expectedHandoffID: persistedHandoff.handoffID
        ) != nil
        let observedRuntimeState = runtimeState ?? [:]
        let recoveryDecision = LiveCasterPersistedHandoffRecoveryPolicy.decision(
            configurationHandoffID: persistedHandoff.handoffID,
            runtimeHandoffID: observedRuntimeState.stringValue("handoffId"),
            runtimeStatus: observedRuntimeState.stringValue("status"),
            runtimeUpdatedAt: observedRuntimeState.doubleValue("updatedAt"),
            extensionFinishedAt: observedRuntimeState.doubleValue("extensionFinishedAt"),
            publisherShutdownConfirmed: observedRuntimeState.optionalBoolValue("publisherShutdownConfirmed"),
            extensionLeaseActive: extensionLeaseActive,
            hasPendingControlAction: hasPendingControlAction,
            nowMillis: Date().timeIntervalSince1970 * 1_000
        )
        if recoveryDecision == .discardOrphan {
            sharedStore.clearControlAction(handoffID: persistedHandoff.handoffID)
            try? sharedStore.clearConfiguration(handoffID: persistedHandoff.handoffID)
            broadcastHandoffID = nil
            broadcastHandoffExpiresAt = nil
            endLayeredRigPoseSessionLocked()
            preparedConfiguration = nil
            renderGraphJSON = "[]"
            transitionJSON = ""
            startedAt = nil
            nativeRuntime = nil
            stopRuntimePollingLocked()
            status = reportedStatus == .failed ? .failed : .idle
            health = LiveCasterHealth(
                message: reportedStatus == .failed
                    ? "Previous iOS broadcast extension ended with a failure"
                    : "Ready"
            )
            return false
        }

        broadcastHandoffID = persistedHandoff.handoffID
        broadcastHandoffExpiresAt = persistedHandoff.expiresAt
        if layeredRigPoseSessionHandoffID != persistedHandoff.handoffID {
            beginLayeredRigPoseSessionLocked(handoffID: persistedHandoff.handoffID)
        }
        if recoveryDecision == .adoptActiveRuntime, let matchingRuntimeState {
            _ = restorePreparedConfigurationLocked(
                persistedHandoff: persistedHandoff,
                runtimeState: matchingRuntimeState
            )
            applyRuntimeStateLocked(matchingRuntimeState)
        } else if let matchingRuntimeState, Self.isRuntimeStateFresh(matchingRuntimeState) {
            applyRuntimeStateLocked(matchingRuntimeState)
        } else {
            status = .failed
            startedAt = nil
            health.message = "Previous iOS broadcast owner is active; waiting for recoverable telemetry"
            if let matchingRuntimeState {
                nativeRuntime = Self.nativeRuntimeMap(
                    matchingRuntimeState,
                    status: status,
                    stale: true,
                    message: health.message,
                    publishSessionID: publishSessionIDLocked(for: matchingRuntimeState),
                    streamKey: "",
                    publishURL: ""
                )
            }
        }
        if let matchingRuntimeState,
           LiveCasterBroadcastStopEvidencePolicy.requiresPublisherShutdownGuard(
               publisherShutdownConfirmed: matchingRuntimeState.optionalBoolValue("publisherShutdownConfirmed"),
               extensionLeaseActive: extensionLeaseActive
           ) {
            status = .failed
            health.message = "Previous iOS RTMP publisher shutdown is unconfirmed; waiting for extension teardown"
        }
        startRuntimePollingLocked()
        return true
    }

    @discardableResult
    private func restorePreparedConfigurationLocked(
        persistedHandoff: LiveCasterPersistedBroadcastHandoff,
        runtimeState: [String: Any]
    ) -> Bool {
        guard preparedConfiguration == nil || persistedHandoff.qualityUpdateRequestID != nil else {
            return true
        }
        let handoffID = persistedHandoff.handoffID
        let extensionLeaseActive = LiveCasterBroadcastControlStore.isExtensionLeaseActive()
        let hasPendingControlAction = LiveCasterBroadcastControlStore.peek(
            expectedHandoffID: handoffID
        ) != nil
        let nowMillis = Date().timeIntervalSince1970 * 1_000
        let runtimeQualityUpdateRequestID = runtimeState.stringValue("qualityUpdateRequestId")
        let runtimeQualityUpdateStatus = runtimeState.stringValue("qualityUpdateStatus")
        let hasQualityUpdateBaseline = persistedHandoff.qualityUpdateBaselinePayload != nil
        guard LiveCasterPersistedConfigurationRecoveryPolicy.permitsRecovery(
            configurationHandoffID: handoffID,
            configurationCreatedAt: persistedHandoff.createdAt,
            configurationExpiresAt: persistedHandoff.expiresAt,
            configurationQualityUpdateRequestID: persistedHandoff.qualityUpdateRequestID,
            hasQualityUpdateBaseline: hasQualityUpdateBaseline,
            runtimeHandoffID: runtimeState.stringValue("handoffId"),
            runtimeStatus: runtimeState.stringValue("status"),
            runtimeUpdatedAt: runtimeState.doubleValue("updatedAt"),
            runtimeQualityUpdateRequestID: runtimeQualityUpdateRequestID,
            runtimeQualityUpdateStatus: runtimeQualityUpdateStatus,
            extensionFinishedAt: runtimeState.doubleValue("extensionFinishedAt"),
            publisherShutdownConfirmed: runtimeState.optionalBoolValue("publisherShutdownConfirmed"),
            extensionLeaseActive: extensionLeaseActive,
            hasPendingControlAction: hasPendingControlAction,
            nowMillis: nowMillis
        ), let configurationSource = LiveCasterPersistedConfigurationRecoveryPolicy.configurationSource(
            configurationQualityUpdateRequestID: persistedHandoff.qualityUpdateRequestID,
            hasQualityUpdateBaseline: hasQualityUpdateBaseline,
            runtimeQualityUpdateRequestID: runtimeQualityUpdateRequestID,
            runtimeQualityUpdateStatus: runtimeQualityUpdateStatus
        ) else {
            return false
        }

        guard
            let recoveredConfiguration = try? sharedStore.loadRecoveredConfiguration(
                for: persistedHandoff,
                source: configurationSource
            )
        else {
            return false
        }
        preparedConfiguration = recoveredConfiguration
        renderGraphJSON = persistedHandoff.renderGraphJSON
        transitionJSON = persistedHandoff.transitionJSON
        health.fps = recoveredConfiguration.fps

        if LiveCasterPersistedConfigurationRecoveryPolicy.shouldFinalizeQualityUpdate(
            configurationQualityUpdateRequestID: persistedHandoff.qualityUpdateRequestID,
            runtimeQualityUpdateRequestID: runtimeQualityUpdateRequestID,
            runtimeQualityUpdateStatus: runtimeQualityUpdateStatus
        ) {
            try? sharedStore.saveConfigurationMetadata(
                recoveredConfiguration,
                renderGraphJSON: renderGraphJSON,
                transitionJSON: transitionJSON,
                handoffID: handoffID,
                expiresAt: persistedHandoff.expiresAt
            )
        }
        return true
    }

    private func hasActiveBroadcastHandoffLocked() -> Bool {
        if LiveCasterBroadcastControlStore.isExtensionLeaseActive() {
            return true
        }
        guard broadcastHandoffID != nil else {
            return false
        }
        return status == .live ||
            status == .preparing ||
            status == .reconnecting ||
            status == .stopping
    }

    private func beginBroadcastHandoffLocked(
        _ configuration: LiveCasterPreparedConfiguration,
        renderGraphJSON: String,
        transitionJSON: String
    ) throws {
        guard pendingStopHandoffID == nil else {
            throw LiveCasterNativeError.broadcastStopPending
        }
        if broadcastHandoffID != nil, LiveCasterBroadcastControlStore.isExtensionLeaseActive() {
            throw LiveCasterNativeError.broadcastStopPending
        }
        try sharedStore.cleanupExpiredCredentials()
        if broadcastHandoffID != nil {
            try clearBroadcastHandoffLocked()
        }

        let handoffID = UUID().uuidString.lowercased()
        let expiresAt = Date().timeIntervalSince1970 * 1000 + broadcastCredentialLifetimeMillis
        do {
            try BroadcastSoundboardCommandChannel(group: liveCasterAppGroup, handoff: handoffID)?.prepare(preparedSoundboard.payload)
            try sharedStore.saveConfiguration(
                configuration,
                renderGraphJSON: renderGraphJSON,
                transitionJSON: transitionJSON,
                handoffID: handoffID,
                expiresAt: expiresAt
            )
        } catch {
            try? sharedStore.clearConfiguration(handoffID: handoffID)
            throw error
        }

        broadcastHandoffID = handoffID
        broadcastHandoffExpiresAt = expiresAt
        scheduleCredentialCleanupLocked(handoffID: handoffID, deadlineMillis: expiresAt, retryAttempt: 0)
        beginLayeredRigPoseSessionLocked(handoffID: handoffID)
    }

    private func beginLayeredRigPoseSessionLocked(handoffID: String) {
        layeredRigPosePublisher.beginSession(handoffID: handoffID)
        layeredRigPoseSessionHandoffID = handoffID
        if let active = layeredRigActivePose {
            layeredRigPosePublisher.publish(sourceID: active.sourceID, pose: active.pose)
        }
    }

    private func endLayeredRigPoseSessionLocked() {
        guard layeredRigPoseSessionHandoffID != nil else {
            return
        }
        layeredRigPosePublisher.endSession()
        layeredRigPoseSessionHandoffID = nil
    }

    private func clearBroadcastHandoffLocked() throws {
        guard let handoffID = broadcastHandoffID else {
            try sharedStore.cleanupExpiredCredentials()
            return
        }
        do {
            try sharedStore.clearConfiguration(handoffID: handoffID)
            credentialCleanupWorkItem?.cancel()
            credentialCleanupWorkItem = nil
            broadcastHandoffID = nil
            broadcastHandoffExpiresAt = nil
            endLayeredRigPoseSessionLocked()
        } catch {
            scheduleCredentialCleanupLocked(
                handoffID: handoffID,
                deadlineMillis: Date().timeIntervalSince1970 * 1000 + 1_000,
                retryAttempt: 1
            )
            throw error
        }
    }

    private func scheduleStopAcknowledgementTimeoutLocked(handoffID: String, requestID: String?) {
        stopAcknowledgementWorkItem?.cancel()
        let workItem = DispatchWorkItem { [weak self] in
            guard
                let self,
                self.pendingStopHandoffID == handoffID,
                self.pendingStopRequestID == requestID
            else {
                return
            }
            _ = self.refreshRuntimeStateFromStoreLocked(allowStale: true, emitSnapshot: false)
            guard self.pendingStopHandoffID == handoffID else {
                self.emitSnapshot(self.snapshotLocked())
                return
            }
            guard
                self.hasFreshActiveRuntimeLocked(handoffID: handoffID) ||
                    LiveCasterBroadcastControlStore.isExtensionLeaseActive()
            else {
                self.recoverUnresponsiveStopLocked(handoffID: handoffID)
                self.emitSnapshot(self.snapshotLocked())
                return
            }
            self.stopAcknowledgementTimedOut = true
            self.status = .failed
            self.health.message = "iOS broadcast stop was not confirmed. Retry Stop or use the iOS system broadcast control"
            self.emitSnapshot(self.snapshotLocked())
        }
        stopAcknowledgementWorkItem = workItem
        stateQueue.asyncAfter(
            deadline: .now() + .milliseconds(Int(broadcastStopAcknowledgementTimeoutMillis)),
            execute: workItem
        )
    }

    private func hasFreshActiveRuntimeLocked(handoffID: String) -> Bool {
        guard
            let runtimeState = sharedStore.loadRuntimeState(),
            runtimeState.stringValue("handoffId") == handoffID,
            Self.isRuntimeStateFresh(runtimeState)
        else {
            return false
        }
        guard let runtimeStatus = LiveCasterStatus(runtimeStatus: runtimeState.stringValue("status")) else {
            return true
        }
        return runtimeStatus != .idle && runtimeStatus != .failed
    }

    private func recoverUnresponsiveStopLocked(handoffID: String) {
        let requestID = pendingStopRequestID
        pendingStopHandoffID = nil
        pendingStopRequestID = nil
        stopAcknowledgementTimedOut = false
        stopAcknowledgementWorkItem?.cancel()
        stopAcknowledgementWorkItem = nil
        if let requestID {
            sharedStore.clearControlAction(handoffID: handoffID, requestID: requestID)
        }
        var cleanupRequiresRetry = false
        if broadcastHandoffID == handoffID {
            do {
                try clearBroadcastHandoffLocked()
            } catch {
                cleanupRequiresRetry = true
            }
        }
        sharedStore.clearRuntimeState()
        lastRuntimeUpdatedAt = 0
        nativeRuntime = nil
        transitionJSON = ""
        status = .idle
        startedAt = nil
        stopRuntimePollingLocked()
        health = LiveCasterHealth(
            message: cleanupRequiresRetry
                ? "Unresponsive iOS broadcast state cleared; credential cleanup will retry"
                : "Unresponsive iOS broadcast state cleared; ready to start again"
        )
    }

    private func completeStopAcknowledgementLocked() {
        let handoffID = pendingStopHandoffID
        let requestID = pendingStopRequestID
        pendingStopHandoffID = nil
        pendingStopRequestID = nil
        stopAcknowledgementTimedOut = false
        stopAcknowledgementWorkItem?.cancel()
        stopAcknowledgementWorkItem = nil
        if let handoffID, let requestID {
            sharedStore.clearControlAction(handoffID: handoffID, requestID: requestID)
        }
        if broadcastHandoffID == handoffID {
            do {
                try clearBroadcastHandoffLocked()
            } catch {
                health.message = "Broadcast stopped; credential cleanup will retry"
            }
        }
        transitionJSON = ""
        status = .idle
        startedAt = nil
        stopRuntimePollingLocked()
        if !health.message.contains("cleanup") {
            health.message = "iOS broadcast extension confirmed stop"
        }
    }

    private func runtimePollingRequiredLocked() -> Bool {
        qualityUpdateTransactions.hasPending ||
            sceneUpdateTransactions.hasPending ||
            pendingStopHandoffID != nil ||
            status == .live ||
            status == .preparing ||
            status == .reconnecting ||
            status == .stopping
    }

    private func stopConfirmationMessageLocked(waitingMessage: String) -> String {
        if stopAcknowledgementTimedOut {
            return "iOS broadcast stop was not confirmed. Retry Stop or use the iOS system broadcast control"
        }
        return pendingStopHandoffID == nil ? waitingMessage : "Waiting for iOS broadcast extension stop confirmation"
    }

    private func scheduleCredentialCleanupLocked(
        handoffID: String,
        deadlineMillis: Double,
        retryAttempt: Int
    ) {
        credentialCleanupWorkItem?.cancel()
        let workItem = DispatchWorkItem { [weak self] in
            guard let self, self.broadcastHandoffID == handoffID else {
                return
            }
            do {
                try self.sharedStore.clearCredential(handoffID: handoffID)
                self.credentialCleanupWorkItem = nil
            } catch {
                guard retryAttempt < 3 else {
                    self.credentialCleanupWorkItem = nil
                    self.health.message = "Broadcast credential cleanup requires another app retry"
                    self.emitSnapshot(self.snapshotLocked())
                    return
                }
                let retryDelayMillis = Double(30_000 * (1 << retryAttempt))
                self.scheduleCredentialCleanupLocked(
                    handoffID: handoffID,
                    deadlineMillis: Date().timeIntervalSince1970 * 1000 + retryDelayMillis,
                    retryAttempt: retryAttempt + 1
                )
            }
        }
        credentialCleanupWorkItem = workItem
        let delayMillis = max(0, deadlineMillis - Date().timeIntervalSince1970 * 1000)
        stateQueue.asyncAfter(deadline: .now() + .milliseconds(Int(delayMillis)), execute: workItem)
    }

    private func openBroadcastPicker() throws {
        try openBroadcastPicker(microphone: true)
    }

    private func openBroadcastPicker(microphone: Bool) throws {
        guard let rootView = Self.rootView() else {
            throw LiveCasterNativeError.presentationUnavailable
        }

        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
        picker.preferredExtension = liveCasterBroadcastExtensionId
        picker.showsMicrophoneButton = microphone
        picker.alpha = 0.01
        rootView.addSubview(picker)

        guard let button = picker.subviews.compactMap({ $0 as? UIButton }).first else {
            picker.removeFromSuperview()
            throw LiveCasterNativeError.broadcastButtonUnavailable
        }

        button.sendActions(for: .touchUpInside)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            picker.removeFromSuperview()
        }
    }

    private static func rootView() -> UIView? {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first { $0.isKeyWindow }?
            .rootViewController?
            .view
    }

    private static func audioRouteMap() -> [String: Any] {
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
        let headphonesConnected = outputs.contains { isHeadphonePort($0.portType) }
        let output = outputs.first { isHeadphonePort($0.portType) }
            ?? outputs.first { $0.portType == .builtInSpeaker }
            ?? outputs.first { $0.portType == .builtInReceiver }
            ?? outputs.first
        let route = routeKind(output?.portType)
        let outputName = output?.portName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            ? output?.portName ?? routeLabel(route)
            : routeLabel(route)
        let stale = output == nil

        return [
            "route": route,
            "outputName": outputName,
            "headphonesConnected": headphonesConnected,
            "checkedAt": ISO8601DateFormatter().string(from: Date()),
            "stale": stale,
            "summary": stale
                ? "iOS audio output route could not be resolved."
                : "\(outputName) route is active; headphones \(headphonesConnected ? "connected" : "not connected").",
            "recommendation": headphonesConnected
                ? "Keep headphones connected while self-monitoring is enabled."
                : "Connect wired, USB, AirPods, or Bluetooth headphones before enabling self-monitoring."
        ]
    }

    private static func isHeadphonePort(_ port: AVAudioSession.Port) -> Bool {
        switch port {
        case .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .usbAudio:
            return true
        default:
            return false
        }
    }

    private static func routeKind(_ port: AVAudioSession.Port?) -> String {
        switch port {
        case .builtInSpeaker:
            return "speaker"
        case .builtInReceiver:
            return "receiver"
        case .headphones:
            return "wired-headphones"
        case .usbAudio:
            return "usb-headset"
        case .bluetoothA2DP:
            return "bluetooth-a2dp"
        case .bluetoothHFP, .bluetoothLE:
            return "bluetooth-sco"
        case .airPlay:
            return "airplay"
        case .HDMI:
            return "hdmi"
        case nil:
            return "unknown"
        default:
            return "other"
        }
    }

    private static func routeLabel(_ route: String) -> String {
        switch route {
        case "speaker":
            return "Speaker"
        case "receiver":
            return "Receiver"
        case "wired-headphones":
            return "Wired headphones"
        case "usb-headset":
            return "USB headset"
        case "bluetooth-a2dp":
            return "Bluetooth headphones"
        case "bluetooth-sco":
            return "Bluetooth headset"
        case "airplay":
            return "AirPlay"
        case "hdmi":
            return "HDMI"
        default:
            return "Unknown output"
        }
    }

    private func failLocked(_ message: String) {
        cancelPendingQualityUpdateLocked(
            code: "quality_update_cancelled",
            message: "The quality update was cancelled because the iOS broadcast failed.",
            emitSnapshot: false
        )
        cancelPendingSceneUpdateLocked(
            code: "scene_update_cancelled",
            message: "The scene update was cancelled because the iOS broadcast failed.",
            emitSnapshot: false
        )
        stopRuntimePollingLocked()
        status = .failed
        health.message = redactSensitiveTextLocked(message)
        startedAt = nil
        currentPreparationID = nil
        let snapshot = snapshotLocked()
        emitSnapshot(snapshot)
    }

    private static func isValidPreparationID(_ preparationID: String) -> Bool {
        guard (8...128).contains(preparationID.count) else {
            return false
        }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_-"))
        return preparationID.unicodeScalars.allSatisfy(allowed.contains)
    }

    private func requestPreparationCancellation(_ preparationID: String) {
        preparationCancellationLock.lock()
        cancelledPreparationIDs.insert(preparationID)
        preparationCancellationLock.unlock()
    }

    private func clearPreparationCancellation(_ preparationID: String) {
        preparationCancellationLock.lock()
        cancelledPreparationIDs.remove(preparationID)
        preparationCancellationLock.unlock()
    }

    private func isPreparationCancellationRequested(_ preparationID: String) -> Bool {
        preparationCancellationLock.lock()
        defer { preparationCancellationLock.unlock() }
        return cancelledPreparationIDs.contains(preparationID)
    }

    private func beginPreparationCommit(_ preparationID: String) -> Bool {
        preparationCancellationLock.lock()
        defer { preparationCancellationLock.unlock() }
        guard !cancelledPreparationIDs.contains(preparationID) else {
            return false
        }
        currentPreparationID = preparationID
        return true
    }

    private func startRuntimePollingLocked() {
        guard runtimePoller == nil else {
            return
        }

        let poller = DispatchSource.makeTimerSource(queue: stateQueue)
        poller.schedule(deadline: .now(), repeating: .seconds(1), leeway: .milliseconds(150))
        poller.setEventHandler { [weak self] in
            self?.pollRuntimeStateLocked()
        }
        runtimePoller = poller
        poller.resume()
    }

    private func stopRuntimePollingLocked() {
        runtimePoller?.cancel()
        runtimePoller = nil
    }

    private func pollRuntimeStateLocked() {
        guard let runtimeState = sharedStore.loadRuntimeState() else {
            if runtimePollingRequiredLocked() {
                health.message = stopConfirmationMessageLocked(
                    waitingMessage: "Waiting for iOS broadcast extension telemetry"
                )
                emitSnapshot(snapshotLocked())
            }
            return
        }
        guard runtimeStateMatchesCurrentHandoffLocked(runtimeState) else {
            if runtimePollingRequiredLocked() {
                health.message = stopConfirmationMessageLocked(
                    waitingMessage: "Waiting for current iOS broadcast handoff telemetry"
                )
                emitSnapshot(snapshotLocked())
            }
            return
        }

        if !Self.isRuntimeStateFresh(runtimeState), runtimePollingRequiredLocked() {
            if pendingStopHandoffID != nil, runtimeAcknowledgesPendingStopLocked(runtimeState) {
                applyRuntimeStateLocked(runtimeState)
                emitSnapshot(snapshotLocked())
                return
            }
            health.message = stopConfirmationMessageLocked(
                waitingMessage: "iOS broadcast extension telemetry is stale"
            )
            nativeRuntime = Self.nativeRuntimeMap(
                runtimeState,
                status: status,
                stale: true,
                message: health.message,
                publishSessionID: publishSessionIDLocked(for: runtimeState),
                streamKey: preparedConfiguration?.streamKey ?? "",
                publishURL: preparedConfiguration?.publishURL ?? ""
            )
            emitSnapshot(snapshotLocked())
            return
        }

        _ = refreshRuntimeStateFromStoreLocked(allowStale: true, emitSnapshot: true)
    }

    @discardableResult
    private func refreshRuntimeStateFromStoreLocked(allowStale: Bool, emitSnapshot shouldEmitSnapshot: Bool) -> Bool {
        guard let runtimeState = sharedStore.loadRuntimeState() else {
            return false
        }
        guard runtimeStateMatchesCurrentHandoffLocked(runtimeState) else {
            return false
        }
        guard allowStale || Self.isRuntimeStateFresh(runtimeState) else {
            return false
        }

        applyRuntimeStateLocked(runtimeState)
        if runtimePollingRequiredLocked() {
            startRuntimePollingLocked()
        }
        if shouldEmitSnapshot {
            emitSnapshot(snapshotLocked())
        }
        return true
    }

    private func runtimeStateMatchesCurrentHandoffLocked(_ runtimeState: [String: Any]) -> Bool {
        guard let expectedHandoffID = broadcastHandoffID else {
            return false
        }
        return runtimeState.stringValue("handoffId") == expectedHandoffID
    }

    private func publishSessionIDLocked(for runtimeState: [String: Any]) -> String {
        guard
            runtimeStateMatchesCurrentHandoffLocked(runtimeState),
            let handoffID = broadcastHandoffID
        else {
            return ""
        }
        if publishSessionHandoffID != handoffID {
            publishSessionHandoffID = handoffID
            publishSessionSequence = publishSessionSequence == UInt64.max
                ? 1
                : publishSessionSequence + 1
        }
        return "pub-\(publishSessionSequence)"
    }

    private func runtimeAcknowledgesPendingStopLocked(_ runtimeState: [String: Any]) -> Bool {
        LiveCasterBroadcastStopEvidencePolicy.acknowledgesPendingStop(
            pendingRequestID: pendingStopRequestID,
            runtimeRequestID: runtimeState.stringValue("stopRequestId"),
            extensionFinishedAt: runtimeState.doubleValue("extensionFinishedAt"),
            publisherShutdownConfirmed: runtimeState.optionalBoolValue("publisherShutdownConfirmed"),
            extensionLeaseActive: LiveCasterBroadcastControlStore.isExtensionLeaseActive()
        )
    }

    private static func effectiveRuntimeStatus(
        _ reportedStatus: LiveCasterStatus?,
        runtimeState: [String: Any]
    ) -> LiveCasterStatus? {
        guard reportedStatus == .live else {
            return reportedStatus
        }

        let publisher = runtimeState.dictionaryValue("publisher")
        let publisherState = publisher.stringValue("state")
        switch publisherState {
        case "failed":
            return .failed
        case "reconnecting":
            return .reconnecting
        default:
            break
        }

        let hasCurrentPublishEvidence =
            publisherState == "published" &&
            publisher.intValue("publishGeneration") > 0 &&
            publisher.intValue("currentPublishVideoMessagesSent") > 0 &&
            publisher.intValue("currentPublishAudioMessagesSent") > 0
        return hasCurrentPublishEvidence ? .live : .preparing
    }

    private func applyRuntimeStateLocked(_ runtimeState: [String: Any]) {
        if let handoffID = broadcastHandoffID,
           let persistedHandoff = sharedStore.loadPersistedBroadcastHandoff(),
           (preparedConfiguration == nil || persistedHandoff.qualityUpdateRequestID != nil),
           persistedHandoff.handoffID == handoffID,
           runtimeState.stringValue("handoffId") == handoffID {
            _ = restorePreparedConfigurationLocked(
                persistedHandoff: persistedHandoff,
                runtimeState: runtimeState
            )
        }
        let updatedAt = runtimeState.doubleValue("updatedAt")
        let shouldRefreshCounters = updatedAt == 0 || updatedAt != lastRuntimeUpdatedAt
        if updatedAt > 0 {
            lastRuntimeUpdatedAt = updatedAt
        }

        let sceneComposition = runtimeState.dictionaryValue("sceneComposition")
        // Callers may apply stale telemetry (stop acknowledgement, relaunch adoption).
        let runtimeStateFresh = Self.isRuntimeStateFresh(runtimeState)
        var qualityUpdateSettlement = qualityUpdateTransactions.acknowledge(
            requestID: runtimeState.stringValue("qualityUpdateRequestId"),
            handoffID: runtimeState.stringValue("handoffId"),
            status: runtimeState.stringValue("qualityUpdateStatus"),
            appliedTargetKbps: runtimeState.intValue("qualityUpdateAppliedTargetKbps"),
            failure: runtimeState.stringValue("qualityUpdateFailure"),
            isFresh: runtimeStateFresh
        )
        var sceneUpdateSettlement = sceneUpdateTransactions.acknowledge(
            activeRenderGraphUpdatedAt: sceneComposition.doubleValue("activeRenderGraphUpdatedAt"),
            rejectedRenderGraphUpdatedAt: sceneComposition.doubleValue("rejectedRenderGraphUpdatedAt"),
            handoffID: runtimeState.stringValue("handoffId"),
            failure: sceneComposition.stringValue("liveRenderGraphUpdateFailure"),
            isFresh: runtimeStateFresh
        )

        let runtimeStatus = runtimeState.stringValue("status", fallback: status.rawValue)
        let reportedStatus = Self.effectiveRuntimeStatus(
            LiveCasterStatus(runtimeStatus: runtimeStatus),
            runtimeState: runtimeState
        )
        let stopAcknowledged = runtimeAcknowledgesPendingStopLocked(runtimeState)
        if pendingStopHandoffID != nil {
            if reportedStatus == .idle && stopAcknowledged {
                status = .idle
            } else if reportedStatus == .failed && stopAcknowledged {
                status = .idle
            } else if reportedStatus == .failed || stopAcknowledgementTimedOut {
                status = .failed
            } else {
                status = .stopping
            }
        } else if !(status == .reconnecting && reportedStatus == .preparing) {
            status = reportedStatus ?? status
        }
        if status == .live, startedAt == nil {
            startedAt = Date()
        }

        let stats = runtimeState.dictionaryValue("stats")
        let videoEncoder = runtimeState.dictionaryValue("videoEncoder")
        let publisher = runtimeState.dictionaryValue("publisher")
        let elapsedSeconds = stats.intValue("elapsedSeconds", fallback: health.elapsedSeconds)
        let videoFrames = stats.intValue("videoFrames")
        let encodedBytes = videoEncoder.intValue("encodedBytes", fallback: publisher.intValue("videoBytesSent"))
        let droppedFrames = stats.intValue("droppedSamples") + publisher.intValue("droppedVideoFrames")
        let reconnectAttempts = publisher.intValue("reconnectAttempts", fallback: health.reconnectAttempts)
        let configuredFps = runtimeState.intValue("fps", fallback: preparedConfiguration?.fps ?? health.fps)
        let measuredFps = elapsedSeconds > 0 && videoFrames > 0 ? max(1, Int((Double(videoFrames) / Double(elapsedSeconds)).rounded())) : configuredFps
        let bitrateKbps = elapsedSeconds > 0 && encodedBytes > 0 ? max(1, Int((Double(encodedBytes) * 8 / 1000 / Double(elapsedSeconds)).rounded())) : 0
        let publisherState = redactSensitiveTextLocked(publisher.stringValue("state"))
        let compositionMessage = redactSensitiveTextLocked(sceneComposition.stringValue("message"))
        let errorMessage = redactSensitiveTextLocked(runtimeState.stringValue("error", fallback: publisher.stringValue("lastError")))
        let runtimeMessage = Self.runtimeHealthMessage(
            status: status,
            runtimeStatus: runtimeStatus,
            publisherState: publisherState,
            compositionMessage: compositionMessage,
            errorMessage: errorMessage,
            refreshedCounters: shouldRefreshCounters
        )

        health = LiveCasterHealth(
            bitrateKbps: bitrateKbps,
            droppedFrames: droppedFrames,
            fps: measuredFps,
            elapsedSeconds: elapsedSeconds,
            reconnectAttempts: reconnectAttempts,
            message: runtimeMessage
        )
        nativeRuntime = Self.nativeRuntimeMap(
            runtimeState,
            status: status,
            stale: !runtimeStateFresh,
            message: runtimeMessage,
            publishSessionID: publishSessionIDLocked(for: runtimeState),
            streamKey: preparedConfiguration?.streamKey ?? "",
            publishURL: preparedConfiguration?.publishURL ?? ""
        )

        if pendingStopHandoffID != nil && status == .stopping {
            health.message = "Stopping iOS broadcast and waiting for extension confirmation"
        } else if pendingStopHandoffID != nil && stopAcknowledgementTimedOut {
            health.message = "iOS broadcast stop was not confirmed. Stop it from the iOS system broadcast control before starting again"
        }

        if status == .idle, pendingStopHandoffID != nil, stopAcknowledged {
            completeStopAcknowledgementLocked()
        } else if status == .failed, pendingStopHandoffID == nil {
            transitionJSON = ""
            health.message = errorMessage.isEmpty ? health.message : errorMessage
            stopRuntimePollingLocked()
        } else if status == .idle {
            transitionJSON = ""
            startedAt = nil
            stopRuntimePollingLocked()
        }
        if qualityUpdateSettlement == nil, status == .idle || status == .failed {
            qualityUpdateSettlement = qualityUpdateTransactions.cancel(
                outcome: .cancelled(
                    code: "quality_update_cancelled",
                    message: "The quality update was cancelled because the iOS broadcast ended."
                )
            )
        }
        if let qualityUpdateSettlement {
            completeQualityUpdateSettlementLocked(qualityUpdateSettlement, emitSnapshot: false)
        }
        if sceneUpdateSettlement == nil, status == .idle || status == .failed {
            sceneUpdateSettlement = sceneUpdateTransactions.cancel(
                outcome: .cancelled(
                    code: "scene_update_cancelled",
                    message: "The scene update was cancelled because the iOS broadcast ended."
                )
            )
        }
        if let sceneUpdateSettlement {
            completeSceneUpdateSettlementLocked(sceneUpdateSettlement, emitSnapshot: false)
        }
    }

    private static func runtimeHealthMessage(
        status: LiveCasterStatus,
        runtimeStatus: String,
        publisherState: String,
        compositionMessage: String,
        errorMessage: String,
        refreshedCounters: Bool
    ) -> String {
        if status == .failed {
            return errorMessage.isEmpty ? "iOS broadcast extension failed" : errorMessage
        }
        if status == .idle {
            return "iOS broadcast extension stopped"
        }

        let publisherSummary = publisherState.isEmpty ? runtimeStatus : publisherState
        let telemetryPrefix = refreshedCounters ? "iOS extension" : "iOS extension telemetry unchanged"
        if !compositionMessage.isEmpty {
            return "\(telemetryPrefix): \(publisherSummary); \(compositionMessage)"
        }
        return "\(telemetryPrefix): \(publisherSummary)"
    }

    private static func deviceResourceMap() -> [String: Any] {
        let sample = {
            let processInfo = ProcessInfo.processInfo
            let thermalState = processInfo.thermalState
            let normalizedThermalState: String
            switch thermalState {
            case .nominal:
                normalizedThermalState = "nominal"
            case .fair:
                normalizedThermalState = "fair"
            case .serious:
                normalizedThermalState = "serious"
            case .critical:
                normalizedThermalState = "critical"
            @unknown default:
                normalizedThermalState = "unknown"
            }
            let availableMemoryBytes = UInt64(os_proc_available_memory())
            let memoryPressureState: String
            if availableMemoryBytes == 0 {
                memoryPressureState = "unknown"
            } else if availableMemoryBytes <= liveCasterMemoryCriticalThresholdBytes {
                memoryPressureState = "critical"
            } else if availableMemoryBytes <= liveCasterMemoryWarningThresholdBytes {
                memoryPressureState = "warning"
            } else {
                memoryPressureState = "normal"
            }

            let device = UIDevice.current
            if !device.isBatteryMonitoringEnabled {
                device.isBatteryMonitoringEnabled = true
            }
            let batteryState = device.batteryState
            let batteryLevel = device.batteryLevel
            let batteryLevelPercent = batteryState == .unknown || !batteryLevel.isFinite || batteryLevel < 0
                ? -1
                : Swift.min(100, Swift.max(0, Int((batteryLevel * 100).rounded())))
            let charging = batteryState == .charging || batteryState == .full
            let powerSource: String
            switch batteryState {
            case .unplugged:
                powerSource = "battery"
            case .charging, .full, .unknown:
                powerSource = "unknown"
            @unknown default:
                powerSource = "unknown"
            }

            return [
                "thermalState": normalizedThermalState,
                "thermalStatusCode": thermalState.rawValue,
                "memoryPressureState": memoryPressureState,
                "availableMemoryBytes": availableMemoryBytes,
                "memoryThresholdBytes": liveCasterMemoryWarningThresholdBytes,
                "batteryLevelPercent": batteryLevelPercent,
                "charging": charging,
                "lowPowerMode": processInfo.isLowPowerModeEnabled,
                "powerSource": powerSource,
                "sampledAt": Date().timeIntervalSince1970 * 1000
            ]
        }

        // UIDevice battery properties are UIKit state and must be read on the main queue.
        if Thread.isMainThread {
            return sample()
        }
        return DispatchQueue.main.sync(execute: sample)
    }

    private static func validExtensionDeviceResourceMap(
        _ runtimeState: [String: Any],
        stale: Bool,
        nowMillis: Double = Date().timeIntervalSince1970 * 1_000
    ) -> [String: Any]? {
        guard !stale else {
            return nil
        }
        let device = runtimeState.dictionaryValue("device")
        guard
            let thermalState = device["thermalState"] as? String,
            ["unknown", "nominal", "fair", "serious", "critical"].contains(thermalState),
            device["thermalStatusCode"] is NSNumber,
            let memoryPressureState = device["memoryPressureState"] as? String,
            ["unknown", "normal", "warning", "critical"].contains(memoryPressureState),
            let availableMemoryBytes = (device["availableMemoryBytes"] as? NSNumber)?.doubleValue,
            availableMemoryBytes.isFinite,
            availableMemoryBytes >= 0,
            let memoryThresholdBytes = (device["memoryThresholdBytes"] as? NSNumber)?.uint64Value,
            memoryThresholdBytes == liveCasterMemoryWarningThresholdBytes,
            device["batteryLevelPercent"] is NSNumber,
            (device["charging"] is Bool || device["charging"] is NSNumber),
            (device["lowPowerMode"] is Bool || device["lowPowerMode"] is NSNumber),
            let powerSource = device["powerSource"] as? String,
            ["unknown", "battery", "wired", "wireless"].contains(powerSource),
            let sampledAt = (device["sampledAt"] as? NSNumber)?.doubleValue,
            sampledAt > 0,
            sampledAt <= nowMillis + 5_000,
            nowMillis - sampledAt <= broadcastRuntimeStateStaleMillis
        else {
            return nil
        }
        if let networkValue = device["network"] {
            guard validExtensionNetworkMap(networkValue, nowMillis: nowMillis) != nil else {
                return nil
            }
        }
        return device
    }

    private static func validExtensionNetworkMap(
        _ value: Any,
        nowMillis: Double
    ) -> [String: Any]? {
        guard let network = value as? [String: Any] else {
            return nil
        }
        func strictBoolean(_ value: Any?) -> Bool? {
            guard
                let number = value as? NSNumber,
                CFGetTypeID(number) == CFBooleanGetTypeID()
            else {
                return nil
            }
            return number.boolValue
        }
        func exactInteger(_ value: Any?) -> Int? {
            guard
                let number = value as? NSNumber,
                CFGetTypeID(number) != CFBooleanGetTypeID(),
                number.doubleValue.isFinite,
                number.doubleValue.rounded() == number.doubleValue,
                number.doubleValue >= Double(Int.min),
                number.doubleValue <= Double(Int.max)
            else {
                return nil
            }
            return number.intValue
        }
        func finiteNumber(_ value: Any?) -> Double? {
            guard
                let number = value as? NSNumber,
                CFGetTypeID(number) != CFBooleanGetTypeID(),
                number.doubleValue.isFinite
            else {
                return nil
            }
            return number.doubleValue
        }

        guard
            let status = network["status"] as? String,
            ["available", "limited", "unavailable", "unknown"].contains(status),
            let transport = network["transport"] as? String,
            ["wifi", "cellular", "ethernet", "vpn", "bluetooth", "other", "unknown"].contains(transport),
            strictBoolean(network["expensive"]) != nil,
            strictBoolean(network["constrained"]) != nil,
            strictBoolean(network["metered"]) != nil,
            let downstreamKbps = exactInteger(network["downstreamKbps"]),
            downstreamKbps >= -1,
            let upstreamKbps = exactInteger(network["upstreamKbps"]),
            upstreamKbps >= -1,
            let changeCount = exactInteger(network["changeCount"]),
            changeCount >= 0,
            let changedAt = finiteNumber(network["changedAt"]),
            changedAt > 0,
            let sampledAt = finiteNumber(network["sampledAt"]),
            sampledAt > 0,
            changedAt <= sampledAt,
            sampledAt <= nowMillis + 5_000,
            nowMillis - sampledAt <= broadcastRuntimeStateStaleMillis
        else {
            return nil
        }
        return network
    }

    private static func nativeRuntimeMap(
        _ runtimeState: [String: Any],
        status: LiveCasterStatus,
        stale: Bool,
        message: String,
        publishSessionID: String,
        streamKey: String,
        publishURL: String
    ) -> [String: Any] {
        let stats = runtimeState.dictionaryValue("stats")
        let videoEncoder = runtimeState.dictionaryValue("videoEncoder")
        let bitrateAdaptation = videoEncoder.dictionaryValue("bitrateAdaptation")
        let encoderFailurePolicy = stats.dictionaryValue("encoderFailurePolicy")
        let audioEncoder = runtimeState.dictionaryValue("audioEncoder")
        let audioEncoderRecovery = audioEncoder.dictionaryValue("recovery")
        let micEffects = audioEncoder.dictionaryValue("micEffects")
        let monitor = micEffects.dictionaryValue("monitor")
        let broadcastMixer = runtimeState.dictionaryValue("broadcastMixer")
        let broadcastMic = broadcastMixer.dictionaryValue("mic")
        let broadcastAppAudio = broadcastMixer.dictionaryValue("appAudio")
        let broadcastChatReadout = broadcastMixer.dictionaryValue("chatReadout")
        let publisher = runtimeState.dictionaryValue("publisher")
        let continuity = runtimeState.dictionaryValue("continuity")
        let avSync = publisher.dictionaryValue("avSync")
        let sceneComposition = runtimeState.dictionaryValue("sceneComposition")
        let device = validExtensionDeviceResourceMap(runtimeState, stale: stale) ?? deviceResourceMap()
        let runtimeStatus = redactSensitiveText(runtimeState.stringValue("status", fallback: status.rawValue), streamKey: streamKey, publishURL: publishURL)
        let publisherState = redactSensitiveText(publisher.stringValue("state"), streamKey: streamKey, publishURL: publishURL)
        let encoderProbe = nativeEncoderProbeMap(
            runtimeState,
            videoEncoder: videoEncoder,
            audioEncoder: audioEncoder,
            stale: stale
        )
        let skippedCount = sceneComposition.intValue("skippedCount")
        let appliedCount = sceneComposition.intValue("appliedCount")
        let stillImageAssetMissingCount = sceneComposition.intValue("stillImageAssetMissingCount")
        let live2dSourceCount = max(0, sceneComposition.intValue("live2dSourceCount"))
        let live2dRendererEvidence = LiveCasterLive2DRendererEvidencePolicy.compositionFields(
            sceneComposition: sceneComposition, sourceCount: live2dSourceCount, stale: stale
        )
        let layeredRigEvidence = LiveCasterLayeredRigEvidencePolicy.sanitize(
            sceneComposition: sceneComposition,
            isFresh: !stale
        )
        let parseFailed = sceneComposition.boolValue("parseFailed")
        let compositionStatus: String
        if parseFailed {
            compositionStatus = "failed"
        } else if skippedCount > 0 || stillImageAssetMissingCount > 0 {
            compositionStatus = "pending"
        } else if appliedCount > 0 {
            compositionStatus = "applied"
        } else if !sceneComposition.isEmpty {
            compositionStatus = "screen-only"
        } else {
            compositionStatus = "unknown"
        }

        return [
            "platform": "ios",
            "runtimeStatus": runtimeStatus,
            "updatedAt": runtimeState.doubleValue("updatedAt"),
            "stale": stale,
            "elapsedSeconds": stats.intValue("elapsedSeconds"),
            "videoFrames": stats.intValue("videoFrames"),
            "encodedBytes": videoEncoder.intValue("encodedBytes", fallback: publisher.intValue("videoBytesSent")),
            "droppedFrames": stats.intValue("droppedSamples") + publisher.intValue("droppedVideoFrames"),
            "device": device,
            "encoderProbe": encoderProbe,
            "publisher": [
                "state": publisherState,
                "publishSessionId": publishSessionID,
                "videoEncoderBackend": videoEncoder.stringValue("backend", fallback: "none"),
                "audioEncoderBackend": audioEncoder.stringValue("backend", fallback: "none"),
                "reconnectAttempts": publisher.intValue("reconnectAttempts"),
                "cumulativeReconnectCount": publisher.intValue("cumulativeReconnectCount"),
                "sentVideoFrames": publisher.intValue("videoMessagesSent"),
                "sentAudioFrames": publisher.intValue("audioMessagesSent"),
                "currentPublishVideoFrames": publisher.intValue("currentPublishVideoMessagesSent"),
                "currentPublishAudioFrames": publisher.intValue("currentPublishAudioMessagesSent"),
                "publishGeneration": publisher.intValue("publishGeneration"),
                "droppedVideoFrames": publisher.intValue("droppedVideoFrames"),
                "droppedAudioFrames": publisher.intValue("droppedAudioFrames"),
                "bytesWritten": publisher.intValue("bytesWritten", fallback: publisher.intValue("videoBytesSent")),
                "videoFrameIntervalSampleCount": stats.intValue("videoFrameIntervalSampleCount"),
                "videoFrameIntervalAverageMs": stats.doubleValue("videoFrameIntervalAverageMs"),
                "videoFrameIntervalMaxMs": stats.doubleValue("videoFrameIntervalMaxMs"),
                "videoFrameIntervalJitterMs": stats.doubleValue("videoFrameIntervalJitterMs"),
                "ingressDroppedVideoSamples": stats.intValue("ingressDroppedVideoSamples"),
                "ingressDroppedAudioSamples": stats.intValue("ingressDroppedAudioSamples"),
                "ingressCopyFailureCount": stats.intValue("ingressCopyFailureCount"),
                "ingressPendingVideoSamples": stats.intValue("ingressPendingVideoSamples"),
                "ingressPendingAudioSamples": stats.intValue("ingressPendingAudioSamples"),
                "ingressMaxPendingAudioSamples": stats.intValue("ingressMaxPendingAudioSamples"),
                "cacheSize": publisher.intValue("cacheSize"),
                "itemsInCache": publisher.intValue("itemsInCache"),
                "congested": publisher.boolValue("congested"),
                "bitrateAdaptation": [
                    "status": bitrateAdaptation.stringValue("status", fallback: "unknown"),
                    "initialTargetKbps": bitrateAdaptation.intValue("initialTargetKbps"),
                    "requestedTargetKbps": bitrateAdaptation.intValue("requestedTargetKbps"),
                    "appliedTargetKbps": bitrateAdaptation.intValue("appliedTargetKbps"),
                    "minimumAppliedKbps": bitrateAdaptation.intValue("minimumAppliedKbps"),
                    "updateCount": bitrateAdaptation.intValue("updateCount"),
                    "failureCount": bitrateAdaptation.intValue("failureCount"),
                    "lastUpdatedAt": bitrateAdaptation.doubleValue("lastUpdatedAt"),
                    "controlOwner": bitrateAdaptation.stringValue("controlOwner", fallback: "none"),
                    "controllerState": bitrateAdaptation.stringValue("controllerState", fallback: "idle"),
                    "baselineTargetKbps": bitrateAdaptation.intValue("baselineTargetKbps"),
                    "effectiveTargetKbps": bitrateAdaptation.intValue("effectiveTargetKbps"),
                    "floorTargetKbps": bitrateAdaptation.intValue("floorTargetKbps"),
                    "pendingTargetKbps": bitrateAdaptation.intValue("pendingTargetKbps"),
                    "automaticReductionCount": bitrateAdaptation.intValue("automaticReductionCount"),
                    "automaticRestorationCount": bitrateAdaptation.intValue("automaticRestorationCount"),
                    "pressureSampleCount": bitrateAdaptation.intValue("pressureSampleCount"),
                    "healthySampleCount": bitrateAdaptation.intValue("healthySampleCount"),
                    "cooldownRemainingMs": bitrateAdaptation.intValue("cooldownRemainingMs"),
                    "recoveryEligibleInMs": bitrateAdaptation.intValue("recoveryEligibleInMs"),
                    "publishGeneration": bitrateAdaptation.intValue("publishGeneration"),
                    "cumulativeReconnectCount": bitrateAdaptation.intValue("cumulativeReconnectCount"),
                    "lastDecisionAt": bitrateAdaptation.doubleValue("lastDecisionAt"),
                    "lastDecisionReason": redactSensitiveText(
                        bitrateAdaptation.stringValue("lastDecisionReason"),
                        streamKey: streamKey,
                        publishURL: publishURL
                    )
                ],
                "encoderFailurePolicy": [
                    "videoConsecutiveFailureCount": encoderFailurePolicy.intValue("videoConsecutiveFailureCount"),
                    "audioConsecutiveFailureCount": encoderFailurePolicy.intValue("audioConsecutiveFailureCount"),
                    "terminalFailureCount": encoderFailurePolicy.intValue("terminalFailureCount"),
                    "terminalFailureIssued": encoderFailurePolicy.boolValue("terminalFailureIssued"),
                    "lastFailureMedia": encoderFailurePolicy.stringValue("lastFailureMedia"),
                    "lastFailureReason": redactSensitiveText(
                        encoderFailurePolicy.stringValue("lastFailureReason"),
                        streamKey: streamKey,
                        publishURL: publishURL
                    )
                ],
                "lastError": redactSensitiveText(
                    publisher.stringValue("lastError", fallback: runtimeState.stringValue("error")),
                    streamKey: streamKey,
                    publishURL: publishURL
                )
            ],
            "continuity": [
                "status": continuity.stringValue("status", fallback: "unknown"),
                "videoStalled": continuity.boolValue("videoStalled"),
                "audioStalled": continuity.boolValue("audioStalled"),
                "videoLastAdvancedAt": continuity.doubleValue("videoLastAdvancedAt"),
                "audioLastAdvancedAt": continuity.doubleValue("audioLastAdvancedAt"),
                "videoStallDurationMs": continuity.intValue("videoStallDurationMs"),
                "audioStallDurationMs": continuity.intValue("audioStallDurationMs"),
                "videoStallCount": continuity.intValue("videoStallCount"),
                "audioStallCount": continuity.intValue("audioStallCount"),
                "maxVideoStallDurationMs": continuity.intValue("maxVideoStallDurationMs"),
                "maxAudioStallDurationMs": continuity.intValue("maxAudioStallDurationMs"),
                "stallThresholdMs": continuity.intValue("stallThresholdMs", fallback: 5_000)
            ],
            "avSync": [
                "status": avSync.stringValue("status", fallback: "unknown"),
                "latestVideoTimestampMs": avSync.intValue("latestVideoTimestampMs"),
                "latestAudioTimestampMs": avSync.intValue("latestAudioTimestampMs"),
                "skewMs": avSync.intValue("skewMs"),
                "maxAbsSkewMs": avSync.intValue("maxAbsSkewMs"),
                "sampleCount": avSync.intValue("sampleCount"),
                "outOfSyncSampleCount": avSync.intValue("outOfSyncSampleCount"),
                "outOfSyncIncidentCount": avSync.intValue("outOfSyncIncidentCount"),
                "criticalIncidentCount": avSync.intValue("criticalIncidentCount"),
                "consecutiveOutOfSyncSamples": avSync.intValue("consecutiveOutOfSyncSamples"),
                "maxConsecutiveOutOfSyncSamples": avSync.intValue("maxConsecutiveOutOfSyncSamples"),
                "warningThresholdMs": avSync.intValue("warningThresholdMs", fallback: 150),
                "criticalThresholdMs": avSync.intValue("criticalThresholdMs", fallback: 500),
                "critical": avSync.boolValue("critical")
            ],
            "composition": [
                "status": compositionStatus,
                "runtimeCompositorBackend": sceneComposition.stringValue("runtimeCompositorBackend", fallback: "none"),
                "runtimeCompositedFrameCount": sceneComposition.intValue("runtimeCompositedFrameCount"),
                "runtimeDroppedFrameCount": sceneComposition.intValue("runtimeDroppedFrameCount"),
                "runtimeCompositionFailureCount": sceneComposition.intValue("runtimeCompositionFailureCount"),
                "liveRenderGraphReloadCount": sceneComposition.intValue("liveRenderGraphReloadCount"),
                "liveRenderGraphRejectedUpdateCount": sceneComposition.intValue("liveRenderGraphRejectedUpdateCount"),
                "activeRenderGraphUpdatedAt": sceneComposition.doubleValue("activeRenderGraphUpdatedAt"),
                "rejectedRenderGraphUpdatedAt": sceneComposition.doubleValue("rejectedRenderGraphUpdatedAt"),
                "liveRenderGraphUpdateFailure": redactSensitiveText(
                    sceneComposition.stringValue("liveRenderGraphUpdateFailure"),
                    streamKey: streamKey,
                    publishURL: publishURL
                ),
                "transitionStatus": sceneComposition.stringValue("transitionStatus", fallback: "idle"),
                "transitionId": redactSensitiveText(
                    sceneComposition.stringValue("transitionId"),
                    streamKey: streamKey,
                    publishURL: publishURL
                ),
                "transitionKind": sceneComposition.stringValue("transitionKind"),
                "transitionDurationMs": sceneComposition.intValue("transitionDurationMs"),
                "transitionProgress": sceneComposition.doubleValue("transitionProgress"),
                "transitionCompletedCount": sceneComposition.intValue("transitionCompletedCount"),
                "transitionInterruptedCount": sceneComposition.intValue("transitionInterruptedCount"),
                "transitionDowngradedCount": sceneComposition.intValue("transitionDowngradedCount"),
                "transitionLastCompletedAt": sceneComposition.doubleValue("transitionLastCompletedAt"),
                "appliedCount": appliedCount,
                "appliedKinds": sceneComposition.stringArrayValue("appliedKinds").map {
                    redactSensitiveText($0, streamKey: streamKey, publishURL: publishURL)
                },
                "skippedCount": skippedCount,
                "skippedKinds": sceneComposition.stringArrayValue("skippedKinds").map {
                    redactSensitiveText($0, streamKey: streamKey, publishURL: publishURL)
                },
                "stillImageAssetCount": sceneComposition.intValue("stillImageAssetCount"),
                "stillImageAssetLoadedCount": sceneComposition.intValue("stillImageAssetLoadedCount"),
                "stillImageAssetMissingCount": stillImageAssetMissingCount,
                "stillImageAssetMissingKinds": sceneComposition.stringArrayValue("stillImageAssetMissingKinds").map {
                    redactSensitiveText($0, streamKey: streamKey, publishURL: publishURL)
                },
                "stillImageAssetDecodedCount": sceneComposition.intValue("stillImageAssetDecodedCount"),
                "stillImageAssetDecodedPixelCount": sceneComposition.intValue("stillImageAssetDecodedPixelCount"),
                "stillImageAssetCompositedCount": sceneComposition.intValue("stillImageAssetCompositedCount"),
                "stillImageAssetCompositedPixelCount": sceneComposition.intValue("stillImageAssetCompositedPixelCount"),
                "stillImageAssetAppGroupCount": sceneComposition.intValue("stillImageAssetAppGroupCount"),
                "stillImageAssetAppGroupLoadedCount": sceneComposition.intValue("stillImageAssetAppGroupLoadedCount"),
                "stillImageAssetAppGroupDecodedCount": sceneComposition.intValue("stillImageAssetAppGroupDecodedCount"),
                "stillImageAssetAppGroupDecodedPixelCount": sceneComposition.intValue("stillImageAssetAppGroupDecodedPixelCount"),
                "stillImageAssetAppGroupCompositedCount": sceneComposition.intValue("stillImageAssetAppGroupCompositedCount"),
                "stillImageAssetAppGroupCompositedPixelCount": sceneComposition.intValue("stillImageAssetAppGroupCompositedPixelCount"),
                "live2dSourceCount": live2dSourceCount,
                "live2dPosePayloadCount": sceneComposition.intValue("live2dPosePayloadCount"),
                "live2dActivePoseCount": sceneComposition.intValue("live2dActivePoseCount"),
                "live2dMissingPoseCount": sceneComposition.intValue("live2dMissingPoseCount"),
                "live2dRuntimeStatuses": sceneComposition.stringArrayValue("live2dRuntimeStatuses").map {
                    redactSensitiveText($0, streamKey: streamKey, publishURL: publishURL)
                },
                "vrmSourceCount": sceneComposition.intValue("vrmSourceCount"),
                "vrmPosePayloadCount": sceneComposition.intValue("vrmPosePayloadCount"),
                "vrmActivePoseCount": sceneComposition.intValue("vrmActivePoseCount"),
                "vrmMissingPoseCount": sceneComposition.intValue("vrmMissingPoseCount"),
                "vrmModelUriCount": sceneComposition.intValue("vrmModelUriCount"),
                "vrmModelVersions": sceneComposition.stringArrayValue("vrmModelVersions").map {
                    redactSensitiveText($0, streamKey: streamKey, publishURL: publishURL)
                },
                "vrmHumanoidBoneCount": sceneComposition.intValue("vrmHumanoidBoneCount"),
                "vrmExpressionCount": sceneComposition.intValue("vrmExpressionCount"),
                "vrmMeshPrimitiveCount": sceneComposition.intValue("vrmMeshPrimitiveCount"),
                "vrmSkinnedMeshPrimitiveCount": sceneComposition.intValue("vrmSkinnedMeshPrimitiveCount"),
                "vrmSkinJointCount": sceneComposition.intValue("vrmSkinJointCount"),
                "vrmPositionAccessorCount": sceneComposition.intValue("vrmPositionAccessorCount"),
                "vrmVertexCount": sceneComposition.intValue("vrmVertexCount"),
                "vrmIndexCount": sceneComposition.intValue("vrmIndexCount"),
                "vrmBoundsAccessorCount": sceneComposition.intValue("vrmBoundsAccessorCount"),
                "vrmSkinningAttributePrimitiveCount": sceneComposition.intValue("vrmSkinningAttributePrimitiveCount"),
                "vrmTrianglePrimitiveCount": sceneComposition.intValue("vrmTrianglePrimitiveCount"),
                "vrmUnsupportedPrimitiveModeCount": sceneComposition.intValue("vrmUnsupportedPrimitiveModeCount"),
                "vrmNormalAccessorCount": sceneComposition.intValue("vrmNormalAccessorCount"),
                "vrmTexcoordAccessorCount": sceneComposition.intValue("vrmTexcoordAccessorCount"),
                "vrmMorphTargetCount": sceneComposition.intValue("vrmMorphTargetCount"),
                "vrmMaterialCount": sceneComposition.intValue("vrmMaterialCount"),
                "vrmTextureCount": sceneComposition.intValue("vrmTextureCount"),
                "vrmImageCount": sceneComposition.intValue("vrmImageCount"),
                "vrmUnsupportedImageMimeCount": sceneComposition.intValue("vrmUnsupportedImageMimeCount"),
                "vrmTransparentMaterialCount": sceneComposition.intValue("vrmTransparentMaterialCount"),
                "vrmPoseBoneCount": sceneComposition.intValue("vrmPoseBoneCount"),
                "vrmPoseBoneAppliedCount": sceneComposition.intValue("vrmPoseBoneAppliedCount"),
                "vrmPoseBoneUnsupportedCount": sceneComposition.intValue("vrmPoseBoneUnsupportedCount"),
                "vrmPoseExpressionCount": sceneComposition.intValue("vrmPoseExpressionCount"),
                "vrmPoseExpressionAppliedCount": sceneComposition.intValue("vrmPoseExpressionAppliedCount"),
                "vrmPoseExpressionUnsupportedCount": sceneComposition.intValue("vrmPoseExpressionUnsupportedCount"),
                "vrmRuntimeStatuses": sceneComposition.stringArrayValue("vrmRuntimeStatuses").map {
                    redactSensitiveText($0, streamKey: streamKey, publishURL: publishURL)
                },
                "vrmRendererStatus": sceneComposition.stringValue("vrmRendererStatus", fallback: sceneComposition.intValue("vrmSourceCount") > 0 ? "unavailable" : "not-required"),
                "vrmRendererBackend": sceneComposition.stringValue("vrmRendererBackend", fallback: "none"),
                "vrmModelLoadedCount": sceneComposition.intValue("vrmModelLoadedCount"),
                "vrmRenderedSourceCount": sceneComposition.intValue("vrmRenderedSourceCount"),
                "vrmRenderMissingCount": sceneComposition.intValue("vrmRenderMissingCount"),
                "vrmRenderFailureCount": sceneComposition.intValue("vrmRenderFailureCount"),
                "message": redactSensitiveText(sceneComposition.stringValue("message"), streamKey: streamKey, publishURL: publishURL)
            ].merging(live2dRendererEvidence) { _, evidence in evidence }
                .merging(layeredRigEvidence) { _, evidence in evidence },
            "audioProcessing": [
                "micEffectsSettingsReported": micEffects.hasCompleteMicEffectsSettingsPayload(),
                "micEffectsEnabled": micEffects.boolValue("enabled"),
                "micEffectsPresetId": micEffects.stringValue("presetId", fallback: "clean"),
                "micEffectsInputGainDb": micEffects.doubleValue("inputGainDb"),
                "micEffectsNoiseGateDb": micEffects.doubleValue("noiseGateDb", fallback: -60),
                "micEffectsCompression": micEffects.doubleValue("compression", fallback: 0.15),
                "micEffectsDuckingEnabled": micEffects.boolValue("duckingEnabled"),
                "micEffectsDuckingThresholdDb": micEffects.doubleValue("duckingThresholdDb", fallback: -32),
                "micEffectsDuckingAttenuationDb": micEffects.doubleValue("duckingAttenuationDb", fallback: 12),
                "micEffectsDuckingAttackMs": micEffects.doubleValue("duckingAttackMs", fallback: 20),
                "micEffectsDuckingHoldMs": micEffects.doubleValue("duckingHoldMs", fallback: 180),
                "micEffectsDuckingReleaseMs": micEffects.doubleValue("duckingReleaseMs", fallback: 350),
                "micEffectsDuckingSupported": micEffects.boolValue("duckingSupported"),
                "micEffectsDuckingActive": micEffects.boolValue("duckingActive"),
                "micEffectsDuckedFrames": micEffects.intValue("duckedFrames"),
                "micEffectsDuckingCurrentGain": micEffects.doubleValue("duckingCurrentGain", fallback: 1),
                "micEffectsMaximumDuckingReductionDb": micEffects.doubleValue("maximumDuckingReductionDb"),
                "micEffectsDuckingBackend": micEffects.stringValue("duckingBackend", fallback: "none"),
                "micEffectsCompressorAdvancedEnabled": micEffects.boolValue("compressorAdvancedEnabled"),
                "micEffectsCompressorThresholdDb": micEffects.doubleValue("compressorThresholdDb", fallback: -12),
                "micEffectsCompressorRatio": micEffects.doubleValue("compressorRatio", fallback: 4),
                "micEffectsCompressorKneeDb": micEffects.doubleValue("compressorKneeDb", fallback: 6),
                "micEffectsCompressorAttackMs": micEffects.doubleValue("compressorAttackMs", fallback: 8),
                "micEffectsCompressorReleaseMs": micEffects.doubleValue("compressorReleaseMs", fallback: 120),
                "micEffectsCompressorMakeupGainDb": micEffects.doubleValue("compressorMakeupGainDb"),
                "micEffectsProcessedFrames": micEffects.intValue("processedFrames"),
                "micEffectsProcessedSamples": micEffects.intValue("processedSamples"),
                "micEffectsGatedSamples": micEffects.intValue("gatedSamples"),
                "micEffectsCompressedSamples": micEffects.intValue("compressedSamples"),
                "micEffectsMaximumCompressorGainReductionDb": micEffects.doubleValue("maximumCompressorGainReductionDb"),
                "micEffectsLimitedSamples": micEffects.intValue("limitedSamples"),
                "micEffectsEqLowDb": micEffects.doubleValue("eqLowDb"),
                "micEffectsEqMidDb": micEffects.doubleValue("eqMidDb"),
                "micEffectsEqHighDb": micEffects.doubleValue("eqHighDb"),
                "micEffectsVoicePitchSemitones": micEffects.doubleValue("voicePitchSemitones"),
                "micEffectsReverbMix": micEffects.doubleValue("reverbMix"),
                "micEffectsAlgorithmicLatencyFrames": micEffects.intValue("algorithmicLatencyFrames"),
                "micEffectsAlgorithmicLatencyMs": micEffects.intValue("algorithmicLatencyMs"),
                "micEffectsAlignmentWarmupFrames": micEffects.intValue("alignmentWarmupFrames"),
                "micEffectsAppAudioAligned": micEffects.boolValue("appAudioAligned"),
                "micEffectsTimestampAdjusted": micEffects.boolValue("timestampAdjusted"),
                "micEffectsVoicePitchEngineRequested": LiveCasterVoicePitchFeature.telemetryEngine(micEffects["voicePitchEngineRequested"]),
                "micEffectsVoicePitchEngineActive": LiveCasterVoicePitchFeature.telemetryEngine(micEffects["voicePitchEngineActive"]),
                "micEffectsVoicePitchEngineFallbackReason": LiveCasterVoicePitchFeature.telemetryFallbackReason(micEffects["voicePitchEngineFallbackReason"]),
                "micEffectsVoicePitchEngineFailureCount": LiveCasterVoicePitchFeature.telemetryFailureCount(micEffects["voicePitchEngineFailureCount"]),
                "micRmsLevel": audioEncoder.doubleValue("micRmsLevel"),
                "micPeakLevel": audioEncoder.doubleValue("micPeakLevel"),
                "micSampleCount": audioEncoder.intValue("micSampleCount"),
                "micClippedSampleCount": audioEncoder.intValue("micClippedSampleCount"),
                "micLevelUpdatedAt": audioEncoder.doubleValue("micLevelUpdatedAt"),
                "appAudioRmsLevel": audioEncoder.doubleValue("appAudioRmsLevel"),
                "appAudioPeakLevel": audioEncoder.doubleValue("appAudioPeakLevel"),
                "appAudioSampleCount": audioEncoder.intValue("appAudioSampleCount"),
                "appAudioClippedSampleCount": audioEncoder.intValue("appAudioClippedSampleCount"),
                "appAudioLevelUpdatedAt": audioEncoder.doubleValue("appAudioLevelUpdatedAt"),
                "mixedAudioRmsLevel": audioEncoder.doubleValue("mixedAudioRmsLevel"),
                "mixedAudioPeakLevel": audioEncoder.doubleValue("mixedAudioPeakLevel"),
                "mixedAudioSampleCount": audioEncoder.intValue("mixedAudioSampleCount"),
                "mixedAudioClippedSampleCount": audioEncoder.intValue("mixedAudioClippedSampleCount"),
                "mixedAudioLevelUpdatedAt": audioEncoder.doubleValue("mixedAudioLevelUpdatedAt"),
                "encoderRecoveryAttemptCount": audioEncoderRecovery.intValue("attemptCount"),
                "encoderRecoverySuccessCount": audioEncoderRecovery.intValue("successCount"),
                "encoderRecoveryFailureCount": audioEncoderRecovery.intValue("failureCount"),
                "encoderRecoverySuppressedInputBufferCount": audioEncoderRecovery.intValue("suppressedInputBufferCount"),
                "encoderRecoveryDroppedInputFrameCount": audioEncoderRecovery.intValue("droppedInputFrameCount"),
                "encoderRecoveryDiscardedQueuedFrameCount": audioEncoderRecovery.intValue("discardedQueuedFrameCount"),
                "encoderRecoveryConsecutiveFailureCount": audioEncoderRecovery.intValue("consecutiveFailureCount"),
                "encoderRecoveryPending": audioEncoderRecovery.boolValue("pending"),
                "encoderRecoveryRetryAfterMs": audioEncoderRecovery.intValue("retryAfterMs"),
                "encoderRecoveryLastStatus": audioEncoderRecovery.intValue("lastStatus"),
                "encoderRecoveryLastReason": audioEncoderRecovery.stringValue("lastReason"),
                "encoderRecoveryLastRecoveryAt": audioEncoderRecovery.doubleValue("lastRecoveryAt"),
                "monitorEnabled": monitor.boolValue("enabled"),
                "monitorRunning": monitor.boolValue("running"),
                "monitorVolume": monitor.doubleValue("volume"),
                "monitorHeadphonesOnly": monitor.boolValue("headphonesOnly", fallback: true),
                "monitorRoute": monitor.stringValue("route", fallback: "unknown"),
                "monitorOutputName": monitor.stringValue("outputName", fallback: "Unknown"),
                "monitorHeadphonesConnected": monitor.boolValue("headphonesConnected"),
                "monitorWrittenFrames": monitor.intValue("writtenFrames"),
                "monitorDroppedFrames": monitor.intValue("droppedFrames"),
                "monitorWrittenBuffers": monitor.intValue("writtenBuffers"),
                "monitorDroppedBuffers": monitor.intValue("droppedBuffers"),
                "monitorEstimatedLatencyMs": monitor.intValue("estimatedLatencyMs"),
                "monitorLatencySource": monitor.stringValue("latencySource"),
                "monitorLastError": redactSensitiveText(
                    monitor.stringValue("lastError"),
                    streamKey: streamKey,
                    publishURL: publishURL
                ),
                "monitorLifecycleEventCount": monitor.intValue("lifecycleEventCount"),
                "monitorRouteChangeCount": monitor.intValue("routeChangeCount"),
                "monitorInterruptionCount": monitor.intValue("interruptionCount"),
                "monitorRecoveryCount": monitor.intValue("recoveryCount"),
                "monitorRecoveryFailureCount": monitor.intValue("recoveryFailureCount"),
                "monitorLastRecoveryReason": monitor.stringValue("lastRecoveryReason"),
                "monitorLastRecoveryAt": monitor.doubleValue("lastRecoveryAt"),
                "monitorSuspended": monitor.boolValue("suspended"),
                "broadcastMicVolume": broadcastMic.doubleValue("volume", fallback: 1),
                "broadcastMicMuted": broadcastMic.boolValue("muted"),
                "broadcastAppAudioVolume": broadcastAppAudio.doubleValue("volume", fallback: 0.85),
                "broadcastAppAudioMuted": broadcastAppAudio.boolValue("muted"),
                "broadcastChatReadoutVolume": broadcastChatReadout.doubleValue("volume", fallback: 0.85),
                "broadcastChatReadoutMuted": broadcastChatReadout.boolValue("muted")
            ],
            "message": redactSensitiveText(message, streamKey: streamKey, publishURL: publishURL)
        ]
    }

    private static func nativeEncoderProbeMap(
        _ runtimeState: [String: Any],
        videoEncoder: [String: Any],
        audioEncoder: [String: Any],
        stale: Bool
    ) -> [String: Any] {
        let videoBackend = videoEncoder.stringValue("backend", fallback: "none")
        let audioBackend = audioEncoder.stringValue("backend", fallback: "none")
        let videoWidth = videoEncoder.intValue("outputWidth")
        let videoHeight = videoEncoder.intValue("outputHeight")
        let videoFpsValue = videoEncoder.doubleValue("outputNominalFrameRate")
        let sessionExpectedFrameRate = videoEncoder.doubleValue("sessionExpectedFrameRate")
        let videoMeasuredFpsValue = videoEncoder.doubleValue("outputMeasuredFrameRate")
        let videoMeasuredFps = videoMeasuredFpsValue.isFinite &&
            videoMeasuredFpsValue > 0 &&
            videoMeasuredFpsValue <= 240
            ? videoMeasuredFpsValue
            : 0.0
        let videoMeasuredFrameIntervalSampleCount = max(
            0,
            videoEncoder.intValue("outputMeasuredFrameIntervalSampleCount")
        )
        let videoFps = videoFpsValue.isFinite &&
            videoFpsValue > 0 &&
            videoFpsValue <= 240 &&
            videoFpsValue == videoFpsValue.rounded()
            ? Int(videoFpsValue)
            : 0
        let audioSampleRateValue = audioEncoder.doubleValue("sampleRate")
        let audioSampleRate = audioSampleRateValue.isFinite &&
            audioSampleRateValue > 0 &&
            audioSampleRateValue <= 384_000 &&
            audioSampleRateValue == audioSampleRateValue.rounded()
            ? Int(audioSampleRateValue)
            : 0
        let audioChannelCount = audioEncoder.intValue("channelCount")
        let videoLastStatus = videoEncoder.intValue("lastStatus")
        let audioLastStatus = audioEncoder.intValue("lastStatus")
        let videoFailureCount = videoEncoder.intValue("failureCount")
        let audioFailureCount = audioEncoder.intValue("failureCount")
        let videoEncodedOutputCount = videoEncoder.intValue("encodedFrames")
        let audioEncodedOutputCount = audioEncoder.intValue("encodedFrames")
        let videoEncoderInstanceVerified = videoEncoder.boolValue("activeEncoderInstanceVerified")
        let audioEncoderInstanceVerified = audioEncoder.boolValue("activeEncoderInstanceVerified")
        let hardwareVideoEncoderRequired = videoEncoder.boolValue("hardwareVideoEncoderRequired")
        let hardwareVideoEncoderVerified = videoEncoder.boolValue("hardwareVideoEncoderVerified")
        let hardwareVideoEncoderEvidenceVerified: Bool
        if #available(iOS 17.4, *) {
            hardwareVideoEncoderEvidenceVerified = hardwareVideoEncoderRequired &&
                hardwareVideoEncoderVerified
        } else {
            hardwareVideoEncoderEvidenceVerified = true
        }
        let videoConfigured = !stale &&
            videoBackend == "videotoolbox-h264" &&
            videoEncoderInstanceVerified &&
            hardwareVideoEncoderEvidenceVerified &&
            videoEncoder.boolValue("outputFormatIsH264") &&
            sessionExpectedFrameRate == videoFpsValue &&
            videoEncoder.intValue("consecutiveOutputCadenceMatchCount") >= 2 &&
            videoEncodedOutputCount > 0 &&
            videoFailureCount == 0 &&
            videoLastStatus == 0 &&
            videoWidth > 0 &&
            videoHeight > 0 &&
            videoFps > 0
        let audioConfigured = !stale &&
            audioBackend == "audiotoolbox-aac" &&
            audioEncoderInstanceVerified &&
            audioEncodedOutputCount > 0 &&
            audioFailureCount == 0 &&
            audioLastStatus == 0 &&
            audioSampleRate > 0 &&
            audioChannelCount > 0
        let failed = !stale && (
            runtimeState.stringValue("status") == LiveCasterStatus.failed.rawValue ||
            videoFailureCount > 0 ||
            audioFailureCount > 0 ||
            videoLastStatus != 0 ||
            audioLastStatus != 0
        )
        let probeStatus = failed ? "fail" : (videoConfigured && audioConfigured ? "pass" : "unknown")
        let activeEncoderInstancesVerified = videoEncoderInstanceVerified &&
            audioEncoderInstanceVerified &&
            videoConfigured &&
            audioConfigured
        let probeMessage: String
        if probeStatus == "pass" {
            probeMessage = "Active VideoToolbox H.264 output format, accepted frame-rate property, and AudioToolbox AAC output were verified on their producing encoder instances."
        } else if probeStatus == "fail" {
            probeMessage = "The active iOS encoder reported a configuration or encode failure."
        } else if stale {
            probeMessage = "The iOS encoder output-format evidence is stale."
        } else {
            probeMessage = "Waiting for encoded video and audio frames to prove the active output format."
        }

        return [
            "status": probeStatus,
            "checkedAt": runtimeState.doubleValue("updatedAt"),
            "activeEncoderInstancesVerified": activeEncoderInstancesVerified,
            "videoEncodedOutputCount": videoEncodedOutputCount,
            "audioEncodedOutputCount": audioEncodedOutputCount,
            "videoBackend": videoBackend,
            "audioBackend": audioBackend,
            "videoCodecName": "VideoToolbox H.264",
            "audioCodecName": "AudioToolbox AAC",
            "videoMime": "video/avc",
            "audioMime": "audio/mp4a-latm",
            "videoConfigured": videoConfigured,
            "audioConfigured": audioConfigured,
            "videoColorFormat": "CVPixelBuffer",
            "videoBitrateMode": "average",
            "hardwareVideoEncoderRequired": hardwareVideoEncoderRequired,
            "hardwareVideoEncoderVerified": hardwareVideoEncoderVerified,
            "videoHardwareAccelerated": hardwareVideoEncoderVerified ? true : NSNull(),
            "videoWidth": videoWidth,
            "videoHeight": videoHeight,
            "videoFps": videoFps,
            "videoMeasuredFps": videoMeasuredFps,
            "videoMeasuredFrameIntervalSampleCount": videoMeasuredFrameIntervalSampleCount,
            "audioSampleRate": audioSampleRate,
            "audioChannelCount": audioChannelCount,
            "message": probeMessage
        ]
    }

    private func redactSensitiveTextLocked(_ value: String) -> String {
        Self.redactSensitiveText(
            value,
            streamKey: preparedConfiguration?.streamKey ?? "",
            publishURL: preparedConfiguration?.publishURL ?? ""
        )
    }

    private static func redactSensitiveText(_ value: String, streamKey: String, publishURL: String) -> String {
        guard !value.isEmpty else {
            return value
        }

        let secrets = [publishURL, streamKey].filter { $0.count >= 4 }
        var redacted = secrets.reduce(value) { nextValue, secret in
            nextValue.replacingOccurrences(of: secret, with: "[redacted]")
        }
        redacted = redacted.replacingOccurrences(
            of: #"\b(Authorization\s*:\s*)(Bearer|OAuth)\s+[^\s,;]+"#,
            with: "$1$2 [redacted]",
            options: [.regularExpression, .caseInsensitive]
        )
        redacted = redacted.replacingOccurrences(
            of: #"\b(Bearer|OAuth)\s+[A-Za-z0-9._~+/=-]{12,}"#,
            with: "$1 [redacted]",
            options: [.regularExpression, .caseInsensitive]
        )
        return redacted
    }

    private static func isRuntimeStateFresh(
        _ runtimeState: [String: Any],
        nowMillis: Double = Date().timeIntervalSince1970 * 1_000
    ) -> Bool {
        let updatedAt = runtimeState.doubleValue("updatedAt")
        guard
            updatedAt.isFinite,
            updatedAt > 0,
            updatedAt <= nowMillis + broadcastRuntimeStateFutureSkewMillis
        else {
            return false
        }
        return nowMillis - updatedAt <= broadcastRuntimeStateStaleMillis
    }

    private func snapshotLocked() -> [String: Any] {
        snapshotSequence += 1
        let hostElapsed = startedAt.map { Int(Date().timeIntervalSince($0)).coerceAtLeast(0) } ?? 0
        let elapsed = Swift.max(hostElapsed, health.elapsedSeconds)
        var nextHealth = health
        nextHealth.elapsedSeconds = elapsed
        let healthMap = nextHealth.asDictionary()
        var stateMap: [String: Any] = [
            "status": status.rawValue,
            "startedAt": startedAt.map { $0.timeIntervalSince1970 * 1000 } ?? 0,
            "health": healthMap
        ]
        if status == .failed {
            stateMap["error"] = health.message
        }
        var snapshot: [String: Any] = [
            "platform": "ios",
            "snapshotSequence": snapshotSequence,
            "state": stateMap,
            "health": healthMap
        ]
        if var nativeRuntime {
            nativeRuntime["soundboard"] = BroadcastSoundboardCommandChannel(group: liveCasterAppGroup, handoff: broadcastHandoffID)?.snapshot
            snapshot["nativeRuntime"] = nativeRuntime
        }
        return snapshot
    }

    private func emitSnapshot(_ snapshot: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.hasListeners else {
                return
            }
            self.sendEvent(withName: "LiveCasterSnapshot", body: snapshot)
        }
    }
}

private extension Int {
    func coerceAtLeast(_ minimum: Int) -> Int {
        Swift.max(self, minimum)
    }
}

private extension Dictionary where Key == String, Value == Any {
    func hasCompleteMicEffectsSettingsPayload() -> Bool {
        guard
            strictBoolValue("settingsReported") == true,
            strictBoolValue("enabled") != nil,
            strictBoolValue("compressorAdvancedEnabled") != nil,
            strictBoolValue("duckingEnabled") != nil,
            let presetId = self["presetId"] as? String,
            !presetId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            return false
        }

        let numericKeys = [
            "inputGainDb",
            "noiseGateDb",
            "compression",
            "duckingThresholdDb",
            "duckingAttenuationDb",
            "duckingAttackMs",
            "duckingHoldMs",
            "duckingReleaseMs",
            "compressorThresholdDb",
            "compressorRatio",
            "compressorKneeDb",
            "compressorAttackMs",
            "compressorReleaseMs",
            "compressorMakeupGainDb",
            "eqLowDb",
            "eqMidDb",
            "eqHighDb",
            "voicePitchSemitones",
            "reverbMix"
        ]
        return numericKeys.allSatisfy { key in
            strictFiniteDoubleValue(key) != nil
        }
    }

    func strictBoolValue(_ key: String) -> Bool? {
        guard
            let numberValue = self[key] as? NSNumber,
            CFGetTypeID(numberValue) == CFBooleanGetTypeID()
        else {
            return nil
        }
        return numberValue.boolValue
    }

    func strictFiniteDoubleValue(_ key: String) -> Double? {
        guard
            let numberValue = self[key] as? NSNumber,
            CFGetTypeID(numberValue) != CFBooleanGetTypeID(),
            numberValue.doubleValue.isFinite
        else {
            return nil
        }
        return numberValue.doubleValue
    }

    func dictionaryValue(_ key: String) -> [String: Any] {
        if let dictionary = self[key] as? [String: Any] {
            return dictionary
        }
        if let dictionary = self[key] as? NSDictionary {
            var output: [String: Any] = [:]
            dictionary.forEach { key, value in
                guard let stringKey = key as? String else {
                    return
                }
                output[stringKey] = value
            }
            return output
        }
        return [:]
    }

    func stringValue(_ key: String, fallback: String = "") -> String {
        if let stringValue = self[key] as? String {
            return stringValue
        }
        if let numberValue = self[key] as? NSNumber {
            return numberValue.stringValue
        }
        return fallback
    }

    func intValue(_ key: String, fallback: Int = 0) -> Int {
        if let numberValue = self[key] as? NSNumber {
            return numberValue.intValue
        }
        if let stringValue = self[key] as? String, let intValue = Int(stringValue) {
            return intValue
        }
        return fallback
    }

    func boolValue(_ key: String, fallback: Bool = false) -> Bool {
        if let boolValue = self[key] as? Bool {
            return boolValue
        }
        if let numberValue = self[key] as? NSNumber {
            return numberValue.boolValue
        }
        if let stringValue = self[key] as? String {
            return stringValue == "true" || stringValue == "1"
        }
        return fallback
    }

    func optionalBoolValue(_ key: String) -> Bool? {
        guard self[key] != nil else {
            return nil
        }
        if let boolValue = self[key] as? Bool {
            return boolValue
        }
        if let numberValue = self[key] as? NSNumber {
            return numberValue.boolValue
        }
        if let stringValue = self[key] as? String {
            switch stringValue.lowercased() {
            case "true", "1":
                return true
            case "false", "0":
                return false
            default:
                return nil
            }
        }
        return nil
    }

    func stringArrayValue(_ key: String) -> [String] {
        if let stringArray = self[key] as? [String] {
            return stringArray
        }
        if let array = self[key] as? [Any] {
            return array.compactMap { item in
                if let stringValue = item as? String {
                    return stringValue
                }
                if let numberValue = item as? NSNumber {
                    return numberValue.stringValue
                }
                return nil
            }
        }
        return []
    }

    func doubleValue(_ key: String, fallback: Double = 0) -> Double {
        if let numberValue = self[key] as? NSNumber {
            return numberValue.doubleValue
        }
        if let stringValue = self[key] as? String, let doubleValue = Double(stringValue) {
            return doubleValue
        }
        return fallback
    }
}

private extension String {
    func trimmingLeadingSlashes() -> String {
        var output = self
        while output.hasPrefix("/") {
            output.removeFirst()
        }
        return output
    }

    func trimmingTrailingSlashes() -> String {
        var output = self
        while output.hasSuffix("/") {
            output.removeLast()
        }
        return output
    }
}

enum LiveCasterOnboardingStateStore {
    static let key = "mobileLiveCaster.onboardingStateV1"
    static let maxLength = 256
    private static let pattern = #"^\{"version":1,"status":"(?:pending|skipped)","lastStepIndex":[0-3]\}$|^\{"version":1,"status":"completed","lastStepIndex":[0-3](?:,"completedAt":"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")?\}$"#

    static func isCanonical(_ json: String) -> Bool {
        guard !json.isEmpty, json.utf16.count <= maxLength else { return false }
        return json.range(of: pattern, options: .regularExpression) == json.startIndex..<json.endIndex
    }

    static func save(_ json: String, defaults: UserDefaults) -> Bool {
        if json.isEmpty {
            defaults.removeObject(forKey: key)
            return defaults.object(forKey: key) == nil
        }
        guard isCanonical(json) else { return false }
        defaults.set(json, forKey: key)
        return defaults.string(forKey: key) == json
    }
}
