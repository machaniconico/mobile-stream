import { describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "./profiles";
import {
  createPlatformStreamKeyIdleStatus,
  createTwitchDestination,
  createYouTubeDestinationFromStream,
  getPlatformStreamKeyOperationInfo,
  PlatformStreamKeyError,
  resolvePlatformStreamKeyOperationPlatform,
  resolvePlatformStreamKeyStatusMessage,
  rotateYouTubeStreamKey,
  syncTwitchStreamKey
} from "./platformStreamKeys";
import type { PlatformChatOAuthCredential } from "./platformChatOAuth";

const youtubeCredential = (): PlatformChatOAuthCredential => ({
  platform: "youtube",
  accessToken: "yt-access",
  refreshToken: "yt-refresh",
  expiresAt: 999999,
  scopes: ["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/youtube.force-ssl"],
  twitchLogin: null,
  twitchUserId: null,
  validatedAt: 1,
  clientId: "youtube-client",
  redirectUri: "com.mobilelivecaster.app:/oauth/youtube"
});

const twitchCredential = (): PlatformChatOAuthCredential => ({
  platform: "twitch",
  accessToken: "tw-access",
  refreshToken: null,
  expiresAt: 999999,
  scopes: ["chat:read", "channel:read:stream_key"],
  twitchLogin: "macha",
  twitchUserId: "12345",
  validatedAt: 1,
  clientId: "twitch-client",
  redirectUri: "mobilelivecaster://oauth/twitch"
});

describe("platformStreamKeys", () => {
  it("creates a reusable YouTube stream and applies RTMPS ingestion details", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: "stream-1",
        snippet: {
          title: "MobileLiveCaster stream"
        },
        cdn: {
          ingestionInfo: {
            streamName: "yt-stream-key",
            rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2"
          }
        }
      })
    });

    const profile = {
      ...createDefaultStudioProfile(),
      platformPublishing: {
        ...createDefaultStudioProfile().platformPublishing,
        youtubeBroadcastId: "old-broadcast",
        youtubeBroadcastBoundStreamId: "old-stream",
        youtubeLiveChatId: "old-chat",
        youtubeBroadcastStatus: "testing",
        youtubeBroadcastPrivacyStatus: "private" as const,
        youtubeStreamStatus: "active",
        youtubeStreamHealthStatus: "ok",
        youtubeStreamHealthIssues: ["warning: old"],
        youtubeStatusCheckedAt: "2026-06-23T00:00:00.000Z"
      }
    };

    const result = await rotateYouTubeStreamKey(profile, youtubeCredential(), fetcher, 1000);

    expect(fetcher).toHaveBeenCalledWith("https://www.googleapis.com/youtube/v3/liveStreams?part=snippet%2Ccdn%2CcontentDetails", {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer yt-access",
        "Content-Type": "application/json"
      },
      body: expect.stringContaining("\"isReusable\":true")
    });
    expect(JSON.parse(fetcher.mock.calls[0][1].body ?? "{}").cdn).toEqual({
      ingestionType: "rtmp",
      frameRate: "variable",
      resolution: "variable"
    });
    expect(fetcher.mock.calls[0][0]).not.toContain("yt-access");
    expect(result.profile.destination).toMatchObject({
      platform: "youtube-live",
      protocol: "rtmps",
      serverUrl: "rtmps://a.rtmps.youtube.com/live2",
      streamKey: "yt-stream-key"
    });
    expect(result.profile.platformPublishing.youtubeStreamId).toBe("stream-1");
    expect(result.profile.platformPublishing.youtubeBroadcastId).toBe("");
    expect(result.profile.platformPublishing.youtubeBroadcastBoundStreamId).toBe("");
    expect(result.profile.platformPublishing.youtubeLiveChatId).toBe("");
    expect(result.profile.platformPublishing.youtubeBroadcastStatus).toBe("");
    expect(result.profile.platformPublishing.youtubeStreamStatus).toBe("");
    expect(result.profile.platformPublishing.youtubeStatusCheckedAt).toBe("");
  });

  it.each([
    ["720p landscape", 1280, 720, 30],
    ["1080p landscape", 1920, 1080, 60],
    ["540p landscape", 960, 540, 30],
    ["720p portrait", 720, 1280, 30],
    ["1080p portrait", 1080, 1920, 60],
    ["custom landscape", 1600, 900, 60]
  ] as const)("uses paired YouTube auto-detection for %s output", async (_label, width, height, fps) => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: "stream-variable",
        cdn: {
          ingestionInfo: {
            streamName: "yt-variable-key",
            rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2"
          }
        }
      })
    });
    const baseProfile = createDefaultStudioProfile();

    await rotateYouTubeStreamKey(
      {
        ...baseProfile,
        quality: {
          ...baseProfile.quality,
          id: "quality-custom",
          name: "Custom output",
          width,
          height,
          fps
        }
      },
      youtubeCredential(),
      fetcher
    );

    expect(JSON.parse(fetcher.mock.calls[0][1].body ?? "{}").cdn).toEqual({
      ingestionType: "rtmp",
      frameRate: "variable",
      resolution: "variable"
    });
  });

  it("syncs Twitch stream keys through Helix and keeps the current Twitch ingest preset", async () => {
    const profile = createDefaultStudioProfile();
    profile.destination = createTwitchDestination(profile.destination, "old-key");
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [{ stream_key: "live_123_new" }]
      })
    });

    const result = await syncTwitchStreamKey(profile, twitchCredential(), fetcher);

    expect(fetcher).toHaveBeenCalledWith("https://api.twitch.tv/helix/streams/key?broadcaster_id=12345", {
      headers: {
        Accept: "application/json",
        Authorization: "Bearer tw-access",
        "Client-Id": "twitch-client"
      }
    });
    expect(fetcher.mock.calls[0][0]).not.toContain("tw-access");
    expect(result.profile.destination).toMatchObject({
      platform: "twitch",
      streamKey: "live_123_new"
    });
    expect(result.message).toContain("Twitch stream key synced from Helix.");
    expect(result.message).toContain("Twitch Creator Dashboard");
  });

  it("describes Twitch stream key sync as Helix-only and dashboard-rotated", () => {
    expect(getPlatformStreamKeyOperationInfo("youtube")).toMatchObject({
      actionLabel: "Rotate Stream Key",
      operationLabel: "YouTube stream key rotation"
    });
    expect(getPlatformStreamKeyOperationInfo("twitch")).toMatchObject({
      actionLabel: "Sync Stream Key",
      operationLabel: "Twitch stream key sync"
    });
    expect(getPlatformStreamKeyOperationInfo("twitch").description).toContain("Twitch Creator Dashboard");
    expect(getPlatformStreamKeyOperationInfo("twitch").idleStatus).toContain("does not expose public reset or rotation");
  });

  it("resolves stream-key operations from the destination before the chat platform fallback", () => {
    const profile = createDefaultStudioProfile();

    expect(
      resolvePlatformStreamKeyOperationPlatform({
        ...profile,
        destination: {
          ...profile.destination,
          platform: "youtube-live"
        },
        platformChat: {
          ...profile.platformChat,
          platform: "twitch"
        }
      })
    ).toBe("youtube");
    expect(
      resolvePlatformStreamKeyOperationPlatform({
        ...profile,
        destination: {
          ...profile.destination,
          platform: "twitch"
        },
        platformChat: {
          ...profile.platformChat,
          platform: "youtube"
        }
      })
    ).toBe("twitch");
    expect(
      resolvePlatformStreamKeyOperationPlatform({
        ...profile,
        destination: {
          ...profile.destination,
          platform: "custom"
        },
        platformChat: {
          ...profile.platformChat,
          platform: "twitch"
        }
      })
    ).toBe("twitch");
  });

  it("shows the current platform idle status instead of stale status from a previous platform", () => {
    const profile = createDefaultStudioProfile();
    const youtubeStatus = createPlatformStreamKeyIdleStatus({
      ...profile,
      destination: {
        ...profile.destination,
        platform: "youtube-live"
      }
    });

    expect(
      resolvePlatformStreamKeyStatusMessage(youtubeStatus, {
        ...profile,
        destination: {
          ...profile.destination,
          platform: "twitch"
        }
      })
    ).toBe(getPlatformStreamKeyOperationInfo("twitch").idleStatus);
  });

  it("rejects credentials missing platform stream key scopes", async () => {
    await expect(
      rotateYouTubeStreamKey(
        createDefaultStudioProfile(),
        {
          ...youtubeCredential(),
          scopes: ["https://www.googleapis.com/auth/youtube.readonly"]
        },
        vi.fn()
      )
    ).rejects.toThrow("youtube.force-ssl");

    await expect(
      syncTwitchStreamKey(
        createDefaultStudioProfile(),
        {
          ...twitchCredential(),
          scopes: ["chat:read"]
        },
        vi.fn()
      )
    ).rejects.toThrow("channel:read:stream_key");
  });

  it("fails safely when stream key HTTP errors have unreadable JSON bodies", async () => {
    const json = vi.fn(async () => {
      throw new Error("raw upstream body with tw-access token");
    });
    const fetcher = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: {
        get: (name: string) => (name.toLowerCase() === "retry-after" ? "3" : null)
      },
      json
    });

    await expect(syncTwitchStreamKey(createDefaultStudioProfile(), twitchCredential(), fetcher)).rejects.toThrow(
      "Twitch stream key request failed with HTTP 429."
    );
    await expect(syncTwitchStreamKey(createDefaultStudioProfile(), twitchCredential(), fetcher)).rejects.toMatchObject({
      name: "PlatformStreamKeyError",
      statusCode: 429,
      retryable: true,
      retryAfterMs: 3000
    } satisfies Partial<PlatformStreamKeyError>);
    expect(json).not.toHaveBeenCalled();
  });

  it("fails safely when a successful stream key response is not JSON", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("html outage page with yt-access token");
      }
    });

    await expect(rotateYouTubeStreamKey(createDefaultStudioProfile(), youtubeCredential(), fetcher)).rejects.toThrow(
      "YouTube live stream creation returned unreadable JSON with HTTP 200."
    );
    await expect(rotateYouTubeStreamKey(createDefaultStudioProfile(), youtubeCredential(), fetcher)).rejects.toMatchObject({
      statusCode: 200,
      retryable: false,
      retryAfterMs: null
    } satisfies Partial<PlatformStreamKeyError>);
  });

  it("normalizes YouTube and Twitch destinations from API stream keys", () => {
    expect(
      createYouTubeDestinationFromStream(createDefaultStudioProfile().destination, {
        cdn: {
          ingestionInfo: {
            streamName: "abc",
            ingestionAddress: "rtmp://a.rtmp.youtube.com/live2"
          }
        }
      })
    ).toMatchObject({
      protocol: "rtmp",
      streamKey: "abc"
    });
    expect(createTwitchDestination(createDefaultStudioProfile().destination, " live_new ")).toMatchObject({
      platform: "twitch",
      streamKey: "live_new"
    });
  });
});
