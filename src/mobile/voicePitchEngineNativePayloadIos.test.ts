import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createDefaultScene } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";

// PR C acceptance tests (SPEC section 6.4, J1 .. J5): the iOS side of the JS payload gate.
// Written before the implementation; do not edit after the criteria are locked.
// The react-native mock keeps one mutable NativeModules object; every test installs a native module and loads a fresh
// copy of the iOS wrapper, because it captures NativeModules.LiveCasterNative at import time.

const native = vi.hoisted(() => ({ modules: {} as Record<string, unknown>, platform: { OS: "ios" } as { OS: string } }));

vi.mock("react-native", () => ({
  NativeModules: native.modules,
  Platform: native.platform,
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => undefined };
    }
  }
}));

const MISSING = Symbol("missing");
type FlagValue = unknown | typeof MISSING;

const snapshotOf = () => ({
  platform: "ios" as const,
  snapshotSequence: 1,
  state: { ...initialStreamState, status: "preparing" as const },
  health: initialStreamState.health,
  nativeRuntime: null
});

interface InstalledNative {
  prepare: ReturnType<typeof vi.fn>;
  updateQuality: ReturnType<typeof vi.fn>;
}

const installIosNative = (flag: FlagValue = MISSING): InstalledNative => {
  for (const key of Object.keys(native.modules)) {
    delete native.modules[key];
  }
  native.platform.OS = "ios";
  const module = {
    prepare: vi.fn(async () => snapshotOf()),
    updateQuality: vi.fn(async () => snapshotOf()),
    getSnapshot: vi.fn(async () => snapshotOf()),
    inspectEncoder: vi.fn(async () => ({})),
    addListener: vi.fn(),
    removeListeners: vi.fn(),
    ...(flag === MISSING ? {} : { voicePitchSignalsmithEnabled: flag })
  };
  native.modules.LiveCasterNative = module;
  return module;
};

const profileWithEngine = (engine: unknown): StudioProfile => {
  const base = createDefaultStudioProfile();
  return { ...base, micEffects: { ...base.micEffects, voicePitchEngine: engine } as unknown as StudioProfile["micEffects"] };
};

const loadIos = async () => {
  vi.resetModules();
  const { IOSLiveCaster } = await import("./IOSLiveCaster");
  return new IOSLiveCaster();
};

const sentProfile = (call: unknown[] | undefined, index: number): Record<string, unknown> & { micEffects: Record<string, unknown> } =>
  JSON.parse(String(call?.[index])) as Record<string, unknown> & { micEffects: Record<string, unknown> };

const withoutEngine = (micEffects: Record<string, unknown>): Record<string, unknown> => {
  const { voicePitchEngine: _removed, ...rest } = micEffects;
  return rest;
};

// Same seven rows as the Android gate (voicePitchEngineNativePayload.test.ts), now exercised on iOS.
const IOS_CASES: Array<[string, FlagValue, string, string]> = [
  ["flag true + signalsmith profile", true, "signalsmith", "signalsmith"],
  ["flag true + legacy profile", true, "legacy", "legacy"],
  ["flag false + signalsmith profile", false, "signalsmith", "legacy"],
  ['flag "true" string + signalsmith profile', "true", "signalsmith", "legacy"],
  ["flag missing + signalsmith profile", MISSING, "signalsmith", "legacy"],
  ["flag 1 + signalsmith profile", 1, "signalsmith", "legacy"],
  ["flag false + legacy profile", false, "legacy", "legacy"]
];

const readSource = (relative: string): string => readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");

describe("ios voice pitch engine native payload gate", () => {
  beforeEach(() => {
    installIosNative();
  });

  it("ios prepare sends signalsmith only when the flag is on", async () => {
    for (const [label, flag, profileEngine, expected] of IOS_CASES) {
      const module = installIosNative(flag);
      const caster = await loadIos();

      await caster.prepare(createDefaultScene(), profileWithEngine(profileEngine), "prep-1");

      expect(module.prepare, label).toHaveBeenCalledTimes(1);
      const payload = sentProfile(module.prepare.mock.calls[0], 1);
      expect(payload.micEffects.voicePitchEngine, label).toBe(expected);
    }
  });

  it("ios quality updates use the same gate", async () => {
    for (const [label, flag, profileEngine, expected] of IOS_CASES) {
      const module = installIosNative(flag);
      const caster = await loadIos();

      await caster.updateQuality(profileWithEngine(profileEngine));

      expect(module.updateQuality, label).toHaveBeenCalledTimes(1);
      const payload = sentProfile(module.updateQuality.mock.calls[0], 0);
      expect(payload.micEffects.voicePitchEngine, label).toBe(expected);
    }
  });

  it("the ios payload gate changes nothing else when the flag is on", async () => {
    const profile = profileWithEngine("signalsmith");
    const before = JSON.parse(JSON.stringify(profile)) as StudioProfile;
    const expectedMicEffects = withoutEngine(JSON.parse(JSON.stringify(profile)).micEffects as Record<string, unknown>);
    const { micEffects: _expectedMic, ...expectedRest } = JSON.parse(JSON.stringify(profile)) as Record<string, unknown>;

    const module = installIosNative(true);
    const caster = await loadIos();

    await caster.prepare(createDefaultScene(), profile, "prep-1");
    await caster.updateQuality(profile);

    const payloads = [sentProfile(module.prepare.mock.calls[0], 1), sentProfile(module.updateQuality.mock.calls[0], 0)];
    for (const payload of payloads) {
      const { micEffects, ...rest } = payload;
      expect(withoutEngine(micEffects), "micEffects without the engine").toEqual(expectedMicEffects);
      expect(rest, "rest of profile").toEqual(expectedRest);
      expect(micEffects.voicePitchEngine, "engine on the wire").toBe("signalsmith");
    }

    // The persisted profile is never rewritten by the gate; only the outgoing copy is.
    expect(profile).toEqual(before);
    expect((profile.micEffects as unknown as Record<string, unknown>).voicePitchEngine).toBe("signalsmith");
  });

  it("ios no longer hardcodes the closed gate", () => {
    const source = readSource("src/mobile/IOSLiveCaster.ts");
    expect(source.includes("IOS_SIGNALSMITH_ENABLED"), "IOS_SIGNALSMITH_ENABLED must be removed").toBe(false);
    expect(source.split("isMobileVoicePitchSignalsmithEnabled()").length - 1).toBe(2);
  });

  it("the studio screen hides the rootencoder notice outside android", () => {
    const source = readSource("src/mobile/MobileStudioScreen.tsx");
    expect(
      source.includes('androidPublisherMode: isAndroidStudio ? profile.androidPublisherMode : "mediacodec"'),
      "MobileStudioScreen.tsx must pass mediacodec to the view model outside android"
    ).toBe(true);
  });
});
