import { describe, expect, it, vi } from "vitest";
import { createDefaultStudioProfile } from "./profiles";
import {
  createCompletedEncoderCompatibility,
  EncoderPreparationCancellationError,
  createEncoderCompatibilityProfileKey,
  createFailedEncoderCompatibility,
  createUncheckedEncoderCompatibility,
  formatEncoderCompatibilityBlockMessage,
  maxEncoderCompatibilityAgeMs,
  maxEncoderCompatibilityFutureSkewMs,
  normalizeNativeEncoderCompatibilityReport,
  selectCurrentEncoderCompatibility,
  withEncoderCompatibilityTimeout,
  withEncoderPreparationCancellation,
  withEncoderPreparationTimeout,
  type NativeEncoderCompatibilityPayload
} from "./encoderCompatibility";

const passingProbe = (): NativeEncoderCompatibilityPayload => ({
  schemaVersion: 1,
  evidenceKind: "compatibility-preflight",
  status: "pass",
  failureKind: "none",
  checkedAt: 1_720_000_000_000,
  activeEncoderInstancesVerified: true,
  videoEncodedOutputCount: 1,
  audioEncodedOutputCount: 1,
  videoBackend: "mediacodec-h264",
  audioBackend: "mediacodec-aac",
  videoCodecName: "hardware-avc",
  audioCodecName: "hardware-aac",
  videoMime: "video/avc",
  audioMime: "audio/mp4a-latm",
  videoConfigured: true,
  audioConfigured: true,
  videoColorFormat: "surface",
  videoBitrateMode: "cbr",
  videoWidth: 1280,
  videoHeight: 720,
  videoFps: 30,
  videoBitrateKbps: 3_500,
  audioBitrateKbps: 128,
  audioSampleRate: 44_100,
  audioChannelCount: 2,
  hardwareVideoEncoderRequired: false,
  hardwareVideoEncoderVerified: false,
  videoHardwareAccelerated: null,
  videoSoftwareOnly: null,
  videoProfileLevels: [],
  failedStage: "",
  nativeStatusCode: 0,
  message: "Encoder preflight passed."
});

describe("encoder compatibility", () => {
  it("keys checks by every encoder-relevant quality field", () => {
    const profile = createDefaultStudioProfile();
    expect(createEncoderCompatibilityProfileKey(profile)).toBe("1280:720:30:3500:128");
  });

  it("accepts a passing probe only when its output matches the selected profile", () => {
    const profile = createDefaultStudioProfile();
    const report = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      videoHardwareAccelerated: true,
      videoSoftwareOnly: false,
      videoProfileLevels: ["profile=8,level=512", "\u0000profile=1,level=256"]
    });
    const result = createCompletedEncoderCompatibility(profile, report);

    expect(result.status).toBe("supported");
    expect(result.checkedAt).toBe(1_720_000_000_000);
    expect(result.report).toMatchObject({
      status: "supported",
      requested: { width: 1280, height: 720, fps: 30 },
      video: {
        backend: "mediacodec-h264",
        hardwareAccelerated: true,
        softwareOnly: false,
        profileLevels: ["profile=8,level=512", "profile=1,level=256"]
      },
      audio: { backend: "mediacodec-aac" }
    });
  });

  it("fails closed when a passing probe describes a different output", () => {
    const profile = createDefaultStudioProfile();
    const report = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      videoWidth: 1920,
      videoHeight: 1080,
      videoFps: 60
    });
    const result = createCompletedEncoderCompatibility(profile, report);

    expect(result.status).toBe("error");
    expect(result.message).toContain("instead of 1280x720@30fps");
  });

  it("fails closed when native evidence was generated for different bitrates", () => {
    const profile = createDefaultStudioProfile();
    const report = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      videoBitrateKbps: 6_000,
      audioBitrateKbps: 160
    });
    const result = createCompletedEncoderCompatibility(profile, report);

    expect(report.status).toBe("unknown");
    expect(result.status).toBe("error");
    expect(result.message).toContain("video 6000 kbps, audio 160 kbps");
  });

  it("preserves a configured software encoder as a warning instead of an unsupported failure", () => {
    const profile = createDefaultStudioProfile();
    const report = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      videoHardwareAccelerated: false,
      videoSoftwareOnly: true
    });
    const result = createCompletedEncoderCompatibility(profile, report);

    expect(report.status).toBe("warning");
    expect(result.status).toBe("warning");
    expect(result.message).toContain("encoder warning");
  });

  it("fails closed when required hardware was not verified", () => {
    const profile = createDefaultStudioProfile();
    const report = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      hardwareVideoEncoderRequired: true,
      hardwareVideoEncoderVerified: false
    });

    expect(report.status).toBe("unknown");
  });

  it("keeps configuration-only evidence at warning instead of claiming output support", () => {
    const profile = createDefaultStudioProfile();
    const report = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      activeEncoderInstancesVerified: false,
      videoEncodedOutputCount: 0,
      audioEncodedOutputCount: 0
    });

    expect(report.status).toBe("warning");
    expect(createCompletedEncoderCompatibility(profile, report).status).toBe("warning");
  });

  it("rejects forged or legacy payloads without the dedicated evidence schema", () => {
    const profile = createDefaultStudioProfile();
    const minimal = normalizeNativeEncoderCompatibilityReport(profile, {
      status: "pass",
      videoConfigured: true,
      audioConfigured: true,
      videoWidth: 1280,
      videoHeight: 720,
      videoFps: 30
    });
    const wrongKind = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      evidenceKind: "active-runtime"
    });

    expect(minimal.status).toBe("unknown");
    expect(minimal.checkedAt).toBe(0);
    expect(wrongKind.status).toBe("unknown");
  });

  it("does not treat temporary native resource pressure as permanent incompatibility", () => {
    const profile = createDefaultStudioProfile();
    const report = normalizeNativeEncoderCompatibilityReport(profile, {
      ...passingProbe(),
      status: "fail",
      failureKind: "temporarily-unavailable",
      videoConfigured: false,
      audioConfigured: false,
      activeEncoderInstancesVerified: false,
      videoEncodedOutputCount: 0,
      audioEncodedOutputCount: 0,
      nativeStatusCode: -12915,
      message: "Encoder is temporarily busy."
    });

    expect(report.status).toBe("unknown");
    expect(createCompletedEncoderCompatibility(profile, report).status).toBe("error");
  });

  it("marks a previous result stale after bitrate or output changes", () => {
    const profile = createDefaultStudioProfile();
    const checked = createCompletedEncoderCompatibility(
      profile,
      normalizeNativeEncoderCompatibilityReport(profile, passingProbe())
    );
    const nextProfile = {
      ...profile,
      quality: { ...profile.quality, videoBitrateKbps: 4_000 }
    };

    expect(selectCurrentEncoderCompatibility(checked, nextProfile)).toMatchObject({
      status: "unchecked",
      profileKey: "1280:720:30:4000:128"
    });
  });

  it("expires retained compatibility evidence before it can become a stale launch signal", () => {
    const profile = createDefaultStudioProfile();
    const checked = createCompletedEncoderCompatibility(
      profile,
      normalizeNativeEncoderCompatibilityReport(profile, passingProbe())
    );

    expect(
      selectCurrentEncoderCompatibility(
        checked,
        profile,
        checked.checkedAt + maxEncoderCompatibilityAgeMs + 1
      )
    ).toMatchObject({ status: "unchecked", message: expect.stringContaining("expired") });
    expect(
      selectCurrentEncoderCompatibility(
        checked,
        profile,
        checked.checkedAt - maxEncoderCompatibilityFutureSkewMs - 1
      )
    ).toMatchObject({ status: "unchecked", message: expect.stringContaining("expired") });
  });

  it("formats unsupported and execution failures as start blockers", () => {
    const profile = createDefaultStudioProfile();
    const unsupported = createCompletedEncoderCompatibility(
      profile,
      normalizeNativeEncoderCompatibilityReport(profile, {
        ...passingProbe(),
        status: "fail",
        failureKind: "unsupported",
        videoConfigured: false,
        activeEncoderInstancesVerified: false,
        videoEncodedOutputCount: 0,
        audioEncodedOutputCount: 0,
        nativeStatusCode: -1,
        message: "1080p60 unavailable"
      })
    );
    const failed = createFailedEncoderCompatibility(profile, "Native module unavailable");

    expect(formatEncoderCompatibilityBlockMessage(unsupported)).toContain("not supported");
    expect(formatEncoderCompatibilityBlockMessage(failed)).toContain("check failed");
    expect(selectCurrentEncoderCompatibility(createUncheckedEncoderCompatibility(), profile).profileKey).toBe(
      "1280:720:30:3500:128"
    );
  });

  it("times out a native inspection that never settles and allows a later retry", async () => {
    vi.useFakeTimers();
    try {
      const stalled = withEncoderCompatibilityTimeout(new Promise<never>(() => undefined), 2_000);
      const rejection = expect(stalled).rejects.toThrow("timed out after 2 seconds");
      await vi.advanceTimersByTimeAsync(2_000);
      await rejection;

      await expect(withEncoderCompatibilityTimeout(Promise.resolve("retry-ok"), 2_000)).resolves.toBe("retry-ok");
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds native stream preparation", async () => {
    vi.useFakeTimers();
    try {
      const stalled = withEncoderPreparationTimeout(new Promise<never>(() => undefined), 3_000);
      const rejection = expect(stalled).rejects.toThrow("preparation timed out after 3 seconds");
      await vi.advanceTimersByTimeAsync(3_000);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it("requests targeted cleanup exactly once when native preparation times out", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(async () => undefined);
      const stalled = withEncoderPreparationCancellation(new Promise<never>(() => undefined), cancel, 3_000);
      const rejection = expect(stalled).rejects.toThrow("preparation timed out after 3 seconds");

      await vi.advanceTimersByTimeAsync(3_000);
      await rejection;
      await Promise.resolve();

      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not cancel a preparation that fails before the timeout", async () => {
    const cancel = vi.fn(async () => undefined);

    await expect(
      withEncoderPreparationCancellation(Promise.reject(new Error("invalid profile")), cancel, 3_000)
    ).rejects.toThrow("invalid profile");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("cancels a pending native preparation when the operator stops start", async () => {
    const controller = new AbortController();
    const cancel = vi.fn(async () => undefined);
    const pending = withEncoderPreparationCancellation(
      new Promise<never>(() => undefined),
      cancel,
      20_000,
      controller.signal
    );
    const rejection = expect(pending).rejects.toThrow("Stream start cancelled by the operator");

    controller.abort();

    await rejection;
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("keeps the start operation locked until targeted cancellation is confirmed", async () => {
    const controller = new AbortController();
    let resolveCancel!: () => void;
    const cancel = vi.fn(
      () => new Promise<void>((resolve) => {
        resolveCancel = resolve;
      })
    );
    const pending = withEncoderPreparationCancellation(
      new Promise<never>(() => undefined),
      cancel,
      20_000,
      controller.signal,
      5_000
    );
    let rejected = false;
    void pending.catch(() => {
      rejected = true;
    });

    controller.abort();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(rejected).toBe(false);

    resolveCancel();
    await expect(pending).rejects.toThrow("Stream start cancelled by the operator");
  });

  it("fails closed when targeted cancellation stalls and no recovery is available", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const cancel = vi.fn(() => new Promise<void>(() => undefined));
      const pending = withEncoderPreparationCancellation(
        new Promise<never>(() => undefined),
        cancel,
        20_000,
        controller.signal,
        1_000
      );
      const rejection = expect(pending).rejects.toThrow(EncoderPreparationCancellationError);

      controller.abort();
      await vi.advanceTimersByTimeAsync(999);
      expect(cancel).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it("requires confirmed fallback recovery after targeted cancellation stalls", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const cancel = vi.fn(() => new Promise<void>(() => undefined));
      const recover = vi.fn(async () => undefined);
      const pending = withEncoderPreparationCancellation(
        new Promise<never>(() => undefined),
        cancel,
        20_000,
        controller.signal,
        1_000,
        recover
      );
      const rejection = expect(pending).rejects.toThrow("Stream start cancelled by the operator");

      controller.abort();
      await vi.advanceTimersByTimeAsync(1_000);

      await rejection;
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(recover).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("propagates failed fallback recovery instead of unlocking as a clean cancellation", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const recover = vi.fn(async () => {
        throw new Error("confirmed stop failed");
      });
      const pending = withEncoderPreparationCancellation(
        new Promise<never>(() => undefined),
        () => new Promise<void>(() => undefined),
        20_000,
        controller.signal,
        1_000,
        recover
      );
      const rejection = expect(pending).rejects.toThrow("confirmed stop failed");

      controller.abort();
      await vi.advanceTimersByTimeAsync(1_000);

      await rejection;
      expect(recover).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
