import AudioToolbox
import CoreMedia
import CoreVideo
import Foundation
import VideoToolbox

struct LiveCasterEncoderPreflightConfiguration: Equatable {
    let width: Int
    let height: Int
    let fps: Int
    let videoBitrateKbps: Int
    let audioBitrateKbps: Int

    init(
        width: Int,
        height: Int,
        fps: Int,
        videoBitrateKbps: Int,
        audioBitrateKbps: Int
    ) {
        self.width = width
        self.height = height
        self.fps = fps
        self.videoBitrateKbps = videoBitrateKbps
        self.audioBitrateKbps = audioBitrateKbps
    }

    init(profileJSON: String) throws {
        guard
            let data = profileJSON.data(using: .utf8),
            let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
            let quality = root["quality"] as? [String: Any]
        else {
            throw LiveCasterEncoderPreflightProfileError.invalidProfile
        }

        guard
            let width = Self.requiredInteger(quality["width"], range: 360...3_840),
            let height = Self.requiredInteger(quality["height"], range: 360...2_160),
            let fps = Self.requiredInteger(quality["fps"], range: 15...60),
            LiveCasterFrameRatePolicy.supports(fps),
            let videoBitrateKbps = Self.requiredInteger(
                quality["videoBitrateKbps"],
                range: 800...20_000
            ),
            let audioBitrateKbps = Self.requiredInteger(
                quality["audioBitrateKbps"],
                range: 64...320
            )
        else {
            throw LiveCasterEncoderPreflightProfileError.invalidProfile
        }
        self.width = width
        self.height = height
        self.fps = fps
        self.videoBitrateKbps = videoBitrateKbps
        self.audioBitrateKbps = audioBitrateKbps
    }

    private static func requiredInteger(_ value: Any?, range: ClosedRange<Int>) -> Int? {
        guard
            let number = value as? NSNumber,
            CFGetTypeID(number) != CFBooleanGetTypeID()
        else {
            return nil
        }
        let doubleValue = number.doubleValue
        guard
            doubleValue.isFinite,
            doubleValue.rounded(.towardZero) == doubleValue,
            doubleValue >= Double(range.lowerBound),
            doubleValue <= Double(range.upperBound)
        else {
            return nil
        }
        return Int(doubleValue)
    }
}

enum LiveCasterEncoderPreflightProfileError: LocalizedError {
    case invalidProfile

    var errorDescription: String? {
        "Stream quality profile JSON is invalid"
    }
}

struct LiveCasterEncoderPreflightResult: Equatable {
    let passed: Bool
    let checkedAt: Double
    let videoConfigured: Bool
    let audioConfigured: Bool
    let activeEncoderInstancesVerified: Bool
    let videoEncodedOutputCount: Int
    let audioEncodedOutputCount: Int
    let hardwareVideoEncoderRequired: Bool
    let hardwareVideoEncoderVerified: Bool
    let failureKind: String
    let failedStage: String
    let status: Int32
    let message: String

    func asNativeCompatibilityMap(configuration: LiveCasterEncoderPreflightConfiguration) -> [String: Any] {
        [
            "schemaVersion": 1,
            "evidenceKind": "compatibility-preflight",
            "status": passed ? "pass" : "fail",
            "checkedAt": checkedAt,
            "activeEncoderInstancesVerified": activeEncoderInstancesVerified,
            "videoEncodedOutputCount": videoEncodedOutputCount,
            "audioEncodedOutputCount": audioEncodedOutputCount,
            "videoBackend": videoConfigured ? "videotoolbox-h264" : "none",
            "audioBackend": audioConfigured ? "audiotoolbox-aac" : "none",
            "videoCodecName": "VideoToolbox H.264",
            "audioCodecName": "AudioToolbox AAC",
            "videoMime": "video/avc",
            "audioMime": "audio/mp4a-latm",
            "videoConfigured": videoConfigured,
            "audioConfigured": audioConfigured,
            "videoColorFormat": "CVPixelBuffer",
            "videoBitrateMode": "average",
            "videoProfileLevels": ["baseline-auto"],
            "hardwareVideoEncoderRequired": hardwareVideoEncoderRequired,
            "hardwareVideoEncoderVerified": hardwareVideoEncoderVerified,
            "videoHardwareAccelerated": hardwareVideoEncoderVerified ? true : NSNull(),
            "videoSoftwareOnly": hardwareVideoEncoderVerified ? false : NSNull(),
            "failureKind": failureKind,
            "failedStage": failedStage,
            "nativeStatusCode": status,
            "videoWidth": configuration.width,
            "videoHeight": configuration.height,
            "videoFps": configuration.fps,
            "videoBitrateKbps": configuration.videoBitrateKbps,
            "audioBitrateKbps": configuration.audioBitrateKbps,
            "audioSampleRate": 44_100,
            "audioChannelCount": 2,
            "message": message
        ]
    }
}

enum LiveCasterEncoderPreflight {
    private static let audioSampleRate = 44_100.0
    private static let audioChannelCount: UInt32 = 2

    static func inspect(
        _ configuration: LiveCasterEncoderPreflightConfiguration,
        now: () -> Double = { Date().timeIntervalSince1970 * 1_000 }
    ) -> LiveCasterEncoderPreflightResult {
        let checkedAt = now().rounded()
        var audio = ProbeStepResult(stage: "audio-not-run", status: kAudio_ParamError)
        let video = inspectVideo(configuration) {
            audio = inspectAudio(configuration)
        }
        guard video.configured else {
            return failureResult(
                configuration,
                checkedAt: checkedAt,
                videoConfigured: false,
                audioConfigured: false,
                videoEncodedOutputCount: video.encodedOutputCount,
                audioEncodedOutputCount: 0,
                hardwareVideoEncoderRequired: video.hardwareAccelerationRequired,
                hardwareVideoEncoderVerified: video.hardwareAccelerationVerified,
                failure: video
            )
        }

        guard audio.configured else {
            return failureResult(
                configuration,
                checkedAt: checkedAt,
                videoConfigured: true,
                audioConfigured: false,
                videoEncodedOutputCount: video.encodedOutputCount,
                audioEncodedOutputCount: audio.encodedOutputCount,
                hardwareVideoEncoderRequired: video.hardwareAccelerationRequired,
                hardwareVideoEncoderVerified: video.hardwareAccelerationVerified,
                failure: audio
            )
        }

        return LiveCasterEncoderPreflightResult(
            passed: true,
            checkedAt: checkedAt,
            videoConfigured: true,
            audioConfigured: true,
            activeEncoderInstancesVerified: video.encodedOutputCount > 0 && audio.encodedOutputCount > 0,
            videoEncodedOutputCount: video.encodedOutputCount,
            audioEncodedOutputCount: audio.encodedOutputCount,
            hardwareVideoEncoderRequired: video.hardwareAccelerationRequired,
            hardwareVideoEncoderVerified: video.hardwareAccelerationVerified,
            failureKind: "none",
            failedStage: "",
            status: noErr,
            message: "iOS \(video.hardwareAccelerationVerified ? "hardware " : "")H.264/AAC encoders produced probe output for \(configuration.width)x\(configuration.height)@\(configuration.fps)fps."
        )
    }

    private static func inspectVideo(
        _ configuration: LiveCasterEncoderPreflightConfiguration,
        inspectAudioWhileVideoEncoderIsActive: () -> Void
    ) -> ProbeStepResult {
        var session: VTCompressionSession?
        let outputContext = PreflightVideoOutputContext()
        let encoderSpecification: CFDictionary?
        let hardwareAccelerationRequired: Bool
        if #available(iOS 17.4, tvOS 17.4, macOS 10.9, *) {
            encoderSpecification = [
                kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder: kCFBooleanTrue as Any
            ] as CFDictionary
            hardwareAccelerationRequired = true
        } else {
            encoderSpecification = nil
            hardwareAccelerationRequired = false
        }
        func videoFailure(
            stage: String,
            status: OSStatus,
            hardwareAccelerationVerified: Bool = false,
            encodedOutputCount: Int = 0
        ) -> ProbeStepResult {
            ProbeStepResult(
                hardwareAccelerationRequired: hardwareAccelerationRequired,
                hardwareAccelerationVerified: hardwareAccelerationVerified,
                encodedOutputCount: encodedOutputCount,
                stage: stage,
                status: status
            )
        }
        let createStatus = VTCompressionSessionCreate(
            allocator: kCFAllocatorDefault,
            width: Int32(configuration.width),
            height: Int32(configuration.height),
            codecType: kCMVideoCodecType_H264,
            encoderSpecification: encoderSpecification,
            imageBufferAttributes: nil,
            compressedDataAllocator: nil,
            outputCallback: preflightVideoOutputCallback,
            refcon: Unmanaged.passUnretained(outputContext).toOpaque(),
            compressionSessionOut: &session
        )
        guard createStatus == noErr, let session else {
            return videoFailure(stage: "video-session-create", status: createStatus)
        }
        defer { VTCompressionSessionInvalidate(session) }

        let properties: [(CFString, CFTypeRef, String)] = [
            (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue, "video-realtime"),
            (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse, "video-frame-reordering"),
            (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_Baseline_AutoLevel, "video-profile-level"),
            (
                kVTCompressionPropertyKey_AverageBitRate,
                NSNumber(value: configuration.videoBitrateKbps * 1_000),
                "video-bitrate"
            ),
            (kVTCompressionPropertyKey_ExpectedFrameRate, NSNumber(value: configuration.fps), "video-frame-rate"),
            (
                kVTCompressionPropertyKey_MaxKeyFrameInterval,
                NSNumber(value: configuration.fps * 2),
                "video-keyframe-interval"
            ),
            (
                kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration,
                NSNumber(value: LiveCasterFrameRatePolicy.maximumKeyFrameIntervalSeconds),
                "video-keyframe-interval-duration"
            )
        ]
        for (key, value, stage) in properties {
            let status = VTSessionSetProperty(session, key: key, value: value)
            guard status == noErr else {
                return videoFailure(stage: stage, status: status)
            }
        }

        let prepareStatus = VTCompressionSessionPrepareToEncodeFrames(session)
        guard prepareStatus == noErr else {
            return videoFailure(stage: "video-prepare", status: prepareStatus)
        }
        var hardwareAccelerationVerified = false
        if #available(iOS 17.4, tvOS 17.4, macOS 10.9, *) {
            let hardwareAcceleration = copyBooleanProperty(
                session,
                key: kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder
            )
            guard hardwareAcceleration.status == noErr, hardwareAcceleration.value else {
                return videoFailure(
                    stage: "video-hardware-encoder",
                    status: hardwareAcceleration.status == noErr
                        ? kVTVideoEncoderNotAvailableNowErr
                        : hardwareAcceleration.status
                )
            }
            hardwareAccelerationVerified = true
        }
        inspectAudioWhileVideoEncoderIsActive()

        let pixelBufferAttributes: [CFString: Any] = [
            kCVPixelBufferCGImageCompatibilityKey: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey: true,
            kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary
        ]
        var pixelBuffer: CVPixelBuffer?
        let pixelBufferStatus = CVPixelBufferCreate(
            kCFAllocatorDefault,
            configuration.width,
            configuration.height,
            kCVPixelFormatType_32BGRA,
            pixelBufferAttributes as CFDictionary,
            &pixelBuffer
        )
        guard pixelBufferStatus == kCVReturnSuccess, let pixelBuffer else {
            return videoFailure(
                stage: "video-pixel-buffer",
                status: pixelBufferStatus,
                hardwareAccelerationVerified: hardwareAccelerationVerified
            )
        }
        let lockStatus = CVPixelBufferLockBaseAddress(pixelBuffer, [])
        guard lockStatus == kCVReturnSuccess else {
            return videoFailure(
                stage: "video-pixel-buffer-lock",
                status: lockStatus,
                hardwareAccelerationVerified: hardwareAccelerationVerified
            )
        }
        if let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer) {
            memset(
                baseAddress,
                0,
                CVPixelBufferGetBytesPerRow(pixelBuffer) * CVPixelBufferGetHeight(pixelBuffer)
            )
        }
        let unlockStatus = CVPixelBufferUnlockBaseAddress(pixelBuffer, [])
        guard unlockStatus == kCVReturnSuccess else {
            return videoFailure(
                stage: "video-pixel-buffer-unlock",
                status: unlockStatus,
                hardwareAccelerationVerified: hardwareAccelerationVerified
            )
        }

        let encodeStatus = VTCompressionSessionEncodeFrame(
            session,
            imageBuffer: pixelBuffer,
            presentationTimeStamp: .zero,
            duration: CMTime(value: 1, timescale: CMTimeScale(configuration.fps)),
            frameProperties: [kVTEncodeFrameOptionKey_ForceKeyFrame: kCFBooleanTrue as Any] as CFDictionary,
            sourceFrameRefcon: nil,
            infoFlagsOut: nil
        )
        guard encodeStatus == noErr else {
            return videoFailure(
                stage: "video-encode",
                status: encodeStatus,
                hardwareAccelerationVerified: hardwareAccelerationVerified
            )
        }
        let completeStatus = VTCompressionSessionCompleteFrames(
            session,
            untilPresentationTimeStamp: .invalid
        )
        guard completeStatus == noErr else {
            return videoFailure(
                stage: "video-complete",
                status: completeStatus,
                hardwareAccelerationVerified: hardwareAccelerationVerified
            )
        }
        let output = outputContext.snapshot()
        guard output.status == noErr else {
            return videoFailure(
                stage: "video-output",
                status: output.status,
                hardwareAccelerationVerified: hardwareAccelerationVerified,
                encodedOutputCount: output.count
            )
        }
        guard output.count > 0 else {
            return videoFailure(
                stage: "video-output",
                status: kVTVideoEncoderMalfunctionErr,
                hardwareAccelerationVerified: hardwareAccelerationVerified
            )
        }
        return ProbeStepResult(
            configured: true,
            hardwareAccelerationRequired: hardwareAccelerationRequired,
            hardwareAccelerationVerified: hardwareAccelerationVerified,
            encodedOutputCount: output.count
        )
    }

    private static func inspectAudio(
        _ configuration: LiveCasterEncoderPreflightConfiguration
    ) -> ProbeStepResult {
        let bytesPerFrame = UInt32(MemoryLayout<Float>.size) * audioChannelCount
        var inputFormat = AudioStreamBasicDescription(
            mSampleRate: audioSampleRate,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: AudioFormatFlags(kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked),
            mBytesPerPacket: bytesPerFrame,
            mFramesPerPacket: 1,
            mBytesPerFrame: bytesPerFrame,
            mChannelsPerFrame: audioChannelCount,
            mBitsPerChannel: UInt32(MemoryLayout<Float>.size * 8),
            mReserved: 0
        )
        var outputFormat = AudioStreamBasicDescription(
            mSampleRate: audioSampleRate,
            mFormatID: kAudioFormatMPEG4AAC,
            mFormatFlags: 0,
            mBytesPerPacket: 0,
            mFramesPerPacket: 1_024,
            mBytesPerFrame: 0,
            mChannelsPerFrame: audioChannelCount,
            mBitsPerChannel: 0,
            mReserved: 0
        )
        var formatSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let formatStatus = AudioFormatGetProperty(
            kAudioFormatProperty_FormatInfo,
            0,
            nil,
            &formatSize,
            &outputFormat
        )
        guard formatStatus == noErr else {
            return ProbeStepResult(stage: "audio-format", status: formatStatus)
        }

        var converter: AudioConverterRef?
        let createStatus = AudioConverterNew(&inputFormat, &outputFormat, &converter)
        guard createStatus == noErr, let converter else {
            return ProbeStepResult(stage: "audio-converter-create", status: createStatus)
        }
        defer { AudioConverterDispose(converter) }

        var bitrate = UInt32(configuration.audioBitrateKbps * 1_000)
        let bitrateStatus = AudioConverterSetProperty(
            converter,
            kAudioConverterEncodeBitRate,
            UInt32(MemoryLayout<UInt32>.size),
            &bitrate
        )
        guard bitrateStatus == noErr else {
            return ProbeStepResult(stage: "audio-bitrate", status: bitrateStatus)
        }

        var primeMethod = UInt32(kConverterPrimeMethod_None)
        let primeStatus = AudioConverterSetProperty(
            converter,
            kAudioConverterPrimeMethod,
            UInt32(MemoryLayout<UInt32>.size),
            &primeMethod
        )
        guard primeStatus == noErr else {
            return ProbeStepResult(stage: "audio-prime-method", status: primeStatus)
        }

        var maximumPacketSize: UInt32 = 0
        var packetSize = UInt32(MemoryLayout<UInt32>.size)
        let packetStatus = AudioConverterGetProperty(
            converter,
            kAudioConverterPropertyMaximumOutputPacketSize,
            &packetSize,
            &maximumPacketSize
        )
        guard packetStatus == noErr, maximumPacketSize > 0 else {
            return ProbeStepResult(
                stage: "audio-output-packet-size",
                status: packetStatus == noErr ? kAudio_ParamError : packetStatus
            )
        }

        let inputFrameCount = 2_048
        var inputData = Data(count: inputFrameCount * Int(bytesPerFrame))
        let outputPacketCapacity = 4
        var outputData = Data(count: max(Int(maximumPacketSize) * outputPacketCapacity, 1_024))
        let inputDataSize = inputData.count
        let outputDataSize = outputData.count
        var packetDescriptions = [AudioStreamPacketDescription](
            repeating: AudioStreamPacketDescription(
                mStartOffset: 0,
                mVariableFramesInPacket: 0,
                mDataByteSize: 0
            ),
            count: outputPacketCapacity
        )
        let encodeStatus = inputData.withUnsafeMutableBytes { inputBytes -> OSStatus in
            guard let inputBaseAddress = inputBytes.baseAddress else {
                return kAudio_ParamError
            }
            memset(inputBaseAddress, 0, inputDataSize)
            var inputContext = PreflightAudioInputContext(
                data: inputBaseAddress,
                dataSize: UInt32(inputDataSize),
                channelCount: audioChannelCount,
                packetCount: UInt32(inputFrameCount)
            )
            return outputData.withUnsafeMutableBytes { outputBytes -> OSStatus in
                guard let outputBaseAddress = outputBytes.baseAddress else {
                    return kAudio_ParamError
                }
                var outputBufferList = AudioBufferList(
                    mNumberBuffers: 1,
                    mBuffers: AudioBuffer(
                        mNumberChannels: audioChannelCount,
                        mDataByteSize: UInt32(outputDataSize),
                        mData: outputBaseAddress
                    )
                )
                var outputPacketCount = UInt32(outputPacketCapacity)
                let status = packetDescriptions.withUnsafeMutableBufferPointer { descriptions in
                    AudioConverterFillComplexBuffer(
                        converter,
                        preflightAudioInputCallback,
                        &inputContext,
                        &outputPacketCount,
                        &outputBufferList,
                        descriptions.baseAddress
                    )
                }
                guard status == noErr else {
                    return status
                }
                guard outputPacketCount > 0, outputBufferList.mBuffers.mDataByteSize > 0 else {
                    return kAudio_ParamError
                }
                return noErr
            }
        }
        guard encodeStatus == noErr else {
            return ProbeStepResult(stage: "audio-output", status: encodeStatus)
        }
        let encodedPacketCount = packetDescriptions.reduce(into: 0) { count, description in
            if description.mDataByteSize > 0 {
                count += 1
            }
        }
        guard encodedPacketCount > 0 else {
            return ProbeStepResult(stage: "audio-output", status: kAudio_ParamError)
        }
        return ProbeStepResult(configured: true, encodedOutputCount: encodedPacketCount)
    }

    private static func failureResult(
        _ configuration: LiveCasterEncoderPreflightConfiguration,
        checkedAt: Double,
        videoConfigured: Bool,
        audioConfigured: Bool,
        videoEncodedOutputCount: Int,
        audioEncodedOutputCount: Int,
        hardwareVideoEncoderRequired: Bool,
        hardwareVideoEncoderVerified: Bool,
        failure: ProbeStepResult
    ) -> LiveCasterEncoderPreflightResult {
        LiveCasterEncoderPreflightResult(
            passed: false,
            checkedAt: checkedAt,
            videoConfigured: videoConfigured,
            audioConfigured: audioConfigured,
            activeEncoderInstancesVerified: false,
            videoEncodedOutputCount: videoEncodedOutputCount,
            audioEncodedOutputCount: audioEncodedOutputCount,
            hardwareVideoEncoderRequired: hardwareVideoEncoderRequired,
            hardwareVideoEncoderVerified: hardwareVideoEncoderVerified,
            failureKind: failureKind(for: failure.status),
            failedStage: failure.stage,
            status: failure.status,
            message: "iOS encoder preflight failed at \(failure.stage) with status \(failure.status) for \(configuration.width)x\(configuration.height)@\(configuration.fps)fps."
        )
    }

    private static func failureKind(for status: OSStatus) -> String {
        switch status {
        case kVTVideoEncoderNotAvailableNowErr,
             kVTAllocationFailedErr,
             kAudioConverterErr_HardwareInUse:
            return "temporarily-unavailable"
        case kVTPropertyNotSupportedErr,
             kVTParameterErr,
             kVTPixelTransferNotSupportedErr,
             kVTCouldNotFindVideoEncoderErr,
             kVTFormatDescriptionChangeNotSupportedErr,
             kAudioConverterErr_FormatNotSupported,
             kAudioConverterErr_OperationNotSupported,
             kAudioConverterErr_PropertyNotSupported,
             kAudioConverterErr_InputSampleRateOutOfRange,
             kAudioConverterErr_OutputSampleRateOutOfRange:
            return "unsupported"
        default:
            return "internal-error"
        }
    }

    @available(iOS 17.4, tvOS 17.4, macOS 10.9, *)
    private static func copyBooleanProperty(
        _ session: VTCompressionSession,
        key: CFString
    ) -> (status: OSStatus, value: Bool) {
        var unmanagedValue: Unmanaged<CFTypeRef>?
        let status = withUnsafeMutablePointer(to: &unmanagedValue) { valuePointer in
            VTSessionCopyProperty(
                session,
                key: key,
                allocator: kCFAllocatorDefault,
                valueOut: UnsafeMutableRawPointer(valuePointer)
            )
        }
        guard
            status == noErr,
            let value = unmanagedValue?.takeRetainedValue() as? NSNumber
        else {
            return (status, false)
        }
        return (status, value.boolValue)
    }
}

private struct ProbeStepResult {
    let configured: Bool
    let hardwareAccelerationRequired: Bool
    let hardwareAccelerationVerified: Bool
    let encodedOutputCount: Int
    let stage: String
    let status: Int32

    init(
        configured: Bool = false,
        hardwareAccelerationRequired: Bool = false,
        hardwareAccelerationVerified: Bool = false,
        encodedOutputCount: Int = 0,
        stage: String = "",
        status: Int32 = noErr
    ) {
        self.configured = configured
        self.hardwareAccelerationRequired = hardwareAccelerationRequired
        self.hardwareAccelerationVerified = hardwareAccelerationVerified
        self.encodedOutputCount = encodedOutputCount
        self.stage = stage
        self.status = status
    }
}

private final class PreflightVideoOutputContext {
    private let lock = NSLock()
    private var outputStatus: OSStatus = noErr
    private var outputCount = 0

    func record(status: OSStatus, sampleBuffer: CMSampleBuffer?) {
        lock.lock()
        defer { lock.unlock() }
        if status != noErr {
            outputStatus = status
        } else if let sampleBuffer, CMSampleBufferDataIsReady(sampleBuffer) {
            outputCount += 1
        }
    }

    func snapshot() -> (status: OSStatus, count: Int) {
        lock.lock()
        defer { lock.unlock() }
        return (outputStatus, outputCount)
    }
}

private struct PreflightAudioInputContext {
    let data: UnsafeRawPointer
    let dataSize: UInt32
    let channelCount: UInt32
    let packetCount: UInt32
    var consumed = false
}

private let preflightAudioInputCallback: AudioConverterComplexInputDataProc = {
    _, ioNumberDataPackets, ioData, _, userData in
    guard let userData else {
        ioNumberDataPackets.pointee = 0
        return kAudio_ParamError
    }
    let context = userData.assumingMemoryBound(to: PreflightAudioInputContext.self)
    guard !context.pointee.consumed else {
        ioNumberDataPackets.pointee = 0
        return noErr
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

private let preflightVideoOutputCallback: VTCompressionOutputCallback = {
    refcon, _, status, _, sampleBuffer in
    guard let refcon else { return }
    let context = Unmanaged<PreflightVideoOutputContext>.fromOpaque(refcon).takeUnretainedValue()
    context.record(status: status, sampleBuffer: sampleBuffer)
}
