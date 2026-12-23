import { describe, expect, it } from "vitest";
import {
  createCompletedEncoderCompatibility,
  formatEncoderCompatibilityBlockMessage,
  normalizeNativeEncoderCompatibilityReport,
  type NativeEncoderCompatibilityPayload
} from "./encoderCompatibility";
import { createDefaultStudioProfile, qualityProfiles, type QualityProfile, type StudioProfile } from "./profiles";

const P0 = qualityProfiles[0];
const ADV = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;
const SCHEMA_MESSAGE = "The native encoder check returned an invalid or unsupported evidence schema.";
const BLOCK_PREFIX = "Selected stream quality is not supported by this device: ";
const ROOT_MSG = (names: string) =>
  `RootEncoder compatibility publisher cannot apply advanced encoder settings (${names}). Switch the Android publisher to MediaCodec or restore the default encoder settings.`;

const withQuality = (quality: QualityProfile): StudioProfile => ({ ...createDefaultStudioProfile(), quality });
const keyframeProfile = () => withQuality({ ...P0, id: "quality-custom", keyframeIntervalSec: 4 });
const advProfile = () => withQuality({ ...P0, id: "quality-custom", ...ADV });

/** RootEncoder rejection of non-default encoder settings (SPEC Amendment 1, REJECT). */
const REJECT = (extra: Partial<NativeEncoderCompatibilityPayload> = {}): NativeEncoderCompatibilityPayload => ({
  schemaVersion: 1,
  evidenceKind: "compatibility-preflight",
  status: "fail",
  failureKind: "unsupported",
  checkedAt: Date.now(),
  activeEncoderInstancesVerified: false,
  videoEncodedOutputCount: 0,
  audioEncodedOutputCount: 0,
  videoBackend: "none",
  audioBackend: "none",
  videoCodecName: "",
  audioCodecName: "",
  videoMime: "",
  audioMime: "",
  videoConfigured: false,
  audioConfigured: false,
  videoColorFormat: "",
  videoBitrateMode: "",
  videoWidth: 1280,
  videoHeight: 720,
  videoFps: 30,
  videoBitrateKbps: 3_500,
  audioBitrateKbps: 128,
  audioSampleRate: 44_100,
  audioChannelCount: 2,
  hardwareVideoEncoderRequired: false,
  hardwareVideoEncoderVerified: false,
  videoHardwareAccelerated: null,
  videoSoftwareOnly: null,
  videoProfileLevels: [],
  failedStage: "encoder-settings-unsupported",
  nativeStatusCode: -1,
  message: ROOT_MSG("keyframeIntervalSec"),
  ...extra
});

const check = (profile: StudioProfile, payload: NativeEncoderCompatibilityPayload) => {
  const report = normalizeNativeEncoderCompatibilityReport(profile, payload);
  return { report, state: createCompletedEncoderCompatibility(profile, report) };
};

describe("encoder compatibility failure evidence", () => {
  it("RJ-01 surfaces the RootEncoder rejection sentence unchanged", () => {
    const cases: Array<[StudioProfile, string]> = [
      [keyframeProfile(), ROOT_MSG("keyframeIntervalSec")],
      [advProfile(), ROOT_MSG("keyframeIntervalSec, videoProfile, bitrateMode, audioSampleRateHz, audioChannels")]
    ];
    for (const [profile, message] of cases) {
      const { report, state } = check(profile, REJECT({ message }));
      expect(report.status).toBe("unsupported");
      expect(state.message).toBe(message);
      expect(state.message).not.toContain("Encoder check returned");
      expect(formatEncoderCompatibilityBlockMessage(state)).toBe(`${BLOCK_PREFIX}${message}`);
    }
  });

  it("RJ-02 rejects zero-dimension evidence even for the settings rejection stage", () => {
    const { report, state } = check(keyframeProfile(), REJECT({ videoWidth: 0, videoHeight: 0, videoFps: 0 }));
    expect(report.status).toBe("unknown");
    expect(report.failedStage).toBe("schema-validation");
    expect(report.message).toBe(SCHEMA_MESSAGE);
    expect(state.status).toBe("error");
  });

  it("RJ-03 reports a direct-publisher capability failure as unsupported", () => {
    const profile: StudioProfile = {
      ...withQuality({ ...P0, id: "quality-custom", bitrateMode: "vbr" }),
      androidPublisherMode: "mediacodec"
    };
    const message = "The selected AVC encoder does not support VBR bitrate mode.";
    const { state } = check(
      profile,
      REJECT({
        failedStage: "video-capabilities",
        videoMime: "video/avc",
        audioMime: "audio/mp4a-latm",
        message
      })
    );
    expect(state.status).toBe("unsupported");
    expect(state.message).toBe(message);
    expect(state.profileKey).toBe("1280:720:30:3500:128:2:baseline:vbr:44100:2:mediacodec");
  });

  it("RJ-04 keeps the mismatch sentence when a failure observed another format", () => {
    const { state } = check(keyframeProfile(), REJECT({ videoHeight: 704 }));
    expect(state.message.startsWith("Encoder check returned 1280x704@30fps"), state.message).toBe(true);
  });
});
