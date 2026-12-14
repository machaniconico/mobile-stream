import { describe, expect, it } from "vitest";
import {
  applyEmergencyBroadcastMute,
  applyMicEffectPreset,
  createDefaultStudioProfile,
  normalizeStudioProfile,
  type MicEffectPresetId,
  type StudioProfile
} from "./profiles";

// Acceptance tests for the persisted voice pitch engine selection (PR B, SPEC section 7.2, P1 .. P7).
// The field is read through a loose view so this file compiles both before and after the type is added.

type LooseMicEffects = Record<string, unknown>;

const micEffectsOf = (profile: StudioProfile): LooseMicEffects => profile.micEffects as unknown as LooseMicEffects;
const engineOf = (profile: StudioProfile): unknown => micEffectsOf(profile).voicePitchEngine;

const withEngine = (engine: unknown): Partial<StudioProfile> => {
  const base = createDefaultStudioProfile();
  return { ...base, micEffects: { ...base.micEffects, voicePitchEngine: engine } as unknown as StudioProfile["micEffects"] };
};

const withoutEngineKey = (): Partial<StudioProfile> => {
  const base = createDefaultStudioProfile();
  const { voicePitchEngine: _removed, ...rest } = micEffectsOf(base);
  return { ...base, micEffects: rest as unknown as StudioProfile["micEffects"] };
};

const omitEngine = (profile: StudioProfile): LooseMicEffects => {
  const { voicePitchEngine: _removed, ...rest } = micEffectsOf(profile);
  return rest;
};

describe("profile voice pitch engine selection", () => {
  it("default profile uses the legacy voice pitch engine", () => {
    expect(engineOf(createDefaultStudioProfile())).toBe("legacy");
    expect(Object.keys(micEffectsOf(createDefaultStudioProfile()))).toContain("voicePitchEngine");
  });

  it("migrates profiles without the key to legacy", () => {
    expect(engineOf(normalizeStudioProfile(withoutEngineKey()))).toBe("legacy");

    const withoutMicEffects: Partial<StudioProfile> = { ...createDefaultStudioProfile() };
    delete (withoutMicEffects as Record<string, unknown>).micEffects;
    expect(engineOf(normalizeStudioProfile(withoutMicEffects))).toBe("legacy");

    expect(engineOf(normalizeStudioProfile(null))).toBe("legacy");
    expect(engineOf(normalizeStudioProfile(undefined))).toBe("legacy");
    expect(engineOf(normalizeStudioProfile({}))).toBe("legacy");
  });

  it("keeps an exact signalsmith selection through normalization", () => {
    const normalized = normalizeStudioProfile(withEngine("signalsmith"));
    expect(engineOf(normalized)).toBe("signalsmith");
    expect(engineOf(normalizeStudioProfile(normalized))).toBe("signalsmith");
    expect(engineOf(normalizeStudioProfile(withEngine("legacy")))).toBe("legacy");
  });

  it("fails closed for wrong-case padded and non-string values", () => {
    const rejected: Array<[string, unknown]> = [
      ["Signalsmith", "Signalsmith"],
      ["SIGNALSMITH", "SIGNALSMITH"],
      ["leading space", " signalsmith"],
      ["trailing space", "signalsmith "],
      ["trailing newline", "signalsmith\n"],
      ["empty string", ""],
      ["stretch", "stretch"],
      ["number", 1],
      ["boolean true", true],
      ["null", null],
      ["object", {}],
      ["array", []]
    ];
    for (const [label, value] of rejected) {
      expect(engineOf(normalizeStudioProfile(withEngine(value))), label).toBe("legacy");
    }
  });

  it("round-trips the engine through persisted json", () => {
    for (const engine of ["legacy", "signalsmith"]) {
      const profile = normalizeStudioProfile(withEngine(engine));
      const persisted = JSON.stringify(profile);
      expect(JSON.parse(persisted).micEffects.voicePitchEngine).toBe(engine);
      const restored = normalizeStudioProfile(JSON.parse(persisted) as Partial<StudioProfile>);
      expect(engineOf(restored)).toBe(engine);
      expect(restored).toEqual(profile);
    }
  });

  it("keeps the engine when a preset or the emergency mute is applied", () => {
    const presetIds: MicEffectPresetId[] = ["clean", "broadcast", "bright", "robot", "deep", "cute", "room"];
    for (const engine of ["legacy", "signalsmith"]) {
      const profile = normalizeStudioProfile(withEngine(engine));
      for (const presetId of presetIds) {
        expect(engineOf(applyMicEffectPreset(profile, presetId)), `${engine} + ${presetId}`).toBe(engine);
      }
      expect(engineOf(applyEmergencyBroadcastMute(profile)), `${engine} + emergency mute`).toBe(engine);
      expect(engineOf(profile)).toBe(engine);
    }
  });

  it("leaves every other mic effect field unchanged", () => {
    const legacy = normalizeStudioProfile(withEngine("legacy"));
    const signalsmith = normalizeStudioProfile(withEngine("signalsmith"));

    expect(engineOf(legacy)).toBe("legacy");
    expect(engineOf(signalsmith)).toBe("signalsmith");
    expect(omitEngine(signalsmith)).toEqual(omitEngine(legacy));
    expect({ ...signalsmith, micEffects: undefined }).toEqual({ ...legacy, micEffects: undefined });

    const withPitch = (engine: string): Partial<StudioProfile> => {
      const base = createDefaultStudioProfile();
      return {
        ...base,
        micEffects: { ...base.micEffects, voicePitchSemitones: 5, reverbMix: 0.3, voicePitchEngine: engine } as unknown as StudioProfile["micEffects"]
      };
    };
    const pitchedLegacy = normalizeStudioProfile(withPitch("legacy"));
    const pitchedSignalsmith = normalizeStudioProfile(withPitch("signalsmith"));
    expect(micEffectsOf(pitchedSignalsmith).voicePitchSemitones).toBe(5);
    expect(omitEngine(pitchedSignalsmith)).toEqual(omitEngine(pitchedLegacy));
  });
});
