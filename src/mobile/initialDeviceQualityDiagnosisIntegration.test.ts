/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => {
  const state = { profileJson: null as string | null, claimed: false };
  return {
    state,
    saveProfile: vi.fn(async (profileJson: string) => {
      state.profileJson = profileJson;
      return true;
    }),
    loadProfile: vi.fn(async (): Promise<string | null> => state.profileJson),
    clearProfile: vi.fn(async () => {
      state.profileJson = null;
      return true;
    }),
    claimInitialQualityDiagnosis: vi.fn(async () => {
      if (state.claimed) return false;
      state.claimed = true;
      return true;
    })
  };
});

vi.mock("react-native", () => ({
  NativeModules: {
    LiveCasterSecureStore: {
      saveProfile: native.saveProfile,
      loadProfile: native.loadProfile,
      clearProfile: native.clearProfile
    },
    LiveCasterNative: {
      claimInitialQualityDiagnosis: native.claimInitialQualityDiagnosis
    }
  }
}));

import appSource from "../app/App.tsx?raw";
import type { DeviceCapabilityReport } from "../domain/deviceQualityDiagnosis";
import type { NativeEncoderCompatibilityReport } from "../domain/encoderCompatibility";
import { createDefaultStudioProfile, qualityProfiles, type StudioProfile } from "../domain/profiles";
import { shouldRunInitialDeviceQualityDiagnosis } from "../native/initialDeviceQualityDiagnosis";
import { MockLiveCaster } from "../native/MockLiveCaster";
import { createDeviceQualityDiagnosisController } from "../native/useDeviceQualityDiagnosis";
import { claimInitialQualityDiagnosis } from "./initialQualityDiagnosisLatch";
import mobileAppSource from "./MobileApp.tsx?raw";
import { loadSecureProfileState } from "./secureProfileStore";

const ultraPreset = () => {
  const found = qualityProfiles.find((quality) => quality.id === "quality-ultra");
  if (!found) throw new Error("missing preset quality-ultra");
  return found;
};

const ultraCapabilities = (): DeviceCapabilityReport => ({
  source: "mock",
  sampledAt: 1_720_000_000_000,
  memoryGb: 11.5,
  cpuCores: 8,
  lowRamDevice: false,
  apiLevel: null,
  osMajorVersion: null,
  webgl2: null,
  lowPowerMode: false,
  thermalState: "nominal"
});

type ProfileUpdate = StudioProfile | ((current: StudioProfile) => StudioProfile);

/** One app process: a fresh in-memory profile, engine and diagnosis controller. */
const createApp = (
  options: {
    capabilities?: DeviceCapabilityReport | null;
    inspect?: (profile: StudioProfile) => Promise<NativeEncoderCompatibilityReport>;
  } = {}
) => {
  const engine = new MockLiveCaster({
    deviceCapabilities: options.capabilities === undefined ? ultraCapabilities() : options.capabilities
  });
  const host = { profile: createDefaultStudioProfile() };
  const setProfile = vi.fn((update: ProfileUpdate) => {
    host.profile = typeof update === "function" ? update(host.profile) : update;
  });
  const getCapabilities = vi.fn(() => engine.getDeviceCapabilities());
  const inspect = vi.fn(options.inspect ?? ((profile: StudioProfile) => engine.inspectEncoder(profile)));
  const controller = createDeviceQualityDiagnosisController({
    enginePlatform: "mock",
    getProfile: () => host.profile,
    setProfile,
    getCapabilities,
    inspect,
    canContinue: () => engine.getSnapshot().state.status === "idle",
    now: () => Date.now(),
    onStateChange: () => undefined
  });
  const run = vi.spyOn(controller, "run");
  const startedRef = { current: false };

  /** The SPEC §3.7 mobile startup sequence, guarded by a ref against a double effect. */
  const start = async () => {
    if (startedRef.current) return;
    startedRef.current = true;
    const stored = await loadSecureProfileState();
    if (stored.status === "loaded") setProfile(stored.profile);
    const shouldRun = await shouldRunInitialDeviceQualityDiagnosis({
      storedProfileState: stored.status === "loaded" ? "present" : stored.status,
      e2eActive: false,
      claim: claimInitialQualityDiagnosis
    });
    if (shouldRun) await controller.run("initial");
  };

  return { host, controller, setProfile, getCapabilities, inspect, run, start };
};

describe("initial device quality diagnosis integration", () => {
  beforeEach(() => {
    native.state.profileJson = null;
    native.state.claimed = false;
    native.saveProfile.mockClear();
    native.loadProfile.mockClear();
    native.clearProfile.mockClear();
    native.claimInitialQualityDiagnosis.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("IA-01 loads the mobile profile through loadSecureProfileState", () => {
    expect(mobileAppSource).toContain("loadSecureProfileState()");
    expect(mobileAppSource).not.toMatch(/loadSecureProfile\(\)\s*\.catch\(\(\) => null\)/);
  });

  it("IA-02 starts the initial run only behind the gate in both apps", () => {
    for (const [name, text] of [
      ["MobileApp.tsx", mobileAppSource],
      ["App.tsx", appSource]
    ]) {
      const gate = text.indexOf("shouldRunInitialDeviceQualityDiagnosis(");
      expect(gate, name).toBeGreaterThanOrEqual(0);
      expect(text.slice(gate), name).toMatch(/\brun\w*\(\s*["']initial["']\s*\)/i);
      expect(text, name).toContain("claimInitialQualityDiagnosis");
    }
    expect(appSource).toMatch(/useState[^;]{0,120}readStoredProfileState/);
  });

  it("IA-03 applies ultra on a first launch with an ultra device", async () => {
    const app = createApp();

    await app.start();

    expect(native.claimInitialQualityDiagnosis).toHaveBeenCalledTimes(1);
    expect(app.host.profile.quality).toBe(ultraPreset());
    expect(app.controller.getState()).toMatchObject({
      phase: "completed",
      applied: true,
      undone: false,
      result: { trigger: "initial", presetId: "quality-ultra" }
    });
  });

  it("IA-04 leaves an existing profile untouched", async () => {
    const base = createDefaultStudioProfile();
    native.state.profileJson = JSON.stringify({ ...base, androidPublisherMode: "mediacodec" });
    const stored = await loadSecureProfileState();
    if (stored.status !== "loaded") throw new Error("expected a loaded profile");
    const app = createApp();

    await app.start();

    expect(app.host.profile).toEqual(stored.profile);
    expect(native.claimInitialQualityDiagnosis).not.toHaveBeenCalled();
    expect(app.getCapabilities).not.toHaveBeenCalled();
    expect(app.inspect).not.toHaveBeenCalled();
    expect(app.controller.getState()).toEqual({ phase: "idle" });
  });

  it("IA-05 keeps the default profile when the initial probe fails", async () => {
    const app = createApp({
      inspect: async () => {
        throw new Error("native failure");
      }
    });

    await app.start();

    expect(app.host.profile).toEqual(createDefaultStudioProfile());
    expect(app.controller.getState()).toEqual({ phase: "failed", trigger: "initial", failure: "probe-error" });
  });

  it("IA-05 keeps the default profile when capabilities are unavailable", async () => {
    const app = createApp({ capabilities: null });

    await app.start();

    expect(app.host.profile).toEqual(createDefaultStudioProfile());
    expect(app.controller.getState()).toEqual({
      phase: "failed",
      trigger: "initial",
      failure: "capabilities-unavailable"
    });
  });

  it("IA-05 keeps the default profile when the initial probe times out", async () => {
    vi.useFakeTimers();
    const app = createApp({ inspect: () => new Promise<NativeEncoderCompatibilityReport>(() => undefined) });

    const pending = app.start();
    await vi.advanceTimersByTimeAsync(20_000);
    await pending;

    expect(app.inspect).toHaveBeenCalledTimes(1);
    expect(app.host.profile).toEqual(createDefaultStudioProfile());
    expect(app.controller.getState()).toEqual({ phase: "failed", trigger: "initial", failure: "timeout" });
  });

  it("IA-06 claims once and applies once under a double evaluation", async () => {
    const app = createApp();

    await Promise.all([app.start(), app.start()]);

    expect(native.claimInitialQualityDiagnosis).toHaveBeenCalledTimes(1);
    expect(app.run).toHaveBeenCalledTimes(1);
    expect(app.setProfile).toHaveBeenCalledTimes(1);
    expect(app.host.profile.quality).toBe(ultraPreset());

    const gate = appSource.indexOf("shouldRunInitialDeviceQualityDiagnosis(");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(appSource.slice(Math.max(0, gate - 800), gate + 200)).toContain(".current");
  });

  it("IA-06 lets the durable latch admit only one of two unguarded evaluations", async () => {
    const evaluate = () =>
      shouldRunInitialDeviceQualityDiagnosis({
        storedProfileState: "absent",
        e2eActive: false,
        claim: claimInitialQualityDiagnosis
      });

    const results = await Promise.all([evaluate(), evaluate()]);

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("IA-07 does not diagnose again on a second launch", async () => {
    await createApp().start();
    expect(native.state.profileJson).toBeNull();
    const second = createApp();

    await second.start();

    expect(native.claimInitialQualityDiagnosis).toHaveBeenCalledTimes(2);
    expect(second.run).not.toHaveBeenCalled();
    expect(second.getCapabilities).not.toHaveBeenCalled();
    expect(second.inspect).not.toHaveBeenCalled();
    expect(second.host.profile).toEqual(createDefaultStudioProfile());
  });
});
