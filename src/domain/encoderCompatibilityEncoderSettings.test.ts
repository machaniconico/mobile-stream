import { describe, expect, it } from "vitest";
import {
  createCompletedEncoderCompatibility,
  createEncoderCompatibilityProfileKey,
  normalizeNativeEncoderCompatibilityReport,
  selectCurrentEncoderCompatibility,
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
const DEFAULTS = {
  keyframeIntervalSec: 2,
  videoProfile: "baseline",
  bitrateMode: "cbr",
  audioSampleRateHz: 44100,
  audioChannels: 2
} as const;
const LEGACY_KEY = "1280:720:30:3500:128";
const ADV_KEY = "1280:720:30:3500:128:4:high:vbr:48000:1";
const UNCONFIRMED = "The native encoder check did not confirm the selected advanced encoder settings.";
const CHECKED_AT = 1_720_000_000_000;

const withQuality = (quality: QualityProfile): StudioProfile => ({ ...createDefaultStudioProfile(), quality });
const defaultProfile = () => createDefaultStudioProfile();
const advProfile = () => withQuality({ ...P0, id: "quality-custom", ...ADV });

const PASS = (): NativeEncoderCompatibilityPayload => ({
  schemaVersion: 1,
  evidenceKind: "compatibility-preflight",
  status: "pass",
  failureKind: "none",
  checkedAt: CHECKED_AT,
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

const payload = (extra: Record<string, unknown> = {}) =>
  ({ ...PASS(), ...extra }) as unknown as NativeEncoderCompatibilityPayload;

const advPayload = (extra: Record<string, unknown> = {}) =>
  payload({ videoBitrateMode: "vbr", audioSampleRate: 48_000, audioChannelCount: 1, ...extra });

const normalize = (profile: StudioProfile, native: NativeEncoderCompatibilityPayload) =>
  normalizeNativeEncoderCompatibilityReport(profile, native);

describe("encoder compatibility profile key", () => {
  it("EK-01 keeps the legacy five-field key for default encoder settings", () => {
    expect(createEncoderCompatibilityProfileKey(defaultProfile())).toBe(LEGACY_KEY);
    expect(
      createEncoderCompatibilityProfileKey(withQuality({ ...P0, keyframeIntervalSec: 2, videoProfile: "baseline" }))
    ).toBe(LEGACY_KEY);
  });

  it("EK-02 appends all five encoder settings when any is non-default", () => {
    expect(createEncoderCompatibilityProfileKey(advProfile())).toBe(ADV_KEY);
  });

  it("EK-03 appends resolved defaults for the untouched settings", () => {
    expect(createEncoderCompatibilityProfileKey(withQuality({ ...P0, keyframeIntervalSec: 1 }))).toBe(
      "1280:720:30:3500:128:1:baseline:cbr:44100:2"
    );
  });

  it("EK-04 changes the key for each individual setting", () => {
    const keys = Object.entries(ADV).map(([name, value]) =>
      createEncoderCompatibilityProfileKey(withQuality({ ...P0, [name]: value } as QualityProfile))
    );
    expect(keys).toHaveLength(5);
    expect(new Set(keys).size).toBe(5);
    expect(keys).not.toContain(LEGACY_KEY);
  });

  it("EK-05 ignores invalid encoder values in the key", () => {
    const quality = { ...P0, keyframeIntervalSec: 9, videoProfile: "High", audioChannels: "1" } as never;
    expect(createEncoderCompatibilityProfileKey(withQuality(quality))).toBe(LEGACY_KEY);
  });

  it("EK-06 invalidates a previous check when only an encoder setting changes", () => {
    const now = Date.now();
    const profile = defaultProfile();
    const state = createCompletedEncoderCompatibility(profile, normalize(profile, payload({ checkedAt: now })));
    expect(state.status).toBe("supported");

    const vbr = withQuality({ ...P0, id: "quality-custom", bitrateMode: "vbr" });
    expect(selectCurrentEncoderCompatibility(state, vbr, now)).toMatchObject({
      status: "unchecked",
      message: "Quality changed after the last check. Check this profile on the device."
    });
  });

  it("EK-07 keeps a current check when the encoder settings are unchanged", () => {
    const now = Date.now();
    const profile = advProfile();
    const state = createCompletedEncoderCompatibility(
      profile,
      normalize(profile, advPayload({ checkedAt: now, appliedEncoderSettings: { ...ADV } }))
    );
    expect(state.status).toBe("supported");
    expect(selectCurrentEncoderCompatibility(state, advProfile(), now)).toEqual(state);
  });
});

describe("encoder compatibility applied settings confirmation", () => {
  it("CN-01 accepts a legacy native payload for default settings", () => {
    expect(normalize(defaultProfile(), PASS()).status).toBe("supported");
  });

  it("CN-02 rejects an unconfirmed payload for non-default settings", () => {
    const report = normalize(advProfile(), PASS());
    expect(report.status).toBe("unknown");
    expect(report.message).toBe(UNCONFIRMED);
  });

  it("CN-03 accepts a payload that confirms the requested settings", () => {
    expect(normalize(advProfile(), advPayload({ appliedEncoderSettings: { ...ADV } })).status).toBe("supported");
  });

  it.each(Object.keys(DEFAULTS) as Array<keyof typeof DEFAULTS>)(
    "CN-04 rejects a payload whose applied settings differ in any field (%s)",
    (key) => {
      const appliedEncoderSettings = { ...ADV, [key]: DEFAULTS[key] };
      expect(normalize(advProfile(), advPayload({ appliedEncoderSettings })).status).toBe("unknown");
    }
  );

  it("CN-05 rejects applied settings that contradict a default request", () => {
    expect(normalize(defaultProfile(), payload({ appliedEncoderSettings: { ...ADV } })).status).toBe("unknown");
  });

  it.each([
    ["string", "x"],
    ["array", []],
    [
      "missing key",
      { keyframeIntervalSec: 4, videoProfile: "high", bitrateMode: "vbr", audioSampleRateHz: 48000 }
    ],
    ["wrong case profile", { ...ADV, videoProfile: "High" }],
    ["string channels", { ...ADV, audioChannels: "1" }]
  ] as Array<[string, unknown]>)("CN-06 treats malformed applied settings as absent (%s)", (_name, applied) => {
    expect(normalize(defaultProfile(), payload({ appliedEncoderSettings: applied })).status).toBe("supported");
    expect(normalize(advProfile(), advPayload({ appliedEncoderSettings: applied })).status).toBe("unknown");
  });

  it("CN-07 keeps native failures unchanged", () => {
    const report = normalize(
      advProfile(),
      payload({
        status: "fail",
        failureKind: "unsupported",
        videoConfigured: false,
        activeEncoderInstancesVerified: false,
        videoEncodedOutputCount: 0,
        audioEncodedOutputCount: 0,
        nativeStatusCode: -1,
        message: "High profile unavailable"
      })
    );
    expect(report.status).toBe("unsupported");
    expect(report.message).toBe("High profile unavailable");
  });

  it("CN-08 keeps a warning when the settings are confirmed", () => {
    const report = normalize(advProfile(), advPayload({ status: "warn", appliedEncoderSettings: { ...ADV } }));
    expect(report.status).toBe("warning");
  });

  it("CN-09 blocks start with an error state for unconfirmed settings", () => {
    const profile = advProfile();
    const state = createCompletedEncoderCompatibility(profile, normalize(profile, PASS()));
    expect(state.status).toBe("error");
    expect(state.message).toContain(UNCONFIRMED);
    expect(state.profileKey).toBe(ADV_KEY);
  });

  it("CN-10 keeps the report shape", () => {
    const report = normalize(advProfile(), advPayload({ appliedEncoderSettings: { ...ADV } }));
    const baseline = normalize(defaultProfile(), PASS());
    expect(report.requested).toEqual({
      width: 1280,
      height: 720,
      fps: 30,
      videoBitrateKbps: 3500,
      audioBitrateKbps: 128
    });
    expect(Object.keys(report).sort()).toEqual(Object.keys(baseline).sort());
  });
});
