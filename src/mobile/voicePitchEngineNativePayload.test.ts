import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile, type StudioProfile } from "../domain/profiles";
import { createDefaultScene } from "../domain/scene";
import { initialStreamState } from "../domain/streamState";

// PR B acceptance tests (SPEC section 7.9, B1 .. B5): the JS payload gate in front of the native bridge.
// The react-native mock keeps one mutable NativeModules object; every test installs a native module and loads fresh
// copies of the platform wrappers, because they capture NativeModules.LiveCasterNative at import time.

const native = vi.hoisted(() => ({ modules: {} as Record<string, unknown>, platform: { OS: "android" } as { OS: string } }));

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

const snapshotOf = (platform: "android" | "ios") => ({
  platform,
  snapshotSequence: 1,
  state: { ...initialStreamState, status: "preparing" as const },
  health: initialStreamState.health,
  nativeRuntime: null
});

interface InstalledNative {
  prepare: ReturnType<typeof vi.fn>;
  updateQuality: ReturnType<typeof vi.fn>;
}

const installNative = (platform: "android" | "ios", flag: FlagValue = MISSING): InstalledNative => {
  for (const key of Object.keys(native.modules)) {
    delete native.modules[key];
  }
  native.platform.OS = platform;
  const module = {
    prepare: vi.fn(async () => snapshotOf(platform)),
    updateQuality: vi.fn(async () => snapshotOf(platform)),
    getSnapshot: vi.fn(async () => snapshotOf(platform)),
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

const loadAndroid = async () => {
  vi.resetModules();
  const { AndroidLiveCaster } = await import("./AndroidLiveCaster");
  return new AndroidLiveCaster();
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

const ANDROID_CASES: Array<[string, FlagValue, string, string]> = [
  ["flag true + signalsmith profile", true, "signalsmith", "signalsmith"],
  ["flag true + legacy profile", true, "legacy", "legacy"],
  ["flag false + signalsmith profile", false, "signalsmith", "legacy"],
  ['flag "true" string + signalsmith profile', "true", "signalsmith", "legacy"],
  ["flag missing + signalsmith profile", MISSING, "signalsmith", "legacy"],
  ["flag 1 + signalsmith profile", 1, "signalsmith", "legacy"],
  ["flag false + legacy profile", false, "legacy", "legacy"]
];

describe("voice pitch engine native payload gate", () => {
  beforeEach(() => {
    installNative("android");
  });

  it("reads the build flag from the LiveCasterNative constants", async () => {
    const expectations: Array<[string, () => void, boolean]> = [
      ["true", () => installNative("android", true), true],
      ["false", () => installNative("android", false), false],
      ['"true"', () => installNative("android", "true"), false],
      ["1", () => installNative("android", 1), false],
      ["missing", () => installNative("android"), false],
      [
        "no native module",
        () => {
          for (const key of Object.keys(native.modules)) {
            delete native.modules[key];
          }
        },
        false
      ]
    ];
    for (const [label, setup, expected] of expectations) {
      setup();
      vi.resetModules();
      const { isMobileVoicePitchSignalsmithEnabled } = await import("./voicePitchEngineNative");
      expect(isMobileVoicePitchSignalsmithEnabled(), label).toBe(expected);
    }
  });

  it("android prepare sends signalsmith only when the flag is on", async () => {
    for (const [label, flag, profileEngine, expected] of ANDROID_CASES) {
      const module = installNative("android", flag);
      const caster = await loadAndroid();

      await caster.prepare(createDefaultScene(), profileWithEngine(profileEngine), "prep-1");

      expect(module.prepare, label).toHaveBeenCalledTimes(1);
      const payload = sentProfile(module.prepare.mock.calls[0], 1);
      expect(payload.micEffects.voicePitchEngine, label).toBe(expected);
    }
  });

  it("android quality updates use the same gate", async () => {
    for (const [label, flag, profileEngine, expected] of ANDROID_CASES) {
      const module = installNative("android", flag);
      const caster = await loadAndroid();

      await caster.updateQuality(profileWithEngine(profileEngine));

      expect(module.updateQuality, label).toHaveBeenCalledTimes(1);
      const payload = sentProfile(module.updateQuality.mock.calls[0], 0);
      expect(payload.micEffects.voicePitchEngine, label).toBe(expected);
    }
  });

  it("ios payloads always send the legacy engine", async () => {
    // iOS exports no voice pitch constant until PR C, so the flag is either absent or false.
    for (const flag of [MISSING, false] as FlagValue[]) {
      for (const profileEngine of ["signalsmith", "legacy"]) {
        const label = `ios flag=${flag === MISSING ? "missing" : String(flag)} profile=${profileEngine}`;
        const module = installNative("ios", flag);
        const caster = await loadIos();

        await caster.prepare(createDefaultScene(), profileWithEngine(profileEngine), "prep-1");
        await caster.updateQuality(profileWithEngine(profileEngine));

        expect(sentProfile(module.prepare.mock.calls[0], 1).micEffects.voicePitchEngine, `${label} prepare`).toBe("legacy");
        expect(sentProfile(module.updateQuality.mock.calls[0], 0).micEffects.voicePitchEngine, `${label} updateQuality`).toBe("legacy");
      }
    }
  });

  it("the payload gate changes nothing else in the profile", async () => {
    const targets: Array<[string, "android" | "ios", FlagValue]> = [
      ["android flag on", "android", true],
      ["android flag off", "android", false],
      ["ios", "ios", MISSING]
    ];
    for (const [label, platform, flag] of targets) {
      const profile = profileWithEngine("signalsmith");
      const before = JSON.parse(JSON.stringify(profile)) as StudioProfile;
      const expectedMicEffects = withoutEngine(JSON.parse(JSON.stringify(profile)).micEffects as Record<string, unknown>);
      const { micEffects: _expectedMic, ...expectedRest } = JSON.parse(JSON.stringify(profile)) as Record<string, unknown>;

      const module = installNative(platform, flag);
      const caster = platform === "android" ? await loadAndroid() : await loadIos();

      await caster.prepare(createDefaultScene(), profile, "prep-1");
      await caster.updateQuality(profile);

      const payloads = [sentProfile(module.prepare.mock.calls[0], 1), sentProfile(module.updateQuality.mock.calls[0], 0)];
      for (const payload of payloads) {
        const { micEffects, ...rest } = payload;
        expect(withoutEngine(micEffects), `${label} micEffects`).toEqual(expectedMicEffects);
        expect(rest, `${label} rest of profile`).toEqual(expectedRest);
        expect(Object.keys(micEffects), `${label} engine key present`).toContain("voicePitchEngine");
      }

      // The persisted profile is never rewritten by the gate; only the outgoing copy is.
      expect(profile).toEqual(before);
      expect((profile.micEffects as unknown as Record<string, unknown>).voicePitchEngine, label).toBe("signalsmith");
    }
  });
});
