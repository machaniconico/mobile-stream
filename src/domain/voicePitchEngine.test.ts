import { describe, expect, it } from "vitest";
import {
  DEFAULT_VOICE_PITCH_ENGINE,
  VOICE_PITCH_ENGINES,
  isExperimentalVoicePitchEngineEvidence,
  normalizeNativeVoicePitchEngineTelemetry,
  normalizeVoicePitchEngine,
  normalizeVoicePitchEngineFailureCount,
  normalizeVoicePitchEngineFallbackReason,
  resolveNativeVoicePitchEngine,
  resolveVoicePitchSignalsmithEnabled,
  withNativeVoicePitchEngineGate
} from "./voicePitchEngine";

// Acceptance tests for the pure voice pitch engine helpers (PR B, SPEC section 7.1, V1 .. V9).

describe("voice pitch engine helpers", () => {
  it("defaults the voice pitch engine to legacy", () => {
    expect(DEFAULT_VOICE_PITCH_ENGINE).toBe("legacy");
    expect([...VOICE_PITCH_ENGINES]).toEqual(["legacy", "signalsmith"]);
  });

  it("only the exact signalsmith token opts in", () => {
    expect(normalizeVoicePitchEngine("signalsmith")).toBe("signalsmith");
    expect(normalizeVoicePitchEngine("legacy")).toBe("legacy");

    const rejected: Array<[string, unknown]> = [
      ["missing", undefined],
      ["Signalsmith", "Signalsmith"],
      ["SIGNALSMITH", "SIGNALSMITH"],
      ["leading space", " signalsmith"],
      ["trailing space", "signalsmith "],
      ["trailing newline", "signalsmith\n"],
      ["empty string", ""],
      ["stretch", "stretch"],
      ["number", 1],
      ["boolean true", true],
      ["boolean false", false],
      ["null", null],
      ["object", {}],
      ["object with value", { value: "signalsmith" }],
      ["array", []],
      ["array with token", ["signalsmith"]]
    ];
    for (const [label, input] of rejected) {
      expect(normalizeVoicePitchEngine(input), label).toBe("legacy");
    }
  });

  it("reads the build flag only from a strict true constant", () => {
    expect(resolveVoicePitchSignalsmithEnabled({ voicePitchSignalsmithEnabled: true })).toBe(true);

    const rejected: Array<[string, unknown]> = [
      ["false", { voicePitchSignalsmithEnabled: false }],
      ['"true"', { voicePitchSignalsmithEnabled: "true" }],
      ["1", { voicePitchSignalsmithEnabled: 1 }],
      ["empty object", {}],
      ["unrelated key", { layeredRigEnabled: true }],
      ["null", null],
      ["undefined", undefined],
      ['"x"', "x"],
      ["number", 1],
      ["boolean true", true],
      ["array", []]
    ];
    for (const [label, input] of rejected) {
      expect(resolveVoicePitchSignalsmithEnabled(input), label).toBe(false);
    }
  });

  it("resolves the native engine to legacy unless both gates are open", () => {
    const flags: unknown[] = [true, false, "true", undefined];
    const engines: unknown[] = ["signalsmith", "legacy", "Signalsmith", undefined];
    for (const flag of flags) {
      for (const engine of engines) {
        const expected = flag === true && engine === "signalsmith" ? "signalsmith" : "legacy";
        expect(resolveNativeVoicePitchEngine(engine, flag), `flag=${String(flag)} engine=${String(engine)}`).toBe(expected);
      }
    }
  });

  it("gates the native profile payload without mutating the profile", () => {
    const profile = {
      name: "gate-subject",
      quality: { videoBitrateKbps: 4500 },
      micEffects: { voicePitchEngine: "signalsmith", voicePitchSemitones: 3, reverbMix: 0.25, nested: { keep: [1, 2, 3] } }
    };
    const snapshot = JSON.parse(JSON.stringify(profile)) as typeof profile;

    const open = withNativeVoicePitchEngineGate(profile, true);
    expect((open.micEffects as Record<string, unknown>).voicePitchEngine).toBe("signalsmith");
    expect(profile).toEqual(snapshot);

    for (const flag of [false, "true", undefined, null, 1]) {
      const closed = withNativeVoicePitchEngineGate(profile, flag);
      expect((closed.micEffects as Record<string, unknown>).voicePitchEngine, `flag=${String(flag)}`).toBe("legacy");
      const { voicePitchEngine: _closedEngine, ...closedMicEffects } = closed.micEffects;
      const { voicePitchEngine: _snapshotEngine, ...snapshotMicEffects } = snapshot.micEffects;
      expect({ ...closed, micEffects: closedMicEffects }).toEqual({ ...snapshot, micEffects: snapshotMicEffects });
      expect(closed).not.toBe(profile);
      expect(closed.micEffects).not.toBe(profile.micEffects);
    }
    expect(profile).toEqual(snapshot);
    expect(profile.micEffects.voicePitchEngine).toBe("signalsmith");

    const legacyProfile = { micEffects: { voicePitchEngine: "legacy", voicePitchSemitones: 0 } };
    expect((withNativeVoicePitchEngineGate(legacyProfile, true).micEffects as Record<string, unknown>).voicePitchEngine).toBe("legacy");

    const withoutKey = { micEffects: { voicePitchSemitones: 2 } };
    for (const flag of [true, false]) {
      const gated = withNativeVoicePitchEngineGate(withoutKey, flag);
      expect((gated.micEffects as Record<string, unknown>).voicePitchEngine).toBe("legacy");
      expect((gated.micEffects as Record<string, unknown>).voicePitchSemitones).toBe(2);
    }
    expect(withoutKey).toEqual({ micEffects: { voicePitchSemitones: 2 } });

    const unknownValue = { micEffects: { voicePitchEngine: "Signalsmith" } };
    expect((withNativeVoicePitchEngineGate(unknownValue, true).micEffects as Record<string, unknown>).voicePitchEngine).toBe("legacy");
  });

  it("maps missing telemetry to legacy and unrecognized telemetry to unknown", () => {
    expect(normalizeNativeVoicePitchEngineTelemetry(undefined)).toBe("legacy");
    expect(normalizeNativeVoicePitchEngineTelemetry("legacy")).toBe("legacy");
    expect(normalizeNativeVoicePitchEngineTelemetry("signalsmith")).toBe("signalsmith");

    const unrecognized: Array<[string, unknown]> = [
      ["null", null],
      ["empty string", ""],
      ["Signalsmith", "Signalsmith"],
      ["LEGACY", "LEGACY"],
      ["leading space", " legacy"],
      ["trailing space", "signalsmith "],
      ["unknown literal", "unknown"],
      ["number", 1],
      ["zero", 0],
      ["boolean", false],
      ["object", {}],
      ["array", ["legacy"]]
    ];
    for (const [label, input] of unrecognized) {
      expect(normalizeNativeVoicePitchEngineTelemetry(input), label).toBe("unknown");
    }
  });

  it("maps fallback reasons onto the allowlist without echoing input", () => {
    for (const reason of ["build-flag-disabled", "publisher-unsupported", "native-library-unavailable", "engine-create-failed"]) {
      expect(normalizeVoicePitchEngineFallbackReason(reason)).toBe(reason);
    }
    expect(normalizeVoicePitchEngineFallbackReason(undefined)).toBe("");
    expect(normalizeVoicePitchEngineFallbackReason("")).toBe("");

    for (const input of ["secret-token", null, 3, "Engine-Create-Failed", " engine-create-failed", "engine-create-failed ", {}, []]) {
      expect(normalizeVoicePitchEngineFallbackReason(input), String(input)).toBe("unknown");
    }
    expect(normalizeVoicePitchEngineFallbackReason("unknown")).toBe("unknown");

    const echoed = normalizeVoicePitchEngineFallbackReason("secret-token");
    expect(echoed).not.toContain("secret");
  });

  it("clamps the failure count to a non-negative integer", () => {
    expect(normalizeVoicePitchEngineFailureCount(7)).toBe(7);
    expect(normalizeVoicePitchEngineFailureCount(2.6)).toBe(3);
    expect(normalizeVoicePitchEngineFailureCount(-3)).toBe(0);
    expect(normalizeVoicePitchEngineFailureCount(0)).toBe(0);
    for (const input of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "5", undefined, null, {}, true]) {
      expect(normalizeVoicePitchEngineFailureCount(input), String(input)).toBe(0);
    }
    expect(normalizeVoicePitchEngineFailureCount(1e12)).toBe(2_147_483_647);
    expect(normalizeVoicePitchEngineFailureCount(2_147_483_647)).toBe(2_147_483_647);
  });

  it("treats every present non-legacy value as experimental evidence", () => {
    expect(isExperimentalVoicePitchEngineEvidence(undefined)).toBe(false);
    expect(isExperimentalVoicePitchEngineEvidence("legacy")).toBe(false);
    for (const value of ["signalsmith", "unknown", "", null, 0, "Legacy", " legacy", false, {}, []]) {
      expect(isExperimentalVoicePitchEngineEvidence(value), String(value)).toBe(true);
    }
  });
});
