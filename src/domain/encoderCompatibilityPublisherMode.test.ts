import { describe, expect, it } from "vitest";
import {
  createCheckingEncoderCompatibility,
  createCompletedEncoderCompatibility,
  createEncoderCompatibilityProfileKey,
  createFailedEncoderCompatibility,
  createUncheckedEncoderCompatibility,
  normalizeNativeEncoderCompatibilityReport,
  selectCurrentEncoderCompatibility,
  type NativeEncoderCompatibilityPayload
} from "./encoderCompatibility";
import { createDefaultStudioProfile, qualityProfiles, type StudioProfile } from "./profiles";

const P0 = qualityProfiles[0];
const ADV = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;
const LEGACY_KEY = "1280:720:30:3500:128";
const MC_KEY = "1280:720:30:3500:128:mediacodec";
const CHANGED = "Quality changed after the last check. Check this profile on the device.";
const ROOT_MSG = (names: string) =>
  `RootEncoder compatibility publisher cannot apply advanced encoder settings (${names}). Switch the Android publisher to MediaCodec or restore the default encoder settings.`;

const defaultProfile = () => createDefaultStudioProfile();
const mcProfile = (): StudioProfile => ({ ...createDefaultStudioProfile(), androidPublisherMode: "mediacodec" });

const PASS = (checkedAt: number): NativeEncoderCompatibilityPayload => ({
  schemaVersion: 1,
  evidenceKind: "compatibility-preflight",
  status: "pass",
  failureKind: "none",
  checkedAt,
  activeEncoderInstancesVerified: true,
  videoEncodedOutputCount: 1,
  audioEncodedOutputCount: 1,
  videoBackend: "mediacodec-h264",
  audioBackend: "mediacodec-aac",
  videoCodecName: "hardware-avc",
  audioCodecName: "hardware-aac",
  videoMime: "video/avc",
  audioMime: "audio/mp4a-latm",
  videoConfigured: true,
  audioConfigured: true,
  videoColorFormat: "surface",
  videoBitrateMode: "cbr",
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
  failedStage: "",
  nativeStatusCode: 0,
  message: "Encoder preflight passed."
});

/** RootEncoder rejection of non-default encoder settings (SPEC Amendment 1, REJECT). */
const REJECT = (checkedAt: number): NativeEncoderCompatibilityPayload => ({
  ...PASS(checkedAt),
  status: "fail",
  failureKind: "unsupported",
  nativeStatusCode: -1,
  failedStage: "encoder-settings-unsupported",
  message: ROOT_MSG("keyframeIntervalSec"),
  activeEncoderInstancesVerified: false,
  videoConfigured: false,
  audioConfigured: false,
  videoEncodedOutputCount: 0,
  audioEncodedOutputCount: 0,
  videoBackend: "none",
  audioBackend: "none",
  videoCodecName: "",
  audioCodecName: "",
  videoMime: "",
  audioMime: "",
  videoColorFormat: "",
  videoBitrateMode: ""
});

const completed = (profile: StudioProfile, payload: NativeEncoderCompatibilityPayload) =>
  createCompletedEncoderCompatibility(profile, normalizeNativeEncoderCompatibilityReport(profile, payload));

describe("encoder compatibility publisher mode key", () => {
  it("PK-01 keeps the legacy key for the default publisher and bare quality input", () => {
    expect(createEncoderCompatibilityProfileKey(defaultProfile())).toBe(LEGACY_KEY);
    expect(createEncoderCompatibilityProfileKey(P0)).toBe(LEGACY_KEY);
    expect(createEncoderCompatibilityProfileKey({ quality: P0 })).toBe(LEGACY_KEY);
    for (const mode of ["MediaCodec", "", undefined]) {
      expect(
        createEncoderCompatibilityProfileKey({ ...defaultProfile(), androidPublisherMode: mode as never }),
        String(mode)
      ).toBe(LEGACY_KEY);
    }
  });

  it("PK-02 appends the publisher segment for MediaCodec", () => {
    expect(createEncoderCompatibilityProfileKey(mcProfile())).toBe(MC_KEY);
  });

  it("PK-03 appends the publisher segment after the encoder settings", () => {
    const profile: StudioProfile = { ...mcProfile(), quality: { ...P0, id: "quality-custom", ...ADV } };
    expect(createEncoderCompatibilityProfileKey(profile)).toBe("1280:720:30:3500:128:4:high:vbr:48000:1:mediacodec");
  });

  it("PK-04 invalidates a check when only the publisher mode changes", () => {
    const now = Date.now();
    const cases: Array<[StudioProfile, StudioProfile]> = [
      [defaultProfile(), mcProfile()],
      [mcProfile(), defaultProfile()]
    ];
    for (const [checked, selected] of cases) {
      const state = completed(checked, PASS(now));
      expect(state.status).toBe("supported");
      expect(selectCurrentEncoderCompatibility(state, selected, now)).toMatchObject({
        status: "unchecked",
        message: CHANGED
      });
    }
  });

  it("PK-05 binds every state constructor to the publisher mode", () => {
    const now = Date.now();
    const profile = mcProfile();
    const done = completed(profile, PASS(now));
    expect(done.profileKey).toBe(MC_KEY);
    expect(createCheckingEncoderCompatibility(profile).profileKey).toBe(MC_KEY);
    expect(createUncheckedEncoderCompatibility(profile).profileKey).toBe(MC_KEY);
    expect(createFailedEncoderCompatibility(profile, "probe failed").profileKey).toBe(MC_KEY);
    expect(selectCurrentEncoderCompatibility(done, mcProfile(), now)).toEqual(done);
  });

  it("PK-06 clears a RootEncoder rejection after switching to MediaCodec", () => {
    const now = Date.now();
    const rootProfile: StudioProfile = {
      ...defaultProfile(),
      quality: { ...P0, id: "quality-custom", keyframeIntervalSec: 4 }
    };
    const rejected = completed(rootProfile, REJECT(now));
    expect(rejected.status).toBe("unsupported");
    expect(
      selectCurrentEncoderCompatibility(rejected, { ...rootProfile, androidPublisherMode: "mediacodec" }, now).status
    ).toBe("unchecked");
  });
});
