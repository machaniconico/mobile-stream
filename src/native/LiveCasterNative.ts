import type { LocalTestRecordingEngine } from "./LocalTestRecordingEngine";
import type { SoundboardEngine } from "./SoundboardEngine";
import { type DeviceCapabilityReport } from "../domain/deviceQualityDiagnosis";
import type { RenderGraphRuntime, SceneDocument } from "../domain/scene";
import type { StudioProfile } from "../domain/profiles";
import type { StreamHealth, StreamState } from "../domain/streamState";
import type { NativeRuntimeTelemetry } from "../domain/nativeRuntime";
import type { NativeEncoderCompatibilityReport } from "../domain/encoderCompatibility";
import type { NativeSceneTransitionRequest } from "../domain/nativeSceneTransition";
export type { NativeRuntimeTelemetry } from "../domain/nativeRuntime";

export interface NativeEngineSnapshot {
  snapshotSequence?: number;
  state: StreamState;
  platform: "mock" | "ios" | "android";
  health: StreamHealth;
  nativeRuntime?: (NativeRuntimeTelemetry & { soundboard?: unknown }) | null;
}

export interface LiveCasterNative {
  readonly localTestRecorder?: LocalTestRecordingEngine;
  readonly soundboard?: SoundboardEngine;
  getSnapshot(): NativeEngineSnapshot;
  subscribe(listener: (snapshot: NativeEngineSnapshot) => void): () => void;
  getDeviceCapabilities(): Promise<DeviceCapabilityReport | null>;
  inspectEncoder(profile: StudioProfile): Promise<NativeEncoderCompatibilityReport>;
  prepare(
    scene: SceneDocument,
    profile: StudioProfile,
    preparationId: string,
    runtime?: RenderGraphRuntime
  ): Promise<void>;
  cancelPrepare(preparationId: string): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  reconnect(): Promise<void>;
  updateScene(
    scene: SceneDocument,
    runtime?: RenderGraphRuntime,
    transition?: NativeSceneTransitionRequest | null
  ): Promise<void>;
  updateQuality(profile: StudioProfile): Promise<void>;
}

let nativePreparationSequence = 0;

export const createNativePreparationId = (now = Date.now()): string => {
  nativePreparationSequence = nativePreparationSequence >= Number.MAX_SAFE_INTEGER ? 1 : nativePreparationSequence + 1;
  return `native-prepare-${Math.max(0, Math.round(now)).toString(36)}-${nativePreparationSequence.toString(36)}`;
};

export class NativeNotLinkedError extends Error {
  constructor(method: string) {
    super(`LiveCaster native module is not linked: ${method}`);
    this.name = "NativeNotLinkedError";
  }
}
