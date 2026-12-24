import type { StudioProfile } from "../domain/profiles";
import {
  isLocalTestRecordingClipId,
  localTestRecordingLimits,
  reduceLocalTestRecording,
  isRecordingBusy,
  safeLocalTestRecordingErrorCode,
  type LocalTestRecordingErrorCode,
  type LocalTestRecordingState,
  type LocalTestRecordingSpec,
  type LocalTestRecordingAbortReason,
  type LocalTestRecordingStopReason
} from "../domain/localTestRecording";
export type LocalTestRecordingResult = { ok: true } | { ok: false; code: LocalTestRecordingErrorCode };
export interface LocalTestRecordingStartRequest {
  schemaVersion: 1;
  clipId: string;
  durationMs: number;
  epoch: number;
  spec: LocalTestRecordingSpec;
  includeMic: boolean;
}
export type LocalTestRecordingPlaybackSource =
  { kind: "object-url"; url: string } | { kind: "native-player"; clipId: string };

export interface LocalTestRecordingEngine {
  getState(): LocalTestRecordingState;
  subscribe(listener: (s: LocalTestRecordingState) => void): () => void;
  start(request: LocalTestRecordingStartRequest): Promise<LocalTestRecordingResult>;
  stop(reason: LocalTestRecordingStopReason): Promise<LocalTestRecordingResult>;
  abort(reason: LocalTestRecordingAbortReason): Promise<LocalTestRecordingResult>;
  discard(): Promise<LocalTestRecordingResult>;
  getPlaybackSource?(): LocalTestRecordingPlaybackSource | null;
  exportClip?(): Promise<LocalTestRecordingResult>;
  dispose(): void;
}
export interface NativeLocalTestRecordingModule {
  testRecordingEnabled?: boolean;
  testRecordingStart(requestJson: string, renderGraphJson: string, profileJson: string): Promise<string>;
  testRecordingStop(commandJson: string): Promise<string>;
  testRecordingAbort(commandJson: string): Promise<string>;
  testRecordingDiscard(commandJson: string): Promise<string>;
  testRecordingGetState(): Promise<string>;
}

export function createLocalTestRecordingNativeProfile({
  androidPublisherMode,
  avatar,
  broadcastMixer,
  faceTracking,
  micEffects,
  quality,
  soundboard
}: StudioProfile) {
  return { androidPublisherMode, avatar, broadcastMixer, faceTracking, micEffects, quality, soundboard };
}
export const success = { ok: true } as const;
export const failure = (code: LocalTestRecordingErrorCode) =>
  ({ ok: false, code: safeLocalTestRecordingErrorCode(code) }) as const;
export function validateRecordingStart(s: LocalTestRecordingState, r: LocalTestRecordingStartRequest) {
  if (!s.capability.supported) return failure("not-supported");
  if (r?.schemaVersion !== 1 || !isLocalTestRecordingClipId(r.clipId) || !r.spec) return failure("invalid-request");
  if (
    !Number.isInteger(r.durationMs) ||
    r.durationMs < localTestRecordingLimits.minDurationMs ||
    r.durationMs > localTestRecordingLimits.maxDurationMs
  )
    return failure("invalid-duration");
  if (r.epoch !== s.epoch) return failure("stale-request");
  if (isRecordingBusy(s.status)) return failure("recording-busy");
  return null;
}

export class RecordingStateStore {
  private listeners = new Set<(state: LocalTestRecordingState) => void>();
  constructor(protected state: LocalTestRecordingState) {}
  getState() {
    return this.state;
  }
  subscribe(listener: (state: LocalTestRecordingState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  protected dispatch(event: Parameters<typeof reduceLocalTestRecording>[1]) {
    const next = reduceLocalTestRecording(this.state, event);
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) {
      if (this.state !== next) break;
      try {
        listener(next);
      } catch {
        /* Observers cannot interrupt capture cleanup. */
      }
    }
  }
  protected clearListeners() {
    this.listeners.clear();
  }
}
