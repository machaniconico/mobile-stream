import {
  qualityFrameRateOptions,
  qualityProfiles, sparseEncoderSettings,
  selectQualityPresetPreservingOrientation,
  type QualityProfile,
  type StudioProfile
} from "./profiles";
import { isEffectiveEncoderFpsWithinTolerance } from "./effectiveEncoderOutput";
import type { StreamHealthHistorySummary } from "./streamHealthHistory";
import type { StreamQualityIncident } from "./streamQualityIncidents";
import type { StreamRecoveryStatus } from "./streamRecovery";

export type StreamQualityAdvisorAction = "maintain" | "monitor" | "lower-quality" | "reconnect" | "stop";
export type StreamQualityAdvisorSeverity = "pass" | "warn" | "fail" | "info";

export interface StreamQualityAdvisorTarget {
  profileId: string | null;
  profileName: string;
  width: number;
  height: number;
  fps: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  estimatedUploadKbps: number;
}

export interface StreamQualityAdvisorRecommendation {
  action: StreamQualityAdvisorAction;
  severity: StreamQualityAdvisorSeverity;
  summary: string;
  reason: string;
  recommendation: string;
  currentTarget: StreamQualityAdvisorTarget;
  suggestedTarget: StreamQualityAdvisorTarget | null;
}

export interface StreamQualityLiveUpdateCapabilities {
  videoBitrate: boolean;
  audioBitrate: boolean;
  fps: boolean;
}

const deviceCadencePressureCodes: StreamQualityIncident["code"][] = [
  "thermal-fair", "thermal-serious", "thermal-critical", "memory-warning", "memory-critical",
  "battery-low", "battery-critical", "low-power-mode"
];

export const streamQualityAdvisorDefaultProfiles: QualityProfile[] = qualityProfiles.slice(0, 3);

export const createStreamQualityAdvisor = ({
  quality,
  incidents,
  history,
  recovery,
  availableProfiles = streamQualityAdvisorDefaultProfiles
}: {
  quality: QualityProfile;
  incidents: StreamQualityIncident[];
  history: StreamHealthHistorySummary;
  recovery: StreamRecoveryStatus;
  availableProfiles?: QualityProfile[];
}): StreamQualityAdvisorRecommendation => {
  const currentTarget = toAdvisorTarget(quality);
  const encoderFpsMismatch = incidents.find((incident) => incident.code === "encoder-fps-mismatch") ?? null;
  const encoderFpsMismatchDirection = getEncoderFpsMismatchDirection(encoderFpsMismatch, quality.fps);
  const preferredFps = encoderFpsMismatchDirection === "below" && encoderFpsMismatch?.observedFps !== undefined
    ? preferredFpsForEncoderMismatch(quality.fps, encoderFpsMismatch.observedFps, hasAnyIncident(incidents, deviceCadencePressureCodes))
    : null;
  const unsupportedObservedCadence = encoderFpsMismatchDirection === "below" && preferredFps === null;
  const suggestedTarget = unsupportedObservedCadence ? null : createSuggestedTarget(quality, incidents, availableProfiles, preferredFps);
  const hasMissingTelemetry = hasAnyIncident(incidents, ["bitrate-missing", "fps-missing"]);
  const hasCriticalIncident = incidents.some((incident) => incident.severity === "fail");
  const hasWarningIncident = incidents.some((incident) => incident.severity === "warn");
  const hasReconnectRisk = hasAnyIncident(incidents, ["reconnects"]) || history.observedReconnectAttempts > 0;
  const hasCriticalDevicePressure = hasAnyIncident(incidents, ["thermal-critical", "battery-critical"]);
  const hasCriticalMemoryPressure = hasAnyIncident(incidents, ["memory-critical"]);
  const hasUnavailableNetwork = hasAnyIncident(incidents, ["network-unavailable"]);
  const hasEncoderResolutionMismatch = hasAnyIncident(incidents, ["encoder-resolution-mismatch"]);
  const hasUnverifiedEncoderOutput = incidents.some(
    (incident) => incident.code === "encoder-output-unverified" && incident.severity === "fail"
  );

  if (recovery.recommendedAction === "stop") {
    return createRecommendation({
      action: "stop",
      severity: "fail",
      summary: "Stop recommended before quality tuning.",
      reason: recovery.message,
      recommendation: suggestedTarget
        ? "Stop the stream, verify ingest health, then restart with the suggested lower quality target."
        : "Stop the stream and verify ingest health before restarting.",
      currentTarget,
      suggestedTarget
    });
  }

  if (hasCriticalDevicePressure) {
    return createRecommendation({
      action: "stop",
      severity: "fail",
      summary: "Stop recommended for device safety.",
      reason: incidentReason(incidents),
      recommendation:
        "Cool the device or connect stable power before continuing. Do not rely on an automatic quality change when shutdown risk is critical.",
      currentTarget,
      suggestedTarget
    });
  }

  if (hasCriticalMemoryPressure) {
    return createRecommendation({
      action: "stop",
      severity: "fail",
      summary: "Stop recommended for critical memory pressure.",
      reason: incidentReason(incidents),
      recommendation: suggestedTarget
        ? "Stop the stream, close other apps, then restart with fewer scene sources and the suggested lower quality target."
        : "Stop the stream, close other apps, then restart with fewer scene sources.",
      currentTarget,
      suggestedTarget
    });
  }

  if (hasUnavailableNetwork) {
    return createRecommendation({
      action: "reconnect",
      severity: "fail",
      summary: "Network connection is unavailable.",
      reason: incidentReason(incidents),
      recommendation: "Check the device network path, restore connectivity, then reconnect the stream.",
      currentTarget,
      suggestedTarget: null
    });
  }

  if (hasEncoderResolutionMismatch) {
    return createRecommendation({
      action: "stop",
      severity: "fail",
      summary: "Stop recommended for an encoder resolution mismatch.",
      reason: incidentReason(incidents),
      recommendation:
        "Stop and recreate the native encoder with the selected resolution. Run the device encoder check before another public stream if the mismatch repeats.",
      currentTarget,
      suggestedTarget: null
    });
  }

  if (encoderFpsMismatch && encoderFpsMismatchDirection !== "below") {
    return createRecommendation({
      action: "stop",
      severity: "fail",
      summary: encoderFpsMismatchDirection === "above"
        ? "Stop recommended because encoder FPS exceeds the selected target."
        : "Stop recommended for an unclassified encoder FPS mismatch.",
      reason: incidentReason(incidents),
      recommendation:
        "Stop and recreate the native encoder with the selected frame rate. Run the device encoder check before another public stream if the mismatch repeats.",
      currentTarget,
      suggestedTarget: null
    });
  }

  if (unsupportedObservedCadence) {
    return createRecommendation({
      action: "stop",
      severity: "fail",
      summary: "Measured encoder FPS is below the supported frame-rate range.",
      reason: encoderFpsMismatch?.message ?? incidentReason(incidents),
      recommendation: "Stop, then reduce scene load or output resolution before restarting and rechecking the measured frame rate.",
      currentTarget,
      suggestedTarget: null
    });
  }

  if (hasUnverifiedEncoderOutput) {
    return createRecommendation({
      action: "reconnect",
      severity: "fail",
      summary: "Native encoder output proof is missing.",
      reason: incidentReason(incidents),
      recommendation:
        "Reconnect once to request fresh publisher evidence. Stop and restart the encoder if H.264/AAC output proof still does not appear.",
      currentTarget,
      suggestedTarget: null
    });
  }

  if (hasMissingTelemetry) {
    return createRecommendation({
      action: "reconnect",
      severity: "fail",
      summary: "Telemetry is missing during a live session.",
      reason: incidentReason(incidents) || recovery.message,
      recommendation: suggestedTarget
        ? "Reconnect first. If missing telemetry repeats, restart with the suggested lower quality target."
        : "Reconnect first. If telemetry is still missing, stop and check encoder output before restarting.",
      currentTarget,
      suggestedTarget
    });
  }

  if (hasCriticalIncident || recovery.recommendedAction === "reconnect" || history.stability === "unstable") {
    return createRecommendation({
      action: "lower-quality",
      severity: hasCriticalIncident || recovery.recommendedAction === "reconnect" ? "fail" : "warn",
      summary: suggestedTarget
        ? "Lower quality is recommended for the next attempt."
        : "Stream quality is unstable; no lower target was selected.",
      reason: incidentReason(incidents) || history.summary || recovery.message,
      recommendation: suggestedTarget
        ? `Use ${suggestedTarget.profileName} or an equivalent ${suggestedTarget.videoBitrateKbps} kbps / ${suggestedTarget.fps} fps target before the next long stream.`
        : "Check upload stability and reduce scene load before the next stream.",
      currentTarget,
      suggestedTarget
    });
  }

  if (hasWarningIncident || hasReconnectRisk || history.stability === "watch" || recovery.recommendedAction === "monitor") {
    return createRecommendation({
      action: "monitor",
      severity: "warn",
      summary: "Monitor quality before changing profile.",
      reason: incidentReason(incidents) || history.summary || recovery.message,
      recommendation: suggestedTarget
        ? `Hold current settings briefly. If warnings persist, switch to ${suggestedTarget.profileName}.`
        : "Hold current settings briefly. If warnings persist, check upload stability and reduce scene load.",
      currentTarget,
      suggestedTarget
    });
  }

  return createRecommendation({
    action: "maintain",
    severity: recovery.mode === "idle" ? "info" : "pass",
    summary: "Current quality target is acceptable.",
    reason: history.summary,
    recommendation: "Keep the current target as the known-good baseline.",
    currentTarget,
    suggestedTarget: null
  });
};

export const applyStreamQualityAdvisorTarget = (
  profile: StudioProfile,
  target: StreamQualityAdvisorTarget | null
): StudioProfile => {
  if (!target) {
    return profile;
  }

  const preset = target.profileId ? qualityProfiles.find((quality) => quality.id === target.profileId) : null;
  const encoder = sparseEncoderSettings(profile.quality);
  const quality = preset ? (Object.keys(encoder).length
    ? { ...preset, id: "quality-advisor-custom", ...encoder }
    : preset) : {
    ...encoder,
    id: target.profileId ?? "quality-advisor-custom",
    name: target.profileName,
    width: target.width,
    height: target.height,
    fps: toSupportedFps(target.fps),
    videoBitrateKbps: target.videoBitrateKbps,
    audioBitrateKbps: target.audioBitrateKbps
  };

  return {
    ...profile,
    quality
  };
};

export const commitAppliedLiveQuality = (
  current: StudioProfile,
  requestedFrom: StudioProfile,
  appliedQuality: StudioProfile["quality"]
): StudioProfile => {
  if (current.quality !== requestedFrom.quality || current.destination !== requestedFrom.destination) {
    return current;
  }
  return { ...current, quality: appliedQuality };
};

export const canApplyStreamQualityAdvisorTargetLive = (
  profile: StudioProfile,
  target: StreamQualityAdvisorTarget | null,
  capabilities: StreamQualityLiveUpdateCapabilities = {
    videoBitrate: false,
    audioBitrate: false,
    fps: false
  }
): boolean =>
  Boolean(
    target &&
      target.width === profile.quality.width &&
      target.height === profile.quality.height &&
      target.videoBitrateKbps <= profile.quality.videoBitrateKbps &&
      target.audioBitrateKbps <= profile.quality.audioBitrateKbps &&
      target.fps <= profile.quality.fps &&
      (target.videoBitrateKbps === profile.quality.videoBitrateKbps || capabilities.videoBitrate) &&
      (target.audioBitrateKbps === profile.quality.audioBitrateKbps || capabilities.audioBitrate) &&
      (target.fps === profile.quality.fps || capabilities.fps)
  );

const createRecommendation = (recommendation: StreamQualityAdvisorRecommendation): StreamQualityAdvisorRecommendation =>
  recommendation;

const createSuggestedTarget = (
  quality: QualityProfile,
  incidents: StreamQualityIncident[],
  availableProfiles: QualityProfile[],
  preferredFps: QualityProfile["fps"] | null
): StreamQualityAdvisorTarget | null => {
  const lowerProfile = chooseLowerProfile(quality, incidents, availableProfiles, preferredFps);
  if (lowerProfile) {
    const selectedProfile = selectQualityPresetPreservingOrientation(quality, lowerProfile);
    if (selectedProfile.audioBitrateKbps > quality.audioBitrateKbps) {
      return toAdvisorTarget({
        ...selectedProfile,
        name: `${selectedProfile.name} (${quality.audioBitrateKbps} kbps AAC)`,
        audioBitrateKbps: quality.audioBitrateKbps
      }, null);
    }
    return toAdvisorTarget(selectedProfile, selectedProfile === lowerProfile ? lowerProfile.id : null);
  }

  if (incidents.length === 0) {
    return null;
  }

  return createCustomLowerTarget(quality, preferredFps);
};

const chooseLowerProfile = (
  quality: QualityProfile,
  incidents: StreamQualityIncident[],
  availableProfiles: QualityProfile[],
  preferredFps: QualityProfile["fps"] | null
): QualityProfile | null => {
  const preferThirtyFps =
    quality.fps > 30 ||
    hasAnyIncident(incidents, [
      "fps-critical",
      "fps-low",
      "fps-missing",
      "encoder-fps-mismatch",
      ...deviceCadencePressureCodes
    ]);
  const maximumFps = preferThirtyFps ? Math.min(30, quality.fps) : quality.fps;
  const currentPixelsPerFrame = quality.width * quality.height;
  const currentPixelsPerSecond = currentPixelsPerFrame * quality.fps;
  const currentQualityCost = qualityCost(quality);
  const candidates = availableProfiles
    .filter((profile) => profile.id !== quality.id)
    .filter((profile) => profile.videoBitrateKbps < quality.videoBitrateKbps)
    .filter((profile) => preferredFps === null ? profile.fps <= maximumFps : profile.fps === preferredFps)
    .filter((profile) => profile.width * profile.height <= currentPixelsPerFrame)
    .filter((profile) => profile.width * profile.height * profile.fps <= currentPixelsPerSecond)
    .filter((profile) => qualityCost(profile) < currentQualityCost)
    .sort((left, right) => qualityCost(right) - qualityCost(left));

  return candidates[0] ?? null;
};

const createCustomLowerTarget = (
  quality: QualityProfile,
  preferredFps: QualityProfile["fps"] | null
): StreamQualityAdvisorTarget | null => {
  const videoBitrateKbps = roundToHundred(Math.max(900, Math.round(quality.videoBitrateKbps * 0.72)));
  const bitrateLowered = videoBitrateKbps < quality.videoBitrateKbps;
  const requestedFps = preferredFps ?? (quality.fps > 30 ? 30 : !bitrateLowered && quality.fps > 24 ? 24 : quality.fps);
  const fps = Math.min(quality.fps, requestedFps);
  if (!bitrateLowered && fps >= quality.fps) {
    return null;
  }
  const portrait = quality.height > quality.width;
  return {
    profileId: null,
    profileName: `Custom safer ${Math.min(quality.width, quality.height)}p${fps}${portrait ? " Portrait" : ""}`,
    width: quality.width,
    height: quality.height,
    fps,
    videoBitrateKbps,
    audioBitrateKbps: quality.audioBitrateKbps,
    estimatedUploadKbps: estimateUploadKbps(videoBitrateKbps, quality.audioBitrateKbps)
  };
};

const toAdvisorTarget = (
  quality: QualityProfile,
  profileId: string | null = quality.id
): StreamQualityAdvisorTarget => ({
  profileId,
  profileName: quality.name,
  width: quality.width,
  height: quality.height,
  fps: quality.fps,
  videoBitrateKbps: quality.videoBitrateKbps,
  audioBitrateKbps: quality.audioBitrateKbps,
  estimatedUploadKbps: estimateUploadKbps(quality.videoBitrateKbps, quality.audioBitrateKbps)
});

const estimateUploadKbps = (videoBitrateKbps: number, audioBitrateKbps: number): number =>
  Math.round((videoBitrateKbps + audioBitrateKbps) * 1.25);

const roundToHundred = (value: number): number => Math.max(100, Math.round(value / 100) * 100);

const qualityCost = (quality: QualityProfile): number =>
  quality.videoBitrateKbps + Math.round((quality.width * quality.height * quality.fps) / 10000);

const toSupportedFps = (fps: number): QualityProfile["fps"] => {
  switch (fps) {
    case 24:
    case 25:
    case 30:
    case 50:
    case 60:
      return fps;
    default:
      return 30;
  }
};

type EncoderFpsMismatchDirection = "below" | "above" | "unknown";

const getEncoderFpsMismatchDirection = (
  incident: StreamQualityIncident | null,
  currentTargetFps: number
): EncoderFpsMismatchDirection => {
  if (
    !incident ||
    typeof incident.observedFps !== "number" ||
    !Number.isFinite(incident.observedFps) ||
    incident.observedFps <= 0 ||
    typeof incident.targetFps !== "number" ||
    !Number.isFinite(incident.targetFps) ||
    incident.targetFps !== currentTargetFps ||
    incident.observedFps === incident.targetFps
  ) {
    return "unknown";
  }
  return incident.observedFps < incident.targetFps ? "below" : "above";
};

const preferredFpsForEncoderMismatch = (
  currentTargetFps: QualityProfile["fps"],
  observedFps: number,
  deviceCadencePressure: boolean
): QualityProfile["fps"] | null => {
  const maximumFps = deviceCadencePressure ? 30 : currentTargetFps;
  let preferred: QualityProfile["fps"] | null = null;
  for (const fps of qualityFrameRateOptions) {
    if (fps < currentTargetFps && fps <= maximumFps && (preferred === null || fps > preferred) &&
        (fps <= observedFps || isEffectiveEncoderFpsWithinTolerance(fps, observedFps))) {
      preferred = fps;
    }
  }
  return preferred;
};

const hasAnyIncident = (incidents: StreamQualityIncident[], codes: StreamQualityIncident["code"][]): boolean =>
  incidents.some((incident) => codes.includes(incident.code));

const incidentReason = (incidents: StreamQualityIncident[]): string =>
  incidents.map((incident) => `${incident.label}: ${incident.message}`).join(" ");
