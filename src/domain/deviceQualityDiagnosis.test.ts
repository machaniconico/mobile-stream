import { describe, expect, it } from "vitest";
import {
  classifyDeviceTier,
  normalizeNativeDeviceCapabilities,
  type DeviceCapabilityReport,
  type DeviceQualityDiagnosisTrigger
} from "./deviceQualityDiagnosis";
import { createEncoderCompatibilityProfileKey, normalizeNativeEncoderCompatibilityReport } from "./encoderCompatibility";
import {
  applyCustomQualitySettings,
  createDefaultStudioProfile,
  defaultQualityEncoderSettings,
  qualityProfiles,
  sparseEncoderSettings,
  type StudioProfile
} from "./profiles";
import { runDeviceQualityDiagnosis } from "../native/deviceQualityDiagnosisRunner";

const GIB = 2 ** 30;
const SAMPLED_AT = 1_720_000_000_000;
const LADDER = ["quality-ultra", "quality-sharp", "quality-motion", "quality-balanced", "quality-lightweight"];
const LEGACY_QUALITY_KEYS = ["id", "name", "width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"];

const androidPayload = (extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  platform: "android",
  sampledAt: SAMPLED_AT,
  totalMemoryBytes: 8 * GIB,
  cpuCoreCount: 8,
  lowRamDevice: false,
  apiLevel: 34,
  osMajorVersion: -1,
  lowPowerMode: false,
  thermalState: "nominal",
  ...extra
});

const iosPayload = (extra: Record<string, unknown> = {}) =>
  androidPayload({ platform: "ios", lowRamDevice: null, apiLevel: -1, osMajorVersion: 18, ...extra });

const caps = (extra: Partial<DeviceCapabilityReport> = {}): DeviceCapabilityReport => ({
  source: "android",
  sampledAt: SAMPLED_AT,
  memoryGb: 11.5,
  cpuCores: 8,
  lowRamDevice: false,
  apiLevel: 34,
  osMajorVersion: null,
  webgl2: null,
  lowPowerMode: false,
  thermalState: "nominal",
  ...extra
});

const ios = (extra: Partial<DeviceCapabilityReport> = {}) =>
  caps({ source: "ios", memoryGb: 5.5, cpuCores: 6, lowRamDevice: null, apiLevel: null, osMajorVersion: 18, ...extra });

const web = (extra: Partial<DeviceCapabilityReport> = {}) =>
  caps({ source: "web", memoryGb: 8, cpuCores: 8, lowRamDevice: null, apiLevel: null, webgl2: true, ...extra });

type Outcome = "supported" | "unsupported";

const reportFor = (profile: StudioProfile, outcome: Outcome) => {
  const { quality } = profile;
  const supported = outcome === "supported";
  return normalizeNativeEncoderCompatibilityReport(profile, {
    schemaVersion: 1,
    evidenceKind: "compatibility-preflight",
    status: supported ? "pass" : "fail",
    failureKind: supported ? "none" : "unsupported",
    checkedAt: Date.now(),
    activeEncoderInstancesVerified: supported,
    videoEncodedOutputCount: supported ? 1 : 0,
    audioEncodedOutputCount: supported ? 1 : 0,
    videoBackend: "mediacodec-h264",
    audioBackend: "mediacodec-aac",
    videoCodecName: "hardware-avc",
    audioCodecName: "hardware-aac",
    videoMime: "video/avc",
    audioMime: "audio/mp4a-latm",
    videoConfigured: supported,
    audioConfigured: true,
    videoColorFormat: "surface",
    videoBitrateMode: "cbr",
    videoWidth: quality.width,
    videoHeight: quality.height,
    videoFps: quality.fps,
    videoBitrateKbps: quality.videoBitrateKbps,
    audioBitrateKbps: quality.audioBitrateKbps,
    audioSampleRate: 44_100,
    audioChannelCount: 2,
    hardwareVideoEncoderRequired: false,
    hardwareVideoEncoderVerified: false,
    videoHardwareAccelerated: null,
    videoSoftwareOnly: null,
    videoProfileLevels: [],
    failedStage: "",
    nativeStatusCode: supported ? 0 : -1,
    message: supported ? "Encoder preflight passed." : "Unsupported"
  });
};

const diagnose = async (options: {
  report?: DeviceCapabilityReport;
  profile?: StudioProfile;
  trigger?: DeviceQualityDiagnosisTrigger;
  enginePlatform?: "mock" | "ios" | "android";
  decide?: (callIndex: number) => Outcome;
}) => {
  const inspected: StudioProfile[] = [];
  const outcome = await runDeviceQualityDiagnosis(
    {
      getCapabilities: async () => options.report ?? caps(),
      inspect: async (candidate) => {
        inspected.push(candidate);
        return reportFor(candidate, options.decide?.(inspected.length - 1) ?? "supported");
      },
      canContinue: () => true,
      now: () => Date.now()
    },
    {
      trigger: options.trigger ?? "manual",
      profile: options.profile ?? createDefaultStudioProfile(),
      enginePlatform: options.enginePlatform ?? "android"
    }
  );
  return { outcome, inspected };
};

const completed = async (options: Parameters<typeof diagnose>[0]) => {
  const { outcome } = await diagnose(options);
  if (outcome.status !== "completed") throw new Error(`diagnosis failed: ${outcome.failure}`);
  return outcome.result;
};

const presetIdOf = (candidate: StudioProfile) =>
  qualityProfiles.find(
    (preset) =>
      preset.fps === candidate.quality.fps && preset.videoBitrateKbps === candidate.quality.videoBitrateKbps
  )?.id;

const portraitProfile = (): StudioProfile => ({
  ...createDefaultStudioProfile(),
  quality: { ...qualityProfiles[0], id: "quality-custom", width: 720, height: 1280 }
});

describe("normalizeNativeDeviceCapabilities", () => {
  it("DQ-01 converts an Android payload into half-gigabyte memory and integer cores", () => {
    expect(
      normalizeNativeDeviceCapabilities("android", androidPayload({ totalMemoryBytes: Math.round(7.4 * GIB) }))
    ).toEqual(caps({ memoryGb: 7.5 }));
    expect(
      normalizeNativeDeviceCapabilities("android", androidPayload({ totalMemoryBytes: Math.round(3.7 * GIB) }))
    ).toEqual(caps({ memoryGb: 3.5 }));
  });

  it("DQ-02 rejects a wrong schema version, a platform mismatch, non-objects and arrays", () => {
    expect(normalizeNativeDeviceCapabilities("android", androidPayload({ schemaVersion: 2 }))).toBeNull();
    expect(normalizeNativeDeviceCapabilities("android", androidPayload({ schemaVersion: "1" }))).toBeNull();
    expect(normalizeNativeDeviceCapabilities("ios", androidPayload())).toBeNull();
    expect(normalizeNativeDeviceCapabilities("android", iosPayload())).toBeNull();
    for (const value of [null, undefined, 1, "payload", true, [], [androidPayload()]]) {
      expect(normalizeNativeDeviceCapabilities("android", value), JSON.stringify(value)).toBeNull();
    }
  });

  it.each([
    ["totalMemoryBytes", "8"],
    ["cpuCoreCount", 2.5],
    ["lowRamDevice", 1],
    ["thermalState", "hot"],
    ["sampledAt", 0]
  ])("DQ-03 rejects a wrongly typed %s", (key, value) => {
    expect(normalizeNativeDeviceCapabilities("android", androidPayload({ [key]: value }))).toBeNull();
  });

  it("DQ-04 accepts -1 as unknown and the iOS null and -1 fields", () => {
    expect(
      normalizeNativeDeviceCapabilities(
        "android",
        androidPayload({ totalMemoryBytes: -1, cpuCoreCount: -1, apiLevel: -1 })
      )
    ).toEqual(caps({ memoryGb: null, cpuCores: null, apiLevel: null }));
    expect(normalizeNativeDeviceCapabilities("ios", iosPayload())).toEqual(ios({ memoryGb: 8, cpuCores: 8 }));
  });

  it("DQ-05 does not propagate unknown keys", () => {
    const report = normalizeNativeDeviceCapabilities(
      "android",
      androidPayload({ model: "model-x", manufacturer: "maker-x" })
    );
    expect(report).toEqual(caps({ memoryGb: 8 }));
    expect(Object.keys(report ?? {}).sort()).toEqual(Object.keys(caps()).sort());
  });
});

describe("classifyDeviceTier", () => {
  it.each([
    [3.0, "entry"],
    [3.5, "standard"],
    [4.5, "standard"],
    [5.0, "high"],
    [6.5, "high"],
    [7.0, "ultra"]
  ] as const)("DQ-06 classifies Android memory %s GB as %s", (memoryGb, tier) => {
    const result = classifyDeviceTier(caps({ memoryGb }));
    expect(result.hardwareTier).toBe(tier);
    expect(result.tier).toBe(tier);
    expect(result.confidence).toBe("measured");
    expect(result.reasons).toEqual([`memory-${tier}`]);
  });

  it("DQ-07 caps Android tiers by core count", () => {
    expect(classifyDeviceTier(caps({ cpuCores: 6 }))).toEqual({
      hardwareTier: "standard",
      tier: "standard",
      confidence: "measured",
      reasons: ["memory-ultra", "cpu-limited"]
    });
    expect(classifyDeviceTier(caps({ cpuCores: 4 }))).toMatchObject({
      tier: "entry",
      reasons: ["memory-ultra", "cpu-limited"]
    });
    expect(classifyDeviceTier(caps({ cpuCores: null }))).toEqual({
      hardwareTier: "standard",
      tier: "standard",
      confidence: "partial",
      reasons: ["memory-ultra", "cpu-unknown"]
    });
  });

  it("DQ-08 forces entry for a low RAM device", () => {
    expect(classifyDeviceTier(caps({ memoryGb: 7.5, lowRamDevice: true }))).toMatchObject({
      hardwareTier: "entry",
      tier: "entry",
      reasons: ["memory-ultra", "low-ram-device"]
    });
  });

  it("DQ-09 caps a legacy Android API level at high", () => {
    expect(classifyDeviceTier(caps({ memoryGb: 7.5, apiLevel: 28 }))).toMatchObject({
      hardwareTier: "high",
      tier: "high",
      reasons: ["memory-ultra", "os-legacy"]
    });
    expect(classifyDeviceTier(caps({ memoryGb: 7.5, apiLevel: 29 }))).toMatchObject({
      tier: "ultra",
      reasons: ["memory-ultra"]
    });
  });

  it("DQ-10 treats unknown Android memory as standard", () => {
    expect(classifyDeviceTier(caps({ memoryGb: null }))).toEqual({
      hardwareTier: "standard",
      tier: "standard",
      confidence: "partial",
      reasons: ["memory-unknown"]
    });
  });

  it.each([
    [1.5, 6, "entry"],
    [2.0, 6, "standard"],
    [3.0, 6, "standard"],
    [3.5, 6, "high"],
    [4.5, 6, "high"],
    [5.0, 6, "ultra"],
    [5.5, 4, "high"],
    [5.5, 2, "standard"]
  ] as const)("DQ-11 classifies iOS %s GB with %s cores as %s", (memoryGb, cpuCores, tier) => {
    expect(classifyDeviceTier(ios({ memoryGb, cpuCores })).tier).toBe(tier);
  });

  it("DQ-12 classifies web devices", () => {
    expect(classifyDeviceTier(web()).tier).toBe("ultra");
    expect(classifyDeviceTier(web({ webgl2: false }))).toMatchObject({
      hardwareTier: "standard",
      tier: "standard",
      reasons: ["memory-ultra", "webgl2-unavailable"]
    });
    expect(classifyDeviceTier(web({ memoryGb: null }))).toMatchObject({
      tier: "high",
      confidence: "partial",
      reasons: ["memory-unknown"]
    });
    expect(classifyDeviceTier(web({ memoryGb: 4 })).tier).toBe("standard");
    expect(classifyDeviceTier(web({ memoryGb: 2 })).tier).toBe("entry");
    expect(classifyDeviceTier(web({ cpuCores: 2 })).tier).toBe("entry");
  });

  it("DQ-13 falls back when both memory and cores are unknown", () => {
    for (const report of [caps, ios, web]) {
      expect(classifyDeviceTier(report({ memoryGb: null, cpuCores: null })).confidence).toBe("fallback");
    }
  });

  it("DQ-14 applies transient ceilings without changing the hardware tier", () => {
    expect(classifyDeviceTier(caps({ lowPowerMode: true }))).toMatchObject({
      hardwareTier: "ultra",
      tier: "high",
      reasons: ["memory-ultra", "low-power-mode"]
    });
    for (const thermalState of ["serious", "critical"] as const) {
      expect(classifyDeviceTier(caps({ thermalState }))).toMatchObject({
        hardwareTier: "ultra",
        tier: "standard",
        reasons: ["memory-ultra", "thermal-elevated"]
      });
    }
    expect(classifyDeviceTier(caps({ thermalState: "fair" }))).toMatchObject({
      hardwareTier: "ultra",
      tier: "ultra",
      reasons: ["memory-ultra"]
    });
  });

  it("DQ-15 lists the base reason first and only ceilings that lowered the tier", () => {
    expect(
      classifyDeviceTier(caps({ memoryGb: 2, lowPowerMode: true, thermalState: "critical" })).reasons
    ).toEqual(["memory-entry"]);
    expect(
      classifyDeviceTier(caps({ cpuCores: 6, lowPowerMode: true, thermalState: "serious" })).reasons
    ).toEqual(["memory-ultra", "cpu-limited"]);
  });
});

describe("device quality ladder and recommendation", () => {
  it("DQ-16 starts the ladder at the tier position and limits the probe count", async () => {
    const cases = [
      [11.5, LADDER],
      [5.0, LADDER.slice(1)],
      [4.0, LADDER.slice(3)],
      [2.0, LADDER.slice(4)]
    ] as const;
    for (const [memoryGb, expected] of cases) {
      for (const [trigger, limit] of [
        ["manual", 5],
        ["initial", 3]
      ] as const) {
        const { inspected } = await diagnose({
          report: caps({ memoryGb }),
          trigger,
          decide: () => "unsupported"
        });
        expect(inspected.map(presetIdOf), `${trigger} ${memoryGb}`).toEqual(expected.slice(0, limit));
      }
    }
  });

  it("DQ-17 keeps every landscape and portrait candidate on default encoder settings", async () => {
    const advanced = applyCustomQualitySettings(createDefaultStudioProfile(), {
      keyframeIntervalSec: 4,
      videoProfile: "high",
      bitrateMode: "vbr",
      audioSampleRateHz: 48000,
      audioChannels: 1
    });
    for (const profile of [createDefaultStudioProfile(), portraitProfile(), advanced]) {
      const { inspected } = await diagnose({ profile, decide: () => "unsupported" });
      expect(inspected).toHaveLength(5);
      for (const candidate of inspected) {
        expect(sparseEncoderSettings(candidate.quality)).toEqual({});
        expect(createEncoderCompatibilityProfileKey(candidate).split(":")).toHaveLength(5);
        expect(candidate.quality.height > candidate.quality.width).toBe(
          profile.quality.height > profile.quality.width
        );
      }
    }
  });

  it("DQ-18 always recommends default encoder settings with a platform policy", async () => {
    const rootencoder = createDefaultStudioProfile();
    const mediacodec: StudioProfile = { ...rootencoder, androidPublisherMode: "mediacodec" };
    const cases = [
      ["android", rootencoder, caps(), "defaults-required"],
      ["android", mediacodec, caps(), "defaults-recommended"],
      ["ios", rootencoder, ios(), "defaults-recommended"],
      ["mock", rootencoder, caps({ source: "mock" }), "defaults-recommended"]
    ] as const;
    for (const [enginePlatform, profile, report, policy] of cases) {
      const result = await completed({ enginePlatform, profile, report });
      expect(result.encoderSettings).toEqual(defaultQualityEncoderSettings);
      expect(result.encoderSettingsPolicy, enginePlatform).toBe(policy);
    }
  });

  it("DQ-19 hints H.264 High only for high tiers on iOS or Android MediaCodec", async () => {
    const rootencoder = createDefaultStudioProfile();
    const mediacodec: StudioProfile = { ...rootencoder, androidPublisherMode: "mediacodec" };
    for (const memoryGb of [5.0, 11.5]) {
      expect((await completed({ profile: mediacodec, report: caps({ memoryGb }) })).videoProfileHint).toBe("high");
      expect((await completed({ profile: rootencoder, report: caps({ memoryGb }) })).videoProfileHint).toBeNull();
      expect(
        (await completed({ enginePlatform: "mock", report: caps({ source: "mock", memoryGb }) })).videoProfileHint
      ).toBeNull();
    }
    for (const memoryGb of [4.0, 5.5]) {
      expect((await completed({ enginePlatform: "ios", report: ios({ memoryGb }) })).videoProfileHint).toBe("high");
    }
    for (const memoryGb of [1.5, 3.0]) {
      expect((await completed({ enginePlatform: "ios", report: ios({ memoryGb }) })).videoProfileHint).toBeNull();
    }
    expect((await completed({ profile: mediacodec, report: caps({ memoryGb: 4 }) })).videoProfileHint).toBeNull();
  });

  it("DQ-20 leaves the default studio profile unchanged", () => {
    const profile = createDefaultStudioProfile();
    expect(profile.quality).toMatchObject({
      id: "quality-balanced",
      width: 1280,
      height: 720,
      fps: 30,
      videoBitrateKbps: 3500,
      audioBitrateKbps: 128
    });
    expect(Object.keys(profile.quality).sort()).toEqual([...LEGACY_QUALITY_KEYS].sort());
    expect(profile.androidPublisherMode).toBe("rootencoder");
    for (const key of Object.keys(profile)) {
      expect(key).not.toMatch(/diagnos|capabilit|deviceTier|benchmark|initialQuality/i);
    }
  });
});
