import { describe, expect, it } from "vitest";
import {
  applyCustomQualitySettings,
  applyDestinationPreset,
  applyEmergencyBroadcastMute,
  applyMicEffectPreset,
  applyQualityOrientation,
  buildPublishUrl,
  clearStreamKey,
  createDefaultStudioProfile,
  getQualityOrientation,
  getQualityResolutionOptions,
  markDestinationCustom,
  matchesQualityPreset,
  normalizeDestinationProfile,
  normalizeQualityProfile,
  normalizeStudioProfile,
  qualityFrameRateOptions,
  qualityProfiles,
  qualityResolutionOptions,
  qualitySettingsLimits,
  selectQualityPresetPreservingOrientation,
  serverUrlWithProtocol,
  stripSensitiveProfileData
} from "./profiles";

describe("studio profiles", () => {
  it("normalizes partial persisted profile data", () => {
    const profile = normalizeStudioProfile({
      destination: {
        ...createDefaultStudioProfile().destination,
        serverUrl: "rtmps://live.example-stream.test/app"
      }
    });

    expect(profile.destination.serverUrl).toBe("rtmps://live.example-stream.test/app");
    expect(profile.destination.platform).toBe("youtube-live");
    expect(profile.destination.presetId).toBe("youtube-live-rtmps");
    expect(profile.destination.streamKey).toBe("");
    expect(profile.quality.id).toBe("quality-balanced");
    expect(profile.androidPublisherMode).toBe("rootencoder");
    expect(profile.avatar.id).toBe("avatar-default");
    expect(profile.micEffects.presetId).toBe("clean");
    expect(profile.micEffects.compressorAdvancedEnabled).toBe(false);
    expect(profile.micEffects.compressorThresholdDb).toBe(-12);
    expect(profile.micEffects.compressorRatio).toBe(4);
    expect(profile.micEffects.compressorKneeDb).toBe(6);
    expect(profile.micEffects.compressorAttackMs).toBe(8);
    expect(profile.micEffects.compressorReleaseMs).toBe(120);
    expect(profile.micEffects.compressorMakeupGainDb).toBe(0);
    expect(profile.micEffects.eqLowDb).toBe(0);
    expect(profile.micEffects.eqMidDb).toBe(0);
    expect(profile.micEffects.eqHighDb).toBe(0);
    expect(profile.micEffects.voicePitchSemitones).toBe(0);
    expect(profile.micEffects.reverbMix).toBe(0);
    expect(profile.micEffects.duckingEnabled).toBe(false);
    expect(profile.micEffects.duckingThresholdDb).toBe(-32);
    expect(profile.micEffects.duckingAttenuationDb).toBe(12);
    expect(profile.micEffects.duckingAttackMs).toBe(20);
    expect(profile.micEffects.duckingHoldMs).toBe(180);
    expect(profile.micEffects.duckingReleaseMs).toBe(350);
    expect(profile.micEffects.monitorHeadphonesOnly).toBe(true);
    expect(profile.broadcastMixer.mic).toEqual({ volume: 1, muted: false });
    expect(profile.broadcastMixer.appAudio).toEqual({ volume: 0.85, muted: false });
    expect(profile.faceTracking.enabled).toBe(false);
    expect(profile.faceTracking.inputMode).toBe("simulated");
    expect(profile.platformChat.enabled).toBe(false);
    expect(profile.platformChat.platform).toBe("youtube");
    expect(profile.platformPublishing.title).toBe("MobileLiveCaster Live");
    expect(profile.platformPublishing.privacyStatus).toBe("private");
    expect(profile.streamAnnouncement.template).toContain("{title}");
    expect(profile.streamAnnouncement.promptAfterGoLive).toBe(true);
  });

  it("normalizes Android publisher mode with RootEncoder as the compatibility default", () => {
    expect(normalizeStudioProfile({ androidPublisherMode: "mediacodec" }).androidPublisherMode).toBe("mediacodec");
    expect(normalizeStudioProfile({ androidPublisherMode: "invalid" as never }).androidPublisherMode).toBe("rootencoder");
  });

  it("exposes the supported custom quality resolutions, frame rates, and bitrate limits", () => {
    expect(qualityResolutionOptions).toEqual([
      { id: "360p", label: "360p", width: 640, height: 360 },
      { id: "480p", label: "480p", width: 848, height: 480 },
      { id: "540p", label: "540p", width: 960, height: 540 },
      { id: "720p", label: "720p", width: 1280, height: 720 },
      { id: "900p", label: "900p", width: 1600, height: 900 },
      { id: "1080p", label: "1080p", width: 1920, height: 1080 }
    ]);
    expect(qualityFrameRateOptions).toEqual([24, 25, 30, 50, 60]);
    expect(qualitySettingsLimits).toEqual({
      videoBitrateKbps: { min: 900, max: 12000, step: 50 },
      audioBitrateKbps: { min: 64, max: 320, step: 32 }
    });
  });

  it("derives portrait only when height is greater than width", () => {
    expect(getQualityOrientation({ width: 1280, height: 720 })).toBe("landscape");
    expect(getQualityOrientation({ width: 720, height: 1280 })).toBe("portrait");
    expect(getQualityOrientation({ width: 1080, height: 1080 })).toBe("landscape");
  });

  it("returns fresh orientation-specific resolution options", () => {
    const landscapeOptions = getQualityResolutionOptions("landscape");
    const portraitOptions = getQualityResolutionOptions("portrait");

    expect(landscapeOptions).toEqual(qualityResolutionOptions);
    expect(portraitOptions).toEqual([
      { id: "360p", label: "360p", width: 360, height: 640 },
      { id: "480p", label: "480p", width: 480, height: 848 },
      { id: "540p", label: "540p", width: 540, height: 960 },
      { id: "720p", label: "720p", width: 720, height: 1280 },
      { id: "900p", label: "900p", width: 900, height: 1600 },
      { id: "1080p", label: "1080p", width: 1080, height: 1920 }
    ]);
    expect(landscapeOptions).not.toBe(qualityResolutionOptions);
    expect(landscapeOptions[0]).not.toBe(qualityResolutionOptions[0]);

    landscapeOptions[0].width = 1;
    portraitOptions[0].height = 1;

    expect(qualityResolutionOptions[0]).toEqual({
      id: "360p",
      label: "360p",
      width: 640,
      height: 360
    });
    expect(getQualityResolutionOptions("portrait")[0]).toEqual({
      id: "360p",
      label: "360p",
      width: 360,
      height: 640
    });
  });

  it("preserves profile identity when applying its current orientation", () => {
    const landscapeProfile = createDefaultStudioProfile();
    const portraitProfile = applyQualityOrientation(landscapeProfile, "portrait");

    expect(applyQualityOrientation(landscapeProfile, "landscape")).toBe(landscapeProfile);
    expect(applyQualityOrientation(portraitProfile, "portrait")).toBe(portraitProfile);
  });

  it("immutably swaps quality dimensions while preserving encoding settings", () => {
    const profile = applyCustomQualitySettings(createDefaultStudioProfile(), {
      width: 960,
      height: 540,
      fps: 60,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 192
    });
    const originalQuality = profile.quality;

    const updated = applyQualityOrientation(profile, "portrait");

    expect(updated).not.toBe(profile);
    expect(updated.quality).not.toBe(originalQuality);
    expect(updated.quality).toEqual({
      id: "quality-custom",
      name: "Custom 540p60 Portrait",
      width: 540,
      height: 960,
      fps: 60,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 192
    });
    expect(profile.quality).toBe(originalQuality);
    expect(profile.quality.width).toBe(960);
    expect(profile.quality.height).toBe(540);
  });

  it("applies custom quality settings without mutating the source profile", () => {
    const profile = createDefaultStudioProfile();
    const originalQuality = { ...profile.quality };

    const updated = applyCustomQualitySettings(profile, {
      width: 1921,
      height: 1081,
      fps: 60,
      videoBitrateKbps: 6000.6,
      audioBitrateKbps: 192.4
    });

    expect(updated).not.toBe(profile);
    expect(updated.quality).not.toBe(profile.quality);
    expect(updated.quality).toEqual({
      id: "quality-custom",
      name: "Custom 1082p60",
      width: 1922,
      height: 1082,
      fps: 60,
      videoBitrateKbps: 6001,
      audioBitrateKbps: 192
    });
    expect(profile.quality).toEqual(originalQuality);
  });

  it("keeps a manually selected landscape preset portrait across persistence normalization", () => {
    const profile = applyQualityOrientation(createDefaultStudioProfile(), "portrait");
    const selectedQuality = selectQualityPresetPreservingOrientation(profile.quality, qualityProfiles[2]);
    const normalized = normalizeStudioProfile({ ...profile, quality: selectedQuality });

    expect(selectedQuality).toEqual({
      id: "quality-custom",
      name: "Custom 720p60 Portrait",
      width: 720,
      height: 1280,
      fps: 60,
      videoBitrateKbps: 5500,
      audioBitrateKbps: 160
    });
    expect(normalized.quality).toEqual(selectedQuality);
  });

  it("matches a portrait custom quality to its landscape source preset without using its ID", () => {
    const portraitQuality = selectQualityPresetPreservingOrientation(
      applyQualityOrientation(createDefaultStudioProfile(), "portrait").quality,
      qualityProfiles[2]
    );

    expect(portraitQuality.id).toBe("quality-custom");
    expect(matchesQualityPreset(portraitQuality, qualityProfiles[2])).toBe(true);
  });

  it("does not match an oriented preset when one applied setting differs", () => {
    const portraitQuality = selectQualityPresetPreservingOrientation(
      applyQualityOrientation(createDefaultStudioProfile(), "portrait").quality,
      qualityProfiles[2]
    );

    expect(
      matchesQualityPreset(
        { ...portraitQuality, audioBitrateKbps: portraitQuality.audioBitrateKbps + 1 },
        qualityProfiles[2]
      )
    ).toBe(false);
  });

  it("keeps landscape preset selection on the existing preset object and ID", () => {
    const preset = qualityProfiles[1];
    const selectedQuality = selectQualityPresetPreservingOrientation(
      createDefaultStudioProfile().quality,
      preset
    );

    expect(selectedQuality).toBe(preset);
    expect(selectedQuality.id).toBe("quality-sharp");
    expect(matchesQualityPreset(selectedQuality, preset)).toBe(true);
  });

  it.each([24, 25, 50] as const)(
    "normalizes a persisted %i fps custom profile and includes its frame rate in the name",
    (fps) => {
      const normalized = normalizeQualityProfile({
        id: `persisted-custom-${fps}`,
        name: "Persisted custom quality",
        width: 1280,
        height: 720,
        fps,
        videoBitrateKbps: 3500,
        audioBitrateKbps: 128
      });

      expect(normalized).toMatchObject({
        id: "quality-custom",
        name: `Custom 720p${fps}`,
        fps
      });
    }
  );

  it("clamps custom quality settings and retains the current fps for unsupported updates", () => {
    const updated = applyCustomQualitySettings(createDefaultStudioProfile(), {
      width: 99999,
      height: -20,
      fps: 29 as never,
      videoBitrateKbps: 50000.9,
      audioBitrateKbps: -10.5
    });

    expect(updated.quality).toMatchObject({
      width: 3840,
      height: 360,
      fps: 30,
      videoBitrateKbps: 12000,
      audioBitrateKbps: 64
    });
  });

  it("canonicalizes known quality presets and uses Balanced when quality is missing", () => {
    const persistedPreset = {
      ...qualityProfiles[1],
      name: "Persisted override",
      width: 640,
      videoBitrateKbps: 900
    };

    expect(normalizeQualityProfile(persistedPreset)).toBe(qualityProfiles[1]);
    expect(normalizeQualityProfile(undefined)).toBe(qualityProfiles[0]);
    expect(normalizeQualityProfile(null)).toBe(qualityProfiles[0]);
    expect(normalizeQualityProfile({})).toBe(qualityProfiles[0]);
  });

  it("safely normalizes invalid persisted custom quality values", () => {
    const persistedQuality = {
      id: "legacy-custom",
      name: "Unsafe custom quality",
      width: Number.NaN,
      height: 721,
      fps: 48 as never,
      videoBitrateKbps: Number.POSITIVE_INFINITY,
      audioBitrateKbps: -1.2
    };

    const normalized = normalizeQualityProfile(persistedQuality);
    const studioProfile = normalizeStudioProfile({ quality: persistedQuality });

    expect(normalized).toEqual({
      id: "quality-custom",
      name: "Custom 722p30",
      width: 1280,
      height: 722,
      fps: 30,
      videoBitrateKbps: 3500,
      audioBitrateKbps: 64
    });
    expect(studioProfile.quality).toEqual(normalized);
    expect(studioProfile.quality).not.toBe(persistedQuality);
    expect(persistedQuality).toEqual({
      id: "legacy-custom",
      name: "Unsafe custom quality",
      width: Number.NaN,
      height: 721,
      fps: 48,
      videoBitrateKbps: Number.POSITIVE_INFINITY,
      audioBitrateKbps: -1.2
    });
  });

  it("normalizes platform publishing settings for API limits", () => {
    const profile = normalizeStudioProfile({
      platformPublishing: {
        title: "  ".padEnd(160, "A"),
        description: "Line 1\r\nLine 2",
        privacyStatus: "public",
        scheduledStartMinutesFromNow: 0,
        madeForKids: true,
        enableAutoStart: false,
        enableAutoStop: false,
        youtubeStreamId: " stream-id ",
        youtubeBroadcastId: " broadcast-id ",
        youtubeBroadcastBoundStreamId: " bound-stream-id ",
        youtubeLiveChatId: " chat-id ",
        youtubeBroadcastStatus: " live ",
        youtubeBroadcastPrivacyStatus: " unlisted " as unknown as "unlisted",
        youtubeStreamStatus: " active ",
        youtubeStreamHealthStatus: " good ",
        youtubeStreamHealthIssues: [" warning: bitrateLow ", "", " error: noAudioStream "],
        youtubeStatusCheckedAt: "2026-06-23 12:34:56Z",
        twitchCategory: " Just Chatting ",
        twitchCategoryId: " 509658 ",
        twitchLanguage: " JA ",
        twitchChannelTitle: " Dashboard title ",
        twitchChannelCategory: " Art ",
        twitchChannelCategoryId: " 509660 ",
        twitchChannelLanguage: " EN ",
        twitchLiveStatus: " live ",
        twitchViewerCount: 12.6,
        twitchStartedAt: " 2026-06-22T12:00:00Z ",
        twitchStatusCheckedAt: "not a date"
      }
    });

    expect(profile.platformPublishing.title).toHaveLength(100);
    expect(profile.platformPublishing.description).toBe("Line 1\nLine 2");
    expect(profile.platformPublishing.scheduledStartMinutesFromNow).toBe(1);
    expect(profile.platformPublishing.youtubeStreamId).toBe("stream-id");
    expect(profile.platformPublishing.youtubeBroadcastBoundStreamId).toBe("bound-stream-id");
    expect(profile.platformPublishing.youtubeBroadcastStatus).toBe("live");
    expect(profile.platformPublishing.youtubeBroadcastPrivacyStatus).toBe("unlisted");
    expect(profile.platformPublishing.youtubeStreamStatus).toBe("active");
    expect(profile.platformPublishing.youtubeStreamHealthStatus).toBe("good");
    expect(profile.platformPublishing.youtubeStreamHealthIssues).toEqual(["warning: bitrateLow", "error: noAudioStream"]);
    expect(profile.platformPublishing.youtubeStatusCheckedAt).toBe("2026-06-23T12:34:56.000Z");
    expect(profile.platformPublishing.twitchCategoryId).toBe("509658");
    expect(profile.platformPublishing.twitchLanguage).toBe("ja");
    expect(profile.platformPublishing.twitchChannelTitle).toBe("Dashboard title");
    expect(profile.platformPublishing.twitchChannelCategory).toBe("Art");
    expect(profile.platformPublishing.twitchChannelCategoryId).toBe("509660");
    expect(profile.platformPublishing.twitchChannelLanguage).toBe("en");
    expect(profile.platformPublishing.twitchLiveStatus).toBe("live");
    expect(profile.platformPublishing.twitchViewerCount).toBe(13);
    expect(profile.platformPublishing.twitchStartedAt).toBe("2026-06-22T12:00:00Z");
    expect(profile.platformPublishing.twitchStatusCheckedAt).toBe("");
  });

  it("removes stream keys before persistence", () => {
    const webhookUrl =
      "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz.ABCDEFGHIJKLMNOPQRSTUVWXYZ_1234567890";
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: "secret-stream-key"
      },
      streamAnnouncement: {
        ...createDefaultStudioProfile().streamAnnouncement,
        autoPostEnabled: true,
        discordWebhookUrl: webhookUrl
      }
    };

    expect(stripSensitiveProfileData(profile).destination.streamKey).toBe("");
    expect(stripSensitiveProfileData(profile).streamAnnouncement.discordWebhookUrl).toBe("");
  });

  it("applies destination presets without dropping the stream key", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: "live_user_123456"
      }
    };

    const updated = applyDestinationPreset(profile, "twitch-tokyo");

    expect(updated.destination.name).toBe("Twitch Tokyo");
    expect(updated.destination.protocol).toBe("rtmps");
    expect(updated.destination.serverUrl).toBe("rtmps://apn10.contribute.live-video.net/app");
    expect(updated.destination.streamKey).toBe("live_user_123456");
  });

  it.each([
    {
      presetId: "twitch-auto" as const,
      secureServerUrl: "rtmps://ingest.global-contribute.live-video.net/app"
    },
    {
      presetId: "twitch-tokyo" as const,
      secureServerUrl: "rtmps://apn10.contribute.live-video.net/app"
    }
  ])("builds a secure publish URL for $presetId", ({ presetId, secureServerUrl }) => {
    const profile = applyDestinationPreset(createDefaultStudioProfile(), presetId);
    const destination = {
      ...profile.destination,
      streamKey: "live_user_123456"
    };

    expect(destination.protocol).toBe("rtmps");
    expect(destination.serverUrl).toBe(secureServerUrl);
    expect(buildPublishUrl(destination)).toBe(`${secureServerUrl}/live_user_123456`);
  });

  it.each([
    {
      presetId: "twitch-auto" as const,
      legacyServerUrl: "rtmp://ingest.global-contribute.live-video.net/app",
      secureServerUrl: "rtmps://ingest.global-contribute.live-video.net/app"
    },
    {
      presetId: "twitch-tokyo" as const,
      legacyServerUrl: "rtmp://apn10.contribute.live-video.net/app",
      secureServerUrl: "rtmps://apn10.contribute.live-video.net/app"
    }
  ])(
    "migrates the exact legacy $presetId route without dropping its stream key",
    ({ presetId, legacyServerUrl, secureServerUrl }) => {
      const presetProfile = applyDestinationPreset(createDefaultStudioProfile(), presetId);
      const normalized = normalizeStudioProfile({
        destination: {
          ...presetProfile.destination,
          protocol: "rtmp",
          serverUrl: legacyServerUrl,
          streamKey: "live_user_123456"
        }
      });

      expect(normalized.destination.presetId).toBe(presetId);
      expect(normalized.destination.protocol).toBe("rtmps");
      expect(normalized.destination.serverUrl).toBe(secureServerUrl);
      expect(normalized.destination.streamKey).toBe("live_user_123456");
    }
  );

  it("preserves a custom plaintext RTMP destination even when it uses a legacy Twitch host", () => {
    const customProfile = applyDestinationPreset(createDefaultStudioProfile(), "custom-rtmp");
    const normalized = normalizeStudioProfile({
      destination: {
        ...customProfile.destination,
        serverUrl: "rtmp://ingest.global-contribute.live-video.net/app",
        streamKey: "custom_stream_value"
      }
    });

    expect(normalized.destination.presetId).toBe("custom-rtmp");
    expect(normalized.destination.platform).toBe("custom");
    expect(normalized.destination.protocol).toBe("rtmp");
    expect(normalized.destination.serverUrl).toBe("rtmp://ingest.global-contribute.live-video.net/app");
    expect(normalized.destination.streamKey).toBe("custom_stream_value");
  });

  it("clears stream keys without changing destination routing", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        serverUrl: "rtmps://a.rtmps.youtube.com/live2/",
        streamKey: "secret-stream-key"
      }
    };

    const updated = clearStreamKey(profile);

    expect(updated.destination.streamKey).toBe("");
    expect(updated.destination.serverUrl).toBe("rtmps://a.rtmps.youtube.com/live2/");
    expect(updated.destination.presetId).toBe(profile.destination.presetId);
  });

  it("marks edited endpoints as custom destinations", () => {
    const destination = markDestinationCustom(createDefaultStudioProfile().destination, {
      serverUrl: "rtmp://custom.example-stream.test/app"
    });

    expect(destination.platform).toBe("custom");
    expect(destination.presetId).toBe("custom-rtmp");
    expect(destination.protocol).toBe("rtmp");
  });

  it("builds publish URLs from separate server and stream key values", () => {
    const destination = {
      ...createDefaultStudioProfile().destination,
      serverUrl: "rtmps://a.rtmps.youtube.com/live2/",
      streamKey: "/abcd-1234-efgh"
    };

    expect(buildPublishUrl(destination)).toBe("rtmps://a.rtmps.youtube.com/live2/abcd-1234-efgh");
  });

  it("does not duplicate the application path when a pasted key includes it", () => {
    const destination = {
      ...createDefaultStudioProfile().destination,
      serverUrl: "rtmp://ingest.global-contribute.live-video.net/app",
      streamKey: "app/live_user_123456"
    };

    expect(buildPublishUrl(destination)).toBe("rtmp://ingest.global-contribute.live-video.net/app/live_user_123456");
  });

  it("supports Twitch ingest URL templates when pasted manually", () => {
    const destination = {
      ...createDefaultStudioProfile().destination,
      serverUrl: "rtmp://ingest.global-contribute.live-video.net/app/{stream_key}",
      streamKey: "live_user_123456"
    };

    expect(buildPublishUrl(destination)).toBe("rtmp://ingest.global-contribute.live-video.net/app/live_user_123456");
  });

  it("normalizes full YouTube publish URLs pasted into the stream key field", () => {
    const destination = normalizeDestinationProfile({
      ...createDefaultStudioProfile().destination,
      streamKey: " rtmps://a.rtmps.youtube.com/live2/abcd-1234-efgh "
    });

    expect(destination.serverUrl).toBe("rtmps://a.rtmps.youtube.com/live2");
    expect(destination.streamKey).toBe("abcd-1234-efgh");
    expect(buildPublishUrl(destination)).toBe("rtmps://a.rtmps.youtube.com/live2/abcd-1234-efgh");
  });

  it("normalizes full Twitch publish URLs pasted into the stream key field", () => {
    const twitchProfile = applyDestinationPreset(createDefaultStudioProfile(), "twitch-auto");
    const destination = normalizeDestinationProfile({
      ...twitchProfile.destination,
      streamKey: "rtmp://ingest.global-contribute.live-video.net/app/live_user_123456"
    });

    expect(destination.protocol).toBe("rtmps");
    expect(destination.serverUrl).toBe("rtmps://ingest.global-contribute.live-video.net/app");
    expect(destination.streamKey).toBe("live_user_123456");
    expect(buildPublishUrl(destination)).toBe("rtmps://ingest.global-contribute.live-video.net/app/live_user_123456");
  });

  it("extracts a missing key from known platform server URLs", () => {
    const profile = normalizeStudioProfile({
      destination: {
        ...createDefaultStudioProfile().destination,
        serverUrl: "rtmps://a.rtmps.youtube.com/live2/abcd-1234-efgh",
        streamKey: ""
      }
    });

    expect(profile.destination.serverUrl).toBe("rtmps://a.rtmps.youtube.com/live2");
    expect(profile.destination.streamKey).toBe("abcd-1234-efgh");
  });

  it("preserves the current host when only the protocol is changed", () => {
    expect(serverUrlWithProtocol("rtmp://ingest.global-contribute.live-video.net/app", "rtmps")).toBe(
      "rtmps://ingest.global-contribute.live-video.net/app"
    );
  });

  it("applies mic effect presets while keeping monitor preferences", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      micEffects: {
        ...createDefaultStudioProfile().micEffects,
        compressorAdvancedEnabled: true,
        compressorThresholdDb: -24,
        compressorRatio: 10,
        compressorKneeDb: 2,
        compressorAttackMs: 24,
        compressorReleaseMs: 320,
        compressorMakeupGainDb: 5,
        monitorEnabled: true,
        monitorVolume: 0.4
      }
    };

    const updated = applyMicEffectPreset(profile, "broadcast");

    expect(updated.micEffects.presetId).toBe("broadcast");
    expect(updated.micEffects.inputGainDb).toBe(3);
    expect(updated.micEffects.compression).toBe(0.62);
    expect(updated.micEffects.compressorAdvancedEnabled).toBe(false);
    expect(updated.micEffects.compressorThresholdDb).toBe(-12);
    expect(updated.micEffects.compressorRatio).toBe(4);
    expect(updated.micEffects.compressorKneeDb).toBe(6);
    expect(updated.micEffects.compressorAttackMs).toBe(8);
    expect(updated.micEffects.compressorReleaseMs).toBe(120);
    expect(updated.micEffects.compressorMakeupGainDb).toBe(0);
    expect(updated.micEffects.eqLowDb).toBe(1.5);
    expect(updated.micEffects.eqMidDb).toBe(1);
    expect(updated.micEffects.eqHighDb).toBe(2);
    expect(updated.micEffects.voicePitchSemitones).toBe(0);
    expect(updated.micEffects.reverbMix).toBe(0.04);
    expect(updated.micEffects.monitorEnabled).toBe(true);
    expect(updated.micEffects.monitorVolume).toBe(0.4);
  });

  it("clamps persisted mic effect values into native-safe ranges", () => {
    const profile = normalizeStudioProfile({
      micEffects: {
        ...createDefaultStudioProfile().micEffects,
        inputGainDb: 80,
        noiseGateDb: -100,
        compression: 2,
        compressorAdvancedEnabled: true,
        compressorThresholdDb: -100,
        compressorRatio: 100,
        compressorKneeDb: 20,
        compressorAttackMs: 0,
        compressorReleaseMs: 5_000,
        compressorMakeupGainDb: 20,
        eqLowDb: 40,
        eqMidDb: -40,
        eqHighDb: Number.POSITIVE_INFINITY,
        voicePitchSemitones: -30,
        reverbMix: 3,
        monitorVolume: 5
      }
    });

    expect(profile.micEffects.inputGainDb).toBe(12);
    expect(profile.micEffects.noiseGateDb).toBe(-70);
    expect(profile.micEffects.compression).toBe(1);
    expect(profile.micEffects.compressorAdvancedEnabled).toBe(true);
    expect(profile.micEffects.compressorThresholdDb).toBe(-40);
    expect(profile.micEffects.compressorRatio).toBe(20);
    expect(profile.micEffects.compressorKneeDb).toBe(12);
    expect(profile.micEffects.compressorAttackMs).toBe(1);
    expect(profile.micEffects.compressorReleaseMs).toBe(1_000);
    expect(profile.micEffects.compressorMakeupGainDb).toBe(12);
    expect(profile.micEffects.eqLowDb).toBe(12);
    expect(profile.micEffects.eqMidDb).toBe(-12);
    expect(profile.micEffects.eqHighDb).toBe(0);
    expect(profile.micEffects.voicePitchSemitones).toBe(-12);
    expect(profile.micEffects.reverbMix).toBe(0.5);
    expect(profile.micEffects.monitorVolume).toBe(1);
  });

  it("keeps newly introduced DSP controls neutral for legacy non-clean profiles", () => {
    const legacyBrightMicEffects = {
      enabled: true,
      presetId: "bright",
      inputGainDb: 1,
      noiseGateDb: -48,
      compression: 0.3,
      monitorEnabled: true,
      monitorVolume: 0.4,
      monitorHeadphonesOnly: true
    } as unknown as ReturnType<typeof createDefaultStudioProfile>["micEffects"];

    const profile = normalizeStudioProfile({ micEffects: legacyBrightMicEffects });

    expect(profile.micEffects.presetId).toBe("bright");
    expect(profile.micEffects.inputGainDb).toBe(1);
    expect(profile.micEffects.compressorAdvancedEnabled).toBe(false);
    expect(profile.micEffects.compressorThresholdDb).toBe(-12);
    expect(profile.micEffects.compressorRatio).toBe(4);
    expect(profile.micEffects.compressorKneeDb).toBe(6);
    expect(profile.micEffects.compressorAttackMs).toBe(8);
    expect(profile.micEffects.compressorReleaseMs).toBe(120);
    expect(profile.micEffects.compressorMakeupGainDb).toBe(0);
    expect(profile.micEffects.eqLowDb).toBe(0);
    expect(profile.micEffects.eqMidDb).toBe(0);
    expect(profile.micEffects.eqHighDb).toBe(0);
    expect(profile.micEffects.voicePitchSemitones).toBe(0);
    expect(profile.micEffects.reverbMix).toBe(0);
  });

  it("exposes voice-change and room presets with bounded DSP settings", () => {
    const deep = applyMicEffectPreset(createDefaultStudioProfile(), "deep").micEffects;
    const cute = applyMicEffectPreset(createDefaultStudioProfile(), "cute").micEffects;
    const room = applyMicEffectPreset(createDefaultStudioProfile(), "room").micEffects;

    expect(deep.voicePitchSemitones).toBeLessThan(0);
    expect(deep.eqLowDb).toBeGreaterThan(0);
    expect(cute.voicePitchSemitones).toBeGreaterThan(0);
    expect(cute.eqHighDb).toBeGreaterThan(0);
    expect(room.voicePitchSemitones).toBe(0);
    expect(room.reverbMix).toBeGreaterThan(0.2);
  });

  it("normalizes sidechain ducking controls into safe DSP ranges", () => {
    const profile = normalizeStudioProfile({
      micEffects: {
        ...createDefaultStudioProfile().micEffects,
        duckingEnabled: true,
        duckingThresholdDb: -90,
        duckingAttenuationDb: 50,
        duckingAttackMs: 0,
        duckingHoldMs: 5_000,
        duckingReleaseMs: Number.NaN
      }
    });

    expect(profile.micEffects).toMatchObject({
      duckingEnabled: true,
      duckingThresholdDb: -60,
      duckingAttenuationDb: 24,
      duckingAttackMs: 5,
      duckingHoldMs: 1_000,
      duckingReleaseMs: 350
    });
  });

  it("normalizes broadcast mixer channels into safe ranges", () => {
    const profile = normalizeStudioProfile({
      broadcastMixer: {
        mic: {
          volume: 5,
          muted: true
        },
        appAudio: {
          volume: -2,
          muted: false
        },
        chatReadout: {
          volume: 0.4,
          muted: true
        }
      }
    });

    expect(profile.broadcastMixer.mic).toEqual({ volume: 1, muted: true });
    expect(profile.broadcastMixer.appAudio).toEqual({ volume: 0, muted: false });
    expect(profile.broadcastMixer.chatReadout).toEqual({ volume: 0.4, muted: true });
  });

  it("applies emergency broadcast mute without changing destination settings", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      destination: {
        ...createDefaultStudioProfile().destination,
        streamKey: "secret-key"
      },
      micEffects: {
        ...createDefaultStudioProfile().micEffects,
        monitorEnabled: true,
        monitorVolume: 0.45
      }
    };

    const muted = applyEmergencyBroadcastMute(profile);

    expect(muted.destination.streamKey).toBe("secret-key");
    expect(muted.broadcastMixer).toEqual({
      mic: { volume: 0, muted: true },
      appAudio: { volume: 0, muted: true },
      chatReadout: { volume: 0, muted: true }
    });
    expect(muted.micEffects.monitorEnabled).toBe(false);
    expect(muted.micEffects.monitorVolume).toBe(0);
  });

  it("normalizes face tracking values for persisted profiles", () => {
    const profile = normalizeStudioProfile({
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        trackingStrength: 9,
        deadZone: -2,
        maxMotionStep: 3,
        lostReturnSpeed: -1,
        illustrationDeform: 2,
        hairSway: -2,
        eyeDeform: 2,
        mouthDeform: -2,
        mouthSensitivity: 0,
        neutralRoll: -8
      }
    });

    expect(profile.faceTracking.enabled).toBe(true);
    expect(profile.faceTracking.trackingStrength).toBe(1);
    expect(profile.faceTracking.deadZone).toBe(0);
    expect(profile.faceTracking.maxMotionStep).toBe(1);
    expect(profile.faceTracking.lostReturnSpeed).toBe(0);
    expect(profile.faceTracking.illustrationDeform).toBe(1);
    expect(profile.faceTracking.hairSway).toBe(0);
    expect(profile.faceTracking.eyeDeform).toBe(1);
    expect(profile.faceTracking.mouthDeform).toBe(0);
    expect(profile.faceTracking.mouthSensitivity).toBe(0.2);
    expect(profile.faceTracking.neutralRoll).toBe(-1);
  });

  it("normalizes persisted platform chat settings", () => {
    const profile = normalizeStudioProfile({
      platformChat: {
        enabled: true,
        platform: "twitch",
        youtubeLiveChatId: "",
        twitchChannel: "  @MachaChannel  "
      }
    });

    expect(profile.platformChat).toEqual({
      enabled: true,
      platform: "twitch",
      youtubeLiveChatId: "",
      twitchChannel: "machachannel"
    });
  });

  it("tolerates partial persisted platform chat settings", () => {
    const profile = normalizeStudioProfile({
      platformChat: {
        enabled: true,
        platform: "twitch"
      } as any
    });

    expect(profile.platformChat).toEqual({
      enabled: true,
      platform: "twitch",
      youtubeLiveChatId: "",
      twitchChannel: ""
    });
  });
});
