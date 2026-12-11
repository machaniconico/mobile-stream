import { describe, expect, it } from "vitest";
import { createDefaultScene, createLiveCaptionTextSource, createSource, setVisibility, updateSource, type SceneDocument } from "./scene";
import { applyDestinationPreset, createDefaultStudioProfile, type StudioProfile } from "./profiles";
import { createFaceTrackingDiagnostics } from "./faceTrackingDiagnostics";
import { createDefaultLiveCaptionState, updateLiveCaptionSettings } from "./liveCaption";
import { createLiveCaptionDiagnostics } from "./liveCaptionDiagnostics";
import { createReadinessReport } from "./readiness";
import {
  TWITCH_CHANNEL_MANAGE_SCOPE,
  TWITCH_CHAT_SCOPE,
  YOUTUBE_LIVE_CHAT_SCOPE,
  YOUTUBE_LIVE_MANAGE_SCOPE,
  type PlatformChatOAuthCredential
} from "./platformChatOAuth";
import {
  createStreamStartPreflightReport,
  formatStreamStartPreflightBlockMessage
} from "./streamStartPreflight";
import type { StreamValidationEvidenceRunManifestItem } from "./streamValidationEvidence";
import type { EncoderCompatibilityState } from "./encoderCompatibility";
import {
  createEvidenceHistoryPersistence,
  createEvidencePersistenceSnapshot,
  type EvidencePersistenceStatus
} from "./evidencePersistence";

const validReadiness = () =>
  createReadinessReport(createScreenOnlyScene(), validProfile());

const twitchPresetProfile = (): StudioProfile => {
  const presetProfile = applyDestinationPreset(validProfile(), "twitch-auto");
  return {
    ...presetProfile,
    destination: {
      ...presetProfile.destination,
      streamKey: "live_user_123456"
    }
  };
};

const validProfile = (): StudioProfile => ({
  ...createDefaultStudioProfile(),
  androidPublisherMode: "mediacodec",
  destination: {
    ...createDefaultStudioProfile().destination,
    serverUrl: "rtmps://live.example-stream.test/app",
    streamKey: "dummy-stream-value"
  }
});

const readyEvidencePersistence = () =>
  createEvidencePersistenceSnapshot({
    validationRuns: createEvidenceHistoryPersistence({ status: "ready" }),
    sessionSummaries: createEvidenceHistoryPersistence({ status: "ready" })
  });

const encoderCompatibility = (
  status: EncoderCompatibilityState["status"],
  message = "Encoder result"
): EncoderCompatibilityState => ({
  status,
  profileKey: "1280:720:30:3500:128",
  checkedAt: Date.parse("2026-06-23T00:00:00.000Z"),
  message,
  report: null
});

const monitorProfile = (): StudioProfile => ({
  ...validProfile(),
  micEffects: {
    ...validProfile().micEffects,
    enabled: true,
    monitorEnabled: true,
    monitorVolume: 0.5,
    monitorHeadphonesOnly: true
  }
});

const youtubeCredential = (scopes: string[] = [YOUTUBE_LIVE_CHAT_SCOPE, YOUTUBE_LIVE_MANAGE_SCOPE]): PlatformChatOAuthCredential => ({
  platform: "youtube",
  accessToken: "youtube-access",
  refreshToken: "youtube-refresh",
  expiresAt: Date.parse("2099-01-01T00:00:00.000Z"),
  scopes,
  twitchLogin: null,
  twitchUserId: null,
  validatedAt: Date.parse("2026-06-23T00:00:00.000Z"),
  clientId: "youtube-client",
  redirectUri: "com.mobilelivecaster.app:/oauth/youtube"
});

const twitchCredential = (scopes: string[] = [TWITCH_CHAT_SCOPE, TWITCH_CHANNEL_MANAGE_SCOPE]): PlatformChatOAuthCredential => ({
  platform: "twitch",
  accessToken: "twitch-access",
  refreshToken: "twitch-refresh",
  expiresAt: Date.parse("2099-01-01T00:00:00.000Z"),
  scopes,
  twitchLogin: "streamer",
  twitchUserId: "123",
  validatedAt: Date.parse("2026-06-23T00:00:00.000Z"),
  clientId: "twitch-client",
  redirectUri: "mobilelivecaster://oauth/twitch"
});

const vrmRendererManifestRun = (
  devicePlatform: StreamValidationEvidenceRunManifestItem["devicePlatform"]
): StreamValidationEvidenceRunManifestItem =>
  ({
    id: `svr1-${devicePlatform}`,
    fingerprint: `svr1-${devicePlatform}`,
    createdAt: "2026-06-23T00:00:00.000Z",
    ageDays: 0,
    fresh: true,
    matchesScope: true,
    eligible: true,
    devicePlatform,
    result: "pass",
    nativeRuntimeStatus: "pass",
    nativeRuntimeVideoEncoderBackend: devicePlatform === "ios" ? "videotoolbox-h264" : "mediacodec-h264",
    nativeRuntimeAudioEncoderBackend: devicePlatform === "ios" ? "audiotoolbox-aac" : "mediacodec-aac",
    nativeRuntimeCompositionStatus: "applied",
    nativeRuntimeCompositionAppliedCount: 0,
    nativeRuntimeCompositionSkippedCount: 0,
    nativeRuntimeCompositionSkippedKinds: [],
    nativeRuntimeCompositorBackend: devicePlatform === "android" ? "android-canvas-mediacodec" : "none",
    nativeRuntimeCompositedFrameCount: devicePlatform === "android" ? 120 : 0,
    nativeRuntimeDroppedFrameCount: 0,
    nativeRuntimeCompositionFailureCount: 0,
    nativeRuntimeVrmSourceCount: 1,
    nativeRuntimeVrmPosePayloadCount: 1,
    nativeRuntimeVrmActivePoseCount: 1,
    nativeRuntimeVrmMissingPoseCount: 0,
    nativeRuntimeVrmRendererStatus: "ready",
    nativeRuntimeVrmRendererBackend: devicePlatform === "ios" ? "metal-scene-kit" : "opengl-es",
    nativeRuntimeVrmModelLoadedCount: 1,
    nativeRuntimeVrmHumanoidBoneCount: 55,
    nativeRuntimeVrmExpressionCount: 8,
    nativeRuntimeVrmMeshPrimitiveCount: 4,
    nativeRuntimeVrmSkinnedMeshPrimitiveCount: 4,
    nativeRuntimeVrmSkinJointCount: 55,
    nativeRuntimeVrmPositionAccessorCount: 4,
    nativeRuntimeVrmVertexCount: 12_480,
    nativeRuntimeVrmSkinningAttributePrimitiveCount: 4,
    nativeRuntimeVrmTrianglePrimitiveCount: 4,
    nativeRuntimeVrmUnsupportedPrimitiveModeCount: 0,
    nativeRuntimeVrmTexcoordAccessorCount: 4,
    nativeRuntimeVrmImageCount: 3,
    nativeRuntimeVrmUnsupportedImageMimeCount: 0,
    nativeRuntimeVrmPoseBoneUnsupportedCount: 0,
    nativeRuntimeVrmPoseExpressionUnsupportedCount: 0,
    nativeRuntimeVrmRenderedSourceCount: 1,
    nativeRuntimeVrmRenderMissingCount: 0,
    nativeRuntimeVrmRenderFailureCount: 0
  }) as unknown as StreamValidationEvidenceRunManifestItem;

const vrmRendererValidationEvidence = () => ({
  nativeRuntimeIosPass: true,
  nativeRuntimeAndroidPass: true,
  runManifest: [vrmRendererManifestRun("ios"), vrmRendererManifestRun("android")]
});

const live2dRendererManifestRun = (
  devicePlatform: "ios" | "android",
  override: Partial<StreamValidationEvidenceRunManifestItem> = {}
): StreamValidationEvidenceRunManifestItem =>
  ({
    ...vrmRendererManifestRun(devicePlatform),
    nativeRuntimeCompositionAppliedCount: 4,
    nativeRuntimeVrmSourceCount: 0,
    nativeRuntimeVrmRendererStatus: "not-required",
    nativeRuntimeVrmRendererBackend: "none",
    nativeRuntimeLive2dSourceCount: 1,
    nativeRuntimeLive2dPosePayloadCount: 1,
    nativeRuntimeLive2dActivePoseCount: 1,
    nativeRuntimeLive2dMissingPoseCount: 0,
    nativeRuntimeLive2dRuntimeStatuses: ["active"],
    nativeRuntimeLive2dRendererStatus: "ready",
    nativeRuntimeLive2dRendererBackend: devicePlatform === "ios" ? "cubism-native-metal" : "cubism-native-opengles",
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
    nativeRuntimeLive2dPoseAppliedSourceCount: 1,
    ...override
  }) as unknown as StreamValidationEvidenceRunManifestItem;

const live2dRendererValidationEvidence = () => ({
  nativeRuntimeIosPass: true,
  nativeRuntimeAndroidPass: true,
  runManifest: [live2dRendererManifestRun("ios"), live2dRendererManifestRun("android")]
});

const createScreenOnlyScene = (): SceneDocument =>
  createDefaultScene().sources
    .filter((source) => source.kind !== "screen")
    .reduce((scene, source) => setVisibility(scene, source.id, false), createDefaultScene());

const createLive2DScene = (): SceneDocument =>
  updateSource(
    setVisibility(createDefaultScene(), "source-background", false),
    "source-avatar",
    (source) =>
      source.kind === "pngtuber"
        ? {
            ...createSource("live2d"),
            id: source.id,
            name: "Production Live2D",
            visible: true,
            transform: source.transform
          }
        : source
  );

const createRenderableLive2DScene = (): SceneDocument =>
  updateSource(createLive2DScene(), "source-avatar", (source) =>
    source.kind === "live2d"
      ? {
          ...source,
          modelJsonUri: "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/hiyori/hiyori.model3.json"
        }
      : source
  );

const publicYouTubeProfile = (): StudioProfile => ({
  ...validProfile(),
  platformPublishing: {
    ...validProfile().platformPublishing,
    privacyStatus: "public",
    youtubeBroadcastId: "broadcast-id",
    youtubeStreamId: "stream-id",
    youtubeBroadcastStatus: "testing",
    youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
  }
});

const offlineTwitchProfile = (): StudioProfile => {
  const baseProfile = twitchPresetProfile();
  return {
    ...baseProfile,
    platformPublishing: {
      ...baseProfile.platformPublishing,
      twitchChannelTitle: baseProfile.platformPublishing.title,
      twitchChannelCategory: baseProfile.platformPublishing.twitchCategory,
      twitchChannelCategoryId: baseProfile.platformPublishing.twitchCategoryId,
      twitchChannelLanguage: baseProfile.platformPublishing.twitchLanguage,
      twitchLiveStatus: "offline",
      twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
    }
  };
};

const readyLive2DFaceTracking = (): NonNullable<
  Parameters<typeof createStreamStartPreflightReport>[0]["faceTracking"]
> => ({
  status: "pass",
  enabled: true,
  inputMode: "native-camera",
  rigMode: "still-image-2d",
  runtimeStatus: "tracking",
  runtimeAgeMs: 120,
  runtimeFresh: true,
  faceLandmarkConfidence: 0.82,
  faceLandmarkReady: true,
  landmarkMotionScale: 0.892,
  faceControlScale: 0.892,
  visibleAvatarCount: 1,
  visiblePngTuberCount: 0,
  visibleLive2DCount: 1,
  visibleVrmCount: 0,
  nativeVrmRendererReady: false,
  nativeLive2DRendererReady: true,
  preparedPngTuberCount: 0,
  activeMotionCount: 1,
  rigIssueCount: 0,
  rigIssueSummary: "No still-image rig issues.",
  rigQualityScore: 100,
  rigQualityGrade: "ready",
  summary: "Face tracking is ready with 1 native-rendered Live2D source.",
  recommendation: "Keep this tracker state with the next private iOS/Android validation run."
});

const live2dLaunchReport = (
  update: Partial<Parameters<typeof createStreamStartPreflightReport>[0]> = {},
  { profile = publicYouTubeProfile(), scene = createRenderableLive2DScene() } = {}
) =>
  createStreamStartPreflightReport({
    readiness: createReadinessReport(scene, profile),
    streamStatus: "idle",
    profile,
    validation: {
      status: "ready",
      recommendedNextStep: "Keep validation evidence fresh."
    },
    validationEvidence: live2dRendererValidationEvidence(),
    evidencePersistence: readyEvidencePersistence(),
    faceTracking: readyLive2DFaceTracking(),
    platformChatOAuthCredential:
      profile.destination.platform === "twitch"
        ? twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE])
        : youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
    now: new Date("2026-06-23T00:05:00.000Z"),
    ...update
  });

const createVrmScene = (): SceneDocument =>
  updateSource(
    setVisibility(createDefaultScene(), "source-background", false),
    "source-avatar",
    (source) =>
      source.kind === "pngtuber"
        ? {
            ...createSource("vrm"),
            id: source.id,
            name: "Production VRoid",
            visible: true,
            transform: source.transform
          }
        : source
  );

const createRenderableVrmScene = (): SceneDocument =>
  updateSource(createVrmScene(), "source-avatar", (source) =>
    source.kind === "vrm"
      ? {
          ...source,
          modelUri: "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.vrm"
        }
      : source
  );

const createHostSandboxAvatarScene = (): SceneDocument =>
  updateSource(
    setVisibility(createDefaultScene(), "source-background", false),
    "source-avatar",
    (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///var/mobile/Containers/Data/Application/APP/Documents/avatar.png"
          }
        : source
  );

const createPreparedTrackedAvatarScene = (): SceneDocument =>
  updateSource(
    setVisibility(createScreenOnlyScene(), "source-avatar", true),
    "source-avatar",
    (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.png",
            motion: { ...source.motion, headYaw: 0.22, mouthDeform: 0.31, confidence: 0.91 }
          }
        : source
  );

const createShallowDepthTrackedAvatarScene = (): SceneDocument =>
  updateSource(createPreparedTrackedAvatarScene(), "source-avatar", (source) =>
    source.kind === "pngtuber"
      ? {
          ...source,
          illustrationRig: {
            ...source.illustrationRig,
            faceCenterY: 0.415,
            faceRange: 0.254,
            hairLineY: 0.31,
            eyeLineY: 0.34,
            mouthLineY: 0.49,
            shoulderLineY: 0.63,
            sliceCount: 24
          }
        }
      : source
  );

describe("stream start preflight", () => {
  it("does not carry a plaintext transport warning from the built-in Twitch preset", () => {
    const profile = twitchPresetProfile();
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle"
    });

    expect(profile.destination.protocol).toBe("rtmps");
    expect(profile.destination.serverUrl).toBe("rtmps://ingest.global-contribute.live-video.net/app");
    expect(report.issues.map((issue) => issue.code)).not.toContain("readiness-rtmp-not-encrypted");
  });

  it("blocks start when readiness has errors", () => {
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createDefaultScene(), createDefaultStudioProfile()),
      streamStatus: "idle"
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("readiness-stream-key-required");
  });

  it("allows an idle valid setup to start", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle"
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("ready");
    expect(report.summary).toBe("Launch preflight is ready.");
  });

  it("warns before start when the chat overlay background is not transparent", () => {
    const profile = validProfile();
    const scene = updateSource(createScreenOnlyScene(), "source-chat", (source) =>
      source.kind === "chat"
        ? {
            ...source,
            visible: true,
            backgroundOpacity: 0.35
          }
        : source
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-chat-overlay-background-opaque",
        recommendation: expect.stringContaining("background opacity at 0")
      })
    );
  });

  it("warns before validation starts when a visible chat overlay can show raw URLs", () => {
    const profile = validProfile();
    const scene = updateSource(createScreenOnlyScene(), "source-chat", (source) =>
      source.kind === "chat"
        ? {
            ...source,
            visible: true,
            redactUrls: false
          }
        : source
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-chat-overlay-url-redaction-disabled",
        recommendation: expect.stringContaining("Turn chat overlay URL redaction on")
      })
    );
  });

  it("blocks public YouTube starts when a visible chat overlay can show raw URLs", () => {
    const presetProfile = applyDestinationPreset(validProfile(), "youtube-live-rtmps");
    const profile: StudioProfile = {
      ...presetProfile,
      destination: {
        ...presetProfile.destination,
        streamKey: "dummy-stream-value"
      },
      platformPublishing: {
        ...presetProfile.platformPublishing,
        privacyStatus: "public",
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const scene = updateSource(createScreenOnlyScene(), "source-chat", (source) =>
      source.kind === "chat"
        ? {
            ...source,
            visible: true,
            redactUrls: false
          }
        : source
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-chat-overlay-url-redaction-disabled",
        area: "scene"
      })
    );
  });

  it("blocks Twitch starts when a visible chat overlay can show raw URLs", () => {
    const presetProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile: StudioProfile = {
      ...presetProfile,
      destination: {
        ...presetProfile.destination,
        streamKey: "live_user_dummy"
      }
    };
    const scene = updateSource(createScreenOnlyScene(), "source-chat", (source) =>
      source.kind === "chat"
        ? {
            ...source,
            visible: true,
            redactUrls: false
          }
        : source
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-chat-overlay-url-redaction-disabled",
        area: "scene"
      })
    );
  });

  it("warns before start when a large text overlay backdrop can hide the program", () => {
    const profile = validProfile();
    const scene = updateSource(createScreenOnlyScene(), "source-subtitle", (source) =>
      source.kind === "text"
        ? {
            ...source,
            visible: true,
            backgroundOpacity: 0.7,
            transform: {
              ...source.transform,
              x: 0.04,
              y: 0.2,
              width: 0.9,
              height: 0.24
            }
          }
        : source
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-text-overlay-background-dominant",
        recommendation: expect.stringContaining("Reduce the text backdrop opacity or size")
      })
    );
  });

  it("blocks start when a visible text overlay exposes stream secrets", () => {
    const profile: StudioProfile = {
      ...validProfile(),
      destination: {
        ...validProfile().destination,
        streamKey: "secret-stream-key-123456"
      }
    };
    const scene = updateSource(createScreenOnlyScene(), "source-subtitle", (source) =>
      source.kind === "text"
        ? {
            ...source,
            visible: true,
            text: "BRB secret-stream-key-123456"
          }
        : source
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-text-overlay-sensitive-content",
        area: "security",
        recommendation: expect.stringContaining("Remove stream keys")
      })
    );
    expect(formatStreamStartPreflightBlockMessage(report)).not.toContain("secret-stream-key-123456");
  });

  it("warns when live captions are enabled but not visible on validation targets", () => {
    const profile = validProfile();
    const scene = createScreenOnlyScene();
    const liveCaption = createLiveCaptionDiagnostics(
      scene,
      updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true }),
      1000
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile,
      liveCaption,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(true);
    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        code: "live-caption-fail",
        severity: "warning",
        label: "Live captions"
      })
    );
  });

  it("blocks public YouTube starts when enabled live captions cannot be shown", () => {
    const presetProfile = applyDestinationPreset(validProfile(), "youtube-live-rtmps");
    const profile: StudioProfile = {
      ...presetProfile,
      destination: {
        ...presetProfile.destination,
        streamKey: "dummy-stream-value"
      },
      platformPublishing: {
        ...presetProfile.platformPublishing,
        privacyStatus: "public"
      }
    };
    const scene = createScreenOnlyScene();
    const liveCaption = createLiveCaptionDiagnostics(
      scene,
      updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true }),
      1000
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile,
      liveCaption
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "live-caption-fail",
        severity: "block",
        area: "scene"
      })
    );
  });

  it("blocks public YouTube starts when live captions have no final cue proof", () => {
    const presetProfile = applyDestinationPreset(validProfile(), "youtube-live-rtmps");
    const profile: StudioProfile = {
      ...presetProfile,
      destination: {
        ...presetProfile.destination,
        streamKey: "dummy-stream-value"
      },
      platformPublishing: {
        ...presetProfile.platformPublishing,
        privacyStatus: "public"
      }
    };
    const scene: SceneDocument = {
      ...createScreenOnlyScene(),
      sources: [...createScreenOnlyScene().sources, createLiveCaptionTextSource()]
    };
    const liveCaption = createLiveCaptionDiagnostics(
      scene,
      {
        ...updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true }),
        status: "listening",
        transcriptCount: 0,
        cues: []
      },
      1000
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile,
      liveCaption
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "live-caption-warn",
        severity: "block",
        message: expect.stringContaining("no final caption cue")
      })
    );
  });

  it("blocks Twitch starts when live captions have no final cue proof", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile: StudioProfile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        twitchChannelTitle: baseProfile.platformPublishing.title,
        twitchChannelCategory: baseProfile.platformPublishing.twitchCategory,
        twitchChannelCategoryId: baseProfile.platformPublishing.twitchCategoryId,
        twitchChannelLanguage: baseProfile.platformPublishing.twitchLanguage,
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const scene: SceneDocument = {
      ...createScreenOnlyScene(),
      sources: [...createScreenOnlyScene().sources, createLiveCaptionTextSource()]
    };
    const liveCaption = createLiveCaptionDiagnostics(
      scene,
      {
        ...updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true }),
        status: "listening",
        transcriptCount: 0,
        cues: []
      },
      1000
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile,
      liveCaption,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "live-caption-warn",
        severity: "block",
        message: expect.stringContaining("no final caption cue")
      })
    );
  });

  it("does not warn when live captions have a visible source and confirmed final cue", () => {
    const profile = validProfile();
    const scene: SceneDocument = {
      ...createScreenOnlyScene(),
      sources: [...createScreenOnlyScene().sources, createLiveCaptionTextSource()]
    };
    const liveCaption = createLiveCaptionDiagnostics(
      scene,
      {
        ...updateLiveCaptionSettings(createDefaultLiveCaptionState(), { enabled: true }),
        status: "listening",
        transcriptCount: 1,
        cues: [{ text: "ready", isFinal: true, timestampMs: 1000 }]
      },
      1000
    );

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile,
      liveCaption
    });

    expect(report.issues.map((issue) => issue.code)).not.toContain("live-caption-fail");
    expect(report.issues.map((issue) => issue.code)).not.toContain("live-caption-warn");
  });

  it("blocks start when every broadcast mixer channel is silent", () => {
    const profile: StudioProfile = {
      ...validProfile(),
      broadcastMixer: {
        mic: { volume: 0, muted: true },
        appAudio: { volume: 0, muted: true },
        chatReadout: { volume: 0, muted: true }
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("broadcast-mixer-silent");
  });

  it("warns before start when the broadcast mic channel is silent", () => {
    const profile: StudioProfile = {
      ...validProfile(),
      broadcastMixer: {
        ...validProfile().broadcastMixer,
        mic: { volume: 0, muted: true }
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("broadcast-mixer-mic-muted");
  });

  it("warns when auto duck cannot trigger or the Android backend cannot apply it", () => {
    const profile: StudioProfile = {
      ...validProfile(),
      androidPublisherMode: "rootencoder",
      micEffects: {
        ...validProfile().micEffects,
        duckingEnabled: true
      },
      broadcastMixer: {
        ...validProfile().broadcastMixer,
        mic: { volume: 0, muted: true }
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile
    });

    expect(report.warnings.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["audio-ducking-mic-silent", "audio-ducking-backend-unsupported"])
    );
  });

  it("accepts auto duck on the iOS mixer when the mic channel is live", () => {
    const profile: StudioProfile = {
      ...validProfile(),
      micEffects: {
        ...validProfile().micEffects,
        duckingEnabled: true
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "ios",
      profile
    });

    expect(report.issues.map((issue) => issue.code)).not.toContain("audio-ducking-mic-silent");
    expect(report.issues.map((issue) => issue.code)).not.toContain("audio-ducking-backend-unsupported");
  });

  it("uses current face tracking diagnostics instead of stale readiness warnings", () => {
    const profile = {
      ...validProfile(),
      faceTracking: {
        ...validProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = createPreparedTrackedAvatarScene();
    const readiness = createReadinessReport(scene, profile);
    const faceTracking = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.91,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(readiness.issues.map((issue) => issue.code)).toContain("face-tracking-not-production-ready");

    const report = createStreamStartPreflightReport({
      readiness,
      streamStatus: "idle",
      profile,
      faceTracking
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("ready");
    expect(report.issues.map((issue) => issue.code)).not.toContain("readiness-face-tracking-not-production-ready");
    expect(report.issues.map((issue) => issue.area)).not.toContain("avatar");
  });

  it("warns before start when a PNGTuber rig lacks high-fidelity pseudo-depth continuity", () => {
    const profile = {
      ...validProfile(),
      faceTracking: {
        ...validProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = createShallowDepthTrackedAvatarScene();
    const faceTracking = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.91,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile,
      faceTracking
    });

    expect(faceTracking.status).toBe("warn");
    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        code: "avatar-face-tracking-not-production-ready",
        area: "avatar",
        message: expect.stringContaining("high-fidelity score")
      })
    );
  });

  it("warns when a visible avatar has face tracking disabled", () => {
    const scene = createPreparedTrackedAvatarScene();
    const profile = validProfile();
    const faceTracking = createFaceTrackingDiagnostics(scene, profile);
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(scene, profile),
      streamStatus: "idle",
      profile,
      faceTracking
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        code: "avatar-face-tracking-disabled",
        area: "avatar"
      })
    );
  });

  it("allows private YouTube validation streams before commercial validation is ready", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      profile: validProfile(),
      validation: {
        status: "needs-test",
        recommendedNextStep: "Record private validation evidence."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("ready");
    expect(report.issues.map((issue) => issue.code)).not.toContain("validation-youtube-public-not-ready");
  });

  it("blocks public YouTube launches until commercial validation is ready", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "needs-test",
        recommendedNextStep: "Record iOS and Android avatar-motion evidence."
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("validation-youtube-public-not-ready");
    expect(formatStreamStartPreflightBlockMessage(report)).toContain("YouTube Live is set to public");
  });

  it("allows public YouTube launches after commercial validation is ready", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("ready");
    expect(report.issues.map((issue) => issue.code)).not.toContain("validation-youtube-public-not-ready");
  });

  it.each([
    ["loading", 0, "validation-evidence-persistence-loading"],
    ["unavailable", 0, "validation-evidence-persistence-unavailable"],
    ["ready", 1, "validation-evidence-persistence-pending"]
  ] as const)(
    "blocks public YouTube while encrypted evidence is %s with %i pending records",
    (status, pendingCount, expectedCode) => {
      const profile = {
        ...validProfile(),
        platformPublishing: {
          ...validProfile().platformPublishing,
          privacyStatus: "public" as const
        }
      };
      const persistence = createEvidencePersistenceSnapshot({
        validationRuns: createEvidenceHistoryPersistence({
          status: status as EvidencePersistenceStatus,
          pendingCount
        }),
        sessionSummaries: createEvidenceHistoryPersistence({ status: "ready" })
      });
      const report = createStreamStartPreflightReport({
        readiness: createReadinessReport(createScreenOnlyScene(), profile),
        streamStatus: "idle",
        profile,
        validation: {
          status: "ready",
          recommendedNextStep: "Keep validation evidence fresh."
        },
        evidencePersistence: persistence
      });

      expect(report.canStart).toBe(false);
      expect(report.blocks.map((issue) => issue.code)).toContain(expectedCode);
    }
  );

  it.each([
    [
      "public YouTube",
      () => ({
        ...validProfile(),
        platformPublishing: {
          ...validProfile().platformPublishing,
          privacyStatus: "public" as const
        }
      })
    ],
    ["Twitch", twitchPresetProfile]
  ])("fails closed for %s when encrypted evidence state is omitted", (_label, createProfile) => {
    const profile = createProfile();
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("validation-evidence-persistence-unavailable");
  });

  it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    "fails closed for public YouTube when encrypted evidence pending count is malformed: %s",
    (pendingCount) => {
      const profile = {
        ...validProfile(),
        platformPublishing: {
          ...validProfile().platformPublishing,
          privacyStatus: "public" as const
        }
      };
      const report = createStreamStartPreflightReport({
        readiness: createReadinessReport(createScreenOnlyScene(), profile),
        streamStatus: "idle",
        profile,
        validation: {
          status: "ready",
          recommendedNextStep: "Keep validation evidence fresh."
        },
        evidencePersistence: {
          status: "ready",
          pendingCount,
          summary: "Storage ready.",
          action: "No action."
        }
      });

      expect(report.canStart).toBe(false);
      expect(report.blocks.map((issue) => issue.code)).toContain("validation-evidence-persistence-unavailable");
    }
  );

  it("keeps private validation streams available while encrypted evidence storage is recovering", () => {
    const persistence = createEvidencePersistenceSnapshot({
      validationRuns: createEvidenceHistoryPersistence({ status: "unavailable" }),
      sessionSummaries: createEvidenceHistoryPersistence({ status: "ready" })
    });
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      profile: validProfile(),
      validation: {
        status: "needs-test",
        recommendedNextStep: "Record private validation evidence."
      },
      evidencePersistence: persistence
    });

    expect(report.canStart).toBe(true);
    expect(report.issues.map((issue) => issue.code)).not.toContain("validation-evidence-persistence-unavailable");
  });

  it("blocks Android public YouTube starts when direct MediaCodec publisher mode is not selected", () => {
    const profile = {
      ...validProfile(),
      androidPublisherMode: "rootencoder" as const,
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastBoundStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeBroadcastPrivacyStatus: "public" as const,
        youtubeStreamStatus: "active",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("engine-android-publisher-mode-not-commercial");
    expect(formatStreamStartPreflightBlockMessage(report)).toContain("direct MediaCodec publisher");
  });

  it("blocks public YouTube launches when broadcast-management OAuth is not stored", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("publishing-youtube-oauth-missing-credential");
  });

  it("blocks YouTube starts when dashboard privacy differs from the app setting", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeBroadcastPrivacyStatus: "unlisted" as const,
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(["publishing-youtube-privacy-mismatch"]);
    expect(report.blocks[0]?.message).toContain("YouTube broadcast privacy is unlisted");
  });

  it("blocks private validation starts when the saved YouTube broadcast is public", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "private" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeBroadcastPrivacyStatus: "public" as const
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(["publishing-youtube-privacy-mismatch"]);
    expect(formatStreamStartPreflightBlockMessage(report)).toContain("app is configured for private");
  });

  it("blocks YouTube starts when the broadcast is bound to a different stream ID", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "saved-stream",
        youtubeBroadcastBoundStreamId: "bound-stream",
        youtubeBroadcastStatus: "testing",
        youtubeBroadcastPrivacyStatus: "public" as const,
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(["publishing-youtube-bound-stream-mismatch"]);
    expect(formatStreamStartPreflightBlockMessage(report)).toContain("bound to stream bound-stream");
  });

  it("blocks public YouTube launches while visible Live2D is preview-only", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createLive2DScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-live2d-preview",
        area: "scene",
        recommendation: expect.stringContaining("prepared PNGTuber")
      })
    );
  });

  it("keeps private Live2D validation starts as warnings", () => {
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createLive2DScene(), validProfile()),
      streamStatus: "idle",
      profile: validProfile(),
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("readiness-scene-live2d-preview");
  });

  it("blocks public YouTube launches while visible VRM is preview-only", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createVrmScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["readiness-scene-vrm-preview", "readiness-scene-vrm-model-missing"])
    );
  });

  it("allows public YouTube preflight scene checks for VRM with retained native renderer proof", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createRenderableVrmScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      validationEvidence: vrmRendererValidationEvidence(),
      evidencePersistence: readyEvidencePersistence(),
      faceTracking: {
        status: "pass",
        enabled: true,
        inputMode: "native-camera",
        rigMode: "still-image-2d",
        runtimeStatus: "tracking",
        runtimeAgeMs: 120,
        runtimeFresh: true,
        faceLandmarkConfidence: 0.82,
        faceLandmarkReady: true,
        landmarkMotionScale: 0.892,
        faceControlScale: 0.892,
        visibleAvatarCount: 1,
        visiblePngTuberCount: 0,
        visibleLive2DCount: 0,
        visibleVrmCount: 1,
        nativeVrmRendererReady: true,
        preparedPngTuberCount: 0,
        activeMotionCount: 1,
        rigIssueCount: 0,
        rigIssueSummary: "No still-image rig issues.",
        rigQualityScore: 100,
        rigQualityGrade: "ready",
        summary: "Face tracking is ready with 1 native-rendered VRM/VRoid source.",
        recommendation: "Keep this tracker state with the next private iOS/Android validation run."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.blocks.map((issue) => issue.code)).not.toContain("readiness-scene-vrm-preview");
    expect(report.issues.map((issue) => issue.code)).not.toContain("readiness-scene-vrm-preview");
    expect(report.canStart).toBe(true);
  });

  it("keeps private VRM validation starts as warnings", () => {
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createVrmScene(), validProfile()),
      streamStatus: "idle",
      profile: validProfile(),
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("readiness-scene-vrm-preview");
  });

  it("blocks Twitch launches while visible Live2D is preview-only", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        twitchChannelTitle: baseProfile.platformPublishing.title,
        twitchChannelCategory: baseProfile.platformPublishing.twitchCategory,
        twitchChannelCategoryId: baseProfile.platformPublishing.twitchCategoryId,
        twitchChannelLanguage: baseProfile.platformPublishing.twitchLanguage,
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createLive2DScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("readiness-scene-live2d-preview");
  });

  it("blocks public YouTube launches when native still-image assets are not iOS extension-readable", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createHostSandboxAvatarScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "readiness-scene-native-composition-native-overlays",
        area: "scene",
        recommendation: expect.stringContaining("App Group")
      })
    );
  });

  it("keeps private native still-image asset checks as warnings", () => {
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createHostSandboxAvatarScene(), validProfile()),
      streamStatus: "idle",
      profile: validProfile(),
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("readiness-scene-native-composition-native-overlays");
  });

  it("blocks public YouTube starts when the native engine is not active", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "mock",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(["engine-native-required"]);
    expect(formatStreamStartPreflightBlockMessage(report)).toContain("current engine platform is mock");
  });

  it("blocks Twitch starts when engine platform evidence is missing", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        twitchChannelTitle: baseProfile.platformPublishing.title,
        twitchChannelCategory: baseProfile.platformPublishing.twitchCategory,
        twitchChannelCategoryId: baseProfile.platformPublishing.twitchCategoryId,
        twitchChannelLanguage: baseProfile.platformPublishing.twitchLanguage,
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "unknown",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(["engine-native-required"]);
    expect(report.blocks[0]?.message).toContain("current engine platform is unknown");
  });

  it("keeps private YouTube validation starts available on the mock engine", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      enginePlatform: "mock",
      profile: validProfile()
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("ready");
    expect(report.issues.map((issue) => issue.code)).not.toContain("engine-native-required");
  });

  it("blocks Twitch launches when native still-image assets are not iOS extension-readable", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createHostSandboxAvatarScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("readiness-scene-native-composition-native-overlays");
  });

  it("blocks public YouTube starts when dashboard status is stale", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:16:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("publishing-youtube-status-stale");
  });

  it("blocks public YouTube starts when dashboard status timestamp is too far in the future", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T01:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:00:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("publishing-youtube-status-invalid");
  });

  it("blocks platform-visible YouTube launches without a bound broadcast after validation is ready", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "",
        youtubeStreamId: ""
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE])
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["publishing-youtube-broadcast-required", "publishing-youtube-stream-required"])
    );
    expect(formatStreamStartPreflightBlockMessage(report)).toContain("no bound broadcast is selected");
  });

  it("blocks platform-visible YouTube launches when the selected broadcast is already complete", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "unlisted" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "complete"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE])
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("publishing-youtube-broadcast-complete");
  });

  it("blocks Twitch launches until commercial validation is ready", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "needs-test",
        recommendedNextStep: "Record iOS and Android avatar-motion evidence."
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("validation-twitch-public-not-ready");
  });

  it("blocks Android Twitch starts when direct MediaCodec publisher mode is not selected", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      androidPublisherMode: "rootencoder" as const,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Just Chatting",
        twitchCategoryId: "509658",
        twitchLanguage: "ja",
        twitchChannelTitle: "App title",
        twitchChannelCategory: "Just Chatting",
        twitchChannelCategoryId: "509658",
        twitchChannelLanguage: "ja",
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("engine-android-publisher-mode-not-commercial");
  });

  it("blocks Twitch launches when the channel is already live", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        twitchLiveStatus: "live",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("publishing-twitch-already-live");
  });

  it("blocks Twitch launches when dashboard metadata differs from the app settings", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Just Chatting",
        twitchCategoryId: "509658",
        twitchLanguage: "ja",
        twitchChannelTitle: "Dashboard title",
        twitchChannelCategory: "Art",
        twitchChannelCategoryId: "509660",
        twitchChannelLanguage: "en",
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "publishing-twitch-title-mismatch",
        "publishing-twitch-category-mismatch",
        "publishing-twitch-language-mismatch"
      ])
    );
  });

  it("blocks Twitch launches when refreshed dashboard metadata is empty", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Just Chatting",
        twitchCategoryId: "",
        twitchLanguage: "ja",
        twitchChannelTitle: "",
        twitchChannelCategory: "",
        twitchChannelCategoryId: "",
        twitchChannelLanguage: "",
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "publishing-twitch-title-mismatch",
        "publishing-twitch-category-mismatch",
        "publishing-twitch-language-mismatch"
      ])
    );
  });

  it("does not block Twitch launches when category IDs match but display names differ", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Stale local category name",
        twitchCategoryId: "509660",
        twitchLanguage: "ja",
        twitchChannelTitle: "App title",
        twitchChannelCategory: "Art",
        twitchChannelCategoryId: "509660",
        twitchChannelLanguage: "ja",
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.blocks.map((issue) => issue.code)).not.toContain("publishing-twitch-category-mismatch");
    expect(report.canStart).toBe(true);
  });

  it("blocks Twitch starts when dashboard status has never been refreshed", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHANNEL_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("publishing-twitch-status-unchecked");
  });

  it("blocks Twitch starts when channel-management OAuth is not stored", () => {
    const baseProfile = applyDestinationPreset(validProfile(), "twitch-auto");
    const profile = {
      ...baseProfile,
      destination: {
        ...baseProfile.destination,
        streamKey: "placeholder-twitch-key"
      },
      platformPublishing: {
        ...baseProfile.platformPublishing,
        title: "App title",
        twitchCategory: "Just Chatting",
        twitchCategoryId: "509658",
        twitchLanguage: "ja",
        twitchChannelTitle: "App title",
        twitchChannelCategory: "Just Chatting",
        twitchChannelCategoryId: "509658",
        twitchChannelLanguage: "ja",
        twitchLiveStatus: "offline",
        twitchStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      enginePlatform: "android",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("publishing-twitch-oauth-missing-credential");
  });

  it("keeps stale unlisted YouTube dashboard status as a validation warning", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "unlisted" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      now: new Date("2026-06-23T00:16:00.000Z")
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("publishing-youtube-status-stale");
  });

  it("keeps missing unlisted YouTube broadcast-management OAuth as a validation warning", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "unlisted" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("publishing-youtube-oauth-missing-credential");
  });

  it("warns for unlisted YouTube launches before commercial validation is ready", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "unlisted" as const
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "needs-test",
        recommendedNextStep: "Record iOS and Android avatar-motion evidence."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("validation-youtube-unlisted-not-ready");
  });

  it("warns for custom ingest when visibility is unknown and validation is not ready", () => {
    const profile = {
      ...validProfile(),
      destination: {
        ...validProfile().destination,
        platform: "custom" as const,
        presetId: "custom-rtmps" as const,
        name: "Custom RTMPS"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "needs-test",
        recommendedNextStep: "Record iOS and Android avatar-motion evidence."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("validation-custom-not-ready");
  });

  it("blocks platform chat readout when chat is enabled without a target", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "youtube" as const,
        youtubeLiveChatId: ""
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      chatReader: { enabled: true }
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("chat-platform-needs-configuration");
  });

  it("blocks platform chat readout when OAuth is missing", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "youtube" as const,
        youtubeLiveChatId: "live-chat-id"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      chatReader: { enabled: true },
      platformChatAuth: {
        youtubeAccessToken: "",
        twitchOauthToken: "",
        twitchLogin: ""
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("chat-platform-needs-auth");
  });

  it("warns when platform chat readout is configured but not connected", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "youtube" as const,
        youtubeLiveChatId: "live-chat-id"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      chatReader: { enabled: true },
      platformChatAuth: {
        youtubeAccessToken: "oauth-placeholder",
        twitchOauthToken: "",
        twitchLogin: ""
      },
      platformChatConnection: {
        phase: "idle",
        message: "Not connected."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("chat-platform-not-connected");
  });

  it("passes platform chat readout when chat is connected", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "youtube" as const,
        youtubeLiveChatId: "live-chat-id"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      chatReader: { enabled: true },
      platformChatAuth: {
        youtubeAccessToken: "oauth-placeholder",
        twitchOauthToken: "",
        twitchLogin: ""
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_CHAT_SCOPE]),
      platformChatConnection: {
        phase: "connected",
        message: "Connected."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("ready");
    expect(report.issues.map((issue) => issue.area)).not.toContain("chat");
  });

  it("warns when chat safety controls are disabled before platform chat start", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "twitch" as const,
        twitchChannel: "streamer"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      platformChatAuth: {
        youtubeAccessToken: "",
        twitchOauthToken: "oauth-placeholder",
        twitchLogin: "streamer"
      },
      platformChatOAuthCredential: twitchCredential([TWITCH_CHAT_SCOPE]),
      platformChatConnection: {
        phase: "connected",
        message: "Connected."
      },
      chatReader: {
        enabled: true,
        redactUrls: false,
        skipCommandMessages: false,
        moderationEnabled: false,
        blockExcessiveCaps: false,
        maxMessagesPerAuthorPerMinute: 24
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "chat-reader-url-redaction-disabled",
        "chat-reader-command-skip-disabled",
        "chat-reader-moderation-disabled",
        "chat-reader-caps-filter-disabled",
        "chat-reader-author-rate-limit-loose"
      ])
    );
  });

  it("blocks platform chat readout when retained OAuth scopes are incomplete", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "youtube" as const,
        youtubeLiveChatId: "live-chat-id"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      chatReader: { enabled: true },
      platformChatAuth: {
        youtubeAccessToken: "oauth-placeholder",
        twitchOauthToken: "",
        twitchLogin: ""
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      platformChatConnection: {
        phase: "connected",
        message: "Connected."
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("chat-youtube-oauth-missing-scopes");
  });

  it("does not hard-block mixed-platform setups when the retained credential belongs to another platform", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "twitch" as const,
        twitchChannel: "streamer"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      chatReader: { enabled: true },
      platformChatAuth: {
        youtubeAccessToken: "",
        twitchOauthToken: "oauth-placeholder",
        twitchLogin: "streamer"
      },
      platformChatOAuthCredential: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
      platformChatConnection: {
        phase: "connected",
        message: "Connected."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.warnings.map((issue) => issue.code)).toContain("chat-twitch-oauth-missing-credential");
    expect(report.blocks.map((issue) => issue.code)).not.toContain("chat-twitch-oauth-wrong-platform");
  });

  it("uses platform-specific OAuth credentials for mixed YouTube publishing and Twitch chat", () => {
    const profile = {
      ...validProfile(),
      platformPublishing: {
        ...validProfile().platformPublishing,
        privacyStatus: "public" as const,
        youtubeBroadcastId: "broadcast-id",
        youtubeStreamId: "stream-id",
        youtubeBroadcastStatus: "testing",
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      },
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "twitch" as const,
        twitchChannel: "streamer"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      validation: {
        status: "ready",
        recommendedNextStep: "Keep validation evidence fresh."
      },
      evidencePersistence: readyEvidencePersistence(),
      chatReader: { enabled: true },
      platformChatAuth: {
        youtubeAccessToken: "",
        twitchOauthToken: "oauth-placeholder",
        twitchLogin: "streamer"
      },
      platformChatOAuthCredentials: {
        youtube: youtubeCredential([YOUTUBE_LIVE_MANAGE_SCOPE]),
        twitch: twitchCredential([TWITCH_CHAT_SCOPE])
      },
      platformChatConnection: {
        phase: "connected",
        message: "Connected."
      },
      now: new Date("2026-06-23T00:05:00.000Z")
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("ready");
    expect(report.issues.map((issue) => issue.code)).not.toEqual(
      expect.arrayContaining(["publishing-youtube-oauth-missing-credential", "chat-twitch-oauth-missing-credential"])
    );
  });

  it("warns when platform chat is enabled but readout is disabled", () => {
    const profile = {
      ...validProfile(),
      platformChat: {
        ...validProfile().platformChat,
        enabled: true,
        platform: "twitch" as const,
        twitchChannel: "streamer"
      }
    };
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      chatReader: { enabled: false }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("chat-reader-disabled");
  });

  it("keeps warnings visible without blocking start", () => {
    const readiness = createReadinessReport(createDefaultScene(), {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        protocol: "rtmp",
        serverUrl: "rtmp://live.example-stream.test/app",
        streamKey: "dummy-stream-value"
      }
    });
    const report = createStreamStartPreflightReport({
      readiness,
      streamStatus: "failed"
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["readiness-rtmp-not-encrypted", "engine-previous-failure"])
    );
  });

  it("blocks duplicate launch attempts while already live", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "live"
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("engine-live");
  });

  it("blocks launch while another stream operation is pending", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      operationStatus: {
        kind: "pending",
        action: "stop",
        message: "Stopping stream"
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("operation-stop-pending");
  });

  it("blocks a new launch until a previously failed Stop is confirmed", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      operationStatus: {
        kind: "error",
        action: "stop",
        message: "Stop failed: native shutdown is unconfirmed."
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks.map((issue) => issue.code)).toContain("operation-stop-failed");
    expect(report.primaryAction).toContain("Retry Stop");
  });

  it("keeps a failed start retryable when no native Stop failure was reported", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      operationStatus: {
        kind: "error",
        action: "start",
        message: "Start failed: profile changed."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.warnings.map((issue) => issue.code)).toContain("operation-start-failed");
  });

  it("blocks headphone self-monitoring when the device route is speaker", () => {
    const profile = monitorProfile();
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      audioRoute: {
        route: "speaker",
        outputName: "Speaker",
        headphonesConnected: false,
        checkedAt: "2026-06-23T00:00:00.000Z",
        stale: false,
        summary: "Speaker route is active; headphones not connected.",
        recommendation: "Connect headphones before starting."
      }
    });

    expect(report.canStart).toBe(false);
    expect(report.status).toBe("blocked");
    expect(report.blocks.map((issue) => issue.code)).toContain("audio-monitor-route-unsafe");
  });

  it("warns when headphone self-monitoring route has not been confirmed", () => {
    const profile = monitorProfile();
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createScreenOnlyScene(), profile),
      streamStatus: "idle",
      profile,
      audioRoute: {
        route: "unknown",
        outputName: "Unknown output",
        headphonesConnected: false,
        checkedAt: null,
        stale: true,
        summary: "Audio output route has not been confirmed on this device.",
        recommendation: "Refresh route detection."
      }
    });

    expect(report.canStart).toBe(true);
    expect(report.status).toBe("warning");
    expect(report.warnings.map((issue) => issue.code)).toContain("audio-monitor-route-unconfirmed");
  });

  it("formats blocking failures for operation errors", () => {
    const report = createStreamStartPreflightReport({
      readiness: createReadinessReport(createDefaultScene(), createDefaultStudioProfile()),
      streamStatus: "live"
    });

    expect(formatStreamStartPreflightBlockMessage(report)).toContain("Launch preflight blocked:");
    expect(formatStreamStartPreflightBlockMessage(report)).toContain("Stream key is required.");
  });

  it("blocks a quality profile rejected by the device encoder", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      encoderCompatibility: encoderCompatibility("unsupported", "1080p60 is unavailable")
    });

    expect(report.canStart).toBe(false);
    expect(report.blocks).toContainEqual(
      expect.objectContaining({
        code: "quality-device-encoder-unsupported",
        area: "quality",
        message: "1080p60 is unavailable"
      })
    );
  });

  it("surfaces a failed device check as a public-launch warning", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      encoderCompatibility: encoderCompatibility("error", "Native check timed out")
    });

    expect(report.canStart).toBe(true);
    expect(report.warnings).toContainEqual(
      expect.objectContaining({ code: "quality-device-encoder-check-failed", area: "quality" })
    );
  });

  it("preserves a configured encoder warning for public launch policy", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      encoderCompatibility: encoderCompatibility("warning", "Software-only H.264 encoder")
    });

    expect(report.canStart).toBe(true);
    expect(report.warnings).toContainEqual(
      expect.objectContaining({ code: "quality-device-encoder-warning", area: "quality" })
    );
  });

  it("allows the automatic start-time check when no manual check has run", () => {
    const report = createStreamStartPreflightReport({
      readiness: validReadiness(),
      streamStatus: "idle",
      encoderCompatibility: encoderCompatibility("unchecked")
    });

    expect(report.issues.map((issue) => issue.code)).not.toContain("quality-device-encoder-unsupported");
    expect(report.issues.map((issue) => issue.code)).not.toContain("quality-device-encoder-check-failed");
  });
});

describe("stream start preflight with retained Live2D renderer proof", () => {
  const live2dCode = "readiness-scene-live2d-preview";
  type Evidence = ReturnType<typeof live2dRendererValidationEvidence>;
  type Platform = "ios" | "android";

  const expectSuppressed = (report: ReturnType<typeof createStreamStartPreflightReport>) => {
    expect(report.issues.map((issue) => issue.code)).not.toContain(live2dCode);
    expect(report.blocks).toEqual([]);
    expect(report.canStart).toBe(true);
  };

  const expectBlocked = (report: ReturnType<typeof createStreamStartPreflightReport>) => {
    expect(report.blocks.map((issue) => issue.code)).toContain(live2dCode);
    expect(report.canStart).toBe(false);
  };

  it.each([
    ["public YouTube", publicYouTubeProfile],
    ["Twitch", offlineTwitchProfile]
  ])(
    "allows platform-visible Live2D launches once both platforms retain release-trusted renderer proof (%s)",
    (_label, createProfile) => {
      expectSuppressed(live2dLaunchReport({}, { profile: createProfile() }));
    }
  );

  const withoutRow = (platform: Platform) => (evidence: Evidence): Evidence => ({
    ...evidence,
    runManifest: evidence.runManifest.filter((run) => run.devicePlatform !== platform)
  });
  const withRow =
    (platform: Platform, override: Partial<StreamValidationEvidenceRunManifestItem>) =>
    (evidence: Evidence): Evidence => ({
      ...evidence,
      runManifest: evidence.runManifest.map((run) =>
        run.devicePlatform === platform ? live2dRendererManifestRun(platform, override) : run
      )
    });
  // 片方の OS の行だけを崩しても止まることを、両 OS それぞれで確認する
  const onEachRow = (override: Partial<StreamValidationEvidenceRunManifestItem>) => [
    withRow("ios", override),
    withRow("android", override)
  ];

  it.each<[string, Array<(evidence: Evidence) => Evidence>]>([
    ["no iOS row", [withoutRow("ios")]],
    ["no Android row", [withoutRow("android")]],
    ["a false iOS native runtime pass flag", [(evidence) => ({ ...evidence, nativeRuntimeIosPass: false })]],
    ["an iOS row on OpenGL ES", [withRow("ios", { nativeRuntimeLive2dRendererBackend: "cubism-native-opengles" })]],
    ["an Android row on Metal", [withRow("android", { nativeRuntimeLive2dRendererBackend: "cubism-native-metal" })]],
    ["an iOS binding-only backend", [withRow("ios", { nativeRuntimeLive2dRendererBackend: "cubism-native-metal-binding" })]],
    [
      "an Android binding-only backend",
      [withRow("android", { nativeRuntimeLive2dRendererBackend: "cubism-native-opengles-binding" })]
    ],
    ["a development SDK", onEachRow({ nativeRuntimeLive2dSdkMode: "development" })],
    ["missing release trust", onEachRow({ nativeRuntimeLive2dSdkReleaseTrustVerified: false })],
    ["a loading renderer", onEachRow({ nativeRuntimeLive2dRendererStatus: "loading" })],
    ["zero rendered pixels", onEachRow({ nativeRuntimeLive2dRenderedPixelCount: 0 })],
    ["no applied pose", onEachRow({ nativeRuntimeLive2dPoseAppliedSourceCount: 0 })],
    ["a render failure", onEachRow({ nativeRuntimeLive2dRenderFailureCount: 1 })],
    ["a missing render", onEachRow({ nativeRuntimeLive2dRenderMissingCount: 1 })],
    ["no loaded model", onEachRow({ nativeRuntimeLive2dModelLoadedCount: 0 })],
    ["zero Live2D sources", onEachRow({ nativeRuntimeLive2dSourceCount: 0 })],
    ["an ineligible row", onEachRow({ eligible: false })],
    ["a warn result", onEachRow({ result: "warn" })],
    ["a warn native runtime status", onEachRow({ nativeRuntimeStatus: "warn" })],
    ["screen-only composition", onEachRow({ nativeRuntimeCompositionStatus: "screen-only" })]
  ])("keeps blocking platform-visible Live2D launches when retained proof is incomplete: %s", (_label, breakers) => {
    expectSuppressed(live2dLaunchReport());

    for (const apply of breakers) {
      expectBlocked(live2dLaunchReport({ validationEvidence: apply(live2dRendererValidationEvidence()) }));
    }
  });

  it("keeps blocking when the Live2D model package is not local even with retained proof", () => {
    expectSuppressed(live2dLaunchReport());

    const report = live2dLaunchReport({}, { scene: createLive2DScene() });

    expect(report.blocks.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([live2dCode, "readiness-scene-live2d-model-json-missing"])
    );
    expect(report.canStart).toBe(false);
  });

  it("does not let VRM renderer proof suppress the Live2D block or the reverse", () => {
    expectSuppressed(live2dLaunchReport());

    expectBlocked(live2dLaunchReport({ validationEvidence: vrmRendererValidationEvidence() }));

    const vrmReport = live2dLaunchReport({ faceTracking: null }, { scene: createRenderableVrmScene() });
    expect(vrmReport.blocks.map((issue) => issue.code)).toContain("readiness-scene-vrm-preview");
    expect(vrmReport.canStart).toBe(false);
  });

  it("keeps private Live2D validation startable without retained proof", () => {
    const publicProfile = publicYouTubeProfile();
    const profile: StudioProfile = {
      ...publicProfile,
      platformPublishing: { ...publicProfile.platformPublishing, privacyStatus: "private" }
    };

    const withProof = live2dLaunchReport({}, { profile });
    const withoutProof = live2dLaunchReport({ validationEvidence: null, faceTracking: null }, { profile });

    expect(withProof.issues.map((issue) => issue.code)).not.toContain(live2dCode);
    expect(withoutProof.canStart).toBe(true);
    expect(withoutProof.warnings.map((issue) => issue.code)).toContain(live2dCode);
  });
});
