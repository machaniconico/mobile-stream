import Foundation

enum BroadcastSampleIngressKind: Equatable {
    case video
    case appAudio
    case microphoneAudio

    fileprivate var isVideo: Bool {
        self == .video
    }
}

struct BroadcastSampleIngressSnapshot: Equatable {
    let acceptingSamples: Bool
    let generation: UInt64
    let pendingVideoSamples: Int
    let pendingAudioSamples: Int
    let maxPendingAudioSamples: Int
    let droppedVideoSamples: Int
    let droppedAudioSamples: Int
    let copyFailureCount: Int
    let drainScheduled: Bool
}

struct BroadcastSampleIngressDelivery<Element> {
    let generation: UInt64
    let sequence: UInt64
    let kind: BroadcastSampleIngressKind
    let payload: Element
}

struct BroadcastSampleIngressEnqueueResult {
    let accepted: Bool
    let copyFailed: Bool
    let shouldScheduleDrain: Bool
    let generation: UInt64
    let snapshot: BroadcastSampleIngressSnapshot
}

struct BroadcastSampleIngressDrainContinuation {
    let shouldScheduleDrain: Bool
    let generation: UInt64
    let snapshot: BroadcastSampleIngressSnapshot
}

struct BroadcastSampleIngressBuffer<Element> {
    private static var maxAudioDequeuesWhileVideoPending: Int { 2 }

    private let maxPendingAudioSamples: Int
    private var acceptingSamples = false
    private var canResume = false
    private var generation: UInt64 = 0
    private var nextSequence: UInt64 = 0
    private var pendingVideo: BroadcastSampleIngressDelivery<Element>?
    private var audioStorage: [BroadcastSampleIngressDelivery<Element>?]
    private var audioHead = 0
    private var audioCount = 0
    private var audioDequeuesSinceVideo = 0
    private var droppedVideoSamples = 0
    private var droppedAudioSamples = 0
    private var copyFailureCount = 0
    private var drainScheduled = false

    init(maxPendingAudioSamples: Int = 24) {
        precondition(maxPendingAudioSamples > 0)
        self.maxPendingAudioSamples = maxPendingAudioSamples
        audioStorage = Array(repeating: nil, count: maxPendingAudioSamples)
    }

    var snapshot: BroadcastSampleIngressSnapshot {
        BroadcastSampleIngressSnapshot(
            acceptingSamples: acceptingSamples,
            generation: generation,
            pendingVideoSamples: pendingVideo == nil ? 0 : 1,
            pendingAudioSamples: audioCount,
            maxPendingAudioSamples: maxPendingAudioSamples,
            droppedVideoSamples: droppedVideoSamples,
            droppedAudioSamples: droppedAudioSamples,
            copyFailureCount: copyFailureCount,
            drainScheduled: drainScheduled
        )
    }

    mutating func start() -> BroadcastSampleIngressSnapshot {
        generation &+= 1
        nextSequence = 0
        audioDequeuesSinceVideo = 0
        clearPendingSamples()
        droppedVideoSamples = 0
        droppedAudioSamples = 0
        copyFailureCount = 0
        drainScheduled = false
        acceptingSamples = true
        canResume = false
        return snapshot
    }

    mutating func pauseAndDiscard() -> BroadcastSampleIngressSnapshot {
        guard acceptingSamples else {
            return snapshot
        }
        acceptingSamples = false
        canResume = true
        discardPendingSamples()
        generation &+= 1
        drainScheduled = false
        return snapshot
    }

    mutating func resume() -> BroadcastSampleIngressSnapshot {
        guard canResume else {
            return snapshot
        }
        acceptingSamples = true
        canResume = false
        return snapshot
    }

    mutating func stopAndDiscard() -> BroadcastSampleIngressSnapshot {
        acceptingSamples = false
        canResume = false
        discardPendingSamples()
        generation &+= 1
        drainScheduled = false
        return snapshot
    }

    mutating func enqueue(
        kind: BroadcastSampleIngressKind,
        makePayload: () -> Element?
    ) -> BroadcastSampleIngressEnqueueResult {
        guard acceptingSamples else {
            recordDrop(for: kind)
            return enqueueResult(accepted: false, copyFailed: false, shouldScheduleDrain: false)
        }

        guard let payload = makePayload() else {
            copyFailureCount += 1
            recordDrop(for: kind)
            let shouldScheduleDrain = markDrainScheduledIfNeeded()
            return enqueueResult(
                accepted: false,
                copyFailed: true,
                shouldScheduleDrain: shouldScheduleDrain
            )
        }

        nextSequence &+= 1
        let delivery = BroadcastSampleIngressDelivery(
            generation: generation,
            sequence: nextSequence,
            kind: kind,
            payload: payload
        )
        if kind.isVideo {
            if pendingVideo != nil {
                droppedVideoSamples += 1
            }
            pendingVideo = delivery
        } else {
            appendAudio(delivery)
        }

        let shouldScheduleDrain = markDrainScheduledIfNeeded()
        return enqueueResult(
            accepted: true,
            copyFailed: false,
            shouldScheduleDrain: shouldScheduleDrain
        )
    }

    func isCurrentDrain(generation expectedGeneration: UInt64) -> Bool {
        generation == expectedGeneration && drainScheduled
    }

    mutating func dequeue() -> BroadcastSampleIngressDelivery<Element>? {
        let nextAudio = oldestAudio
        switch (pendingVideo, nextAudio) {
        case (.none, .none):
            return nil
        case (.some(let video), .none):
            pendingVideo = nil
            audioDequeuesSinceVideo = 0
            return video
        case (.none, .some):
            audioDequeuesSinceVideo = 0
            return popOldestAudio()
        case (.some(let video), .some(let audio)):
            if
                video.sequence < audio.sequence ||
                audioDequeuesSinceVideo >= Self.maxAudioDequeuesWhileVideoPending
            {
                pendingVideo = nil
                audioDequeuesSinceVideo = 0
                return video
            }
            return popOldestAudioAndRecordFairness()
        }
    }

    mutating func completeDrainPass(
        generation expectedGeneration: UInt64
    ) -> BroadcastSampleIngressDrainContinuation? {
        guard generation == expectedGeneration else {
            return nil
        }
        let shouldContinue = pendingVideo != nil || audioCount > 0
        if !shouldContinue {
            drainScheduled = false
        }
        return BroadcastSampleIngressDrainContinuation(
            shouldScheduleDrain: shouldContinue,
            generation: generation,
            snapshot: snapshot
        )
    }

    private var oldestAudio: BroadcastSampleIngressDelivery<Element>? {
        guard audioCount > 0 else {
            return nil
        }
        return audioStorage[audioHead]
    }

    private mutating func appendAudio(_ delivery: BroadcastSampleIngressDelivery<Element>) {
        if audioCount == maxPendingAudioSamples {
            audioStorage[audioHead] = nil
            audioHead = (audioHead + 1) % maxPendingAudioSamples
            audioCount -= 1
            droppedAudioSamples += 1
        }
        let tail = (audioHead + audioCount) % maxPendingAudioSamples
        audioStorage[tail] = delivery
        audioCount += 1
    }

    private mutating func popOldestAudio() -> BroadcastSampleIngressDelivery<Element>? {
        guard audioCount > 0 else {
            return nil
        }
        let delivery = audioStorage[audioHead]
        audioStorage[audioHead] = nil
        audioHead = (audioHead + 1) % maxPendingAudioSamples
        audioCount -= 1
        return delivery
    }

    private mutating func popOldestAudioAndRecordFairness() -> BroadcastSampleIngressDelivery<Element>? {
        guard let delivery = popOldestAudio() else {
            return nil
        }
        audioDequeuesSinceVideo = min(
            audioDequeuesSinceVideo + 1,
            Self.maxAudioDequeuesWhileVideoPending
        )
        return delivery
    }

    private mutating func discardPendingSamples() {
        if pendingVideo != nil {
            droppedVideoSamples += 1
        }
        droppedAudioSamples += audioCount
        clearPendingSamples()
    }

    private mutating func clearPendingSamples() {
        pendingVideo = nil
        for index in audioStorage.indices {
            audioStorage[index] = nil
        }
        audioHead = 0
        audioCount = 0
        audioDequeuesSinceVideo = 0
    }

    private mutating func recordDrop(for kind: BroadcastSampleIngressKind) {
        if kind.isVideo {
            droppedVideoSamples += 1
        } else {
            droppedAudioSamples += 1
        }
    }

    private mutating func markDrainScheduledIfNeeded() -> Bool {
        guard !drainScheduled else {
            return false
        }
        drainScheduled = true
        return true
    }

    private func enqueueResult(
        accepted: Bool,
        copyFailed: Bool,
        shouldScheduleDrain: Bool
    ) -> BroadcastSampleIngressEnqueueResult {
        BroadcastSampleIngressEnqueueResult(
            accepted: accepted,
            copyFailed: copyFailed,
            shouldScheduleDrain: shouldScheduleDrain,
            generation: generation,
            snapshot: snapshot
        )
    }
}

final class BroadcastSampleIngressCoordinator<Element> {
    typealias Delivery = BroadcastSampleIngressDelivery<Element>

    private let lock = NSCondition()
    private let pipelineQueue: DispatchQueue
    private let pipelineQueueKey = DispatchSpecificKey<UInt8>()
    private let maxDrainItemsPerPass: Int
    private let copyPayload: (Element) -> Element?
    private let telemetryHandler: (BroadcastSampleIngressSnapshot) -> Void
    private let sampleHandler: (Delivery) -> Void
    private var buffer: BroadcastSampleIngressBuffer<Element>
    private var deliveryInFlight = false

    init(
        pipelineQueue: DispatchQueue,
        maxPendingAudioSamples: Int = 24,
        maxDrainItemsPerPass: Int = 8,
        copyPayload: @escaping (Element) -> Element?,
        telemetryHandler: @escaping (BroadcastSampleIngressSnapshot) -> Void,
        sampleHandler: @escaping (Delivery) -> Void
    ) {
        precondition(maxDrainItemsPerPass > 0)
        self.pipelineQueue = pipelineQueue
        self.maxDrainItemsPerPass = maxDrainItemsPerPass
        self.copyPayload = copyPayload
        self.telemetryHandler = telemetryHandler
        self.sampleHandler = sampleHandler
        buffer = BroadcastSampleIngressBuffer(maxPendingAudioSamples: maxPendingAudioSamples)
        pipelineQueue.setSpecific(key: pipelineQueueKey, value: 1)
    }

    var snapshot: BroadcastSampleIngressSnapshot {
        lock.withSampleIngressLock {
            buffer.snapshot
        }
    }

    func start() -> BroadcastSampleIngressSnapshot {
        lock.withSampleIngressLock {
            buffer.start()
        }
    }

    func pauseAndDiscard() -> BroadcastSampleIngressSnapshot {
        invalidateAndWaitForDelivery {
            _ = buffer.pauseAndDiscard()
        }
    }

    func resume() -> BroadcastSampleIngressSnapshot {
        lock.withSampleIngressLock {
            buffer.resume()
        }
    }

    func stopAndDiscard() -> BroadcastSampleIngressSnapshot {
        invalidateAndWaitForDelivery {
            _ = buffer.stopAndDiscard()
        }
    }

    func enqueue(_ payload: Element, kind: BroadcastSampleIngressKind) {
        let result = lock.withSampleIngressLock {
            buffer.enqueue(kind: kind) {
                copyPayload(payload)
            }
        }
        guard result.shouldScheduleDrain else {
            return
        }
        scheduleDrain(generation: result.generation)
    }

    private func scheduleDrain(generation: UInt64) {
        pipelineQueue.async { [weak self] in
            self?.drain(generation: generation)
        }
    }

    private func drain(generation: UInt64) {
        var drainedItems = 0
        while drainedItems < maxDrainItemsPerPass {
            let next = lock.withSampleIngressLock { () -> (Delivery, BroadcastSampleIngressSnapshot)? in
                guard buffer.isCurrentDrain(generation: generation), let delivery = buffer.dequeue() else {
                    return nil
                }
                return (delivery, buffer.snapshot)
            }
            guard let (delivery, snapshot) = next else {
                break
            }
            telemetryHandler(snapshot)
            guard beginDelivery(generation: delivery.generation) else {
                break
            }
            autoreleasepool {
                sampleHandler(delivery)
            }
            finishDelivery()
            drainedItems += 1
        }

        let continuation = lock.withSampleIngressLock {
            buffer.completeDrainPass(generation: generation)
        }
        guard let continuation else {
            return
        }
        telemetryHandler(continuation.snapshot)
        if continuation.shouldScheduleDrain {
            scheduleDrain(generation: continuation.generation)
        }
    }

    private func invalidateAndWaitForDelivery(
        _ invalidate: () -> Void
    ) -> BroadcastSampleIngressSnapshot {
        lock.lock()
        invalidate()
        if DispatchQueue.getSpecific(key: pipelineQueueKey) == nil {
            while deliveryInFlight {
                lock.wait()
            }
        }
        let snapshot = buffer.snapshot
        lock.unlock()
        return snapshot
    }

    private func beginDelivery(generation: UInt64) -> Bool {
        lock.withSampleIngressLock {
            guard !deliveryInFlight, buffer.isCurrentDrain(generation: generation) else {
                return false
            }
            deliveryInFlight = true
            return true
        }
    }

    private func finishDelivery() {
        lock.withSampleIngressLock {
            deliveryInFlight = false
            lock.broadcast()
        }
    }
}

private extension NSCondition {
    func withSampleIngressLock<T>(_ body: () -> T) -> T {
        lock()
        defer { unlock() }
        return body()
    }
}
