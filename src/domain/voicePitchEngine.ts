export type VoicePitchEngine = "legacy" | "signalsmith";

export const DEFAULT_VOICE_PITCH_ENGINE: VoicePitchEngine = "legacy";

export const VOICE_PITCH_ENGINES: readonly VoicePitchEngine[] = ["legacy", "signalsmith"];

export const normalizeVoicePitchEngine = (value: unknown): VoicePitchEngine =>
  value === "signalsmith" ? "signalsmith" : "legacy";

export const VOICE_PITCH_SIGNALSMITH_ENABLED_CONSTANT = "voicePitchSignalsmithEnabled";

export const resolveVoicePitchSignalsmithEnabled = (nativeConstants: unknown): boolean =>
  typeof nativeConstants === "object" &&
  nativeConstants !== null &&
  (nativeConstants as Record<string, unknown>)[VOICE_PITCH_SIGNALSMITH_ENABLED_CONSTANT] === true;

export const resolveNativeVoicePitchEngine = (
  engine: unknown,
  signalsmithEnabled: unknown,
): VoicePitchEngine =>
  signalsmithEnabled === true && engine === "signalsmith" ? "signalsmith" : "legacy";

export const withNativeVoicePitchEngineGate = <T extends { micEffects: object }>(
  profile: T,
  signalsmithEnabled: unknown,
): T => ({
  ...profile,
  micEffects: {
    ...profile.micEffects,
    voicePitchEngine: resolveNativeVoicePitchEngine(
      (profile.micEffects as { voicePitchEngine?: unknown }).voicePitchEngine,
      signalsmithEnabled,
    ),
  },
});

export type NativeVoicePitchEngineTelemetry = VoicePitchEngine | "unknown";

export const normalizeNativeVoicePitchEngineTelemetry = (
  value: unknown,
): NativeVoicePitchEngineTelemetry => {
  if (value === undefined) return "legacy";
  if (value === "legacy" || value === "signalsmith") return value;
  return "unknown";
};

export const VOICE_PITCH_ENGINE_FALLBACK_REASONS = [
  "build-flag-disabled",
  "publisher-unsupported",
  "native-library-unavailable",
  "engine-create-failed",
] as const;

export type VoicePitchEngineFallbackReason =
  | ""
  | (typeof VOICE_PITCH_ENGINE_FALLBACK_REASONS)[number]
  | "unknown";

export const normalizeVoicePitchEngineFallbackReason = (
  value: unknown,
): VoicePitchEngineFallbackReason => {
  if (value === undefined || value === "") return "";
  const match = VOICE_PITCH_ENGINE_FALLBACK_REASONS.find((reason) => reason === value);
  return match ?? "unknown";
};

const MAX_VOICE_PITCH_ENGINE_FAILURE_COUNT = 2_147_483_647;

export const normalizeVoicePitchEngineFailureCount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_VOICE_PITCH_ENGINE_FAILURE_COUNT, Math.max(0, Math.round(value)))
    : 0;

export const isExperimentalVoicePitchEngineEvidence = (value: unknown): boolean =>
  value !== undefined && value !== "legacy";
