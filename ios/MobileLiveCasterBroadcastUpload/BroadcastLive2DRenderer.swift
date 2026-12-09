import CoreGraphics
import Dispatch
import Foundation
import os

struct BroadcastLive2DRenderLimits: Equatable {
    var width = 512
    var height = 768
    var maxSourceCount = 1
    var maxSourceStateCount = 2
    var maxPendingRequestCount = 2
    var minRenderInterval: TimeInterval = 0.18
    var failureRetryInterval: TimeInterval = 3
    var maxPoseBytes = 256 * 1024
}

enum BroadcastLive2DMemoryPressureLevel {
    case normal, warning, critical
}

struct BroadcastLive2DRendererEnvironment {
    var now: () -> TimeInterval
    // Enqueues work asynchronously on a serial executor.
    var executeAfter: (TimeInterval, @escaping () -> Void) -> Void
    var availableMemoryBytes: () -> UInt64

    private static let renderQueue = DispatchQueue(label: "MobileLiveCaster.broadcast.live2d-render", qos: .utility)

    static let live = Self(
        now: { ProcessInfo.processInfo.systemUptime },
        executeAfter: { delay, work in
            let item = DispatchWorkItem(block: work)
            if delay == 0 {
                renderQueue.async(execute: item)
            } else {
                renderQueue.asyncAfter(deadline: .now() + delay, execute: item)
            }
        },
        availableMemoryBytes: {
            #if os(iOS)
            return UInt64(os_proc_available_memory())
            #else
            return 0
            #endif
        }
    )
}

final class BroadcastLive2DRenderer {
    private final class SourceState {
        let modelURI: String
        // A frame and its success belong to the backend that drew them; a different backend starts a new state.
        let backendName: String
        var requestedPose: String?
        var published: (pose: String, outcome: BroadcastLive2DRenderOutcome)?
        var failedAt: TimeInterval?

        init(modelURI: String, backendName: String) {
            self.modelURI = modelURI
            self.backendName = backendName
        }
    }

    private struct PendingRender {
        let sourceID: String
        let state: SourceState
        let pose: String?
        let factory: BroadcastLive2DRenderBackendFactory
    }

    // Shared with cleanup callbacks that can outlive the renderer. Executor access only.
    private final class BackendSlot {
        var active: (name: String, modelURI: String, backend: BroadcastLive2DRenderBackend)?

        func destroy() {
            let backend = active?.backend
            active = nil
            backend?.destroy()
        }
    }

    private let resolver: BroadcastLive2DBackendResolving?
    private let limits: BroadcastLive2DRenderLimits
    private let memoryPolicy: BroadcastLive2DMemoryPolicy
    private let environment: BroadcastLive2DRendererEnvironment
    private let backend = BackendSlot()
    private let lock = NSLock()

    private var sources: [String: SourceState] = [:]
    private var recency: [String] = []
    private var pending: [PendingRender] = []
    private var inFlight: PendingRender?
    private var workerScheduled = false
    private var generation = 0
    private var released = false
    private var pressure: BroadcastLive2DMemoryPressureLevel = .normal
    private var purgedAt: TimeInterval?
    private var lastRenderCompletedAt: TimeInterval?
    private var counters = BroadcastLive2DRendererEvidence()

    init(
        resolver: BroadcastLive2DBackendResolving?,
        limits: BroadcastLive2DRenderLimits = .init(),
        memoryPolicy: BroadcastLive2DMemoryPolicy = .init(),
        environment: BroadcastLive2DRendererEnvironment = .live
    ) {
        self.resolver = resolver
        self.limits = limits
        self.memoryPolicy = memoryPolicy
        self.environment = environment
    }

    deinit {
        releaseResources()
    }

    func canRender(modelURI: String) -> Bool {
        let uri = modelURI.trimmingCharacters(in: .whitespacesAndNewlines)
        return factory(for: uri) != nil
    }

    func frame(sourceID: String, modelURI: String, poseJSON: String) -> CGImage? {
        let id = sourceID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return nil }
        let uri = modelURI.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let factory = factory(for: uri) else {
            withLock { evictSource(id) }
            return nil
        }

        let trimmed = poseJSON.trimmingCharacters(in: .whitespacesAndNewlines)
        let pose = trimmed.utf8.count <= limits.maxPoseBytes ? trimmed : nil
        return withLock {
            let time = environment.now()
            guard !released, pressure != .critical,
                  retryIsDue(since: purgedAt, at: time),
                  limits.maxSourceStateCount > 0, limits.maxPendingRequestCount > 0 else { return nil }
            purgedAt = nil

            let previous = sources[id]
            let state: SourceState
            if let previous, previous.modelURI == uri, previous.backendName == factory.backendName {
                state = previous
            } else {
                state = SourceState(modelURI: uri, backendName: factory.backendName)
                sources[id] = state
            }
            recency.removeAll { $0 == id }
            recency.append(id)
            if recency.count > limits.maxSourceStateCount, let oldest = recency.first {
                evictSource(oldest)
            }
            state.requestedPose = pose
            guard retryIsDue(since: state.failedAt, at: time) else { return nil }
            state.failedAt = nil

            let running = inFlight.flatMap { $0.state === state ? $0 : nil }
            let isPublished = state.published.map { $0.pose == pose } ?? false
            let needsRender = running.map { $0.pose != pose } ?? !isPublished
            let index = pending.firstIndex { $0.sourceID == id }
            if needsRender {
                let request = PendingRender(sourceID: id, state: state, pose: pose, factory: factory)
                if let index {
                    if pending[index].state !== state || pending[index].pose != pose {
                        pending[index] = request
                        counters.coalescedRequestCount += 1
                    }
                } else {
                    if pending.count == limits.maxPendingRequestCount { pending.removeFirst() }
                    pending.append(request)
                }
                scheduleWorker()
            } else if let index {
                pending.remove(at: index)
            }
            return state.published?.outcome.image
        }
    }

    func evidence(for references: [BroadcastLive2DSourceReference]) -> BroadcastLive2DRendererEvidence {
        guard !references.isEmpty else {
            return BroadcastLive2DRendererEvidence(status: "not-required")
        }
        let inputs = references.map { reference in
            let uri = reference.modelURI.trimmingCharacters(in: .whitespacesAndNewlines)
            let id = reference.id.trimmingCharacters(in: .whitespacesAndNewlines)
            return (id: id, uri: uri, backendName: factory(for: uri)?.backendName)
        }
        return withLock {
            var result = counters
            result.backendAvailable = inputs.contains { $0.backendName != nil }
            result.backend = inputs.lazy.compactMap(\.backendName).first ?? "none"
            result.renderFailureCount = max(0, inputs.count - limits.maxSourceCount)
            let suspended = pressure == .critical || purgedAt != nil
            for input in inputs where input.backendName != nil {
                if suspended {
                    result.renderFailureCount += 1
                    continue
                }
                guard let state = sources[input.id], state.modelURI == input.uri,
                      state.backendName == input.backendName else { continue }
                if state.failedAt != nil { result.renderFailureCount += 1 }
                guard let published = state.published else { continue }
                result.modelLoadedCount += 1
                guard published.pose == state.requestedPose else { continue }
                result.renderedSourceCount += 1
                result.renderedPixelCount += published.outcome.visiblePixelCount
                if published.outcome.appliedParameterCount > 0 { result.poseAppliedSourceCount += 1 }
            }
            result.renderMissingCount = inputs.count - result.renderedSourceCount
            if result.renderFailureCount > 0 {
                result.status = "failed"
            } else if !result.backendAvailable {
                result.status = "unavailable"
            } else {
                result.status = result.renderMissingCount == 0 ? "ready" : "loading"
            }
            return result
        }
    }

    func handleMemoryPressure(_ level: BroadcastLive2DMemoryPressureLevel) {
        withLock {
            guard !released else { return }
            let wasCritical = pressure == .critical
            pressure = level
            if level == .critical && !wasCritical {
                purge(at: environment.now())
                enqueueBackendDestruction()
            }
        }
    }

    func releaseResources() {
        withLock {
            guard !released else { return }
            released = true
            invalidateSources()
            enqueueBackendDestruction()
        }
    }

    private func factory(for uri: String) -> BroadcastLive2DRenderBackendFactory? {
        uri.isEmpty ? nil : resolver?.factory(forModelURI: uri)
    }

    private func withLock<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    private func retryIsDue(since failedAt: TimeInterval?, at time: TimeInterval) -> Bool {
        guard let failedAt else { return true }
        let elapsed = time - failedAt
        return elapsed < 0 || elapsed >= limits.failureRetryInterval
    }

    private func evictSource(_ id: String) {
        sources.removeValue(forKey: id)
        recency.removeAll { $0 == id }
        pending.removeAll { $0.sourceID == id }
    }

    private func invalidateSources() {
        generation &+= 1
        pending.removeAll()
        sources.removeAll()
        recency.removeAll()
    }

    private func purge(at time: TimeInterval) {
        invalidateSources()
        purgedAt = time
        counters.lastFailureCode = "memory-pressure"
    }

    private func enqueueBackendDestruction() {
        // Submit before unlocking, so later reservations follow cleanup on this executor.
        environment.executeAfter(0) { [backend] in backend.destroy() }
    }

    private func scheduleWorker() {
        guard !workerScheduled, !pending.isEmpty else { return }
        let elapsed = lastRenderCompletedAt.map { environment.now() - $0 } ?? .infinity
        let delay = elapsed < 0 ? 0 : max(0, limits.minRenderInterval - elapsed)
        let scheduledGeneration = generation
        workerScheduled = true
        environment.executeAfter(delay) { [weak self] in
            self?.runWorker(generation: scheduledGeneration)
        }
    }

    private func runWorker(generation scheduledGeneration: Int) {
        defer {
            withLock {
                lastRenderCompletedAt = environment.now()
                inFlight = nil
                workerScheduled = false
                scheduleWorker()
            }
        }
        let next: PendingRender? = withLock {
            guard scheduledGeneration == generation, !pending.isEmpty else { return nil }
            let request = pending.removeFirst()
            inFlight = request
            return request
        }
        guard let next else { return }
        let lowMemory = memoryPolicy.shouldPurge(level: .normal, availableBytes: environment.availableMemoryBytes())
        let startedAt = environment.now()
        let decision = withLock { () -> (render: Bool, purge: Bool) in
            guard isCurrent(next, generation: scheduledGeneration) else { return (false, false) }
            if lowMemory {
                purge(at: startedAt)
                return (false, true)
            }
            counters.renderAttemptCount += 1
            if next.pose == nil {
                recordFailure(next, at: startedAt, code: "invalid-input")
                return (false, false)
            }
            return (true, false)
        }
        if decision.purge { backend.destroy() }
        guard decision.render, let pose = next.pose else { return }

        let request = BroadcastLive2DRenderRequest(
            sourceID: next.sourceID, modelURI: next.state.modelURI, poseJSON: pose,
            width: limits.width, height: limits.height
        )
        do {
            let active = try backendFor(next)
            guard withLock({ isCurrent(next, generation: scheduledGeneration) }) else {
                backend.destroy()
                return
            }
            let outcome = try active.render(request)
            let completedAt = environment.now()
            withLock {
                guard isCurrent(next, generation: scheduledGeneration) else { return }
                counters.renderSuccessCount += 1
                recordDuration(completedAt - startedAt)
                next.state.published = (pose, outcome)
            }
        } catch {
            let completedAt = environment.now()
            backend.destroy()
            withLock {
                guard isCurrent(next, generation: scheduledGeneration) else { return }
                recordDuration(completedAt - startedAt)
                recordFailure(next, at: completedAt, code: BroadcastLive2DRenderError.failureCode(for: error))
            }
        }
    }

    private func isCurrent(_ request: PendingRender, generation scheduledGeneration: Int) -> Bool {
        scheduledGeneration == generation && sources[request.sourceID] === request.state
    }

    private func backendFor(_ request: PendingRender) throws -> BroadcastLive2DRenderBackend {
        let name = request.factory.backendName
        let uri = request.state.modelURI
        if let active = backend.active, active.name == name, active.modelURI == uri {
            return active.backend
        }
        backend.destroy()
        let replacement = try request.factory.create()
        backend.active = (name, uri, replacement)
        return replacement
    }

    private func recordFailure(_ request: PendingRender, at time: TimeInterval, code: String) {
        request.state.published = nil
        request.state.failedAt = time
        pending.removeAll { $0.state === request.state }
        counters.lastFailureCode = code
    }

    private func recordDuration(_ seconds: TimeInterval) {
        let milliseconds = max(0, seconds * 1_000)
        let duration = milliseconds < Double(Int.max) ? Int(milliseconds) : Int.max
        counters.lastRenderDurationMs = duration
        counters.maxRenderDurationMs = max(counters.maxRenderDurationMs, duration)
    }
}
