import { describe, expect, it } from "vitest";
import { normalizeNativeRuntimeAudioProcessing } from "./nativeRuntime";

// Acceptance tests for the voice pitch engine telemetry on native audio processing (PR B, SPEC section 7.3, N1 .. N5).
// Inputs and outputs go through a loose view so this file compiles both before and after the optional fields are typed.

type Loose = Record<string, unknown>;

const ENGINE_KEYS = [
  "micEffectsVoicePitchEngineRequested",
  "micEffectsVoicePitchEngineActive",
  "micEffectsVoicePitchEngineFallbackReason",
  "micEffectsVoicePitchEngineFailureCount"
] as const;

const normalize = (input: Loose | null | undefined): Loose =>
  normalizeNativeRuntimeAudioProcessing(input as Parameters<typeof normalizeNativeRuntimeAudioProcessing>[0]) as unknown as Loose;

const engineView = (audio: Loose): Loose => Object.fromEntries(ENGINE_KEYS.map((key) => [key, audio[key]]));

const LEGACY_DEFAULTS: Loose = {
  micEffectsVoicePitchEngineRequested: "legacy",
  micEffectsVoicePitchEngineActive: "legacy",
  micEffectsVoicePitchEngineFallbackReason: "",
  micEffectsVoicePitchEngineFailureCount: 0
};

// A complete, valid mic settings report as emitted by both platforms before the engine telemetry existed.
const completeSettingsPayload = (): Loose => ({
  micEffectsEnabled: true,
  micEffectsPresetId: "broadcast",
  micEffectsSettingsReported: true,
  micEffectsInputGainDb: 2,
  micEffectsNoiseGateDb: -50,
  micEffectsCompression: 0.4,
  micEffectsCompressorAdvancedEnabled: false,
  micEffectsCompressorThresholdDb: -18,
  micEffectsCompressorRatio: 3,
  micEffectsCompressorKneeDb: 6,
  micEffectsCompressorAttackMs: 10,
  micEffectsCompressorReleaseMs: 120,
  micEffectsCompressorMakeupGainDb: 1,
  micEffectsEqLowDb: 0,
  micEffectsEqMidDb: 1,
  micEffectsEqHighDb: 2,
  micEffectsVoicePitchSemitones: 3,
  micEffectsReverbMix: 0.1,
  micEffectsDuckingEnabled: false,
  micEffectsDuckingThresholdDb: -40,
  micEffectsDuckingAttenuationDb: 12,
  micEffectsDuckingAttackMs: 30,
  micEffectsDuckingHoldMs: 200,
  micEffectsDuckingReleaseMs: 400
});

describe("native runtime voice pitch engine telemetry", () => {
  it("defaults the voice pitch engine telemetry for native versions without it", () => {
    expect(engineView(normalize(undefined))).toEqual(LEGACY_DEFAULTS);
    expect(engineView(normalize(null))).toEqual(LEGACY_DEFAULTS);
    expect(engineView(normalize({}))).toEqual(LEGACY_DEFAULTS);

    // iOS-style payload: a full mic report that simply has none of the four keys.
    const iosStyle = completeSettingsPayload();
    for (const key of ENGINE_KEYS) {
      expect(key in iosStyle).toBe(false);
    }
    expect(engineView(normalize(iosStyle))).toEqual(LEGACY_DEFAULTS);
  });

  it("keeps valid android voice pitch engine telemetry", () => {
    expect(
      engineView(
        normalize({
          micEffectsVoicePitchEngineRequested: "signalsmith",
          micEffectsVoicePitchEngineActive: "signalsmith",
          micEffectsVoicePitchEngineFallbackReason: "",
          micEffectsVoicePitchEngineFailureCount: 3
        })
      )
    ).toEqual({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "signalsmith",
      micEffectsVoicePitchEngineFallbackReason: "",
      micEffectsVoicePitchEngineFailureCount: 3
    });

    expect(
      engineView(
        normalize({
          micEffectsVoicePitchEngineRequested: "signalsmith",
          micEffectsVoicePitchEngineActive: "legacy",
          micEffectsVoicePitchEngineFallbackReason: "engine-create-failed",
          micEffectsVoicePitchEngineFailureCount: 0
        })
      )
    ).toEqual({
      micEffectsVoicePitchEngineRequested: "signalsmith",
      micEffectsVoicePitchEngineActive: "legacy",
      micEffectsVoicePitchEngineFallbackReason: "engine-create-failed",
      micEffectsVoicePitchEngineFailureCount: 0
    });

    for (const reason of ["build-flag-disabled", "publisher-unsupported", "native-library-unavailable", "engine-create-failed"]) {
      expect(normalize({ micEffectsVoicePitchEngineFallbackReason: reason }).micEffectsVoicePitchEngineFallbackReason).toBe(reason);
    }
  });

  it("never downgrades unrecognized active telemetry to legacy", () => {
    for (const value of ["Signalsmith", "", null, 1]) {
      const audio = normalize({ micEffectsVoicePitchEngineActive: value });
      expect(audio.micEffectsVoicePitchEngineActive, `active=${JSON.stringify(value)}`).toBe("unknown");
      // Re-normalizing an already normalized report must not turn unknown back into legacy.
      expect(normalize(audio).micEffectsVoicePitchEngineActive, `re-normalized ${JSON.stringify(value)}`).toBe("unknown");

      const requested = normalize({ micEffectsVoicePitchEngineRequested: value });
      expect(requested.micEffectsVoicePitchEngineRequested, `requested=${JSON.stringify(value)}`).toBe("unknown");
    }
  });

  it("sanitizes the fallback reason and failure count", () => {
    const hostile = normalize({
      micEffectsVoicePitchEngineFallbackReason: "secret-token rtmp://live.example/key",
      micEffectsVoicePitchEngineFailureCount: -2
    });
    expect(hostile.micEffectsVoicePitchEngineFallbackReason).toBe("unknown");
    expect(hostile.micEffectsVoicePitchEngineFailureCount).toBe(0);
    expect(JSON.stringify(hostile)).not.toContain("secret-token");

    for (const reason of [null, 3, {}, "ENGINE-CREATE-FAILED"]) {
      expect(normalize({ micEffectsVoicePitchEngineFallbackReason: reason }).micEffectsVoicePitchEngineFallbackReason).toBe("unknown");
    }
    expect(normalize({ micEffectsVoicePitchEngineFailureCount: 2.6 }).micEffectsVoicePitchEngineFailureCount).toBe(3);
    expect(normalize({ micEffectsVoicePitchEngineFailureCount: "5" }).micEffectsVoicePitchEngineFailureCount).toBe(0);
    expect(normalize({ micEffectsVoicePitchEngineFailureCount: Number.NaN }).micEffectsVoicePitchEngineFailureCount).toBe(0);
  });

  it("keeps the mic settings proof independent of the new fields", () => {
    const complete = completeSettingsPayload();
    expect(normalize(complete).micEffectsSettingsReported).toBe(true);

    expect(
      normalize({
        ...complete,
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "signalsmith",
        micEffectsVoicePitchEngineFallbackReason: "",
        micEffectsVoicePitchEngineFailureCount: 1
      }).micEffectsSettingsReported
    ).toBe(true);

    expect(normalize({ ...complete, micEffectsVoicePitchEngineActive: "garbage" }).micEffectsSettingsReported).toBe(true);

    // A genuinely incomplete report stays incomplete even when the new fields are perfectly valid.
    const incomplete = { ...complete };
    delete incomplete.micEffectsReverbMix;
    expect(
      normalize({
        ...incomplete,
        micEffectsVoicePitchEngineRequested: "signalsmith",
        micEffectsVoicePitchEngineActive: "signalsmith"
      }).micEffectsSettingsReported
    ).toBe(false);
  });
});
