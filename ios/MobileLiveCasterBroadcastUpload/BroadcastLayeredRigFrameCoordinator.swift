import CoreGraphics
import Foundation

struct BroadcastLayeredRigLimits: Equatable {
    var outputEdge = 384
    var reducedOutputEdge = 256
    var minRenderIntervalMs: UInt64 = 66
    var reducedMinRenderIntervalMs: UInt64 = 133
    var failureRetryDelayMs: UInt64 = 3_000
    var stoppedProbeIntervalMs: UInt64 = 1_000
    var poseStaleAfterMs: UInt64 = 1_000
    var neutralReturnMs: UInt64 = 300
    var maxOutstandingFrames = 2
}

struct BroadcastLayeredRigFailure: Error, Equatable {
    let code: String
}

struct BroadcastLayeredRigPackageInspection: Equatable {
    let measure: BroadcastLayeredRigPackageMeasure
    let digest: String
}

/// Every method is called on the coordinator's serial worker only.
protocol BroadcastLayeredRigFrameBackend: AnyObject {
    func load(directory: URL, outputEdge: Int) throws
    func resizeOutput(edge: Int) throws
    func render(pose: BroadcastLayeredRigPoseValues, seconds: Double, sway: SIMD2<Double>?) throws -> CGImage
    func release()
}

struct BroadcastLayeredRigEnvironment {
    /// Monotonic milliseconds. Callable from any thread.
    var nowMs: () -> UInt64
    /// Runs `work` on the serial worker after `delayMs`.
    var schedule: (_ delayMs: UInt64, _ work: @escaping () -> Void) -> Void
    /// Remaining process memory, or 0 when it cannot be measured. Worker only.
    var availableMemoryBytes: () -> UInt64
    /// The raw pose channel value. Worker only.
    var readPoseSample: () -> Any?
    /// Worker only.
    var inspectPackage: (URL) throws -> BroadcastLayeredRigPackageInspection
    /// Worker only.
    var makeBackend: () throws -> BroadcastLayeredRigFrameBackend
}

/// An immutable published frame. The coordinator never mutates a frame after publishing it.
final class BroadcastLayeredRigPublishedFrame {
    let image: CGImage
    let edge: Int
    let poseSequence: Int64

    init(image: CGImage, edge: Int, poseSequence: Int64) {
        self.image = image
        self.edge = edge
        self.poseSequence = poseSequence
    }
}

/// Coordinator diagnostics. `asDictionary()` carries the 14 coordinator-owned keys of the 16 `sceneComposition`
/// keys; the scene selection counts are added by the compositor through `asDictionary(sourceCount:ignoredSourceCount:)`.
struct BroadcastLayeredRigEvidence: Equatable {
    var status: String
    var failureCode: String
    var renderedSourceCount: Int
    var memoryTier: BroadcastLayeredRigMemoryTier
    var outputEdge: Int
    var renderAttemptCount: Int
    var renderSuccessCount: Int
    var coalescedPoseCount: Int
    var staleDiscardCount: Int
    var outputBusySkipCount: Int
    var poseAcceptedCount: Int
    var poseRejectedCount: Int
    var poseStale: Bool
    var invalidPoseFieldCount: Int
    var generation: Int

    static let notRequired = BroadcastLayeredRigEvidence(
        status: "not-required", failureCode: "none", renderedSourceCount: 0, memoryTier: .normal, outputEdge: 0,
        renderAttemptCount: 0, renderSuccessCount: 0, coalescedPoseCount: 0, staleDiscardCount: 0,
        outputBusySkipCount: 0, poseAcceptedCount: 0, poseRejectedCount: 0, poseStale: false,
        invalidPoseFieldCount: 0, generation: 0
    )

    func asDictionary() -> [String: Any] {
        [
            "layeredRigStatus": status,
            "layeredRigFailureCode": failureCode,
            "layeredRigRenderedSourceCount": renderedSourceCount,
            "layeredRigMemoryTier": memoryTier.wireName,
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

    func asDictionary(sourceCount: Int, ignoredSourceCount: Int) -> [String: Any] {
        var dictionary = asDictionary()
        dictionary["layeredRigSourceCount"] = sourceCount
        dictionary["layeredRigIgnoredSourceCount"] = ignoredSourceCount
        return dictionary
    }
}

/// Owns the single layered-rig slot of the broadcast extension.
///
/// Public methods are callable from any thread and never wait for the worker: they only take `lock` for short,
/// pure state updates. Package I/O, decoding, GPU work, `environment` calls, and scheduling always happen outside
/// the lock. Rendering is request driven: each `frame(for:fallbackPose:)` reserves at most one worker pass.
final class BroadcastLayeredRigFrameCoordinator {
    private struct PassSnapshot {
        let generation: Int
        let slotToken: UInt64
        let bindingToken: UInt64
        let binding: BroadcastLayeredRigBinding
    }

    private struct WeakPublishedFrame {
        weak var frame: BroadcastLayeredRigPublishedFrame?
    }

    private enum LoadDecision {
        case ready(backend: BroadcastLayeredRigFrameBackend, epoch: UInt64)
        case load(epoch: UInt64)
        case skip
    }

    private let handoffID: String
    private let packagesRoot: URL?
    private let environment: BroadcastLayeredRigEnvironment
    private let limits: BroadcastLayeredRigLimits
    private let memoryPolicy: BroadcastLayeredRigMemoryPolicy
    private let lock = NSLock()

    // All fields below are guarded by `lock`.
    private var generation = 0
    private var slotToken: UInt64 = 0
    private var bindingToken: UInt64 = 0
    private var backendEpoch: UInt64 = 0
    private var binding: BroadcastLayeredRigBinding?
    private var sourceID: String?
    private var fallbackPose = BroadcastLayeredRigPoseValues.neutral
    private var published: BroadcastLayeredRigPublishedFrame?
    /// Frames that left `published` (replaced, binding switch, or release) and may still be held by a consumer.
    /// They count against `maxOutstandingFrames` until the consumer drops them.
    private var retiredFrames: [WeakPublishedFrame] = []
    private var passReserved = false
    private var lastRenderStartMs: UInt64?
    private var lastRenderedPose: BroadcastLayeredRigPoseValues?
    private var secondaryMotion = BroadcastLayeredRigSecondaryMotion()
    private var lastProbeMs: UInt64?
    private var backend: BroadcastLayeredRigFrameBackend?
    private var backendBinding: BroadcastLayeredRigBinding?
    private var loadedEdge = 0
    private var failureCode: String?
    private var failedAtMs: UInt64?
    private var pressureLevel = BroadcastLayeredRigMemoryPressureLevel.normal
    private var lastAvailableBytes: UInt64 = 0
    private var tracker: BroadcastLayeredRigMemoryTierTracker
    private var receiver: BroadcastLayeredRigPoseReceiver
    private var poseStale = false
    private var renderAttemptCount = 0
    private var renderSuccessCount = 0
    private var coalescedPoseCount = 0
    private var staleDiscardCount = 0
    private var outputBusySkipCount = 0

    init(
        handoffID: String, packagesRoot: URL?, environment: BroadcastLayeredRigEnvironment,
        limits: BroadcastLayeredRigLimits = .init(), memoryPolicy: BroadcastLayeredRigMemoryPolicy = .init()
    ) {
        self.handoffID = handoffID
        self.packagesRoot = packagesRoot
        self.environment = environment
        self.limits = limits
        self.memoryPolicy = memoryPolicy
        tracker = BroadcastLayeredRigMemoryTierTracker(policy: memoryPolicy)
        receiver = Self.makeReceiver(handoffID: handoffID, limits: limits)
    }

    // MARK: - Public API (any thread, never blocks on the worker)

    func activate(binding newBinding: BroadcastLayeredRigBinding?, sourceID newSourceID: String?) {
        let released: BroadcastLayeredRigFrameBackend? = locked {
            let bindingChanged = newBinding != binding
            let sameSource = newSourceID.map { sourceID?.utf8.elementsEqual($0.utf8) ?? false } ?? (sourceID == nil)
            guard bindingChanged || !sameSource else { return nil }
            // A different source can share its model with the previous source but owns a new playback.
            slotToken &+= 1
            passReserved = false
            binding = newBinding
            sourceID = newSourceID
            resetPlaybackLocked()
            guard bindingChanged else { return nil }
            bindingToken &+= 1
            failureCode = nil
            failedAtMs = nil
            if newBinding == nil { return detachBackendLocked() }
            // Invalidate an in-flight load even if its binding is activated again before it finishes.
            if backend == nil { backendEpoch &+= 1 }
            return nil
        }
        if let released {
            environment.schedule(0) { released.release() }
        }
    }

    func frame(
        for requested: BroadcastLayeredRigBinding, fallbackPose pose: BroadcastLayeredRigPoseValues
    ) -> BroadcastLayeredRigPublishedFrame? {
        let now = environment.nowMs()
        var reservation: (delay: UInt64, snapshot: PassSnapshot)?
        let frame: BroadcastLayeredRigPublishedFrame? = locked {
            guard let current = binding, current == requested else { return nil }
            fallbackPose = pose
            if passReserved {
                coalescedPoseCount += 1
            } else {
                passReserved = true
                reservation = (
                    reservationDelayLocked(now: now),
                    PassSnapshot(generation: generation, slotToken: slotToken, bindingToken: bindingToken, binding: current)
                )
            }
            return published
        }
        if let reservation {
            environment.schedule(reservation.delay) { [weak self] in self?.runPass(reservation.snapshot) }
        }
        return frame
    }

    func handleMemoryPressure(_ level: BroadcastLayeredRigMemoryPressureLevel) {
        let now = environment.nowMs()
        let released: BroadcastLayeredRigFrameBackend? = locked {
            pressureLevel = level
            return updateTierLocked(availableBytes: lastAvailableBytes, now: now)
        }
        if let released {
            environment.schedule(0) { released.release() }
        }
    }

    func evidence() -> BroadcastLayeredRigEvidence {
        locked {
            let status: String
            if binding == nil {
                status = "not-required"
            } else if failureCode != nil {
                status = "failed"
            } else if published != nil {
                status = "ready"
            } else {
                status = "loading"
            }
            return BroadcastLayeredRigEvidence(
                status: status,
                failureCode: binding == nil ? "none" : (failureCode ?? "none"),
                renderedSourceCount: published == nil ? 0 : 1,
                memoryTier: tracker.tier,
                outputEdge: backend == nil ? 0 : loadedEdge,
                renderAttemptCount: renderAttemptCount,
                renderSuccessCount: renderSuccessCount,
                coalescedPoseCount: coalescedPoseCount,
                staleDiscardCount: staleDiscardCount,
                outputBusySkipCount: outputBusySkipCount,
                poseAcceptedCount: receiver.acceptedCount,
                poseRejectedCount: receiver.rejectedCount,
                poseStale: poseStale,
                invalidPoseFieldCount: receiver.invalidPoseFieldCount,
                generation: generation
            )
        }
    }

    func releaseResources() {
        let released: BroadcastLayeredRigFrameBackend? = locked {
            generation += 1
            slotToken &+= 1
            passReserved = false
            binding = nil
            sourceID = nil
            resetPlaybackLocked()
            failureCode = nil
            failedAtMs = nil
            poseStale = false
            renderAttemptCount = 0
            renderSuccessCount = 0
            coalescedPoseCount = 0
            staleDiscardCount = 0
            outputBusySkipCount = 0
            receiver = Self.makeReceiver(handoffID: handoffID, limits: limits)
            return detachBackendLocked()
        }
        if let released {
            environment.schedule(0) { released.release() }
        }
    }

    // MARK: - Worker pass

    private func runPass(_ snapshot: PassSnapshot) {
        guard locked({
            guard isCurrentLocked(snapshot) else { return false }
            passReserved = false
            return true
        }) else { return }

        // Memory: measure, then update the tier. A transition to `stopped` releases the backend here.
        let memoryNow = environment.nowMs()
        let available = environment.availableMemoryBytes()
        let (canProceed, stoppedBackend): (Bool, BroadcastLayeredRigFrameBackend?) = locked {
            guard isCurrentLocked(snapshot) else { return (false, nil) }
            lastProbeMs = memoryNow
            lastAvailableBytes = available
            let released = updateTierLocked(availableBytes: available, now: memoryNow)
            if tracker.tier == .stopped {
                failureCode = Self.stoppedCode
                return (false, released)
            }
            return (true, released)
        }
        stoppedBackend?.release()
        guard canProceed else { return }

        // Load when this slot has no backend yet.
        let decision: (LoadDecision, BroadcastLayeredRigFrameBackend?) = locked {
            decideLoadLocked(snapshot, now: memoryNow)
        }
        decision.1?.release()
        let activeBackend: BroadcastLayeredRigFrameBackend
        let epoch: UInt64
        switch decision.0 {
        case .skip:
            return
        case let .ready(backend, readyEpoch):
            activeBackend = backend
            epoch = readyEpoch
        case let .load(loadEpoch):
            guard let loadedBackend = performLoad(snapshot, epoch: loadEpoch, availableBytes: available) else { return }
            activeBackend = loadedBackend
            epoch = loadEpoch
        }

        // Resize when entering or leaving the reduced tier. Never after a stop.
        let resizeEdge: Int? = locked {
            guard isCurrentLocked(snapshot), backendEpoch == epoch, tracker.tier < .stopped else { return nil }
            let desired = desiredEdgeLocked()
            return desired == loadedEdge ? nil : desired
        }
        if let resizeEdge {
            do {
                try activeBackend.resizeOutput(edge: resizeEdge)
            } catch {
                handleRenderFailure(snapshot, epoch: epoch, error: error, now: environment.nowMs())
                return
            }
            locked {
                // A source change can keep this backend. Record its actual output size even
                // when the old source's pass can no longer publish.
                guard backendEpoch == epoch, backendBinding == snapshot.binding else { return }
                loadedEdge = resizeEdge
            }
        }

        // Pose: the channel is read on the worker only.
        let rawSample = environment.readPoseSample()
        let now = environment.nowMs()
        var reschedule: UInt64?
        let plan: (pose: BroadcastLayeredRigPoseValues, edge: Int, motion: BroadcastLayeredRigSecondaryMotion)? = locked {
            guard isCurrentLocked(snapshot), backendEpoch == epoch, tracker.tier < .stopped else { return nil }
            _ = receiver.offer(rawSample, nowMs: now)
            let resolved = receiver.resolve(activeSourceID: sourceID, fallback: fallbackPose, nowMs: now)
            poseStale = resolved.stale
            let motion = secondaryMotion.advanced(
                yaw: resolved.pose.headYaw, pitch: resolved.pose.headPitch, roll: resolved.pose.headRoll,
                nowUs: Double(now) * 1_000
            )
            if let published, published.edge == loadedEdge, lastRenderedPose == resolved.pose,
               resolved.pose.breathing == 0, motion.settled, secondaryMotion.settled,
               motion.sway == secondaryMotion.sway {
                return nil
            }
            if outstandingFrameCountLocked() >= limits.maxOutstandingFrames {
                outputBusySkipCount += 1
                return nil
            }
            let interval = renderIntervalLocked()
            if let last = lastRenderStartMs, now >= last, now - last < interval {
                if !passReserved {
                    passReserved = true
                    reschedule = interval - (now - last)
                }
                return nil
            }
            lastRenderStartMs = now
            renderAttemptCount += 1
            return (resolved.pose, loadedEdge, motion)
        }
        if let reschedule {
            environment.schedule(reschedule) { [weak self] in self?.runPass(snapshot) }
        }
        guard let plan else { return }

        let image: CGImage
        do {
            image = try activeBackend.render(pose: plan.pose, seconds: Double(now) / 1000, sway: plan.motion.sway)
        } catch {
            // C-7: the retry backoff counts from when the failure is known, not from when the render started.
            handleRenderFailure(snapshot, epoch: epoch, error: error, now: environment.nowMs())
            return
        }

        locked {
            guard isCurrentLocked(snapshot), backendEpoch == epoch, loadedEdge == plan.edge else {
                staleDiscardCount += 1
                return
            }
            let frame = BroadcastLayeredRigPublishedFrame(image: image, edge: plan.edge, poseSequence: receiver.lastSequence)
            retirePublishedLocked()
            published = frame
            lastRenderedPose = plan.pose
            secondaryMotion = plan.motion
            renderSuccessCount += 1
            failureCode = nil
            failedAtMs = nil
        }
    }

    private func retirePublishedLocked() {
        if let published {
            retiredFrames.append(WeakPublishedFrame(frame: published))
        }
        published = nil
        retiredFrames.removeAll { $0.frame == nil }
    }

    private func resetPlaybackLocked() {
        retirePublishedLocked()
        lastRenderedPose = nil
        secondaryMotion = BroadcastLayeredRigSecondaryMotion()
    }

    /// The published frame plus every retired frame a consumer still holds.
    private func outstandingFrameCountLocked() -> Int {
        retiredFrames.removeAll { $0.frame == nil }
        return retiredFrames.count + (published == nil ? 0 : 1)
    }

    private func performLoad(
        _ snapshot: PassSnapshot, epoch: UInt64, availableBytes: UInt64
    ) -> BroadcastLayeredRigFrameBackend? {
        var created: BroadcastLayeredRigFrameBackend?
        do {
            guard let packagesRoot,
                  let directory = BroadcastLayeredRigPackageReferencePolicy.resolve(
                      packageID: snapshot.binding.packageID, packagesRoot: packagesRoot
                  ) else {
                throw BroadcastLayeredRigFailure(code: BroadcastLayeredRigSourcePayload.packageDirectoryError)
            }
            let inspection: BroadcastLayeredRigPackageInspection
            do {
                inspection = try environment.inspectPackage(directory)
            } catch {
                throw Self.loadFailure(error)
            }
            if let expected = snapshot.binding.packageHash, expected != inspection.digest {
                throw BroadcastLayeredRigFailure(code: "E_RIG_PACKAGE_HASH_MISMATCH")
            }
            let estimate = memoryPolicy.estimate(inspection.measure, outputEdge: limits.outputEdge)
            guard memoryPolicy.admits(estimateBytes: estimate.estimateBytes, availableBytes: availableBytes) else {
                throw BroadcastLayeredRigFailure(code: "E_RIG_MEMORY_BUDGET")
            }
            let backend: BroadcastLayeredRigFrameBackend
            do {
                backend = try environment.makeBackend()
            } catch let failure as BroadcastLayeredRigFailure {
                throw failure
            } catch {
                throw BroadcastLayeredRigFailure(code: "E_RIG_GPU_UNSUPPORTED")
            }
            created = backend
            do {
                try backend.load(directory: directory, outputEdge: limits.outputEdge)
            } catch {
                throw Self.loadFailure(error)
            }
        } catch {
            created?.release()
            let code = (error as? BroadcastLayeredRigFailure)?.code ?? "E_RIG_LOAD_IO"
            let now = environment.nowMs()
            locked {
                guard canCompleteLoadLocked(snapshot, epoch: epoch) else { return }
                failureCode = code
                failedAtMs = now
            }
            return nil
        }

        guard let backend = created else { return nil }
        let currentSlot: Bool? = locked {
            // A source switch can reuse this backend. Only the current source's pass may render.
            guard canCompleteLoadLocked(snapshot, epoch: epoch) else { return nil }
            self.backend = backend
            backendBinding = snapshot.binding
            loadedEdge = limits.outputEdge
            return isCurrentLocked(snapshot)
        }
        guard let currentSlot else {
            backend.release()
            return nil
        }
        return currentSlot ? backend : nil
    }

    private func handleRenderFailure(_ snapshot: PassSnapshot, epoch: UInt64, error: Error, now: UInt64) {
        let code = (error as? BroadcastLayeredRigFailure)?.code ?? "E_RIG_GPU_FAILED"
        let released: BroadcastLayeredRigFrameBackend? = locked {
            // A source switch keeps the binding's backend and its failure backoff.
            guard generation == snapshot.generation, bindingToken == snapshot.bindingToken,
                  backendEpoch == epoch, backendBinding == snapshot.binding else {
                staleDiscardCount += 1
                return nil
            }
            failureCode = code
            failedAtMs = now
            return detachBackendLocked()
        }
        released?.release()
    }

    // MARK: - Locked helpers (called with `lock` held; pure state only)

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    private func isCurrentLocked(_ snapshot: PassSnapshot) -> Bool {
        generation == snapshot.generation && slotToken == snapshot.slotToken && binding == snapshot.binding
    }

    private func canCompleteLoadLocked(_ snapshot: PassSnapshot, epoch: UInt64) -> Bool {
        generation == snapshot.generation && binding == snapshot.binding &&
            backendEpoch == epoch && backend == nil && tracker.tier < .stopped
    }

    private func renderIntervalLocked() -> UInt64 {
        tracker.tier == .reduced ? limits.reducedMinRenderIntervalMs : limits.minRenderIntervalMs
    }

    private func desiredEdgeLocked() -> Int {
        tracker.tier == .reduced ? limits.reducedOutputEdge : limits.outputEdge
    }

    private func reservationDelayLocked(now: UInt64) -> UInt64 {
        if tracker.tier == .stopped {
            guard let last = lastProbeMs, now >= last else { return 0 }
            let elapsed = now - last
            return elapsed >= limits.stoppedProbeIntervalMs ? 0 : limits.stoppedProbeIntervalMs - elapsed
        }
        guard let last = lastRenderStartMs, now >= last else { return 0 }
        let elapsed = now - last
        let interval = renderIntervalLocked()
        return elapsed >= interval ? 0 : interval - elapsed
    }

    /// Drops the backend reference and invalidates in-flight work. The caller releases the returned backend
    /// on the worker.
    private func detachBackendLocked() -> BroadcastLayeredRigFrameBackend? {
        backendEpoch &+= 1
        resetPlaybackLocked()
        let detached = backend
        backend = nil
        backendBinding = nil
        loadedEdge = 0
        return detached
    }

    /// Returns a backend to release when this update stops the rig.
    private func updateTierLocked(availableBytes: UInt64, now: UInt64) -> BroadcastLayeredRigFrameBackend? {
        let before = tracker.tier
        let after = tracker.update(level: pressureLevel, availableBytes: availableBytes, nowMs: now)
        guard after == .stopped, before != .stopped else { return nil }
        if binding != nil { failureCode = Self.stoppedCode }
        return detachBackendLocked()
    }

    private func decideLoadLocked(
        _ snapshot: PassSnapshot, now: UInt64
    ) -> (LoadDecision, BroadcastLayeredRigFrameBackend?) {
        guard isCurrentLocked(snapshot), tracker.tier < .stopped else { return (.skip, nil) }
        var stale: BroadcastLayeredRigFrameBackend?
        if let backend {
            if backendBinding == snapshot.binding {
                return (.ready(backend: backend, epoch: backendEpoch), nil)
            }
            stale = detachBackendLocked()
        }
        if tracker.tier != .normal {
            failureCode = "E_RIG_MEMORY_LOAD_SUSPENDED"
            return (.skip, stale)
        }
        if let failedAtMs, now < failedAtMs || now - failedAtMs < limits.failureRetryDelayMs {
            return (.skip, stale)
        }
        return (.load(epoch: backendEpoch), stale)
    }

    private static let stoppedCode = "E_RIG_MEMORY_STOPPED"

    private static func loadFailure(_ error: Error) -> BroadcastLayeredRigFailure {
        (error as? BroadcastLayeredRigFailure) ?? BroadcastLayeredRigFailure(code: "E_RIG_LOAD_IO")
    }

    private static func makeReceiver(handoffID: String, limits: BroadcastLayeredRigLimits) -> BroadcastLayeredRigPoseReceiver {
        BroadcastLayeredRigPoseReceiver(
            handoffID: handoffID, staleAfterMs: limits.poseStaleAfterMs, neutralReturnMs: limits.neutralReturnMs
        )
    }
}

enum BroadcastLayeredRigPlacement {
    /// Fits a `sourceWidth × sourceHeight` frame inside `rect`, keeping its aspect ratio and centring it.
    static func containRect(sourceWidth: Int, sourceHeight: Int, in rect: CGRect) -> CGRect? {
        guard sourceWidth > 0, sourceHeight > 0,
              rect.origin.x.isFinite, rect.origin.y.isFinite, rect.width.isFinite, rect.height.isFinite,
              rect.width > 0, rect.height > 0 else {
            return nil
        }
        let width = CGFloat(sourceWidth)
        let height = CGFloat(sourceHeight)
        let size: CGSize
        if rect.width * height >= rect.height * width {
            size = CGSize(width: rect.height * width / height, height: rect.height)
        } else {
            size = CGSize(width: rect.width, height: rect.width * height / width)
        }
        return CGRect(
            x: rect.minX + (rect.width - size.width) / 2,
            y: rect.minY + (rect.height - size.height) / 2,
            width: size.width, height: size.height
        )
    }
}
