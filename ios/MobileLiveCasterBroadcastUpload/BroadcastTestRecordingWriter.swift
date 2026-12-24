import AVFoundation
import ReplayKit

final class LocalAssetWriter: BroadcastTestRecordingWriter {
    private let video, audio: AVAssetWriterInput
    private let compositor: BroadcastSceneCompositor
    private let format: AVAudioFormat
    private let mix: LocalCaptureAudioMix
    private var writer: AVAssetWriter?
    private var origin: CMTime?
    private var audioTime: CMTime?
    private(set) var audioIncluded = false

    init(request: TestRecordingRequest, graph: String, profile: [String: Any]) {
        let s = request.spec
        compositor = BroadcastSceneCompositor(width: s.width, height: s.height, renderGraphJSON: graph)
        video = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: s.width, AVVideoHeightKey: s.height,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: s.videoBitrateKbps * 1000,
                AVVideoExpectedSourceFrameRateKey: s.fps, AVVideoMaxKeyFrameIntervalKey: s.fps]
        ])
        audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2,
            AVEncoderBitRateKey: s.audioBitrateKbps * 1000
        ])
        video.expectsMediaDataInRealTime = true
        audio.expectsMediaDataInRealTime = true
        format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48000, channels: 2, interleaved: true)!
        let board = BroadcastSoundboardMixer(sampleRate: 48000)
        board.applyPreparedProfile(profile)
        mix = LocalCaptureAudioMix(profile: profile, includeMic: request.includeMic,
                                   format: format.streamDescription.pointee, board: board)
    }

    var isReadyForVideo: Bool { video.isReadyForMoreMediaData }
    var writtenBytes: Int {
        guard let url = writer?.outputURL else { return 0 }
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        return (attributes?[.size] as? NSNumber)?.intValue ?? 0
    }

    func start(outputURL: URL) -> Bool {
        guard let asset = try? AVAssetWriter(outputURL: outputURL, fileType: .mp4),
              asset.canAdd(video), asset.canAdd(audio) else { return false }
        writer = asset
        asset.add(video)
        asset.add(audio)
        return asset.startWriting()
    }

    func appendVideo(_ sample: Any?, ptsMs: Int) -> Bool {
        guard let sample, let asset = writer else { return false }
        let buffer = sample as! CMSampleBuffer
        let composed = compositor.compose(buffer)
        guard compositor.compositionSucceeded else { return false }
        if origin == nil {
            origin = CMSampleBufferGetPresentationTimeStamp(buffer)
            asset.startSession(atSourceTime: origin!)
        }
        return video.append(composed)
    }

    func appendAudio(_ buffer: CMSampleBuffer, microphone: Bool) -> Bool {
        guard let origin else { return true }
        do { try mix.push(buffer, microphone: microphone) } catch { return false }
        if audioTime == nil { audioTime = max(origin, CMSampleBufferGetPresentationTimeStamp(buffer)) }
        while let samples = mix.next(), let pts = audioTime {
            audioTime = pts + CMTime(value: 1024, timescale: 48000)
            guard audio.isReadyForMoreMediaData else { continue }
            guard let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024) else { return false }
            pcm.frameLength = 1024
            samples.withUnsafeBufferPointer { pcm.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count) }
            var sample: CMSampleBuffer?
            var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 48000),
                                            presentationTimeStamp: pts, decodeTimeStamp: .invalid)
            guard CMSampleBufferCreate(allocator: kCFAllocatorDefault, dataBuffer: nil, dataReady: true,
                makeDataReadyCallback: nil, refcon: nil, formatDescription: format.formatDescription,
                sampleCount: 1024, sampleTimingEntryCount: 1, sampleTimingArray: &timing,
                sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &sample) == noErr,
                let sample, CMSampleBufferSetDataBufferFromAudioBufferList(sample, blockBufferAllocator: nil,
                    blockBufferMemoryAllocator: nil, flags: 0, bufferList: pcm.audioBufferList) == noErr,
                audio.append(sample) else { return false }
            audioIncluded = true
        }
        return true
    }

    func finish() -> Bool {
        guard let writer else { return false }
        video.markAsFinished()
        audio.markAsFinished()
        let completed = DispatchSemaphore(value: 0)
        writer.finishWriting { completed.signal() }
        return completed.wait(timeout: .now() + 3) == .success && writer.status == .completed
    }

    func cancel() {
        if writer?.status == .writing { writer?.cancelWriting() }
    }
}

final class BroadcastTestRecordingSessionDriver {
    private typealias Channel = LiveCasterTestRecordingChannel
    private let id: String
    private let session: BroadcastTestRecordingSession
    private let writer: LocalAssetWriter
    private let timer: DispatchSourceTimer
    private let started = ProcessInfo.processInfo.systemUptime
    private var ended = false
    private let end: () -> Void
    private var lastPTS: Int?
    private let request: TestRecordingRequest
    private var lastReport = 0.0
    private var firstFrameTime: TimeInterval?

    init?(handoff: [String: Any], queue: DispatchQueue, end: @escaping () -> Void) {
        guard let id = handoff["id"] as? String, let text = handoff["request"] as? String,
              let r = try? JSONDecoder().decode(TestRecordingRequest.self, from: Data(text.utf8)), r.error == nil,
              let graph = handoff["graph"] as? String, let profile = handoff["profile"] as? [String: Any],
              let expires = handoff["expires"] as? Double, expires > Date().timeIntervalSince1970,
              Channel.read(.request)?["id"] as? String == id,
              let store = LiveCasterTestRecordingClipStore.shared() else { return nil }
        self.id = id
        self.end = end
        request = r
        writer = LocalAssetWriter(request: r, graph: graph, profile: profile)
        session = BroadcastTestRecordingSession(store: store, writer: writer,
            usableBytes: { Channel.freeBytes }, clock: { Int(Date().timeIntervalSince1970 * 1000) }, epoch: r.epoch)
        timer = DispatchSource.makeTimerSource(queue: queue)
        if let code = session.start(requestJSON: text) { session.fail(code) }
        timer.schedule(deadline: .now(), repeating: .milliseconds(50))
        timer.setEventHandler { [weak self] in self?.poll() }
        timer.resume()
    }

    func consume(_ buffer: CMSampleBuffer, type: RPSampleBufferType) {
        guard !ended, session.state.status == "recording" else { return }
        if type == .video {
            let seconds = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
            guard seconds.isFinite, seconds >= 0, seconds < 1e12 else { return }
            let pts = Int(seconds * 1000)
            if let lastPTS, pts - lastPTS < 1000 / request.spec.fps { return }
            if firstFrameTime == nil { firstFrameTime = ProcessInfo.processInfo.systemUptime }
            lastPTS = pts
            session.appendVideo(buffer, ptsMs: pts)
        } else if type == .audioApp || type == .audioMic {
            if !writer.appendAudio(buffer, microphone: type == .audioMic) { session.fail("muxer-failed") }
        }
        if session.state.status != "recording" { report() }
    }

    private func poll() {
        guard !ended else { return }
        let now = ProcessInfo.processInfo.systemUptime
        if let c = Channel.read(.command), c["id"] as? String == id, let json = c["json"] as? String {
            switch c["kind"] as? String {
            case "stop": _ = session.stop(commandJSON: json)
            case "abort": _ = session.abort(commandJSON: json)
            case "discard": _ = session.discard(commandJSON: json)
            default: session.fail("invalid-request")
            }
        } else if !Channel.hasRequest {
            session.fail("engine-failed")
        } else if now - (firstFrameTime ?? started) >= Double(request.durationMs) / 1000 ||
                    now - started >= Double(request.durationMs) / 1000 + 3 {
            _ = session.finish("max-duration")
        } else if writer.writtenBytes >= request.spec.maxBytes {
            _ = session.finish("byte-limit")
        }
        if session.state.status != "recording" || now - lastReport >= 0.2 {
            lastReport = now
            report()
        }
    }

    private func report(systemEnd: Bool = false) {
        _ = Channel.write(.progress, ["id": id, "state": session.stateJSON()])
        if session.state.status != "recording" {
            ended = true
            timer.cancel()
            if !systemEnd { end() }
        }
    }

    func broadcastFinished() {
        guard !ended else { return }
        session.broadcastFinished()
        report(systemEnd: true)
    }
}
