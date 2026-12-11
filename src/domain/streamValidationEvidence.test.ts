import { describe, expect, it } from "vitest";
import { Live2DRendererEvidenceTracker } from "./live2dRendererEvidence";
import type { NativeRuntimeNetwork } from "./nativeRuntime";
import { applyDestinationPreset, createDefaultStudioProfile, type StudioProfile } from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene, createSource, defaultAvatarMotion, setVisibility, updateSource } from "./scene";
import { createStreamDiagnostics as createDomainStreamDiagnostics } from "./streamDiagnostics";
import { createBroadcastAudioSilenceGuardDiagnostics } from "./streamAudioSilenceGuard";
import {
  createNativeRuntimeSessionSummary,
  createStreamSessionSummary,
  normalizeStreamSessionSummaries,
  type StreamSessionSummary
} from "./streamSessionSummary";
import {
  appendStreamValidationRun,
  createStreamValidationAudioMonitorPreview,
  createStreamValidationNativeRuntimePreview,
  createStreamValidationRun,
  formatStreamValidationRunAudioLabel,
  isNativeRuntimeContinuityEvidencePass,
  mergeStreamValidationRuns,
  normalizeStreamValidationRuns,
  parseMonitorLatencyInput,
  summarizeStreamValidationEvidence
} from "./streamValidationEvidence";
import { initialStreamState, type StreamHealth } from "./streamState";

const health = (update: Partial<StreamHealth> = {}): StreamHealth => ({
  ...initialStreamState.health,
  ...update
});

const healthSample = (elapsedSeconds: number) => ({
  at: new Date(Date.parse("2026-06-22T23:30:00.000Z") + elapsedSeconds * 1_000).toISOString(),
  status: "live" as const,
  elapsedSeconds,
  bitrateKbps: 3500,
  fps: 30,
  droppedFrames: 0,
  reconnectAttempts: 0
});
const stableMonitorSamples = () => Array.from({ length: 181 }, (_, index) => healthSample(index * 10));
const shortMonitorSamples = () => [healthSample(0), healthSample(10), healthSample(20)];
const nearMinimumMonitorSamples = () => [
  ...Array.from({ length: 179 }, (_, index) => healthSample(index * 10)),
  healthSample(1_799.5)
];

const profileWithKey = (streamKey: string): StudioProfile => ({
  ...createDefaultStudioProfile(),
  destination: {
    ...createDefaultStudioProfile().destination,
    streamKey
  }
});
const commercialProfileWithKey = (streamKey: string): StudioProfile => ({
  ...profileWithKey(streamKey),
  androidPublisherMode: "mediacodec",
  micEffects: {
    ...createDefaultStudioProfile().micEffects,
    enabled: true,
    presetId: "broadcast",
    inputGainDb: 3,
    compression: 0.62,
    monitorEnabled: true,
    monitorVolume: 0.45,
    monitorHeadphonesOnly: true
  },
  platformChat: {
    ...createDefaultStudioProfile().platformChat,
    enabled: true,
    platform: "youtube",
    youtubeLiveChatId: "live-chat-1"
  },
  platformPublishing: {
    ...createDefaultStudioProfile().platformPublishing,
    youtubeBroadcastId: "broadcast-1",
    youtubeStreamId: "stream-1",
    youtubeBroadcastBoundStreamId: "stream-1",
    youtubeBroadcastStatus: "live",
    youtubeBroadcastPrivacyStatus: "private" as const,
    youtubeStreamStatus: "active",
    youtubeStreamHealthStatus: "ok",
    youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
  }
});
const headphoneAudioRoute = {
  route: "wired-headphones" as const,
  outputName: "Wired headphones",
  headphonesConnected: true,
  checkedAt: "2026-06-23T00:00:00.000Z",
  stale: false,
  summary: "Wired headphones route is active; headphones connected.",
  recommendation: "Keep headphones connected while self-monitoring is enabled."
};
const connectedChatOptions = {
  chatReader: { enabled: true },
  platformChatConnection: {
    phase: "connected",
    label: "Connected",
    message: "YouTube Live chat is connected."
  },
  audioRoute: headphoneAudioRoute
};
const bluetoothAudioRoute = {
  route: "bluetooth-a2dp" as const,
  outputName: "Bluetooth headphones",
  headphonesConnected: true,
  checkedAt: "2026-06-23T00:00:00.000Z",
  stale: false,
  summary: "Bluetooth headphones route is active; headphones connected.",
  recommendation: "Keep Bluetooth headphones connected while self-monitoring is enabled."
};
const bluetoothChatOptions = {
  ...connectedChatOptions,
  audioRoute: bluetoothAudioRoute
};
const spokenChatSessionSummary = () => {
  const summary = createStreamSessionSummary({
    events: [
      {
        id: "chat-speech-spoken",
        at: "2026-06-23T00:00:03.000Z",
        kind: "chat",
        severity: "info",
        title: "Chat speech spoken",
        message: "Chat readout finished speaking a youtube message."
      }
    ],
    healthSamples: [healthSample(1), healthSample(4)],
    target: { bitrateKbps: 3500, fps: 30 },
    endReason: "stopped",
    endedAt: new Date("2026-06-23T00:00:05.000Z")
  });
  if (!summary) {
    throw new Error("Expected spoken chat session summary.");
  }
  return summary;
};
const tunedMonitor = {
  measuredLatencyMs: 92,
  note: "wired monitor baseline clean"
};
const validationNow = new Date("2026-06-23T00:02:00.000Z");
const nativeMonitorRuntime = (platform: "ios" | "android" = "ios") => ({
  platform,
  runtimeStatus: "live",
  updatedAt: Date.parse("2026-06-23T00:00:04.000Z"),
  stale: false,
  elapsedSeconds: 4,
  videoFrames: 120,
  encodedBytes: 2_200_000,
  droppedFrames: 0,
  publisher: {
    state: "published",
    publishGeneration: 1,
    currentPublishVideoFrames: 120,
    currentPublishAudioFrames: 190,
    videoEncoderBackend: platform === "ios" ? "videotoolbox-h264" : "mediacodec-h264",
    audioEncoderBackend: platform === "ios" ? "audiotoolbox-aac" : "mediacodec-aac",
    reconnectAttempts: 0,
    sentVideoFrames: 120,
    sentAudioFrames: 190,
    droppedVideoFrames: 0,
    droppedAudioFrames: 0,
    bytesWritten: 2_200_000,
    videoFrameIntervalSampleCount: 119,
    videoFrameIntervalAverageMs: 33.3,
    videoFrameIntervalMaxMs: 42,
    videoFrameIntervalJitterMs: 8.7,
    cacheSize: 120,
    itemsInCache: 0,
    congested: false,
    lastError: ""
  },
  encoderProbe: {
    status: "pass" as const,
    checkedAt: Date.parse("2026-06-23T00:00:03.000Z"),
    activeEncoderInstancesVerified: true,
    videoEncodedOutputCount: 120,
    audioEncodedOutputCount: 190,
    videoBackend: platform === "ios" ? "videotoolbox-h264" : "mediacodec-h264",
    audioBackend: platform === "ios" ? "audiotoolbox-aac" : "mediacodec-aac",
    videoCodecName: platform === "ios" ? "VideoToolbox" : "c2.android.avc.encoder",
    audioCodecName: platform === "ios" ? "AudioToolbox" : "c2.android.aac.encoder",
    videoMime: "video/avc",
    audioMime: "audio/mp4a-latm",
    videoConfigured: true,
    audioConfigured: true,
    videoColorFormat: "surface",
    videoBitrateMode: "cbr",
    videoWidth: 1280,
    videoHeight: 720,
    videoFps: 30,
    videoMeasuredFps: 29.97,
    videoMeasuredFrameIntervalSampleCount: 119,
    audioSampleRate: 44_100,
    audioChannelCount: 2,
    message: "Native encoder output configured for the requested profile."
  },
  composition: {
    status: "applied" as const,
    appliedCount: 4,
    appliedKinds: ["caption", "chat", "pngtuber", "text"],
    skippedCount: 0,
    skippedKinds: [],
    stillImageAssetCount: 1,
    stillImageAssetLoadedCount: 1,
    stillImageAssetMissingCount: 0,
    stillImageAssetMissingKinds: [],
    stillImageAssetDecodedCount: 1,
    stillImageAssetDecodedPixelCount: 921_600,
    stillImageAssetCompositedCount: 1,
    stillImageAssetCompositedPixelCount: 921_600,
    runtimeCompositorBackend: platform === "android" ? "android-canvas-mediacodec" : "ios-replaykit-coregraphics",
    runtimeCompositedFrameCount: 120,
    runtimeDroppedFrameCount: 0,
    runtimeCompositionFailureCount: 0,
    stillImageAssetAppGroupCount: platform === "ios" ? 1 : 0,
    stillImageAssetAppGroupLoadedCount: platform === "ios" ? 1 : 0,
    stillImageAssetAppGroupDecodedCount: platform === "ios" ? 1 : 0,
    stillImageAssetAppGroupDecodedPixelCount: platform === "ios" ? 921_600 : 0,
    stillImageAssetAppGroupCompositedCount: platform === "ios" ? 1 : 0,
    stillImageAssetAppGroupCompositedPixelCount: platform === "ios" ? 921_600 : 0,
    message: "Native overlays applied"
  },
  audioProcessing: {
    micEffectsEnabled: true,
    micEffectsPresetId: "broadcast",
    micEffectsSettingsReported: true,
    micEffectsInputGainDb: 3,
    micEffectsNoiseGateDb: -60,
    micEffectsCompression: 0.62,
    micEffectsCompressorAdvancedEnabled: false,
    micEffectsCompressorThresholdDb: -12,
    micEffectsCompressorRatio: 4,
    micEffectsCompressorKneeDb: 6,
    micEffectsCompressorAttackMs: 8,
    micEffectsCompressorReleaseMs: 120,
    micEffectsCompressorMakeupGainDb: 0,
    micEffectsEqLowDb: 0,
    micEffectsEqMidDb: 0,
    micEffectsEqHighDb: 0,
    micEffectsVoicePitchSemitones: 0,
    micEffectsReverbMix: 0,
    micEffectsDuckingEnabled: false,
    micEffectsDuckingThresholdDb: -32,
    micEffectsDuckingAttenuationDb: 12,
    micEffectsDuckingAttackMs: 20,
    micEffectsDuckingHoldMs: 180,
    micEffectsDuckingReleaseMs: 350,
    micEffectsDuckingSupported: true,
    micEffectsDuckingActive: false,
    micEffectsDuckedFrames: 0,
    micEffectsDuckingCurrentGain: 1,
    micEffectsMaximumDuckingReductionDb: 0,
    micEffectsDuckingBackend: platform === "ios" ? "ios-replaykit-mixer" : "android-direct-mediacodec",
    micEffectsProcessedFrames: 48,
    micEffectsProcessedSamples: 24_576,
    micEffectsGatedSamples: 64,
    micEffectsCompressedSamples: 1_024,
    micEffectsLimitedSamples: 2,
    micRmsLevel: 0.18,
    micPeakLevel: 0.62,
    micSampleCount: 44_100,
    micClippedSampleCount: 0,
    micLevelUpdatedAt: Date.parse("2026-06-23T00:00:04.000Z"),
    appAudioRmsLevel: 0.16,
    appAudioPeakLevel: 0.58,
    appAudioSampleCount: 88_200,
    appAudioClippedSampleCount: 0,
    appAudioLevelUpdatedAt: Date.parse("2026-06-23T00:00:04.000Z"),
    mixedAudioRmsLevel: 0.24,
    mixedAudioPeakLevel: 0.78,
    mixedAudioSampleCount: 88_200,
    mixedAudioClippedSampleCount: 0,
    mixedAudioLevelUpdatedAt: Date.parse("2026-06-23T00:00:04.000Z"),
    micCaptureStatus: platform === "android" ? "capturing" : "unavailable",
    micCaptureBackend: platform === "android" ? "android-audiorecord-microphone" : "none",
    micCaptureSampleRate: platform === "android" ? 44_100 : 0,
    micCaptureLifecycleEventCount: platform === "android" ? 2 : 0,
    micCaptureRouteChangeCount: platform === "android" ? 1 : 0,
    micCaptureInterruptionCount: platform === "android" ? 1 : 0,
    micCaptureRecoveryCount: platform === "android" ? 1 : 0,
    micCaptureRecoveryFailureCount: 0,
    micCaptureUnrecoveredEventCount: 0,
    micCaptureFallbackFrames: platform === "android" ? 882 : 0,
    micCaptureLastRecoveryReason: platform === "android" ? "capture-unsilenced" : "",
    micCaptureLastRecoveryAt: platform === "android" ? Date.parse("2026-06-23T00:00:03.500Z") : 0,
    micCaptureSuspended: false,
    playbackCaptureStatus: platform === "android" ? "capturing" : "unavailable",
    playbackCaptureBackend: platform === "android" ? "android-audio-playback-capture" : "none",
    playbackCaptureSampleRate: platform === "android" ? 44_100 : 0,
    playbackCapturedFrames: platform === "android" ? 132_300 : 0,
    playbackDroppedFrames: 0,
    playbackUnderrunFrames: 0,
    playbackBufferedFrames: 0,
    playbackCaptureLifecycleEventCount: platform === "android" ? 2 : 0,
    playbackCaptureRouteChangeCount: platform === "android" ? 1 : 0,
    playbackCaptureInterruptionCount: platform === "android" ? 1 : 0,
    playbackCaptureRecoveryCount: platform === "android" ? 1 : 0,
    playbackCaptureRecoveryFailureCount: 0,
    playbackCaptureUnrecoveredEventCount: 0,
    playbackCaptureLastRecoveryReason: platform === "android" ? "route-changed" : "",
    playbackCaptureLastRecoveryAt: platform === "android" ? Date.parse("2026-06-23T00:00:03.600Z") : 0,
    playbackCaptureSuspended: false,
    broadcastMicVolume: 1,
    broadcastMicMuted: false,
    broadcastAppAudioVolume: 0.85,
    broadcastAppAudioMuted: false,
    monitorEnabled: true,
    monitorRunning: true,
    monitorVolume: 0.45,
    monitorHeadphonesOnly: true,
    monitorRoute: "wired-headphones",
    monitorOutputName: "Wired headphones",
    monitorHeadphonesConnected: true,
    monitorWrittenFrames: 24_576,
    monitorDroppedFrames: 0,
    monitorWrittenBuffers: 48,
    monitorDroppedBuffers: 0,
    monitorEstimatedLatencyMs: 0,
    monitorLatencySource: "",
    monitorLastError: "",
    monitorLifecycleEventCount: 2,
    monitorRouteChangeCount: 1,
    monitorInterruptionCount: 1,
    monitorRecoveryCount: 1,
    monitorRecoveryFailureCount: 0,
    monitorLastRecoveryReason: "route-changed",
    monitorLastRecoveryAt: Date.parse("2026-06-23T00:00:03.700Z"),
    monitorSuspended: false
  },
  continuity: {
    status: "healthy" as const,
    videoStalled: false,
    audioStalled: false,
    videoLastAdvancedAt: Date.parse("2026-06-23T00:00:04.000Z"),
    audioLastAdvancedAt: Date.parse("2026-06-23T00:00:04.000Z"),
    videoStallDurationMs: 0,
    audioStallDurationMs: 0,
    videoStallCount: 0,
    audioStallCount: 0,
    maxVideoStallDurationMs: 0,
    maxAudioStallDurationMs: 0,
    stallThresholdMs: 5_000
  },
  avSync: {
    status: "in-sync" as const,
    latestVideoTimestampMs: 3_966,
    latestAudioTimestampMs: 3_958,
    skewMs: 8,
    maxAbsSkewMs: 34,
    sampleCount: 309,
    outOfSyncSampleCount: 0,
    outOfSyncIncidentCount: 0,
    criticalIncidentCount: 0,
    consecutiveOutOfSyncSamples: 0,
    maxConsecutiveOutOfSyncSamples: 0,
    warningThresholdMs: 150,
    criticalThresholdMs: 500,
    critical: false
  },
  message: "Live"
});

const createStreamDiagnostics = (
  ...args: Parameters<typeof createDomainStreamDiagnostics>
): ReturnType<typeof createDomainStreamDiagnostics> => {
  const diagnostics = createDomainStreamDiagnostics(...args);
  const options = args[9] ?? {};
  const audio = diagnostics.nativeRuntime?.audioProcessing;
  const updatedAt = audio?.micLevelUpdatedAt ?? 0;
  if (
    Object.prototype.hasOwnProperty.call(options, "audioLevelSamples") ||
    (audio?.micSampleCount ?? 0) <= 0 ||
    !Number.isFinite(updatedAt) ||
    updatedAt <= 0
  ) {
    return diagnostics;
  }

  const audioSilenceGuard = createBroadcastAudioSilenceGuardDiagnostics({
    samples: [
      { at: new Date(updatedAt - 2_000).toISOString(), level: 0.12, peakLevel: 0.12, source: "native-pcm" },
      { at: new Date(updatedAt - 1_000).toISOString(), level: 0.16, peakLevel: 0.16, source: "native-pcm" },
      { at: new Date(updatedAt).toISOString(), level: 0.2, peakLevel: 0.2, source: "native-pcm" }
    ],
    healthSamples: args[5] ?? [],
    broadcastMixer: diagnostics.audio.broadcastMixer,
    streamStatus: "live",
    elapsedSeconds: 30,
    nativeRuntime: diagnostics.nativeRuntime,
    now: updatedAt + 500
  });

  return {
    ...diagnostics,
    telemetry: {
      ...diagnostics.telemetry,
      streamStatus: "live"
    },
    audio: {
      ...diagnostics.audio,
      audioSilenceGuard
    }
  };
};
const nativeVrmMonitorRuntime = (platform: "ios" | "android" = "ios") => {
  const runtime = nativeMonitorRuntime(platform);
  return {
    ...runtime,
    composition: {
      ...runtime.composition,
      appliedCount: 4,
      appliedKinds: ["caption", "chat", "text", "vrm"],
      vrmSourceCount: 1,
      vrmPosePayloadCount: 1,
      vrmActivePoseCount: 1,
      vrmMissingPoseCount: 0,
      vrmModelUriCount: 1,
      vrmModelVersions: ["1.0"],
      vrmHumanoidBoneCount: 55,
      vrmExpressionCount: 8,
      vrmMeshPrimitiveCount: 4,
      vrmSkinnedMeshPrimitiveCount: 4,
      vrmSkinJointCount: 55,
      vrmPositionAccessorCount: 4,
      vrmVertexCount: 12_480,
      vrmIndexCount: 36_240,
      vrmBoundsAccessorCount: 4,
      vrmSkinningAttributePrimitiveCount: 4,
      vrmTrianglePrimitiveCount: 4,
      vrmUnsupportedPrimitiveModeCount: 0,
      vrmNormalAccessorCount: 4,
      vrmTexcoordAccessorCount: 4,
      vrmMorphTargetCount: 8,
      vrmMaterialCount: 3,
      vrmTextureCount: 3,
      vrmImageCount: 3,
      vrmUnsupportedImageMimeCount: 0,
      vrmTransparentMaterialCount: 1,
      vrmPoseBoneCount: 7,
      vrmPoseBoneAppliedCount: 7,
      vrmPoseBoneUnsupportedCount: 0,
      vrmPoseExpressionCount: 3,
      vrmPoseExpressionAppliedCount: 3,
      vrmPoseExpressionUnsupportedCount: 0,
      vrmRuntimeStatuses: ["active"],
      vrmRendererStatus: "ready" as const,
      vrmRendererBackend: platform === "ios" ? "filament-metal" : "filament-opengl-es",
      vrmModelLoadedCount: 1,
      vrmRenderedSourceCount: 1,
      vrmRenderMissingCount: 0,
      vrmRenderFailureCount: 0,
      vrmRenderAttemptCount: 12,
      vrmRenderSuccessCount: 12,
      vrmRenderFailureAttemptCount: 0,
      vrmRenderCoalescedRequestCount: 4,
      vrmLastRenderDurationMs: 18,
      vrmMaxRenderDurationMs: 43,
      vrmLastRenderFailureCode: "none" as const,
      message: "Native VRM renderer applied"
    }
  };
};
const nativeMonitorRuntimeWithLatency = (
  platform: "ios" | "android" = "ios",
  latencyMs = 96,
  source = `${platform}-native-monitor-estimate`
) => {
  const runtime = nativeMonitorRuntime(platform);
  return {
    ...runtime,
    audioProcessing: {
      ...runtime.audioProcessing,
      monitorEstimatedLatencyMs: latencyMs,
      monitorLatencySource: source
    }
  };
};
const nativeMonitorRuntimeWithNetwork = (
  platform: "ios" | "android",
  network: NativeRuntimeNetwork
) => ({
  ...nativeMonitorRuntime(platform),
  device: {
    thermalState: "nominal" as const,
    thermalStatusCode: 0,
    batteryLevelPercent: 72,
    charging: false,
    lowPowerMode: false,
    powerSource: "battery" as const,
    memoryPressureState: "normal" as const,
    availableMemoryBytes: 1_500_000_000,
    memoryThresholdBytes: 256_000_000,
    network,
    sampledAt: network.sampledAt
  }
});
const nativeBluetoothMonitorRuntimeWithLatency = (
  platform: "ios" | "android" = "android",
  latencyMs = 142,
  source = `${platform}-bluetooth-monitor-estimate`
) => {
  const runtime = nativeMonitorRuntimeWithLatency(platform, latencyMs, source);
  return {
    ...runtime,
    audioProcessing: {
      ...runtime.audioProcessing,
      monitorRoute: "bluetooth-a2dp",
      monitorOutputName: "Bluetooth headphones",
      monitorHeadphonesConnected: true
    }
  };
};
const nativeReadyAvatarUri = "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.png";
const nativeReadyScene = () =>
  updateSource(setVisibility(createDefaultScene(), "source-background", false), "source-avatar", (source) =>
    source.kind === "pngtuber"
      ? {
          ...source,
          imageUri: nativeReadyAvatarUri
        }
      : source
  );
const nativeReadyVrmScene = () =>
  updateSource(setVisibility(createDefaultScene(), "source-background", false), "source-avatar", (source) => {
    const vrm = createSource("vrm");
    if (source.kind !== "pngtuber" || vrm.kind !== "vrm") {
      return source;
    }
    return {
      ...vrm,
      id: source.id,
      name: "Production VRoid",
      visible: true,
      transform: source.transform,
      modelUri: "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.vrm",
      motion: { ...source.motion, headYaw: 0.18, mouthDeform: 0.22, confidence: 0.9 }
    };
  });

const physicalDeviceMeta = (platform: "ios" | "android") =>
  platform === "ios"
    ? {
        deviceName: "iPhone 15 Pro",
        osVersion: "iOS 18.5"
      }
    : {
        deviceName: "Pixel 8 Pro",
        osVersion: "Android 15"
      };

const createCommercialMicActivityRun = ({
  samples = [
    { at: "2026-06-23T00:00:27.000Z", level: 0.12, peakLevel: 0.12, source: "native-pcm" as const },
    { at: "2026-06-23T00:00:28.000Z", level: 0.16, peakLevel: 0.16, source: "native-pcm" as const },
    { at: "2026-06-23T00:00:29.000Z", level: 0.2, peakLevel: 0.2, source: "native-pcm" as const }
  ],
  micMuted = false,
  runtimeStale = false,
  micSampleCount = 44_100,
  micLevelUpdatedAt = Date.parse("2026-06-23T00:00:29.000Z"),
  streamStatus = "live",
  sessionSummaries = [],
  sessionSummaryPending = false,
  sessionMicExpected
}: {
  samples?: Array<{
    at: string;
    level: number;
    peakLevel?: number;
    source: "native-pcm" | "manual";
  }>;
  micMuted?: boolean;
  runtimeStale?: boolean;
  micSampleCount?: number;
  micLevelUpdatedAt?: number;
  streamStatus?: "live" | "idle" | "stopping" | "failed";
  sessionSummaries?: StreamSessionSummary[];
  sessionSummaryPending?: boolean;
  sessionMicExpected?: boolean;
}) => {
  const baseProfile = commercialProfileWithKey("validation-key");
  const profile: StudioProfile = micMuted
    ? {
        ...baseProfile,
        broadcastMixer: {
          ...baseProfile.broadcastMixer,
          mic: { muted: true, volume: 0 }
        }
      }
    : baseProfile;
  const runtime = nativeMonitorRuntime("ios");
  runtime.updatedAt = Date.parse("2026-06-23T00:00:30.000Z");
  runtime.elapsedSeconds = 30;
  runtime.stale = runtimeStale;
  runtime.audioProcessing.micSampleCount = micSampleCount;
  runtime.audioProcessing.micLevelUpdatedAt = micLevelUpdatedAt;
  const diagnostics = createStreamDiagnostics(
    nativeReadyScene(),
    profile,
    createReadinessReport(nativeReadyScene(), profile),
    {
      state: { status: streamStatus },
      health: health({ elapsedSeconds: 30, bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: runtime
    },
    [],
    [],
    sessionSummaries,
    [],
    null,
    {
      audioRoute: headphoneAudioRoute,
      audioLevelSamples: samples,
      sessionSummaryPending,
      sessionMicExpected,
      now: new Date("2026-06-23T00:00:30.000Z")
    }
  );

  return createStreamValidationRun({
    diagnostics,
    devicePlatform: "ios",
    ...physicalDeviceMeta("ios"),
    audioMonitorTuning: tunedMonitor,
    result: "pass",
    now: new Date("2026-06-23T00:00:30.000Z")
  });
};

describe("retained commercial microphone activity proof", () => {
  it("passes and serializes current native PCM activity", () => {
    const run = createCommercialMicActivityRun({});
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.audio).toMatchObject({
      status: "pass",
      micExpected: true,
      micActivityStatus: "pass",
      micActivitySource: "native-pcm",
      micActivityObservationCount: 3,
      micActivityPeakLevel: 0.2,
      micActivityActivePercent: 100,
      micActivitySessionId: "active:ios:2026-06-23T00:00:00.000Z",
      micActivityObservedAt: "2026-06-23T00:00:29.000Z",
      micActivitySessionStartedAt: "2026-06-23T00:00:00.000Z",
      micActivitySessionEndedAt: "2026-06-23T00:00:30.000Z",
      micActivityFreshAtEnd: true
    });
    expect(summary.runManifest[0]).toMatchObject({
      audioMicExpected: true,
      audioMicActivityStatus: "pass",
      audioMicActivitySource: "native-pcm",
      audioMicActivityObservationCount: 3,
      audioMicActivityPeakLevel: 0.2,
      audioMicActivityActivePercent: 100,
      audioMicActivitySessionId: "active:ios:2026-06-23T00:00:00.000Z",
      audioMicActivityObservedAt: "2026-06-23T00:00:29.000Z",
      audioMicActivitySessionStartedAt: "2026-06-23T00:00:00.000Z",
      audioMicActivitySessionEndedAt: "2026-06-23T00:00:30.000Z",
      audioMicActivityFreshAtEnd: true
    });
    expect(formatStreamValidationRunAudioLabel(run)).toContain(
      "mic expected / activity pass native-pcm / observations 3 / activity peak 20% / active 100%"
    );
  });

  it.each([
    {
      label: "silent activity",
      input: {
        samples: [
          { at: "2026-06-23T00:00:27.000Z", level: 0, peakLevel: 0, source: "native-pcm" as const },
          { at: "2026-06-23T00:00:28.000Z", level: 0.01, peakLevel: 0.01, source: "native-pcm" as const },
          { at: "2026-06-23T00:00:29.000Z", level: 0.02, peakLevel: 0.02, source: "native-pcm" as const }
        ]
      },
      expected: { micActivityObservationCount: 3, micActivityPeakLevel: 0.02, micActivityActivePercent: 0 }
    },
    {
      label: "low peak activity",
      input: {
        samples: [
          { at: "2026-06-23T00:00:27.000Z", level: 0.06, peakLevel: 0.079, source: "native-pcm" as const },
          { at: "2026-06-23T00:00:28.000Z", level: 0.06, peakLevel: 0.079, source: "native-pcm" as const },
          { at: "2026-06-23T00:00:29.000Z", level: 0.06, peakLevel: 0.079, source: "native-pcm" as const }
        ]
      },
      expected: { micActivityObservationCount: 3, micActivityPeakLevel: 0.079, micActivityActivePercent: 100 }
    },
    {
      label: "low active percent",
      input: {
        samples: Array.from({ length: 10 }, (_, index) => ({
          at: new Date(Date.parse("2026-06-23T00:00:26.000Z") + index * 300).toISOString(),
          level: index === 0 ? 0.1 : 0.01,
          peakLevel: index === 0 ? 0.1 : 0.01,
          source: "native-pcm" as const
        })),
        micLevelUpdatedAt: Date.parse("2026-06-23T00:00:28.700Z")
      },
      expected: { micActivityObservationCount: 10, micActivityPeakLevel: 0.1, micActivityActivePercent: 10 }
    },
    {
      label: "missing activity",
      input: { samples: [], micSampleCount: 0, micLevelUpdatedAt: 0 },
      expected: { micActivityObservationCount: 0, micActivityPeakLevel: 0, micActivityActivePercent: 0 }
    },
    {
      label: "too few observations",
      input: {
        samples: [
          { at: "2026-06-23T00:00:28.000Z", level: 0.16, peakLevel: 0.16, source: "native-pcm" as const },
          { at: "2026-06-23T00:00:29.000Z", level: 0.2, peakLevel: 0.2, source: "native-pcm" as const }
        ]
      },
      expected: { micActivityObservationCount: 2, micActivityPeakLevel: 0.2, micActivityActivePercent: 100 }
    },
    {
      label: "stale native telemetry",
      input: { runtimeStale: true },
      expected: { micActivityObservationCount: 3, micActivityPeakLevel: 0.2, micActivityActivePercent: 100 }
    }
  ])("fails for $label", ({ input, expected }) => {
    const run = createCommercialMicActivityRun(input);

    expect(run.audio).toMatchObject({
      status: "warn",
      micExpected: true,
      micActivityStatus: "warn",
      micActivitySource: expected.micActivityObservationCount === 0 ? "none" : "native-pcm",
      ...expected
    });
    expect(run.audio?.recommendation).toBeTruthy();
  });

  it("marks an intentionally muted mic not-required and passes without activity", () => {
    const run = createCommercialMicActivityRun({
      micMuted: true,
      samples: [],
      micSampleCount: 0,
      micLevelUpdatedAt: 0
    });

    expect(run.audio).toMatchObject({
      status: "pass",
      micExpected: false,
      micActivityStatus: "not-required",
      micActivitySource: "none",
      micActivityObservationCount: 0,
      micActivityPeakLevel: 0,
      micActivityActivePercent: 0,
      micActivitySessionId: "active:ios:2026-06-23T00:00:00.000Z",
      micActivityObservedAt: null,
      micActivitySessionStartedAt: "2026-06-23T00:00:00.000Z",
      micActivitySessionEndedAt: "2026-06-23T00:00:30.000Z",
      micActivityFreshAtEnd: true
    });
    expect(run.audio?.summary).toContain("intentionally muted");
  });

  it("does not turn a late Privacy Shield mute into not-required activity proof", () => {
    const run = createCommercialMicActivityRun({
      micMuted: true,
      sessionMicExpected: true,
      samples: [],
      micSampleCount: 0,
      micLevelUpdatedAt: 0
    });

    expect(run.audio).toMatchObject({
      status: "warn",
      micExpected: true,
      micActivityStatus: "warn",
      micActivitySource: "none",
      micActivityObservationCount: 0,
      micActivityObservedAt: null,
      micActivityFreshAtEnd: false
    });
  });

  it("uses fresh retained final-session proof after the stream stops", () => {
    const sessionSummary = createStreamSessionSummary({
      events: [],
      healthSamples: [healthSample(1), healthSample(29)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:30.000Z"),
      nativeRuntime: nativeMonitorRuntime("ios"),
      micExpected: true,
      audioLevelSamples: [
        { at: "2026-06-23T00:00:27.000Z", level: 0.12, peakLevel: 0.12, source: "native-pcm" },
        { at: "2026-06-23T00:00:28.000Z", level: 0.16, peakLevel: 0.16, source: "native-pcm" },
        { at: "2026-06-23T00:00:29.000Z", level: 0.2, peakLevel: 0.2, source: "native-pcm" }
      ]
    });
    if (!sessionSummary) {
      throw new Error("Expected session summary.");
    }

    const run = createCommercialMicActivityRun({
      streamStatus: "idle",
      samples: [],
      sessionSummaries: [sessionSummary]
    });

    expect(run.audio).toMatchObject({
      status: "pass",
      micExpected: true,
      micActivityStatus: "pass",
      micActivitySource: "native-pcm",
      micActivityObservationCount: 3,
      micActivityPeakLevel: 0.2,
      micActivityActivePercent: 100,
      micActivitySessionId: sessionSummary.id,
      micActivityObservedAt: "2026-06-23T00:00:29.000Z",
      micActivitySessionStartedAt: sessionSummary.startedAt,
      micActivitySessionEndedAt: sessionSummary.endedAt,
      micActivityFreshAtEnd: true
    });
    expect(run.audio?.summary).toContain("Fresh retained final-session mic proof at session end");
    expect(run.audio?.recommendation).toContain("fresh retained final-session mic proof");
  });

  it("does not replay a previous session proof while the current session is stopping", () => {
    const previousSummary = createStreamSessionSummary({
      events: [],
      healthSamples: [healthSample(1), healthSample(29)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:30.000Z"),
      nativeRuntime: nativeMonitorRuntime("ios"),
      micExpected: true,
      audioLevelSamples: [
        { at: "2026-06-23T00:00:27.000Z", level: 0.12, source: "native-pcm" },
        { at: "2026-06-23T00:00:28.000Z", level: 0.16, source: "native-pcm" },
        { at: "2026-06-23T00:00:29.000Z", level: 0.2, source: "native-pcm" }
      ]
    });
    if (!previousSummary) {
      throw new Error("Expected previous session summary.");
    }

    const run = createCommercialMicActivityRun({
      streamStatus: "stopping",
      samples: [],
      micSampleCount: 0,
      micLevelUpdatedAt: 0,
      sessionSummaries: [previousSummary]
    });

    expect(run.audio).toMatchObject({
      status: "warn",
      micExpected: true,
      micActivityStatus: "info",
      micActivitySource: "none",
      micActivitySessionId: "active:ios:2026-06-23T00:00:00.000Z",
      micActivityObservedAt: null,
      micActivityFreshAtEnd: false
    });
    expect(run.audio?.micActivitySessionId).not.toBe(previousSummary.id);
  });

  it("does not replay a previous session proof during the first idle summary-writeback render", () => {
    const previousSummary = createStreamSessionSummary({
      events: [],
      healthSamples: [healthSample(1), healthSample(29)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:30.000Z"),
      nativeRuntime: nativeMonitorRuntime("ios"),
      micExpected: true,
      audioLevelSamples: [
        { at: "2026-06-23T00:00:27.000Z", level: 0.12, source: "native-pcm" },
        { at: "2026-06-23T00:00:28.000Z", level: 0.16, source: "native-pcm" },
        { at: "2026-06-23T00:00:29.000Z", level: 0.2, source: "native-pcm" }
      ]
    });
    if (!previousSummary) {
      throw new Error("Expected previous session summary.");
    }

    const run = createCommercialMicActivityRun({
      streamStatus: "idle",
      sessionSummaryPending: true,
      samples: [],
      micSampleCount: 0,
      micLevelUpdatedAt: 0,
      sessionSummaries: [previousSummary]
    });

    expect(run.audio).toMatchObject({
      status: "warn",
      micExpected: true,
      micActivityStatus: "info",
      micActivitySource: "none",
      micActivitySessionId: "active:ios:2026-06-23T00:00:00.000Z",
      micActivityObservedAt: null,
      micActivityFreshAtEnd: false
    });
    expect(run.audio?.micActivitySessionId).not.toBe(previousSummary.id);
  });

  it("fails closed after stop when a legacy session has no retained mic proof", () => {
    const sessionSummary = createStreamSessionSummary({
      events: [],
      healthSamples: [healthSample(1), healthSample(29)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:30.000Z"),
      nativeRuntime: nativeMonitorRuntime("ios"),
      micExpected: true,
      audioLevelSamples: [
        { at: "2026-06-23T00:00:27.000Z", level: 0.12, peakLevel: 0.12, source: "native-pcm" },
        { at: "2026-06-23T00:00:28.000Z", level: 0.16, peakLevel: 0.16, source: "native-pcm" },
        { at: "2026-06-23T00:00:29.000Z", level: 0.2, peakLevel: 0.2, source: "native-pcm" }
      ]
    });
    if (!sessionSummary) {
      throw new Error("Expected session summary.");
    }
    const legacySession = JSON.parse(JSON.stringify(sessionSummary));
    delete legacySession.micActivityProof;
    const [normalizedLegacySession] = normalizeStreamSessionSummaries([legacySession]);

    expect(normalizedLegacySession?.micActivityProof).toBeNull();
    const run = createCommercialMicActivityRun({
      streamStatus: "idle",
      samples: [],
      sessionSummaries: normalizedLegacySession ? [normalizedLegacySession] : []
    });

    expect(run.audio).toMatchObject({
      status: "warn",
      micExpected: true,
      micActivityStatus: "warn",
      micActivitySource: "none",
      micActivityObservationCount: 0,
      micActivityPeakLevel: 0,
      micActivityActivePercent: 0
    });
    expect(run.audio?.summary).toContain("No retained final-session mic activity proof");
    expect(run.audio?.recommendation).toContain("Fresh retained final-session mic proof is required");
  });

  it("normalizes legacy audio summaries fail-closed", () => {
    const legacyRun = JSON.parse(JSON.stringify(createCommercialMicActivityRun({})));
    legacyRun.result = "pass";
    delete legacyRun.audio.micExpected;
    delete legacyRun.audio.micActivityStatus;
    delete legacyRun.audio.micActivitySource;
    delete legacyRun.audio.micActivityObservationCount;
    delete legacyRun.audio.micActivityPeakLevel;
    delete legacyRun.audio.micActivityActivePercent;

    const [normalized] = normalizeStreamValidationRuns([legacyRun]);

    expect(normalized).toMatchObject({
      result: "warn",
      audio: {
        status: "warn",
        micExpected: true,
        micActivityStatus: "warn",
        micActivitySource: "none",
        micActivityObservationCount: 0,
        micActivityPeakLevel: 0,
        micActivityActivePercent: 0
      }
    });
    expect(normalized.audio?.summary).toContain("not verified");
    expect(normalized.audio?.recommendation).toContain("silence guard passes");
  });

  it.each([
    ["fractional observations", { micActivityObservationCount: 3.5 }],
    ["peak above one", { micActivityPeakLevel: 1.01 }],
    ["active percent above one hundred", { micActivityActivePercent: 101 }]
  ])("normalizes %s fail-closed", (_label, patch) => {
    const malformedRun = JSON.parse(JSON.stringify(createCommercialMicActivityRun({})));
    malformedRun.result = "pass";
    Object.assign(malformedRun.audio, patch);

    const [normalized] = normalizeStreamValidationRuns([malformedRun]);

    expect(normalized.result).toBe("warn");
    expect(normalized.audio?.status).toBe("warn");
  });

  it.each([
    {
      label: "coordinated stale session",
      startedAt: "2026-06-22T22:59:30.000Z",
      observedAt: "2026-06-22T22:59:59.000Z",
      endedAt: "2026-06-22T23:00:00.000Z"
    },
    {
      label: "coordinated future session",
      startedAt: "2026-06-23T00:01:30.000Z",
      observedAt: "2026-06-23T00:01:59.000Z",
      endedAt: "2026-06-23T00:02:00.000Z"
    }
  ])("normalizes $label provenance against run creation time fail-closed", ({ startedAt, observedAt, endedAt }) => {
    const malformedRun = JSON.parse(JSON.stringify(createCommercialMicActivityRun({})));
    malformedRun.result = "pass";
    malformedRun.nativeRuntimeSessionStartedAt = startedAt;
    malformedRun.nativeRuntimeSessionEndedAt = endedAt;
    malformedRun.audio.micActivitySessionStartedAt = startedAt;
    malformedRun.audio.micActivityObservedAt = observedAt;
    malformedRun.audio.micActivitySessionEndedAt = endedAt;

    const [normalized] = normalizeStreamValidationRuns([malformedRun]);

    expect(normalized.result).toBe("warn");
    expect(normalized.audio?.status).toBe("warn");
  });

  it.each([
    ["mismatched session", { micActivitySessionId: "previous-session" }],
    ["mismatched session start", { micActivitySessionStartedAt: "2026-06-22T23:59:59.000Z" }],
    ["future observation", { micActivityObservedAt: "2026-06-23T00:00:31.000Z" }],
    ["stale observation", { micActivityObservedAt: "2026-06-23T00:00:20.000Z" }],
    ["unverified end freshness", { micActivityFreshAtEnd: false }]
  ])("normalizes %s provenance fail-closed", (_label, patch) => {
    const malformedRun = JSON.parse(JSON.stringify(createCommercialMicActivityRun({})));
    malformedRun.result = "pass";
    Object.assign(malformedRun.audio, patch);

    const [normalized] = normalizeStreamValidationRuns([malformedRun]);

    expect(normalized.result).toBe("warn");
    expect(normalized.audio?.status).toBe("warn");
  });

  it("does not infer not-required proof from legacy muted evidence", () => {
    const legacyMutedRun = JSON.parse(JSON.stringify(createCommercialMicActivityRun({ micMuted: true })));
    legacyMutedRun.result = "pass";
    delete legacyMutedRun.audio.micActivityStatus;
    delete legacyMutedRun.audio.micActivitySource;
    delete legacyMutedRun.audio.micActivityObservationCount;
    delete legacyMutedRun.audio.micActivityPeakLevel;
    delete legacyMutedRun.audio.micActivityActivePercent;

    const [normalized] = normalizeStreamValidationRuns([legacyMutedRun]);

    expect(normalized.result).toBe("warn");
    expect(normalized.audio).toMatchObject({
      status: "warn",
      micExpected: false,
      micActivityStatus: "warn"
    });
  });

  it("rejects a negative retained monitor latency instead of clamping it to zero", () => {
    const malformedRun = JSON.parse(JSON.stringify(createCommercialMicActivityRun({})));
    malformedRun.audio.monitorLatencyMs = -1;

    const [normalized] = normalizeStreamValidationRuns([malformedRun]);
    const summary = summarizeStreamValidationEvidence([normalized], { now: validationNow });

    expect(normalized.audio?.monitorLatencyMs).toBeNull();
    expect(summary.audioIosPass).toBe(false);
  });
});

describe("native runtime continuity commercial evidence", () => {
  const healthyContinuity = {
    continuityStatus: "healthy" as const,
    videoStallCount: 0,
    audioStallCount: 0,
    maxVideoStallDurationMs: 0,
    maxAudioStallDurationMs: 0
  };

  it.each([
    ["a current stalled status", { ...healthyContinuity, continuityStatus: "video-stalled" as const }],
    ["a recovered video stall", { ...healthyContinuity, videoStallCount: 1 }],
    ["a retained max stall duration with zero incidents", { ...healthyContinuity, maxVideoStallDurationMs: 5_000 }],
    ["missing legacy continuity fields", {}]
  ])("fails closed for %s", (_label, continuity) => {
    expect(isNativeRuntimeContinuityEvidencePass(continuity)).toBe(false);
  });

  it("passes only healthy zero-incident continuity evidence", () => {
    expect(isNativeRuntimeContinuityEvidencePass(healthyContinuity)).toBe(true);
  });

  it.each([
    { label: "missing continuity status", field: "continuityStatus", remove: true },
    { label: "missing video stall count", field: "videoStallCount", remove: true },
    { label: "missing audio stall count", field: "audioStallCount", remove: true },
    { label: "missing maximum video stall duration", field: "maxVideoStallDurationMs", remove: true },
    { label: "missing maximum audio stall duration", field: "maxAudioStallDurationMs", remove: true },
    { label: "fractional audio stall count", field: "audioStallCount", value: 0.5 }
  ])("rejects $label from a persisted passing session summary", ({ field, value, remove }) => {
    const sessionSummary = createStreamSessionSummary({
      events: [],
      healthSamples: [healthSample(1), healthSample(4)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:05.000Z"),
      nativeRuntime: nativeMonitorRuntime("ios")
    });
    if (!sessionSummary?.nativeRuntime) {
      throw new Error("Expected passing native runtime session evidence.");
    }
    const incompleteNativeRuntime: Record<string, unknown> = { ...sessionSummary.nativeRuntime };
    if (remove) {
      delete incompleteNativeRuntime[field];
    } else {
      incompleteNativeRuntime[field] = value;
    }

    const [persistedSession] = normalizeStreamSessionSummaries([
      { ...sessionSummary, nativeRuntime: incompleteNativeRuntime }
    ]);

    expect(persistedSession?.nativeRuntime).toMatchObject({
      status: "warn",
      continuityStatus: "unknown"
    });
    expect(isNativeRuntimeContinuityEvidencePass(persistedSession?.nativeRuntime)).toBe(false);
  });
});

describe("stream validation evidence", () => {
  it("creates a redacted validation run from diagnostics", () => {
    const scene = nativeReadyScene();
    const streamKey = "super-secret-key";
    const profile = profileWithKey(streamKey);
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      deviceName: `iPhone ${streamKey}`,
      osVersion: "iOS 18.5",
      appBuild: "rc-1",
      networkProfile: `studio wifi ${streamKey}`,
      result: "warn",
      now: new Date("2026-06-23T00:00:00.000Z"),
      secrets: [streamKey]
    });

    expect(run.id).toContain("validation-20260623000000000-ios");
    expect(run.deviceName).toContain("[redacted]");
    expect(run.networkProfile).toContain("[redacted]");
    expect(JSON.stringify(run)).not.toContain(streamKey);
    expect(run.fingerprint).toMatch(/^svr1-[0-9a-f]{8}-[0-9a-z]+$/);
    expect(run.targetPlatform).toBe("YouTube Live");
    expect(run).toMatchObject({
      requestedVideoWidth: 1280,
      requestedVideoHeight: 720,
      requestedVideoFps: 30
    });
    expect(run.androidPublisherMode).toBe(profile.androidPublisherMode);
    expect(run.checklistStatus).toBe("needs-test");
    expect(run.recommendation).toContain("Enable a mic effect preset");

    const repeatedRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      deviceName: `iPhone ${streamKey}`,
      osVersion: "iOS 18.5",
      appBuild: "rc-1",
      networkProfile: `studio wifi ${streamKey}`,
      result: "warn",
      now: new Date("2026-06-23T00:00:00.000Z"),
      secrets: [streamKey]
    });
    expect(repeatedRun.fingerprint).toBe(run.fingerprint);
    expect(normalizeStreamValidationRuns([{ ...run, fingerprint: "tampered" }])[0]?.fingerprint).toBe(run.fingerprint);
  });

  it("retains native Live2D pose and renderer pixel evidence in the run manifest", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("android");
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30, message: "Live" }),
      nativeRuntime: {
        ...runtime,
        composition: {
          ...runtime.composition,
          live2dSourceCount: 1,
          live2dPosePayloadCount: 1,
          live2dActivePoseCount: 1,
          live2dMissingPoseCount: 0,
          live2dRuntimeStatuses: ["active"],
          live2dRendererStatus: "ready",
          live2dRendererBackend: "cubism-native-opengles",
          live2dSdkAvailable: true,
          live2dSdkCoreVersion: 0x05030000,
          live2dSdkFingerprintVerified: true,
          live2dSdkMode: "release",
          live2dSdkReleaseTrustVerified: true,
          live2dModelLoadedCount: 1,
          live2dRenderedSourceCount: 1,
          live2dRenderMissingCount: 0,
          live2dRenderFailureCount: 0,
          live2dRenderAttemptCount: 120,
          live2dRenderSuccessCount: 120,
          live2dRenderedPixelCount: 921_600,
          live2dPoseAppliedSourceCount: 1
        }
      }
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeLive2dSourceCount: 1,
      nativeRuntimeLive2dPosePayloadCount: 1,
      nativeRuntimeLive2dActivePoseCount: 1,
      nativeRuntimeLive2dMissingPoseCount: 0,
      nativeRuntimeLive2dRuntimeStatuses: ["active"],
      nativeRuntimeLive2dRendererStatus: "ready",
      nativeRuntimeLive2dRendererBackend: "cubism-native-opengles",
      nativeRuntimeLive2dSdkAvailable: true,
      nativeRuntimeLive2dSdkCoreVersion: 0x05030000,
      nativeRuntimeLive2dSdkFingerprintVerified: true,
      nativeRuntimeLive2dSdkMode: "release",
      nativeRuntimeLive2dSdkReleaseTrustVerified: true,
      nativeRuntimeLive2dModelLoadedCount: 1,
      nativeRuntimeLive2dRenderedSourceCount: 1,
      nativeRuntimeLive2dRenderMissingCount: 0,
      nativeRuntimeLive2dRenderFailureCount: 0,
      nativeRuntimeLive2dRenderAttemptCount: 120,
      nativeRuntimeLive2dRenderSuccessCount: 120,
      nativeRuntimeLive2dRenderedPixelCount: 921_600,
      nativeRuntimeLive2dPoseAppliedSourceCount: 1
    });
  });

  it("retains current native runtime network evidence in the run manifest", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const network: NativeRuntimeNetwork = {
      status: "available",
      transport: "wifi",
      constrained: false,
      metered: false,
      expensive: false,
      downstreamKbps: 86_000,
      upstreamKbps: 24_000,
      changeCount: 3,
      changedAt: Date.parse("2026-06-23T00:00:02.000Z"),
      sampledAt: Date.parse("2026-06-23T00:00:04.000Z")
    };
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: nativeMonitorRuntimeWithNetwork("android", network)
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:06.000Z")
    });
    if (!run.nativeRuntime) {
      throw new Error("Expected current native runtime encoder evidence.");
    }
    const [changedRun] = normalizeStreamValidationRuns([
      {
        ...run,
        nativeRuntime: {
          ...run.nativeRuntime,
          encoderProbeVideoMeasuredFps: 29.5,
          encoderProbeVideoMeasuredFrameIntervalSampleCount: 120
        }
      }
    ]);
    if (!changedRun) {
      throw new Error("Expected normalized native runtime encoder evidence.");
    }
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });
    const changedSummary = summarizeStreamValidationEvidence([changedRun], { now: validationNow });

    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeNetworkReported: true,
      nativeRuntimeNetworkStatus: "available",
      nativeRuntimeNetworkTransport: "wifi",
      nativeRuntimeNetworkConstrained: false,
      nativeRuntimeNetworkMetered: false,
      nativeRuntimeNetworkExpensive: false,
      nativeRuntimeNetworkDownstreamKbps: 86_000,
      nativeRuntimeNetworkUpstreamKbps: 24_000,
      nativeRuntimeNetworkChangeCount: 3,
      nativeRuntimeNetworkChangedAt: Date.parse("2026-06-23T00:00:02.000Z"),
      nativeRuntimeNetworkSampledAt: Date.parse("2026-06-23T00:00:04.000Z"),
      nativeRuntimeEncoderProbeVideoMeasuredFps: 29.97,
      nativeRuntimeEncoderProbeVideoMeasuredFrameIntervalSampleCount: 119
    });
    expect(changedSummary.runManifest[0]).toMatchObject({
      nativeRuntimeEncoderProbeVideoMeasuredFps: 29.5,
      nativeRuntimeEncoderProbeVideoMeasuredFrameIntervalSampleCount: 120
    });
    expect(changedRun.fingerprint).not.toBe(run.fingerprint);
    expect(changedSummary.fingerprint).not.toBe(summary.fingerprint);
  });

  it("retains completed-session native runtime network evidence in the run manifest", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const network: NativeRuntimeNetwork = {
      status: "limited",
      transport: "cellular",
      constrained: true,
      metered: true,
      expensive: true,
      downstreamKbps: 7_500,
      upstreamKbps: 1_800,
      changeCount: 5,
      changedAt: Date.parse("2026-06-23T00:00:01.000Z"),
      sampledAt: Date.parse("2026-06-23T00:00:04.000Z")
    };
    const retainedSession = createStreamSessionSummary({
      events: [],
      healthSamples: [healthSample(0), healthSample(5)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:05.000Z"),
      nativeRuntime: nativeMonitorRuntimeWithNetwork("ios", network)
    });
    if (!retainedSession) {
      throw new Error("Expected retained session with native runtime network evidence.");
    }
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [retainedSession]
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:06.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeNetworkReported: true,
      nativeRuntimeNetworkStatus: "limited",
      nativeRuntimeNetworkTransport: "cellular",
      nativeRuntimeNetworkConstrained: true,
      nativeRuntimeNetworkMetered: true,
      nativeRuntimeNetworkExpensive: true,
      nativeRuntimeNetworkDownstreamKbps: 7_500,
      nativeRuntimeNetworkUpstreamKbps: 1_800,
      nativeRuntimeNetworkChangeCount: 5,
      nativeRuntimeNetworkChangedAt: Date.parse("2026-06-23T00:00:01.000Z"),
      nativeRuntimeNetworkSampledAt: Date.parse("2026-06-23T00:00:04.000Z"),
      nativeRuntimeEncoderProbeVideoMeasuredFps: 29.97,
      nativeRuntimeEncoderProbeVideoMeasuredFrameIntervalSampleCount: 119
    });
  });

  it("uses compatibility defaults for normalized legacy native runtime summaries", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const nativeRuntime = nativeMonitorRuntime("ios");
    const run = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: {
          ...nativeRuntime,
          composition: {
            ...nativeRuntime.composition,
            vrmRenderAttemptCount: 0,
            vrmRenderSuccessCount: 0,
            vrmRenderFailureAttemptCount: 0,
            vrmRenderCoalescedRequestCount: 0,
            vrmLastRenderDurationMs: 0,
            vrmMaxRenderDurationMs: 0,
            vrmLastRenderFailureCode: "none"
          }
        }
      }),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:06.000Z")
    });
    const [canonicalRun] = normalizeStreamValidationRuns([run]);
    if (!canonicalRun?.nativeRuntime) {
      throw new Error("Expected canonical native runtime evidence.");
    }
    const {
      vrmRenderAttemptCount: _legacyVrmRenderAttemptCount,
      vrmRenderSuccessCount: _legacyVrmRenderSuccessCount,
      vrmRenderFailureAttemptCount: _legacyVrmRenderFailureAttemptCount,
      vrmRenderCoalescedRequestCount: _legacyVrmRenderCoalescedRequestCount,
      vrmLastRenderDurationMs: _legacyVrmLastRenderDurationMs,
      vrmMaxRenderDurationMs: _legacyVrmMaxRenderDurationMs,
      vrmLastRenderFailureCode: _legacyVrmLastRenderFailureCode,
      ...legacyFingerprintNativeRuntime
    } = canonicalRun.nativeRuntime;
    const [normalizedLegacyFingerprintRun] = normalizeStreamValidationRuns([
      { ...canonicalRun, nativeRuntime: legacyFingerprintNativeRuntime }
    ]);
    if (!normalizedLegacyFingerprintRun) {
      throw new Error("Expected normalized legacy fingerprint evidence.");
    }
    expect(normalizedLegacyFingerprintRun.fingerprint).toBe(canonicalRun.fingerprint);
    expect(
      summarizeStreamValidationEvidence([normalizedLegacyFingerprintRun], { now: validationNow }).fingerprint
    ).toBe(summarizeStreamValidationEvidence([canonicalRun], { now: validationNow }).fingerprint);

    const {
      encoderProbeVideoMeasuredFps: _encoderProbeVideoMeasuredFps,
      encoderProbeVideoMeasuredFrameIntervalSampleCount: _encoderProbeVideoMeasuredFrameIntervalSampleCount,
      encoderProbeVideoMeasurementReported: _encoderProbeVideoMeasurementReported,
      vrmRenderAttemptCount: _vrmRenderAttemptCount,
      vrmRenderSuccessCount: _vrmRenderSuccessCount,
      vrmRenderFailureAttemptCount: _vrmRenderFailureAttemptCount,
      vrmRenderCoalescedRequestCount: _vrmRenderCoalescedRequestCount,
      vrmLastRenderDurationMs: _vrmLastRenderDurationMs,
      vrmMaxRenderDurationMs: _vrmMaxRenderDurationMs,
      vrmLastRenderFailureCode: _vrmLastRenderFailureCode,
      ...legacyNativeRuntime
    } = canonicalRun.nativeRuntime;
    const normalizedRuns = normalizeStreamValidationRuns([{ ...canonicalRun, nativeRuntime: legacyNativeRuntime }]);
    const summary = summarizeStreamValidationEvidence(normalizedRuns, { now: validationNow });

    expect(normalizedRuns[0]?.nativeRuntime).toMatchObject({
      vrmRenderAttemptCount: 0,
      vrmRenderSuccessCount: 0,
      vrmRenderFailureAttemptCount: 0,
      vrmRenderCoalescedRequestCount: 0,
      vrmLastRenderDurationMs: 0,
      vrmMaxRenderDurationMs: 0,
      vrmLastRenderFailureCode: "none"
    });
    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeNetworkReported: false,
      nativeRuntimeNetworkStatus: null,
      nativeRuntimeNetworkTransport: null,
      nativeRuntimeNetworkConstrained: false,
      nativeRuntimeNetworkMetered: false,
      nativeRuntimeNetworkExpensive: false,
      nativeRuntimeNetworkDownstreamKbps: -1,
      nativeRuntimeNetworkUpstreamKbps: -1,
      nativeRuntimeNetworkChangeCount: 0,
      nativeRuntimeNetworkChangedAt: 0,
      nativeRuntimeNetworkSampledAt: 0,
      nativeRuntimeEncoderProbeVideoMeasurementReported: false,
      nativeRuntimeEncoderProbeVideoMeasuredFps: 0,
      nativeRuntimeEncoderProbeVideoMeasuredFrameIntervalSampleCount: 0,
      nativeRuntimeVrmRenderAttemptCount: 0,
      nativeRuntimeVrmRenderSuccessCount: 0,
      nativeRuntimeVrmRenderFailureAttemptCount: 0,
      nativeRuntimeVrmRenderCoalescedRequestCount: 0,
      nativeRuntimeVrmLastRenderDurationMs: 0,
      nativeRuntimeVrmMaxRenderDurationMs: 0,
      nativeRuntimeVrmLastRenderFailureCode: "none"
    });
  });

  it("normalizes malformed requested and native encoder output proof fail closed", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const run = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: nativeMonitorRuntime("ios")
      }),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    if (!run.nativeRuntime) {
      throw new Error("Expected native runtime evidence.");
    }

    const [normalized] = normalizeStreamValidationRuns([
      {
        ...run,
        requestedVideoWidth: 1280.5,
        requestedVideoHeight: "720",
        requestedVideoFps: -30,
        nativeRuntime: {
          ...run.nativeRuntime,
          status: "pass",
          encoderProbeStatus: "pass",
          encoderProbeVideoConfigured: "true",
          encoderProbeAudioConfigured: false,
          encoderProbeVideoWidth: 1280.5,
          encoderProbeVideoHeight: "720",
          encoderProbeVideoFps: -30,
          encoderProbeVideoMeasuredFps: Number.POSITIVE_INFINITY,
          encoderProbeVideoMeasuredFrameIntervalSampleCount: 12.5
        }
      }
    ]);
    const evidence = summarizeStreamValidationEvidence(normalized ? [normalized] : [], { now: validationNow });

    expect(normalized).toMatchObject({
      result: "warn",
      requestedVideoWidth: 0,
      requestedVideoHeight: 0,
      requestedVideoFps: 0,
      nativeRuntime: {
        status: "warn",
        encoderProbeVideoConfigured: false,
        encoderProbeAudioConfigured: false,
        encoderProbeVideoWidth: 0,
        encoderProbeVideoHeight: 0,
        encoderProbeVideoFps: 0,
        encoderProbeVideoMeasuredFps: 0,
        encoderProbeVideoMeasuredFrameIntervalSampleCount: 0
      }
    });
    expect(evidence.runManifest[0]).toMatchObject({
      requestedVideoWidth: 0,
      requestedVideoHeight: 0,
      requestedVideoFps: 0,
      nativeRuntimeEncoderProbeVideoConfigured: false,
      nativeRuntimeEncoderProbeAudioConfigured: false,
      nativeRuntimeEncoderProbeVideoWidth: 0,
      nativeRuntimeEncoderProbeVideoHeight: 0,
      nativeRuntimeEncoderProbeVideoFps: 0,
      nativeRuntimeEncoderProbeVideoMeasuredFps: 0,
      nativeRuntimeEncoderProbeVideoMeasuredFrameIntervalSampleCount: 0,
      nativeRuntimeEncoderProbeMatchesRequestedOutput: false
    });
  });

  it("downgrades native runtime validation when configured output mismatches the requested target", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("android");
    const run = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: {
          ...runtime,
          encoderProbe: {
            ...runtime.encoderProbe,
            videoWidth: 1920,
            videoHeight: 1080,
            videoFps: 60
          }
        }
      }),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const evidence = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run).toMatchObject({
      result: "warn",
      requestedVideoWidth: 1280,
      requestedVideoHeight: 720,
      requestedVideoFps: 30,
      nativeRuntime: {
        status: "warn",
        encoderProbeVideoWidth: 1920,
        encoderProbeVideoHeight: 1080,
        encoderProbeVideoFps: 60
      }
    });
    expect(evidence.runManifest[0]?.nativeRuntimeEncoderProbeMatchesRequestedOutput).toBe(false);
  });

  it("requires two seconds of measured output FPS within broadcast tolerance", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const createMeasuredRun = (measuredFps: number, sampleCount: number, second: number) => {
      const runtime = nativeMonitorRuntime("android");
      return createStreamValidationRun({
        diagnostics: createStreamDiagnostics(scene, profile, readiness, {
          state: { status: "live" },
          health: health({ bitrateKbps: 3500, fps: 30 }),
          nativeRuntime: {
            ...runtime,
            encoderProbe: {
              ...runtime.encoderProbe,
              videoMeasuredFps: measuredFps,
              videoMeasuredFrameIntervalSampleCount: sampleCount
            }
          }
        }),
        devicePlatform: "android",
        ...physicalDeviceMeta("android"),
        appBuild: "rc-1",
        result: "pass",
        now: new Date(`2026-06-23T00:00:${String(second).padStart(2, "0")}.000Z`)
      });
    };

    const matched = createMeasuredRun(29.97, 119, 10);
    const slow = createMeasuredRun(24, 119, 20);
    const shortWindow = createMeasuredRun(29.97, 59, 30);
    const emptyWindow = createMeasuredRun(0, 0, 40);

    expect(matched).toMatchObject({
      nativeRuntime: {
        status: "pass",
        encoderProbeVideoMeasuredFps: 29.97,
        encoderProbeVideoMeasuredFrameIntervalSampleCount: 119
      }
    });
    expect(slow).toMatchObject({
      result: "warn",
      nativeRuntime: {
        status: "warn",
        encoderProbeVideoMeasuredFps: 24,
        encoderProbeVideoMeasuredFrameIntervalSampleCount: 119
      }
    });
    expect(shortWindow).toMatchObject({
      result: "warn",
      nativeRuntime: {
        status: "warn",
        encoderProbeVideoMeasuredFps: 29.97,
        encoderProbeVideoMeasuredFrameIntervalSampleCount: 59
      }
    });
    expect(emptyWindow).toMatchObject({
      result: "warn",
      nativeRuntime: {
        status: "warn",
        encoderProbeVideoMeasurementReported: true,
        encoderProbeVideoMeasuredFps: 0,
        encoderProbeVideoMeasuredFrameIntervalSampleCount: 0
      }
    });

    expect(
      summarizeStreamValidationEvidence([matched], { now: validationNow }).runManifest[0]
        ?.nativeRuntimeEncoderProbeMatchesRequestedOutput
    ).toBe(true);
    expect(
      summarizeStreamValidationEvidence([slow], { now: validationNow }).runManifest[0]
        ?.nativeRuntimeEncoderProbeMatchesRequestedOutput
    ).toBe(false);
    expect(
      summarizeStreamValidationEvidence([shortWindow], { now: validationNow }).runManifest[0]
        ?.nativeRuntimeEncoderProbeMatchesRequestedOutput
    ).toBe(false);
    expect(
      summarizeStreamValidationEvidence([emptyWindow], { now: validationNow }).runManifest[0]
        ?.nativeRuntimeEncoderProbeMatchesRequestedOutput
    ).toBe(false);
  });

  it("stores audio and chat readout evidence and downgrades unvalidated passing runs", () => {
    const scene = nativeReadyScene();
    const profile = profileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.audio).toMatchObject({
      status: "warn",
      micEffectsEnabled: false,
      monitorEnabled: false,
      monitorHeadphonesOnly: true,
      monitorRouteStatus: "info",
      outputRoute: "unknown"
    });
    expect(run.chatReadout).toMatchObject({
      status: "warn",
      platformChatEnabled: false,
      readerEnabled: false,
      connectionPhase: "disabled"
    });
    expect(run.recommendation).toContain("Enable a mic effect preset");
    expect(summary.audioRunCount).toBe(1);
    expect(summary.fingerprint).toMatch(/^sve1-[0-9a-f]{8}-[0-9a-z]+$/);
    expect(summary.runManifest).toHaveLength(1);
    expect(summary.runManifest[0]).toMatchObject({
      id: run.id,
      fingerprint: run.fingerprint,
      devicePlatform: "ios",
      result: "warn",
      matchesScope: true,
      fresh: true,
      eligible: true,
      ageDays: 0,
      audioStatus: "warn",
      chatReadoutStatus: "warn"
    });
    expect(summary.audioWarningCount).toBe(1);
    expect(summary.chatReadoutRunCount).toBe(1);
    expect(summary.chatReadoutWarningCount).toBe(1);
    expect(summary.latestAudio?.status).toBe("warn");
    expect(summary.latestChatReadout?.status).toBe("warn");
  });

  it("uses current native PCM metering with retained final-session mic proof", () => {
    const scene = nativeReadyScene();
    const baseProfile = commercialProfileWithKey("validation-key");
    const profile = {
      ...baseProfile,
      micEffects: {
        ...baseProfile.micEffects,
        compressorAdvancedEnabled: true,
        compressorThresholdDb: -20,
        compressorRatio: 8,
        compressorKneeDb: 3,
        compressorAttackMs: 5,
        compressorReleaseMs: 240,
        compressorMakeupGainDb: 2.5
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const nativeRuntime = nativeMonitorRuntime("ios");
    nativeRuntime.audioProcessing = {
      ...nativeRuntime.audioProcessing,
      micEffectsCompressorAdvancedEnabled: true,
      micEffectsCompressorThresholdDb: -20,
      micEffectsCompressorRatio: 8,
      micEffectsCompressorKneeDb: 3,
      micEffectsCompressorAttackMs: 5,
      micEffectsCompressorReleaseMs: 240,
      micEffectsCompressorMakeupGainDb: 2.5
    };
    const sessionSummary = createStreamSessionSummary({
      events: [
        {
          id: "chat-speech-spoken",
          at: "2026-06-23T00:00:03.000Z",
          kind: "chat",
          severity: "info",
          title: "Chat speech spoken",
          message: "Chat readout finished speaking a youtube message."
        }
      ],
      healthSamples: [healthSample(1), healthSample(4)],
      audioLevelSamples: [
        { at: "2026-06-23T00:00:02.000Z", level: 0.2, source: "manual" },
        { at: "2026-06-23T00:00:02.500Z", level: 0.12, source: "native-pcm" },
        { at: "2026-06-23T00:00:03.000Z", level: 0.8, source: "face-tracking" },
        { at: "2026-06-23T00:00:03.500Z", level: 0.16, source: "native-pcm" },
        { at: "2026-06-23T00:00:04.500Z", level: 0.2, source: "native-pcm" }
      ],
      micExpected: true,
      nativeRuntime,
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:05.000Z")
    });
    if (!sessionSummary) {
      throw new Error("Expected session summary.");
    }
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime
      },
      [],
      [],
      [sessionSummary],
      [],
      null,
      { ...connectedChatOptions, audioLevelSamples: [], now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      audioMonitorTuning: tunedMonitor,
      result: "warn",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.audio).toMatchObject({
      status: "pass",
      micEffectsSettingsSource: "native-applied",
      micEffectsSettingsMatchProfile: true,
      compressorAdvancedEnabled: true,
      compressorThresholdDb: -20,
      compressorRatio: 8,
      compressorKneeDb: 3,
      compressorAttackMs: 5,
      compressorReleaseMs: 240,
      compressorMakeupGainDb: 2.5,
      monitorRouteStatus: "pass",
      outputRoute: "wired-headphones",
      headphonesConnected: true,
      nativeMonitorReported: true,
      nativeMonitorRunning: true,
      nativeMonitorWrittenFrames: 24576,
      nativeMonitorDroppedFrames: 0,
      nativeMonitorWrittenBuffers: 48,
      nativeMonitorDroppedBuffers: 0,
      monitorRecoveryCount: 1,
      monitorRecoveryFailureCount: 0,
      monitorLastRecoveryReason: "route-changed",
      monitorSuspended: false,
      monitorLatencyMs: 92,
      monitorLatencyStatus: "pass",
      monitorLatencyBudgetMs: 180,
      monitorLatencySource: "manual",
      bluetoothRoute: false,
      levelSource: "native-pcm",
      levelSampleCount: 44_100,
      peakLevel: 0.62,
      activeLevelPercent: 100
    });
    expect(formatStreamValidationRunAudioLabel(run)).toBe(
      "audio pass / broadcast / mic-fx native-applied match yes / mic expected / activity pass native-pcm / observations 3 / activity peak 20% / active 100% / monitor on / headphones-only yes / route pass Wired headphones / headphones yes / stale no / native monitor running 24576/0 frames Wired headphones route-match yes / latency 92ms pass/180ms manual / meter native-pcm / samples 44100 / peak 62%"
    );
    const legacyRun = JSON.parse(JSON.stringify(run));
    delete legacyRun.audio.levelSource;
    delete legacyRun.audio.compressorAdvancedEnabled;
    delete legacyRun.audio.compressorThresholdDb;
    delete legacyRun.audio.compressorRatio;
    delete legacyRun.audio.compressorKneeDb;
    delete legacyRun.audio.compressorAttackMs;
    delete legacyRun.audio.compressorReleaseMs;
    delete legacyRun.audio.compressorMakeupGainDb;
    delete legacyRun.audio.micEffectsSettingsSource;
    delete legacyRun.audio.micEffectsSettingsMatchProfile;
    delete legacyRun.audio.noiseGateDb;
    delete legacyRun.audio.eqLowDb;
    delete legacyRun.audio.eqMidDb;
    delete legacyRun.audio.eqHighDb;
    delete legacyRun.audio.voicePitchSemitones;
    delete legacyRun.audio.reverbMix;
    const [normalizedLegacyRun] = normalizeStreamValidationRuns([legacyRun]);
    const legacySummary = summarizeStreamValidationEvidence([normalizedLegacyRun], { now: validationNow });
    expect(normalizedLegacyRun.audio?.levelSource).toBe("none");
    expect(normalizedLegacyRun.audio).toMatchObject({
      micEffectsSettingsSource: "profile-requested",
      micEffectsSettingsMatchProfile: false,
      noiseGateDb: -60,
      compressorAdvancedEnabled: false,
      compressorThresholdDb: -12,
      compressorRatio: 4,
      compressorKneeDb: 6,
      compressorAttackMs: 8,
      compressorReleaseMs: 120,
      compressorMakeupGainDb: 0,
      eqLowDb: 0,
      eqMidDb: 0,
      eqHighDb: 0,
      voicePitchSemitones: 0,
      reverbMix: 0
    });
    expect(legacySummary.audioIosPass).toBe(false);
    const legacyRecoveryRun = JSON.parse(JSON.stringify(run));
    delete legacyRecoveryRun.audio.monitorRecoveryCount;
    delete legacyRecoveryRun.audio.monitorRecoveryFailureCount;
    delete legacyRecoveryRun.audio.monitorLastRecoveryReason;
    delete legacyRecoveryRun.audio.monitorSuspended;
    const [normalizedLegacyRecoveryRun] = normalizeStreamValidationRuns([legacyRecoveryRun]);
    const legacyRecoverySummary = summarizeStreamValidationEvidence([normalizedLegacyRecoveryRun], {
      now: validationNow
    });
    expect(normalizedLegacyRecoveryRun.audio?.monitorRecoveryFailureCount).toBeUndefined();
    expect(normalizedLegacyRecoveryRun.audio?.monitorSuspended).toBeUndefined();
    expect(legacyRecoverySummary.audioIosPass).toBe(false);
    expect(legacyRecoverySummary.runManifest[0]?.audioMonitorRecoveryFailureCount).toBeUndefined();
    expect(legacyRecoverySummary.runManifest[0]?.audioMonitorSuspended).toBeUndefined();
    for (const malformedValue of [-1, 0.5, Number.POSITIVE_INFINITY]) {
      const malformedRecoveryRun = JSON.parse(JSON.stringify(run));
      malformedRecoveryRun.audio.monitorRecoveryFailureCount = malformedValue;
      const [normalizedMalformedRecoveryRun] = normalizeStreamValidationRuns([malformedRecoveryRun]);
      const malformedRecoverySummary = summarizeStreamValidationEvidence(
        [normalizedMalformedRecoveryRun],
        { now: validationNow }
      );
      expect(normalizedMalformedRecoveryRun.audio?.monitorRecoveryFailureCount).toBeUndefined();
      expect(malformedRecoverySummary.audioIosPass).toBe(false);
    }
    const malformedRecoveryCountRun = JSON.parse(JSON.stringify(run));
    malformedRecoveryCountRun.audio.monitorRecoveryCount = -1;
    const [normalizedMalformedRecoveryCountRun] = normalizeStreamValidationRuns([malformedRecoveryCountRun]);
    expect(normalizedMalformedRecoveryCountRun.audio?.monitorRecoveryCount).toBeUndefined();
    expect(run.chatReadout).toMatchObject({
      platformChatEnabled: true,
      readerEnabled: true,
      connectionPhase: "connected",
      connectionMessage: "YouTube Live chat is connected.",
      spokenMessageCount: 1,
      speechFailureCount: 0
    });
    expect(run.audio?.summary).not.toContain("Audio meter retained 2 sam");
    expect(run.audio?.summary).toContain("Mic activity is present");
    expect(run.chatReadout?.summary).toContain("Chat speech retained 1 spoken / 0 failed");
  });

  it("fails audio evidence closed when native mic effect settings differ or are unreported", () => {
    const scene = nativeReadyScene();
    const baseProfile = commercialProfileWithKey("validation-key");
    const profile = {
      ...baseProfile,
      micEffects: {
        ...baseProfile.micEffects,
        compressorAdvancedEnabled: true,
        compressorThresholdDb: -20,
        compressorRatio: 8,
        compressorKneeDb: 3,
        compressorAttackMs: 5,
        compressorReleaseMs: 240,
        compressorMakeupGainDb: 2.5
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const createRun = (runtime: ReturnType<typeof nativeMonitorRuntime>) =>
      createStreamValidationRun({
        diagnostics: createStreamDiagnostics(
          scene,
          profile,
          readiness,
          {
            state: { status: "idle" },
            health: health(),
            nativeRuntime: runtime
          },
          [],
          [],
          [],
          [],
          null,
          { audioRoute: headphoneAudioRoute }
        ),
        devicePlatform: "ios",
        audioMonitorTuning: tunedMonitor,
        result: "pass",
        now: new Date("2026-06-23T00:00:00.000Z")
      });

    const mismatched = createRun(nativeMonitorRuntime("ios"));
    expect(mismatched.audio).toMatchObject({
      status: "warn",
      micEffectsSettingsSource: "native-applied",
      micEffectsSettingsMatchProfile: false,
      compressorAdvancedEnabled: false,
      compressorThresholdDb: -12,
      compressorRatio: 4,
      compressorAttackMs: 8,
      compressorReleaseMs: 120
    });
    expect(mismatched.audio?.summary).toContain("Native mic FX settings mismatch");
    expect(mismatched.audio?.recommendation).toContain("Wait for native mic effects to match");

    const unreportedRuntime = nativeMonitorRuntime("ios");
    unreportedRuntime.audioProcessing.micEffectsSettingsReported = false;
    const unreported = createRun(unreportedRuntime);
    expect(unreported.audio).toMatchObject({
      status: "warn",
      micEffectsSettingsSource: "profile-requested",
      micEffectsSettingsMatchProfile: false,
      compressorAdvancedEnabled: true,
      compressorThresholdDb: -20
    });
    expect(unreported.audio?.summary).toContain("Native mic FX settings unreported");
    expect(unreported.audio?.recommendation).toContain("current native build");
  });

  it("requires native mic effect settings proof when mic effects are disabled", () => {
    const scene = nativeReadyScene();
    const baseProfile = commercialProfileWithKey("validation-key");
    const profile = {
      ...baseProfile,
      micEffects: {
        ...baseProfile.micEffects,
        enabled: false
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const createRun = (runtime: ReturnType<typeof nativeMonitorRuntime>) =>
      createStreamValidationRun({
        diagnostics: createStreamDiagnostics(
          scene,
          profile,
          readiness,
          {
            state: { status: "idle" },
            health: health(),
            nativeRuntime: runtime
          },
          [],
          [],
          [],
          [],
          null,
          { audioRoute: headphoneAudioRoute }
        ),
        devicePlatform: "ios",
        audioMonitorTuning: tunedMonitor,
        result: "pass",
        now: new Date("2026-06-23T00:00:00.000Z")
      });

    const mismatched = createRun(nativeMonitorRuntime("ios"));
    expect(mismatched.audio).toMatchObject({
      status: "warn",
      micEffectsEnabled: true,
      micEffectsSettingsSource: "native-applied",
      micEffectsSettingsMatchProfile: false
    });
    expect(mismatched.audio?.summary).toContain("Native mic FX settings mismatch");

    const unreportedRuntime = nativeMonitorRuntime("ios");
    unreportedRuntime.audioProcessing.micEffectsSettingsReported = false;
    const unreported = createRun(unreportedRuntime);
    expect(unreported.audio).toMatchObject({
      status: "warn",
      micEffectsEnabled: false,
      micEffectsSettingsSource: "profile-requested",
      micEffectsSettingsMatchProfile: false
    });
    expect(unreported.audio?.summary).toContain("Native mic FX settings unreported");
  });

  it("fails audio evidence closed when auto duck is unavailable on the active backend", () => {
    const scene = nativeReadyScene();
    const baseProfile = commercialProfileWithKey("validation-key");
    const profile = {
      ...baseProfile,
      micEffects: {
        ...baseProfile.micEffects,
        duckingEnabled: true
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const createRun = (runtime: ReturnType<typeof nativeMonitorRuntime>) =>
      createStreamValidationRun({
        diagnostics: createStreamDiagnostics(
          scene,
          profile,
          readiness,
          {
            state: { status: "idle" },
            health: health(),
            nativeRuntime: runtime
          },
          [],
          [],
          [],
          [],
          null,
          { audioRoute: headphoneAudioRoute }
        ),
        devicePlatform: "ios",
        audioMonitorTuning: tunedMonitor,
        result: "pass",
        now: new Date("2026-06-23T00:00:00.000Z")
      });

    const supportedRuntime = nativeMonitorRuntime("ios");
    supportedRuntime.audioProcessing.micEffectsDuckingEnabled = true;
    supportedRuntime.audioProcessing.micEffectsDuckedFrames = 960;
    supportedRuntime.audioProcessing.micEffectsMaximumDuckingReductionDb = 11.8;
    const supported = createRun(supportedRuntime);
    expect(supported.audio).toMatchObject({
      status: "pass",
      micEffectsSettingsMatchProfile: true,
      duckingEnabled: true,
      duckingSupported: true,
      duckedFrames: 960,
      maximumDuckingReductionDb: 11.8,
      duckingBackend: "ios-replaykit-mixer"
    });
    expect(supported.audio?.summary).toContain("Native auto duck verified");

    const inactiveRuntime = nativeMonitorRuntime("ios");
    inactiveRuntime.audioProcessing.micEffectsDuckingEnabled = true;
    const inactive = createRun(inactiveRuntime);
    expect(inactive.audio).toMatchObject({
      status: "warn",
      micEffectsSettingsMatchProfile: true,
      duckingEnabled: true,
      duckingSupported: true,
      duckedFrames: 0,
      maximumDuckingReductionDb: 0
    });
    expect(inactive.audio?.summary).toContain("no retained attenuation proof");
    expect(inactive.audio?.recommendation).toContain("positive frames and gain reduction");

    const unsupportedRuntime = nativeMonitorRuntime("ios");
    unsupportedRuntime.audioProcessing.micEffectsDuckingEnabled = true;
    unsupportedRuntime.audioProcessing.micEffectsDuckingSupported = false;
    unsupportedRuntime.audioProcessing.micEffectsDuckingBackend = "none";
    const unsupported = createRun(unsupportedRuntime);
    expect(unsupported.audio).toMatchObject({
      status: "warn",
      micEffectsSettingsSource: "native-applied",
      micEffectsSettingsMatchProfile: false,
      duckingEnabled: true,
      duckingSupported: false,
      duckingBackend: "none"
    });
    expect(unsupported.audio?.summary).toContain("Native auto duck is unavailable");
    expect(unsupported.audio?.recommendation).toContain("supports sidechain ducking");
  });

  it("does not count connected chat readout evidence as ready without retained connection message proof", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const sessionSummary = createStreamSessionSummary({
      events: [
        {
          id: "chat-speech-spoken",
          at: "2026-06-23T00:00:03.000Z",
          kind: "chat",
          severity: "info",
          title: "Chat speech spoken",
          message: "Chat readout finished speaking a youtube message."
        }
      ],
      healthSamples: [healthSample(1), healthSample(4)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:05.000Z")
    });
    if (!sessionSummary) {
      throw new Error("Expected spoken chat session summary.");
    }
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      stableMonitorSamples(),
      [sessionSummary],
      [],
      null,
      {
        ...connectedChatOptions,
        platformChatConnection: {
          ...connectedChatOptions.platformChatConnection,
          message: ""
        },
        now: new Date("2026-06-23T00:00:00.500Z")
      }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.chatReadout).toMatchObject({
      status: "pass",
      connectionPhase: "connected",
      connectionLabel: "Connected",
      connectionMessage: "",
      spokenMessageCount: 1,
      speechFailureCount: 0
    });
    expect(summary.chatReadoutReadyCount).toBe(0);
    expect(summary.chatReadoutIosPass).toBe(false);
    expect(summary.runManifest[0]).toMatchObject({
      chatReadoutConnectionLabel: "Connected",
      chatReadoutConnectionMessage: ""
    });
  });

  it("requires measured monitor latency before audio evidence can pass", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.audio).toMatchObject({
      status: "warn",
      monitorLatencyMs: null,
      monitorLatencyStatus: "warn",
      monitorLatencyBudgetMs: 180,
      monitorLatencySource: "",
      bluetoothRoute: false
    });
    expect(run.audio?.recommendation).toContain("Measure processed mic self-monitor latency");
    expect(summary.audioIosPass).toBe(false);
  });

  it("uses native monitor latency evidence when manual tuning is not entered", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntimeWithLatency("android", 104, "android-audiotrack-buffer")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.audio).toMatchObject({
      status: "pass",
      monitorLatencyMs: 104,
      monitorLatencyStatus: "pass",
      monitorLatencyBudgetMs: 180,
      monitorLatencySource: "android-audiotrack-buffer"
    });
    expect(formatStreamValidationRunAudioLabel(run)).toContain("104ms pass/180ms android-audiotrack-buffer");
  });

  it("warns when the app output route and native monitor route do not match", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntimeWithLatency("android", 104, "android-audiotrack-buffer");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          audioProcessing: {
            ...runtime.audioProcessing,
            monitorRoute: "usb-headset",
            monitorOutputName: "USB headset",
            monitorHeadphonesConnected: true
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.result).toBe("warn");
    expect(run.audio).toMatchObject({
      status: "warn",
      outputRoute: "wired-headphones",
      nativeMonitorRoute: "usb-headset",
      nativeMonitorOutputName: "USB headset",
      nativeMonitorRouteMatchesOutput: false,
      monitorLatencyMs: null,
      monitorLatencyStatus: "warn"
    });
    expect(run.audio?.summary).toContain("route does not match app output Wired headphones");
    expect(run.audio?.recommendation).toContain("matches the native self-monitor route");
    expect(formatStreamValidationRunAudioLabel(run)).toContain("route-match no");
  });

  it("requires an explicit Bluetooth route tuning note before audio evidence can pass", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeBluetoothMonitorRuntimeWithLatency("android", 142, "android-audiotrack-buffer")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      { ...bluetoothChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.result).toBe("warn");
    expect(run.audio).toMatchObject({
      status: "warn",
      monitorLatencyMs: 142,
      monitorLatencyStatus: "warn",
      monitorLatencyBudgetMs: 250,
      monitorLatencySource: "android-audiotrack-buffer",
      bluetoothRoute: true,
      bluetoothTuningReviewed: false,
      monitorTuningNote: ""
    });
    expect(run.audio?.recommendation).toContain("Bluetooth route tuning note");
  });

  it("passes Bluetooth audio evidence when latency is within budget and route tuning is reviewed", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeBluetoothMonitorRuntimeWithLatency("android", 142, "android-audiotrack-buffer")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      { ...bluetoothChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      audioMonitorTuning: {
        measuredLatencyMs: 142,
        note: "Pixel Buds A2DP route reviewed; delay is acceptable for self-monitoring"
      },
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.audio).toMatchObject({
      status: "pass",
      monitorLatencyMs: 142,
      monitorLatencyStatus: "pass",
      monitorLatencyBudgetMs: 250,
      monitorLatencySource: "manual",
      bluetoothRoute: true,
      bluetoothTuningReviewed: true,
      monitorTuningNote: "Pixel Buds A2DP route reviewed; delay is acceptable for self-monitoring"
    });
    expect(run.audio?.status).toBe("pass");
  });

  it("previews Bluetooth monitor latency review requirements before recording evidence", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeBluetoothMonitorRuntimeWithLatency("android", 142, "android-audiotrack-buffer")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      { ...bluetoothChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const missingNote = createStreamValidationAudioMonitorPreview(diagnostics, null);
    const reviewed = createStreamValidationAudioMonitorPreview(diagnostics, {
      measuredLatencyMs: 142,
      note: "Pixel Buds A2DP route reviewed"
    });

    expect(missingNote.monitorLatencyStatus).toBe("warn");
    expect(missingNote.bluetoothRoute).toBe(true);
    expect(missingNote.bluetoothTuningReviewed).toBe(false);
    expect(missingNote.summary).toContain("Monitor latency warn: 142ms on Bluetooth");
    expect(missingNote.recommendation).toContain("Bluetooth route tuning note");
    expect(reviewed.monitorLatencyStatus).toBe("pass");
    expect(reviewed.monitorLatencySource).toBe("manual");
    expect(reviewed.bluetoothTuningReviewed).toBe(true);
  });

  it.each(["0", "-5", "120ms", "1e2", "1.5", "9007199254740992"])("rejects invalid manual latency text %j", (value) => {
    expect(parseMonitorLatencyInput(value)).toEqual({ value: null, invalid: true });
  });

  it("keeps blank and valid manual latency inputs distinct", () => {
    expect(parseMonitorLatencyInput("  ")).toEqual({ value: null, invalid: false });
    expect(parseMonitorLatencyInput(" 120 ")).toEqual({ value: 120, invalid: false });
  });

  it("does not pass or substitute native latency for an explicitly invalid manual measurement", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const diagnostics = createDomainStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
      state: { status: "live" }, health: health(), nativeRuntime: nativeMonitorRuntimeWithLatency("android", 104)
    }, [], [], [], [], null, connectedChatOptions);

    expect(createStreamValidationAudioMonitorPreview(diagnostics, { measuredLatencyMs: null }).monitorLatencyMs).toBe(104);
    const missing = { monitorLatencyMs: null, monitorLatencyStatus: "warn", monitorLatencySource: "" };
    for (const measuredLatencyMs of [0, -5, 0.1, 104.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const audioMonitorTuning = { measuredLatencyMs };
      expect(createStreamValidationAudioMonitorPreview(diagnostics, audioMonitorTuning)).toMatchObject({
        ...missing, summary: "Manual monitor latency is invalid."
      });
      expect(createStreamValidationRun({ diagnostics, devicePlatform: "android", result: "pass", audioMonitorTuning }).audio).toMatchObject(missing);
    }
  });

  it("does not reuse retained latency or its Bluetooth budget for a current wired monitor", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const retainedBluetooth = {
      ...spokenChatSessionSummary(),
      nativeRuntime: createNativeRuntimeSessionSummary(nativeBluetoothMonitorRuntimeWithLatency("android", 140))
    };
    const diagnostics = createDomainStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health(),
      nativeRuntime: nativeMonitorRuntimeWithLatency("android", 0)
    }, [], [], [retainedBluetooth], [], null, connectedChatOptions);

    expect(createStreamValidationAudioMonitorPreview(diagnostics, null)).toMatchObject({
      monitorLatencyMs: null, monitorLatencyStatus: "warn", monitorLatencyBudgetMs: 180, bluetoothRoute: false
    });
    expect(createStreamValidationRun({ diagnostics, devicePlatform: "android", result: "pass" }).audio).toMatchObject({
      monitorLatencyMs: null, monitorLatencySource: "", monitorLatencyStatus: "warn", monitorLatencyBudgetMs: 180
    });
    const priorWired = {
      ...diagnostics,
      session: { ...diagnostics.session, lastSummary: {
        ...retainedBluetooth,
        nativeRuntime: createNativeRuntimeSessionSummary(nativeMonitorRuntimeWithLatency("android", 130))
      } }
    };
    expect(createStreamValidationAudioMonitorPreview(priorWired, null).monitorLatencyMs).toBeNull();
    expect(createStreamValidationRun({ diagnostics: priorWired, devicePlatform: "android", result: "pass" }).audio?.monitorLatencyMs).toBeNull();
    expect(createStreamValidationAudioMonitorPreview(diagnostics, {
      measuredLatencyMs: 210, note: "Wired loopback"
    })).toMatchObject({ monitorLatencyMs: 210, monitorLatencyStatus: "warn", monitorLatencyBudgetMs: 180 });

    const idle = { ...diagnostics, nativeRuntime: null, telemetry: { ...diagnostics.telemetry, streamStatus: "idle" as const } };
    expect(createStreamValidationAudioMonitorPreview(idle, null)).toMatchObject({
      monitorLatencyMs: null, monitorLatencyStatus: "warn", monitorLatencyBudgetMs: 180, bluetoothRoute: false
    });
    const manual = { measuredLatencyMs: 210, note: "Wired loopback" };
    expect(createStreamValidationAudioMonitorPreview(idle, manual)).toMatchObject({
      monitorLatencyMs: 210, monitorLatencyStatus: "warn", monitorLatencyBudgetMs: 180, bluetoothRoute: false
    });
    expect(createStreamValidationRun({
      diagnostics: idle, devicePlatform: "android", result: "pass", now: new Date("2026-06-23T00:00:08.000Z"), audioMonitorTuning: manual
    }).audio).toMatchObject({
      monitorLatencyMs: 210, monitorLatencySource: "manual", monitorLatencyStatus: "warn", monitorLatencyBudgetMs: 180, bluetoothRoute: false
    });

    const matching = { ...idle, audio: { ...idle.audio, monitorSafety: { ...idle.audio.monitorSafety, route: "bluetooth-a2dp" as const } } };
    expect(createStreamValidationAudioMonitorPreview(matching, { note: "A2DP reviewed" }).monitorLatencyMs).toBeNull();
    const withCurrent = { ...matching, nativeRuntime: nativeBluetoothMonitorRuntimeWithLatency("android", 215) };
    expect(createStreamValidationAudioMonitorPreview(withCurrent, { note: "A2DP reviewed" }).monitorLatencyMs).toBe(215);
    const record = (input: typeof matching | typeof withCurrent) => createStreamValidationRun({
      diagnostics: input, devicePlatform: "android", result: "pass", now: new Date("2026-06-23T00:00:08.000Z"),
      audioMonitorTuning: { note: "A2DP reviewed" }
    });
    expect(record(withCurrent).audio).toMatchObject({
      monitorLatencyMs: 140, monitorLatencySource: "native-session-summary", monitorLatencyStatus: "pass",
      monitorLatencyBudgetMs: 250, bluetoothRoute: true
    });
    expect(record({ ...matching, session: { ...matching.session, summaryPending: true } }).audio?.monitorLatencyMs).toBeNull();
  });

  it("does not report a stale route or a different Bluetooth transport as current latency", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeBluetoothMonitorRuntimeWithLatency("android", 140);
    const diagnostics = createDomainStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" }, health: health(), nativeRuntime: runtime
    }, [], [], [], [], null, bluetoothChatOptions);
    expect(createStreamValidationAudioMonitorPreview(diagnostics, { note: "A2DP reviewed" }).monitorLatencyMs).toBe(140);
    const cases = [
      { ...diagnostics, nativeRuntime: { ...runtime, stale: true } },
      { ...diagnostics, nativeRuntime: { ...runtime, audioProcessing: { ...runtime.audioProcessing, monitorSuspended: true } } },
      { ...diagnostics, nativeRuntime: { ...runtime, audioProcessing: { ...runtime.audioProcessing, monitorRoute: "bluetooth-sco" } } },
      { ...diagnostics, audio: { ...diagnostics.audio, monitorSafety: { ...diagnostics.audio.monitorSafety, stale: true } } }
    ];
    for (const unsafe of cases) {
      expect(createStreamValidationAudioMonitorPreview(unsafe, { note: "A2DP reviewed" })).toMatchObject({
        monitorLatencyMs: null, monitorLatencyStatus: "warn", monitorLatencyBudgetMs: 250
      });
    }
  });

  it("previews missing native runtime proof before recording validation evidence", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const preview = createStreamValidationNativeRuntimePreview(diagnostics, "ios");

    expect(preview).toMatchObject({
      status: "pending",
      expectedPlatform: "ios",
      runtimePlatform: null,
      publisherReady: false,
      compositorReady: false
    });
    expect(preview.summary).toContain("No native runtime proof");
    expect(preview.recommendation).toContain("Start a native private RTMP/RTMPS stream");
  });

  it("previews native runtime proof readiness for the selected validation platform", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30, message: "Live" }),
        nativeRuntime: nativeMonitorRuntime("android")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const androidPreview = createStreamValidationNativeRuntimePreview(diagnostics, "android");
    const iosPreview = createStreamValidationNativeRuntimePreview(diagnostics, "ios");

    expect(androidPreview).toMatchObject({
      status: "pass",
      runtimePlatform: "android",
      publisherReady: true,
      encoderReady: true,
      encoderOutputReady: true,
      videoFrameIntervalReady: true,
      compositorReady: true,
      playbackAudioReady: true,
      stillImageOverlayReady: true
    });
    expect(androidPreview.summary).toContain("android-canvas-mediacodec");
    expect(androidPreview.recommendation).toContain("ready for this validation recording");
    expect(iosPreview).toMatchObject({
      status: "warn",
      runtimePlatform: "android"
    });
    expect(iosPreview.recommendation).toContain("rerun the private stream on ios");
  });

  it("retains the last passing active encoder proof for a normal stop without masking failures", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const activeRuntime = nativeMonitorRuntime("android");
    const stoppedProbe = {
      ...activeRuntime.encoderProbe,
      status: "fail" as const,
      activeEncoderInstancesVerified: false,
      videoConfigured: false,
      audioConfigured: false,
      videoMeasuredFps: 12.5,
      videoMeasuredFrameIntervalSampleCount: 4,
      message: "Active encoder proof is no longer current because the stream stopped."
    };
    const diagnosticsFor = (runtimeStatus: "idle" | "failed") =>
      createStreamDiagnostics(
        scene,
        profile,
        readiness,
        {
          state: { status: runtimeStatus === "idle" ? "idle" : "failed" },
          health: health(),
          nativeRuntime: {
            ...activeRuntime,
            runtimeStatus,
            publisher: {
              ...activeRuntime.publisher,
              state: runtimeStatus === "idle" ? "stopped" : "failed",
              lastError: runtimeStatus === "failed" ? "Encoder failed" : ""
            },
            encoderProbe: stoppedProbe,
            lastActiveEncoderProbe: activeRuntime.encoderProbe
          }
        },
        [],
        stableMonitorSamples(),
        [],
        [],
        null,
        connectedChatOptions
      );

    const stoppedPreview = createStreamValidationNativeRuntimePreview(diagnosticsFor("idle"), "android");
    const failedPreview = createStreamValidationNativeRuntimePreview(diagnosticsFor("failed"), "android");

    expect(stoppedPreview).toMatchObject({ status: "pass", encoderOutputReady: true });
    expect(stoppedPreview.summary).toContain("active instances verified");
    expect(stoppedPreview.summary).toContain("measured 29.97fps/119 samples");
    expect(failedPreview.status).not.toBe("pass");
    expect(failedPreview.encoderOutputReady).toBe(false);
    expect(failedPreview.summary).toContain("measured 12.5fps/4 samples");
  });

  it("blocks the validation preview when native output does not match the requested quality", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("android");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30, message: "Live" }),
        nativeRuntime: {
          ...runtime,
          encoderProbe: {
            ...runtime.encoderProbe!,
            videoWidth: 1920,
            videoHeight: 1080,
            videoFps: 60
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const preview = createStreamValidationNativeRuntimePreview(diagnostics, "android");

    expect(preview).toMatchObject({
      status: "warn",
      encoderReady: true,
      encoderOutputReady: false
    });
    expect(preview.summary).toContain("output 1920x1080@60 probe pass");
    expect(preview.recommendation).toContain("exact requested width, height, and FPS");
  });

  it("requires Android playback-audio and final-mix proof before validation recording", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("android");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30, message: "Live" }),
        nativeRuntime: {
          ...runtime,
          audioProcessing: {
            ...runtime.audioProcessing,
            appAudioRmsLevel: 0,
            appAudioPeakLevel: 0,
            appAudioSampleCount: 0,
            appAudioLevelUpdatedAt: 0,
            mixedAudioRmsLevel: 0,
            mixedAudioPeakLevel: 0,
            mixedAudioSampleCount: 0,
            mixedAudioLevelUpdatedAt: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const preview = createStreamValidationNativeRuntimePreview(diagnostics, "android");

    expect(preview).toMatchObject({
      status: "warn",
      expectedPlatform: "android",
      runtimePlatform: "android",
      publisherReady: true,
      compositorReady: true,
      playbackAudioReady: false
    });
    expect(preview.summary).toContain("app audio 0 samples");
    expect(preview.recommendation).toContain("Play eligible game/media audio");
  });

  it("previews iOS App Group still-image proof gaps before validation recording", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30, message: "Live" }),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            stillImageAssetAppGroupLoadedCount: 0,
            stillImageAssetAppGroupDecodedCount: 0,
            stillImageAssetAppGroupDecodedPixelCount: 0,
            stillImageAssetAppGroupCompositedCount: 0,
            stillImageAssetAppGroupCompositedPixelCount: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const preview = createStreamValidationNativeRuntimePreview(diagnostics, "ios");

    expect(preview).toMatchObject({
      status: "warn",
      expectedPlatform: "ios",
      runtimePlatform: "ios",
      publisherReady: true,
      compositorReady: true,
      stillImageOverlayReady: true,
      iosAppGroupStillImageReady: false
    });
    expect(preview.summary).toContain("app-group 0/1");
    expect(preview.recommendation).toContain("App Group storage");
  });

  it("rejects simulator or emulator validation identities as physical-device proof", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const physicalRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      deviceName: "iPhone 15 Pro",
      osVersion: "iOS 18.5",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const simulatorRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      deviceName: "iPhone 15 Simulator",
      osVersion: "iOS 18.5 Simulator",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });

    expect(physicalRun.physicalDevice).toBe(true);
    expect(physicalRun.physicalDeviceStatus).toBe("pass");
    expect(simulatorRun.result).toBe("fail");
    expect(simulatorRun.physicalDevice).toBe(false);
    expect(simulatorRun.physicalDeviceStatus).toBe("fail");
    expect(simulatorRun.physicalDeviceRecommendation).toContain("real iPhone/iPad or Android handset");
  });

  it("fails audio evidence when measured monitor latency is above the release limit", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      audioMonitorTuning: {
        measuredLatencyMs: 420,
        note: "noticeable slapback"
      },
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.result).toBe("fail");
    expect(run.audio).toMatchObject({
      status: "fail",
      monitorLatencyMs: 420,
      monitorLatencyStatus: "fail",
      monitorLatencyBudgetMs: 180,
      monitorLatencySource: "manual",
      monitorTuningNote: "noticeable slapback"
    });
    expect(run.audio?.recommendation).toContain("Reduce monitor buffer size");
  });

  it("requires native self-monitor write and drop proof for audio evidence to pass", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.audio).toMatchObject({
      status: "warn",
      nativeMonitorReported: false,
      nativeMonitorWrittenFrames: 0,
      nativeMonitorDroppedFrames: 0
    });
    expect(run.audio?.recommendation).toContain("native self-monitoring reports written frames");
    expect(summary.audioReadyCount).toBe(0);
    expect(summary.audioWarningCount).toBe(1);
    expect(summary.audioIosPass).toBe(false);
  });

  it.each([
    ["a stopped monitor", { monitorRunning: false }, { nativeMonitorRunning: false }],
    ["a suspended monitor", { monitorSuspended: true }, { monitorSuspended: true }],
    [
      "a monitor recovery failure",
      { monitorRecoveryFailureCount: 1, monitorLastRecoveryReason: "route-recovery-failed" },
      { monitorRecoveryFailureCount: 1, monitorLastRecoveryReason: "route-recovery-failed" }
    ]
  ])("rejects otherwise healthy audio evidence with %s", (_label, monitorPatch, expectedAudio) => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          audioProcessing: {
            ...runtime.audioProcessing,
            ...monitorPatch
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.audio).toMatchObject({
      status: "warn",
      ...expectedAudio
    });
    expect(summary.audioReadyCount).toBe(0);
    expect(summary.audioIosPass).toBe(false);
  });

  it("threads monitor recovery health from retained native session evidence", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const retainedSession = createStreamSessionSummary({
      events: [],
      healthSamples: stableMonitorSamples(),
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:01:05.000Z"),
      nativeRuntime: {
        ...runtime,
        audioProcessing: {
          ...runtime.audioProcessing,
          monitorRecoveryCount: 2,
          monitorRecoveryFailureCount: 0,
          monitorLastRecoveryReason: "route-changed",
          monitorSuspended: false
        }
      }
    });
    if (!retainedSession) {
      throw new Error("Expected retained monitor recovery evidence.");
    }
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      stableMonitorSamples(),
      [retainedSession],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:02:00.000Z")
    });

    expect(run.audio).toMatchObject({
      nativeMonitorRunning: true,
      monitorRecoveryCount: 2,
      monitorRecoveryFailureCount: 0,
      monitorLastRecoveryReason: "route-changed",
      monitorSuspended: false
    });
  });

  it("requires a stable monitor hold before validation runs can pass", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      [],
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.monitorHold).toMatchObject({
      status: "warn",
      sampleCount: 0,
      durationSeconds: 0,
      stability: "unknown"
    });
    expect(run.recommendation).toContain("1800s and 180 samples");
    expect(summary.monitorHoldRunCount).toBe(1);
    expect(summary.monitorHoldReadyCount).toBe(0);
    expect(summary.monitorHoldWarningCount).toBe(1);
    expect(summary.monitorHoldIosPass).toBe(false);
  });

  it("does not round a short monitor hold up to the release threshold", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      nearMinimumMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.result).toBe("warn");
    expect(run.monitorHold).toMatchObject({
      status: "warn",
      sampleCount: 180,
      durationSeconds: 1799,
      stability: "stable"
    });
    expect(run.recommendation).toContain("1800s and 180 samples");
  });

  it("does not reuse an older completed stable hold when current validation history is short", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const retainedSession = createStreamSessionSummary({
      events: [],
      healthSamples: stableMonitorSamples(),
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:01:05.000Z"),
      nativeRuntime: nativeMonitorRuntime("ios")
    });
    if (!retainedSession) {
      throw new Error("Expected retained session.");
    }
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      shortMonitorSamples(),
      [retainedSession],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:02:00.000Z")
    });

    expect(run.result).toBe("warn");
    expect(run.monitorHold).toMatchObject({
      status: "warn",
      sampleCount: 3,
      durationSeconds: 20
    });
    expect(run.summary).toContain("20s / 3 samples");
  });

  it("requires native publisher and compositor proof for validation runs to pass", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          publisher: {
            ...runtime.publisher,
            sentVideoFrames: 0,
            sentAudioFrames: 0,
            bytesWritten: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "pass",
      sentVideoFrames: 0,
      sentAudioFrames: 0,
      bytesWritten: 0,
      videoFrameIntervalSampleCount: 119,
      videoFrameIntervalAverageMs: 33.3,
      videoFrameIntervalMaxMs: 42,
      videoFrameIntervalJitterMs: 8.7,
      compositionStatus: "applied",
      stillImageAssetLoadedCount: 1,
      stillImageAssetMissingCount: 0
    });
    expect(run.audio?.status).toBe("pass");
    expect(run.chatReadout?.status).toBe("pass");
    expect(run.recommendation).toContain("native publisher/compositor telemetry");
    expect(summary.nativeRuntimeRunCount).toBe(1);
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("requires native runtime proof to match the validation device platform", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("android")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      platform: "android",
      status: "pass",
      sentVideoFrames: 120,
      sentAudioFrames: 190,
      bytesWritten: 2_200_000
    });
    expect(run.recommendation).toContain("matching this validation device");
    expect(summary.nativeRuntimeRunCount).toBe(1);
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("rejects Android evidence without sustained low-loss playback capture", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("android");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          audioProcessing: {
            ...runtime.audioProcessing,
            playbackCapturedFrames: 44_100,
            playbackUnderrunFrames: 7_000
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      playbackCaptureStatus: "capturing",
      playbackCapturedFrames: 44_100,
      playbackUnderrunFrames: 7_000
    });
    expect(run.nativeRuntime?.summary).toContain("needs review on android");
    expect(summary.nativeRuntimeAndroidPass).toBe(false);
  });

  it("requires native runtime video frame interval proof", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          publisher: {
            ...runtime.publisher,
            videoFrameIntervalSampleCount: 0,
            videoFrameIntervalAverageMs: 0,
            videoFrameIntervalMaxMs: 0,
            videoFrameIntervalJitterMs: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "pass",
      sentVideoFrames: 120,
      videoFrameIntervalSampleCount: 0,
      videoFrameIntervalAverageMs: 0,
      videoFrameIntervalMaxMs: 0
    });
    expect(run.recommendation).toContain("native publisher/compositor telemetry");
    expect(summary.nativeRuntimeRunCount).toBe(1);
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("requires native runtime production encoder backend proof", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("android");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          publisher: {
            ...runtime.publisher,
            videoEncoderBackend: "rootencoder",
            audioEncoderBackend: "rootencoder"
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      videoEncoderBackend: "rootencoder",
      audioEncoderBackend: "rootencoder"
    });
    expect(run.recommendation).toContain("first-party MediaCodec");
    expect(summary.nativeRuntimeRunCount).toBe(1);
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeAndroidPass).toBe(false);
  });

  it("requires Android validation runs to use direct MediaCodec publisher mode", () => {
    const scene = nativeReadyScene();
    const androidProfile = {
      ...commercialProfileWithKey("validation-key"),
      androidPublisherMode: "rootencoder" as const
    };
    const iosProfile = commercialProfileWithKey("validation-key");
    const androidReadiness = createReadinessReport(scene, androidProfile);
    const iosReadiness = createReadinessReport(scene, iosProfile);
    const faceTrackingRuntime = {
      status: "tracking" as const,
      yaw: 0.1,
      pitch: 0,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.2,
      browRaise: 0.1,
      confidence: 0.92,
      faceLandmarkConfidence: 0.82,
      expression: "neutral" as const,
      lastFrameAt: Date.parse("2026-06-23T00:00:00.000Z")
    };
    const diagnosticsFor = (platform: "ios" | "android") =>
      createStreamDiagnostics(
        scene,
        platform === "android" ? androidProfile : iosProfile,
        platform === "android" ? androidReadiness : iosReadiness,
        {
          state: { status: "live" },
          health: health({ bitrateKbps: 3500, fps: 30 }),
          nativeRuntime: nativeMonitorRuntime(platform)
        },
        [],
        stableMonitorSamples(),
        [spokenChatSessionSummary()],
        [],
        faceTrackingRuntime,
        { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
      );
    const iosRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("ios"),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const androidRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("android"),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });
    const retainedLegacyAndroidRun = {
      ...androidRun,
      result: "pass" as const
    };
    const summary = summarizeStreamValidationEvidence([retainedLegacyAndroidRun, iosRun], { now: validationNow });

    expect(androidRun.result).toBe("warn");
    expect(androidRun.androidPublisherMode).toBe("rootencoder");
    expect(androidRun.nativeRuntime?.status).toBe("pass");
    expect(androidRun.recommendation).toContain("direct MediaCodec");
    expect(summary.status).toBe("partial");
    expect(summary.androidPublisherModeAndroidPass).toBe(false);
    expect(summary.summary).toContain("direct MediaCodec publisher path");
    expect(summary.recommendation).toContain("Switch Android publisher mode");
  });

  it("does not accept omitted iOS native encoder backend proof", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          publisher: {
            ...runtime.publisher,
            videoEncoderBackend: "",
            audioEncoderBackend: ""
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      videoEncoderBackend: "none",
      audioEncoderBackend: "none"
    });
    expect(run.recommendation).toContain("VideoToolbox/AudioToolbox");
    expect(summary.nativeRuntimeRunCount).toBe(1);
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("does not count retained native runtime evidence as ready when VRM renderer proof is incomplete", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const baseRun = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(
        scene,
        profile,
        readiness,
        {
          state: { status: "idle" },
          health: health(),
          nativeRuntime: nativeMonitorRuntime("ios")
        },
        [],
        stableMonitorSamples(),
        [],
        [],
        null,
        connectedChatOptions
      ),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const run = {
      ...baseRun,
      result: "pass" as const,
      nativeRuntime: baseRun.nativeRuntime && {
        ...baseRun.nativeRuntime,
        status: "pass" as const,
        vrmSourceCount: 1,
        vrmPosePayloadCount: 1,
        vrmActivePoseCount: 1,
        vrmMissingPoseCount: 0,
        vrmModelUriCount: 1,
        vrmModelVersions: ["1.0"],
        vrmHumanoidBoneCount: 55,
        vrmExpressionCount: 8,
        vrmMeshPrimitiveCount: 4,
        vrmSkinnedMeshPrimitiveCount: 4,
        vrmSkinJointCount: 55,
        vrmPositionAccessorCount: 4,
        vrmVertexCount: 12_480,
        vrmIndexCount: 36_240,
        vrmBoundsAccessorCount: 4,
        vrmSkinningAttributePrimitiveCount: 4,
        vrmTrianglePrimitiveCount: 4,
        vrmUnsupportedPrimitiveModeCount: 0,
        vrmNormalAccessorCount: 4,
        vrmTexcoordAccessorCount: 4,
        vrmMorphTargetCount: 8,
        vrmMaterialCount: 3,
        vrmTextureCount: 3,
        vrmImageCount: 3,
        vrmUnsupportedImageMimeCount: 0,
        vrmTransparentMaterialCount: 1,
        vrmPoseBoneCount: 7,
        vrmPoseBoneAppliedCount: 7,
        vrmPoseBoneUnsupportedCount: 0,
        vrmPoseExpressionCount: 3,
        vrmPoseExpressionAppliedCount: 3,
        vrmPoseExpressionUnsupportedCount: 0,
        vrmRuntimeStatuses: ["active"],
        vrmRendererStatus: "unavailable" as const,
        vrmRendererBackend: "none",
        vrmModelLoadedCount: 1,
        vrmRenderedSourceCount: 0,
        vrmRenderMissingCount: 1,
        vrmRenderFailureCount: 0
      }
    };

    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeVrmSourceCount: 1,
      nativeRuntimeVrmRendererStatus: "unavailable",
      nativeRuntimeVrmRenderedSourceCount: 0,
      nativeRuntimeVrmRenderMissingCount: 1
    });
    expect(summary.status).toBe("partial");
  });

  it("requires native runtime proof to match the current scene overlay requirements", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "screen-only" as const,
            appliedCount: 0,
            stillImageAssetCount: 0,
            stillImageAssetLoadedCount: 0,
            stillImageAssetDecodedCount: 0,
            stillImageAssetDecodedPixelCount: 0,
            stillImageAssetCompositedCount: 0,
            stillImageAssetCompositedPixelCount: 0,
            message: "Screen-only native output"
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      compositionStatus: "screen-only",
      stillImageAssetCount: 0,
      stillImageAssetLoadedCount: 0
    });
    expect(run.nativeRuntime?.summary).toContain("current scene overlays");
    expect(run.recommendation).toContain("current scene");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("requires native runtime proof to include applied current-scene overlay counts", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "applied" as const,
            appliedCount: 0,
            skippedCount: 0,
            stillImageAssetCount: 1,
            stillImageAssetLoadedCount: 1,
            stillImageAssetMissingCount: 0,
            stillImageAssetDecodedCount: 1,
            stillImageAssetDecodedPixelCount: 921_600,
            stillImageAssetCompositedCount: 1,
            stillImageAssetCompositedPixelCount: 921_600
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      compositionStatus: "applied",
      compositionAppliedCount: 0,
      stillImageAssetCount: 1,
      stillImageAssetLoadedCount: 1
    });
    expect(run.nativeRuntime?.summary).toContain("applied 0/4");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("does not accept still-image-only native proof when text and chat overlays are present", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "applied" as const,
            appliedCount: 1,
            appliedKinds: ["pngtuber"],
            skippedCount: 0,
            stillImageAssetCount: 1,
            stillImageAssetLoadedCount: 1,
            stillImageAssetMissingCount: 0,
            stillImageAssetDecodedCount: 1,
            stillImageAssetDecodedPixelCount: 921_600,
            stillImageAssetCompositedCount: 1,
            stillImageAssetCompositedPixelCount: 921_600
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      compositionStatus: "applied",
      compositionAppliedCount: 1,
      stillImageAssetCount: 1,
      stillImageAssetLoadedCount: 1
    });
    expect(run.nativeRuntime?.summary).toContain("applied 1/4 overlays");
    expect(run.recommendation).toContain("every native overlay");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("does not accept native proof that omits text, caption, and chat overlay kinds", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "applied" as const,
            appliedCount: 4,
            appliedKinds: ["image", "image", "pngtuber", "solid"],
            skippedCount: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime?.summary).toContain("text 0/2");
    expect(run.nativeRuntime?.summary).toContain("caption 0/1");
    expect(run.nativeRuntime?.summary).toContain("chat 0/1");
    expect(run.recommendation).toContain("including all text, caption, and chat overlays");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("does not accept native proof that reports subtitle overlays as generic text", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "applied" as const,
            appliedCount: 4,
            appliedKinds: ["chat", "pngtuber", "text", "text"],
            skippedCount: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime?.summary).toContain("text 2/2");
    expect(run.nativeRuntime?.summary).toContain("caption 0/1");
    expect(run.nativeRuntime?.summary).toContain("chat 1/1");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("requires native runtime still-image proof to include decoded pixels", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "applied" as const,
            appliedCount: 1,
            skippedCount: 0,
            stillImageAssetCount: 1,
            stillImageAssetLoadedCount: 1,
            stillImageAssetMissingCount: 0,
            stillImageAssetDecodedCount: 0,
            stillImageAssetDecodedPixelCount: 0,
            stillImageAssetCompositedCount: 0,
            stillImageAssetCompositedPixelCount: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      compositionStatus: "applied",
      stillImageAssetCount: 1,
      stillImageAssetLoadedCount: 1,
      stillImageAssetDecodedCount: 0,
      stillImageAssetDecodedPixelCount: 0,
      stillImageAssetCompositedCount: 0,
      stillImageAssetCompositedPixelCount: 0
    });
    expect(run.nativeRuntime?.summary).toContain("decoded 0/1");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("requires native runtime still-image proof to include composited pixels", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "applied" as const,
            appliedCount: 1,
            skippedCount: 0,
            stillImageAssetCount: 1,
            stillImageAssetLoadedCount: 1,
            stillImageAssetMissingCount: 0,
            stillImageAssetDecodedCount: 1,
            stillImageAssetDecodedPixelCount: 921_600,
            stillImageAssetCompositedCount: 0,
            stillImageAssetCompositedPixelCount: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      compositionStatus: "applied",
      stillImageAssetDecodedCount: 1,
      stillImageAssetDecodedPixelCount: 921_600,
      stillImageAssetCompositedCount: 0,
      stillImageAssetCompositedPixelCount: 0
    });
    expect(run.nativeRuntime?.summary).toContain("composited 0/1");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("requires iOS native runtime still-image proof to come from App Group assets", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            status: "applied" as const,
            appliedCount: 4,
            skippedCount: 0,
            stillImageAssetCount: 1,
            stillImageAssetLoadedCount: 1,
            stillImageAssetMissingCount: 0,
            stillImageAssetDecodedCount: 1,
            stillImageAssetDecodedPixelCount: 921_600,
            stillImageAssetCompositedCount: 1,
            stillImageAssetCompositedPixelCount: 921_600,
            stillImageAssetAppGroupCount: 0,
            stillImageAssetAppGroupLoadedCount: 0,
            stillImageAssetAppGroupDecodedCount: 0,
            stillImageAssetAppGroupDecodedPixelCount: 0,
            stillImageAssetAppGroupCompositedCount: 0,
            stillImageAssetAppGroupCompositedPixelCount: 0
          }
        }
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      compositionStatus: "applied",
      stillImageAssetCount: 1,
      stillImageAssetLoadedCount: 1,
      stillImageAssetDecodedCount: 1,
      stillImageAssetCompositedCount: 1,
      stillImageAssetAppGroupCount: 0,
      stillImageAssetAppGroupLoadedCount: 0,
      stillImageAssetAppGroupDecodedCount: 0,
      stillImageAssetAppGroupCompositedCount: 0
    });
    expect(run.recommendation).toContain("App Group-copied");
    expect(run.recommendation).toContain("render");
    expect(summary.nativeRuntimeReadyCount).toBe(0);
    expect(summary.nativeRuntimeIosPass).toBe(false);
  });

  it("copies retained quality automation outcomes into validation evidence", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const sessionSummary = createStreamSessionSummary({
      events: [
        {
          id: "quality-live-update",
          at: "2026-06-23T00:00:03.000Z",
          kind: "quality",
          severity: "warn",
          title: "Live quality target lowered",
          message: "Live encoder target will use Balanced."
        }
      ],
      healthSamples: [healthSample(1), healthSample(4)],
      target: { bitrateKbps: 3500, fps: 30 },
      endReason: "stopped",
      endedAt: new Date("2026-06-23T00:00:05.000Z")
    });
    if (!sessionSummary) {
      throw new Error("Expected session summary.");
    }
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health()
      },
      [],
      [],
      [sessionSummary],
      [],
      null,
      connectedChatOptions
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "warn",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.qualityAutomation).toMatchObject({
      status: "pass",
      eventCount: 1,
      liveUpdateCount: 1,
      nextTargetCount: 0,
      failureCount: 0
    });
    expect(run.summary).toContain("Quality automation retained 1 event");
    expect(summary.qualityAutomationRunCount).toBe(1);
    expect(summary.qualityAutomationLiveUpdateCount).toBe(1);
    expect(summary.qualityAutomationFailureCount).toBe(0);
    expect(summary.latestQualityAutomation?.status).toBe("pass");
    expect(summary.runManifest[0]).toMatchObject({
      qualityAutomationStatus: "pass",
      qualityAutomationLiveUpdateCount: 1,
      qualityAutomationNextTargetCount: 0,
      qualityAutomationFailureCount: 0
    });

    const staleRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "warn",
      now: new Date("2026-06-23T00:31:06.000Z")
    });
    expect(staleRun.qualityAutomation).toBeNull();

    const activeDiagnostics = {
      ...diagnostics,
      telemetry: {
        ...diagnostics.telemetry,
        streamStatus: "live" as const
      },
      session: {
        ...diagnostics.session,
        events: [
          {
            id: "previous-session-quality-live-update",
            at: "2026-06-23T00:00:03.000Z",
            kind: "quality" as const,
            severity: "warn" as const,
            title: "Live quality target lowered",
            message: "Previous session encoder target used Balanced."
          }
        ]
      }
    };
    const activeRun = createStreamValidationRun({
      diagnostics: activeDiagnostics,
      devicePlatform: "android",
      result: "warn",
      now: new Date("2026-06-23T00:00:06.000Z")
    });
    expect(activeRun.nativeRuntime).toBeNull();
    expect(activeRun.qualityAutomation).toBeNull();
  });

  it("stores safe native runtime evidence and downgrades passing runs that need review", () => {
    const scene = nativeReadyScene();
    const streamKey = "validation-key";
    const profile = profileWithKey(streamKey);
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30, message: `Publishing ${streamKey}` }),
      nativeRuntime: {
        platform: "android" as const,
        runtimeStatus: "live",
        updatedAt: Date.parse("2026-06-23T00:00:05.000Z"),
        stale: false,
        elapsedSeconds: 5,
        videoFrames: 144,
        encodedBytes: 2_200_000,
        droppedFrames: 1,
        publisher: {
          state: "published",
          publishGeneration: 7,
          currentPublishVideoFrames: 144,
          currentPublishAudioFrames: 240,
          reconnectAttempts: 0,
          sentVideoFrames: 144,
          sentAudioFrames: 240,
          droppedVideoFrames: 1,
          droppedAudioFrames: 0,
          bytesWritten: 2_200_000,
          videoFrameIntervalSampleCount: 119,
          videoFrameIntervalAverageMs: 33.3,
          videoFrameIntervalMaxMs: 42,
          videoFrameIntervalJitterMs: 8.7,
          cacheSize: 120,
          itemsInCache: 64,
          congested: true,
          bitrateAdaptation: {
            status: "reduced" as const,
            initialTargetKbps: 3500,
            requestedTargetKbps: 2500,
            appliedTargetKbps: 2500,
            minimumAppliedKbps: 2500,
            updateCount: 1,
            failureCount: 0,
            lastUpdatedAt: Date.parse("2026-06-23T00:00:04.000Z"),
            controlOwner: "native",
            controllerState: "recovering",
            baselineTargetKbps: 3500,
            effectiveTargetKbps: 2500,
            floorTargetKbps: 1800,
            pendingTargetKbps: 3000,
            automaticReductionCount: 2,
            automaticRestorationCount: 1,
            pressureSampleCount: 8,
            healthySampleCount: 5,
            cooldownRemainingMs: 1200,
            recoveryEligibleInMs: 2800,
            publishGeneration: 4,
            cumulativeReconnectCount: 2,
            lastDecisionAt: Date.parse("2026-06-23T00:00:04.000Z"),
            lastDecisionReason: "Authorization: Bearer nativeValidationDecisionToken12345"
          },
          lastError: ""
        },
        composition: {
          status: "applied" as const,
          appliedCount: 1,
          skippedCount: 0,
          skippedKinds: [],
          message: `Native screen capture ready ${streamKey}`
        },
        message: `Publishing ${streamKey}`
      }
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z"),
      secrets: [streamKey]
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      platform: "android",
      status: "warn",
      publisherState: "published",
      publisherPublishGeneration: 7,
      currentPublishVideoFrames: 144,
      currentPublishAudioFrames: 240,
      congested: true,
      queuedItems: 64,
      cacheSize: 120,
      bitrateAdaptationStatus: "reduced",
      controlOwner: "native",
      controllerState: "recovering",
      baselineTargetKbps: 3500,
      effectiveTargetKbps: 2500,
      floorTargetKbps: 1800,
      pendingTargetKbps: 3000,
      automaticReductionCount: 2,
      automaticRestorationCount: 1,
      pressureSampleCount: 8,
      healthySampleCount: 5,
      cooldownRemainingMs: 1200,
      recoveryEligibleInMs: 2800,
      publishGeneration: 4,
      cumulativeReconnectCount: 2,
      lastDecisionAt: Date.parse("2026-06-23T00:00:04.000Z"),
      lastDecisionReason: "Authorization: Bearer [redacted]",
      initialVideoBitrateKbps: 3500,
      requestedVideoBitrateKbps: 2500,
      appliedVideoBitrateKbps: 2500,
      minimumAppliedVideoBitrateKbps: 2500,
      liveVideoBitrateUpdateCount: 1,
      liveVideoBitrateUpdateFailureCount: 0,
      lastVideoBitrateUpdateAt: Date.parse("2026-06-23T00:00:04.000Z")
    });
    expect(run).toMatchObject({
      nativeRuntimeSessionId: "active:android:2026-06-23T00:00:00.000Z",
      nativeRuntimeSessionStartedAt: "2026-06-23T00:00:00.000Z",
      nativeRuntimeSessionEndedAt: "2026-06-23T00:00:05.000Z"
    });
    expect(JSON.stringify(run)).not.toContain(streamKey);
    expect(JSON.stringify(run)).not.toContain("nativeValidationDecisionToken12345");
    expect(JSON.stringify(run)).not.toContain("Native screen capture ready");
    expect(run.qualityAutomation).toMatchObject({
      status: "pass",
      eventCount: 3,
      liveUpdateCount: 3,
      nextTargetCount: 0,
      failureCount: 0
    });
    expect(run.qualityAutomation?.summary).toContain("Native-owned quality automation");
    expect(run.qualityAutomation?.recommendation).toContain("native-owned bitrate controller");
    expect(summary.nativeRuntimeRunCount).toBe(1);
    expect(summary.nativeRuntimeWarningCount).toBe(1);
    expect(summary.nativeRuntimeFailureCount).toBe(0);
    expect(summary.latestNativeRuntime?.status).toBe("warn");
    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeSessionId: "active:android:2026-06-23T00:00:00.000Z",
      nativeRuntimeSessionStartedAt: "2026-06-23T00:00:00.000Z",
      nativeRuntimeSessionEndedAt: "2026-06-23T00:00:05.000Z",
      nativeRuntimePublisherState: "published",
      nativeRuntimePublisherPublishGeneration: 7,
      nativeRuntimeCurrentPublishVideoFrames: 144,
      nativeRuntimeCurrentPublishAudioFrames: 240,
      nativeRuntimeBitrateAdaptationStatus: "reduced",
      nativeRuntimeControlOwner: "native",
      nativeRuntimeControllerState: "recovering",
      nativeRuntimeBaselineTargetKbps: 3500,
      nativeRuntimeEffectiveTargetKbps: 2500,
      nativeRuntimeFloorTargetKbps: 1800,
      nativeRuntimePendingTargetKbps: 3000,
      nativeRuntimeAutomaticReductionCount: 2,
      nativeRuntimeAutomaticRestorationCount: 1,
      nativeRuntimePressureSampleCount: 8,
      nativeRuntimeHealthySampleCount: 5,
      nativeRuntimeCooldownRemainingMs: 1200,
      nativeRuntimeRecoveryEligibleInMs: 2800,
      nativeRuntimePublishGeneration: 4,
      nativeRuntimeCumulativeReconnectCount: 2,
      nativeRuntimeLastDecisionAt: "2026-06-23T00:00:04.000Z",
      nativeRuntimeLastDecisionReason: "Authorization: Bearer [redacted]",
      nativeRuntimeInitialVideoBitrateKbps: 3500,
      nativeRuntimeRequestedVideoBitrateKbps: 2500,
      nativeRuntimeAppliedVideoBitrateKbps: 2500,
      nativeRuntimeMinimumAppliedVideoBitrateKbps: 2500,
      nativeRuntimeLiveVideoBitrateUpdateCount: 1,
      nativeRuntimeLiveVideoBitrateUpdateFailureCount: 0,
      nativeRuntimeLastVideoBitrateUpdateAt: "2026-06-23T00:00:04.000Z"
    });

    if (!diagnostics.nativeRuntime?.publisher.bitrateAdaptation) {
      throw new Error("Expected native bitrate adaptation telemetry.");
    }
    diagnostics.nativeRuntime.publisher.bitrateAdaptation.failureCount = 2;
    const failedUpdateRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "warn",
      now: new Date("2026-06-23T00:00:01.000Z")
    });
    expect(failedUpdateRun.qualityAutomation).toMatchObject({
      status: "fail",
      eventCount: 5,
      liveUpdateCount: 3,
      failureCount: 2
    });
    expect(failedUpdateRun.qualityAutomation?.recommendation).toContain("native-owned bitrate controller");

    const staleRuntimeRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "warn",
      now: new Date("2026-06-23T00:31:06.000Z")
    });
    expect(staleRuntimeRun.nativeRuntime).toBeNull();
    expect(staleRuntimeRun.qualityAutomation).toBeNull();
  });

  it("does not count disabled face tracking snapshots as retained avatar motion evidence", () => {
    const scene = nativeReadyScene();
    const profile = profileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.faceTracking?.status).toBe("info");
    expect(summary.faceTrackingRunCount).toBe(0);
    expect(summary.faceTrackingReadyCount).toBe(0);
    expect(summary.faceTrackingWarningCount).toBe(0);
    expect(summary.latestFaceTracking).toBeNull();
  });

  it("stores platform dashboard evidence and downgrades unhealthy passing runs", () => {
    const scene = nativeReadyScene();
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      platformPublishing: {
        ...createDefaultStudioProfile().platformPublishing,
        youtubeBroadcastId: "broadcast-1",
        youtubeStreamId: "stream-1",
        youtubeBroadcastBoundStreamId: "stream-1",
        youtubeBroadcastStatus: "testing",
        youtubeBroadcastPrivacyStatus: "private" as const,
        youtubeStreamStatus: "active",
        youtubeStreamHealthStatus: "ok",
        youtubeStreamHealthIssues: ["warning: bitrateLow: Video output low"]
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.platformPublishing).toMatchObject({
      platform: "youtube-live",
      status: "warn",
      youtube: {
        hasBroadcastId: true,
        hasStreamId: true,
        broadcastStatus: "testing",
        boundStreamId: "stream-1",
        broadcastPrivacyStatus: "private",
        streamStatus: "active",
        healthStatus: "ok",
        healthIssueCount: 1
      }
    });
    expect(run.summary).toContain("YouTube dashboard");
    expect(summary.platformPublishingRunCount).toBe(1);
    expect(summary.platformPublishingWarningCount).toBe(1);
    expect(summary.platformPublishingFailureCount).toBe(0);
    expect(summary.platformIngestRunCount).toBe(1);
    expect(summary.platformIngestReadyCount).toBe(0);
    expect(summary.platformIngestWarningCount).toBe(1);
    expect(summary.latestPlatformPublishing?.status).toBe("warn");
  });

  it("retains Twitch channel metadata in platform dashboard manifest evidence", () => {
    const scene = nativeReadyScene();
    const baseProfile = applyDestinationPreset(commercialProfileWithKey("validation-key"), "twitch-auto");
    const profile = {
      ...baseProfile,
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Art",
        twitchCategoryId: "509660",
        twitchLanguage: "ja",
        twitchChannelTitle: "App title",
        twitchChannelCategory: "Art",
        twitchChannelCategoryId: "509660",
        twitchChannelLanguage: "ja",
        twitchLiveStatus: "live",
        twitchViewerCount: 12,
        twitchStartedAt: "2026-06-22T12:00:00.000Z",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(summary.runManifest[0]).toMatchObject({
      platformPublishingPlatform: "twitch",
      platformPublishingStatus: "pass",
      platformPublishingTwitchLiveStatus: "live",
      platformPublishingTwitchStartedAt: "2026-06-22T12:00:00.000Z",
      platformPublishingTwitchHasCategoryId: true,
      platformPublishingTwitchChannelTitle: "App title",
      platformPublishingTwitchChannelCategory: "Art",
      platformPublishingTwitchChannelCategoryId: "509660",
      platformPublishingTwitchChannelLanguage: "ja",
      platformPublishingTwitchViewerCount: 12
    });
  });

  it("requires fresh platform dashboard evidence before a validation run can pass", () => {
    const scene = updateSource(nativeReadyScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: nativeReadyAvatarUri,
            motion: defaultAvatarMotion({ confidence: 0.9, headYaw: 0.08 })
          }
        : source
    );
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      },
      platformPublishing: createDefaultStudioProfile().platformPublishing
    };
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: nativeMonitorRuntime("ios")
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      {
        status: "tracking",
        yaw: 0.1,
        pitch: 0,
        roll: 0,
        mouthOpen: 0.4,
        blink: 0,
        smile: 0.2,
        browRaise: 0.1,
        confidence: 0.92,
        faceLandmarkConfidence: 0.82,
        expression: "neutral",
        lastFrameAt: Date.parse("2026-06-23T00:00:00.000Z")
      },
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.platformPublishing?.status).toBe("info");
    expect(run.platformPublishingFreshness).toMatchObject({
      status: "missing",
      platformLabel: "YouTube"
    });
    expect(run.recommendation).toContain("Refresh YouTube status");
    expect(summary.platformPublishingRunCount).toBe(0);
    expect(summary.platformPublishingReadyCount).toBe(0);
    expect(summary.platformPublishingFreshnessWarningCount).toBe(1);
    expect(summary.platformPublishingIosPass).toBe(false);
    expect(summary.platformIngestRunCount).toBe(1);
    expect(summary.platformIngestReadyCount).toBe(0);
    expect(summary.platformIngestIosPass).toBe(false);
    expect(summary.latestPlatformPublishing).toBeNull();
    expect(summary.latestPlatformPublishingFreshness?.status).toBe("missing");
  });

  it("stores face tracking evidence and downgrades unready avatar validation", () => {
    const scene = nativeReadyScene();
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 })
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.faceTracking).toMatchObject({
      status: "warn",
      enabled: true,
      inputMode: "native-camera",
      rigMode: "still-image-2d",
      runtimeStatus: "unavailable",
      visibleAvatarCount: 1,
      preparedPngTuberCount: 1,
      visibleVrmCount: 0,
      nativeVrmRendererReady: false
    });
    expect(run.summary).toContain("Native face tracking has not reported runtime status yet");
    expect(run.recommendation).toContain("Open this scene");
    expect(summary.faceTrackingRunCount).toBe(1);
    expect(summary.faceTrackingWarningCount).toBe(1);
    expect(summary.faceTrackingReadyCount).toBe(0);
    expect(summary.latestFaceTracking?.status).toBe("warn");
  });

  it("tracks iOS and Android face tracking coverage from retained passing runs", () => {
    const scene = updateSource(nativeReadyScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: nativeReadyAvatarUri,
            motion: defaultAvatarMotion({ confidence: 0.9, headYaw: 0.12 })
          }
        : source
    );
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const faceTrackingRuntime = {
      status: "tracking" as const,
      yaw: 0.1,
      pitch: 0,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.2,
      browRaise: 0.1,
      confidence: 0.92,
      faceLandmarkConfidence: 0.82,
      expression: "neutral" as const,
      lastFrameAt: Date.parse("2026-06-23T00:00:00.000Z")
    };
    const diagnosticsFor = (platform: "ios" | "android") => createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: nativeMonitorRuntime(platform)
      },
      [],
      stableMonitorSamples(),
      [spokenChatSessionSummary()],
      [],
      faceTrackingRuntime,
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );
    const iosRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("ios"),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const androidRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("android"),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });

    const summary = summarizeStreamValidationEvidence([androidRun, iosRun], { now: validationNow });

    expect(iosRun.faceTracking?.status).toBe("pass");
    expect(androidRun.faceTracking?.status).toBe("pass");
    expect(summary.faceTrackingIosPass).toBe(true);
    expect(summary.faceTrackingAndroidPass).toBe(true);
    expect(summary.faceTrackingReadyCount).toBe(2);
    expect(summary.latestFaceTracking?.runtimeStatus).toBe("tracking");
    expect(summary.runManifest.find((run) => run.devicePlatform === "ios")).toMatchObject({
      nativeRuntimePlatform: "ios",
      nativeRuntimeStatus: "pass",
      nativeRuntimeContinuityStatus: "healthy",
      nativeRuntimeVideoStallCount: 0,
      nativeRuntimeAudioStallCount: 0,
      nativeRuntimeMaxVideoStallDurationMs: 0,
      nativeRuntimeMaxAudioStallDurationMs: 0,
      nativeRuntimeVideoEncoderBackend: "videotoolbox-h264",
      nativeRuntimeAudioEncoderBackend: "audiotoolbox-aac",
      requestedVideoWidth: 1280,
      requestedVideoHeight: 720,
      requestedVideoFps: 30,
      nativeRuntimeEncoderProbeStatus: "pass",
      nativeRuntimeEncoderProbeActiveEncoderInstancesVerified: true,
      nativeRuntimeEncoderProbeVideoEncodedOutputCount: 120,
      nativeRuntimeEncoderProbeAudioEncodedOutputCount: 190,
      nativeRuntimeEncoderProbeVideoConfigured: true,
      nativeRuntimeEncoderProbeAudioConfigured: true,
      nativeRuntimeEncoderProbeVideoWidth: 1280,
      nativeRuntimeEncoderProbeVideoHeight: 720,
      nativeRuntimeEncoderProbeVideoFps: 30,
      nativeRuntimeEncoderProbeMatchesRequestedOutput: true,
      nativeRuntimeCompositionStatus: "applied",
      nativeRuntimeCompositionAppliedCount: 4,
      nativeRuntimeCompositionAppliedKinds: ["caption", "chat", "pngtuber", "text"],
      nativeRuntimeCompositionSkippedCount: 0,
      nativeRuntimeCompositionSkippedKinds: [],
      nativeRuntimeSentVideoFrames: 120,
      nativeRuntimeSentAudioFrames: 190,
      nativeRuntimeBytesWritten: 2_200_000,
      nativeRuntimeCongested: false,
      nativeRuntimeQueuedItems: 0,
      nativeRuntimeCacheSize: 120,
      nativeRuntimeDroppedVideoFrames: 0,
      nativeRuntimeDroppedAudioFrames: 0,
      nativeRuntimeVideoFrameIntervalSampleCount: 119,
      nativeRuntimeVideoFrameIntervalAverageMs: 33.3,
      nativeRuntimeVideoFrameIntervalMaxMs: 42,
      nativeRuntimeVideoFrameIntervalJitterMs: 8.7,
      nativeRuntimeStillImageAssetCount: 1,
      nativeRuntimeStillImageAssetLoadedCount: 1,
      nativeRuntimeStillImageAssetMissingCount: 0,
      nativeRuntimeStillImageAssetDecodedCount: 1,
      nativeRuntimeStillImageAssetDecodedPixelCount: 921_600,
      nativeRuntimeStillImageAssetCompositedCount: 1,
      nativeRuntimeStillImageAssetCompositedPixelCount: 921_600,
      nativeRuntimeStillImageAssetAppGroupCount: 1,
      nativeRuntimeStillImageAssetAppGroupLoadedCount: 1,
      nativeRuntimeStillImageAssetAppGroupDecodedCount: 1,
      nativeRuntimeStillImageAssetAppGroupDecodedPixelCount: 921_600,
      nativeRuntimeStillImageAssetAppGroupCompositedCount: 1,
      nativeRuntimeStillImageAssetAppGroupCompositedPixelCount: 921_600,
      monitorHoldStatus: "pass",
      monitorHoldSampleCount: 181,
      monitorHoldDurationSeconds: 1800,
      monitorHoldStability: "stable",
      monitorHoldDroppedFrameIncrease: 0,
      monitorHoldObservedReconnectAttempts: 0,
      faceTrackingStatus: "pass",
      faceTrackingRuntimeFresh: true,
      faceTrackingFaceLandmarkConfidence: 0.82,
      faceTrackingFaceLandmarkReady: true,
      faceTrackingPreparedPngTuberCount: 1,
      faceTrackingVisibleVrmCount: 0,
      faceTrackingNativeVrmRendererReady: false,
      faceTrackingActiveMotionCount: 1,
      faceTrackingRigIssueCount: 0,
      faceTrackingRigQualityScore: 100,
      faceTrackingRigQualityGrade: "ready",
      faceTrackingRigPartSeparationScore: 100,
      faceTrackingRigDepthContinuityScore: 100,
      faceTrackingRigSemanticSegmentScore: 100,
      faceTrackingRigEyeMouthSegmentScore: 100,
      faceTrackingRigHorizontalAnchorScore: 100,
      faceTrackingRigHighFidelityScore: 100,
      faceTrackingRigHighFidelityGrade: "ready"
    });
    expect(summary.runManifest.find((run) => run.devicePlatform === "ios")?.faceTrackingLandmarkMotionScale).toBeCloseTo(
      0.892,
      3
    );
    expect(summary.runManifest.find((run) => run.devicePlatform === "ios")?.faceTrackingFaceControlScale).toBeCloseTo(
      0.892,
      3
    );
    expect(summary.audioIosPass).toBe(true);
    expect(summary.audioAndroidPass).toBe(true);
    expect(summary.runManifest.find((run) => run.devicePlatform === "android")).toMatchObject({
      nativeRuntimeMicCaptureStatus: "capturing",
      nativeRuntimeMicCaptureBackend: "android-audiorecord-microphone",
      nativeRuntimeMicCaptureSampleRate: 44_100,
      nativeRuntimeMicCaptureFallbackFrames: 882,
      nativeRuntimeMicCaptureLifecycleEventCount: 2,
      nativeRuntimeMicCaptureRouteChangeCount: 1,
      nativeRuntimeMicCaptureInterruptionCount: 1,
      nativeRuntimeMicCaptureRecoveryCount: 1,
      nativeRuntimeMicCaptureRecoveryFailureCount: 0,
      nativeRuntimeMicCaptureUnrecoveredEventCount: 0,
      nativeRuntimeMicCaptureLastRecoveryReason: "capture-unsilenced",
      nativeRuntimeMicCaptureLastRecoveryAt: Date.parse("2026-06-23T00:00:03.500Z"),
      nativeRuntimeMicCaptureSuspended: false,
      nativeRuntimePlaybackCaptureLifecycleEventCount: 2,
      nativeRuntimePlaybackCaptureRouteChangeCount: 1,
      nativeRuntimePlaybackCaptureInterruptionCount: 1,
      nativeRuntimePlaybackCaptureRecoveryCount: 1,
      nativeRuntimePlaybackCaptureRecoveryFailureCount: 0,
      nativeRuntimePlaybackCaptureUnrecoveredEventCount: 0,
      nativeRuntimePlaybackCaptureLastRecoveryReason: "route-changed",
      nativeRuntimePlaybackCaptureLastRecoveryAt: Date.parse("2026-06-23T00:00:03.600Z"),
      nativeRuntimePlaybackCaptureSuspended: false
    });
    expect(summary.runManifest.find((run) => run.devicePlatform === "ios")).toMatchObject({
      audioStatus: "pass",
      audioMonitorHeadphonesOnly: true,
      audioNativeMonitorRunning: true,
      audioNativeMonitorHeadphonesConnected: true,
      audioNativeMonitorWrittenFrames: 24576,
      audioNativeMonitorDroppedFrames: 0,
      audioNativeMonitorWrittenBuffers: 48,
      audioNativeMonitorDroppedBuffers: 0,
      audioMonitorRecoveryCount: 1,
      audioMonitorRecoveryFailureCount: 0,
      audioMonitorLastRecoveryReason: "route-changed",
      audioMonitorSuspended: false,
      audioMonitorLatencyStatus: "pass",
      audioMonitorLatencyMs: 92,
      audioMonitorLatencyBudgetMs: 180,
      audioMonitorLatencySource: "manual",
      audioMonitorTuningNote: "wired monitor baseline clean"
    });
    expect(summary.chatReadoutIosPass).toBe(true);
    expect(summary.chatReadoutAndroidPass).toBe(true);
    expect(summary.runManifest.find((run) => run.devicePlatform === "ios")).toMatchObject({
      chatReadoutStatus: "pass",
      chatReadoutPlatformChatEnabled: true,
      chatReadoutReaderEnabled: true,
      chatReadoutConnectionPhase: "connected",
      chatReadoutConnectionLabel: "Connected",
      chatReadoutConnectionMessage: "YouTube Live chat is connected.",
      chatReadoutSpokenMessageCount: 1,
      chatReadoutSpeechFailureCount: 0
    });
    expect(summary.platformPublishingReadyCount).toBe(2);
    expect(summary.platformPublishingFreshCount).toBe(2);
    expect(summary.platformPublishingIosPass).toBe(true);
    expect(summary.platformPublishingAndroidPass).toBe(true);
    expect(summary.platformIngestRunCount).toBe(2);
    expect(summary.platformIngestReadyCount).toBe(2);
    expect(summary.platformIngestWarningCount).toBe(0);
    expect(summary.platformIngestFailureCount).toBe(0);
    expect(summary.platformIngestIosPass).toBe(true);
    expect(summary.platformIngestAndroidPass).toBe(true);
    expect(summary.androidPublisherModeAndroidPass).toBe(true);
    expect(summary.runManifest.find((run) => run.devicePlatform === "ios")).toMatchObject({
      platformPublishingPlatform: "youtube-live",
      platformPublishingStatus: "pass",
      platformPublishingFreshnessStatus: "fresh",
      platformPublishingCheckedAt: "2026-06-23T00:00:00.000Z",
      platformPublishingFreshnessAgeMinutes: 0,
      platformPublishingObservedAgeMinutes: 0,
      platformPublishingYoutubeHasBroadcastId: true,
      platformPublishingYoutubeHasStreamId: true,
      platformPublishingYoutubeBroadcastStatus: "live",
      platformPublishingYoutubeBoundStreamId: "stream-1",
      platformPublishingYoutubeBroadcastPrivacyStatus: "private",
      platformPublishingYoutubeStreamStatus: "active",
      platformPublishingYoutubeHealthStatus: "ok",
      platformPublishingYoutubeHealthIssueCount: 0
    });
    expect(summary.status).toBe("ready");

    const inconsistentDashboardRun = {
      ...iosRun,
      platformPublishingFreshness: iosRun.platformPublishingFreshness
        ? { ...iosRun.platformPublishingFreshness, ageMinutes: 10 }
        : null
    };
    const inconsistentSummary = summarizeStreamValidationEvidence([androidRun, inconsistentDashboardRun], { now: validationNow });
    expect(inconsistentSummary.platformPublishingIosPass).toBe(true);
    expect(inconsistentSummary.platformIngestIosPass).toBe(false);
    expect(inconsistentSummary.platformIngestWarningCount).toBe(1);
  });

  it("treats native-rendered VRM avatar motion as retained iOS and Android evidence", () => {
    const scene = nativeReadyVrmScene();
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const faceTrackingRuntime = {
      status: "tracking" as const,
      yaw: 0.16,
      pitch: 0.04,
      roll: 0.02,
      mouthOpen: 0.42,
      blink: 0,
      smile: 0.24,
      browRaise: 0.1,
      confidence: 0.9,
      faceLandmarkConfidence: 0.82,
      expression: "neutral" as const,
      lastFrameAt: Date.parse("2026-06-23T00:00:00.000Z")
    };
    const diagnosticsFor = (platform: "ios" | "android") =>
      createStreamDiagnostics(
        scene,
        profile,
        readiness,
        {
          state: { status: "live" },
          health: health({ bitrateKbps: 3500, fps: 30 }),
          nativeRuntime: nativeVrmMonitorRuntime(platform)
        },
        [],
        stableMonitorSamples(),
        [spokenChatSessionSummary()],
        [],
        faceTrackingRuntime,
        { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
      );
    const iosRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("ios"),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const androidRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("android"),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });

    const summary = summarizeStreamValidationEvidence([androidRun, iosRun], { now: validationNow });

    expect(iosRun.nativeRuntime?.status).toBe("pass");
    expect(androidRun.nativeRuntime?.status).toBe("pass");
    expect(iosRun.nativeRuntime).toMatchObject({
      vrmRenderAttemptCount: 12,
      vrmRenderSuccessCount: 12,
      vrmRenderFailureAttemptCount: 0,
      vrmRenderCoalescedRequestCount: 4,
      vrmLastRenderDurationMs: 18,
      vrmMaxRenderDurationMs: 43,
      vrmLastRenderFailureCode: "none"
    });
    expect(iosRun.monitorHold?.status).toBe("pass");
    expect(iosRun.faceTracking?.status).toBe("pass");
    expect(iosRun.audio?.status).toBe("pass");
    expect(iosRun.chatReadout?.status).toBe("pass");
    expect(iosRun.platformPublishing?.status).toBe("pass");
    expect(iosRun.platformPublishingFreshness?.status).toBe("fresh");
    expect(iosRun.result).toBe("pass");
    expect(androidRun.result).toBe("pass");
    expect(iosRun.faceTracking).toMatchObject({
      status: "pass",
      preparedPngTuberCount: 0,
      visibleVrmCount: 1,
      nativeVrmRendererReady: true,
      activeMotionCount: 1,
      rigQualityScore: 100,
      rigQualityGrade: "ready"
    });
    expect(summary.faceTrackingIosPass).toBe(true);
    expect(summary.faceTrackingAndroidPass).toBe(true);
    expect(summary.nativeRuntimeIosPass).toBe(true);
    expect(summary.nativeRuntimeAndroidPass).toBe(true);
    expect(summary.androidPublisherModeAndroidPass).toBe(true);
    expect(summary.latestFaceTracking).toMatchObject({
      visibleVrmCount: 1,
      nativeVrmRendererReady: true
    });
    expect(summary.runManifest.find((run) => run.devicePlatform === "ios")).toMatchObject({
      nativeRuntimeVrmSourceCount: 1,
      nativeRuntimeVrmRendererStatus: "ready",
      nativeRuntimeVrmRenderedSourceCount: 1,
      nativeRuntimeVrmRenderMissingCount: 0,
      nativeRuntimeVrmRenderAttemptCount: 12,
      nativeRuntimeVrmRenderSuccessCount: 12,
      nativeRuntimeVrmRenderFailureAttemptCount: 0,
      nativeRuntimeVrmRenderCoalescedRequestCount: 4,
      nativeRuntimeVrmLastRenderDurationMs: 18,
      nativeRuntimeVrmMaxRenderDurationMs: 43,
      nativeRuntimeVrmLastRenderFailureCode: "none",
      faceTrackingStatus: "pass",
      faceTrackingPreparedPngTuberCount: 0,
      faceTrackingVisibleVrmCount: 1,
      faceTrackingNativeVrmRendererReady: true,
      faceTrackingActiveMotionCount: 1,
      faceTrackingRigQualityScore: 100,
      faceTrackingRigQualityGrade: "ready",
      faceTrackingRigHighFidelityScore: 100,
      faceTrackingRigHighFidelityGrade: "ready"
    });
    expect(summary.status).toBe("ready");
  });

  it("retains recovered VRM render failures as warning evidence and fingerprints the telemetry", () => {
    const scene = nativeReadyVrmScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const cleanRuntime = nativeVrmMonitorRuntime("ios");
    const recoveredRuntime = {
      ...cleanRuntime,
      composition: {
        ...cleanRuntime.composition,
        vrmRenderSuccessCount: 10,
        vrmRenderFailureAttemptCount: 2,
        vrmLastRenderFailureCode: "renderer-state" as const
      }
    };
    const run = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: recoveredRuntime
      }),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    if (!run.nativeRuntime) {
      throw new Error("Expected recovered VRM runtime evidence.");
    }
    const [defaultTelemetryRun] = normalizeStreamValidationRuns([
      {
        ...run,
        nativeRuntime: {
          ...run.nativeRuntime,
          vrmRenderAttemptCount: 0,
          vrmRenderSuccessCount: 0,
          vrmRenderFailureAttemptCount: 0,
          vrmRenderCoalescedRequestCount: 0,
          vrmLastRenderDurationMs: 0,
          vrmMaxRenderDurationMs: 0,
          vrmLastRenderFailureCode: "none"
        }
      }
    ]);
    if (!defaultTelemetryRun) {
      throw new Error("Expected default VRM telemetry comparison evidence.");
    }
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.result).toBe("warn");
    expect(run.nativeRuntime).toMatchObject({
      status: "warn",
      vrmRenderAttemptCount: 12,
      vrmRenderSuccessCount: 10,
      vrmRenderFailureAttemptCount: 2,
      vrmRenderCoalescedRequestCount: 4,
      vrmLastRenderDurationMs: 18,
      vrmMaxRenderDurationMs: 43,
      vrmLastRenderFailureCode: "renderer-state"
    });
    expect(run.fingerprint).not.toBe(defaultTelemetryRun.fingerprint);
    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeVrmRenderAttemptCount: 12,
      nativeRuntimeVrmRenderSuccessCount: 10,
      nativeRuntimeVrmRenderFailureAttemptCount: 2,
      nativeRuntimeVrmRenderCoalescedRequestCount: 4,
      nativeRuntimeVrmLastRenderDurationMs: 18,
      nativeRuntimeVrmMaxRenderDurationMs: 43,
      nativeRuntimeVrmLastRenderFailureCode: "renderer-state"
    });
  });

  it("does not treat VRM avatar motion as retained evidence with a non-production renderer backend", () => {
    const scene = nativeReadyVrmScene();
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const runtime = nativeVrmMonitorRuntime("ios");
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: {
          ...runtime,
          composition: {
            ...runtime.composition,
            vrmRendererBackend: "native-test"
          }
        }
      },
      [],
      stableMonitorSamples(),
      [spokenChatSessionSummary()],
      [],
      {
        status: "tracking" as const,
        yaw: 0.16,
        pitch: 0.04,
        roll: 0.02,
        mouthOpen: 0.42,
        blink: 0,
        smile: 0.24,
        browRaise: 0.1,
        confidence: 0.9,
        faceLandmarkConfidence: 0.82,
        expression: "neutral" as const,
        lastFrameAt: Date.parse("2026-06-23T00:00:00.000Z")
      },
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );
    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(run.nativeRuntime?.status).toBe("warn");
    expect(run.nativeRuntime?.summary).toContain("needs review");
    expect(run.faceTracking?.nativeVrmRendererReady).toBe(false);
    expect(summary.nativeRuntimeIosPass).toBe(false);
    expect(summary.faceTrackingIosPass).toBe(false);
    expect(summary.runManifest[0]?.nativeRuntimeVrmRendererBackend).toBe("native-test");
  });

  it("does not treat retained face tracking pass as avatar evidence when motion count is zero", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const iosBaseRun = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      }, [], stableMonitorSamples()),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const androidBaseRun = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("android")
      }, [], stableMonitorSamples()),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });
    const iosRun = {
      ...iosBaseRun,
      result: "pass" as const,
      faceTracking: {
        status: "pass" as const,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const,
        runtimeStatus: "tracking" as const,
        runtimeAgeMs: 120,
        runtimeFresh: true,
        faceLandmarkConfidence: 0.82,
        faceLandmarkReady: true,
        landmarkMotionScale: 0.892,
        faceControlScale: 0.892,
        visibleAvatarCount: 1,
        preparedPngTuberCount: 1,
        visibleVrmCount: 0,
        nativeVrmRendererReady: false,
        activeMotionCount: 0,
        rigIssueCount: 0,
        rigIssueSummary: "No still-image rig issues.",
        rigQualityScore: 100,
        rigQualityGrade: "ready" as const,
        rigPartSeparationScore: 100,
        rigDepthContinuityScore: 100,
        rigSemanticSegmentScore: 100,
        rigEyeMouthSegmentScore: 100,
        rigHorizontalAnchorScore: 100,
        rigHighFidelityScore: 100,
        rigHighFidelityGrade: "ready" as const,
        summary: "Legacy pass retained without motion count.",
        recommendation: "Repeat validation."
      }
    };
    const androidRun = {
      ...androidBaseRun,
      result: "pass" as const,
      faceTracking: iosRun.faceTracking
    };

    const summary = summarizeStreamValidationEvidence([androidRun, iosRun], { now: validationNow });

    expect(summary.faceTrackingReadyCount).toBe(0);
    expect(summary.faceTrackingIosPass).toBe(false);
    expect(summary.faceTrackingAndroidPass).toBe(false);
    expect(summary.status).toBe("partial");
    expect(summary.summary).toContain("avatar-motion evidence is incomplete");
  });

  it("does not treat retained avatar-motion evidence as ready when native face landmarks are weak", () => {
    const scene = nativeReadyScene();
    const profile = profileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const baseRun = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      }, [], stableMonitorSamples()),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const run = {
      ...baseRun,
      result: "pass" as const,
      faceTracking: {
        status: "pass" as const,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const,
        runtimeStatus: "tracking" as const,
        runtimeAgeMs: 120,
        runtimeFresh: true,
        faceLandmarkConfidence: 0.42,
        faceLandmarkReady: false,
        landmarkMotionScale: 0.652,
        faceControlScale: 0.652,
        visibleAvatarCount: 1,
        preparedPngTuberCount: 1,
        visibleVrmCount: 0,
        nativeVrmRendererReady: false,
        activeMotionCount: 1,
        rigIssueCount: 0,
        rigIssueSummary: "No still-image rig issues.",
        rigQualityScore: 100,
        rigQualityGrade: "ready" as const,
        rigPartSeparationScore: 100,
        rigDepthContinuityScore: 100,
        rigSemanticSegmentScore: 100,
        rigEyeMouthSegmentScore: 100,
        rigHorizontalAnchorScore: 100,
        rigHighFidelityScore: 100,
        rigHighFidelityGrade: "ready" as const,
        summary: "Avatar motion was retained with weak native landmarks.",
        recommendation: "Improve camera framing."
      }
    };

    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(summary.faceTrackingReadyCount).toBe(0);
    expect(summary.faceTrackingIosPass).toBe(false);
    expect(summary.runManifest[0]?.faceTrackingFaceLandmarkConfidence).toBe(0.42);
    expect(summary.runManifest[0]?.faceTrackingFaceLandmarkReady).toBe(false);
    expect(summary.runManifest[0]?.faceTrackingLandmarkMotionScale).toBeCloseTo(0.652, 3);
    expect(summary.runManifest[0]?.faceTrackingFaceControlScale).toBeCloseTo(0.652, 3);
    expect(summary.status).toBe("partial");
  });

  it("does not count retained avatar-motion evidence as ready when still-image rig issues remain", () => {
    const scene = nativeReadyScene();
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      }
    };
    const readiness = createReadinessReport(scene, profile);
    const baseRun = createStreamValidationRun({
      diagnostics: createStreamDiagnostics(scene, profile, readiness, {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime("ios")
      }, [], stableMonitorSamples()),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const run = {
      ...baseRun,
      result: "pass" as const,
      faceTracking: {
        status: "pass" as const,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const,
        runtimeStatus: "tracking" as const,
        runtimeAgeMs: 120,
        runtimeFresh: true,
        faceLandmarkConfidence: 0.82,
        faceLandmarkReady: true,
        landmarkMotionScale: 0.892,
        faceControlScale: 0.892,
        visibleAvatarCount: 1,
        preparedPngTuberCount: 1,
        visibleVrmCount: 0,
        nativeVrmRendererReady: false,
        activeMotionCount: 1,
        rigIssueCount: 1,
        rigIssueSummary: "1 still-image rig issue: rig lines must be ordered hair < eyes < mouth < shoulders",
        rigQualityScore: 55,
        rigQualityGrade: "blocked" as const,
        rigPartSeparationScore: 55,
        rigDepthContinuityScore: 55,
        rigSemanticSegmentScore: 55,
        rigEyeMouthSegmentScore: 55,
        rigHorizontalAnchorScore: 55,
        rigHighFidelityScore: 55,
        rigHighFidelityGrade: "blocked" as const,
        summary: "Avatar motion was retained with a rig issue.",
        recommendation: "Run Auto rig."
      }
    };

    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(summary.faceTrackingReadyCount).toBe(0);
    expect(summary.faceTrackingIosPass).toBe(false);
    expect(summary.runManifest[0]?.faceTrackingRigIssueCount).toBe(1);
    expect(summary.runManifest[0]?.faceTrackingRigQualityScore).toBe(55);
    expect(summary.runManifest[0]?.faceTrackingRigQualityGrade).toBe("blocked");
    expect(summary.runManifest[0]?.faceTrackingRigHighFidelityScore).toBe(55);
    expect(summary.runManifest[0]?.faceTrackingRigSemanticSegmentScore).toBe(55);
    expect(summary.runManifest[0]?.faceTrackingRigEyeMouthSegmentScore).toBe(55);
    expect(summary.runManifest[0]?.faceTrackingRigHorizontalAnchorScore).toBe(55);
    expect(summary.runManifest[0]?.faceTrackingRigHighFidelityGrade).toBe("blocked");
    expect(summary.status).toBe("partial");
  });

  it("fails validation runs when the native publisher reports a failure", () => {
    const scene = nativeReadyScene();
    const profile = profileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: {
        platform: "ios" as const,
        runtimeStatus: "failed",
        updatedAt: Date.parse("2026-06-23T00:00:05.000Z"),
        stale: false,
        elapsedSeconds: 5,
        videoFrames: 48,
        encodedBytes: 500_000,
        droppedFrames: 0,
        publisher: {
          state: "failed",
          reconnectAttempts: 2,
          sentVideoFrames: 48,
          sentAudioFrames: 90,
          droppedVideoFrames: 0,
          droppedAudioFrames: 1,
          bytesWritten: 500_000,
          videoFrameIntervalSampleCount: 119,
          videoFrameIntervalAverageMs: 33.3,
          videoFrameIntervalMaxMs: 42,
          videoFrameIntervalJitterMs: 8.7,
          cacheSize: 120,
          itemsInCache: 0,
          congested: false,
          lastError: "socket reset while publishing"
        },
        composition: {
          status: "applied" as const,
          appliedCount: 1,
          skippedCount: 0,
          skippedKinds: [],
          message: "Native compositor was ready"
        },
        message: "Publisher failed"
      }
    });

    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(run.result).toBe("fail");
    expect(run.nativeRuntime?.status).toBe("fail");
    expect(run.recommendation).toContain("native runtime");
    expect(JSON.stringify(run)).not.toContain("socket reset");
  });

  it("normalizes, deduplicates, and retains newest validation runs first", () => {
    const scene = nativeReadyScene();
    const profile = profileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });
    const firstRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "warn",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const secondRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "android",
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });

    const runs = appendStreamValidationRun(appendStreamValidationRun([firstRun], secondRun), secondRun);

    expect(runs.map((run) => run.id)).toEqual([secondRun.id, firstRun.id]);
    expect(mergeStreamValidationRuns([secondRun], [secondRun, firstRun]).map((run) => run.id)).toEqual([secondRun.id, firstRun.id]);
    expect(normalizeStreamValidationRuns([{ ...firstRun, devicePlatform: "windows" }, secondRun]).map((run) => run.id)).toEqual([
      secondRun.id
    ]);
  });

  it("summarizes physical platform coverage for release-candidate evidence", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnosticsFor = (platform: "ios" | "android") => createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime(platform)
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );
    const iosRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("ios"),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const androidRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("android"),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });

    const partial = summarizeStreamValidationEvidence([iosRun], { now: validationNow });
    const ready = summarizeStreamValidationEvidence([androidRun, iosRun], { now: validationNow });

    expect(partial.status).toBe("partial");
    expect(partial.iosPass).toBe(true);
    expect(partial.androidPass).toBe(false);
    expect(ready.status).toBe("partial");
    expect(ready.eligibleRunCount).toBe(2);
    expect(ready.staleRunCount).toBe(0);
    expect(ready.consistentAppBuild).toBe("-");
    expect(ready.summary).toContain("avatar-motion evidence is incomplete");
    expect(ready.recommendation).toContain("native camera tracking");
    expect(ready.passedTargetPlatforms).toEqual(["YouTube Live"]);
  });

  it("does not keep target platform passing after a newer failed run", () => {
    const scene = nativeReadyScene();
    const profile = profileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "idle" },
      health: health()
    });
    const passedRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const failedRun = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      result: "fail",
      now: new Date("2026-06-23T00:01:00.000Z")
    });

    const summary = summarizeStreamValidationEvidence([passedRun, failedRun], { now: validationNow });

    expect(summary.status).toBe("failing");
    expect(summary.passedTargetPlatforms).toEqual([]);
    expect(summary.latestRun?.result).toBe("fail");
  });

  it("requires fresh evidence on the same app build before becoming ready", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnosticsFor = (platform: "ios" | "android") => createStreamDiagnostics(
      scene,
      profile,
      readiness,
      {
        state: { status: "idle" },
        health: health(),
        nativeRuntime: nativeMonitorRuntime(platform)
      },
      [],
      stableMonitorSamples(),
      [],
      [],
      null,
      connectedChatOptions
    );
    const iosRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("ios"),
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      appBuild: "rc-1",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const androidRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("android"),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      appBuild: "rc-2",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });
    const matchingAndroidRun = createStreamValidationRun({
      diagnostics: diagnosticsFor("android"),
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      appBuild: "rc-1",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:30.000Z")
    });
    const stale = summarizeStreamValidationEvidence([matchingAndroidRun, iosRun], {
      now: new Date("2026-07-23T00:00:00.000Z"),
      maxAgeDays: 14
    });
    const mismatch = summarizeStreamValidationEvidence([androidRun, iosRun], { now: validationNow });
    const scopedToRc1 = summarizeStreamValidationEvidence([androidRun, iosRun], {
      now: validationNow,
      requiredAppBuild: "rc-1"
    });
    const ready = summarizeStreamValidationEvidence([matchingAndroidRun, iosRun], { now: validationNow });

    expect(mismatch.status).toBe("partial");
    expect(mismatch.appBuildMismatch).toBe(true);
    expect(mismatch.summary).toContain("app builds do not match");
    expect(scopedToRc1.runManifest.find((item) => item.id === androidRun.id)).toMatchObject({
      appBuild: "rc-2",
      matchesScope: false,
      fresh: true,
      eligible: false
    });
    expect(ready.status).toBe("partial");
    expect(ready.consistentAppBuild).toBe("rc-1");
    expect(ready.summary).toContain("avatar-motion evidence is incomplete");
    expect(stale.status).toBe("stale");
    expect(stale.eligibleRunCount).toBe(0);
    expect(stale.staleRunCount).toBe(2);
  });

  it("marks retained validation runs from a different scene as out of scope", () => {
    const profile = commercialProfileWithKey("validation-key");
    const baseScene = nativeReadyScene();
    const changedScene = updateSource(baseScene, "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            transform: {
              ...source.transform,
              x: source.transform.x + 24
            }
          }
        : source
    );
    const diagnosticsForScene = (scene: typeof baseScene, platform: "ios" | "android") => {
      const readiness = createReadinessReport(scene, profile);
      return createStreamDiagnostics(
        scene,
        profile,
        readiness,
        {
          state: { status: "idle" },
          health: health(),
          nativeRuntime: nativeMonitorRuntime(platform)
        },
        [],
        stableMonitorSamples(),
        [],
        [],
        null,
        connectedChatOptions
      );
    };
    const iosDiagnostics = diagnosticsForScene(baseScene, "ios");
    const androidDiagnostics = diagnosticsForScene(changedScene, "android");
    const iosRun = createStreamValidationRun({
      diagnostics: iosDiagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      appBuild: "rc-1",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    const androidRun = createStreamValidationRun({
      diagnostics: androidDiagnostics,
      devicePlatform: "android",
      ...physicalDeviceMeta("android"),
      appBuild: "rc-1",
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:01:00.000Z")
    });

    const summary = summarizeStreamValidationEvidence([androidRun, iosRun], {
      now: validationNow,
      requiredSceneFingerprint: iosDiagnostics.scene.fingerprint
    });

    expect(iosRun.sceneFingerprint).toBe(iosDiagnostics.scene.fingerprint);
    expect(androidRun.sceneFingerprint).toBe(androidDiagnostics.scene.fingerprint);
    expect(androidRun.sceneFingerprint).not.toBe(iosRun.sceneFingerprint);
    expect(summary.status).toBe("partial");
    expect(summary.requiredSceneFingerprint).toBe(iosDiagnostics.scene.fingerprint);
    expect(summary.runManifest.find((item) => item.id === iosRun.id)).toMatchObject({
      sceneFingerprint: iosRun.sceneFingerprint,
      matchesScope: true,
      eligible: true
    });
    expect(summary.runManifest.find((item) => item.id === androidRun.id)).toMatchObject({
      sceneFingerprint: androidRun.sceneFingerprint,
      matchesScope: false,
      eligible: false
    });
  });

  it("marks retained validation runs for a different output format as out of scope", () => {
    const scene = nativeReadyScene();
    const profile = commercialProfileWithKey("validation-key");
    const readiness = createReadinessReport(scene, profile);
    const diagnostics = createStreamDiagnostics(scene, profile, readiness, {
      state: { status: "live" },
      health: health({ bitrateKbps: 3500, fps: 30 }),
      nativeRuntime: nativeMonitorRuntime("ios")
    });
    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: "ios",
      ...physicalDeviceMeta("ios"),
      appBuild: "rc-1",
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    const summary = summarizeStreamValidationEvidence([run], {
      now: validationNow,
      requiredVideoWidth: 1920,
      requiredVideoHeight: 1080,
      requiredVideoFps: 60
    });

    expect(summary).toMatchObject({
      requiredVideoWidth: 1920,
      requiredVideoHeight: 1080,
      requiredVideoFps: 60,
      eligibleRunCount: 0
    });
    expect(summary.runManifest[0]).toMatchObject({
      requestedVideoWidth: 1280,
      requestedVideoHeight: 720,
      requestedVideoFps: 30,
      matchesScope: false,
      eligible: false
    });
  });
});

describe("live2d renderer release proof in validation evidence", () => {
  const live2dRecommendation =
    "Repeat validation after the licensed native Cubism renderer verifies its SDK, loads every Live2D model, applies pose data, and reports non-zero rendered pixels.";
  type Composition = NonNullable<
    NonNullable<Parameters<typeof createDomainStreamDiagnostics>[3]>["nativeRuntime"]
  >["composition"];

  const releaseLive2D = (platform: "ios" | "android"): Partial<Composition> => ({
    live2dSourceCount: 1,
    live2dPosePayloadCount: 1,
    live2dActivePoseCount: 1,
    live2dMissingPoseCount: 0,
    live2dRuntimeStatuses: ["active"],
    live2dRendererStatus: "ready",
    live2dRendererBackend: platform === "ios" ? "cubism-native-metal" : "cubism-native-opengles",
    live2dSdkAvailable: true,
    live2dSdkCoreVersion: 0x05030000,
    live2dSdkFingerprintVerified: true,
    live2dSdkMode: "release",
    live2dSdkReleaseTrustVerified: true,
    live2dModelLoadedCount: 1,
    live2dRenderedSourceCount: 1,
    live2dRenderMissingCount: 0,
    live2dRenderFailureCount: 0,
    live2dRenderAttemptCount: 120,
    live2dRenderSuccessCount: 120,
    live2dRenderedPixelCount: 921_600,
    live2dPoseAppliedSourceCount: 1
  });

  // Live2D 以外はすべて合格する run (VRM の合格経路に Live2D テレメトリを足す)
  const live2dRun = (platform: "ios" | "android", update: Partial<Composition> = {}) => {
    const scene = nativeReadyVrmScene();
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      }
    };
    const runtime = nativeVrmMonitorRuntime(platform);
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      createReadinessReport(scene, profile),
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime: {
          ...runtime,
          composition: { ...runtime.composition, ...releaseLive2D(platform), ...update }
        }
      },
      [],
      stableMonitorSamples(),
      [spokenChatSessionSummary()],
      [],
      {
        status: "tracking",
        yaw: 0.16,
        pitch: 0.04,
        roll: 0.02,
        mouthOpen: 0.42,
        blink: 0,
        smile: 0.24,
        browRaise: 0.1,
        confidence: 0.9,
        faceLandmarkConfidence: 0.82,
        expression: "neutral",
        lastFrameAt: Date.parse("2026-06-23T00:00:00.000Z")
      },
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );
    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: platform,
      ...physicalDeviceMeta(platform),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    return { run, preview: createStreamValidationNativeRuntimePreview(diagnostics, platform) };
  };

  const nativeRuntimePlatformPass = (platform: "ios" | "android", run: ReturnType<typeof live2dRun>["run"]) => {
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });
    return platform === "ios" ? summary.nativeRuntimeIosPass : summary.nativeRuntimeAndroidPass;
  };

  const expectReleaseProofBaseline = (platform: "ios" | "android") => {
    const { run, preview } = live2dRun(platform);
    expect(run.result).toBe("pass");
    expect(preview.live2dRendererReady).toBe(true);
    expect(nativeRuntimePlatformPass(platform, run)).toBe(true);
  };

  it.each([
    ["ios", undefined],
    ["ios", "unsettled"],
    ["android", undefined],
    ["android", "unsettled"]
  ] as const)(
    "downgrades a run whose live2d snapshot is loading without settled evidence (%s, verdict %s)",
    (platform, verdict) => {
      expectReleaseProofBaseline(platform);

      const { run, preview } = live2dRun(platform, {
        live2dRuntimeStatuses: ["loading"],
        live2dRendererStatus: "loading",
        live2dRenderedSourceCount: 0,
        live2dRenderMissingCount: 1,
        live2dRenderedPixelCount: 0,
        live2dPoseAppliedSourceCount: 0,
        live2dEvidenceVerdict: verdict
      });

      expect(run.result).toBe("warn");
      expect(preview.live2dRendererReady).toBe(false);
    }
  );

  it.each([
    ["ios", "development", false],
    ["ios", "release", false],
    ["android", "development", false],
    ["android", "release", false]
  ] as const)(
    "blocks live2d release proof for development sdk or missing release trust (%s, %s, trust %s)",
    (platform, mode, trust) => {
      expectReleaseProofBaseline(platform);

      const { run, preview } = live2dRun(platform, {
        live2dSdkMode: mode,
        live2dSdkReleaseTrustVerified: trust
      });

      expect(run.result).toBe("warn");
      expect(nativeRuntimePlatformPass(platform, run)).toBe(false);
      expect(preview.recommendation).toBe(live2dRecommendation);
    }
  );

  it.each([
    ["ios", "cubism-native-opengles"],
    ["android", "cubism-native-metal"]
  ] as const)("rejects the other platform's cubism backend (%s, %s)", (platform, backend) => {
    expectReleaseProofBaseline(platform);

    const { run } = live2dRun(platform, { live2dRendererBackend: backend });

    expect(run.result).toBe("warn");
  });

  type Runtime = NonNullable<NonNullable<Parameters<typeof createDomainStreamDiagnostics>[3]>["nativeRuntime"]>;

  // 画面と、その上の可視 Live2D 1 件だけのシーン (PNGTuber / VRM / text / chat なし)
  const live2dOnlyScene = () => {
    const base = createDefaultScene();
    const screenAndAvatar = base.sources
      .filter((source) => source.kind !== "screen" && source.id !== "source-avatar")
      .reduce((scene, source) => setVisibility(scene, source.id, false), base);
    return updateSource(screenAndAvatar, "source-avatar", (source) => {
      const live2d = createSource("live2d");
      if (source.kind !== "pngtuber" || live2d.kind !== "live2d") {
        return source;
      }
      return {
        ...live2d,
        id: source.id,
        name: "Production Live2D",
        visible: true,
        transform: source.transform,
        modelJsonUri: "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/hiyori/hiyori.model3.json",
        motion: { ...source.motion, headYaw: 0.18, mouthDeform: 0.22, confidence: 0.9 }
      };
    });
  };

  const live2dOnlyRuntime = (platform: "ios" | "android", update: Partial<Composition> = {}): Runtime => {
    const runtime = nativeMonitorRuntime(platform);
    return {
      ...runtime,
      composition: {
        ...runtime.composition,
        appliedCount: 1,
        appliedKinds: ["live2d"],
        skippedCount: 0,
        skippedKinds: [],
        stillImageAssetCount: 0,
        stillImageAssetLoadedCount: 0,
        stillImageAssetDecodedCount: 0,
        stillImageAssetDecodedPixelCount: 0,
        stillImageAssetCompositedCount: 0,
        stillImageAssetCompositedPixelCount: 0,
        stillImageAssetAppGroupCount: 0,
        stillImageAssetAppGroupLoadedCount: 0,
        stillImageAssetAppGroupDecodedCount: 0,
        stillImageAssetAppGroupDecodedPixelCount: 0,
        stillImageAssetAppGroupCompositedCount: 0,
        stillImageAssetAppGroupCompositedPixelCount: 0,
        ...releaseLive2D(platform),
        ...update
      }
    };
  };

  const live2dOnlyRun = (platform: "ios" | "android", nativeRuntime: Runtime = live2dOnlyRuntime(platform)) => {
    const scene = live2dOnlyScene();
    const profile = {
      ...commercialProfileWithKey("validation-key"),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const,
        rigMode: "still-image-2d" as const
      }
    };
    const diagnostics = createStreamDiagnostics(
      scene,
      profile,
      createReadinessReport(scene, profile),
      {
        state: { status: "live" },
        health: health({ bitrateKbps: 3500, fps: 30 }),
        nativeRuntime
      },
      [],
      stableMonitorSamples(),
      [spokenChatSessionSummary()],
      [],
      {
        status: "tracking",
        yaw: 0.16,
        pitch: 0.04,
        roll: 0.02,
        mouthOpen: 0.42,
        blink: 0,
        smile: 0.24,
        browRaise: 0.1,
        confidence: 0.9,
        faceLandmarkConfidence: 0.82,
        expression: "neutral",
        lastFrameAt: Date.parse("2026-06-23T00:00:00.000Z")
      },
      { ...connectedChatOptions, now: new Date("2026-06-23T00:00:00.500Z") }
    );
    const run = createStreamValidationRun({
      diagnostics,
      devicePlatform: platform,
      ...physicalDeviceMeta(platform),
      audioMonitorTuning: tunedMonitor,
      result: "pass",
      now: new Date("2026-06-23T00:00:00.000Z")
    });
    return { run, diagnostics };
  };

  const faceTrackingPlatformPass = (platform: "ios" | "android", run: ReturnType<typeof live2dOnlyRun>["run"]) => {
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });
    return platform === "ios" ? summary.faceTrackingIosPass : summary.faceTrackingAndroidPass;
  };

  it("retains ios cubism metal live2d evidence in the run manifest", () => {
    const { run } = live2dOnlyRun("ios");
    const summary = summarizeStreamValidationEvidence([run], { now: validationNow });

    expect(summary.nativeRuntimeIosPass).toBe(true);
    expect(summary.runManifest[0]).toMatchObject({
      nativeRuntimeCompositionAppliedCount: 1,
      nativeRuntimeCompositionSkippedCount: 0,
      nativeRuntimeLive2dSourceCount: 1,
      nativeRuntimeLive2dRendererBackend: "cubism-native-metal",
      nativeRuntimeLive2dRendererStatus: "ready"
    });
  });

  it("passes validation when continuous tracking leaves the latest snapshot loading", () => {
    const tracker = new Live2DRendererEvidenceTracker();
    const readyAt = Date.parse("2026-06-23T00:00:03.000Z");
    const loadingAt = Date.parse("2026-06-23T00:00:04.000Z");
    tracker.accept({ ...live2dOnlyRuntime("ios"), updatedAt: readyAt }, readyAt);
    const accepted = tracker.accept(
      {
        ...live2dOnlyRuntime("ios", {
          live2dRuntimeStatuses: ["loading"],
          live2dRendererStatus: "loading",
          live2dRenderedSourceCount: 0,
          live2dRenderMissingCount: 1,
          live2dRenderedPixelCount: 0,
          live2dPoseAppliedSourceCount: 0,
          live2dRenderAttemptCount: 121
        }),
        updatedAt: loadingAt
      },
      loadingAt
    );
    if (!accepted) {
      throw new Error("Expected the tracker to return a runtime snapshot.");
    }
    expect(accepted.composition.live2dEvidenceVerdict).toBe("settled");

    const { run } = live2dOnlyRun("ios", accepted);

    expect(run.result).toBe("pass");
  });

  it.each(["ios", "android"] as const)(
    "passes avatar motion for a live2d-only scene with release-trusted renderer proof (%s)",
    (platform) => {
      const { run, diagnostics } = live2dOnlyRun(platform);

      expect(diagnostics.faceTracking).toMatchObject({
        status: "pass",
        visiblePngTuberCount: 0,
        visibleVrmCount: 0,
        visibleLive2DCount: 1
      });
      expect(run.result).toBe("pass");
      expect(faceTrackingPlatformPass(platform, run)).toBe(true);
    }
  );

  it.each<[string, Partial<Composition>]>([
    ["a development SDK", { live2dSdkMode: "development" }],
    ["missing release trust", { live2dSdkReleaseTrustVerified: false }],
    ["unsettled evidence", { live2dEvidenceVerdict: "unsettled" }],
    ["a binding-only backend", { live2dRendererBackend: "cubism-native-metal-binding" }]
  ])("keeps avatar motion incomplete for a live2d-only scene without release proof (%s)", (_label, update) => {
    const baseline = live2dOnlyRun("ios");
    expect(baseline.run.result).toBe("pass");
    expect(faceTrackingPlatformPass("ios", baseline.run)).toBe(true);

    const { run } = live2dOnlyRun("ios", live2dOnlyRuntime("ios", update));

    expect(faceTrackingPlatformPass("ios", run)).toBe(false);
    expect(run.result).toBe("warn");
  });

  it.each(["ios", "android"] as const)(
    "downgrades native runtime proof when the compositor skipped a visible live2d source (%s)",
    (platform) => {
      expect(live2dOnlyRun(platform).run.nativeRuntime?.status).toBe("pass");

      const { run } = live2dOnlyRun(
        platform,
        live2dOnlyRuntime(platform, {
          appliedCount: 0,
          appliedKinds: [],
          skippedCount: 1,
          skippedKinds: ["live2d"]
        })
      );

      expect(run.nativeRuntime?.status).toBe("warn");
    }
  );
});
