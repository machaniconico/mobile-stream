import { describe, expect, it, vi } from "vitest";
import type { DeviceCapabilityReport } from "../domain/deviceQualityDiagnosis";
import {
  normalizeNativeEncoderCompatibilityReport,
  type NativeEncoderCompatibilityReport
} from "../domain/encoderCompatibility";
import { createDefaultStudioProfile, qualityProfiles, type StudioProfile } from "../domain/profiles";
import { createDeviceQualityDiagnosisController } from "./useDeviceQualityDiagnosis";

const preset = (id: string) => {
  const found = qualityProfiles.find((quality) => quality.id === id);
  if (!found) throw new Error(`missing preset ${id}`);
  return found;
};

const caps = (extra: Partial<DeviceCapabilityReport> = {}): DeviceCapabilityReport => ({
  source: "android",
  sampledAt: 1_720_000_000_000,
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

const passReport = (profile: StudioProfile): NativeEncoderCompatibilityReport => {
  const { quality } = profile;
  return normalizeNativeEncoderCompatibilityReport(profile, {
    schemaVersion: 1,
    evidenceKind: "compatibility-preflight",
    status: "pass",
    failureKind: "none",
    checkedAt: Date.now(),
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
    nativeStatusCode: 0,
    message: "Encoder preflight passed."
  });
};

type ProfileUpdate = StudioProfile | ((current: StudioProfile) => StudioProfile);

const setup = (
  options: {
    profile?: StudioProfile;
    report?: DeviceCapabilityReport;
    inspect?: (profile: StudioProfile) => Promise<NativeEncoderCompatibilityReport>;
  } = {}
) => {
  const host = {
    profile: options.profile ?? createDefaultStudioProfile(),
    allowed: true,
    beforeApply: undefined as (() => void) | undefined
  };
  const setProfile = vi.fn((update: ProfileUpdate) => {
    host.beforeApply?.();
    host.profile = typeof update === "function" ? update(host.profile) : update;
  });
  const getCapabilities = vi.fn(async () => options.report ?? caps());
  const inspect = vi.fn(options.inspect ?? (async (profile: StudioProfile) => passReport(profile)));
  const onStateChange = vi.fn();
  const controller = createDeviceQualityDiagnosisController({
    enginePlatform: "android",
    getProfile: () => host.profile,
    setProfile,
    getCapabilities,
    inspect,
    canContinue: () => host.allowed,
    now: () => Date.now(),
    onStateChange
  });
  return { host, controller, setProfile, getCapabilities, inspect, onStateChange };
};

/** Probe that stays pending until `release` is called. */
const gatedInspect = () => {
  const releases: Array<() => void> = [];
  const inspect = (profile: StudioProfile) =>
    new Promise<NativeEncoderCompatibilityReport>((resolve) => {
      releases.push(() => resolve(passReport(profile)));
    });
  const started = () => vi.waitFor(() => expect(releases.length).toBeGreaterThan(0));
  const release = () => releases.splice(0).forEach((next) => next());
  return { inspect, started, release };
};

describe("device quality diagnosis controller", () => {
  it("DH-01 replaces only the quality on completion", async () => {
    const original: StudioProfile = { ...createDefaultStudioProfile(), customQualityPresets: [] };
    const { host, controller, onStateChange } = setup({ profile: original });
    expect(controller.getState()).toEqual({ phase: "idle" });

    await controller.run("manual");

    expect(host.profile.quality).toBe(preset("quality-ultra"));
    expect(Object.keys(host.profile).sort()).toEqual(Object.keys(original).sort());
    for (const key of Object.keys(original) as Array<keyof StudioProfile>) {
      if (key !== "quality") expect(host.profile[key], key).toBe(original[key]);
    }
    const state = controller.getState();
    expect(state).toMatchObject({ phase: "completed", applied: true, undone: false });
    if (state.phase !== "completed") throw new Error("not completed");
    expect(state.previousQuality).toBe(original.quality);
    expect(state.result.quality).toBe(host.profile.quality);
    expect(onStateChange).toHaveBeenLastCalledWith(state);
  });

  it("DH-02 does not apply when the quality reference changed during diagnosis", async () => {
    const gate = gatedInspect();
    const { host, controller } = setup({ inspect: gate.inspect });
    const pending = controller.run("manual");
    await gate.started();
    expect(controller.getState()).toEqual({ phase: "running", trigger: "manual" });
    const edited: StudioProfile = { ...host.profile, quality: { ...host.profile.quality } };
    host.profile = edited;
    gate.release();
    await pending;

    expect(host.profile).toBe(edited);
    expect(controller.getState()).toEqual({ phase: "failed", trigger: "manual", failure: "superseded" });
  });

  it("DH-02 rechecks the guard inside the functional profile update", async () => {
    const { host, controller } = setup();
    let edited: StudioProfile | undefined;
    host.beforeApply = () => {
      edited = { ...host.profile, quality: { ...host.profile.quality } };
      host.profile = edited;
    };
    await controller.run("manual");

    expect(edited).toBeDefined();
    expect(host.profile).toBe(edited);
  });

  it("DH-03 does not apply when the publisher mode changed during diagnosis", async () => {
    const gate = gatedInspect();
    const { host, controller } = setup({ inspect: gate.inspect });
    const pending = controller.run("manual");
    await gate.started();
    const edited: StudioProfile = { ...host.profile, androidPublisherMode: "mediacodec" };
    host.profile = edited;
    gate.release();
    await pending;

    expect(host.profile).toBe(edited);
    expect(controller.getState()).toEqual({ phase: "failed", trigger: "manual", failure: "superseded" });
  });

  it("DH-04 leaves the profile alone when the recommendation already matches", async () => {
    const original = createDefaultStudioProfile();
    const { host, controller } = setup({ profile: original, report: caps({ memoryGb: 4 }) });
    await controller.run("manual");

    expect(host.profile).toBe(original);
    expect(controller.getState()).toMatchObject({
      phase: "completed",
      applied: false,
      undone: false,
      result: { presetId: "quality-balanced" }
    });
  });

  it("DH-05 ignores a second run while running", async () => {
    const gate = gatedInspect();
    const { controller, inspect, getCapabilities } = setup({ inspect: gate.inspect });
    const first = controller.run("manual");
    const second = controller.run("manual");
    await gate.started();
    const third = controller.run("initial");
    gate.release();
    await Promise.all([first, second, third]);

    expect(getCapabilities).toHaveBeenCalledTimes(1);
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toMatchObject({ phase: "completed", result: { trigger: "manual" } });
  });

  it("DH-06 restores the previous quality only while the applied quality is current", async () => {
    const original = createDefaultStudioProfile();
    const { host, controller, setProfile } = setup({ profile: original });
    await controller.run("manual");
    controller.undo();

    expect(host.profile.quality).toBe(original.quality);
    expect(controller.getState()).toMatchObject({ phase: "completed", undone: true });
    const calls = setProfile.mock.calls.length;
    controller.undo();
    expect(setProfile.mock.calls.length).toBe(calls);
  });

  it("DH-06 does nothing after the quality was edited", async () => {
    const { host, controller } = setup();
    await controller.run("manual");
    const edited: StudioProfile = { ...host.profile, quality: { ...host.profile.quality } };
    host.profile = edited;
    controller.undo();

    expect(host.profile).toBe(edited);
    expect(controller.getState()).toMatchObject({ phase: "completed", undone: false });
  });

  it("DH-07 ignores undo while locked", async () => {
    const { host, controller } = setup();
    await controller.run("manual");
    const applied = host.profile;
    host.allowed = false;
    controller.undo();

    expect(host.profile).toBe(applied);
    expect(controller.getState()).toMatchObject({ phase: "completed", undone: false });
  });

  it("DH-08 keeps the same profile reference on failure", async () => {
    const original = createDefaultStudioProfile();
    const { host, controller } = setup({
      profile: original,
      inspect: async () => {
        throw new Error("native failure");
      }
    });
    await controller.run("manual");

    expect(host.profile).toBe(original);
    expect(controller.getState()).toEqual({ phase: "failed", trigger: "manual", failure: "probe-error" });
  });
});
