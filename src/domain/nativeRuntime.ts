import { redactSensitiveText } from "./sensitiveText";
import type { NativeLayeredRigComposition } from "./layeredRigRuntime";
import {
  normalizeNativeVoicePitchEngineTelemetry,
  normalizeVoicePitchEngineFailureCount,
  normalizeVoicePitchEngineFallbackReason,
  type NativeVoicePitchEngineTelemetry,
  type VoicePitchEngineFallbackReason
} from "./voicePitchEngine";

export type NativeRuntimeCompositionStatus = "unknown" | "screen-only" | "applied" | "pending" | "failed";
export type NativeRuntimePlatform = "ios" | "android";
export type NativeRuntimeThermalState = "unknown" | "nominal" | "fair" | "serious" | "critical";
export type NativeRuntimePowerSource = "unknown" | "battery" | "wired" | "wireless";
export type NativeRuntimeMemoryPressureState = "unknown" | "normal" | "warning" | "critical";
export type NativeRuntimeNetworkStatus = "unknown" | "available" | "limited" | "unavailable";
export type NativeVrmRenderFailureCode =
  | "none"
  | "memory-pressure"
  | "asset-access"
  | "model-not-found"
  | "model-io"
  | "invalid-input"
  | "invalid-model"
  | "renderer-state"
  | "render-failure";
export type NativeRuntimeNetworkTransport =
  | "unknown"
  | "wifi"
  | "cellular"
  | "ethernet"
  | "vpn"
  | "bluetooth"
  | "other";

export interface NativeRuntimeNetwork {
  status: NativeRuntimeNetworkStatus;
  transport: NativeRuntimeNetworkTransport;
  constrained: boolean;
  metered: boolean;
  expensive: boolean;
  downstreamKbps: number;
  upstreamKbps: number;
  changeCount: number;
  changedAt: number;
  sampledAt: number;
}

export interface NativeRuntimeDevice {
  thermalState: NativeRuntimeThermalState;
  thermalStatusCode: number;
  batteryLevelPercent: number;
  charging: boolean;
  lowPowerMode: boolean;
  powerSource: NativeRuntimePowerSource;
  memoryPressureState: NativeRuntimeMemoryPressureState;
  availableMemoryBytes: number;
  memoryThresholdBytes: number;
  network?: NativeRuntimeNetwork;
  sampledAt: number;
}

const nativeThermalStates = new Set<NativeRuntimeThermalState>([
  "unknown",
  "nominal",
  "fair",
  "serious",
  "critical"
]);
const nativePowerSources = new Set<NativeRuntimePowerSource>(["unknown", "battery", "wired", "wireless"]);
const nativeMemoryPressureStates = new Set<NativeRuntimeMemoryPressureState>([
  "unknown",
  "normal",
  "warning",
  "critical"
]);
const nativeNetworkStatuses = new Set<NativeRuntimeNetworkStatus>([
  "unknown",
  "available",
  "limited",
  "unavailable"
]);
const nativeNetworkTransports = new Set<NativeRuntimeNetworkTransport>([
  "unknown",
  "wifi",
  "cellular",
  "ethernet",
  "vpn",
  "bluetooth",
  "other"
]);
const nativeVrmRenderFailureCodes = new Set<NativeVrmRenderFailureCode>([
  "none",
  "memory-pressure",
  "asset-access",
  "model-not-found",
  "model-io",
  "invalid-input",
  "invalid-model",
  "renderer-state",
  "render-failure"
]);

export const normalizeNativeVrmRenderFailureCode = (value: unknown): NativeVrmRenderFailureCode => {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!normalized) {
    return "none";
  }
  return nativeVrmRenderFailureCodes.has(normalized as NativeVrmRenderFailureCode)
    ? (normalized as NativeVrmRenderFailureCode)
    : "render-failure";
};

export const normalizeNativeRuntimeNetwork = (
  network: Partial<NativeRuntimeNetwork> | null | undefined
): NativeRuntimeNetwork | undefined => {
  if (!network) {
    return undefined;
  }

  const sampledAt = normalizeNonnegativeInteger(network.sampledAt);
  const changedAt = Math.min(normalizeNonnegativeInteger(network.changedAt), sampledAt);

  return {
    status: nativeNetworkStatuses.has(network.status as NativeRuntimeNetworkStatus)
      ? (network.status as NativeRuntimeNetworkStatus)
      : "unknown",
    transport: nativeNetworkTransports.has(network.transport as NativeRuntimeNetworkTransport)
      ? (network.transport as NativeRuntimeNetworkTransport)
      : "unknown",
    constrained: network.constrained === true,
    metered: network.metered === true,
    expensive: network.expensive === true,
    downstreamKbps: normalizeUnknownNonnegativeInteger(network.downstreamKbps),
    upstreamKbps: normalizeUnknownNonnegativeInteger(network.upstreamKbps),
    changeCount: normalizeNonnegativeInteger(network.changeCount),
    changedAt,
    sampledAt
  };
};

export const normalizeNativeRuntimeDevice = (
  device: Partial<NativeRuntimeDevice> | null | undefined
): NativeRuntimeDevice | undefined => {
  if (!device) {
    return undefined;
  }

  const batteryLevelPercent = normalizeFiniteNumber(device.batteryLevelPercent, -1);
  const network = normalizeNativeRuntimeNetwork(device.network);
  return {
    thermalState: nativeThermalStates.has(device.thermalState as NativeRuntimeThermalState)
      ? (device.thermalState as NativeRuntimeThermalState)
      : "unknown",
    thermalStatusCode: Math.round(normalizeFiniteNumber(device.thermalStatusCode, -1)),
    batteryLevelPercent:
      batteryLevelPercent < 0 ? -1 : Math.round(Math.min(100, batteryLevelPercent)),
    charging: device.charging === true,
    lowPowerMode: device.lowPowerMode === true,
    powerSource: nativePowerSources.has(device.powerSource as NativeRuntimePowerSource)
      ? (device.powerSource as NativeRuntimePowerSource)
      : "unknown",
    memoryPressureState: nativeMemoryPressureStates.has(
      device.memoryPressureState as NativeRuntimeMemoryPressureState
    )
      ? (device.memoryPressureState as NativeRuntimeMemoryPressureState)
      : "unknown",
    availableMemoryBytes: normalizeByteCount(device.availableMemoryBytes),
    memoryThresholdBytes: normalizeByteCount(device.memoryThresholdBytes),
    ...(network ? { network } : {}),
    sampledAt: Math.max(0, Math.round(normalizeFiniteNumber(device.sampledAt, 0)))
  };
};

const normalizeFiniteNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const normalizeByteCount = (value: unknown): number => {
  const normalized = normalizeFiniteNumber(value, -1);
  return normalized < 0 ? -1 : Math.round(Math.min(Number.MAX_SAFE_INTEGER, normalized));
};

const normalizeUnknownNonnegativeInteger = (value: unknown): number => {
  const normalized = normalizeFiniteNumber(value, -1);
  return normalized < 0 ? -1 : Math.round(Math.min(Number.MAX_SAFE_INTEGER, normalized));
};

const normalizeNonnegativeInteger = (value: unknown): number =>
  Math.max(0, Math.round(Math.min(Number.MAX_SAFE_INTEGER, normalizeFiniteNumber(value, 0))));

const productionVrmRendererBackendsByPlatform: Record<NativeRuntimePlatform, Set<string>> = {
  ios: new Set(["metal", "metal-scene-kit", "scene-kit", "filament-metal"]),
  android: new Set(["opengl-es", "opengl-es-3", "filament-opengl-es"])
};

const productionVideoEncoderBackendsByPlatform: Record<NativeRuntimePlatform, Set<string>> = {
  ios: new Set(["videotoolbox", "videotoolbox-h264"]),
  android: new Set(["mediacodec", "mediacodec-h264"])
};

const productionAudioEncoderBackendsByPlatform: Record<NativeRuntimePlatform, Set<string>> = {
  ios: new Set(["audiotoolbox", "audiotoolbox-aac"]),
  android: new Set(["mediacodec", "mediacodec-aac"])
};

export const normalizeVrmRendererBackend = (backend: string | null | undefined): string =>
  typeof backend === "string" ? backend.trim().toLowerCase() : "";

export const isProductionVrmRendererBackend = (
  platform: NativeRuntimePlatform | string | null | undefined,
  backend: string | null | undefined
): boolean => {
  if (platform !== "ios" && platform !== "android") {
    return false;
  }
  return productionVrmRendererBackendsByPlatform[platform].has(normalizeVrmRendererBackend(backend));
};

export const isProductionLive2DRendererBackend = (
  platform: NativeRuntimePlatform | string | null | undefined,
  backend: string | null | undefined
): boolean =>
  (platform === "ios" && backend === "cubism-native-metal") ||
  (platform === "android" && backend === "cubism-native-opengles");

export const normalizeNativeEncoderBackend = (backend: string | null | undefined): string =>
  typeof backend === "string" ? backend.trim().toLowerCase() : "";

export const isProductionNativeVideoEncoderBackend = (
  platform: NativeRuntimePlatform | string | null | undefined,
  backend: string | null | undefined
): boolean => {
  if (platform !== "ios" && platform !== "android") {
    return false;
  }
  return productionVideoEncoderBackendsByPlatform[platform].has(normalizeNativeEncoderBackend(backend));
};

export const isProductionNativeAudioEncoderBackend = (
  platform: NativeRuntimePlatform | string | null | undefined,
  backend: string | null | undefined
): boolean => {
  if (platform !== "ios" && platform !== "android") {
    return false;
  }
  return productionAudioEncoderBackendsByPlatform[platform].has(normalizeNativeEncoderBackend(backend));
};

export interface NativeRuntimeComposition {
  layeredRig?: NativeLayeredRigComposition;
  status: NativeRuntimeCompositionStatus;
  appliedCount: number;
  appliedKinds?: string[];
  skippedCount: number;
  skippedKinds: string[];
  stillImageAssetCount?: number;
  stillImageAssetLoadedCount?: number;
  stillImageAssetMissingCount?: number;
  stillImageAssetMissingKinds?: string[];
  stillImageAssetDecodedCount?: number;
  stillImageAssetDecodedPixelCount?: number;
  stillImageAssetCompositedCount?: number;
  stillImageAssetCompositedPixelCount?: number;
  runtimeCompositorBackend?: string;
  runtimeCompositedFrameCount?: number;
  runtimeDroppedFrameCount?: number;
  runtimeCompositionFailureCount?: number;
  liveRenderGraphReloadCount?: number;
  liveRenderGraphRejectedUpdateCount?: number;
  activeRenderGraphUpdatedAt?: number;
  rejectedRenderGraphUpdatedAt?: number;
  liveRenderGraphUpdateFailure?: string;
  transitionStatus?: "idle" | "running" | "completed" | "cut" | "downgraded";
  transitionId?: string;
  transitionKind?: "cut" | "fade";
  transitionDurationMs?: number;
  transitionProgress?: number;
  transitionCompletedCount?: number;
  transitionInterruptedCount?: number;
  transitionDowngradedCount?: number;
  transitionLastCompletedAt?: number;
  stillImageAssetAppGroupCount?: number;
  stillImageAssetAppGroupLoadedCount?: number;
  stillImageAssetAppGroupDecodedCount?: number;
  stillImageAssetAppGroupDecodedPixelCount?: number;
  stillImageAssetAppGroupCompositedCount?: number;
  stillImageAssetAppGroupCompositedPixelCount?: number;
  live2dSourceCount?: number;
  live2dPosePayloadCount?: number;
  live2dActivePoseCount?: number;
  live2dMissingPoseCount?: number;
  live2dRuntimeStatuses?: string[];
  live2dRendererStatus?: "not-required" | "unavailable" | "sdk-bound-renderer-missing" | "loading" | "ready" | "failed";
  live2dRendererBackend?: string;
  live2dSdkAvailable?: boolean;
  live2dSdkCoreVersion?: number;
  live2dSdkFingerprintVerified?: boolean;
  live2dSdkMode?: "none" | "development" | "release";
  live2dSdkReleaseTrustVerified?: boolean;
  live2dModelLoadedCount?: number;
  live2dRenderedSourceCount?: number;
  live2dRenderMissingCount?: number;
  live2dRenderFailureCount?: number;
  live2dRenderAttemptCount?: number;
  live2dRenderSuccessCount?: number;
  live2dRenderedPixelCount?: number;
  live2dPoseAppliedSourceCount?: number;
  live2dRenderCoalescedRequestCount?: number;
  live2dLastRenderDurationMs?: number;
  live2dMaxRenderDurationMs?: number;
  live2dLastRenderFailureCode?: string;
  live2dEvidenceVerdict?: "settled" | "unsettled";
  live2dEvidenceViolations?: string[];
  live2dEvidenceSampleCount?: number;
  live2dEvidenceReadySampleCount?: number;
  vrmSourceCount?: number;
  vrmPosePayloadCount?: number;
  vrmActivePoseCount?: number;
  vrmMissingPoseCount?: number;
  vrmModelUriCount?: number;
  vrmModelVersions?: string[];
  vrmHumanoidBoneCount?: number;
  vrmExpressionCount?: number;
  vrmMeshPrimitiveCount?: number;
  vrmSkinnedMeshPrimitiveCount?: number;
  vrmSkinJointCount?: number;
  vrmPositionAccessorCount?: number;
  vrmVertexCount?: number;
  vrmIndexCount?: number;
  vrmBoundsAccessorCount?: number;
  vrmSkinningAttributePrimitiveCount?: number;
  vrmTrianglePrimitiveCount?: number;
  vrmUnsupportedPrimitiveModeCount?: number;
  vrmNormalAccessorCount?: number;
  vrmTexcoordAccessorCount?: number;
  vrmMorphTargetCount?: number;
  vrmMaterialCount?: number;
  vrmTextureCount?: number;
  vrmImageCount?: number;
  vrmUnsupportedImageMimeCount?: number;
  vrmTransparentMaterialCount?: number;
  vrmPoseBoneCount?: number;
  vrmPoseBoneAppliedCount?: number;
  vrmPoseBoneUnsupportedCount?: number;
  vrmPoseExpressionCount?: number;
  vrmPoseExpressionAppliedCount?: number;
  vrmPoseExpressionUnsupportedCount?: number;
  vrmRuntimeStatuses?: string[];
  vrmRendererStatus?: "not-required" | "unavailable" | "loading" | "ready" | "failed";
  vrmRendererBackend?: string;
  vrmModelLoadedCount?: number;
  vrmRenderedSourceCount?: number;
  vrmRenderMissingCount?: number;
  vrmRenderFailureCount?: number;
  vrmRenderAttemptCount?: number;
  vrmRenderSuccessCount?: number;
  vrmRenderFailureAttemptCount?: number;
  vrmRenderCoalescedRequestCount?: number;
  vrmLastRenderDurationMs?: number;
  vrmMaxRenderDurationMs?: number;
  vrmLastRenderFailureCode?: NativeVrmRenderFailureCode;
  message: string;
}

export type NativeRuntimeBitrateAdaptationStatus = "unknown" | "steady" | "reduced" | "restored" | "failed";
export type NativeRuntimeBitrateAdaptationControlOwner = "none" | "native";

export interface NativeRuntimeBitrateAdaptation {
  status: NativeRuntimeBitrateAdaptationStatus;
  initialTargetKbps: number;
  requestedTargetKbps: number;
  appliedTargetKbps: number;
  minimumAppliedKbps: number;
  updateCount: number;
  failureCount: number;
  lastUpdatedAt: number;
  controlOwner?: NativeRuntimeBitrateAdaptationControlOwner;
  controllerState?: string;
  baselineTargetKbps?: number;
  effectiveTargetKbps?: number;
  floorTargetKbps?: number;
  pendingTargetKbps?: number;
  automaticReductionCount?: number;
  automaticRestorationCount?: number;
  pressureSampleCount?: number;
  healthySampleCount?: number;
  cooldownRemainingMs?: number;
  recoveryEligibleInMs?: number;
  publishGeneration?: number;
  cumulativeReconnectCount?: number;
  lastDecisionAt?: number;
  lastDecisionReason?: string;
}

export interface NormalizedNativeRuntimeBitrateAdaptation extends NativeRuntimeBitrateAdaptation {
  controlOwner: NativeRuntimeBitrateAdaptationControlOwner;
  controllerState: string;
  baselineTargetKbps: number;
  effectiveTargetKbps: number;
  floorTargetKbps: number;
  pendingTargetKbps: number;
  automaticReductionCount: number;
  automaticRestorationCount: number;
  pressureSampleCount: number;
  healthySampleCount: number;
  cooldownRemainingMs: number;
  recoveryEligibleInMs: number;
  publishGeneration: number;
  cumulativeReconnectCount: number;
  lastDecisionAt: number;
  lastDecisionReason: string;
}

const nativeBitrateAdaptationStatuses = new Set<NativeRuntimeBitrateAdaptationStatus>([
  "unknown",
  "steady",
  "reduced",
  "restored",
  "failed"
]);
const nativeBitrateAdaptationControlOwners = new Set<NativeRuntimeBitrateAdaptationControlOwner>([
  "none",
  "native"
]);

export const normalizeNativeRuntimeBitrateAdaptation = (
  value: Partial<NativeRuntimeBitrateAdaptation> | null | undefined
): NormalizedNativeRuntimeBitrateAdaptation => ({
  status: nativeBitrateAdaptationStatuses.has(value?.status as NativeRuntimeBitrateAdaptationStatus)
    ? (value?.status as NativeRuntimeBitrateAdaptationStatus)
    : "unknown",
  initialTargetKbps: normalizeNativeRuntimeNonnegativeInteger(value?.initialTargetKbps),
  requestedTargetKbps: normalizeNativeRuntimeNonnegativeInteger(value?.requestedTargetKbps),
  appliedTargetKbps: normalizeNativeRuntimeNonnegativeInteger(value?.appliedTargetKbps),
  minimumAppliedKbps: normalizeNativeRuntimeNonnegativeInteger(value?.minimumAppliedKbps),
  updateCount: normalizeNativeRuntimeNonnegativeInteger(value?.updateCount),
  failureCount: normalizeNativeRuntimeNonnegativeInteger(value?.failureCount),
  lastUpdatedAt: normalizeNativeRuntimeNonnegativeInteger(value?.lastUpdatedAt),
  controlOwner: nativeBitrateAdaptationControlOwners.has(
    value?.controlOwner as NativeRuntimeBitrateAdaptationControlOwner
  )
    ? (value?.controlOwner as NativeRuntimeBitrateAdaptationControlOwner)
    : "none",
  controllerState: normalizeNativeRuntimeBitrateText(value?.controllerState, "idle", 64),
  baselineTargetKbps: normalizeNativeRuntimeNonnegativeInteger(value?.baselineTargetKbps),
  effectiveTargetKbps: normalizeNativeRuntimeNonnegativeInteger(value?.effectiveTargetKbps),
  floorTargetKbps: normalizeNativeRuntimeNonnegativeInteger(value?.floorTargetKbps),
  pendingTargetKbps: normalizeNativeRuntimeNonnegativeInteger(value?.pendingTargetKbps),
  automaticReductionCount: normalizeNativeRuntimeNonnegativeInteger(value?.automaticReductionCount),
  automaticRestorationCount: normalizeNativeRuntimeNonnegativeInteger(value?.automaticRestorationCount),
  pressureSampleCount: normalizeNativeRuntimeNonnegativeInteger(value?.pressureSampleCount),
  healthySampleCount: normalizeNativeRuntimeNonnegativeInteger(value?.healthySampleCount),
  cooldownRemainingMs: normalizeNativeRuntimeNonnegativeInteger(value?.cooldownRemainingMs),
  recoveryEligibleInMs: normalizeNativeRuntimeNonnegativeInteger(value?.recoveryEligibleInMs),
  publishGeneration: normalizeNativeRuntimeNonnegativeInteger(value?.publishGeneration),
  cumulativeReconnectCount: normalizeNativeRuntimeNonnegativeInteger(value?.cumulativeReconnectCount),
  lastDecisionAt: normalizeNativeRuntimeNonnegativeInteger(value?.lastDecisionAt),
  lastDecisionReason: normalizeNativeRuntimeBitrateText(value?.lastDecisionReason, "", 160)
});

const normalizeNativeRuntimeNonnegativeInteger = (value: unknown): number =>
  Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(normalizeFiniteNumber(value, 0))));

const normalizeNativeRuntimeBitrateText = (
  value: unknown,
  fallback: string,
  maxLength: number
): string => {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim();
  if (!normalized) {
    return fallback;
  }
  return redactSensitiveText(normalized.slice(0, maxLength * 4)).slice(0, maxLength).trim() || fallback;
};

const nativeRuntimePublishSessionIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const normalizeNativeRuntimePublishSessionId = (value: unknown): string =>
  typeof value === "string" && nativeRuntimePublishSessionIdPattern.test(value) ? value : "";

export interface NativeRuntimePublisher {
  state: string;
  publishSessionId?: string;
  publishGeneration?: number;
  currentPublishVideoFrames?: number;
  currentPublishAudioFrames?: number;
  videoEncoderBackend?: string;
  audioEncoderBackend?: string;
  reconnectAttempts: number;
  sentVideoFrames: number;
  sentAudioFrames: number;
  droppedVideoFrames: number;
  droppedAudioFrames: number;
  bytesWritten: number;
  videoFrameIntervalSampleCount?: number;
  videoFrameIntervalAverageMs?: number;
  videoFrameIntervalMaxMs?: number;
  videoFrameIntervalJitterMs?: number;
  ingressDroppedVideoSamples?: number;
  ingressDroppedAudioSamples?: number;
  ingressCopyFailureCount?: number;
  ingressPendingVideoSamples?: number;
  ingressPendingAudioSamples?: number;
  ingressMaxPendingAudioSamples?: number;
  cacheSize: number;
  itemsInCache: number;
  congested: boolean;
  bitrateAdaptation?: NativeRuntimeBitrateAdaptation;
  encoderFailurePolicy?: NativeRuntimeEncoderFailurePolicy;
  lastError: string;
}

export interface NativeRuntimeEncoderFailurePolicy {
  videoConsecutiveFailureCount: number;
  audioConsecutiveFailureCount: number;
  terminalFailureCount: number;
  terminalFailureIssued: boolean;
  lastFailureMedia: string;
  lastFailureReason: string;
}

export const normalizeNativeRuntimeEncoderFailurePolicy = (
  value: Partial<NativeRuntimeEncoderFailurePolicy> | null | undefined
): NativeRuntimeEncoderFailurePolicy | undefined =>
  value
    ? {
        videoConsecutiveFailureCount: normalizeNativeRuntimeNonnegativeInteger(
          value.videoConsecutiveFailureCount
        ),
        audioConsecutiveFailureCount: normalizeNativeRuntimeNonnegativeInteger(
          value.audioConsecutiveFailureCount
        ),
        terminalFailureCount: normalizeNativeRuntimeNonnegativeInteger(value.terminalFailureCount),
        terminalFailureIssued: value.terminalFailureIssued === true,
        lastFailureMedia: normalizeNativeRuntimeBitrateText(value.lastFailureMedia, "", 16),
        lastFailureReason: normalizeNativeRuntimeBitrateText(value.lastFailureReason, "", 160)
      }
    : undefined;

export type NativeRuntimeEncoderProbeStatus = "unknown" | "pass" | "warn" | "fail";

export interface NativeRuntimeEncoderProbe {
  status: NativeRuntimeEncoderProbeStatus;
  checkedAt: number;
  activeEncoderInstancesVerified?: boolean;
  videoEncodedOutputCount?: number;
  audioEncodedOutputCount?: number;
  videoBackend: string;
  audioBackend: string;
  videoCodecName: string;
  audioCodecName: string;
  videoMime: string;
  audioMime: string;
  videoConfigured: boolean;
  audioConfigured: boolean;
  videoColorFormat: string;
  videoBitrateMode: string;
  videoWidth: number;
  videoHeight: number;
  videoFps: number;
  videoMeasurementReported?: boolean;
  videoMeasuredFps?: number;
  videoMeasuredFrameIntervalSampleCount?: number;
  audioSampleRate: number;
  audioChannelCount: number;
  message: string;
}

const nativeRuntimeEncoderProbeStatuses = new Set<NativeRuntimeEncoderProbeStatus>([
  "unknown",
  "pass",
  "warn",
  "fail"
]);

export const normalizeNativeRuntimeEncoderProbe = (
  value: Partial<NativeRuntimeEncoderProbe> | null | undefined
): NativeRuntimeEncoderProbe | null =>
  value
    ? {
        status: nativeRuntimeEncoderProbeStatuses.has(value.status as NativeRuntimeEncoderProbeStatus)
          ? (value.status as NativeRuntimeEncoderProbeStatus)
          : "unknown",
        checkedAt: normalizeNativeRuntimeNonnegativeInteger(value.checkedAt),
        activeEncoderInstancesVerified: value.activeEncoderInstancesVerified === true,
        videoEncodedOutputCount: normalizeNativeRuntimeNonnegativeInteger(value.videoEncodedOutputCount),
        audioEncodedOutputCount: normalizeNativeRuntimeNonnegativeInteger(value.audioEncodedOutputCount),
        videoBackend: normalizeNativeRuntimeBitrateText(value.videoBackend, "none", 96),
        audioBackend: normalizeNativeRuntimeBitrateText(value.audioBackend, "none", 96),
        videoCodecName: normalizeNativeRuntimeBitrateText(value.videoCodecName, "", 160),
        audioCodecName: normalizeNativeRuntimeBitrateText(value.audioCodecName, "", 160),
        videoMime: normalizeNativeRuntimeBitrateText(value.videoMime, "", 96),
        audioMime: normalizeNativeRuntimeBitrateText(value.audioMime, "", 96),
        videoConfigured: value.videoConfigured === true,
        audioConfigured: value.audioConfigured === true,
        videoColorFormat: normalizeNativeRuntimeBitrateText(value.videoColorFormat, "", 96),
        videoBitrateMode: normalizeNativeRuntimeBitrateText(value.videoBitrateMode, "", 96),
        videoWidth: normalizeNativeRuntimeNonnegativeInteger(value.videoWidth),
        videoHeight: normalizeNativeRuntimeNonnegativeInteger(value.videoHeight),
        videoFps: normalizeNativeRuntimeNonnegativeInteger(value.videoFps),
        videoMeasurementReported:
          typeof value.videoMeasurementReported === "boolean"
            ? value.videoMeasurementReported
            : Object.prototype.hasOwnProperty.call(value, "videoMeasuredFps") ||
              Object.prototype.hasOwnProperty.call(value, "videoMeasuredFrameIntervalSampleCount"),
        videoMeasuredFps: normalizeNativeRuntimeMeasuredFps(value.videoMeasuredFps),
        videoMeasuredFrameIntervalSampleCount: normalizeNativeRuntimeNonnegativeInteger(
          value.videoMeasuredFrameIntervalSampleCount
        ),
        audioSampleRate: normalizeNativeRuntimeNonnegativeInteger(value.audioSampleRate),
        audioChannelCount: normalizeNativeRuntimeNonnegativeInteger(value.audioChannelCount),
        message: redactSensitiveText(normalizeNativeRuntimeBitrateText(value.message, "", 320))
      }
    : null;

const normalizeNativeRuntimeMeasuredFps = (value: unknown): number => {
  const normalized = normalizeFiniteNumber(value, 0);
  return normalized > 0 && normalized <= 240 ? normalized : 0;
};

export interface NativeRuntimeAudioProcessing {
  micEffectsEnabled: boolean;
  micEffectsPresetId: string;
  micEffectsSettingsReported?: boolean;
  micEffectsProcessedFrames: number;
  micEffectsProcessedSamples: number;
  micEffectsGatedSamples: number;
  micEffectsCompressedSamples: number;
  micEffectsLimitedSamples: number;
  micEffectsInputGainDb?: number;
  micEffectsNoiseGateDb?: number;
  micEffectsCompression?: number;
  micEffectsCompressorAdvancedEnabled?: boolean;
  micEffectsCompressorThresholdDb?: number;
  micEffectsCompressorRatio?: number;
  micEffectsCompressorKneeDb?: number;
  micEffectsCompressorAttackMs?: number;
  micEffectsCompressorReleaseMs?: number;
  micEffectsCompressorMakeupGainDb?: number;
  micEffectsMaximumCompressorGainReductionDb?: number;
  micEffectsEqLowDb?: number;
  micEffectsEqMidDb?: number;
  micEffectsEqHighDb?: number;
  micEffectsVoicePitchSemitones?: number;
  micEffectsVoicePitchEngineRequested?: NativeVoicePitchEngineTelemetry;
  micEffectsVoicePitchEngineActive?: NativeVoicePitchEngineTelemetry;
  micEffectsVoicePitchEngineFallbackReason?: VoicePitchEngineFallbackReason;
  micEffectsVoicePitchEngineFailureCount?: number;
  micEffectsReverbMix?: number;
  micEffectsDuckingEnabled?: boolean;
  micEffectsDuckingThresholdDb?: number;
  micEffectsDuckingAttenuationDb?: number;
  micEffectsDuckingAttackMs?: number;
  micEffectsDuckingHoldMs?: number;
  micEffectsDuckingReleaseMs?: number;
  micEffectsDuckingSupported?: boolean;
  micEffectsDuckingActive?: boolean;
  micEffectsDuckedFrames?: number;
  micEffectsDuckingCurrentGain?: number;
  micEffectsMaximumDuckingReductionDb?: number;
  micEffectsDuckingBackend?: string;
  micEffectsAlgorithmicLatencyFrames?: number;
  micEffectsAlgorithmicLatencyMs?: number;
  micEffectsAlignmentWarmupFrames?: number;
  micEffectsAppAudioAligned?: boolean;
  micEffectsTimestampAdjusted?: boolean;
  monitorEnabled: boolean;
  monitorRunning: boolean;
  monitorVolume: number;
  monitorHeadphonesOnly: boolean;
  monitorRoute: string;
  monitorOutputName: string;
  monitorHeadphonesConnected: boolean;
  monitorWrittenFrames: number;
  monitorDroppedFrames: number;
  monitorWrittenBuffers: number;
  monitorDroppedBuffers: number;
  monitorEstimatedLatencyMs: number;
  monitorLatencySource: string;
  monitorLastError: string;
  monitorLifecycleEventCount?: number;
  monitorRouteChangeCount?: number;
  monitorInterruptionCount?: number;
  monitorRecoveryCount?: number;
  monitorRecoveryFailureCount?: number;
  monitorLastRecoveryReason?: string;
  monitorLastRecoveryAt?: number;
  monitorSuspended?: boolean;
  broadcastMicVolume?: number;
  broadcastMicMuted?: boolean;
  broadcastAppAudioVolume?: number;
  broadcastAppAudioMuted?: boolean;
  broadcastChatReadoutVolume?: number;
  broadcastChatReadoutMuted?: boolean;
  micRmsLevel?: number;
  micPeakLevel?: number;
  micSampleCount?: number;
  micClippedSampleCount?: number;
  micLevelUpdatedAt?: number;
  appAudioRmsLevel?: number;
  appAudioPeakLevel?: number;
  appAudioSampleCount?: number;
  appAudioClippedSampleCount?: number;
  appAudioLevelUpdatedAt?: number;
  mixedAudioRmsLevel?: number;
  mixedAudioPeakLevel?: number;
  mixedAudioSampleCount?: number;
  mixedAudioClippedSampleCount?: number;
  mixedAudioLevelUpdatedAt?: number;
  encoderRecoveryAttemptCount?: number;
  encoderRecoverySuccessCount?: number;
  encoderRecoveryFailureCount?: number;
  encoderRecoverySuppressedInputBufferCount?: number;
  encoderRecoveryDroppedInputFrameCount?: number;
  encoderRecoveryDiscardedQueuedFrameCount?: number;
  encoderRecoveryConsecutiveFailureCount?: number;
  encoderRecoveryPending?: boolean;
  encoderRecoveryRetryAfterMs?: number;
  encoderRecoveryLastStatus?: number;
  encoderRecoveryLastReason?: string;
  encoderRecoveryLastRecoveryAt?: number;
  micCaptureStatus?: string;
  micCaptureBackend?: string;
  micCaptureSampleRate?: number;
  micCaptureFallbackFrames?: number;
  micCaptureLifecycleEventCount?: number;
  micCaptureRouteChangeCount?: number;
  micCaptureInterruptionCount?: number;
  micCaptureRecoveryCount?: number;
  micCaptureRecoveryFailureCount?: number;
  micCaptureUnrecoveredEventCount?: number;
  micCaptureLastRecoveryReason?: string;
  micCaptureLastRecoveryAt?: number;
  micCaptureSuspended?: boolean;
  playbackCaptureStatus?: string;
  playbackCaptureBackend?: string;
  playbackCaptureSampleRate?: number;
  playbackCapturedFrames?: number;
  playbackDroppedFrames?: number;
  playbackUnderrunFrames?: number;
  playbackBufferedFrames?: number;
  playbackCaptureTelemetryComplete?: boolean;
  playbackCaptureLifecycleEventCount?: number;
  playbackCaptureRouteChangeCount?: number;
  playbackCaptureInterruptionCount?: number;
  playbackCaptureRecoveryCount?: number;
  playbackCaptureRecoveryFailureCount?: number;
  playbackCaptureUnrecoveredEventCount?: number;
  playbackCaptureLastRecoveryReason?: string;
  playbackCaptureLastRecoveryAt?: number;
  playbackCaptureSuspended?: boolean;
}

const hasCompleteNativeMicEffectsSettings = (
  audioProcessing: Partial<NativeRuntimeAudioProcessing> | null | undefined
): boolean =>
  audioProcessing?.micEffectsSettingsReported === true &&
  typeof audioProcessing.micEffectsEnabled === "boolean" &&
  typeof audioProcessing.micEffectsPresetId === "string" &&
  audioProcessing.micEffectsPresetId.trim().length > 0 &&
  typeof audioProcessing.micEffectsCompressorAdvancedEnabled === "boolean" &&
  typeof audioProcessing.micEffectsDuckingEnabled === "boolean" &&
  [
    audioProcessing.micEffectsInputGainDb,
    audioProcessing.micEffectsNoiseGateDb,
    audioProcessing.micEffectsCompression,
    audioProcessing.micEffectsCompressorThresholdDb,
    audioProcessing.micEffectsCompressorRatio,
    audioProcessing.micEffectsCompressorKneeDb,
    audioProcessing.micEffectsCompressorAttackMs,
    audioProcessing.micEffectsCompressorReleaseMs,
    audioProcessing.micEffectsCompressorMakeupGainDb,
    audioProcessing.micEffectsEqLowDb,
    audioProcessing.micEffectsEqMidDb,
    audioProcessing.micEffectsEqHighDb,
    audioProcessing.micEffectsVoicePitchSemitones,
    audioProcessing.micEffectsReverbMix,
    audioProcessing.micEffectsDuckingThresholdDb,
    audioProcessing.micEffectsDuckingAttenuationDb,
    audioProcessing.micEffectsDuckingAttackMs,
    audioProcessing.micEffectsDuckingHoldMs,
    audioProcessing.micEffectsDuckingReleaseMs
  ].every((value) => typeof value === "number" && Number.isFinite(value));

export const androidPlaybackCaptureBackend = "android-audio-playback-capture";
export const androidPlaybackCaptureMinimumDurationSeconds = 2;
export const androidPlaybackCaptureMaximumDropRatio = 0.01;
export const androidPlaybackCaptureMaximumUnderrunRatio = 0.05;
export const androidPlaybackCaptureMaximumBufferedMs = 100;

export interface AndroidPlaybackCaptureAssessment {
  ready: boolean;
  telemetryComplete: boolean;
  durationSeconds: number;
  dropRatio: number;
  underrunRatio: number;
  bufferedMs: number;
}

export const assessAndroidPlaybackCapture = (
  audio: Pick<
    NativeRuntimeAudioProcessing,
    | "playbackCaptureStatus"
    | "playbackCaptureBackend"
    | "playbackCaptureSampleRate"
    | "playbackCapturedFrames"
    | "playbackDroppedFrames"
    | "playbackUnderrunFrames"
    | "playbackBufferedFrames"
    | "playbackCaptureTelemetryComplete"
  > | null | undefined
): AndroidPlaybackCaptureAssessment => {
  const sampleRate = normalizeNativeAudioCount(audio?.playbackCaptureSampleRate);
  const capturedFrames = normalizeNativeAudioCount(audio?.playbackCapturedFrames);
  const droppedFrames = normalizeNativeAudioCount(audio?.playbackDroppedFrames);
  const underrunFrames = normalizeNativeAudioCount(audio?.playbackUnderrunFrames);
  const bufferedFrames = normalizeNativeAudioCount(audio?.playbackBufferedFrames);
  const durationSeconds = sampleRate > 0 ? capturedFrames / sampleRate : 0;
  const dropRatio = capturedFrames > 0 ? droppedFrames / capturedFrames : 1;
  const deliveredFrames = Math.max(0, capturedFrames - droppedFrames - bufferedFrames);
  const underrunDenominator = deliveredFrames + underrunFrames;
  const underrunRatio = underrunDenominator > 0 ? underrunFrames / underrunDenominator : 1;
  const bufferedMs = sampleRate > 0 ? bufferedFrames * 1_000 / sampleRate : Number.POSITIVE_INFINITY;
  const validCounters =
    isPositiveInteger(audio?.playbackCaptureSampleRate) &&
    isPositiveInteger(audio?.playbackCapturedFrames) &&
    isNonNegativeInteger(audio?.playbackDroppedFrames) &&
    isNonNegativeInteger(audio?.playbackUnderrunFrames) &&
    isNonNegativeInteger(audio?.playbackBufferedFrames) &&
    audio?.playbackCaptureTelemetryComplete !== false;
  return {
    ready:
      (audio?.playbackCaptureStatus === "capturing" || audio?.playbackCaptureStatus === "stopped") &&
      audio?.playbackCaptureBackend === androidPlaybackCaptureBackend &&
      validCounters &&
      durationSeconds >= androidPlaybackCaptureMinimumDurationSeconds &&
      dropRatio <= androidPlaybackCaptureMaximumDropRatio &&
      underrunRatio <= androidPlaybackCaptureMaximumUnderrunRatio &&
      bufferedMs <= androidPlaybackCaptureMaximumBufferedMs,
    telemetryComplete: validCounters,
    durationSeconds,
    dropRatio,
    underrunRatio,
    bufferedMs
  };
};

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value > 0;

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0;

export type NativeRuntimeContinuityStatus =
  | "unknown"
  | "inactive"
  | "warming-up"
  | "healthy"
  | "video-stalled"
  | "audio-stalled"
  | "both-stalled";

export interface NativeRuntimeContinuity {
  status: NativeRuntimeContinuityStatus;
  videoStalled: boolean;
  audioStalled: boolean;
  videoLastAdvancedAt: number;
  audioLastAdvancedAt: number;
  videoStallDurationMs: number;
  audioStallDurationMs: number;
  videoStallCount: number;
  audioStallCount: number;
  maxVideoStallDurationMs: number;
  maxAudioStallDurationMs: number;
  stallThresholdMs: number;
}

export const normalizeNativeRuntimeContinuity = (
  continuity: Partial<NativeRuntimeContinuity> | null | undefined
): NativeRuntimeContinuity => {
  const reportedStatus = continuity?.status;
  const videoStalled =
    continuity?.videoStalled === true || reportedStatus === "video-stalled" || reportedStatus === "both-stalled";
  const audioStalled =
    continuity?.audioStalled === true || reportedStatus === "audio-stalled" || reportedStatus === "both-stalled";
  const status: NativeRuntimeContinuityStatus =
    videoStalled && audioStalled
      ? "both-stalled"
      : videoStalled
        ? "video-stalled"
        : audioStalled
          ? "audio-stalled"
          : reportedStatus === "inactive" || reportedStatus === "warming-up" || reportedStatus === "healthy"
            ? reportedStatus
            : "unknown";

  return {
    status,
    videoStalled,
    audioStalled,
    videoLastAdvancedAt: normalizeNativeAudioTimestamp(continuity?.videoLastAdvancedAt),
    audioLastAdvancedAt: normalizeNativeAudioTimestamp(continuity?.audioLastAdvancedAt),
    videoStallDurationMs: normalizeNativeAudioCount(continuity?.videoStallDurationMs),
    audioStallDurationMs: normalizeNativeAudioCount(continuity?.audioStallDurationMs),
    videoStallCount: normalizeNativeAudioCount(continuity?.videoStallCount),
    audioStallCount: normalizeNativeAudioCount(continuity?.audioStallCount),
    maxVideoStallDurationMs: normalizeNativeAudioCount(continuity?.maxVideoStallDurationMs),
    maxAudioStallDurationMs: normalizeNativeAudioCount(continuity?.maxAudioStallDurationMs),
    stallThresholdMs: Math.max(1_000, normalizeNativeAudioCount(continuity?.stallThresholdMs) || 5_000)
  };
};

export type NativeRuntimeAvSyncStatus =
  | "unknown"
  | "warming-up"
  | "in-sync"
  | "video-leading"
  | "audio-leading";

export interface NativeRuntimeAvSync {
  status: NativeRuntimeAvSyncStatus;
  latestVideoTimestampMs: number;
  latestAudioTimestampMs: number;
  skewMs: number;
  maxAbsSkewMs: number;
  sampleCount: number;
  outOfSyncSampleCount: number;
  outOfSyncIncidentCount: number;
  criticalIncidentCount: number;
  consecutiveOutOfSyncSamples: number;
  maxConsecutiveOutOfSyncSamples: number;
  warningThresholdMs: number;
  criticalThresholdMs: number;
  critical: boolean;
}

const nativeRuntimeAvSyncStatuses = new Set<NativeRuntimeAvSyncStatus>([
  "unknown",
  "warming-up",
  "in-sync",
  "video-leading",
  "audio-leading"
]);

export const normalizeNativeRuntimeAvSync = (
  avSync: Partial<NativeRuntimeAvSync> | null | undefined
): NativeRuntimeAvSync => {
  const warningThresholdMs = Math.max(1, normalizeNativeAudioCount(avSync?.warningThresholdMs) || 150);
  const criticalThresholdMs = Math.max(
    warningThresholdMs,
    normalizeNativeAudioCount(avSync?.criticalThresholdMs) || 500
  );
  const latestVideoTimestampMs = normalizeNativeAudioTimestamp(avSync?.latestVideoTimestampMs);
  const latestAudioTimestampMs = normalizeNativeAudioTimestamp(avSync?.latestAudioTimestampMs);
  const sampleCount = normalizeNativeAudioCount(avSync?.sampleCount);
  const skewMs = Math.round(normalizeFiniteNumber(avSync?.skewMs, 0));
  const absSkewMs = Math.abs(skewMs);
  const reportedStatus = nativeRuntimeAvSyncStatuses.has(avSync?.status as NativeRuntimeAvSyncStatus)
    ? (avSync?.status as NativeRuntimeAvSyncStatus)
    : "unknown";
  const status: NativeRuntimeAvSyncStatus =
    reportedStatus !== "unknown"
      ? reportedStatus
      : sampleCount <= 0
        ? avSync
          ? "warming-up"
          : "unknown"
        : absSkewMs <= warningThresholdMs
          ? "in-sync"
          : skewMs > 0
            ? "video-leading"
            : "audio-leading";
  const consecutiveOutOfSyncSamples = normalizeNativeAudioCount(avSync?.consecutiveOutOfSyncSamples);

  return {
    status,
    latestVideoTimestampMs,
    latestAudioTimestampMs,
    skewMs,
    maxAbsSkewMs: Math.max(absSkewMs, normalizeNativeAudioCount(avSync?.maxAbsSkewMs)),
    sampleCount,
    outOfSyncSampleCount: Math.min(sampleCount, normalizeNativeAudioCount(avSync?.outOfSyncSampleCount)),
    outOfSyncIncidentCount: normalizeNativeAudioCount(avSync?.outOfSyncIncidentCount),
    criticalIncidentCount: normalizeNativeAudioCount(avSync?.criticalIncidentCount),
    consecutiveOutOfSyncSamples,
    maxConsecutiveOutOfSyncSamples: Math.max(
      consecutiveOutOfSyncSamples,
      normalizeNativeAudioCount(avSync?.maxConsecutiveOutOfSyncSamples)
    ),
    warningThresholdMs,
    criticalThresholdMs,
    critical:
      avSync?.critical === true ||
      (absSkewMs >= criticalThresholdMs && consecutiveOutOfSyncSamples >= 3)
  };
};

export const normalizeNativeRuntimeAudioProcessing = (
  audioProcessing: Partial<NativeRuntimeAudioProcessing> | null | undefined
): NativeRuntimeAudioProcessing => ({
  micEffectsEnabled: audioProcessing?.micEffectsEnabled ?? false,
  micEffectsPresetId: audioProcessing?.micEffectsPresetId ?? "clean",
  micEffectsSettingsReported: hasCompleteNativeMicEffectsSettings(audioProcessing),
  micEffectsProcessedFrames: normalizeNativeAudioCount(audioProcessing?.micEffectsProcessedFrames),
  micEffectsProcessedSamples: normalizeNativeAudioCount(audioProcessing?.micEffectsProcessedSamples),
  micEffectsGatedSamples: normalizeNativeAudioCount(audioProcessing?.micEffectsGatedSamples),
  micEffectsCompressedSamples: normalizeNativeAudioCount(audioProcessing?.micEffectsCompressedSamples),
  micEffectsLimitedSamples: normalizeNativeAudioCount(audioProcessing?.micEffectsLimitedSamples),
  micEffectsInputGainDb: normalizeNativeAudioRange(audioProcessing?.micEffectsInputGainDb, -12, 12),
  micEffectsNoiseGateDb: normalizeNativeAudioRange(audioProcessing?.micEffectsNoiseGateDb, -70, -25, -60),
  micEffectsCompression: normalizeNativeAudioRange(audioProcessing?.micEffectsCompression, 0, 1),
  micEffectsCompressorAdvancedEnabled: audioProcessing?.micEffectsCompressorAdvancedEnabled === true,
  micEffectsCompressorThresholdDb: normalizeNativeAudioRange(
    audioProcessing?.micEffectsCompressorThresholdDb,
    -40,
    -3,
    -12
  ),
  micEffectsCompressorRatio: normalizeNativeAudioRange(audioProcessing?.micEffectsCompressorRatio, 1, 20, 4),
  micEffectsCompressorKneeDb: normalizeNativeAudioRange(audioProcessing?.micEffectsCompressorKneeDb, 0, 12, 6),
  micEffectsCompressorAttackMs: normalizeNativeAudioRange(
    audioProcessing?.micEffectsCompressorAttackMs,
    1,
    100,
    8
  ),
  micEffectsCompressorReleaseMs: normalizeNativeAudioRange(
    audioProcessing?.micEffectsCompressorReleaseMs,
    20,
    1_000,
    120
  ),
  micEffectsCompressorMakeupGainDb: normalizeNativeAudioRange(
    audioProcessing?.micEffectsCompressorMakeupGainDb,
    0,
    12
  ),
  micEffectsMaximumCompressorGainReductionDb: normalizeNativeAudioRange(
    audioProcessing?.micEffectsMaximumCompressorGainReductionDb,
    0,
    120
  ),
  micEffectsEqLowDb: normalizeNativeAudioRange(audioProcessing?.micEffectsEqLowDb, -12, 12),
  micEffectsEqMidDb: normalizeNativeAudioRange(audioProcessing?.micEffectsEqMidDb, -12, 12),
  micEffectsEqHighDb: normalizeNativeAudioRange(audioProcessing?.micEffectsEqHighDb, -12, 12),
  micEffectsVoicePitchSemitones: normalizeNativeAudioRange(
    audioProcessing?.micEffectsVoicePitchSemitones,
    -12,
    12
  ),
  micEffectsVoicePitchEngineRequested: normalizeNativeVoicePitchEngineTelemetry(
    audioProcessing?.micEffectsVoicePitchEngineRequested
  ),
  micEffectsVoicePitchEngineActive: normalizeNativeVoicePitchEngineTelemetry(
    audioProcessing?.micEffectsVoicePitchEngineActive
  ),
  micEffectsVoicePitchEngineFallbackReason: normalizeVoicePitchEngineFallbackReason(
    audioProcessing?.micEffectsVoicePitchEngineFallbackReason
  ),
  micEffectsVoicePitchEngineFailureCount: normalizeVoicePitchEngineFailureCount(
    audioProcessing?.micEffectsVoicePitchEngineFailureCount
  ),
  micEffectsReverbMix: normalizeNativeAudioRange(audioProcessing?.micEffectsReverbMix, 0, 0.5),
  micEffectsDuckingEnabled: audioProcessing?.micEffectsDuckingEnabled === true,
  micEffectsDuckingThresholdDb: normalizeNativeAudioRange(
    audioProcessing?.micEffectsDuckingThresholdDb,
    -60,
    -10,
    -32
  ),
  micEffectsDuckingAttenuationDb: normalizeNativeAudioRange(
    audioProcessing?.micEffectsDuckingAttenuationDb,
    0,
    24,
    12
  ),
  micEffectsDuckingAttackMs: normalizeNativeAudioRange(
    audioProcessing?.micEffectsDuckingAttackMs,
    5,
    250,
    20
  ),
  micEffectsDuckingHoldMs: normalizeNativeAudioRange(
    audioProcessing?.micEffectsDuckingHoldMs,
    0,
    1_000,
    180
  ),
  micEffectsDuckingReleaseMs: normalizeNativeAudioRange(
    audioProcessing?.micEffectsDuckingReleaseMs,
    50,
    2_000,
    350
  ),
  micEffectsDuckingSupported: audioProcessing?.micEffectsDuckingSupported === true,
  micEffectsDuckingActive: audioProcessing?.micEffectsDuckingActive === true,
  micEffectsDuckedFrames: normalizeNativeAudioCount(audioProcessing?.micEffectsDuckedFrames),
  micEffectsDuckingCurrentGain: normalizeNativeAudioLevel(audioProcessing?.micEffectsDuckingCurrentGain, 1),
  micEffectsMaximumDuckingReductionDb: normalizeNativeAudioRange(
    audioProcessing?.micEffectsMaximumDuckingReductionDb,
    0,
    120
  ),
  micEffectsDuckingBackend: normalizeNativeRuntimeBitrateText(
    audioProcessing?.micEffectsDuckingBackend,
    "none",
    80
  ),
  micEffectsAlgorithmicLatencyFrames: normalizeNativeAudioCount(
    audioProcessing?.micEffectsAlgorithmicLatencyFrames
  ),
  micEffectsAlgorithmicLatencyMs: normalizeNativeAudioCount(audioProcessing?.micEffectsAlgorithmicLatencyMs),
  micEffectsAlignmentWarmupFrames: normalizeNativeAudioCount(
    audioProcessing?.micEffectsAlignmentWarmupFrames
  ),
  micEffectsAppAudioAligned: audioProcessing?.micEffectsAppAudioAligned ?? false,
  micEffectsTimestampAdjusted: audioProcessing?.micEffectsTimestampAdjusted ?? false,
  monitorEnabled: audioProcessing?.monitorEnabled ?? false,
  monitorRunning: audioProcessing?.monitorRunning ?? false,
  monitorVolume: normalizeNativeAudioLevel(audioProcessing?.monitorVolume),
  monitorHeadphonesOnly: audioProcessing?.monitorHeadphonesOnly ?? true,
  monitorRoute: audioProcessing?.monitorRoute ?? "unknown",
  monitorOutputName: audioProcessing?.monitorOutputName ?? "Unknown",
  monitorHeadphonesConnected: audioProcessing?.monitorHeadphonesConnected ?? false,
  monitorWrittenFrames: normalizeNativeAudioCount(audioProcessing?.monitorWrittenFrames),
  monitorDroppedFrames: normalizeNativeAudioCount(audioProcessing?.monitorDroppedFrames),
  monitorWrittenBuffers: normalizeNativeAudioCount(audioProcessing?.monitorWrittenBuffers),
  monitorDroppedBuffers: normalizeNativeAudioCount(audioProcessing?.monitorDroppedBuffers),
  monitorEstimatedLatencyMs: normalizeNativeAudioCount(audioProcessing?.monitorEstimatedLatencyMs),
  monitorLatencySource: audioProcessing?.monitorLatencySource ?? "",
  monitorLastError: audioProcessing?.monitorLastError ?? "",
  monitorLifecycleEventCount: normalizeNativeAudioCount(audioProcessing?.monitorLifecycleEventCount),
  monitorRouteChangeCount: normalizeNativeAudioCount(audioProcessing?.monitorRouteChangeCount),
  monitorInterruptionCount: normalizeNativeAudioCount(audioProcessing?.monitorInterruptionCount),
  monitorRecoveryCount: normalizeNativeAudioCount(audioProcessing?.monitorRecoveryCount),
  monitorRecoveryFailureCount: normalizeNativeAudioCount(audioProcessing?.monitorRecoveryFailureCount),
  monitorLastRecoveryReason: audioProcessing?.monitorLastRecoveryReason ?? "",
  monitorLastRecoveryAt: normalizeNativeAudioTimestamp(audioProcessing?.monitorLastRecoveryAt),
  monitorSuspended: audioProcessing?.monitorSuspended ?? false,
  broadcastMicVolume: normalizeNativeAudioLevel(audioProcessing?.broadcastMicVolume, 1),
  broadcastMicMuted: audioProcessing?.broadcastMicMuted ?? false,
  broadcastAppAudioVolume: normalizeNativeAudioLevel(audioProcessing?.broadcastAppAudioVolume, 0.85),
  broadcastAppAudioMuted: audioProcessing?.broadcastAppAudioMuted ?? false,
  broadcastChatReadoutVolume: normalizeNativeAudioLevel(audioProcessing?.broadcastChatReadoutVolume, 0.85),
  broadcastChatReadoutMuted: audioProcessing?.broadcastChatReadoutMuted ?? false,
  micRmsLevel: normalizeNativeAudioLevel(audioProcessing?.micRmsLevel),
  micPeakLevel: normalizeNativeAudioLevel(audioProcessing?.micPeakLevel),
  micSampleCount: normalizeNativeAudioCount(audioProcessing?.micSampleCount),
  micClippedSampleCount: normalizeNativeAudioCount(audioProcessing?.micClippedSampleCount),
  micLevelUpdatedAt: normalizeNativeAudioTimestamp(audioProcessing?.micLevelUpdatedAt),
  appAudioRmsLevel: normalizeNativeAudioLevel(audioProcessing?.appAudioRmsLevel),
  appAudioPeakLevel: normalizeNativeAudioLevel(audioProcessing?.appAudioPeakLevel),
  appAudioSampleCount: normalizeNativeAudioCount(audioProcessing?.appAudioSampleCount),
  appAudioClippedSampleCount: normalizeNativeAudioCount(audioProcessing?.appAudioClippedSampleCount),
  appAudioLevelUpdatedAt: normalizeNativeAudioTimestamp(audioProcessing?.appAudioLevelUpdatedAt),
  mixedAudioRmsLevel: normalizeNativeAudioLevel(audioProcessing?.mixedAudioRmsLevel),
  mixedAudioPeakLevel: normalizeNativeAudioLevel(audioProcessing?.mixedAudioPeakLevel),
  mixedAudioSampleCount: normalizeNativeAudioCount(audioProcessing?.mixedAudioSampleCount),
  mixedAudioClippedSampleCount: normalizeNativeAudioCount(audioProcessing?.mixedAudioClippedSampleCount),
  mixedAudioLevelUpdatedAt: normalizeNativeAudioTimestamp(audioProcessing?.mixedAudioLevelUpdatedAt),
  encoderRecoveryAttemptCount: normalizeNativeAudioCount(audioProcessing?.encoderRecoveryAttemptCount),
  encoderRecoverySuccessCount: normalizeNativeAudioCount(audioProcessing?.encoderRecoverySuccessCount),
  encoderRecoveryFailureCount: normalizeNativeAudioCount(audioProcessing?.encoderRecoveryFailureCount),
  encoderRecoverySuppressedInputBufferCount: normalizeNativeAudioCount(
    audioProcessing?.encoderRecoverySuppressedInputBufferCount
  ),
  encoderRecoveryDroppedInputFrameCount: normalizeNativeAudioCount(
    audioProcessing?.encoderRecoveryDroppedInputFrameCount
  ),
  encoderRecoveryDiscardedQueuedFrameCount: normalizeNativeAudioCount(
    audioProcessing?.encoderRecoveryDiscardedQueuedFrameCount
  ),
  encoderRecoveryConsecutiveFailureCount: normalizeNativeAudioCount(
    audioProcessing?.encoderRecoveryConsecutiveFailureCount
  ),
  encoderRecoveryPending: audioProcessing?.encoderRecoveryPending ?? false,
  encoderRecoveryRetryAfterMs: normalizeNativeAudioCount(audioProcessing?.encoderRecoveryRetryAfterMs),
  encoderRecoveryLastStatus: normalizeNativeAudioStatus(audioProcessing?.encoderRecoveryLastStatus),
  encoderRecoveryLastReason: normalizeNativeRuntimeBitrateText(
    audioProcessing?.encoderRecoveryLastReason,
    "",
    160
  ),
  encoderRecoveryLastRecoveryAt: normalizeNativeAudioTimestamp(audioProcessing?.encoderRecoveryLastRecoveryAt),
  micCaptureStatus: audioProcessing?.micCaptureStatus ?? "unavailable",
  micCaptureBackend: audioProcessing?.micCaptureBackend ?? "none",
  micCaptureSampleRate: normalizeNativeAudioCount(audioProcessing?.micCaptureSampleRate),
  micCaptureFallbackFrames: normalizeNativeAudioCount(audioProcessing?.micCaptureFallbackFrames),
  micCaptureLifecycleEventCount: normalizeNativeAudioCount(audioProcessing?.micCaptureLifecycleEventCount),
  micCaptureRouteChangeCount: normalizeNativeAudioCount(audioProcessing?.micCaptureRouteChangeCount),
  micCaptureInterruptionCount: normalizeNativeAudioCount(audioProcessing?.micCaptureInterruptionCount),
  micCaptureRecoveryCount: normalizeNativeAudioCount(audioProcessing?.micCaptureRecoveryCount),
  micCaptureRecoveryFailureCount: normalizeNativeAudioCount(audioProcessing?.micCaptureRecoveryFailureCount),
  micCaptureUnrecoveredEventCount: normalizeNativeAudioCount(
    audioProcessing?.micCaptureUnrecoveredEventCount
  ),
  micCaptureLastRecoveryReason: audioProcessing?.micCaptureLastRecoveryReason ?? "",
  micCaptureLastRecoveryAt: normalizeNativeAudioTimestamp(audioProcessing?.micCaptureLastRecoveryAt),
  micCaptureSuspended: audioProcessing?.micCaptureSuspended ?? false,
  playbackCaptureStatus: audioProcessing?.playbackCaptureStatus ?? "unavailable",
  playbackCaptureBackend: audioProcessing?.playbackCaptureBackend ?? "none",
  playbackCaptureSampleRate: normalizeNativeAudioCount(audioProcessing?.playbackCaptureSampleRate),
  playbackCapturedFrames: normalizeNativeAudioCount(audioProcessing?.playbackCapturedFrames),
  playbackDroppedFrames: normalizeNativeAudioCount(audioProcessing?.playbackDroppedFrames),
  playbackUnderrunFrames: normalizeNativeAudioCount(audioProcessing?.playbackUnderrunFrames),
  playbackBufferedFrames: normalizeNativeAudioCount(audioProcessing?.playbackBufferedFrames),
  playbackCaptureTelemetryComplete:
    isPositiveInteger(audioProcessing?.playbackCaptureSampleRate) &&
    isPositiveInteger(audioProcessing?.playbackCapturedFrames) &&
    isNonNegativeInteger(audioProcessing?.playbackDroppedFrames) &&
    isNonNegativeInteger(audioProcessing?.playbackUnderrunFrames) &&
    isNonNegativeInteger(audioProcessing?.playbackBufferedFrames),
  playbackCaptureLifecycleEventCount: normalizeNativeAudioCount(
    audioProcessing?.playbackCaptureLifecycleEventCount
  ),
  playbackCaptureRouteChangeCount: normalizeNativeAudioCount(audioProcessing?.playbackCaptureRouteChangeCount),
  playbackCaptureInterruptionCount: normalizeNativeAudioCount(audioProcessing?.playbackCaptureInterruptionCount),
  playbackCaptureRecoveryCount: normalizeNativeAudioCount(audioProcessing?.playbackCaptureRecoveryCount),
  playbackCaptureRecoveryFailureCount: normalizeNativeAudioCount(
    audioProcessing?.playbackCaptureRecoveryFailureCount
  ),
  playbackCaptureUnrecoveredEventCount: normalizeNativeAudioCount(
    audioProcessing?.playbackCaptureUnrecoveredEventCount
  ),
  playbackCaptureLastRecoveryReason: audioProcessing?.playbackCaptureLastRecoveryReason ?? "",
  playbackCaptureLastRecoveryAt: normalizeNativeAudioTimestamp(audioProcessing?.playbackCaptureLastRecoveryAt),
  playbackCaptureSuspended: audioProcessing?.playbackCaptureSuspended ?? false
});

const normalizeNativeAudioLevel = (value: unknown, fallback = 0): number =>
  Math.min(1, Math.max(0, normalizeFiniteNumber(value, fallback)));

const normalizeNativeAudioRange = (value: unknown, minimum: number, maximum: number, fallback = 0): number =>
  Math.min(maximum, Math.max(minimum, normalizeFiniteNumber(value, fallback)));

const normalizeNativeAudioCount = (value: unknown): number =>
  Math.max(0, Math.round(normalizeFiniteNumber(value, 0)));

const normalizeNativeAudioTimestamp = (value: unknown): number =>
  Math.max(0, Math.round(normalizeFiniteNumber(value, 0)));

const normalizeNativeAudioStatus = (value: unknown): number =>
  Math.max(-2_147_483_648, Math.min(2_147_483_647, Math.round(normalizeFiniteNumber(value, 0))));

export interface NativeRuntimeTelemetry {
  platform: NativeRuntimePlatform;
  runtimeStatus: string;
  updatedAt: number;
  stale: boolean;
  elapsedSeconds: number;
  videoFrames: number;
  encodedBytes: number;
  droppedFrames: number;
  publisher: NativeRuntimePublisher;
  encoderProbe?: NativeRuntimeEncoderProbe | null;
  lastActiveEncoderProbe?: NativeRuntimeEncoderProbe | null;
  device?: NativeRuntimeDevice;
  composition: NativeRuntimeComposition;
  audioProcessing?: NativeRuntimeAudioProcessing;
  continuity?: NativeRuntimeContinuity;
  avSync?: NativeRuntimeAvSync;
  message: string;
}
