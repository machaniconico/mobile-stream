import type { StudioProfile } from "../domain/profiles";
import {
  asRecord,
  bounded,
  isBuiltin,
  isUserClipId,
  padClipId,
  type SoundboardBus,
  type SoundboardUserClip
} from "../domain/soundboard";
const errors = [
  "unsupported-format",
  "unsupported-encoding",
  "unsupported-channel-layout",
  "unsupported-sample-rate",
  "file-too-large",
  "duration-too-short",
  "duration-too-long",
  "corrupt-file",
  "empty-audio",
  "slot-limit-reached",
  "read-failed",
  "storage-failed",
  "import-busy",
  "live-locked",
  "clip-missing",
  "bus-muted",
  "not-live",
  "not-supported",
  "audio-context-blocked",
  "timeout",
  "engine-failed",
  "stale-config",
  "invalid-clip",
  "cancelled",
  "unknown"
] as const;
export type SoundboardErrorCode = (typeof errors)[number];
export type SoundboardCommandResult = { ok: true } | { ok: false; code: SoundboardErrorCode };
export type SoundboardImportResult =
  { ok: true; clip: SoundboardUserClip } | { ok: false; code: SoundboardErrorCode };
export type SoundboardClipRef = { clipId: string; kind: "builtin" | "user" };
export type PanicReason = "privacy-shield" | "stream-stop" | "user";
export type SoundboardCommand =
  | { type: "play-bgm"; trackId: string }
  | { type: "trigger-pad"; padId: string }
  | { type: "panic-stop"; reason: PanicReason }
  | { type: "pause-bgm" | "resume-bgm" | "stop-bgm" | "stop-all-se" };
export const success = { ok: true } as const;
export const failure = (code: SoundboardErrorCode) => ({ ok: false, code }) as const;
export function createSoundboardEngineConfig(
  { soundboard: { bgm, se, duckBgm }, micEffects: m }: StudioProfile,
  revision: number,
  panicEpoch: number
) {
  const { volume, muted, loop, fadeInMs, fadeOutMs } = bgm;
  return {
    schemaVersion: 1 as const,
    revision,
    panicEpoch,
    bgm: { volume, muted, loop, fadeInMs, fadeOutMs },
    se: { volume: se.volume, muted: se.muted, padVolumes: Object.fromEntries(se.pads.map((p) => [p.id, p.volume])) },
    ducking: {
      enabled: m.duckingEnabled,
      duckBgm,
      thresholdDb: m.duckingThresholdDb,
      attenuationDb: m.duckingAttenuationDb,
      attackMs: m.duckingAttackMs,
      holdMs: m.duckingHoldMs,
      releaseMs: m.duckingReleaseMs
    }
  };
}
export type SoundboardEngineConfig = ReturnType<typeof createSoundboardEngineConfig>;
function choice<const T extends readonly unknown[]>(v: unknown, options: T): T[number] {
  return options.includes(v) ? v : options[0];
}
export const safeCode = (v: unknown): SoundboardErrorCode =>
  errors.includes(v as SoundboardErrorCode) ? (v as SoundboardErrorCode) : "unknown";
const count = (n: unknown, max = Number.MAX_SAFE_INTEGER) => Math.floor(bounded(n, 0, 0, max));
const validId = (id: unknown): id is string => typeof id === "string" && (isBuiltin(id) || isUserClipId(id));
export function normalizeSoundboardRuntimeState(input: unknown) {
  const r = asRecord(input),
    c = asRecord(r.capability),
    b = asRecord(r.bgm),
    s = asRecord(r.se),
    d = asRecord(r.ducking);
  const backend = choice(r.backend, [
    "unavailable",
    "web-audio",
    "mock",
    "android-direct-mediacodec",
    "ios-replaykit-mixer"
  ]);
  const clips: Record<string, "ready" | "loading" | "missing" | "error"> = {};
  for (const [id, status] of Object.entries(asRecord(r.clips)))
    if (validId(id)) clips[id] = choice(status, ["missing", "ready", "loading", "error"]);
  const supported = backend !== "unavailable" && c.supported === true;
  return {
    backend,
    capability: {
      supported,
      reason:
        choice(c.reason, [null, "native-not-linked", "backend-unsupported"]) ??
        (supported ? null : "native-not-linked"),
      auditionWhenIdle: c.auditionWhenIdle === true,
      userImport: c.userImport === true,
      sidechain: choice(c.sidechain, ["none", "simulated", "mic-analyser", "native-sidechain"])
    },
    bgm: {
      transport: choice(b.transport, ["stopped", "playing", "stopping", "paused"]),
      trackId: validId(b.trackId) ? b.trackId : null,
      positionMs: count(b.positionMs),
      durationMs: count(b.durationMs),
      lastStopReason: choice(b.lastStopReason, [
        null,
        "ended",
        "user",
        "stream-stop",
        "privacy-shield",
        "pipeline-restart"
      ])
    },
    se: {
      activeVoices: count(s.activeVoices, 8),
      activePadIds: Array.isArray(s.activePadIds)
        ? s.activePadIds
            .filter((id): id is string => typeof id === "string" && id.startsWith("pad-") && validId(padClipId(id)))
            .slice(0, 8)
        : ([] as string[]),
      stolenVoices: count(s.stolenVoices)
    },
    ducking: {
      enabled: d.enabled === true,
      duckBgm: d.duckBgm !== false,
      active: d.active === true,
      currentGain: bounded(d.currentGain, 1),
      sidechainStatus: choice(d.sidechainStatus, ["unsupported", "ok", "mic-unavailable", "mic-muted"])
    },
    clips,
    panicEpoch: count(r.panicEpoch),
    lastError: r.lastError == null ? null : safeCode(r.lastError)
  };
}
export type SoundboardRuntimeState = ReturnType<typeof normalizeSoundboardRuntimeState>;
type Result = Promise<SoundboardCommandResult>;
export interface SoundboardEngine {
  getState(): SoundboardRuntimeState;
  subscribe(listener: (state: SoundboardRuntimeState) => void): () => void;
  configure(config: SoundboardEngineConfig): Result;
  prepareClip(clip: SoundboardClipRef): Result;
  playBgm(trackId: string): Result;
  pauseBgm(): Result;
  resumeBgm(): Result;
  stopBgm(): Result;
  triggerPad(padId: string): Result;
  stopAllSe(): Result;
  panicStop(reason: PanicReason): Result;
  importClip?(kind: SoundboardBus, clipId: string): Promise<SoundboardImportResult>;
  deleteClip?(clipId: string): Result;
  readonly micConnected?: boolean;
  enableMicSidechain?(): Result;
  disableMicSidechain?(): void;
  setMicSilent?(silent: boolean): void;
  dispose(): void;
}
