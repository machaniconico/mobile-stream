import type { PlatformPublishingFreshness } from "./platformPublishingFreshness";
import type { StudioProfile } from "./profiles";
import type { StreamDiagnostics } from "./streamDiagnostics";
import type {
  StreamStartPreflightArea,
  StreamStartPreflightIssue,
  StreamStartPreflightReport
} from "./streamStartPreflight";

export type PublicLaunchChecklistStatus = "ready" | "warning" | "blocked";
export type PublicLaunchChecklistItemStatus = "pass" | "warn" | "fail";
export type PublicLaunchChecklistItemId =
  | "destination"
  | "avatar-tracking"
  | "platform-dashboard"
  | "chat-readout"
  | "text-overlays"
  | "live-captions"
  | "mic-monitor"
  | "commercial-evidence"
  | "engine";

export interface PublicLaunchChecklistItem {
  id: PublicLaunchChecklistItemId;
  status: PublicLaunchChecklistItemStatus;
  label: string;
  detail: string;
  action: string;
  sourceIssueCode?: string;
}

export interface PublicLaunchChecklist {
  canStart: boolean;
  status: PublicLaunchChecklistStatus;
  summary: string;
  primaryAction: string;
  startLock: {
    applies: boolean;
    blocked: boolean;
    summary: string;
    action: string;
  };
  passCount: number;
  warningCount: number;
  failCount: number;
  items: PublicLaunchChecklistItem[];
}

export interface PublicLaunchChecklistInput {
  preflight: StreamStartPreflightReport;
  diagnostics: Pick<
    StreamDiagnostics,
    | "target"
    | "telemetry"
    | "audio"
    | "faceTracking"
    | "chatReadout"
    | "textOverlay"
    | "liveCaption"
    | "platformPublishing"
    | "validation"
    | "validationRunbook"
  > & {
    validationEvidence?: Pick<
      StreamDiagnostics["validationEvidence"],
      "chatReadoutReadyCount" | "chatReadoutIosPass" | "chatReadoutAndroidPass" | "latestChatReadout"
    >;
  };
  platformPublishingFreshness: PlatformPublishingFreshness;
  profile?: Pick<StudioProfile, "destination" | "platformPublishing">;
}

export const createPublicLaunchChecklist = ({
  preflight,
  diagnostics,
  platformPublishingFreshness,
  profile
}: PublicLaunchChecklistInput): PublicLaunchChecklist => {
  const items = [
    createDestinationItem(preflight, diagnostics),
    createAvatarTrackingItem(preflight, diagnostics),
    createPlatformDashboardItem(preflight, diagnostics, platformPublishingFreshness),
    createChatReadoutItem(preflight, diagnostics),
    createTextOverlayItem(preflight, diagnostics),
    createLiveCaptionItem(preflight, diagnostics),
    createMicMonitorItem(preflight, diagnostics),
    createCommercialEvidenceItem(preflight, diagnostics),
    createEngineItem(preflight, diagnostics, profile)
  ];
  const passCount = countItems(items, "pass");
  const warningCount = countItems(items, "warn");
  const failCount = countItems(items, "fail");
  const status: PublicLaunchChecklistStatus = failCount > 0 ? "blocked" : warningCount > 0 ? "warning" : "ready";
  const startLockApplies = shouldApplyPublicLaunchStartLock(profile);
  const startLockBlocked = startLockApplies && status !== "ready";
  const startLock = createStartLock(startLockApplies, startLockBlocked, status, items);

  return {
    canStart: preflight.canStart && !startLockBlocked,
    status,
    summary: createSummary(status, { failCount, warningCount }),
    primaryAction: createPrimaryAction(status, items),
    startLock,
    passCount,
    warningCount,
    failCount,
    items
  };
};

export const shouldApplyPublicLaunchStartLock = (
  profile: PublicLaunchChecklistInput["profile"] | null | undefined
): boolean => {
  if (!profile) {
    return false;
  }
  if (profile.destination.platform === "twitch") {
    return true;
  }
  return profile.destination.platform === "youtube-live" && profile.platformPublishing.privacyStatus === "public";
};

export const formatPublicLaunchChecklistBlockMessage = (checklist: PublicLaunchChecklist): string => {
  if (checklist.canStart) {
    return "Public launch checklist allows start.";
  }

  const visibleProblems = checklist.items
    .filter((item) => item.status === "fail" || (checklist.startLock.blocked && item.status === "warn"))
    .slice(0, 3)
    .map((item) => `${item.label}: ${item.detail}`);
  const visibleProblemCount = checklist.failCount + (checklist.startLock.blocked ? checklist.warningCount : 0);
  const remainingCount = visibleProblemCount - visibleProblems.length;
  const suffix = remainingCount > 0 ? ` (+${remainingCount} more)` : "";
  const prefix = checklist.startLock.blocked ? "Public launch lock blocked" : "Launch preflight blocked";
  const details = visibleProblems.length > 0 ? visibleProblems.join("; ") : checklist.summary;

  return `${prefix}: ${details}${suffix}. ${checklist.startLock.action}`;
};

const createDestinationItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"]
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(
    preflight,
    ["destination", "security", "quality", "scene"],
    (candidate) => !isLiveCaptionIssue(candidate) && !isTextOverlayIssue(candidate)
  );
  if (issue) {
    return issueItem("destination", "Destination and scene", issue);
  }

  return {
    id: "destination",
    status: "pass",
    label: "Destination and scene",
    detail: `${diagnostics.target.platform} is set to ${diagnostics.target.protocol.toUpperCase()} at ${diagnostics.target.publishUrlPreview}.`,
    action: "Keep the destination, stream key, quality target, and visible scene unchanged before launch."
  };
};

const createTextOverlayItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"]
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(preflight, ["security", "scene"], isTextOverlayIssue);
  if (issue) {
    return issueItem("text-overlays", "Text overlays", issue);
  }

  const overlays = diagnostics.textOverlay;
  if (overlays.status === "fail") {
    return {
      id: "text-overlays",
      status: "fail",
      label: "Text overlays",
      detail: overlays.summary,
      action: overlays.recommendation
    };
  }

  if (overlays.status === "warn") {
    return {
      id: "text-overlays",
      status: "warn",
      label: "Text overlays",
      detail: overlays.summary,
      action: overlays.recommendation
    };
  }

  return {
    id: "text-overlays",
    status: "pass",
    label: "Text overlays",
    detail: overlays.summary,
    action: overlays.recommendation
  };
};

const createLiveCaptionItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"]
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(preflight, ["scene"], isLiveCaptionIssue);
  if (issue) {
    return issueItem("live-captions", "Live captions", issue);
  }

  const captions = diagnostics.liveCaption;
  if (!captions.enabled || captions.status === "info") {
    return {
      id: "live-captions",
      status: "pass",
      label: "Live captions",
      detail: captions.summary,
      action: captions.recommendation
    };
  }

  if (captions.status === "fail") {
    return {
      id: "live-captions",
      status: "fail",
      label: "Live captions",
      detail: captions.summary,
      action: captions.recommendation
    };
  }

  if (captions.status === "warn") {
    return {
      id: "live-captions",
      status: "warn",
      label: "Live captions",
      detail: captions.summary,
      action: captions.recommendation
    };
  }

  return {
    id: "live-captions",
    status: "pass",
    label: "Live captions",
    detail: `${captions.finalCueCount} final caption cue${captions.finalCueCount === 1 ? "" : "s"} visible through ${captions.visibleRuntimeSourceCount}/${captions.runtimeSourceCount} Live Caption source${captions.runtimeSourceCount === 1 ? "" : "s"}.`,
    action: "Keep the Live Caption source visible and retain a caption test cue with launch evidence."
  };
};

const createPlatformDashboardItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"],
  freshness: PlatformPublishingFreshness
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(preflight, ["publishing"]);
  if (issue) {
    return issueItem("platform-dashboard", "Platform dashboard", issue);
  }

  if (freshness.status === "invalid") {
    return {
      id: "platform-dashboard",
      status: "fail",
      label: "Platform dashboard",
      detail: freshness.summary,
      action: freshness.recommendation
    };
  }

  if (freshness.status === "missing" || freshness.status === "stale") {
    return {
      id: "platform-dashboard",
      status: "warn",
      label: "Platform dashboard",
      detail: freshness.summary,
      action: freshness.recommendation
    };
  }

  return {
    id: "platform-dashboard",
    status: "pass",
    label: "Platform dashboard",
    detail: `${diagnostics.platformPublishing.summary} ${freshness.summary}`,
    action: "Keep the latest platform dashboard snapshot with the launch evidence."
  };
};

const createAvatarTrackingItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"]
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(preflight, ["avatar"]);
  if (issue) {
    return issueItem("avatar-tracking", "Avatar tracking", issue);
  }

  const tracking = diagnostics.faceTracking;
  if (tracking.status === "pass") {
    return {
      id: "avatar-tracking",
      status: "pass",
      label: "Avatar tracking",
      detail: `${avatarTrackingSourceLabel(tracking)} with ${tracking.runtimeStatus} tracking and ${tracking.activeMotionCount} moving avatar source${tracking.activeMotionCount === 1 ? "" : "s"}.`,
      action: "Keep native camera tracking, calibration, prepared avatar assets, and renderer proof unchanged for launch."
    };
  }

  if (tracking.status === "warn") {
    return {
      id: "avatar-tracking",
      status: "warn",
      label: "Avatar tracking",
      detail: tracking.summary,
      action: tracking.recommendation
    };
  }

  if (!tracking.enabled && tracking.visibleAvatarCount > 0) {
    return {
      id: "avatar-tracking",
      status: "warn",
      label: "Avatar tracking",
      detail: "A visible avatar source is in the scene, but face tracking is disabled.",
      action: tracking.recommendation
    };
  }

  return {
    id: "avatar-tracking",
    status: "pass",
    label: "Avatar tracking",
    detail: "No visible avatar source is active in this scene.",
    action: "Add a prepared PNGTuber source and enable native camera tracking before shipping VTuber mode."
  };
};

const avatarTrackingSourceLabel = (tracking: PublicLaunchChecklistInput["diagnostics"]["faceTracking"]): string => {
  if (tracking.preparedPngTuberCount > 0) {
    return `${tracking.preparedPngTuberCount} prepared PNGTuber source${tracking.preparedPngTuberCount === 1 ? "" : "s"}`;
  }
  if (tracking.visibleVrmCount > 0 && tracking.nativeVrmRendererReady) {
    return `${tracking.visibleVrmCount} native-rendered VRM/VRoid source${tracking.visibleVrmCount === 1 ? "" : "s"}`;
  }
  return `${tracking.visibleAvatarCount} visible avatar source${tracking.visibleAvatarCount === 1 ? "" : "s"}`;
};

const createChatReadoutItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"]
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(preflight, ["chat"]);
  if (issue) {
    return issueItem("chat-readout", "Chat readout", issue);
  }

  const chat = diagnostics.chatReadout;
  if (!chat.platformChatEnabled) {
    return {
      id: "chat-readout",
      status: "warn",
      label: "Chat readout",
      detail: "Platform chat is disabled, so YouTube Live or Twitch comments will not be fetched for readout.",
      action: "Enable platform chat and connect the selected platform before a public stream if spoken comments are required."
    };
  }

  if (!chat.readerEnabled) {
    return {
      id: "chat-readout",
      status: "warn",
      label: "Chat readout",
      detail: "Platform chat is configured, but spoken comment readout is disabled.",
      action: "Turn on chat readout and verify one sample message is queued and spoken."
    };
  }

  if (chat.connectionPhase !== "connected") {
    return {
      id: "chat-readout",
      status: "warn",
      label: "Chat readout",
      detail: chat.connectionMessage || `Platform chat is ${chat.connectionPhase || "not connected"}.`,
      action: "Connect YouTube Live or Twitch chat and ingest a sample message before public launch."
    };
  }

  const chatReadoutEvidence = diagnostics.validationEvidence;
  const latestChatReadout = chatReadoutEvidence?.latestChatReadout ?? null;
  if (
    !latestChatReadout ||
    latestChatReadout.status !== "pass" ||
    latestChatReadout.spokenMessageCount <= 0 ||
    latestChatReadout.speechFailureCount > 0
  ) {
    return {
      id: "chat-readout",
      status: "warn",
      label: "Chat readout",
      detail: latestChatReadout
        ? `Latest retained chat readout has ${latestChatReadout.spokenMessageCount} spoken / ${latestChatReadout.speechFailureCount} failed message(s).`
        : "No retained spoken chat readout sample is available for this launch evidence.",
      action: "Ingest one YouTube/Twitch sample message, confirm it is spoken successfully, then retain the validation run before public launch."
    };
  }

  if (chatReadoutEvidence && (!chatReadoutEvidence.chatReadoutIosPass || !chatReadoutEvidence.chatReadoutAndroidPass)) {
    return {
      id: "chat-readout",
      status: "warn",
      label: "Chat readout",
      detail: `Retained spoken chat readout proof is incomplete: iOS ${chatReadoutEvidence.chatReadoutIosPass ? "pass" : "missing"} / Android ${chatReadoutEvidence.chatReadoutAndroidPass ? "pass" : "missing"}.`,
      action: "Retain successful spoken chat readout evidence from both iOS and Android before public launch."
    };
  }

  return {
    id: "chat-readout",
    status: "pass",
    label: "Chat readout",
    detail: `${chat.connectionMessage || `${chat.connectionLabel || "Platform chat"} is connected.`} Retained chat readout has ${latestChatReadout.spokenMessageCount} spoken / ${latestChatReadout.speechFailureCount} failed sample${latestChatReadout.spokenMessageCount === 1 ? "" : "s"}.`,
    action: "Keep the chat connection active and retain a sample readout event with launch evidence."
  };
};

const createMicMonitorItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"]
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(preflight, ["audio"]);
  if (issue) {
    return issueItem("mic-monitor", "Mic FX monitor", issue);
  }

  const audio = diagnostics.audio;
  if (!audio.micEffectsEnabled) {
    return {
      id: "mic-monitor",
      status: "warn",
      label: "Mic FX monitor",
      detail: "Mic effects are disabled, so the public voice chain is not being monitored.",
      action: "Enable the intended mic FX preset and listen through headphones before public launch."
    };
  }

  if (!audio.monitorEnabled) {
    return {
      id: "mic-monitor",
      status: "warn",
      label: "Mic FX monitor",
      detail: `${audio.presetId} mic effects are enabled, but self-monitoring is off.`,
      action: "Enable headphone monitoring so the processed voice can be checked before Go Live."
    };
  }

  if (audio.monitorVolume <= 0) {
    return {
      id: "mic-monitor",
      status: "warn",
      label: "Mic FX monitor",
      detail: "Self-monitoring is enabled but muted.",
      action: "Raise monitor volume to an audible level and confirm the processed voice in headphones."
    };
  }

  if (!audio.monitorHeadphonesOnly) {
    return {
      id: "mic-monitor",
      status: "warn",
      label: "Mic FX monitor",
      detail: "Self-monitoring is not limited to headphones.",
      action: "Switch monitoring to headphones-only to avoid speaker feedback during public streams."
    };
  }

  if (audio.monitorSafety.status === "fail") {
    return {
      id: "mic-monitor",
      status: "fail",
      label: "Mic FX monitor",
      detail: audio.monitorSafety.summary,
      action: audio.monitorSafety.recommendation
    };
  }

  if (audio.monitorSafety.status === "warn") {
    return {
      id: "mic-monitor",
      status: "warn",
      label: "Mic FX monitor",
      detail: audio.monitorSafety.summary,
      action: audio.monitorSafety.recommendation
    };
  }

  return {
    id: "mic-monitor",
    status: "pass",
    label: "Mic FX monitor",
    detail: `${audio.presetId} is monitored at ${Math.round(audio.monitorVolume * 100)}% through ${audio.monitorSafety.outputName}.`,
    action: "Keep the preset, gain, compression, and monitor route unchanged for launch."
  };
};

const createCommercialEvidenceItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"]
): PublicLaunchChecklistItem => {
  const issue = findMostSevereIssue(preflight, ["validation"]);
  if (issue) {
    return issueItem("commercial-evidence", "Commercial evidence", issue);
  }

  if (diagnostics.validation.status === "blocked") {
    return {
      id: "commercial-evidence",
      status: "fail",
      label: "Commercial evidence",
      detail: diagnostics.validation.summary,
      action: diagnostics.validation.recommendedNextStep
    };
  }

  if (diagnostics.validation.status === "needs-test") {
    return {
      id: "commercial-evidence",
      status: "warn",
      label: "Commercial evidence",
      detail: diagnostics.validation.summary,
      action: diagnostics.validation.recommendedNextStep
    };
  }

  if (diagnostics.validationRunbook.status !== "complete") {
    return {
      id: "commercial-evidence",
      status: "warn",
      label: "Commercial evidence",
      detail: diagnostics.validationRunbook.summary,
      action: diagnostics.validationRunbook.nextAction
    };
  }

  return {
    id: "commercial-evidence",
    status: "pass",
    label: "Commercial evidence",
    detail: diagnostics.validation.summary,
    action:
      "Retain the support bundle, completed private validation runbook, and validation run before changing app build, platform, or stream settings."
  };
};

const createEngineItem = (
  preflight: StreamStartPreflightReport,
  diagnostics: PublicLaunchChecklistInput["diagnostics"],
  profile: PublicLaunchChecklistInput["profile"]
): PublicLaunchChecklistItem => {
  const issue =
    findMostSevereIssue(
      preflight,
      ["engine", "operation"],
      (candidate) => !isYouTubeTransitionEngineStateIssueCode(candidate.code)
    ) ?? findMostSevereIssue(preflight, ["engine", "operation"]);
  if (issue) {
    return issueItem("engine", "Engine state", issue);
  }

  if (shouldApplyPublicLaunchStartLock(profile) && !isNativeEnginePlatform(diagnostics.telemetry.enginePlatform)) {
    return {
      id: "engine",
      status: "fail",
      label: "Engine state",
      detail: `Native streaming engine is not active; current engine platform is ${diagnostics.telemetry.enginePlatform}.`,
      action: "Install and verify the iOS or Android native LiveCaster module before starting a public or Twitch stream.",
      sourceIssueCode: "engine-native-runtime-not-active"
    };
  }

  return {
    id: "engine",
    status: "pass",
    label: "Engine state",
    detail: `Encoder state is ${diagnostics.telemetry.streamStatus} on ${diagnostics.telemetry.enginePlatform}.`,
    action: "Start only when the encoder is idle and no previous operation is pending."
  };
};

const isNativeEnginePlatform = (platform: string): boolean => platform === "ios" || platform === "android";

const youtubeTransitionEngineStateIssueCodes = new Set(["engine-live", "engine-reconnecting"]);

export const isYouTubeTransitionEngineStateIssueCode = (code: string): boolean =>
  youtubeTransitionEngineStateIssueCodes.has(code);

const findMostSevereIssue = (
  preflight: StreamStartPreflightReport,
  areas: StreamStartPreflightArea[],
  predicate: (issue: StreamStartPreflightIssue) => boolean = () => true
): StreamStartPreflightIssue | undefined =>
  preflight.blocks.find((issue) => areas.includes(issue.area) && predicate(issue)) ??
  preflight.warnings.find((issue) => areas.includes(issue.area) && predicate(issue));

const isLiveCaptionIssue = (issue: StreamStartPreflightIssue): boolean => issue.code.startsWith("live-caption-");

const isTextOverlayIssue = (issue: StreamStartPreflightIssue): boolean =>
  issue.code.startsWith("readiness-scene-text-overlay-");

const issueItem = (
  id: PublicLaunchChecklistItemId,
  label: string,
  issue: StreamStartPreflightIssue
): PublicLaunchChecklistItem => ({
  id,
  status: issue.severity === "block" ? "fail" : "warn",
  label,
  detail: issue.message,
  action: issue.recommendation,
  sourceIssueCode: issue.code
});

const countItems = (items: PublicLaunchChecklistItem[], status: PublicLaunchChecklistItemStatus): number =>
  items.filter((item) => item.status === status).length;

const createSummary = (
  status: PublicLaunchChecklistStatus,
  counts: { failCount: number; warningCount: number }
): string => {
  if (status === "blocked") {
    return `${counts.failCount} public launch block${counts.failCount === 1 ? "" : "s"} remain.`;
  }
  if (status === "warning") {
    return `${counts.warningCount} public launch warning${counts.warningCount === 1 ? "" : "s"} to review.`;
  }
  return "Public launch checklist is ready.";
};

const createPrimaryAction = (
  status: PublicLaunchChecklistStatus,
  items: PublicLaunchChecklistItem[]
): string => {
  if (status === "blocked") {
    return items.find((item) => item.status === "fail")?.action ?? "Resolve public launch blockers before going visible.";
  }
  if (status === "warning") {
    return items.find((item) => item.status === "warn")?.action ?? "Review warnings before public launch.";
  }
  return "Go live when the platform dashboard and operator checks are still fresh.";
};

const createStartLock = (
  applies: boolean,
  blocked: boolean,
  status: PublicLaunchChecklistStatus,
  items: PublicLaunchChecklistItem[]
): PublicLaunchChecklist["startLock"] => {
  if (!applies) {
    return {
      applies,
      blocked: false,
      summary: "Public start lock is off for private, unlisted, or custom validation targets.",
      action: "Use this target for controlled validation; switch to YouTube Public or Twitch when release evidence is ready."
    };
  }

  if (blocked) {
    if (status === "warning") {
      return {
        applies,
        blocked,
        summary: "Public start lock is active because launch warnings remain.",
        action: items.find((item) => item.status === "warn")?.action ?? "Resolve public launch warnings before Go Live."
      };
    }

    return {
      applies,
      blocked,
      summary: "Public start lock is active because launch blockers remain.",
      action: items.find((item) => item.status === "fail")?.action ?? "Resolve public launch blockers before Go Live."
    };
  }

  if (status === "warning") {
    return {
      applies,
      blocked,
      summary: "Public start lock allows launch, with warnings to review.",
      action: items.find((item) => item.status === "warn")?.action ?? "Review public launch warnings before Go Live."
    };
  }

  return {
    applies,
    blocked,
    summary: "Public start lock is clear.",
    action: "Go Live while dashboard freshness, chat, audio monitoring, and validation evidence remain current."
  };
};
