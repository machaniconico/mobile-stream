import AudioToolbox
import AVFoundation
import CoreGraphics
import CoreImage
import CoreMedia
import CoreVideo
import Darwin
import Foundation
import Network
import Metal
import os
import ReplayKit
import UIKit
import VideoToolbox

private let broadcastAppGroup = "group.com.mobilelivecaster.app"
private let broadcastConfigurationKey = "MobileLiveCaster.broadcastConfiguration.v1"
private let broadcastRuntimeStateKey = "MobileLiveCaster.broadcastRuntimeState.v1"

private enum SafeRoundedRect {
    static func clampedRadius(_ radius: CGFloat, in rect: CGRect) -> CGFloat {
        max(0, min(rect.width / 2, rect.height / 2, radius))
    }

    static func path(_ rect: CGRect, radius: CGFloat, verticalRadius: CGFloat? = nil) -> CGPath? {
        // CGRect.width and height standardize negative sizes, so check the original size.
        guard rect.size.width > 0, rect.size.height > 0,
              rect.width.isFinite, rect.height.isFinite else { return nil }
        let width = clampedRadius(radius, in: rect)
        let height = verticalRadius.map { clampedRadius($0, in: rect) } ?? width
        return CGPath(roundedRect: rect, cornerWidth: width, cornerHeight: height, transform: nil)
    }
}

struct BroadcastDeviceResourceSnapshot {
    let thermalState: String
    let thermalStatusCode: Int
    let memoryPressureState: String
    let availableMemoryBytes: UInt64
    let memoryThresholdBytes: UInt64
    let batteryLevelPercent: Int
    let charging: Bool
    let lowPowerMode: Bool
    let powerSource: String
    let network: BroadcastNetworkPathSnapshot
    let sampledAt: Double

    func asDictionary() -> [String: Any] {
        [
            "thermalState": thermalState,
            "thermalStatusCode": thermalStatusCode,
            "memoryPressureState": memoryPressureState,
            "availableMemoryBytes": availableMemoryBytes,
            "memoryThresholdBytes": memoryThresholdBytes,
            "batteryLevelPercent": batteryLevelPercent,
            "charging": charging,
            "lowPowerMode": lowPowerMode,
            "powerSource": powerSource,
            "network": network.asDictionary(),
            "sampledAt": sampledAt
        ]
    }
}

private final class BroadcastNetworkPathMonitor {
    private let lock = NSLock()
    private let queue = DispatchQueue(label: "MobileLiveCaster.broadcast.network-path")
    private var generation = 0
    private var monitor: NWPathMonitor?
    private var tracker = BroadcastNetworkPathTracker()
    private var updateHandler: ((BroadcastNetworkPathSnapshot) -> Void)?

    func setUpdateHandler(_ handler: ((BroadcastNetworkPathSnapshot) -> Void)?) {
        lock.performLocked {
            updateHandler = handler
        }
    }

    func start() {
        let nextMonitor = NWPathMonitor()
        let state = lock.performLocked { () -> (previous: NWPathMonitor?, generation: Int) in
            generation += 1
            let previous = monitor
            monitor = nextMonitor
            tracker.reset()
            return (previous, generation)
        }
        state.previous?.cancel()
        nextMonitor.pathUpdateHandler = { [weak self] path in
            self?.record(path, generation: state.generation)
        }
        nextMonitor.start(queue: queue)
    }

    func stop() {
        let previous = lock.performLocked { () -> NWPathMonitor? in
            generation += 1
            let previous = monitor
            monitor = nil
            tracker.reset()
            return previous
        }
        previous?.cancel()
    }

    func snapshot() -> BroadcastNetworkPathSnapshot {
        lock.performLocked {
            let sampledAt = Date().timeIntervalSince1970 * 1_000
            return tracker.snapshot(sampledAt: sampledAt) ?? .unknown(sampledAt: sampledAt)
        }
    }

    private func record(_ path: NWPath, generation: Int) {
        let status: BroadcastNetworkPathStatus
        switch path.status {
        case .satisfied:
            status = .available
        case .requiresConnection:
            status = .limited
        case .unsatisfied:
            status = .unavailable
        @unknown default:
            status = .unknown
        }
        let expensive = path.isExpensive
        let observation = BroadcastNetworkPathObservation(
            status: status,
            transport: Self.transport(for: path),
            expensive: expensive,
            constrained: path.isConstrained,
            metered: expensive,
            downstreamKbps: -1,
            upstreamKbps: -1,
            sampledAt: Date().timeIntervalSince1970 * 1_000
        )
        let update = lock.performLocked { () -> (BroadcastNetworkPathSnapshot, ((BroadcastNetworkPathSnapshot) -> Void)?)? in
            guard generation == self.generation, monitor != nil else {
                return nil
            }
            let snapshot = tracker.record(observation)
            return (snapshot, updateHandler)
        }
        if let update {
            update.1?(update.0)
        }
    }

    private static func transport(for path: NWPath) -> BroadcastNetworkPathTransport {
        if path.usesInterfaceType(.wifi) {
            return .wifi
        }
        if path.usesInterfaceType(.cellular) {
            return .cellular
        }
        if path.usesInterfaceType(.wiredEthernet) {
            return .ethernet
        }
        if path.usesInterfaceType(.other) || path.usesInterfaceType(.loopback) {
            return .other
        }
        return .unknown
    }
}

final class BroadcastDeviceResourceMonitor {
    static let shared = BroadcastDeviceResourceMonitor()

    private enum MemoryPressureState: String {
        case unknown
        case normal
        case warning
        case critical

        private var severity: Int {
            switch self {
            case .unknown:
                return -1
            case .normal:
                return 0
            case .warning:
                return 1
            case .critical:
                return 2
            }
        }

        static func worse(_ first: MemoryPressureState, _ second: MemoryPressureState) -> MemoryPressureState {
            first.severity >= second.severity ? first : second
        }
    }

    private struct BatterySnapshot {
        let levelPercent: Int
        let charging: Bool
        let powerSource: String
    }

    private static let memoryCriticalThresholdBytes: UInt64 = 64 * 1_024 * 1_024
    private static let memoryWarningThresholdBytes: UInt64 = 128 * 1_024 * 1_024
    private let batteryLock = NSLock()
    private var batterySnapshot = BatterySnapshot(levelPercent: -1, charging: false, powerSource: "unknown")
    private var batteryObserverTokens: [NSObjectProtocol] = []
    private let memoryPressureLock = NSLock()
    private let memoryPressureQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.memory-pressure")
    private let memoryPressureQueueKey = DispatchSpecificKey<Void>()
    private var memoryPressureEventState = MemoryPressureState.unknown
    private var availableMemoryState = MemoryPressureState.unknown
    private var memoryPressureSource: DispatchSourceMemoryPressure?
    private var live2dMemoryPressureHandler: ((BroadcastLive2DMemoryPressureLevel) -> Void)?
    private var layeredRigMemoryPressureHandler: ((BroadcastLayeredRigMemoryPressureLevel) -> Void)?
    private let networkPathMonitor = BroadcastNetworkPathMonitor()
    private var started = false

    private init() {
        memoryPressureQueue.setSpecific(key: memoryPressureQueueKey, value: ())
    }

    func start(
        networkPathUpdateHandler: ((BroadcastNetworkPathSnapshot) -> Void)? = nil
    ) {
        networkPathMonitor.setUpdateHandler(networkPathUpdateHandler)
        DispatchQueue.main.async { [weak self] in
            self?.startOnMainQueue()
        }
    }

    func stop() {
        networkPathMonitor.setUpdateHandler(nil)
        DispatchQueue.main.async { [weak self] in
            self?.stopOnMainQueue()
        }
    }

    func snapshot() -> BroadcastDeviceResourceSnapshot {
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
        let battery = batteryLock.performLocked { batterySnapshot }
        let memory = memoryPressureSnapshot()
        let network = networkPathMonitor.snapshot()
        let sampledAt = Date().timeIntervalSince1970 * 1_000

        return BroadcastDeviceResourceSnapshot(
            thermalState: normalizedThermalState,
            thermalStatusCode: thermalState.rawValue,
            memoryPressureState: memory.state.rawValue,
            availableMemoryBytes: memory.availableBytes,
            memoryThresholdBytes: Self.memoryWarningThresholdBytes,
            batteryLevelPercent: battery.levelPercent,
            charging: battery.charging,
            lowPowerMode: processInfo.isLowPowerModeEnabled,
            powerSource: battery.powerSource,
            network: network,
            sampledAt: sampledAt
        )
    }

    private func startOnMainQueue() {
        guard !started else {
            return
        }
        started = true
        networkPathMonitor.start()
        startMemoryPressureMonitoring()
        UIDevice.current.isBatteryMonitoringEnabled = true
        refreshBatteryOnMainQueue()
        let center = NotificationCenter.default
        batteryObserverTokens = [
            center.addObserver(
                forName: UIDevice.batteryLevelDidChangeNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.refreshBatteryOnMainQueue()
            },
            center.addObserver(
                forName: UIDevice.batteryStateDidChangeNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.refreshBatteryOnMainQueue()
            }
        ]
    }

    private func stopOnMainQueue() {
        guard started else {
            return
        }
        networkPathMonitor.stop()
        stopMemoryPressureMonitoring()
        batteryObserverTokens.forEach { NotificationCenter.default.removeObserver($0) }
        batteryObserverTokens.removeAll()
        UIDevice.current.isBatteryMonitoringEnabled = false
        started = false
    }

    private func refreshBatteryOnMainQueue() {
        let device = UIDevice.current
        let state = device.batteryState
        let level = device.batteryLevel
        let levelPercent = state == .unknown || !level.isFinite || level < 0
            ? -1
            : Swift.min(100, Swift.max(0, Int((level * 100).rounded())))
        let next = BatterySnapshot(
            levelPercent: levelPercent,
            charging: state == .charging || state == .full,
            powerSource: state == .unplugged ? "battery" : "unknown"
        )
        batteryLock.performLocked {
            batterySnapshot = next
        }
    }

    private func startMemoryPressureMonitoring() {
        BroadcastStillImageCache.shared.setStorageEnabled(true)
        let source = DispatchSource.makeMemoryPressureSource(
            eventMask: [.normal, .warning, .critical],
            queue: memoryPressureQueue
        )
        source.setEventHandler { [weak self] in
            self?.recordMemoryPressureEvent()
        }
        memoryPressureLock.performLocked {
            memoryPressureEventState = .unknown
            availableMemoryState = .unknown
            memoryPressureSource = source
        }
        source.activate()
    }

    private func stopMemoryPressureMonitoring() {
        let source = memoryPressureLock.performLocked {
            let source = memoryPressureSource
            memoryPressureSource = nil
            memoryPressureEventState = .unknown
            availableMemoryState = .unknown
            return source
        }
        source?.cancel()
    }

    func setLive2DMemoryPressureHandler(_ handler: ((BroadcastLive2DMemoryPressureLevel) -> Void)?) {
        performOnMemoryPressureQueue {
            let level = memoryPressureLock.performLocked {
                live2dMemoryPressureHandler = handler
                return Self.live2dMemoryPressureLevel(for: memoryPressureEventState)
            }
            handler?(level)
        }
    }

    func setLayeredRigMemoryPressureHandler(_ handler: ((BroadcastLayeredRigMemoryPressureLevel) -> Void)?) {
        performOnMemoryPressureQueue {
            let level = memoryPressureLock.performLocked {
                layeredRigMemoryPressureHandler = handler
                return Self.layeredRigMemoryPressureLevel(for: memoryPressureEventState)
            }
            handler?(level)
        }
    }

    private static func layeredRigMemoryPressureLevel(for state: MemoryPressureState) -> BroadcastLayeredRigMemoryPressureLevel {
        switch state {
        case .critical:
            return .critical
        case .warning:
            return .warning
        case .normal, .unknown:
            return .normal
        }
    }

    private func performOnMemoryPressureQueue(_ action: () -> Void) {
        // Keep registration replay ordered with new events and allow callbacks to reenter the monitor.
        if DispatchQueue.getSpecific(key: memoryPressureQueueKey) != nil {
            action()
        } else {
            memoryPressureQueue.sync(execute: action)
        }
    }

    private static func live2dMemoryPressureLevel(for state: MemoryPressureState) -> BroadcastLive2DMemoryPressureLevel {
        switch state {
        case .critical:
            return .critical
        case .warning:
            return .warning
        case .normal, .unknown:
            return .normal
        }
    }

    // `injectedEvent` stands in for the dispatch source's data (used by the Swift behavioral tests); nil reads the source.
    func recordMemoryPressureEvent(_ injectedEvent: DispatchSource.MemoryPressureEvent? = nil) {
        performOnMemoryPressureQueue {
            let (state, eventState, live2dHandler, layeredRigHandler) = memoryPressureLock.performLocked {
                () -> (
                    MemoryPressureState,
                    MemoryPressureState,
                    ((BroadcastLive2DMemoryPressureLevel) -> Void)?,
                    ((BroadcastLayeredRigMemoryPressureLevel) -> Void)?
                ) in
                if let event = injectedEvent ?? memoryPressureSource?.data {
                    if event.contains(.critical) {
                        memoryPressureEventState = .critical
                    } else if event.contains(.warning) {
                        memoryPressureEventState = .warning
                    } else if event.contains(.normal) {
                        memoryPressureEventState = .normal
                    }
                }
                return (
                    MemoryPressureState.worse(memoryPressureEventState, availableMemoryState),
                    memoryPressureEventState,
                    live2dMemoryPressureHandler,
                    layeredRigMemoryPressureHandler
                )
            }
            BroadcastStillImageCache.shared.setStorageEnabled(Self.allowsStillImageCaching(for: state))
            // Live2D follows the OS pressure event only; its own floor check uses os_proc_available_memory.
            live2dHandler?(Self.live2dMemoryPressureLevel(for: eventState))
            // The layered rig follows the same OS event mapping; its floors come from its own available-memory probe.
            layeredRigHandler?(Self.layeredRigMemoryPressureLevel(for: eventState))
        }
    }

    private func memoryPressureSnapshot() -> (state: MemoryPressureState, availableBytes: UInt64) {
        let availableMemoryBytes = UInt64(os_proc_available_memory())
        let availableMemoryState: MemoryPressureState
        if availableMemoryBytes == 0 {
            availableMemoryState = .unknown
        } else if availableMemoryBytes <= Self.memoryCriticalThresholdBytes {
            availableMemoryState = .critical
        } else if availableMemoryBytes <= Self.memoryWarningThresholdBytes {
            availableMemoryState = .warning
        } else {
            availableMemoryState = .normal
        }
        let state = memoryPressureLock.performLocked { () -> MemoryPressureState in
            self.availableMemoryState = availableMemoryState
            return MemoryPressureState.worse(memoryPressureEventState, availableMemoryState)
        }
        BroadcastStillImageCache.shared.setStorageEnabled(Self.allowsStillImageCaching(for: state))
        return (state, availableMemoryBytes)
    }

    private static func allowsStillImageCaching(for state: MemoryPressureState) -> Bool {
        state == .unknown || state == .normal
    }
}

final class SampleHandler: RPBroadcastSampleHandler {
    private let pipelineQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.pipeline")
    private lazy var pipeline = BroadcastUploadPipeline(mediaContinuityQueue: pipelineQueue) { [weak self] command in
        self?.handleControlCommand(command)
    } fatalErrorHandler: { [weak self] message in
        self?.handlePipelineFatalError(message)
    } publisherShutdownHandler: { [ownerID = self.extensionLeaseOwnerID] handoffID, stopRequestID in
        Self.handleLatePublisherShutdown(
            ownerID: ownerID,
            handoffID: handoffID,
            stopRequestID: stopRequestID
        )
    }
    private lazy var sampleIngress = BroadcastSampleIngressCoordinator<CMSampleBuffer>(
        pipelineQueue: pipelineQueue,
        copyPayload: { sampleBuffer in
            var copiedSampleBuffer: CMSampleBuffer?
            let status = CMSampleBufferCreateCopy(
                allocator: kCFAllocatorDefault,
                sampleBuffer: sampleBuffer,
                sampleBufferOut: &copiedSampleBuffer
            )
            guard status == noErr else {
                return nil
            }
            return copiedSampleBuffer
        },
        telemetryHandler: { [weak self] snapshot in
            guard let self, !self.localRoute else { return }
            self.pipeline.recordSampleIngress(snapshot)
        },
        sampleHandler: { [weak self] delivery in
            guard let self else {
                return
            }
            if self.localRoute {
                let type: RPSampleBufferType
                switch delivery.kind {
                case .video: type = .video
                case .appAudio: type = .audioApp
                case .microphoneAudio: type = .audioMic
                }
                self.localCapture?.consume(delivery.payload, type: type)
                return
            }
            switch delivery.kind {
            case .video:
                self.pipeline.consumeVideo(delivery.payload)
            case .appAudio:
                self.pipeline.consumeAppAudio(delivery.payload)
            case .microphoneAudio:
                self.pipeline.consumeMicrophone(delivery.payload)
            }
        }
    )
    private let logger = Logger(subsystem: "MobileLiveCaster", category: "BroadcastUploadLifecycle")
    private let extensionLeaseOwnerID = UUID().uuidString.lowercased()
    private var activeHandoffID: String?
    private var extensionLease: LiveCasterBroadcastExtensionLease?
    private var terminatingStopRequestID: String?
    private var fatalBroadcastErrorReported = false

    private var localCapture: BroadcastTestRecordingSessionDriver?
    private var localRoute = false

    private func startLocalCapture(_ handoff: [String: Any]) {
        pipelineQueue.sync {
            localCapture = BroadcastTestRecordingSessionDriver(handoff: handoff, queue: pipelineQueue) { [weak self] in
                self?.finishLocalCapture()
            }
            if localCapture != nil { _ = sampleIngress.start() }
        }
    }

    private func releaseLocalLease() {
        extensionLease?.release()
        extensionLease = nil
    }

    private func finishLocalCapture() {
        releaseLocalLease()
        finishBroadcastWithError(NSError(domain: "LocalPreview", code: 1,
            userInfo: [NSLocalizedDescriptionKey: "テスト録画を終了しました。"]))
    }

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        fatalBroadcastErrorReported = false
        do {
            extensionLease = try LiveCasterBroadcastControlStore.acquireExtensionLease()
        } catch {
            finishBroadcastWithError(BroadcastUploadError.asNSError(error))
            return
        }
        let handoff: [String: Any]
        if LiveCasterTestRecordingChannel.hasRequest {
            handoff = LiveCasterTestRecordingChannel.read(.request) ?? ["mode": "invalid"]
        } else {
            handoff = UserDefaults(suiteName: broadcastAppGroup)?.dictionary(forKey: broadcastConfigurationKey)
                ?? setupInfo ?? [:]
        }
        let route = BroadcastHandoffDispatcher.dispatch(handoff, live: {
            self.localRoute = false
        }, testRecording: {
            self.localRoute = true
            self.startLocalCapture(handoff)
        })
        guard route == .live else {
            localRoute = true
            if localCapture == nil { finishLocalCapture() }
            return
        }
        BroadcastDeviceResourceMonitor.shared.start { [weak self] snapshot in
            self?.pipelineQueue.async { [weak self] in
                self?.pipeline.updateNetworkPath(snapshot)
            }
        }
        let requestedHandoffID = BroadcastSharedStore.currentHandoffID()
        if let requestedHandoffID {
            BroadcastSharedStore.saveExtensionObservation(handoffID: requestedHandoffID)
        }
        var startError: NSError?
        pipelineQueue.sync {
            if
                let requestedHandoffID,
                let command = LiveCasterBroadcastControlStore.peek(expectedHandoffID: requestedHandoffID)
            {
                startError = stopBeforeStart(command)
                return
            }
            do {
                let sharedSetupInfo = try requestedHandoffID.flatMap { handoffID in
                    try BroadcastSharedStore.loadConfigurationSetupInfo(expectedHandoffID: handoffID)
                }
                let effectiveSetupInfo = sharedSetupInfo.map { shared in
                    (setupInfo ?? [:]).merging(shared) { _, sharedValue in sharedValue }
                } ?? setupInfo ?? [:]
                let handoffID = effectiveSetupInfo["handoffId"] as? String ?? requestedHandoffID
                let startPipeline = {
                    switch self.pipeline.start(setupInfo: effectiveSetupInfo) {
                    case .success:
                        let ingressSnapshot = self.sampleIngress.start()
                        self.pipeline.recordSampleIngress(ingressSnapshot)
                        self.activeHandoffID = handoffID
                    case .failure(let error):
                        _ = self.sampleIngress.stopAndDiscard()
                        BroadcastDeviceResourceMonitor.shared.stop()
                        self.clearCredential(handoffID: handoffID)
                        startError = BroadcastUploadError.asNSError(error)
                    }
                }
                if let handoffID {
                    try LiveCasterBroadcastControlStore.withExclusiveLifecycleCommand(
                        expectedHandoffID: handoffID
                    ) { command in
                        if let command {
                            startError = self.stopBeforeStart(command)
                        } else {
                            startPipeline()
                        }
                    }
                } else {
                    startPipeline()
                }
            } catch {
                BroadcastDeviceResourceMonitor.shared.stop()
                clearCredential(handoffID: requestedHandoffID)
                startError = BroadcastUploadError.asNSError(error)
            }
        }
        if let startError {
            extensionLease?.release()
            extensionLease = nil
            finishBroadcastWithError(startError)
        }
    }

    override func broadcastPaused() {
        if localRoute { return }
        let ingressSnapshot = sampleIngress.pauseAndDiscard()
        pipelineQueue.sync {
            pipeline.recordSampleIngress(ingressSnapshot, resetAudioOnDrop: false)
            pipeline.pause()
        }
    }

    override func broadcastResumed() {
        if localRoute { return }
        pipelineQueue.sync {
            pipeline.recordSampleIngress(sampleIngress.resume())
            pipeline.resume()
        }
    }

    override func broadcastFinished() {
        let ingressSnapshot = sampleIngress.stopAndDiscard()
        if localRoute {
            pipelineQueue.sync {
                localCapture?.broadcastFinished()
                localCapture = nil
                releaseLocalLease()
            }
            return
        }
        pipelineQueue.sync {
            pipeline.recordSampleIngress(ingressSnapshot, resetAudioOnDrop: false)
            let handoffID = activeHandoffID
            let publisherShutdownConfirmed = stopPipelineForLatestCommand(
                handoffID: handoffID,
                markExtensionFinished: true
            )
            BroadcastDeviceResourceMonitor.shared.stop()
            BroadcastStillImageCache.shared.removeAll()
            activeHandoffID = nil
            clearCredential(handoffID: handoffID)
            terminatingStopRequestID = nil
            releaseExtensionLeaseIfSafe(publisherShutdownConfirmed: publisherShutdownConfirmed)
        }
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        switch sampleBufferType {
        case .video:
            sampleIngress.enqueue(sampleBuffer, kind: .video)
        case .audioApp:
            sampleIngress.enqueue(sampleBuffer, kind: .appAudio)
        case .audioMic:
            sampleIngress.enqueue(sampleBuffer, kind: .microphoneAudio)
        @unknown default:
            if localRoute { return }
            pipelineQueue.async { [weak self] in
                self?.pipeline.dropUnknownSample()
            }
        }
    }

    private func clearCredential(handoffID: String?) {
        guard let handoffID else {
            return
        }
        do {
            try BroadcastSharedStore.clearCredential(handoffID: handoffID)
        } catch {
            logger.error("Broadcast handoff cleanup failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func stopBeforeStart(_ command: LiveCasterBroadcastControlCommand) -> NSError {
        terminatingStopRequestID = command.requestID
        BroadcastSharedStore.saveStoppedBeforeStart(
            handoffID: command.handoffID,
            stopRequestID: command.requestID
        )
        BroadcastDeviceResourceMonitor.shared.stop()
        clearCredential(handoffID: command.handoffID)
        return stopBroadcastError()
    }

    private func stopPipelineForLatestCommand(
        handoffID: String?,
        markExtensionFinished: Bool = false
    ) -> Bool {
        guard let handoffID else {
            return pipeline.stop(stopRequestID: terminatingStopRequestID)
        }
        do {
            return try LiveCasterBroadcastControlStore.withExclusiveLifecycleCommand(
                expectedHandoffID: handoffID
            ) { command in
                if let command {
                    terminatingStopRequestID = command.requestID
                }
                let publisherStopped = pipeline.stop(stopRequestID: terminatingStopRequestID)
                if markExtensionFinished {
                    BroadcastSharedStore.saveExtensionFinished(
                        handoffID: handoffID,
                        stopRequestID: terminatingStopRequestID,
                        publisherShutdownConfirmed: publisherStopped
                    )
                }
                return publisherStopped
            }
        } catch {
            let publisherStopped = pipeline.stop(stopRequestID: terminatingStopRequestID)
            if markExtensionFinished {
                BroadcastSharedStore.saveExtensionFinished(
                    handoffID: handoffID,
                    stopRequestID: terminatingStopRequestID,
                    publisherShutdownConfirmed: publisherStopped
                )
            }
            logger.error("Broadcast lifecycle lock failed during stop: \(error.localizedDescription, privacy: .public)")
            return publisherStopped
        }
    }

    private func releaseExtensionLeaseIfSafe(publisherShutdownConfirmed: Bool) {
        guard LiveCasterBroadcastStopEvidencePolicy.shouldReleaseExtensionLease(
            publisherShutdownConfirmed: publisherShutdownConfirmed
        ) else {
            if let extensionLease {
                LiveCasterBroadcastControlStore.retainExtensionLeaseUntilProcessExit(
                    extensionLease,
                    ownerID: extensionLeaseOwnerID
                )
                self.extensionLease = nil
            }
            logger.error("Retaining broadcast extension lease because RTMP publisher shutdown is unconfirmed")
            return
        }
        extensionLease?.release()
        extensionLease = nil
        LiveCasterBroadcastControlStore.releaseRetainedExtensionLease(ownerID: extensionLeaseOwnerID)
    }

    private static func handleLatePublisherShutdown(
        ownerID: String,
        handoffID: String?,
        stopRequestID: String?
    ) {
        if let handoffID {
            BroadcastSharedStore.saveExtensionFinished(
                handoffID: handoffID,
                stopRequestID: stopRequestID,
                publisherShutdownConfirmed: true
            )
        }
        LiveCasterBroadcastControlStore.releaseRetainedExtensionLease(ownerID: ownerID)
        Logger(subsystem: "MobileLiveCaster", category: "BroadcastUploadLifecycle")
            .info("Reconciled delayed RTMP publisher shutdown")
    }

    private func stopBroadcastError() -> NSError {
        NSError(
            domain: "com.mobilelivecaster.broadcast-control",
            code: 1,
            userInfo: [NSLocalizedDescriptionKey: "Broadcast stopped from MobileLiveCaster"]
        )
    }

    private func handleControlCommand(_ command: LiveCasterBroadcastControlCommand) {
        guard command.action == .stop else {
            return
        }
        pipelineQueue.async { [weak self] in
            guard let self, self.activeHandoffID == command.handoffID else {
                return
            }
            guard self.terminatingStopRequestID != command.requestID else {
                return
            }
            self.terminatingStopRequestID = command.requestID
            let ingressSnapshot = self.sampleIngress.stopAndDiscard()
            self.pipeline.recordSampleIngress(ingressSnapshot, resetAudioOnDrop: false)
            self.pipeline.stop(stopRequestID: command.requestID)
            BroadcastDeviceResourceMonitor.shared.stop()
            let handoffID = self.activeHandoffID
            self.clearCredential(handoffID: handoffID)
            let error = self.stopBroadcastError()
            DispatchQueue.main.async { [weak self] in
                self?.finishBroadcastWithError(error)
            }
        }
    }

    private func handlePipelineFatalError(_ message: String) {
        guard !fatalBroadcastErrorReported else {
            return
        }
        fatalBroadcastErrorReported = true
        _ = sampleIngress.stopAndDiscard()
        BroadcastDeviceResourceMonitor.shared.stop()
        BroadcastStillImageCache.shared.removeAll()
        clearCredential(handoffID: activeHandoffID)
        releaseExtensionLeaseIfSafe(publisherShutdownConfirmed: pipeline.isPublisherShutdownConfirmed)
        let error = NSError(
            domain: "MobileLiveCaster.BroadcastUpload",
            code: 2001,
            userInfo: [NSLocalizedDescriptionKey: message]
        )
        DispatchQueue.main.async { [weak self] in
            self?.finishBroadcastWithError(error)
        }
    }
}

enum BroadcastUploadState: Equatable {
    case idle
    case starting
    case running
    case paused
    case stopped
    case failed(String)

    var acceptsSamples: Bool {
        self == .running
    }

    var failureMessage: String? {
        if case .failed(let message) = self {
            return message
        }
        return nil
    }

    var sharedStatus: String {
        switch self {
        case .idle:
            return "idle"
        case .starting:
            return "preparing"
        case .running:
            return "live"
        case .paused:
            return "paused"
        case .stopped:
            return "idle"
        case .failed:
            return "failed"
        }
    }
}

enum BroadcastUploadError: LocalizedError, Equatable {
    case missingDestination
    case invalidDestination
    case invalidFrameRate
    case invalidEncoderSettings
    case invalidQualityUpdateRequestID

    var errorDescription: String? {
        switch self {
        case .missingDestination:
            return "Broadcast destination is missing. Open MobileLiveCaster and configure an RTMP or RTMPS destination."
        case .invalidDestination:
            return "Broadcast destination must be a valid RTMP or RTMPS URL."
        case .invalidEncoderSettings:
            return "Broadcast encoder settings are invalid."
        case .invalidFrameRate:
            return "Broadcast frame rate must be 24, 25, 30, 50, or 60 fps."
        case .invalidQualityUpdateRequestID:
            return "Broadcast quality update request ID is invalid."
        }
    }

    var code: Int {
        switch self {
        case .missingDestination:
            return 1001
        case .invalidDestination:
            return 1002
        case .invalidEncoderSettings:
            return 1005
        case .invalidFrameRate:
            return 1003
        case .invalidQualityUpdateRequestID:
            return 1004
        }
    }

    static func asNSError(_ error: Error) -> NSError {
        let uploadError = error as? BroadcastUploadError
        return NSError(
            domain: "MobileLiveCaster.BroadcastUpload",
            code: uploadError?.code ?? -1,
            userInfo: [NSLocalizedDescriptionKey: error.localizedDescription]
        )
    }
}

enum BroadcastVideoEncoderError: LocalizedError, Equatable {
    case pixelBufferMissing
    case sessionCreateFailed(OSStatus)
    case sessionPrepareFailed(OSStatus)
    case hardwareEncoderUnavailable(OSStatus)
    case propertySetFailed(String, OSStatus)
    case encodeFailed(OSStatus)

    var errorDescription: String? {
        switch self {
        case .pixelBufferMissing:
            return "ReplayKit video sample did not contain a pixel buffer"
        case .sessionCreateFailed(let status):
            return "VideoToolbox encoder could not be created: \(status)"
        case .sessionPrepareFailed(let status):
            return "VideoToolbox encoder could not prepare to encode frames: \(status)"
        case .hardwareEncoderUnavailable(let status):
            return "VideoToolbox hardware H.264 encoder is unavailable: \(status)"
        case .propertySetFailed(let property, let status):
            return "VideoToolbox property \(property) could not be set: \(status)"
        case .encodeFailed(let status):
            return "VideoToolbox frame encode failed: \(status)"
        }
    }

    var statusCode: OSStatus? {
        switch self {
        case .pixelBufferMissing:
            return nil
        case .sessionCreateFailed(let status),
             .sessionPrepareFailed(let status),
             .hardwareEncoderUnavailable(let status),
             .propertySetFailed(_, let status),
             .encodeFailed(let status):
            return status
        }
    }

    var requiresImmediateFailClosed: Bool {
        switch self {
        case .sessionCreateFailed, .sessionPrepareFailed, .hardwareEncoderUnavailable, .propertySetFailed:
            return true
        case .encodeFailed(let status):
            return status == kVTInvalidSessionErr ||
                status == kVTVideoEncoderMalfunctionErr ||
                status == kVTVideoEncoderAuthorizationErr
        case .pixelBufferMissing:
            return false
        }
    }
}

enum BroadcastAudioEncoderError: LocalizedError, Equatable {
    case dataBufferMissing
    case formatDescriptionMissing
    case invalidPresentationTime
    case unsupportedInputFormat(AudioFormatID)
    case unsupportedSampleRate(Double)
    case outputFormatMismatch
    case converterCreateFailed(OSStatus)
    case propertySetFailed(String, OSStatus)
    case encodeFailed(OSStatus)

    var errorDescription: String? {
        switch self {
        case .dataBufferMissing:
            return "ReplayKit audio sample did not contain a data buffer"
        case .formatDescriptionMissing:
            return "ReplayKit audio sample did not contain an audio format description"
        case .invalidPresentationTime:
            return "ReplayKit audio sample did not contain a finite numeric presentation timestamp"
        case .unsupportedInputFormat(let formatID):
            return "ReplayKit audio input format is not supported: \(formatID)"
        case .outputFormatMismatch:
            return "AAC output format differs from the configured sample rate or channel count."
        case .unsupportedSampleRate(let sampleRate):
            return "AAC audio sample rate is not supported: \(sampleRate)"
        case .converterCreateFailed(let status):
            return "AudioToolbox AAC converter could not be created: \(status)"
        case .propertySetFailed(let property, let status):
            return "AudioToolbox property \(property) could not be set: \(status)"
        case .encodeFailed(let status):
            return "AudioToolbox AAC encode failed: \(status)"
        }
    }

    var statusCode: OSStatus? {
        switch self {
        case .dataBufferMissing, .formatDescriptionMissing, .invalidPresentationTime,
             .unsupportedInputFormat, .unsupportedSampleRate, .outputFormatMismatch:
            return nil
        case .converterCreateFailed(let status), .propertySetFailed(_, let status), .encodeFailed(let status):
            return status
        }
    }

    var isRecoverable: Bool {
        switch self {
        case .converterCreateFailed, .propertySetFailed, .encodeFailed:
            return true
        case .dataBufferMissing, .formatDescriptionMissing, .invalidPresentationTime,
             .unsupportedInputFormat, .unsupportedSampleRate, .outputFormatMismatch:
            return false
        }
    }

    var recoveryReason: String {
        switch self {
        case .converterCreateFailed(let status): return "converter-create-\(status)"
        case .propertySetFailed(let property, let status): return "property-\(property)-\(status)"
        case .encodeFailed(let status): return "encode-\(status)"
        case .dataBufferMissing: return "data-buffer-missing"
        case .formatDescriptionMissing: return "format-description-missing"
        case .invalidPresentationTime: return "invalid-presentation-time"
        case .unsupportedInputFormat(let formatID): return "unsupported-input-format-\(formatID)"
        case .outputFormatMismatch: return "output-format-mismatch"
        case .unsupportedSampleRate(let sampleRate): return "unsupported-sample-rate-\(Int(sampleRate.rounded()))"
        }
    }

    var requiresImmediateFailClosed: Bool {
        switch self {
        case .unsupportedInputFormat, .unsupportedSampleRate, .outputFormatMismatch, .propertySetFailed:
            return true
        case .dataBufferMissing, .formatDescriptionMissing, .invalidPresentationTime,
             .converterCreateFailed, .encodeFailed:
            return false
        }
    }
}

struct BroadcastUploadConfiguration: Equatable {
    let handoffID: String?
    let qualityUpdateRequestID: String?
    let publishURL: URL
    let destinationName: String
    let width: Int
    let height: Int
    let fps: Int
    let videoBitrateKbps: Int
    let audioBitrateKbps: Int
    let encoderSettings: LiveCasterEncoderSettings
    let renderGraphJSON: String?
    let renderGraphUpdatedAt: Double
    let transitionJSON: String?
    let sceneTransition: BroadcastSceneTransition?
    let micEffects: BroadcastMicEffectsConfiguration
    let broadcastMixer: BroadcastMixerConfiguration

    var transportScheme: String {
        publishURL.scheme?.lowercased() ?? ""
    }

    var usesSecureTransport: Bool {
        transportScheme == "rtmps"
    }

    init(setupInfo: [String: NSObject]) throws {
        let resolvedURL = try Self.resolvePublishURL(setupInfo: setupInfo)
        guard let resolvedFPS = Self.resolvedFrameRate(in: setupInfo) else {
            throw BroadcastUploadError.invalidFrameRate
        }
        guard let settings = LiveCasterEncoderSettings.parse(setupInfo) else {
            throw BroadcastUploadError.invalidEncoderSettings
        }
        encoderSettings = settings
        handoffID = Self.stringValue(["handoffId"], in: setupInfo)
        if let rawRequestID = Self.stringValue(["qualityUpdateRequestId"], in: setupInfo) {
            guard let requestUUID = UUID(uuidString: rawRequestID) else {
                throw BroadcastUploadError.invalidQualityUpdateRequestID
            }
            qualityUpdateRequestID = requestUUID.uuidString.lowercased()
        } else {
            qualityUpdateRequestID = nil
        }
        publishURL = resolvedURL
        destinationName = Self.stringValue(["destinationName", "presetName", "platform"], in: setupInfo) ?? "RTMP"
        width = Self.clampedInt(["width", "videoWidth"], in: setupInfo, defaultValue: 1280, range: 360...3840)
        height = Self.clampedInt(["height", "videoHeight"], in: setupInfo, defaultValue: 720, range: 360...2160)
        fps = resolvedFPS
        videoBitrateKbps = Self.clampedInt(["videoBitrateKbps", "bitrateKbps"], in: setupInfo, defaultValue: 4500, range: 800...20000)
        audioBitrateKbps = Self.clampedInt(["audioBitrateKbps"], in: setupInfo, defaultValue: 128, range: 64...320)
        renderGraphJSON = Self.stringValue(["renderGraph", "renderGraphJSON"], in: setupInfo)
        renderGraphUpdatedAt = Self.doubleValue(["renderGraphUpdatedAt", "createdAt"], in: setupInfo)
        transitionJSON = Self.stringValue(["transitionJson", "transitionJSON"], in: setupInfo)
        sceneTransition = BroadcastSceneTransition.parse(json: transitionJSON)
        micEffects = BroadcastMicEffectsConfiguration(payload: Self.dictionaryValue(["micEffects"], in: setupInfo))
        broadcastMixer = BroadcastMixerConfiguration(payload: Self.dictionaryValue(["broadcastMixer"], in: setupInfo))
    }

    private static func resolvePublishURL(setupInfo: [String: NSObject]) throws -> URL {
        if let publishURL = stringValue(["publishUrl", "publishURL", "rtmpUrl", "rtmpURL"], in: setupInfo) {
            return try parsePublishURL(publishURL)
        }

        guard let serverURL = stringValue(["serverUrl", "serverURL"], in: setupInfo) else {
            throw BroadcastUploadError.missingDestination
        }

        let streamKey = stringValue(["streamKey"], in: setupInfo) ?? ""
        return try parsePublishURL(buildPublishURL(serverURL: serverURL, streamKey: streamKey))
    }

    private static func parsePublishURL(_ rawValue: String) throws -> URL {
        let normalized = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard
            !normalized.isEmpty,
            let url = URL(string: normalized),
            let scheme = url.scheme?.lowercased(),
            scheme == "rtmp" || scheme == "rtmps",
            url.host?.isEmpty == false
        else {
            throw BroadcastUploadError.invalidDestination
        }

        return url
    }

    private static func buildPublishURL(serverURL: String, streamKey: String) -> String {
        let normalizedServerURL = serverURL.trimmingCharacters(in: .whitespacesAndNewlines).trimmingTrailingSlashes()
        let normalizedStreamKey = streamKey.trimmingCharacters(in: .whitespacesAndNewlines).trimmingLeadingSlashes()

        guard !normalizedStreamKey.isEmpty else {
            return normalizedServerURL
        }

        if let splitURL = splitPublishURL(normalizedStreamKey) {
            return buildPublishURL(serverURL: splitURL.serverURL, streamKey: splitURL.streamKey)
        }

        if let placeholderRange = normalizedServerURL.range(of: "{stream_key}", options: [.caseInsensitive]) {
            return normalizedServerURL.replacingCharacters(in: placeholderRange, with: normalizedStreamKey)
        }

        if normalizedServerURL.hasSuffix("/\(normalizedStreamKey)") {
            return normalizedServerURL
        }

        return "\(normalizedServerURL)/\(normalizedStreamKey)"
    }

    private static func splitPublishURL(_ rawValue: String) -> (serverURL: String, streamKey: String)? {
        let normalized = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard
            normalized.lowercased().hasPrefix("rtmp://") || normalized.lowercased().hasPrefix("rtmps://"),
            let url = URL(string: normalized),
            let scheme = url.scheme?.lowercased(),
            scheme == "rtmp" || scheme == "rtmps",
            let host = url.host,
            !host.isEmpty
        else {
            return nil
        }

        let segments = url.path.split(separator: "/").map(String.init)
        guard segments.count >= 2 else {
            return nil
        }

        let port = url.port.map { ":\($0)" } ?? ""
        let endpointPath = segments.dropLast().joined(separator: "/")
        let query = url.query.map { "?\($0)" } ?? ""
        let streamKey = "\(segments.last ?? "")\(query)"
        return ("\(scheme)://\(host)\(port)/\(endpointPath)", streamKey)
    }

    private static func stringValue(_ keys: [String], in setupInfo: [String: NSObject]) -> String? {
        for key in keys {
            guard let value = setupInfo[key] else {
                continue
            }

            if let stringValue = value as? String {
                let normalized = stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
                return normalized.isEmpty ? nil : normalized
            }

            if let stringValue = value as? NSString {
                let normalized = String(stringValue).trimmingCharacters(in: .whitespacesAndNewlines)
                return normalized.isEmpty ? nil : normalized
            }

            if let numberValue = value as? NSNumber {
                return numberValue.stringValue
            }
        }

        return nil
    }

    private static func clampedInt(
        _ keys: [String],
        in setupInfo: [String: NSObject],
        defaultValue: Int,
        range: ClosedRange<Int>
    ) -> Int {
        guard let rawValue = stringValue(keys, in: setupInfo), let parsedValue = Int(rawValue) else {
            return defaultValue
        }

        return min(max(parsedValue, range.lowerBound), range.upperBound)
    }

    private static func resolvedFrameRate(in setupInfo: [String: NSObject]) -> Int? {
        LiveCasterFrameRatePolicy.resolveStoredValue(stringValue(["fps", "frameRate"], in: setupInfo))
    }

    private static func doubleValue(_ keys: [String], in setupInfo: [String: NSObject], defaultValue: Double = 0) -> Double {
        guard let rawValue = stringValue(keys, in: setupInfo), let parsedValue = Double(rawValue) else {
            return defaultValue
        }

        return parsedValue
    }

    private static func dictionaryValue(_ keys: [String], in setupInfo: [String: NSObject]) -> [String: Any]? {
        for key in keys {
            guard let value = setupInfo[key] else {
                continue
            }
            if let dictionary = value as? [String: Any] {
                return dictionary
            }
            if let dictionary = value as? NSDictionary {
                var output: [String: Any] = [:]
                dictionary.forEach { key, value in
                    guard let stringKey = key as? String else {
                        return
                    }
                    output[stringKey] = value
                }
                return output
            }
        }
        return nil
    }
}

struct BroadcastMicEffectsConfiguration: Equatable {
    let enabled: Bool
    let presetId: String
    let inputGainDb: Float
    let noiseGateDb: Float
    let compression: Float
    let duckingEnabled: Bool
    let duckingThresholdDb: Float
    let duckingAttenuationDb: Float
    let duckingAttackMs: Float
    let duckingHoldMs: Float
    let duckingReleaseMs: Float
    let compressorAdvancedEnabled: Bool
    let compressorThresholdDb: Float
    let compressorRatio: Float
    let compressorKneeDb: Float
    let compressorAttackMs: Float
    let compressorReleaseMs: Float
    let compressorMakeupGainDb: Float
    let eqLowDb: Float
    let eqMidDb: Float
    let eqHighDb: Float
    let voicePitchSemitones: Float
    let reverbMix: Float
    let monitorEnabled: Bool
    let monitorVolume: Float
    let monitorHeadphonesOnly: Bool
    let voicePitchEngine: String

    init(payload: [String: Any]?) {
        enabled = Self.boolValue(payload?["enabled"], fallback: false)
        presetId = Self.stringValue(payload?["presetId"], fallback: "clean")
        inputGainDb = Self.floatValue(payload?["inputGainDb"], fallback: 0, range: -12...12)
        noiseGateDb = Self.floatValue(payload?["noiseGateDb"], fallback: -60, range: (-70)...(-25))
        compression = Self.floatValue(payload?["compression"], fallback: 0.15, range: 0...1)
        duckingEnabled = Self.boolValue(payload?["duckingEnabled"], fallback: false)
        duckingThresholdDb = Self.floatValue(payload?["duckingThresholdDb"], fallback: -32, range: (-60)...(-10))
        duckingAttenuationDb = Self.floatValue(payload?["duckingAttenuationDb"], fallback: 12, range: 0...24)
        duckingAttackMs = Self.floatValue(payload?["duckingAttackMs"], fallback: 20, range: 5...250)
        duckingHoldMs = Self.floatValue(payload?["duckingHoldMs"], fallback: 180, range: 0...1_000)
        duckingReleaseMs = Self.floatValue(payload?["duckingReleaseMs"], fallback: 350, range: 50...2_000)
        compressorAdvancedEnabled = Self.boolValue(payload?["compressorAdvancedEnabled"], fallback: false)
        compressorThresholdDb = Self.floatValue(payload?["compressorThresholdDb"], fallback: -12, range: (-40)...(-3))
        compressorRatio = Self.floatValue(payload?["compressorRatio"], fallback: 4, range: 1...20)
        compressorKneeDb = Self.floatValue(payload?["compressorKneeDb"], fallback: 6, range: 0...12)
        compressorAttackMs = Self.floatValue(payload?["compressorAttackMs"], fallback: 8, range: 1...100)
        compressorReleaseMs = Self.floatValue(payload?["compressorReleaseMs"], fallback: 120, range: 20...1_000)
        compressorMakeupGainDb = Self.floatValue(payload?["compressorMakeupGainDb"], fallback: 0, range: 0...12)
        eqLowDb = Self.floatValue(payload?["eqLowDb"], fallback: 0, range: -12...12)
        eqMidDb = Self.floatValue(payload?["eqMidDb"], fallback: 0, range: -12...12)
        eqHighDb = Self.floatValue(payload?["eqHighDb"], fallback: 0, range: -12...12)
        voicePitchSemitones = Self.floatValue(payload?["voicePitchSemitones"], fallback: 0, range: -12...12)
        reverbMix = Self.floatValue(payload?["reverbMix"], fallback: 0, range: 0...0.5)
        monitorEnabled = Self.boolValue(payload?["monitorEnabled"], fallback: false)
        monitorVolume = Self.floatValue(payload?["monitorVolume"], fallback: 0.45, range: 0...1)
        monitorHeadphonesOnly = Self.boolValue(payload?["monitorHeadphonesOnly"], fallback: true)
        voicePitchEngine = Self.normalizedVoicePitchEngine(payload?["voicePitchEngine"])
    }

    func asDictionary() -> [String: Any] {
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
            "voicePitchEngine": voicePitchEngine,
            "monitorEnabled": monitorEnabled,
            "monitorVolume": monitorVolume,
            "monitorHeadphonesOnly": monitorHeadphonesOnly
        ]
    }

    static func normalizedVoicePitchEngine(_ value: Any?) -> String {
        (value as? String) == "signalsmith" ? "signalsmith" : "legacy"
    }

    static var voicePitchSignalsmithCompiled: Bool {
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
        return true
#else
        return false
#endif
    }

    static func initialVoicePitchEngineResolution(
        requested: String,
        signalsmithCompiled: Bool
    ) -> (active: String, fallbackReason: String) {
        guard requested == "signalsmith" else {
            return (active: "legacy", fallbackReason: "")
        }
        return signalsmithCompiled
            ? (active: "signalsmith", fallbackReason: "")
            : (active: "legacy", fallbackReason: "build-flag-disabled")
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

    private static func floatValue(_ value: Any?, fallback: Float, range: ClosedRange<Float>) -> Float {
        let parsed: Float?
        if let numberValue = value as? NSNumber {
            parsed = numberValue.floatValue
        } else if let stringValue = value as? String {
            parsed = Float(stringValue)
        } else {
            parsed = nil
        }
        guard let parsed, parsed.isFinite else {
            return fallback
        }
        return min(max(parsed, range.lowerBound), range.upperBound)
    }
}

struct BroadcastAudioDuckingSnapshot: Equatable {
    let supported: Bool
    let active: Bool
    let duckedFrames: Int
    let currentGain: Float
    let maximumReductionDb: Float
    let backend: String
}

struct BroadcastAudioDucker {
    static let backend = "ios-replaykit-mixer"

    private static let defaultSampleRate: Double = 48_000
    private static let minimumSampleRate: Double = 8_000
    private static let maximumSampleRate: Double = 192_000
    private static let unityEpsilon: Float = 0.000_01
    private static let minimumGain: Float = 0.000_001

    private var configuration: BroadcastMicEffectsConfiguration
    private var thresholdAmplitude: Float
    private var attenuationGain: Float
    private var timingSampleRate: Double = 0
    private var attackCoefficient: Float = 0
    private var releaseCoefficient: Float = 0
    private var configuredHoldFrames = 0
    private var holdFramesRemaining = 0
    private(set) var currentGain: Float = 1
    private(set) var duckedFrames = 0
    private(set) var maximumReductionDb: Float = 0

    init(configuration: BroadcastMicEffectsConfiguration) {
        self.configuration = configuration
        thresholdAmplitude = Self.amplitude(db: configuration.duckingThresholdDb)
        attenuationGain = Self.amplitude(db: -configuration.duckingAttenuationDb)
    }

    var snapshot: BroadcastAudioDuckingSnapshot {
        BroadcastAudioDuckingSnapshot(
            supported: true,
            active: configuration.duckingEnabled && currentGain < 1 - Self.unityEpsilon,
            duckedFrames: duckedFrames,
            currentGain: currentGain.isFinite ? min(1, max(0, currentGain)) : 1,
            maximumReductionDb: maximumReductionDb.isFinite ? max(0, maximumReductionDb) : 0,
            backend: Self.backend
        )
    }

    mutating func updateConfiguration(_ configuration: BroadcastMicEffectsConfiguration) {
        self.configuration = configuration
        thresholdAmplitude = Self.amplitude(db: configuration.duckingThresholdDb)
        attenuationGain = Self.amplitude(db: -configuration.duckingAttenuationDb)
        timingSampleRate = 0
        configuredHoldFrames = 0
        holdFramesRemaining = 0
        if !configuration.duckingEnabled || configuration.duckingAttenuationDb <= 0 {
            resetEnvelope()
        }
    }

    @discardableResult
    mutating func processFrame(
        microphoneSamples: [Float],
        frameOffset: Int,
        channelCount: Int,
        microphoneGain: Float,
        sampleRate: Double
    ) -> Float {
        guard
            configuration.duckingEnabled,
            configuration.duckingAttenuationDb > 0,
            microphoneGain.isFinite,
            microphoneGain > 0
        else {
            resetEnvelope()
            return 1
        }

        configureTiming(sampleRate: sampleRate)
        var framePeak: Float = 0
        if frameOffset >= 0, frameOffset < microphoneSamples.count {
            let resolvedChannelCount = min(
                max(channelCount, 1),
                microphoneSamples.count - frameOffset
            )
            for channel in 0..<resolvedChannelCount {
                let sample = microphoneSamples[frameOffset + channel]
                guard sample.isFinite else {
                    continue
                }
                let postFaderMagnitude = abs(sample * microphoneGain)
                if postFaderMagnitude.isFinite {
                    framePeak = max(framePeak, postFaderMagnitude)
                }
            }
        }

        updateEnvelope(framePeak: framePeak)
        return currentGain
    }

    mutating func resetEnvelope() {
        currentGain = 1
        holdFramesRemaining = 0
    }

    private mutating func configureTiming(sampleRate: Double) {
        let resolvedSampleRate = Self.resolvedSampleRate(sampleRate)
        guard resolvedSampleRate != timingSampleRate else {
            return
        }
        timingSampleRate = resolvedSampleRate
        attackCoefficient = Self.exponentialCoefficient(
            durationMs: configuration.duckingAttackMs,
            sampleRate: resolvedSampleRate
        )
        releaseCoefficient = Self.exponentialCoefficient(
            durationMs: configuration.duckingReleaseMs,
            sampleRate: resolvedSampleRate
        )
        configuredHoldFrames = max(
            0,
            Int((Double(configuration.duckingHoldMs) * resolvedSampleRate / 1_000).rounded())
        )
        holdFramesRemaining = min(holdFramesRemaining, configuredHoldFrames)
    }

    private mutating func updateEnvelope(framePeak: Float) {
        let thresholdExceeded = framePeak.isFinite && framePeak > thresholdAmplitude
        if thresholdExceeded {
            holdFramesRemaining = configuredHoldFrames
        }

        let shouldDuck = thresholdExceeded || holdFramesRemaining > 0
        if !thresholdExceeded, holdFramesRemaining > 0 {
            holdFramesRemaining -= 1
        }

        let targetGain = shouldDuck ? attenuationGain : 1
        let coefficient = targetGain < currentGain ? attackCoefficient : releaseCoefficient
        let nextGain = targetGain + (currentGain - targetGain) * coefficient
        guard nextGain.isFinite else {
            resetEnvelope()
            return
        }
        currentGain = min(1, max(attenuationGain, nextGain))
        if abs(currentGain - targetGain) <= Self.unityEpsilon {
            currentGain = targetGain
        }

        guard currentGain < 1 - Self.unityEpsilon else {
            return
        }
        if duckedFrames < Int.max {
            duckedFrames += 1
        }
        let reductionDb = Float(-20 * Darwin.log10(Double(max(currentGain, Self.minimumGain))))
        if reductionDb.isFinite {
            maximumReductionDb = max(maximumReductionDb, min(24, max(0, reductionDb)))
        }
    }

    private static func resolvedSampleRate(_ sampleRate: Double) -> Double {
        guard
            sampleRate.isFinite,
            sampleRate >= minimumSampleRate,
            sampleRate <= maximumSampleRate
        else {
            return defaultSampleRate
        }
        return sampleRate
    }

    private static func exponentialCoefficient(durationMs: Float, sampleRate: Double) -> Float {
        let durationFrames = max(Double(durationMs) * sampleRate / 1_000, 1)
        let coefficient = Float(Darwin.exp(-1 / durationFrames))
        return coefficient.isFinite ? min(1, max(0, coefficient)) : 0
    }

    private static func amplitude(db: Float) -> Float {
        let amplitude = Float(Darwin.pow(10, Double(db) / 20))
        return amplitude.isFinite ? min(1, max(minimumGain, amplitude)) : 1
    }
}

struct BroadcastMixerConfiguration: Equatable {
    let mic: BroadcastMixerChannelConfiguration
    let appAudio: BroadcastMixerChannelConfiguration
    let chatReadout: BroadcastMixerChannelConfiguration

    init(payload: [String: Any]?) {
        mic = BroadcastMixerChannelConfiguration(payload: payload?["mic"] as? [String: Any], fallbackVolume: 1)
        appAudio = BroadcastMixerChannelConfiguration(payload: payload?["appAudio"] as? [String: Any], fallbackVolume: 0.85)
        chatReadout = BroadcastMixerChannelConfiguration(payload: payload?["chatReadout"] as? [String: Any], fallbackVolume: 0.85)
    }

    func asDictionary() -> [String: Any] {
        [
            "mic": mic.asDictionary(),
            "appAudio": appAudio.asDictionary(),
            "chatReadout": chatReadout.asDictionary()
        ]
    }
}

struct BroadcastMixerChannelConfiguration: Equatable {
    let volume: Float
    let muted: Bool

    var effectiveVolume: Float {
        muted ? 0 : volume
    }

    init(payload: [String: Any]?, fallbackVolume: Float) {
        volume = Self.floatValue(payload?["volume"], fallback: fallbackVolume, range: 0...1)
        muted = Self.boolValue(payload?["muted"], fallback: false)
    }

    func asDictionary() -> [String: Any] {
        [
            "volume": volume,
            "muted": muted
        ]
    }

    private static func floatValue(_ value: Any?, fallback: Float, range: ClosedRange<Float>) -> Float {
        let parsed: Float?
        if let floatValue = value as? Float {
            parsed = floatValue
        } else if let doubleValue = value as? Double {
            parsed = Float(doubleValue)
        } else if let numberValue = value as? NSNumber {
            parsed = numberValue.floatValue
        } else if let stringValue = value as? String {
            parsed = Float(stringValue.trimmingCharacters(in: .whitespacesAndNewlines))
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
}

struct BroadcastUploadStats: Equatable {
    private(set) var startedAt: Date?
    private(set) var stoppedAt: Date?
    private(set) var videoFrames: Int = 0
    private(set) var appAudioBuffers: Int = 0
    private(set) var microphoneBuffers: Int = 0
    private(set) var droppedSamples: Int = 0
    private(set) var unknownSamples: Int = 0
    private(set) var lastVideoPresentationTimeSeconds: Double?
    private(set) var lastAudioPresentationTimeSeconds: Double?
    private(set) var videoFrameIntervalSampleCount: Int = 0
    private(set) var videoFrameIntervalTotalMs: Double = 0
    private(set) var videoFrameIntervalMinMs: Double = .infinity
    private(set) var videoFrameIntervalMaxMs: Double = 0
    private(set) var videoEncodeFailures: Int = 0
    private(set) var lastVideoEncodeStatus: Int32 = 0
    private(set) var audioEncodeFailures: Int = 0
    private(set) var lastAudioEncodeStatus: Int32 = 0
    private(set) var encoderFailurePolicy = BroadcastEncoderFailurePolicySnapshot.empty
    private(set) var ingressDroppedVideoSamples: Int = 0
    private(set) var ingressDroppedAudioSamples: Int = 0
    private(set) var ingressCopyFailureCount: Int = 0
    private(set) var ingressPendingVideoSamples: Int = 0
    private(set) var ingressPendingAudioSamples: Int = 0
    private(set) var ingressMaxPendingAudioSamples: Int = 0

    var elapsedSeconds: Int {
        guard let startedAt else {
            return 0
        }

        let endDate = stoppedAt ?? Date()
        return max(0, Int(endDate.timeIntervalSince(startedAt)))
    }

    var videoFrameIntervalAverageMs: Double {
        guard videoFrameIntervalSampleCount > 0 else {
            return 0
        }
        return videoFrameIntervalTotalMs / Double(videoFrameIntervalSampleCount)
    }

    var videoFrameIntervalJitterMs: Double {
        guard videoFrameIntervalSampleCount > 0, videoFrameIntervalMinMs.isFinite else {
            return 0
        }
        return max(0, videoFrameIntervalMaxMs - videoFrameIntervalMinMs)
    }

    mutating func start() {
        startedAt = Date()
        stoppedAt = nil
        videoFrames = 0
        appAudioBuffers = 0
        microphoneBuffers = 0
        droppedSamples = 0
        unknownSamples = 0
        lastVideoPresentationTimeSeconds = nil
        lastAudioPresentationTimeSeconds = nil
        videoFrameIntervalSampleCount = 0
        videoFrameIntervalTotalMs = 0
        videoFrameIntervalMinMs = .infinity
        videoFrameIntervalMaxMs = 0
        videoEncodeFailures = 0
        lastVideoEncodeStatus = 0
        audioEncodeFailures = 0
        lastAudioEncodeStatus = 0
        encoderFailurePolicy = .empty
        ingressDroppedVideoSamples = 0
        ingressDroppedAudioSamples = 0
        ingressCopyFailureCount = 0
        ingressPendingVideoSamples = 0
        ingressPendingAudioSamples = 0
        ingressMaxPendingAudioSamples = 0
    }

    mutating func stop() {
        stoppedAt = Date()
    }

    mutating func recordVideo(_ sampleBuffer: CMSampleBuffer) {
        videoFrames += 1
        let nextPresentationTimeSeconds = sampleTimeSeconds(sampleBuffer)
        if let previousPresentationTimeSeconds = lastVideoPresentationTimeSeconds,
           let nextPresentationTimeSeconds,
           nextPresentationTimeSeconds > previousPresentationTimeSeconds {
            let intervalMs = (nextPresentationTimeSeconds - previousPresentationTimeSeconds) * 1000
            if intervalMs.isFinite && intervalMs > 0 && intervalMs <= 10_000 {
                videoFrameIntervalSampleCount += 1
                videoFrameIntervalTotalMs += intervalMs
                videoFrameIntervalMinMs = min(videoFrameIntervalMinMs, intervalMs)
                videoFrameIntervalMaxMs = max(videoFrameIntervalMaxMs, intervalMs)
            }
        }
        lastVideoPresentationTimeSeconds = nextPresentationTimeSeconds
    }

    mutating func recordAppAudio(_ sampleBuffer: CMSampleBuffer) {
        appAudioBuffers += 1
        lastAudioPresentationTimeSeconds = sampleTimeSeconds(sampleBuffer)
    }

    mutating func recordMicrophone(_ sampleBuffer: CMSampleBuffer) {
        microphoneBuffers += 1
        lastAudioPresentationTimeSeconds = sampleTimeSeconds(sampleBuffer)
    }

    mutating func dropSample() {
        droppedSamples += 1
    }

    mutating func dropUnknownSample() {
        unknownSamples += 1
    }

    mutating func recordSampleIngress(_ snapshot: BroadcastSampleIngressSnapshot) {
        let previousDroppedSamples = ingressDroppedVideoSamples + ingressDroppedAudioSamples
        let nextDroppedSamples = snapshot.droppedVideoSamples + snapshot.droppedAudioSamples
        if nextDroppedSamples > previousDroppedSamples {
            droppedSamples += nextDroppedSamples - previousDroppedSamples
        }
        ingressDroppedVideoSamples = snapshot.droppedVideoSamples
        ingressDroppedAudioSamples = snapshot.droppedAudioSamples
        ingressCopyFailureCount = snapshot.copyFailureCount
        ingressPendingVideoSamples = snapshot.pendingVideoSamples
        ingressPendingAudioSamples = snapshot.pendingAudioSamples
        ingressMaxPendingAudioSamples = snapshot.maxPendingAudioSamples
    }

    mutating func recordVideoEncodeFailure(_ error: BroadcastVideoEncoderError) {
        videoEncodeFailures += 1
        lastVideoEncodeStatus = error.statusCode ?? -1
    }

    mutating func recordAudioEncodeFailure(_ error: BroadcastAudioEncoderError) {
        audioEncodeFailures += 1
        lastAudioEncodeStatus = error.statusCode ?? -1
    }

    mutating func recordEncoderFailurePolicy(_ snapshot: BroadcastEncoderFailurePolicySnapshot) {
        encoderFailurePolicy = snapshot
    }

    func asDictionary() -> [String: Any] {
        [
            "elapsedSeconds": elapsedSeconds,
            "videoFrames": videoFrames,
            "appAudioBuffers": appAudioBuffers,
            "microphoneBuffers": microphoneBuffers,
            "droppedSamples": droppedSamples,
            "unknownSamples": unknownSamples,
            "lastVideoPresentationTimeSeconds": lastVideoPresentationTimeSeconds ?? 0,
            "lastAudioPresentationTimeSeconds": lastAudioPresentationTimeSeconds ?? 0,
            "videoFrameIntervalSampleCount": videoFrameIntervalSampleCount,
            "videoFrameIntervalAverageMs": videoFrameIntervalAverageMs,
            "videoFrameIntervalMaxMs": videoFrameIntervalMaxMs,
            "videoFrameIntervalJitterMs": videoFrameIntervalJitterMs,
            "videoEncodeFailures": videoEncodeFailures,
            "lastVideoEncodeStatus": lastVideoEncodeStatus,
            "audioEncodeFailures": audioEncodeFailures,
            "lastAudioEncodeStatus": lastAudioEncodeStatus,
            "encoderFailurePolicy": encoderFailurePolicy.asDictionary(),
            "ingressDroppedVideoSamples": ingressDroppedVideoSamples,
            "ingressDroppedAudioSamples": ingressDroppedAudioSamples,
            "ingressCopyFailureCount": ingressCopyFailureCount,
            "ingressPendingVideoSamples": ingressPendingVideoSamples,
            "ingressPendingAudioSamples": ingressPendingAudioSamples,
            "ingressMaxPendingAudioSamples": ingressMaxPendingAudioSamples
        ]
    }

    private func sampleTimeSeconds(_ sampleBuffer: CMSampleBuffer) -> Double? {
        let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        guard time.isValid, time.isNumeric else {
            return nil
        }
        let seconds = CMTimeGetSeconds(time)
        return seconds.isFinite ? seconds : nil
    }
}

struct BroadcastQualityUpdateEvidence: Equatable {
    let requestID: String
    let status: String
    let appliedTargetKbps: Int
    let failure: String

    static func applied(requestID: String, targetKbps: Int) -> BroadcastQualityUpdateEvidence {
        BroadcastQualityUpdateEvidence(
            requestID: requestID,
            status: "applied",
            appliedTargetKbps: max(0, targetKbps),
            failure: ""
        )
    }

    static func failed(
        requestID: String,
        appliedTargetKbps: Int,
        failure: String
    ) -> BroadcastQualityUpdateEvidence {
        BroadcastQualityUpdateEvidence(
            requestID: requestID,
            status: "failed",
            appliedTargetKbps: max(0, appliedTargetKbps),
            failure: failure
        )
    }
}

struct BroadcastUploadSnapshot: Equatable {
    let state: BroadcastUploadState
    let destinationName: String?
    let transportScheme: String?
    let usesSecureTransport: Bool
    let videoSize: CGSize?
    let fps: Int?
    let videoBitrateKbps: Int?
    let audioBitrateKbps: Int?
    let stats: BroadcastUploadStats
    let videoEncoderStats: BroadcastVideoEncoderStats?
    let audioEncoderStats: BroadcastAudioEncoderStats?
    let publisherStats: BroadcastRTMPPublisherStats?
}

final class BroadcastSharedStore {
    private static let runtimeStateLock = NSLock()

    private static var defaults: UserDefaults? {
        UserDefaults(suiteName: broadcastAppGroup)
    }

    static func loadConfigurationSetupInfo(
        expectedHandoffID: String,
        publishURLFallback: String? = nil
    ) throws -> [String: NSObject]? {
        guard let payload = defaults?.dictionary(forKey: broadcastConfigurationKey) else {
            return nil
        }

        guard
            let handoffID = payload["handoffId"] as? String,
            UUID(uuidString: handoffID) != nil,
            let expiresAt = payload["expiresAt"] as? NSNumber
        else {
            try LiveCasterBroadcastCredentialStore.clearExpiredCredentials()
            return nil
        }
        if expectedHandoffID != handoffID {
            return nil
        }

        let now = Date().timeIntervalSince1970 * 1000
        let publishURL: String
        if let publishURLFallback, !publishURLFallback.isEmpty {
            publishURL = publishURLFallback
        } else {
            guard expiresAt.doubleValue >= now else {
                try clearCredential(handoffID: handoffID)
                return nil
            }
            guard
                let storedPublishURL = try LiveCasterBroadcastCredentialStore.consumePublishURL(
                    handoffID: handoffID,
                    expectedExpiresAt: expiresAt.doubleValue,
                    nowMillis: now
                )
            else {
                try clearCredential(handoffID: handoffID)
                return nil
            }
            publishURL = storedPublishURL
        }

        var setupInfo: [String: NSObject] = [:]
        for (key, value) in payload {
            if let object = value as? NSObject {
                setupInfo[key] = object
            }
        }
        setupInfo["handoffId"] = handoffID as NSString
        setupInfo["publishUrl"] = publishURL as NSString
        return setupInfo
    }

    static func currentHandoffID() -> String? {
        defaults?.dictionary(forKey: broadcastConfigurationKey)?["handoffId"] as? String
    }

    static func saveExtensionObservation(handoffID: String) {
        saveLifecycleRuntimeState(status: "preparing", handoffID: handoffID)
    }

    static func saveStoppedBeforeStart(handoffID: String, stopRequestID: String) {
        saveLifecycleRuntimeState(
            status: "idle",
            handoffID: handoffID,
            stopRequestID: stopRequestID,
            extensionFinished: true,
            publisherShutdownConfirmed: true
        )
    }

    static func saveExtensionFinished(
        handoffID: String,
        stopRequestID: String?,
        publisherShutdownConfirmed: Bool
    ) {
        runtimeStateLock.lock()
        defer { runtimeStateLock.unlock() }
        guard let defaults else {
            return
        }
        let finishedAt = Date().timeIntervalSince1970 * 1_000
        var payload = defaults.dictionary(forKey: broadcastRuntimeStateKey) ?? [
            "stats": BroadcastUploadStats().asDictionary()
        ]
        let previousStatus = payload["status"] as? String
        payload["status"] = LiveCasterBroadcastStopEvidencePolicy.terminalRuntimeStatus(
            previousStatus: previousStatus,
            stopRequestID: stopRequestID,
            publisherShutdownConfirmed: publisherShutdownConfirmed
        )
        payload["updatedAt"] = finishedAt
        payload["extensionObservedAt"] = payload["extensionObservedAt"] ?? finishedAt
        payload["extensionFinishedAt"] = finishedAt
        payload["handoffId"] = handoffID
        payload["publisherShutdownConfirmed"] = publisherShutdownConfirmed
        if let stopRequestID {
            payload["stopRequestId"] = stopRequestID
        } else {
            payload.removeValue(forKey: "stopRequestId")
        }
        if !publisherShutdownConfirmed, payload["error"] == nil {
            payload["error"] = "RTMP publisher shutdown timed out"
        }
        defaults.set(payload, forKey: broadcastRuntimeStateKey)
        defaults.synchronize()
    }

    private static func saveLifecycleRuntimeState(
        status: String,
        handoffID: String,
        stopRequestID: String? = nil,
        extensionFinished: Bool = false,
        publisherShutdownConfirmed: Bool? = nil
    ) {
        runtimeStateLock.lock()
        defer { runtimeStateLock.unlock() }
        guard let defaults else {
            return
        }
        let observedAt = Date().timeIntervalSince1970 * 1_000
        var payload: [String: Any] = [
            "status": status,
            "updatedAt": observedAt,
            "extensionObservedAt": observedAt,
            "handoffId": handoffID,
            "stats": BroadcastUploadStats().asDictionary()
        ]
        if let stopRequestID {
            payload["stopRequestId"] = stopRequestID
        }
        if extensionFinished {
            payload["extensionFinishedAt"] = observedAt
        }
        if let publisherShutdownConfirmed {
            payload["publisherShutdownConfirmed"] = publisherShutdownConfirmed
        }
        defaults.set(payload, forKey: broadcastRuntimeStateKey)
        defaults.synchronize()
    }

    static func clearCredential(handoffID: String) throws {
        try LiveCasterBroadcastCredentialStore.clear(handoffID: handoffID)
    }

    static func saveRuntimeState(
        state: BroadcastUploadState,
        configuration: BroadcastUploadConfiguration?,
        stats: BroadcastUploadStats,
        videoEncoderStats: BroadcastVideoEncoderStats?,
        bitrateAdaptationSnapshot: NativeAdaptiveBitrateSnapshot?,
        deviceResourceSnapshot: BroadcastDeviceResourceSnapshot?,
        audioEncoderStats: BroadcastAudioEncoderStats?,
        publisherStats: BroadcastRTMPPublisherStats?,
        continuitySnapshot: BroadcastMediaContinuitySnapshot?,
        sceneCompositionSummary: BroadcastSceneCompositionSummary?,
        qualityUpdateEvidence: BroadcastQualityUpdateEvidence?,
        handoffID: String? = nil,
        stopRequestID: String? = nil,
        publisherShutdownConfirmed: Bool? = nil
    ) {
        runtimeStateLock.lock()
        defer { runtimeStateLock.unlock() }
        guard let defaults else {
            return
        }

        let effectiveRuntimeState = effectiveRuntimeState(state: state, publisherStats: publisherStats)
        var payload: [String: Any] = [
            "status": effectiveRuntimeState.status,
            "updatedAt": Date().timeIntervalSince1970 * 1000,
            "stats": stats.asDictionary()
        ]

        if let videoEncoderStats {
            payload["videoEncoder"] = mergingBitrateAdaptation(
                into: videoEncoderStats.asDictionary(),
                snapshot: bitrateAdaptationSnapshot
            )
        } else if let bitrateAdaptationSnapshot {
            payload["videoEncoder"] = [
                "bitrateAdaptation": bitrateAdaptationSnapshot.asDictionary()
            ]
        }

        if let deviceResourceSnapshot {
            payload["device"] = deviceResourceSnapshot.asDictionary()
        }

        if let audioEncoderStats {
            payload["audioEncoder"] = audioEncoderStats.asDictionary()
        }

        if let publisherStats {
            payload["publisher"] = publisherStats.asDictionary()
        }

        if let continuitySnapshot {
            payload["continuity"] = continuitySnapshot.asDictionary()
        }

        if let sceneCompositionSummary {
            payload["sceneComposition"] = sceneCompositionSummary.asDictionary()
        }

        if let error = effectiveRuntimeState.error {
            payload["error"] = error
        }

        if let qualityUpdateEvidence {
            payload["qualityUpdateRequestId"] = qualityUpdateEvidence.requestID
            payload["qualityUpdateStatus"] = qualityUpdateEvidence.status
            payload["qualityUpdateAppliedTargetKbps"] = qualityUpdateEvidence.appliedTargetKbps
            payload["qualityUpdateFailure"] = qualityUpdateEvidence.failure
        }

        if let effectiveHandoffID = configuration?.handoffID ?? handoffID {
            payload["handoffId"] = effectiveHandoffID
        }

        if let stopRequestID {
            payload["stopRequestId"] = stopRequestID
        }

        if let publisherShutdownConfirmed {
            payload["publisherShutdownConfirmed"] = publisherShutdownConfirmed
        }

        if let configuration {
            payload["destinationName"] = configuration.destinationName
            payload["transportScheme"] = configuration.transportScheme
            payload["usesSecureTransport"] = configuration.usesSecureTransport
            payload["width"] = configuration.width
            payload["height"] = configuration.height
            payload["fps"] = configuration.fps
            payload["videoBitrateKbps"] = configuration.videoBitrateKbps
            payload["audioBitrateKbps"] = configuration.audioBitrateKbps
            payload["micEffects"] = configuration.micEffects.asDictionary()
            payload["broadcastMixer"] = configuration.broadcastMixer.asDictionary()
        }

        defaults.set(payload, forKey: broadcastRuntimeStateKey)
        defaults.synchronize()
    }

    private static func mergingBitrateAdaptation(
        into videoEncoder: [String: Any],
        snapshot: NativeAdaptiveBitrateSnapshot?
    ) -> [String: Any] {
        guard let snapshot else {
            return videoEncoder
        }
        var mergedVideoEncoder = videoEncoder
        var bitrateAdaptation = videoEncoder["bitrateAdaptation"] as? [String: Any] ?? [:]
        for (key, value) in snapshot.asDictionary() {
            bitrateAdaptation[key] = value
        }
        mergedVideoEncoder["bitrateAdaptation"] = bitrateAdaptation
        return mergedVideoEncoder
    }

    static func effectiveRuntimeState(
        state: BroadcastUploadState,
        publisherStats: BroadcastRTMPPublisherStats?
    ) -> (status: String, error: String?) {
        switch state {
        case .idle, .stopped, .paused:
            return (state.sharedStatus, nil)
        case .failed(let message):
            return ("failed", message)
        case .starting, .running:
            break
        }

        guard let publisherStats else {
            return ("preparing", nil)
        }

        switch publisherStats.state {
        case .failed:
            return ("failed", publisherStats.lastError)
        case .reconnecting:
            return ("reconnecting", nil)
        case .published:
            let hasPublishedMedia = publisherStats.currentPublishVideoMessagesSent > 0 &&
                publisherStats.currentPublishAudioMessagesSent > 0
            if hasPublishedMedia {
                return ("live", nil)
            }
            return publisherStats.reconnectAttempts > 0 ? ("reconnecting", nil) : ("preparing", nil)
        case .idle, .connecting, .handshaking, .publishing, .stopped:
            return publisherStats.reconnectAttempts > 0 ? ("reconnecting", nil) : ("preparing", nil)
        }
    }
}

struct BroadcastEncodedVideoFrame {
    let presentationTimeSeconds: Double
    let durationSeconds: Double
    let durationValue: CMTimeValue
    let durationTimescale: CMTimeScale
    let outputWidth: Int
    let outputHeight: Int
    let outputCodecType: FourCharCode
    let isKeyframe: Bool
    let byteCount: Int
    let parameterSets: [Data]
    let avccPayload: Data
    let annexBNALUnits: [Data]
}

enum BroadcastAudioSource: String, Equatable, Hashable {
    case app
    case microphone
    case mixed
}

struct BroadcastEncodedAudioFrame {
    let encoderInstanceID: String
    let source: BroadcastAudioSource
    let presentationTimeSeconds: Double
    let durationSeconds: Double
    let sampleRate: Double
    let channelCount: Int
    let byteCount: Int
    let audioSpecificConfig: Data
    let aacPayload: Data
}

private struct BroadcastPCMAudioFrame {
    let source: BroadcastAudioSource
    let presentationTimeSeconds: Double
    let durationSeconds: Double
    let sampleRate: Double
    let channelCount: Int
    let samples: [Float]

    var frameCount: Int {
        guard channelCount > 0 else {
            return 0
        }
        return samples.count / channelCount
    }
}

struct BroadcastVideoEncoderStats: Equatable {
    private static let measuredFrameRateWindowSeconds = 5.0
    private static let maximumMeasuredFrameRate = 240.0
    private static let maximumMeasuredArrivalTimeMagnitudeSeconds = 1_000_000_000_000.0

    private(set) var encodedFrames: Int = 0
    private(set) var keyframes: Int = 0
    private(set) var encodedBytes: Int = 0
    private(set) var lastPresentationTimeSeconds: Double = 0
    private(set) var lastStatus: Int32 = 0
    private(set) var failureCount: Int = 0
    private(set) var encoderInstanceID = ""
    private(set) var outputEncoderInstanceID = ""
    private(set) var sessionExpectedFrameRate: Double = 0
    private(set) var outputNominalFrameRate: Double = 0
    private(set) var outputMeasuredFrameRate: Double = 0
    private(set) var outputMeasuredFrameIntervalSampleCount: Int = 0
    private(set) var hardwareVideoEncoderRequired = false
    private(set) var hardwareVideoEncoderVerified = false
    private(set) var consecutiveOutputCadenceMatchCount: Int = 0
    private(set) var outputWidth: Int = 0
    private(set) var outputHeight: Int = 0
    private(set) var outputFormatIsH264 = false
    private(set) var bitrateTracker = LiveVideoBitrateTracker()
    private var measuredFrameArrivalTimes: [Double] = []

    var activeEncoderInstanceVerified: Bool {
        !encoderInstanceID.isEmpty &&
            outputEncoderInstanceID == encoderInstanceID &&
            encodedFrames > 0 &&
            failureCount == 0 &&
            sessionExpectedFrameRate.isFinite &&
            sessionExpectedFrameRate > 0 &&
            outputNominalFrameRate == sessionExpectedFrameRate &&
            (!hardwareVideoEncoderRequired || hardwareVideoEncoderVerified) &&
            consecutiveOutputCadenceMatchCount >= 2 &&
            outputWidth > 0 &&
            outputHeight > 0 &&
            outputFormatIsH264
    }

    mutating func configureActiveEncoder(
        instanceID: String,
        expectedFrameRate: Double,
        hardwareVideoEncoderRequired: Bool,
        hardwareVideoEncoderVerified: Bool
    ) {
        encoderInstanceID = instanceID
        outputEncoderInstanceID = ""
        lastStatus = 0
        failureCount = 0
        sessionExpectedFrameRate = expectedFrameRate.isFinite && expectedFrameRate > 0
            ? expectedFrameRate
            : 0
        outputNominalFrameRate = 0
        resetMeasuredFrameRateWindow()
        self.hardwareVideoEncoderRequired = hardwareVideoEncoderRequired
        self.hardwareVideoEncoderVerified = hardwareVideoEncoderVerified
        consecutiveOutputCadenceMatchCount = 0
        outputWidth = 0
        outputHeight = 0
        outputFormatIsH264 = false
    }

    mutating func record(
        _ frame: BroadcastEncodedVideoFrame,
        encoderInstanceID: String,
        outputArrivalTimeSeconds: Double
    ) {
        if encodedFrames > 0, frame.durationSeconds > 0 {
            let outputInterval = frame.presentationTimeSeconds - lastPresentationTimeSeconds
            let cadenceToleranceSeconds = 0.000_001
            if outputInterval > 0 && abs(outputInterval - frame.durationSeconds) <= cadenceToleranceSeconds {
                consecutiveOutputCadenceMatchCount += 1
            } else {
                consecutiveOutputCadenceMatchCount = 0
            }
        }
        recordMeasuredFrameArrivalTime(outputArrivalTimeSeconds)
        encodedFrames += 1
        if frame.isKeyframe {
            keyframes += 1
        }
        encodedBytes += frame.byteCount
        lastPresentationTimeSeconds = frame.presentationTimeSeconds
        outputEncoderInstanceID = encoderInstanceID
        outputNominalFrameRate = frame.durationValue > 0 && frame.durationTimescale > 0
            ? Double(frame.durationTimescale) / Double(frame.durationValue)
            : 0
        outputWidth = frame.outputWidth
        outputHeight = frame.outputHeight
        outputFormatIsH264 = frame.outputCodecType == kCMVideoCodecType_H264
    }

    private mutating func recordMeasuredFrameArrivalTime(_ outputArrivalTimeSeconds: Double) {
        guard
            outputArrivalTimeSeconds.isFinite,
            outputArrivalTimeSeconds.magnitude <= Self.maximumMeasuredArrivalTimeMagnitudeSeconds
        else {
            resetMeasuredFrameRateWindow()
            return
        }

        guard let previousArrivalTimeSeconds = measuredFrameArrivalTimes.last else {
            measuredFrameArrivalTimes = [outputArrivalTimeSeconds]
            return
        }

        let latestIntervalSeconds = outputArrivalTimeSeconds - previousArrivalTimeSeconds
        guard
            latestIntervalSeconds.isFinite,
            latestIntervalSeconds > 0,
            latestIntervalSeconds <= Self.measuredFrameRateWindowSeconds
        else {
            resetMeasuredFrameRateWindow(startingAt: outputArrivalTimeSeconds)
            return
        }

        measuredFrameArrivalTimes.append(outputArrivalTimeSeconds)
        let windowStart = outputArrivalTimeSeconds - Self.measuredFrameRateWindowSeconds
        if let firstRetainedIndex = measuredFrameArrivalTimes.firstIndex(where: { $0 >= windowStart }),
           firstRetainedIndex > 0 {
            measuredFrameArrivalTimes.removeFirst(firstRetainedIndex)
        }

        let intervalSampleCount = measuredFrameArrivalTimes.count - 1
        guard
            intervalSampleCount > 0,
            let firstArrivalTimeSeconds = measuredFrameArrivalTimes.first
        else {
            outputMeasuredFrameRate = 0
            outputMeasuredFrameIntervalSampleCount = 0
            return
        }

        let elapsedSeconds = outputArrivalTimeSeconds - firstArrivalTimeSeconds
        let measuredFrameRate = Double(intervalSampleCount) / elapsedSeconds
        guard
            elapsedSeconds.isFinite,
            elapsedSeconds > 0,
            measuredFrameRate.isFinite,
            measuredFrameRate > 0,
            measuredFrameRate <= Self.maximumMeasuredFrameRate
        else {
            resetMeasuredFrameRateWindow(startingAt: outputArrivalTimeSeconds)
            return
        }

        outputMeasuredFrameRate = measuredFrameRate
        outputMeasuredFrameIntervalSampleCount = intervalSampleCount
    }

    private mutating func resetMeasuredFrameRateWindow(startingAt outputArrivalTimeSeconds: Double? = nil) {
        measuredFrameArrivalTimes.removeAll(keepingCapacity: true)
        if let outputArrivalTimeSeconds {
            measuredFrameArrivalTimes.append(outputArrivalTimeSeconds)
        }
        outputMeasuredFrameRate = 0
        outputMeasuredFrameIntervalSampleCount = 0
    }

    mutating func recordStatus(_ status: OSStatus) {
        lastStatus = status
        if status != noErr {
            failureCount += 1
        }
    }

    mutating func resetBitrate(targetKbps: Int) {
        bitrateTracker.reset(initialTargetKbps: targetKbps)
    }

    mutating func recordBitrateRequested(targetKbps: Int) {
        bitrateTracker.recordRequested(targetKbps: targetKbps)
    }

    mutating func recordBitrateApplied(targetKbps: Int) {
        bitrateTracker.recordApplied(targetKbps: targetKbps)
    }

    mutating func recordBitrateFailure(targetKbps: Int, status: OSStatus) {
        bitrateTracker.recordFailure(targetKbps: targetKbps)
        lastStatus = status
        failureCount += 1
    }

    func asDictionary() -> [String: Any] {
        [
            "backend": "videotoolbox-h264",
            "encodedFrames": encodedFrames,
            "keyframes": keyframes,
            "encodedBytes": encodedBytes,
            "lastPresentationTimeSeconds": lastPresentationTimeSeconds,
            "lastStatus": lastStatus,
            "failureCount": failureCount,
            "encoderInstanceId": encoderInstanceID,
            "outputEncoderInstanceId": outputEncoderInstanceID,
            "activeEncoderInstanceVerified": activeEncoderInstanceVerified,
            "sessionExpectedFrameRate": sessionExpectedFrameRate,
            "outputNominalFrameRate": outputNominalFrameRate,
            "outputMeasuredFrameRate": outputMeasuredFrameRate,
            "outputMeasuredFrameIntervalSampleCount": outputMeasuredFrameIntervalSampleCount,
            "hardwareVideoEncoderRequired": hardwareVideoEncoderRequired,
            "hardwareVideoEncoderVerified": hardwareVideoEncoderVerified,
            "consecutiveOutputCadenceMatchCount": consecutiveOutputCadenceMatchCount,
            "outputWidth": outputWidth,
            "outputHeight": outputHeight,
            "outputFormatIsH264": outputFormatIsH264,
            "bitrateAdaptation": bitrateTracker.snapshot.asDictionary()
        ]
    }
}

fileprivate struct BroadcastMicrophoneProcessingResult: Equatable {
    let applied: Bool
    let samples: [Float]
    let gatedSamples: Int
    let limitedSamples: Int
    let compressedSamples: Int
    let maximumCompressorGainReductionDb: Float
    let algorithmicLatencyFrames: Int
    let alignmentWarmupFrames: Int
    let alignmentWarmupDiscardFrames: Int
    let alignmentReady: Bool
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
    var blockPitchEngineFailures: Int = 0
#endif
}

fileprivate enum BroadcastAudioSoftLimiter {
    static let kneeStart: Float = 0.82
    static let truePeakCeiling: Float = 0.89125094 // -1 dBFS

    static func limit(_ value: Float) -> Float {
        guard value.isFinite else {
            return 0
        }
        let magnitude = abs(value)
        guard magnitude > kneeStart else {
            return value
        }
        let headroom = truePeakCeiling - kneeStart
        let limitedMagnitude = kneeStart + headroom * Float(
            Darwin.tanh(Double((magnitude - kneeStart) / headroom))
        )
        return min(
            truePeakCeiling,
            max(-truePeakCeiling, value < 0 ? -limitedMagnitude : limitedMagnitude)
        )
    }
}

fileprivate final class BroadcastInterleavedFrameDelay {
    private let maximumDelayFrames: Int
    private let maximumChannelCount: Int
    private var storage: [Float]
    private var configuredDelayFrames = -1
    private var configuredChannelCount = 0
    private var writeFrame = 0

    init(maximumDelayFrames: Int, maximumChannelCount: Int) {
        self.maximumDelayFrames = max(maximumDelayFrames, 1)
        self.maximumChannelCount = max(maximumChannelCount, 1)
        storage = [Float](
            repeating: 0,
            count: self.maximumDelayFrames * self.maximumChannelCount
        )
    }

    func reset() {
        storage.withUnsafeMutableBufferPointer { buffer in
            buffer.initialize(repeating: 0)
        }
        configuredDelayFrames = -1
        configuredChannelCount = 0
        writeFrame = 0
    }

    func process(_ samples: [Float], delayFrames requestedDelayFrames: Int, channelCount: Int) -> [Float] {
        let channelCount = min(max(channelCount, 1), maximumChannelCount)
        let delayFrames = min(max(requestedDelayFrames, 0), maximumDelayFrames)
        guard delayFrames > 0 else {
            if configuredDelayFrames != 0 || configuredChannelCount != channelCount {
                reset()
                configuredDelayFrames = 0
                configuredChannelCount = channelCount
            }
            return samples
        }
        if configuredDelayFrames != delayFrames || configuredChannelCount != channelCount {
            reset()
            configuredDelayFrames = delayFrames
            configuredChannelCount = channelCount
        }

        var output = samples
        let frameCount = samples.count / channelCount
        for frame in 0..<frameCount {
            let sampleOffset = frame * channelCount
            let delayOffset = writeFrame * maximumChannelCount
            for channel in 0..<channelCount {
                output[sampleOffset + channel] = storage[delayOffset + channel]
                storage[delayOffset + channel] = samples[sampleOffset + channel]
            }
            writeFrame += 1
            if writeFrame == delayFrames {
                writeFrame = 0
            }
        }
        return output
    }
}

fileprivate struct BroadcastMicrophoneMonitorSnapshot: Equatable {
    let enabled: Bool
    let running: Bool
    let volume: Float
    let headphonesOnly: Bool
    let route: String
    let outputName: String
    let headphonesConnected: Bool
    let writtenFrames: Int
    let droppedFrames: Int
    let writtenBuffers: Int
    let droppedBuffers: Int
    let estimatedLatencyMs: Int
    let latencySource: String
    let lastError: String
    let lifecycleEventCount: Int
    let routeChangeCount: Int
    let interruptionCount: Int
    let recoveryCount: Int
    let recoveryFailureCount: Int
    let lastRecoveryReason: String
    let lastRecoveryAt: Double
    let suspended: Bool
}

fileprivate struct BroadcastAudioLevelMeasurement: Equatable {
    let rmsLevel: Float
    let peakLevel: Float
    let sampleCount: Int
    let clippedSampleCount: Int
    let updatedAt: Double

    init(
        samples: [Float],
        levelGain: Float = 1,
        clippingGain: Float? = nil,
        clippedSampleCount: Int? = nil
    ) {
        var sumOfSquares = 0.0
        var peakLevel: Float = 0
        var measuredClippedSampleCount = 0
        let effectiveClippingGain = clippingGain ?? levelGain

        for sample in samples {
            let levelSample = sample * levelGain
            let magnitude: Float
            if levelSample.isFinite {
                magnitude = Swift.min(Float(1), abs(levelSample))
            } else {
                magnitude = 1
            }
            sumOfSquares += Double(magnitude) * Double(magnitude)
            peakLevel = Swift.max(peakLevel, magnitude)

            if clippedSampleCount == nil {
                let clippingSample = sample * effectiveClippingGain
                if !clippingSample.isFinite || abs(clippingSample) >= 1 {
                    measuredClippedSampleCount += 1
                }
            }
        }

        let rmsLevel = samples.isEmpty
            ? 0
            : Float(sqrt(sumOfSquares / Double(samples.count)))
        self.rmsLevel = Swift.min(Float(1), Swift.max(Float(0), rmsLevel))
        self.peakLevel = Swift.min(Float(1), Swift.max(Float(0), peakLevel))
        sampleCount = samples.count
        self.clippedSampleCount = clippedSampleCount ?? measuredClippedSampleCount
        updatedAt = samples.isEmpty ? 0 : Date().timeIntervalSince1970 * 1000
    }

    init(
        rmsLevel: Float,
        peakLevel: Float,
        sampleCount: Int,
        clippedSampleCount: Int,
        updatedAt: Double
    ) {
        self.rmsLevel = Swift.min(Float(1), Swift.max(Float(0), rmsLevel))
        self.peakLevel = Swift.min(Float(1), Swift.max(Float(0), peakLevel))
        self.sampleCount = sampleCount
        self.clippedSampleCount = clippedSampleCount
        self.updatedAt = updatedAt
    }
}

fileprivate struct BroadcastAudioLevelWindow: Equatable {
    private static let durationMs = 1_000.0

    private var startedAt: Double?
    private var lastMeasurementAt: Double?
    private var weightedSquareSum = 0.0
    private var peakLevel: Float = 0
    private var sampleCount = 0
    private var clippedSampleCount = 0

    mutating func append(_ measurement: BroadcastAudioLevelMeasurement) -> BroadcastAudioLevelMeasurement? {
        guard measurement.sampleCount > 0 else {
            return nil
        }

        if let startedAt, measurement.updatedAt - startedAt >= Self.durationMs {
            let completedMeasurement = makeMeasurement()
            reset()
            accumulate(measurement)
            return completedMeasurement
        }

        accumulate(measurement)
        return nil
    }

    private mutating func accumulate(_ measurement: BroadcastAudioLevelMeasurement) {
        if startedAt == nil {
            startedAt = measurement.updatedAt
        }
        lastMeasurementAt = measurement.updatedAt
        let rmsLevel = Double(measurement.rmsLevel)
        weightedSquareSum += rmsLevel * rmsLevel * Double(measurement.sampleCount)
        peakLevel = Swift.max(peakLevel, measurement.peakLevel)
        sampleCount += measurement.sampleCount
        clippedSampleCount += measurement.clippedSampleCount
    }

    private func makeMeasurement() -> BroadcastAudioLevelMeasurement {
        let rmsLevel = sampleCount > 0
            ? Float(sqrt(weightedSquareSum / Double(sampleCount)))
            : 0
        return BroadcastAudioLevelMeasurement(
            rmsLevel: rmsLevel,
            peakLevel: peakLevel,
            sampleCount: sampleCount,
            clippedSampleCount: clippedSampleCount,
            updatedAt: lastMeasurementAt ?? 0
        )
    }

    private mutating func reset() {
        startedAt = nil
        lastMeasurementAt = nil
        weightedSquareSum = 0
        peakLevel = 0
        sampleCount = 0
        clippedSampleCount = 0
    }
}

struct BroadcastAudioEncoderStats: Equatable {
    private(set) var encodedFrames: Int = 0
    private(set) var appFrames: Int = 0
    private(set) var microphoneFrames: Int = 0
    private(set) var mixedFrames: Int = 0
    private(set) var encodedBytes: Int = 0
    private(set) var sampleRate: Double = 0
    private(set) var channelCount: Int = 0
    private(set) var lastPresentationTimeSeconds: Double = 0
    private(set) var lastStatus: Int32 = 0
    private(set) var failureCount: Int = 0
    private(set) var encoderInstanceID = ""
    private(set) var outputEncoderInstanceID = ""
    private(set) var recoveryAttemptCount = 0
    private(set) var recoverySuccessCount = 0
    private(set) var recoveryFailureCount = 0
    private(set) var recoverySuppressedInputBufferCount = 0
    private(set) var recoveryDroppedInputFrameCount = 0
    private(set) var recoveryDiscardedQueuedFrameCount = 0
    private(set) var recoveryConsecutiveFailureCount = 0
    private(set) var recoveryPending = false
    private(set) var recoveryRetryAfterMs = 0
    private(set) var recoveryLastStatus: Int32 = 0
    private(set) var recoveryLastReason = ""
    private(set) var recoveryLastRecoveryAt: Double = 0
    private(set) var micEffectsEnabled = false
    private(set) var micEffectsPresetId = "clean"
    private(set) var micEffectsInputGainDb: Float = 0
    private(set) var micEffectsNoiseGateDb: Float = -60
    private(set) var micEffectsCompression: Float = 0.15
    private(set) var micEffectsDuckingEnabled = false
    private(set) var micEffectsDuckingThresholdDb: Float = -32
    private(set) var micEffectsDuckingAttenuationDb: Float = 12
    private(set) var micEffectsDuckingAttackMs: Float = 20
    private(set) var micEffectsDuckingHoldMs: Float = 180
    private(set) var micEffectsDuckingReleaseMs: Float = 350
    private(set) var micEffectsDuckingSupported = true
    private(set) var micEffectsDuckingActive = false
    private(set) var micEffectsDuckedFrames = 0
    private(set) var micEffectsDuckingCurrentGain: Float = 1
    private(set) var micEffectsMaximumDuckingReductionDb: Float = 0
    private(set) var micEffectsDuckingBackend = "ios-replaykit-mixer"
    private(set) var micEffectsCompressorAdvancedEnabled = false
    private(set) var micEffectsCompressorThresholdDb: Float = -12
    private(set) var micEffectsCompressorRatio: Float = 4
    private(set) var micEffectsCompressorKneeDb: Float = 6
    private(set) var micEffectsCompressorAttackMs: Float = 8
    private(set) var micEffectsCompressorReleaseMs: Float = 120
    private(set) var micEffectsCompressorMakeupGainDb: Float = 0
    private(set) var micEffectsEqLowDb: Float = 0
    private(set) var micEffectsEqMidDb: Float = 0
    private(set) var micEffectsEqHighDb: Float = 0
    private(set) var micEffectsVoicePitchSemitones: Float = 0
    private(set) var micEffectsReverbMix: Float = 0
    private(set) var micEffectsProcessedFrames = 0
    private(set) var micEffectsProcessedSamples = 0
    private(set) var micEffectsGatedSamples = 0
    private(set) var micEffectsCompressedSamples = 0
    private(set) var micEffectsMaximumCompressorGainReductionDb: Float = 0
    private(set) var micEffectsLimitedSamples = 0
    private(set) var micEffectsAlgorithmicLatencyFrames = 0
    private(set) var micEffectsAlgorithmicLatencyMs = 0
    private(set) var micEffectsAlignmentWarmupFrames = 0
    private(set) var micEffectsAppAudioAligned = false
    private(set) var micEffectsTimestampAdjusted = false
    private(set) var micEffectsVoicePitchEngineRequested = "legacy"
    private(set) var micEffectsVoicePitchEngineActive = "legacy"
    private(set) var micEffectsVoicePitchEngineFallbackReason = ""
    private(set) var micEffectsVoicePitchEngineFailureCount = 0
    private(set) var monitorEnabled = false
    private(set) var monitorRunning = false
    private(set) var monitorVolume: Float = 0
    private(set) var monitorHeadphonesOnly = true
    private(set) var monitorRoute = "unknown"
    private(set) var monitorOutputName = "Unknown"
    private(set) var monitorHeadphonesConnected = false
    private(set) var monitorWrittenFrames = 0
    private(set) var monitorDroppedFrames = 0
    private(set) var monitorWrittenBuffers = 0
    private(set) var monitorDroppedBuffers = 0
    private(set) var monitorEstimatedLatencyMs = 0
    private(set) var monitorLatencySource = ""
    private(set) var monitorLastError = ""
    private(set) var monitorLifecycleEventCount = 0
    private(set) var monitorRouteChangeCount = 0
    private(set) var monitorInterruptionCount = 0
    private(set) var monitorRecoveryCount = 0
    private(set) var monitorRecoveryFailureCount = 0
    private(set) var monitorLastRecoveryReason = ""
    private(set) var monitorLastRecoveryAt: Double = 0
    private(set) var monitorSuspended = false
    private(set) var micRmsLevel: Float = 0
    private(set) var micPeakLevel: Float = 0
    private(set) var micSampleCount = 0
    private(set) var micClippedSampleCount = 0
    private(set) var micLevelUpdatedAt: Double = 0
    private(set) var appAudioRmsLevel: Float = 0
    private(set) var appAudioPeakLevel: Float = 0
    private(set) var appAudioSampleCount = 0
    private(set) var appAudioClippedSampleCount = 0
    private(set) var appAudioLevelUpdatedAt: Double = 0
    private(set) var mixedAudioRmsLevel: Float = 0
    private(set) var mixedAudioPeakLevel: Float = 0
    private(set) var mixedAudioSampleCount = 0
    private(set) var mixedAudioClippedSampleCount = 0
    private(set) var mixedAudioLevelUpdatedAt: Double = 0
    private var micLevelWindow = BroadcastAudioLevelWindow()
    private var appAudioLevelWindow = BroadcastAudioLevelWindow()
    private var mixedAudioLevelWindow = BroadcastAudioLevelWindow()

    var activeEncoderInstanceVerified: Bool {
        !encoderInstanceID.isEmpty &&
            outputEncoderInstanceID == encoderInstanceID &&
            encodedFrames > 0 &&
            failureCount == 0 &&
            sampleRate.isFinite &&
            sampleRate > 0 &&
            channelCount > 0
    }

    mutating func configureActiveEncoder(instanceID: String) {
        encoderInstanceID = instanceID
        outputEncoderInstanceID = ""
    }

    mutating func configureMicEffects(_ configuration: BroadcastMicEffectsConfiguration) {
        micEffectsEnabled = configuration.enabled
        micEffectsPresetId = configuration.presetId
        micEffectsInputGainDb = configuration.inputGainDb
        micEffectsNoiseGateDb = configuration.noiseGateDb
        micEffectsCompression = configuration.compression
        micEffectsDuckingEnabled = configuration.duckingEnabled
        micEffectsDuckingThresholdDb = configuration.duckingThresholdDb
        micEffectsDuckingAttenuationDb = configuration.duckingAttenuationDb
        micEffectsDuckingAttackMs = configuration.duckingAttackMs
        micEffectsDuckingHoldMs = configuration.duckingHoldMs
        micEffectsDuckingReleaseMs = configuration.duckingReleaseMs
        micEffectsDuckingSupported = true
        micEffectsDuckingActive = false
        micEffectsDuckedFrames = 0
        micEffectsDuckingCurrentGain = 1
        micEffectsMaximumDuckingReductionDb = 0
        micEffectsDuckingBackend = "ios-replaykit-mixer"
        micEffectsCompressorAdvancedEnabled = configuration.compressorAdvancedEnabled
        micEffectsCompressorThresholdDb = configuration.compressorThresholdDb
        micEffectsCompressorRatio = configuration.compressorRatio
        micEffectsCompressorKneeDb = configuration.compressorKneeDb
        micEffectsCompressorAttackMs = configuration.compressorAttackMs
        micEffectsCompressorReleaseMs = configuration.compressorReleaseMs
        micEffectsCompressorMakeupGainDb = configuration.compressorMakeupGainDb
        micEffectsEqLowDb = configuration.eqLowDb
        micEffectsEqMidDb = configuration.eqMidDb
        micEffectsEqHighDb = configuration.eqHighDb
        micEffectsVoicePitchSemitones = configuration.voicePitchSemitones
        micEffectsReverbMix = configuration.reverbMix
        micEffectsProcessedFrames = 0
        micEffectsProcessedSamples = 0
        micEffectsGatedSamples = 0
        micEffectsCompressedSamples = 0
        micEffectsMaximumCompressorGainReductionDb = 0
        micEffectsLimitedSamples = 0
        micEffectsAlgorithmicLatencyFrames = 0
        micEffectsAlgorithmicLatencyMs = 0
        micEffectsAlignmentWarmupFrames = 0
        micEffectsAppAudioAligned = false
        micEffectsTimestampAdjusted = false
        monitorEnabled = configuration.monitorEnabled
        monitorRunning = false
        monitorVolume = configuration.monitorVolume
        monitorHeadphonesOnly = configuration.monitorHeadphonesOnly
        monitorRoute = "unknown"
        monitorOutputName = "Unknown"
        monitorHeadphonesConnected = false
        monitorWrittenFrames = 0
        monitorDroppedFrames = 0
        monitorWrittenBuffers = 0
        monitorDroppedBuffers = 0
        monitorEstimatedLatencyMs = 0
        monitorLatencySource = ""
        monitorLastError = ""
        monitorLifecycleEventCount = 0
        monitorRouteChangeCount = 0
        monitorInterruptionCount = 0
        monitorRecoveryCount = 0
        monitorRecoveryFailureCount = 0
        monitorLastRecoveryReason = ""
        monitorLastRecoveryAt = 0
        monitorSuspended = false
        let voicePitchEngineResolution = BroadcastMicEffectsConfiguration.initialVoicePitchEngineResolution(
            requested: configuration.voicePitchEngine,
            signalsmithCompiled: BroadcastMicEffectsConfiguration.voicePitchSignalsmithCompiled
        )
        micEffectsVoicePitchEngineRequested = configuration.voicePitchEngine
        micEffectsVoicePitchEngineActive = voicePitchEngineResolution.active
        micEffectsVoicePitchEngineFallbackReason = voicePitchEngineResolution.fallbackReason
        micEffectsVoicePitchEngineFailureCount = 0
    }

    mutating func updateMicEffectsConfiguration(_ configuration: BroadcastMicEffectsConfiguration) {
        micEffectsEnabled = configuration.enabled
        micEffectsPresetId = configuration.presetId
        micEffectsInputGainDb = configuration.inputGainDb
        micEffectsNoiseGateDb = configuration.noiseGateDb
        micEffectsCompression = configuration.compression
        micEffectsDuckingEnabled = configuration.duckingEnabled
        micEffectsDuckingThresholdDb = configuration.duckingThresholdDb
        micEffectsDuckingAttenuationDb = configuration.duckingAttenuationDb
        micEffectsDuckingAttackMs = configuration.duckingAttackMs
        micEffectsDuckingHoldMs = configuration.duckingHoldMs
        micEffectsDuckingReleaseMs = configuration.duckingReleaseMs
        micEffectsDuckingSupported = true
        micEffectsDuckingBackend = "ios-replaykit-mixer"
        if !configuration.duckingEnabled || configuration.duckingAttenuationDb <= 0 {
            micEffectsDuckingActive = false
            micEffectsDuckingCurrentGain = 1
        }
        micEffectsCompressorAdvancedEnabled = configuration.compressorAdvancedEnabled
        micEffectsCompressorThresholdDb = configuration.compressorThresholdDb
        micEffectsCompressorRatio = configuration.compressorRatio
        micEffectsCompressorKneeDb = configuration.compressorKneeDb
        micEffectsCompressorAttackMs = configuration.compressorAttackMs
        micEffectsCompressorReleaseMs = configuration.compressorReleaseMs
        micEffectsCompressorMakeupGainDb = configuration.compressorMakeupGainDb
        micEffectsEqLowDb = configuration.eqLowDb
        micEffectsEqMidDb = configuration.eqMidDb
        micEffectsEqHighDb = configuration.eqHighDb
        micEffectsVoicePitchSemitones = configuration.voicePitchSemitones
        micEffectsReverbMix = configuration.reverbMix
        micEffectsAlgorithmicLatencyFrames = 0
        micEffectsAlgorithmicLatencyMs = 0
        micEffectsAlignmentWarmupFrames = 0
        micEffectsAppAudioAligned = false
        micEffectsTimestampAdjusted = false
        monitorEnabled = configuration.monitorEnabled
        monitorVolume = configuration.monitorVolume
        monitorHeadphonesOnly = configuration.monitorHeadphonesOnly
        if !configuration.monitorEnabled || configuration.monitorVolume <= 0 {
            monitorRunning = false
            monitorEstimatedLatencyMs = 0
            monitorLatencySource = ""
        }
        micEffectsVoicePitchEngineRequested = configuration.voicePitchEngine
    }

    mutating func recordVoicePitchEngineResolution(active: String, fallbackReason: String) {
        micEffectsVoicePitchEngineActive = active
        micEffectsVoicePitchEngineFallbackReason = fallbackReason
    }

    mutating func recordVoicePitchEngineFailures(_ count: Int) {
        let maximumFailureCount = 2_147_483_647
        guard count > 0 else {
            return
        }
        micEffectsVoicePitchEngineFailureCount = count >= maximumFailureCount - micEffectsVoicePitchEngineFailureCount
            ? maximumFailureCount
            : micEffectsVoicePitchEngineFailureCount + count
    }

    fileprivate mutating func recordDucking(
        active: Bool,
        duckedFrames: Int,
        currentGain: Float,
        maximumReductionDb: Float
    ) {
        let resolvedGain = currentGain.isFinite ? min(1, max(0, currentGain)) : 1
        micEffectsDuckingActive = active && resolvedGain < 1
        micEffectsDuckedFrames = max(0, duckedFrames)
        micEffectsDuckingCurrentGain = resolvedGain
        if maximumReductionDb.isFinite {
            micEffectsMaximumDuckingReductionDb = max(
                micEffectsMaximumDuckingReductionDb,
                min(24, max(0, maximumReductionDb))
            )
        }
    }

    mutating func record(_ frame: BroadcastEncodedAudioFrame) {
        encodedFrames += 1
        switch frame.source {
        case .app:
            appFrames += 1
        case .microphone:
            microphoneFrames += 1
        case .mixed:
            mixedFrames += 1
        }
        encodedBytes += frame.byteCount
        sampleRate = frame.sampleRate
        channelCount = frame.channelCount
        lastPresentationTimeSeconds = frame.presentationTimeSeconds
        outputEncoderInstanceID = frame.encoderInstanceID
    }

    fileprivate mutating func recordMicrophoneProcessing(
        _ result: BroadcastMicrophoneProcessingResult,
        sampleRate: Double
    ) {
        guard result.applied else {
            return
        }
        micEffectsProcessedFrames += 1
        micEffectsProcessedSamples += result.samples.count
        micEffectsGatedSamples += result.gatedSamples
        micEffectsCompressedSamples += result.compressedSamples
        micEffectsMaximumCompressorGainReductionDb = max(
            micEffectsMaximumCompressorGainReductionDb,
            result.maximumCompressorGainReductionDb
        )
        micEffectsLimitedSamples += result.limitedSamples
        micEffectsAlgorithmicLatencyFrames = result.algorithmicLatencyFrames
        micEffectsAlgorithmicLatencyMs = sampleRate.isFinite && sampleRate > 0
            ? Int((Double(result.algorithmicLatencyFrames) * 1_000 / sampleRate).rounded())
            : 0
        micEffectsAlignmentWarmupFrames = result.alignmentWarmupFrames
        micEffectsAppAudioAligned = result.algorithmicLatencyFrames > 0 && result.alignmentReady
        if !micEffectsAppAudioAligned {
            micEffectsTimestampAdjusted = false
        }
    }

    fileprivate mutating func recordPitchTimestampAdjustment(
        latencyFrames: Int,
        alignmentReady: Bool
    ) {
        if latencyFrames > 0, alignmentReady {
            micEffectsTimestampAdjusted = true
        }
    }

    fileprivate mutating func recordMicrophoneMonitor(_ snapshot: BroadcastMicrophoneMonitorSnapshot) {
        monitorEnabled = snapshot.enabled
        monitorRunning = snapshot.running
        monitorVolume = snapshot.volume
        monitorHeadphonesOnly = snapshot.headphonesOnly
        monitorRoute = snapshot.route
        monitorOutputName = snapshot.outputName
        monitorHeadphonesConnected = snapshot.headphonesConnected
        monitorWrittenFrames = snapshot.writtenFrames
        monitorDroppedFrames = snapshot.droppedFrames
        monitorWrittenBuffers = snapshot.writtenBuffers
        monitorDroppedBuffers = snapshot.droppedBuffers
        let includesPitchLatency =
            snapshot.running && micEffectsAppAudioAligned && micEffectsAlgorithmicLatencyMs > 0
        monitorEstimatedLatencyMs = snapshot.estimatedLatencyMs + (
            includesPitchLatency ? micEffectsAlgorithmicLatencyMs : 0
        )
        monitorLatencySource = includesPitchLatency
            ? [snapshot.latencySource, "mic-pitch-algorithmic-latency"]
                .filter { !$0.isEmpty }
                .joined(separator: "+")
            : snapshot.latencySource
        monitorLastError = snapshot.lastError
        monitorLifecycleEventCount = snapshot.lifecycleEventCount
        monitorRouteChangeCount = snapshot.routeChangeCount
        monitorInterruptionCount = snapshot.interruptionCount
        monitorRecoveryCount = snapshot.recoveryCount
        monitorRecoveryFailureCount = snapshot.recoveryFailureCount
        monitorLastRecoveryReason = snapshot.lastRecoveryReason
        monitorLastRecoveryAt = snapshot.lastRecoveryAt
        monitorSuspended = snapshot.suspended
    }

    fileprivate mutating func recordMicrophoneLevel(_ measurement: BroadcastAudioLevelMeasurement) {
        guard let completedMeasurement = micLevelWindow.append(measurement) else {
            return
        }
        micRmsLevel = completedMeasurement.rmsLevel
        micPeakLevel = completedMeasurement.peakLevel
        micSampleCount = completedMeasurement.sampleCount
        micClippedSampleCount = completedMeasurement.clippedSampleCount
        micLevelUpdatedAt = completedMeasurement.updatedAt
    }

    fileprivate mutating func recordAppAudioLevel(_ measurement: BroadcastAudioLevelMeasurement) {
        guard let completedMeasurement = appAudioLevelWindow.append(measurement) else {
            return
        }
        appAudioRmsLevel = completedMeasurement.rmsLevel
        appAudioPeakLevel = completedMeasurement.peakLevel
        appAudioSampleCount = completedMeasurement.sampleCount
        appAudioClippedSampleCount = completedMeasurement.clippedSampleCount
        appAudioLevelUpdatedAt = completedMeasurement.updatedAt
    }

    fileprivate mutating func recordMixedAudioLevel(_ measurement: BroadcastAudioLevelMeasurement) {
        guard let completedMeasurement = mixedAudioLevelWindow.append(measurement) else {
            return
        }
        mixedAudioRmsLevel = completedMeasurement.rmsLevel
        mixedAudioPeakLevel = completedMeasurement.peakLevel
        mixedAudioSampleCount = completedMeasurement.sampleCount
        mixedAudioClippedSampleCount = completedMeasurement.clippedSampleCount
        mixedAudioLevelUpdatedAt = completedMeasurement.updatedAt
    }

    mutating func recordStatus(_ status: OSStatus) {
        lastStatus = status
        if status != noErr {
            failureCount += 1
        }
    }

    mutating func recordRecovery(_ snapshot: BroadcastAudioEncoderRecoverySnapshot) {
        recoveryAttemptCount = snapshot.attemptCount
        recoverySuccessCount = snapshot.successCount
        recoveryFailureCount = snapshot.failureCount
        recoverySuppressedInputBufferCount = snapshot.suppressedInputBufferCount
        recoveryDroppedInputFrameCount = snapshot.droppedInputFrameCount
        recoveryDiscardedQueuedFrameCount = snapshot.discardedQueuedFrameCount
        recoveryConsecutiveFailureCount = snapshot.consecutiveFailureCount
        recoveryPending = snapshot.pending
        recoveryRetryAfterMs = snapshot.retryAfterMs
        recoveryLastStatus = snapshot.lastStatus
        recoveryLastReason = snapshot.lastReason
        recoveryLastRecoveryAt = snapshot.lastRecoveryAt
    }

    func asDictionary() -> [String: Any] {
        [
            "backend": "audiotoolbox-aac",
            "encodedFrames": encodedFrames,
            "appFrames": appFrames,
            "microphoneFrames": microphoneFrames,
            "mixedFrames": mixedFrames,
            "encodedBytes": encodedBytes,
            "sampleRate": sampleRate,
            "channelCount": channelCount,
            "lastPresentationTimeSeconds": lastPresentationTimeSeconds,
            "lastStatus": lastStatus,
            "failureCount": failureCount,
            "encoderInstanceId": encoderInstanceID,
            "outputEncoderInstanceId": outputEncoderInstanceID,
            "activeEncoderInstanceVerified": activeEncoderInstanceVerified,
            "recovery": [
                "attemptCount": recoveryAttemptCount,
                "successCount": recoverySuccessCount,
                "failureCount": recoveryFailureCount,
                "suppressedInputBufferCount": recoverySuppressedInputBufferCount,
                "droppedInputFrameCount": recoveryDroppedInputFrameCount,
                "discardedQueuedFrameCount": recoveryDiscardedQueuedFrameCount,
                "consecutiveFailureCount": recoveryConsecutiveFailureCount,
                "pending": recoveryPending,
                "retryAfterMs": recoveryRetryAfterMs,
                "lastStatus": recoveryLastStatus,
                "lastReason": recoveryLastReason,
                "lastRecoveryAt": recoveryLastRecoveryAt
            ],
            "micRmsLevel": micRmsLevel,
            "micPeakLevel": micPeakLevel,
            "micSampleCount": micSampleCount,
            "micClippedSampleCount": micClippedSampleCount,
            "micLevelUpdatedAt": micLevelUpdatedAt,
            "appAudioRmsLevel": appAudioRmsLevel,
            "appAudioPeakLevel": appAudioPeakLevel,
            "appAudioSampleCount": appAudioSampleCount,
            "appAudioClippedSampleCount": appAudioClippedSampleCount,
            "appAudioLevelUpdatedAt": appAudioLevelUpdatedAt,
            "mixedAudioRmsLevel": mixedAudioRmsLevel,
            "mixedAudioPeakLevel": mixedAudioPeakLevel,
            "mixedAudioSampleCount": mixedAudioSampleCount,
            "mixedAudioClippedSampleCount": mixedAudioClippedSampleCount,
            "mixedAudioLevelUpdatedAt": mixedAudioLevelUpdatedAt,
            "micEffects": [
                "settingsReported": true,
                "enabled": micEffectsEnabled,
                "presetId": micEffectsPresetId,
                "inputGainDb": micEffectsInputGainDb,
                "noiseGateDb": micEffectsNoiseGateDb,
                "compression": micEffectsCompression,
                "duckingEnabled": micEffectsDuckingEnabled,
                "duckingThresholdDb": micEffectsDuckingThresholdDb,
                "duckingAttenuationDb": micEffectsDuckingAttenuationDb,
                "duckingAttackMs": micEffectsDuckingAttackMs,
                "duckingHoldMs": micEffectsDuckingHoldMs,
                "duckingReleaseMs": micEffectsDuckingReleaseMs,
                "duckingSupported": micEffectsDuckingSupported,
                "duckingActive": micEffectsDuckingActive,
                "duckedFrames": micEffectsDuckedFrames,
                "duckingCurrentGain": micEffectsDuckingCurrentGain,
                "maximumDuckingReductionDb": micEffectsMaximumDuckingReductionDb,
                "duckingBackend": micEffectsDuckingBackend,
                "compressorAdvancedEnabled": micEffectsCompressorAdvancedEnabled,
                "compressorThresholdDb": micEffectsCompressorThresholdDb,
                "compressorRatio": micEffectsCompressorRatio,
                "compressorKneeDb": micEffectsCompressorKneeDb,
                "compressorAttackMs": micEffectsCompressorAttackMs,
                "compressorReleaseMs": micEffectsCompressorReleaseMs,
                "compressorMakeupGainDb": micEffectsCompressorMakeupGainDb,
                "eqLowDb": micEffectsEqLowDb,
                "eqMidDb": micEffectsEqMidDb,
                "eqHighDb": micEffectsEqHighDb,
                "voicePitchSemitones": micEffectsVoicePitchSemitones,
                "reverbMix": micEffectsReverbMix,
                "processedFrames": micEffectsProcessedFrames,
                "processedSamples": micEffectsProcessedSamples,
                "gatedSamples": micEffectsGatedSamples,
                "compressedSamples": micEffectsCompressedSamples,
                "maximumCompressorGainReductionDb": micEffectsMaximumCompressorGainReductionDb,
                "limitedSamples": micEffectsLimitedSamples,
                "algorithmicLatencyFrames": micEffectsAlgorithmicLatencyFrames,
                "algorithmicLatencyMs": micEffectsAlgorithmicLatencyMs,
                "alignmentWarmupFrames": micEffectsAlignmentWarmupFrames,
                "appAudioAligned": micEffectsAppAudioAligned,
                "timestampAdjusted": micEffectsTimestampAdjusted,
                "voicePitchEngineRequested": micEffectsVoicePitchEngineRequested,
                "voicePitchEngineActive": micEffectsVoicePitchEngineActive,
                "voicePitchEngineFallbackReason": micEffectsVoicePitchEngineFallbackReason,
                "voicePitchEngineFailureCount": micEffectsVoicePitchEngineFailureCount,
                "monitor": [
                    "enabled": monitorEnabled,
                    "running": monitorRunning,
                    "volume": monitorVolume,
                    "headphonesOnly": monitorHeadphonesOnly,
                    "route": monitorRoute,
                    "outputName": monitorOutputName,
                    "headphonesConnected": monitorHeadphonesConnected,
                    "writtenFrames": monitorWrittenFrames,
                    "droppedFrames": monitorDroppedFrames,
                    "writtenBuffers": monitorWrittenBuffers,
                    "droppedBuffers": monitorDroppedBuffers,
                    "estimatedLatencyMs": monitorEstimatedLatencyMs,
                    "latencySource": monitorLatencySource,
                    "lastError": monitorLastError,
                    "lifecycleEventCount": monitorLifecycleEventCount,
                    "routeChangeCount": monitorRouteChangeCount,
                    "interruptionCount": monitorInterruptionCount,
                    "recoveryCount": monitorRecoveryCount,
                    "recoveryFailureCount": monitorRecoveryFailureCount,
                    "lastRecoveryReason": monitorLastRecoveryReason,
                    "lastRecoveryAt": monitorLastRecoveryAt,
                    "suspended": monitorSuspended
                ]
            ]
        ]
    }
}

enum BroadcastRTMPPublisherState: String, Equatable {
    case idle
    case connecting
    case handshaking
    case publishing
    case published
    case reconnecting
    case stopped
    case failed
}

struct BroadcastRTMPPublisherStats: Equatable {
    private(set) var state: BroadcastRTMPPublisherState = .idle
    private(set) var publishGeneration: Int = 0
    private(set) var currentPublishVideoMessagesSent: Int = 0
    private(set) var currentPublishAudioMessagesSent: Int = 0
    private(set) var videoMessagesSent: Int = 0
    private(set) var videoBytesSent: Int = 0
    private(set) var droppedVideoFrames: Int = 0
    private(set) var audioMessagesSent: Int = 0
    private(set) var audioBytesSent: Int = 0
    private(set) var droppedAudioFrames: Int = 0
    private(set) var bytesWritten: Int = 0
    private(set) var inboundBytesRead: Int = 0
    private(set) var currentConnectionInboundBytesRead: Int = 0
    private(set) var connectionGeneration: Int = 0
    private(set) var inboundChunkSize: Int = 128
    private(set) var acknowledgementWindowSize: UInt32 = 0
    private(set) var peerBandwidthWindowSize: UInt32 = 0
    private(set) var peerBandwidthLimitType: UInt8 = 0
    private(set) var acknowledgementsSent: Int = 0
    private(set) var lastAcknowledgementSequence: UInt32 = 0
    private(set) var pingRequestsReceived: Int = 0
    private(set) var pingResponsesSent: Int = 0
    private(set) var postPublishReceivePumpStarts: Int = 0
    private(set) var streamId: Int = 0
    private(set) var lastTimestampMs: Int = 0
    private(set) var reconnectAttempts: Int = 0
    private(set) var cumulativeReconnectCount: Int = 0
    private(set) var nextReconnectDelayMs: Int = 0
    private(set) var networkWaitActive = false
    private(set) var networkWaitDurationMs: Int = 0
    private(set) var networkRecoveryCount: Int = 0
    private var networkWaitStartedAtMs: Double = 0
    private(set) var cacheSize: Int = 0
    private(set) var itemsInCache: Int = 0
    private(set) var queuedBytes: Int = 0
    private(set) var maxItemsInCache: Int = 0
    private(set) var maxQueuedBytes: Int = 0
    private(set) var oldestQueuedAgeMs: Int = 0
    private(set) var congested = false
    private(set) var lastError: String = ""
    private var mediaTimestampTracker = BroadcastMediaTimestampTracker()

    mutating func updateState(_ nextState: BroadcastRTMPPublisherState) {
        if nextState == .stopped {
            finishNetworkWait(countRecovery: false)
        }
        state = nextState
        if nextState != .failed {
            lastError = ""
        }
    }

    mutating func recordPublishedStream(_ nextStreamId: Int) {
        streamId = nextStreamId
        publishGeneration += 1
        currentPublishVideoMessagesSent = 0
        currentPublishAudioMessagesSent = 0
        mediaTimestampTracker.startGeneration()
        state = .published
    }

    mutating func recordVideoMessage(bytes: Int, timestampMs: Int) {
        videoMessagesSent += 1
        currentPublishVideoMessagesSent += 1
        videoBytesSent += bytes
        lastTimestampMs = timestampMs
        _ = mediaTimestampTracker.recordVideo(timestampMs: timestampMs)
    }

    mutating func recordAudioMessage(bytes: Int, timestampMs: Int) {
        audioMessagesSent += 1
        currentPublishAudioMessagesSent += 1
        audioBytesSent += bytes
        lastTimestampMs = timestampMs
        _ = mediaTimestampTracker.recordAudio(timestampMs: timestampMs)
    }

    mutating func recordDroppedVideoFrame() {
        droppedVideoFrames += 1
    }

    mutating func recordDroppedAudioFrame() {
        droppedAudioFrames += 1
    }

    mutating func recordReconnectScheduled(_ attempt: Int, delayMs: Int, reason: String) {
        state = .reconnecting
        nextReconnectDelayMs = delayMs
        lastError = reason
    }

    mutating func recordReconnectAttemptStarted(
        _ attempt: Int,
        cumulativeCount: Int,
        reason: String
    ) {
        state = .reconnecting
        reconnectAttempts = attempt
        cumulativeReconnectCount = max(cumulativeReconnectCount, cumulativeCount)
        nextReconnectDelayMs = 0
        lastError = reason
    }

    mutating func recordWaitingForNetwork(reason: String) {
        state = .reconnecting
        nextReconnectDelayMs = 0
        lastError = reason
        if !networkWaitActive {
            networkWaitActive = true
            networkWaitStartedAtMs = Date().timeIntervalSince1970 * 1_000
        }
    }

    mutating func recordNetworkRecovery() {
        finishNetworkWait(countRecovery: true)
    }

    mutating func recordReconnectSuccess() {
        reconnectAttempts = 0
        nextReconnectDelayMs = 0
        lastError = ""
    }

    mutating func recordBytesWritten(_ count: Int) {
        bytesWritten += count
    }

    mutating func recordConnectionGeneration(_ generation: Int) {
        connectionGeneration = generation
        currentConnectionInboundBytesRead = 0
        inboundChunkSize = 128
        acknowledgementWindowSize = 0
        peerBandwidthWindowSize = 0
        peerBandwidthLimitType = 0
    }

    mutating func recordInboundBytes(_ count: Int) {
        let safeCount = max(0, count)
        inboundBytesRead += safeCount
        currentConnectionInboundBytesRead += safeCount
    }

    mutating func recordInboundChunkSize(_ size: Int) {
        inboundChunkSize = max(1, size)
    }

    mutating func recordAcknowledgementWindowSize(_ size: UInt32) {
        acknowledgementWindowSize = size
    }

    mutating func recordPeerBandwidth(windowSize: UInt32, limitType: UInt8) {
        peerBandwidthWindowSize = windowSize
        peerBandwidthLimitType = limitType
    }

    mutating func recordAcknowledgementSent(sequence: UInt32) {
        acknowledgementsSent += 1
        lastAcknowledgementSequence = sequence
    }

    mutating func recordPingRequest() {
        pingRequestsReceived += 1
    }

    mutating func recordPingResponse() {
        pingResponsesSent += 1
    }

    mutating func recordPostPublishReceivePumpStart() {
        postPublishReceivePumpStarts += 1
    }

    mutating func recordQueue(
        capacity: Int,
        items: Int,
        bytes: Int,
        oldestAgeMs: Int,
        congested: Bool
    ) {
        cacheSize = max(0, capacity)
        itemsInCache = max(0, items)
        queuedBytes = max(0, bytes)
        maxItemsInCache = max(maxItemsInCache, itemsInCache)
        maxQueuedBytes = max(maxQueuedBytes, queuedBytes)
        oldestQueuedAgeMs = max(0, oldestAgeMs)
        self.congested = congested
    }

    mutating func fail(_ message: String) {
        finishNetworkWait(countRecovery: false)
        state = .failed
        lastError = message
    }

    func asDictionary() -> [String: Any] {
        [
            "state": state.rawValue,
            "publishGeneration": publishGeneration,
            "currentPublishVideoMessagesSent": currentPublishVideoMessagesSent,
            "currentPublishAudioMessagesSent": currentPublishAudioMessagesSent,
            "videoMessagesSent": videoMessagesSent,
            "videoBytesSent": videoBytesSent,
            "droppedVideoFrames": droppedVideoFrames,
            "audioMessagesSent": audioMessagesSent,
            "audioBytesSent": audioBytesSent,
            "droppedAudioFrames": droppedAudioFrames,
            "bytesWritten": bytesWritten,
            "inboundBytesRead": inboundBytesRead,
            "currentConnectionInboundBytesRead": currentConnectionInboundBytesRead,
            "connectionGeneration": connectionGeneration,
            "inboundChunkSize": inboundChunkSize,
            "acknowledgementWindowSize": acknowledgementWindowSize,
            "peerBandwidthWindowSize": peerBandwidthWindowSize,
            "peerBandwidthLimitType": peerBandwidthLimitType,
            "acknowledgementsSent": acknowledgementsSent,
            "lastAcknowledgementSequence": lastAcknowledgementSequence,
            "pingRequestsReceived": pingRequestsReceived,
            "pingResponsesSent": pingResponsesSent,
            "postPublishReceivePumpStarts": postPublishReceivePumpStarts,
            "streamId": streamId,
            "lastTimestampMs": lastTimestampMs,
            "reconnectAttempts": reconnectAttempts,
            "cumulativeReconnectCount": cumulativeReconnectCount,
            "nextReconnectDelayMs": nextReconnectDelayMs,
            "networkWaitActive": networkWaitActive,
            "networkWaitDurationMs": effectiveNetworkWaitDurationMs,
            "networkRecoveryCount": networkRecoveryCount,
            "cacheSize": cacheSize,
            "itemsInCache": itemsInCache,
            "queuedBytes": queuedBytes,
            "maxItemsInCache": maxItemsInCache,
            "maxQueuedBytes": maxQueuedBytes,
            "oldestQueuedAgeMs": oldestQueuedAgeMs,
            "congested": congested,
            "avSync": mediaTimestampTracker.snapshot().asDictionary(),
            "lastError": lastError
        ]
    }

    private var effectiveNetworkWaitDurationMs: Int {
        guard networkWaitActive else {
            return networkWaitDurationMs
        }
        let now = Date().timeIntervalSince1970 * 1_000
        return networkWaitDurationMs + max(0, Int(now - networkWaitStartedAtMs))
    }

    private mutating func finishNetworkWait(countRecovery: Bool) {
        guard networkWaitActive else {
            return
        }
        let now = Date().timeIntervalSince1970 * 1_000
        networkWaitDurationMs += max(0, Int(now - networkWaitStartedAtMs))
        networkWaitStartedAtMs = 0
        networkWaitActive = false
        if countRecovery {
            networkRecoveryCount += 1
        }
    }
}

enum BroadcastRTMPPublisherError: LocalizedError {
    case invalidPublishURL
    case connectionFailed(String)
    case connectionTimeout
    case readTimeout(Int)
    case writeTimeout
    case writeFailed(String)
    case peerAcknowledgementTimeout(unacknowledgedBytes: UInt64, windowSize: UInt32)
    case controlResponseQueueOverflow
    case handshakeFailed
    case commandRejected(String)
    case createStreamFailed
    case publisherStopped

    var errorDescription: String? {
        switch self {
        case .invalidPublishURL:
            return "RTMP publish URL must include host, application path, and stream name"
        case .connectionFailed(let message):
            return "RTMP connection failed: \(message)"
        case .connectionTimeout:
            return "RTMP connection timed out"
        case .readTimeout(let count):
            return "RTMP read timed out while waiting for \(count) bytes"
        case .writeTimeout:
            return "RTMP write timed out"
        case .writeFailed(let message):
            return "RTMP write failed: \(message)"
        case .peerAcknowledgementTimeout(let unacknowledgedBytes, let windowSize):
            return "RTMP peer acknowledgement timed out with \(unacknowledgedBytes) unacknowledged bytes in a \(windowSize)-byte window"
        case .controlResponseQueueOverflow:
            return "RTMP control response queue exceeded its bounded capacity"
        case .handshakeFailed:
            return "RTMP handshake failed"
        case .commandRejected(let message):
            return "RTMP command was rejected: \(message)"
        case .createStreamFailed:
            return "RTMP createStream did not return a valid stream id"
        case .publisherStopped:
            return "RTMP publisher is stopped"
        }
    }
}

private struct RTMPPublishTarget {
    let host: String
    let port: UInt16
    let scheme: String
    let appName: String
    let streamName: String
    let tcURL: String

    init(url: URL) throws {
        guard
            let host = url.host,
            let scheme = url.scheme?.lowercased(),
            scheme == "rtmp" || scheme == "rtmps"
        else {
            throw BroadcastRTMPPublisherError.invalidPublishURL
        }

        let segments = url.path.split(separator: "/").map(String.init)
        guard segments.count >= 2 else {
            throw BroadcastRTMPPublisherError.invalidPublishURL
        }

        self.host = host
        port = UInt16(url.port ?? (scheme == "rtmps" ? 443 : 1935))
        self.scheme = scheme
        appName = segments.dropLast().joined(separator: "/")
        if let query = url.query, !query.isEmpty {
            streamName = "\(segments.last ?? "")?\(query)"
        } else {
            streamName = segments.last ?? ""
        }

        let explicitPort = url.port.map { ":\($0)" } ?? ""
        tcURL = "\(scheme)://\(host)\(explicitPort)/\(appName)"
    }
}

private enum RTMPAMF0Value: Equatable {
    case number(Double)
    case bool(Bool)
    case string(String)
    case object([String: RTMPAMF0Value])
    case null
    case unsupported
}

private struct RTMPMessage {
    let typeId: UInt8
    let streamId: UInt32
    let timestamp: Int
    let payload: Data
}

private struct RTMPIncomingChunk {
    var timestamp: UInt32 = 0
    var timestampDelta: UInt32 = 0
    var extendedTimestampValue: UInt32?
    var messageLength: Int = 0
    var typeId: UInt8 = 0
    var streamId: UInt32 = 0
    var payload = Data()
    var messageInProgress = false
    var usesExtendedTimestamp = false
}

private struct RTMPChunkParserState {
    enum ParserError: LocalizedError {
        case invalidMessageHeader(format: UInt8, byteCount: Int)
        case missingPreviousHeader(chunkStreamId: Int)
        case messageAlreadyInProgress(chunkStreamId: Int)
        case missingExtendedTimestamp(chunkStreamId: Int)
        case unexpectedExtendedTimestamp(chunkStreamId: Int)
        case mismatchedExtendedTimestamp(chunkStreamId: Int)
        case invalidPayloadLength(expected: Int, actual: Int)

        var errorDescription: String? {
            switch self {
            case .invalidMessageHeader(let format, let byteCount):
                return "Invalid RTMP fmt \(format) message header length \(byteCount)"
            case .missingPreviousHeader(let chunkStreamId):
                return "RTMP chunk stream \(chunkStreamId) has no previous header"
            case .messageAlreadyInProgress(let chunkStreamId):
                return "RTMP chunk stream \(chunkStreamId) started a new message before completing the previous one"
            case .missingExtendedTimestamp(let chunkStreamId):
                return "RTMP chunk stream \(chunkStreamId) is missing its extended timestamp"
            case .unexpectedExtendedTimestamp(let chunkStreamId):
                return "RTMP chunk stream \(chunkStreamId) has an unexpected extended timestamp"
            case .mismatchedExtendedTimestamp(let chunkStreamId):
                return "RTMP chunk stream \(chunkStreamId) changed its inherited extended timestamp"
            case .invalidPayloadLength(let expected, let actual):
                return "Invalid RTMP chunk payload length \(actual); expected \(expected)"
            }
        }
    }

    struct ReadPlan {
        let format: UInt8
        let chunkStreamId: Int
        let chunk: RTMPIncomingChunk
        let timestampField: UInt32?
        let startsNewMessage: Bool
        let requiresExtendedTimestamp: Bool
        let payloadLength: Int
    }

    private var incomingChunks: [Int: RTMPIncomingChunk] = [:]

    func prepareChunk(
        format: UInt8,
        chunkStreamId: Int,
        messageHeader: Data,
        inboundChunkSize: Int
    ) throws -> ReadPlan {
        let expectedHeaderLength: Int
        switch format {
        case 0:
            expectedHeaderLength = 11
        case 1:
            expectedHeaderLength = 7
        case 2:
            expectedHeaderLength = 3
        case 3:
            expectedHeaderLength = 0
        default:
            throw ParserError.invalidMessageHeader(format: format, byteCount: messageHeader.count)
        }
        guard messageHeader.count == expectedHeaderLength else {
            throw ParserError.invalidMessageHeader(format: format, byteCount: messageHeader.count)
        }

        let previous = incomingChunks[chunkStreamId]
        if format != 0, previous == nil {
            throw ParserError.missingPreviousHeader(chunkStreamId: chunkStreamId)
        }
        if format != 3, previous?.messageInProgress == true {
            throw ParserError.messageAlreadyInProgress(chunkStreamId: chunkStreamId)
        }

        var chunk = previous ?? RTMPIncomingChunk()
        var timestampField: UInt32?
        let startsNewMessage: Bool

        switch format {
        case 0:
            timestampField = Self.readUInt24BE(messageHeader, at: 0)
            chunk.messageLength = Int(Self.readUInt24BE(messageHeader, at: 3))
            chunk.typeId = messageHeader[6]
            chunk.streamId = Self.readUInt32LE(messageHeader, at: 7)
            chunk.payload = Data()
            chunk.messageInProgress = true
            chunk.usesExtendedTimestamp = timestampField == 0x00ff_ffff
            chunk.extendedTimestampValue = nil
            startsNewMessage = true
        case 1:
            timestampField = Self.readUInt24BE(messageHeader, at: 0)
            chunk.messageLength = Int(Self.readUInt24BE(messageHeader, at: 3))
            chunk.typeId = messageHeader[6]
            chunk.payload = Data()
            chunk.messageInProgress = true
            chunk.usesExtendedTimestamp = timestampField == 0x00ff_ffff
            chunk.extendedTimestampValue = nil
            startsNewMessage = true
        case 2:
            timestampField = Self.readUInt24BE(messageHeader, at: 0)
            chunk.payload = Data()
            chunk.messageInProgress = true
            chunk.usesExtendedTimestamp = timestampField == 0x00ff_ffff
            chunk.extendedTimestampValue = nil
            startsNewMessage = true
        case 3:
            startsNewMessage = !chunk.messageInProgress
            if startsNewMessage {
                chunk.payload = Data()
                chunk.messageInProgress = true
            }
        default:
            throw ParserError.invalidMessageHeader(format: format, byteCount: messageHeader.count)
        }

        let remaining = chunk.messageLength - chunk.payload.count
        guard remaining >= 0 else {
            throw ParserError.invalidPayloadLength(expected: chunk.messageLength, actual: chunk.payload.count)
        }
        return ReadPlan(
            format: format,
            chunkStreamId: chunkStreamId,
            chunk: chunk,
            timestampField: timestampField,
            startsNewMessage: startsNewMessage,
            requiresExtendedTimestamp: chunk.usesExtendedTimestamp,
            payloadLength: min(max(1, inboundChunkSize), remaining)
        )
    }

    mutating func completeChunk(
        _ plan: ReadPlan,
        extendedTimestamp: UInt32?,
        payload: Data
    ) throws -> RTMPMessage? {
        if plan.requiresExtendedTimestamp, extendedTimestamp == nil {
            throw ParserError.missingExtendedTimestamp(chunkStreamId: plan.chunkStreamId)
        }
        if !plan.requiresExtendedTimestamp, extendedTimestamp != nil {
            throw ParserError.unexpectedExtendedTimestamp(chunkStreamId: plan.chunkStreamId)
        }
        guard payload.count == plan.payloadLength else {
            throw ParserError.invalidPayloadLength(expected: plan.payloadLength, actual: payload.count)
        }

        var chunk = plan.chunk
        switch plan.format {
        case 0:
            let timestamp = extendedTimestamp ?? plan.timestampField ?? 0
            chunk.timestamp = timestamp
            chunk.timestampDelta = timestamp
            chunk.extendedTimestampValue = extendedTimestamp
        case 1, 2:
            let delta = extendedTimestamp ?? plan.timestampField ?? 0
            chunk.timestampDelta = delta
            chunk.timestamp &+= delta
            chunk.extendedTimestampValue = extendedTimestamp
        case 3:
            if extendedTimestamp != chunk.extendedTimestampValue {
                throw ParserError.mismatchedExtendedTimestamp(chunkStreamId: plan.chunkStreamId)
            }
            if plan.startsNewMessage {
                chunk.timestamp &+= chunk.timestampDelta
            }
        default:
            throw ParserError.invalidMessageHeader(format: plan.format, byteCount: 0)
        }

        chunk.payload.append(payload)
        guard chunk.payload.count <= chunk.messageLength else {
            throw ParserError.invalidPayloadLength(expected: chunk.messageLength, actual: chunk.payload.count)
        }

        let message: RTMPMessage?
        if chunk.payload.count == chunk.messageLength {
            message = RTMPMessage(
                typeId: chunk.typeId,
                streamId: chunk.streamId,
                timestamp: Int(chunk.timestamp),
                payload: chunk.payload
            )
            chunk.payload = Data()
            chunk.messageInProgress = false
        } else {
            message = nil
        }
        incomingChunks[plan.chunkStreamId] = chunk
        return message
    }

    mutating func abort(chunkStreamId: Int) {
        incomingChunks.removeValue(forKey: chunkStreamId)
    }

    func hasPartialMessage(chunkStreamId: Int) -> Bool {
        incomingChunks[chunkStreamId]?.messageInProgress == true
    }

    private static func readUInt24BE(_ data: Data, at offset: Int) -> UInt32 {
        (UInt32(data[offset]) << 16)
            | (UInt32(data[offset + 1]) << 8)
            | UInt32(data[offset + 2])
    }

    private static func readUInt32LE(_ data: Data, at offset: Int) -> UInt32 {
        UInt32(data[offset])
            | (UInt32(data[offset + 1]) << 8)
            | (UInt32(data[offset + 2]) << 16)
            | (UInt32(data[offset + 3]) << 24)
    }
}

private struct RTMPOutboundFlowControlState {
    private(set) var totalBytesSent: UInt64 = 0
    private(set) var totalBytesAcknowledged: UInt64 = 0
    private(set) var peerBandwidthWindowSize: UInt32 = 0

    var sentButUnacknowledgedBytes: UInt64 {
        totalBytesSent - totalBytesAcknowledged
    }

    mutating func setPeerBandwidthWindow(_ windowSize: UInt32) {
        peerBandwidthWindowSize = windowSize
    }

    func canAdmit(
        byteCount: Int,
        isControlResponse: Bool,
        controlReserveBytes: Int
    ) -> Bool {
        guard byteCount >= 0 else {
            return false
        }
        let windowSize = UInt64(peerBandwidthWindowSize)
        guard windowSize > 0 else {
            return true
        }
        let controlAllowance = isControlResponse ? UInt64(max(0, controlReserveBytes)) : 0
        let (expandedLimit, limitOverflowed) = windowSize.addingReportingOverflow(controlAllowance)
        let admissionLimit = limitOverflowed ? UInt64.max : expandedLimit
        let (projectedBytes, overflowed) = sentButUnacknowledgedBytes.addingReportingOverflow(
            UInt64(byteCount)
        )
        return !overflowed && projectedBytes <= admissionLimit
    }

    func maximumReservationByteCount(
        requestedByteCount: Int,
        isControlResponse: Bool,
        controlReserveBytes: Int
    ) -> Int {
        guard requestedByteCount > 0 else {
            return 0
        }
        let windowSize = UInt64(peerBandwidthWindowSize)
        guard windowSize > 0 else {
            return requestedByteCount
        }
        let controlAllowance = isControlResponse ? UInt64(max(0, controlReserveBytes)) : 0
        let (expandedLimit, overflowed) = windowSize.addingReportingOverflow(controlAllowance)
        let reservationLimit = overflowed ? UInt64.max : expandedLimit
        guard sentButUnacknowledgedBytes < reservationLimit else {
            return 0
        }
        let availableByteCount = reservationLimit - sentButUnacknowledgedBytes
        return Int(min(UInt64(requestedByteCount), min(availableByteCount, UInt64(Int.max))))
    }

    mutating func recordSentBytes(_ count: Int) {
        guard count > 0 else {
            return
        }
        totalBytesSent &+= UInt64(count)
    }

    @discardableResult
    mutating func recordAcknowledgement(_ sequence: UInt32) -> Bool {
        let sequenceModulus = UInt64(UInt32.max) + 1
        let acknowledgementBase = totalBytesAcknowledged - (totalBytesAcknowledged % sequenceModulus)
        var candidate = acknowledgementBase + UInt64(sequence)
        if candidate <= totalBytesAcknowledged {
            let (wrappedCandidate, overflowed) = candidate.addingReportingOverflow(sequenceModulus)
            guard !overflowed else {
                return false
            }
            candidate = wrappedCandidate
        }
        guard candidate <= totalBytesSent else {
            return false
        }
        totalBytesAcknowledged = candidate
        return true
    }
}

private enum RTMPOutboundAdmission: Equatable {
    case admitted
    case timedOut
    case invalidated
    case interrupted
}

private final class RTMPOutboundFlowController {
    private let condition = NSCondition()
    private var state = RTMPOutboundFlowControlState()
    private var invalidated = false
    private var enforcementEnabled: Bool

    init(enforcementEnabled: Bool = true) {
        self.enforcementEnabled = enforcementEnabled
    }

    func enableEnforcement() {
        condition.lock()
        enforcementEnabled = true
        condition.broadcast()
        condition.unlock()
    }

    func setPeerBandwidthWindow(_ windowSize: UInt32) {
        condition.lock()
        state.setPeerBandwidthWindow(windowSize)
        condition.broadcast()
        condition.unlock()
    }

    @discardableResult
    func recordAcknowledgement(_ sequence: UInt32) -> Bool {
        condition.lock()
        let advanced = state.recordAcknowledgement(sequence)
        if advanced {
            condition.broadcast()
        }
        condition.unlock()
        return advanced
    }

    func reserve(
        byteCount: Int,
        isControlResponse: Bool,
        controlReserveBytes: Int,
        timeoutMilliseconds: Int,
        onWait: (() -> Bool)? = nil
    ) -> RTMPOutboundAdmission {
        let deadline = Date().addingTimeInterval(Double(max(0, timeoutMilliseconds)) / 1_000)
        while true {
            condition.lock()
            if invalidated {
                condition.unlock()
                return .invalidated
            }
            if !enforcementEnabled {
                state.recordSentBytes(byteCount)
                condition.unlock()
                return .admitted
            }
            if state.canAdmit(
                byteCount: byteCount,
                isControlResponse: isControlResponse,
                controlReserveBytes: controlReserveBytes
            ) {
                state.recordSentBytes(byteCount)
                condition.unlock()
                return .admitted
            }
            condition.unlock()

            guard Date() < deadline else {
                return .timedOut
            }
            if let onWait, !onWait() {
                return .interrupted
            }

            condition.lock()
            if invalidated {
                condition.unlock()
                return .invalidated
            }
            let wakeDeadline = min(deadline, Date().addingTimeInterval(0.05))
            _ = condition.wait(until: wakeDeadline)
            condition.unlock()
        }
    }

    func reserveAvailableByteCount(
        maximumByteCount: Int,
        isControlResponse: Bool,
        controlReserveBytes: Int,
        timeoutMilliseconds: Int,
        onWait: (() -> Bool)? = nil
    ) -> (admission: RTMPOutboundAdmission, byteCount: Int) {
        guard maximumByteCount > 0 else {
            return (.admitted, 0)
        }
        let deadline = Date().addingTimeInterval(Double(max(0, timeoutMilliseconds)) / 1_000)
        while true {
            condition.lock()
            if invalidated {
                condition.unlock()
                return (.invalidated, 0)
            }
            if !enforcementEnabled {
                state.recordSentBytes(maximumByteCount)
                condition.unlock()
                return (.admitted, maximumByteCount)
            }
            let byteCount = state.maximumReservationByteCount(
                requestedByteCount: maximumByteCount,
                isControlResponse: isControlResponse,
                controlReserveBytes: controlReserveBytes
            )
            if byteCount > 0 {
                state.recordSentBytes(byteCount)
                condition.unlock()
                return (.admitted, byteCount)
            }
            condition.unlock()

            guard Date() < deadline else {
                return (.timedOut, 0)
            }
            if let onWait, !onWait() {
                return (.interrupted, 0)
            }

            condition.lock()
            if invalidated {
                condition.unlock()
                return (.invalidated, 0)
            }
            let wakeDeadline = min(deadline, Date().addingTimeInterval(0.05))
            _ = condition.wait(until: wakeDeadline)
            condition.unlock()
        }
    }

    func snapshot() -> RTMPOutboundFlowControlState {
        condition.lock()
        defer { condition.unlock() }
        return state
    }

    func invalidate() {
        condition.lock()
        invalidated = true
        condition.broadcast()
        condition.unlock()
    }
}

private enum RTMPOutboundControlResponse: Equatable {
    case acknowledgement(UInt32)
    case windowAcknowledgementSize(UInt32)
    case pingResponse(UInt32)

    var typeId: UInt8 {
        switch self {
        case .acknowledgement:
            return 3
        case .windowAcknowledgementSize:
            return 5
        case .pingResponse:
            return 4
        }
    }

    var payload: Data {
        var bytes = Data()
        switch self {
        case .acknowledgement(let sequence), .windowAcknowledgementSize(let sequence):
            Self.appendUInt32BE(sequence, to: &bytes)
        case .pingResponse(let timestamp):
            bytes.append(0)
            bytes.append(7)
            Self.appendUInt32BE(timestamp, to: &bytes)
        }
        return bytes
    }

    private static func appendUInt32BE(_ value: UInt32, to data: inout Data) {
        data.append(UInt8((value >> 24) & 0xff))
        data.append(UInt8((value >> 16) & 0xff))
        data.append(UInt8((value >> 8) & 0xff))
        data.append(UInt8(value & 0xff))
    }
}

private struct RTMPInboundControlUpdate: Equatable {
    let consumed: Bool
    let inboundChunkSize: Int?
    let abortChunkStreamId: Int?
    let peerAcknowledgementSequence: UInt32?
    let acknowledgementWindowSize: UInt32?
    let peerBandwidthWindowSize: UInt32?
    let peerBandwidthLimitType: UInt8?
    let pingRequestTimestamp: UInt32?
    let responses: [RTMPOutboundControlResponse]

    static let ignored = RTMPInboundControlUpdate(
        consumed: false,
        inboundChunkSize: nil,
        abortChunkStreamId: nil,
        peerAcknowledgementSequence: nil,
        acknowledgementWindowSize: nil,
        peerBandwidthWindowSize: nil,
        peerBandwidthLimitType: nil,
        pingRequestTimestamp: nil,
        responses: []
    )
}

private struct RTMPInboundControlState: Equatable {
    private(set) var totalBytesReceived: UInt64 = 0
    private(set) var acknowledgementWindowSize: UInt32 = 0
    private(set) var lastAcknowledgedByteCount: UInt64 = 0
    private(set) var peerBandwidthWindowSize: UInt32 = 0
    private(set) var peerBandwidthLimitType: UInt8?
    private(set) var advertisedWindowSize: UInt32 = 0

    mutating func recordReceivedBytes(_ count: Int) -> [RTMPOutboundControlResponse] {
        guard count > 0 else {
            return []
        }
        totalBytesReceived &+= UInt64(count)
        return pendingAcknowledgement().map { [$0] } ?? []
    }

    mutating func process(typeId: UInt8, payload: Data) -> RTMPInboundControlUpdate {
        switch typeId {
        case 1:
            guard payload.count >= 4 else {
                return consumedUpdate()
            }
            let rawChunkSize = Self.readUInt32BE(payload, at: 0)
            guard rawChunkSize > 0, rawChunkSize & 0x8000_0000 == 0 else {
                return consumedUpdate()
            }
            return consumedUpdate(inboundChunkSize: Int(rawChunkSize))
        case 2:
            guard payload.count >= 4 else {
                return consumedUpdate()
            }
            return consumedUpdate(
                abortChunkStreamId: Int(Self.readUInt32BE(payload, at: 0))
            )
        case 3:
            guard payload.count >= 4 else {
                return consumedUpdate()
            }
            return consumedUpdate(
                peerAcknowledgementSequence: Self.readUInt32BE(payload, at: 0)
            )
        case 4:
            guard payload.count >= 2 else {
                return consumedUpdate()
            }
            let eventType = Self.readUInt16BE(payload, at: 0)
            guard eventType == 6, payload.count >= 6 else {
                return consumedUpdate()
            }
            let timestamp = Self.readUInt32BE(payload, at: 2)
            return consumedUpdate(
                pingRequestTimestamp: timestamp,
                responses: [.pingResponse(timestamp)]
            )
        case 5:
            guard payload.count >= 4 else {
                return consumedUpdate()
            }
            let windowSize = Self.readUInt32BE(payload, at: 0)
            guard windowSize > 0 else {
                return consumedUpdate()
            }
            acknowledgementWindowSize = windowSize
            let responses = pendingAcknowledgement().map { [$0] } ?? []
            return consumedUpdate(
                acknowledgementWindowSize: windowSize,
                responses: responses
            )
        case 6:
            guard payload.count >= 5 else {
                return consumedUpdate()
            }
            let windowSize = Self.readUInt32BE(payload, at: 0)
            let limitType = payload[4]
            guard windowSize > 0, limitType <= 2 else {
                return consumedUpdate()
            }
            guard acceptPeerBandwidth(windowSize: windowSize, limitType: limitType) else {
                return consumedUpdate()
            }
            let shouldAdvertise = advertisedWindowSize != peerBandwidthWindowSize
            if shouldAdvertise {
                advertisedWindowSize = peerBandwidthWindowSize
            }
            return consumedUpdate(
                peerBandwidthWindowSize: peerBandwidthWindowSize,
                peerBandwidthLimitType: peerBandwidthLimitType,
                responses: shouldAdvertise ? [.windowAcknowledgementSize(peerBandwidthWindowSize)] : []
            )
        default:
            return .ignored
        }
    }

    private mutating func pendingAcknowledgement() -> RTMPOutboundControlResponse? {
        let windowSize = UInt64(acknowledgementWindowSize)
        guard windowSize > 0, totalBytesReceived - lastAcknowledgedByteCount >= windowSize else {
            return nil
        }
        lastAcknowledgedByteCount = totalBytesReceived
        return .acknowledgement(UInt32(truncatingIfNeeded: totalBytesReceived))
    }

    private mutating func acceptPeerBandwidth(windowSize: UInt32, limitType: UInt8) -> Bool {
        switch limitType {
        case 0:
            peerBandwidthWindowSize = windowSize
            peerBandwidthLimitType = limitType
            return true
        case 1:
            if peerBandwidthWindowSize == 0 || windowSize < peerBandwidthWindowSize {
                peerBandwidthWindowSize = windowSize
            }
            peerBandwidthLimitType = limitType
            return true
        case 2:
            guard peerBandwidthLimitType == 0 else {
                return false
            }
            peerBandwidthWindowSize = windowSize
            peerBandwidthLimitType = 0
            return true
        default:
            return false
        }
    }

    private func consumedUpdate(
        inboundChunkSize: Int? = nil,
        abortChunkStreamId: Int? = nil,
        peerAcknowledgementSequence: UInt32? = nil,
        acknowledgementWindowSize: UInt32? = nil,
        peerBandwidthWindowSize: UInt32? = nil,
        peerBandwidthLimitType: UInt8? = nil,
        pingRequestTimestamp: UInt32? = nil,
        responses: [RTMPOutboundControlResponse] = []
    ) -> RTMPInboundControlUpdate {
        RTMPInboundControlUpdate(
            consumed: true,
            inboundChunkSize: inboundChunkSize,
            abortChunkStreamId: abortChunkStreamId,
            peerAcknowledgementSequence: peerAcknowledgementSequence,
            acknowledgementWindowSize: acknowledgementWindowSize,
            peerBandwidthWindowSize: peerBandwidthWindowSize,
            peerBandwidthLimitType: peerBandwidthLimitType,
            pingRequestTimestamp: pingRequestTimestamp,
            responses: responses
        )
    }

    private static func readUInt16BE(_ data: Data, at offset: Int) -> UInt16 {
        (UInt16(data[offset]) << 8) | UInt16(data[offset + 1])
    }

    private static func readUInt32BE(_ data: Data, at offset: Int) -> UInt32 {
        (UInt32(data[offset]) << 24)
            | (UInt32(data[offset + 1]) << 16)
            | (UInt32(data[offset + 2]) << 8)
            | UInt32(data[offset + 3])
    }
}

private final class RTMPConnectionSession {
    let connection: NWConnection
    let generation: Int
    var inboundChunkSize = 128
    var chunkParserState = RTMPChunkParserState()
    var inboundControlState = RTMPInboundControlState()
    let outboundFlowController = RTMPOutboundFlowController(enforcementEnabled: false)

    init(connection: NWConnection, generation: Int) {
        self.connection = connection
        self.generation = generation
    }
}

private struct RTMPPendingMediaEntry {
    let id: Int64
    let byteCount: Int
    let enqueuedAt: Double
}

private struct RTMPPendingControlResponse {
    let response: RTMPOutboundControlResponse
    let session: RTMPConnectionSession
}

private struct RTMPBoundedQueue<Element> {
    let capacity: Int
    private var storage: [Element?]
    private var head = 0
    private(set) var count = 0

    init(capacity: Int) {
        precondition(capacity > 0)
        self.capacity = capacity
        storage = Array(repeating: nil, count: capacity)
    }

    @discardableResult
    mutating func append(_ element: Element) -> Bool {
        guard count < capacity else {
            return false
        }
        let tail = (head + count) % capacity
        storage[tail] = element
        count += 1
        return true
    }

    mutating func popFirst() -> Element? {
        guard count > 0 else {
            return nil
        }
        let element = storage[head]
        storage[head] = nil
        head = (head + 1) % capacity
        count -= 1
        if count == 0 {
            head = 0
        }
        return element
    }

    mutating func removeAll() {
        for index in storage.indices {
            storage[index] = nil
        }
        head = 0
        count = 0
    }
}

private func rtmpTimestamp32(_ timestamp: Int) -> UInt32 {
    UInt32(truncatingIfNeeded: max(0, timestamp))
}

private func checkedRTMPTimestampMilliseconds(_ seconds: Double) -> Int? {
    guard seconds.isFinite else {
        return nil
    }
    let milliseconds = seconds * 1_000
    guard milliseconds.isFinite else {
        return nil
    }
    return Int(exactly: milliseconds.rounded(.towardZero))
}

private func checkedRTMPRelativeTimestampMs(
    _ presentationTimeSeconds: Double,
    relativeTo basePresentationTimeSeconds: Double
) -> Int? {
    guard
        checkedRTMPTimestampMilliseconds(presentationTimeSeconds) != nil,
        checkedRTMPTimestampMilliseconds(basePresentationTimeSeconds) != nil
    else {
        return nil
    }
    let relativeSeconds = presentationTimeSeconds - basePresentationTimeSeconds
    guard relativeSeconds.isFinite else {
        return nil
    }
    guard let timestamp = checkedRTMPTimestampMilliseconds(relativeSeconds) else {
        return nil
    }
    return max(0, timestamp)
}

private struct BroadcastPublisherStopContext: Equatable {
    let handoffID: String?
    private(set) var stopRequestID: String?

    mutating func merge(stopRequestID: String?) {
        if let stopRequestID {
            self.stopRequestID = stopRequestID
        }
    }
}

private struct BroadcastPublisherStopContextKey: Hashable {
    let publisherID: ObjectIdentifier
    let handoffID: String?

    init(publisher: AnyObject, handoffID: String?) {
        publisherID = ObjectIdentifier(publisher)
        self.handoffID = handoffID
    }
}

private struct BroadcastPublisherStopRegistration: Equatable {
    let shouldStartPhysicalShutdown: Bool
    let context: BroadcastPublisherStopContext
}

private struct BroadcastPublisherStopContextRegistry {
    private var contexts: [BroadcastPublisherStopContextKey: BroadcastPublisherStopContext] = [:]

    mutating func register(
        publisher: AnyObject,
        handoffID: String?,
        stopRequestID: String?
    ) -> BroadcastPublisherStopRegistration {
        let key = BroadcastPublisherStopContextKey(publisher: publisher, handoffID: handoffID)
        if var context = contexts[key] {
            context.merge(stopRequestID: stopRequestID)
            contexts[key] = context
            return BroadcastPublisherStopRegistration(
                shouldStartPhysicalShutdown: false,
                context: context
            )
        }
        let context = BroadcastPublisherStopContext(
            handoffID: handoffID,
            stopRequestID: stopRequestID
        )
        contexts[key] = context
        return BroadcastPublisherStopRegistration(
            shouldStartPhysicalShutdown: true,
            context: context
        )
    }

    mutating func complete(
        publisher: AnyObject,
        handoffID: String?
    ) -> BroadcastPublisherStopContext? {
        contexts.removeValue(
            forKey: BroadcastPublisherStopContextKey(
                publisher: publisher,
                handoffID: handoffID
            )
        )
    }
}

private struct RTMPPendingMediaSnapshot {
    let items: Int
    let bytes: Int
    let oldestAgeMs: Int
    let congested: Bool
}

final class BroadcastRTMPPublisher {
    private enum MediaQueuePolicy {
        static let congestionItems = 90
        static let maximumItems = 180
        static let congestionAgeMs = 2_000
    }

    private enum FlowControlPolicy {
        static let acknowledgementWaitMilliseconds = 1_500
        static let controlReserveBytes = 16_384
    }

    private enum ControlResponseQueuePolicy {
        static let maximumItems = 128
    }

    private enum NetworkRecoveryPolicy {
        static let stableMilliseconds = 1_000
    }

    private let target: RTMPPublishTarget
    private let publishURL: String
    private let logger = Logger(subsystem: "MobileLiveCaster", category: "BroadcastRTMPPublisher")
    private let queue = DispatchQueue(label: "MobileLiveCaster.broadcast.rtmp.publisher")
    private let receiveQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.rtmp.receive")
    private let callbackQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.rtmp.network")
    private let statsLock = NSLock()
    private let pendingMediaLock = NSLock()
    private let pendingControlResponseLock = NSLock()
    private let transportLock = NSLock()
    private let networkStatusLock = NSLock()
    private var currentStats = BroadcastRTMPPublisherStats()
    private var pendingMediaEntries: [RTMPPendingMediaEntry] = []
    private var pendingMediaBytes = 0
    private var nextPendingMediaID: Int64 = 0
    private var pendingControlResponses = RTMPBoundedQueue<RTMPPendingControlResponse>(
        capacity: ControlResponseQueuePolicy.maximumItems
    )
    private var pendingControlResponseDrainScheduled = false
    private var pendingControlResponseOverflowed = false
    private var connection: NWConnection?
    private var connectionSession: RTMPConnectionSession?
    private var connectionGeneration = 0
    private var reconnectWorkItem: DispatchWorkItem?
    private var networkRecoveryWorkItem: DispatchWorkItem?
    private var stopped = false
    private var reconnectPolicy = BroadcastRTMPReconnectPolicy()
    private var latestNetworkStatus = BroadcastRTMPReconnectNetworkStatus.unknown
    private var outboundChunkSize = 128
    private var messageStreamId: UInt32 = 0
    private var sentAVCSequenceHeader = false
    private var sentAACSequenceHeader = false
    private var lastAACAudioSpecificConfig: Data?
    private var firstMediaPresentationTimeSeconds: Double?

    var stats: BroadcastRTMPPublisherStats {
        statsLock.performLocked {
            self.currentStats
        }
    }

    func statsAfterDrainingPendingMedia() -> BroadcastRTMPPublisherStats {
        let drain = DispatchSemaphore(value: 0)
        queue.async {
            drain.signal()
        }
        _ = drain.wait(timeout: .now() + 1)
        return stats
    }

    init(configuration: BroadcastUploadConfiguration) throws {
        target = try RTMPPublishTarget(url: configuration.publishURL)
        publishURL = configuration.publishURL.absoluteString
    }

    func start() {
        queue.async { [weak self] in
            self?.connectAndPublish(resetReconnectAttempts: true)
        }
    }

    func updateNetworkStatus(_ rawStatus: String) {
        guard !isStopRequested else {
            return
        }
        let status = BroadcastRTMPReconnectNetworkStatus(rawValue: rawStatus) ?? .unknown
        networkStatusLock.performLocked {
            latestNetworkStatus = status
        }
        if status == .unavailable {
            cancelCurrentConnection()
        }
        queue.async { [weak self] in
            self?.handleNetworkStatusChanged(status)
        }
    }

    func requestReconnect(reason: String) {
        guard !isStopRequested else {
            return
        }
        cancelCurrentConnection()
        let recoveryError = BroadcastRTMPPublisherError.connectionFailed(sanitizeError(reason))
        queue.async { [weak self] in
            self?.handleConnectionFailure(recoveryError)
        }
    }

    func stop() {
        requestStopImmediately()
        queue.async { [self] in
            stopLocked()
        }
    }

    func beginStop() {
        requestStopImmediately()
    }

    @discardableResult
    func stopAndWait(
        timeout: DispatchTimeInterval = .seconds(3),
        onStopped: @escaping () -> Void = {}
    ) -> Bool {
        requestStopImmediately()
        let stoppedSignal = DispatchSemaphore(value: 0)
        queue.async { [self] in
            stopLocked()
            stoppedSignal.signal()
            onStopped()
        }
        return stoppedSignal.wait(timeout: .now() + timeout) == .success
    }

    private func stopLocked() {
        requestStopImmediately()
        reconnectPolicy.stop()
        reconnectWorkItem?.cancel()
        reconnectWorkItem = nil
        networkRecoveryWorkItem?.cancel()
        networkRecoveryWorkItem = nil
        statsLock.performLocked {
            currentStats.updateState(.stopped)
        }
    }

    private var isStopRequested: Bool {
        transportLock.performLocked { stopped }
    }

    private func requestStopImmediately() {
        let transportToCancel = transportLock.performLocked {
            () -> (connection: NWConnection?, session: RTMPConnectionSession?) in
            stopped = true
            let activeConnection = connection
            let activeSession = connectionSession
            connection = nil
            connectionSession = nil
            if activeConnection != nil {
                connectionGeneration += 1
            }
            return (activeConnection, activeSession)
        }
        transportToCancel.session?.outboundFlowController.invalidate()
        transportToCancel.connection?.cancel()
        discardPendingControlResponses()
    }

    private func installConnection(_ nextConnection: NWConnection) -> RTMPConnectionSession? {
        transportLock.performLocked {
            guard !stopped else {
                return nil
            }
            connectionGeneration += 1
            connection = nextConnection
            let session = RTMPConnectionSession(
                connection: nextConnection,
                generation: connectionGeneration
            )
            connectionSession = session
            return session
        }
    }

    private func currentConnection() -> NWConnection? {
        transportLock.performLocked { connection }
    }

    private func currentConnectionSession() -> RTMPConnectionSession? {
        transportLock.performLocked { connectionSession }
    }

    private func isCurrentConnection(_ session: RTMPConnectionSession) -> Bool {
        transportLock.performLocked {
            !stopped &&
                connection === session.connection &&
                connectionSession === session &&
                connectionGeneration == session.generation
        }
    }

    @discardableResult
    private func updateStatsIfCurrent(
        _ session: RTMPConnectionSession,
        update: (inout BroadcastRTMPPublisherStats) -> Void
    ) -> Bool {
        transportLock.lock()
        defer { transportLock.unlock() }
        guard
            !stopped,
            connection === session.connection,
            connectionGeneration == session.generation
        else {
            return false
        }
        statsLock.performLocked {
            update(&currentStats)
        }
        return true
    }

    private func cancelCurrentConnection() {
        let transportToCancel = transportLock.performLocked {
            () -> (connection: NWConnection?, session: RTMPConnectionSession?) in
            let activeConnection = connection
            let activeSession = connectionSession
            connection = nil
            connectionSession = nil
            if activeConnection != nil {
                connectionGeneration += 1
            }
            return (activeConnection, activeSession)
        }
        transportToCancel.session?.outboundFlowController.invalidate()
        transportToCancel.connection?.cancel()
        discardPendingControlResponses()
    }

    private func discardPendingControlResponses() {
        pendingControlResponseLock.performLocked {
            pendingControlResponses.removeAll()
            pendingControlResponseDrainScheduled = false
            pendingControlResponseOverflowed = false
        }
    }

    func publishVideoFrame(_ frame: BroadcastEncodedVideoFrame) {
        guard stats.state == .published else {
            statsLock.performLocked {
                self.currentStats.recordDroppedVideoFrame()
            }
            return
        }
        guard let pendingMediaID = admitPendingMedia(byteCount: frame.byteCount, protected: frame.isKeyframe) else {
            statsLock.performLocked {
                self.currentStats.recordDroppedVideoFrame()
            }
            return
        }
        queue.async { [weak self] in
            defer { self?.completePendingMedia(id: pendingMediaID) }
            self?.publishVideoFrameLocked(frame)
        }
    }

    func publishAudioFrame(_ frame: BroadcastEncodedAudioFrame) {
        guard stats.state == .published else {
            statsLock.performLocked {
                self.currentStats.recordDroppedAudioFrame()
            }
            return
        }
        guard let pendingMediaID = admitPendingMedia(byteCount: frame.aacPayload.count, protected: true) else {
            statsLock.performLocked {
                self.currentStats.recordDroppedAudioFrame()
            }
            return
        }
        queue.async { [weak self] in
            defer { self?.completePendingMedia(id: pendingMediaID) }
            self?.publishAudioFrameLocked(frame)
        }
    }

    private func admitPendingMedia(byteCount: Int, protected: Bool) -> Int64? {
        pendingMediaLock.lock()
        let currentCount = pendingMediaEntries.count
        let shouldDrop = currentCount >= MediaQueuePolicy.maximumItems ||
            (!protected && currentCount >= MediaQueuePolicy.congestionItems)
        var pendingMediaID: Int64?
        if !shouldDrop {
            nextPendingMediaID += 1
            let id = nextPendingMediaID
            let entry = RTMPPendingMediaEntry(
                id: id,
                byteCount: max(0, byteCount),
                enqueuedAt: Date().timeIntervalSince1970 * 1_000
            )
            pendingMediaEntries.append(entry)
            pendingMediaBytes += entry.byteCount
            pendingMediaID = id
        }
        let snapshot = pendingMediaSnapshotLocked()
        pendingMediaLock.unlock()
        recordPendingMediaSnapshot(snapshot)
        return pendingMediaID
    }

    private func completePendingMedia(id: Int64) {
        pendingMediaLock.lock()
        if let index = pendingMediaEntries.firstIndex(where: { $0.id == id }) {
            let completed = pendingMediaEntries.remove(at: index)
            pendingMediaBytes = max(0, pendingMediaBytes - completed.byteCount)
        }
        let snapshot = pendingMediaSnapshotLocked()
        pendingMediaLock.unlock()
        recordPendingMediaSnapshot(snapshot)
    }

    private func pendingMediaSnapshotLocked() -> RTMPPendingMediaSnapshot {
        let now = Date().timeIntervalSince1970 * 1_000
        let oldestAgeMs = pendingMediaEntries.first.map { entry in
            max(0, Int(now - entry.enqueuedAt))
        } ?? 0
        let items = pendingMediaEntries.count
        return RTMPPendingMediaSnapshot(
            items: items,
            bytes: pendingMediaBytes,
            oldestAgeMs: oldestAgeMs,
            congested: items >= MediaQueuePolicy.congestionItems || oldestAgeMs >= MediaQueuePolicy.congestionAgeMs
        )
    }

    private func recordPendingMediaSnapshot(_ snapshot: RTMPPendingMediaSnapshot) {
        statsLock.performLocked {
            currentStats.recordQueue(
                capacity: MediaQueuePolicy.maximumItems,
                items: snapshot.items,
                bytes: snapshot.bytes,
                oldestAgeMs: snapshot.oldestAgeMs,
                congested: snapshot.congested
            )
        }
    }

    private func connectAndPublish(
        resetReconnectAttempts: Bool,
        reconnectAttempt: Int? = nil,
        reconnectReason: String = ""
    ) {
        do {
            reconnectWorkItem = nil
            if resetReconnectAttempts {
                reconnectPolicy.beginSession()
            }
            let networkStatus = currentNetworkStatus()
            reconnectPolicy.recordNetworkStatus(networkStatus)
            guard networkStatus != .unavailable else {
                throw BroadcastRTMPPublisherError.connectionFailed("Network connection is unavailable")
            }
            resetConnectionState()
            let session = try connect { [self] in
                guard let reconnectAttempt else {
                    return
                }
                let startDecision = reconnectPolicy.recordReconnectTransportStarted(reconnectAttempt)
                guard startDecision.action == .reconnect else {
                    throw BroadcastRTMPPublisherError.connectionFailed(
                        "Reconnect transport started without an active retry reservation"
                    )
                }
                statsLock.performLocked {
                    self.currentStats.recordReconnectAttemptStarted(
                        startDecision.attempt,
                        cumulativeCount: startDecision.cumulativeReconnectCount,
                        reason: reconnectReason
                    )
                }
            }
            try performHandshake(session)
            guard updateStatsIfCurrent(session, update: { stats in
                stats.updateState(.publishing)
            }) else {
                return
            }
            try sendSetChunkSize(4096)
            outboundChunkSize = 4096
            try sendConnect()
            try waitForCommandResult(transactionId: 1, session: session)
            try sendCommand(name: "releaseStream", transactionId: 2, commandObject: .null, arguments: [.string(target.streamName)], messageStreamId: 0)
            try sendCommand(name: "FCPublish", transactionId: 3, commandObject: .null, arguments: [.string(target.streamName)], messageStreamId: 0)
            try sendCommand(name: "createStream", transactionId: 4, commandObject: .null, arguments: [], messageStreamId: 0)
            let streamId = try waitForCreateStreamResult(transactionId: 4, session: session)
            messageStreamId = UInt32(streamId)
            try sendCommand(name: "publish", transactionId: 5, commandObject: .null, arguments: [.string(target.streamName), .string("live")], messageStreamId: messageStreamId)
            try waitForPublishStart(session: session)
            guard updateStatsIfCurrent(session, update: { stats in
                self.reconnectPolicy.recordPublishSuccess()
                stats.recordReconnectSuccess()
                stats.recordPublishedStream(streamId)
            }) else {
                return
            }
            networkRecoveryWorkItem?.cancel()
            networkRecoveryWorkItem = nil
            session.outboundFlowController.enableEnforcement()
            startPostPublishReceivePump(session)
        } catch {
            handleConnectionFailure(error)
        }
    }

    private func handleConnectionFailure(_ error: Error) {
        cancelCurrentConnection()
        resetConnectionState()

        guard !isStopRequested else {
            return
        }
        guard reconnectWorkItem == nil else {
            return
        }

        reconnectPolicy.recordNetworkStatus(currentNetworkStatus())
        let reconnectDecision = reconnectPolicy.recordConnectionFailure()
        switch reconnectDecision.action {
        case .none:
            return
        case .waitForNetwork:
            let reconnectReason = sanitizeError(error.localizedDescription)
            statsLock.performLocked {
                self.currentStats.recordWaitingForNetwork(reason: reconnectReason)
            }
            return
        case .fail:
            let message = sanitizeError("Connection lost after \(reconnectDecision.maxAttempts) consecutive reconnect attempts: \(error.localizedDescription)")
            statsLock.performLocked {
                self.currentStats.fail(message)
            }
            return
        case .reconnect:
            let reconnectReason = sanitizeError(error.localizedDescription)
            scheduleReconnect(reconnectDecision, reason: reconnectReason)
        }
    }

    private func currentNetworkStatus() -> BroadcastRTMPReconnectNetworkStatus {
        networkStatusLock.performLocked { latestNetworkStatus }
    }

    private func handleNetworkStatusChanged(_ status: BroadcastRTMPReconnectNetworkStatus) {
        guard !isStopRequested, stats.state != .failed else {
            return
        }
        // An offline update already detached the transport before entering this queue.
        let detachedByOfflineUpdate = status == .unavailable && currentConnectionSession() == nil
        guard status == currentNetworkStatus() || detachedByOfflineUpdate else {
            return
        }

        let wasWaiting = reconnectPolicy.isWaitingForNetwork
        reconnectPolicy.recordNetworkStatus(status)
        if status == .unavailable {
            reconnectWorkItem?.cancel()
            reconnectWorkItem = nil
            networkRecoveryWorkItem?.cancel()
            networkRecoveryWorkItem = nil
            statsLock.performLocked {
                self.currentStats.recordWaitingForNetwork(reason: "Network connection is unavailable")
            }
            return
        }

        guard wasWaiting || reconnectPolicy.isWaitingForNetwork else {
            return
        }

        networkRecoveryWorkItem?.cancel()
        networkRecoveryWorkItem = nil
        if status == .available {
            let workItem = DispatchWorkItem { [weak self] in
                self?.resumeAfterStableNetworkRecovery()
            }
            networkRecoveryWorkItem = workItem
            queue.asyncAfter(
                deadline: .now() + .milliseconds(NetworkRecoveryPolicy.stableMilliseconds),
                execute: workItem
            )
        } else {
            resumeAfterNetworkRecovery()
        }
    }

    private func resumeAfterStableNetworkRecovery() {
        networkRecoveryWorkItem = nil
        guard currentNetworkStatus() == .available else {
            return
        }
        resumeAfterNetworkRecovery()
    }

    private func resumeAfterNetworkRecovery() {
        guard !isStopRequested, stats.state != .failed else {
            return
        }
        reconnectPolicy.recordNetworkStatus(currentNetworkStatus())
        let reconnectDecision = reconnectPolicy.recordNetworkRecovery()
        switch reconnectDecision.action {
        case .none, .waitForNetwork:
            return
        case .fail:
            statsLock.performLocked {
                self.currentStats.fail(
                    "Connection lost after \(reconnectDecision.maxAttempts) consecutive reconnect attempts"
                )
            }
            return
        case .reconnect:
            statsLock.performLocked {
                self.currentStats.recordNetworkRecovery()
            }
            scheduleReconnect(reconnectDecision, reason: "Network connection restored")
        }
    }

    private func scheduleReconnect(
        _ decision: BroadcastRTMPReconnectDecision,
        reason: String
    ) {
        statsLock.performLocked {
            self.currentStats.recordReconnectScheduled(
                decision.attempt,
                delayMs: decision.delayMilliseconds,
                reason: reason
            )
        }
        let attempt = decision.attempt
        let workItem = DispatchWorkItem { [weak self] in
            self?.beginReconnectAttempt(attempt, reason: reason)
        }
        reconnectWorkItem?.cancel()
        reconnectWorkItem = workItem
        queue.asyncAfter(
            deadline: .now() + .milliseconds(decision.delayMilliseconds),
            execute: workItem
        )
    }

    private func beginReconnectAttempt(_ attempt: Int, reason: String) {
        reconnectWorkItem = nil
        connectAndPublish(
            resetReconnectAttempts: false,
            reconnectAttempt: attempt,
            reconnectReason: reason
        )
    }

    private func sanitizeError(_ message: String) -> String {
        let secrets = [publishURL, target.streamName].filter { $0.count >= 4 }
        var redacted = secrets.reduce(message) { nextValue, secret in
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

    private func resetConnectionState() {
        outboundChunkSize = 128
        messageStreamId = 0
        sentAVCSequenceHeader = false
        sentAACSequenceHeader = false
        lastAACAudioSpecificConfig = nil
        firstMediaPresentationTimeSeconds = nil
    }

    private func connect(
        onTransportStarted: (() throws -> Void)? = nil
    ) throws -> RTMPConnectionSession {
        guard !isStopRequested else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }

        statsLock.performLocked {
            self.currentStats.updateState(.connecting)
        }

        let parameters = target.scheme == "rtmps" ? NWParameters.tls : NWParameters.tcp
        guard let port = NWEndpoint.Port(rawValue: target.port) else {
            throw BroadcastRTMPPublisherError.invalidPublishURL
        }

        let nextConnection = NWConnection(host: NWEndpoint.Host(target.host), port: port, using: parameters)
        guard let session = installConnection(nextConnection) else {
            nextConnection.cancel()
            throw BroadcastRTMPPublisherError.publisherStopped
        }
        guard updateStatsIfCurrent(session, update: { stats in
            stats.recordConnectionGeneration(session.generation)
        }) else {
            nextConnection.cancel()
            throw BroadcastRTMPPublisherError.publisherStopped
        }

        let semaphore = DispatchSemaphore(value: 0)
        var connectedError: Error?
        var connectionReady = false
        nextConnection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                connectionReady = true
                semaphore.signal()
            case .failed(let error):
                if connectionReady {
                    self?.queue.async {
                        guard self?.isCurrentConnection(session) == true else {
                            return
                        }
                        self?.handleConnectionFailure(error)
                    }
                } else {
                    connectedError = error
                    semaphore.signal()
                }
            case .cancelled:
                if !connectionReady {
                    connectedError = BroadcastRTMPPublisherError.publisherStopped
                    semaphore.signal()
                }
            default:
                break
            }
        }
        nextConnection.start(queue: callbackQueue)
        try onTransportStarted?()

        guard semaphore.wait(timeout: .now() + 10) == .success else {
            throw BroadcastRTMPPublisherError.connectionTimeout
        }
        if let connectedError {
            throw BroadcastRTMPPublisherError.connectionFailed(connectedError.localizedDescription)
        }
        guard isCurrentConnection(session) else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }
        return session
    }

    private func performHandshake(_ session: RTMPConnectionSession) throws {
        statsLock.performLocked {
            self.currentStats.updateState(.handshaking)
        }

        var c0c1 = Data([3])
        c0c1.appendUInt32BE(UInt32(Date().timeIntervalSince1970))
        c0c1.appendUInt32BE(0)
        var seed: UInt32 = 0x4D4C4331
        for _ in 0..<(1536 - 8) {
            seed = 1103515245 &* seed &+ 12345
            c0c1.append(UInt8((seed >> 16) & 0xff))
        }
        try write(c0c1, session: session, countsTowardPeerBandwidth: false)

        let s0s1s2 = try readExactly(3073, session: session)
        guard s0s1s2.first == 3, s0s1s2.count == 3073 else {
            throw BroadcastRTMPPublisherError.handshakeFailed
        }
        try write(
            Data(s0s1s2[1...1536]),
            session: session,
            countsTowardPeerBandwidth: false
        )
    }

    private func sendSetChunkSize(_ size: Int) throws {
        var payload = Data()
        payload.appendUInt32BE(UInt32(size))
        try sendMessage(typeId: 1, streamId: 0, timestamp: 0, chunkStreamId: 2, payload: payload)
    }

    private func sendControlResponse(
        _ response: RTMPOutboundControlResponse,
        session: RTMPConnectionSession
    ) throws {
        guard isCurrentConnection(session) else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }
        try sendMessage(
            typeId: response.typeId,
            streamId: 0,
            timestamp: 0,
            chunkStreamId: 2,
            payload: response.payload,
            session: session,
            isControlResponse: true
        )
        statsLock.performLocked {
            switch response {
            case .acknowledgement(let sequence):
                self.currentStats.recordAcknowledgementSent(sequence: sequence)
            case .pingResponse:
                self.currentStats.recordPingResponse()
            case .windowAcknowledgementSize:
                break
            }
        }
    }

    private func sendConnect() throws {
        try sendCommand(
            name: "connect",
            transactionId: 1,
            commandObject: .object([
                "app": .string(target.appName),
                "type": .string("nonprivate"),
                "flashVer": .string("FMLE/3.0 (compatible; MobileLiveCaster)"),
                "tcUrl": .string(target.tcURL),
                "fpad": .bool(false),
                "capabilities": .number(15),
                "audioCodecs": .number(3575),
                "videoCodecs": .number(252),
                "videoFunction": .number(1),
                "objectEncoding": .number(0)
            ]),
            arguments: [],
            messageStreamId: 0
        )
    }

    private func sendCommand(
        name: String,
        transactionId: Double,
        commandObject: RTMPAMF0Value,
        arguments: [RTMPAMF0Value],
        messageStreamId: UInt32
    ) throws {
        var payload = Data()
        payload.appendAMF0(.string(name))
        payload.appendAMF0(.number(transactionId))
        payload.appendAMF0(commandObject)
        arguments.forEach { payload.appendAMF0($0) }
        try sendMessage(typeId: 20, streamId: messageStreamId, timestamp: 0, chunkStreamId: 3, payload: payload)
    }

    private func waitForCommandResult(transactionId: Double, session: RTMPConnectionSession) throws {
        while true {
            let message = try readMessageDuringSetup(session)
            guard message.typeId == 20 || message.typeId == 17 else {
                continue
            }
            var reader = RTMPAMF0Reader(data: message.typeId == 17 ? Data(message.payload.dropFirst()) : message.payload)
            let values = reader.readAll()
            guard values.count >= 2 else {
                continue
            }
            if values[0] == .string("_error") {
                throw BroadcastRTMPPublisherError.commandRejected(String(describing: values))
            }
            if values[0] == .string("_result"), values[1] == .number(transactionId) {
                return
            }
        }
    }

    private func waitForCreateStreamResult(transactionId: Double, session: RTMPConnectionSession) throws -> Int {
        while true {
            let message = try readMessageDuringSetup(session)
            guard message.typeId == 20 || message.typeId == 17 else {
                continue
            }
            var reader = RTMPAMF0Reader(data: message.typeId == 17 ? Data(message.payload.dropFirst()) : message.payload)
            let values = reader.readAll()
            guard values.count >= 4 else {
                continue
            }
            if values[0] == .string("_error") {
                throw BroadcastRTMPPublisherError.commandRejected(String(describing: values))
            }
            if values[0] == .string("_result"), values[1] == .number(transactionId), case .number(let streamId) = values[3] {
                let parsed = Int(streamId)
                guard parsed > 0 else {
                    throw BroadcastRTMPPublisherError.createStreamFailed
                }
                return parsed
            }
        }
    }

    private func waitForPublishStart(session: RTMPConnectionSession) throws {
        while true {
            let message = try readMessageDuringSetup(session)
            guard message.typeId == 20 || message.typeId == 17 else {
                continue
            }
            var reader = RTMPAMF0Reader(data: message.typeId == 17 ? Data(message.payload.dropFirst()) : message.payload)
            let values = reader.readAll()
            guard !values.isEmpty else {
                continue
            }
            if values[0] == .string("_error") {
                throw BroadcastRTMPPublisherError.commandRejected(String(describing: values))
            }
            guard values[0] == .string("onStatus") else {
                continue
            }
            guard let statusObject = values.compactMap({ value -> [String: RTMPAMF0Value]? in
                if case .object(let object) = value {
                    return object
                }
                return nil
            }).last else {
                continue
            }
            let code: String
            if case .some(.string(let value)) = statusObject["code"] {
                code = value
            } else {
                code = ""
            }
            if code == "NetStream.Publish.Start" {
                return
            }
            let level: String
            if case .some(.string(let value)) = statusObject["level"] {
                level = value
            } else {
                level = ""
            }
            if level.lowercased() == "error" || code.hasPrefix("NetStream.Publish.") {
                throw BroadcastRTMPPublisherError.commandRejected(code.isEmpty ? String(describing: statusObject) : code)
            }
        }
    }

    private func startPostPublishReceivePump(_ session: RTMPConnectionSession) {
        guard updateStatsIfCurrent(session, update: { stats in
            stats.recordPostPublishReceivePumpStart()
        }) else {
            return
        }
        receiveQueue.async { [weak self] in
            self?.runPostPublishReceivePump(session)
        }
    }

    private func runPostPublishReceivePump(_ session: RTMPConnectionSession) {
        while isCurrentConnection(session) {
            do {
                _ = try readMessage(session, timeoutMilliseconds: nil) { [weak self] response in
                    self?.enqueueControlResponse(response, session: session)
                }
            } catch {
                guard isCurrentConnection(session) else {
                    return
                }
                queue.async { [weak self] in
                    guard let self, self.isCurrentConnection(session) else {
                        return
                    }
                    self.handleConnectionFailure(error)
                }
                return
            }
        }
    }

    private func enqueueControlResponse(
        _ response: RTMPOutboundControlResponse,
        session: RTMPConnectionSession
    ) {
        guard isCurrentConnection(session) else {
            return
        }
        let shouldScheduleDrain = pendingControlResponseLock.performLocked { () -> Bool in
            if !pendingControlResponseOverflowed,
               !pendingControlResponses.append(RTMPPendingControlResponse(response: response, session: session)) {
                pendingControlResponseOverflowed = true
            }
            guard !pendingControlResponseDrainScheduled else {
                return false
            }
            pendingControlResponseDrainScheduled = true
            return true
        }
        guard shouldScheduleDrain else {
            return
        }
        queue.async { [weak self] in
            guard let self else {
                return
            }
            do {
                try self.drainPendingControlResponsesOnPublisherQueue()
            } catch {
                guard !self.isStopRequested else {
                    return
                }
                self.handleConnectionFailure(error)
            }
        }
    }

    private func drainPendingControlResponsesOnPublisherQueue() throws {
        while true {
            let next = pendingControlResponseLock.performLocked {
                () -> (pending: RTMPPendingControlResponse?, overflowed: Bool) in
                if pendingControlResponseOverflowed {
                    pendingControlResponses.removeAll()
                    pendingControlResponseOverflowed = false
                    pendingControlResponseDrainScheduled = false
                    return (nil, true)
                }
                guard let pending = pendingControlResponses.popFirst() else {
                    pendingControlResponseDrainScheduled = false
                    return (nil, false)
                }
                return (pending, false)
            }
            if next.overflowed {
                throw BroadcastRTMPPublisherError.controlResponseQueueOverflow
            }
            guard let pending = next.pending else {
                return
            }
            guard isCurrentConnection(pending.session) else {
                continue
            }
            try sendControlResponse(pending.response, session: pending.session)
        }
    }

    private func readMessageDuringSetup(_ session: RTMPConnectionSession) throws -> RTMPMessage {
        try readMessage(session) { response in
            try self.sendControlResponse(response, session: session)
        }
    }

    private func readMessage(
        _ session: RTMPConnectionSession,
        timeoutMilliseconds: Int? = 10_000,
        responseHandler: (RTMPOutboundControlResponse) throws -> Void
    ) throws -> RTMPMessage {
        while true {
            let basicHeader = try readBasicHeader(
                session,
                timeoutMilliseconds: timeoutMilliseconds,
                responseHandler: responseHandler
            )
            let messageHeaderLength: Int
            switch basicHeader.format {
            case 0:
                messageHeaderLength = 11
            case 1:
                messageHeaderLength = 7
            case 2:
                messageHeaderLength = 3
            default:
                messageHeaderLength = 0
            }
            let messageHeader = try readRTMPBytes(
                messageHeaderLength,
                session: session,
                timeoutMilliseconds: timeoutMilliseconds,
                responseHandler: responseHandler
            )
            let plan = try session.chunkParserState.prepareChunk(
                format: basicHeader.format,
                chunkStreamId: basicHeader.chunkStreamId,
                messageHeader: messageHeader,
                inboundChunkSize: session.inboundChunkSize
            )
            let extendedTimestamp: UInt32?
            if plan.requiresExtendedTimestamp {
                let bytes = try readRTMPBytes(
                    4,
                    session: session,
                    timeoutMilliseconds: timeoutMilliseconds,
                    responseHandler: responseHandler
                )
                extendedTimestamp = (UInt32(bytes[0]) << 24)
                    | (UInt32(bytes[1]) << 16)
                    | (UInt32(bytes[2]) << 8)
                    | UInt32(bytes[3])
            } else {
                extendedTimestamp = nil
            }
            let payload = try readRTMPBytes(
                plan.payloadLength,
                session: session,
                timeoutMilliseconds: timeoutMilliseconds,
                responseHandler: responseHandler
            )
            guard let message = try session.chunkParserState.completeChunk(
                plan,
                extendedTimestamp: extendedTimestamp,
                payload: payload
            ) else {
                continue
            }
            let update = session.inboundControlState.process(
                typeId: message.typeId,
                payload: message.payload
            )
            try applyInboundControlUpdate(
                update,
                session: session,
                responseHandler: responseHandler
            )
            if update.consumed {
                continue
            }
            return message
        }
    }

    private func readBasicHeader(
        _ session: RTMPConnectionSession,
        timeoutMilliseconds: Int?,
        responseHandler: (RTMPOutboundControlResponse) throws -> Void
    ) throws -> (format: UInt8, chunkStreamId: Int) {
        let first = try readRTMPBytes(
            1,
            session: session,
            timeoutMilliseconds: timeoutMilliseconds,
            responseHandler: responseHandler
        )[0]
        let format = first >> 6
        var chunkStreamId = Int(first & 0x3f)
        if chunkStreamId == 0 {
            chunkStreamId = Int(
                try readRTMPBytes(
                    1,
                    session: session,
                    timeoutMilliseconds: timeoutMilliseconds,
                    responseHandler: responseHandler
                )[0]
            ) + 64
        } else if chunkStreamId == 1 {
            let bytes = try readRTMPBytes(
                2,
                session: session,
                timeoutMilliseconds: timeoutMilliseconds,
                responseHandler: responseHandler
            )
            chunkStreamId = Int(bytes[0]) + Int(bytes[1]) * 256 + 64
        }
        return (format, chunkStreamId)
    }

    private func readRTMPBytes(
        _ count: Int,
        session: RTMPConnectionSession,
        timeoutMilliseconds: Int?,
        responseHandler: (RTMPOutboundControlResponse) throws -> Void
    ) throws -> Data {
        let data = try readExactly(
            count,
            session: session,
            timeoutMilliseconds: timeoutMilliseconds
        )
        guard updateStatsIfCurrent(session, update: { stats in
            stats.recordInboundBytes(data.count)
        }) else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }
        let responses = session.inboundControlState.recordReceivedBytes(data.count)
        for response in responses {
            try responseHandler(response)
        }
        return data
    }

    private func applyInboundControlUpdate(
        _ update: RTMPInboundControlUpdate,
        session: RTMPConnectionSession,
        responseHandler: (RTMPOutboundControlResponse) throws -> Void
    ) throws {
        if let inboundChunkSize = update.inboundChunkSize {
            session.inboundChunkSize = inboundChunkSize
        }
        if let abortChunkStreamId = update.abortChunkStreamId {
            session.chunkParserState.abort(chunkStreamId: abortChunkStreamId)
        }
        if let peerAcknowledgementSequence = update.peerAcknowledgementSequence {
            _ = session.outboundFlowController.recordAcknowledgement(
                peerAcknowledgementSequence
            )
        }
        if let peerBandwidthWindowSize = update.peerBandwidthWindowSize {
            session.outboundFlowController.setPeerBandwidthWindow(
                peerBandwidthWindowSize
            )
        }
        guard updateStatsIfCurrent(session, update: { stats in
            if let inboundChunkSize = update.inboundChunkSize {
                stats.recordInboundChunkSize(inboundChunkSize)
            }
            if let acknowledgementWindowSize = update.acknowledgementWindowSize {
                stats.recordAcknowledgementWindowSize(acknowledgementWindowSize)
            }
            if
                let peerBandwidthWindowSize = update.peerBandwidthWindowSize,
                let peerBandwidthLimitType = update.peerBandwidthLimitType
            {
                stats.recordPeerBandwidth(
                    windowSize: peerBandwidthWindowSize,
                    limitType: peerBandwidthLimitType
                )
            }
            if update.pingRequestTimestamp != nil {
                stats.recordPingRequest()
            }
        }) else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }
        for response in update.responses {
            try responseHandler(response)
        }
    }

    private func publishVideoFrameLocked(_ frame: BroadcastEncodedVideoFrame) {
        guard stats.state == .published, messageStreamId > 0 else {
            statsLock.performLocked {
                self.currentStats.recordDroppedVideoFrame()
            }
            return
        }
        guard let timestampMs = relativeTimestampMs(frame.presentationTimeSeconds) else {
            statsLock.performLocked {
                self.currentStats.recordDroppedVideoFrame()
            }
            logger.error("Dropping RTMP video frame with an invalid presentation timestamp")
            return
        }

        do {
            if !sentAVCSequenceHeader {
                guard frame.isKeyframe, try sendAVCSequenceHeader(frame) else {
                    statsLock.performLocked {
                        self.currentStats.recordDroppedVideoFrame()
                    }
                    return
                }
                sentAVCSequenceHeader = true
            }

            var payload = Data()
            payload.append((frame.isKeyframe ? UInt8(1) : UInt8(2)) << 4 | 7)
            payload.append(1)
            payload.appendUInt24BE(0)
            payload.append(frame.avccPayload)
            try sendMessage(typeId: 9, streamId: messageStreamId, timestamp: timestampMs, chunkStreamId: 6, payload: payload)
            statsLock.performLocked {
                self.currentStats.recordVideoMessage(bytes: payload.count, timestampMs: timestampMs)
            }
        } catch {
            handleConnectionFailure(error)
        }
    }

    private func publishAudioFrameLocked(_ frame: BroadcastEncodedAudioFrame) {
        guard stats.state == .published, messageStreamId > 0 else {
            statsLock.performLocked {
                self.currentStats.recordDroppedAudioFrame()
            }
            return
        }
        guard let timestampMs = relativeTimestampMs(frame.presentationTimeSeconds) else {
            statsLock.performLocked {
                self.currentStats.recordDroppedAudioFrame()
            }
            logger.error("Dropping RTMP audio frame with an invalid presentation timestamp")
            return
        }

        do {
            if !sentAACSequenceHeader || lastAACAudioSpecificConfig != frame.audioSpecificConfig {
                try sendAACSequenceHeader(frame)
                sentAACSequenceHeader = true
                lastAACAudioSpecificConfig = frame.audioSpecificConfig
            }

            var payload = Data()
            payload.append(aacAudioHeader(channelCount: frame.channelCount))
            payload.append(1)
            payload.append(frame.aacPayload)
            try sendMessage(typeId: 8, streamId: messageStreamId, timestamp: timestampMs, chunkStreamId: 4, payload: payload)
            statsLock.performLocked {
                self.currentStats.recordAudioMessage(bytes: payload.count, timestampMs: timestampMs)
            }
        } catch {
            handleConnectionFailure(error)
        }
    }

    private func sendAVCSequenceHeader(_ frame: BroadcastEncodedVideoFrame) throws -> Bool {
        guard
            let sps = frame.parameterSets.first(where: { ($0.first.map { $0 & 0x1f } ?? 0) == 7 }),
            let pps = frame.parameterSets.first(where: { ($0.first.map { $0 & 0x1f } ?? 0) == 8 }),
            sps.count >= 4
        else {
            return false
        }

        var config = Data()
        config.append(1)
        config.append(sps[1])
        config.append(sps[2])
        config.append(sps[3])
        config.append(0xff)
        config.append(0xe1)
        config.appendUInt16BE(UInt16(sps.count))
        config.append(sps)
        config.append(1)
        config.appendUInt16BE(UInt16(pps.count))
        config.append(pps)

        var payload = Data()
        payload.append(0x17)
        payload.append(0)
        payload.appendUInt24BE(0)
        payload.append(config)
        try sendMessage(typeId: 9, streamId: messageStreamId, timestamp: 0, chunkStreamId: 6, payload: payload)
        return true
    }

    private func sendAACSequenceHeader(_ frame: BroadcastEncodedAudioFrame) throws {
        var payload = Data()
        payload.append(aacAudioHeader(channelCount: frame.channelCount))
        payload.append(0)
        payload.append(frame.audioSpecificConfig)
        try sendMessage(typeId: 8, streamId: messageStreamId, timestamp: 0, chunkStreamId: 4, payload: payload)
    }

    private func aacAudioHeader(channelCount: Int) -> UInt8 {
        LiveCasterAACFraming.flvAudioTagHeader(channelCount: channelCount)
    }

    private func relativeTimestampMs(_ presentationTimeSeconds: Double) -> Int? {
        guard checkedRTMPTimestampMilliseconds(presentationTimeSeconds) != nil else {
            return nil
        }
        if
            let firstMediaPresentationTimeSeconds,
            checkedRTMPTimestampMilliseconds(firstMediaPresentationTimeSeconds) == nil
        {
            self.firstMediaPresentationTimeSeconds = nil
        }
        if firstMediaPresentationTimeSeconds == nil {
            firstMediaPresentationTimeSeconds = presentationTimeSeconds
        }
        let base = firstMediaPresentationTimeSeconds ?? presentationTimeSeconds
        return checkedRTMPRelativeTimestampMs(
            presentationTimeSeconds,
            relativeTo: base
        )
    }

    private func sendMessage(
        typeId: UInt8,
        streamId: UInt32,
        timestamp: Int,
        chunkStreamId: UInt8,
        payload: Data,
        session: RTMPConnectionSession? = nil,
        isControlResponse: Bool = false
    ) throws {
        let wireTimestamp = rtmpTimestamp32(timestamp)
        let extendedTimestamp = wireTimestamp >= 0x00ff_ffff
        var remaining = payload
        var firstChunk = true

        while !remaining.isEmpty || firstChunk {
            if !isControlResponse {
                try drainPendingControlResponsesOnPublisherQueue()
            }
            var chunk = Data()
            chunk.append((firstChunk ? UInt8(0) : UInt8(0xc0)) | chunkStreamId)
            if firstChunk {
                chunk.appendUInt24BE(extendedTimestamp ? 0x00ff_ffff : wireTimestamp)
                chunk.appendUInt24BE(UInt32(payload.count))
                chunk.append(typeId)
                chunk.appendUInt32LE(streamId)
                if extendedTimestamp {
                    chunk.appendUInt32BE(wireTimestamp)
                }
            } else if extendedTimestamp {
                chunk.appendUInt32BE(wireTimestamp)
            }

            let payloadCount = min(outboundChunkSize, remaining.count)
            if payloadCount > 0 {
                chunk.append(remaining.prefix(payloadCount))
                remaining.removeFirst(payloadCount)
            }
            try write(
                chunk,
                session: session,
                isControlResponse: isControlResponse
            )
            firstChunk = false
        }
    }

    private func write(
        _ data: Data,
        session expectedSession: RTMPConnectionSession? = nil,
        countsTowardPeerBandwidth: Bool = true,
        isControlResponse: Bool = false
    ) throws {
        guard
            let session = currentConnectionSession(),
            expectedSession == nil || expectedSession === session,
            isCurrentConnection(session)
        else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }

        var offset = 0
        while offset < data.count {
            guard isCurrentConnection(session) else {
                throw BroadcastRTMPPublisherError.publisherStopped
            }
            let remainingByteCount = data.count - offset
            let segmentByteCount: Int
            if countsTowardPeerBandwidth {
                var waitingError: Error?
                let reservation = session.outboundFlowController.reserveAvailableByteCount(
                    maximumByteCount: remainingByteCount,
                    isControlResponse: isControlResponse,
                    controlReserveBytes: FlowControlPolicy.controlReserveBytes,
                    timeoutMilliseconds: FlowControlPolicy.acknowledgementWaitMilliseconds,
                    onWait: { [weak self] in
                        guard let self, self.isCurrentConnection(session) else {
                            return false
                        }
                        guard !isControlResponse else {
                            return true
                        }
                        do {
                            try self.drainPendingControlResponsesOnPublisherQueue()
                            return true
                        } catch {
                            waitingError = error
                            return false
                        }
                    }
                )
                if let waitingError {
                    throw waitingError
                }
                switch reservation.admission {
                case .admitted:
                    guard reservation.byteCount > 0 else {
                        throw BroadcastRTMPPublisherError.publisherStopped
                    }
                    segmentByteCount = reservation.byteCount
                case .timedOut:
                    let flowState = session.outboundFlowController.snapshot()
                    throw BroadcastRTMPPublisherError.peerAcknowledgementTimeout(
                        unacknowledgedBytes: flowState.sentButUnacknowledgedBytes,
                        windowSize: flowState.peerBandwidthWindowSize
                    )
                case .invalidated, .interrupted:
                    throw BroadcastRTMPPublisherError.publisherStopped
                }
            } else {
                segmentByteCount = remainingByteCount
            }

            let segment: Data
            if offset == 0, segmentByteCount == data.count {
                segment = data
            } else {
                segment = data.subdata(in: offset..<(offset + segmentByteCount))
            }
            try sendNetworkSegment(segment, session: session)
            offset += segmentByteCount
        }
    }

    private func sendNetworkSegment(_ data: Data, session: RTMPConnectionSession) throws {
        guard isCurrentConnection(session) else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }

        let semaphore = DispatchSemaphore(value: 0)
        var writeError: Error?
        session.connection.send(content: data, completion: .contentProcessed { error in
            writeError = error
            semaphore.signal()
        })
        guard semaphore.wait(timeout: .now() + 10) == .success else {
            throw BroadcastRTMPPublisherError.writeTimeout
        }
        if let writeError {
            throw BroadcastRTMPPublisherError.writeFailed(writeError.localizedDescription)
        }
        guard updateStatsIfCurrent(session, update: { stats in
            stats.recordBytesWritten(data.count)
        }) else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }
    }

    private func readExactly(
        _ count: Int,
        session: RTMPConnectionSession,
        timeoutMilliseconds: Int? = 10_000
    ) throws -> Data {
        guard count > 0 else {
            return Data()
        }
        guard isCurrentConnection(session) else {
            throw BroadcastRTMPPublisherError.publisherStopped
        }

        var output = Data()
        while output.count < count {
            guard isCurrentConnection(session) else {
                throw BroadcastRTMPPublisherError.publisherStopped
            }
            let semaphore = DispatchSemaphore(value: 0)
            var chunk = Data()
            var readError: Error?
            let requested = count - output.count
            session.connection.receive(minimumIncompleteLength: 1, maximumLength: requested) { data, _, _, error in
                if let data {
                    chunk = data
                }
                readError = error
                semaphore.signal()
            }

            if let timeoutMilliseconds {
                guard semaphore.wait(
                    timeout: .now() + .milliseconds(max(1, timeoutMilliseconds))
                ) == .success else {
                    throw BroadcastRTMPPublisherError.readTimeout(count)
                }
            } else {
                while semaphore.wait(timeout: .now() + .seconds(1)) != .success {
                    guard isCurrentConnection(session) else {
                        throw BroadcastRTMPPublisherError.publisherStopped
                    }
                }
            }
            if let readError {
                throw BroadcastRTMPPublisherError.connectionFailed(readError.localizedDescription)
            }
            guard isCurrentConnection(session) else {
                throw BroadcastRTMPPublisherError.publisherStopped
            }
            guard !chunk.isEmpty else {
                throw BroadcastRTMPPublisherError.connectionFailed("Remote host closed the connection")
            }
            output.append(chunk)
        }
        return output
    }
}

private struct BroadcastAudioInputSignature: Equatable {
    let sampleRate: Double
    let channelCount: UInt32
    let formatID: AudioFormatID
    let formatFlags: AudioFormatFlags
    let bytesPerPacket: UInt32
    let framesPerPacket: UInt32
    let bytesPerFrame: UInt32
    let bitsPerChannel: UInt32
}

// A zero-packet success signals EOF. Preserve the resampler between ReplayKit buffers.
private let awaitingPCMInput: OSStatus = -1_001_001

private struct BroadcastAudioConverterInputContext {
    var exhaustionStatus: OSStatus = noErr
    let data: UnsafeRawPointer
    let dataSize: UInt32
    let channelCount: UInt32
    let packetCount: UInt32
    var consumed = false
}

private let audioConverterInputCallback: AudioConverterComplexInputDataProc = { _, ioNumberDataPackets, ioData, _, userData in
    guard let userData else {
        ioNumberDataPackets.pointee = 0
        return kAudio_ParamError
    }

    let context = userData.assumingMemoryBound(to: BroadcastAudioConverterInputContext.self)
    guard !context.pointee.consumed else {
        ioNumberDataPackets.pointee = 0
        return context.pointee.exhaustionStatus
    }

    ioNumberDataPackets.pointee = context.pointee.packetCount
    ioData.pointee.mNumberBuffers = 1
    ioData.pointee.mBuffers = AudioBuffer(
        mNumberChannels: context.pointee.channelCount,
        mDataByteSize: context.pointee.dataSize,
        mData: UnsafeMutableRawPointer(mutating: context.pointee.data)
    )
    context.pointee.consumed = true
    return noErr
}

private final class BroadcastAudioPCMConverter {
    private let outputFormat: AudioStreamBasicDescription
    private var converter: AudioConverterRef?
    private var inputSignature: BroadcastAudioInputSignature?

    init(outputFormat: AudioStreamBasicDescription) {
        self.outputFormat = outputFormat
    }

    deinit {
        finish()
    }

    func finish() {
        if let converter {
            AudioConverterDispose(converter)
        }
        converter = nil
        inputSignature = nil
    }

    func reset() -> OSStatus {
        guard let converter else { return noErr }
        return AudioConverterReset(converter)
    }

    func convert(sampleBuffer: CMSampleBuffer) throws -> BroadcastPCMAudioFrame {
        let presentationTime = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        guard presentationTime.isValid, presentationTime.isNumeric else {
            throw BroadcastAudioEncoderError.invalidPresentationTime
        }
        let presentationTimeSeconds = CMTimeGetSeconds(presentationTime)
        guard presentationTimeSeconds.isFinite else {
            throw BroadcastAudioEncoderError.invalidPresentationTime
        }
        guard let formatDescription = CMSampleBufferGetFormatDescription(sampleBuffer) else {
            throw BroadcastAudioEncoderError.formatDescriptionMissing
        }
        guard let inputFormatPointer = CMAudioFormatDescriptionGetStreamBasicDescription(formatDescription) else {
            throw BroadcastAudioEncoderError.formatDescriptionMissing
        }
        var inputFormat = inputFormatPointer.pointee
        try configureConverterIfNeeded(inputFormat: &inputFormat)

        guard let converter else {
            throw BroadcastAudioEncoderError.converterCreateFailed(kAudio_ParamError)
        }
        guard let dataBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) else {
            throw BroadcastAudioEncoderError.dataBufferMissing
        }

        let inputData = Self.copyBlockBufferData(dataBuffer)
        let inputPacketCount = UInt32(max(CMSampleBufferGetNumSamples(sampleBuffer), 0))
        guard !inputData.isEmpty, inputPacketCount > 0 else {
            return BroadcastPCMAudioFrame(
                source: .mixed,
                presentationTimeSeconds: 0,
                durationSeconds: 0,
                sampleRate: outputFormat.mSampleRate,
                channelCount: Int(outputFormat.mChannelsPerFrame),
                samples: []
            )
        }

        let outputFrameCapacity = max(
            1,
            Int(ceil(Double(inputPacketCount) * outputFormat.mSampleRate / max(inputFormat.mSampleRate, 1))) + 2048
        )
        let outputBufferSize = max(outputFrameCapacity * Int(outputFormat.mBytesPerFrame), Int(outputFormat.mBytesPerFrame))
        var outputData = Data(count: outputBufferSize)

        let samples = try inputData.withUnsafeBytes { inputBytes -> [Float] in
            guard let inputBaseAddress = inputBytes.baseAddress else {
                return []
            }
            var inputContext = BroadcastAudioConverterInputContext(
                data: inputBaseAddress,
                dataSize: UInt32(inputData.count),
                channelCount: inputFormat.mChannelsPerFrame,
                packetCount: inputPacketCount
            )

            if inputFormat.mSampleRate != outputFormat.mSampleRate {
                inputContext.exhaustionStatus = awaitingPCMInput
            }
            return try outputData.withUnsafeMutableBytes { outputBytes -> [Float] in
                guard let outputBaseAddress = outputBytes.baseAddress else {
                    return []
                }

                var outputBufferList = AudioBufferList(
                    mNumberBuffers: 1,
                    mBuffers: AudioBuffer(
                        mNumberChannels: outputFormat.mChannelsPerFrame,
                        mDataByteSize: UInt32(outputBufferSize),
                        mData: outputBaseAddress
                    )
                )
                var outputPacketCount = UInt32(outputFrameCapacity)
                let convertStatus = AudioConverterFillComplexBuffer(
                    converter,
                    audioConverterInputCallback,
                    &inputContext,
                    &outputPacketCount,
                    &outputBufferList,
                    nil
                )
                guard convertStatus == noErr || convertStatus == awaitingPCMInput else {
                    throw BroadcastAudioEncoderError.encodeFailed(convertStatus)
                }

                let validByteCount = min(
                    Int(outputBufferList.mBuffers.mDataByteSize),
                    Int(outputPacketCount) * Int(outputFormat.mBytesPerFrame)
                )
                guard validByteCount > 0 else {
                    return []
                }

                let convertedData = Data(bytes: outputBaseAddress, count: validByteCount)
                return convertedData.withUnsafeBytes { convertedBytes in
                    let floatBuffer = convertedBytes.bindMemory(to: Float.self)
                    return Array(floatBuffer.prefix(validByteCount / MemoryLayout<Float>.size))
                }
            }
        }

        let duration = CMSampleBufferGetDuration(sampleBuffer)
        let durationSeconds: Double
        if duration.isValid, duration.isNumeric {
            let seconds = CMTimeGetSeconds(duration)
            durationSeconds = seconds.isFinite ? seconds : 0
        } else {
            durationSeconds = 0
        }
        return BroadcastPCMAudioFrame(
            source: .mixed,
            presentationTimeSeconds: presentationTimeSeconds,
            durationSeconds: durationSeconds,
            sampleRate: outputFormat.mSampleRate,
            channelCount: Int(outputFormat.mChannelsPerFrame),
            samples: samples
        )
    }

    private func configureConverterIfNeeded(inputFormat: inout AudioStreamBasicDescription) throws {
        guard inputFormat.mFormatID == kAudioFormatLinearPCM else {
            throw BroadcastAudioEncoderError.unsupportedInputFormat(inputFormat.mFormatID)
        }

        let signature = BroadcastAudioInputSignature(
            sampleRate: inputFormat.mSampleRate,
            channelCount: inputFormat.mChannelsPerFrame,
            formatID: inputFormat.mFormatID,
            formatFlags: inputFormat.mFormatFlags,
            bytesPerPacket: inputFormat.mBytesPerPacket,
            framesPerPacket: inputFormat.mFramesPerPacket,
            bytesPerFrame: inputFormat.mBytesPerFrame,
            bitsPerChannel: inputFormat.mBitsPerChannel
        )

        guard signature != inputSignature else {
            return
        }

        var nextOutputFormat = outputFormat
        var nextConverter: AudioConverterRef?
        let createStatus = AudioConverterNew(&inputFormat, &nextOutputFormat, &nextConverter)
        guard createStatus == noErr, let nextConverter else {
            throw BroadcastAudioEncoderError.converterCreateFailed(createStatus)
        }

        if let converter {
            AudioConverterDispose(converter)
        }
        converter = nextConverter
        inputSignature = signature
    }

    private static func copyBlockBufferData(_ blockBuffer: CMBlockBuffer) -> Data {
        let dataLength = CMBlockBufferGetDataLength(blockBuffer)
        guard dataLength > 0 else {
            return Data()
        }

        var data = Data(count: dataLength)
        data.withUnsafeMutableBytes { destination in
            guard let baseAddress = destination.baseAddress else {
                return
            }
            CMBlockBufferCopyDataBytes(blockBuffer, atOffset: 0, dataLength: dataLength, destination: baseAddress)
        }
        return data
    }
}

private final class BroadcastMicrophoneProcessor {
    private static let gateHysteresisRatio: Float = 0.7
    private static let gateEnvelopeReleaseSeconds: Double = 0.030
    private static let gateHoldSeconds: Double = 0.080
    private static let gateAttackSeconds: Double = 0.005
    private static let gateReleaseSeconds: Double = 0.120
    private static let gateUnityEpsilon: Float = 0.0001
    private static let compressorThresholdDb: Double = -12
    private static let compressorKneeDb: Double = 6
    private static let compressorAttackSeconds: Double = 0.008
    private static let compressorReleaseSeconds: Double = 0.120
    private static let compressorMinimumAmplitude: Float = 0.000_001
    private static let compressorUnityEpsilon: Float = 0.0001
    private static let compressorMaximumReportedReductionDb: Float = 120
    private static let fallbackSampleRate: Double = 48_000
    private static let minimumSampleRate: Double = 8_000
    private static let maximumSampleRate: Double = 192_000
    private static let lowShelfFrequencyHz: Double = 120
    private static let midPeakFrequencyHz: Double = 1_500
    private static let midPeakQ: Double = 0.8
    private static let highShelfFrequencyHz: Double = 6_000
    private static let maximumEQFrequencyRatio: Double = 0.45
    private static let minimumBiquadA0: Double = 1e-12
    private static let pitchMinimumDelaySeconds: Double = 0.012
    private static let pitchMaximumDelaySeconds: Double = 0.052
    private static let reverbFirstTapSeconds: Double = 0.0297
    private static let reverbSecondTapSeconds: Double = 0.0411
    private static let reverbThirdTapSeconds: Double = 0.0537
    private static let reverbFirstTapWeight: Float = 0.52
    private static let reverbSecondTapWeight: Float = 0.31
    private static let reverbThirdTapWeight: Float = 0.17
    private static let reverbFeedback: Float = 0.42
    private static let reverbFeedbackLimit: Float = 2
    private static let reverbStateLimit: Float = 4
    private static let dspStateLimit: Float = 256

    private let configuration: BroadcastMicEffectsConfiguration
    private let gain: Float
    private let gateOpenThreshold: Float
    private let gateCloseThreshold: Float
    private let compressorEnabled: Bool
    private let compressorRatio: Float
    private let resolvedCompressorThresholdDb: Double
    private let resolvedCompressorKneeDb: Double
    private let resolvedCompressorAttackSeconds: Double
    private let resolvedCompressorReleaseSeconds: Double
    private let compressorMakeupGain: Float
    private let equalizerEnabled: Bool
    private let pitchShiftEnabled: Bool
    private let reverbEnabled: Bool
    private let extendedEffectsBypassed: Bool
    private var gateEnvelope: Float = 0
    private var gateIsOpen = false
    private var gateGain: Float = 0
    private var gateHoldFramesRemaining = 0
    private var compressorGain: Float = 1
    private var robotPhase: Float = 0
    private var partialFrameSampleCount = 0
    private var partialFramePeak: Float = 0
    private var partialFrameGateGain: Float = 0
    private var partialFrameCompressorPeak: Float = 0
    private var partialFrameCompressorGain: Float = 1
    private var partialFrameChannelCount = 0
    private var processingSampleRate: Double = 0
    private var extendedEffectsSampleRate: Double = 0
    private var extendedEffectsChannelCount = 0
    private var equalizer: StereoThreeBandEqualizer?
    private var pitchShifter: DualWindowPitchShifter?
    private var roomReverb: ThreeTapRoomReverb?

    init(configuration: BroadcastMicEffectsConfiguration) {
        self.configuration = configuration
        gain = Float(Darwin.pow(10.0, Double(configuration.inputGainDb) / 20.0))
        gateOpenThreshold = Float(Darwin.pow(10.0, Double(configuration.noiseGateDb) / 20.0))
        gateCloseThreshold = gateOpenThreshold * Self.gateHysteresisRatio
        if configuration.compressorAdvancedEnabled {
            compressorRatio = configuration.compressorRatio
            resolvedCompressorThresholdDb = Double(configuration.compressorThresholdDb)
            resolvedCompressorKneeDb = Double(configuration.compressorKneeDb)
            resolvedCompressorAttackSeconds = Double(configuration.compressorAttackMs) / 1_000
            resolvedCompressorReleaseSeconds = Double(configuration.compressorReleaseMs) / 1_000
            compressorMakeupGain = Float(
                Darwin.pow(10.0, Double(configuration.compressorMakeupGainDb) / 20.0)
            )
            compressorEnabled = configuration.compressorRatio > 1 || configuration.compressorMakeupGainDb > 0
        } else {
            compressorRatio = 1 + configuration.compression * 7
            resolvedCompressorThresholdDb = Self.compressorThresholdDb
            resolvedCompressorKneeDb = Self.compressorKneeDb
            resolvedCompressorAttackSeconds = Self.compressorAttackSeconds
            resolvedCompressorReleaseSeconds = Self.compressorReleaseSeconds
            compressorMakeupGain = 1
            compressorEnabled = configuration.compression > 0
        }
        equalizerEnabled = configuration.enabled && (
            configuration.eqLowDb != 0 ||
            configuration.eqMidDb != 0 ||
            configuration.eqHighDb != 0
        )
        pitchShiftEnabled = configuration.enabled && configuration.voicePitchSemitones != 0
        reverbEnabled = configuration.enabled && configuration.reverbMix != 0
        extendedEffectsBypassed =
            configuration.eqLowDb == 0 &&
            configuration.eqMidDb == 0 &&
            configuration.eqHighDb == 0 &&
            configuration.voicePitchSemitones == 0 &&
            configuration.reverbMix == 0
    }

    func algorithmicLatencyFrames(sampleRate: Double) -> Int {
        guard pitchShiftEnabled else {
            return 0
        }
        let resolvedSampleRate = Self.resolveSampleRate(sampleRate)
        let minimum = max(Int((resolvedSampleRate * Self.pitchMinimumDelaySeconds).rounded()), 1)
        let maximum = max(
            Int((resolvedSampleRate * Self.pitchMaximumDelaySeconds).rounded()),
            minimum + 2
        )
        return (minimum + maximum) / 2
    }

    func alignmentWarmupFrames(sampleRate: Double) -> Int {
        guard pitchShiftEnabled else {
            return 0
        }
        let resolvedSampleRate = Self.resolveSampleRate(sampleRate)
        return max(Int((resolvedSampleRate * Self.pitchMaximumDelaySeconds).rounded()), 1)
    }

    func process(_ samples: [Float], channelCount: Int, sampleRate: Double) -> BroadcastMicrophoneProcessingResult {
        guard configuration.enabled, !samples.isEmpty else {
            return BroadcastMicrophoneProcessingResult(
                applied: false,
                samples: samples,
                gatedSamples: 0,
                limitedSamples: 0,
                compressedSamples: 0,
                maximumCompressorGainReductionDb: 0,
                algorithmicLatencyFrames: 0,
                alignmentWarmupFrames: 0,
                alignmentWarmupDiscardFrames: 0,
                alignmentReady: true
            )
        }

        let resolvedChannelCount = min(max(channelCount, 1), 2)
        let resolvedSampleRate = Self.resolveSampleRate(sampleRate)
        let robotStep = Float(2.0 * Double.pi * 32.0 / resolvedSampleRate)
        let envelopeReleaseCoefficient = Float(
            Darwin.exp(-1.0 / (Self.gateEnvelopeReleaseSeconds * resolvedSampleRate))
        )
        let gateHoldFrames = max(Int((Self.gateHoldSeconds * resolvedSampleRate).rounded()), 1)
        let gateAttackStep = Float(1.0 / max(Self.gateAttackSeconds * resolvedSampleRate, 1.0))
        let gateReleaseStep = Float(1.0 / max(Self.gateReleaseSeconds * resolvedSampleRate, 1.0))
        let compressorAttackCoefficient = Float(
            Darwin.exp(-1.0 / (resolvedCompressorAttackSeconds * resolvedSampleRate))
        )
        let compressorReleaseCoefficient = Float(
            Darwin.exp(-1.0 / (resolvedCompressorReleaseSeconds * resolvedSampleRate))
        )
        var processed = samples
        var gatedSamples = 0
        var limitedSamples = 0
        var compressedSamples = 0
        var maximumCompressorGainReductionDb: Float = 0
        var alignmentWarmupDiscardFrames = 0

        if partialFrameSampleCount > 0,
           partialFrameChannelCount != resolvedChannelCount ||
            (processingSampleRate > 0 && processingSampleRate != resolvedSampleRate) {
            resetPartialFrame()
        }
        processingSampleRate = resolvedSampleRate
        if !extendedEffectsBypassed {
            prepareExtendedEffects(sampleRate: resolvedSampleRate, channelCount: resolvedChannelCount)
        }
        let algorithmicLatencyFrames = pitchShifter?.algorithmicLatencyFrames ?? 0
        let alignmentWarmupFrames = pitchShifter?.maximumDelayFrames ?? 0
        var frameAlignmentReady = pitchShifter?.alignmentReady ?? true

        for sampleIndex in processed.indices {
            let isFrameStart = partialFrameSampleCount == 0
            if isFrameStart {
                partialFrameChannelCount = resolvedChannelCount
                partialFramePeak = 0
                let frameGateGain = gateGain
                partialFrameGateGain = frameGateGain
                partialFrameCompressorPeak = 0
                partialFrameCompressorGain = compressorGain
                frameAlignmentReady = pitchShifter?.alignmentReady ?? true
            }

            let channelIndex = partialFrameSampleCount
            let sample = processed[sampleIndex]
            let sanitizedSample = sample.isFinite ? sample : 0
            partialFramePeak = max(partialFramePeak, abs(sanitizedSample))
            let frameGateGain = partialFrameGateGain
            let frameIsGated = frameGateGain < 1 - Self.gateUnityEpsilon

            var normalized = sanitizedSample * frameGateGain

            if frameIsGated {
                gatedSamples += 1
            }

            normalized *= gain

            if equalizerEnabled, let equalizer {
                normalized = equalizer.process(normalized, channel: channelIndex)
            }

            if compressorEnabled {
                if normalized.isFinite {
                    partialFrameCompressorPeak = max(partialFrameCompressorPeak, abs(normalized))
                }
                let appliedGain = min(1, max(0, partialFrameCompressorGain))
                normalized *= appliedGain
                if appliedGain < 1 - Self.compressorUnityEpsilon {
                    compressedSamples += 1
                    maximumCompressorGainReductionDb = max(
                        maximumCompressorGainReductionDb,
                        Self.compressorGainReductionDb(appliedGain)
                    )
                }
                normalized *= compressorMakeupGain
            }

            switch configuration.presetId {
            case "bright":
                normalized += normalized * abs(normalized) * 0.16
            case "robot":
                if isFrameStart {
                    robotPhase = (robotPhase + robotStep).truncatingRemainder(dividingBy: 2 * Float.pi)
                }
                normalized *= 0.55 + 0.45 * Float(Darwin.sin(Double(robotPhase)))
            default:
                break
            }

            if pitchShiftEnabled, let pitchShifter {
                normalized = pitchShifter.process(normalized, channel: channelIndex)
            }
            if reverbEnabled, let roomReverb {
                normalized = roomReverb.process(normalized, channel: channelIndex)
            }
            if pitchShiftEnabled, !frameAlignmentReady {
                normalized = 0
            }

            if abs(normalized) > BroadcastAudioSoftLimiter.kneeStart {
                limitedSamples += 1
            }
            processed[sampleIndex] = BroadcastAudioSoftLimiter.limit(normalized)

            partialFrameSampleCount += 1
            if partialFrameSampleCount == partialFrameChannelCount {
                if pitchShiftEnabled, !frameAlignmentReady {
                    alignmentWarmupDiscardFrames += 1
                }
                pitchShifter?.advanceFrame()
                roomReverb?.advanceFrame()
                advanceGate(
                    framePeak: partialFramePeak,
                    envelopeReleaseCoefficient: envelopeReleaseCoefficient,
                    gateHoldFrames: gateHoldFrames,
                    gateAttackStep: gateAttackStep,
                    gateReleaseStep: gateReleaseStep
                )
                advanceCompressor(
                    framePeak: partialFrameCompressorPeak,
                    attackCoefficient: compressorAttackCoefficient,
                    releaseCoefficient: compressorReleaseCoefficient
                )
                resetPartialFrame()
            }
        }

        return BroadcastMicrophoneProcessingResult(
            applied: true,
            samples: processed,
            gatedSamples: gatedSamples,
            limitedSamples: limitedSamples,
            compressedSamples: compressedSamples,
            maximumCompressorGainReductionDb: maximumCompressorGainReductionDb,
            algorithmicLatencyFrames: algorithmicLatencyFrames,
            alignmentWarmupFrames: alignmentWarmupFrames,
            alignmentWarmupDiscardFrames: alignmentWarmupDiscardFrames,
            alignmentReady: pitchShifter?.alignmentReady ?? true
        )
    }

    func reset() {
        gateEnvelope = 0
        gateIsOpen = false
        gateGain = 0
        gateHoldFramesRemaining = 0
        compressorGain = 1
        robotPhase = 0
        resetPartialFrame()
        processingSampleRate = 0
        extendedEffectsSampleRate = 0
        extendedEffectsChannelCount = 0
        equalizer = nil
        pitchShifter = nil
        roomReverb = nil
    }
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED

    private var blockEngineScratch: [Float] = []
    private weak var blockEngineInUse: BroadcastBlockVoicePitchEngine?
    private var blockEngineNeedsReset = true
    private var blockEngineWarmupElapsedFrames = 0

    func blockEngineAppliedLatencyFrames(engine: BroadcastBlockVoicePitchEngine?) -> Int {
        guard pitchShiftEnabled, let engine else {
            return 0
        }
        return engine.latencyFrames
    }

    func processWithBlockEngine(
        _ samples: [Float],
        channelCount: Int,
        sampleRate: Double,
        engine: BroadcastBlockVoicePitchEngine?
    ) -> BroadcastMicrophoneProcessingResult {
        guard configuration.enabled, !samples.isEmpty, pitchShiftEnabled else {
            return process(samples, channelCount: channelCount, sampleRate: sampleRate)
        }
        let frameCount = samples.count / max(channelCount, 1)
        guard let engine else {
            return blockEngineSilence(sampleCount: samples.count, frameCount: frameCount, latencyFrames: 0, failures: 0)
        }
        let formatMatches = channelCount == engine.channelCount &&
            sampleRate.isFinite &&
            sampleRate > 0 &&
            sampleRate < 1_000_000_000 &&
            Int(sampleRate.rounded()) == engine.sampleRate
        guard formatMatches else {
            blockEngineNeedsReset = true
            return blockEngineSilence(
                sampleCount: samples.count,
                frameCount: frameCount,
                latencyFrames: engine.latencyFrames,
                failures: 1
            )
        }
        if processingSampleRate == 0 || blockEngineNeedsReset || blockEngineInUse !== engine {
            engine.reset()
            engine.setSemitones(configuration.voicePitchSemitones)
            blockEngineInUse = engine
            blockEngineNeedsReset = false
            blockEngineWarmupElapsedFrames = 0
        }

        let resolvedSampleRate = Self.resolveSampleRate(sampleRate)
        let robotStep = Float(2.0 * Double.pi * 32.0 / resolvedSampleRate)
        let envelopeReleaseCoefficient = Float(
            Darwin.exp(-1.0 / (Self.gateEnvelopeReleaseSeconds * resolvedSampleRate))
        )
        let gateHoldFrames = max(Int((Self.gateHoldSeconds * resolvedSampleRate).rounded()), 1)
        let gateAttackStep = Float(1.0 / max(Self.gateAttackSeconds * resolvedSampleRate, 1.0))
        let gateReleaseStep = Float(1.0 / max(Self.gateReleaseSeconds * resolvedSampleRate, 1.0))
        let compressorAttackCoefficient = Float(
            Darwin.exp(-1.0 / (resolvedCompressorAttackSeconds * resolvedSampleRate))
        )
        let compressorReleaseCoefficient = Float(
            Darwin.exp(-1.0 / (resolvedCompressorReleaseSeconds * resolvedSampleRate))
        )
        if partialFrameSampleCount > 0 {
            resetPartialFrame()
        }
        processingSampleRate = resolvedSampleRate
        prepareExtendedEffects(sampleRate: resolvedSampleRate, channelCount: channelCount)

        let sampleCount = frameCount * channelCount
        if blockEngineScratch.count < sampleCount {
            blockEngineScratch = [Float](repeating: 0, count: sampleCount)
        }
        var gatedSamples = 0
        var compressedSamples = 0
        var maximumCompressorGainReductionDb: Float = 0

        // Pre-pitch stages, frame by frame: gate, gain, equalizer, compressor, preset.
        for frame in 0..<frameCount {
            let frameGateGain = gateGain
            let frameIsGated = frameGateGain < 1 - Self.gateUnityEpsilon
            let frameCompressorGain = min(1, max(0, compressorGain))
            var framePeak: Float = 0
            var frameCompressorPeak: Float = 0
            if configuration.presetId == "robot" {
                robotPhase = (robotPhase + robotStep).truncatingRemainder(dividingBy: 2 * Float.pi)
            }
            for channel in 0..<channelCount {
                let index = frame * channelCount + channel
                let sample = samples[index]
                let sanitizedSample = sample.isFinite ? sample : 0
                framePeak = max(framePeak, abs(sanitizedSample))
                var normalized = sanitizedSample * frameGateGain
                if frameIsGated {
                    gatedSamples += 1
                }
                normalized *= gain
                if equalizerEnabled, let equalizer {
                    normalized = equalizer.process(normalized, channel: channel)
                }
                if compressorEnabled {
                    if normalized.isFinite {
                        frameCompressorPeak = max(frameCompressorPeak, abs(normalized))
                    }
                    normalized *= frameCompressorGain
                    if frameCompressorGain < 1 - Self.compressorUnityEpsilon {
                        compressedSamples += 1
                        maximumCompressorGainReductionDb = max(
                            maximumCompressorGainReductionDb,
                            Self.compressorGainReductionDb(frameCompressorGain)
                        )
                    }
                    normalized *= compressorMakeupGain
                }
                switch configuration.presetId {
                case "bright":
                    normalized += normalized * abs(normalized) * 0.16
                case "robot":
                    normalized *= 0.55 + 0.45 * Float(Darwin.sin(Double(robotPhase)))
                default:
                    break
                }
                blockEngineScratch[index] = normalized
            }
            advanceGate(
                framePeak: framePeak,
                envelopeReleaseCoefficient: envelopeReleaseCoefficient,
                gateHoldFrames: gateHoldFrames,
                gateAttackStep: gateAttackStep,
                gateReleaseStep: gateReleaseStep
            )
            advanceCompressor(
                framePeak: frameCompressorPeak,
                attackCoefficient: compressorAttackCoefficient,
                releaseCoefficient: compressorReleaseCoefficient
            )
        }

        let engineSucceeded = frameCount == 0 || blockEngineScratch.withUnsafeMutableBufferPointer { buffer -> Bool in
            guard let baseAddress = buffer.baseAddress else {
                return false
            }
            return engine.processInterleaved(baseAddress, frameCount: frameCount)
        }
        let latencyFrames = engine.latencyFrames
        guard engineSucceeded else {
            blockEngineNeedsReset = true
            return blockEngineSilence(
                sampleCount: samples.count,
                frameCount: frameCount,
                latencyFrames: latencyFrames,
                failures: 1
            )
        }

        // Post-pitch stages: reverb, warm-up silence, limiter. A trailing incomplete frame stays zero.
        var processed = [Float](repeating: 0, count: samples.count)
        var limitedSamples = 0
        var alignmentWarmupDiscardFrames = 0
        for frame in 0..<frameCount {
            let warmingUp = blockEngineWarmupElapsedFrames < latencyFrames
            for channel in 0..<channelCount {
                let index = frame * channelCount + channel
                let pitched = blockEngineScratch[index]
                var normalized = pitched.isFinite ? pitched : 0
                if reverbEnabled, let roomReverb {
                    normalized = roomReverb.process(normalized, channel: channel)
                }
                if warmingUp {
                    normalized = 0
                }
                if abs(normalized) > BroadcastAudioSoftLimiter.kneeStart {
                    limitedSamples += 1
                }
                processed[index] = BroadcastAudioSoftLimiter.limit(normalized)
            }
            if warmingUp {
                alignmentWarmupDiscardFrames += 1
                blockEngineWarmupElapsedFrames += 1
            }
            roomReverb?.advanceFrame()
        }

        return BroadcastMicrophoneProcessingResult(
            applied: true,
            samples: processed,
            gatedSamples: gatedSamples,
            limitedSamples: limitedSamples,
            compressedSamples: compressedSamples,
            maximumCompressorGainReductionDb: maximumCompressorGainReductionDb,
            algorithmicLatencyFrames: latencyFrames,
            alignmentWarmupFrames: latencyFrames,
            alignmentWarmupDiscardFrames: alignmentWarmupDiscardFrames,
            alignmentReady: blockEngineWarmupElapsedFrames >= latencyFrames,
            blockPitchEngineFailures: 0
        )
    }

    private func blockEngineSilence(
        sampleCount: Int,
        frameCount: Int,
        latencyFrames: Int,
        failures: Int
    ) -> BroadcastMicrophoneProcessingResult {
        BroadcastMicrophoneProcessingResult(
            applied: true,
            samples: [Float](repeating: 0, count: sampleCount),
            gatedSamples: 0,
            limitedSamples: 0,
            compressedSamples: 0,
            maximumCompressorGainReductionDb: 0,
            algorithmicLatencyFrames: latencyFrames,
            alignmentWarmupFrames: latencyFrames,
            alignmentWarmupDiscardFrames: frameCount,
            alignmentReady: false,
            blockPitchEngineFailures: failures
        )
    }
#endif

    private func prepareExtendedEffects(sampleRate: Double, channelCount: Int) {
        guard
            sampleRate != extendedEffectsSampleRate ||
            channelCount != extendedEffectsChannelCount
        else {
            return
        }

        if partialFrameSampleCount > 0 {
            resetPartialFrame()
        }
        extendedEffectsSampleRate = sampleRate
        extendedEffectsChannelCount = channelCount
        equalizer = equalizerEnabled
            ? StereoThreeBandEqualizer(
                sampleRate: sampleRate,
                lowGainDb: configuration.eqLowDb,
                midGainDb: configuration.eqMidDb,
                highGainDb: configuration.eqHighDb
            )
            : nil
        pitchShifter = pitchShiftEnabled
            ? DualWindowPitchShifter(
                sampleRate: sampleRate,
                channelCount: channelCount,
                semitones: configuration.voicePitchSemitones
            )
            : nil
        roomReverb = reverbEnabled
            ? ThreeTapRoomReverb(
                sampleRate: sampleRate,
                channelCount: channelCount,
                mix: configuration.reverbMix
            )
            : nil
    }

    private final class StereoThreeBandEqualizer {
        private var lowShelf: StereoBiquad
        private var midPeak: StereoBiquad
        private var highShelf: StereoBiquad

        init(sampleRate: Double, lowGainDb: Float, midGainDb: Float, highGainDb: Float) {
            lowShelf = .lowShelf(
                sampleRate: sampleRate,
                frequency: BroadcastMicrophoneProcessor.lowShelfFrequencyHz,
                gainDb: lowGainDb
            )
            midPeak = .peaking(
                sampleRate: sampleRate,
                frequency: BroadcastMicrophoneProcessor.midPeakFrequencyHz,
                q: BroadcastMicrophoneProcessor.midPeakQ,
                gainDb: midGainDb
            )
            highShelf = .highShelf(
                sampleRate: sampleRate,
                frequency: BroadcastMicrophoneProcessor.highShelfFrequencyHz,
                gainDb: highGainDb
            )
        }

        func process(_ input: Float, channel: Int) -> Float {
            let low = lowShelf.process(input, channel: channel)
            let mid = midPeak.process(low, channel: channel)
            return highShelf.process(mid, channel: channel)
        }
    }

    private struct StereoBiquad {
        private static let denormalThreshold: Float = 1e-20

        private let bypassed: Bool
        private let b0: Float
        private let b1: Float
        private let b2: Float
        private let a1: Float
        private let a2: Float
        private var leftZ1: Float = 0
        private var leftZ2: Float = 0
        private var rightZ1: Float = 0
        private var rightZ2: Float = 0

        private init(
            bypassed: Bool,
            b0: Float = 1,
            b1: Float = 0,
            b2: Float = 0,
            a1: Float = 0,
            a2: Float = 0
        ) {
            self.bypassed = bypassed
            self.b0 = b0
            self.b1 = b1
            self.b2 = b2
            self.a1 = a1
            self.a2 = a2
        }

        static func lowShelf(sampleRate: Double, frequency: Double, gainDb: Float) -> Self {
            guard gainDb != 0 else {
                return Self(bypassed: true)
            }
            let frequency = clampedFrequency(frequency, sampleRate: sampleRate)
            let amplitude = Darwin.pow(10.0, Double(gainDb) / 40.0)
            let omega = 2 * Double.pi * frequency / sampleRate
            let cosine = Darwin.cos(omega)
            let sine = Darwin.sin(omega)
            let alpha = sine / Darwin.sqrt(2.0)
            let twoRootAmplitudeAlpha = 2 * Darwin.sqrt(amplitude) * alpha
            let a0 = (amplitude + 1) + (amplitude - 1) * cosine + twoRootAmplitudeAlpha
            return normalized(
                b0: amplitude * ((amplitude + 1) - (amplitude - 1) * cosine + twoRootAmplitudeAlpha),
                b1: 2 * amplitude * ((amplitude - 1) - (amplitude + 1) * cosine),
                b2: amplitude * ((amplitude + 1) - (amplitude - 1) * cosine - twoRootAmplitudeAlpha),
                a0: a0,
                a1: -2 * ((amplitude - 1) + (amplitude + 1) * cosine),
                a2: (amplitude + 1) + (amplitude - 1) * cosine - twoRootAmplitudeAlpha
            )
        }

        static func peaking(
            sampleRate: Double,
            frequency: Double,
            q: Double,
            gainDb: Float
        ) -> Self {
            guard gainDb != 0 else {
                return Self(bypassed: true)
            }
            let frequency = clampedFrequency(frequency, sampleRate: sampleRate)
            let amplitude = Darwin.pow(10.0, Double(gainDb) / 40.0)
            let omega = 2 * Double.pi * frequency / sampleRate
            let cosine = Darwin.cos(omega)
            let alpha = Darwin.sin(omega) / (2 * q)
            return normalized(
                b0: 1 + alpha * amplitude,
                b1: -2 * cosine,
                b2: 1 - alpha * amplitude,
                a0: 1 + alpha / amplitude,
                a1: -2 * cosine,
                a2: 1 - alpha / amplitude
            )
        }

        static func highShelf(sampleRate: Double, frequency: Double, gainDb: Float) -> Self {
            guard gainDb != 0 else {
                return Self(bypassed: true)
            }
            let frequency = clampedFrequency(frequency, sampleRate: sampleRate)
            let amplitude = Darwin.pow(10.0, Double(gainDb) / 40.0)
            let omega = 2 * Double.pi * frequency / sampleRate
            let cosine = Darwin.cos(omega)
            let sine = Darwin.sin(omega)
            let alpha = sine / Darwin.sqrt(2.0)
            let twoRootAmplitudeAlpha = 2 * Darwin.sqrt(amplitude) * alpha
            let a0 = (amplitude + 1) - (amplitude - 1) * cosine + twoRootAmplitudeAlpha
            return normalized(
                b0: amplitude * ((amplitude + 1) + (amplitude - 1) * cosine + twoRootAmplitudeAlpha),
                b1: -2 * amplitude * ((amplitude - 1) + (amplitude + 1) * cosine),
                b2: amplitude * ((amplitude + 1) + (amplitude - 1) * cosine - twoRootAmplitudeAlpha),
                a0: a0,
                a1: 2 * ((amplitude - 1) - (amplitude + 1) * cosine),
                a2: (amplitude + 1) - (amplitude - 1) * cosine - twoRootAmplitudeAlpha
            )
        }

        mutating func process(_ input: Float, channel: Int) -> Float {
            guard !bypassed else {
                return input
            }

            var z1 = channel == 0 ? leftZ1 : rightZ1
            var z2 = channel == 0 ? leftZ2 : rightZ2
            let output = b0 * input + z1
            z1 = b1 * input - a1 * output + z2
            z2 = b2 * input - a2 * output
            guard output.isFinite, z1.isFinite, z2.isFinite else {
                if channel == 0 {
                    leftZ1 = 0
                    leftZ2 = 0
                } else {
                    rightZ1 = 0
                    rightZ2 = 0
                }
                return 0
            }

            z1 = abs(z1) < Self.denormalThreshold
                ? 0
                : min(
                    BroadcastMicrophoneProcessor.dspStateLimit,
                    max(-BroadcastMicrophoneProcessor.dspStateLimit, z1)
                )
            z2 = abs(z2) < Self.denormalThreshold
                ? 0
                : min(
                    BroadcastMicrophoneProcessor.dspStateLimit,
                    max(-BroadcastMicrophoneProcessor.dspStateLimit, z2)
                )
            if channel == 0 {
                leftZ1 = z1
                leftZ2 = z2
            } else {
                rightZ1 = z1
                rightZ2 = z2
            }
            return min(
                BroadcastMicrophoneProcessor.dspStateLimit,
                max(-BroadcastMicrophoneProcessor.dspStateLimit, output)
            )
        }

        private static func clampedFrequency(_ frequency: Double, sampleRate: Double) -> Double {
            min(
                max(frequency, 20),
                max(20, sampleRate * BroadcastMicrophoneProcessor.maximumEQFrequencyRatio)
            )
        }

        private static func normalized(
            b0: Double,
            b1: Double,
            b2: Double,
            a0: Double,
            a1: Double,
            a2: Double
        ) -> Self {
            guard
                b0.isFinite,
                b1.isFinite,
                b2.isFinite,
                a0.isFinite,
                a1.isFinite,
                a2.isFinite,
                abs(a0) >= BroadcastMicrophoneProcessor.minimumBiquadA0
            else {
                return Self(bypassed: true)
            }
            return Self(
                bypassed: false,
                b0: Float(b0 / a0),
                b1: Float(b1 / a0),
                b2: Float(b2 / a0),
                a1: Float(a1 / a0),
                a2: Float(a2 / a0)
            )
        }
    }

    private final class DualWindowPitchShifter {
        private let channelCount: Int
        private let capacityFrames: Int
        private let minimumDelayFrames: Double
        private let delayRangeFrames: Double
        private let shiftsUp: Bool
        private let phaseIncrement: Double
        let algorithmicLatencyFrames: Int
        let maximumDelayFrames: Int
        private var delayLine: [Float]
        private var writeFrame = 0
        private var phase: Double = 0
        private var processedFrames = 0
        private var delayAFrames: Double
        private var delayBFrames: Double
        private var weightA: Float = 0

        init(sampleRate: Double, channelCount: Int, semitones: Float) {
            self.channelCount = channelCount
            let minimumDelayFrameCount = max(
                Int((sampleRate * BroadcastMicrophoneProcessor.pitchMinimumDelaySeconds).rounded()),
                1
            )
            let maximumDelayFrameCount = max(
                Int((sampleRate * BroadcastMicrophoneProcessor.pitchMaximumDelaySeconds).rounded()),
                minimumDelayFrameCount + 2
            )
            maximumDelayFrames = maximumDelayFrameCount
            algorithmicLatencyFrames = (minimumDelayFrameCount + maximumDelayFrameCount) / 2
            minimumDelayFrames = Double(minimumDelayFrameCount)
            let maximumDelayFrames = Double(maximumDelayFrameCount)
            delayRangeFrames = maximumDelayFrames - minimumDelayFrames
            capacityFrames = maximumDelayFrameCount + 2
            delayLine = [Float](repeating: 0, count: capacityFrames * channelCount)
            let pitchRatio = Darwin.pow(2.0, Double(semitones) / 12.0)
            shiftsUp = pitchRatio > 1
            phaseIncrement = abs(1 - pitchRatio) / delayRangeFrames
            delayAFrames = shiftsUp ? maximumDelayFrames : minimumDelayFrames
            delayBFrames = shiftsUp
                ? maximumDelayFrames - delayRangeFrames * 0.5
                : minimumDelayFrames + delayRangeFrames * 0.5
        }

        func process(_ input: Float, channel: Int) -> Float {
            let sampleA = interpolatedSample(delayFrames: delayAFrames, channel: channel)
            let sampleB = interpolatedSample(delayFrames: delayBFrames, channel: channel)
            delayLine[writeFrame * channelCount + channel] = BroadcastMicrophoneProcessor.boundedFinite(
                input,
                limit: BroadcastMicrophoneProcessor.dspStateLimit
            )
            let output = sampleA * weightA + sampleB * (1 - weightA)
            return BroadcastMicrophoneProcessor.boundedFinite(
                output,
                limit: BroadcastMicrophoneProcessor.dspStateLimit
            )
        }

        func advanceFrame() {
            writeFrame += 1
            if writeFrame == capacityFrames {
                writeFrame = 0
            }
            phase += phaseIncrement
            phase -= Darwin.floor(phase)
            let phaseB = phase < 0.5 ? phase + 0.5 : phase - 0.5
            let maximumDelayFrameValue = minimumDelayFrames + delayRangeFrames
            delayAFrames = shiftsUp
                ? maximumDelayFrameValue - delayRangeFrames * phase
                : minimumDelayFrames + delayRangeFrames * phase
            delayBFrames = shiftsUp
                ? maximumDelayFrameValue - delayRangeFrames * phaseB
                : minimumDelayFrames + delayRangeFrames * phaseB
            weightA = Float(0.5 - 0.5 * Darwin.cos(2 * Double.pi * phase))
            if processedFrames < maximumDelayFrames {
                processedFrames += 1
            }
        }

        var alignmentReady: Bool {
            processedFrames >= maximumDelayFrames
        }

        private func interpolatedSample(delayFrames: Double, channel: Int) -> Float {
            var readPosition = Double(writeFrame) - delayFrames
            if readPosition < 0 {
                readPosition += Double(capacityFrames)
            }
            if readPosition < 0 {
                readPosition += Double(capacityFrames)
            }
            let lowerFrame = Int(Darwin.floor(readPosition))
            let upperFrame = lowerFrame + 1 == capacityFrames ? 0 : lowerFrame + 1
            let fraction = Float(readPosition - Double(lowerFrame))
            let lower = delayLine[lowerFrame * channelCount + channel]
            let upper = delayLine[upperFrame * channelCount + channel]
            return lower + (upper - lower) * fraction
        }
    }

    private final class ThreeTapRoomReverb {
        private let channelCount: Int
        private let capacityFrames: Int
        private let firstTapFrames: Int
        private let secondTapFrames: Int
        private let thirdTapFrames: Int
        private let mix: Float
        private var delayLine: [Float]
        private var writeFrame = 0

        init(sampleRate: Double, channelCount: Int, mix: Float) {
            self.channelCount = channelCount
            self.mix = mix
            firstTapFrames = max(
                Int((sampleRate * BroadcastMicrophoneProcessor.reverbFirstTapSeconds).rounded()),
                1
            )
            secondTapFrames = max(
                Int((sampleRate * BroadcastMicrophoneProcessor.reverbSecondTapSeconds).rounded()),
                firstTapFrames + 1
            )
            thirdTapFrames = max(
                Int((sampleRate * BroadcastMicrophoneProcessor.reverbThirdTapSeconds).rounded()),
                secondTapFrames + 1
            )
            capacityFrames = thirdTapFrames + 1
            delayLine = [Float](repeating: 0, count: capacityFrames * channelCount)
        }

        func process(_ input: Float, channel: Int) -> Float {
            let first = delayedSample(firstTapFrames, channel: channel)
            let second = delayedSample(secondTapFrames, channel: channel)
            let third = delayedSample(thirdTapFrames, channel: channel)
            let wet = BroadcastMicrophoneProcessor.boundedFinite(
                first * BroadcastMicrophoneProcessor.reverbFirstTapWeight +
                    second * BroadcastMicrophoneProcessor.reverbSecondTapWeight +
                    third * BroadcastMicrophoneProcessor.reverbThirdTapWeight,
                limit: BroadcastMicrophoneProcessor.reverbStateLimit
            )
            let feedback = min(
                BroadcastMicrophoneProcessor.reverbFeedbackLimit,
                max(
                    -BroadcastMicrophoneProcessor.reverbFeedbackLimit,
                    wet * BroadcastMicrophoneProcessor.reverbFeedback
                )
            )
            let feedbackInput = BroadcastMicrophoneProcessor.boundedFinite(
                input + feedback,
                limit: BroadcastMicrophoneProcessor.reverbStateLimit
            )
            delayLine[writeFrame * channelCount + channel] = feedbackInput
            let output = input * (1 - mix) + wet * mix
            return BroadcastMicrophoneProcessor.boundedFinite(
                output,
                limit: BroadcastMicrophoneProcessor.dspStateLimit
            )
        }

        func advanceFrame() {
            writeFrame += 1
            if writeFrame == capacityFrames {
                writeFrame = 0
            }
        }

        private func delayedSample(_ delayFrames: Int, channel: Int) -> Float {
            var readFrame = writeFrame - delayFrames
            if readFrame < 0 {
                readFrame += capacityFrames
            }
            return delayLine[readFrame * channelCount + channel]
        }
    }

    private static func boundedFinite(_ value: Float, limit: Float) -> Float {
        guard value.isFinite else {
            return 0
        }
        return min(limit, max(-limit, value))
    }

    private static func resolveSampleRate(_ sampleRate: Double) -> Double {
        guard
            sampleRate.isFinite,
            sampleRate >= minimumSampleRate,
            sampleRate <= maximumSampleRate
        else {
            return fallbackSampleRate
        }
        return sampleRate
    }

    private func advanceGate(
        framePeak: Float,
        envelopeReleaseCoefficient: Float,
        gateHoldFrames: Int,
        gateAttackStep: Float,
        gateReleaseStep: Float
    ) {
        if framePeak >= gateEnvelope {
            gateEnvelope = framePeak
        } else {
            gateEnvelope = framePeak + (gateEnvelope - framePeak) * envelopeReleaseCoefficient
        }

        if gateIsOpen {
            if gateEnvelope >= gateCloseThreshold {
                gateHoldFramesRemaining = gateHoldFrames
            } else if gateHoldFramesRemaining > 0 {
                gateHoldFramesRemaining -= 1
            } else {
                gateIsOpen = false
            }
        } else if gateEnvelope >= gateOpenThreshold {
            gateIsOpen = true
            gateHoldFramesRemaining = gateHoldFrames
        }

        let gateTarget: Float = gateIsOpen ? 1 : 0
        if gateGain < gateTarget {
            gateGain = min(gateTarget, gateGain + gateAttackStep)
        } else if gateGain > gateTarget {
            gateGain = max(gateTarget, gateGain - gateReleaseStep)
        }
    }

    private func advanceCompressor(
        framePeak: Float,
        attackCoefficient: Float,
        releaseCoefficient: Float
    ) {
        guard compressorEnabled else {
            compressorGain = 1
            return
        }
        let targetGain = Self.compressorTargetGain(
            framePeak,
            ratio: compressorRatio,
            thresholdDb: resolvedCompressorThresholdDb,
            kneeDb: resolvedCompressorKneeDb
        )
        let coefficient = targetGain < compressorGain ? attackCoefficient : releaseCoefficient
        let nextGain = targetGain + (compressorGain - targetGain) * coefficient
        compressorGain = nextGain.isFinite ? min(1, max(0, nextGain)) : 1
    }

    private static func compressorTargetGain(
        _ framePeak: Float,
        ratio: Float,
        thresholdDb: Double,
        kneeDb: Double
    ) -> Float {
        guard
            framePeak.isFinite,
            framePeak > compressorMinimumAmplitude,
            ratio > 1
        else {
            return 1
        }
        let levelDb = 20 * Darwin.log10(Double(max(framePeak, compressorMinimumAmplitude)))
        let overThresholdDb = levelDb - thresholdDb
        let resolvedKneeDb = max(0, kneeDb)
        let halfKneeDb = resolvedKneeDb / 2
        let reductionSlope = 1 - 1 / Double(ratio)
        let gainReductionDb: Double
        if resolvedKneeDb <= 0 {
            gainReductionDb = overThresholdDb <= 0 ? 0 : overThresholdDb * reductionSlope
        } else if overThresholdDb <= -halfKneeDb {
            gainReductionDb = 0
        } else if overThresholdDb >= halfKneeDb {
            gainReductionDb = overThresholdDb * reductionSlope
        } else {
            let kneePosition = overThresholdDb + halfKneeDb
            gainReductionDb = reductionSlope * kneePosition * kneePosition / (2 * resolvedKneeDb)
        }
        return Float(Darwin.pow(10, -gainReductionDb / 20))
    }

    private static func compressorGainReductionDb(_ gain: Float) -> Float {
        let reduction = Float(-20 * Darwin.log10(Double(max(gain, compressorMinimumAmplitude))))
        return min(compressorMaximumReportedReductionDb, max(0, reduction))
    }

    private func resetPartialFrame() {
        partialFrameSampleCount = 0
        partialFramePeak = 0
        partialFrameGateGain = gateGain
        partialFrameCompressorPeak = 0
        partialFrameCompressorGain = compressorGain
        partialFrameChannelCount = 0
    }

}

fileprivate struct BroadcastAudioMonitorRecoverySnapshot: Equatable {
    let lifecycleEventCount: Int
    let routeChangeCount: Int
    let interruptionCount: Int
    let recoveryCount: Int
    let recoveryFailureCount: Int
    let lastRecoveryReason: String
    let lastRecoveryAt: Double
    let suspended: Bool
}

fileprivate enum BroadcastAudioMonitorRecoveryDecision: Equatable {
    case ready
    case suspended
    case waiting
    case rebuild(reason: String, generation: UInt64)
}

fileprivate struct BroadcastAudioMonitorRecoveryState: Equatable {
    private(set) var lifecycleEventCount = 0
    private(set) var routeChangeCount = 0
    private(set) var interruptionCount = 0
    private(set) var recoveryCount = 0
    private(set) var recoveryFailureCount = 0
    private(set) var lastRecoveryReason = ""
    private(set) var lastRecoveryAt: Double = 0
    private(set) var suspended = false
    private var hasStarted = false
    private var pendingRecoveryReason: String?
    private var recoveryGeneration: UInt64 = 0
    private var pendingRecoveryGeneration: UInt64?
    private var retryAfterUptime: TimeInterval = 0

    var currentGeneration: UInt64 {
        recoveryGeneration
    }

    var snapshot: BroadcastAudioMonitorRecoverySnapshot {
        BroadcastAudioMonitorRecoverySnapshot(
            lifecycleEventCount: lifecycleEventCount,
            routeChangeCount: routeChangeCount,
            interruptionCount: interruptionCount,
            recoveryCount: recoveryCount,
            recoveryFailureCount: recoveryFailureCount,
            lastRecoveryReason: lastRecoveryReason,
            lastRecoveryAt: lastRecoveryAt,
            suspended: suspended
        )
    }

    mutating func recordRouteChange(_ reason: String) {
        lifecycleEventCount += 1
        routeChangeCount += 1
        requestRecovery(reason)
    }

    mutating func recordInterruptionBegan() {
        lifecycleEventCount += 1
        interruptionCount += 1
        suspended = true
        requestRecovery("interruption-began")
    }

    mutating func recordInterruptionEnded(shouldResume: Bool) {
        lifecycleEventCount += 1
        suspended = false
        requestRecovery(shouldResume ? "interruption-ended-resume" : "interruption-ended")
    }

    mutating func recordMediaServicesReset() {
        lifecycleEventCount += 1
        requestRecovery("media-services-reset")
    }

    mutating func recordConfigurationChange(_ reason: String) {
        lifecycleEventCount += 1
        requestRecovery(reason)
    }

    mutating func recordEngineStopped() {
        guard !suspended, pendingRecoveryReason == nil else {
            return
        }
        lifecycleEventCount += 1
        interruptionCount += 1
        requestRecovery("audio-engine-stopped")
    }

    func decision(nowUptime: TimeInterval) -> BroadcastAudioMonitorRecoveryDecision {
        if suspended {
            return .suspended
        }
        if pendingRecoveryReason != nil, nowUptime < retryAfterUptime {
            return .waiting
        }
        if let pendingRecoveryReason, let pendingRecoveryGeneration {
            return .rebuild(
                reason: pendingRecoveryReason,
                generation: pendingRecoveryGeneration
            )
        }
        return .ready
    }

    mutating func recordStarted(
        recoveryReason: String?,
        expectedGeneration: UInt64,
        nowEpochMs: Double
    ) -> Bool {
        let wasStarted = hasStarted
        hasStarted = true
        guard recoveryGeneration == expectedGeneration else {
            return false
        }
        if wasStarted, let recoveryReason {
            recoveryCount += 1
            lastRecoveryReason = recoveryReason
            lastRecoveryAt = nowEpochMs
        }
        pendingRecoveryReason = nil
        pendingRecoveryGeneration = nil
        retryAfterUptime = 0
        return true
    }

    mutating func recordRecoveryFailure(
        reason: String?,
        expectedGeneration: UInt64,
        nowUptime: TimeInterval,
        nowEpochMs: Double
    ) {
        guard
            hasStarted,
            let reason,
            recoveryGeneration == expectedGeneration
        else {
            return
        }
        recoveryFailureCount += 1
        lastRecoveryReason = reason
        lastRecoveryAt = nowEpochMs
        pendingRecoveryReason = reason
        pendingRecoveryGeneration = expectedGeneration
        retryAfterUptime = nowUptime + 0.5
    }

    private mutating func requestRecovery(_ reason: String) {
        recoveryGeneration &+= 1
        pendingRecoveryReason = reason
        pendingRecoveryGeneration = recoveryGeneration
        retryAfterUptime = 0
    }
}

fileprivate struct BroadcastAudioMonitorQueueSnapshot: Equatable {
    let generation: UInt64
    let scheduledFrames: Int
    let scheduledBuffers: Int
}

fileprivate enum BroadcastAudioMonitorQueueAdmission: Equatable {
    case schedule(generation: UInt64)
    case replace(
        generation: UInt64,
        droppedFrames: Int,
        droppedBuffers: Int
    )
    case reject(droppedFrames: Int, droppedBuffers: Int)
}

fileprivate struct BroadcastAudioMonitorQueueState: Equatable {
    private(set) var generation: UInt64 = 0
    private(set) var scheduledFrames = 0
    private(set) var scheduledBuffers = 0

    var snapshot: BroadcastAudioMonitorQueueSnapshot {
        BroadcastAudioMonitorQueueSnapshot(
            generation: generation,
            scheduledFrames: scheduledFrames,
            scheduledBuffers: scheduledBuffers
        )
    }

    mutating func admit(
        frameCount: Int,
        maximumScheduledFrames: Int
    ) -> BroadcastAudioMonitorQueueAdmission {
        guard frameCount > 0, maximumScheduledFrames > 0 else {
            return .reject(
                droppedFrames: max(frameCount, 0),
                droppedBuffers: frameCount > 0 ? 1 : 0
            )
        }
        guard frameCount <= maximumScheduledFrames else {
            return .reject(droppedFrames: frameCount, droppedBuffers: 1)
        }

        let projectedFrames = scheduledFrames.addingReportingOverflow(frameCount)
        if projectedFrames.overflow || projectedFrames.partialValue > maximumScheduledFrames {
            let droppedFrames = scheduledFrames
            let droppedBuffers = scheduledBuffers
            generation &+= 1
            scheduledFrames = frameCount
            scheduledBuffers = 1
            return .replace(
                generation: generation,
                droppedFrames: droppedFrames,
                droppedBuffers: droppedBuffers
            )
        }

        scheduledFrames = projectedFrames.partialValue
        scheduledBuffers += 1
        return .schedule(generation: generation)
    }

    mutating func complete(frameCount: Int, generation completedGeneration: UInt64) {
        guard completedGeneration == generation else {
            return
        }
        scheduledFrames = max(0, scheduledFrames - max(frameCount, 0))
        scheduledBuffers = max(0, scheduledBuffers - 1)
    }

    @discardableResult
    mutating func reset() -> BroadcastAudioMonitorQueueSnapshot {
        let discarded = snapshot
        generation &+= 1
        scheduledFrames = 0
        scheduledBuffers = 0
        return discarded
    }
}

fileprivate enum BroadcastAudioMonitorRouteSafetyPolicy {
    static func shouldStopAfterConfigurationUpdate(
        wasActive: Bool,
        willBeActive: Bool,
        wasHeadphonesOnly: Bool,
        headphonesOnly: Bool,
        headphonesConnected: Bool
    ) -> Bool {
        wasActive &&
            willBeActive &&
            !wasHeadphonesOnly &&
            headphonesOnly &&
            !headphonesConnected
    }
}

private final class BroadcastMicrophoneMonitor {
    private static let fallbackSampleRate: Double = 48_000
    private static let minimumSampleRate: Double = 8_000
    private static let maximumSampleRate: Double = 192_000
    private static let maximumScheduledDuration: Double = 0.120

    private var configuration: BroadcastMicEffectsConfiguration
    private let stateLock = NSRecursiveLock()
    private let recoveryLock = NSLock()
    private let queueLock = NSLock()
    private var recoveryState = BroadcastAudioMonitorRecoveryState()
    private var queueState = BroadcastAudioMonitorQueueState()
    private var notificationTokens: [NSObjectProtocol] = []
    private var engine: AVAudioEngine?
    private var player: AVAudioPlayerNode?
    private var format: AVAudioFormat?
    private var sampleRate: Double = 0
    private var channelCount = 0
    private var writtenFrames = 0
    private var droppedFrames = 0
    private var writtenBuffers = 0
    private var droppedBuffers = 0
    private var lastError = ""

    init(configuration: BroadcastMicEffectsConfiguration) {
        self.configuration = configuration
        if configuration.monitorEnabled, configuration.monitorVolume > 0 {
            registerAudioSessionNotifications()
        }
    }

    deinit {
        unregisterAudioSessionNotifications()
        finish()
    }

    func updateConfiguration(
        _ nextConfiguration: BroadcastMicEffectsConfiguration
    ) -> BroadcastMicrophoneMonitorSnapshot {
        stateLock.lock()
        defer { stateLock.unlock() }
        let wasActive = configuration.monitorEnabled && configuration.monitorVolume > 0
        let willBeActive = nextConfiguration.monitorEnabled && nextConfiguration.monitorVolume > 0
        let shouldStopForUnsafeHeadphonesOnly = BroadcastAudioMonitorRouteSafetyPolicy
            .shouldStopAfterConfigurationUpdate(
                wasActive: wasActive,
                willBeActive: willBeActive,
                wasHeadphonesOnly: configuration.monitorHeadphonesOnly,
                headphonesOnly: nextConfiguration.monitorHeadphonesOnly,
                headphonesConnected: Self.audioRoute().headphonesConnected
            )
        configuration = nextConfiguration
        if !wasActive, willBeActive {
            registerAudioSessionNotifications()
        } else if wasActive, !willBeActive {
            unregisterAudioSessionNotifications()
            finishAudioGraph()
        } else if shouldStopForUnsafeHeadphonesOnly {
            lastError = "Headphones-only monitoring was enabled on an unsafe output; monitor audio stopped immediately."
            recoveryLock.performLocked {
                recoveryState.recordConfigurationChange("headphones-only-enabled-unsafe-route")
            }
            finishAudioGraph(countPendingAsDropped: true)
        }
        return snapshot(
            route: Self.audioRoute(),
            running: willBeActive && engine?.isRunning == true && player?.isPlaying == true
        )
    }

    func write(samples: [Float], channelCount: Int, sampleRate: Double) -> BroadcastMicrophoneMonitorSnapshot {
        stateLock.lock()
        defer { stateLock.unlock() }
        let route = Self.audioRoute()
        let inputChannelCount = min(max(channelCount, 1), 2)
        let resolvedSampleRate = Self.resolveSampleRate(sampleRate)
        let frameCount = max(0, samples.count / inputChannelCount)

        guard configuration.monitorEnabled, configuration.monitorVolume > 0, !samples.isEmpty, frameCount > 0 else {
            lastError = ""
            finish()
            return snapshot(route: route, running: false)
        }

        if configuration.monitorHeadphonesOnly && !route.headphonesConnected {
            droppedFrames += frameCount
            droppedBuffers += 1
            lastError = "Headphones-only monitor blocked on \(route.outputName)."
            finishAudioGraph(countPendingAsDropped: true)
            return snapshot(route: route, running: false)
        }

        if let engine, !engine.isRunning {
            recoveryLock.performLocked {
                recoveryState.recordEngineStopped()
            }
        }

        let nowUptime = ProcessInfo.processInfo.systemUptime
        let recoveryContext = recoveryLock.performLocked {
            (
                decision: recoveryState.decision(nowUptime: nowUptime),
                generation: recoveryState.currentGeneration
            )
        }
        let recoveryReason: String?
        let expectedRecoveryGeneration: UInt64
        switch recoveryContext.decision {
        case .suspended:
            droppedFrames += frameCount
            droppedBuffers += 1
            lastError = "Microphone monitor is paused during an audio interruption."
            finishAudioGraph(countPendingAsDropped: true)
            return snapshot(route: route, running: false)
        case .waiting:
            droppedFrames += frameCount
            droppedBuffers += 1
            finishAudioGraph(countPendingAsDropped: true)
            return snapshot(route: route, running: false)
        case .rebuild(let reason, let generation):
            recoveryReason = reason
            expectedRecoveryGeneration = generation
            finishAudioGraph(countPendingAsDropped: true)
        case .ready:
            recoveryReason = nil
            expectedRecoveryGeneration = recoveryContext.generation
        }

        do {
            let didConfigure: Bool
            do {
                didConfigure = try configureIfNeeded(
                    sampleRate: resolvedSampleRate,
                    channelCount: inputChannelCount
                )
            } catch {
                recoveryLock.performLocked {
                    recoveryState.recordRecoveryFailure(
                        reason: recoveryReason,
                        expectedGeneration: expectedRecoveryGeneration,
                        nowUptime: nowUptime,
                        nowEpochMs: Date().timeIntervalSince1970 * 1_000
                    )
                }
                throw error
            }
            if didConfigure {
                let didCommitRecovery = recoveryLock.performLocked {
                    recoveryState.recordStarted(
                        recoveryReason: recoveryReason,
                        expectedGeneration: expectedRecoveryGeneration,
                        nowEpochMs: Date().timeIntervalSince1970 * 1_000
                    )
                }
                if !didCommitRecovery {
                    droppedFrames += frameCount
                    droppedBuffers += 1
                    lastError = "Microphone monitor route changed during output rebuild."
                    finishAudioGraph(countPendingAsDropped: true)
                    return snapshot(route: Self.audioRoute(), running: false)
                }
            }
            guard let format, let player else {
                throw BroadcastMicrophoneMonitorError.engineUnavailable
            }
            let maximumScheduledFrames = Self.maximumScheduledFrames(sampleRate: resolvedSampleRate)
            guard frameCount <= maximumScheduledFrames else {
                droppedFrames += frameCount
                droppedBuffers += 1
                lastError = "Microphone monitor rejected an oversized audio buffer."
                return snapshot(route: route, running: player.isPlaying)
            }
            guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frameCount)) else {
                throw BroadcastMicrophoneMonitorError.bufferUnavailable
            }
            buffer.frameLength = AVAudioFrameCount(frameCount)
            try fill(buffer: buffer, samples: samples, channelCount: inputChannelCount, frameCount: frameCount)

            let finalRoute = Self.audioRoute()
            let outputAuthorized = recoveryLock.performLocked {
                recoveryState.currentGeneration == expectedRecoveryGeneration &&
                    recoveryState.decision(nowUptime: ProcessInfo.processInfo.systemUptime) == .ready
            }
            if
                !outputAuthorized ||
                configuration.monitorHeadphonesOnly && !finalRoute.headphonesConnected
            {
                if outputAuthorized {
                    recoveryLock.performLocked {
                        recoveryState.recordRouteChange("route-revalidated-before-write")
                    }
                }
                droppedFrames += frameCount
                droppedBuffers += 1
                lastError = "Microphone monitor route changed before audio admission."
                finishAudioGraph(countPendingAsDropped: true)
                return snapshot(route: finalRoute, running: false)
            }

            let admission = queueLock.performLocked {
                queueState.admit(
                    frameCount: frameCount,
                    maximumScheduledFrames: maximumScheduledFrames
                )
            }
            let scheduleGeneration: UInt64
            switch admission {
            case .schedule(let generation):
                scheduleGeneration = generation
            case .replace(let generation, let replacedFrames, let replacedBuffers):
                droppedFrames += replacedFrames
                droppedBuffers += replacedBuffers
                scheduleGeneration = generation
                player.stop()
            case .reject(let rejectedFrames, let rejectedBuffers):
                droppedFrames += rejectedFrames
                droppedBuffers += rejectedBuffers
                lastError = "Microphone monitor queue rejected an audio buffer."
                return snapshot(route: route, running: player.isPlaying)
            }

            player.scheduleBuffer(
                buffer,
                at: nil,
                options: [],
                completionCallbackType: .dataRendered
            ) { [weak self] _ in
                guard let self else {
                    return
                }
                self.queueLock.performLocked {
                    self.queueState.complete(
                        frameCount: frameCount,
                        generation: scheduleGeneration
                    )
                }
            }
            if !player.isPlaying {
                player.play()
            }
            writtenFrames += frameCount
            writtenBuffers += 1
            lastError = ""
            return snapshot(route: route, running: true)
        } catch {
            droppedFrames += frameCount
            droppedBuffers += 1
            lastError = error.localizedDescription
            finishAudioGraph(countPendingAsDropped: true)
            return snapshot(route: route, running: false)
        }
    }

    @discardableResult
    func finish(countPendingAsDropped: Bool = false) -> BroadcastMicrophoneMonitorSnapshot {
        stateLock.lock()
        defer { stateLock.unlock() }
        finishAudioGraph(countPendingAsDropped: countPendingAsDropped)
        return snapshot(route: Self.audioRoute(), running: false)
    }

    private func finishAudioGraph(countPendingAsDropped: Bool = false) {
        let discardedQueue = queueLock.performLocked {
            queueState.reset()
        }
        if countPendingAsDropped {
            droppedFrames += discardedQueue.scheduledFrames
            droppedBuffers += discardedQueue.scheduledBuffers
        }
        player?.stop()
        engine?.stop()
        if let player {
            engine?.detach(player)
        }
        player = nil
        engine = nil
        format = nil
        sampleRate = 0
        channelCount = 0
    }

    private func configureIfNeeded(sampleRate nextSampleRate: Double, channelCount nextChannelCount: Int) throws -> Bool {
        let resolvedSampleRate = Self.resolveSampleRate(nextSampleRate)
        let resolvedChannelCount = max(1, min(nextChannelCount, 2))
        if engine?.isRunning == true,
           player != nil,
           format != nil,
           sampleRate == resolvedSampleRate,
           channelCount == resolvedChannelCount {
            return false
        }

        finishAudioGraph(countPendingAsDropped: true)
        guard let nextFormat = AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: resolvedSampleRate,
            channels: AVAudioChannelCount(resolvedChannelCount),
            interleaved: false
        ) else {
            throw BroadcastMicrophoneMonitorError.formatUnavailable
        }

        try AVAudioSession.sharedInstance().setActive(true)
        let nextEngine = AVAudioEngine()
        let nextPlayer = AVAudioPlayerNode()
        nextEngine.attach(nextPlayer)
        nextEngine.connect(nextPlayer, to: nextEngine.mainMixerNode, format: nextFormat)
        try nextEngine.start()
        nextPlayer.play()
        engine = nextEngine
        player = nextPlayer
        format = nextFormat
        sampleRate = resolvedSampleRate
        channelCount = resolvedChannelCount
        return true
    }

    private func fill(buffer: AVAudioPCMBuffer, samples: [Float], channelCount: Int, frameCount: Int) throws {
        guard let channelData = buffer.floatChannelData else {
            throw BroadcastMicrophoneMonitorError.bufferUnavailable
        }
        let resolvedChannelCount = max(1, min(Int(buffer.format.channelCount), channelCount))
        for frame in 0..<frameCount {
            for channel in 0..<resolvedChannelCount {
                let sourceIndex = frame * channelCount + channel
                let sample = sourceIndex < samples.count ? samples[sourceIndex] : 0
                channelData[channel][frame] = min(Float(1), max(Float(-1), sample * configuration.monitorVolume))
            }
        }
        if resolvedChannelCount == 1, Int(buffer.format.channelCount) > 1 {
            for frame in 0..<frameCount {
                channelData[1][frame] = channelData[0][frame]
            }
        }
    }

    private func snapshot(route: BroadcastAudioRoute, running: Bool) -> BroadcastMicrophoneMonitorSnapshot {
        let recovery = recoveryLock.performLocked { recoveryState.snapshot }
        return BroadcastMicrophoneMonitorSnapshot(
            enabled: configuration.monitorEnabled,
            running: running,
            volume: configuration.monitorVolume,
            headphonesOnly: configuration.monitorHeadphonesOnly,
            route: route.route,
            outputName: route.outputName,
            headphonesConnected: route.headphonesConnected,
            writtenFrames: writtenFrames,
            droppedFrames: droppedFrames,
            writtenBuffers: writtenBuffers,
            droppedBuffers: droppedBuffers,
            estimatedLatencyMs: estimatedLatencyMs(running: running),
            latencySource: running ? "ios-avaudiosession-output-buffer+bounded-queue" : "",
            lastError: lastError,
            lifecycleEventCount: recovery.lifecycleEventCount,
            routeChangeCount: recovery.routeChangeCount,
            interruptionCount: recovery.interruptionCount,
            recoveryCount: recovery.recoveryCount,
            recoveryFailureCount: recovery.recoveryFailureCount,
            lastRecoveryReason: recovery.lastRecoveryReason,
            lastRecoveryAt: recovery.lastRecoveryAt,
            suspended: recovery.suspended
        )
    }

    private func registerAudioSessionNotifications() {
        guard notificationTokens.isEmpty else {
            return
        }
        let center = NotificationCenter.default
        let audioSession = AVAudioSession.sharedInstance()
        notificationTokens = [
            center.addObserver(
                forName: AVAudioSession.interruptionNotification,
                object: audioSession,
                queue: nil
            ) { [weak self] notification in
                self?.handleInterruption(notification)
            },
            center.addObserver(
                forName: AVAudioSession.routeChangeNotification,
                object: audioSession,
                queue: nil
            ) { [weak self] notification in
                self?.handleRouteChange(notification)
            },
            center.addObserver(
                forName: AVAudioSession.mediaServicesWereResetNotification,
                object: audioSession,
                queue: nil
            ) { [weak self] _ in
                self?.handleMediaServicesReset()
            }
        ]
    }

    private func unregisterAudioSessionNotifications() {
        notificationTokens.forEach(NotificationCenter.default.removeObserver)
        notificationTokens = []
    }

    private func handleInterruption(_ notification: Notification) {
        stateLock.lock()
        defer { stateLock.unlock() }
        guard
            let rawType = (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue,
            let type = AVAudioSession.InterruptionType(rawValue: rawType)
        else {
            return
        }

        recoveryLock.performLocked {
            switch type {
            case .began:
                recoveryState.recordInterruptionBegan()
            case .ended:
                let rawOptions = (notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
                let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
                recoveryState.recordInterruptionEnded(shouldResume: options.contains(.shouldResume))
            @unknown default:
                recoveryState.recordInterruptionEnded(shouldResume: false)
            }
        }
    }

    private func handleRouteChange(_ notification: Notification) {
        stateLock.lock()
        defer { stateLock.unlock() }
        let rawReason = (notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue ?? 0
        let reason = AVAudioSession.RouteChangeReason(rawValue: rawReason)
        recoveryLock.performLocked {
            recoveryState.recordRouteChange(Self.routeChangeReasonLabel(reason))
        }
        let route = Self.audioRoute()
        if
            configuration.monitorEnabled,
            configuration.monitorVolume > 0,
            configuration.monitorHeadphonesOnly,
            !route.headphonesConnected
        {
            lastError = "Headphone output was removed; monitor audio stopped immediately."
            finishAudioGraph(countPendingAsDropped: true)
        }
    }

    private func handleMediaServicesReset() {
        stateLock.lock()
        defer { stateLock.unlock() }
        recoveryLock.performLocked {
            recoveryState.recordMediaServicesReset()
        }
        lastError = "Audio media services reset; monitor output is rebuilding."
        finishAudioGraph(countPendingAsDropped: true)
    }

    private static func routeChangeReasonLabel(_ reason: AVAudioSession.RouteChangeReason?) -> String {
        switch reason {
        case .newDeviceAvailable:
            return "route-new-device"
        case .oldDeviceUnavailable:
            return "route-device-removed"
        case .categoryChange:
            return "route-category-change"
        case .override:
            return "route-override"
        case .wakeFromSleep:
            return "route-wake"
        case .noSuitableRouteForCategory:
            return "route-unavailable"
        case .routeConfigurationChange:
            return "route-configuration-change"
        case .unknown, .none:
            return "route-unknown"
        @unknown default:
            return "route-unknown"
        }
    }

    private func estimatedLatencyMs(running: Bool) -> Int {
        guard running, sampleRate > 0 else {
            return 0
        }
        let audioSession = AVAudioSession.sharedInstance()
        let scheduledFrames = queueLock.performLocked {
            queueState.snapshot.scheduledFrames
        }
        let scheduledBufferDuration = Double(max(scheduledFrames, 0)) / sampleRate
        let totalSeconds = max(0, audioSession.outputLatency + audioSession.ioBufferDuration + scheduledBufferDuration)
        let totalMilliseconds = totalSeconds * 1_000
        guard totalMilliseconds.isFinite else {
            return 0
        }
        return Int(min(totalMilliseconds.rounded(.up), Double(Int.max)))
    }

    private static func resolveSampleRate(_ sampleRate: Double) -> Double {
        guard
            sampleRate.isFinite,
            sampleRate >= minimumSampleRate,
            sampleRate <= maximumSampleRate
        else {
            return fallbackSampleRate
        }
        return sampleRate
    }

    private static func maximumScheduledFrames(sampleRate: Double) -> Int {
        let resolvedSampleRate = resolveSampleRate(sampleRate)
        return max(Int((resolvedSampleRate * maximumScheduledDuration).rounded(.up)), 1)
    }

    private static func audioRoute() -> BroadcastAudioRoute {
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
        return BroadcastAudioRoute(route: route, outputName: outputName, headphonesConnected: headphonesConnected)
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
        guard let port else {
            return "unknown"
        }
        switch port {
        case .builtInSpeaker:
            return "speaker"
        case .builtInReceiver:
            return "receiver"
        case .headphones:
            return "wired-headphones"
        case .bluetoothA2DP:
            return "bluetooth-a2dp"
        case .bluetoothHFP, .bluetoothLE:
            return "bluetooth-sco"
        case .usbAudio:
            return "usb-headset"
        case .HDMI:
            return "hdmi"
        case .airPlay:
            return "airplay"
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
        case "bluetooth-a2dp", "bluetooth-sco":
            return "Bluetooth headphones"
        case "hdmi":
            return "HDMI"
        case "airplay":
            return "AirPlay"
        case "other":
            return "Audio output"
        default:
            return "Unknown"
        }
    }
}

private struct BroadcastAudioRoute: Equatable {
    let route: String
    let outputName: String
    let headphonesConnected: Bool
}

fileprivate struct BroadcastAudioTimestampScheduler {
    private var nextPresentationTimeSeconds: Double?
    private var rebaseSourceOnNextValidFrame = false

    mutating func resetForDiscontinuity() {
        rebaseSourceOnNextValidFrame = true
    }

    mutating func reset() {
        nextPresentationTimeSeconds = nil
        rebaseSourceOnNextValidFrame = false
    }

    mutating func observeSourcePresentationTime(
        _ sourcePresentationTimeSeconds: Double,
        minimumFrameDurationSeconds: Double
    ) -> Bool {
        let followingSourcePresentationTimeSeconds =
            sourcePresentationTimeSeconds + minimumFrameDurationSeconds
        guard
            sourcePresentationTimeSeconds.isFinite,
            minimumFrameDurationSeconds.isFinite,
            minimumFrameDurationSeconds > 0,
            followingSourcePresentationTimeSeconds.isFinite,
            followingSourcePresentationTimeSeconds > sourcePresentationTimeSeconds
        else {
            return false
        }
        guard let nextPresentationTimeSeconds else {
            self.nextPresentationTimeSeconds = sourcePresentationTimeSeconds
            rebaseSourceOnNextValidFrame = false
            return true
        }
        guard nextPresentationTimeSeconds.isFinite else {
            reset()
            self.nextPresentationTimeSeconds = sourcePresentationTimeSeconds
            return true
        }
        if rebaseSourceOnNextValidFrame {
            self.nextPresentationTimeSeconds = max(
                nextPresentationTimeSeconds,
                sourcePresentationTimeSeconds
            )
            rebaseSourceOnNextValidFrame = false
        }
        return true
    }

    mutating func schedule(frameDurationSeconds: Double) -> Double? {
        guard
            frameDurationSeconds.isFinite,
            frameDurationSeconds > 0,
            let presentationTimeSeconds = nextPresentationTimeSeconds,
            presentationTimeSeconds.isFinite
        else {
            return nil
        }
        let followingPresentationTimeSeconds = presentationTimeSeconds + frameDurationSeconds
        guard
            followingPresentationTimeSeconds.isFinite,
            followingPresentationTimeSeconds > presentationTimeSeconds
        else {
            return nil
        }
        nextPresentationTimeSeconds = followingPresentationTimeSeconds
        return presentationTimeSeconds
    }

    mutating func advance(frameCount: Int, sampleRate: Double) -> Bool {
        guard
            frameCount >= 0,
            sampleRate.isFinite,
            sampleRate > 0,
            let nextPresentationTimeSeconds,
            nextPresentationTimeSeconds.isFinite
        else {
            return false
        }
        let durationSeconds = Double(frameCount) / sampleRate
        let advancedPresentationTimeSeconds = nextPresentationTimeSeconds + durationSeconds
        guard
            durationSeconds.isFinite,
            durationSeconds >= 0,
            advancedPresentationTimeSeconds.isFinite,
            advancedPresentationTimeSeconds >= nextPresentationTimeSeconds
        else {
            return false
        }
        self.nextPresentationTimeSeconds = advancedPresentationTimeSeconds
        return true
    }
}

private enum BroadcastMicrophoneMonitorError: LocalizedError {
    case formatUnavailable
    case bufferUnavailable
    case engineUnavailable

    var errorDescription: String? {
        switch self {
        case .formatUnavailable:
            return "Microphone monitor output format is unavailable."
        case .bufferUnavailable:
            return "Microphone monitor PCM buffer is unavailable."
        case .engineUnavailable:
            return "Microphone monitor engine is unavailable."
        }
    }
}

final class BroadcastAudioEncoder {
    private let configuration: BroadcastUploadConfiguration
    private let onEncodedFrame: (BroadcastEncodedAudioFrame) -> Void
    private let encoderLock = NSLock()
    private let statsLock = NSLock()
    private var converter: AudioConverterRef?
    private var converterInstanceID = ""
    private var inputSignature: BroadcastAudioInputSignature?
    private var outputFormat = AudioStreamBasicDescription()
    private var maxOutputPacketSize: UInt32 = 4096
    private var audioSpecificConfig = Data()
    private var mixerInputFormat: AudioStreamBasicDescription?
    private var sourceConverters: [BroadcastAudioSource: BroadcastAudioPCMConverter] = [:]
    private var appPCMQueue = BroadcastPCMQueue()
    private var microphonePCMQueue = BroadcastPCMQueue()
    private var mixerTimestampScheduler = BroadcastAudioTimestampScheduler()
    private let appAudioAlignmentDelay = BroadcastInterleavedFrameDelay(
        maximumDelayFrames: 10_000,
        maximumChannelCount: 2
    )
    private var pitchAlgorithmicLatencyFrames = 0
    private var pitchAlignmentWarmupFrames = 0
    private var pitchAlignmentReady = true
    private var lastAlignedPresentationTimeSeconds: Double?
    private var currentStats = BroadcastAudioEncoderStats()
    private var recoveryTracker = BroadcastAudioEncoderRecoveryTracker()
    private var microphoneProcessor: BroadcastMicrophoneProcessor
    private var microphoneMonitor: BroadcastMicrophoneMonitor
    private let soundboard: BroadcastSoundboardMixer
    private var soundboardTimer: DispatchSourceTimer?
    private let soundboardStore: LiveCasterSoundboardClipStore?
    private var microphoneDucker: BroadcastAudioDucker
    private let mixerChannelCount = 2
    private let mixerFramesPerAACPacket = 1024
    private let mixerSoloFlushFrameThreshold = 2048
    private var appGain: Float
    private var microphoneGain: Float
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
    private let voicePitchEngineSession: BroadcastVoicePitchEngineSession
#endif

    var stats: BroadcastAudioEncoderStats {
        statsLock.performLocked {
            self.currentStats
        }
    }

    init(
        configuration: BroadcastUploadConfiguration,
        onEncodedFrame: @escaping (BroadcastEncodedAudioFrame) -> Void
    ) {
        self.configuration = configuration
        self.onEncodedFrame = onEncodedFrame
        appGain = configuration.broadcastMixer.appAudio.effectiveVolume
        microphoneGain = configuration.broadcastMixer.mic.effectiveVolume
        microphoneProcessor = BroadcastMicrophoneProcessor(configuration: configuration.micEffects)
        microphoneMonitor = BroadcastMicrophoneMonitor(configuration: configuration.micEffects)
        microphoneDucker = BroadcastAudioDucker(configuration: configuration.micEffects)
        let channel = BroadcastSoundboardCommandChannel(group: broadcastAppGroup, handoff: configuration.handoffID)
        soundboardStore = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: broadcastAppGroup)
            .map { LiveCasterSoundboardClipStore(rootDirectory: $0.appendingPathComponent("soundboard")) }
        let mixer = BroadcastSoundboardMixer(sampleRate: Double(configuration.encoderSettings.audioSampleRateHz))
        let seed = channel?.initialProfile() ?? [:]
        mixer.applyPreparedProfile(["soundboard": seed, "micEffects": configuration.micEffects.asDictionary()],
                                   restoringSeed: true)
        if let previous = channel?.resume() { mixer.restore(previous) }
        soundboard = mixer
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
        let voicePitchEngineResolution = BroadcastMicEffectsConfiguration.initialVoicePitchEngineResolution(
            requested: configuration.micEffects.voicePitchEngine,
            signalsmithCompiled: BroadcastMicEffectsConfiguration.voicePitchSignalsmithCompiled
        )
        voicePitchEngineSession = BroadcastVoicePitchEngineSession(
            signalsmithLatched: voicePitchEngineResolution.active == "signalsmith",
            factory: { sampleRate, channelCount, maximumBlockFrames in
                BroadcastSignalsmithVoicePitchEngine.createOrNil(
                    sampleRate: sampleRate,
                    channelCount: channelCount,
                    maximumBlockFrames: maximumBlockFrames
                )
            }
        )
#endif
        currentStats.configureMicEffects(configuration.micEffects)
        // Journal reads and atomic acknowledgement writes stay off the AAC path.
        if let channel {
            let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "MobileLiveCaster.soundboard.control"))
            timer.schedule(deadline: .now(), repeating: .milliseconds(15))
            timer.setEventHandler { [weak self] in
                guard let self else { return }
                channel.poll(apply: { command in
                    self.encoderLock.performLocked { self.soundboard.apply(command, store: self.soundboardStore) }
                }, snapshot: {
                    self.encoderLock.performLocked { (self.soundboard.diagnosticsSnapshot(), self.soundboard.checkpoint) }
                })
            }
            soundboardTimer = timer
            timer.resume()
        }
    }

    func updateLiveProcessing(
        micEffects: BroadcastMicEffectsConfiguration,
        broadcastMixer: BroadcastMixerConfiguration,
        micEffectsChanged: Bool
    ) {
        encoderLock.lock()
        defer { encoderLock.unlock() }
        if micEffectsChanged {
            microphoneDucker.updateConfiguration(micEffects)
            soundboard.applyQualityUpdate(["micEffects": micEffects.asDictionary()])
            microphoneProcessor = BroadcastMicrophoneProcessor(configuration: micEffects)
            resetPitchAlignmentForLiveConfigurationChange()
            let monitorSnapshot = microphoneMonitor.updateConfiguration(micEffects)
            statsLock.performLocked {
                self.currentStats.updateMicEffectsConfiguration(micEffects)
                self.currentStats.recordMicrophoneMonitor(monitorSnapshot)
            }
        }
        appGain = broadcastMixer.appAudio.effectiveVolume
        microphoneGain = broadcastMixer.mic.effectiveVolume
        if !microphoneGain.isFinite || microphoneGain <= 0 {
            microphoneDucker.resetEnvelope()
        }
        recordDuckingSnapshotLocked()
    }

    deinit {
        finish()
    }

    func encode(_ sampleBuffer: CMSampleBuffer, source: BroadcastAudioSource) throws {
        encoderLock.lock()
        defer { encoderLock.unlock() }

        let inputFrameCount = max(CMSampleBufferGetNumSamples(sampleBuffer), 0)
        var recoveryAttemptStarted = false
        if recoveryTracker.hasPendingRecovery {
            guard recoveryTracker.canProcessInput() else {
                recoveryTracker.recordSuppressedInput(droppedInputFrames: inputFrameCount)
                recordRecoverySnapshotLocked()
                return
            }
            let previousRecovery = recoveryTracker.snapshot()
            recoveryTracker.beginAttempt(
                status: previousRecovery.lastStatus,
                reason: previousRecovery.lastReason.isEmpty ? "scheduled-retry" : previousRecovery.lastReason
            )
            recoveryAttemptStarted = true
            recordRecoverySnapshotLocked()
        }

        do {
            let encodedFrameCount = try encodeLocked(sampleBuffer, source: source)
            if recoveryAttemptStarted {
                if encodedFrameCount > 0 {
                    recoveryTracker.recordSuccess()
                    recordRecoverySnapshotLocked()
                } else {
                    let recovery = recoveryTracker.snapshot()
                    recoveryTracker.recordFailure(
                        status: recovery.lastStatus == 0 ? -1 : recovery.lastStatus,
                        reason: recovery.lastReason.isEmpty ? "scheduled-retry-no-output" : recovery.lastReason,
                        droppedInputFrames: 0
                    )
                    recordRecoverySnapshotLocked()
                }
            }
        } catch let error as BroadcastAudioEncoderError {
            statsLock.performLocked {
                self.currentStats.recordStatus(error.statusCode ?? -1)
            }
            guard error.isRecoverable else { throw error }

            if !recoveryAttemptStarted {
                recoveryTracker.beginAttempt(status: error.statusCode ?? -1, reason: error.recoveryReason)
            }
            recoveryTracker.recordDiscardedQueuedFrames(resetConvertersForDiscontinuityLocked())
            recordRecoverySnapshotLocked()

            do {
                let encodedFrameCount = try encodeLocked(sampleBuffer, source: source)
                if encodedFrameCount > 0 {
                    recoveryTracker.recordSuccess()
                    recordRecoverySnapshotLocked()
                } else {
                    recoveryTracker.recordFailure(
                        status: error.statusCode ?? -1,
                        reason: error.recoveryReason,
                        droppedInputFrames: 0
                    )
                    recordRecoverySnapshotLocked()
                }
            } catch {
                let recoveryError = error as? BroadcastAudioEncoderError
                let recoveryStatus = recoveryError?.statusCode ?? -1
                statsLock.performLocked {
                    self.currentStats.recordStatus(recoveryStatus)
                }
                recoveryTracker.recordDiscardedQueuedFrames(invalidateConvertersLocked())
                recoveryTracker.recordFailure(
                    status: recoveryStatus,
                    reason: recoveryError?.recoveryReason ?? "unexpected-recovery-error",
                    droppedInputFrames: inputFrameCount
                )
                recordRecoverySnapshotLocked()
                throw error
            }
        } catch {
            statsLock.performLocked {
                self.currentStats.recordStatus(-1)
            }
            throw error
        }
    }

    func finish() {
        encoderLock.lock()
        defer { encoderLock.unlock() }
        soundboardTimer?.cancel()
        soundboardTimer = nil
        soundboard.pipelineRestarted()

        if let converter {
            AudioConverterDispose(converter)
        }
        sourceConverters.values.forEach { $0.finish() }
        converter = nil
        converterInstanceID = ""
        inputSignature = nil
        audioSpecificConfig = Data()
        mixerInputFormat = nil
        sourceConverters = [:]
        appPCMQueue.removeAll(keepingCapacity: false)
        microphonePCMQueue.removeAll(keepingCapacity: false)
        mixerTimestampScheduler.reset()
        appAudioAlignmentDelay.reset()
        microphoneProcessor.reset()
        microphoneDucker.resetEnvelope()
        pitchAlgorithmicLatencyFrames = 0
        pitchAlignmentWarmupFrames = 0
        pitchAlignmentReady = true
        lastAlignedPresentationTimeSeconds = nil
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
        voicePitchEngineSession.close()
#endif
        let monitorSnapshot = microphoneMonitor.finish()
        recordDuckingSnapshotLocked()
        statsLock.performLocked {
            self.currentStats.recordMicrophoneMonitor(monitorSnapshot)
        }
    }

    func resetForDiscontinuity() {
        encoderLock.lock()
        defer { encoderLock.unlock() }
        _ = resetConvertersForDiscontinuityLocked()
        let monitorSnapshot = microphoneMonitor.finish(countPendingAsDropped: true)
        statsLock.performLocked {
            self.currentStats.recordMicrophoneMonitor(monitorSnapshot)
        }
    }

    private func recordRecoverySnapshotLocked() {
        let snapshot = recoveryTracker.snapshot()
        statsLock.performLocked {
            self.currentStats.recordRecovery(snapshot)
        }
    }

    private func recordDuckingSnapshotLocked() {
        let snapshot = microphoneDucker.snapshot
        statsLock.performLocked {
            self.currentStats.recordDucking(
                active: snapshot.active,
                duckedFrames: snapshot.duckedFrames,
                currentGain: snapshot.currentGain,
                maximumReductionDb: snapshot.maximumReductionDb
            )
        }
    }

    private func resetConvertersForDiscontinuityLocked() -> Int {
        soundboard.pipelineRestarted()
        let discardedQueuedFrames = clearMixerQueuesLocked()
        var resetFailed = false
        if let converter, AudioConverterReset(converter) != noErr {
            resetFailed = true
        }
        for sourceConverter in sourceConverters.values where sourceConverter.reset() != noErr {
            resetFailed = true
        }
        if resetFailed {
            invalidateConverterObjectsLocked()
        }
        return discardedQueuedFrames
    }

    private func invalidateConvertersLocked() -> Int {
        let discardedQueuedFrames = clearMixerQueuesLocked()
        invalidateConverterObjectsLocked()
        return discardedQueuedFrames
    }

    private func invalidateConverterObjectsLocked() {
        if let converter {
            AudioConverterDispose(converter)
        }
        sourceConverters.values.forEach { $0.finish() }
        converter = nil
        converterInstanceID = ""
        inputSignature = nil
        audioSpecificConfig = Data()
        mixerInputFormat = nil
        sourceConverters = [:]
    }

    private func clearMixerQueuesLocked() -> Int {
        let discardedQueuedFrames = (appPCMQueue.count + microphonePCMQueue.count) / mixerChannelCount
        appPCMQueue.removeAll(keepingCapacity: true)
        microphonePCMQueue.removeAll(keepingCapacity: true)
        mixerTimestampScheduler.resetForDiscontinuity()
        appAudioAlignmentDelay.reset()
        microphoneProcessor.reset()
        microphoneDucker.resetEnvelope()
        recordDuckingSnapshotLocked()
        pitchAlignmentReady = pitchAlgorithmicLatencyFrames == 0
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
        voicePitchEngineSession.resetAlignment()
#endif
        return discardedQueuedFrames
    }

    private func encodeLocked(_ sampleBuffer: CMSampleBuffer, source: BroadcastAudioSource) throws -> Int {
        try configureMixerIfNeeded()
        guard let mixerInputFormat else {
            throw BroadcastAudioEncoderError.converterCreateFailed(kAudio_ParamError)
        }

        let pcmConverter = try sourcePCMConverter(for: source, outputFormat: mixerInputFormat)
        let pcmFrame = try pcmConverter.convert(sampleBuffer: sampleBuffer)
        guard pcmFrame.frameCount > 0 else {
            return 0
        }

        let mixerFrameDurationSeconds = mixerInputFormat.mSampleRate > 0
            ? Double(mixerFramesPerAACPacket) / mixerInputFormat.mSampleRate
            : 0
        guard mixerTimestampScheduler.observeSourcePresentationTime(
            pcmFrame.presentationTimeSeconds,
            minimumFrameDurationSeconds: mixerFrameDurationSeconds
        ) else {
            throw BroadcastAudioEncoderError.invalidPresentationTime
        }
        appendPCMFrame(pcmFrame, source: source)
        let frames = try drainMixer()

        frames.forEach { frame in
            statsLock.performLocked {
                self.currentStats.record(frame)
            }
            onEncodedFrame(frame)
        }
        return frames.count
    }

    private func configureMixerIfNeeded() throws {
        guard mixerInputFormat == nil else {
            return
        }

        let resolvedSampleRate = Double(configuration.encoderSettings.audioSampleRateHz)
        let bytesPerFrame = UInt32(mixerChannelCount * MemoryLayout<Float>.size)
        mixerInputFormat = AudioStreamBasicDescription(
            mSampleRate: resolvedSampleRate,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: AudioFormatFlags(kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked),
            mBytesPerPacket: bytesPerFrame,
            mFramesPerPacket: 1,
            mBytesPerFrame: bytesPerFrame,
            mChannelsPerFrame: UInt32(mixerChannelCount),
            mBitsPerChannel: UInt32(MemoryLayout<Float>.size * 8),
            mReserved: 0
        )
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
        switch voicePitchEngineSession.materialize(sampleRate: resolvedSampleRate, channelCount: mixerChannelCount) {
        case .demotedToLegacy:
            statsLock.performLocked {
                self.currentStats.recordVoicePitchEngineResolution(
                    active: "legacy",
                    fallbackReason: "engine-create-failed"
                )
            }
        case .unavailable:
            statsLock.performLocked {
                self.currentStats.recordVoicePitchEngineFailures(1)
            }
        case .notRequired, .ready:
            break
        }
#endif
        configurePitchAlignment(sampleRate: resolvedSampleRate)
    }

    private func configurePitchAlignment(sampleRate: Double, force: Bool = false) {
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
        let latencyFrames = voicePitchEngineSession.isSignalsmithActive
            ? microphoneProcessor.blockEngineAppliedLatencyFrames(engine: voicePitchEngineSession.engine)
            : microphoneProcessor.algorithmicLatencyFrames(sampleRate: sampleRate)
        let warmupFrames = voicePitchEngineSession.isSignalsmithActive
            ? latencyFrames
            : microphoneProcessor.alignmentWarmupFrames(sampleRate: sampleRate)
#else
        let latencyFrames = microphoneProcessor.algorithmicLatencyFrames(sampleRate: sampleRate)
        let warmupFrames = microphoneProcessor.alignmentWarmupFrames(sampleRate: sampleRate)
#endif
        guard
            force ||
            latencyFrames != pitchAlgorithmicLatencyFrames ||
            warmupFrames != pitchAlignmentWarmupFrames
        else {
            return
        }
        appAudioAlignmentDelay.reset()
        pitchAlgorithmicLatencyFrames = latencyFrames
        pitchAlignmentWarmupFrames = warmupFrames
        pitchAlignmentReady = latencyFrames == 0
    }

    private func resetPitchAlignmentForLiveConfigurationChange() {
        _ = clearMixerQueuesLocked()
        guard let mixerInputFormat else {
            pitchAlgorithmicLatencyFrames = 0
            pitchAlignmentWarmupFrames = 0
            pitchAlignmentReady = true
            return
        }
        configurePitchAlignment(sampleRate: mixerInputFormat.mSampleRate, force: true)
    }

    private func sourcePCMConverter(
        for source: BroadcastAudioSource,
        outputFormat: AudioStreamBasicDescription
    ) throws -> BroadcastAudioPCMConverter {
        if let converter = sourceConverters[source] {
            return converter
        }

        let converter = BroadcastAudioPCMConverter(outputFormat: outputFormat)
        sourceConverters[source] = converter
        return converter
    }

    private func appendPCMFrame(_ frame: BroadcastPCMAudioFrame, source: BroadcastAudioSource) {
        switch source {
        case .app:
            let levelMeasurement = BroadcastAudioLevelMeasurement(
                samples: frame.samples,
                levelGain: appGain
            )
            statsLock.performLocked {
                self.currentStats.recordAppAudioLevel(levelMeasurement)
            }
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
            voicePitchEngineSession.recordMixerDelivery(frameCount: frame.frameCount)
            let alignedSamples = voicePitchEngineSession.isSignalsmithActive
                ? voicePitchEngineSession.alignAppAudio(frame.samples, channelCount: frame.channelCount)
                : appAudioAlignmentDelay.process(
                    frame.samples,
                    delayFrames: pitchAlgorithmicLatencyFrames,
                    channelCount: frame.channelCount
                )
#else
            let alignedSamples = appAudioAlignmentDelay.process(
                frame.samples,
                delayFrames: pitchAlgorithmicLatencyFrames,
                channelCount: frame.channelCount
            )
#endif
            appPCMQueue.append(contentsOf: alignedSamples)
        case .microphone:
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
            let processedFrame = voicePitchEngineSession.isSignalsmithActive
                ? microphoneProcessor.processWithBlockEngine(
                    frame.samples,
                    channelCount: frame.channelCount,
                    sampleRate: frame.sampleRate,
                    engine: voicePitchEngineSession.engine
                )
                : microphoneProcessor.process(
                    frame.samples,
                    channelCount: frame.channelCount,
                    sampleRate: frame.sampleRate
                )
#else
            let processedFrame = microphoneProcessor.process(
                frame.samples,
                channelCount: frame.channelCount,
                sampleRate: frame.sampleRate
            )
#endif
            let levelMeasurement = BroadcastAudioLevelMeasurement(
                samples: processedFrame.samples,
                levelGain: microphoneGain
            )
            statsLock.performLocked {
                self.currentStats.recordMicrophoneProcessing(
                    processedFrame,
                    sampleRate: frame.sampleRate
                )
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
                self.currentStats.recordVoicePitchEngineFailures(processedFrame.blockPitchEngineFailures)
#endif
                self.currentStats.recordMicrophoneLevel(levelMeasurement)
            }
            pitchAlignmentReady = processedFrame.alignmentReady
            let warmupSampleCount = min(
                processedFrame.alignmentWarmupDiscardFrames * max(frame.channelCount, 1),
                processedFrame.samples.count
            )
            let monitorSamples = warmupSampleCount == 0
                ? processedFrame.samples
                : Array(processedFrame.samples.dropFirst(warmupSampleCount))
            if !monitorSamples.isEmpty {
                let monitorSnapshot = microphoneMonitor.write(
                    samples: monitorSamples,
                    channelCount: frame.channelCount,
                    sampleRate: frame.sampleRate
                )
                statsLock.performLocked {
                    self.currentStats.recordMicrophoneMonitor(monitorSnapshot)
                }
            }
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
            voicePitchEngineSession.recordMixerDelivery(frameCount: frame.frameCount)
            microphonePCMQueue.append(
                contentsOf: voicePitchEngineSession.isSignalsmithActive
                    ? voicePitchEngineSession.alignMicrophone(
                        processedFrame.samples,
                        appliedLatencyFrames: processedFrame.algorithmicLatencyFrames,
                        channelCount: frame.channelCount
                    )
                    : processedFrame.samples
            )
#else
            microphonePCMQueue.append(contentsOf: processedFrame.samples)
#endif
        case .mixed:
            break
        }
    }

    private func drainMixer() throws -> [BroadcastEncodedAudioFrame] {
        guard let mixerInputFormat else {
            return []
        }

        var outputFrames: [BroadcastEncodedAudioFrame] = []
        let chunkSamples = mixerFramesPerAACPacket * mixerChannelCount

        while true {
            let appFrames = appPCMQueue.count / mixerChannelCount
            let microphoneFrames = microphonePCMQueue.count / mixerChannelCount
            let bothReady = appFrames >= mixerFramesPerAACPacket && microphoneFrames >= mixerFramesPerAACPacket
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
            let soloFlushFrameThreshold = voicePitchEngineSession.mixerSoloFlushFrameThreshold(
                minimumFrames: mixerSoloFlushFrameThreshold,
                packetFrames: mixerFramesPerAACPacket
            )
            let appSoloReady = appFrames >= soloFlushFrameThreshold && microphoneFrames < mixerFramesPerAACPacket
            let microphoneSoloReady = microphoneFrames >= soloFlushFrameThreshold && appFrames < mixerFramesPerAACPacket
#else
            let appSoloReady = appFrames >= mixerSoloFlushFrameThreshold && microphoneFrames < mixerFramesPerAACPacket
            let microphoneSoloReady = microphoneFrames >= mixerSoloFlushFrameThreshold && appFrames < mixerFramesPerAACPacket
#endif

            guard bothReady || appSoloReady || microphoneSoloReady else {
                break
            }

            let appSamples = appPCMQueue.dequeue(sampleCount: chunkSamples)
            let microphoneSamples = microphonePCMQueue.dequeue(sampleCount: chunkSamples)

            var mixedSamples = [Float](repeating: 0, count: chunkSamples)
            var gains = soundboard.hasAudio ? [Float](repeating: 1, count: mixerFramesPerAACPacket) : []
            var mixedClippedSampleCount = 0
            for frameIndex in 0..<mixerFramesPerAACPacket {
                let frameOffset = frameIndex * mixerChannelCount
                let duckingGain = microphoneDucker.processFrame(
                    microphoneSamples: microphoneSamples,
                    frameOffset: frameOffset,
                    channelCount: mixerChannelCount,
                    microphoneGain: microphoneGain,
                    sampleRate: mixerInputFormat.mSampleRate
                )
                if !gains.isEmpty { gains[frameIndex] = duckingGain }
                for channel in 0..<mixerChannelCount {
                    let index = frameOffset + channel
                    mixedSamples[index] = appSamples[index] * appGain * duckingGain +
                        microphoneSamples[index] * microphoneGain
                }
            }
            soundboard.currentGain = microphoneDucker.snapshot.currentGain
            if !gains.isEmpty {
                let buses = soundboard.render(frames: mixerFramesPerAACPacket, duckGains: gains)
                BroadcastSoundboardMixer.addBuses(to: &mixedSamples, bgm: buses.bgm, se: buses.se)
            }
            for index in mixedSamples.indices {
                let mixed = mixedSamples[index]
                if !mixed.isFinite || abs(mixed) >= 1 { mixedClippedSampleCount += 1 }
                mixedSamples[index] = BroadcastAudioSoftLimiter.limit(mixed)
            }
            recordDuckingSnapshotLocked()
            let levelMeasurement = BroadcastAudioLevelMeasurement(
                samples: mixedSamples,
                clippedSampleCount: mixedClippedSampleCount
            )
            statsLock.performLocked {
                self.currentStats.recordMixedAudioLevel(levelMeasurement)
            }

            outputFrames.append(contentsOf: try encodeMixedSamples(mixedSamples, inputFormat: mixerInputFormat))
        }

        return outputFrames
    }

    private func encodeMixedSamples(
        _ samples: [Float],
        inputFormat: AudioStreamBasicDescription
    ) throws -> [BroadcastEncodedAudioFrame] {
        var mutableInputFormat = inputFormat
        let encoderSamples: [Float]
        if configuration.encoderSettings.audioChannels == 1 {
            encoderSamples = LiveCasterAACFraming.downmixStereoToMono(samples)
            mutableInputFormat.mChannelsPerFrame = 1
            mutableInputFormat.mBytesPerFrame = UInt32(MemoryLayout<Float>.size)
            mutableInputFormat.mBytesPerPacket = mutableInputFormat.mBytesPerFrame
        } else {
            encoderSamples = samples
        }
        try configureConverterIfNeeded(inputFormat: &mutableInputFormat)
        guard let converter else {
            throw BroadcastAudioEncoderError.converterCreateFailed(kAudio_ParamError)
        }

        let durationSeconds = inputFormat.mSampleRate > 0
            ? Double(mixerFramesPerAACPacket) / inputFormat.mSampleRate
            : 0
        guard let scheduledPresentationTimeSeconds = mixerTimestampScheduler.schedule(
            frameDurationSeconds: durationSeconds
        ) else {
            throw BroadcastAudioEncoderError.invalidPresentationTime
        }
#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
        let presentationLatencyFrames = voicePitchEngineSession.isSignalsmithActive
            ? voicePitchEngineSession.budgetFrames
            : pitchAlgorithmicLatencyFrames
        let latencySeconds = inputFormat.mSampleRate > 0
            ? Double(presentationLatencyFrames) / inputFormat.mSampleRate
            : 0
#else
        let latencySeconds = inputFormat.mSampleRate > 0
            ? Double(pitchAlgorithmicLatencyFrames) / inputFormat.mSampleRate
            : 0
#endif
        let latencyAdjustedPresentationTimeSeconds = scheduledPresentationTimeSeconds - latencySeconds
        let monotonicFloor = lastAlignedPresentationTimeSeconds.map { $0 + durationSeconds }
            ?? latencyAdjustedPresentationTimeSeconds
        let presentationTimeSeconds = max(
            latencyAdjustedPresentationTimeSeconds,
            monotonicFloor
        )
        guard presentationTimeSeconds.isFinite else {
            throw BroadcastAudioEncoderError.invalidPresentationTime
        }
        lastAlignedPresentationTimeSeconds = presentationTimeSeconds

        let inputData = encoderSamples.withUnsafeBufferPointer { bufferPointer -> Data in
            guard let baseAddress = bufferPointer.baseAddress else {
                return Data()
            }
            return Data(bytes: baseAddress, count: encoderSamples.count * MemoryLayout<Float>.size)
        }

        let encodedFrames = try encodeInputData(
            inputData,
            source: .mixed,
            converter: converter,
            inputPacketCount: UInt32(mixerFramesPerAACPacket),
            inputChannelCount: mutableInputFormat.mChannelsPerFrame,
            presentationTimeSeconds: presentationTimeSeconds,
            durationSeconds: durationSeconds
        )
        if !encodedFrames.isEmpty {
            statsLock.performLocked {
                self.currentStats.recordPitchTimestampAdjustment(
                    latencyFrames: self.pitchAlgorithmicLatencyFrames,
                    alignmentReady: self.pitchAlignmentReady
                )
            }
        }
        return encodedFrames
    }

    private func configureConverterIfNeeded(inputFormat: inout AudioStreamBasicDescription) throws {
        guard inputFormat.mFormatID == kAudioFormatLinearPCM else {
            throw BroadcastAudioEncoderError.unsupportedInputFormat(inputFormat.mFormatID)
        }

        let outputChannelCount = UInt32(max(1, min(Int(inputFormat.mChannelsPerFrame), 2)))
        let signature = BroadcastAudioInputSignature(
            sampleRate: inputFormat.mSampleRate,
            channelCount: outputChannelCount,
            formatID: inputFormat.mFormatID,
            formatFlags: inputFormat.mFormatFlags,
            bytesPerPacket: inputFormat.mBytesPerPacket,
            framesPerPacket: inputFormat.mFramesPerPacket,
            bytesPerFrame: inputFormat.mBytesPerFrame,
            bitsPerChannel: inputFormat.mBitsPerChannel
        )

        guard signature != inputSignature else {
            return
        }

        guard let nextAudioSpecificConfig = Self.makeAudioSpecificConfig(
            sampleRate: inputFormat.mSampleRate,
            channelCount: Int(outputChannelCount)
        ) else {
            throw BroadcastAudioEncoderError.unsupportedSampleRate(inputFormat.mSampleRate)
        }

        var nextOutputFormat = AudioStreamBasicDescription(
            mSampleRate: inputFormat.mSampleRate,
            mFormatID: kAudioFormatMPEG4AAC,
            mFormatFlags: 0,
            mBytesPerPacket: 0,
            mFramesPerPacket: 1024,
            mBytesPerFrame: 0,
            mChannelsPerFrame: outputChannelCount,
            mBitsPerChannel: 0,
            mReserved: 0
        )
        var outputFormatSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let formatStatus = AudioFormatGetProperty(
            kAudioFormatProperty_FormatInfo,
            0,
            nil,
            &outputFormatSize,
            &nextOutputFormat
        )
        guard formatStatus == noErr else {
            throw BroadcastAudioEncoderError.converterCreateFailed(formatStatus)
        }

        var nextConverter: AudioConverterRef?
        let createStatus = AudioConverterNew(&inputFormat, &nextOutputFormat, &nextConverter)
        guard createStatus == noErr, let nextConverter else {
            throw BroadcastAudioEncoderError.converterCreateFailed(createStatus)
        }

        let outputStatus = AudioConverterGetProperty(
            nextConverter, kAudioConverterCurrentOutputStreamDescription, &outputFormatSize, &nextOutputFormat
        )
        guard outputStatus == noErr,
              nextOutputFormat.mSampleRate == Double(configuration.encoderSettings.audioSampleRateHz),
              nextOutputFormat.mChannelsPerFrame == UInt32(configuration.encoderSettings.audioChannels)
        else {
            AudioConverterDispose(nextConverter)
            throw BroadcastAudioEncoderError.outputFormatMismatch
        }

        var bitrate = UInt32(configuration.audioBitrateKbps * 1000)
        let bitrateStatus = AudioConverterSetProperty(
            nextConverter,
            kAudioConverterEncodeBitRate,
            UInt32(MemoryLayout<UInt32>.size),
            &bitrate
        )
        guard bitrateStatus == noErr else {
            AudioConverterDispose(nextConverter)
            throw BroadcastAudioEncoderError.propertySetFailed("EncodeBitRate", bitrateStatus)
        }

        var primeMethod = UInt32(kConverterPrimeMethod_None)
        let primeMethodStatus = AudioConverterSetProperty(
            nextConverter,
            kAudioConverterPrimeMethod,
            UInt32(MemoryLayout<UInt32>.size),
            &primeMethod
        )
        guard primeMethodStatus == noErr else {
            AudioConverterDispose(nextConverter)
            throw BroadcastAudioEncoderError.propertySetFailed("PrimeMethod", primeMethodStatus)
        }

        var nextMaxOutputPacketSize: UInt32 = 0
        var packetSizePropertySize = UInt32(MemoryLayout<UInt32>.size)
        let packetSizeStatus = AudioConverterGetProperty(
            nextConverter,
            kAudioConverterPropertyMaximumOutputPacketSize,
            &packetSizePropertySize,
            &nextMaxOutputPacketSize
        )
        if packetSizeStatus != noErr || nextMaxOutputPacketSize == 0 {
            nextMaxOutputPacketSize = 4096
        }

        if let converter {
            AudioConverterDispose(converter)
        }
        converter = nextConverter
        converterInstanceID = UUID().uuidString
        inputSignature = signature
        outputFormat = nextOutputFormat
        maxOutputPacketSize = nextMaxOutputPacketSize
        audioSpecificConfig = nextAudioSpecificConfig
        statsLock.performLocked {
            currentStats.configureActiveEncoder(instanceID: converterInstanceID)
        }
    }

    private func encodeInputData(
        _ inputData: Data,
        source: BroadcastAudioSource,
        converter: AudioConverterRef,
        inputPacketCount: UInt32,
        inputChannelCount: UInt32,
        presentationTimeSeconds: Double,
        durationSeconds: Double
    ) throws -> [BroadcastEncodedAudioFrame] {
        let activeConverterInstanceID = converterInstanceID
        guard !activeConverterInstanceID.isEmpty else {
            throw BroadcastAudioEncoderError.converterCreateFailed(kAudio_ParamError)
        }
        let framesPerPacket = max(Int(outputFormat.mFramesPerPacket), 1)
        let outputPacketCapacity = max(1, min(32, Int(inputPacketCount) / framesPerPacket + 2))
        let outputBufferSize = max(Int(maxOutputPacketSize) * outputPacketCapacity, 1024)
        var outputData = Data(count: outputBufferSize)
        var packetDescriptions = [AudioStreamPacketDescription](
            repeating: AudioStreamPacketDescription(mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: 0),
            count: outputPacketCapacity
        )

        return try inputData.withUnsafeBytes { inputBytes -> [BroadcastEncodedAudioFrame] in
            guard let inputBaseAddress = inputBytes.baseAddress else {
                throw BroadcastAudioEncoderError.encodeFailed(kAudio_ParamError)
            }
            var inputContext = BroadcastAudioConverterInputContext(
                data: inputBaseAddress,
                dataSize: UInt32(inputData.count),
                channelCount: inputChannelCount,
                packetCount: inputPacketCount
            )

            return try outputData.withUnsafeMutableBytes { outputBytes -> [BroadcastEncodedAudioFrame] in
                guard let outputBaseAddress = outputBytes.baseAddress else {
                    throw BroadcastAudioEncoderError.encodeFailed(kAudio_ParamError)
                }

                var outputBufferList = AudioBufferList(
                    mNumberBuffers: 1,
                    mBuffers: AudioBuffer(
                        mNumberChannels: outputFormat.mChannelsPerFrame,
                        mDataByteSize: UInt32(outputBufferSize),
                        mData: outputBaseAddress
                    )
                )
                var outputPacketCount = UInt32(outputPacketCapacity)
                let encodeStatus = packetDescriptions.withUnsafeMutableBufferPointer { packetDescriptionBuffer in
                    AudioConverterFillComplexBuffer(
                        converter,
                        audioConverterInputCallback,
                        &inputContext,
                        &outputPacketCount,
                        &outputBufferList,
                        packetDescriptionBuffer.baseAddress
                    )
                }
                guard encodeStatus == noErr else {
                    throw BroadcastAudioEncoderError.encodeFailed(encodeStatus)
                }

                let validByteCount = Int(outputBufferList.mBuffers.mDataByteSize)
                guard outputPacketCount > 0, validByteCount > 0 else {
                    throw BroadcastAudioEncoderError.encodeFailed(kAudio_ParamError)
                }

                let encodedBytes = Data(bytes: outputBaseAddress, count: validByteCount)
                let packetDuration = outputFormat.mSampleRate > 0
                    ? Double(framesPerPacket) / outputFormat.mSampleRate
                    : durationSeconds
                var frames: [BroadcastEncodedAudioFrame] = []

                for packetIndex in 0..<Int(outputPacketCount) {
                    let description = packetDescriptions[packetIndex]
                    let packetOffset = description.mDataByteSize > 0 ? Int(description.mStartOffset) : 0
                    let packetSize = description.mDataByteSize > 0 ? Int(description.mDataByteSize) : validByteCount
                    guard packetSize > 0, packetOffset >= 0, packetOffset + packetSize <= encodedBytes.count else {
                        throw BroadcastAudioEncoderError.encodeFailed(kAudio_ParamError)
                    }

                    frames.append(
                        BroadcastEncodedAudioFrame(
                            encoderInstanceID: activeConverterInstanceID,
                            source: source,
                            presentationTimeSeconds: presentationTimeSeconds + Double(packetIndex) * packetDuration,
                            durationSeconds: packetDuration,
                            sampleRate: outputFormat.mSampleRate,
                            channelCount: Int(outputFormat.mChannelsPerFrame),
                            byteCount: packetSize,
                            audioSpecificConfig: audioSpecificConfig,
                            aacPayload: encodedBytes.subdata(in: packetOffset..<(packetOffset + packetSize))
                        )
                    )

                    if description.mDataByteSize == 0 {
                        break
                    }
                }

                return frames
            }
        }
    }

    private static func makeAudioSpecificConfig(sampleRate: Double, channelCount: Int) -> Data? {
        LiveCasterAACFraming.audioSpecificConfig(sampleRate: sampleRate, channelCount: channelCount)
    }

    private static func copyBlockBufferData(_ blockBuffer: CMBlockBuffer) -> Data {
        let dataLength = CMBlockBufferGetDataLength(blockBuffer)
        guard dataLength > 0 else {
            return Data()
        }

        var data = Data(count: dataLength)
        data.withUnsafeMutableBytes { destination in
            guard let baseAddress = destination.baseAddress else {
                return
            }
            CMBlockBufferCopyDataBytes(blockBuffer, atOffset: 0, dataLength: dataLength, destination: baseAddress)
        }
        return data
    }
}

private let videoCompressionOutputCallback: VTCompressionOutputCallback = { refcon, _, status, _, sampleBuffer in
    guard let refcon else {
        return
    }
    let encoder = Unmanaged<BroadcastVideoEncoder>.fromOpaque(refcon).takeUnretainedValue()
    encoder.handleOutput(
        status: status,
        sampleBuffer: sampleBuffer,
        outputArrivalTimeSeconds: ProcessInfo.processInfo.systemUptime
    )
}

fileprivate struct BroadcastVideoTimestampScheduler {
    private static let maximumCadenceCatchUpFrames = 600
    private var nextPresentationTime: CMTime?
    private var sourcePresentationTimeOffset = CMTime.zero
    private var rebaseSourceOnNextValidFrame = false

    mutating func resetForDiscontinuity() {
        rebaseSourceOnNextValidFrame = true
    }

    mutating func reset() {
        nextPresentationTime = nil
        sourcePresentationTimeOffset = .zero
        rebaseSourceOnNextValidFrame = false
    }

    mutating func schedule(
        sourcePresentationTime: CMTime,
        frameDuration: CMTime
    ) -> CMTime? {
        guard
            frameDuration.isValid,
            frameDuration.isNumeric,
            CMTimeCompare(frameDuration, .zero) > 0
        else {
            return nil
        }
        let sourceIsValid = sourcePresentationTime.isValid && sourcePresentationTime.isNumeric

        guard var scheduledPresentationTime = nextPresentationTime else {
            let firstPresentationTime = sourceIsValid ? sourcePresentationTime : .zero
            let followingPresentationTime = CMTimeAdd(firstPresentationTime, frameDuration)
            guard
                followingPresentationTime.isValid,
                followingPresentationTime.isNumeric,
                CMTimeCompare(followingPresentationTime, firstPresentationTime) > 0
            else {
                return nil
            }
            nextPresentationTime = followingPresentationTime
            sourcePresentationTimeOffset = .zero
            rebaseSourceOnNextValidFrame = false
            return firstPresentationTime
        }

        if sourceIsValid {
            if rebaseSourceOnNextValidFrame {
                sourcePresentationTimeOffset = CMTimeCompare(sourcePresentationTime, scheduledPresentationTime) < 0
                    ? CMTimeSubtract(scheduledPresentationTime, sourcePresentationTime)
                    : .zero
                rebaseSourceOnNextValidFrame = false
            }
            let adjustedSourcePresentationTime = CMTimeAdd(
                sourcePresentationTime,
                sourcePresentationTimeOffset
            )
            guard
                adjustedSourcePresentationTime.isValid,
                adjustedSourcePresentationTime.isNumeric,
                CMTimeCompare(adjustedSourcePresentationTime, scheduledPresentationTime) >= 0
            else {
                return nil
            }
            let continuityPresentationTime = scheduledPresentationTime
            var catchUpFrameCount = 0
            while CMTimeCompare(
                CMTimeAdd(scheduledPresentationTime, frameDuration),
                adjustedSourcePresentationTime
            ) <= 0 {
                if catchUpFrameCount >= Self.maximumCadenceCatchUpFrames {
                    scheduledPresentationTime = continuityPresentationTime
                    sourcePresentationTimeOffset = .zero
                    rebaseSourceOnNextValidFrame = true
                    break
                }
                scheduledPresentationTime = CMTimeAdd(scheduledPresentationTime, frameDuration)
                catchUpFrameCount += 1
            }
        }

        let followingPresentationTime = CMTimeAdd(scheduledPresentationTime, frameDuration)
        guard
            followingPresentationTime.isValid,
            followingPresentationTime.isNumeric,
            CMTimeCompare(followingPresentationTime, scheduledPresentationTime) > 0
        else {
            return nil
        }
        nextPresentationTime = followingPresentationTime
        return scheduledPresentationTime
    }
}

final class BroadcastVideoEncoder {
    private let configuration: BroadcastUploadConfiguration
    private let onEncodedFrame: (BroadcastEncodedVideoFrame) -> Void
    private let onOutputFailure: (BroadcastVideoEncoderError) -> Void
    private let encoderInstanceID = UUID().uuidString
    private let encoderQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.video-encoder")
    private var session: VTCompressionSession?
    private var forceNextKeyframe = false
    private var presentationScheduler = BroadcastVideoTimestampScheduler()
    private let statsLock = NSLock()
    private var currentStats = BroadcastVideoEncoderStats()

    var stats: BroadcastVideoEncoderStats {
        statsLock.performLocked {
            currentStats
        }
    }

    init(
        configuration: BroadcastUploadConfiguration,
        onEncodedFrame: @escaping (BroadcastEncodedVideoFrame) -> Void,
        onOutputFailure: @escaping (BroadcastVideoEncoderError) -> Void
    ) throws {
        self.configuration = configuration
        self.onEncodedFrame = onEncodedFrame
        self.onOutputFailure = onOutputFailure
        try configureSession()
    }

    func encode(_ sampleBuffer: CMSampleBuffer) throws {
        do {
            try encoderQueue.sync {
                try encodeLocked(sampleBuffer)
            }
        } catch let error as BroadcastVideoEncoderError {
            statsLock.performLocked {
                currentStats.recordStatus(error.statusCode ?? -1)
            }
            throw error
        } catch {
            statsLock.performLocked {
                currentStats.recordStatus(-1)
            }
            throw error
        }
    }

    func updateBitrate(targetKbps: Int) throws {
        try encoderQueue.sync {
            let normalizedTarget = min(20_000, max(800, targetKbps))
            statsLock.performLocked {
                currentStats.recordBitrateRequested(targetKbps: normalizedTarget)
            }
            do {
                try setProperty(
                    kVTCompressionPropertyKey_AverageBitRate,
                    NSNumber(value: normalizedTarget * 1_000),
                    name: "AverageBitRate"
                )
                forceNextKeyframe = true
                statsLock.performLocked {
                    currentStats.recordBitrateApplied(targetKbps: normalizedTarget)
                }
            } catch let error as BroadcastVideoEncoderError {
                statsLock.performLocked {
                    currentStats.recordBitrateFailure(targetKbps: normalizedTarget, status: error.statusCode ?? -1)
                }
                throw error
            }
        }
    }

    func resetForDiscontinuity() {
        encoderQueue.sync {
            presentationScheduler.resetForDiscontinuity()
            forceNextKeyframe = true
        }
    }

    private func encodeLocked(_ sampleBuffer: CMSampleBuffer) throws {
        guard let session else {
            throw BroadcastVideoEncoderError.sessionCreateFailed(kVTInvalidSessionErr)
        }
        guard let imageBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            throw BroadcastVideoEncoderError.pixelBufferMissing
        }

        let sourcePresentationTime = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        guard let presentationTime = scheduledPresentationTime(for: sourcePresentationTime) else {
            return
        }
        let duration = targetFrameDuration
        let frameProperties = forceNextKeyframe
            ? [kVTEncodeFrameOptionKey_ForceKeyFrame: kCFBooleanTrue as Any] as CFDictionary
            : nil
        let status = VTCompressionSessionEncodeFrame(
            session,
            imageBuffer: imageBuffer,
            presentationTimeStamp: presentationTime,
            duration: duration,
            frameProperties: frameProperties,
            sourceFrameRefcon: nil,
            infoFlagsOut: nil
        )
        guard status == noErr else {
            throw BroadcastVideoEncoderError.encodeFailed(status)
        }
        forceNextKeyframe = false
    }

    func finish() {
        encoderQueue.sync {
            guard let session else {
                return
            }
            VTCompressionSessionCompleteFrames(session, untilPresentationTimeStamp: .invalid)
            VTCompressionSessionInvalidate(session)
            self.session = nil
            forceNextKeyframe = false
            presentationScheduler.reset()
        }
    }

    fileprivate func handleOutput(
        status: OSStatus,
        sampleBuffer: CMSampleBuffer?,
        outputArrivalTimeSeconds: Double
    ) {
        guard status == noErr else {
            statsLock.performLocked {
                currentStats.recordStatus(status)
            }
            onOutputFailure(.encodeFailed(status))
            return
        }
        guard
            let sampleBuffer,
            CMSampleBufferDataIsReady(sampleBuffer),
            let encodedFrame = Self.makeEncodedFrame(sampleBuffer)
        else {
            statsLock.performLocked {
                currentStats.recordStatus(-1)
            }
            onOutputFailure(.encodeFailed(-1))
            return
        }

        statsLock.performLocked {
            currentStats.record(
                encodedFrame,
                encoderInstanceID: encoderInstanceID,
                outputArrivalTimeSeconds: outputArrivalTimeSeconds
            )
        }
        onEncodedFrame(encodedFrame)
    }

    private func configureSession() throws {
        var nextSession: VTCompressionSession?
        let encoderSpecification: CFDictionary?
        let hardwareVideoEncoderRequired: Bool
        if #available(iOS 17.4, *) {
            encoderSpecification = [
                kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder: kCFBooleanTrue as Any
            ] as CFDictionary
            hardwareVideoEncoderRequired = true
        } else {
            encoderSpecification = nil
            hardwareVideoEncoderRequired = false
        }
        let createStatus = VTCompressionSessionCreate(
            allocator: kCFAllocatorDefault,
            width: Int32(configuration.width),
            height: Int32(configuration.height),
            codecType: kCMVideoCodecType_H264,
            encoderSpecification: encoderSpecification,
            imageBufferAttributes: nil,
            compressedDataAllocator: nil,
            outputCallback: videoCompressionOutputCallback,
            refcon: Unmanaged.passUnretained(self).toOpaque(),
            compressionSessionOut: &nextSession
        )

        guard createStatus == noErr else {
            if let nextSession {
                VTCompressionSessionInvalidate(nextSession)
            }
            session = nil
            throw BroadcastVideoEncoderError.sessionCreateFailed(createStatus)
        }
        guard let nextSession else {
            session = nil
            throw BroadcastVideoEncoderError.sessionCreateFailed(kVTInvalidSessionErr)
        }

        var configurationCommitted = false
        defer {
            if !configurationCommitted {
                VTCompressionSessionInvalidate(nextSession)
                session = nil
            }
        }

        try setProperty(kVTCompressionPropertyKey_RealTime, kCFBooleanTrue, name: "RealTime", on: nextSession)
        try setProperty(
            kVTCompressionPropertyKey_AllowFrameReordering,
            kCFBooleanFalse,
            name: "AllowFrameReordering",
            on: nextSession
        )
        try setProperty(
            kVTCompressionPropertyKey_ProfileLevel,
            configuration.encoderSettings.vtProfileLevel,
            name: "ProfileLevel",
            on: nextSession
        )
        try setProperty(
            kVTCompressionPropertyKey_AverageBitRate,
            NSNumber(value: configuration.videoBitrateKbps * 1000),
            name: "AverageBitRate",
            on: nextSession
        )
        statsLock.performLocked {
            currentStats.resetBitrate(targetKbps: configuration.videoBitrateKbps)
        }
        try setProperty(
            kVTCompressionPropertyKey_MaxKeyFrameInterval,
            NSNumber(value: configuration.encoderSettings.maxKeyFrameInterval(fps: configuration.fps)),
            name: "MaxKeyFrameInterval",
            on: nextSession
        )
        try setProperty(
            kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration,
            NSNumber(value: configuration.encoderSettings.maxKeyFrameIntervalDuration),
            name: "MaxKeyFrameIntervalDuration",
            on: nextSession
        )
        try setProperty(
            kVTCompressionPropertyKey_ExpectedFrameRate,
            NSNumber(value: configuration.fps),
            name: "ExpectedFrameRate",
            on: nextSession
        )

        let prepareStatus = VTCompressionSessionPrepareToEncodeFrames(nextSession)
        guard prepareStatus == noErr else {
            throw BroadcastVideoEncoderError.sessionPrepareFailed(prepareStatus)
        }

        var hardwareVideoEncoderVerified = false
        if #available(iOS 17.4, *) {
            let hardwareAcceleration = Self.copyBooleanProperty(
                nextSession,
                key: kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder
            )
            guard hardwareAcceleration.status == noErr, hardwareAcceleration.value else {
                throw BroadcastVideoEncoderError.hardwareEncoderUnavailable(
                    hardwareAcceleration.status == noErr
                        ? kVTVideoEncoderNotAvailableNowErr
                        : hardwareAcceleration.status
                )
            }
            hardwareVideoEncoderVerified = true
        }

        let expectedFrameRate = Self.copyNumberProperty(
            nextSession,
            key: kVTCompressionPropertyKey_ExpectedFrameRate
        ) ?? 0
        session = nextSession
        statsLock.performLocked {
            currentStats.configureActiveEncoder(
                instanceID: encoderInstanceID,
                expectedFrameRate: expectedFrameRate,
                hardwareVideoEncoderRequired: hardwareVideoEncoderRequired,
                hardwareVideoEncoderVerified: hardwareVideoEncoderVerified
            )
        }
        configurationCommitted = true
    }

    private func setProperty(_ key: CFString, _ value: CFTypeRef, name: String) throws {
        guard let session else {
            throw BroadcastVideoEncoderError.sessionCreateFailed(kVTInvalidSessionErr)
        }
        try setProperty(key, value, name: name, on: session)
    }

    private func setProperty(
        _ key: CFString,
        _ value: CFTypeRef,
        name: String,
        on session: VTCompressionSession
    ) throws {
        let status = VTSessionSetProperty(session, key: key, value: value)
        guard status == noErr else {
            throw BroadcastVideoEncoderError.propertySetFailed(name, status)
        }
    }

    private static func copyNumberProperty(
        _ session: VTCompressionSession,
        key: CFString
    ) -> Double? {
        var unmanagedPropertyValue: Unmanaged<CFTypeRef>?
        let status = withUnsafeMutablePointer(to: &unmanagedPropertyValue) { valuePointer in
            VTSessionCopyProperty(
                session,
                key: key,
                allocator: kCFAllocatorDefault,
                valueOut: UnsafeMutableRawPointer(valuePointer)
            )
        }
        guard
            status == noErr,
            let propertyValue = unmanagedPropertyValue?.takeRetainedValue(),
            let number = propertyValue as? NSNumber
        else {
            return nil
        }
        return number.doubleValue
    }

    @available(iOS 17.4, *)
    private static func copyBooleanProperty(
        _ session: VTCompressionSession,
        key: CFString
    ) -> (status: OSStatus, value: Bool) {
        var unmanagedPropertyValue: Unmanaged<CFTypeRef>?
        let status = withUnsafeMutablePointer(to: &unmanagedPropertyValue) { valuePointer in
            VTSessionCopyProperty(
                session,
                key: key,
                allocator: kCFAllocatorDefault,
                valueOut: UnsafeMutableRawPointer(valuePointer)
            )
        }
        guard
            status == noErr,
            let propertyValue = unmanagedPropertyValue?.takeRetainedValue() as? NSNumber
        else {
            return (status, false)
        }
        return (status, propertyValue.boolValue)
    }

    private var targetFrameDuration: CMTime {
        CMTime(value: 1, timescale: CMTimeScale(max(configuration.fps, 1)))
    }

    private func scheduledPresentationTime(for sourcePresentationTime: CMTime) -> CMTime? {
        presentationScheduler.schedule(
            sourcePresentationTime: sourcePresentationTime,
            frameDuration: targetFrameDuration
        )
    }

    private static func makeEncodedFrame(_ sampleBuffer: CMSampleBuffer) -> BroadcastEncodedVideoFrame? {
        guard
            let dataBuffer = CMSampleBufferGetDataBuffer(sampleBuffer),
            let formatDescription = CMSampleBufferGetFormatDescription(sampleBuffer)
        else {
            return nil
        }

        let outputDimensions = CMVideoFormatDescriptionGetDimensions(formatDescription)
        guard
            CMFormatDescriptionGetMediaSubType(formatDescription) == kCMVideoCodecType_H264,
            outputDimensions.width > 0,
            outputDimensions.height > 0
        else {
            return nil
        }

        let isKeyframe = isKeyframe(sampleBuffer)
        let parameterSets = isKeyframe ? h264ParameterSets(sampleBuffer) : []
        let presentationTime = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        let duration = CMSampleBufferGetDuration(sampleBuffer)
        guard
            !isKeyframe || !parameterSets.isEmpty,
            let sampleData = copyBlockBufferData(dataBuffer),
            !sampleData.isEmpty,
            let nalUnitHeaderLength = h264NALUnitHeaderLength(sampleBuffer),
            let annexB = annexBNALUnits(from: sampleData, nalUnitHeaderLength: nalUnitHeaderLength),
            presentationTime.isValid,
            presentationTime.isNumeric,
            duration.isValid,
            duration.isNumeric,
            duration.value > 0,
            duration.timescale > 0
        else {
            return nil
        }

        return BroadcastEncodedVideoFrame(
            presentationTimeSeconds: CMTimeGetSeconds(presentationTime),
            durationSeconds: CMTimeGetSeconds(duration),
            durationValue: duration.value,
            durationTimescale: duration.timescale,
            outputWidth: Int(outputDimensions.width),
            outputHeight: Int(outputDimensions.height),
            outputCodecType: CMFormatDescriptionGetMediaSubType(formatDescription),
            isKeyframe: isKeyframe,
            byteCount: sampleData.count + parameterSets.reduce(0) { $0 + $1.count },
            parameterSets: parameterSets,
            avccPayload: sampleData,
            annexBNALUnits: annexB
        )
    }

    private static func copyBlockBufferData(_ blockBuffer: CMBlockBuffer) -> Data? {
        let dataLength = CMBlockBufferGetDataLength(blockBuffer)
        guard dataLength > 0 else {
            return nil
        }

        var data = Data(count: dataLength)
        let copyStatus = data.withUnsafeMutableBytes { destination -> OSStatus in
            guard let baseAddress = destination.baseAddress else {
                return kCMBlockBufferBadPointerParameterErr
            }
            return CMBlockBufferCopyDataBytes(
                blockBuffer,
                atOffset: 0,
                dataLength: dataLength,
                destination: baseAddress
            )
        }
        return copyStatus == noErr ? data : nil
    }

    private static func isKeyframe(_ sampleBuffer: CMSampleBuffer) -> Bool {
        guard
            let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[CFString: Any]],
            let firstAttachment = attachments.first
        else {
            return true
        }
        return !(firstAttachment[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
    }

    private static func h264ParameterSets(_ sampleBuffer: CMSampleBuffer) -> [Data] {
        guard let formatDescription = CMSampleBufferGetFormatDescription(sampleBuffer) else {
            return []
        }

        var parameterSets: [Data] = []
        var parameterSetCount = 0
        var nalUnitHeaderLength: Int32 = 0
        var index = 0

        while true {
            var parameterSetPointer: UnsafePointer<UInt8>?
            var parameterSetSize = 0
            let status = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                formatDescription,
                parameterSetIndex: index,
                parameterSetPointerOut: &parameterSetPointer,
                parameterSetSizeOut: &parameterSetSize,
                parameterSetCountOut: &parameterSetCount,
                nalUnitHeaderLengthOut: &nalUnitHeaderLength
            )

            guard status == noErr, let parameterSetPointer, parameterSetSize > 0 else {
                break
            }

            parameterSets.append(Data(bytes: parameterSetPointer, count: parameterSetSize))
            index += 1
            if parameterSetCount > 0 && index >= parameterSetCount {
                break
            }
        }

        return parameterSets
    }

    private static func h264NALUnitHeaderLength(_ sampleBuffer: CMSampleBuffer) -> Int? {
        guard let formatDescription = CMSampleBufferGetFormatDescription(sampleBuffer) else {
            return nil
        }

        var nalUnitHeaderLength: Int32 = 0
        let status = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
            formatDescription,
            parameterSetIndex: 0,
            parameterSetPointerOut: nil,
            parameterSetSizeOut: nil,
            parameterSetCountOut: nil,
            nalUnitHeaderLengthOut: &nalUnitHeaderLength
        )
        guard status == noErr, nalUnitHeaderLength > 0 else {
            return nil
        }

        return Int(nalUnitHeaderLength)
    }

    private static func annexBNALUnits(from avccData: Data, nalUnitHeaderLength: Int) -> [Data]? {
        guard !avccData.isEmpty, nalUnitHeaderLength > 0 else {
            return nil
        }

        var units: [Data] = []
        var offset = 0
        while offset + nalUnitHeaderLength <= avccData.count {
            var nalLength = 0
            for byteIndex in 0..<nalUnitHeaderLength {
                nalLength = (nalLength << 8) | Int(avccData[offset + byteIndex])
            }
            offset += nalUnitHeaderLength
            guard nalLength > 0, offset + nalLength <= avccData.count else {
                return nil
            }

            var unit = Data([0, 0, 0, 1])
            unit.append(avccData[offset..<(offset + nalLength)])
            units.append(unit)
            offset += nalLength
        }
        guard offset == avccData.count, !units.isEmpty else {
            return nil
        }
        return units
    }
}

struct BroadcastSceneCompositionSummary: Equatable {
    let runtimeCompositorBackend: String
    let runtimeCompositedFrameCount: Int
    let runtimeDroppedFrameCount: Int
    let runtimeCompositionFailureCount: Int
    let liveRenderGraphReloadCount: Int
    let liveRenderGraphRejectedUpdateCount: Int
    let activeRenderGraphUpdatedAt: Double
    let rejectedRenderGraphUpdatedAt: Double
    let liveRenderGraphUpdateFailure: String
    let transitionTelemetry: BroadcastSceneTransitionTelemetry
    let appliedCount: Int
    let appliedKinds: [String]
    let skippedCount: Int
    let skippedKinds: [String]
    let parseFailed: Bool
    let stillImageAssetCount: Int
    let stillImageAssetLoadedCount: Int
    let stillImageAssetMissingCount: Int
    let stillImageAssetMissingKinds: [String]
    let stillImageAssetDecodedCount: Int
    let stillImageAssetDecodedPixelCount: Int
    let stillImageAssetCompositedCount: Int
    let stillImageAssetCompositedPixelCount: Int
    let stillImageAssetAppGroupCount: Int
    let stillImageAssetAppGroupLoadedCount: Int
    let stillImageAssetAppGroupDecodedCount: Int
    let stillImageAssetAppGroupDecodedPixelCount: Int
    let stillImageAssetAppGroupCompositedCount: Int
    let stillImageAssetAppGroupCompositedPixelCount: Int
    let live2dPoseSummary: BroadcastLive2DPoseSummary
    let vrmPoseSummary: BroadcastVrmPoseSummary
    /// Absent only from compositors built without a rig slot and without rig nodes, so those keep their exact keys.
    /// The broadcast pipeline always fills it (SPEC §5.6), using `notRequired` when the scene has no rig.
    var layeredRig: BroadcastLayeredRigSceneEvidence? = nil

    static let screenOnly = BroadcastSceneCompositionSummary(
        runtimeCompositorBackend: "none",
        runtimeCompositedFrameCount: 0,
        runtimeDroppedFrameCount: 0,
        runtimeCompositionFailureCount: 0,
        liveRenderGraphReloadCount: 0,
        liveRenderGraphRejectedUpdateCount: 0,
        activeRenderGraphUpdatedAt: 0,
        rejectedRenderGraphUpdatedAt: 0,
        liveRenderGraphUpdateFailure: "",
        transitionTelemetry: .idle,
        appliedCount: 0,
        appliedKinds: [],
        skippedCount: 0,
        skippedKinds: [],
        parseFailed: false,
        stillImageAssetCount: 0,
        stillImageAssetLoadedCount: 0,
        stillImageAssetMissingCount: 0,
        stillImageAssetMissingKinds: [],
        stillImageAssetDecodedCount: 0,
        stillImageAssetDecodedPixelCount: 0,
        stillImageAssetCompositedCount: 0,
        stillImageAssetCompositedPixelCount: 0,
        stillImageAssetAppGroupCount: 0,
        stillImageAssetAppGroupLoadedCount: 0,
        stillImageAssetAppGroupDecodedCount: 0,
        stillImageAssetAppGroupDecodedPixelCount: 0,
        stillImageAssetAppGroupCompositedCount: 0,
        stillImageAssetAppGroupCompositedPixelCount: 0,
        live2dPoseSummary: .empty,
        vrmPoseSummary: .empty
    )

    var message: String {
        if parseFailed {
            return "Native composition skipped: invalid render graph"
        }
        if appliedCount == 0 && skippedCount == 0 {
            return "Native composition screen-only"
        }
        let evidenceSuffix = evidenceMessages.isEmpty ? "" : "; \(evidenceMessages.joined(separator: "; "))"
        if skippedCount == 0 {
            return "Native overlays applied: \(appliedCount)\(evidenceSuffix)"
        }
        if appliedCount == 0 {
            return "Native overlays pending: \(skippedKinds.joined(separator: "/"))\(evidenceSuffix)"
        }
        return "Native overlays applied: \(appliedCount), pending: \(skippedKinds.joined(separator: "/"))\(evidenceSuffix)"
    }

    private var evidenceMessages: [String] {
        [assetEvidenceMessage, liveRenderGraphUpdateEvidenceMessage, live2dPoseSummary.evidenceMessage, vrmPoseSummary.evidenceMessage].compactMap { $0 }
    }

    private var liveRenderGraphUpdateEvidenceMessage: String? {
        guard liveRenderGraphReloadCount > 0 || liveRenderGraphRejectedUpdateCount > 0 else {
            return nil
        }
        return "live render graph reloads \(liveRenderGraphReloadCount), rejected \(liveRenderGraphRejectedUpdateCount)"
    }

    private var assetEvidenceMessage: String? {
        guard stillImageAssetCount > 0 else {
            return nil
        }
        let appGroupSummary: String
        if stillImageAssetAppGroupCount > 0 {
            appGroupSummary = ", app-group \(stillImageAssetAppGroupLoadedCount)/\(stillImageAssetAppGroupCount), decoded \(stillImageAssetAppGroupDecodedCount), pixels \(stillImageAssetAppGroupDecodedPixelCount), composited \(stillImageAssetAppGroupCompositedCount), pixels \(stillImageAssetAppGroupCompositedPixelCount)"
        } else {
            appGroupSummary = ""
        }
        let assetSummary = "image assets \(stillImageAssetLoadedCount)/\(stillImageAssetCount), decoded \(stillImageAssetDecodedCount), pixels \(stillImageAssetDecodedPixelCount), composited \(stillImageAssetCompositedCount), pixels \(stillImageAssetCompositedPixelCount)\(appGroupSummary)"
        if stillImageAssetMissingCount > 0 {
            return "\(assetSummary), missing \(stillImageAssetMissingCount): \(stillImageAssetMissingKinds.joined(separator: "/"))"
        }
        return assetSummary
    }

    func asDictionary() -> [String: Any] {
        var dictionary: [String: Any] = [
            "runtimeCompositorBackend": runtimeCompositorBackend,
            "runtimeCompositedFrameCount": runtimeCompositedFrameCount,
            "runtimeDroppedFrameCount": runtimeDroppedFrameCount,
            "runtimeCompositionFailureCount": runtimeCompositionFailureCount,
            "liveRenderGraphReloadCount": liveRenderGraphReloadCount,
            "liveRenderGraphRejectedUpdateCount": liveRenderGraphRejectedUpdateCount,
            "activeRenderGraphUpdatedAt": activeRenderGraphUpdatedAt,
            "rejectedRenderGraphUpdatedAt": rejectedRenderGraphUpdatedAt,
            "liveRenderGraphUpdateFailure": liveRenderGraphUpdateFailure,
            "appliedCount": appliedCount,
            "appliedKinds": appliedKinds,
            "skippedCount": skippedCount,
            "skippedKinds": skippedKinds,
            "parseFailed": parseFailed,
            "stillImageAssetCount": stillImageAssetCount,
            "stillImageAssetLoadedCount": stillImageAssetLoadedCount,
            "stillImageAssetMissingCount": stillImageAssetMissingCount,
            "stillImageAssetMissingKinds": stillImageAssetMissingKinds,
            "stillImageAssetDecodedCount": stillImageAssetDecodedCount,
            "stillImageAssetDecodedPixelCount": stillImageAssetDecodedPixelCount,
            "stillImageAssetCompositedCount": stillImageAssetCompositedCount,
            "stillImageAssetCompositedPixelCount": stillImageAssetCompositedPixelCount,
            "stillImageAssetAppGroupCount": stillImageAssetAppGroupCount,
            "stillImageAssetAppGroupLoadedCount": stillImageAssetAppGroupLoadedCount,
            "stillImageAssetAppGroupDecodedCount": stillImageAssetAppGroupDecodedCount,
            "stillImageAssetAppGroupDecodedPixelCount": stillImageAssetAppGroupDecodedPixelCount,
            "stillImageAssetAppGroupCompositedCount": stillImageAssetAppGroupCompositedCount,
            "stillImageAssetAppGroupCompositedPixelCount": stillImageAssetAppGroupCompositedPixelCount,
            "live2dSourceCount": live2dPoseSummary.sourceCount,
            "live2dPosePayloadCount": live2dPoseSummary.posePayloadCount,
            "live2dActivePoseCount": live2dPoseSummary.activePoseCount,
            "live2dMissingPoseCount": live2dPoseSummary.missingPoseCount,
            "live2dRuntimeStatuses": live2dPoseSummary.runtimeStatuses,
            "live2dRendererStatus": live2dPoseSummary.rendererStatus,
            "live2dRendererBackend": live2dPoseSummary.rendererBackend,
            "live2dSdkAvailable": live2dPoseSummary.sdkAvailable,
            "live2dSdkCoreVersion": live2dPoseSummary.sdkCoreVersion,
            "live2dSdkFingerprintVerified": live2dPoseSummary.sdkFingerprintVerified,
            "live2dSdkMode": live2dPoseSummary.sdkMode,
            "live2dSdkReleaseTrustVerified": live2dPoseSummary.sdkReleaseTrustVerified,
            "live2dModelLoadedCount": live2dPoseSummary.modelLoadedCount,
            "live2dRenderedSourceCount": live2dPoseSummary.renderedSourceCount,
            "live2dRenderMissingCount": live2dPoseSummary.renderMissingCount,
            "live2dRenderFailureCount": live2dPoseSummary.renderFailureCount,
            "live2dRenderAttemptCount": live2dPoseSummary.renderAttemptCount,
            "live2dRenderSuccessCount": live2dPoseSummary.renderSuccessCount,
            "live2dRenderedPixelCount": live2dPoseSummary.renderedPixelCount,
            "live2dPoseAppliedSourceCount": live2dPoseSummary.poseAppliedSourceCount,
            "live2dRenderCoalescedRequestCount": live2dPoseSummary.renderCoalescedRequestCount,
            "live2dLastRenderDurationMs": live2dPoseSummary.lastRenderDurationMs,
            "live2dMaxRenderDurationMs": live2dPoseSummary.maxRenderDurationMs,
            "live2dLastRenderFailureCode": live2dPoseSummary.lastRenderFailureCode,
            "vrmSourceCount": vrmPoseSummary.sourceCount,
            "vrmPosePayloadCount": vrmPoseSummary.posePayloadCount,
            "vrmActivePoseCount": vrmPoseSummary.activePoseCount,
            "vrmMissingPoseCount": vrmPoseSummary.missingPoseCount,
            "vrmModelUriCount": vrmPoseSummary.modelUriCount,
            "vrmModelVersions": vrmPoseSummary.modelVersions,
            "vrmHumanoidBoneCount": vrmPoseSummary.humanoidBoneCount,
            "vrmExpressionCount": vrmPoseSummary.expressionCount,
            "vrmMeshPrimitiveCount": vrmPoseSummary.meshPrimitiveCount,
            "vrmSkinnedMeshPrimitiveCount": vrmPoseSummary.skinnedMeshPrimitiveCount,
            "vrmSkinJointCount": vrmPoseSummary.skinJointCount,
            "vrmPositionAccessorCount": vrmPoseSummary.positionAccessorCount,
            "vrmVertexCount": vrmPoseSummary.vertexCount,
            "vrmIndexCount": vrmPoseSummary.indexCount,
            "vrmBoundsAccessorCount": vrmPoseSummary.boundsAccessorCount,
            "vrmSkinningAttributePrimitiveCount": vrmPoseSummary.skinningAttributePrimitiveCount,
            "vrmTrianglePrimitiveCount": vrmPoseSummary.trianglePrimitiveCount,
            "vrmUnsupportedPrimitiveModeCount": vrmPoseSummary.unsupportedPrimitiveModeCount,
            "vrmNormalAccessorCount": vrmPoseSummary.normalAccessorCount,
            "vrmTexcoordAccessorCount": vrmPoseSummary.texcoordAccessorCount,
            "vrmMorphTargetCount": vrmPoseSummary.morphTargetCount,
            "vrmMaterialCount": vrmPoseSummary.materialCount,
            "vrmTextureCount": vrmPoseSummary.textureCount,
            "vrmImageCount": vrmPoseSummary.imageCount,
            "vrmUnsupportedImageMimeCount": vrmPoseSummary.unsupportedImageMimeCount,
            "vrmTransparentMaterialCount": vrmPoseSummary.transparentMaterialCount,
            "vrmPoseBoneCount": vrmPoseSummary.poseBoneCount,
            "vrmPoseBoneAppliedCount": vrmPoseSummary.poseBoneAppliedCount,
            "vrmPoseBoneUnsupportedCount": vrmPoseSummary.poseBoneUnsupportedCount,
            "vrmPoseExpressionCount": vrmPoseSummary.poseExpressionCount,
            "vrmPoseExpressionAppliedCount": vrmPoseSummary.poseExpressionAppliedCount,
            "vrmPoseExpressionUnsupportedCount": vrmPoseSummary.poseExpressionUnsupportedCount,
            "vrmRuntimeStatuses": vrmPoseSummary.runtimeStatuses,
            "vrmRendererStatus": vrmPoseSummary.rendererStatus,
            "vrmRendererBackend": vrmPoseSummary.rendererBackend,
            "vrmModelLoadedCount": vrmPoseSummary.modelLoadedCount,
            "vrmRenderedSourceCount": vrmPoseSummary.renderedSourceCount,
            "vrmRenderMissingCount": vrmPoseSummary.renderMissingCount,
            "vrmRenderFailureCount": vrmPoseSummary.renderFailureCount,
            "vrmRenderAttemptCount": vrmPoseSummary.renderAttemptCount,
            "vrmRenderSuccessCount": vrmPoseSummary.renderSuccessCount,
            "vrmRenderFailureAttemptCount": vrmPoseSummary.renderFailureAttemptCount,
            "vrmRenderCoalescedRequestCount": vrmPoseSummary.renderCoalescedRequestCount,
            "vrmLastRenderDurationMs": vrmPoseSummary.lastRenderDurationMs,
            "vrmMaxRenderDurationMs": vrmPoseSummary.maxRenderDurationMs,
            "vrmLastRenderFailureCode": vrmPoseSummary.lastRenderFailureCode,
            "message": message
        ]
        dictionary.merge(transitionTelemetry.asDictionary()) { _, transitionValue in transitionValue }
        if let layeredRig {
            dictionary.merge(layeredRig.asDictionary()) { _, layeredRigValue in layeredRigValue }
        }
        return dictionary
    }
}

/// The sixteen `sceneComposition` keys reported for the layered-rig source (PR 5 SPEC section 5.6).
/// Package IDs, hashes, and paths are never part of this evidence.
struct BroadcastLayeredRigSceneEvidence: Equatable {
    var sourceCount = 0
    var ignoredSourceCount = 0
    var status = "not-required"
    var failureCode = "none"
    var renderedSourceCount = 0
    var memoryTier = "normal"
    var outputEdge = 0
    var renderAttemptCount = 0
    var renderSuccessCount = 0
    var coalescedPoseCount = 0
    var staleDiscardCount = 0
    var poseAcceptedCount = 0
    var poseRejectedCount = 0
    var poseStale = false
    var invalidPoseFieldCount = 0
    var generation = 0

    static let notRequired = BroadcastLayeredRigSceneEvidence()

    init() {}

    /// Reads the coordinator's evidence dictionary (same sixteen keys) without trusting its value types.
    init(coordinatorEvidence evidence: [String: Any]) {
        func int(_ key: String) -> Int {
            guard let number = evidence[key] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
                return 0
            }
            let value = number.doubleValue
            guard value.isFinite, value >= 0, value <= Double(Int.max) else {
                return 0
            }
            return Int(value)
        }
        func string(_ key: String, fallback: String) -> String {
            evidence[key] as? String ?? fallback
        }
        status = string("layeredRigStatus", fallback: "not-required")
        failureCode = string("layeredRigFailureCode", fallback: "none")
        renderedSourceCount = int("layeredRigRenderedSourceCount")
        memoryTier = string("layeredRigMemoryTier", fallback: "normal")
        outputEdge = int("layeredRigOutputEdge")
        renderAttemptCount = int("layeredRigRenderAttemptCount")
        renderSuccessCount = int("layeredRigRenderSuccessCount")
        coalescedPoseCount = int("layeredRigCoalescedPoseCount")
        staleDiscardCount = int("layeredRigStaleDiscardCount")
        poseAcceptedCount = int("layeredRigPoseAcceptedCount")
        poseRejectedCount = int("layeredRigPoseRejectedCount")
        poseStale = evidence["layeredRigPoseStale"] as? Bool ?? false
        invalidPoseFieldCount = int("layeredRigInvalidPoseFieldCount")
        generation = int("layeredRigGeneration")
    }

    func asDictionary() -> [String: Any] {
        [
            "layeredRigSourceCount": sourceCount,
            "layeredRigIgnoredSourceCount": ignoredSourceCount,
            "layeredRigStatus": status,
            "layeredRigFailureCode": failureCode,
            "layeredRigRenderedSourceCount": renderedSourceCount,
            "layeredRigMemoryTier": memoryTier,
            "layeredRigOutputEdge": outputEdge,
            "layeredRigRenderAttemptCount": renderAttemptCount,
            "layeredRigRenderSuccessCount": renderSuccessCount,
            "layeredRigCoalescedPoseCount": coalescedPoseCount,
            "layeredRigStaleDiscardCount": staleDiscardCount,
            "layeredRigPoseAcceptedCount": poseAcceptedCount,
            "layeredRigPoseRejectedCount": poseRejectedCount,
            "layeredRigPoseStale": poseStale,
            "layeredRigInvalidPoseFieldCount": invalidPoseFieldCount,
            "layeredRigGeneration": generation
        ]
    }
}

struct BroadcastLive2DPoseSummary: Equatable {
    let sourceCount: Int
    let posePayloadCount: Int
    let activePoseCount: Int
    let missingPoseCount: Int
    let runtimeStatuses: [String]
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

    static let empty = BroadcastLive2DPoseSummary(
        sourceCount: 0,
        posePayloadCount: 0,
        activePoseCount: 0,
        missingPoseCount: 0,
        runtimeStatuses: [],
        rendererStatus: "not-required",
        rendererBackend: "none",
        sdkAvailable: false,
        sdkCoreVersion: 0,
        sdkFingerprintVerified: false,
        sdkMode: "none",
        sdkReleaseTrustVerified: false,
        modelLoadedCount: 0,
        renderedSourceCount: 0,
        renderMissingCount: 0,
        renderFailureCount: 0,
        renderAttemptCount: 0,
        renderSuccessCount: 0,
        renderedPixelCount: 0,
        poseAppliedSourceCount: 0,
        renderCoalescedRequestCount: 0,
        lastRenderDurationMs: 0,
        maxRenderDurationMs: 0,
        lastRenderFailureCode: "none"
    )

    static func rendererUnavailable(
        sourceCount: Int,
        posePayloadCount: Int,
        activePoseCount: Int,
        missingPoseCount: Int,
        runtimeStatuses: [String]
    ) -> BroadcastLive2DPoseSummary {
        BroadcastLive2DPoseSummary(
            sourceCount: sourceCount,
            posePayloadCount: posePayloadCount,
            activePoseCount: activePoseCount,
            missingPoseCount: missingPoseCount,
            runtimeStatuses: runtimeStatuses,
            rendererStatus: "unavailable",
            rendererBackend: "none",
            sdkAvailable: false,
            sdkCoreVersion: 0,
            sdkFingerprintVerified: false,
            sdkMode: "none",
            sdkReleaseTrustVerified: false,
            modelLoadedCount: 0,
            renderedSourceCount: 0,
            renderMissingCount: max(0, sourceCount),
            renderFailureCount: 0,
            renderAttemptCount: 0,
            renderSuccessCount: 0,
            renderedPixelCount: 0,
            poseAppliedSourceCount: 0,
            renderCoalescedRequestCount: 0,
            lastRenderDurationMs: 0,
            maxRenderDurationMs: 0,
            lastRenderFailureCode: "none"
        )
    }

    func applying(_ fields: BroadcastLive2DRendererSummaryFields) -> BroadcastLive2DPoseSummary {
        BroadcastLive2DPoseSummary(
            sourceCount: sourceCount,
            posePayloadCount: posePayloadCount,
            activePoseCount: activePoseCount,
            missingPoseCount: missingPoseCount,
            runtimeStatuses: runtimeStatuses,
            rendererStatus: fields.rendererStatus,
            rendererBackend: fields.rendererBackend,
            sdkAvailable: fields.sdkAvailable,
            sdkCoreVersion: fields.sdkCoreVersion,
            sdkFingerprintVerified: fields.sdkFingerprintVerified,
            sdkMode: fields.sdkMode,
            sdkReleaseTrustVerified: fields.sdkReleaseTrustVerified,
            modelLoadedCount: fields.modelLoadedCount,
            renderedSourceCount: fields.renderedSourceCount,
            renderMissingCount: fields.renderMissingCount,
            renderFailureCount: fields.renderFailureCount,
            renderAttemptCount: fields.renderAttemptCount,
            renderSuccessCount: fields.renderSuccessCount,
            renderedPixelCount: fields.renderedPixelCount,
            poseAppliedSourceCount: fields.poseAppliedSourceCount,
            renderCoalescedRequestCount: fields.renderCoalescedRequestCount,
            lastRenderDurationMs: fields.lastRenderDurationMs,
            maxRenderDurationMs: fields.maxRenderDurationMs,
            lastRenderFailureCode: fields.lastRenderFailureCode
        )
    }

    var evidenceMessage: String? {
        guard sourceCount > 0 else {
            return nil
        }
        let statusSuffix = runtimeStatuses.isEmpty ? "" : ", statuses \(runtimeStatuses.joined(separator: "/"))"
        let rendererEvidence = "renderer \(rendererStatus), backend \(rendererBackend), SDK available \(sdkAvailable), core version \(sdkCoreVersion), fingerprint verified \(sdkFingerprintVerified), models \(modelLoadedCount), rendered \(renderedSourceCount)/\(sourceCount), render missing \(renderMissingCount), failures \(renderFailureCount), attempts \(renderAttemptCount), successes \(renderSuccessCount), pixels \(renderedPixelCount), pose applied \(poseAppliedSourceCount)"
        var failClosed = "fail-closed: Cubism SDK unavailable, fingerprint unverified"
        if renderAttemptCount == 0 {
            failClosed += ", no native Live2D render pass attempted"
        }
        if renderedPixelCount == 0 {
            failClosed += ", and no Live2D pixels rendered"
        }
        return "Live2D poses \(activePoseCount)/\(sourceCount) active, payloads \(posePayloadCount), missing \(missingPoseCount)\(statusSuffix); \(rendererEvidence); \(failClosed)"
    }
}

struct BroadcastVrmPoseSummary: Equatable {
    let sourceCount: Int
    let posePayloadCount: Int
    let activePoseCount: Int
    let missingPoseCount: Int
    let modelUriCount: Int
    let modelVersions: [String]
    let humanoidBoneCount: Int
    let expressionCount: Int
    let meshPrimitiveCount: Int
    let skinnedMeshPrimitiveCount: Int
    let skinJointCount: Int
    let positionAccessorCount: Int
    let vertexCount: Int
    let indexCount: Int
    let boundsAccessorCount: Int
    let skinningAttributePrimitiveCount: Int
    let trianglePrimitiveCount: Int
    let unsupportedPrimitiveModeCount: Int
    let normalAccessorCount: Int
    let texcoordAccessorCount: Int
    let morphTargetCount: Int
    let materialCount: Int
    let textureCount: Int
    let imageCount: Int
    let unsupportedImageMimeCount: Int
    let transparentMaterialCount: Int
    let poseBoneCount: Int
    var poseBoneAppliedCount: Int
    var poseBoneUnsupportedCount: Int
    let poseExpressionCount: Int
    var poseExpressionAppliedCount: Int
    var poseExpressionUnsupportedCount: Int
    let runtimeStatuses: [String]
    var rendererStatus: String
    var rendererBackend: String
    var modelLoadedCount: Int
    var renderedSourceCount: Int
    var renderMissingCount: Int
    var renderFailureCount: Int
    var renderAttemptCount: Int
    var renderSuccessCount: Int
    var renderFailureAttemptCount: Int
    var renderCoalescedRequestCount: Int
    var lastRenderDurationMs: Int
    var maxRenderDurationMs: Int
    var lastRenderFailureCode: String

    static let empty = BroadcastVrmPoseSummary(
        sourceCount: 0,
        posePayloadCount: 0,
        activePoseCount: 0,
        missingPoseCount: 0,
        modelUriCount: 0,
        modelVersions: [],
        humanoidBoneCount: 0,
        expressionCount: 0,
        meshPrimitiveCount: 0,
        skinnedMeshPrimitiveCount: 0,
        skinJointCount: 0,
        positionAccessorCount: 0,
        vertexCount: 0,
        indexCount: 0,
        boundsAccessorCount: 0,
        skinningAttributePrimitiveCount: 0,
        trianglePrimitiveCount: 0,
        unsupportedPrimitiveModeCount: 0,
        normalAccessorCount: 0,
        texcoordAccessorCount: 0,
        morphTargetCount: 0,
        materialCount: 0,
        textureCount: 0,
        imageCount: 0,
        unsupportedImageMimeCount: 0,
        transparentMaterialCount: 0,
        poseBoneCount: 0,
        poseBoneAppliedCount: 0,
        poseBoneUnsupportedCount: 0,
        poseExpressionCount: 0,
        poseExpressionAppliedCount: 0,
        poseExpressionUnsupportedCount: 0,
        runtimeStatuses: [],
        rendererStatus: "not-required",
        rendererBackend: "none",
        modelLoadedCount: 0,
        renderedSourceCount: 0,
        renderMissingCount: 0,
        renderFailureCount: 0,
        renderAttemptCount: 0,
        renderSuccessCount: 0,
        renderFailureAttemptCount: 0,
        renderCoalescedRequestCount: 0,
        lastRenderDurationMs: 0,
        maxRenderDurationMs: 0,
        lastRenderFailureCode: "none"
    )

    var evidenceMessage: String? {
        guard sourceCount > 0 else {
            return nil
        }
        let statusSuffix = runtimeStatuses.isEmpty ? "" : ", statuses \(runtimeStatuses.joined(separator: "/"))"
        return "VRM poses \(activePoseCount)/\(sourceCount) active, payloads \(posePayloadCount), missing \(missingPoseCount)\(statusSuffix), renderer \(rendererStatus) \(rendererBackend), rendered \(renderedSourceCount)/\(sourceCount), models \(modelLoadedCount)/\(modelUriCount), bones \(humanoidBoneCount), expressions \(expressionCount), primitives \(meshPrimitiveCount), triangles \(trianglePrimitiveCount), unsupported modes \(unsupportedPrimitiveModeCount), skinned \(skinnedMeshPrimitiveCount), joints \(skinJointCount), position accessors \(positionAccessorCount), normals \(normalAccessorCount), uvs \(texcoordAccessorCount), vertices \(vertexCount), indices \(indexCount), bounds \(boundsAccessorCount), skin attrs \(skinningAttributePrimitiveCount), morphs \(morphTargetCount), materials \(materialCount), transparent materials \(transparentMaterialCount), textures \(textureCount), images \(imageCount), unsupported image mimes \(unsupportedImageMimeCount), pose bones \(poseBoneAppliedCount)/\(poseBoneCount), pose expressions \(poseExpressionAppliedCount)/\(poseExpressionCount), failed \(renderFailureCount), render attempts \(renderAttemptCount), successes \(renderSuccessCount), failed attempts \(renderFailureAttemptCount), coalesced \(renderCoalescedRequestCount), last/max \(lastRenderDurationMs)/\(maxRenderDurationMs)ms, last failure \(lastRenderFailureCode)"
    }

    func applying(_ evidence: BroadcastVrmRendererEvidence) -> BroadcastVrmPoseSummary {
        var next = self
        next.rendererStatus = evidence.status
        next.rendererBackend = evidence.backend
        next.modelLoadedCount = evidence.modelLoadedCount
        next.renderedSourceCount = evidence.renderedSourceCount
        next.renderMissingCount = evidence.renderMissingCount
        next.renderFailureCount = evidence.renderFailureCount
        next.renderAttemptCount = evidence.renderAttemptCount
        next.renderSuccessCount = evidence.renderSuccessCount
        next.renderFailureAttemptCount = evidence.renderFailureAttemptCount
        next.renderCoalescedRequestCount = evidence.coalescedRequestCount
        next.lastRenderDurationMs = evidence.lastRenderDurationMs
        next.maxRenderDurationMs = evidence.maxRenderDurationMs
        next.lastRenderFailureCode = evidence.lastFailureCode
        next.poseBoneAppliedCount = evidence.appliedBoneCount
        next.poseBoneUnsupportedCount = max(0, poseBoneCount - evidence.appliedBoneCount)
        next.poseExpressionAppliedCount = evidence.appliedExpressionCount
        next.poseExpressionUnsupportedCount = max(0, poseExpressionCount - evidence.appliedExpressionCount)
        return next
    }
}

private struct BroadcastRenderTransform {
    let x: CGFloat
    let y: CGFloat
    let width: CGFloat
    let height: CGFloat
    let rotation: CGFloat
    let opacity: CGFloat

    static let identity = BroadcastRenderTransform(
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        rotation: 0,
        opacity: 1
    )

    init(
        x: CGFloat,
        y: CGFloat,
        width: CGFloat,
        height: CGFloat,
        rotation: CGFloat,
        opacity: CGFloat
    ) {
        self.x = Self.clamp(x, 0, 1)
        self.y = Self.clamp(y, 0, 1)
        self.width = Self.clamp(width, 0.01, 1)
        self.height = Self.clamp(height, 0.01, 1)
        self.rotation = Self.clamp(rotation, -180, 180)
        self.opacity = Self.clamp(opacity, 0, 1)
    }

    init(dictionary: [String: Any]?) {
        self.init(
            x: Self.cgFloatValue(dictionary?["x"], fallback: 0),
            y: Self.cgFloatValue(dictionary?["y"], fallback: 0),
            width: Self.cgFloatValue(dictionary?["width"], fallback: 1),
            height: Self.cgFloatValue(dictionary?["height"], fallback: 1),
            rotation: Self.cgFloatValue(dictionary?["rotation"], fallback: 0),
            opacity: Self.cgFloatValue(dictionary?["opacity"], fallback: 1)
        )
    }

    private static func cgFloatValue(_ value: Any?, fallback: CGFloat) -> CGFloat {
        if let numberValue = value as? NSNumber {
            return CGFloat(truncating: numberValue)
        }
        if let stringValue = value as? String, let doubleValue = Double(stringValue) {
            return CGFloat(doubleValue)
        }
        return fallback
    }

    private static func clamp(_ value: CGFloat, _ lowerBound: CGFloat, _ upperBound: CGFloat) -> CGFloat {
        min(max(value, lowerBound), upperBound)
    }
}

private struct BroadcastRenderNode {
    let id: String
    let rawID: String?
    let kind: String
    let order: Int
    let transform: BroadcastRenderTransform
    let payload: [String: Any]
}

private enum BroadcastPngTuberDeformationMode: String {
    case slicesV1 = "slices-v1"
    case meshV1 = "mesh-v1"
}

private struct BroadcastPngTuberMotion {
    let offsetX: CGFloat
    let offsetY: CGFloat
    let rotation: CGFloat
    let scaleX: CGFloat
    let scaleY: CGFloat
    let depthTilt: CGFloat
    let meshWarp: CGFloat
    let eyeSquint: CGFloat
    let leftEyeSquint: CGFloat
    let rightEyeSquint: CGFloat
    let mouthDeform: CGFloat
    let hairSway: CGFloat
    let shoulderSway: CGFloat
    let deformationMode: BroadcastPngTuberDeformationMode
    let rig: BroadcastPngTuberRig

    init(
        offsetX: CGFloat = 0,
        offsetY: CGFloat = 0,
        rotation: CGFloat = 0,
        scaleX: CGFloat = 1,
        scaleY: CGFloat = 1,
        depthTilt: CGFloat = 0,
        meshWarp: CGFloat = 0,
        eyeSquint: CGFloat = 0,
        leftEyeSquint: CGFloat = 0,
        rightEyeSquint: CGFloat = 0,
        mouthDeform: CGFloat = 0,
        hairSway: CGFloat = 0,
        shoulderSway: CGFloat = 0,
        deformationMode: BroadcastPngTuberDeformationMode = .slicesV1,
        rig: BroadcastPngTuberRig = BroadcastPngTuberRig()
    ) {
        self.offsetX = offsetX
        self.offsetY = offsetY
        self.rotation = rotation
        self.scaleX = scaleX
        self.scaleY = scaleY
        self.depthTilt = depthTilt
        self.meshWarp = meshWarp
        self.eyeSquint = eyeSquint
        self.leftEyeSquint = leftEyeSquint
        self.rightEyeSquint = rightEyeSquint
        self.mouthDeform = mouthDeform
        self.hairSway = hairSway
        self.shoulderSway = shoulderSway
        self.deformationMode = deformationMode
        self.rig = rig
    }

}

private struct BroadcastPngTuberRig {
    let faceCenterX: CGFloat
    let faceCenterY: CGFloat
    let faceRange: CGFloat
    let hairLineY: CGFloat
    let shoulderLineY: CGFloat
    let leftEyeX: CGFloat
    let rightEyeX: CGFloat
    let eyeLineY: CGFloat
    let mouthCenterX: CGFloat
    let mouthLineY: CGFloat
    let sliceCount: Int
    let meshColumns: Int
    let meshRows: Int

    init(
        faceCenterX: CGFloat = 0.5,
        faceCenterY: CGFloat = 0.42,
        faceRange: CGFloat = 0.34,
        hairLineY: CGFloat = 0.34,
        shoulderLineY: CGFloat = 0.62,
        leftEyeX: CGFloat = 0.42,
        rightEyeX: CGFloat = 0.58,
        eyeLineY: CGFloat = 0.35,
        mouthCenterX: CGFloat = 0.5,
        mouthLineY: CGFloat = 0.5,
        sliceCount: Int = 24,
        meshColumns: Int = 8,
        meshRows: Int = 16
    ) {
        self.faceCenterX = faceCenterX
        self.faceCenterY = faceCenterY
        self.faceRange = faceRange
        self.hairLineY = hairLineY
        self.shoulderLineY = shoulderLineY
        self.leftEyeX = leftEyeX
        self.rightEyeX = rightEyeX
        self.eyeLineY = eyeLineY
        self.mouthCenterX = mouthCenterX
        self.mouthLineY = mouthLineY
        self.sliceCount = sliceCount
        self.meshColumns = meshColumns
        self.meshRows = meshRows
    }
}

private struct BroadcastStillImageAssetResult: Equatable {
    let loaded: Bool
    let pixelCount: Int
    let compositedPixelCount: Int
    let appGroupAsset: Bool
}

final class BroadcastSceneCompositor {
    private static let runtimeCompositorBackend = "ios-replaykit-coregraphics"
    private let stillImageCache = BroadcastStillImageCache.shared
    private let videoFrameRenderer = BroadcastVideoFrameRenderer()
    private let pixelBufferPool: BroadcastPixelBufferPool
    private let vrmRenderer: BroadcastVrmRenderer
    private let ownsVrmRenderer: Bool
    private let live2dRenderer: BroadcastLive2DRenderer?
    private let targetWidth: Int
    private let targetHeight: Int
    private let overlayNodes: [BroadcastRenderNode]
    private var chatModels: [String: BroadcastChatOverlayModel] = [:]
    private(set) var chatArrivals: [String: [String: Double]] = [:]
    private let vrmSources: [BroadcastVrmSourceReference]
    private var pinnedOutgoingVrm: BroadcastVrmFrame?
    private var gpuCompositor: BroadcastVrmGpuCompositor?
    private weak var drawnVrm: BroadcastVrmFrame?
    private weak var composedVrm: BroadcastVrmFrame?
    private(set) var compositionSucceeded = false
    private let live2dSources: [BroadcastLive2DSourceReference]
    private let skippedCount: Int
    private let skippedKinds: [String]
    private let parseFailed: Bool
    private let live2dPoseSummary: BroadcastLive2DPoseSummary
    private let vrmPoseSummary: BroadcastVrmPoseSummary
    private let layeredRigCoordinator: BroadcastLayeredRigFrameCoordinator?
    private var layeredRigSelection = BroadcastLayeredRigSelection(
        activeIndex: nil,
        activeID: nil,
        sourceCount: 0,
        ignoredSourceCount: 0
    )
    private var containsLayeredRigNode = false
    private var layeredRigPayloadFailureCode: String?
    private var layeredRigFallbackPose = BroadcastLayeredRigPoseValues.neutral
    /// Binding of the active (first overlay) layered rig when its payload is valid.
    private(set) var layeredRigBinding: BroadcastLayeredRigBinding?
    private(set) var layeredRigActiveSourceID: String?
    private var stillImageAssetResults: [String: BroadcastStillImageAssetResult] = [:]
    private var runtimeCompositedFrameCount = 0
    private var runtimeDroppedFrameCount = 0
    private var runtimeCompositionFailureCount = 0

    var summary: BroadcastSceneCompositionSummary {
        let effectiveVrmPoseSummary = vrmPoseSummary.applying(vrmRenderer.evidence(for: vrmSources, drawn: composedVrm))
        var appliedKinds = overlayNodes.filter { $0.kind != "vrm" }.map(Self.appliedKind)
        appliedKinds += Array(repeating: "vrm", count: effectiveVrmPoseSummary.renderedSourceCount)
        let skippedVrmOverlays = overlayNodes.count - appliedKinds.count
        let stillImageNodes = overlayNodes.filter(Self.requiresStillImageAsset)
        let loadedCount = stillImageAssetResults.values.filter { $0.loaded }.count
        let decodedCount = stillImageAssetResults.values.filter { $0.loaded && $0.pixelCount > 0 }.count
        let decodedPixelCount = stillImageAssetResults.values.reduce(0) { $0 + $1.pixelCount }
        let compositedCount = stillImageAssetResults.values.filter { $0.loaded && $0.compositedPixelCount > 0 }.count
        let compositedPixelCount = stillImageAssetResults.values.reduce(0) { $0 + $1.compositedPixelCount }
        let appGroupResults = stillImageAssetResults.values.filter { $0.appGroupAsset }
        let appGroupLoadedCount = appGroupResults.filter { $0.loaded }.count
        let appGroupDecodedCount = appGroupResults.filter { $0.loaded && $0.pixelCount > 0 }.count
        let appGroupDecodedPixelCount = appGroupResults.reduce(0) { $0 + $1.pixelCount }
        let appGroupCompositedCount = appGroupResults.filter { $0.loaded && $0.compositedPixelCount > 0 }.count
        let appGroupCompositedPixelCount = appGroupResults.reduce(0) { $0 + $1.compositedPixelCount }
        let missingNodes = stillImageNodes.filter { stillImageAssetResults[Self.assetEvidenceKey(for: $0)]?.loaded != true }
        return BroadcastSceneCompositionSummary(
            runtimeCompositorBackend: runtimeCompositedFrameCount > 0 || !overlayNodes.isEmpty
                ? Self.runtimeCompositorBackend
                : "none",
            runtimeCompositedFrameCount: runtimeCompositedFrameCount,
            runtimeDroppedFrameCount: runtimeDroppedFrameCount,
            runtimeCompositionFailureCount: runtimeCompositionFailureCount,
            liveRenderGraphReloadCount: 0,
            liveRenderGraphRejectedUpdateCount: 0,
            activeRenderGraphUpdatedAt: 0,
            rejectedRenderGraphUpdatedAt: 0,
            liveRenderGraphUpdateFailure: "",
            transitionTelemetry: .idle,
            appliedCount: overlayNodes.count - skippedVrmOverlays,
            appliedKinds: appliedKinds.sorted(),
            skippedCount: skippedCount + skippedVrmOverlays,
            skippedKinds: skippedVrmOverlays > 0 ? Array(Set(skippedKinds + ["vrm"])).sorted() : skippedKinds,
            parseFailed: parseFailed,
            stillImageAssetCount: stillImageNodes.count,
            stillImageAssetLoadedCount: loadedCount,
            stillImageAssetMissingCount: missingNodes.count,
            stillImageAssetMissingKinds: Array(Set(missingNodes.map(\.kind))).sorted(),
            stillImageAssetDecodedCount: decodedCount,
            stillImageAssetDecodedPixelCount: decodedPixelCount,
            stillImageAssetCompositedCount: compositedCount,
            stillImageAssetCompositedPixelCount: compositedPixelCount,
            stillImageAssetAppGroupCount: appGroupResults.count,
            stillImageAssetAppGroupLoadedCount: appGroupLoadedCount,
            stillImageAssetAppGroupDecodedCount: appGroupDecodedCount,
            stillImageAssetAppGroupDecodedPixelCount: appGroupDecodedPixelCount,
            stillImageAssetAppGroupCompositedCount: appGroupCompositedCount,
            stillImageAssetAppGroupCompositedPixelCount: appGroupCompositedPixelCount,
            live2dPoseSummary: live2dPoseSummary.applying(live2dRendererFields()),
            vrmPoseSummary: effectiveVrmPoseSummary,
            layeredRig: layeredRigEvidence()
        )
    }

    /// `nil` only for a compositor built without a rig slot and without rig nodes (the pre-PR-5 key set);
    /// any compositor wired to a coordinator reports the sixteen keys, as `not-required` when no rig is selected.
    private func layeredRigEvidence() -> BroadcastLayeredRigSceneEvidence? {
        guard containsLayeredRigNode || layeredRigCoordinator != nil else {
            return nil
        }
        guard layeredRigSelection.sourceCount > 0 else {
            return .notRequired
        }
        var evidence = BroadcastLayeredRigSceneEvidence(
            coordinatorEvidence: layeredRigCoordinator?.evidence().asDictionary() ?? [:]
        )
        evidence.sourceCount = layeredRigSelection.sourceCount
        evidence.ignoredSourceCount = layeredRigSelection.ignoredSourceCount
        if let code = layeredRigPayloadFailureCode {
            evidence.status = "failed"
            evidence.failureCode = code
            evidence.renderedSourceCount = 0
        } else if layeredRigCoordinator == nil {
            evidence.status = "failed"
            evidence.failureCode = "E_RIG_GPU_UNSUPPORTED"
            evidence.renderedSourceCount = 0
        } else if evidence.status == "not-required" {
            evidence.status = "loading"
        }
        return evidence
    }

    var live2dEvidenceJSONLine: String {
        BroadcastLive2DEvidenceMerge.jsonLine(
            fields: live2dRendererFields(),
            sourceCount: live2dPoseSummary.sourceCount,
            posePayloadCount: live2dPoseSummary.posePayloadCount,
            activePoseCount: live2dPoseSummary.activePoseCount,
            missingPoseCount: live2dPoseSummary.missingPoseCount
        )
    }

    private func live2dRendererFields() -> BroadcastLive2DRendererSummaryFields {
        BroadcastLive2DEvidenceMerge.merge(
            sourceCount: live2dPoseSummary.sourceCount,
            evidence: live2dRenderer?.evidence(for: live2dSources) ?? BroadcastLive2DRendererEvidence(),
            sdk: BroadcastLive2DCubismBackendResolver.liveSdkStatus
        )
    }

    convenience init(
        configuration: BroadcastUploadConfiguration,
        pixelBufferPool: BroadcastPixelBufferPool? = nil,
        vrmRenderer: BroadcastVrmRenderer? = nil,
        live2dRenderer: BroadcastLive2DRenderer? = nil,
        layeredRigCoordinator: BroadcastLayeredRigFrameCoordinator? = nil,
        previousChatArrivals: [String: [String: Double]] = [:]
    ) {
        self.init(
            width: configuration.width,
            height: configuration.height,
            renderGraphJSON: configuration.renderGraphJSON,
            pixelBufferPool: pixelBufferPool,
            vrmRenderer: vrmRenderer,
            live2dRenderer: live2dRenderer,
            layeredRigCoordinator: layeredRigCoordinator,
            previousChatArrivals: previousChatArrivals
        )
    }

    init(
        width: Int,
        height: Int,
        renderGraphJSON: String?,
        pixelBufferPool: BroadcastPixelBufferPool? = nil,
        vrmRenderer: BroadcastVrmRenderer? = nil,
        live2dRenderer: BroadcastLive2DRenderer? = nil,
        layeredRigCoordinator: BroadcastLayeredRigFrameCoordinator? = nil,
        previousChatArrivals: [String: [String: Double]] = [:]
    ) {
        self.live2dRenderer = live2dRenderer
        self.layeredRigCoordinator = layeredRigCoordinator
        targetWidth = width
        targetHeight = height
        self.pixelBufferPool = pixelBufferPool ?? BroadcastPixelBufferPool(width: width, height: height)
        if let vrmRenderer {
            self.vrmRenderer = vrmRenderer
            ownsVrmRenderer = false
        } else {
            self.vrmRenderer = BroadcastVrmRenderer()
            ownsVrmRenderer = true
        }

        guard let renderGraphJSON, !renderGraphJSON.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            overlayNodes = []
            vrmSources = []
            live2dSources = []
            skippedCount = 0
            skippedKinds = []
            parseFailed = false
            live2dPoseSummary = .empty
            vrmPoseSummary = .empty
            return
        }

        guard let renderNodes = Self.parseRenderGraph(renderGraphJSON) else {
            overlayNodes = []
            vrmSources = []
            live2dSources = []
            skippedCount = 0
            skippedKinds = []
            parseFailed = true
            live2dPoseSummary = .empty
            vrmPoseSummary = .empty
            return
        }
        let nowMs = Date().timeIntervalSince1970 * 1000
        for node in renderNodes where node.kind == "chat" {
            guard let model = BroadcastChatOverlayParser.parse(payload: node.payload) else { continue }
            chatModels[node.id] = model
            chatArrivals[node.id] = BroadcastChatOverlayArrivalTracker.observe(
                previous: previousChatArrivals[node.id] ?? [:], messages: model.messages, nowMs: nowMs
            )
        }
        live2dPoseSummary = Self.summarizeLive2DPosePayloads(renderNodes)
        vrmPoseSummary = Self.summarizeVrmPosePayloads(renderNodes)
        vrmSources = renderNodes.filter { $0.kind == "vrm" }.map(Self.vrmSource)

        let primaryScreenOrder = renderNodes
            .filter { $0.kind == "screen" }
            .map(\.order)
            .min()
        let underlays = renderNodes.filter { node in
            node.kind != "screen" && primaryScreenOrder.map { node.order <= $0 } == true
        }
        let overlays = renderNodes
            .filter { node in
                node.kind != "screen" && (primaryScreenOrder == nil || node.order > primaryScreenOrder!)
            }
            .sorted { $0.order < $1.order }
        let supportedKinds: Set<String> = ["pngtuber", "vrm", "text", "chat", "solid", "image"]
        let live2dNodes = renderNodes.filter { $0.kind == "live2d" }
        live2dSources = live2dNodes.map {
            BroadcastLive2DSourceReference(id: $0.id, modelURI: BroadcastLive2DScenePayload.parse($0.payload)?.modelURI ?? "")
        }
        // A live2d node is a render target only when the injected renderer has a backend for that node's own model.
        let isSupported = { (node: BroadcastRenderNode) in
            supportedKinds.contains(node.kind) || (
                node.kind == "live2d" &&
                    live2dRenderer?.canRender(modelURI: BroadcastLive2DScenePayload.parse(node.payload)?.modelURI ?? "") == true
            )
        }
        // Only the first overlay layered rig (shared selection rule) with a valid payload is drawn.
        var activeLayeredRigNode: BroadcastRenderNode?
        if renderNodes.contains(where: { $0.kind == BroadcastLayeredRigSourcePayload.kind }) {
            let selection = BroadcastLayeredRigSceneSelection.select(
                renderNodes.enumerated().map { index, node in
                    BroadcastLayeredRigNodeRef(index: index, id: node.id, kind: node.kind, order: node.order)
                }
            )
            containsLayeredRigNode = true
            layeredRigSelection = selection
            if let activeIndex = selection.activeIndex, renderNodes.indices.contains(activeIndex) {
                let activeNode = renderNodes[activeIndex]
                switch BroadcastLayeredRigSourcePayload.parse(activeNode.payload) {
                case let .valid(binding, pose, _):
                    activeLayeredRigNode = activeNode
                    layeredRigBinding = binding
                    layeredRigActiveSourceID = BroadcastLayeredRigSceneSelection.poseSourceID(rawID: activeNode.rawID, index: activeIndex)
                    layeredRigFallbackPose = pose
                case let .invalid(code):
                    layeredRigPayloadFailureCode = code
                }
            }
        }
        var activeLayeredRigClaimed = false
        var supportedOverlays: [BroadcastRenderNode] = []
        var skippedNodes = underlays
        for node in overlays {
            if node.kind == BroadcastLayeredRigSourcePayload.kind {
                if
                    !activeLayeredRigClaimed,
                    let activeLayeredRigNode,
                    node.id == activeLayeredRigNode.id,
                    node.order == activeLayeredRigNode.order
                {
                    activeLayeredRigClaimed = true
                    supportedOverlays.append(node)
                } else {
                    skippedNodes.append(node)
                }
                continue
            }
            if isSupported(node) {
                supportedOverlays.append(node)
            } else {
                skippedNodes.append(node)
            }
        }

        overlayNodes = supportedOverlays
        skippedCount = skippedNodes.count
        skippedKinds = Array(Set(skippedNodes.map(\.kind))).sorted()
        parseFailed = false
    }

    deinit {
        if ownsVrmRenderer {
            vrmRenderer.releaseResources()
        }
    }

    private static func vrmSource(_ node: BroadcastRenderNode) -> BroadcastVrmSourceReference {
        BroadcastVrmSourceReference(
            id: node.id,
            modelURI: node.payload.stringValue("modelUri"),
            poseJSON: node.payload.stringValue("vrmRuntimePoseJson")
        )
    }

    private var visibleVrmSources: [BroadcastVrmSourceReference] {
        overlayNodes.filter { $0.kind == "vrm" && $0.transform.opacity > 0 }.map(Self.vrmSource)
    }

    func activateVrm() {
        vrmRenderer.evictUnlessActive(visibleVrmSources.first)
    }

    func pinOutgoingVrm() -> Bool {
        let sources = visibleVrmSources
        guard let source = sources.first else { return true }
        guard sources.count == 1, let frame = vrmRenderer.pinOutgoing(source) else { return false }
        pinnedOutgoingVrm = frame
        return true
    }

    func discardVrmEvidence() {
        composedVrm = nil
    }

    func compose(_ sampleBuffer: CMSampleBuffer) -> CMSampleBuffer {
        drawnVrm = nil
        composedVrm = nil
        compositionSucceeded = false
        guard let inputPixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            runtimeDroppedFrameCount += 1
            return sampleBuffer
        }
        let exifOrientation = Self.replayKitExifOrientation(for: sampleBuffer)
        let requiresOutputFrame = !overlayNodes.isEmpty ||
            CVPixelBufferGetWidth(inputPixelBuffer) != targetWidth ||
            CVPixelBufferGetHeight(inputPixelBuffer) != targetHeight ||
            exifOrientation != 1
        guard requiresOutputFrame else {
            compositionSucceeded = true
            return sampleBuffer
        }
        guard let outputPixelBuffer = pixelBufferPool.makePixelBuffer() else {
            runtimeDroppedFrameCount += 1
            return sampleBuffer
        }

        guard renderInput(
            inputPixelBuffer,
            to: outputPixelBuffer,
            exifOrientation: exifOrientation
        ) else {
            runtimeCompositionFailureCount += 1
            return sampleBuffer
        }
        if !overlayNodes.isEmpty && !drawOverlays(to: outputPixelBuffer) {
            runtimeCompositionFailureCount += 1
            return sampleBuffer
        }
        guard let composedSampleBuffer = Self.makeSampleBuffer(pixelBuffer: outputPixelBuffer, sourceSampleBuffer: sampleBuffer) else {
            runtimeCompositionFailureCount += 1
            return sampleBuffer
        }
        runtimeCompositedFrameCount += 1
        composedVrm = drawnVrm
        compositionSucceeded = true
        return composedSampleBuffer
    }

    private func renderInput(
        _ inputPixelBuffer: CVPixelBuffer,
        to outputPixelBuffer: CVPixelBuffer,
        exifOrientation: Int32
    ) -> Bool {
        videoFrameRenderer.renderAspectFit(
            inputPixelBuffer: inputPixelBuffer,
            outputPixelBuffer: outputPixelBuffer,
            exifOrientation: exifOrientation
        )
    }

    private static func replayKitExifOrientation(for sampleBuffer: CMSampleBuffer) -> Int32 {
        guard let orientation = CMGetAttachment(
            sampleBuffer,
            key: RPVideoSampleOrientationKey as CFString,
            attachmentModeOut: nil
        ) as? NSNumber else {
            return 1
        }
        let rawValue = orientation.int32Value
        return (1...8).contains(Int(rawValue)) ? rawValue : 1
    }

    private func drawOverlays(to pixelBuffer: CVPixelBuffer) -> Bool {
        let canvasSize = CGSize(width: targetWidth, height: targetHeight)
        var index = 0
        while index < overlayNodes.count {
            var pending: (BroadcastRenderNode, BroadcastVrmFrame, CGRect)?
            let success = withOverlayContext(pixelBuffer) { context in
                while index < overlayNodes.count {
                    let node = overlayNodes[index]
                    index += 1
                    if let frame = draw(node, in: context, canvasSize: canvasSize) {
                        pending = (node, frame, rect(for: node, canvasSize: canvasSize))
                        return
                    }
                }
            }
            guard success else { return false }
            guard let (node, frame, bounds) = pending else { break }
            if gpuCompositor == nil, BroadcastVrmRenderer.gpuDirectEnabled {
                gpuCompositor = BroadcastVrmGpuCompositor()
            }
            guard let avatar = frame.pixelBuffer, let gpuCompositor,
                  withExtendedLifetime(frame, {
                      gpuCompositor.draw(avatar, into: pixelBuffer, rect: bounds,
                          radians: rotation(for: node) * .pi / 180, opacity: node.transform.opacity)
                  }), frame.proven else {
                vrmRenderer.disableGpuDirect()
                self.gpuCompositor = nil
                pinnedOutgoingVrm = nil
                return false
            }
            if pinnedOutgoingVrm == nil { drawnVrm = frame }
        }
        return true
    }

    private func withOverlayContext(_ pixelBuffer: CVPixelBuffer, drawNodes: (CGContext) -> Void) -> Bool {
        guard CVPixelBufferLockBaseAddress(pixelBuffer, []) == kCVReturnSuccess else { return false }
        defer {
            CVPixelBufferUnlockBaseAddress(pixelBuffer, [])
        }

        guard
            let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer),
            let context = CGContext(
                data: baseAddress,
                width: targetWidth,
                height: targetHeight,
                bitsPerComponent: 8,
                bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
                space: videoFrameRenderer.colorSpace(for: pixelBuffer),
                bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
            )
        else {
            return false
        }

        context.translateBy(x: 0, y: CGFloat(targetHeight))
        context.scaleBy(x: 1, y: -1)
        drawNodes(context)
        return true
    }

    /// Return a leased Metal frame to resume drawing only after the CPU lock is released.
    private func draw(_ node: BroadcastRenderNode, in context: CGContext, canvasSize: CGSize) -> BroadcastVrmFrame? {
        let rect = rect(for: node, canvasSize: canvasSize)
        guard rect.width > 0, rect.height > 0, node.transform.opacity > 0 else {
            return nil
        }

        context.saveGState()
        defer { context.restoreGState() }
        context.setAlpha(node.transform.opacity)
        context.translateBy(x: rect.midX, y: rect.midY)
        context.rotate(by: rotation(for: node) * .pi / 180)
        let localRect = CGRect(x: -rect.width / 2, y: -rect.height / 2, width: rect.width, height: rect.height)

        switch node.kind {
        case "pngtuber":
            drawPngTuber(node, in: context, rect: localRect)
        case "vrm":
            return drawVrm(node, in: context, rect: localRect)
        case "live2d":
            drawLive2D(node, in: context, rect: localRect)
        case "text":
            drawText(node, in: context, rect: localRect)
        case "chat":
            drawChat(node, in: context, rect: localRect)
        case "solid":
            drawSolid(node, in: context, rect: localRect)
        case "image":
            drawImage(node, in: context, rect: localRect)
        case "layered-rig":
            drawLayeredRig(in: context, rect: localRect)
        default:
            break
        }

        return nil
    }

    /// Draws the last published rig frame only. Loading, decoding, and GPU work stay on the rig worker queue;
    /// rotation and opacity are applied by `draw(_:in:canvasSize:)`.
    private func drawLayeredRig(in context: CGContext, rect: CGRect) {
        guard
            let layeredRigCoordinator,
            let layeredRigBinding,
            let frame = layeredRigCoordinator.frame(for: layeredRigBinding, fallbackPose: layeredRigFallbackPose),
            let targetRect = BroadcastLayeredRigPlacement.containRect(
                sourceWidth: frame.image.width,
                sourceHeight: frame.image.height,
                in: rect
            )
        else {
            return
        }
        UIGraphicsPushContext(context)
        UIImage(cgImage: frame.image).draw(in: targetRect)
        UIGraphicsPopContext()
    }

    private func drawVrm(_ node: BroadcastRenderNode, in context: CGContext, rect: CGRect) -> BroadcastVrmFrame? {
        guard let frame = pinnedOutgoingVrm ?? vrmRenderer.frame(for: Self.vrmSource(node)) else { return nil }
        let visible = !context.boundingBoxOfClipPath.intersection(rect).isEmpty
        guard let image = frame.image else { return visible ? frame : nil }
        UIGraphicsPushContext(context)
        UIImage(cgImage: image).draw(in: rect)
        UIGraphicsPopContext()
        if pinnedOutgoingVrm == nil, visible { drawnVrm = frame }
        return nil
    }

    private func drawLive2D(_ node: BroadcastRenderNode, in context: CGContext, rect: CGRect) {
        guard
            let payload = BroadcastLive2DScenePayload.parse(node.payload),
            let image = live2dRenderer?.frame(sourceID: node.id, modelURI: payload.modelURI, poseJSON: payload.poseJSON)
        else {
            return
        }
        UIGraphicsPushContext(context)
        UIImage(cgImage: image).draw(in: rect)
        UIGraphicsPopContext()
    }

    private func rect(for node: BroadcastRenderNode, canvasSize: CGSize) -> CGRect {
        let transform = node.transform
        let isPngTuber = node.kind == "pngtuber"
        let motion = isPngTuber ? pngTuberMotion(for: node) : BroadcastPngTuberMotion()
        let scaledWidth = min(max(transform.width * motion.scaleX, 0.01), 1)
        let scaledHeight = min(max(transform.height * motion.scaleY, 0.01), 1)
        let centeredX = transform.x + motion.offsetX + (transform.width - scaledWidth) * 0.5
        let centeredY = transform.y + motion.offsetY + (transform.height - scaledHeight) * 0.5

        return CGRect(
            x: min(max(centeredX, 0), 1) * canvasSize.width,
            y: min(max(centeredY, 0), 1) * canvasSize.height,
            width: scaledWidth * canvasSize.width,
            height: scaledHeight * canvasSize.height
        )
    }

    private func rotation(for node: BroadcastRenderNode) -> CGFloat {
        let transformRotation = node.transform.rotation
        guard node.kind == "pngtuber" else {
            return transformRotation
        }
        return min(max(transformRotation + pngTuberMotion(for: node).rotation, -180), 180)
    }

    private func pngTuberMotion(for node: BroadcastRenderNode) -> BroadcastPngTuberMotion {
        let headYaw = min(max(node.payload.cgFloatValue("headYaw"), -1), 1)
        let headPitch = min(max(node.payload.cgFloatValue("headPitch"), -1), 1)
        let headRoll = min(max(node.payload.cgFloatValue("headRoll"), -1), 1)
        let bodyLean = min(max(node.payload.cgFloatValue("bodyLean"), -1), 1)
        let breathing = min(max(node.payload.cgFloatValue("breathing"), -1), 1)
        let bodyBounce = min(max(node.payload.cgFloatValue("bodyBounce"), -1), 1)
        let depthTilt = min(max(node.payload.cgFloatValue("depthTilt"), 0), 1)
        let meshWarp = min(max(node.payload.cgFloatValue("meshWarp"), -1), 1)
        let eyeSquint = node.payload["eyeSquint"].map { _ in
            min(max(node.payload.cgFloatValue("eyeSquint"), 0), 1)
        }
        let leftEyeSquint = min(max(node.payload.cgFloatValue("leftEyeSquint", fallback: eyeSquint ?? 0), 0), 1)
        let rightEyeSquint = min(max(node.payload.cgFloatValue("rightEyeSquint", fallback: eyeSquint ?? 0), 0), 1)
        let mouthDeform = min(max(node.payload.cgFloatValue("mouthDeform"), 0), 1)
        let resolvedExpressions = BroadcastAvatarIllustrationExpressionResolver.resolve(
            blink: Double(node.payload.cgFloatValue("blink")),
            eyeSquint: eyeSquint.map { Double($0) },
            leftEyeSquint: Double(leftEyeSquint),
            rightEyeSquint: Double(rightEyeSquint),
            mouthOpen: Double(node.payload.cgFloatValue("mouthOpen")),
            mouthDeform: Double(mouthDeform)
        )
        let resolvedEyeSquint = CGFloat(resolvedExpressions.eyeSquint)
        let resolvedLeftEyeSquint = CGFloat(resolvedExpressions.leftEyeSquint)
        let resolvedRightEyeSquint = CGFloat(resolvedExpressions.rightEyeSquint)
        let resolvedMouthDeform = CGFloat(resolvedExpressions.mouthDeform)
        let hairSway = min(max(node.payload.cgFloatValue("hairSway"), -1), 1)
        let shoulderSway = min(max(node.payload.cgFloatValue("shoulderSway"), -1), 1)
        let deformationMode: BroadcastPngTuberDeformationMode
        switch node.payload.stringValue("rigDeformationMode", fallback: "slices-v1") {
        case "mesh-v1":
            deformationMode = .meshV1
        default:
            deformationMode = .slicesV1
        }
        let rig = pngTuberRig(for: node)
        return BroadcastPngTuberMotion(
            offsetX: min(max(node.payload.cgFloatValue("headX"), -1), 1) * 0.025,
            offsetY: (min(max(node.payload.cgFloatValue("headY"), -1), 1) + breathing - bodyBounce) * 0.025,
            rotation: bodyLean * 10 + headRoll * 10 + headYaw * 4,
            scaleX: min(max(1 - abs(headYaw) * 0.08 - depthTilt * 0.04, 0.84), 1.02),
            scaleY: min(max(1 - abs(headPitch) * 0.04 + breathing * 0.5 + resolvedMouthDeform * 0.014, 0.9), 1.05),
            depthTilt: depthTilt,
            meshWarp: meshWarp,
            eyeSquint: resolvedEyeSquint,
            leftEyeSquint: resolvedLeftEyeSquint,
            rightEyeSquint: resolvedRightEyeSquint,
            mouthDeform: resolvedMouthDeform,
            hairSway: hairSway,
            shoulderSway: shoulderSway,
            deformationMode: deformationMode,
            rig: rig
        )
    }

    private func pngTuberRig(for node: BroadcastRenderNode) -> BroadcastPngTuberRig {
        BroadcastPngTuberRig(
            faceCenterX: min(max(node.payload.cgFloatValue("rigFaceCenterX", fallback: 0.5), 0.05), 0.95),
            faceCenterY: min(max(node.payload.cgFloatValue("rigFaceCenterY", fallback: 0.42), 0.15), 0.85),
            faceRange: min(max(node.payload.cgFloatValue("rigFaceRange", fallback: 0.34), 0.08), 0.6),
            hairLineY: min(max(node.payload.cgFloatValue("rigHairLineY", fallback: 0.34), 0.05), 0.55),
            shoulderLineY: min(max(node.payload.cgFloatValue("rigShoulderLineY", fallback: 0.62), 0.45), 0.95),
            leftEyeX: min(max(node.payload.cgFloatValue("rigLeftEyeX", fallback: 0.42), 0.05), 0.95),
            rightEyeX: min(max(node.payload.cgFloatValue("rigRightEyeX", fallback: 0.58), 0.05), 0.95),
            eyeLineY: min(max(node.payload.cgFloatValue("rigEyeLineY", fallback: 0.35), 0.12), 0.65),
            mouthCenterX: min(max(node.payload.cgFloatValue("rigMouthCenterX", fallback: 0.5), 0.05), 0.95),
            mouthLineY: min(max(node.payload.cgFloatValue("rigMouthLineY", fallback: 0.5), 0.25), 0.85),
            sliceCount: min(max(Int(node.payload.cgFloatValue("rigSliceCount", fallback: 24).rounded()), 12), 40),
            meshColumns: min(max(Int(node.payload.cgFloatValue("rigMeshColumns", fallback: 8).rounded()), 4), 16),
            meshRows: min(max(Int(node.payload.cgFloatValue("rigMeshRows", fallback: 16).rounded()), 8), 32)
        )
    }

    private func drawPngTuber(_ node: BroadcastRenderNode, in context: CGContext, rect: CGRect) {
        let motion = pngTuberMotion(for: node)
        if let image = image(
            for: node.payload.stringValue("imageUri"),
            node: node,
            targetPixelSize: rect.size
        ) {
            UIGraphicsPushContext(context)
            drawRiggedIllustration(image.image, motion: motion, in: context, rect: rect)
            UIGraphicsPopContext()
            recordStillImageAssetComposited(for: node, rect: rect)
            return
        }

        guard let fallbackRenderGeometry = BroadcastAvatarIllustrationRenderGeometry.aspectFit(
            sourceWidth: 720,
            sourceHeight: 960,
            in: BroadcastAvatarIllustrationRenderRect(
                minX: Double(rect.minX),
                minY: Double(rect.minY),
                width: Double(rect.width),
                height: Double(rect.height)
            )
        ) else {
            return
        }
        let fallbackRect = CGRect(
            x: CGFloat(fallbackRenderGeometry.rect.minX),
            y: CGFloat(fallbackRenderGeometry.rect.minY),
            width: CGFloat(fallbackRenderGeometry.rect.width),
            height: CGFloat(fallbackRenderGeometry.rect.height)
        )

        context.saveGState()
        context.clip(to: fallbackRect)
        defer { context.restoreGState() }

        let expression = node.payload.stringValue("expression", fallback: "neutral")
        let mouthLevel = motion.mouthDeform
        let bodyColor: UIColor
        switch expression {
        case "happy":
            bodyColor = UIColor(red: 34 / 255, green: 197 / 255, blue: 94 / 255, alpha: 1)
        case "angry":
            bodyColor = UIColor(red: 251 / 255, green: 113 / 255, blue: 133 / 255, alpha: 1)
        case "surprised":
            bodyColor = UIColor(red: 56 / 255, green: 189 / 255, blue: 248 / 255, alpha: 1)
        default:
            bodyColor = UIColor(red: 139 / 255, green: 92 / 255, blue: 246 / 255, alpha: 1)
        }

        let bodyRect = mapBlueprintRect(CGRect(x: 190, y: 540, width: 340, height: 360), into: fallbackRect)
        context.setFillColor(UIColor(red: 45 / 255, green: 212 / 255, blue: 191 / 255, alpha: 0.92).cgColor)
        if let path = SafeRoundedRect.path(bodyRect, radius: bodyRect.width * 0.4, verticalRadius: bodyRect.height * 0.32) {
            context.addPath(path)
            context.fillPath()
        }

        let headRect = mapBlueprintRect(CGRect(x: 135, y: 135, width: 450, height: 475), into: fallbackRect)
        context.setFillColor(bodyColor.cgColor)
        context.addPath(CGPath(ellipseIn: headRect, transform: nil))
        context.fillPath()
        context.setStrokeColor(UIColor(white: 0.98, alpha: 0.86).cgColor)
        context.setLineWidth(max(fallbackRect.width, fallbackRect.height) * 0.012)
        context.addPath(CGPath(ellipseIn: headRect, transform: nil))
        context.strokePath()

        context.setFillColor(UIColor(white: 0.98, alpha: 1).cgColor)
        let leftEyeHeight = CGFloat(BroadcastAvatarIllustrationFallbackGeometry.eyeHeight(
            squint: Double(motion.leftEyeSquint)
        ))
        let rightEyeHeight = CGFloat(BroadcastAvatarIllustrationFallbackGeometry.eyeHeight(
            squint: Double(motion.rightEyeSquint)
        ))
        let rig = motion.rig
        let leftEyeCenterX = 720 * rig.leftEyeX
        let rightEyeCenterX = 720 * rig.rightEyeX
        let eyeCenterY = 960 * rig.eyeLineY
        context.addPath(CGPath(ellipseIn: mapBlueprintRect(CGRect(x: leftEyeCenterX - 25, y: eyeCenterY - leftEyeHeight / 2, width: 50, height: leftEyeHeight), into: fallbackRect), transform: nil))
        context.fillPath()
        context.addPath(CGPath(ellipseIn: mapBlueprintRect(CGRect(x: rightEyeCenterX - 25, y: eyeCenterY - rightEyeHeight / 2, width: 50, height: rightEyeHeight), into: fallbackRect), transform: nil))
        context.fillPath()

        context.setFillColor(UIColor(red: 24 / 255, green: 24 / 255, blue: 31 / 255, alpha: 1).cgColor)
        let mouthHeight = 18 + mouthLevel * 86
        let mouthCenterX = 720 * rig.mouthCenterX
        let mouthCenterY = 960 * rig.mouthLineY
        context.addPath(CGPath(ellipseIn: mapBlueprintRect(CGRect(x: mouthCenterX - 40, y: mouthCenterY - mouthHeight / 2, width: 80, height: mouthHeight), into: fallbackRect), transform: nil))
        context.fillPath()

        UIGraphicsPushContext(context)
        let paragraphStyle = NSMutableParagraphStyle()
        paragraphStyle.alignment = .center
        NSString(string: "PNGTuber").draw(
            in: mapBlueprintRect(CGRect(x: 0, y: 892, width: 720, height: 60), into: fallbackRect),
            withAttributes: [
                .font: UIFont.systemFont(ofSize: max(10, fallbackRect.height * 0.045), weight: .semibold),
                .foregroundColor: UIColor(white: 0.98, alpha: 0.82),
                .paragraphStyle: paragraphStyle
            ]
        )
        UIGraphicsPopContext()
    }

    private func drawRiggedIllustration(
        _ image: UIImage,
        motion: BroadcastPngTuberMotion,
        in context: CGContext,
        rect: CGRect
    ) {
        guard let renderGeometry = BroadcastAvatarIllustrationRenderGeometry.aspectFit(
            sourceWidth: Double(image.size.width),
            sourceHeight: Double(image.size.height),
            in: BroadcastAvatarIllustrationRenderRect(
                minX: Double(rect.minX),
                minY: Double(rect.minY),
                width: Double(rect.width),
                height: Double(rect.height)
            )
        ) else {
            return
        }
        let contentRect = CGRect(
            x: CGFloat(renderGeometry.rect.minX),
            y: CGFloat(renderGeometry.rect.minY),
            width: CGFloat(renderGeometry.rect.width),
            height: CGFloat(renderGeometry.rect.height)
        )
        let intensity = abs(motion.meshWarp) + motion.depthTilt + max(motion.leftEyeSquint, motion.rightEyeSquint) + motion.mouthDeform +
            abs(motion.hairSway) + abs(motion.shoulderSway)

        context.saveGState()
        context.clip(to: contentRect)
        defer { context.restoreGState() }

        guard intensity >= 0.01 else {
            image.draw(in: contentRect)
            return
        }

        if motion.deformationMode == .meshV1 {
            drawMeshRiggedIllustration(
                image,
                motion: motion,
                renderGeometry: renderGeometry,
                in: context,
                rect: contentRect
            )
            return
        }

        context.interpolationQuality = .high
        let rig = motion.rig
        let sliceCount = rig.sliceCount
        for index in 0..<sliceCount {
            guard let sliceGeometry = renderGeometry.slice(index: index, count: sliceCount) else {
                continue
            }
            let centerY = CGFloat(sliceGeometry.normalizedCenterY)
            let faceFalloff = min(max(1 - abs(centerY - rig.faceCenterY) / rig.faceRange, 0), 1)
            let hairFalloff = centerY < rig.hairLineY ? min(max(1 - centerY / rig.hairLineY, 0), 1) : 0
            let shoulderFalloff: CGFloat
            if centerY > rig.shoulderLineY {
                shoulderFalloff = min(max((centerY - rig.shoulderLineY) / max(1 - rig.shoulderLineY, 0.001), 0), 1)
            } else {
                shoulderFalloff = 0
            }
            let eyeFalloff = min(max(1 - abs(centerY - rig.eyeLineY) / 0.045, 0), 1)
            let mouthFalloff = min(max(1 - abs(centerY - rig.mouthLineY) / 0.06, 0), 1)
            let eyeCenterX = (rig.leftEyeX + rig.rightEyeX) * 0.5
            let faceAnchorShift = (rig.faceCenterX - 0.5) * motion.depthTilt * 0.012 * faceFalloff
            let eyeAnchorShift = (eyeCenterX - 0.5) * motion.eyeSquint * 0.014 * eyeFalloff
            let mouthAnchorShift = (rig.mouthCenterX - 0.5) * motion.mouthDeform * 0.018 * mouthFalloff
            let shiftX = contentRect.width * (
                motion.meshWarp * 0.026 * faceFalloff +
                    motion.hairSway * 0.024 * hairFalloff +
                    motion.shoulderSway * 0.018 * shoulderFalloff +
                    faceAnchorShift +
                    eyeAnchorShift +
                    mouthAnchorShift
                )
            let depthInset = contentRect.width * motion.depthTilt * 0.015 * faceFalloff
            let expressionInset = contentRect.width * (motion.eyeSquint * 0.012 * eyeFalloff - motion.mouthDeform * 0.01 * mouthFalloff)
            let band = CGRect(
                x: CGFloat(sliceGeometry.clipRect.minX),
                y: CGFloat(sliceGeometry.clipRect.minY),
                width: CGFloat(sliceGeometry.clipRect.width),
                height: CGFloat(sliceGeometry.clipRect.height)
            )
            let drawRect = contentRect.offsetBy(dx: shiftX, dy: 0).insetBy(dx: depthInset + expressionInset, dy: 0)

            context.saveGState()
            context.clip(to: band)
            image.draw(in: drawRect)
            context.restoreGState()
        }
    }

    private func drawMeshRiggedIllustration(
        _ image: UIImage,
        motion: BroadcastPngTuberMotion,
        renderGeometry: BroadcastAvatarIllustrationRenderGeometry,
        in context: CGContext,
        rect: CGRect
    ) {
        let rig = motion.rig
        let mesh = BroadcastAvatarIllustrationMeshGenerator.generate(
            rig: BroadcastAvatarIllustrationMeshRig(
                meshColumns: rig.meshColumns,
                meshRows: rig.meshRows,
                faceCenterX: Double(rig.faceCenterX),
                faceCenterY: Double(rig.faceCenterY),
                faceRange: Double(rig.faceRange),
                hairLineY: Double(rig.hairLineY),
                shoulderLineY: Double(rig.shoulderLineY),
                leftEyeX: Double(rig.leftEyeX),
                rightEyeX: Double(rig.rightEyeX),
                eyeLineY: Double(rig.eyeLineY),
                mouthCenterX: Double(rig.mouthCenterX),
                mouthLineY: Double(rig.mouthLineY)
            ),
            motion: BroadcastAvatarIllustrationMeshMotion(
                meshWarp: Double(motion.meshWarp),
                depthTilt: Double(motion.depthTilt),
                eyeSquint: Double(motion.eyeSquint),
                leftEyeSquint: Double(motion.leftEyeSquint),
                rightEyeSquint: Double(motion.rightEyeSquint),
                mouthDeform: Double(motion.mouthDeform),
                hairSway: Double(motion.hairSway),
                shoulderSway: Double(motion.shoulderSway)
            )
        )
        let expectedVertexCount = (mesh.meshColumns + 1) * (mesh.meshRows + 1) * 2
        guard mesh.safety.isFinite,
              mesh.safety.outerBoundaryFixed,
              mesh.safety.maxDisplacement <= BroadcastAvatarIllustrationMeshGenerator.maxDisplacement,
              mesh.safety.minTriangleAreaRatio >= BroadcastAvatarIllustrationMeshGenerator.minimumTriangleAreaRatio,
              mesh.vertices.count == expectedVertexCount else {
            image.draw(in: rect)
            return
        }

        context.interpolationQuality = .high
        context.setAllowsAntialiasing(true)
        context.setShouldAntialias(true)
        let overlap: CGFloat = 1

        func sourcePoint(column: Int, row: Int) -> CGPoint {
            let point = renderGeometry.meshSourcePoint(
                column: column,
                row: row,
                columns: mesh.meshColumns,
                rows: mesh.meshRows
            )
            return CGPoint(x: CGFloat(point.x), y: CGFloat(point.y))
        }

        func destinationPoint(column: Int, row: Int) -> CGPoint {
            let point = renderGeometry.meshDestinationPoint(
                column: column,
                row: row,
                columns: mesh.meshColumns,
                vertices: mesh.vertices
            )
            return CGPoint(x: CGFloat(point.x), y: CGFloat(point.y))
        }

        for row in 0..<mesh.meshRows {
            for column in 0..<mesh.meshColumns {
                let sourceTopLeft = sourcePoint(column: column, row: row)
                let sourceTopRight = sourcePoint(column: column + 1, row: row)
                let sourceBottomLeft = sourcePoint(column: column, row: row + 1)
                let sourceBottomRight = sourcePoint(column: column + 1, row: row + 1)
                let destinationTopLeft = destinationPoint(column: column, row: row)
                let destinationTopRight = destinationPoint(column: column + 1, row: row)
                let destinationBottomLeft = destinationPoint(column: column, row: row + 1)
                let destinationBottomRight = destinationPoint(column: column + 1, row: row + 1)

                drawIllustrationMeshTriangle(
                    image,
                    sourceRect: rect,
                    source: (sourceTopLeft, sourceTopRight, sourceBottomLeft),
                    destination: (destinationTopLeft, destinationTopRight, destinationBottomLeft),
                    overlap: overlap,
                    in: context
                )
                drawIllustrationMeshTriangle(
                    image,
                    sourceRect: rect,
                    source: (sourceTopRight, sourceBottomRight, sourceBottomLeft),
                    destination: (destinationTopRight, destinationBottomRight, destinationBottomLeft),
                    overlap: overlap,
                    in: context
                )
            }
        }
    }

    private func drawIllustrationMeshTriangle(
        _ image: UIImage,
        sourceRect: CGRect,
        source: (CGPoint, CGPoint, CGPoint),
        destination: (CGPoint, CGPoint, CGPoint),
        overlap: CGFloat,
        in context: CGContext
    ) {
        guard let transform = illustrationTriangleTransform(source: source, destination: destination) else {
            return
        }
        let expandedDestination = expandedIllustrationTriangle(destination, by: overlap)
        let clipPath = CGMutablePath()
        clipPath.move(to: expandedDestination.0)
        clipPath.addLine(to: expandedDestination.1)
        clipPath.addLine(to: expandedDestination.2)
        clipPath.closeSubpath()

        context.saveGState()
        context.addPath(clipPath)
        context.clip()
        context.concatenate(transform)
        image.draw(in: sourceRect)
        context.restoreGState()
    }

    private func illustrationTriangleTransform(
        source: (CGPoint, CGPoint, CGPoint),
        destination: (CGPoint, CGPoint, CGPoint)
    ) -> CGAffineTransform? {
        let sourceU = CGPoint(x: source.1.x - source.0.x, y: source.1.y - source.0.y)
        let sourceV = CGPoint(x: source.2.x - source.0.x, y: source.2.y - source.0.y)
        let destinationU = CGPoint(x: destination.1.x - destination.0.x, y: destination.1.y - destination.0.y)
        let destinationV = CGPoint(x: destination.2.x - destination.0.x, y: destination.2.y - destination.0.y)
        let determinant = sourceU.x * sourceV.y - sourceU.y * sourceV.x
        guard determinant.isFinite, abs(determinant) > 1e-12 else {
            return nil
        }

        let a = (destinationU.x * sourceV.y - destinationV.x * sourceU.y) / determinant
        let b = (destinationU.y * sourceV.y - destinationV.y * sourceU.y) / determinant
        let c = (destinationV.x * sourceU.x - destinationU.x * sourceV.x) / determinant
        let d = (destinationV.y * sourceU.x - destinationU.y * sourceV.x) / determinant
        let tx = destination.0.x - a * source.0.x - c * source.0.y
        let ty = destination.0.y - b * source.0.x - d * source.0.y
        let transform = CGAffineTransform(a: a, b: b, c: c, d: d, tx: tx, ty: ty)
        guard [a, b, c, d, tx, ty].allSatisfy(\.isFinite) else {
            return nil
        }
        return transform
    }

    private func expandedIllustrationTriangle(
        _ triangle: (CGPoint, CGPoint, CGPoint),
        by overlap: CGFloat
    ) -> (CGPoint, CGPoint, CGPoint) {
        let center = CGPoint(
            x: (triangle.0.x + triangle.1.x + triangle.2.x) / 3,
            y: (triangle.0.y + triangle.1.y + triangle.2.y) / 3
        )
        func expanded(_ point: CGPoint) -> CGPoint {
            let dx = point.x - center.x
            let dy = point.y - center.y
            let length = max(hypot(dx, dy), 1e-12)
            let scale = (length + overlap) / length
            return CGPoint(x: center.x + dx * scale, y: center.y + dy * scale)
        }
        return (expanded(triangle.0), expanded(triangle.1), expanded(triangle.2))
    }

    private func drawText(_ node: BroadcastRenderNode, in context: CGContext, rect: CGRect) {
        let text = node.payload.stringValue("text").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            return
        }

        let backgroundOpacity = min(max(node.payload.cgFloatValue("backgroundOpacity"), 0), 1)
        if backgroundOpacity > 0,
           let path = SafeRoundedRect.path(rect, radius: min(rect.width, rect.height) * 0.08) {
            context.setFillColor(Self.color(node.payload.stringValue("backgroundColor"), fallback: .black).withAlphaComponent(backgroundOpacity).cgColor)
            context.addPath(path)
            context.fillPath()
        }

        UIGraphicsPushContext(context)
        let mode = node.payload.stringValue("mode", fallback: "label")
        let contentSource = node.payload.stringValue("contentSource", fallback: "manual")
        let isSubtitleLike = mode == "subtitle" || mode == "caption" || contentSource == "runtime-caption"
        let maxLines = max(1, min(Int(node.payload.cgFloatValue("maxLines", fallback: isSubtitleLike ? 2 : 1)), 4))
        let lines = text
            .components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .prefix(maxLines)
        let displayText = String(lines.joined(separator: "\n").prefix(320))
        let fontSize = min(max(node.payload.cgFloatValue("fontSize", fallback: 36), 8), 220)
        let textRect = rect.insetBy(dx: max(6, fontSize * 0.18), dy: max(4, fontSize * 0.12))
        let paragraphStyle = NSMutableParagraphStyle()
        switch node.payload.stringValue("align", fallback: "center") {
        case "left":
            paragraphStyle.alignment = .left
        case "right":
            paragraphStyle.alignment = .right
        default:
            paragraphStyle.alignment = .center
        }
        paragraphStyle.lineBreakMode = isSubtitleLike ? .byWordWrapping : .byTruncatingTail
        let baseAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: fontSize, weight: isSubtitleLike ? .bold : .semibold),
            .foregroundColor: Self.color(node.payload.stringValue("color"), fallback: .white),
            .paragraphStyle: paragraphStyle,
            .shadow: Self.chatTextShadow()
        ]
        let outlineWidth = min(max(node.payload.cgFloatValue("outlineWidth"), 0), 12)
        if outlineWidth > 0 {
            var outlineAttributes = baseAttributes
            outlineAttributes[.strokeColor] = Self.color(node.payload.stringValue("outlineColor"), fallback: .black)
            outlineAttributes[.strokeWidth] = outlineWidth
            NSString(string: displayText).draw(in: textRect, withAttributes: outlineAttributes)
        }
        NSString(string: displayText).draw(
            in: textRect,
            withAttributes: baseAttributes
        )
        UIGraphicsPopContext()
    }

    private func drawChat(_ node: BroadcastRenderNode, in context: CGContext, rect: CGRect) {
        let rich = chatModels[node.id].flatMap { $0.isLegacyEquivalent ? nil : $0 }
        let text = rich == nil ? node.payload.stringValue("text").trimmingCharacters(in: .whitespacesAndNewlines) : ""
        guard rich != nil || !text.isEmpty else {
            return
        }

        let backgroundOpacity = min(max(node.payload.cgFloatValue("backgroundOpacity"), 0), 1)
        if backgroundOpacity > 0,
           let path = SafeRoundedRect.path(rect, radius: min(rect.width, rect.height) * 0.08) {
            context.setFillColor(Self.color(node.payload.stringValue("backgroundColor"), fallback: .black).withAlphaComponent(backgroundOpacity).cgColor)
            context.addPath(path)
            context.fillPath()
        }

        UIGraphicsPushContext(context)
        defer { UIGraphicsPopContext() }
        if let rich {
            drawRichChat(rich, node: node, in: context, rect: rect)
            return
        }
        let requested = node.payload.cgFloatValue("maxMessages", fallback: 4)
        let maxMessages = requested.isFinite ? Int(max(1, min(requested, 8))) : 4
        let lines = text
            .components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .prefix(maxMessages)
        let fontSize = min(max(node.payload.cgFloatValue("fontSize", fallback: 34), 10), 120)
        let lineHeight = fontSize * 1.22
        let paragraphStyle = NSMutableParagraphStyle()
        paragraphStyle.alignment = .left
        paragraphStyle.lineBreakMode = .byTruncatingTail
        let attributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: fontSize, weight: .bold),
            .foregroundColor: Self.color(node.payload.stringValue("color"), fallback: .white),
            .paragraphStyle: paragraphStyle,
            .shadow: Self.chatTextShadow()
        ]
        let startY = rect.maxY - CGFloat(lines.count) * lineHeight - max(8, fontSize * 0.2)
        for (index, line) in lines.enumerated() {
            NSString(string: String(line.prefix(180))).draw(
                in: CGRect(
                    x: rect.minX + max(8, fontSize * 0.25),
                    y: startY + CGFloat(index) * lineHeight,
                    width: max(1, rect.width - max(16, fontSize * 0.5)),
                    height: lineHeight
                ),
                withAttributes: attributes
            )
        }
    }

    private func drawRichChat(_ model: BroadcastChatOverlayModel, node: BroadcastRenderNode,
                              in context: CGContext, rect: CGRect) {
        let font = model.fontSize
        let rows = BroadcastChatOverlayLayout.rows(
            boxWidth: rect.width, boxHeight: rect.height, padding: max(8, font * 0.25),
            fontSize: font, stylePreset: model.stylePreset, requestedRows: model.messages.count
        )
        let preset = BroadcastChatPreset.presets[model.stylePreset] ?? .classic
        let now = Date().timeIntervalSince1970 * 1000
        let starts = chatArrivals[node.id] ?? [:]
        let textColor = Self.color(node.payload.stringValue("color"), fallback: .white)
        context.clip(to: rect)
        for (index, row) in rows.enumerated() where row.width > 0 {
            let message = model.messages[index]
            let key = BroadcastChatOverlayArrivalTracker.trackingKey(message)
            let start = starts[key] ?? message.arrivedAtMs
            let entry = BroadcastChatOverlayEntryAnimation.evaluate(
                animation: model.entryAnimation, elapsedMs: start > 0 ? now - start : -1,
                durationMs: model.entryDurationMs
            )
            guard entry.opacity > 0 else { continue }
            context.saveGState()
            defer { context.restoreGState() }
            context.setAlpha(node.transform.opacity * entry.opacity)
            context.translateBy(x: rect.minX + row.left + row.width / 2,
                                y: rect.minY + row.top + row.height * (0.5 + entry.translateY))
            context.scaleBy(x: entry.scale, y: entry.scale)
            context.translateBy(x: -row.width / 2, y: -row.height / 2)
            let bounds = CGRect(x: 0, y: 0, width: row.width, height: row.height)
            guard let path = SafeRoundedRect.path(bounds, radius: (font * preset.radius).rounded()) else { continue }
            if preset.opacity > 0 {
                context.setFillColor(Self.color(preset.background, fallback: .black).withAlphaComponent(preset.opacity).cgColor)
                context.addPath(path)
                context.fillPath()
            }
            let kindColor = BroadcastChatPreset.roles[message.kind]
            let role = kindColor ?? (message.pinned && model.highlightPinned ? "#2dd4bf" : nil)
            let accent = Self.color(role ?? model.accentColorHex, fallback: .white)
            if role != nil {
                context.setFillColor(accent.withAlphaComponent(0.22).cgColor)
                context.addPath(path)
                context.fillPath()
            }
            var x: CGFloat = 10
            if preset.bar || kindColor != nil {
                let width = max(4, (font * 0.14).rounded())
                context.setFillColor(accent.cgColor)
                context.fill(CGRect(x: 0, y: 0, width: width, height: row.height))
                x = width + (font * 0.3).rounded()
            }
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineBreakMode = .byTruncatingTail
            let chipFont = UIFont.boldSystemFont(ofSize: font * 0.62)
            let attributes: [NSAttributedString.Key: Any] = [
                .font: chipFont, .foregroundColor: UIColor.black, .paragraphStyle: paragraph
            ]
            let pad = CGFloat(font * 0.16)
            var end = bounds.maxX - 10
            func chip(_ label: String, trailing: Bool = false) {
                guard !label.isEmpty, end - x > 2 * pad else { return }
                let value = label as NSString
                let size = min(end - x, ceil(value.size(withAttributes: attributes).width) + 2 * pad)
                let left = trailing ? end - size : x
                let box = CGRect(x: left, y: bounds.midY - font / 2, width: size, height: font)
                guard let chipPath = SafeRoundedRect.path(box, radius: pad) else { return }
                context.setFillColor(accent.cgColor)
                context.addPath(chipPath)
                context.fillPath()
                value.draw(in: box.insetBy(dx: pad, dy: (box.height - chipFont.lineHeight) / 2),
                           withAttributes: attributes)
                if trailing { end = left - pad } else { x += size + pad }
            }
            chip(message.amountLabel, trailing: true)
            chip(message.platformLabel)
            chip(message.pinnedLabel)
            chip(message.badgeLabel)
            guard end > x else { continue }
            let body = model.showAuthor ? "\(message.author): \(message.body)" : message.body
            let bodyFont = UIFont.boldSystemFont(ofSize: font)
            (body as NSString).draw(
                in: CGRect(x: x, y: bounds.midY - bodyFont.lineHeight / 2, width: end - x, height: bodyFont.lineHeight),
                withAttributes: [.font: bodyFont, .foregroundColor: textColor,
                                 .paragraphStyle: paragraph, .shadow: Self.chatTextShadow()]
            )
        }
    }

    private func drawSolid(_ node: BroadcastRenderNode, in context: CGContext, rect: CGRect) {
        context.setFillColor(Self.color(node.payload.stringValue("color"), fallback: .clear).cgColor)
        context.fill(rect)
    }

    private func drawImage(_ node: BroadcastRenderNode, in context: CGContext, rect: CGRect) {
        guard let image = image(
            for: node.payload.stringValue("uri"),
            node: node,
            targetPixelSize: rect.size
        ) else {
            return
        }
        UIGraphicsPushContext(context)
        image.image.draw(in: rect)
        UIGraphicsPopContext()
        recordStillImageAssetComposited(for: node, rect: rect)
    }

    private func image(
        for rawURI: String,
        node: BroadcastRenderNode,
        targetPixelSize: CGSize
    ) -> BroadcastStillImageCacheResult? {
        let trimmedURI = rawURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedURI.isEmpty else {
            recordStillImageAssetResult(for: node, image: nil)
            return nil
        }
        let result = stillImageCache.loadFileImage(
            rawURI: trimmedURI,
            targetPixelSize: targetPixelSize
        )
        recordStillImageAssetResult(for: node, image: result?.image)
        return result
    }

    private func recordStillImageAssetResult(for node: BroadcastRenderNode, image: UIImage?) {
        guard Self.requiresStillImageAsset(node) else {
            return
        }
        let key = Self.assetEvidenceKey(for: node)
        stillImageAssetResults[key] = BroadcastStillImageAssetResult(
            loaded: image != nil,
            pixelCount: Self.pixelCount(for: image),
            compositedPixelCount: image == nil ? 0 : stillImageAssetResults[key]?.compositedPixelCount ?? 0,
            appGroupAsset: Self.isAppGroupStillImageAsset(node)
        )
    }

    private func recordStillImageAssetComposited(for node: BroadcastRenderNode, rect: CGRect) {
        guard Self.requiresStillImageAsset(node) else {
            return
        }
        let key = Self.assetEvidenceKey(for: node)
        guard let current = stillImageAssetResults[key], current.loaded, current.pixelCount > 0 else {
            return
        }
        let area = max(0, Int((rect.width * rect.height).rounded()))
        guard area > 0 else {
            return
        }
        stillImageAssetResults[key] = BroadcastStillImageAssetResult(
            loaded: current.loaded,
            pixelCount: current.pixelCount,
            compositedPixelCount: max(current.compositedPixelCount, area),
            appGroupAsset: current.appGroupAsset
        )
    }

    private static func requiresStillImageAsset(_ node: BroadcastRenderNode) -> Bool {
        node.kind == "pngtuber" || node.kind == "image"
    }

    private static func appliedKind(for node: BroadcastRenderNode) -> String {
        guard node.kind == "text" else {
            return node.kind
        }
        let mode = node.payload["mode"] as? String ?? ""
        let contentSource = node.payload["contentSource"] as? String ?? ""
        return mode == "subtitle" || mode == "caption" || contentSource == "runtime-caption" ? "caption" : "text"
    }

    private static func stillImageAssetURI(for node: BroadcastRenderNode) -> String {
        if node.kind == "pngtuber" {
            return node.payload.stringValue("imageUri")
        }
        if node.kind == "image" {
            return node.payload.stringValue("uri")
        }
        return ""
    }

    private static func isAppGroupStillImageAsset(_ node: BroadcastRenderNode) -> Bool {
        let rawURI = stillImageAssetURI(for: node).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !rawURI.isEmpty else {
            return false
        }
        let path: String
        if let url = URL(string: rawURI), url.isFileURL {
            path = url.path
        } else {
            path = rawURI
        }
        return path.contains("/Containers/Shared/AppGroup/") ||
            path.contains("/Group Containers/\(broadcastAppGroup)/") ||
            path.contains("/\(broadcastAppGroup)/")
    }

    private static func assetEvidenceKey(for node: BroadcastRenderNode) -> String {
        "\(node.kind):\(node.id)"
    }

    private static func pixelCount(for image: UIImage?) -> Int {
        guard let image else {
            return 0
        }
        if let cgImage = image.cgImage {
            return max(0, cgImage.width) * max(0, cgImage.height)
        }
        let width = max(0, Int((image.size.width * image.scale).rounded()))
        let height = max(0, Int((image.size.height * image.scale).rounded()))
        return width * height
    }

    private static func summarizeLive2DPosePayloads(_ nodes: [BroadcastRenderNode]) -> BroadcastLive2DPoseSummary {
        let live2dNodes = nodes.filter { $0.kind == "live2d" }
        guard !live2dNodes.isEmpty else {
            return .empty
        }

        var posePayloadCount = 0
        var activePoseCount = 0
        var runtimeStatuses = Set<String>()

        for node in live2dNodes {
            let directStatus = normalizeLive2DRuntimeStatus(node.payload["live2dRuntimeStatus"] as? String)
            let rawPose = (node.payload["live2dRuntimePoseJson"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            var poseStatus = ""
            if !rawPose.isEmpty, let data = rawPose.data(using: .utf8) {
                if let object = try? JSONSerialization.jsonObject(with: data),
                   let pose = object as? [String: Any] {
                    posePayloadCount += 1
                    poseStatus = normalizeLive2DRuntimeStatus(pose["status"] as? String)
                } else {
                    runtimeStatuses.insert("invalid")
                }
            }

            let status = !poseStatus.isEmpty ? poseStatus : (!directStatus.isEmpty ? directStatus : "missing")
            if status == "active" {
                activePoseCount += 1
            }
            runtimeStatuses.insert(status)
        }

        let missingPoseCount = max(0, live2dNodes.count - posePayloadCount)
        if missingPoseCount > 0 {
            runtimeStatuses.insert("missing")
        }

        return BroadcastLive2DPoseSummary.rendererUnavailable(
            sourceCount: live2dNodes.count,
            posePayloadCount: posePayloadCount,
            activePoseCount: activePoseCount,
            missingPoseCount: missingPoseCount,
            runtimeStatuses: runtimeStatuses.sorted()
        )
    }

    private static func summarizeVrmPosePayloads(_ nodes: [BroadcastRenderNode]) -> BroadcastVrmPoseSummary {
        let vrmNodes = nodes.filter { $0.kind == "vrm" }
        guard !vrmNodes.isEmpty else {
            return .empty
        }

        var posePayloadCount = 0
        var activePoseCount = 0
        var modelUriCount = 0
        var modelLoadedCount = 0
        var modelLoadFailureCount = 0
        var modelVersions = Set<String>()
        var humanoidBoneCount = 0
        var expressionCount = 0
        var meshPrimitiveCount = 0
        var skinnedMeshPrimitiveCount = 0
        var skinJointCount = 0
        var positionAccessorCount = 0
        var vertexCount = 0
        var indexCount = 0
        var boundsAccessorCount = 0
        var skinningAttributePrimitiveCount = 0
        var trianglePrimitiveCount = 0
        var unsupportedPrimitiveModeCount = 0
        var normalAccessorCount = 0
        var texcoordAccessorCount = 0
        var morphTargetCount = 0
        var materialCount = 0
        var textureCount = 0
        var imageCount = 0
        var unsupportedImageMimeCount = 0
        var transparentMaterialCount = 0
        var poseBoneCount = 0
        var poseBoneAppliedCount = 0
        var poseExpressionCount = 0
        var poseExpressionAppliedCount = 0
        var runtimeStatuses = Set<String>()

        for node in vrmNodes {
            let modelUri = (node.payload["modelUri"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            var modelMetadata: BroadcastVrmModelMetadata?
            if !modelUri.isEmpty {
                modelUriCount += 1
                if let metadata = loadVrmModelMetadata(modelUri) {
                    modelMetadata = metadata
                    modelLoadedCount += 1
                    modelVersions.insert(metadata.version)
                    humanoidBoneCount += metadata.humanoidBoneNames.count
                    expressionCount += metadata.expressionNames.count
                    meshPrimitiveCount += metadata.meshPrimitiveCount
                    skinnedMeshPrimitiveCount += metadata.skinnedMeshPrimitiveCount
                    skinJointCount += metadata.skinJointCount
                    positionAccessorCount += metadata.positionAccessorCount
                    vertexCount += metadata.vertexCount
                    indexCount += metadata.indexCount
                    boundsAccessorCount += metadata.boundsAccessorCount
                    skinningAttributePrimitiveCount += metadata.skinningAttributePrimitiveCount
                    trianglePrimitiveCount += metadata.trianglePrimitiveCount
                    unsupportedPrimitiveModeCount += metadata.unsupportedPrimitiveModeCount
                    normalAccessorCount += metadata.normalAccessorCount
                    texcoordAccessorCount += metadata.texcoordAccessorCount
                    morphTargetCount += metadata.morphTargetCount
                    materialCount += metadata.materialCount
                    textureCount += metadata.textureCount
                    imageCount += metadata.imageCount
                    unsupportedImageMimeCount += metadata.unsupportedImageMimeCount
                    transparentMaterialCount += metadata.transparentMaterialCount
                } else {
                    modelLoadFailureCount += 1
                }
            }

            let directStatus = normalizeVrmRuntimeStatus(node.payload["vrmRuntimeStatus"] as? String)
            let rawPose = (node.payload["vrmRuntimePoseJson"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            var poseStatus = ""
            if !rawPose.isEmpty, let data = rawPose.data(using: .utf8) {
                if let object = try? JSONSerialization.jsonObject(with: data),
                   let pose = object as? [String: Any] {
                    posePayloadCount += 1
                    poseStatus = normalizeVrmRuntimeStatus(pose["status"] as? String)
                    let poseBones = extractVrmPoseBoneNames(pose)
                    let poseExpressions = extractActiveVrmPoseExpressionNames(pose)
                    let appliedBones = modelMetadata.map { poseBones.intersection($0.humanoidBoneNames).count } ?? 0
                    let appliedExpressions = modelMetadata.map { poseExpressions.intersection($0.expressionNames).count } ?? 0
                    poseBoneCount += poseBones.count
                    poseBoneAppliedCount += appliedBones
                    poseExpressionCount += poseExpressions.count
                    poseExpressionAppliedCount += appliedExpressions
                } else {
                    runtimeStatuses.insert("invalid")
                }
            }

            let status = !poseStatus.isEmpty ? poseStatus : (!directStatus.isEmpty ? directStatus : "missing")
            if status == "active" {
                activePoseCount += 1
            }
            runtimeStatuses.insert(status)
        }

        let missingPoseCount = max(0, vrmNodes.count - posePayloadCount)
        if missingPoseCount > 0 {
            runtimeStatuses.insert("missing")
        }

        return BroadcastVrmPoseSummary(
            sourceCount: vrmNodes.count,
            posePayloadCount: posePayloadCount,
            activePoseCount: activePoseCount,
            missingPoseCount: missingPoseCount,
            modelUriCount: modelUriCount,
            modelVersions: modelVersions.sorted(),
            humanoidBoneCount: humanoidBoneCount,
            expressionCount: expressionCount,
            meshPrimitiveCount: meshPrimitiveCount,
            skinnedMeshPrimitiveCount: skinnedMeshPrimitiveCount,
            skinJointCount: skinJointCount,
            positionAccessorCount: positionAccessorCount,
            vertexCount: vertexCount,
            indexCount: indexCount,
            boundsAccessorCount: boundsAccessorCount,
            skinningAttributePrimitiveCount: skinningAttributePrimitiveCount,
            trianglePrimitiveCount: trianglePrimitiveCount,
            unsupportedPrimitiveModeCount: unsupportedPrimitiveModeCount,
            normalAccessorCount: normalAccessorCount,
            texcoordAccessorCount: texcoordAccessorCount,
            morphTargetCount: morphTargetCount,
            materialCount: materialCount,
            textureCount: textureCount,
            imageCount: imageCount,
            unsupportedImageMimeCount: unsupportedImageMimeCount,
            transparentMaterialCount: transparentMaterialCount,
            poseBoneCount: poseBoneCount,
            poseBoneAppliedCount: poseBoneAppliedCount,
            poseBoneUnsupportedCount: max(0, poseBoneCount - poseBoneAppliedCount),
            poseExpressionCount: poseExpressionCount,
            poseExpressionAppliedCount: poseExpressionAppliedCount,
            poseExpressionUnsupportedCount: max(0, poseExpressionCount - poseExpressionAppliedCount),
            runtimeStatuses: runtimeStatuses.sorted(),
            rendererStatus: "unavailable",
            rendererBackend: modelUriCount > 0 ? "native-vrm-glb-loader" : "none",
            modelLoadedCount: modelLoadedCount,
            renderedSourceCount: 0,
            renderMissingCount: vrmNodes.count,
            renderFailureCount: modelLoadFailureCount,
            renderAttemptCount: 0,
            renderSuccessCount: 0,
            renderFailureAttemptCount: 0,
            renderCoalescedRequestCount: 0,
            lastRenderDurationMs: 0,
            maxRenderDurationMs: 0,
            lastRenderFailureCode: "none"
        )
    }

    private static func loadVrmModelMetadata(_ rawURI: String) -> BroadcastVrmModelMetadata? {
        guard let url = localFileURL(rawURI) else {
            return nil
        }
        guard let fileHandle = try? FileHandle(forReadingFrom: url) else {
            return nil
        }
        defer {
            fileHandle.closeFile()
        }
        return readVrmGlbMetadata(fileHandle)
    }

    private static func localFileURL(_ rawURI: String) -> URL? {
        let trimmedURI = rawURI.trimmingCharacters(in: .whitespacesAndNewlines)
        if let url = URL(string: trimmedURI), url.isFileURL {
            return url
        }
        if trimmedURI.hasPrefix("/") {
            return URL(fileURLWithPath: trimmedURI)
        }
        return nil
    }

    private static func readVrmGlbMetadata(_ fileHandle: FileHandle) -> BroadcastVrmModelMetadata? {
        let header = fileHandle.readData(ofLength: 20)
        guard header.count == 20 else {
            return nil
        }
        guard header[0] == 0x67, header[1] == 0x6c, header[2] == 0x54, header[3] == 0x46 else {
            return nil
        }
        guard header.littleEndianInt(at: 4) == 2 else {
            return nil
        }
        let declaredLength = header.littleEndianInt(at: 8)
        let jsonLength = header.littleEndianInt(at: 12)
        guard declaredLength >= 20, jsonLength > 0, jsonLength <= maxVrmJsonChunkBytes, declaredLength >= 20 + jsonLength else {
            return nil
        }
        guard header[16] == 0x4a, header[17] == 0x53, header[18] == 0x4f, header[19] == 0x4e else {
            return nil
        }
        let jsonData = fileHandle.readData(ofLength: jsonLength)
        guard jsonData.count == jsonLength,
              let root = (try? JSONSerialization.jsonObject(with: jsonData)) as? [String: Any],
              let extensions = root["extensions"] as? [String: Any]
        else {
            return nil
        }
        let renderability = summarizeVrmGlbRenderability(root)
        if let vrm1 = extensions["VRMC_vrm"] as? [String: Any] {
            return BroadcastVrmModelMetadata(
                version: "1.0",
                humanoidBoneNames: extractVrm1HumanoidBoneNames(vrm1),
                expressionNames: extractVrm1ExpressionNames(vrm1),
                meshPrimitiveCount: renderability.meshPrimitiveCount,
                skinnedMeshPrimitiveCount: renderability.skinnedMeshPrimitiveCount,
                skinJointCount: renderability.skinJointCount,
                positionAccessorCount: renderability.positionAccessorCount,
                vertexCount: renderability.vertexCount,
                indexCount: renderability.indexCount,
                boundsAccessorCount: renderability.boundsAccessorCount,
                skinningAttributePrimitiveCount: renderability.skinningAttributePrimitiveCount,
                trianglePrimitiveCount: renderability.trianglePrimitiveCount,
                unsupportedPrimitiveModeCount: renderability.unsupportedPrimitiveModeCount,
                normalAccessorCount: renderability.normalAccessorCount,
                texcoordAccessorCount: renderability.texcoordAccessorCount,
                morphTargetCount: renderability.morphTargetCount,
                materialCount: renderability.materialCount,
                textureCount: renderability.textureCount,
                imageCount: renderability.imageCount,
                unsupportedImageMimeCount: renderability.unsupportedImageMimeCount,
                transparentMaterialCount: renderability.transparentMaterialCount
            )
        }
        if let vrm0 = extensions["VRM"] as? [String: Any] {
            return BroadcastVrmModelMetadata(
                version: "0.x",
                humanoidBoneNames: extractVrm0HumanoidBoneNames(vrm0),
                expressionNames: extractVrm0ExpressionNames(vrm0),
                meshPrimitiveCount: renderability.meshPrimitiveCount,
                skinnedMeshPrimitiveCount: renderability.skinnedMeshPrimitiveCount,
                skinJointCount: renderability.skinJointCount,
                positionAccessorCount: renderability.positionAccessorCount,
                vertexCount: renderability.vertexCount,
                indexCount: renderability.indexCount,
                boundsAccessorCount: renderability.boundsAccessorCount,
                skinningAttributePrimitiveCount: renderability.skinningAttributePrimitiveCount,
                trianglePrimitiveCount: renderability.trianglePrimitiveCount,
                unsupportedPrimitiveModeCount: renderability.unsupportedPrimitiveModeCount,
                normalAccessorCount: renderability.normalAccessorCount,
                texcoordAccessorCount: renderability.texcoordAccessorCount,
                morphTargetCount: renderability.morphTargetCount,
                materialCount: renderability.materialCount,
                textureCount: renderability.textureCount,
                imageCount: renderability.imageCount,
                unsupportedImageMimeCount: renderability.unsupportedImageMimeCount,
                transparentMaterialCount: renderability.transparentMaterialCount
            )
        }
        return nil
    }

    private static func summarizeVrmGlbRenderability(_ root: [String: Any]) -> BroadcastVrmRenderabilityMetadata {
        let meshes = root["meshes"] as? [[String: Any]] ?? []
        let accessors = root["accessors"] as? [[String: Any]] ?? []
        var meshPrimitiveCounts: [Int: Int] = [:]
        var meshPrimitiveCount = 0
        var positionAccessorCount = 0
        var vertexCount = 0
        var indexCount = 0
        var boundsAccessorCount = 0
        var skinningAttributePrimitiveCount = 0
        var trianglePrimitiveCount = 0
        var unsupportedPrimitiveModeCount = 0
        var normalAccessorCount = 0
        var texcoordAccessorCount = 0
        var morphTargetCount = 0

        for (meshIndex, mesh) in meshes.enumerated() {
            let primitives = mesh["primitives"] as? [[String: Any]] ?? []
            meshPrimitiveCounts[meshIndex] = primitives.count
            meshPrimitiveCount += primitives.count
            for primitive in primitives {
                let attributes = primitive["attributes"] as? [String: Any] ?? [:]
                let mode = (primitive["mode"] as? NSNumber)?.intValue ?? 4
                if mode == 4 {
                    trianglePrimitiveCount += 1
                } else {
                    unsupportedPrimitiveModeCount += 1
                }
                if let positionAccessorIndex = (attributes["POSITION"] as? NSNumber)?.intValue,
                   positionAccessorIndex >= 0,
                   positionAccessorIndex < accessors.count {
                    let positionAccessor = accessors[positionAccessorIndex]
                    positionAccessorCount += 1
                    vertexCount += (positionAccessor["count"] as? NSNumber)?.intValue ?? 0
                    let min = positionAccessor["min"] as? [Any]
                    let max = positionAccessor["max"] as? [Any]
                    if (min?.count ?? 0) >= 3 && (max?.count ?? 0) >= 3 {
                        boundsAccessorCount += 1
                    }
                }
                if let normalAccessorIndex = (attributes["NORMAL"] as? NSNumber)?.intValue,
                   normalAccessorIndex >= 0,
                   normalAccessorIndex < accessors.count {
                    normalAccessorCount += 1
                }
                if let texcoordAccessorIndex = (attributes["TEXCOORD_0"] as? NSNumber)?.intValue,
                   texcoordAccessorIndex >= 0,
                   texcoordAccessorIndex < accessors.count {
                    texcoordAccessorCount += 1
                }
                if let indexAccessorIndex = (primitive["indices"] as? NSNumber)?.intValue,
                   indexAccessorIndex >= 0,
                   indexAccessorIndex < accessors.count {
                    indexCount += (accessors[indexAccessorIndex]["count"] as? NSNumber)?.intValue ?? 0
                }
                if attributes["JOINTS_0"] != nil && attributes["WEIGHTS_0"] != nil {
                    skinningAttributePrimitiveCount += 1
                }
                morphTargetCount += (primitive["targets"] as? [Any])?.count ?? 0
            }
        }

        let nodes = root["nodes"] as? [[String: Any]] ?? []
        let skinnedMeshPrimitiveCount = nodes.reduce(0) { count, node in
            guard node["skin"] != nil, let meshIndex = (node["mesh"] as? NSNumber)?.intValue else {
                return count
            }
            return count + (meshPrimitiveCounts[meshIndex] ?? 0)
        }

        let skinJointCount = (root["skins"] as? [[String: Any]] ?? []).reduce(0) { count, skin in
            count + ((skin["joints"] as? [Any])?.count ?? 0)
        }
        let materials = root["materials"] as? [[String: Any]] ?? []
        let transparentMaterialCount = materials.filter { material in
            let alphaMode = ((material["alphaMode"] as? String) ?? "OPAQUE").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            return !alphaMode.isEmpty && alphaMode != "OPAQUE"
        }.count
        let images = root["images"] as? [[String: Any]] ?? []
        let unsupportedImageMimeCount = images.filter { image in
            let mimeType = ((image["mimeType"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let uri = ((image["uri"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let supportedMime = mimeType == "image/png" || mimeType == "image/jpeg"
            let supportedUri = uri.hasSuffix(".png") || uri.hasSuffix(".jpg") || uri.hasSuffix(".jpeg")
            return !supportedMime && !supportedUri
        }.count

        return BroadcastVrmRenderabilityMetadata(
            meshPrimitiveCount: meshPrimitiveCount,
            skinnedMeshPrimitiveCount: skinnedMeshPrimitiveCount,
            skinJointCount: skinJointCount,
            positionAccessorCount: positionAccessorCount,
            vertexCount: vertexCount,
            indexCount: indexCount,
            boundsAccessorCount: boundsAccessorCount,
            skinningAttributePrimitiveCount: skinningAttributePrimitiveCount,
            trianglePrimitiveCount: trianglePrimitiveCount,
            unsupportedPrimitiveModeCount: unsupportedPrimitiveModeCount,
            normalAccessorCount: normalAccessorCount,
            texcoordAccessorCount: texcoordAccessorCount,
            morphTargetCount: morphTargetCount,
            materialCount: materials.count,
            textureCount: max((root["textures"] as? [Any])?.count ?? 0, images.count),
            imageCount: images.count,
            unsupportedImageMimeCount: unsupportedImageMimeCount,
            transparentMaterialCount: transparentMaterialCount
        )
    }

    private static func extractVrm1HumanoidBoneNames(_ vrm: [String: Any]) -> Set<String> {
        guard let humanoid = vrm["humanoid"] as? [String: Any],
              let humanBones = humanoid["humanBones"] as? [String: Any] else {
            return []
        }
        return Set(humanBones.keys.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty })
    }

    private static func extractVrm0HumanoidBoneNames(_ vrm: [String: Any]) -> Set<String> {
        guard let humanoid = vrm["humanoid"] as? [String: Any],
              let humanBones = humanoid["humanBones"] as? [Any] else {
            return []
        }
        return Set(
            humanBones.compactMap { item in
                guard let bone = (item as? [String: Any])?["bone"] as? String else {
                    return nil
                }
                let clean = bone.trimmingCharacters(in: .whitespacesAndNewlines)
                return clean.isEmpty ? nil : clean
            }
        )
    }

    private static func extractVrm1ExpressionNames(_ vrm: [String: Any]) -> Set<String> {
        guard let expressions = vrm["expressions"] as? [String: Any] else {
            return []
        }
        var names = Set<String>()
        if let preset = expressions["preset"] as? [String: Any] {
            names.formUnion(preset.keys.map(normalizeVrmExpressionName))
        }
        if let custom = expressions["custom"] as? [String: Any] {
            names.formUnion(custom.keys.map(normalizeVrmExpressionName))
        }
        names.remove("")
        return names
    }

    private static func extractVrm0ExpressionNames(_ vrm: [String: Any]) -> Set<String> {
        guard let blendShapeMaster = vrm["blendShapeMaster"] as? [String: Any],
              let blendShapeGroups = blendShapeMaster["blendShapeGroups"] as? [Any] else {
            return []
        }
        return Set(
            blendShapeGroups.flatMap { item -> [String] in
                guard let group = item as? [String: Any] else {
                    return []
                }
                return ["presetName", "name"].compactMap { key in
                    guard let rawName = group[key] as? String else {
                        return nil
                    }
                    let name = normalizeVrmExpressionName(rawName)
                    return name.isEmpty || name == "unknown" ? nil : name
                }
            }
        )
    }

    private static func extractVrmPoseBoneNames(_ pose: [String: Any]) -> Set<String> {
        guard let rotations = pose["humanoidRotations"] as? [Any] else {
            return []
        }
        return Set(
            rotations.compactMap { item in
                guard let bone = (item as? [String: Any])?["bone"] as? String else {
                    return nil
                }
                let clean = bone.trimmingCharacters(in: .whitespacesAndNewlines)
                return clean.isEmpty ? nil : clean
            }
        )
    }

    private static func extractActiveVrmPoseExpressionNames(_ pose: [String: Any]) -> Set<String> {
        guard let expressions = pose["expressions"] as? [String: Any] else {
            return []
        }
        return Set(
            expressions.compactMap { rawName, rawWeight in
                let name = normalizeVrmExpressionName(rawName)
                let weight: Double
                if let number = rawWeight as? NSNumber {
                    weight = number.doubleValue
                } else if let double = rawWeight as? Double {
                    weight = double
                } else {
                    weight = 0
                }
                return !name.isEmpty && name != "neutral" && weight > 0.001 ? name : nil
            }
        )
    }

    private static func normalizeVrmExpressionName(_ rawName: String) -> String {
        let clean = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        switch clean.lowercased() {
        case "neutral":
            return "neutral"
        case "a", "aa":
            return "aa"
        case "i", "ih":
            return "ih"
        case "u", "ou":
            return "ou"
        case "e", "ee":
            return "ee"
        case "o", "oh":
            return "oh"
        case "joy", "happy":
            return "happy"
        case "angry":
            return "angry"
        case "fun", "surprise", "surprised":
            return "surprised"
        case "blink":
            return "blink"
        case "lookleft":
            return "lookLeft"
        case "lookright":
            return "lookRight"
        case "lookup":
            return "lookUp"
        case "lookdown":
            return "lookDown"
        case "unknown":
            return "unknown"
        default:
            return clean
        }
    }

    private static func normalizeVrmRuntimeStatus(_ value: String?) -> String {
        let trimmed = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else {
            return ""
        }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-_")
        let scalars = trimmed.unicodeScalars.filter { allowed.contains($0) }
        return String(String(String.UnicodeScalarView(scalars)).prefix(40))
    }

    private static func normalizeLive2DRuntimeStatus(_ value: String?) -> String {
        let trimmed = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else {
            return ""
        }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-_")
        let scalars = trimmed.unicodeScalars.filter { allowed.contains($0) }
        return String(String(String.UnicodeScalarView(scalars)).prefix(40))
    }

    private func mapBlueprintRect(_ blueprintRect: CGRect, into targetRect: CGRect) -> CGRect {
        CGRect(
            x: targetRect.minX + (blueprintRect.minX / 720) * targetRect.width,
            y: targetRect.minY + (blueprintRect.minY / 960) * targetRect.height,
            width: (blueprintRect.width / 720) * targetRect.width,
            height: (blueprintRect.height / 960) * targetRect.height
        )
    }

    private static func parseRenderGraph(_ renderGraphJSON: String) -> [BroadcastRenderNode]? {
        guard let data = renderGraphJSON.data(using: .utf8) else {
            return nil
        }
        do {
            guard let root = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
                return nil
            }
            return root.enumerated().map { index, rawNode in
                BroadcastRenderNode(
                    id: BroadcastLayeredRigSceneSelection.renderNodeID(rawNode["id"], index: index),
                    rawID: rawNode["id"] as? String,
                    kind: (rawNode["kind"] as? String) ?? "unknown",
                    order: BroadcastLayeredRigSceneSelection.renderNodeOrder(rawNode["order"], fallback: index),
                    transform: BroadcastRenderTransform(dictionary: rawNode["transform"] as? [String: Any]),
                    payload: rawNode["payload"] as? [String: Any] ?? [:]
                )
            }
        } catch {
            return nil
        }
    }

    private static func makeSampleBuffer(
        pixelBuffer: CVPixelBuffer,
        sourceSampleBuffer: CMSampleBuffer
    ) -> CMSampleBuffer? {
        var formatDescription: CMVideoFormatDescription?
        let formatStatus = CMVideoFormatDescriptionCreateForImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pixelBuffer,
            formatDescriptionOut: &formatDescription
        )
        guard formatStatus == noErr, let formatDescription else {
            return nil
        }

        var timing = CMSampleTimingInfo(
            duration: CMSampleBufferGetDuration(sourceSampleBuffer),
            presentationTimeStamp: CMSampleBufferGetPresentationTimeStamp(sourceSampleBuffer),
            decodeTimeStamp: CMSampleBufferGetDecodeTimeStamp(sourceSampleBuffer)
        )
        var outputSampleBuffer: CMSampleBuffer?
        let sampleStatus = CMSampleBufferCreateReadyWithImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pixelBuffer,
            formatDescription: formatDescription,
            sampleTiming: &timing,
            sampleBufferOut: &outputSampleBuffer
        )
        guard sampleStatus == noErr else {
            return nil
        }
        return outputSampleBuffer
    }

    private static func color(_ rawValue: String, fallback: UIColor) -> UIColor {
        var hex = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if hex.hasPrefix("#") {
            hex.removeFirst()
        }
        guard hex.count == 6 || hex.count == 8, let intValue = UInt64(hex, radix: 16) else {
            return fallback
        }

        if hex.count == 8 {
            let red = CGFloat((intValue >> 24) & 0xff) / 255
            let green = CGFloat((intValue >> 16) & 0xff) / 255
            let blue = CGFloat((intValue >> 8) & 0xff) / 255
            let alpha = CGFloat(intValue & 0xff) / 255
            return UIColor(red: red, green: green, blue: blue, alpha: alpha)
        }

        let red = CGFloat((intValue >> 16) & 0xff) / 255
        let green = CGFloat((intValue >> 8) & 0xff) / 255
        let blue = CGFloat(intValue & 0xff) / 255
        return UIColor(red: red, green: green, blue: blue, alpha: 1)
    }

    private static func chatTextShadow() -> NSShadow {
        let shadow = NSShadow()
        shadow.shadowColor = UIColor(white: 0, alpha: 0.82)
        shadow.shadowOffset = CGSize(width: 0, height: 2)
        shadow.shadowBlurRadius = 6
        return shadow
    }
}

private let maxVrmJsonChunkBytes = 2 * 1024 * 1024

private struct BroadcastVrmModelMetadata {
    let version: String
    let humanoidBoneNames: Set<String>
    let expressionNames: Set<String>
    let meshPrimitiveCount: Int
    let skinnedMeshPrimitiveCount: Int
    let skinJointCount: Int
    let positionAccessorCount: Int
    let vertexCount: Int
    let indexCount: Int
    let boundsAccessorCount: Int
    let skinningAttributePrimitiveCount: Int
    let trianglePrimitiveCount: Int
    let unsupportedPrimitiveModeCount: Int
    let normalAccessorCount: Int
    let texcoordAccessorCount: Int
    let morphTargetCount: Int
    let materialCount: Int
    let textureCount: Int
    let imageCount: Int
    let unsupportedImageMimeCount: Int
    let transparentMaterialCount: Int
}

private struct BroadcastVrmRenderabilityMetadata {
    let meshPrimitiveCount: Int
    let skinnedMeshPrimitiveCount: Int
    let skinJointCount: Int
    let positionAccessorCount: Int
    let vertexCount: Int
    let indexCount: Int
    let boundsAccessorCount: Int
    let skinningAttributePrimitiveCount: Int
    let trianglePrimitiveCount: Int
    let unsupportedPrimitiveModeCount: Int
    let normalAccessorCount: Int
    let texcoordAccessorCount: Int
    let morphTargetCount: Int
    let materialCount: Int
    let textureCount: Int
    let imageCount: Int
    let unsupportedImageMimeCount: Int
    let transparentMaterialCount: Int
}

private extension Data {
    func littleEndianInt(at offset: Int) -> Int {
        guard offset + 3 < count else {
            return -1
        }
        return Int(self[offset]) |
            (Int(self[offset + 1]) << 8) |
            (Int(self[offset + 2]) << 16) |
            (Int(self[offset + 3]) << 24)
    }
}

final class BroadcastUploadPipeline {
    private static let initialPublishTimeoutSeconds: TimeInterval = 45
    private let logger = Logger(subsystem: "MobileLiveCaster", category: "BroadcastUpload")
    private(set) var state: BroadcastUploadState = .idle
    private(set) var configuration: BroadcastUploadConfiguration?
    private(set) var stats = BroadcastUploadStats()
    private var videoEncoder: BroadcastVideoEncoder?
    private var audioEncoder: BroadcastAudioEncoder?
    private var publisher: BroadcastRTMPPublisher?
    private var latestNetworkPathStatus = BroadcastNetworkPathStatus.unknown.rawValue
    private var sceneCompositor: BroadcastSceneCompositor?
    private var outgoingSceneCompositor: BroadcastSceneCompositor?
    private var vrmRenderer: BroadcastVrmRenderer?
    private var live2dRenderer: BroadcastLive2DRenderer?
    private var layeredRigCoordinator: BroadcastLayeredRigFrameCoordinator?
    private var layeredRigSlotActive = false
    #if DEBUG
    private var live2dEvidenceLogger: BroadcastLive2DEvidenceLogger?
    #endif
    private var sceneTransitionBlender: BroadcastSceneTransitionFrameBlender?
    private var scenePixelBufferPool: BroadcastPixelBufferPool?
    private let sceneTransitionLock = NSLock()
    private var sceneTransitionState = BroadcastSceneTransitionStateMachine()
    private var activeRenderGraphJSON: String?
    private var activeRenderGraphUpdatedAt: Double = 0
    private var activeTransitionJSON: String?
    private var liveRenderGraphReloadCount = 0
    private var liveRenderGraphRejectedUpdateCount = 0
    private var lastRejectedRenderGraphUpdateKey: String?
    private var rejectedRenderGraphUpdatedAt: Double = 0
    private var liveRenderGraphUpdateFailure = ""
    private var qualityUpdateEvidence: BroadcastQualityUpdateEvidence?
    private var transitionBlendFailureCount = 0
    private var lastTransitionTelemetryProgressBucket = -1
    private let mediaContinuityLock = NSLock()
    private let mediaContinuityQueue: DispatchQueue
    private var mediaContinuityTimer: DispatchSourceTimer?
    private var mediaContinuityHeartbeatGate = BroadcastMediaContinuityHeartbeatGate()
    private var mediaContinuityTracker = BroadcastMediaContinuityTracker()
    private var mediaStallRecoveryPolicy = BroadcastMediaStallRecoveryPolicy()
    private let adaptiveBitrateLock = NSLock()
    private let videoBitrateUpdateLock = NSLock()
    private var adaptiveBitrateController = NativeAdaptiveBitrateController()
    private var encoderFailurePolicy = BroadcastEncoderFailurePolicy()
    private let controlActionHandler: (LiveCasterBroadcastControlCommand) -> Void
    private let fatalErrorHandler: (String) -> Void
    private let publisherShutdownHandler: (String?, String?) -> Void
    private var publisherStopContextRegistry = BroadcastPublisherStopContextRegistry()

    init(
        mediaContinuityQueue: DispatchQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.media-continuity"),
        controlActionHandler: @escaping (LiveCasterBroadcastControlCommand) -> Void = { _ in },
        fatalErrorHandler: @escaping (String) -> Void = { _ in },
        publisherShutdownHandler: @escaping (String?, String?) -> Void = { _, _ in }
    ) {
        self.mediaContinuityQueue = mediaContinuityQueue
        self.controlActionHandler = controlActionHandler
        self.fatalErrorHandler = fatalErrorHandler
        self.publisherShutdownHandler = publisherShutdownHandler
    }

    var isRunning: Bool {
        state.acceptsSamples
    }

    func updateNetworkPath(_ snapshot: BroadcastNetworkPathSnapshot) {
        latestNetworkPathStatus = snapshot.status
        publisher?.updateNetworkStatus(snapshot.status)
    }

    var isPublisherShutdownConfirmed: Bool {
        publisher == nil
    }

    var snapshot: BroadcastUploadSnapshot {
        BroadcastUploadSnapshot(
            state: state,
            destinationName: configuration?.destinationName,
            transportScheme: configuration?.transportScheme,
            usesSecureTransport: configuration?.usesSecureTransport ?? false,
            videoSize: configuration.map { CGSize(width: $0.width, height: $0.height) },
            fps: configuration?.fps,
            videoBitrateKbps: configuration?.videoBitrateKbps,
            audioBitrateKbps: configuration?.audioBitrateKbps,
            stats: stats,
            videoEncoderStats: videoEncoder?.stats,
            audioEncoderStats: audioEncoder?.stats,
            publisherStats: publisher?.stats
        )
    }

    func start(setupInfo: [String: NSObject]) -> Result<Void, Error> {
        state = .starting
        encoderFailurePolicy.reset()
        stats.recordEncoderFailurePolicy(encoderFailurePolicy.snapshot)
        let attemptedHandoffID = setupInfo["handoffId"] as? String
        let attemptedQualityUpdateRequestID = (setupInfo["qualityUpdateRequestId"] as? String)
            .flatMap { UUID(uuidString: $0) }?
            .uuidString
            .lowercased()
        qualityUpdateEvidence = nil

        do {
            let nextConfiguration = try BroadcastUploadConfiguration(setupInfo: setupInfo)
            let nextPublisher = try BroadcastRTMPPublisher(configuration: nextConfiguration)
            nextPublisher.updateNetworkStatus(latestNetworkPathStatus)
            let nextVideoEncoder = try BroadcastVideoEncoder(
                configuration: nextConfiguration,
                onEncodedFrame: { [weak self] encodedFrame in
                    nextPublisher.publishVideoFrame(encodedFrame)
                    self?.mediaContinuityQueue.async { [weak self] in
                        self?.recordEncoderOutputSuccess(.video)
                    }
                },
                onOutputFailure: { [weak self] error in
                    self?.mediaContinuityQueue.async { [weak self] in
                        _ = self?.handleVideoEncoderFailure(error)
                    }
                }
            )
            let nextAudioEncoder = BroadcastAudioEncoder(configuration: nextConfiguration) { [weak self] encodedFrame in
                nextPublisher.publishAudioFrame(encodedFrame)
                self?.recordEncoderOutputSuccess(.audio)
            }
            let nextScenePixelBufferPool = BroadcastPixelBufferPool(
                width: nextConfiguration.width,
                height: nextConfiguration.height
            )
            let nextVrmRenderer = BroadcastVrmRenderer()
            // Resolve the host's asset directory once when creating the renderer.
            let live2DAssetsRoot = FileManager.default
                .containerURL(forSecurityApplicationGroupIdentifier: broadcastAppGroup)?
                .appendingPathComponent("scene-assets", isDirectory: true)
            let nextLive2DRenderer = BroadcastLive2DRenderer(resolver: live2DAssetsRoot.map {
                BroadcastLive2DCubismBackendResolver.live(assetsRoot: $0)
            })
            let nextLayeredRigCoordinator = Self.makeLayeredRigCoordinator(
                handoffID: nextConfiguration.handoffID ?? "",
                sceneAssetsRoot: live2DAssetsRoot
            )
            let nextSceneCompositor = BroadcastSceneCompositor(
                configuration: nextConfiguration,
                pixelBufferPool: nextScenePixelBufferPool,
                vrmRenderer: nextVrmRenderer,
                live2dRenderer: nextLive2DRenderer,
                layeredRigCoordinator: nextLayeredRigCoordinator
            )
            let nextSceneTransitionBlender = BroadcastSceneTransitionFrameBlender(
                width: nextConfiguration.width,
                height: nextConfiguration.height,
                pixelBufferPool: nextScenePixelBufferPool
            )
            configuration = nextConfiguration
            publisher = nextPublisher
            videoEncoder = nextVideoEncoder
            audioEncoder = nextAudioEncoder
            sceneCompositor = nextSceneCompositor
            outgoingSceneCompositor = nil
            vrmRenderer = nextVrmRenderer
            live2dRenderer = nextLive2DRenderer
            BroadcastDeviceResourceMonitor.shared.setLive2DMemoryPressureHandler { [weak nextLive2DRenderer] level in
                nextLive2DRenderer?.handleMemoryPressure(level)
            }
            layeredRigCoordinator = nextLayeredRigCoordinator
            layeredRigSlotActive = false
            if let nextLayeredRigCoordinator {
                BroadcastDeviceResourceMonitor.shared.setLayeredRigMemoryPressureHandler { [weak nextLayeredRigCoordinator] level in
                    nextLayeredRigCoordinator?.handleMemoryPressure(level)
                }
            }
            activateLayeredRig(for: nextSceneCompositor)
            #if DEBUG
            live2dEvidenceLogger = BroadcastLive2DEvidenceLogger()
            #endif
            sceneTransitionBlender = nextSceneTransitionBlender
            scenePixelBufferPool = nextScenePixelBufferPool
            sceneTransitionLock.performLocked {
                sceneTransitionState.reset()
                transitionBlendFailureCount = 0
                lastTransitionTelemetryProgressBucket = -1
            }
            adaptiveBitrateLock.performLocked {
                adaptiveBitrateController.reset(
                    baselineKbps: nextConfiguration.videoBitrateKbps,
                    nowElapsedMs: ProcessInfo.processInfo.systemUptime * 1_000
                )
            }
            activeRenderGraphJSON = Self.normalizedRenderGraphJSON(nextConfiguration.renderGraphJSON)
            activeRenderGraphUpdatedAt = nextConfiguration.renderGraphUpdatedAt
            activeTransitionJSON = Self.normalizedTransitionJSON(nextConfiguration.transitionJSON)
            liveRenderGraphReloadCount = 0
            liveRenderGraphRejectedUpdateCount = 0
            lastRejectedRenderGraphUpdateKey = nil
            rejectedRenderGraphUpdatedAt = 0
            liveRenderGraphUpdateFailure = ""
            if let requestID = nextConfiguration.qualityUpdateRequestID {
                qualityUpdateEvidence = .applied(
                    requestID: requestID,
                    targetKbps: nextConfiguration.videoBitrateKbps
                )
            }
            stats.start()
            stats.recordEncoderFailurePolicy(encoderFailurePolicy.snapshot)
            state = .running
            nextPublisher.start()
            startMediaContinuityHeartbeat(publisher: nextPublisher, videoEncoder: nextVideoEncoder)
            logger.info(
                "Broadcast upload started destination=\(nextConfiguration.destinationName, privacy: .public) scheme=\(nextConfiguration.transportScheme, privacy: .public) size=\(nextConfiguration.width)x\(nextConfiguration.height) fps=\(nextConfiguration.fps) composition=\(nextSceneCompositor.summary.message, privacy: .public)"
            )
            saveRuntimeState()
            return .success(())
        } catch {
            stopMediaContinuityHeartbeat()
            let message = sanitizeError(error.localizedDescription)
            publisher?.stop()
            publisher = nil
            audioEncoder?.finish()
            audioEncoder = nil
            videoEncoder?.finish()
            videoEncoder = nil
            sceneCompositor = nil
            outgoingSceneCompositor = nil
            vrmRenderer?.releaseResources()
            vrmRenderer = nil
            BroadcastDeviceResourceMonitor.shared.setLive2DMemoryPressureHandler(nil)
            live2dRenderer?.releaseResources()
            live2dRenderer = nil
            BroadcastDeviceResourceMonitor.shared.setLayeredRigMemoryPressureHandler(nil)
            layeredRigCoordinator?.releaseResources()
            layeredRigCoordinator = nil
            layeredRigSlotActive = false
            #if DEBUG
            live2dEvidenceLogger?.flush()
            live2dEvidenceLogger = nil
            #endif
            sceneTransitionBlender = nil
            scenePixelBufferPool = nil
            sceneTransitionLock.performLocked {
                sceneTransitionState.reset()
                transitionBlendFailureCount = 0
                lastTransitionTelemetryProgressBucket = -1
            }
            activeRenderGraphJSON = nil
            activeRenderGraphUpdatedAt = 0
            activeTransitionJSON = nil
            liveRenderGraphReloadCount = 0
            liveRenderGraphRejectedUpdateCount = 0
            lastRejectedRenderGraphUpdateKey = nil
            rejectedRenderGraphUpdatedAt = 0
            liveRenderGraphUpdateFailure = ""
            configuration = nil
            state = .failed(message)
            if let requestID = attemptedQualityUpdateRequestID {
                qualityUpdateEvidence = .failed(
                    requestID: requestID,
                    appliedTargetKbps: 0,
                    failure: message
                )
            }
            logger.error("Broadcast upload failed to start: \(message, privacy: .public)")
            saveRuntimeState(handoffID: attemptedHandoffID)
            return .failure(error)
        }
    }

    func pause() {
        guard state == .running else {
            return
        }

        videoEncoder?.resetForDiscontinuity()
        audioEncoder?.resetForDiscontinuity()
        encoderFailurePolicy.resetTransientFailures()
        stats.recordEncoderFailurePolicy(encoderFailurePolicy.snapshot)
        state = .paused
        setMediaContinuityEnabled(false)
        logger.info("Broadcast upload paused")
        saveRuntimeState()
    }

    func resume() {
        guard state == .paused else {
            return
        }

        state = .running
        setMediaContinuityEnabled(true)
        logger.info("Broadcast upload resumed")
        saveRuntimeState()
    }

    @discardableResult
    func stop(stopRequestID: String? = nil) -> Bool {
        stop(stopRequestID: stopRequestID, terminalFailureMessage: nil)
    }

    @discardableResult
    private func stop(stopRequestID: String?, terminalFailureMessage: String?) -> Bool {
        if state == .stopped {
            if stopRequestID != nil {
                saveRuntimeState(stopRequestID: stopRequestID)
            }
            return true
        }
        if state.failureMessage != nil, publisher == nil, videoEncoder == nil, audioEncoder == nil {
            if stopRequestID != nil {
                saveRuntimeState(stopRequestID: stopRequestID)
            }
            return true
        }
        guard state != .idle else {
            return true
        }

        let stoppingPublisher = publisher
        let stoppingHandoffID = configuration?.handoffID
        let stopRegistration = stoppingPublisher.map {
            publisherStopContextRegistry.register(
                publisher: $0,
                handoffID: stoppingHandoffID,
                stopRequestID: stopRequestID
            )
        }
        if let stopRegistration, !stopRegistration.shouldStartPhysicalShutdown {
            saveRuntimeState(
                handoffID: stopRegistration.context.handoffID,
                stopRequestID: stopRegistration.context.stopRequestID,
                publisherShutdownConfirmed: false
            )
            return false
        }

        let retainedFailureMessage = terminalFailureMessage ?? state.failureMessage
        let finalSceneCompositionSummary = sceneCompositionSummary()
        stopMediaContinuityHeartbeat()
        videoEncoder?.finish()
        let finalVideoEncoderStats = videoEncoder?.stats
        audioEncoder?.finish()
        let finalAudioEncoderStats = audioEncoder?.stats
        stoppingPublisher?.beginStop()
        let finalPublisherStats = stoppingPublisher?.statsAfterDrainingPendingMedia()
        let finalContinuitySnapshot = mediaContinuityLock.performLocked {
            mediaContinuityTracker.record(
                videoMessages: finalPublisherStats?.currentPublishVideoMessagesSent,
                audioMessages: finalPublisherStats?.currentPublishAudioMessagesSent,
                active: state == .running && finalPublisherStats?.state == .published
            )
        }
        stats.stop()
        videoEncoder = nil
        audioEncoder = nil
        sceneCompositor = nil
        outgoingSceneCompositor = nil
        vrmRenderer?.releaseResources()
        vrmRenderer = nil
        BroadcastDeviceResourceMonitor.shared.setLive2DMemoryPressureHandler(nil)
        live2dRenderer?.releaseResources()
        live2dRenderer = nil
        BroadcastDeviceResourceMonitor.shared.setLayeredRigMemoryPressureHandler(nil)
        layeredRigCoordinator?.releaseResources()
        layeredRigCoordinator = nil
        layeredRigSlotActive = false
        #if DEBUG
        live2dEvidenceLogger?.flush()
        live2dEvidenceLogger = nil
        #endif
        sceneTransitionBlender = nil
        scenePixelBufferPool = nil
        sceneTransitionLock.performLocked {
            sceneTransitionState.reset()
            transitionBlendFailureCount = 0
            lastTransitionTelemetryProgressBucket = -1
        }
        activeRenderGraphJSON = nil
        activeRenderGraphUpdatedAt = 0
        activeTransitionJSON = nil
        liveRenderGraphReloadCount = 0
        liveRenderGraphRejectedUpdateCount = 0
        lastRejectedRenderGraphUpdateKey = nil
        rejectedRenderGraphUpdatedAt = 0
        liveRenderGraphUpdateFailure = ""
        let publisherStopped = stoppingPublisher?.stopAndWait {
            guard let stoppingPublisher else {
                return
            }
            self.mediaContinuityQueue.async {
                self.reconcileDelayedPublisherShutdown(
                    stoppingPublisher,
                    handoffID: stoppingHandoffID,
                    retainedFailureMessage: retainedFailureMessage,
                    sceneCompositionSummary: finalSceneCompositionSummary,
                    videoEncoderStats: finalVideoEncoderStats,
                    audioEncoderStats: finalAudioEncoderStats,
                    continuitySnapshot: finalContinuitySnapshot
                )
            }
        } ?? true
        let completedStopContext = publisherStopped
            ? stoppingPublisher.flatMap {
                publisherStopContextRegistry.complete(
                    publisher: $0,
                    handoffID: stoppingHandoffID
                )
            }
            : nil
        let effectiveStopRequestID = completedStopContext?.stopRequestID ??
            stopRegistration?.context.stopRequestID ??
            stopRequestID
        let terminalPublisherStats = publisherStopped ? (publisher?.stats ?? finalPublisherStats) : finalPublisherStats
        if publisherStopped {
            publisher = nil
            if let retainedFailureMessage {
                state = .failed(retainedFailureMessage)
                logger.error("Broadcast upload failed closed: \(retainedFailureMessage, privacy: .public)")
            } else {
                state = .stopped
                logger.info("Broadcast upload stopped frames=\(self.stats.videoFrames) dropped=\(self.stats.droppedSamples)")
            }
        } else {
            let shutdownMessage = "RTMP publisher shutdown timed out"
            let failureMessage = retainedFailureMessage.map { retained in
                retained.contains(shutdownMessage) ? retained : "\(retained); \(shutdownMessage)"
            } ?? shutdownMessage
            state = .failed(failureMessage)
            logger.error("Broadcast upload could not confirm RTMP publisher shutdown")
        }
        saveRuntimeState(
            sceneCompositionSummary: finalSceneCompositionSummary,
            videoEncoderStats: finalVideoEncoderStats,
            audioEncoderStats: finalAudioEncoderStats,
            publisherStats: terminalPublisherStats,
            continuitySnapshot: finalContinuitySnapshot,
            stopRequestID: effectiveStopRequestID,
            publisherShutdownConfirmed: publisherStopped
        )
        return publisherStopped
    }

    private func reconcileDelayedPublisherShutdown(
        _ stoppedPublisher: BroadcastRTMPPublisher,
        handoffID: String?,
        retainedFailureMessage: String?,
        sceneCompositionSummary: BroadcastSceneCompositionSummary?,
        videoEncoderStats: BroadcastVideoEncoderStats?,
        audioEncoderStats: BroadcastAudioEncoderStats?,
        continuitySnapshot: BroadcastMediaContinuitySnapshot
    ) {
        guard let stopContext = publisherStopContextRegistry.complete(
            publisher: stoppedPublisher,
            handoffID: handoffID
        ) else {
            return
        }
        guard publisher === stoppedPublisher, configuration?.handoffID == handoffID else {
            return
        }
        let terminalPublisherStats = stoppedPublisher.stats
        publisher = nil
        if let retainedFailureMessage {
            state = .failed(retainedFailureMessage)
            logger.error("Broadcast upload publisher stopped after timeout with retained failure: \(retainedFailureMessage, privacy: .public)")
        } else {
            state = .stopped
            logger.info("Broadcast upload publisher shutdown completed after timeout")
        }
        saveRuntimeState(
            sceneCompositionSummary: sceneCompositionSummary,
            videoEncoderStats: videoEncoderStats,
            audioEncoderStats: audioEncoderStats,
            publisherStats: terminalPublisherStats,
            continuitySnapshot: continuitySnapshot,
            handoffID: handoffID,
            stopRequestID: stopContext.stopRequestID,
            publisherShutdownConfirmed: true
        )
        publisherShutdownHandler(handoffID, stopContext.stopRequestID)
    }

    private func failForMediaStall(_ message: String) {
        failForTerminalPublisherFailure(message)
    }

    private func failForTerminalPublisherFailure(_ message: String) {
        guard state == .running || state == .paused else {
            return
        }
        _ = stop(stopRequestID: nil, terminalFailureMessage: message)
        fatalErrorHandler(message)
    }

    func recordSampleIngress(
        _ snapshot: BroadcastSampleIngressSnapshot,
        resetAudioOnDrop: Bool = true
    ) {
        let previousCopyFailureCount = stats.ingressCopyFailureCount
        let audioDropDetected = snapshot.droppedAudioSamples > stats.ingressDroppedAudioSamples
        stats.recordSampleIngress(snapshot)
        if resetAudioOnDrop, audioDropDetected, state.acceptsSamples {
            audioEncoder?.resetForDiscontinuity()
        }
        if snapshot.copyFailureCount > previousCopyFailureCount {
            saveRuntimeState()
        }
    }

    func consumeVideo(_ sampleBuffer: CMSampleBuffer) {
        guard state.acceptsSamples else {
            stats.dropSample()
            return
        }

        stats.recordVideo(sampleBuffer)
        refreshSceneCompositorIfNeeded()
        let incomingSampleBuffer = sceneCompositor?.compose(sampleBuffer) ?? sampleBuffer
        var sampleForEncoding = incomingSampleBuffer
        var shouldPersistTransitionTelemetry = false
        if
            let transitionFrame = transitionFrame(for: sampleBuffer),
            let outgoingSceneCompositor,
            let sceneTransitionBlender
        {
            let outgoingSampleBuffer = outgoingSceneCompositor.compose(sampleBuffer)
            if outgoingSceneCompositor.compositionSucceeded, sceneCompositor?.compositionSucceeded == true,
               let blendedSampleBuffer = sceneTransitionBlender.blend(
                outgoing: outgoingSampleBuffer,
                incoming: incomingSampleBuffer,
                source: sampleBuffer,
                progress: transitionFrame.progress
            ) {
                sampleForEncoding = blendedSampleBuffer
                if transitionFrame.progress <= 0 {
                    sceneCompositor?.discardVrmEvidence()
                }
                shouldPersistTransitionTelemetry = recordTransitionTelemetryProgress(transitionFrame)
                if transitionFrame.completed {
                    self.outgoingSceneCompositor = nil
                }
            } else {
                sceneTransitionLock.performLocked {
                    transitionBlendFailureCount += 1
                    _ = sceneTransitionState.downgradeActiveFadeToCut(
                        completedAtMillis: Date().timeIntervalSince1970 * 1_000
                    )
                    lastTransitionTelemetryProgressBucket = -1
                }
                self.outgoingSceneCompositor = nil
                shouldPersistTransitionTelemetry = true
            }
        }
        do {
            guard let videoEncoder else {
                _ = handleVideoEncoderFailure(.sessionCreateFailed(kVTInvalidSessionErr))
                return
            }
            try videoEncoder.encode(sampleForEncoding)
        } catch let error as BroadcastVideoEncoderError {
            if handleVideoEncoderFailure(error) {
                return
            }
        } catch {
            if handleVideoEncoderFailure(.encodeFailed(-1), fallbackReason: error.localizedDescription) {
                return
            }
        }
        if
            shouldPersistTransitionTelemetry ||
            stats.videoFrames == 1 ||
            stats.videoFrames % max(configuration?.fps ?? 30, 1) == 0
        {
            saveRuntimeState()
        }
    }

    func consumeAppAudio(_ sampleBuffer: CMSampleBuffer) {
        guard state.acceptsSamples else {
            stats.dropSample()
            return
        }

        stats.recordAppAudio(sampleBuffer)
        encodeAudio(sampleBuffer, source: .app)
    }

    func consumeMicrophone(_ sampleBuffer: CMSampleBuffer) {
        guard state.acceptsSamples else {
            stats.dropSample()
            return
        }

        stats.recordMicrophone(sampleBuffer)
        encodeAudio(sampleBuffer, source: .microphone)
    }

    func dropUnknownSample() {
        stats.dropUnknownSample()
        saveRuntimeState()
    }

    private func recordEncoderOutputSuccess(_ media: BroadcastEncoderFailureMedia) {
        guard state.acceptsSamples else {
            return
        }
        encoderFailurePolicy.recordSuccess(media)
        stats.recordEncoderFailurePolicy(encoderFailurePolicy.snapshot)
    }

    @discardableResult
    private func handleVideoEncoderFailure(
        _ error: BroadcastVideoEncoderError,
        fallbackReason: String? = nil
    ) -> Bool {
        guard state.acceptsSamples else {
            return false
        }
        stats.recordVideoEncodeFailure(error)
        let reason = fallbackReason ?? error.localizedDescription
        let decision = encoderFailurePolicy.recordFailure(
            .video,
            immediate: error.requiresImmediateFailClosed,
            reason: reason
        )
        return handleEncoderFailureDecision(decision)
    }

    @discardableResult
    private func handleAudioEncoderFailure(
        _ error: BroadcastAudioEncoderError,
        fallbackReason: String? = nil
    ) -> Bool {
        guard state.acceptsSamples else {
            return false
        }
        stats.recordAudioEncodeFailure(error)
        let reason = fallbackReason ?? error.localizedDescription
        let decision = encoderFailurePolicy.recordFailure(
            .audio,
            immediate: error.requiresImmediateFailClosed,
            reason: reason
        )
        return handleEncoderFailureDecision(decision)
    }

    private func handleEncoderFailureDecision(_ decision: BroadcastEncoderFailureDecision) -> Bool {
        stats.recordEncoderFailurePolicy(encoderFailurePolicy.snapshot)
        let mediaName = decision.media == .video ? "Video" : "Audio"
        if !decision.shouldStop {
            logger.error(
                "\(mediaName, privacy: .public) encoder failure \(decision.consecutiveFailureCount): \(decision.reason, privacy: .public)"
            )
            saveRuntimeState()
            return false
        }

        let classification = decision.immediate
            ? "reported a terminal configuration or session failure"
            : "failed \(decision.consecutiveFailureCount) consecutive outputs"
        let message = sanitizeError(
            "\(mediaName) encoder \(classification): \(decision.reason)"
        ).prefix(240)
        let terminalMessage = String(message)
        logger.error("Failing broadcast closed for encoder output loss: \(terminalMessage, privacy: .public)")
        failForTerminalPublisherFailure(terminalMessage)
        return true
    }

    private func saveRuntimeState(
        sceneCompositionSummary snapshotSceneCompositionSummary: BroadcastSceneCompositionSummary? = nil,
        videoEncoderStats overrideVideoEncoderStats: BroadcastVideoEncoderStats? = nil,
        audioEncoderStats overrideAudioEncoderStats: BroadcastAudioEncoderStats? = nil,
        publisherStats overridePublisherStats: BroadcastRTMPPublisherStats? = nil,
        continuitySnapshot overrideContinuitySnapshot: BroadcastMediaContinuitySnapshot? = nil,
        handoffID: String? = nil,
        stopRequestID: String? = nil,
        publisherShutdownConfirmed: Bool? = nil
    ) {
        let effectivePublisherStats = overridePublisherStats ?? publisher?.stats
        let continuitySnapshot = overrideContinuitySnapshot ?? mediaContinuityLock.performLocked {
            mediaContinuityTracker.record(
                videoMessages: effectivePublisherStats?.currentPublishVideoMessagesSent,
                audioMessages: effectivePublisherStats?.currentPublishAudioMessagesSent,
                active: state == .running && effectivePublisherStats?.state == .published
            )
        }
        BroadcastSharedStore.saveRuntimeState(
            state: state,
            configuration: configuration,
            stats: stats,
            videoEncoderStats: overrideVideoEncoderStats ?? videoEncoder?.stats,
            bitrateAdaptationSnapshot: adaptiveBitrateSnapshot(),
            deviceResourceSnapshot: BroadcastDeviceResourceMonitor.shared.snapshot(),
            audioEncoderStats: overrideAudioEncoderStats ?? audioEncoder?.stats,
            publisherStats: effectivePublisherStats,
            continuitySnapshot: continuitySnapshot,
            sceneCompositionSummary: snapshotSceneCompositionSummary ?? sceneCompositionSummary(),
            qualityUpdateEvidence: qualityUpdateEvidence,
            handoffID: handoffID,
            stopRequestID: stopRequestID,
            publisherShutdownConfirmed: publisherShutdownConfirmed
        )
    }

    private func startMediaContinuityHeartbeat(
        publisher: BroadcastRTMPPublisher,
        videoEncoder: BroadcastVideoEncoder
    ) {
        stopMediaContinuityHeartbeat()
        let generation = mediaContinuityLock.performLocked { () -> Int in
            mediaContinuityTracker.reset()
            mediaStallRecoveryPolicy.reset()
            return mediaContinuityHeartbeatGate.start()
        }
        let timer = DispatchSource.makeTimerSource(queue: mediaContinuityQueue)
        let initialPublishDeadline = ProcessInfo.processInfo.systemUptime + Self.initialPublishTimeoutSeconds
        timer.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(100))
        timer.setEventHandler { [weak self, weak publisher] in
            guard let self, let publisher else {
                return
            }
            if
                let handoffID = self.configuration?.handoffID,
                let command = LiveCasterBroadcastControlStore.peek(expectedHandoffID: handoffID)
            {
                self.controlActionHandler(command)
                return
            }
            let deviceResourceSnapshot = BroadcastDeviceResourceMonitor.shared.snapshot()
            let heartbeatState = self.mediaContinuityLock.performLocked {
                () -> (
                    publisherStats: BroadcastRTMPPublisherStats,
                    active: Bool
                )? in
                guard self.mediaContinuityHeartbeatGate.isCurrent(generation) else {
                    return nil
                }
                let publisherStats = publisher.stats
                let active = self.mediaContinuityHeartbeatGate.enabled && publisherStats.state == .published
                return (publisherStats, active)
            }
            guard let heartbeatState else {
                return
            }
            if heartbeatState.publisherStats.state == .failed {
                let publisherFailureMessage = heartbeatState.publisherStats.lastError.isEmpty
                    ? "RTMP publisher exhausted its reconnect attempts"
                    : heartbeatState.publisherStats.lastError
                self.logger.error(
                    "RTMP publisher reached a terminal failure: \(publisherFailureMessage, privacy: .public)"
                )
                self.failForTerminalPublisherFailure(publisherFailureMessage)
                return
            }
            if ProcessInfo.processInfo.systemUptime >= initialPublishDeadline,
               publisher.stats.publishGeneration == 0 {
                self.failForTerminalPublisherFailure(
                    "RTMP did not confirm the initial connection within \(Int(Self.initialPublishTimeoutSeconds))s."
                )
                return
            }
            _ = self.evaluateAdaptiveBitrate(
                publisherStats: heartbeatState.publisherStats,
                active: heartbeatState.active,
                videoEncoder: videoEncoder,
                deviceResourceSnapshot: deviceResourceSnapshot
            )
            let persistenceState = self.mediaContinuityLock.performLocked {
                () -> (
                    publisherStats: BroadcastRTMPPublisherStats,
                    continuitySnapshot: BroadcastMediaContinuitySnapshot,
                    recoveryDecision: BroadcastMediaStallRecoveryDecision
                )? in
                guard self.mediaContinuityHeartbeatGate.isCurrent(generation) else {
                    return nil
                }
                let publisherStats = publisher.stats
                let active = self.mediaContinuityHeartbeatGate.enabled && publisherStats.state == .published
                let continuitySnapshot = self.mediaContinuityTracker.record(
                    videoMessages: publisherStats.currentPublishVideoMessagesSent,
                    audioMessages: publisherStats.currentPublishAudioMessagesSent,
                    active: active
                )
                let recoveryDecision = self.mediaStallRecoveryPolicy.evaluate(
                    continuity: continuitySnapshot,
                    active: active
                )
                return (publisherStats, continuitySnapshot, recoveryDecision)
            }
            guard let persistenceState else {
                return
            }
            self.saveRuntimeState(
                publisherStats: persistenceState.publisherStats,
                continuitySnapshot: persistenceState.continuitySnapshot
            )
            switch persistenceState.recoveryDecision.action {
            case .none:
                break
            case .reconnect:
                self.logger.warning(
                    "Media continuity watchdog requested RTMP recovery: \(persistenceState.recoveryDecision.message, privacy: .public)"
                )
                publisher.requestReconnect(reason: persistenceState.recoveryDecision.message)
            case .fail:
                self.logger.error(
                    "Media continuity watchdog exhausted recovery: \(persistenceState.recoveryDecision.message, privacy: .public)"
                )
                self.failForMediaStall(persistenceState.recoveryDecision.message)
            }
        }
        mediaContinuityTimer = timer
        timer.resume()
    }

    private func stopMediaContinuityHeartbeat() {
        mediaContinuityLock.performLocked {
            mediaContinuityHeartbeatGate.stop()
        }
        mediaContinuityTimer?.setEventHandler {}
        mediaContinuityTimer?.cancel()
        mediaContinuityTimer = nil
    }

    private func setMediaContinuityEnabled(_ enabled: Bool) {
        mediaContinuityLock.performLocked {
            mediaContinuityHeartbeatGate.setEnabled(enabled)
        }
    }

    private func evaluateAdaptiveBitrate(
        publisherStats: BroadcastRTMPPublisherStats,
        active: Bool,
        videoEncoder: BroadcastVideoEncoder,
        deviceResourceSnapshot: BroadcastDeviceResourceSnapshot
    ) -> NativeAdaptiveBitrateSnapshot {
        videoBitrateUpdateLock.lock()
        defer { videoBitrateUpdateLock.unlock() }
        let nowElapsedMs = ProcessInfo.processInfo.systemUptime * 1_000
        let nowWallMs = Date().timeIntervalSince1970 * 1_000
        let sample = NativeAdaptiveBitrateSample(
            nowElapsedMs: nowElapsedMs,
            nowWallMs: nowWallMs,
            active: active,
            publishGeneration: publisherStats.publishGeneration,
            congested: publisherStats.congested,
            queuedItems: publisherStats.itemsInCache,
            cacheSize: publisherStats.cacheSize,
            measuredBitrateKbps: 0,
            useMeasuredBitrate: false,
            droppedVideoFrames: publisherStats.droppedVideoFrames,
            cumulativeReconnectCount: publisherStats.cumulativeReconnectCount,
            thermalState: deviceResourceSnapshot.thermalState,
            memoryPressureState: deviceResourceSnapshot.memoryPressureState
        )
        let decision = adaptiveBitrateLock.performLocked {
            adaptiveBitrateController.evaluate(sample)
        }
        if let decision {
            do {
                try videoEncoder.updateBitrate(targetKbps: decision.targetKbps)
                adaptiveBitrateLock.performLocked {
                    adaptiveBitrateController.recordApplied(decision.targetKbps)
                }
                logger.info(
                    "Native adaptive bitrate \(decision.type, privacy: .public) applied target=\(decision.targetKbps) reason=\(decision.reason, privacy: .public)"
                )
            } catch {
                adaptiveBitrateLock.performLocked {
                    adaptiveBitrateController.recordFailure(
                        "Native encoder rejected the adaptive bitrate target.",
                        nowWallMs: nowWallMs
                    )
                }
                logger.error(
                    "Native adaptive bitrate update failed target=\(decision.targetKbps): \(error.localizedDescription, privacy: .public)"
                )
            }
        }
        return adaptiveBitrateLock.performLocked {
            adaptiveBitrateController.snapshot(nowElapsedMs: nowElapsedMs)
        }
    }

    private func adaptiveBitrateSnapshot() -> NativeAdaptiveBitrateSnapshot {
        adaptiveBitrateLock.performLocked {
            adaptiveBitrateController.snapshot(nowElapsedMs: ProcessInfo.processInfo.systemUptime * 1_000)
        }
    }

    private func applyManualVideoBitrateUpdate(
        targetKbps: Int,
        videoEncoder: BroadcastVideoEncoder
    ) throws -> Int {
        videoBitrateUpdateLock.lock()
        defer { videoBitrateUpdateLock.unlock() }
        let deviceResourceSnapshot = BroadcastDeviceResourceMonitor.shared.snapshot()
        let effectiveTargetKbps = adaptiveBitrateLock.performLocked {
            adaptiveBitrateController.requestBaselineChange(
                targetKbps,
                thermalState: deviceResourceSnapshot.thermalState,
                memoryPressureState: deviceResourceSnapshot.memoryPressureState
            )
        }
        do {
            try videoEncoder.updateBitrate(targetKbps: effectiveTargetKbps)
            adaptiveBitrateLock.performLocked {
                adaptiveBitrateController.recordApplied(effectiveTargetKbps)
            }
            return effectiveTargetKbps
        } catch {
            adaptiveBitrateLock.performLocked {
                adaptiveBitrateController.recordFailure(
                    "Native encoder rejected the manual bitrate target.",
                    nowWallMs: Date().timeIntervalSince1970 * 1_000
                )
            }
            throw error
        }
    }

    private func sceneCompositionSummary() -> BroadcastSceneCompositionSummary? {
        guard let compositor = sceneCompositor else {
            return nil
        }
        let summary = compositor.summary
        #if DEBUG
        live2dEvidenceLogger?.submit(compositor.live2dEvidenceJSONLine)
        #endif
        let transitionSnapshot = sceneTransitionLock.performLocked {
            (
                telemetry: sceneTransitionState.telemetry,
                blendFailureCount: transitionBlendFailureCount
            )
        }
        return BroadcastSceneCompositionSummary(
            runtimeCompositorBackend: summary.runtimeCompositorBackend,
            runtimeCompositedFrameCount: summary.runtimeCompositedFrameCount,
            runtimeDroppedFrameCount: summary.runtimeDroppedFrameCount,
            runtimeCompositionFailureCount: summary.runtimeCompositionFailureCount + transitionSnapshot.blendFailureCount,
            liveRenderGraphReloadCount: liveRenderGraphReloadCount,
            liveRenderGraphRejectedUpdateCount: liveRenderGraphRejectedUpdateCount,
            activeRenderGraphUpdatedAt: activeRenderGraphUpdatedAt,
            rejectedRenderGraphUpdatedAt: rejectedRenderGraphUpdatedAt,
            liveRenderGraphUpdateFailure: liveRenderGraphUpdateFailure,
            transitionTelemetry: transitionSnapshot.telemetry,
            appliedCount: summary.appliedCount,
            appliedKinds: summary.appliedKinds,
            skippedCount: summary.skippedCount,
            skippedKinds: summary.skippedKinds,
            parseFailed: summary.parseFailed,
            stillImageAssetCount: summary.stillImageAssetCount,
            stillImageAssetLoadedCount: summary.stillImageAssetLoadedCount,
            stillImageAssetMissingCount: summary.stillImageAssetMissingCount,
            stillImageAssetMissingKinds: summary.stillImageAssetMissingKinds,
            stillImageAssetDecodedCount: summary.stillImageAssetDecodedCount,
            stillImageAssetDecodedPixelCount: summary.stillImageAssetDecodedPixelCount,
            stillImageAssetCompositedCount: summary.stillImageAssetCompositedCount,
            stillImageAssetCompositedPixelCount: summary.stillImageAssetCompositedPixelCount,
            stillImageAssetAppGroupCount: summary.stillImageAssetAppGroupCount,
            stillImageAssetAppGroupLoadedCount: summary.stillImageAssetAppGroupLoadedCount,
            stillImageAssetAppGroupDecodedCount: summary.stillImageAssetAppGroupDecodedCount,
            stillImageAssetAppGroupDecodedPixelCount: summary.stillImageAssetAppGroupDecodedPixelCount,
            stillImageAssetAppGroupCompositedCount: summary.stillImageAssetAppGroupCompositedCount,
            stillImageAssetAppGroupCompositedPixelCount: summary.stillImageAssetAppGroupCompositedPixelCount,
            live2dPoseSummary: summary.live2dPoseSummary,
            vrmPoseSummary: summary.vrmPoseSummary,
            // SPEC §5.6: the extension always publishes the sixteen keys, even when the GPU slot is unavailable
            // and the graph has no rig, so a rig-free scene is distinguishable from a pre-PR-5 extension.
            layeredRig: summary.layeredRig ?? .notRequired
        )
    }

    /// Binds the rig coordinator to the adopted compositor's active rig. Scenes without a rig never create a slot.
    private func activateLayeredRig(for compositor: BroadcastSceneCompositor) {
        guard let layeredRigCoordinator else {
            return
        }
        let binding = compositor.layeredRigBinding
        guard binding != nil || layeredRigSlotActive else {
            return
        }
        layeredRigCoordinator.activate(binding: binding, sourceID: compositor.layeredRigActiveSourceID)
        layeredRigSlotActive = binding != nil
    }

    private static func makeLayeredRigCoordinator(
        handoffID: String,
        sceneAssetsRoot: URL?
    ) -> BroadcastLayeredRigFrameCoordinator? {
        guard let device = MTLCreateSystemDefaultDevice() else {
            return nil
        }
        let packagesRoot = sceneAssetsRoot.map {
            BroadcastLayeredRigPackageReferencePolicy.packagesRoot(sceneAssetsDirectory: $0)
        }
        let workerQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.layered-rig-render", qos: .utility)
        let poseDefaults = UserDefaults(suiteName: broadcastAppGroup)
        let environment = BroadcastLayeredRigEnvironment(
            nowMs: { DispatchTime.now().uptimeNanoseconds / 1_000_000 },
            schedule: { delayMs, work in
                let boundedDelayMs = Int(min(delayMs, UInt64(Int32.max)))
                workerQueue.asyncAfter(deadline: .now() + .milliseconds(boundedDelayMs), execute: work)
            },
            availableMemoryBytes: { UInt64(os_proc_available_memory()) },
            readPoseSample: { poseDefaults?.object(forKey: BroadcastLayeredRigPoseChannel.defaultsKey) },
            inspectPackage: { directory in try BroadcastLayeredRigMetalBackend.inspect(directory: directory) },
            makeBackend: { try BroadcastLayeredRigMetalBackend(device: device) }
        )
        return BroadcastLayeredRigFrameCoordinator(
            handoffID: handoffID,
            packagesRoot: packagesRoot,
            environment: environment
        )
    }

    private func refreshSceneCompositorIfNeeded() {
        guard state.acceptsSamples, let currentConfiguration = configuration else {
            return
        }
        guard
            let handoffID = currentConfiguration.handoffID,
            let setupInfo = try? BroadcastSharedStore.loadConfigurationSetupInfo(
                expectedHandoffID: handoffID,
                publishURLFallback: currentConfiguration.publishURL.absoluteString
            ),
            let nextConfiguration = try? BroadcastUploadConfiguration(setupInfo: setupInfo)
        else {
            return
        }

        let nextRenderGraphJSON = Self.normalizedRenderGraphJSON(nextConfiguration.renderGraphJSON)
        let currentRenderGraphJSON = activeRenderGraphJSON ?? ""
        let nextTransitionJSON = Self.normalizedTransitionJSON(nextConfiguration.transitionJSON)
        let currentTransitionJSON = activeTransitionJSON ?? ""
        let metadataChanged = nextConfiguration.renderGraphUpdatedAt != activeRenderGraphUpdatedAt
        let renderGraphChanged = nextRenderGraphJSON != currentRenderGraphJSON
        let transitionChanged = nextTransitionJSON != currentTransitionJSON
        let videoBitrateChanged = nextConfiguration.videoBitrateKbps != currentConfiguration.videoBitrateKbps
        let micEffectsChanged = nextConfiguration.micEffects != currentConfiguration.micEffects
        let broadcastMixerChanged = nextConfiguration.broadcastMixer != currentConfiguration.broadcastMixer
        let qualityUpdateChanged = nextConfiguration.qualityUpdateRequestID != currentConfiguration.qualityUpdateRequestID
        guard
            metadataChanged || renderGraphChanged || transitionChanged || videoBitrateChanged ||
                micEffectsChanged || broadcastMixerChanged || qualityUpdateChanged
        else {
            return
        }
        let renderGraphUpdateKey = Self.renderGraphUpdateKey(
            updatedAt: nextConfiguration.renderGraphUpdatedAt,
            json: "\(nextRenderGraphJSON)|\(nextTransitionJSON)"
        )
        let liveProcessingUpdateKey = Self.liveProcessingUpdateKey(
            micEffects: nextConfiguration.micEffects,
            broadcastMixer: nextConfiguration.broadcastMixer
        )
        let nextRenderGraphUpdateKey = "\(renderGraphUpdateKey)|\(nextConfiguration.videoBitrateKbps)|\(nextConfiguration.qualityUpdateRequestID ?? "")|\(liveProcessingUpdateKey)"
        guard lastRejectedRenderGraphUpdateKey != nextRenderGraphUpdateKey else {
            return
        }
        guard Self.canRefreshSceneCompositor(from: currentConfiguration, to: nextConfiguration) else {
            recordRejectedLiveConfigurationUpdate(
                nextConfiguration,
                updateKey: nextRenderGraphUpdateKey,
                appliedTargetKbps: currentConfiguration.videoBitrateKbps,
                failure: "The live update attempted to change immutable encoder or destination settings."
            )
            logger.info("Ignoring live scene update because encoder or RTMP destination settings changed")
            return
        }

        let previousChatArrivals = sceneCompositor?.chatArrivals ?? [:]
        let preparedSceneCompositor: BroadcastSceneCompositor?
        if renderGraphChanged {
            let candidate = BroadcastSceneCompositor(
                configuration: nextConfiguration,
                pixelBufferPool: scenePixelBufferPool,
                vrmRenderer: vrmRenderer,
                live2dRenderer: live2dRenderer,
                layeredRigCoordinator: layeredRigCoordinator,
                previousChatArrivals: previousChatArrivals
            )
            guard !candidate.summary.parseFailed else {
                recordRejectedLiveConfigurationUpdate(
                    nextConfiguration,
                    updateKey: nextRenderGraphUpdateKey,
                    appliedTargetKbps: currentConfiguration.videoBitrateKbps,
                    failure: "The live render graph could not be parsed."
                )
                logger.error("Rejected an invalid live render graph")
                return
            }
            preparedSceneCompositor = candidate
        } else {
            preparedSceneCompositor = nil
        }

        let liveProcessingAudioEncoder = (micEffectsChanged || broadcastMixerChanged) ? audioEncoder : nil
        if (micEffectsChanged || broadcastMixerChanged), liveProcessingAudioEncoder == nil {
            recordRejectedLiveConfigurationUpdate(
                nextConfiguration,
                updateKey: nextRenderGraphUpdateKey,
                appliedTargetKbps: currentConfiguration.videoBitrateKbps,
                failure: "The native audio encoder was unavailable for the live update."
            )
            return
        }

        var appliedVideoBitrateKbps: Int?
        if videoBitrateChanged {
            guard let videoEncoder else {
                let deviceResourceSnapshot = BroadcastDeviceResourceMonitor.shared.snapshot()
                adaptiveBitrateLock.performLocked {
                    adaptiveBitrateController.requestBaselineChange(
                        nextConfiguration.videoBitrateKbps,
                        thermalState: deviceResourceSnapshot.thermalState,
                        memoryPressureState: deviceResourceSnapshot.memoryPressureState
                    )
                    adaptiveBitrateController.recordFailure(
                        "Native encoder was unavailable for the manual bitrate target.",
                        nowWallMs: Date().timeIntervalSince1970 * 1_000
                    )
                }
                recordRejectedLiveConfigurationUpdate(
                    nextConfiguration,
                    updateKey: nextRenderGraphUpdateKey,
                    appliedTargetKbps: currentConfiguration.videoBitrateKbps,
                    failure: "The native video encoder was unavailable for the live update."
                )
                logger.error("Live VideoToolbox bitrate update failed: encoder unavailable")
                return
            }
            do {
                appliedVideoBitrateKbps = try applyManualVideoBitrateUpdate(
                    targetKbps: nextConfiguration.videoBitrateKbps,
                    videoEncoder: videoEncoder
                )
            } catch {
                let failure = sanitizeError(error.localizedDescription)
                recordRejectedLiveConfigurationUpdate(
                    nextConfiguration,
                    updateKey: nextRenderGraphUpdateKey,
                    appliedTargetKbps: currentConfiguration.videoBitrateKbps,
                    failure: failure
                )
                logger.error("Live VideoToolbox bitrate update failed: \(failure, privacy: .public)")
                return
            }
        }

        if micEffectsChanged || broadcastMixerChanged {
            liveProcessingAudioEncoder?.updateLiveProcessing(
                micEffects: nextConfiguration.micEffects,
                broadcastMixer: nextConfiguration.broadcastMixer,
                micEffectsChanged: micEffectsChanged
            )
        }

        configuration = nextConfiguration
        activeRenderGraphUpdatedAt = nextConfiguration.renderGraphUpdatedAt
        if let nextSceneCompositor = preparedSceneCompositor {
            sceneCompositor = nextSceneCompositor
            activateLayeredRig(for: nextSceneCompositor)
            activeRenderGraphJSON = nextRenderGraphJSON
            liveRenderGraphReloadCount += 1
            logger.info("Reloaded live scene compositor composition=\(nextSceneCompositor.summary.message, privacy: .public)")
        }
        activeTransitionJSON = nextTransitionJSON
        if transitionChanged, let sceneTransition = nextConfiguration.sceneTransition {
            applySceneTransition(sceneTransition, configuration: nextConfiguration, previousChatArrivals: previousChatArrivals)
        }
        preparedSceneCompositor?.activateVrm()
        lastRejectedRenderGraphUpdateKey = nil
        rejectedRenderGraphUpdatedAt = 0
        liveRenderGraphUpdateFailure = ""
        if let requestID = nextConfiguration.qualityUpdateRequestID {
            qualityUpdateEvidence = .applied(
                requestID: requestID,
                targetKbps: appliedVideoBitrateKbps ?? nextConfiguration.videoBitrateKbps
            )
        }
        if let appliedVideoBitrateKbps {
            logger.info("Applied live VideoToolbox bitrate target \(appliedVideoBitrateKbps) kbps")
        }
        saveRuntimeState()
    }

    private func recordRejectedLiveConfigurationUpdate(
        _ nextConfiguration: BroadcastUploadConfiguration,
        updateKey: String,
        appliedTargetKbps: Int,
        failure: String
    ) {
        let safeFailure = sanitizeError(failure)
        if lastRejectedRenderGraphUpdateKey != updateKey {
            liveRenderGraphRejectedUpdateCount += 1
        }
        lastRejectedRenderGraphUpdateKey = updateKey
        rejectedRenderGraphUpdatedAt = nextConfiguration.renderGraphUpdatedAt
        liveRenderGraphUpdateFailure = safeFailure
        if let requestID = nextConfiguration.qualityUpdateRequestID {
            qualityUpdateEvidence = .failed(
                requestID: requestID,
                appliedTargetKbps: appliedTargetKbps,
                failure: safeFailure
            )
        }
        saveRuntimeState()
    }

    private static func canRefreshSceneCompositor(
        from currentConfiguration: BroadcastUploadConfiguration,
        to nextConfiguration: BroadcastUploadConfiguration
    ) -> Bool {
        currentConfiguration.publishURL == nextConfiguration.publishURL &&
            currentConfiguration.width == nextConfiguration.width &&
            currentConfiguration.height == nextConfiguration.height &&
            currentConfiguration.fps == nextConfiguration.fps &&
            currentConfiguration.audioBitrateKbps == nextConfiguration.audioBitrateKbps &&
            currentConfiguration.encoderSettings == nextConfiguration.encoderSettings
    }

    private static func normalizedRenderGraphJSON(_ value: String?) -> String {
        value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    private static func normalizedTransitionJSON(_ value: String?) -> String {
        value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    private static func liveProcessingUpdateKey(
        micEffects: BroadcastMicEffectsConfiguration,
        broadcastMixer: BroadcastMixerConfiguration
    ) -> String {
        let payload: [String: Any] = [
            "micEffects": micEffects.asDictionary(),
            "broadcastMixer": broadcastMixer.asDictionary()
        ]
        guard
            let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        else {
            return "invalid-live-processing-configuration"
        }
        return data.base64EncodedString()
    }

    private func applySceneTransition(
        _ transition: BroadcastSceneTransition,
        configuration: BroadcastUploadConfiguration,
        previousChatArrivals: [String: [String: Double]]
    ) {
        let acceptance = sceneTransitionLock.performLocked {
            sceneTransitionState.accept(
                transition,
                completedAtMillis: Date().timeIntervalSince1970 * 1_000
            )
        }
        switch acceptance {
        case .ignored:
            return
        case .cut:
            outgoingSceneCompositor = nil
            sceneTransitionLock.performLocked {
                lastTransitionTelemetryProgressBucket = -1
            }
            logger.info("Applied immediate native scene cut id=\(transition.transitionID, privacy: .public)")
        case .fade:
            let outgoing = BroadcastSceneCompositor(
                width: configuration.width,
                height: configuration.height,
                renderGraphJSON: transition.outgoingRenderGraphJSON,
                pixelBufferPool: scenePixelBufferPool,
                vrmRenderer: vrmRenderer,
                live2dRenderer: live2dRenderer,
                layeredRigCoordinator: layeredRigCoordinator,
                previousChatArrivals: previousChatArrivals
            )
            guard outgoing.pinOutgoingVrm() else {
                outgoingSceneCompositor = nil
                sceneTransitionLock.performLocked {
                    _ = sceneTransitionState.downgradeActiveFadeToCut(
                        completedAtMillis: Date().timeIntervalSince1970 * 1_000
                    )
                    lastTransitionTelemetryProgressBucket = -1
                }
                return
            }
            outgoingSceneCompositor = outgoing
            sceneTransitionLock.performLocked {
                lastTransitionTelemetryProgressBucket = -1
            }
            logger.info(
                "Started native scene fade id=\(transition.transitionID, privacy: .public) durationMs=\(transition.effectiveDurationMs)"
            )
        }
    }

    private func transitionFrame(for sampleBuffer: CMSampleBuffer) -> BroadcastSceneTransitionFrame? {
        let presentationTime = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        let presentationTimeSeconds = presentationTime.isValid && presentationTime.timescale != 0
            ? CMTimeGetSeconds(presentationTime)
            : .nan
        return sceneTransitionLock.performLocked {
            sceneTransitionState.frame(
                presentationTimeSeconds: presentationTimeSeconds,
                fallbackTimeSeconds: ProcessInfo.processInfo.systemUptime,
                completedAtMillis: Date().timeIntervalSince1970 * 1_000
            )
        }
    }

    private func recordTransitionTelemetryProgress(_ frame: BroadcastSceneTransitionFrame) -> Bool {
        sceneTransitionLock.performLocked {
            let progressBucket = min(max(Int((frame.progress * 10).rounded(.down)), 0), 10)
            guard frame.completed || progressBucket != lastTransitionTelemetryProgressBucket else {
                return false
            }
            lastTransitionTelemetryProgressBucket = progressBucket
            return true
        }
    }

    private static func renderGraphUpdateKey(updatedAt: Double, json: String) -> String {
        "\(updatedAt)|\(json)"
    }

    private func sanitizeError(_ message: String) -> String {
        Self.redactSensitiveText(message, configuration: configuration)
    }

    private static func redactSensitiveText(_ value: String, configuration: BroadcastUploadConfiguration?) -> String {
        guard !value.isEmpty else {
            return value
        }

        let streamName = configuration?.publishURL.path.split(separator: "/").last.map(String.init) ?? ""
        let publishURL = configuration?.publishURL.absoluteString ?? ""
        let secrets = [publishURL, streamName].filter { $0.count >= 4 }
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

    private func encodeAudio(_ sampleBuffer: CMSampleBuffer, source: BroadcastAudioSource) {
        let presentationTime = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        guard presentationTime.isValid, presentationTime.isNumeric else {
            stats.dropSample()
            logger.error("Dropping audio sample with a non-numeric presentation timestamp source=\(source.rawValue, privacy: .public)")
            _ = handleAudioEncoderFailure(.invalidPresentationTime)
            return
        }
        let presentationTimeSeconds = CMTimeGetSeconds(presentationTime)
        guard presentationTimeSeconds.isFinite else {
            stats.dropSample()
            logger.error("Dropping audio sample with a non-finite presentation timestamp source=\(source.rawValue, privacy: .public)")
            _ = handleAudioEncoderFailure(.invalidPresentationTime)
            return
        }
        do {
            guard let audioEncoder else {
                _ = handleAudioEncoderFailure(.propertySetFailed("EncoderInstance", kAudio_ParamError))
                return
            }
            try audioEncoder.encode(sampleBuffer, source: source)
        } catch let error as BroadcastAudioEncoderError {
            if handleAudioEncoderFailure(error) {
                return
            }
        } catch {
            if handleAudioEncoderFailure(.encodeFailed(-1), fallbackReason: error.localizedDescription) {
                return
            }
        }

        let audioBuffers = stats.appAudioBuffers + stats.microphoneBuffers
        if audioBuffers == 1 || audioBuffers % 50 == 0 {
            saveRuntimeState()
        }
    }
}

private extension Dictionary where Key == String, Value == Any {
    func stringValue(_ key: String, fallback: String = "") -> String {
        if let stringValue = self[key] as? String {
            return stringValue
        }
        if let numberValue = self[key] as? NSNumber {
            return numberValue.stringValue
        }
        return fallback
    }

    func cgFloatValue(_ key: String, fallback: CGFloat = 0) -> CGFloat {
        if let numberValue = self[key] as? NSNumber {
            return CGFloat(truncating: numberValue)
        }
        if let stringValue = self[key] as? String, let doubleValue = Double(stringValue) {
            return CGFloat(doubleValue)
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

private extension NSLock {
    func performLocked<T>(_ body: () -> T) -> T {
        lock()
        defer { unlock() }
        return body()
    }
}

private struct RTMPAMF0Reader {
    private let data: Data
    private var offset = 0

    init(data: Data) {
        self.data = data
    }

    mutating func readAll() -> [RTMPAMF0Value] {
        var values: [RTMPAMF0Value] = []
        while offset < data.count {
            values.append(readValue())
        }
        return values
    }

    private mutating func readValue() -> RTMPAMF0Value {
        guard let marker = readByte() else {
            return .unsupported
        }

        switch marker {
        case 0x00:
            return readDouble().map(RTMPAMF0Value.number) ?? .unsupported
        case 0x01:
            return .bool((readByte() ?? 0) != 0)
        case 0x02:
            return readString().map(RTMPAMF0Value.string) ?? .unsupported
        case 0x03:
            return .object(readObject())
        case 0x05, 0x06:
            return .null
        default:
            return .unsupported
        }
    }

    private mutating func readObject() -> [String: RTMPAMF0Value] {
        var object: [String: RTMPAMF0Value] = [:]
        while offset + 3 <= data.count {
            if data[offset] == 0, data[offset + 1] == 0, data[offset + 2] == 0x09 {
                offset += 3
                break
            }
            guard let key = readObjectKey() else {
                break
            }
            object[key] = readValue()
        }
        return object
    }

    private mutating func readObjectKey() -> String? {
        guard offset + 2 <= data.count else {
            return nil
        }
        let length = Int(data.readUInt16BE(at: offset))
        offset += 2
        guard offset + length <= data.count else {
            return nil
        }
        defer { offset += length }
        return String(data: data[offset..<(offset + length)], encoding: .utf8)
    }

    private mutating func readString() -> String? {
        guard offset + 2 <= data.count else {
            return nil
        }
        let length = Int(data.readUInt16BE(at: offset))
        offset += 2
        guard offset + length <= data.count else {
            return nil
        }
        defer { offset += length }
        return String(data: data[offset..<(offset + length)], encoding: .utf8)
    }

    private mutating func readDouble() -> Double? {
        guard offset + 8 <= data.count else {
            return nil
        }
        var bits: UInt64 = 0
        for byte in data[offset..<(offset + 8)] {
            bits = (bits << 8) | UInt64(byte)
        }
        offset += 8
        return Double(bitPattern: bits)
    }

    private mutating func readByte() -> UInt8? {
        guard offset < data.count else {
            return nil
        }
        defer { offset += 1 }
        return data[offset]
    }
}

private extension Data {
    mutating func appendUInt16BE(_ value: UInt16) {
        append(UInt8((value >> 8) & 0xff))
        append(UInt8(value & 0xff))
    }

    mutating func appendUInt24BE(_ value: UInt32) {
        append(UInt8((value >> 16) & 0xff))
        append(UInt8((value >> 8) & 0xff))
        append(UInt8(value & 0xff))
    }

    mutating func appendUInt32BE(_ value: UInt32) {
        append(UInt8((value >> 24) & 0xff))
        append(UInt8((value >> 16) & 0xff))
        append(UInt8((value >> 8) & 0xff))
        append(UInt8(value & 0xff))
    }

    mutating func appendUInt32LE(_ value: UInt32) {
        append(UInt8(value & 0xff))
        append(UInt8((value >> 8) & 0xff))
        append(UInt8((value >> 16) & 0xff))
        append(UInt8((value >> 24) & 0xff))
    }

    mutating func appendDoubleBE(_ value: Double) {
        let bits = value.bitPattern
        append(UInt8((bits >> 56) & 0xff))
        append(UInt8((bits >> 48) & 0xff))
        append(UInt8((bits >> 40) & 0xff))
        append(UInt8((bits >> 32) & 0xff))
        append(UInt8((bits >> 24) & 0xff))
        append(UInt8((bits >> 16) & 0xff))
        append(UInt8((bits >> 8) & 0xff))
        append(UInt8(bits & 0xff))
    }

    mutating func appendAMF0(_ value: RTMPAMF0Value) {
        switch value {
        case .number(let number):
            append(0x00)
            appendDoubleBE(number)
        case .bool(let bool):
            append(0x01)
            append(bool ? 1 : 0)
        case .string(let string):
            append(0x02)
            appendAMF0StringBody(string)
        case .object(let object):
            append(0x03)
            object.keys.sorted().forEach { key in
                appendAMF0StringBody(key)
                appendAMF0(object[key] ?? .null)
            }
            append(contentsOf: [0x00, 0x00, 0x09])
        case .null:
            append(0x05)
        case .unsupported:
            append(0x05)
        }
    }

    mutating func appendAMF0StringBody(_ string: String) {
        let bytes = Array(string.utf8)
        appendUInt16BE(UInt16(Swift.min(bytes.count, Int(UInt16.max))))
        append(contentsOf: bytes.prefix(Int(UInt16.max)))
    }

    func readUInt16BE(at offset: Int) -> UInt16 {
        guard offset + 1 < count else {
            return 0
        }
        return (UInt16(self[offset]) << 8) | UInt16(self[offset + 1])
    }

    func readUInt24BE(at offset: Int) -> UInt32 {
        guard offset + 2 < count else {
            return 0
        }
        return (UInt32(self[offset]) << 16) | (UInt32(self[offset + 1]) << 8) | UInt32(self[offset + 2])
    }

    func readUInt32BE(at offset: Int) -> UInt32 {
        guard offset + 3 < count else {
            return 0
        }
        return (UInt32(self[offset]) << 24)
            | (UInt32(self[offset + 1]) << 16)
            | (UInt32(self[offset + 2]) << 8)
            | UInt32(self[offset + 3])
    }

    func readUInt32LE(at offset: Int) -> UInt32 {
        guard offset + 3 < count else {
            return 0
        }
        return UInt32(self[offset])
            | (UInt32(self[offset + 1]) << 8)
            | (UInt32(self[offset + 2]) << 16)
            | (UInt32(self[offset + 3]) << 24)
    }
}

// Keep the converter and microphone DSP private to this file. Local capture
// consumes the same interleaved float format as the broadcast mix.
final class LocalCaptureAudioMix {
    private let channels: BroadcastMixerConfiguration
    private let processor: BroadcastMicrophoneProcessor
    private var ducker: BroadcastAudioDucker
    private let board: BroadcastSoundboardMixer
    private let app, mic: BroadcastAudioPCMConverter
    private var appQueue = BroadcastPCMQueue()
    private var micQueue = BroadcastPCMQueue()
    private let includeMic: Bool

    init(profile: [String: Any], includeMic: Bool, format: AudioStreamBasicDescription, board: BroadcastSoundboardMixer) {
        channels = BroadcastMixerConfiguration(payload: profile["broadcastMixer"] as? [String: Any])
        let settings = BroadcastMicEffectsConfiguration(payload: profile["micEffects"] as? [String: Any])
        processor = BroadcastMicrophoneProcessor(configuration: settings)
        ducker = BroadcastAudioDucker(configuration: settings)
        self.includeMic = includeMic && channels.mic.effectiveVolume > 0
        app = BroadcastAudioPCMConverter(outputFormat: format)
        mic = BroadcastAudioPCMConverter(outputFormat: format)
        self.board = board
    }

    func push(_ sample: CMSampleBuffer, microphone: Bool) throws {
        if microphone && !includeMic { return }
        let frame = try (microphone ? mic : app).convert(sampleBuffer: sample)
        if microphone {
            if micQueue.count < 16384 {
                micQueue.append(contentsOf: processor.process(frame.samples, channelCount: 2, sampleRate: 48000).samples)
            }
        } else if appQueue.count < 16384 { appQueue.append(contentsOf: frame.samples) }
    }

    func next() -> [Float]? {
        let count = 2048
        guard (appQueue.count >= count && (!includeMic || micQueue.count >= count)) ||
              max(appQueue.count, micQueue.count) >= count * 2 else { return nil }
        var output = appQueue.dequeue(sampleCount: count)
        let voice = micQueue.dequeue(sampleCount: count)
        let micGain = channels.mic.effectiveVolume
        var gains = [Float]()
        for offset in stride(from: 0, to: count, by: 2) {
            let gain = ducker.processFrame(microphoneSamples: voice, frameOffset: offset, channelCount: 2,
                                          microphoneGain: micGain, sampleRate: 48000)
            gains.append(gain)
            for index in offset...(offset + 1) {
                output[index] = output[index] * channels.appAudio.effectiveVolume * gain + voice[index] * micGain
            }
        }
        if board.hasAudio {
            let buses = board.render(frames: count / 2, duckGains: gains)
            BroadcastSoundboardMixer.addBuses(to: &output, bgm: buses.bgm, se: buses.se)
        }
        return output.map(BroadcastAudioSoftLimiter.limit)
    }
}
