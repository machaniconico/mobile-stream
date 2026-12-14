import Foundation

#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED
// Block-based voice pitch engine used by the microphone processor when the Signalsmith engine is active.
// Every call happens under the audio encoder lock; nothing here is thread safe on its own.
protocol BroadcastBlockVoicePitchEngine: AnyObject {
    var sampleRate: Int { get }
    var channelCount: Int { get }
    var latencyFrames: Int { get }
    func setSemitones(_ semitones: Float)
    func reset()
    func processInterleaved(_ samples: UnsafeMutablePointer<Float>, frameCount: Int) -> Bool
    func close()
}

typealias BroadcastBlockVoicePitchEngineFactory =
    (_ sampleRate: Int, _ channelCount: Int, _ maximumBlockFrames: Int) -> BroadcastBlockVoicePitchEngine?

final class BroadcastSignalsmithVoicePitchEngine: BroadcastBlockVoicePitchEngine {
    private static let maximumLatencySeconds = 0.060

    let sampleRate: Int
    let channelCount: Int
    let latencyFrames: Int
    private var handle: OpaquePointer?

    private init(handle: OpaquePointer, sampleRate: Int, channelCount: Int, latencyFrames: Int) {
        self.handle = handle
        self.sampleRate = sampleRate
        self.channelCount = channelCount
        self.latencyFrames = latencyFrames
    }

    deinit {
        close()
    }

    static func createOrNil(
        sampleRate: Int,
        channelCount: Int,
        maximumBlockFrames: Int
    ) -> BroadcastSignalsmithVoicePitchEngine? {
        guard
            let resolvedSampleRate = Int32(exactly: sampleRate),
            let resolvedChannelCount = Int32(exactly: channelCount),
            let resolvedMaximumBlockFrames = Int32(exactly: maximumBlockFrames),
            let handle = MlcVoicePitchEngineCreate(resolvedSampleRate, resolvedChannelCount, resolvedMaximumBlockFrames)
        else {
            return nil
        }
        let latencyFrames = Int(MlcVoicePitchEngineLatencyFrames(handle))
        let maximumLatencyFrames = Int(Double(sampleRate) * maximumLatencySeconds)
        guard latencyFrames >= 1, latencyFrames <= maximumLatencyFrames else {
            MlcVoicePitchEngineDestroy(handle)
            return nil
        }
        return BroadcastSignalsmithVoicePitchEngine(
            handle: handle,
            sampleRate: sampleRate,
            channelCount: channelCount,
            latencyFrames: latencyFrames
        )
    }

    func setSemitones(_ semitones: Float) {
        guard let handle else {
            return
        }
        MlcVoicePitchEngineSetSemitones(handle, semitones)
    }

    func reset() {
        guard let handle else {
            return
        }
        MlcVoicePitchEngineReset(handle)
    }

    func processInterleaved(_ samples: UnsafeMutablePointer<Float>, frameCount: Int) -> Bool {
        guard let handle, let resolvedFrameCount = Int32(exactly: frameCount) else {
            return false
        }
        return MlcVoicePitchEngineProcessInterleaved(handle, samples, resolvedFrameCount) == 0
    }

    func close() {
        guard let handle else {
            return
        }
        self.handle = nil
        MlcVoicePitchEngineDestroy(handle)
    }
}

enum BroadcastVoicePitchMaterialization: Equatable {
    case notRequired
    case ready
    case demotedToLegacy
    case unavailable
}

// Interleaved delay line whose delay may be any value up to its capacity. History is written even when the
// requested delay is zero so that a later, larger delay never replays stale audio.
final class BroadcastVoicePitchAlignmentDelay {
    private var buffer: [Float] = []
    private var capacityFrames = 0
    private var channelCount = 0
    private var writeFrame = 0

    func configure(capacityFrames: Int, channelCount: Int) {
        let resolvedCapacityFrames = max(0, capacityFrames)
        let resolvedChannelCount = max(1, channelCount)
        guard
            resolvedCapacityFrames != self.capacityFrames ||
            resolvedChannelCount != self.channelCount
        else {
            reset()
            return
        }
        self.capacityFrames = resolvedCapacityFrames
        self.channelCount = resolvedChannelCount
        buffer = [Float](repeating: 0, count: resolvedCapacityFrames * resolvedChannelCount)
        writeFrame = 0
    }

    func reset() {
        for index in buffer.indices {
            buffer[index] = 0
        }
        writeFrame = 0
    }

    func process(_ samples: [Float], delayFrames: Int, channelCount: Int) -> [Float] {
        if max(1, channelCount) != self.channelCount {
            configure(capacityFrames: capacityFrames, channelCount: channelCount)
        }
        guard capacityFrames > 0 else {
            return samples
        }
        let channels = self.channelCount
        let delay = min(max(0, delayFrames), capacityFrames)
        let frameCount = samples.count / channels
        var output = samples
        for frame in 0..<frameCount {
            let base = frame * channels
            let writeBase = writeFrame * channels
            var readFrame = writeFrame - delay
            if readFrame < 0 {
                readFrame += capacityFrames
            }
            let readBase = readFrame * channels
            for channel in 0..<channels {
                let input = samples[base + channel]
                if delay > 0 {
                    output[base + channel] = buffer[readBase + channel]
                }
                buffer[writeBase + channel] = input
            }
            writeFrame += 1
            if writeFrame == capacityFrames {
                writeFrame = 0
            }
        }
        for index in (frameCount * channels)..<samples.count {
            output[index] = 0
        }
        return output
    }
}

// One per audio encoder. Holds the Signalsmith latch, the engine for the current mixer format, and the two delay
// lines that put the microphone and the app audio on the same fixed budget.
final class BroadcastVoicePitchEngineSession {
    private let factory: BroadcastBlockVoicePitchEngineFactory
    private let appAudioDelay = BroadcastVoicePitchAlignmentDelay()
    private let microphoneDelay = BroadcastVoicePitchAlignmentDelay()
    private var hasCreatedEngine = false
    private(set) var isSignalsmithActive: Bool
    private(set) var engine: BroadcastBlockVoicePitchEngine?

    init(signalsmithLatched: Bool, factory: @escaping BroadcastBlockVoicePitchEngineFactory) {
        isSignalsmithActive = signalsmithLatched
        self.factory = factory
    }

    var budgetFrames: Int {
        guard isSignalsmithActive, let engine else {
            return 0
        }
        return engine.latencyFrames
    }

    func materialize(sampleRate: Double, channelCount: Int) -> BroadcastVoicePitchMaterialization {
        guard isSignalsmithActive else {
            return .notRequired
        }
        let resolvedSampleRate = sampleRate.isFinite && abs(sampleRate) < 1_000_000_000
            ? Int(sampleRate.rounded())
            : 0
        if let engine, engine.sampleRate == resolvedSampleRate, engine.channelCount == channelCount {
            return .ready
        }
        engine?.close()
        engine = nil
        if let created = factory(resolvedSampleRate, channelCount, max(1, resolvedSampleRate / 10)) {
            engine = created
            hasCreatedEngine = true
            appAudioDelay.configure(capacityFrames: created.latencyFrames, channelCount: channelCount)
            microphoneDelay.configure(capacityFrames: created.latencyFrames, channelCount: channelCount)
            return .ready
        }
        if hasCreatedEngine {
            return .unavailable
        }
        isSignalsmithActive = false
        return .demotedToLegacy
    }

    func alignAppAudio(_ samples: [Float], channelCount: Int) -> [Float] {
        let budget = budgetFrames
        guard budget > 0 else {
            return samples
        }
        return appAudioDelay.process(samples, delayFrames: budget, channelCount: channelCount)
    }

    func alignMicrophone(_ samples: [Float], appliedLatencyFrames: Int, channelCount: Int) -> [Float] {
        let budget = budgetFrames
        guard budget > 0 else {
            return samples
        }
        return microphoneDelay.process(
            samples,
            delayFrames: max(0, budget - appliedLatencyFrames),
            channelCount: channelCount
        )
    }

    // The mixer flushes one source alone only after it is more than one whole delivery ahead of the other. A source
    // that is merely one callback late then still mixes against the same input frames, so the microphone and the
    // app audio keep landing on the same output frame (I-8). The legacy route keeps its fixed threshold.
    private static let maximumTrackedMixerDeliveryFrames = 8_192
    private static let minimumSoloFlushFloorFrames = 4_096
    private static let soloFlushBudgetMarginFrames = 2_048
    private static let maximumSoloFlushFrames = 16_384
    private var largestMixerDeliveryFrames = 0

    func recordMixerDelivery(frameCount: Int) {
        guard isSignalsmithActive, frameCount > largestMixerDeliveryFrames else {
            return
        }
        largestMixerDeliveryFrames = min(frameCount, Self.maximumTrackedMixerDeliveryFrames)
    }

    func mixerSoloFlushFrameThreshold(minimumFrames: Int, packetFrames: Int) -> Int {
        guard isSignalsmithActive else {
            return minimumFrames
        }
        // A source that is a whole delivery or two ahead is still just early: the other source's matching delivery
        // (e.g. app 1024x2 then microphone 2048) must be allowed to arrive before anything flushes alone, otherwise
        // the first flush leaves the two sources one packet apart (I-8). The cap keeps a dead source from stalling
        // the other forever.
        let floorFrames = max(Self.minimumSoloFlushFloorFrames, budgetFrames + Self.soloFlushBudgetMarginFrames)
        let threshold = max(minimumFrames, floorFrames, packetFrames + largestMixerDeliveryFrames)
        return min(threshold, Self.maximumSoloFlushFrames)
    }

    func resetAlignment() {
        appAudioDelay.reset()
        microphoneDelay.reset()
        largestMixerDeliveryFrames = 0
    }

    func close() {
        engine?.close()
        engine = nil
    }
}
#endif
