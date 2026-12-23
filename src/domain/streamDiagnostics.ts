import { type QualityEncoderSettings, getUnappliedQualityEncoderSettings, resolveQualityEncoderSettings } from "./profiles";
import {
  normalizeNativeVoicePitchEngineTelemetry,
  normalizeVoicePitchEngineFailureCount,
  normalizeVoicePitchEngineFallbackReason
} from "./voicePitchEngine";
import {
  broadcastMixerChannels,
  buildPublishUrl,
  getDestinationPreset,
  redactStreamKey,
  type BroadcastMixerProfile,
  type StudioProfile
} from "./profiles";
import {
  createAudioMonitorSafetyStatus,
  createDefaultAudioRouteState,
  normalizeAudioRouteState,
  type AudioMonitorSafetyStatus,
  type AudioRouteState
} from "./audioRoute";
import type { FaceTrackingRuntimeState } from "./faceTracking";
import {
  createFaceTrackingDiagnostics,
  type FaceTrackingDiagnostics
} from "./faceTrackingDiagnostics";
import {
  assessLive2DRendering,
  describeLive2DRendererTelemetry,
  omitUnmanagedLive2DFields,
  safeCompositionMessage,
  safeNativeRuntimeMessage,
  sanitizeLive2DCompositionForExport,
  sanitizeLive2DExportTree,
  withheldLive2DCompositionMessage
} from "./live2dRendererEvidence";
import type { LiveCaptionState } from "./liveCaption";
import {
  createLiveCaptionDiagnostics,
  type LiveCaptionDiagnostics
} from "./liveCaptionDiagnostics";
import {
  createTextOverlayDiagnostics,
  type TextOverlayDiagnostics
} from "./textOverlayDiagnostics";
import { createNativeCompositionReport, type NativeCompositionReport } from "./nativeComposition";
import { formatNativeSceneTransitionMetric } from "./nativeSceneTransition";
import { assessPlatformPublishingFreshness } from "./platformPublishingFreshness";
import type { PublicLaunchChecklist } from "./publicLaunchChecklist";
import {
  assessAndroidPlaybackCapture,
  isProductionNativeAudioEncoderBackend,
  isProductionNativeVideoEncoderBackend,
  isProductionVrmRendererBackend,
  normalizeNativeRuntimeAvSync,
  normalizeNativeRuntimeAudioProcessing,
  type NativeRuntimeAudioProcessing,
  normalizeNativeRuntimeBitrateAdaptation,
  normalizeNativeRuntimeContinuity,
  normalizeNativeVrmRenderFailureCode,
  type NativeRuntimeTelemetry
} from "./nativeRuntime";
import type { ReadinessReport } from "./readiness";
import type { SceneDocument } from "./scene";
import { createSceneCompositionFingerprint } from "./sceneFingerprint";
import { redactSensitiveText } from "./sensitiveText";
import {
  redactSecretsFromPersistedValue,
  redactSecretsFromTextPreservingGeneratedFingerprints,
  restoreGeneratedFingerprint
} from "./persistencePrivacy";
import {
  createDefaultStreamRecoveryPolicy,
  createStreamRecoveryStatus,
  formatRecoveryBackoff,
  formatDelay,
  type StreamRecoveryStatus
} from "./streamRecovery";
import {
  createStreamQualityIncidents,
  summarizeStreamQualityIncidents,
  type StreamQualityIncident
} from "./streamQualityIncidents";
import {
  createStreamQualityAdvisor,
  type StreamQualityAdvisorRecommendation
} from "./streamQualityAdvisor";
import {
  createBroadcastAudioSilenceGuardDiagnostics,
  type BroadcastAudioSilenceGuardDiagnostics
} from "./streamAudioSilenceGuard";
import {
  summarizeStreamHealthHistory,
  type StreamHealthHistorySummary,
  type StreamHealthSample
} from "./streamHealthHistory";
import type { StreamSessionEvent } from "./streamSessionLog";
import { shouldSuppressValidatedLive2DPreviewIssue } from "./streamStartPreflight";
import {
  createStreamSessionHistorySummary,
  type StreamAudioLevelSample,
  type StreamSessionAudioLevelSummary,
  type StreamSessionHistorySummary,
  type StreamSessionSummary
} from "./streamSessionSummary";
import {
  createStreamValidationChecklist,
  type StreamValidationChecklist
} from "./streamValidationChecklist";
import {
  createStreamValidationRunbook,
  type StreamValidationRunbook
} from "./streamValidationRunbook";
import {
  createStreamRehearsalReport,
  type StreamRehearsalReport
} from "./streamRehearsal";
import {
  summarizeStreamValidationEvidence,
  type StreamValidationEvidenceSummary,
  type StreamValidationRun
} from "./streamValidationEvidence";
import type { StreamHealth, StreamStatus } from "./streamState";

export type DiagnosticStatus = "pass" | "warn" | "fail" | "info";

export interface PlatformPublishingDiagnostics {
  platform: StudioProfile["destination"]["platform"];
  status: DiagnosticStatus;
  summary: string;
  recommendation: string;
  youtube: {
    hasBroadcastId: boolean;
    hasStreamId: boolean;
    broadcastStatus: string;
    boundStreamId: string;
    broadcastPrivacyStatus: string;
    streamStatus: string;
    healthStatus: string;
    healthIssueCount: number;
    statusCheckedAt: string;
  } | null;
  twitch: {
    liveStatus: string;
    viewerCount: number;
    hasCategory: boolean;
    hasCategoryId: boolean;
    language: string;
    channelTitle: string;
    channelCategory: string;
    channelCategoryId: string;
    channelLanguage: string;
    startedAt: string;
    statusCheckedAt: string;
  } | null;
}

export interface DiagnosticCheck {
  code: string;
  status: DiagnosticStatus;
  label: string;
  message: string;
}

export interface BroadcastAudioGuardDiagnostics {
  status: DiagnosticStatus;
  nativeProcessedSamples: number;
  nativeCompressedSamples: number;
  nativeCompressedSamplePercent: number;
  nativeMaximumCompressorGainReductionDb: number;
  nativeLimitedSamples: number;
  nativeLimitedSamplePercent: number;
  nativeMeterSampleCount: number;
  nativeClippedSamples: number;
  nativeClippedSamplePercent: number;
  nativeMeterStale: boolean;
  lastSessionPeakLevel: number;
  lastSessionClippedSampleCount: number;
  summary: string;
  recommendation: string;
}

const formatBroadcastPcmClipPercent = (samples: number, clipped: number, roundedPercent: number): string => {
  if (clipped > 0 && roundedPercent === 0) return "<0.01%";
  if (clipped < samples / 100 && roundedPercent >= 1) return "<1%";
  return `${roundedPercent}%`;
};

export const formatBroadcastPcmMeter = (guard: BroadcastAudioGuardDiagnostics): string => {
  if (guard.nativeMeterSampleCount <= 0) return "unmeasured / clip n/a";
  if (guard.nativeMeterStale) return "stale / clip n/a";
  return `fresh / clip ${formatBroadcastPcmClipPercent(guard.nativeMeterSampleCount, guard.nativeClippedSamples, guard.nativeClippedSamplePercent)}`;
};

export interface StreamDiagnostics {
  summary: string;
  status: DiagnosticStatus;
  target: {
    platform: string;
    presetName: string;
    protocol: string;
    androidPublisherMode: StudioProfile["androidPublisherMode"];
    host: string;
    application: string;
    publishUrlPreview: string;
    streamKeyPreview: string;
    secureTransport: boolean;
  };
  quality: {
    resolution: string;
    width: number;
    height: number;
    fps: number;
    targetVideoBitrateKbps: number;
    encoderSettings: QualityEncoderSettings;
    encoderSettingsApplied: boolean;
    targetAudioBitrateKbps: number;
    estimatedUploadKbps: number;
  };
  scene: {
    id: string;
    name: string;
    fingerprint: string;
    sourceCount: number;
    visibleSourceCount: number;
  };
  telemetry: {
    enginePlatform: string;
    streamStatus: StreamStatus;
    bitrateKbps: number;
    fps: number;
    droppedFrames: number;
    reconnectAttempts: number;
    elapsedSeconds: number;
    message: string;
  };
  nativeRuntime: NativeRuntimeTelemetry | null;
  recovery: StreamRecoveryStatus & {
    backoffWindow: string;
  };
  qualityIncidents: {
    summary: string;
    incidents: StreamQualityIncident[];
  };
  qualityAdvisor: StreamQualityAdvisorRecommendation;
  faceTracking: FaceTrackingDiagnostics;
  nativeComposition: NativeCompositionReport;
  audio: {
    micEffectsEnabled: boolean;
    presetId: string;
    inputGainDb: number;
    noiseGateDb: number;
    compression: number;
    compressorAdvancedEnabled: boolean;
    compressorThresholdDb: number;
    compressorRatio: number;
    compressorKneeDb: number;
    compressorAttackMs: number;
    compressorReleaseMs: number;
    compressorMakeupGainDb: number;
    eqLowDb: number;
    eqMidDb: number;
    eqHighDb: number;
    voicePitchSemitones: number;
    reverbMix: number;
    duckingEnabled: boolean;
    duckingThresholdDb: number;
    duckingAttenuationDb: number;
    duckingAttackMs: number;
    duckingHoldMs: number;
    duckingReleaseMs: number;
    monitorEnabled: boolean;
    monitorVolume: number;
    monitorHeadphonesOnly: boolean;
    monitorSafety: AudioMonitorSafetyStatus;
    broadcastMixer: BroadcastMixerProfile;
    broadcastMixerSummary: string;
    audioGuard: BroadcastAudioGuardDiagnostics;
    audioSilenceGuard: BroadcastAudioSilenceGuardDiagnostics;
  };
  audioRoute: AudioRouteState;
  chatReadout: {
    platformChatEnabled: boolean;
    readerEnabled: boolean;
    connectionPhase: string;
    connectionLabel: string;
    connectionMessage: string;
  };
  textOverlay: TextOverlayDiagnostics;
  liveCaption: LiveCaptionDiagnostics;
  platformPublishing: PlatformPublishingDiagnostics;
  history: StreamHealthHistorySummary;
  session: {
    events: StreamSessionEvent[];
    summaries: StreamSessionSummary[];
    lastSummary: StreamSessionSummary | null;
    summaryPending: boolean;
    historySummary: StreamSessionHistorySummary;
  };
  validationEvidence: StreamValidationEvidenceSummary;
  validation: StreamValidationChecklist;
  validationRunbook: StreamValidationRunbook;
  rehearsal: StreamRehearsalReport;
  checks: DiagnosticCheck[];
}

export interface StreamDiagnosticReport {
  generatedAt: string;
  app: {
    name: "MobileLiveCaster";
    reportVersion: 2;
  };
  publicLaunchChecklist: PublicLaunchChecklist | null;
  diagnostics: StreamDiagnostics;
}

export interface StreamDiagnosticReportExportOptions {
  secrets?: string[];
}

interface SnapshotLike {
  platform?: string;
  state: {
    status: StreamStatus;
  };
  health: StreamHealth;
  nativeRuntime?: NativeRuntimeTelemetry | null;
}

export interface StreamDiagnosticsOptions {
  now?: number | Date;
  sessionSummaryPending?: boolean;
  sessionMicExpected?: boolean;
  chatReader?: {
    enabled: boolean;
  } | null;
  platformChatConnection?: {
    phase: string;
    label?: string;
    message?: string;
  } | null;
  audioRoute?: AudioRouteState | null;
  audioLevelSamples?: StreamAudioLevelSample[];
  liveCaption?: LiveCaptionState | null;
}

const platformLabels: Record<StudioProfile["destination"]["platform"], string> = {
  custom: "Custom",
  "youtube-live": "YouTube Live",
  twitch: "Twitch"
};

export const createStreamDiagnostics = (
  scene: SceneDocument,
  profile: StudioProfile,
  readiness: ReadinessReport,
  snapshot: SnapshotLike,
  sessionEvents: StreamSessionEvent[] = [],
  healthSamples: StreamHealthSample[] = [],
  sessionSummaries: StreamSessionSummary[] = [],
  validationRuns: StreamValidationRun[] = [],
  faceTrackingRuntime: FaceTrackingRuntimeState | null = null,
  options: StreamDiagnosticsOptions = {}
): StreamDiagnostics => {
  const destination = readiness.sanitizedProfile.destination;
  const quality = readiness.sanitizedProfile.quality;
  const micEffects = readiness.sanitizedProfile.micEffects;
  const broadcastMixer = readiness.sanitizedProfile.broadcastMixer;
  const platformChat = readiness.sanitizedProfile.platformChat;
  const platformChatConnection = options.platformChatConnection ?? null;
  const endpoint = parseEndpoint(destination.serverUrl);
  const redactedEndpoint = {
    host: endpoint.host,
    application: redactEndpointApplication(endpoint.application, destination.streamKey)
  };
  const targetVideoBitrateKbps = quality.videoBitrateKbps;
  const targetAudioBitrateKbps = quality.audioBitrateKbps;
  const estimatedUploadKbps = Math.round((targetVideoBitrateKbps + targetAudioBitrateKbps) * 1.25);
  const sanitizedHealthMessage = redactStreamKeyOccurrences(snapshot.health.message, destination.streamKey);
  const nativeRuntime = sanitizeNativeRuntime(snapshot.nativeRuntime ?? null, destination.streamKey);
  const nowMs = toTimestampMs(options.now ?? Date.now());
  const sanitizedSessionEvents = sessionEvents.map((event) => sanitizeSessionEvent(event, destination.streamKey));
  const sanitizedSessionSummaries = sessionSummaries.map((summary) =>
    sanitizeSessionSummaryRecoveryReasons(summary, destination.streamKey)
  );
  const recoveryPolicy = createDefaultStreamRecoveryPolicy();
  const recoveryStatus = createStreamRecoveryStatus(snapshot, quality, recoveryPolicy);
  const qualityIncidents = createStreamQualityIncidents(snapshot, quality, { now: nowMs });
  const history = summarizeStreamHealthHistory(healthSamples, {
    bitrateKbps: targetVideoBitrateKbps,
    fps: quality.fps
  });
  const qualityAdvisor = createStreamQualityAdvisor({
    quality,
    incidents: qualityIncidents,
    history,
    recovery: recoveryStatus
  });
  const faceTracking = createFaceTrackingDiagnostics(scene, profile, faceTrackingRuntime, {
    now: options.now ?? Date.now(),
    nativeRuntimeComposition: nativeRuntime?.composition ?? null,
    platform: nativeRuntime?.platform ?? null
  });
  const nativeComposition = sanitizeNativeCompositionReport(createNativeCompositionReport(scene), destination.streamKey);
  const platformPublishing = createPlatformPublishingDiagnostics(destination.platform, profile.platformPublishing);
  const audioRoute = normalizeAudioRouteState(options.audioRoute ?? createDefaultAudioRouteState());
  const monitorSafety = createAudioMonitorSafetyStatus(micEffects, audioRoute);
  const audioGuard = createBroadcastAudioGuardDiagnostics(nativeRuntime, sanitizedSessionSummaries[0]?.audioLevel ?? null);
  const audioSilenceGuard = createBroadcastAudioSilenceGuardDiagnostics({
    samples: options.audioLevelSamples ?? [],
    healthSamples,
    broadcastMixer,
    sessionMicExpected: options.sessionMicExpected,
    streamStatus: snapshot.state.status,
    elapsedSeconds: snapshot.health.elapsedSeconds,
    nativeRuntime,
    now: nowMs
  });
  const targetPlatform = platformLabels[destination.platform];
  const sceneFingerprint = createSceneCompositionFingerprint(scene);
  const validationEvidence = summarizeStreamValidationEvidence(validationRuns, {
    now: new Date(nowMs),
    requiredTargetPlatform: targetPlatform,
    requiredTransport: destination.protocol,
    requiredSceneFingerprint: sceneFingerprint,
    requiredVideoWidth: quality.width,
    requiredVideoHeight: quality.height,
    requiredVideoFps: quality.fps
  });
  const effectiveReadiness = createEffectiveReadiness(readiness, faceTracking, validationEvidence);
  const effectiveNativeComposition = createEffectiveNativeComposition(nativeComposition, faceTracking);
  const textOverlay = createTextOverlayDiagnostics(scene, effectiveReadiness, nowMs);
  const liveCaption = createLiveCaptionDiagnostics(scene, options.liveCaption ?? null, nowMs);
  const checks = [
    ...effectiveReadiness.issues.map<DiagnosticCheck>((issue) => ({
      code: `readiness-${issue.code}`,
      status: issue.severity === "error" ? "fail" : "warn",
      label: issue.field,
      message: issue.message
    })),
    createTransportCheck(destination.protocol),
    createEndpointCheck(redactedEndpoint),
    createStreamKeyCheck(destination.streamKey),
    createSceneCheck(scene),
    createEngineStateCheck(snapshot, sanitizedHealthMessage),
    createTelemetryBitrateCheck(snapshot, targetVideoBitrateKbps),
    createTelemetryFpsCheck(snapshot, quality.fps),
    createTelemetryDropsCheck(snapshot),
    createReconnectCheck(snapshot),
    createNativeRuntimeCheck(nativeRuntime),
    createQualityIncidentCheck(qualityIncidents),
    createQualityAdvisorCheck(qualityAdvisor),
    createFaceTrackingCheck(faceTracking),
    createNativeCompositionCheck(effectiveNativeComposition),
    createBroadcastMixerCheck(broadcastMixer),
    createBroadcastAudioGuardCheck(audioGuard),
    createBroadcastAudioSilenceGuardCheck(audioSilenceGuard),
    createAudioRouteCheck(monitorSafety),
    createTextOverlayCheck(textOverlay),
    createLiveCaptionCheck(liveCaption),
    createHistoryCheck(history),
    createRecoveryCheck(recoveryStatus)
  ];
  const status = summaryStatus(checks);
  const sessionHistorySummary = createStreamSessionHistorySummary(sanitizedSessionSummaries);
  const validation = createStreamValidationChecklist({
    readiness: effectiveReadiness,
    diagnosticStatus: status,
    target: {
      platform: targetPlatform,
      protocol: destination.protocol,
      secureTransport: destination.protocol === "rtmps"
    },
    telemetry: {
      streamStatus: snapshot.state.status,
      bitrateKbps: snapshot.health.bitrateKbps,
      fps: snapshot.health.fps,
      droppedFrames: snapshot.health.droppedFrames,
      reconnectAttempts: snapshot.health.reconnectAttempts
    },
    health: {
      sampleCount: history.sampleCount,
      stability: history.stability
    },
    session: {
      eventCount: sanitizedSessionEvents.length,
      summaryCount: sanitizedSessionSummaries.length,
      historySummary: sessionHistorySummary,
      lastOutcome: sanitizedSessionSummaries[0]?.outcome ?? null
    },
    evidence: validationEvidence,
    faceTracking
  });
  const audio = {
    micEffectsEnabled: micEffects.enabled,
    presetId: micEffects.presetId,
    inputGainDb: micEffects.inputGainDb,
    noiseGateDb: micEffects.noiseGateDb,
    compression: micEffects.compression,
    compressorAdvancedEnabled: micEffects.compressorAdvancedEnabled,
    compressorThresholdDb: micEffects.compressorThresholdDb,
    compressorRatio: micEffects.compressorRatio,
    compressorKneeDb: micEffects.compressorKneeDb,
    compressorAttackMs: micEffects.compressorAttackMs,
    compressorReleaseMs: micEffects.compressorReleaseMs,
    compressorMakeupGainDb: micEffects.compressorMakeupGainDb,
    eqLowDb: micEffects.eqLowDb,
    eqMidDb: micEffects.eqMidDb,
    eqHighDb: micEffects.eqHighDb,
    voicePitchSemitones: micEffects.voicePitchSemitones,
    reverbMix: micEffects.reverbMix,
    duckingEnabled: micEffects.duckingEnabled,
    duckingThresholdDb: micEffects.duckingThresholdDb,
    duckingAttenuationDb: micEffects.duckingAttenuationDb,
    duckingAttackMs: micEffects.duckingAttackMs,
    duckingHoldMs: micEffects.duckingHoldMs,
    duckingReleaseMs: micEffects.duckingReleaseMs,
    monitorEnabled: micEffects.monitorEnabled,
    monitorVolume: micEffects.monitorVolume,
    monitorHeadphonesOnly: micEffects.monitorHeadphonesOnly,
    monitorSafety,
    broadcastMixer,
    broadcastMixerSummary: formatBroadcastMixerSummary(broadcastMixer),
    audioGuard,
    audioSilenceGuard
  };
  const chatReadout = {
    platformChatEnabled: platformChat.enabled,
    readerEnabled: options.chatReader?.enabled ?? false,
    connectionPhase: platformChatConnection?.phase ?? (platformChat.enabled ? "idle" : "disabled"),
    connectionLabel: platformChatConnection?.label ?? "",
    connectionMessage: platformChatConnection?.message ?? ""
  };
  const validationRunbook = createStreamValidationRunbook({
    readiness,
    target: {
      platform: targetPlatform,
      protocol: destination.protocol,
      secureTransport: destination.protocol === "rtmps"
    },
    telemetry: {
      streamStatus: snapshot.state.status,
      bitrateKbps: snapshot.health.bitrateKbps,
      fps: snapshot.health.fps,
      droppedFrames: snapshot.health.droppedFrames,
      reconnectAttempts: snapshot.health.reconnectAttempts,
      elapsedSeconds: snapshot.health.elapsedSeconds
    },
    health: history,
    session: {
      summaryCount: sanitizedSessionSummaries.length,
      historySummary: sessionHistorySummary,
      lastOutcome: sanitizedSessionSummaries[0]?.outcome ?? null,
      lastHealth: sanitizedSessionSummaries[0]?.health ?? null
    },
    nativeRuntime,
    nativeComposition: effectiveNativeComposition,
    faceTracking,
    audio,
    chatReadout,
    platformPublishing,
    evidence: validationEvidence
  });
  const rehearsal = createStreamRehearsalReport({
    target: {
      platform: targetPlatform,
      protocol: destination.protocol,
      secureTransport: destination.protocol === "rtmps"
    },
    telemetry: {
      streamStatus: snapshot.state.status,
      bitrateKbps: snapshot.health.bitrateKbps,
      fps: snapshot.health.fps,
      elapsedSeconds: snapshot.health.elapsedSeconds
    },
    validation,
    runbook: validationRunbook,
    evidence: validationEvidence
  });

  return {
    summary: summaryText(status, checks),
    status,
    target: {
      platform: platformLabels[destination.platform],
      presetName: getDestinationPreset(destination.presetId)?.name ?? destination.name,
      protocol: destination.protocol.toUpperCase(),
      androidPublisherMode: readiness.sanitizedProfile.androidPublisherMode,
      host: redactedEndpoint.host || "Invalid endpoint",
      application: redactedEndpoint.application || "-",
      publishUrlPreview: redactPublishUrl(buildPublishUrl(destination), destination.streamKey),
      streamKeyPreview: destination.streamKey ? redactStreamKey(destination.streamKey) : "Not set",
      secureTransport: destination.protocol === "rtmps"
    },
    quality: {
      resolution: `${quality.width}x${quality.height}`,
      width: quality.width,
      height: quality.height,
      fps: quality.fps,
      targetVideoBitrateKbps,
      encoderSettings: resolveQualityEncoderSettings(quality),
      encoderSettingsApplied: !getUnappliedQualityEncoderSettings(quality).length,
      targetAudioBitrateKbps,
      estimatedUploadKbps
    },
    scene: {
      id: scene.id,
      name: scene.name,
      fingerprint: sceneFingerprint,
      sourceCount: scene.sources.length,
      visibleSourceCount: scene.sources.filter((source) => source.visible).length
    },
    telemetry: {
      enginePlatform: snapshot.platform ?? "unknown",
      streamStatus: snapshot.state.status,
      bitrateKbps: snapshot.health.bitrateKbps,
      fps: snapshot.health.fps,
      droppedFrames: snapshot.health.droppedFrames,
      reconnectAttempts: snapshot.health.reconnectAttempts,
      elapsedSeconds: snapshot.health.elapsedSeconds,
      message: sanitizedHealthMessage
    },
    nativeRuntime,
    recovery: {
      ...recoveryStatus,
      backoffWindow: formatRecoveryBackoff(recoveryPolicy)
    },
    qualityIncidents: {
      summary: summarizeStreamQualityIncidents(qualityIncidents),
      incidents: qualityIncidents
    },
    qualityAdvisor,
    faceTracking,
    nativeComposition: effectiveNativeComposition,
    audio,
    audioRoute,
    chatReadout,
    textOverlay,
    liveCaption,
    platformPublishing,
    history,
    session: {
      events: sanitizedSessionEvents,
      summaries: sanitizedSessionSummaries,
      lastSummary: sanitizedSessionSummaries[0] ?? null,
      summaryPending: options.sessionSummaryPending === true,
      historySummary: sessionHistorySummary
    },
    validationEvidence,
    validation,
    validationRunbook,
    rehearsal,
    checks
  };
};

export const createStreamDiagnosticReport = (
  diagnostics: StreamDiagnostics,
  now: Date = new Date(),
  publicLaunchChecklist: PublicLaunchChecklist | null = null
): StreamDiagnosticReport => ({
  generatedAt: now.toISOString(),
  app: {
    name: "MobileLiveCaster",
    reportVersion: 2
  },
  publicLaunchChecklist,
  diagnostics
});

export const serializeStreamDiagnosticReport = (
  report: StreamDiagnosticReport,
  options: StreamDiagnosticReportExportOptions = {}
): string =>
  JSON.stringify(
    sanitizeDiagnosticReportLive2DFields(
      restoreDiagnosticReportExportFields(
        redactSecretsFromPersistedValue(report, options.secrets ?? []),
        report,
        options.secrets ?? []
      )
    ),
    null,
    2
  );

export const formatStreamDiagnosticReport = (
  report: StreamDiagnosticReport,
  options: StreamDiagnosticReportExportOptions = {}
): string => {
  // Session summaries, validation runs and the manifest carry Live2D telemetry; the live composition is bounded per line.
  const diagnostics = {
    ...sanitizeLive2DExportTree(report.diagnostics),
    nativeRuntime: report.diagnostics.nativeRuntime
  };
  const generatedAt = new Date(report.generatedAt);
  const platformPublishingFreshness = assessPlatformPublishingFreshness(diagnostics.platformPublishing, generatedAt);
  const playbackCapture = assessAndroidPlaybackCapture(diagnostics.nativeRuntime?.audioProcessing);
  const formatted = [
    "MobileLiveCaster Diagnostics",
    `Generated: ${report.generatedAt}`,
    `Status: ${diagnostics.status}`,
    `Summary: ${diagnostics.summary}`,
    ...(report.publicLaunchChecklist
      ? [
          "",
          "Public Launch Checklist",
          `- Status: ${report.publicLaunchChecklist.status}`,
          `- Can start: ${report.publicLaunchChecklist.canStart ? "yes" : "no"}`,
          `- Start lock: ${report.publicLaunchChecklist.startLock.applies ? "on" : "off"} / blocked ${report.publicLaunchChecklist.startLock.blocked ? "yes" : "no"}`,
          `- Lock summary: ${report.publicLaunchChecklist.startLock.summary}`,
          `- Lock action: ${report.publicLaunchChecklist.startLock.action}`,
          `- Counts: ${report.publicLaunchChecklist.passCount} pass / ${report.publicLaunchChecklist.warningCount} warn / ${report.publicLaunchChecklist.failCount} fail`,
          `- Summary: ${report.publicLaunchChecklist.summary}`,
          `- Action: ${report.publicLaunchChecklist.primaryAction}`,
          ...report.publicLaunchChecklist.items.map(
            (item) => `- [${item.status.toUpperCase()}] ${item.label}: ${item.detail} Action: ${item.action}`
          )
        ]
      : []),
    "",
    "Target",
    `- Platform: ${diagnostics.target.platform}`,
    `- Preset: ${diagnostics.target.presetName}`,
    `- Protocol: ${diagnostics.target.protocol}`,
    `- Endpoint: ${diagnostics.target.host}/${diagnostics.target.application}`,
    `- Publish URL: ${diagnostics.target.publishUrlPreview}`,
    "",
    "Scene",
    `- Fingerprint: ${diagnostics.scene.fingerprint}`,
    `- Sources: ${diagnostics.scene.sourceCount} total / ${diagnostics.scene.visibleSourceCount} visible`,
    "",
    "Quality",
    `- Resolution: ${diagnostics.quality.resolution}`,
    `- FPS: ${diagnostics.quality.fps}`,
    `- Video bitrate: ${diagnostics.quality.targetVideoBitrateKbps} kbps`,
    `- Audio bitrate: ${diagnostics.quality.targetAudioBitrateKbps} kbps`,
    `- Upload target: ${diagnostics.quality.estimatedUploadKbps} kbps`,
    formatEncoderSettings(diagnostics.quality),
    "",
    "Telemetry",
    `- Engine platform: ${diagnostics.telemetry.enginePlatform}`,
    `- State: ${diagnostics.telemetry.streamStatus}`,
    `- Bitrate: ${diagnostics.telemetry.bitrateKbps} kbps`,
    `- FPS: ${diagnostics.telemetry.fps}`,
    `- Dropped frames: ${diagnostics.telemetry.droppedFrames}`,
    `- Reconnect attempts: ${diagnostics.telemetry.reconnectAttempts}`,
    `- Message: ${diagnostics.telemetry.message || "-"}`,
    "",
    "Native Runtime",
    `- Platform: ${diagnostics.nativeRuntime?.platform ?? "-"}`,
    `- Runtime status: ${diagnostics.nativeRuntime?.runtimeStatus ?? "-"}`,
    `- Publisher: ${diagnostics.nativeRuntime?.publisher.state || "-"} / generation ${diagnostics.nativeRuntime?.publisher.publishGeneration ?? 0} / current media ${diagnostics.nativeRuntime?.publisher.currentPublishVideoFrames ?? 0} video ${diagnostics.nativeRuntime?.publisher.currentPublishAudioFrames ?? 0} audio / cache ${diagnostics.nativeRuntime?.publisher.itemsInCache ?? 0}/${diagnostics.nativeRuntime?.publisher.cacheSize ?? 0} / congested ${diagnostics.nativeRuntime?.publisher.congested ? "yes" : "no"}`,
    `- Encoder fail-closed: terminal ${diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.terminalFailureCount ?? 0} / issued ${diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.terminalFailureIssued ? "yes" : "no"} / consecutive ${diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.videoConsecutiveFailureCount ?? 0} video ${diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.audioConsecutiveFailureCount ?? 0} audio / last ${diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.lastFailureMedia || "-"} ${diagnostics.nativeRuntime?.publisher.encoderFailurePolicy?.lastFailureReason || "-"}`,
    `- Live video bitrate: ${diagnostics.nativeRuntime?.publisher.bitrateAdaptation?.status ?? "unknown"} / initial ${diagnostics.nativeRuntime?.publisher.bitrateAdaptation?.initialTargetKbps ?? 0} kbps / requested ${diagnostics.nativeRuntime?.publisher.bitrateAdaptation?.requestedTargetKbps ?? 0} kbps / applied ${diagnostics.nativeRuntime?.publisher.bitrateAdaptation?.appliedTargetKbps ?? 0} kbps / minimum ${diagnostics.nativeRuntime?.publisher.bitrateAdaptation?.minimumAppliedKbps ?? 0} kbps / updates ${diagnostics.nativeRuntime?.publisher.bitrateAdaptation?.updateCount ?? 0} / failed ${diagnostics.nativeRuntime?.publisher.bitrateAdaptation?.failureCount ?? 0}`,
    `- Adaptive bitrate controller: ${formatNativeBitrateController(diagnostics.nativeRuntime)}`,
    `- Adaptive bitrate samples: ${formatNativeBitrateSamples(diagnostics.nativeRuntime)}`,
    `- Adaptive bitrate last decision: ${formatNativeBitrateLastDecision(diagnostics.nativeRuntime)}`,
    `- Media continuity: ${diagnostics.nativeRuntime?.continuity?.status ?? "unknown"} / current ${diagnostics.nativeRuntime?.continuity?.videoStallDurationMs ?? 0}ms video ${diagnostics.nativeRuntime?.continuity?.audioStallDurationMs ?? 0}ms audio / incidents ${diagnostics.nativeRuntime?.continuity?.videoStallCount ?? 0} video ${diagnostics.nativeRuntime?.continuity?.audioStallCount ?? 0} audio / max ${diagnostics.nativeRuntime?.continuity?.maxVideoStallDurationMs ?? 0}ms video ${diagnostics.nativeRuntime?.continuity?.maxAudioStallDurationMs ?? 0}ms audio`,
    `- A/V sync: ${diagnostics.nativeRuntime?.avSync?.status ?? "unknown"} / skew ${diagnostics.nativeRuntime?.avSync?.skewMs ?? 0}ms / max ${diagnostics.nativeRuntime?.avSync?.maxAbsSkewMs ?? 0}ms / samples ${diagnostics.nativeRuntime?.avSync?.sampleCount ?? 0} / incidents ${diagnostics.nativeRuntime?.avSync?.outOfSyncIncidentCount ?? 0} / critical ${diagnostics.nativeRuntime?.avSync?.criticalIncidentCount ?? 0}`,
    `- Composition: ${diagnostics.nativeRuntime?.composition.status ?? "-"} / ${(diagnostics.nativeRuntime && safeCompositionMessage(diagnostics.nativeRuntime)) || "-"}`,
    `- Scene transition: ${formatNativeSceneTransitionMetric(diagnostics.nativeRuntime?.composition)}`,
    `- Device resources: ${formatNativeDeviceResources(diagnostics.nativeRuntime)}`,
    `- Composition overlays: applied ${diagnostics.nativeRuntime?.composition.appliedCount ?? 0}${formatKinds(diagnostics.nativeRuntime?.composition.appliedKinds)} / skipped ${diagnostics.nativeRuntime?.composition.skippedCount ?? 0}${formatKinds(diagnostics.nativeRuntime?.composition.skippedKinds)}`,
    `- Composition assets: ${diagnostics.nativeRuntime?.composition.stillImageAssetLoadedCount ?? 0}/${diagnostics.nativeRuntime?.composition.stillImageAssetCount ?? 0} loaded / ${diagnostics.nativeRuntime?.composition.stillImageAssetDecodedCount ?? 0} decoded / decoded pixels ${diagnostics.nativeRuntime?.composition.stillImageAssetDecodedPixelCount ?? 0} / ${diagnostics.nativeRuntime?.composition.stillImageAssetCompositedCount ?? 0} composited / composited pixels ${diagnostics.nativeRuntime?.composition.stillImageAssetCompositedPixelCount ?? 0} / runtime ${diagnostics.nativeRuntime?.composition.runtimeCompositorBackend ?? "none"} ${diagnostics.nativeRuntime?.composition.runtimeCompositedFrameCount ?? 0} frames ${diagnostics.nativeRuntime?.composition.runtimeDroppedFrameCount ?? 0} dropped ${diagnostics.nativeRuntime?.composition.runtimeCompositionFailureCount ?? 0} failures live reloads ${diagnostics.nativeRuntime?.composition.liveRenderGraphReloadCount ?? 0} rejected ${diagnostics.nativeRuntime?.composition.liveRenderGraphRejectedUpdateCount ?? 0} / ${diagnostics.nativeRuntime?.composition.stillImageAssetMissingCount ?? 0} missing / app-group ${diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupLoadedCount ?? 0}/${diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupCount ?? 0} loaded / ${diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupDecodedCount ?? 0} decoded / decoded pixels ${diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupDecodedPixelCount ?? 0} / ${diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupCompositedCount ?? 0} composited / composited pixels ${diagnostics.nativeRuntime?.composition.stillImageAssetAppGroupCompositedPixelCount ?? 0}`,
    `- Composition Live2D: ${formatLive2DPoseReport(diagnostics.nativeRuntime)}`,
    `- Composition Live2D renderer: ${formatLive2DRendererReport(diagnostics.nativeRuntime)}`,
    `- Composition VRM: ${diagnostics.nativeRuntime?.composition.vrmActivePoseCount ?? 0}/${diagnostics.nativeRuntime?.composition.vrmSourceCount ?? 0} active / payloads ${diagnostics.nativeRuntime?.composition.vrmPosePayloadCount ?? 0} / missing ${diagnostics.nativeRuntime?.composition.vrmMissingPoseCount ?? 0}`,
    `- Composition VRM renderer: ${diagnostics.nativeRuntime?.composition.vrmRendererStatus ?? ((diagnostics.nativeRuntime?.composition.vrmSourceCount ?? 0) > 0 ? "unavailable" : "-")} / ${diagnostics.nativeRuntime?.composition.vrmRendererBackend ?? "-"} / rendered ${diagnostics.nativeRuntime?.composition.vrmRenderedSourceCount ?? 0}/${diagnostics.nativeRuntime?.composition.vrmSourceCount ?? 0} / models ${diagnostics.nativeRuntime?.composition.vrmModelLoadedCount ?? 0}/${diagnostics.nativeRuntime?.composition.vrmModelUriCount ?? 0} / versions ${(diagnostics.nativeRuntime?.composition.vrmModelVersions ?? []).join("/") || "-"} / bones ${diagnostics.nativeRuntime?.composition.vrmHumanoidBoneCount ?? 0} / expressions ${diagnostics.nativeRuntime?.composition.vrmExpressionCount ?? 0} / primitives ${diagnostics.nativeRuntime?.composition.vrmMeshPrimitiveCount ?? 0} / triangles ${diagnostics.nativeRuntime?.composition.vrmTrianglePrimitiveCount ?? 0} / unsupported modes ${diagnostics.nativeRuntime?.composition.vrmUnsupportedPrimitiveModeCount ?? 0} / skinned ${diagnostics.nativeRuntime?.composition.vrmSkinnedMeshPrimitiveCount ?? 0} / joints ${diagnostics.nativeRuntime?.composition.vrmSkinJointCount ?? 0} / position accessors ${diagnostics.nativeRuntime?.composition.vrmPositionAccessorCount ?? 0} / normals ${diagnostics.nativeRuntime?.composition.vrmNormalAccessorCount ?? 0} / uvs ${diagnostics.nativeRuntime?.composition.vrmTexcoordAccessorCount ?? 0} / vertices ${diagnostics.nativeRuntime?.composition.vrmVertexCount ?? 0} / indices ${diagnostics.nativeRuntime?.composition.vrmIndexCount ?? 0} / bounds ${diagnostics.nativeRuntime?.composition.vrmBoundsAccessorCount ?? 0} / skin attrs ${diagnostics.nativeRuntime?.composition.vrmSkinningAttributePrimitiveCount ?? 0} / morphs ${diagnostics.nativeRuntime?.composition.vrmMorphTargetCount ?? 0} / materials ${diagnostics.nativeRuntime?.composition.vrmMaterialCount ?? 0} / transparent materials ${diagnostics.nativeRuntime?.composition.vrmTransparentMaterialCount ?? 0} / textures ${diagnostics.nativeRuntime?.composition.vrmTextureCount ?? 0} / images ${diagnostics.nativeRuntime?.composition.vrmImageCount ?? 0} / unsupported image mimes ${diagnostics.nativeRuntime?.composition.vrmUnsupportedImageMimeCount ?? 0} / pose bones ${diagnostics.nativeRuntime?.composition.vrmPoseBoneAppliedCount ?? 0}/${diagnostics.nativeRuntime?.composition.vrmPoseBoneCount ?? 0} / pose expressions ${diagnostics.nativeRuntime?.composition.vrmPoseExpressionAppliedCount ?? 0}/${diagnostics.nativeRuntime?.composition.vrmPoseExpressionCount ?? 0} / missing ${diagnostics.nativeRuntime?.composition.vrmRenderMissingCount ?? Math.max(0, (diagnostics.nativeRuntime?.composition.vrmSourceCount ?? 0) - (diagnostics.nativeRuntime?.composition.vrmRenderedSourceCount ?? 0))} / failed ${diagnostics.nativeRuntime?.composition.vrmRenderFailureCount ?? 0} / attempts ${diagnostics.nativeRuntime?.composition.vrmRenderAttemptCount ?? 0} success ${diagnostics.nativeRuntime?.composition.vrmRenderSuccessCount ?? 0} failed ${diagnostics.nativeRuntime?.composition.vrmRenderFailureAttemptCount ?? 0} coalesced ${diagnostics.nativeRuntime?.composition.vrmRenderCoalescedRequestCount ?? 0} / last-max ${diagnostics.nativeRuntime?.composition.vrmLastRenderDurationMs ?? 0}-${diagnostics.nativeRuntime?.composition.vrmMaxRenderDurationMs ?? 0}ms / last failure ${normalizeNativeVrmRenderFailureCode(diagnostics.nativeRuntime?.composition.vrmLastRenderFailureCode)}`,
    `- Native frames: ${diagnostics.nativeRuntime?.videoFrames ?? 0} video / ${diagnostics.nativeRuntime?.publisher.sentAudioFrames ?? 0} audio sent`,
    `- Native encoded bytes: ${diagnostics.nativeRuntime?.encodedBytes ?? 0}`,
    `- Native drops: ${diagnostics.nativeRuntime?.droppedFrames ?? 0} video / ${diagnostics.nativeRuntime?.publisher.droppedAudioFrames ?? 0} audio`,
    `- Stale: ${diagnostics.nativeRuntime?.stale ? "yes" : "no"}`,
    `- Message: ${(diagnostics.nativeRuntime && safeNativeRuntimeMessage(diagnostics.nativeRuntime)) || "-"}`,
    "",
    "Recovery",
    `- Mode: ${diagnostics.recovery.mode}`,
    `- Action: ${diagnostics.recovery.recommendedAction}`,
    `- Remaining attempts: ${diagnostics.recovery.attemptsRemaining}/${diagnostics.recovery.maxAttempts}`,
    `- Backoff: ${diagnostics.recovery.backoffWindow}`,
    `- Next retry: ${diagnostics.recovery.nextRetryDelayMs === null ? "-" : formatDelay(diagnostics.recovery.nextRetryDelayMs)}`,
    `- Message: ${diagnostics.recovery.message}`,
    "",
    "Active Quality Incidents",
    `- Summary: ${diagnostics.qualityIncidents.summary}`,
    ...(diagnostics.qualityIncidents.incidents.length === 0
      ? ["- No active quality incidents."]
      : diagnostics.qualityIncidents.incidents.map(
          (incident) => `- [${incident.severity.toUpperCase()}] ${incident.label}: ${incident.message} Recommendation: ${incident.recommendation}`
        )),
    "",
    "Quality Advisor",
    `- Action: ${diagnostics.qualityAdvisor.action}`,
    `- Severity: ${diagnostics.qualityAdvisor.severity}`,
    `- Summary: ${diagnostics.qualityAdvisor.summary}`,
    `- Reason: ${diagnostics.qualityAdvisor.reason || "-"}`,
    `- Recommendation: ${diagnostics.qualityAdvisor.recommendation}`,
    `- Current target: ${formatAdvisorTarget(diagnostics.qualityAdvisor.currentTarget)}`,
    `- Suggested target: ${diagnostics.qualityAdvisor.suggestedTarget ? formatAdvisorTarget(diagnostics.qualityAdvisor.suggestedTarget) : "-"}`,
    "",
    "Face Tracking",
    `- Status: ${diagnostics.faceTracking.status}`,
    `- Summary: ${diagnostics.faceTracking.summary}`,
    `- Input: ${diagnostics.faceTracking.inputMode}`,
    `- Runtime: ${diagnostics.faceTracking.runtimeStatus}`,
    `- Runtime age: ${diagnostics.faceTracking.runtimeAgeMs === null ? "-" : `${diagnostics.faceTracking.runtimeAgeMs} ms`} / fresh ${diagnostics.faceTracking.runtimeFresh ? "yes" : "no"}`,
    `- Native landmarks: ${Math.round((diagnostics.faceTracking.faceLandmarkConfidence ?? 0) * 100)}% / ready ${diagnostics.faceTracking.faceLandmarkReady ? "yes" : "no"}`,
    `- Motion attenuation: motion ${Math.round(diagnostics.faceTracking.landmarkMotionScale * 100)}% / controls ${Math.round(diagnostics.faceTracking.faceControlScale * 100)}%`,
    `- Rig: ${diagnostics.faceTracking.rigMode}`,
    `- Avatars: ${diagnostics.faceTracking.visibleAvatarCount} visible / ${diagnostics.faceTracking.preparedPngTuberCount} prepared PNGTuber / ${diagnostics.faceTracking.visibleVrmCount} VRM / native VRM renderer ${diagnostics.faceTracking.nativeVrmRendererReady ? "ready" : "not-ready"} / ${diagnostics.faceTracking.activeMotionCount} moving`,
    `- Rig quality: ${diagnostics.faceTracking.rigQualityScore}/100 ${diagnostics.faceTracking.rigQualityGrade}`,
    `- Rig high fidelity: ${diagnostics.faceTracking.rigHighFidelityScore ?? 0}/100 ${diagnostics.faceTracking.rigHighFidelityGrade ?? "blocked"} / parts ${diagnostics.faceTracking.rigPartSeparationScore ?? 0}/100 / depth ${diagnostics.faceTracking.rigDepthContinuityScore ?? 0}/100 / semantic segments ${diagnostics.faceTracking.rigSemanticSegmentScore ?? 0}/100 / eye-mouth segments ${diagnostics.faceTracking.rigEyeMouthSegmentScore ?? 0}/100 / horizontal anchors ${diagnostics.faceTracking.rigHorizontalAnchorScore ?? 0}/100`,
    `- Rig issues: ${diagnostics.faceTracking.rigIssueCount} / ${diagnostics.faceTracking.rigIssueSummary}`,
    `- Recommendation: ${diagnostics.faceTracking.recommendation}`,
    "",
    "Audio Validation",
    `- Mic effects: ${diagnostics.audio.micEffectsEnabled ? "on" : "off"} / preset ${diagnostics.audio.presetId} / gain ${diagnostics.audio.inputGainDb} dB / gate ${diagnostics.audio.noiseGateDb} dB / compression ${diagnostics.audio.compression} / advanced ${diagnostics.audio.compressorAdvancedEnabled ? "on" : "off"} threshold ${diagnostics.audio.compressorThresholdDb} dB ratio ${diagnostics.audio.compressorRatio}:1 knee ${diagnostics.audio.compressorKneeDb} dB attack ${diagnostics.audio.compressorAttackMs} ms release ${diagnostics.audio.compressorReleaseMs} ms makeup ${diagnostics.audio.compressorMakeupGainDb} dB / EQ ${diagnostics.audio.eqLowDb}/${diagnostics.audio.eqMidDb}/${diagnostics.audio.eqHighDb} dB / pitch ${diagnostics.audio.voicePitchSemitones} st / reverb ${diagnostics.audio.reverbMix}`,
    `- Native mic DSP: settings ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsSettingsReported === true ? "reported" : "missing"} / gain ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsInputGainDb ?? 0} dB / gate ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsNoiseGateDb ?? -60} dB / compression ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompression ?? 0} / advanced ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompressorAdvancedEnabled === true ? "on" : "off"} threshold ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompressorThresholdDb ?? -12} dB ratio ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompressorRatio ?? 4}:1 knee ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompressorKneeDb ?? 6} dB attack ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompressorAttackMs ?? 8} ms release ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompressorReleaseMs ?? 120} ms makeup ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsCompressorMakeupGainDb ?? 0} dB / EQ ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsEqLowDb ?? 0}/${diagnostics.nativeRuntime?.audioProcessing?.micEffectsEqMidDb ?? 0}/${diagnostics.nativeRuntime?.audioProcessing?.micEffectsEqHighDb ?? 0} dB / pitch ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsVoicePitchSemitones ?? 0} st / reverb ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsReverbMix ?? 0}`,
    `- Auto duck: ${diagnostics.audio.duckingEnabled ? "on" : "off"} / threshold ${diagnostics.audio.duckingThresholdDb} dB / amount ${diagnostics.audio.duckingAttenuationDb} dB / attack ${diagnostics.audio.duckingAttackMs} ms / hold ${diagnostics.audio.duckingHoldMs} ms / release ${diagnostics.audio.duckingReleaseMs} ms`,
    `- Native auto duck: ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsDuckingSupported === true ? "supported" : "unavailable"} / ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsDuckingBackend ?? "none"} / active ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsDuckingActive === true ? "yes" : "no"} / frames ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsDuckedFrames ?? 0} / gain ${Math.round((diagnostics.nativeRuntime?.audioProcessing?.micEffectsDuckingCurrentGain ?? 1) * 100)}% / max reduction ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsMaximumDuckingReductionDb ?? 0} dB`,
    `- Native mic compressor: ${diagnostics.audio.audioGuard.nativeCompressedSamples}/${diagnostics.audio.audioGuard.nativeProcessedSamples} samples (${diagnostics.audio.audioGuard.nativeCompressedSamplePercent}%) / max gain reduction ${diagnostics.audio.audioGuard.nativeMaximumCompressorGainReductionDb} dB`,
    `- Native mic DSP latency: ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsAlgorithmicLatencyMs ?? 0} ms / warm-up ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsAlignmentWarmupFrames ?? 0} frames / app audio aligned ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsAppAudioAligned === true ? "yes" : "no"} / timestamp adjusted ${diagnostics.nativeRuntime?.audioProcessing?.micEffectsTimestampAdjusted === true ? "yes" : "no"}`,
    ...formatNativeVoicePitchEngineReportLines(diagnostics.nativeRuntime?.audioProcessing),
    `- Broadcast mix: ${diagnostics.audio.broadcastMixerSummary}`,
    `- Peak guard: ${diagnostics.audio.audioGuard.status} / ${diagnostics.audio.audioGuard.summary} Action: ${diagnostics.audio.audioGuard.recommendation}`,
    `- Silence guard: ${diagnostics.audio.audioSilenceGuard.status} / evidence ${diagnostics.audio.audioSilenceGuard.evidenceSource} / ${diagnostics.audio.audioSilenceGuard.summary} Action: ${diagnostics.audio.audioSilenceGuard.recommendation}`,
    `- Native PCM mic: RMS ${Math.round((diagnostics.nativeRuntime?.audioProcessing?.micRmsLevel ?? 0) * 100)}% / peak ${Math.round((diagnostics.nativeRuntime?.audioProcessing?.micPeakLevel ?? 0) * 100)}% / samples ${diagnostics.nativeRuntime?.audioProcessing?.micSampleCount ?? 0} / clipped ${diagnostics.nativeRuntime?.audioProcessing?.micClippedSampleCount ?? 0}`,
    `- Native PCM app: RMS ${Math.round((diagnostics.nativeRuntime?.audioProcessing?.appAudioRmsLevel ?? 0) * 100)}% / peak ${Math.round((diagnostics.nativeRuntime?.audioProcessing?.appAudioPeakLevel ?? 0) * 100)}% / samples ${diagnostics.nativeRuntime?.audioProcessing?.appAudioSampleCount ?? 0} / clipped ${diagnostics.nativeRuntime?.audioProcessing?.appAudioClippedSampleCount ?? 0}`,
    `- Native PCM mix: RMS ${Math.round((diagnostics.nativeRuntime?.audioProcessing?.mixedAudioRmsLevel ?? 0) * 100)}% / peak ${Math.round((diagnostics.nativeRuntime?.audioProcessing?.mixedAudioPeakLevel ?? 0) * 100)}% / samples ${diagnostics.nativeRuntime?.audioProcessing?.mixedAudioSampleCount ?? 0} / clipped ${diagnostics.nativeRuntime?.audioProcessing?.mixedAudioClippedSampleCount ?? 0}`,
    `- Native audio encoder recovery: attempts ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryAttemptCount ?? 0} / recovered ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoverySuccessCount ?? 0} / failed ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryFailureCount ?? 0} / consecutive ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryConsecutiveFailureCount ?? 0} / pending ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryPending === true ? "yes" : "no"} / retry ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryRetryAfterMs ?? 0}ms / suppressed buffers ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoverySuppressedInputBufferCount ?? 0} / dropped input frames ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryDroppedInputFrameCount ?? 0} / discarded queued frames ${diagnostics.nativeRuntime?.audioProcessing?.encoderRecoveryDiscardedQueuedFrameCount ?? 0}`,
    `- Android playback capture: ${playbackCapture.ready ? "ready" : "not-ready"} / ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureStatus ?? "unavailable"} ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureBackend ?? "none"} / ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureSampleRate ?? 0} Hz / ${playbackCapture.durationSeconds.toFixed(1)}s / captured ${diagnostics.nativeRuntime?.audioProcessing?.playbackCapturedFrames ?? 0} / dropped ${diagnostics.nativeRuntime?.audioProcessing?.playbackDroppedFrames ?? 0} (${(playbackCapture.dropRatio * 100).toFixed(2)}%) / underrun ${diagnostics.nativeRuntime?.audioProcessing?.playbackUnderrunFrames ?? 0} (${(playbackCapture.underrunRatio * 100).toFixed(2)}%) / buffered ${diagnostics.nativeRuntime?.audioProcessing?.playbackBufferedFrames ?? 0} frames (${Number.isFinite(playbackCapture.bufferedMs) ? `${Math.round(playbackCapture.bufferedMs)}ms` : "n/a"})`,
    `- Mic capture recovery: events ${diagnostics.nativeRuntime?.audioProcessing?.micCaptureLifecycleEventCount ?? 0} / routes ${diagnostics.nativeRuntime?.audioProcessing?.micCaptureRouteChangeCount ?? 0} / interruptions ${diagnostics.nativeRuntime?.audioProcessing?.micCaptureInterruptionCount ?? 0} / recovered ${diagnostics.nativeRuntime?.audioProcessing?.micCaptureRecoveryCount ?? 0} / failed ${diagnostics.nativeRuntime?.audioProcessing?.micCaptureRecoveryFailureCount ?? 0} / unrecovered ${diagnostics.nativeRuntime?.audioProcessing?.micCaptureUnrecoveredEventCount ?? 0} / suspended ${diagnostics.nativeRuntime?.audioProcessing?.micCaptureSuspended === true ? "yes" : "no"}`,
    `- Playback capture recovery: events ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureLifecycleEventCount ?? 0} / routes ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureRouteChangeCount ?? 0} / interruptions ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureInterruptionCount ?? 0} / recovered ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureRecoveryCount ?? 0} / failed ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureRecoveryFailureCount ?? 0} / unrecovered ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureUnrecoveredEventCount ?? 0} / suspended ${diagnostics.nativeRuntime?.audioProcessing?.playbackCaptureSuspended === true ? "yes" : "no"}`,
    `- Monitor: ${diagnostics.audio.monitorEnabled ? "on" : "off"} / volume ${Math.round(diagnostics.audio.monitorVolume * 100)}% / headphones-only ${diagnostics.audio.monitorHeadphonesOnly ? "yes" : "no"}`,
    `- Monitor route: ${diagnostics.audio.monitorSafety.status} / ${diagnostics.audio.monitorSafety.outputName} / headphones ${diagnostics.audio.monitorSafety.headphonesConnected ? "yes" : "no"} / stale ${diagnostics.audio.monitorSafety.stale ? "yes" : "no"}`,
    `- Route action: ${diagnostics.audio.monitorSafety.recommendation}`,
    "",
    "Chat Readout",
    `- Platform chat: ${diagnostics.chatReadout.platformChatEnabled ? "on" : "off"}`,
    `- Reader: ${diagnostics.chatReadout.readerEnabled ? "on" : "off"}`,
    `- Connection: ${diagnostics.chatReadout.connectionPhase} / ${diagnostics.chatReadout.connectionLabel || "-"} / ${diagnostics.chatReadout.connectionMessage || "-"}`,
    "",
    "Text Overlays",
    `- Status: ${diagnostics.textOverlay.status}`,
    `- Sources: ${diagnostics.textOverlay.renderVisibleSourceCount}/${diagnostics.textOverlay.sourceCount} on program / ${diagnostics.textOverlay.visibleSourceCount} enabled / ${diagnostics.textOverlay.visibleManualSourceCount}/${diagnostics.textOverlay.manualSourceCount} manual / ${diagnostics.textOverlay.visibleRuntimeCaptionSourceCount}/${diagnostics.textOverlay.runtimeCaptionSourceCount} live-caption`,
    `- Timed manual: ${diagnostics.textOverlay.activeTimedManualSourceCount} active / ${diagnostics.textOverlay.queuedTimedManualSourceCount} queued / ${diagnostics.textOverlay.expiredTimedManualSourceCount} expired / ${diagnostics.textOverlay.persistentManualSourceCount} pinned`,
    `- Modes: label ${diagnostics.textOverlay.modeCounts.label} / subtitle ${diagnostics.textOverlay.modeCounts.subtitle} / ticker ${diagnostics.textOverlay.modeCounts.ticker} / caption ${diagnostics.textOverlay.modeCounts.caption}`,
    `- Empty manual: ${diagnostics.textOverlay.emptyVisibleManualSourceCount}`,
    `- Transparent visible: ${diagnostics.textOverlay.transparentVisibleSourceCount}`,
    `- Safety issues: ${diagnostics.textOverlay.sensitiveContentIssueCount} sensitive / ${diagnostics.textOverlay.dominantBackdropIssueCount} dominant backdrop / ${diagnostics.textOverlay.layoutRiskIssueCount} layout risk / ${diagnostics.textOverlay.safeAreaIssueCount} safe area / ${diagnostics.textOverlay.avatarOverlapIssueCount} avatar overlap`,
    `- Summary: ${diagnostics.textOverlay.summary}`,
    `- Action: ${diagnostics.textOverlay.recommendation}`,
    "",
    "Live Captions",
    `- Status: ${diagnostics.liveCaption.status}`,
    `- Enabled: ${diagnostics.liveCaption.enabled ? "yes" : "no"}`,
    `- Recognition: ${diagnostics.liveCaption.recognitionStatus}`,
    `- Sources: ${diagnostics.liveCaption.visibleRuntimeSourceCount}/${diagnostics.liveCaption.runtimeSourceCount} visible`,
    `- Cues: ${diagnostics.liveCaption.finalCueCount} final / ${diagnostics.liveCaption.activeCueCount} active / ${diagnostics.liveCaption.transcriptCount} session transcripts`,
    `- Summary: ${diagnostics.liveCaption.summary}`,
    `- Action: ${diagnostics.liveCaption.recommendation}`,
    "",
    "Native Composition",
    `- Status: ${diagnostics.nativeComposition.status}`,
    `- Coverage: ${diagnostics.nativeComposition.coverage}`,
    `- Summary: ${diagnostics.nativeComposition.summary}`,
    `- Visible sources: ${diagnostics.nativeComposition.visibleSourceCount}`,
    `- Screen sources: ${diagnostics.nativeComposition.screenSourceCount}`,
    `- Preview-only overlays: ${diagnostics.nativeComposition.previewOnlySourceCount}`,
    `- Native overlay detail: total ${diagnostics.nativeComposition.nativeOverlayCount} / still-image ${diagnostics.nativeComposition.stillImageOverlayCount} / text ${diagnostics.nativeComposition.textOverlayCount} / caption ${diagnostics.nativeComposition.captionOverlayCount} / chat ${diagnostics.nativeComposition.chatOverlayCount}`,
    `- Still-image asset issues: ${diagnostics.nativeComposition.assetIssueCount}`,
    `- File-backed asset issues: ${diagnostics.nativeComposition.fileBackedAssetIssueCount}`,
    `- Avatar sources: ${diagnostics.nativeComposition.avatarSourceCount}`,
    `- Next step: ${diagnostics.nativeComposition.recommendedNextStep}`,
    ...(diagnostics.nativeComposition.issues.length === 0
      ? ["- No native composition issues."]
      : diagnostics.nativeComposition.issues.map(
          (issue) => `- [${issue.status.toUpperCase()}] ${issue.sourceKind} ${issue.sourceName}: ${issue.message} Action: ${issue.action}`
        )),
    "",
    "Platform Publishing",
    `- Status: ${diagnostics.platformPublishing.status}`,
    `- Summary: ${diagnostics.platformPublishing.summary}`,
    `- Recommendation: ${diagnostics.platformPublishing.recommendation}`,
    `- Freshness: ${platformPublishingFreshness.status} / ${platformPublishingFreshness.summary}`,
    `- Freshness action: ${platformPublishingFreshness.recommendation}`,
    "",
    "Health History",
    `- Summary: ${diagnostics.history.summary}`,
    `- Samples: ${diagnostics.history.sampleCount}`,
    `- Duration: ${formatDelay(diagnostics.history.durationSeconds * 1000)}`,
    `- Avg bitrate: ${diagnostics.history.averageBitrateKbps} kbps`,
    `- Min bitrate: ${diagnostics.history.minimumBitrateKbps} kbps`,
    `- Avg FPS: ${diagnostics.history.averageFps}`,
    `- Min FPS: ${diagnostics.history.minimumFps}`,
    `- Drop increase: ${diagnostics.history.droppedFrameIncrease}`,
    `- Observed reconnects: ${diagnostics.history.observedReconnectAttempts}`,
    "",
    "Completed Sessions",
    `- History: ${diagnostics.session.historySummary.summary}`,
    `- Clean rate: ${diagnostics.session.historySummary.cleanRate}%`,
    `- Average duration: ${formatDelay(diagnostics.session.historySummary.averageDurationSeconds * 1000)}`,
    `- Platform API: ${diagnostics.session.historySummary.totalPlatformApiEvents} events / ${diagnostics.session.historySummary.totalPlatformApiFailures} failed`,
    `- Chat readout: ${diagnostics.session.historySummary.totalChatEvents} events / ${diagnostics.session.historySummary.totalChatReconnectEvents} reconnects / ${diagnostics.session.historySummary.totalChatReconnectFailures} exhausted`,
    `- Chat speech: ${diagnostics.session.historySummary.totalChatSpeechSpoken} spoken / ${diagnostics.session.historySummary.totalChatSpeechFailures} failed`,
    `- Quality automation: ${diagnostics.session.historySummary.totalQualityEvents} events / ${diagnostics.session.historySummary.totalQualityLiveUpdates} live updates / ${diagnostics.session.historySummary.totalQualityNextTargets} next-start targets / ${diagnostics.session.historySummary.totalQualityUpdateFailures} failed`,
    `- History recommendation: ${diagnostics.session.historySummary.recommendation}`,
    ...(diagnostics.session.lastSummary
      ? [
          `- Last outcome: ${diagnostics.session.lastSummary.outcome}`,
          `- Last duration: ${formatDelay(diagnostics.session.lastSummary.durationSeconds * 1000)}`,
          `- Last summary: ${diagnostics.session.lastSummary.summary}`,
          `- Last audio meter: ${formatSessionAudioLevel(diagnostics.session.lastSummary)}`,
          `- Last platform API: ${diagnostics.session.lastSummary.platformApiEventCount} events / ${diagnostics.session.lastSummary.platformApiFailureCount} failed`,
          `- Last chat readout: ${diagnostics.session.lastSummary.chatEventCount} events / ${diagnostics.session.lastSummary.chatReconnectEventCount} reconnects / ${diagnostics.session.lastSummary.chatReconnectFailureCount} exhausted`,
          `- Last chat speech: ${diagnostics.session.lastSummary.chatSpeechSpokenCount} spoken / ${diagnostics.session.lastSummary.chatSpeechFailureCount} failed`,
          `- Last quality automation: ${diagnostics.session.lastSummary.qualityEventCount} events / ${diagnostics.session.lastSummary.qualityLiveUpdateCount} live updates / ${diagnostics.session.lastSummary.qualityNextTargetCount} next-start targets / ${diagnostics.session.lastSummary.qualityUpdateFailureCount} failed`,
          `- Last native runtime: ${formatSessionNativeRuntime(diagnostics.session.lastSummary)}`,
          `- Recommendation: ${diagnostics.session.lastSummary.recommendation}`,
          `- Stored summaries: ${diagnostics.session.summaries.length}`
        ]
      : ["- No completed session summaries yet."]),
    "",
    "Commercial Validation",
    `- Status: ${diagnostics.validation.status}`,
    `- Summary: ${diagnostics.validation.summary}`,
    `- Next step: ${diagnostics.validation.recommendedNextStep}`,
    `- Counts: ${diagnostics.validation.passCount} pass / ${diagnostics.validation.warningCount} warn / ${diagnostics.validation.failCount} fail / ${diagnostics.validation.pendingCount} pending`,
    `- Evidence: ${diagnostics.validationEvidence.summary}`,
    `- Evidence recommendation: ${diagnostics.validationEvidence.recommendation}`,
    `- Evidence runs: ${diagnostics.validationEvidence.totalRuns} retained / ${diagnostics.validationEvidence.eligibleRunCount} eligible / ${diagnostics.validationEvidence.staleRunCount} stale`,
    `- Evidence fingerprint: ${diagnostics.validationEvidence.fingerprint}`,
    `- Evidence run manifest: ${formatValidationEvidenceRunManifest(diagnostics.validationEvidence.runManifest)}`,
    `- Evidence freshness: ${diagnostics.validationEvidence.latestRunAgeDays === null ? "-" : `${diagnostics.validationEvidence.latestRunAgeDays} days old`} / max ${diagnostics.validationEvidence.maxAgeDays} days`,
    `- Evidence build: ${diagnostics.validationEvidence.consistentAppBuild ?? (diagnostics.validationEvidence.appBuildMismatch ? "mismatch" : "-")}`,
    `- Evidence physical devices: ${diagnostics.validationEvidence.physicalDeviceRunCount} retained / ${diagnostics.validationEvidence.physicalDeviceReadyCount} ready / ${diagnostics.validationEvidence.physicalDeviceWarningCount} warn / ${diagnostics.validationEvidence.physicalDeviceFailureCount} fail / iOS ${diagnostics.validationEvidence.physicalDeviceIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.physicalDeviceAndroidPass ? "pass" : "missing"}`,
    `- Evidence Android publisher mode: ${diagnostics.validationEvidence.androidPublisherModeAndroidPass ? "pass" : "missing"}`,
    `- Evidence monitor hold: ${formatValidationMonitorHold(diagnostics)}`,
    `- Evidence native runtime: ${formatValidationNativeRuntime(diagnostics)}`,
    `- Evidence face tracking: ${formatValidationFaceTracking(diagnostics)}`,
    `- Evidence audio: ${formatValidationAudio(diagnostics)}`,
    `- Evidence chat readout: ${formatValidationChatReadout(diagnostics)}`,
    `- Evidence quality automation: ${formatValidationQualityAutomation(diagnostics)}`,
    `- Evidence platform dashboard: ${formatValidationPlatformPublishing(diagnostics, generatedAt)}`,
    `- Evidence platform ingest: ${formatValidationPlatformIngest(diagnostics)}`,
    `- Runbook: ${diagnostics.validationRunbook.status} / ${diagnostics.validationRunbook.summary}`,
    `- Runbook next: ${diagnostics.validationRunbook.nextAction}`,
    `- Rehearsal score: ${diagnostics.rehearsal.score}/100 grade ${diagnostics.rehearsal.grade} / weak areas ${diagnostics.rehearsal.weakAreaCount}`,
    ...diagnostics.validationRunbook.items.map(
      (item) => `- [${item.status.toUpperCase()}] ${item.title}: ${item.detail} Action: ${item.action}`
    ),
    ...diagnostics.validation.items.map(
      (item) => `- [${item.status.toUpperCase()}] ${item.title}: ${item.detail} Action: ${item.action}`
    ),
    "",
    "Session Events",
    ...(diagnostics.session.events.length === 0
      ? ["- No session events recorded yet."]
      : diagnostics.session.events.map(
          (event) => `- [${event.severity.toUpperCase()}] ${event.at} ${event.title}: ${event.message}`
        )),
    "",
    "Checks",
    ...diagnostics.checks.map((check) => `- [${check.status.toUpperCase()}] ${check.label}: ${check.message}`)
  ].join("\n");

  return restoreDiagnosticEndpointLine(
    redactSecretsFromTextPreservingGeneratedFingerprints(
      formatted,
      [
        diagnostics.scene.fingerprint,
        diagnostics.validationEvidence.fingerprint,
        diagnostics.validationEvidence.requiredSceneFingerprint,
        ...diagnostics.validationEvidence.runManifest.flatMap((run) => [run.fingerprint, run.sceneFingerprint]),
        diagnostics.validationEvidence.latestRun?.fingerprint,
        diagnostics.validationEvidence.latestRun?.sceneFingerprint,
        diagnostics.validationEvidence.latestEligibleRun?.fingerprint,
        diagnostics.validationEvidence.latestEligibleRun?.sceneFingerprint,
        diagnostics.validationEvidence.latestPassingRun?.fingerprint,
        diagnostics.validationEvidence.latestPassingRun?.sceneFingerprint
      ],
      options.secrets ?? []
    ),
    diagnostics.target.host,
    diagnostics.target.application,
    options.secrets ?? []
  );
};

const restoreDiagnosticReportExportFields = (
  redactedReport: StreamDiagnosticReport,
  report: StreamDiagnosticReport,
  secrets: string[]
): StreamDiagnosticReport => {
  const restoredReport: StreamDiagnosticReport = {
    ...redactedReport,
    diagnostics: {
      ...redactedReport.diagnostics,
      scene: {
        ...redactedReport.diagnostics.scene,
        fingerprint: restoreGeneratedFingerprint(
          redactedReport.diagnostics.scene.fingerprint,
          report.diagnostics.scene.fingerprint,
          secrets
        )
      },
      validationEvidence: {
        ...redactedReport.diagnostics.validationEvidence,
        fingerprint: restoreGeneratedFingerprint(
          redactedReport.diagnostics.validationEvidence.fingerprint,
          report.diagnostics.validationEvidence.fingerprint,
          secrets
        ),
        requiredSceneFingerprint: restoreGeneratedFingerprint(
          redactedReport.diagnostics.validationEvidence.requiredSceneFingerprint,
          report.diagnostics.validationEvidence.requiredSceneFingerprint,
          secrets
        ),
        runManifest: restoreDiagnosticValidationManifestFingerprints(
          redactedReport.diagnostics.validationEvidence.runManifest,
          report.diagnostics.validationEvidence.runManifest,
          secrets
        ),
        latestRun: restoreDiagnosticValidationRunFingerprints(
          redactedReport.diagnostics.validationEvidence.latestRun,
          report.diagnostics.validationEvidence.latestRun,
          secrets
        ),
        latestEligibleRun: restoreDiagnosticValidationRunFingerprints(
          redactedReport.diagnostics.validationEvidence.latestEligibleRun,
          report.diagnostics.validationEvidence.latestEligibleRun,
          secrets
        ),
        latestPassingRun: restoreDiagnosticValidationRunFingerprints(
          redactedReport.diagnostics.validationEvidence.latestPassingRun,
          report.diagnostics.validationEvidence.latestPassingRun,
          secrets
        )
      }
    }
  };
  if (!isSafeDiagnosticExportHost(report.diagnostics.target.host, secrets)) {
    return restoredReport;
  }
  return {
    ...restoredReport,
    diagnostics: {
      ...restoredReport.diagnostics,
      target: {
        ...restoredReport.diagnostics.target,
        host: report.diagnostics.target.host
      }
    }
  };
};

// NativeRuntimeComposition holds only primitives and primitive lists. A nested object (for example a reference back to
// an earlier, unsanitized copy of the composition made before export) would carry the raw native message past the
// withholding below, so it is dropped rather than copied.
const keepPrimitiveCompositionFields = <T extends object>(composition: T): T =>
  Object.fromEntries(
    Object.entries(composition).flatMap(([key, item]) =>
      Array.isArray(item)
        ? [[key, item.filter((entry) => entry === null || typeof entry !== "object")]]
        : item !== null && typeof item === "object"
          ? []
          : [[key, item]]
    )
  ) as T;

/** Native runtime copy that is safe to export: Live2D fields bounded and failing Live2D composition messages withheld. */
export const sanitizeNativeRuntimeLive2DForExport = <T extends NativeRuntimeTelemetry | null | undefined>(
  nativeRuntime: T
): T => {
  if (!nativeRuntime) {
    return nativeRuntime;
  }
  // Deep-copy first so cyclic references back to the original runtime or composition (which still carry the
  // unsanitized native message) are dropped instead of surviving inside the shallow copy below.
  const { nativeRuntime: tree } = sanitizeLive2DExportTree({ nativeRuntime });
  const withheld =
    nativeRuntime.composition && tree.composition
      ? withholdAliasedCompositionMessages(omitUnmanagedLive2DFields(tree), nativeRuntime)
      : omitUnmanagedLive2DFields(tree);
  return (
    nativeRuntime.composition && tree.composition
      ? {
          ...withheld,
          composition: {
            ...sanitizeLive2DCompositionForExport(keepPrimitiveCompositionFields(tree.composition)),
            // Assessed on the original telemetry so the withholding decision matches the health check.
            message: safeCompositionMessage(nativeRuntime)
          }
        }
      : withheld
  ) as T;
};

/**
 * Copies of the composition can survive elsewhere in the runtime (for example `runtime.extra = runtime.composition`,
 * which the secret redaction pass turns into an independent copy). Withhold the runtime message and nested messages
 * that repeat the native text or accompany failing or incomplete Live2D telemetry.
 */
const withholdAliasedCompositionMessages = <T extends object>(tree: T, nativeRuntime: NativeRuntimeTelemetry): T => {
  if (!assessLive2DRendering(nativeRuntime).withholdMessage) {
    return tree;
  }
  const rawMessage: unknown = nativeRuntime.composition.message;
  const ancestors = new WeakSet<object>();
  const maxDepth = 64;
  const scrub = (node: unknown, depth: number): unknown => {
    if (node === null || typeof node !== "object") {
      return node;
    }
    if (ancestors.has(node) || depth >= maxDepth) {
      return undefined;
    }
    ancestors.add(node);
    try {
      if (Array.isArray(node)) {
        return node.map((item) => scrub(item, depth + 1));
      }
      const record = node as Record<string, unknown>;
      const scrubbed = Object.fromEntries(Object.entries(record).map(([key, item]) => [key, scrub(item, depth + 1)]));
      if (depth === 0) {
        return { ...scrubbed, message: withheldLive2DCompositionMessage };
      }
      const message = record.message;
      if (typeof message !== "string" || message === withheldLive2DCompositionMessage) {
        return scrubbed;
      }
      const repeatsRawMessage = typeof rawMessage === "string" && rawMessage !== "" && message === rawMessage;
      const failingLive2D =
        Object.keys(record).some((key) => /live2d/i.test(key)) &&
        assessLive2DRendering({
          ...nativeRuntime,
          composition: record as unknown as NativeRuntimeTelemetry["composition"]
        }).withholdMessage;
      return repeatsRawMessage || failingLive2D ? { ...scrubbed, message: withheldLive2DCompositionMessage } : scrubbed;
    } finally {
      ancestors.delete(node);
    }
  };
  return scrub(tree, 0) as T;
};

// Live2D telemetry also reaches the report through session summaries, validation runs and the run manifest.
const sanitizeDiagnosticReportLive2DFields = (report: StreamDiagnosticReport): StreamDiagnosticReport =>
  sanitizeLive2DExportTree({
    ...report,
    diagnostics: {
      ...report.diagnostics,
      nativeRuntime: sanitizeNativeRuntimeLive2DForExport(report.diagnostics.nativeRuntime)
    }
  });

const restoreDiagnosticValidationManifestFingerprints = (
  redactedManifest: StreamDiagnostics["validationEvidence"]["runManifest"],
  originalManifest: StreamDiagnostics["validationEvidence"]["runManifest"],
  secrets: string[]
): StreamDiagnostics["validationEvidence"]["runManifest"] =>
  redactedManifest.map((run, index) => {
    const originalRun = originalManifest[index];
    if (!originalRun) {
      return run;
    }
    return {
      ...run,
      fingerprint: restoreGeneratedFingerprint(run.fingerprint, originalRun.fingerprint, secrets),
      sceneFingerprint: restoreGeneratedFingerprint(run.sceneFingerprint, originalRun.sceneFingerprint, secrets)
    };
  });

const restoreDiagnosticValidationRunFingerprints = (
  redactedRun: StreamDiagnostics["validationEvidence"]["latestRun"],
  originalRun: StreamDiagnostics["validationEvidence"]["latestRun"],
  secrets: string[]
): StreamDiagnostics["validationEvidence"]["latestRun"] => {
  if (!redactedRun || !originalRun) {
    return redactedRun;
  }
  return {
    ...redactedRun,
    fingerprint: restoreGeneratedFingerprint(redactedRun.fingerprint, originalRun.fingerprint, secrets),
    sceneFingerprint: restoreGeneratedFingerprint(redactedRun.sceneFingerprint, originalRun.sceneFingerprint, secrets)
  };
};

const restoreDiagnosticEndpointLine = (text: string, host: string, application: string, secrets: string[]): string => {
  if (!isSafeDiagnosticExportHost(host, secrets) || !isSafeDiagnosticExportApplication(application, secrets)) {
    return text;
  }
  const endpointLine = `- Endpoint: ${host}/${application}`;
  return text
    .split("\n")
    .map((line) => (line.startsWith("- Endpoint: ") ? endpointLine : line))
    .join("\n");
};

const isSafeDiagnosticExportHost = (value: string | null | undefined, secrets: string[]): boolean => {
  const trimmed = value?.trim() ?? "";
  const lower = trimmed.toLowerCase();
  if (!trimmed || !trimmed.includes(".") || !/^[a-z0-9.-]+$/i.test(trimmed) || redactSensitiveText(trimmed) !== trimmed) {
    return false;
  }
  return !secrets.some((secret) => {
    const normalized = secret.trim().toLowerCase();
    return Boolean(normalized) && (lower.includes(normalized) || normalized.includes(lower));
  });
};

const isSafeDiagnosticExportApplication = (value: string, secrets: string[]): boolean => {
  if (redactSensitiveText(value) !== value) {
    return false;
  }
  const lower = value.toLowerCase();
  return !secrets.some((secret) => {
    const normalized = secret.trim().toLowerCase();
    return Boolean(normalized) && lower.includes(normalized);
  });
};

const allowedChatEventTitles = new Set([
  "Chat auto-connect started",
  "Chat auto-connect skipped",
  "Chat auto-disconnect stopped",
  "Chat reconnect scheduled",
  "Chat reconnect exhausted",
  "Chat speech started",
  "Chat speech spoken",
  "Chat speech failed"
]);

const sanitizeSessionEvent = (event: StreamSessionEvent, streamKey: string): StreamSessionEvent => {
  const redactedId = redactStreamKeyOccurrences(event.id, streamKey);
  const redactedTitle = redactStreamKeyOccurrences(event.title, streamKey);
  const redactedMessage = redactStreamKeyOccurrences(event.message, streamKey);
  if (event.kind !== "chat") {
    return {
      ...event,
      id: redactedId,
      title: redactedTitle,
      message: redactedMessage
    };
  }

  const title = allowedChatEventTitles.has(redactedTitle) ? redactedTitle : "Chat readout event";
  return {
    ...event,
    id: redactedId,
    title,
    message: chatEventPrivacyMessage(title)
  };
};

const chatEventPrivacyMessage = (title: string): string => {
  switch (title) {
    case "Chat auto-connect started":
      return "Chat readout auto-connect started. Details redacted for viewer privacy.";
    case "Chat auto-connect skipped":
      return "Chat readout auto-connect was skipped. Details redacted for viewer privacy.";
    case "Chat auto-disconnect stopped":
      return "Chat readout disconnected when the stream stopped. Details redacted for viewer privacy.";
    case "Chat reconnect scheduled":
      return "Chat readout reconnect was scheduled. Details redacted for viewer privacy.";
    case "Chat reconnect exhausted":
      return "Chat readout reconnect retries were exhausted. Details redacted for viewer privacy.";
    case "Chat speech started":
      return "Chat readout speech started. Details redacted for viewer privacy.";
    case "Chat speech spoken":
      return "Chat readout speech completed. Details redacted for viewer privacy.";
    case "Chat speech failed":
      return "Chat readout speech failed. Details redacted for viewer privacy.";
    default:
      return "Chat readout event details redacted for viewer privacy.";
  }
};

const formatSessionAudioLevel = (summary: StreamSessionSummary): string =>
  `${summary.audioLevel.sampleCount} samples / avg ${Math.round(summary.audioLevel.averageLevel * 100)}% / peak ${Math.round(summary.audioLevel.peakLevel * 100)}% / active ${summary.audioLevel.activePercent}% / clipped ${summary.audioLevel.clippedSampleCount}`;

type VrmRuntimeRenderabilityEvidence = {
  vrmMeshPrimitiveCount?: number;
  vrmTrianglePrimitiveCount?: number;
  vrmUnsupportedPrimitiveModeCount?: number;
  vrmSkinnedMeshPrimitiveCount?: number;
  vrmSkinJointCount?: number;
  vrmPositionAccessorCount?: number;
  vrmNormalAccessorCount?: number;
  vrmTexcoordAccessorCount?: number;
  vrmVertexCount?: number;
  vrmIndexCount?: number;
  vrmBoundsAccessorCount?: number;
  vrmSkinningAttributePrimitiveCount?: number;
  vrmMorphTargetCount?: number;
  vrmMaterialCount?: number;
  vrmTransparentMaterialCount?: number;
  vrmTextureCount?: number;
  vrmImageCount?: number;
  vrmUnsupportedImageMimeCount?: number;
};

const formatVrmRuntimeRenderabilityEvidence = (runtime: VrmRuntimeRenderabilityEvidence): string =>
  `primitives ${runtime.vrmMeshPrimitiveCount ?? 0} triangles ${runtime.vrmTrianglePrimitiveCount ?? 0} unsupported modes ${runtime.vrmUnsupportedPrimitiveModeCount ?? 0} skinned ${runtime.vrmSkinnedMeshPrimitiveCount ?? 0} joints ${runtime.vrmSkinJointCount ?? 0} position accessors ${runtime.vrmPositionAccessorCount ?? 0} normals ${runtime.vrmNormalAccessorCount ?? 0} uvs ${runtime.vrmTexcoordAccessorCount ?? 0} vertices ${runtime.vrmVertexCount ?? 0} indices ${runtime.vrmIndexCount ?? 0} bounds ${runtime.vrmBoundsAccessorCount ?? 0} skin attrs ${runtime.vrmSkinningAttributePrimitiveCount ?? 0} morphs ${runtime.vrmMorphTargetCount ?? 0} materials ${runtime.vrmMaterialCount ?? 0} transparent materials ${runtime.vrmTransparentMaterialCount ?? 0} textures ${runtime.vrmTextureCount ?? 0} images ${runtime.vrmImageCount ?? 0} unsupported image mimes ${runtime.vrmUnsupportedImageMimeCount ?? 0}`;

const formatKinds = (kinds: string[] | undefined): string => (kinds && kinds.length > 0 ? ` kinds ${kinds.join("/")}` : "");

// With active Live2D sources an omitted count is not evidence of zero; without sources the line stays a plain 0.
const formatLive2DReportedCount = (
  value: unknown,
  reported: boolean,
  count: number,
  sourceCount: number
): string => (reported || sourceCount <= 0 ? `${count}` : value === undefined || value === null ? "unreported" : "invalid");

const formatLive2DPoseReport = (runtime: NativeRuntimeTelemetry | null | undefined): string => {
  const renderer = describeLive2DRendererTelemetry(runtime?.composition ?? {});
  const missing = formatLive2DReportedCount(
    runtime?.composition.live2dMissingPoseCount,
    renderer.missingPoseCountReported,
    renderer.missingPoseCount,
    renderer.sourceCount
  );
  return `${renderer.activePoseCount}/${renderer.sourceCount} active / payloads ${renderer.posePayloadCount} / missing ${missing}`;
};

const formatLive2DRendererReport = (runtime: NativeRuntimeTelemetry | null | undefined): string => {
  const renderer = describeLive2DRendererTelemetry(runtime?.composition ?? {});
  const failed = formatLive2DReportedCount(
    runtime?.composition.live2dRenderFailureCount,
    renderer.failureCountReported,
    renderer.failureCount,
    renderer.sourceCount
  );
  return `${renderer.status} / ${renderer.backend} / sdk ${renderer.sdkAvailable ? "available" : "unavailable"} version ${renderer.sdkCoreVersion} trust ${renderer.sdkTrustLevel} / rendered ${renderer.renderedSourceCount}/${renderer.sourceCount} / models ${renderer.modelLoadedCount}/${renderer.sourceCount} / rendered pixels ${renderer.renderedPixelCount} / missing ${renderer.missingCount} / failed ${failed} / attempts ${renderer.attemptCount} success ${renderer.successCount} coalesced ${renderer.coalescedRequestCount} / last-max ${renderer.lastRenderDurationMs}-${renderer.maxRenderDurationMs}ms / last failure ${renderer.lastFailureCode}`;
};

const formatSessionNativeRuntime = (summary: StreamSessionSummary): string =>
  summary.nativeRuntime
    ? `${summary.nativeRuntime.status} / ${summary.nativeRuntime.platform} / ${summary.nativeRuntime.publisherState || "-"} / queue ${summary.nativeRuntime.queuedItems}/${summary.nativeRuntime.cacheSize} / overlays applied ${summary.nativeRuntime.compositionAppliedCount}${formatKinds(summary.nativeRuntime.compositionAppliedKinds)} skipped ${summary.nativeRuntime.compositionSkippedCount}${formatKinds(summary.nativeRuntime.compositionSkippedKinds)} / assets ${summary.nativeRuntime.stillImageAssetLoadedCount}/${summary.nativeRuntime.stillImageAssetCount} loaded / ${summary.nativeRuntime.stillImageAssetDecodedCount} decoded / decoded pixels ${summary.nativeRuntime.stillImageAssetDecodedPixelCount} / ${summary.nativeRuntime.stillImageAssetCompositedCount} composited / composited pixels ${summary.nativeRuntime.stillImageAssetCompositedPixelCount} / runtime ${summary.nativeRuntime.runtimeCompositorBackend} ${summary.nativeRuntime.runtimeCompositedFrameCount} frames ${summary.nativeRuntime.runtimeDroppedFrameCount} dropped ${summary.nativeRuntime.runtimeCompositionFailureCount} failures live reloads ${summary.nativeRuntime.liveRenderGraphReloadCount} rejected ${summary.nativeRuntime.liveRenderGraphRejectedUpdateCount} / ${summary.nativeRuntime.stillImageAssetMissingCount} missing / app-group ${summary.nativeRuntime.stillImageAssetAppGroupLoadedCount}/${summary.nativeRuntime.stillImageAssetAppGroupCount} loaded / ${summary.nativeRuntime.stillImageAssetAppGroupDecodedCount} decoded / decoded pixels ${summary.nativeRuntime.stillImageAssetAppGroupDecodedPixelCount} / ${summary.nativeRuntime.stillImageAssetAppGroupCompositedCount} composited / composited pixels ${summary.nativeRuntime.stillImageAssetAppGroupCompositedPixelCount} / live2d ${summary.nativeRuntime.live2dActivePoseCount}/${summary.nativeRuntime.live2dSourceCount} active payloads ${summary.nativeRuntime.live2dPosePayloadCount} missing ${summary.nativeRuntime.live2dMissingPoseCount ?? (summary.nativeRuntime.live2dSourceCount > 0 ? "unreported" : 0)} / vrm ${summary.nativeRuntime.vrmActivePoseCount}/${summary.nativeRuntime.vrmSourceCount} active payloads ${summary.nativeRuntime.vrmPosePayloadCount} missing ${summary.nativeRuntime.vrmMissingPoseCount} renderer ${summary.nativeRuntime.vrmRendererStatus} ${summary.nativeRuntime.vrmRenderedSourceCount}/${summary.nativeRuntime.vrmSourceCount} models ${summary.nativeRuntime.vrmModelLoadedCount} versions ${summary.nativeRuntime.vrmModelVersions.join("/") || "-"} bones ${summary.nativeRuntime.vrmHumanoidBoneCount} expressions ${summary.nativeRuntime.vrmExpressionCount} ${formatVrmRuntimeRenderabilityEvidence(summary.nativeRuntime)} pose bones ${summary.nativeRuntime.vrmPoseBoneAppliedCount}/${summary.nativeRuntime.vrmPoseBoneCount} pose expressions ${summary.nativeRuntime.vrmPoseExpressionAppliedCount}/${summary.nativeRuntime.vrmPoseExpressionCount} / drops ${summary.nativeRuntime.droppedVideoFrames} video ${summary.nativeRuntime.droppedAudioFrames} audio`
    : "-";

const formatValidationEvidenceRunManifest = (
  manifest: StreamDiagnostics["validationEvidence"]["runManifest"]
): string => {
  if (manifest.length === 0) {
    return "-";
  }

  return manifest
    .map((run) => {
      const scopeStatus = run.eligible ? "eligible" : run.matchesScope ? "stale" : "out-of-scope";
      return [
        `${run.devicePlatform} ${run.result} ${scopeStatus}`,
        `device ${run.physicalDevice ? "physical" : run.physicalDeviceStatus}`,
        `android publisher ${run.devicePlatform === "android" ? run.androidPublisherMode ?? "-" : "-"}`,
        `build ${run.appBuild}`,
        `${run.targetPlatform}/${run.transport}`,
        `${run.ageDays}d`,
        run.fingerprint,
        `scene ${run.sceneFingerprint || "-"}`,
        `native ${run.nativeRuntimeStatus ?? "-"} overlays applied ${run.nativeRuntimeCompositionAppliedCount}${formatKinds(run.nativeRuntimeCompositionAppliedKinds)} skipped ${run.nativeRuntimeCompositionSkippedCount}${formatKinds(run.nativeRuntimeCompositionSkippedKinds)}`,
        `landmarks ${Math.round(run.faceTrackingFaceLandmarkConfidence * 100)}% ${run.faceTrackingFaceLandmarkReady ? "ready" : "not-ready"}`,
        `attenuation motion ${Math.round(run.faceTrackingLandmarkMotionScale * 100)}% controls ${Math.round(run.faceTrackingFaceControlScale * 100)}%`,
        `avatar prepared ${run.faceTrackingPreparedPngTuberCount} vrm ${run.faceTrackingVisibleVrmCount} renderer ${run.faceTrackingNativeVrmRendererReady ? "ready" : "not-ready"} moving ${run.faceTrackingActiveMotionCount} rig ${run.faceTrackingRigQualityScore}/100 ${run.faceTrackingRigQualityGrade ?? "blocked"} high fidelity ${run.faceTrackingRigHighFidelityScore}/100 ${run.faceTrackingRigHighFidelityGrade ?? "blocked"} parts ${run.faceTrackingRigPartSeparationScore}/100 depth ${run.faceTrackingRigDepthContinuityScore}/100 semantic ${run.faceTrackingRigSemanticSegmentScore}/100 eye-mouth ${run.faceTrackingRigEyeMouthSegmentScore}/100 anchors ${run.faceTrackingRigHorizontalAnchorScore}/100`,
        `hold ${run.monitorHoldStatus ?? "-"}`,
        `audio ${run.audioStatus ?? "-"}`,
        `chat ${run.chatReadoutStatus ?? "-"}`,
        `dashboard ${run.platformPublishingStatus ?? "-"}/${run.platformPublishingFreshnessStatus ?? "-"} youtube bound ${run.platformPublishingYoutubeBoundStreamId || "-"} privacy ${run.platformPublishingYoutubeBroadcastPrivacyStatus || "-"}`
      ].join(" ");
    })
    .join(" | ");
};

const formatValidationNativeRuntime = (diagnostics: StreamDiagnostics): string =>
  diagnostics.validationEvidence.latestNativeRuntime
    ? `${diagnostics.validationEvidence.nativeRuntimeRunCount} retained / ${diagnostics.validationEvidence.nativeRuntimeReadyCount} ready / ${diagnostics.validationEvidence.nativeRuntimeWarningCount} warn / ${diagnostics.validationEvidence.nativeRuntimeFailureCount} fail / iOS ${diagnostics.validationEvidence.nativeRuntimeIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.nativeRuntimeAndroidPass ? "pass" : "missing"} / latest ${diagnostics.validationEvidence.latestNativeRuntime.status} ${diagnostics.validationEvidence.latestNativeRuntime.platform} / sent ${diagnostics.validationEvidence.latestNativeRuntime.sentVideoFrames} video ${diagnostics.validationEvidence.latestNativeRuntime.sentAudioFrames} audio / bytes ${diagnostics.validationEvidence.latestNativeRuntime.bytesWritten} / frame interval ${diagnostics.validationEvidence.latestNativeRuntime.videoFrameIntervalSampleCount} samples avg ${diagnostics.validationEvidence.latestNativeRuntime.videoFrameIntervalAverageMs}ms max ${diagnostics.validationEvidence.latestNativeRuntime.videoFrameIntervalMaxMs}ms jitter ${diagnostics.validationEvidence.latestNativeRuntime.videoFrameIntervalJitterMs}ms / queue ${diagnostics.validationEvidence.latestNativeRuntime.queuedItems}/${diagnostics.validationEvidence.latestNativeRuntime.cacheSize} / overlays applied ${diagnostics.validationEvidence.latestNativeRuntime.compositionAppliedCount}${formatKinds(diagnostics.validationEvidence.latestNativeRuntime.compositionAppliedKinds)} skipped ${diagnostics.validationEvidence.latestNativeRuntime.compositionSkippedCount}${formatKinds(diagnostics.validationEvidence.latestNativeRuntime.compositionSkippedKinds)} / assets ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetLoadedCount}/${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetCount} loaded / ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetDecodedCount} decoded / decoded pixels ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetDecodedPixelCount} / ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetCompositedCount} composited / composited pixels ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetCompositedPixelCount} / runtime ${diagnostics.validationEvidence.latestNativeRuntime.runtimeCompositorBackend} ${diagnostics.validationEvidence.latestNativeRuntime.runtimeCompositedFrameCount} frames ${diagnostics.validationEvidence.latestNativeRuntime.runtimeDroppedFrameCount} dropped ${diagnostics.validationEvidence.latestNativeRuntime.runtimeCompositionFailureCount} failures live reloads ${diagnostics.validationEvidence.latestNativeRuntime.liveRenderGraphReloadCount} rejected ${diagnostics.validationEvidence.latestNativeRuntime.liveRenderGraphRejectedUpdateCount} / ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetMissingCount} missing / app-group ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetAppGroupLoadedCount}/${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetAppGroupCount} loaded / ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetAppGroupDecodedCount} decoded / decoded pixels ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetAppGroupDecodedPixelCount} / ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetAppGroupCompositedCount} composited / composited pixels ${diagnostics.validationEvidence.latestNativeRuntime.stillImageAssetAppGroupCompositedPixelCount} / live2d ${diagnostics.validationEvidence.latestNativeRuntime.live2dActivePoseCount}/${diagnostics.validationEvidence.latestNativeRuntime.live2dSourceCount} active payloads ${diagnostics.validationEvidence.latestNativeRuntime.live2dPosePayloadCount} missing ${diagnostics.validationEvidence.latestNativeRuntime.live2dMissingPoseCount ?? (diagnostics.validationEvidence.latestNativeRuntime.live2dSourceCount > 0 ? "unreported" : 0)} / vrm ${diagnostics.validationEvidence.latestNativeRuntime.vrmActivePoseCount}/${diagnostics.validationEvidence.latestNativeRuntime.vrmSourceCount} active payloads ${diagnostics.validationEvidence.latestNativeRuntime.vrmPosePayloadCount} missing ${diagnostics.validationEvidence.latestNativeRuntime.vrmMissingPoseCount} renderer ${diagnostics.validationEvidence.latestNativeRuntime.vrmRendererStatus} ${diagnostics.validationEvidence.latestNativeRuntime.vrmRenderedSourceCount}/${diagnostics.validationEvidence.latestNativeRuntime.vrmSourceCount} models ${diagnostics.validationEvidence.latestNativeRuntime.vrmModelLoadedCount} versions ${diagnostics.validationEvidence.latestNativeRuntime.vrmModelVersions.join("/") || "-"} bones ${diagnostics.validationEvidence.latestNativeRuntime.vrmHumanoidBoneCount} expressions ${diagnostics.validationEvidence.latestNativeRuntime.vrmExpressionCount} ${formatVrmRuntimeRenderabilityEvidence(diagnostics.validationEvidence.latestNativeRuntime)} pose bones ${diagnostics.validationEvidence.latestNativeRuntime.vrmPoseBoneAppliedCount}/${diagnostics.validationEvidence.latestNativeRuntime.vrmPoseBoneCount} pose expressions ${diagnostics.validationEvidence.latestNativeRuntime.vrmPoseExpressionAppliedCount}/${diagnostics.validationEvidence.latestNativeRuntime.vrmPoseExpressionCount}`
    : "-";

const formatValidationMonitorHold = (diagnostics: StreamDiagnostics): string =>
  diagnostics.validationEvidence.latestMonitorHold
    ? `${diagnostics.validationEvidence.monitorHoldRunCount} retained / ${diagnostics.validationEvidence.monitorHoldReadyCount} ready / ${diagnostics.validationEvidence.monitorHoldWarningCount} warn / ${diagnostics.validationEvidence.monitorHoldFailureCount} fail / iOS ${diagnostics.validationEvidence.monitorHoldIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.monitorHoldAndroidPass ? "pass" : "missing"} / latest ${diagnostics.validationEvidence.latestMonitorHold.status} ${diagnostics.validationEvidence.latestMonitorHold.durationSeconds}s ${diagnostics.validationEvidence.latestMonitorHold.sampleCount} samples / ${diagnostics.validationEvidence.latestMonitorHold.stability} / avg ${diagnostics.validationEvidence.latestMonitorHold.averageBitrateKbps} kbps ${diagnostics.validationEvidence.latestMonitorHold.averageFps} fps / min ${diagnostics.validationEvidence.latestMonitorHold.minimumBitrateKbps} kbps ${diagnostics.validationEvidence.latestMonitorHold.minimumFps} fps / drops ${diagnostics.validationEvidence.latestMonitorHold.droppedFrameIncrease} / reconnects ${diagnostics.validationEvidence.latestMonitorHold.observedReconnectAttempts}`
    : "-";

const formatValidationFaceTracking = (diagnostics: StreamDiagnostics): string =>
  `${diagnostics.validationEvidence.faceTrackingRunCount} retained / ${diagnostics.validationEvidence.faceTrackingReadyCount} ready / ${diagnostics.validationEvidence.faceTrackingWarningCount} warn / iOS ${diagnostics.validationEvidence.faceTrackingIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.faceTrackingAndroidPass ? "pass" : "missing"} / latest ${diagnostics.validationEvidence.latestFaceTracking?.status ?? "-"} ${diagnostics.validationEvidence.latestFaceTracking?.runtimeStatus ?? "-"} / landmarks ${Math.round((diagnostics.validationEvidence.latestFaceTracking?.faceLandmarkConfidence ?? 0) * 100)}% ${diagnostics.validationEvidence.latestFaceTracking?.faceLandmarkReady ? "ready" : "not-ready"} / attenuation motion ${Math.round((diagnostics.validationEvidence.latestFaceTracking?.landmarkMotionScale ?? 1) * 100)}% controls ${Math.round((diagnostics.validationEvidence.latestFaceTracking?.faceControlScale ?? 0) * 100)}% / prepared ${diagnostics.validationEvidence.latestFaceTracking?.preparedPngTuberCount ?? 0} / vrm ${diagnostics.validationEvidence.latestFaceTracking?.visibleVrmCount ?? 0} renderer ${diagnostics.validationEvidence.latestFaceTracking?.nativeVrmRendererReady ? "ready" : "not-ready"} / moving ${diagnostics.validationEvidence.latestFaceTracking?.activeMotionCount ?? 0} / rig quality ${diagnostics.validationEvidence.latestFaceTracking?.rigQualityScore ?? 0}/100 ${diagnostics.validationEvidence.latestFaceTracking?.rigQualityGrade ?? "blocked"} / eye-mouth ${diagnostics.validationEvidence.latestFaceTracking?.rigEyeMouthSegmentScore ?? 0}/100 / anchors ${diagnostics.validationEvidence.latestFaceTracking?.rigHorizontalAnchorScore ?? 0}/100`;

const formatValidationAudio = (diagnostics: StreamDiagnostics): string =>
  diagnostics.validationEvidence.latestAudio
    ? `${diagnostics.validationEvidence.audioRunCount} retained / ${diagnostics.validationEvidence.audioReadyCount} ready / ${diagnostics.validationEvidence.audioWarningCount} warn / iOS ${diagnostics.validationEvidence.audioIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.audioAndroidPass ? "pass" : "missing"} / latest ${diagnostics.validationEvidence.latestAudio.status} ${diagnostics.validationEvidence.latestAudio.presetId} / monitor ${diagnostics.validationEvidence.latestAudio.monitorEnabled ? "on" : "off"} / headphones-only ${diagnostics.validationEvidence.latestAudio.monitorHeadphonesOnly ? "yes" : "no"} / route ${diagnostics.validationEvidence.latestAudio.monitorRouteStatus} ${diagnostics.validationEvidence.latestAudio.outputName} / native monitor ${diagnostics.validationEvidence.latestAudio.nativeMonitorReported ? (diagnostics.validationEvidence.latestAudio.nativeMonitorRunning ? "running" : "reported") : "missing"} ${diagnostics.validationEvidence.latestAudio.nativeMonitorWrittenFrames}/${diagnostics.validationEvidence.latestAudio.nativeMonitorDroppedFrames} frames / meter ${diagnostics.validationEvidence.latestAudio.levelSource} / samples ${diagnostics.validationEvidence.latestAudio.levelSampleCount} / peak ${Math.round(diagnostics.validationEvidence.latestAudio.peakLevel * 100)}%`
    : "-";

const formatBroadcastMixerSummary = (mixer: BroadcastMixerProfile): string =>
  broadcastMixerChannels
    .map((channel) => {
      const settings = mixer[channel.id];
      const level = settings.muted || settings.volume <= 0 ? "muted" : `${Math.round(settings.volume * 100)}%`;
      return `${channel.shortLabel} ${level}`;
    })
    .join(" / ");

const createBroadcastAudioGuardDiagnostics = (
  nativeRuntime: NativeRuntimeTelemetry | null | undefined,
  lastAudioLevel: StreamSessionAudioLevelSummary | null | undefined
): BroadcastAudioGuardDiagnostics => {
  const audioProcessing = nativeRuntime?.audioProcessing;
  const nativeProcessedSamples = Math.max(0, Math.round(audioProcessing?.micEffectsProcessedSamples ?? 0));
  const nativeCompressedSamples = Math.max(0, Math.round(audioProcessing?.micEffectsCompressedSamples ?? 0));
  const nativeCompressedSamplePercent = nativeProcessedSamples > 0
    ? Math.min(100, Math.round((nativeCompressedSamples / nativeProcessedSamples) * 1000) / 10)
    : 0;
  const rawMaximumCompressorGainReductionDb = audioProcessing?.micEffectsMaximumCompressorGainReductionDb ?? 0;
  const nativeMaximumCompressorGainReductionDb = Number.isFinite(rawMaximumCompressorGainReductionDb)
    ? Math.round(Math.min(120, Math.max(0, rawMaximumCompressorGainReductionDb)) * 10) / 10
    : 0;
  const nativeCompressorMetrics = {
    nativeCompressedSamples,
    nativeCompressedSamplePercent,
    nativeMaximumCompressorGainReductionDb
  };
  const nativeLimitedSamples = Math.max(0, Math.round(audioProcessing?.micEffectsLimitedSamples ?? 0));
  const nativeLimitedSamplePercent =
    nativeProcessedSamples > 0 ? Math.round((nativeLimitedSamples / nativeProcessedSamples) * 1000) / 10 : 0;
  const mixedSampleCount = Math.max(0, Math.round(audioProcessing?.mixedAudioSampleCount ?? 0));
  const nativeMeterSampleCount = mixedSampleCount > 0
    ? mixedSampleCount
    : Math.max(0, Math.round(audioProcessing?.micSampleCount ?? 0));
  const nativeClippedSamples = mixedSampleCount > 0
    ? Math.max(0, Math.round(audioProcessing?.mixedAudioClippedSampleCount ?? 0))
    : Math.max(0, Math.round(audioProcessing?.micClippedSampleCount ?? 0));
  const nativeClippedSamplePercent = nativeMeterSampleCount > 0
    ? Math.round((nativeClippedSamples / nativeMeterSampleCount) * 10_000) / 100
    : 0;
  const nativeMeterUpdatedAt = mixedSampleCount > 0
    ? Math.max(0, Math.round(audioProcessing?.mixedAudioLevelUpdatedAt ?? 0))
    : Math.max(0, Math.round(audioProcessing?.micLevelUpdatedAt ?? 0));
  const nativeRuntimeUpdatedAt = Math.max(0, Math.round(nativeRuntime?.updatedAt ?? 0));
  const nativeMeterStale =
    nativeMeterSampleCount > 0 &&
    (nativeRuntime?.stale === true ||
      nativeMeterUpdatedAt <= 0 ||
      nativeRuntimeUpdatedAt - nativeMeterUpdatedAt > 3_000 ||
      nativeMeterUpdatedAt - nativeRuntimeUpdatedAt > 3_000);
  const lastSessionPeakLevel = lastAudioLevel?.peakLevel ?? 0;
  const lastSessionClippedSampleCount = lastAudioLevel?.clippedSampleCount ?? 0;
  const clippingFailure = nativeMeterSampleCount > 0 && nativeClippedSamples >= nativeMeterSampleCount / 100;
  const limiterFailure = nativeProcessedSamples > 0 && nativeLimitedSamples >= nativeProcessedSamples / 20;
  const limiterWarning = nativeProcessedSamples > 0 && nativeLimitedSamples >= nativeProcessedSamples / 100;

  if (nativeMeterStale) {
    return {
      status: "warn",
      ...nativeCompressorMetrics,
      nativeProcessedSamples,
      nativeLimitedSamples,
      nativeLimitedSamplePercent,
      nativeMeterSampleCount,
      nativeClippedSamples,
      nativeClippedSamplePercent,
      nativeMeterStale,
      lastSessionPeakLevel,
      lastSessionClippedSampleCount,
      summary: "Native broadcast PCM peak/clipping telemetry is stale.",
      recommendation: "Restore current audio telemetry before using peak or clipping evidence for a public stream."
    };
  }

  if (clippingFailure) {
    return {
      status: "fail",
      ...nativeCompressorMetrics,
      nativeProcessedSamples,
      nativeLimitedSamples,
      nativeLimitedSamplePercent,
      nativeMeterSampleCount,
      nativeClippedSamples,
      nativeClippedSamplePercent,
      nativeMeterStale,
      lastSessionPeakLevel,
      lastSessionClippedSampleCount,
      summary: `Native broadcast PCM is clipping at ${nativeClippedSamplePercent}% of measured samples.`,
      recommendation: "Lower mic or app-audio gain before continuing the public stream."
    };
  }

  if (limiterFailure) {
    return {
      status: "fail",
      ...nativeCompressorMetrics,
      nativeProcessedSamples,
      nativeLimitedSamples,
      nativeLimitedSamplePercent,
      nativeMeterSampleCount,
      nativeClippedSamples,
      nativeClippedSamplePercent,
      nativeMeterStale,
      lastSessionPeakLevel,
      lastSessionClippedSampleCount,
      summary: `Native mic limiter is catching ${nativeLimitedSamplePercent}% of processed samples.`,
      recommendation: "Lower mic gain or compression before starting a public stream."
    };
  }

  if (nativeClippedSamples > 0) {
    return {
      status: "warn",
      ...nativeCompressorMetrics,
      nativeProcessedSamples,
      nativeLimitedSamples,
      nativeLimitedSamplePercent,
      nativeMeterSampleCount,
      nativeClippedSamples,
      nativeClippedSamplePercent,
      nativeMeterStale,
      lastSessionPeakLevel,
      lastSessionClippedSampleCount,
      summary: `Native broadcast PCM recorded ${nativeClippedSamples} clipped sample${nativeClippedSamples === 1 ? "" : "s"} (${formatBroadcastPcmClipPercent(nativeMeterSampleCount, nativeClippedSamples, nativeClippedSamplePercent)}).`,
      recommendation: "Reduce the loudest broadcast mixer channel slightly and repeat the private audio check."
    };
  }

  if (limiterWarning) {
    return {
      status: "warn",
      ...nativeCompressorMetrics,
      nativeProcessedSamples,
      nativeLimitedSamples,
      nativeLimitedSamplePercent,
      nativeMeterSampleCount,
      nativeClippedSamples,
      nativeClippedSamplePercent,
      nativeMeterStale,
      lastSessionPeakLevel,
      lastSessionClippedSampleCount,
      summary: `Native mic limiter is catching ${nativeLimitedSamplePercent >= 5 ? "<5" : nativeLimitedSamplePercent}% of processed samples.`,
      recommendation: "Reduce gain slightly and repeat the private mic monitor check."
    };
  }

  if (lastSessionClippedSampleCount > 0) {
    return {
      status: "warn",
      ...nativeCompressorMetrics,
      nativeProcessedSamples,
      nativeLimitedSamples,
      nativeLimitedSamplePercent,
      nativeMeterSampleCount,
      nativeClippedSamples,
      nativeClippedSamplePercent,
      nativeMeterStale,
      lastSessionPeakLevel,
      lastSessionClippedSampleCount,
      summary: `Last session peaked at ${Math.round(lastSessionPeakLevel * 100)}% with ${lastSessionClippedSampleCount} clipped meter sample${lastSessionClippedSampleCount === 1 ? "" : "s"}.`,
      recommendation: "Lower mic gain and record a new private validation run."
    };
  }

  if (nativeMeterSampleCount === 0) {
    return {
      status: "info",
      ...nativeCompressorMetrics,
      nativeProcessedSamples,
      nativeLimitedSamples,
      nativeLimitedSamplePercent,
      nativeMeterSampleCount,
      nativeClippedSamples,
      nativeClippedSamplePercent,
      nativeMeterStale,
      lastSessionPeakLevel,
      lastSessionClippedSampleCount,
      summary: lastAudioLevel && lastAudioLevel.sampleCount > 0
        ? `No current native PCM peak measurement. Last session peak was ${Math.round(lastSessionPeakLevel * 100)}% with no clipped meter samples.`
        : "No current native PCM peak measurement or retained meter evidence yet.",
      recommendation: "Run a private spoken audio check before approving a production stream."
    };
  }

  return {
    status: "pass",
    ...nativeCompressorMetrics,
    nativeProcessedSamples,
    nativeLimitedSamples,
    nativeLimitedSamplePercent,
    nativeMeterSampleCount,
    nativeClippedSamples,
    nativeClippedSamplePercent,
    nativeMeterStale,
    lastSessionPeakLevel,
    lastSessionClippedSampleCount,
    summary:
      nativeProcessedSamples > 0
        ? `Native mic limiter is below threshold at ${nativeLimitedSamplePercent >= 1 ? "<1" : nativeLimitedSamplePercent}%.`
        : "Current broadcast PCM has no measured clipping.",
    recommendation: "Keep this audio peak baseline with validation evidence."
  };
};

const formatValidationChatReadout = (diagnostics: StreamDiagnostics): string =>
  diagnostics.validationEvidence.latestChatReadout
    ? `${diagnostics.validationEvidence.chatReadoutRunCount} retained / ${diagnostics.validationEvidence.chatReadoutReadyCount} ready / ${diagnostics.validationEvidence.chatReadoutWarningCount} warn / iOS ${diagnostics.validationEvidence.chatReadoutIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.chatReadoutAndroidPass ? "pass" : "missing"} / latest ${diagnostics.validationEvidence.latestChatReadout.status} ${diagnostics.validationEvidence.latestChatReadout.connectionPhase} / spoken ${diagnostics.validationEvidence.latestChatReadout.spokenMessageCount} / failed ${diagnostics.validationEvidence.latestChatReadout.speechFailureCount}`
    : "-";

const formatValidationQualityAutomation = (diagnostics: StreamDiagnostics): string =>
  diagnostics.validationEvidence.latestQualityAutomation
    ? `${diagnostics.validationEvidence.qualityAutomationRunCount} retained / live ${diagnostics.validationEvidence.qualityAutomationLiveUpdateCount} / next-start ${diagnostics.validationEvidence.qualityAutomationNextTargetCount} / failed ${diagnostics.validationEvidence.qualityAutomationFailureCount} / latest ${diagnostics.validationEvidence.latestQualityAutomation.status} ${diagnostics.validationEvidence.latestQualityAutomation.summary}`
    : "-";

const formatValidationPlatformPublishing = (diagnostics: StreamDiagnostics, now: Date): string => {
  const latestPlatformPublishing = diagnostics.validationEvidence.latestPlatformPublishing;
  const latestFreshness = diagnostics.validationEvidence.latestPlatformPublishingFreshness;
  if (!latestPlatformPublishing && !latestFreshness) {
    return "-";
  }

  const freshness = latestFreshness ?? assessPlatformPublishingFreshness(latestPlatformPublishing, now);
  return `${diagnostics.validationEvidence.platformPublishingRunCount} retained / ${diagnostics.validationEvidence.platformPublishingReadyCount} ready / ${diagnostics.validationEvidence.platformPublishingFreshCount} fresh / ${diagnostics.validationEvidence.platformPublishingFreshnessWarningCount} freshness warn / ${diagnostics.validationEvidence.platformPublishingWarningCount} warn / ${diagnostics.validationEvidence.platformPublishingFailureCount} fail / iOS ${diagnostics.validationEvidence.platformPublishingIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.platformPublishingAndroidPass ? "pass" : "missing"} / latest ${latestPlatformPublishing?.status ?? "-"} ${latestPlatformPublishing?.summary ?? "-"} / freshness ${freshness.status} ${freshness.summary}`;
};

const formatValidationPlatformIngest = (diagnostics: StreamDiagnostics): string =>
  `${diagnostics.validationEvidence.platformIngestRunCount} retained / ${diagnostics.validationEvidence.platformIngestReadyCount} ready / ${diagnostics.validationEvidence.platformIngestWarningCount} warn / ${diagnostics.validationEvidence.platformIngestFailureCount} fail / iOS ${diagnostics.validationEvidence.platformIngestIosPass ? "pass" : "missing"} / Android ${diagnostics.validationEvidence.platformIngestAndroidPass ? "pass" : "missing"}`;

const createPlatformPublishingDiagnostics = (
  platform: StudioProfile["destination"]["platform"],
  settings: StudioProfile["platformPublishing"]
): PlatformPublishingDiagnostics => {
  if (platform === "youtube-live") {
    return createYouTubePublishingDiagnostics(settings);
  }
  if (platform === "twitch") {
    return createTwitchPublishingDiagnostics(settings);
  }
  return {
    platform,
    status: "info",
    summary: "Custom RTMP(S) targets do not expose first-party dashboard status inside the app.",
    recommendation: "Confirm ingest health in the custom platform dashboard during private validation.",
    youtube: null,
    twitch: null
  };
};

const createYouTubePublishingDiagnostics = (
  settings: StudioProfile["platformPublishing"]
): PlatformPublishingDiagnostics => {
  const broadcastStatus = settings.youtubeBroadcastStatus || "";
  const boundStreamId = settings.youtubeBroadcastBoundStreamId || "";
  const broadcastPrivacyStatus = settings.youtubeBroadcastPrivacyStatus || "";
  const streamStatus = settings.youtubeStreamStatus || "";
  const healthStatus = settings.youtubeStreamHealthStatus || "";
  const healthIssueCount = settings.youtubeStreamHealthIssues.length;
  const hasDashboardData = Boolean(
    settings.youtubeBroadcastId ||
      settings.youtubeStreamId ||
      broadcastStatus ||
      boundStreamId ||
      broadcastPrivacyStatus ||
      streamStatus ||
      healthStatus ||
      healthIssueCount > 0
  );
  const privacyMismatch = Boolean(broadcastPrivacyStatus && broadcastPrivacyStatus !== settings.privacyStatus);
  const streamBindingMismatch = Boolean(boundStreamId && settings.youtubeStreamId && boundStreamId !== settings.youtubeStreamId);
  const hasPrivacyProof = Boolean(broadcastPrivacyStatus && broadcastPrivacyStatus === settings.privacyStatus);
  const hasBoundStreamProof = Boolean(boundStreamId && settings.youtubeStreamId && boundStreamId === settings.youtubeStreamId);
  const hasErrorIssue = settings.youtubeStreamHealthIssues.some((issue) => issue.trim().toLowerCase().startsWith("error:"));
  const unhealthy =
    privacyMismatch ||
    streamBindingMismatch ||
    ["failed", "revoked"].includes(broadcastStatus.toLowerCase()) ||
    ["inactive", "error"].includes(streamStatus.toLowerCase()) ||
    ["error", "bad"].includes(healthStatus.toLowerCase()) ||
    hasErrorIssue;
  const healthy =
    ["live", "testing"].includes(broadcastStatus.toLowerCase()) &&
    streamStatus.toLowerCase() === "active" &&
    ["ok", "good"].includes(healthStatus.toLowerCase()) &&
    hasPrivacyProof &&
    hasBoundStreamProof &&
    healthIssueCount === 0;
  const status: DiagnosticStatus = !hasDashboardData ? "info" : unhealthy ? "fail" : healthy ? "pass" : "warn";

  return {
    platform: "youtube-live",
    status,
    summary:
      status === "info"
        ? "No YouTube dashboard status has been captured yet."
        : `YouTube dashboard: broadcast ${broadcastStatus || "unknown"}, bound stream ${boundStreamId || "unknown"} (app ${settings.youtubeStreamId || "unknown"}), privacy ${broadcastPrivacyStatus || "unknown"} (app ${settings.privacyStatus}), stream ${streamStatus || "unknown"}, health ${healthStatus || "unknown"}, issues ${healthIssueCount}, checked ${settings.youtubeStatusCheckedAt || "not recorded"}.`,
    recommendation:
      status === "pass"
        ? "Keep the YouTube dashboard health snapshot with this release-candidate validation run."
        : status === "fail"
          ? streamBindingMismatch
            ? "Recreate or rebind the YouTube broadcast so the bound stream matches the app stream key."
            : privacyMismatch
            ? "Refresh or recreate the YouTube broadcast so dashboard privacy matches the app setting."
            : "Fix YouTube ingest health or broadcast state before treating this run as production evidence."
          : status === "warn"
            ? "Refresh YouTube broadcast and stream health after the private ingest stabilizes."
            : "Refresh YouTube broadcast status during the next private validation run.",
    youtube: {
      hasBroadcastId: Boolean(settings.youtubeBroadcastId.trim()),
      hasStreamId: Boolean(settings.youtubeStreamId.trim()),
      broadcastStatus,
      boundStreamId,
      broadcastPrivacyStatus,
      streamStatus,
      healthStatus,
      healthIssueCount,
      statusCheckedAt: settings.youtubeStatusCheckedAt
    },
    twitch: null
  };
};

const createTwitchPublishingDiagnostics = (
  settings: StudioProfile["platformPublishing"]
): PlatformPublishingDiagnostics => {
  const liveStatus = settings.twitchLiveStatus || "";
  const channelTitle = settings.twitchChannelTitle || "";
  const channelCategory = settings.twitchChannelCategory || "";
  const channelCategoryId = settings.twitchChannelCategoryId || "";
  const channelLanguage = settings.twitchChannelLanguage || "";
  const hasMetadataSnapshot = Boolean(
    settings.twitchStatusCheckedAt ||
      channelTitle ||
      channelCategory ||
      channelCategoryId ||
      channelLanguage
  );
  const titleMismatch = Boolean(
    hasMetadataSnapshot &&
      settings.title &&
      normalizeTwitchDiagnosticDisplay(channelTitle) !== normalizeTwitchDiagnosticDisplay(settings.title)
  );
  const categoryIdMismatch = Boolean(
    hasMetadataSnapshot &&
      settings.twitchCategoryId &&
      (!channelCategoryId ||
        normalizeTwitchDiagnosticComparable(channelCategoryId) !== normalizeTwitchDiagnosticComparable(settings.twitchCategoryId))
  );
  const matchingCategoryIds = Boolean(
    channelCategoryId &&
      settings.twitchCategoryId &&
      normalizeTwitchDiagnosticComparable(channelCategoryId) === normalizeTwitchDiagnosticComparable(settings.twitchCategoryId)
  );
  const categoryNameMismatch = Boolean(
    hasMetadataSnapshot &&
    !categoryIdMismatch &&
      !matchingCategoryIds &&
      settings.twitchCategory &&
      normalizeTwitchDiagnosticComparable(channelCategory) !== normalizeTwitchDiagnosticComparable(settings.twitchCategory)
  );
  const languageMismatch = Boolean(
    hasMetadataSnapshot &&
      settings.twitchLanguage &&
      normalizeTwitchDiagnosticComparable(channelLanguage) !== normalizeTwitchDiagnosticComparable(settings.twitchLanguage)
  );
  const metadataMismatch = titleMismatch || categoryIdMismatch || categoryNameMismatch || languageMismatch;
  const hasDashboardData = Boolean(
    liveStatus ||
      settings.twitchStartedAt ||
      settings.twitchViewerCount > 0 ||
      channelTitle ||
      channelCategory ||
      channelCategoryId ||
      channelLanguage
  );
  const status: DiagnosticStatus = !hasDashboardData
    ? "info"
    : metadataMismatch
      ? "fail"
      : liveStatus.toLowerCase() === "live"
        ? "pass"
        : "warn";

  return {
    platform: "twitch",
    status,
    summary:
      status === "info"
        ? "No Twitch live-status snapshot has been captured yet."
        : `Twitch dashboard: ${liveStatus || "unknown"}, title ${channelTitle || "unknown"} (app ${settings.title || "unknown"}), category ${channelCategory || "unknown"}${channelCategoryId ? ` (${channelCategoryId})` : ""} (app ${settings.twitchCategory || "unknown"}${settings.twitchCategoryId ? ` (${settings.twitchCategoryId})` : ""}), language ${channelLanguage || "unknown"} (app ${settings.twitchLanguage || "unknown"}), viewers ${settings.twitchViewerCount}, started ${settings.twitchStartedAt || "not reported"}, checked ${settings.twitchStatusCheckedAt || "not recorded"}.`,
    recommendation:
      status === "pass"
        ? "Keep the Twitch live-status snapshot with this release-candidate validation run."
        : status === "fail"
          ? "Apply Twitch metadata and refresh dashboard status so the Twitch dashboard title, category, and language match the app settings."
        : status === "warn"
          ? "Refresh Twitch live status after confirming the channel is receiving ingest."
          : "Refresh Twitch live status during the next private validation run.",
    youtube: null,
    twitch: {
      liveStatus,
      viewerCount: settings.twitchViewerCount,
      hasCategory: Boolean(settings.twitchCategory.trim()),
      hasCategoryId: Boolean(settings.twitchCategoryId.trim()),
      language: settings.twitchLanguage,
      channelTitle,
      channelCategory,
      channelCategoryId,
      channelLanguage,
      startedAt: settings.twitchStartedAt,
      statusCheckedAt: settings.twitchStatusCheckedAt
    }
  };
};

const normalizeTwitchDiagnosticDisplay = (value: string): string => value.trim().replace(/\s+/g, " ");

const normalizeTwitchDiagnosticComparable = (value: string): string => normalizeTwitchDiagnosticDisplay(value).toLowerCase();

const sanitizeNativeCompositionReport = (
  report: NativeCompositionReport,
  streamKey: string
): NativeCompositionReport => ({
  ...report,
  summary: redactStreamKeyOccurrences(report.summary, streamKey),
  recommendedNextStep: redactStreamKeyOccurrences(report.recommendedNextStep, streamKey),
  issues: report.issues.map((issue) => ({
    ...issue,
    sourceName: redactStreamKeyOccurrences(issue.sourceName, streamKey),
    message: redactStreamKeyOccurrences(issue.message, streamKey),
    action: redactStreamKeyOccurrences(issue.action, streamKey)
  }))
});

const formatNativeVoicePitchEngineReportLines = (
  audioProcessing: NativeRuntimeAudioProcessing | null | undefined
): string[] => {
  const requested = normalizeNativeVoicePitchEngineTelemetry(audioProcessing?.micEffectsVoicePitchEngineRequested);
  const active = normalizeNativeVoicePitchEngineTelemetry(audioProcessing?.micEffectsVoicePitchEngineActive);
  const fallbackReason = normalizeVoicePitchEngineFallbackReason(
    audioProcessing?.micEffectsVoicePitchEngineFallbackReason
  );
  const failures = normalizeVoicePitchEngineFailureCount(audioProcessing?.micEffectsVoicePitchEngineFailureCount);
  if (requested === "legacy" && active === "legacy" && fallbackReason === "" && failures === 0) {
    return [];
  }
  return [
    `- Native voice pitch engine: requested ${requested} / active ${active} / fallback ${fallbackReason || "none"} / failures ${failures}`
  ];
};

const sanitizeNativeRuntime = (
  runtime: NativeRuntimeTelemetry | null,
  streamKey: string
): NativeRuntimeTelemetry | null => {
  if (!runtime) {
    return null;
  }

  const bitrateAdaptation = runtime.publisher.bitrateAdaptation
    ? normalizeNativeRuntimeBitrateAdaptation(runtime.publisher.bitrateAdaptation)
    : undefined;
  const sanitizedBitrateAdaptation = bitrateAdaptation
    ? normalizeNativeRuntimeBitrateAdaptation({
        ...bitrateAdaptation,
        controllerState: redactStreamKeyOccurrences(bitrateAdaptation.controllerState, streamKey),
        lastDecisionReason: redactStreamKeyOccurrences(bitrateAdaptation.lastDecisionReason, streamKey)
      })
    : undefined;
  const audioProcessing = runtime.audioProcessing
    ? normalizeNativeRuntimeAudioProcessing(runtime.audioProcessing)
    : undefined;
  return {
    ...runtime,
    message: redactStreamKeyOccurrences(runtime.message, streamKey),
    publisher: {
      ...runtime.publisher,
      ...(sanitizedBitrateAdaptation ? { bitrateAdaptation: sanitizedBitrateAdaptation } : {}),
      lastError: redactStreamKeyOccurrences(runtime.publisher.lastError, streamKey)
    },
    composition: {
      ...runtime.composition,
      message: redactStreamKeyOccurrences(runtime.composition.message, streamKey),
      appliedKinds: (runtime.composition.appliedKinds ?? []).map((kind) => redactStreamKeyOccurrences(kind, streamKey)),
      skippedKinds: runtime.composition.skippedKinds.map((kind) => redactStreamKeyOccurrences(kind, streamKey)),
      stillImageAssetMissingKinds: (runtime.composition.stillImageAssetMissingKinds ?? []).map((kind) =>
        redactStreamKeyOccurrences(kind, streamKey)
      )
    },
    audioProcessing: audioProcessing
      ? {
          ...audioProcessing,
          monitorLastError: redactStreamKeyOccurrences(audioProcessing.monitorLastError, streamKey),
          monitorLastRecoveryReason: redactStreamKeyOccurrences(
            audioProcessing.monitorLastRecoveryReason ?? "",
            streamKey
          ),
          encoderRecoveryLastReason: redactStreamKeyOccurrences(
            audioProcessing.encoderRecoveryLastReason ?? "",
            streamKey
          ),
          micCaptureLastRecoveryReason: redactStreamKeyOccurrences(
            audioProcessing.micCaptureLastRecoveryReason ?? "",
            streamKey
          ),
          playbackCaptureLastRecoveryReason: redactStreamKeyOccurrences(
            audioProcessing.playbackCaptureLastRecoveryReason ?? "",
            streamKey
          )
        }
      : undefined
  };
};

const sanitizeSessionSummaryRecoveryReasons = (
  summary: StreamSessionSummary,
  streamKey: string
): StreamSessionSummary => {
  if (!summary.nativeRuntime) {
    return summary;
  }

  return {
    ...summary,
    nativeRuntime: {
      ...summary.nativeRuntime,
      monitorLastRecoveryReason: redactStreamKeyOccurrences(
        summary.nativeRuntime.monitorLastRecoveryReason ?? "",
        streamKey
      ),
      micCaptureLastRecoveryReason: redactStreamKeyOccurrences(
        summary.nativeRuntime.micCaptureLastRecoveryReason ?? "",
        streamKey
      ),
      playbackCaptureLastRecoveryReason: redactStreamKeyOccurrences(
        summary.nativeRuntime.playbackCaptureLastRecoveryReason ?? "",
        streamKey
      ),
      ...sanitizeSessionSummaryVoicePitchEngineFields(summary.nativeRuntime)
    }
  };
};

// Retained summaries may come from persisted storage, so re-normalize any reported voice pitch engine fields (I-14).
const sanitizeSessionSummaryVoicePitchEngineFields = (
  runtime: NonNullable<StreamSessionSummary["nativeRuntime"]>
): Partial<NonNullable<StreamSessionSummary["nativeRuntime"]>> =>
  // Persisted data may carry a non-object nativeRuntime; `in` would throw on primitives.
  runtime === null || typeof runtime !== "object" || Array.isArray(runtime)
    ? {}
    : sanitizeVoicePitchEngineObjectFields(runtime);

const sanitizeVoicePitchEngineObjectFields = (
  runtime: NonNullable<StreamSessionSummary["nativeRuntime"]>
): Partial<NonNullable<StreamSessionSummary["nativeRuntime"]>> => ({
  ...("micEffectsVoicePitchEngineRequested" in runtime
    ? {
        micEffectsVoicePitchEngineRequested: normalizeNativeVoicePitchEngineTelemetry(
          runtime.micEffectsVoicePitchEngineRequested
        )
      }
    : {}),
  ...("micEffectsVoicePitchEngineActive" in runtime
    ? { micEffectsVoicePitchEngineActive: normalizeNativeVoicePitchEngineTelemetry(runtime.micEffectsVoicePitchEngineActive) }
    : {}),
  ...("micEffectsVoicePitchEngineFallbackReason" in runtime
    ? {
        micEffectsVoicePitchEngineFallbackReason: normalizeVoicePitchEngineFallbackReason(
          runtime.micEffectsVoicePitchEngineFallbackReason
        )
      }
    : {}),
  ...("micEffectsVoicePitchEngineFailureCount" in runtime
    ? {
        micEffectsVoicePitchEngineFailureCount: normalizeVoicePitchEngineFailureCount(
          runtime.micEffectsVoicePitchEngineFailureCount
        )
      }
    : {})
});

const formatNativeBitrateController = (runtime: NativeRuntimeTelemetry | null): string => {
  if (!runtime?.publisher.bitrateAdaptation) {
    return "not reported";
  }
  const adaptation = normalizeNativeRuntimeBitrateAdaptation(runtime?.publisher.bitrateAdaptation);
  return `owner ${adaptation.controlOwner} / state ${adaptation.controllerState} / effective ${adaptation.effectiveTargetKbps} kbps vs baseline ${adaptation.baselineTargetKbps} kbps / floor ${adaptation.floorTargetKbps} kbps / pending ${adaptation.pendingTargetKbps} kbps / reductions ${adaptation.automaticReductionCount} / restorations ${adaptation.automaticRestorationCount} / generation ${adaptation.publishGeneration} / reconnects ${adaptation.cumulativeReconnectCount}`;
};

const formatNativeBitrateSamples = (runtime: NativeRuntimeTelemetry | null): string => {
  if (!runtime?.publisher.bitrateAdaptation) {
    return "not reported";
  }
  const adaptation = normalizeNativeRuntimeBitrateAdaptation(runtime?.publisher.bitrateAdaptation);
  return `pressure ${adaptation.pressureSampleCount} / healthy ${adaptation.healthySampleCount} / cooldown ${adaptation.cooldownRemainingMs}ms / recovery eligible in ${adaptation.recoveryEligibleInMs}ms`;
};

const formatNativeBitrateLastDecision = (runtime: NativeRuntimeTelemetry | null): string => {
  if (!runtime?.publisher.bitrateAdaptation) {
    return "not reported";
  }
  const adaptation = normalizeNativeRuntimeBitrateAdaptation(runtime?.publisher.bitrateAdaptation);
  return `${formatNativeRuntimeTimestamp(adaptation.lastDecisionAt)} / ${adaptation.lastDecisionReason || "none"}`;
};

const formatNativeRuntimeTimestamp = (value: number): string => {
  if (value <= 0) {
    return "none";
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : `${value}ms`;
};

const formatNativeDeviceResources = (runtime: NativeRuntimeTelemetry | null): string => {
  const device = runtime?.device;
  if (!device) {
    return "not reported";
  }
  const battery = device.batteryLevelPercent >= 0 ? `${device.batteryLevelPercent}%` : "unknown";
  const sampledDate = new Date(device.sampledAt);
  const sampledAt = device.sampledAt > 0 && Number.isFinite(sampledDate.getTime())
    ? sampledDate.toISOString()
    : "unknown";
  const availableMemory = device.availableMemoryBytes >= 0
    ? `${Math.round(device.availableMemoryBytes / (1024 * 1024))} MiB`
    : "unknown";
  const memoryThreshold = device.memoryThresholdBytes >= 0
    ? `${Math.round(device.memoryThresholdBytes / (1024 * 1024))} MiB`
    : "unknown";
  const network = device.network
    ? ` / network ${device.network.transport} ${device.network.status} / constrained ${device.network.constrained ? "yes" : "no"} / metered ${device.network.metered ? "yes" : "no"} / expensive ${device.network.expensive ? "yes" : "no"} / down ${device.network.downstreamKbps} kbps / up ${device.network.upstreamKbps} kbps / switches ${device.network.changeCount} / changed ${formatNativeRuntimeTimestamp(device.network.changedAt)} / network sampled ${formatNativeRuntimeTimestamp(device.network.sampledAt)}`
    : "";
  return `thermal ${device.thermalState} (${device.thermalStatusCode}) / memory ${device.memoryPressureState} (${availableMemory} available, ${memoryThreshold} threshold) / battery ${battery} / charging ${device.charging ? "yes" : "no"} / source ${device.powerSource} / low power ${device.lowPowerMode ? "yes" : "no"}${network} / sampled ${sampledAt}`;
};

const formatAdvisorTarget = (target: StreamQualityAdvisorRecommendation["currentTarget"]): string =>
  `${target.profileName} (${target.width}x${target.height} / ${target.fps}fps / ${target.videoBitrateKbps} kbps, upload ${target.estimatedUploadKbps} kbps)`;

const parseEndpoint = (serverUrl: string): { host: string; application: string } => {
  try {
    const url = new URL(serverUrl.trim().replace(/\{stream_key\}.*/i, ""));
    return {
      host: url.host,
      application: url.pathname.replace(/^\/+|\/+$/g, "") || "-"
    };
  } catch {
    return { host: "", application: "" };
  }
};

const redactEndpointApplication = (application: string, streamKey: string): string =>
  redactLikelyEmbeddedStreamKeyPath(redactStreamKeyOccurrences(application, streamKey));

const redactPublishUrl = (publishUrl: string, streamKey: string): string => {
  return redactLikelyEmbeddedStreamKeyUrl(redactStreamKeyOccurrences(publishUrl, streamKey));
};

const redactStreamKeyOccurrences = (value: string, streamKey: string): string => {
  const candidates = streamKeyCandidates(streamKey);
  const redactedStreamKeys = candidates.reduce(
    (current, candidate) => replaceAll(current, candidate, redactStreamKey(candidate)),
    value
  );
  return redactSensitiveText(redactedStreamKeys);
};

const streamKeyCandidates = (streamKey: string): string[] => {
  const trimmed = streamKey.trim().replace(/^\/+/, "");
  const lastSegment = trimmed.split("/").filter(Boolean).at(-1) ?? "";
  return [...new Set([trimmed, lastSegment, encodeURIComponent(trimmed), encodeURIComponent(lastSegment)].filter((item) => item.length > 0))].sort(
    (left, right) => right.length - left.length
  );
};

const replaceAll = (value: string, search: string, replacement: string): string =>
  value.replace(new RegExp(escapeRegExp(search), "g"), replacement);

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const redactLikelyEmbeddedStreamKeyUrl = (value: string): string => {
  try {
    const url = new URL(value);
    return redactLikelyEmbeddedStreamKeyPath(value, url.pathname);
  } catch {
    return redactLikelyEmbeddedStreamKeyPath(value);
  }
};

const redactLikelyEmbeddedStreamKeyPath = (value: string, pathValue = value): string => {
  const segment = likelyEmbeddedStreamKeySegment(pathValue);
  if (!segment) {
    return value;
  }

  const decodedSegment = safeDecodeURIComponent(segment);
  const redactedSegment = redactStreamKey(decodedSegment);
  return replaceAll(replaceAll(value, segment, redactedSegment), encodeURIComponent(decodedSegment), redactedSegment);
};

const likelyEmbeddedStreamKeySegment = (pathValue: string): string | null => {
  const segments = pathValue.split("/").filter(Boolean);
  if (segments.length < 2) {
    return null;
  }

  const lastSegment = segments.at(-1) ?? "";
  return isLikelyStreamKeySegment(safeDecodeURIComponent(lastSegment)) ? lastSegment : null;
};

const isLikelyStreamKeySegment = (segment: string): boolean => {
  const normalized = segment.trim();
  if (normalized.length < 8) {
    return false;
  }
  if (/^live_[a-z0-9_]+$/i.test(normalized)) {
    return true;
  }
  return normalized.length >= 12 && /^[a-z0-9._-]+$/i.test(normalized) && /[0-9_-]/.test(normalized);
};

const safeDecodeURIComponent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const createTransportCheck = (protocol: string): DiagnosticCheck => {
  if (protocol === "rtmps") {
    return {
      code: "transport-secure",
      status: "pass",
      label: "Transport",
      message: "RTMPS is selected."
    };
  }
  return {
    code: "transport-plain-rtmp",
    status: "warn",
    label: "Transport",
    message: "RTMP is unencrypted. Prefer RTMPS when the platform supports it."
  };
};

const createEndpointCheck = (endpoint: { host: string; application: string }): DiagnosticCheck => {
  if (!endpoint.host) {
    return {
      code: "endpoint-invalid",
      status: "fail",
      label: "Endpoint",
      message: "Endpoint host could not be parsed."
    };
  }
  return {
    code: "endpoint-parsed",
    status: "pass",
    label: "Endpoint",
    message: `${endpoint.host}/${endpoint.application}`
  };
};

const createStreamKeyCheck = (streamKey: string): DiagnosticCheck => ({
  code: streamKey ? "stream-key-present" : "stream-key-missing",
  status: streamKey ? "pass" : "fail",
  label: "Stream key",
  message: streamKey ? "Stream key is present and redacted in diagnostics." : "Stream key is required before publishing."
});

const createSceneCheck = (scene: SceneDocument): DiagnosticCheck => {
  const visibleSources = scene.sources.filter((source) => source.visible);
  return {
    code: visibleSources.length > 0 ? "scene-visible" : "scene-empty",
    status: visibleSources.length > 0 ? "pass" : "fail",
    label: "Scene",
    message: `${visibleSources.length} visible source${visibleSources.length === 1 ? "" : "s"} ready.`
  };
};

const createEngineStateCheck = (snapshot: SnapshotLike, healthMessage: string): DiagnosticCheck => {
  if (snapshot.state.status === "failed") {
    return {
      code: "engine-failed",
      status: "fail",
      label: "Engine",
      message: healthMessage || "Streaming engine is in failed state."
    };
  }

  if (snapshot.state.status === "preparing" || snapshot.state.status === "stopping") {
    return {
      code: `engine-${snapshot.state.status}`,
      status: "info",
      label: "Engine",
      message: `Streaming engine is ${snapshot.state.status}.`
    };
  }

  return {
    code: `engine-${snapshot.state.status}`,
    status: "pass",
    label: "Engine",
    message: `Streaming engine state is ${snapshot.state.status}.`
  };
};

const createTelemetryBitrateCheck = (snapshot: SnapshotLike, targetVideoBitrateKbps: number): DiagnosticCheck => {
  if (snapshot.state.status !== "live" && snapshot.state.status !== "reconnecting") {
    return {
      code: "telemetry-idle",
      status: "info",
      label: "Telemetry",
      message: "Live telemetry will appear after the stream starts."
    };
  }

  const minimumHealthyBitrate = Math.round(targetVideoBitrateKbps * 0.75);
  if (snapshot.health.bitrateKbps < minimumHealthyBitrate) {
    return {
      code: "telemetry-bitrate-low",
      status: "warn",
      label: "Bitrate",
      message: `Current bitrate is below 75% of target video bitrate (${minimumHealthyBitrate} kbps).`
    };
  }

  return {
    code: "telemetry-bitrate-ok",
    status: "pass",
    label: "Bitrate",
    message: "Current bitrate is within the expected range."
  };
};

const createTelemetryFpsCheck = (snapshot: SnapshotLike, targetFps: number): DiagnosticCheck => {
  if (snapshot.state.status !== "live" && snapshot.state.status !== "reconnecting") {
    return {
      code: "telemetry-fps-idle",
      status: "info",
      label: "FPS",
      message: `${targetFps} fps target configured.`
    };
  }

  if (snapshot.health.fps < Math.max(1, targetFps - 5)) {
    return {
      code: "telemetry-fps-low",
      status: "warn",
      label: "FPS",
      message: `Current FPS is below target (${targetFps}).`
    };
  }

  return {
    code: "telemetry-fps-ok",
    status: "pass",
    label: "FPS",
    message: "Current FPS is close to target."
  };
};

const createTelemetryDropsCheck = (snapshot: SnapshotLike): DiagnosticCheck => {
  if (snapshot.state.status !== "live" && snapshot.state.status !== "reconnecting") {
    return {
      code: "telemetry-drops-idle",
      status: "info",
      label: "Dropped frames",
      message: "No dropped-frame telemetry yet."
    };
  }

  if (snapshot.health.droppedFrames > 0) {
    return {
      code: "telemetry-drops-present",
      status: "warn",
      label: "Dropped frames",
      message: `${snapshot.health.droppedFrames} dropped frame${snapshot.health.droppedFrames === 1 ? "" : "s"} reported.`
    };
  }

  return {
    code: "telemetry-drops-ok",
    status: "pass",
    label: "Dropped frames",
    message: "No dropped frames reported."
  };
};

const createReconnectCheck = (snapshot: SnapshotLike): DiagnosticCheck => {
  if (snapshot.health.reconnectAttempts > 0) {
    return {
      code: "telemetry-reconnects",
      status: "warn",
      label: "Reconnect",
      message: `${snapshot.health.reconnectAttempts} reconnect attempt${snapshot.health.reconnectAttempts === 1 ? "" : "s"} reported.`
    };
  }
  return {
    code: "telemetry-reconnects-ok",
    status: "pass",
    label: "Reconnect",
    message: "No reconnect attempts reported."
  };
};

const createQualityIncidentCheck = (incidents: StreamQualityIncident[]): DiagnosticCheck => {
  const summary = summarizeStreamQualityIncidents(incidents);
  if (incidents.some((incident) => incident.severity === "fail")) {
    return {
      code: "quality-incidents-critical",
      status: "fail",
      label: "Quality incidents",
      message: summary
    };
  }
  if (incidents.length > 0) {
    return {
      code: "quality-incidents-warn",
      status: "warn",
      label: "Quality incidents",
      message: summary
    };
  }
  return {
    code: "quality-incidents-ok",
    status: "pass",
    label: "Quality incidents",
    message: summary
  };
};

const createQualityAdvisorCheck = (advisor: StreamQualityAdvisorRecommendation): DiagnosticCheck => ({
  code: `quality-advisor-${advisor.action}`,
  status: advisor.severity,
  label: "Quality advisor",
  message: advisor.summary
});

const createFaceTrackingCheck = (faceTracking: FaceTrackingDiagnostics): DiagnosticCheck => ({
  code: `face-tracking-${faceTracking.status === "pass" ? "ready" : faceTracking.enabled ? "needs-attention" : "disabled"}`,
  status: faceTracking.status,
  label: "Face tracking",
  message: faceTracking.summary
});

const createEffectiveReadiness = (
  readiness: ReadinessReport,
  faceTracking: FaceTrackingDiagnostics,
  validationEvidence: StreamValidationEvidenceSummary
): ReadinessReport => {
  const issues = readiness.issues.filter(
    (issue) =>
      !shouldSuppressValidatedLive2DPreviewIssue(issue, readiness.issues, validationEvidence) &&
      !(
        (issue.code === "scene-vrm-preview" || issue.code === "scene-native-composition-preview-only-overlays") &&
        faceTracking.nativeVrmRendererReady &&
        !readiness.issues.some((candidate) => candidate.code.startsWith("scene-vrm-model-"))
      )
  );

  if (issues.length === readiness.issues.length) {
    return readiness;
  }

  const errorCount = issues.filter((issue) => issue.severity === "error").length;
  return {
    ...readiness,
    issues,
    errorCount,
    warningCount: issues.length - errorCount,
    canStart: errorCount === 0
  };
};

const createEffectiveNativeComposition = (
  composition: NativeCompositionReport,
  faceTracking: FaceTrackingDiagnostics
): NativeCompositionReport => {
  if (
    composition.coverage !== "preview-only-overlays" ||
    !faceTracking.nativeVrmRendererReady ||
    composition.assetIssueCount > 0 ||
    composition.unsupportedSourceKinds.some((kind) => kind !== "vrm")
  ) {
    return composition;
  }

  return {
    ...composition,
    status: "pass",
    coverage: "native-overlays",
    summary: `${faceTracking.visibleVrmCount} visible VRM/VRoid source${faceTracking.visibleVrmCount === 1 ? "" : "s"} are covered by retained native renderer proof.`,
    recommendedNextStep: "Keep the native VRM renderer proof with the release-candidate validation run.",
    previewOnlySourceCount: 0,
    requiresNativeCompositor: false,
    unsupportedSourceKinds: [],
    issues: composition.issues.filter((issue) => issue.sourceKind !== "vrm")
  };
};

const createNativeCompositionCheck = (composition: NativeCompositionReport): DiagnosticCheck => ({
  code: `native-composition-${composition.coverage}`,
  status: composition.status,
  label: "Native composition",
  message: composition.summary
});

const createAudioRouteCheck = (monitorSafety: AudioMonitorSafetyStatus): DiagnosticCheck => ({
  code: `audio-monitor-route-${monitorSafety.status}`,
  status: monitorSafety.status,
  label: "Audio monitor route",
  message: monitorSafety.summary
});

const createBroadcastMixerCheck = (mixer: BroadcastMixerProfile): DiagnosticCheck => {
  const micLive = !mixer.mic.muted && mixer.mic.volume > 0;
  const appLive = !mixer.appAudio.muted && mixer.appAudio.volume > 0;
  const chatLive = !mixer.chatReadout.muted && mixer.chatReadout.volume > 0;
  const summary = formatBroadcastMixerSummary(mixer);

  if (!micLive && !appLive && !chatLive) {
    return {
      code: "broadcast-mixer-silent",
      status: "fail",
      label: "Broadcast mixer",
      message: `All broadcast audio channels are muted or set to zero. ${summary}`
    };
  }

  if (!micLive) {
    return {
      code: "broadcast-mixer-mic-muted",
      status: "warn",
      label: "Broadcast mixer",
      message: `The mic channel is muted or set to zero in the broadcast mix. ${summary}`
    };
  }

  return {
    code: "broadcast-mixer-ready",
    status: "pass",
    label: "Broadcast mixer",
    message: summary
  };
};

const createBroadcastAudioGuardCheck = (audioGuard: BroadcastAudioGuardDiagnostics): DiagnosticCheck => ({
  code: `broadcast-audio-guard-${audioGuard.status}`,
  status: audioGuard.status,
  label: "Audio peak guard",
  message: audioGuard.summary
});

const createBroadcastAudioSilenceGuardCheck = (
  audioSilenceGuard: BroadcastAudioSilenceGuardDiagnostics
): DiagnosticCheck => ({
  code: `broadcast-audio-silence-guard-${audioSilenceGuard.status}`,
  status: audioSilenceGuard.status,
  label: "Audio silence guard",
  message: audioSilenceGuard.summary
});

const createTextOverlayCheck = (textOverlay: TextOverlayDiagnostics): DiagnosticCheck => ({
  code: `text-overlay-${textOverlay.status}`,
  status: textOverlay.status,
  label: "Text overlays",
  message: textOverlay.summary
});

const createLiveCaptionCheck = (liveCaption: LiveCaptionDiagnostics): DiagnosticCheck => ({
  code: `live-caption-${liveCaption.status}`,
  status: liveCaption.status,
  label: "Live captions",
  message: liveCaption.summary
});

const createNativeRuntimeCheck = (runtime: NativeRuntimeTelemetry | null): DiagnosticCheck => {
  if (!runtime) {
    return {
      code: "native-runtime-unavailable",
      status: "info",
      label: "Native runtime",
      message: "Native runtime telemetry is not available yet."
    };
  }
  const encoderFailurePolicy = runtime.publisher.encoderFailurePolicy;
  if (encoderFailurePolicy?.terminalFailureIssued) {
    return {
      code: "native-runtime-encoder-fail-closed",
      status: "fail",
      label: "Native runtime",
      message: `Native ${encoderFailurePolicy.lastFailureMedia || "media"} encoder failed closed${
        encoderFailurePolicy.lastFailureReason ? `: ${encoderFailurePolicy.lastFailureReason}` : "."
      }`
    };
  }
  if (runtime.publisher.lastError || runtime.publisher.state === "failed" || runtime.runtimeStatus === "failed") {
    return {
      code: "native-runtime-failed",
      status: "fail",
      label: "Native runtime",
      message: runtime.publisher.lastError || safeNativeRuntimeMessage(runtime) || "Native runtime reported a failure."
    };
  }
  if (runtime.stale) {
    return {
      code: "native-runtime-stale",
      status: "warn",
      label: "Native runtime",
      message: "Native runtime telemetry is stale."
    };
  }
  if (runtime.publisher.congested) {
    return {
      code: "native-runtime-congested",
      status: "warn",
      label: "Native runtime",
      message: `Native publisher is congested with ${runtime.publisher.itemsInCache}/${runtime.publisher.cacheSize} queued items.`
    };
  }
  if (
    encoderFailurePolicy &&
    (encoderFailurePolicy.videoConsecutiveFailureCount > 0 ||
      encoderFailurePolicy.audioConsecutiveFailureCount > 0)
  ) {
    return {
      code: encoderFailurePolicy.terminalFailureIssued
        ? "native-runtime-encoder-fail-closed"
        : "native-runtime-encoder-transient-failure",
      status: encoderFailurePolicy.terminalFailureIssued ? "fail" : "warn",
      label: "Native runtime",
      message: `Native ${encoderFailurePolicy.lastFailureMedia || "media"} encoder reported ${Math.max(
        encoderFailurePolicy.videoConsecutiveFailureCount,
        encoderFailurePolicy.audioConsecutiveFailureCount
      )} consecutive failure(s)${encoderFailurePolicy.lastFailureReason ? `: ${encoderFailurePolicy.lastFailureReason}` : "."}`
    };
  }
  const bitrateAdaptation = normalizeNativeRuntimeBitrateAdaptation(runtime.publisher.bitrateAdaptation);
  if (bitrateAdaptation.failureCount > 0 || bitrateAdaptation.status === "failed") {
    return {
      code: "native-runtime-live-video-bitrate-failed",
      status: "warn",
      label: "Native runtime",
      message: `Native encoder rejected ${bitrateAdaptation.failureCount} live video bitrate update(s); requested ${bitrateAdaptation.requestedTargetKbps} kbps while ${bitrateAdaptation.appliedTargetKbps} kbps remained applied.`
    };
  }
  const invalidNativeEncoderBackends =
    !isProductionNativeVideoEncoderBackend(runtime.platform, runtime.publisher.videoEncoderBackend) ||
    !isProductionNativeAudioEncoderBackend(runtime.platform, runtime.publisher.audioEncoderBackend);
  if (invalidNativeEncoderBackends) {
    const encoderProbeMessage =
      runtime.encoderProbe?.status === "pass"
        ? ` Active encoder output probe passed with ${runtime.encoderProbe.videoCodecName || "video"}/${runtime.encoderProbe.audioCodecName || "audio"}, but the publisher backend still reports ${runtime.publisher.videoEncoderBackend || "none"}/${runtime.publisher.audioEncoderBackend || "none"}.`
        : runtime.encoderProbe?.status === "fail"
          ? ` Active encoder output probe failed: ${runtime.encoderProbe.message}`
          : "";
    return {
      code: "native-runtime-encoder-backend",
      status: "warn",
      label: "Native runtime",
      message: `Native encoder backend ${runtime.publisher.videoEncoderBackend || "none"}/${runtime.publisher.audioEncoderBackend || "none"} is not accepted as production evidence for ${runtime.platform}.${encoderProbeMessage}`
    };
  }
  const missingAssetCount = runtime.composition.stillImageAssetMissingCount ?? 0;
  const stillImageAssetCount = runtime.composition.stillImageAssetCount ?? 0;
  const decodedStillImageAssetCount = runtime.composition.stillImageAssetDecodedCount ?? 0;
  const decodedStillImageAssetPixels = runtime.composition.stillImageAssetDecodedPixelCount ?? 0;
  const missingDecodedStillImageAssets =
    stillImageAssetCount > 0 &&
    (decodedStillImageAssetCount < stillImageAssetCount || decodedStillImageAssetPixels <= 0);
  const compositedStillImageAssetCount = runtime.composition.stillImageAssetCompositedCount ?? 0;
  const compositedStillImageAssetPixels = runtime.composition.stillImageAssetCompositedPixelCount ?? 0;
  const missingCompositedStillImageAssets =
    stillImageAssetCount > 0 &&
    (compositedStillImageAssetCount < stillImageAssetCount || compositedStillImageAssetPixels <= 0);
  const missingAndroidMediaCodecCompositorProof =
    runtime.platform === "android" &&
    isProductionNativeVideoEncoderBackend(runtime.platform, runtime.publisher.videoEncoderBackend) &&
    ((runtime.composition.runtimeCompositorBackend ?? "none") !== "android-canvas-mediacodec" ||
      (runtime.composition.runtimeCompositedFrameCount ?? 0) <= 0 ||
      (runtime.composition.runtimeCompositionFailureCount ?? 0) > 0);
  const missingIosReplayKitCompositorProof =
    runtime.platform === "ios" &&
    (runtime.composition.appliedCount ?? 0) > 0 &&
    ((runtime.composition.runtimeCompositorBackend ?? "none") !== "ios-replaykit-coregraphics" ||
      (runtime.composition.runtimeCompositedFrameCount ?? 0) <= 0 ||
      (runtime.composition.runtimeCompositionFailureCount ?? 0) > 0);
  const {
    renderer: live2dRenderer,
    invalidProductionBackend: invalidProductionLive2DRendererBackend,
    incomplete: incompleteLive2DRendering,
    malformedTelemetry: malformedLive2DTelemetry,
    untrustedSdk: untrustedLive2DSdk,
    inactivePoses: inactiveLive2DPoses,
    missingPoseCountReported: live2dMissingPoseCountReported,
    withholdMessage: withholdLive2DCompositionMessage,
    recoveredFailure: recoveredLive2DFailure,
    excessiveLatency: excessiveLive2DLatency
  } = assessLive2DRendering(runtime);
  const live2dSourceCount = live2dRenderer.sourceCount;
  const missingLive2DPoseCount = live2dRenderer.missingPoseCount;
  const missingVrmPoseCount = runtime.composition.vrmMissingPoseCount ?? 0;
  const vrmSourceCount = runtime.composition.vrmSourceCount ?? 0;
  const vrmRendererStatus = runtime.composition.vrmRendererStatus ?? (vrmSourceCount > 0 ? "unavailable" : "not-required");
  const hasProductionVrmRendererBackend = isProductionVrmRendererBackend(
    runtime.platform,
    runtime.composition.vrmRendererBackend
  );
  const invalidProductionVrmRendererBackend =
    vrmSourceCount > 0 && vrmRendererStatus === "ready" && !hasProductionVrmRendererBackend;
  const vrmRenderedSourceCount = runtime.composition.vrmRenderedSourceCount ?? 0;
  const vrmRenderMissingCount = runtime.composition.vrmRenderMissingCount ?? Math.max(0, vrmSourceCount - vrmRenderedSourceCount);
  const vrmRenderFailureCount = runtime.composition.vrmRenderFailureCount ?? 0;
  const vrmModelLoadedCount = runtime.composition.vrmModelLoadedCount ?? 0;
  const incompleteVrmModelMetadata =
    vrmModelLoadedCount > 0 && ((runtime.composition.vrmHumanoidBoneCount ?? 0) === 0 || (runtime.composition.vrmExpressionCount ?? 0) === 0);
  const incompleteVrmRenderability =
    vrmModelLoadedCount > 0 &&
    ((runtime.composition.vrmMeshPrimitiveCount ?? 0) === 0 ||
      (runtime.composition.vrmSkinnedMeshPrimitiveCount ?? 0) === 0 ||
      (runtime.composition.vrmSkinJointCount ?? 0) === 0 ||
      (runtime.composition.vrmPositionAccessorCount ?? 0) === 0 ||
      (runtime.composition.vrmVertexCount ?? 0) === 0 ||
      (runtime.composition.vrmTrianglePrimitiveCount ?? 0) < (runtime.composition.vrmMeshPrimitiveCount ?? 0) ||
      (runtime.composition.vrmUnsupportedPrimitiveModeCount ?? 0) > 0 ||
      (runtime.composition.vrmUnsupportedImageMimeCount ?? 0) > 0 ||
      ((runtime.composition.vrmImageCount ?? 0) > 0 && (runtime.composition.vrmTexcoordAccessorCount ?? 0) === 0) ||
      (runtime.composition.vrmSkinningAttributePrimitiveCount ?? 0) <
        (runtime.composition.vrmSkinnedMeshPrimitiveCount ?? 0));
  const incompleteVrmPoseMapping =
    vrmModelLoadedCount > 0 &&
    ((runtime.composition.vrmPoseBoneUnsupportedCount ?? 0) > 0 ||
      (runtime.composition.vrmPoseExpressionUnsupportedCount ?? 0) > 0);
  const incompleteVrmRendering =
    vrmSourceCount > 0 &&
    (vrmRendererStatus !== "ready" ||
      invalidProductionVrmRendererBackend ||
      vrmRenderedSourceCount < vrmSourceCount ||
      vrmRenderMissingCount > 0 ||
      vrmRenderFailureCount > 0 ||
      incompleteVrmModelMetadata ||
      incompleteVrmRenderability ||
      incompleteVrmPoseMapping);
  if (
    runtime.composition.status === "pending" ||
    runtime.composition.status === "failed" ||
    missingAssetCount > 0 ||
    missingDecodedStillImageAssets ||
    missingCompositedStillImageAssets ||
    missingAndroidMediaCodecCompositorProof ||
    missingIosReplayKitCompositorProof ||
    (live2dSourceCount > 0 && missingLive2DPoseCount > 0) ||
    incompleteLive2DRendering ||
    missingVrmPoseCount > 0 ||
    incompleteVrmRendering
  ) {
    return {
      code: `native-runtime-composition-${runtime.composition.status}`,
      status: "warn",
      label: "Native runtime",
      message:
        // The free-form native message must not replace the bounded Live2D renderer warning.
        (withholdLive2DCompositionMessage ? "" : runtime.composition.message) ||
        (missingAssetCount > 0
          ? `Native compositor could not load ${missingAssetCount} still-image asset${missingAssetCount === 1 ? "" : "s"}.`
          : missingDecodedStillImageAssets
            ? `Native compositor decoded ${decodedStillImageAssetCount}/${stillImageAssetCount} still-image assets with ${decodedStillImageAssetPixels} pixels.`
            : missingCompositedStillImageAssets
              ? `Native compositor composited ${compositedStillImageAssetCount}/${stillImageAssetCount} still-image assets with ${compositedStillImageAssetPixels} pixels.`
              : missingAndroidMediaCodecCompositorProof
                ? `Android MediaCodec compositor proof is incomplete: backend ${runtime.composition.runtimeCompositorBackend || "none"}, frames ${runtime.composition.runtimeCompositedFrameCount ?? 0}, failures ${runtime.composition.runtimeCompositionFailureCount ?? 0}.`
                : missingIosReplayKitCompositorProof
                  ? `iOS ReplayKit compositor proof is incomplete: backend ${runtime.composition.runtimeCompositorBackend || "none"}, frames ${runtime.composition.runtimeCompositedFrameCount ?? 0}, failures ${runtime.composition.runtimeCompositionFailureCount ?? 0}.`
                  : live2dSourceCount > 0 && missingLive2DPoseCount > 0
                    ? `Native compositor is missing ${missingLive2DPoseCount} Live2D pose payload${missingLive2DPoseCount === 1 ? "" : "s"}.`
                  : invalidProductionLive2DRendererBackend
                    ? `Native Live2D renderer backend ${live2dRenderer.backend} is not accepted as production evidence for ${runtime.platform}.`
                  : malformedLive2DTelemetry
                    ? "Native Live2D renderer telemetry has non-numeric or negative values and cannot be accepted as evidence."
                  : untrustedLive2DSdk
                    ? `Native Live2D SDK is ${live2dRenderer.sdkTrustLevel}; release evidence requires a release-trusted SDK.`
                  : inactiveLive2DPoses
                    ? `Native Live2D has ${live2dRenderer.activePoseCount}/${live2dSourceCount} active poses; every source needs an active pose.`
                  : incompleteLive2DRendering
                    ? `Native Live2D renderer is ${live2dRenderer.status} (${live2dRenderer.renderedSourceCount}/${live2dSourceCount} rendered, pose payloads ${live2dRenderer.posePayloadCount}/${live2dSourceCount}, missing poses ${live2dMissingPoseCountReported ? live2dRenderer.missingPoseCount : "unreported"}, sdk core ${live2dRenderer.sdkCoreVersion}, models ${live2dRenderer.modelLoadedCount}/${live2dSourceCount}, pixels ${live2dRenderer.renderedPixelCount}, missing ${live2dRenderer.missingCount}, failed ${live2dRenderer.failureCountReported ? live2dRenderer.failureCount : "unreported"}, pose applied ${live2dRenderer.poseAppliedSourceCount}/${live2dSourceCount}, attempts ${live2dRenderer.attemptCount}, success ${live2dRenderer.successCount}${live2dRenderer.evidenceUnsettled ? ", evidence unsettled" : ""}, sdk ${live2dRenderer.sdkAvailable ? "available" : "unavailable"}).`
                  : missingVrmPoseCount > 0
              ? `Native compositor is missing ${missingVrmPoseCount} VRM pose payload${missingVrmPoseCount === 1 ? "" : "s"}.`
              : incompleteVrmModelMetadata
                ? "Native VRM model metadata is missing humanoid bones or expressions."
                : incompleteVrmRenderability
                  ? "Native VRM model metadata is missing triangle primitives, POSITION vertices, textured UVs, supported PNG/JPEG images, skinned meshes, skin joints, or skinning attributes."
                  : incompleteVrmPoseMapping
                    ? "Native VRM pose payload has bones or expressions unsupported by the loaded model."
                    : invalidProductionVrmRendererBackend
                      ? `Native VRM renderer backend ${runtime.composition.vrmRendererBackend || "none"} is not accepted as production evidence for ${runtime.platform}.`
                    : incompleteVrmRendering
                      ? `Native VRM renderer is ${vrmRendererStatus} (${vrmRenderedSourceCount}/${vrmSourceCount} rendered).`
                      : "Native compositor has pending or failed sources.")
    };
  }
  if (excessiveLive2DLatency) {
    return {
      code: "native-runtime-live2d-render-latency",
      status: "warn",
      label: "Native runtime",
      message: `Native Live2D rendering reached ${live2dRenderer.maxRenderDurationMs} ms; keep render attempts at or below 1000 ms.`
    };
  }
  // Active source failures are reported above; a remaining failure code means rendering has since recovered.
  if (recoveredLive2DFailure) {
    return {
      code: "native-runtime-live2d-render-recovered-failures",
      status: "warn",
      label: "Native runtime",
      message: `Native Live2D rendering recovered from a render failure; last failure ${live2dRenderer.lastFailureCode}.`
    };
  }
  const vrmMaxRenderDurationMs = runtime.composition.vrmMaxRenderDurationMs ?? 0;
  const vrmRenderAttemptCount = runtime.composition.vrmRenderAttemptCount ?? 0;
  if (vrmRenderAttemptCount > 0 && vrmMaxRenderDurationMs > 1_000) {
    return {
      code: "native-runtime-vrm-render-latency",
      status: "warn",
      label: "Native runtime",
      message: `Native VRM rendering reached ${vrmMaxRenderDurationMs} ms; keep render attempts at or below 1000 ms.`
    };
  }
  const vrmRenderFailureAttemptCount = runtime.composition.vrmRenderFailureAttemptCount ?? 0;
  if (vrmRenderAttemptCount > 0 && vrmRenderFailureAttemptCount > 0) {
    return {
      code: "native-runtime-vrm-render-recovered-failures",
      status: "warn",
      label: "Native runtime",
      message: `Native VRM rendering recovered after ${vrmRenderFailureAttemptCount} failed attempt${vrmRenderFailureAttemptCount === 1 ? "" : "s"}; last failure ${normalizeNativeVrmRenderFailureCode(runtime.composition.vrmLastRenderFailureCode)}.`
    };
  }
  const continuity = normalizeNativeRuntimeContinuity(runtime.continuity);
  const continuityExpected =
    runtime.runtimeStatus === "live" ||
    runtime.runtimeStatus === "reconnecting" ||
    runtime.publisher.state === "published" ||
    runtime.publisher.state === "reconnecting";
  if (continuity.videoStalled || continuity.audioStalled) {
    const stalledMedia =
      continuity.videoStalled && continuity.audioStalled
        ? "video and audio"
        : continuity.videoStalled
          ? "video"
          : "audio";
    return {
      code: `native-runtime-continuity-${continuity.status}`,
      status: "warn",
      label: "Native runtime",
      message: `Native publisher ${stalledMedia} has stopped advancing for ${Math.max(continuity.videoStallDurationMs, continuity.audioStallDurationMs)} ms.`
    };
  }
  if (continuityExpected && (continuity.status === "unknown" || continuity.status === "inactive")) {
    return {
      code: "native-runtime-continuity-unavailable",
      status: "warn",
      label: "Native runtime",
      message: "Native media continuity telemetry is unavailable while the publisher is active."
    };
  }
  if (continuityExpected && continuity.status === "warming-up") {
    return {
      code: "native-runtime-continuity-warming-up",
      status: "info",
      label: "Native runtime",
      message: `Native media continuity watchdog is warming up for ${continuity.stallThresholdMs} ms.`
    };
  }
  if (continuity.videoStallCount > 0 || continuity.audioStallCount > 0) {
    return {
      code: "native-runtime-continuity-recovered",
      status: "warn",
      label: "Native runtime",
      message: `Native media recovered after ${continuity.videoStallCount} video and ${continuity.audioStallCount} audio stall incident(s); longest ${continuity.maxVideoStallDurationMs} ms video / ${continuity.maxAudioStallDurationMs} ms audio.`
    };
  }
  const avSync = normalizeNativeRuntimeAvSync(runtime.avSync);
  if (continuityExpected && avSync.status === "unknown") {
    return {
      code: "native-runtime-av-sync-unavailable",
      status: "warn",
      label: "Native runtime",
      message: "Native RTMP A/V timestamp drift telemetry is unavailable while the publisher is active."
    };
  }
  if (continuityExpected && avSync.status === "warming-up") {
    return {
      code: "native-runtime-av-sync-warming-up",
      status: "info",
      label: "Native runtime",
      message: "Native RTMP A/V timestamp drift telemetry is waiting for both media tracks."
    };
  }
  if (avSync.critical || avSync.criticalIncidentCount > 0) {
    return {
      code: "native-runtime-av-sync-critical",
      status: "warn",
      label: "Native runtime",
      message: `Native RTMP A/V drift reached ${avSync.maxAbsSkewMs} ms with ${avSync.criticalIncidentCount} critical incident(s); current skew ${avSync.skewMs} ms.`
    };
  }
  if (avSync.status === "video-leading" || avSync.status === "audio-leading") {
    const leadingTrack = avSync.status === "video-leading" ? "Video" : "Audio";
    return {
      code: `native-runtime-av-sync-${avSync.status}`,
      status: "warn",
      label: "Native runtime",
      message: `${leadingTrack} RTMP timestamps lead by ${Math.abs(avSync.skewMs)} ms; warning threshold ${avSync.warningThresholdMs} ms.`
    };
  }
  if (avSync.outOfSyncIncidentCount > 0) {
    return {
      code: "native-runtime-av-sync-recovered",
      status: "warn",
      label: "Native runtime",
      message: `Native RTMP A/V drift recovered after ${avSync.outOfSyncIncidentCount} incident(s); maximum ${avSync.maxAbsSkewMs} ms.`
    };
  }
  if (avSync.outOfSyncSampleCount > 0 || avSync.maxAbsSkewMs > avSync.warningThresholdMs) {
    return {
      code: "native-runtime-av-sync-transient",
      status: "warn",
      label: "Native runtime",
      message: `Native RTMP A/V drift recovered without a confirmed incident, but ${avSync.outOfSyncSampleCount} paired sample(s) exceeded ${avSync.warningThresholdMs} ms; maximum ${avSync.maxAbsSkewMs} ms.`
    };
  }
  return {
    code: `native-runtime-${runtime.platform}`,
    status: "pass",
    label: "Native runtime",
    message: safeNativeRuntimeMessage(runtime) || "Native runtime telemetry is current."
  };
};

const createHistoryCheck = (history: StreamHealthHistorySummary): DiagnosticCheck => {
  if (history.stability === "unstable") {
    return {
      code: "history-unstable",
      status: "warn",
      label: "Health history",
      message: history.summary
    };
  }
  if (history.stability === "watch") {
    return {
      code: "history-watch",
      status: "warn",
      label: "Health history",
      message: history.summary
    };
  }
  if (history.stability === "stable") {
    return {
      code: "history-stable",
      status: "pass",
      label: "Health history",
      message: history.summary
    };
  }
  return {
    code: "history-empty",
    status: "info",
    label: "Health history",
    message: history.summary
  };
};

const createRecoveryCheck = (recovery: StreamRecoveryStatus): DiagnosticCheck => ({
  code: `recovery-${recovery.mode}`,
  status: recovery.severity,
  label: "Recovery",
  message: recovery.message
});

const toTimestampMs = (value: number | Date): number =>
  value instanceof Date ? value.getTime() : Number.isFinite(value) ? value : Date.now();

const summaryStatus = (checks: DiagnosticCheck[]): DiagnosticStatus => {
  if (checks.some((check) => check.status === "fail")) {
    return "fail";
  }
  if (checks.some((check) => check.status === "warn")) {
    return "warn";
  }
  return "pass";
};

const summaryText = (status: DiagnosticStatus, checks: DiagnosticCheck[]): string => {
  const failures = checks.filter((check) => check.status === "fail").length;
  const warnings = checks.filter((check) => check.status === "warn").length;
  if (status === "fail") {
    return `${failures} blocking diagnostic${failures === 1 ? "" : "s"} before live.`;
  }
  if (status === "warn") {
    return `${warnings} diagnostic warning${warnings === 1 ? "" : "s"} to review.`;
  }
  return "Diagnostics are clean for the configured target.";
};

function formatEncoderSettings({ encoderSettings: e, encoderSettingsApplied }: StreamDiagnostics["quality"]) {
  return `- Encoder settings: keyframe ${e.keyframeIntervalSec} s / ${e.videoProfile} / ${e.bitrateMode.toUpperCase()} / ${e.audioSampleRateHz} Hz / ${e.audioChannels} ch / native ${encoderSettingsApplied ? "applied" : "defaults in use"}`;
}
