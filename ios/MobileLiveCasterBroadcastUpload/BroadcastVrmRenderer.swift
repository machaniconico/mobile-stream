import CoreGraphics
import CoreVideo
import Dispatch
import Foundation

struct BroadcastVrmSourceReference: Equatable {
    let id: String
    let modelURI: String
    let poseJSON: String

    init(id: String, modelURI: String, poseJSON: String) {
        self.id = id.trimmingCharacters(in: .whitespacesAndNewlines)
        self.modelURI = modelURI.trimmingCharacters(in: .whitespacesAndNewlines)
        self.poseJSON = poseJSON.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// Retaining the native result pins a GPU slot across model changes and Fade.
final class BroadcastVrmFrame {
    private let result: BroadcastVrmRendererResult
    var image: CGImage? { result.image }
    var pixelBuffer: CVPixelBuffer? { result.pixelBuffer }
    let generation: UInt64
    let sourceID: String
    let modelKey: String
    let poseRevision: UInt64
    let visibleAlphaSamples: Int
    let transparentCorners: Bool

    init(result: BroadcastVrmRendererResult, generation: UInt64, sourceID: String, modelKey: String, poseRevision: UInt64) {
        self.result = result
        self.generation = generation
        self.sourceID = sourceID
        self.modelKey = modelKey
        self.poseRevision = poseRevision
        visibleAlphaSamples = result.visibleAlphaSamples
        transparentCorners = result.transparentCorners
    }

    var proven: Bool { visibleAlphaSamples >= 16 && transparentCorners && (image != nil || pixelBuffer != nil) }
}

struct BroadcastVrmRendererEvidence: Equatable {
    let status: String
    let backend: String
    let modelLoadedCount: Int
    let renderedSourceCount: Int
    let renderMissingCount: Int
    let renderFailureCount: Int
    let appliedBoneCount: Int
    let appliedExpressionCount: Int
    let renderAttemptCount: Int
    let renderSuccessCount: Int
    let renderFailureAttemptCount: Int
    let coalescedRequestCount: Int
    let lastRenderDurationMs: Int
    let maxRenderDurationMs: Int
    let lastFailureCode: String

    static let notRequired = BroadcastVrmRendererEvidence(
        status: "not-required",
        backend: "none",
        modelLoadedCount: 0,
        renderedSourceCount: 0,
        renderMissingCount: 0,
        renderFailureCount: 0,
        appliedBoneCount: 0,
        appliedExpressionCount: 0,
        renderAttemptCount: 0,
        renderSuccessCount: 0,
        renderFailureAttemptCount: 0,
        coalescedRequestCount: 0,
        lastRenderDurationMs: 0,
        maxRenderDurationMs: 0,
        lastFailureCode: "none"
    )
}

final class BroadcastVrmRenderer {
    private struct RenderRequest {
        let sourceID: String
        let modelURI: String
        let poseJSON: String
        let generation: UInt64
        let poseRevision: UInt64
    }

    private struct SourceState {
        let modelURI: String
        var requestedPoseJSON: String
        var renderedPoseJSON: String?
        var frame: BroadcastVrmFrame?
        var poseRevision: UInt64 = 0
        var rendering = false
        var status: String
        var modelLoaded: Bool
        var productionCompatible: Bool
        var appliedBoneCount: Int
        var appliedExpressionCount: Int
        var lastAttemptAt: TimeInterval
    }

    private static let rendererBackend = "filament-metal"
    private static let minimumRenderInterval: TimeInterval = 0.18
    private static let failureRetryInterval: TimeInterval = 3
    private static let maximumModelBytes = 80 * 1024 * 1024
    private static let maximumSourceCount = 1
    private static let maximumJavaScriptSafeInteger = 9_007_199_254_740_991

    private let renderQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.vrm-render", qos: .userInitiated)
    private let renderQueueKey = DispatchSpecificKey<UInt8>()
    private let renderQueueValue: UInt8 = 1
    private let lock = NSLock()
    private var sourceState: SourceState?
    private var activeSourceID: String?
    private var pendingRequest: RenderRequest?
    private var workerScheduled = false
    private var lastRenderCompletedAt: TimeInterval = 0
    private var generation: UInt64 = 1
    private var released = false
    private var memoryPressureSuspended = false
    private var renderAttemptCount = 0
    private var renderSuccessCount = 0
    private var renderFailureAttemptCount = 0
    private var coalescedRequestCount = 0
    private var lastRenderDurationMs = 0
    private var maxRenderDurationMs = 0
    private var lastFailureCode = "none"
    // Opt in only for physical-device ReplayKit qualification.
    #if VRM_GPU_DIRECT
    static let gpuDirectEnabled = true
    #else
    static let gpuDirectEnabled = false
    #endif
    private var gpuDisabled = false
    private var bridge: BroadcastVrmRendererBridge?
    private var memoryPressureSource: DispatchSourceMemoryPressure?

    init() {
        renderQueue.setSpecific(key: renderQueueKey, value: renderQueueValue)
        let source = DispatchSource.makeMemoryPressureSource(
            eventMask: [.normal, .warning, .critical],
            queue: renderQueue
        )
        source.setEventHandler { [weak self] in
            self?.handleMemoryPressure()
        }
        lock.performLocked { memoryPressureSource = source }
        source.resume()
    }

    deinit {
        releaseResources()
    }

    // Called only on adoption, after any outgoing Fade has taken its own reference.
    func evictUnlessActive(_ source: BroadcastVrmSourceReference?) {
        lock.performLocked {
            guard let state = sourceState else { return }
            if let source, source.id == activeSourceID, source.modelURI == state.modelURI {
                if state.requestedPoseJSON != source.poseJSON {
                    sourceState?.poseRevision &+= 1
                    sourceState?.rendering = false
                    pendingRequest = nil
                }
                return
            }
            generation &+= 1
            pendingRequest = nil
            sourceState = nil
            activeSourceID = nil
        }
    }

    func pinOutgoing(_ source: BroadcastVrmSourceReference) -> BroadcastVrmFrame? {
        lock.performLocked {
            guard !released, !memoryPressureSuspended,
                  let frame = sourceState?.frame, frame.proven,
                  frame.generation == generation, sourceState?.productionCompatible == true,
                  frame.sourceID == source.id, frame.modelKey == source.modelURI else { return nil }
            return frame
        }
    }

    func frame(for source: BroadcastVrmSourceReference) -> BroadcastVrmFrame? {
        let normalizedSourceID = source.id
        let normalizedModelURI = source.modelURI
        let normalizedPoseJSON = source.poseJSON
        guard !normalizedSourceID.isEmpty, !normalizedModelURI.isEmpty else { return nil }

        let now = ProcessInfo.processInfo.systemUptime
        var shouldScheduleWorker = false
        let currentFrame = lock.performLocked { () -> BroadcastVrmFrame? in
            guard !released, !memoryPressureSuspended else {
                return nil
            }
            if let currentSourceID = activeSourceID,
               currentSourceID != normalizedSourceID || sourceState?.modelURI != normalizedModelURI {
                generation &+= 1
                pendingRequest = nil
                sourceState = nil
            }
            activeSourceID = normalizedSourceID

            let modelChanged = sourceState?.modelURI != normalizedModelURI
            let poseChanged = sourceState?.requestedPoseJSON != normalizedPoseJSON
            let failed = sourceState?.status == "failed"
            let retryFailed = failed &&
                now - (sourceState?.lastAttemptAt ?? 0) >= Self.failureRetryInterval
            let staleFrame = sourceState?.frame?.poseRevision != sourceState?.poseRevision
            let needsRender = modelChanged || (!failed && (poseChanged || sourceState?.frame == nil || staleFrame)) || retryFailed
            if modelChanged {
                sourceState = SourceState(
                    modelURI: normalizedModelURI,
                    requestedPoseJSON: normalizedPoseJSON,
                    renderedPoseJSON: nil,
                    frame: nil,
                    status: "loading",
                    modelLoaded: false,
                    productionCompatible: false,
                    appliedBoneCount: 0,
                    appliedExpressionCount: 0,
                    lastAttemptAt: now
                )
            } else if needsRender {
                sourceState?.requestedPoseJSON = normalizedPoseJSON
                sourceState?.lastAttemptAt = now
                if sourceState?.status == "failed" {
                    sourceState?.status = "loading"
                }
            }
            if needsRender && (poseChanged || sourceState?.rendering != true) {
                sourceState?.poseRevision &+= 1
                sourceState?.rendering = true
                if pendingRequest != nil {
                    coalescedRequestCount = Self.incrementCapped(coalescedRequestCount)
                }
                pendingRequest = RenderRequest(
                    sourceID: normalizedSourceID,
                    modelURI: normalizedModelURI,
                    poseJSON: normalizedPoseJSON,
                    generation: generation,
                    poseRevision: sourceState?.poseRevision ?? 0
                )
                if !workerScheduled {
                    workerScheduled = true
                    shouldScheduleWorker = true
                }
            }
            return sourceState?.frame
        }
        if shouldScheduleWorker {
            scheduleWorker()
        }
        return currentFrame
    }

    func evidence(for sources: [BroadcastVrmSourceReference], drawn: BroadcastVrmFrame?) -> BroadcastVrmRendererEvidence {
        guard !sources.isEmpty else {
            return lock.performLocked {
                BroadcastVrmRendererEvidence(
                    status: "not-required",
                    backend: "none",
                    modelLoadedCount: 0,
                    renderedSourceCount: 0,
                    renderMissingCount: 0,
                    renderFailureCount: 0,
                    appliedBoneCount: 0,
                    appliedExpressionCount: 0,
                    renderAttemptCount: renderAttemptCount,
                    renderSuccessCount: renderSuccessCount,
                    renderFailureAttemptCount: renderFailureAttemptCount,
                    coalescedRequestCount: coalescedRequestCount,
                    lastRenderDurationMs: lastRenderDurationMs,
                    maxRenderDurationMs: maxRenderDurationMs,
                    lastFailureCode: lastFailureCode
                )
            }
        }
        let modelSources = sources.filter { !$0.modelURI.isEmpty }
        guard !modelSources.isEmpty else {
            return lock.performLocked {
                BroadcastVrmRendererEvidence(
                    status: "unavailable",
                    backend: Self.rendererBackend,
                    modelLoadedCount: 0,
                    renderedSourceCount: 0,
                    renderMissingCount: sources.count,
                    renderFailureCount: 0,
                    appliedBoneCount: 0,
                    appliedExpressionCount: 0,
                    renderAttemptCount: renderAttemptCount,
                    renderSuccessCount: renderSuccessCount,
                    renderFailureAttemptCount: renderFailureAttemptCount,
                    coalescedRequestCount: coalescedRequestCount,
                    lastRenderDurationMs: lastRenderDurationMs,
                    maxRenderDurationMs: maxRenderDurationMs,
                    lastFailureCode: lastFailureCode
                )
            }
        }

        return lock.performLocked {
            let matchingSources = modelSources.filter {
                $0.id == activeSourceID && $0.modelURI == sourceState?.modelURI
            }
            let state = matchingSources.isEmpty ? nil : sourceState
            let frameCurrent = drawn != nil && drawn === state?.frame &&
                drawn?.generation == generation && drawn?.poseRevision == state?.poseRevision &&
                drawn?.proven == true && state?.status == "ready" &&
                matchingSources.contains(where: { $0.poseJSON == state?.requestedPoseJSON }) &&
                state?.productionCompatible == true &&
                state?.renderedPoseJSON == state?.requestedPoseJSON
            let renderedCount = frameCurrent ? 1 : 0
            let sourceOverflow = max(0, sources.count - Self.maximumSourceCount)
            let degraded = state?.status == "degraded" ||
                (state?.frame != nil && state?.productionCompatible == false)
            let failed = state?.status == "failed"
            let pressureSuspended = memoryPressureSuspended
            let status: String
            if sourceOverflow > 0 || failed || degraded || pressureSuspended {
                status = "failed"
            } else if renderedCount == sources.count {
                status = "ready"
            } else {
                status = "loading"
            }
            return BroadcastVrmRendererEvidence(
                status: status,
                backend: Self.rendererBackend,
                modelLoadedCount: state?.modelLoaded == true ? 1 : 0,
                renderedSourceCount: renderedCount,
                renderMissingCount: max(0, sources.count - renderedCount),
                renderFailureCount: sourceOverflow + ((failed || degraded || pressureSuspended) ? 1 : 0),
                appliedBoneCount: frameCurrent ? state?.appliedBoneCount ?? 0 : 0,
                appliedExpressionCount: frameCurrent ? state?.appliedExpressionCount ?? 0 : 0,
                renderAttemptCount: renderAttemptCount,
                renderSuccessCount: renderSuccessCount,
                renderFailureAttemptCount: renderFailureAttemptCount,
                coalescedRequestCount: coalescedRequestCount,
                lastRenderDurationMs: lastRenderDurationMs,
                maxRenderDurationMs: maxRenderDurationMs,
                lastFailureCode: lastFailureCode
            )
        }
    }

    // Reject in-flight GPU publication before queuing teardown. The next frame()
    // schedules the latest pose on CPU, including when the failed draw was a Fade pin.
    func disableGpuDirect() {
        let changed = lock.performLocked { () -> Bool in
            guard !released, !gpuDisabled else { return false }
            gpuDisabled = true
            generation &+= 1
            pendingRequest = nil
            sourceState = nil
            activeSourceID = nil
            return true
        }
        if changed {
            renderQueue.async { [weak self] in self?.bridge?.disableGpuDirect() }
        }
    }

    func releaseResources() {
        let releaseState = lock.performLocked { () -> (shouldRelease: Bool, pressureSource: DispatchSourceMemoryPressure?) in
            guard !released else {
                return (false, nil)
            }
            released = true
            generation &+= 1
            pendingRequest = nil
            sourceState = nil
            activeSourceID = nil
            let pressureSource = memoryPressureSource
            memoryPressureSource = nil
            return (true, pressureSource)
        }
        guard releaseState.shouldRelease else {
            return
        }
        releaseState.pressureSource?.cancel()
        let cleanup = { [self] in
            self.bridge?.releaseResources()
            self.bridge = nil
        }
        if DispatchQueue.getSpecific(key: renderQueueKey) == renderQueueValue {
            cleanup()
        } else {
            renderQueue.sync(execute: cleanup)
        }
    }

    private func scheduleWorker() {
        let delay = lock.performLocked {
            max(0, Self.minimumRenderInterval - (ProcessInfo.processInfo.systemUptime - lastRenderCompletedAt))
        }
        renderQueue.asyncAfter(deadline: .now() + delay) { [weak self] in
            self?.runWorker()
        }
    }

    private func runWorker() {
        let request = lock.performLocked { () -> RenderRequest? in
            let next = pendingRequest
            pendingRequest = nil
            return next
        }
        if let request {
            render(request)
        }
        let shouldContinue = lock.performLocked { () -> Bool in
            lastRenderCompletedAt = ProcessInfo.processInfo.systemUptime
            workerScheduled = false
            guard !released, pendingRequest != nil else {
                return false
            }
            workerScheduled = true
            return true
        }
        if shouldContinue {
            scheduleWorker()
        }
    }

    // Pose changes preserve display continuity. Only evidence requires the exact revision.
    private func isCurrent(_ request: RenderRequest) -> Bool {
        !released && !memoryPressureSuspended && request.generation == generation &&
            request.sourceID == activeSourceID && request.modelURI == sourceState?.modelURI
    }

    private func render(_ request: RenderRequest) {
        let startedAt = ProcessInfo.processInfo.systemUptime
        let accepted = lock.performLocked { () -> Bool in
            guard isCurrent(request) else {
                return false
            }
            renderAttemptCount = Self.incrementCapped(renderAttemptCount)
            return true
        }
        guard accepted else {
            return
        }
        guard let modelURL = Self.localFileURL(request.modelURI), Self.isAllowedModelFile(modelURL) else {
            bridge?.releaseResources()
            bridge = nil
            recordFailure(
                request,
                durationMs: Self.elapsedMilliseconds(since: startedAt),
                code: "invalid-model",
                clearModelState: true
            )
            return
        }
        let activeBridge = bridge ?? BroadcastVrmRendererBridge()
        bridge = activeBridge
        let attemptGpu = Self.gpuDirectEnabled && lock.performLocked { !gpuDisabled }
        activeBridge.gpuDirectEnabled = attemptGpu
        defer {
            // A failed GPU attempt already retried this pose through readPixels.
            // Preserve the session decision even if the bridge is recreated.
            if attemptGpu && !activeBridge.gpuDirectEnabled {
                lock.performLocked {
                    gpuDisabled = true
                    if sourceState?.frame?.proven == false { sourceState?.frame = nil }
                }
            }
        }
        do {
            let result = try activeBridge.renderModel(at: modelURL, poseJSON: request.poseJSON)
            let durationMs = Self.elapsedMilliseconds(since: startedAt)
            let frame = BroadcastVrmFrame(
                result: result, generation: request.generation, sourceID: request.sourceID,
                modelKey: request.modelURI, poseRevision: request.poseRevision
            )
            guard frame.proven else {
                recordFailure(request, durationMs: durationMs, code: "invalid-alpha", clearModelState: false)
                return
            }
            lock.performLocked {
                guard isCurrent(request) else { return }
                sourceState?.rendering = pendingRequest != nil
                renderSuccessCount = Self.incrementCapped(renderSuccessCount)
                recordDuration(durationMs)
                sourceState?.frame = frame
                sourceState?.renderedPoseJSON = request.poseJSON
                sourceState?.status = result.productionCompatible ? "ready" : "degraded"
                sourceState?.modelLoaded = result.modelLoaded
                sourceState?.productionCompatible = result.productionCompatible
                sourceState?.appliedBoneCount = result.appliedBoneCount
                sourceState?.appliedExpressionCount = result.appliedExpressionCount
            }
        } catch {
            let durationMs = Self.elapsedMilliseconds(since: startedAt)
            let code = Self.failureCode(for: error)
            if Self.shouldReleaseBridge(for: error) {
                activeBridge.releaseResources()
                bridge = nil
                recordFailure(
                    request,
                    durationMs: durationMs,
                    code: code,
                    clearModelState: true
                )
            } else {
                recordFailure(
                    request,
                    durationMs: durationMs,
                    code: code,
                    clearModelState: false
                )
            }
        }
    }

    private static func shouldReleaseBridge(for error: Error) -> Bool {
        let nativeError = error as NSError
        if nativeError.domain == BroadcastVrmRendererErrorDomain &&
            nativeError.code == BroadcastVrmRendererErrorCode.transientFrame.rawValue {
            return false
        }
        return true
    }

    private func recordFailure(
        _ request: RenderRequest,
        durationMs: Int,
        code: String,
        clearModelState: Bool
    ) {
        lock.performLocked {
            guard isCurrent(request) else { return }
            sourceState?.rendering = pendingRequest != nil
            renderFailureAttemptCount = Self.incrementCapped(renderFailureAttemptCount)
            recordDuration(durationMs)
            lastFailureCode = code
            sourceState?.status = "failed"
            sourceState?.lastAttemptAt = ProcessInfo.processInfo.systemUptime
            // A failed render never proves the retained image matches any pose.
            sourceState?.renderedPoseJSON = nil
            if clearModelState {
                sourceState?.frame = nil
                sourceState?.renderedPoseJSON = nil
                sourceState?.modelLoaded = false
                sourceState?.productionCompatible = false
                sourceState?.appliedBoneCount = 0
                sourceState?.appliedExpressionCount = 0
            }
        }
    }

    private func handleMemoryPressure() {
        let event = lock.performLocked { memoryPressureSource?.data ?? [] }
        if event.contains(.warning) || event.contains(.critical) {
            purgeForMemoryPressure()
        } else if event.contains(.normal) {
            resumeAfterMemoryPressure()
        }
    }

    private func purgeForMemoryPressure() {
        lock.performLocked {
            guard !released else {
                return
            }
            gpuDisabled = true
            memoryPressureSuspended = true
            generation &+= 1
            pendingRequest = nil
            sourceState?.frame = nil
            sourceState?.rendering = false
            sourceState?.renderedPoseJSON = nil
            sourceState?.status = "loading"
            sourceState?.modelLoaded = false
            sourceState?.productionCompatible = false
            lastFailureCode = "memory-pressure"
        }
        bridge?.releaseResources()
        bridge = nil
    }

    private func resumeAfterMemoryPressure() {
        lock.performLocked {
            guard !released, memoryPressureSuspended else {
                return
            }
            memoryPressureSuspended = false
            sourceState?.lastAttemptAt = 0
            sourceState?.status = "loading"
        }
    }

    private static func localFileURL(_ rawURI: String) -> URL? {
        let trimmed = rawURI.trimmingCharacters(in: .whitespacesAndNewlines)
        if let url = URL(string: trimmed), url.isFileURL {
            return url.standardizedFileURL
        }
        if trimmed.hasPrefix("/") {
            return URL(fileURLWithPath: trimmed).standardizedFileURL
        }
        return nil
    }

    private static func isAllowedModelFile(_ url: URL) -> Bool {
        let ext = url.pathExtension.lowercased()
        guard ext == "vrm" || ext == "glb",
              let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true,
              let size = values.fileSize
        else {
            return false
        }
        return size > 0 && size <= maximumModelBytes
    }

    private func recordDuration(_ durationMs: Int) {
        lastRenderDurationMs = min(Self.maximumJavaScriptSafeInteger, max(0, durationMs))
        maxRenderDurationMs = max(maxRenderDurationMs, lastRenderDurationMs)
    }

    private static func incrementCapped(_ value: Int) -> Int {
        value >= maximumJavaScriptSafeInteger ? maximumJavaScriptSafeInteger : value + 1
    }

    private static func elapsedMilliseconds(since startedAt: TimeInterval) -> Int {
        let elapsed = max(0, (ProcessInfo.processInfo.systemUptime - startedAt) * 1_000)
        guard elapsed > 0 else {
            return 0
        }
        return max(1, Int(ceil(min(elapsed, Double(maximumJavaScriptSafeInteger)))))
    }

    private static func failureCode(for error: Error) -> String {
        let nativeError = error as NSError
        guard nativeError.domain == NSCocoaErrorDomain else {
            return "render-failure"
        }
        switch nativeError.code {
        case NSFileNoSuchFileError, NSFileReadNoSuchFileError:
            return "model-not-found"
        case NSFileReadNoPermissionError:
            return "asset-access"
        default:
            return "model-io"
        }
    }
}

private extension NSLock {
    func performLocked<T>(_ operation: () -> T) -> T {
        lock()
        defer { unlock() }
        return operation()
    }
}
