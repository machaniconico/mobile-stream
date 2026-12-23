import Foundation
import VideoToolbox

struct LiveCasterEncoderSettings: Equatable {
    enum VideoProfile: String { case baseline, main, high }
    enum BitrateMode: String { case cbr, vbr }

    let keyframeIntervalSec: Int
    let videoProfile: VideoProfile
    let bitrateMode: BitrateMode
    let audioSampleRateHz: Int
    let audioChannels: Int

    static let legacyDefault = LiveCasterEncoderSettings(
        keyframeIntervalSec: 2, videoProfile: .baseline, bitrateMode: .cbr,
        audioSampleRateHz: 44_100, audioChannels: 2
    )
    var isLegacyDefault: Bool { self == .legacyDefault }

    static func parse(_ dictionary: [String: Any]) -> LiveCasterEncoderSettings? {
        let values = legacyDefault.payload.merging(dictionary) { _, supplied in supplied }
        func integer(_ key: String) -> Int? {
            guard let number = values[key] as? NSNumber,
                  CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
            return Int(exactly: number.doubleValue)
        }
        guard let interval = integer("keyframeIntervalSec"), (1...4).contains(interval),
              let profileName = values["videoProfile"] as? String,
              let profile = VideoProfile(rawValue: profileName),
              let modeName = values["bitrateMode"] as? String,
              let mode = BitrateMode(rawValue: modeName),
              let rate = integer("audioSampleRateHz"), rate == 44_100 || rate == 48_000,
              let channels = integer("audioChannels"), channels == 1 || channels == 2
        else { return nil }
        return Self(
            keyframeIntervalSec: interval, videoProfile: profile, bitrateMode: mode,
            audioSampleRateHz: rate, audioChannels: channels
        )
    }

    var payload: [String: Any] {
        [
            "keyframeIntervalSec": keyframeIntervalSec,
            "videoProfile": videoProfile.rawValue,
            "bitrateMode": bitrateMode.rawValue,
            "audioSampleRateHz": audioSampleRateHz,
            "audioChannels": audioChannels
        ]
    }

    func maxKeyFrameInterval(fps: Int) -> Int { fps * keyframeIntervalSec }
    var maxKeyFrameIntervalDuration: Double { Double(keyframeIntervalSec) }
    var profileLevelLabel: String { videoProfile.rawValue + "-auto" }
    var vtProfileLevel: CFString {
        switch videoProfile {
        case .baseline: return kVTProfileLevel_H264_Baseline_AutoLevel
        case .main: return kVTProfileLevel_H264_Main_AutoLevel
        case .high: return kVTProfileLevel_H264_High_AutoLevel
        }
    }

    static func profileName(spsProfileIdc: UInt8) -> String {
        switch spsProfileIdc {
        case 66: return "baseline"
        case 77: return "main"
        case 100: return "high"
        default: return "unknown"
        }
    }

    func acceptsProfile(spsProfileIdc: UInt8) -> Bool {
        videoProfile == .baseline || Self.profileName(spsProfileIdc: spsProfileIdc) == videoProfile.rawValue
    }
}

enum LiveCasterAACFraming {
    static func downmixStereoToMono(_ interleaved: [Float]) -> [Float] {
        (0..<(interleaved.count / 2)).map { frame in
            (interleaved[2 * frame] + interleaved[2 * frame + 1]) * 0.5
        }
    }

    static func audioSpecificConfig(sampleRate: Double, channelCount: Int) -> Data? {
        let sampleRateIndexes: [Int: UInt8] = [
            96000: 0,
            88200: 1,
            64000: 2,
            48000: 3,
            44100: 4,
            32000: 5,
            24000: 6,
            22050: 7,
            16000: 8,
            12000: 9,
            11025: 10,
            8000: 11,
            7350: 12
        ]

        guard let sampleRateIndex = sampleRateIndexes[Int(sampleRate.rounded())] else {
            return nil
        }

        let objectTypeAACLC = UInt16(2)
        let channelConfig = UInt16(max(1, min(channelCount, 7)))
        let config = (objectTypeAACLC << 11) | (UInt16(sampleRateIndex) << 7) | (channelConfig << 3)
        return Data([UInt8((config >> 8) & 0xff), UInt8(config & 0xff)])
    }

    static func flvAudioTagHeader(channelCount: Int) -> UInt8 {
        let soundFormatAAC = UInt8(10 << 4)
        let soundRate44k = UInt8(3 << 2)
        let soundSize16Bit = UInt8(1 << 1)
        let soundTypeStereo = UInt8(channelCount > 1 ? 1 : 0)
        return soundFormatAAC | soundRate44k | soundSize16Bit | soundTypeStereo
    }
}
