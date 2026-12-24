import { NativeLocalTestRecordingEngine, type NativeTestRecordingContext } from "./NativeLocalTestRecordingEngine";
import type { NativeLocalTestRecordingModule } from "../native/LocalTestRecordingEngine";
import { NativeSoundboardEngine, type NativeSoundboardModule } from "./NativeSoundboardEngine";
import { normalizeNativeDeviceCapabilities, type DeviceCapabilityReport } from "../domain/deviceQualityDiagnosis";
import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import { isNewNativeSnapshot, snapshotSequence } from "./nativeSnapshotSequence";
import { Live2DRendererEvidenceTracker } from "../domain/live2dRendererEvidence";
import { withLayeredRigRuntime } from "../domain/layeredRigSource";
import { normalizeNativeLayeredRigComposition } from "../domain/layeredRigRuntime";
import type { RenderGraphRuntime, SceneDocument } from "../domain/scene";
import { toAndroidRenderGraph } from "../domain/scene";
import type { StudioProfile } from "../domain/profiles";
import { resolveVoicePitchSignalsmithEnabled, withNativeVoicePitchEngineGate } from "../domain/voicePitchEngine";
import { serializeNativeSceneTransition, type NativeSceneTransitionRequest } from "../domain/nativeSceneTransition";
import {
  normalizeNativeRuntimeAudioProcessing,
  normalizeNativeRuntimeAvSync,
  normalizeNativeRuntimeBitrateAdaptation,
  normalizeNativeRuntimeContinuity,
  normalizeNativeRuntimeDevice,
  normalizeNativeRuntimeEncoderFailurePolicy,
  normalizeNativeRuntimeEncoderProbe,
  normalizeNativeRuntimePublishSessionId,
  normalizeNativeVrmRenderFailureCode
} from "../domain/nativeRuntime";
import {
  normalizeNativeEncoderCompatibilityReport,
  type NativeEncoderCompatibilityReport
} from "../domain/encoderCompatibility";
import type { LiveCasterNative, NativeEngineSnapshot, NativeRuntimeTelemetry } from "../native/LiveCasterNative";
import { initialStreamState, type StreamHealth } from "../domain/streamState";

interface AndroidLiveCasterModule extends NativeSoundboardModule, NativeLocalTestRecordingModule {
  getSnapshot(): Promise<NativeEngineSnapshot>;
  getDeviceCapabilities?(): Promise<unknown>;
  inspectEncoder(profileJson: string): Promise<unknown>;
  ensurePermissions(): Promise<AndroidStartPermissionReport>;
  prepare(renderGraphJson: string, profileJson: string, preparationId: string): Promise<NativeEngineSnapshot>;
  cancelPrepare(preparationId: string): Promise<NativeEngineSnapshot>;
  start(): Promise<NativeEngineSnapshot>;
  stop(): Promise<NativeEngineSnapshot>;
  reconnect(): Promise<NativeEngineSnapshot>;
  updateScene(renderGraphJson: string, transitionJson: string): Promise<NativeEngineSnapshot>;
  updateQuality(profileJson: string): Promise<NativeEngineSnapshot>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

type Listener = (snapshot: NativeEngineSnapshot) => void;

interface AndroidStartPermissionReport {
  granted: boolean;
  missing: string[];
  message: string;
}

const nativeModule = NativeModules.LiveCasterNative as AndroidLiveCasterModule | undefined;

export const canUseAndroidLiveCaster = (): boolean => Platform.OS === "android" && Boolean(nativeModule);

export class AndroidLiveCaster implements LiveCasterNative {
  private recordingContext: NativeTestRecordingContext | null = null;
  readonly localTestRecorder = new NativeLocalTestRecordingEngine({
    module: nativeModule, platform: "android", getContext: () => this.recordingContext
  });

  setRecordingContext(context: NativeTestRecordingContext) {
    this.recordingContext = {
      ...context,
      sceneRuntime: withLayeredRigRuntime(context.sceneRuntime, nativeModule)
    };
    this.localTestRecorder.setPublisherMode(context.profile.androidPublisherMode);
  }

  readonly soundboard = new NativeSoundboardEngine({ module: nativeModule, platform: "android" });
  private readonly live2dEvidence = new Live2DRendererEvidenceTracker();
  private listeners = new Set<Listener>();
  private eventEmitter = nativeModule ? new NativeEventEmitter(nativeModule as never) : null;
  private eventSubscription: { remove(): void } | undefined;
  private snapshot: NativeEngineSnapshot = {
    platform: "android",
    state: initialStreamState,
    health: initialStreamState.health,
    nativeRuntime: null
  };

  getSnapshot(): NativeEngineSnapshot {
    return this.snapshot;
  }

  subscribe(listener: Listener): () => void {
    this.ensureEventSubscription();
    this.listeners.add(listener);
    listener(this.snapshot);
    void this.refreshSnapshot();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.eventSubscription?.remove();
        this.eventSubscription = undefined;
      }
    };
  }

  async getDeviceCapabilities(): Promise<DeviceCapabilityReport | null> {
    try {
      if (!nativeModule?.getDeviceCapabilities) return null;
      return normalizeNativeDeviceCapabilities("android", await nativeModule.getDeviceCapabilities());
    } catch {
      return null;
    }
  }

  async inspectEncoder(profile: StudioProfile): Promise<NativeEncoderCompatibilityReport> {
    const payload = await requireNativeModule().inspectEncoder(JSON.stringify({ quality: profile.quality, androidPublisherMode: profile.androidPublisherMode }));
    return normalizeNativeEncoderCompatibilityReport(profile, payload);
  }

  async prepare(
    scene: SceneDocument,
    profile: StudioProfile,
    preparationId: string,
    sceneRuntime?: RenderGraphRuntime
  ): Promise<void> {
    const module = requireNativeModule();
    const runtime = withLayeredRigRuntime(sceneRuntime, nativeModule);
    const aborted = await this.localTestRecorder.abort("stream-start");
    if (!aborted.ok && aborted.code !== "not-supported") throw new Error("Recording cleanup failed");
    this.setRecordingContext({ scene, profile, sceneRuntime: runtime });
    const prepared = await module.prepare(JSON.stringify(toAndroidRenderGraph(scene, runtime)), JSON.stringify(withNativeVoicePitchEngineGate(profile, resolveVoicePitchSignalsmithEnabled(nativeModule))), preparationId);
    this.soundboard.prepared(profile.androidPublisherMode === "rootencoder");
    this.acceptSnapshot(prepared);
  }

  async cancelPrepare(preparationId: string): Promise<void> {
    const module = requireNativeModule();
    this.acceptSnapshot(await module.cancelPrepare(preparationId));
  }

  async start(): Promise<void> {
    const module = requireNativeModule();
    const permissionReport = await module.ensurePermissions();
    if (!permissionReport.granted) {
      throw new Error(permissionReport.message || `Missing Android permissions: ${permissionReport.missing.join(", ")}`);
    }
    this.acceptSnapshot(await module.start());
  }

  async stop(): Promise<void> {
    const module = requireNativeModule();
    this.acceptSnapshot(await module.stop());
  }

  async reconnect(): Promise<void> {
    const module = requireNativeModule();
    this.acceptSnapshot(await module.reconnect());
  }

  async updateScene(
    scene: SceneDocument,
    sceneRuntime: RenderGraphRuntime = {},
    transition?: NativeSceneTransitionRequest | null
  ): Promise<void> {
    const module = requireNativeModule();
    const runtime = withLayeredRigRuntime(sceneRuntime, nativeModule);
    this.acceptSnapshot(
      await module.updateScene(
        JSON.stringify(toAndroidRenderGraph(scene, runtime)),
        serializeNativeSceneTransition(transition, runtime, toAndroidRenderGraph)
      )
    );
  }

  async updateQuality(profile: StudioProfile): Promise<void> {
    const module = requireNativeModule();
    this.acceptSnapshot(await module.updateQuality(JSON.stringify(withNativeVoicePitchEngineGate(profile, resolveVoicePitchSignalsmithEnabled(nativeModule)))));
  }

  private async refreshSnapshot() {
    if (!nativeModule) {
      return;
    }
    const snapshotAtRequest = this.snapshot;
    let response: NativeEngineSnapshot;
    try {
      response = await nativeModule.getSnapshot();
    } catch {
      // Events and later refreshes can still update the current state.
      return;
    }
    if (!snapshotSequence(response) && this.snapshot !== snapshotAtRequest) {
      return;
    }
    this.acceptSnapshot(response);
  }

  private ensureEventSubscription() {
    if (this.eventSubscription || !this.eventEmitter) {
      return;
    }
    this.eventSubscription = this.eventEmitter.addListener("LiveCasterSnapshot", (snapshot: NativeEngineSnapshot) => {
      this.acceptSnapshot(snapshot);
    });
  }

  private acceptSnapshot(snapshot: NativeEngineSnapshot) {
    if (!isNewNativeSnapshot(this.snapshot, snapshot)) {
      return;
    }
    this.soundboard.acceptSnapshot(snapshot.nativeRuntime?.soundboard);
    const { nativeRuntime: runtime = null, ...normalized } = normalizeSnapshot(snapshot);
    this.snapshot = { ...normalized, nativeRuntime: this.live2dEvidence.accept(runtime, Date.now()) };
    this.emit();
  }

  private emit() {
    this.listeners.forEach((listener) => listener(this.snapshot));
  }
}

const requireNativeModule = (): AndroidLiveCasterModule => {
  if (!nativeModule) {
    throw new Error("LiveCasterNative Android module is not linked");
  }
  return nativeModule;
};

const normalizeSnapshot = (snapshot: NativeEngineSnapshot): NativeEngineSnapshot => ({
  ...snapshot,
  platform: "android",
  state: {
    ...snapshot.state,
    startedAt: snapshot.state.startedAt || null,
    health: normalizeHealth(snapshot.state.health)
  },
  health: normalizeHealth(snapshot.health),
  nativeRuntime: normalizeNativeRuntime(snapshot.nativeRuntime, "android")
});

const normalizeHealth = (health: Partial<StreamHealth> | undefined): StreamHealth => ({
  ...initialStreamState.health,
  ...health,
  reconnectAttempts: health?.reconnectAttempts ?? 0
});

const layeredRigCompositionOf = (composition: unknown) => {
  const layeredRig = normalizeNativeLayeredRigComposition(composition);
  return layeredRig ? { layeredRig } : {};
};

const normalizeTransitionProgress = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

const normalizeNativeRuntime = (
  runtime: Partial<NativeRuntimeTelemetry> | null | undefined,
  platform: "ios" | "android"
): NativeRuntimeTelemetry | null =>
  runtime
    ? {
        platform,
        runtimeStatus: runtime.runtimeStatus ?? "unknown",
        updatedAt: runtime.updatedAt ?? 0,
        stale: runtime.stale ?? false,
        elapsedSeconds: runtime.elapsedSeconds ?? 0,
        videoFrames: runtime.videoFrames ?? 0,
        encodedBytes: runtime.encodedBytes ?? 0,
        droppedFrames: runtime.droppedFrames ?? 0,
        device: normalizeNativeRuntimeDevice(runtime.device),
        publisher: {
          state: runtime.publisher?.state ?? "",
          publishSessionId: normalizeNativeRuntimePublishSessionId(runtime.publisher?.publishSessionId),
          publishGeneration: runtime.publisher?.publishGeneration ?? 0,
          currentPublishVideoFrames: runtime.publisher?.currentPublishVideoFrames ?? 0,
          currentPublishAudioFrames: runtime.publisher?.currentPublishAudioFrames ?? 0,
          videoEncoderBackend: runtime.publisher?.videoEncoderBackend ?? "",
          audioEncoderBackend: runtime.publisher?.audioEncoderBackend ?? "",
          reconnectAttempts: runtime.publisher?.reconnectAttempts ?? 0,
          sentVideoFrames: runtime.publisher?.sentVideoFrames ?? 0,
          sentAudioFrames: runtime.publisher?.sentAudioFrames ?? 0,
          droppedVideoFrames: runtime.publisher?.droppedVideoFrames ?? 0,
          droppedAudioFrames: runtime.publisher?.droppedAudioFrames ?? 0,
          bytesWritten: runtime.publisher?.bytesWritten ?? 0,
          videoFrameIntervalSampleCount: runtime.publisher?.videoFrameIntervalSampleCount ?? 0,
          videoFrameIntervalAverageMs: runtime.publisher?.videoFrameIntervalAverageMs ?? 0,
          videoFrameIntervalMaxMs: runtime.publisher?.videoFrameIntervalMaxMs ?? 0,
          videoFrameIntervalJitterMs: runtime.publisher?.videoFrameIntervalJitterMs ?? 0,
          cacheSize: runtime.publisher?.cacheSize ?? 0,
          itemsInCache: runtime.publisher?.itemsInCache ?? 0,
          congested: runtime.publisher?.congested ?? false,
          bitrateAdaptation: normalizeNativeRuntimeBitrateAdaptation(runtime.publisher?.bitrateAdaptation),
          encoderFailurePolicy: normalizeNativeRuntimeEncoderFailurePolicy(
            runtime.publisher?.encoderFailurePolicy
          ),
          lastError: runtime.publisher?.lastError ?? ""
        },
        encoderProbe: normalizeNativeRuntimeEncoderProbe(runtime.encoderProbe),
        lastActiveEncoderProbe: normalizeNativeRuntimeEncoderProbe(runtime.lastActiveEncoderProbe),
        composition: {
          ...layeredRigCompositionOf(runtime.composition),
          status: runtime.composition?.status ?? "unknown",
          appliedCount: runtime.composition?.appliedCount ?? 0,
          appliedKinds: runtime.composition?.appliedKinds ?? [],
          skippedCount: runtime.composition?.skippedCount ?? 0,
          skippedKinds: runtime.composition?.skippedKinds ?? [],
          stillImageAssetCount: runtime.composition?.stillImageAssetCount ?? 0,
          stillImageAssetLoadedCount: runtime.composition?.stillImageAssetLoadedCount ?? 0,
          stillImageAssetMissingCount: runtime.composition?.stillImageAssetMissingCount ?? 0,
          stillImageAssetMissingKinds: runtime.composition?.stillImageAssetMissingKinds ?? [],
          stillImageAssetDecodedCount: runtime.composition?.stillImageAssetDecodedCount ?? 0,
          stillImageAssetDecodedPixelCount: runtime.composition?.stillImageAssetDecodedPixelCount ?? 0,
          stillImageAssetCompositedCount: runtime.composition?.stillImageAssetCompositedCount ?? 0,
          stillImageAssetCompositedPixelCount: runtime.composition?.stillImageAssetCompositedPixelCount ?? 0,
          runtimeCompositorBackend: runtime.composition?.runtimeCompositorBackend ?? "none",
          runtimeCompositedFrameCount: runtime.composition?.runtimeCompositedFrameCount ?? 0,
          runtimeDroppedFrameCount: runtime.composition?.runtimeDroppedFrameCount ?? 0,
          runtimeCompositionFailureCount: runtime.composition?.runtimeCompositionFailureCount ?? 0,
          liveRenderGraphReloadCount: runtime.composition?.liveRenderGraphReloadCount ?? 0,
          liveRenderGraphRejectedUpdateCount: runtime.composition?.liveRenderGraphRejectedUpdateCount ?? 0,
          activeRenderGraphUpdatedAt: runtime.composition?.activeRenderGraphUpdatedAt ?? 0,
          rejectedRenderGraphUpdatedAt: runtime.composition?.rejectedRenderGraphUpdatedAt ?? 0,
          liveRenderGraphUpdateFailure: runtime.composition?.liveRenderGraphUpdateFailure ?? "",
          transitionStatus: runtime.composition?.transitionStatus ?? "idle",
          transitionId: runtime.composition?.transitionId ?? "",
          transitionKind: runtime.composition?.transitionKind === "fade" ? "fade" : "cut",
          transitionDurationMs: runtime.composition?.transitionDurationMs ?? 0,
          transitionProgress: normalizeTransitionProgress(runtime.composition?.transitionProgress),
          transitionCompletedCount: runtime.composition?.transitionCompletedCount ?? 0,
          transitionInterruptedCount: runtime.composition?.transitionInterruptedCount ?? 0,
          transitionDowngradedCount: runtime.composition?.transitionDowngradedCount ?? 0,
          transitionLastCompletedAt: runtime.composition?.transitionLastCompletedAt ?? 0,
          stillImageAssetAppGroupCount: runtime.composition?.stillImageAssetAppGroupCount ?? 0,
          stillImageAssetAppGroupLoadedCount: runtime.composition?.stillImageAssetAppGroupLoadedCount ?? 0,
          stillImageAssetAppGroupDecodedCount: runtime.composition?.stillImageAssetAppGroupDecodedCount ?? 0,
          stillImageAssetAppGroupDecodedPixelCount: runtime.composition?.stillImageAssetAppGroupDecodedPixelCount ?? 0,
          stillImageAssetAppGroupCompositedCount: runtime.composition?.stillImageAssetAppGroupCompositedCount ?? 0,
          stillImageAssetAppGroupCompositedPixelCount: runtime.composition?.stillImageAssetAppGroupCompositedPixelCount ?? 0,
          live2dSourceCount: runtime.composition?.live2dSourceCount ?? 0,
          live2dPosePayloadCount: runtime.composition?.live2dPosePayloadCount ?? 0,
          live2dActivePoseCount: runtime.composition?.live2dActivePoseCount ?? 0,
          live2dMissingPoseCount: runtime.composition?.live2dMissingPoseCount,
          live2dRuntimeStatuses: runtime.composition?.live2dRuntimeStatuses ?? [],
          live2dRendererStatus: runtime.composition?.live2dRendererStatus ?? ((runtime.composition?.live2dSourceCount ?? 0) > 0 ? "unavailable" : "not-required"),
          live2dRendererBackend: runtime.composition?.live2dRendererBackend ?? "none",
          live2dSdkAvailable: runtime.composition?.live2dSdkAvailable === true,
          live2dSdkCoreVersion: runtime.composition?.live2dSdkCoreVersion ?? 0,
          live2dSdkFingerprintVerified: runtime.composition?.live2dSdkFingerprintVerified === true,
          live2dSdkMode: runtime.composition?.live2dSdkMode ?? "none",
          live2dSdkReleaseTrustVerified:
            runtime.composition?.live2dSdkReleaseTrustVerified === true,
          live2dModelLoadedCount: runtime.composition?.live2dModelLoadedCount ?? 0,
          live2dRenderedSourceCount: runtime.composition?.live2dRenderedSourceCount ?? 0,
          live2dRenderMissingCount: runtime.composition?.live2dRenderMissingCount ?? runtime.composition?.live2dSourceCount ?? 0,
          live2dRenderFailureCount: runtime.composition?.live2dRenderFailureCount,
          live2dRenderAttemptCount: runtime.composition?.live2dRenderAttemptCount ?? 0,
          live2dRenderSuccessCount: runtime.composition?.live2dRenderSuccessCount ?? 0,
          live2dRenderedPixelCount: runtime.composition?.live2dRenderedPixelCount ?? 0,
          live2dPoseAppliedSourceCount: runtime.composition?.live2dPoseAppliedSourceCount ?? 0,
          live2dRenderCoalescedRequestCount: runtime.composition?.live2dRenderCoalescedRequestCount ?? 0,
          live2dLastRenderDurationMs: runtime.composition?.live2dLastRenderDurationMs ?? 0,
          live2dMaxRenderDurationMs: runtime.composition?.live2dMaxRenderDurationMs ?? 0,
          live2dLastRenderFailureCode: runtime.composition?.live2dLastRenderFailureCode ?? "none",
          vrmSourceCount: runtime.composition?.vrmSourceCount ?? 0,
          vrmPosePayloadCount: runtime.composition?.vrmPosePayloadCount ?? 0,
          vrmActivePoseCount: runtime.composition?.vrmActivePoseCount ?? 0,
          vrmMissingPoseCount: runtime.composition?.vrmMissingPoseCount ?? 0,
          vrmModelUriCount: runtime.composition?.vrmModelUriCount ?? 0,
          vrmModelVersions: runtime.composition?.vrmModelVersions ?? [],
          vrmHumanoidBoneCount: runtime.composition?.vrmHumanoidBoneCount ?? 0,
          vrmExpressionCount: runtime.composition?.vrmExpressionCount ?? 0,
          vrmMeshPrimitiveCount: runtime.composition?.vrmMeshPrimitiveCount ?? 0,
          vrmSkinnedMeshPrimitiveCount: runtime.composition?.vrmSkinnedMeshPrimitiveCount ?? 0,
          vrmSkinJointCount: runtime.composition?.vrmSkinJointCount ?? 0,
          vrmPositionAccessorCount: runtime.composition?.vrmPositionAccessorCount ?? 0,
          vrmVertexCount: runtime.composition?.vrmVertexCount ?? 0,
          vrmIndexCount: runtime.composition?.vrmIndexCount ?? 0,
          vrmBoundsAccessorCount: runtime.composition?.vrmBoundsAccessorCount ?? 0,
          vrmSkinningAttributePrimitiveCount: runtime.composition?.vrmSkinningAttributePrimitiveCount ?? 0,
          vrmTrianglePrimitiveCount: runtime.composition?.vrmTrianglePrimitiveCount ?? 0,
          vrmUnsupportedPrimitiveModeCount: runtime.composition?.vrmUnsupportedPrimitiveModeCount ?? 0,
          vrmNormalAccessorCount: runtime.composition?.vrmNormalAccessorCount ?? 0,
          vrmTexcoordAccessorCount: runtime.composition?.vrmTexcoordAccessorCount ?? 0,
          vrmMorphTargetCount: runtime.composition?.vrmMorphTargetCount ?? 0,
          vrmMaterialCount: runtime.composition?.vrmMaterialCount ?? 0,
          vrmTextureCount: runtime.composition?.vrmTextureCount ?? 0,
          vrmImageCount: runtime.composition?.vrmImageCount ?? 0,
          vrmUnsupportedImageMimeCount: runtime.composition?.vrmUnsupportedImageMimeCount ?? 0,
          vrmTransparentMaterialCount: runtime.composition?.vrmTransparentMaterialCount ?? 0,
          vrmPoseBoneCount: runtime.composition?.vrmPoseBoneCount ?? 0,
          vrmPoseBoneAppliedCount: runtime.composition?.vrmPoseBoneAppliedCount ?? 0,
          vrmPoseBoneUnsupportedCount: runtime.composition?.vrmPoseBoneUnsupportedCount ?? 0,
          vrmPoseExpressionCount: runtime.composition?.vrmPoseExpressionCount ?? 0,
          vrmPoseExpressionAppliedCount: runtime.composition?.vrmPoseExpressionAppliedCount ?? 0,
          vrmPoseExpressionUnsupportedCount: runtime.composition?.vrmPoseExpressionUnsupportedCount ?? 0,
          vrmRuntimeStatuses: runtime.composition?.vrmRuntimeStatuses ?? [],
          vrmRendererStatus:
            runtime.composition?.vrmRendererStatus ??
            ((runtime.composition?.vrmSourceCount ?? 0) > 0 ? "unavailable" : "not-required"),
          vrmRendererBackend: runtime.composition?.vrmRendererBackend ?? "none",
          vrmModelLoadedCount: runtime.composition?.vrmModelLoadedCount ?? 0,
          vrmRenderedSourceCount: runtime.composition?.vrmRenderedSourceCount ?? 0,
          vrmRenderMissingCount: runtime.composition?.vrmRenderMissingCount ?? 0,
          vrmRenderFailureCount: runtime.composition?.vrmRenderFailureCount ?? 0,
          vrmRenderAttemptCount: runtime.composition?.vrmRenderAttemptCount ?? 0,
          vrmRenderSuccessCount: runtime.composition?.vrmRenderSuccessCount ?? 0,
          vrmRenderFailureAttemptCount: runtime.composition?.vrmRenderFailureAttemptCount ?? 0,
          vrmRenderCoalescedRequestCount: runtime.composition?.vrmRenderCoalescedRequestCount ?? 0,
          vrmLastRenderDurationMs: runtime.composition?.vrmLastRenderDurationMs ?? 0,
          vrmMaxRenderDurationMs: runtime.composition?.vrmMaxRenderDurationMs ?? 0,
          vrmLastRenderFailureCode: normalizeNativeVrmRenderFailureCode(
            runtime.composition?.vrmLastRenderFailureCode
          ),
          message: runtime.composition?.message ?? ""
        },
        audioProcessing: normalizeNativeRuntimeAudioProcessing(runtime.audioProcessing),
        continuity: normalizeNativeRuntimeContinuity(runtime.continuity),
        avSync: normalizeNativeRuntimeAvSync(runtime.avSync),
        message: runtime.message ?? ""
      }
    : null;
