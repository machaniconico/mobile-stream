import { describe, expect, it } from "vitest";
import { createDefaultStudioProfile } from "./profiles";
import { hasSufficientEffectiveEncoderFpsEvidence } from "./effectiveEncoderOutput";
import {
  createStreamQualityIncidents,
  createStreamQualityIncidentThresholds,
  summarizeStreamQualityIncidents,
  type StreamQualityIncidentSnapshot
} from "./streamQualityIncidents";
import { initialStreamState, type StreamHealth } from "./streamState";
import { summarizeStreamHealthHistory } from "./streamHealthHistory";
import { createStreamQualityAdvisor } from "./streamQualityAdvisor";
import { createStreamRecoveryStatus } from "./streamRecovery";
import type { NativeRuntimeDevice, NativeRuntimeEncoderProbe } from "./nativeRuntime";

const quality = createDefaultStudioProfile().quality;

const health = (update: Partial<StreamHealth> = {}): StreamHealth => ({
  ...initialStreamState.health,
  ...update
});

const snapshot = (
  status: StreamQualityIncidentSnapshot["state"]["status"],
  update: Partial<StreamHealth> = {},
  device?: NativeRuntimeDevice,
  nativeRuntime?: StreamQualityIncidentSnapshot["nativeRuntime"],
  platform?: StreamQualityIncidentSnapshot["platform"]
): StreamQualityIncidentSnapshot => ({
  ...(platform ? { platform } : {}),
  state: { status },
  health: health(update),
  nativeRuntime: nativeRuntime
    ? { ...nativeRuntime, ...(device ? { device } : {}) }
    : device
      ? { device }
      : null
});

const device = (update: Partial<NativeRuntimeDevice> = {}): NativeRuntimeDevice => ({
  thermalState: "nominal",
  thermalStatusCode: 0,
  batteryLevelPercent: 80,
  charging: false,
  lowPowerMode: false,
  powerSource: "battery",
  memoryPressureState: "normal",
  availableMemoryBytes: 512 * 1024 * 1024,
  memoryThresholdBytes: 128 * 1024 * 1024,
  sampledAt: Date.parse("2026-07-13T00:00:00.000Z"),
  ...update
});

describe("stream quality incidents", () => {
  it("returns no incidents while the stream is not live", () => {
    const incidents = createStreamQualityIncidents(snapshot("idle", { bitrateKbps: 0, fps: 0, elapsedSeconds: 20 }), quality);

    expect(incidents).toEqual([]);
    expect(summarizeStreamQualityIncidents(incidents)).toBe("No active quality incidents.");
  });

  it("returns no incidents for healthy live telemetry", () => {
    const incidents = createStreamQualityIncidents(
      snapshot("live", {
        bitrateKbps: quality.videoBitrateKbps,
        fps: quality.fps,
        elapsedSeconds: 20
      }),
      quality
    );

    expect(incidents).toEqual([]);
  });

  it("calculates quality thresholds from the configured profile", () => {
    expect(createStreamQualityIncidentThresholds(quality)).toEqual({
      minimumHealthyBitrateKbps: 2625,
      minimumRecoverableBitrateKbps: 1225,
      minimumHealthyFps: 25,
      minimumRecoverableFps: 18
    });
  });

  it("reports critical missing telemetry after startup grace", () => {
    const incidents = createStreamQualityIncidents(
      snapshot("live", {
        bitrateKbps: 0,
        fps: 0,
        elapsedSeconds: 8
      }),
      quality
    );

    expect(incidents.map((incident) => incident.code)).toEqual(["bitrate-missing", "fps-missing"]);
    expect(incidents.every((incident) => incident.severity === "fail")).toBe(true);
  });

  it("reports exact active encoder resolution and measured FPS mismatches", () => {
    const incidents = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 20 },
        undefined,
        {
          stale: false,
          encoderProbe: encoderProbe({
            videoWidth: 1920,
            videoHeight: 1080,
            videoMeasuredFps: 24,
            videoMeasuredFrameIntervalSampleCount: 60
          })
        }
      ),
      quality
    );

    expect(incidents.map((incident) => incident.code)).toEqual([
      "encoder-resolution-mismatch",
      "encoder-fps-mismatch"
    ]);
    expect(incidents.every((incident) => incident.severity === "fail")).toBe(true);
    expect(incidents[0]?.message).toContain("1920x1080");
    expect(incidents[1]).toMatchObject({
      observedFps: 24,
      targetFps: quality.fps
    });
  });

  it("marks above-target measured FPS as an encoder configuration mismatch", () => {
    const incidents = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 20 },
        undefined,
        {
          stale: false,
          encoderProbe: encoderProbe({
            videoMeasuredFps: 60,
            videoMeasuredFrameIntervalSampleCount: 120
          })
        }
      ),
      quality
    );

    expect(incidents).toContainEqual(expect.objectContaining({
      code: "encoder-fps-mismatch",
      observedFps: 60,
      targetFps: 30,
      recommendation: expect.stringContaining("above the configured frame-rate target")
    }));
  });

  it("does not advise lowering FPS based on a contradictory encoder interval count", () => {
    const current = snapshot("live", { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 20 },
      undefined, {
        stale: false,
        encoderProbe: encoderProbe({ videoEncodedOutputCount: 60, videoMeasuredFps: 24, videoMeasuredFrameIntervalSampleCount: 60 })
      });
    const incidents = createStreamQualityIncidents(current, quality);
    expect(incidents.map(({ code }) => code)).toEqual(["encoder-output-unverified"]);
    expect(createStreamQualityAdvisor({
      quality,
      incidents,
      history: summarizeStreamHealthHistory([], { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps }),
      recovery: createStreamRecoveryStatus(current, quality)
    })).toMatchObject({ action: "reconnect", suggestedTarget: null });
  });

  it.each([[48.496, 30], [48.5, 50], [48.501, 50]])(
    "keeps %s fps unrounded when choosing a %s fps restart target",
    (measuredFps, expectedFps) => {
      const target = { ...quality, fps: 60 as const };
      const current = snapshot("live", { bitrateKbps: target.videoBitrateKbps, fps: target.fps, elapsedSeconds: 20 }, undefined, {
        stale: false,
        encoderProbe: encoderProbe({ videoMeasuredFps: measuredFps, videoMeasuredFrameIntervalSampleCount: 120 })
      });
      const incidents = createStreamQualityIncidents(current, target);
      expect(incidents).toContainEqual(expect.objectContaining({ code: "encoder-fps-mismatch", observedFps: measuredFps }));
      const recommendation = createStreamQualityAdvisor({
        quality: target,
        incidents,
        history: summarizeStreamHealthHistory([], { bitrateKbps: target.videoBitrateKbps, fps: target.fps }),
        recovery: createStreamRecoveryStatus(current, target)
      });
      expect(hasSufficientEffectiveEncoderFpsEvidence(50, measuredFps, 120)).toBe(expectedFps === 50);
      expect(recommendation.suggestedTarget?.fps).toBe(expectedFps);
    }
  );

  it("allows encoder proof startup grace then fails closed while live", () => {
    const runtime = {
      stale: false,
      encoderProbe: encoderProbe({
        status: "unknown",
        activeEncoderInstancesVerified: false,
        videoEncodedOutputCount: 0,
        audioEncodedOutputCount: 0
      })
    };

    expect(
      createStreamQualityIncidents(
        snapshot(
          "live",
          { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 9 },
          undefined,
          runtime
        ),
        quality
      )
    ).toEqual([]);

    const overdue = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 10 },
        undefined,
        runtime
      ),
      quality
    );
    expect(overdue).toContainEqual(
      expect.objectContaining({ code: "encoder-output-unverified", severity: "fail" })
    );

    const reconnecting = createStreamQualityIncidents(
      snapshot(
        "reconnecting",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 10 },
        undefined,
        runtime
      ),
      quality
    );
    expect(reconnecting).toContainEqual(
      expect.objectContaining({ code: "encoder-output-unverified", severity: "warn" })
    );
  });

  it("warns for a newly stale probe and fails only after stale proof remains missing", () => {
    const now = Date.parse("2026-07-15T00:00:30.000Z");
    const staleRuntime = (updatedAt: number) => ({
      updatedAt,
      stale: true,
      encoderProbe: encoderProbe()
    });
    const liveHealth = {
      bitrateKbps: quality.videoBitrateKbps,
      fps: quality.fps,
      elapsedSeconds: 600
    };

    const newlyStale = createStreamQualityIncidents(
      snapshot("live", liveHealth, undefined, staleRuntime(now - 10_500)),
      quality,
      { now }
    );
    const sustainedStale = createStreamQualityIncidents(
      snapshot("live", liveHealth, undefined, staleRuntime(now - 20_000)),
      quality,
      { now }
    );

    expect(newlyStale).toContainEqual(
      expect.objectContaining({ code: "encoder-output-unverified", severity: "warn" })
    );
    expect(sustainedStale).toContainEqual(
      expect.objectContaining({ code: "encoder-output-unverified", severity: "fail" })
    );
  });

  it("retains evidence when the native runtime or encoder probe is absent", () => {
    const liveHealth = {
      bitrateKbps: quality.videoBitrateKbps,
      fps: quality.fps,
      elapsedSeconds: 20
    };
    const absentRuntime = createStreamQualityIncidents(
      snapshot("live", liveHealth, undefined, undefined, "android"),
      quality
    );
    const absentProbe = createStreamQualityIncidents(
      snapshot("live", liveHealth, undefined, { platform: "android", stale: false }, "android"),
      quality
    );

    expect(absentRuntime).toContainEqual(
      expect.objectContaining({ code: "encoder-output-unverified", severity: "warn" })
    );
    expect(absentProbe).toContainEqual(
      expect.objectContaining({ code: "encoder-output-unverified", severity: "fail" })
    );
  });

  it("keeps fresh mismatch evidence actionable while reconnecting", () => {
    const incidents = createStreamQualityIncidents(
      snapshot(
        "reconnecting",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        undefined,
        {
          stale: false,
          encoderProbe: encoderProbe({ videoWidth: 1920, videoHeight: 1080 })
        }
      ),
      quality
    );

    expect(incidents).toContainEqual(
      expect.objectContaining({ code: "encoder-resolution-mismatch", severity: "fail" })
    );
  });

  it("reports low bitrate, low fps, dropped frames, and reconnects", () => {
    const incidents = createStreamQualityIncidents(
      snapshot("reconnecting", {
        bitrateKbps: 1400,
        fps: 22,
        droppedFrames: 4,
        reconnectAttempts: 1,
        elapsedSeconds: 30
      }),
      quality
    );

    expect(incidents.map((incident) => incident.code)).toEqual([
      "bitrate-low",
      "fps-low",
      "dropped-frames",
      "reconnects"
    ]);
    expect(summarizeStreamQualityIncidents(incidents)).toBe("4 quality warnings active.");
  });

  it("summarizes critical and warning incidents together", () => {
    const incidents = createStreamQualityIncidents(
      snapshot("live", {
        bitrateKbps: 800,
        fps: 12,
        droppedFrames: 2,
        elapsedSeconds: 30
      }),
      quality
    );

    expect(incidents.map((incident) => incident.code)).toEqual(["bitrate-critical", "fps-critical", "dropped-frames"]);
    expect(summarizeStreamQualityIncidents(incidents)).toBe("2 critical quality incidents and 1 warning active.");
  });

  it("reports warming, low battery, and power-saving pressure", () => {
    const incidents = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ thermalState: "fair", batteryLevelPercent: 18, lowPowerMode: true })
      ),
      quality
    );

    expect(incidents.map((incident) => incident.code)).toEqual([
      "thermal-fair",
      "battery-low",
      "low-power-mode"
    ]);
    expect(incidents.every((incident) => incident.severity === "warn")).toBe(true);
  });

  it("treats serious thermal pressure as a critical quality incident", () => {
    const incidents = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ thermalState: "serious" })
      ),
      quality
    );

    expect(incidents).toContainEqual(expect.objectContaining({ code: "thermal-serious", severity: "fail" }));
  });

  it("reports warning and critical operating-system memory pressure", () => {
    const warning = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ memoryPressureState: "warning", availableMemoryBytes: 96 * 1024 * 1024 })
      ),
      quality
    );
    const critical = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ memoryPressureState: "critical", availableMemoryBytes: 48 * 1024 * 1024 })
      ),
      quality
    );

    expect(warning).toContainEqual(
      expect.objectContaining({ code: "memory-warning", severity: "warn", message: expect.stringContaining("96 MiB") })
    );
    expect(critical).toContainEqual(
      expect.objectContaining({ code: "memory-critical", severity: "fail", message: expect.stringContaining("48 MiB") })
    );
  });

  it("reports unavailable, limited, and constrained network paths", () => {
    const unavailable = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ network: network({ status: "unavailable", transport: "cellular" }) })
      ),
      quality
    );
    const limitedAndConstrained = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ network: network({ status: "limited", constrained: true }) })
      ),
      quality
    );

    expect(unavailable).toContainEqual(
      expect.objectContaining({ code: "network-unavailable", severity: "fail" })
    );
    expect(limitedAndConstrained.map((incident) => incident.code)).toEqual([
      "network-limited",
      "network-constrained"
    ]);
    expect(limitedAndConstrained.every((incident) => incident.severity === "warn")).toBe(true);
  });

  it("keeps metered, expensive, and path-change telemetry as evidence only", () => {
    const incidents = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({
          network: network({
            metered: true,
            expensive: true,
            changeCount: 4,
            changedAt: Date.parse("2026-07-13T00:01:00.000Z")
          })
        })
      ),
      quality
    );

    expect(incidents).toEqual([]);
  });

  it("fails closed for critical heat and an unplugged critical battery", () => {
    const incidents = createStreamQualityIncidents(
      snapshot(
        "reconnecting",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ thermalState: "critical", batteryLevelPercent: 5 })
      ),
      quality
    );

    expect(incidents.map((incident) => incident.code)).toEqual(["thermal-critical", "battery-critical"]);
    expect(incidents.every((incident) => incident.severity === "fail")).toBe(true);
  });

  it("does not warn about low battery while externally powered or when the stream is idle", () => {
    const powered = createStreamQualityIncidents(
      snapshot(
        "live",
        { bitrateKbps: quality.videoBitrateKbps, fps: quality.fps, elapsedSeconds: 30 },
        device({ batteryLevelPercent: 5, charging: false, powerSource: "wired" })
      ),
      quality
    );
    const idle = createStreamQualityIncidents(
      snapshot("idle", { elapsedSeconds: 30 }, device({ thermalState: "critical", batteryLevelPercent: 5 })),
      quality
    );

    expect(powered).toEqual([]);
    expect(idle).toEqual([]);
  });
});

const network = (
  update: Partial<NonNullable<NativeRuntimeDevice["network"]>> = {}
): NonNullable<NativeRuntimeDevice["network"]> => ({
  status: "available",
  transport: "wifi",
  constrained: false,
  metered: false,
  expensive: false,
  downstreamKbps: 50_000,
  upstreamKbps: 10_000,
  changeCount: 0,
  changedAt: 0,
  sampledAt: Date.parse("2026-07-13T00:00:00.000Z"),
  ...update
});

const encoderProbe = (
  update: Partial<NativeRuntimeEncoderProbe> = {}
): NativeRuntimeEncoderProbe => ({
  status: "pass",
  checkedAt: Date.parse("2026-07-13T00:00:20.000Z"),
  activeEncoderInstancesVerified: true,
  videoEncodedOutputCount: 240,
  audioEncodedOutputCount: 190,
  videoBackend: "native-h264",
  audioBackend: "native-aac",
  videoCodecName: "H.264",
  audioCodecName: "AAC",
  videoMime: "video/avc",
  audioMime: "audio/mp4a-latm",
  videoConfigured: true,
  audioConfigured: true,
  videoColorFormat: "surface",
  videoBitrateMode: "cbr",
  videoWidth: quality.width,
  videoHeight: quality.height,
  videoFps: quality.fps,
  videoMeasuredFps: 29.97,
  videoMeasuredFrameIntervalSampleCount: 60,
  audioSampleRate: 44_100,
  audioChannelCount: 2,
  message: "Active output",
  ...update
});
