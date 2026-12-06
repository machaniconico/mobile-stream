import { describe, expect, it } from "vitest";
import type { PlatformPublishingFreshness } from "./platformPublishingFreshness";
import { createDefaultStudioProfile } from "./profiles";
import {
  createPublicLaunchChecklist,
  formatPublicLaunchChecklistBlockMessage,
  type PublicLaunchChecklistInput
} from "./publicLaunchChecklist";
import type { StreamStartPreflightReport } from "./streamStartPreflight";

const readyPreflight: StreamStartPreflightReport = {
  canStart: true,
  status: "ready",
  summary: "Launch preflight is ready.",
  primaryAction: "Start the stream when you are ready.",
  blocks: [],
  warnings: [],
  issues: []
};

const freshDashboard: PlatformPublishingFreshness = {
  status: "fresh",
  platformLabel: "YouTube",
  checkedAt: "2026-06-23T00:05:00.000Z",
  ageMinutes: 5,
  summary: "YouTube dashboard status was checked 5 minutes ago.",
  recommendation: "Keep this fresh dashboard snapshot with the release-candidate validation run."
};

const readyDiagnostics = (): PublicLaunchChecklistInput["diagnostics"] => ({
  target: {
    platform: "YouTube Live",
    presetName: "YouTube Live",
    protocol: "rtmps",
    androidPublisherMode: "mediacodec",
    host: "a.rtmp.youtube.com",
    application: "live2",
    publishUrlPreview: "rtmps://a.rtmp.youtube.com/live2",
    streamKeyPreview: "redacted",
    secureTransport: true
  },
  telemetry: {
    enginePlatform: "ios",
    streamStatus: "idle",
    bitrateKbps: 0,
    fps: 0,
    droppedFrames: 0,
    reconnectAttempts: 0,
    elapsedSeconds: 0,
    message: ""
  },
  audio: {
    micEffectsEnabled: true,
    presetId: "broadcast",
    inputGainDb: 0,
    noiseGateDb: -46,
    compression: 0.5,
    compressorAdvancedEnabled: false,
    compressorThresholdDb: -12,
    compressorRatio: 4,
    compressorKneeDb: 6,
    compressorAttackMs: 8,
    compressorReleaseMs: 120,
    compressorMakeupGainDb: 0,
    eqLowDb: 1.5,
    eqMidDb: 1,
    eqHighDb: 2,
    voicePitchSemitones: 0,
    reverbMix: 0.04,
    duckingEnabled: false,
    duckingThresholdDb: -32,
    duckingAttenuationDb: 12,
    duckingAttackMs: 20,
    duckingHoldMs: 180,
    duckingReleaseMs: 350,
    monitorEnabled: true,
    monitorVolume: 0.5,
    monitorHeadphonesOnly: true,
    broadcastMixer: createDefaultStudioProfile().broadcastMixer,
    broadcastMixerSummary: "Mic 100% / App 85% / Chat 85%",
    audioGuard: {
      status: "pass",
      nativeProcessedSamples: 24_576,
      nativeCompressedSamples: 6_144,
      nativeCompressedSamplePercent: 25,
      nativeMaximumCompressorGainReductionDb: 5.5,
      nativeLimitedSamples: 2,
      nativeLimitedSamplePercent: 0,
      nativeMeterSampleCount: 24_576,
      nativeClippedSamples: 0,
      nativeClippedSamplePercent: 0,
      nativeMeterStale: false,
      lastSessionPeakLevel: 0.82,
      lastSessionClippedSampleCount: 0,
      summary: "Native mic limiter is below threshold at 0%.",
      recommendation: "Keep this audio peak baseline with validation evidence."
    },
    audioSilenceGuard: {
      status: "pass",
      evidenceSource: "native-pcm",
      sampleCount: 12,
      activePercent: 92,
      peakLevel: 0.62,
      micExpected: true,
      summary: "Mic activity is present.",
      recommendation: "Keep this current mic activity baseline with the live validation evidence."
    },
    monitorSafety: {
      status: "pass",
      route: "wired-headphones",
      outputName: "Wired headphones",
      headphonesConnected: true,
      stale: false,
      checkedAt: "2026-06-23T00:05:00.000Z",
      summary: "Headphones-only monitor is routed to Wired headphones.",
      recommendation: "Keep headphones connected while monitoring."
    }
  },
  faceTracking: {
    status: "pass",
    enabled: true,
    inputMode: "native-camera",
    rigMode: "still-image-2d",
    runtimeStatus: "tracking",
    runtimeAgeMs: 120,
    runtimeFresh: true,
    landmarkMotionScale: 1,
    faceControlScale: 1,
    visibleAvatarCount: 1,
    visiblePngTuberCount: 1,
    visibleLive2DCount: 0,
    visibleVrmCount: 0,
    nativeVrmRendererReady: false,
    preparedPngTuberCount: 1,
    activeMotionCount: 1,
    rigIssueCount: 0,
    rigIssueSummary: "No still-image rig issues.",
    rigQualityScore: 100,
    rigQualityGrade: "ready",
    summary: "Face tracking is ready with 1 prepared PNGTuber source.",
    recommendation: "Keep this tracker state with the next private iOS/Android validation run."
  },
  chatReadout: {
    platformChatEnabled: true,
    readerEnabled: true,
    connectionPhase: "connected",
    connectionLabel: "YouTube Live chat",
    connectionMessage: "YouTube Live chat is connected."
  },
  textOverlay: {
    status: "pass",
    sourceCount: 2,
    visibleSourceCount: 2,
    manualSourceCount: 2,
    visibleManualSourceCount: 2,
    runtimeCaptionSourceCount: 0,
    visibleRuntimeCaptionSourceCount: 0,
    renderVisibleSourceCount: 2,
    activeTimedManualSourceCount: 0,
    queuedTimedManualSourceCount: 0,
    expiredTimedManualSourceCount: 0,
    persistentManualSourceCount: 2,
    emptyVisibleManualSourceCount: 0,
    transparentVisibleSourceCount: 1,
    dominantBackdropIssueCount: 0,
    layoutRiskIssueCount: 0,
    safeAreaIssueCount: 0,
    avatarOverlapIssueCount: 0,
    sensitiveContentIssueCount: 0,
    modeCounts: {
      label: 1,
      subtitle: 1,
      ticker: 0,
      caption: 0
    },
    summary: "2/2 text overlays on program output: 2 manual (2 pinned, 0 timed active, 0 queued) and 0 live-caption sources.",
    recommendation: "Keep text positions, transparency, font size, and outline settings unchanged for the retained launch evidence."
  },
  liveCaption: {
    status: "pass",
    enabled: true,
    recognitionStatus: "listening",
    language: "ja-JP",
    runtimeSourceCount: 1,
    visibleRuntimeSourceCount: 1,
    activeCueCount: 1,
    finalCueCount: 1,
    transcriptCount: 1,
    summary: "1 final live caption cue is active in the program overlay.",
    recommendation: "Keep the live caption source visible and verify captions again during private rehearsal."
  },
  platformPublishing: {
    platform: "youtube-live",
    status: "pass",
    summary: "YouTube broadcast is bound and healthy.",
    recommendation: "Keep the bound broadcast unchanged.",
    youtube: {
      hasBroadcastId: true,
      hasStreamId: true,
      broadcastStatus: "testing",
      boundStreamId: "stream-id",
      broadcastPrivacyStatus: "public",
      streamStatus: "active",
      healthStatus: "good",
      healthIssueCount: 0,
      statusCheckedAt: "2026-06-23T00:05:00.000Z"
    },
    twitch: null
  },
  validation: {
    status: "ready",
    summary: "Commercial validation is ready.",
    recommendedNextStep: "Retain release-candidate evidence.",
    passCount: 8,
    warningCount: 0,
    failCount: 0,
    pendingCount: 0,
    items: []
  },
  validationRunbook: {
    status: "complete",
    summary: "Private RTMP(S) validation runbook is complete for this target.",
    nextAction: "Export diagnostics and support bundle for the retained release-candidate validation run.",
    passCount: 10,
    warningCount: 0,
    failCount: 0,
    pendingCount: 0,
    items: []
  },
  validationEvidence: {
    chatReadoutReadyCount: 2,
    chatReadoutIosPass: true,
    chatReadoutAndroidPass: true,
    latestChatReadout: {
      status: "pass",
      platformChatEnabled: true,
      readerEnabled: true,
      connectionPhase: "connected",
      connectionLabel: "YouTube Live chat",
      connectionMessage: "YouTube Live chat is connected.",
      spokenMessageCount: 1,
      speechFailureCount: 0,
      summary: "Chat readout retained 1 spoken / 0 failed.",
      recommendation: "Keep this sample readout evidence with the release candidate."
    }
  }
});

const youtubePublicProfile = (): NonNullable<PublicLaunchChecklistInput["profile"]> => ({
  ...createDefaultStudioProfile(),
  platformPublishing: {
    ...createDefaultStudioProfile().platformPublishing,
    privacyStatus: "public"
  }
});

const youtubePrivateProfile = (): NonNullable<PublicLaunchChecklistInput["profile"]> => ({
  ...createDefaultStudioProfile(),
  platformPublishing: {
    ...createDefaultStudioProfile().platformPublishing,
    privacyStatus: "private"
  }
});

const twitchProfile = (): NonNullable<PublicLaunchChecklistInput["profile"]> => ({
  ...createDefaultStudioProfile(),
  destination: {
    ...createDefaultStudioProfile().destination,
    platform: "twitch"
  }
});

describe("public launch checklist", () => {
  it("marks a fully proven public launch as ready", () => {
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("ready");
    expect(checklist.canStart).toBe(true);
    expect(checklist.startLock).toMatchObject({ applies: true, blocked: false });
    expect(checklist.passCount).toBe(9);
    expect(checklist.summary).toBe("Public launch checklist is ready.");
    expect(checklist.items.find((item) => item.id === "chat-readout")?.detail).toContain(
      "Retained chat readout has 1 spoken / 0 failed"
    );
  });

  it("carries hard Go Live preflight blocks into the public checklist", () => {
    const destinationBlock: StreamStartPreflightReport["blocks"][number] = {
      code: "readiness-stream-key-required",
      severity: "block",
      area: "destination",
      label: "Stream key",
      message: "Stream key is required.",
      recommendation: "Paste the destination stream key."
    };
    const checklist = createPublicLaunchChecklist({
      preflight: {
        ...readyPreflight,
        canStart: false,
        status: "blocked",
        blocks: [destinationBlock],
        issues: [destinationBlock]
      },
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("blocked");
    expect(checklist.canStart).toBe(false);
    expect(checklist.items.find((item) => item.id === "destination")).toMatchObject({
      status: "fail",
      action: "Paste the destination stream key."
    });
  });

  it("warns when spoken chat is not enabled even if basic launch can start", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        chatReadout: {
          ...diagnostics.chatReadout,
          readerEnabled: false
        }
      },
      platformPublishingFreshness: freshDashboard
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(true);
    expect(checklist.items.find((item) => item.id === "chat-readout")).toMatchObject({
      status: "warn",
      label: "Chat readout"
    });
  });

  it("warns when chat is connected but no retained spoken sample is available", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        validationEvidence: {
          ...diagnostics.validationEvidence!,
          latestChatReadout: null
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.items.find((item) => item.id === "chat-readout")).toMatchObject({
      status: "warn",
      detail: "No retained spoken chat readout sample is available for this launch evidence.",
      action: expect.stringContaining("Ingest one YouTube/Twitch sample message")
    });
  });

  it("warns when retained spoken chat readout proof is missing on one platform", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        validationEvidence: {
          ...diagnostics.validationEvidence!,
          chatReadoutAndroidPass: false
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.items.find((item) => item.id === "chat-readout")).toMatchObject({
      status: "warn",
      detail: "Retained spoken chat readout proof is incomplete: iOS pass / Android missing.",
      action: "Retain successful spoken chat readout evidence from both iOS and Android before public launch."
    });
  });

  it("blocks public launch when chat safety warnings remain", () => {
    const chatSafetyWarning: StreamStartPreflightReport["warnings"][number] = {
      code: "chat-reader-url-redaction-disabled",
      severity: "warning",
      area: "chat",
      label: "Chat safety",
      message: "Chat readout URL redaction is turned off.",
      recommendation: "Turn URL redaction on before public streams."
    };
    const checklist = createPublicLaunchChecklist({
      preflight: {
        ...readyPreflight,
        status: "warning",
        warnings: [chatSafetyWarning],
        issues: [chatSafetyWarning]
      },
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: freshDashboard,
      profile: twitchProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({ applies: true, blocked: true });
    expect(checklist.items.find((item) => item.id === "chat-readout")).toMatchObject({
      status: "warn",
      detail: "Chat readout URL redaction is turned off."
    });
  });

  it("surfaces live caption issues as a dedicated public checklist item", () => {
    const liveCaptionWarning: StreamStartPreflightReport["warnings"][number] = {
      code: "live-caption-warn",
      severity: "warning",
      area: "scene",
      label: "Live captions",
      message: "Live captions are listening, but no final caption cue has been confirmed in this session.",
      recommendation: "Speak a short test phrase before public launch."
    };
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: {
        ...readyPreflight,
        status: "warning",
        warnings: [liveCaptionWarning],
        issues: [liveCaptionWarning]
      },
      diagnostics: {
        ...diagnostics,
        liveCaption: {
          ...diagnostics.liveCaption,
          status: "warn",
          finalCueCount: 0,
          transcriptCount: 0,
          summary: liveCaptionWarning.message,
          recommendation: liveCaptionWarning.recommendation
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.items.find((item) => item.id === "destination")).toMatchObject({
      status: "pass"
    });
    expect(checklist.items.find((item) => item.id === "live-captions")).toMatchObject({
      status: "warn",
      detail: liveCaptionWarning.message,
      action: "Speak a short test phrase before public launch."
    });
  });

  it("surfaces manual text overlay safety issues as a dedicated public checklist item", () => {
    const textOverlayBlock: StreamStartPreflightReport["blocks"][number] = {
      code: "readiness-scene-text-overlay-sensitive-content",
      severity: "block",
      area: "security",
      label: "Security",
      message: "Subtitle appears to contain a stream key, OAuth token, or API credential.",
      recommendation: "Remove credentials from visible text overlays before starting."
    };
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: {
        ...readyPreflight,
        canStart: false,
        status: "blocked",
        blocks: [textOverlayBlock],
        issues: [textOverlayBlock]
      },
      diagnostics: {
        ...diagnostics,
        textOverlay: {
          ...diagnostics.textOverlay,
          status: "fail",
          sensitiveContentIssueCount: 1,
          summary: "1 visible text overlay may expose credentials.",
          recommendation: textOverlayBlock.recommendation
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("blocked");
    expect(checklist.canStart).toBe(false);
    expect(checklist.items.find((item) => item.id === "destination")).toMatchObject({
      status: "pass"
    });
    expect(checklist.items.find((item) => item.id === "text-overlays")).toMatchObject({
      status: "fail",
      detail: textOverlayBlock.message,
      action: textOverlayBlock.recommendation
    });
  });

  it("does not warn public launches when live captions are intentionally disabled", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        liveCaption: {
          ...diagnostics.liveCaption,
          status: "info",
          enabled: false,
          recognitionStatus: "idle",
          activeCueCount: 0,
          finalCueCount: 0,
          transcriptCount: 0,
          summary: "Live captions are disabled.",
          recommendation: "Enable live captions and add a Live Caption text source when subtitles are part of the launch plan."
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("ready");
    expect(checklist.canStart).toBe(true);
    expect(checklist.items.find((item) => item.id === "live-captions")).toMatchObject({
      status: "pass",
      detail: "Live captions are disabled."
    });
  });

  it("blocks public launch when avatar tracking warnings remain", () => {
    const avatarWarning: StreamStartPreflightReport["warnings"][number] = {
      code: "avatar-face-tracking-not-production-ready",
      severity: "warning",
      area: "avatar",
      label: "Avatar tracking",
      message: "Face tracking is using simulated input.",
      recommendation: "Switch to native camera input before public launch."
    };
    const checklist = createPublicLaunchChecklist({
      preflight: {
        ...readyPreflight,
        status: "warning",
        warnings: [avatarWarning],
        issues: [avatarWarning]
      },
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({ applies: true, blocked: true });
    expect(checklist.items.find((item) => item.id === "avatar-tracking")).toMatchObject({
      status: "warn",
      detail: "Face tracking is using simulated input.",
      action: "Switch to native camera input before public launch."
    });
  });

  it("keeps non-redundant operation warnings ahead of the already-live engine state", () => {
    const engineLive: StreamStartPreflightReport["blocks"][number] = {
      code: "engine-live",
      severity: "block",
      area: "engine",
      label: "Engine",
      message: "A stream is already live.",
      recommendation: "Use the active encoder for the YouTube transition."
    };
    const operationFailure: StreamStartPreflightReport["warnings"][number] = {
      code: "operation-refresh-failed",
      severity: "warning",
      area: "operation",
      label: "Last operation",
      message: "The last status refresh failed.",
      recommendation: "Refresh YouTube status before making the broadcast public."
    };
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: {
        ...readyPreflight,
        canStart: false,
        status: "blocked",
        blocks: [engineLive],
        warnings: [operationFailure],
        issues: [engineLive, operationFailure]
      },
      diagnostics: {
        ...diagnostics,
        telemetry: {
          ...diagnostics.telemetry,
          streamStatus: "live"
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.items.find((item) => item.id === "engine")).toMatchObject({
      status: "warn",
      sourceIssueCode: "operation-refresh-failed",
      detail: "The last status refresh failed."
    });
    expect(checklist.canStart).toBe(false);
  });

  it("blocks public launch when the platform dashboard timestamp is invalid", () => {
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: {
        ...freshDashboard,
        status: "invalid",
        summary: "YouTube dashboard status timestamp is invalid.",
        recommendation: "Refresh YouTube status before release."
      },
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("blocked");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({ applies: true, blocked: true });
    expect(checklist.items.find((item) => item.id === "platform-dashboard")).toMatchObject({
      status: "fail",
      action: "Refresh YouTube status before release."
    });
  });

  it("locks public launch when dashboard evidence is stale", () => {
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: {
        ...freshDashboard,
        status: "stale",
        ageMinutes: 24,
        summary: "YouTube dashboard status is 24 minutes old.",
        recommendation: "Refresh YouTube status within 10 minutes of launch."
      },
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({
      applies: true,
      blocked: true,
      summary: "Public start lock is active because launch warnings remain.",
      action: "Refresh YouTube status within 10 minutes of launch."
    });
    expect(checklist.items.find((item) => item.id === "platform-dashboard")).toMatchObject({
      status: "warn"
    });
  });

  it("locks public launch when validation passed but the private runbook is not complete", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        validationRunbook: {
          ...diagnostics.validationRunbook,
          status: "record",
          summary: "1 validation step remains before release evidence is complete.",
          nextAction:
            "Run a controlled weak-network private stream and retain live quality update or next-start fallback evidence.",
          passCount: 9,
          warningCount: 1,
          pendingCount: 0
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({
      applies: true,
      blocked: true,
      summary: "Public start lock is active because launch warnings remain.",
      action: expect.stringContaining("controlled weak-network")
    });
    expect(checklist.items.find((item) => item.id === "commercial-evidence")).toMatchObject({
      status: "warn",
      detail: "1 validation step remains before release evidence is complete.",
      action: expect.stringContaining("controlled weak-network")
    });
  });

  it("locks public launch when spoken chat readout is disabled", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        chatReadout: {
          ...diagnostics.chatReadout,
          readerEnabled: false
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({
      applies: true,
      blocked: true,
      action: "Turn on chat readout and verify one sample message is queued and spoken."
    });
  });

  it("locks public launch when headphone mic monitoring is muted", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        audio: {
          ...diagnostics.audio,
          monitorVolume: 0
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: twitchProfile()
    });

    expect(checklist.status).toBe("warning");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({
      applies: true,
      blocked: true,
      action: "Raise monitor volume to an audible level and confirm the processed voice in headphones."
    });
  });

  it("locks Twitch launch when the device encoder check failed", () => {
    const encoderWarning: StreamStartPreflightReport["warnings"][number] = {
      code: "quality-device-encoder-check-failed",
      severity: "warning",
      area: "quality",
      label: "Device encoder",
      message: "The native encoder check timed out.",
      recommendation: "Run the device encoder check again before a public broadcast."
    };
    const checklist = createPublicLaunchChecklist({
      preflight: {
        ...readyPreflight,
        status: "warning",
        warnings: [encoderWarning],
        issues: [encoderWarning]
      },
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: freshDashboard,
      profile: twitchProfile()
    });

    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock.blocked).toBe(true);
    expect(checklist.items.find((item) => item.id === "destination")).toMatchObject({
      status: "warn",
      action: "Run the device encoder check again before a public broadcast."
    });
  });

  it("does not lock private validation starts when the public checklist has a fail", () => {
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: {
        ...freshDashboard,
        status: "invalid",
        summary: "YouTube dashboard status timestamp is invalid.",
        recommendation: "Refresh YouTube status before release."
      },
      profile: youtubePrivateProfile()
    });

    expect(checklist.status).toBe("blocked");
    expect(checklist.canStart).toBe(true);
    expect(checklist.startLock).toMatchObject({ applies: false, blocked: false });
  });

  it("locks Twitch starts when public checklist failures remain", () => {
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: {
        ...freshDashboard,
        status: "invalid",
        summary: "Twitch dashboard status timestamp is invalid.",
        recommendation: "Refresh Twitch status before release."
      },
      profile: twitchProfile()
    });

    expect(checklist.status).toBe("blocked");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({ applies: true, blocked: true });
  });

  it("locks public starts when the mobile app is using the mock engine", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        telemetry: {
          ...diagnostics.telemetry,
          enginePlatform: "mock"
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.status).toBe("blocked");
    expect(checklist.canStart).toBe(false);
    expect(checklist.startLock).toMatchObject({ applies: true, blocked: true });
    expect(checklist.items.find((item) => item.id === "engine")).toMatchObject({
      status: "fail",
      detail: "Native streaming engine is not active; current engine platform is mock."
    });

    const twitchChecklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        telemetry: {
          ...diagnostics.telemetry,
          enginePlatform: "mock"
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: twitchProfile()
    });

    expect(twitchChecklist.canStart).toBe(false);
    expect(twitchChecklist.items.find((item) => item.id === "engine")).toMatchObject({ status: "fail" });
  });

  it("locks public starts when engine platform evidence is missing", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        telemetry: {
          ...diagnostics.telemetry,
          enginePlatform: "unknown"
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePublicProfile()
    });

    expect(checklist.canStart).toBe(false);
    expect(checklist.items.find((item) => item.id === "engine")).toMatchObject({
      status: "fail",
      detail: "Native streaming engine is not active; current engine platform is unknown."
    });
  });

  it("keeps private validation starts available on the mock engine", () => {
    const diagnostics = readyDiagnostics();
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: {
        ...diagnostics,
        telemetry: {
          ...diagnostics.telemetry,
          enginePlatform: "mock"
        }
      },
      platformPublishingFreshness: freshDashboard,
      profile: youtubePrivateProfile()
    });

    expect(checklist.status).toBe("ready");
    expect(checklist.canStart).toBe(true);
    expect(checklist.startLock).toMatchObject({ applies: false, blocked: false });
  });

  it("formats a start-layer block message for unsafe public starts", () => {
    const checklist = createPublicLaunchChecklist({
      preflight: readyPreflight,
      diagnostics: readyDiagnostics(),
      platformPublishingFreshness: {
        ...freshDashboard,
        status: "invalid",
        summary: "YouTube dashboard status timestamp is invalid.",
        recommendation: "Refresh YouTube status before release."
      },
      profile: youtubePublicProfile()
    });

    expect(formatPublicLaunchChecklistBlockMessage(checklist)).toContain("Public launch lock blocked");
    expect(formatPublicLaunchChecklistBlockMessage(checklist)).toContain("Platform dashboard");
    expect(formatPublicLaunchChecklistBlockMessage(checklist)).toContain("Refresh YouTube status before release.");
  });
});
