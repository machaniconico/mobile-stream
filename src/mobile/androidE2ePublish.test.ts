import { describe, expect, it, vi } from "vitest";
import { createPublicLaunchConfirmation } from "../domain/publicLaunchConfirmation";
import { buildPublishUrl, createDefaultStudioProfile } from "../domain/profiles";
import { createAndroidE2ePublishProfile, persistProfileUnlessAndroidE2e } from "./androidE2ePublish";

const url = "rtmp://10.0.2.2:1935/live/test";

describe("Android emulator publish profile", () => {
  it("splits the host URL and selects MediaCodec with a custom RTMP destination", () => {
    const profile = createDefaultStudioProfile();
    const next = createAndroidE2ePublishProfile(profile, { url, publisherMode: null });
    expect(next?.destination).toMatchObject({
      platform: "custom", protocol: "rtmp", serverUrl: "rtmp://10.0.2.2:1935/live", streamKey: "test"
    });
    expect(next?.androidPublisherMode).toBe("mediacodec");
    expect(next?.quality).toBe(profile.quality);
    expect(buildPublishUrl(next!.destination)).toBe(url);
    expect(createPublicLaunchConfirmation(next!, { canStart: true, status: "ready" })).toBeNull();
  });

  it("accepts an explicit RootEncoder mode", () => {
    expect(createAndroidE2ePublishProfile(createDefaultStudioProfile(), { url, publisherMode: "rootencoder" })
      ?.androidPublisherMode).toBe("rootencoder");
  });

  it("saves the normal profile and skips the E2E profile and subsequent edits", async () => {
    const profile = createDefaultStudioProfile();
    const e2eProfile = createAndroidE2ePublishProfile(profile, { url })!;
    const saveProfile = vi.fn(async () => {});

    await persistProfileUnlessAndroidE2e(profile, false, saveProfile);
    await persistProfileUnlessAndroidE2e(e2eProfile, true, saveProfile);
    await persistProfileUnlessAndroidE2e({ ...e2eProfile, androidPublisherMode: "rootencoder" }, true, saveProfile);

    expect(saveProfile).toHaveBeenCalledExactlyOnceWith(profile);
  });

  it.each([
    null, { url: 42 }, { url, publisherMode: "unknown" },
    { url: "rtmp://example.com/live/test" }, { url: "rtmp://10.0.2.2/live" },
    { url: "rtmp://10.0.2.2:65536/live/test" }, { url: url + "\n" }, { url: url + "?key=unknown" }
  ])("rejects unsupported requests (%j)", (request) => {
    expect(createAndroidE2ePublishProfile(createDefaultStudioProfile(), request)).toBeNull();
  });
});
