import { describe, expect, it } from "vitest";
import {
  applyEmergencyBroadcastMute,
  createDefaultStudioProfile,
  normalizeStudioProfile,
  qualityProfiles,
  type QualityProfile
} from "./profiles";
import { createStreamHealthSample, summarizeStreamHealthHistory } from "./streamHealthHistory";
import {
  applyStreamQualityAdvisorTarget,
  canApplyStreamQualityAdvisorTargetLive,
  commitAppliedLiveQuality,
  createStreamQualityAdvisor
} from "./streamQualityAdvisor";
import { createStreamQualityIncidents, type StreamQualityIncident } from "./streamQualityIncidents";
import { createStreamQualityAutomationDecision } from "./streamQualityAutomation";
import { createStreamRecoveryStatus } from "./streamRecovery";
import { initialStreamState, type StreamHealth } from "./streamState";
import type { StreamHealthSample } from "./streamHealthHistory";
import type { NativeRuntimeDevice } from "./nativeRuntime";

const quality = (id: QualityProfile["id"]): QualityProfile => {
  const profile = qualityProfiles.find((item) => item.id === id);
  if (!profile) {
    throw new Error(`Missing quality profile ${id}`);
  }
  return profile;
};

describe("live quality acknowledgement", () => {
  it("applies the accepted quality to the latest profile and preserves an emergency mute", () => {
    const requestedFrom = createDefaultStudioProfile();
    const current = applyEmergencyBroadcastMute(requestedFrom);
    const applied = { ...requestedFrom.quality, videoBitrateKbps: 1900 };

    expect(commitAppliedLiveQuality(current, requestedFrom, applied)).toEqual({
      ...current,
      quality: applied
    });
  });

  it("preserves a newer manual quality or destination selection", () => {
    const requestedFrom = createDefaultStudioProfile();
    const applied = { ...requestedFrom.quality, videoBitrateKbps: 1900 };
    const changedQuality = { ...requestedFrom, quality: { ...requestedFrom.quality, videoBitrateKbps: 2400 } };
    const changedDestination = {
      ...requestedFrom,
      destination: { ...requestedFrom.destination, serverUrl: "rtmps://example.invalid/live" }
    };

    expect(commitAppliedLiveQuality(changedQuality, requestedFrom, applied)).toBe(changedQuality);
    expect(commitAppliedLiveQuality(changedDestination, requestedFrom, applied)).toBe(changedDestination);
  });
});

const portraitHighQuality = (): QualityProfile => ({
  id: "quality-custom",
  name: "Custom 1080p60 Portrait",
  width: 1080,
  height: 1920,
  fps: 60,
  videoBitrateKbps: 12000,
  audioBitrateKbps: 192
});

const snapshot = (target: QualityProfile, update: Partial<StreamHealth> = {}) => ({
  state: { status: "live" as const },
  health: {
    ...initialStreamState.health,
    bitrateKbps: target.videoBitrateKbps,
    fps: target.fps,
    elapsedSeconds: 12,
    ...update
  }
});

const historyFor = (target: QualityProfile, health: Partial<StreamHealth> = {}) => {
  const first = createStreamHealthSample(snapshot(target, { elapsedSeconds: 1 }), new Date("2026-06-23T00:00:01.000Z"));
  const last = createStreamHealthSample(snapshot(target, { elapsedSeconds: 6, ...health }), new Date("2026-06-23T00:00:06.000Z"));
  return summarizeStreamHealthHistory([first, last].filter((sample): sample is StreamHealthSample => Boolean(sample)), {
    bitrateKbps: target.videoBitrateKbps,
    fps: target.fps
  });
};

const advisorFor = (
  target: QualityProfile,
  health: Partial<StreamHealth> = {},
  device?: NativeRuntimeDevice
) => {
  const liveSnapshot = {
    ...snapshot(target, health),
    nativeRuntime: device ? { device } : null
  };
  const incidents = createStreamQualityIncidents(liveSnapshot, target);
  const recovery = createStreamRecoveryStatus(liveSnapshot, target);
  const history = historyFor(target, health);
  return createStreamQualityAdvisor({
    quality: target,
    incidents,
    history,
    recovery
  });
};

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

const advisorForIncidents = (
  target: QualityProfile,
  incidents: StreamQualityIncident[]
) => {
  const liveSnapshot = snapshot(target);
  return createStreamQualityAdvisor({
    quality: target,
    incidents,
    history: historyFor(target),
    recovery: createStreamRecoveryStatus(liveSnapshot, target)
  });
};

describe("stream quality advisor", () => {
  it("maintains a healthy live quality target", () => {
    const target = createDefaultStudioProfile().quality;
    const recommendation = advisorFor(target);

    expect(recommendation.action).toBe("maintain");
    expect(recommendation.severity).toBe("pass");
    expect(recommendation.suggestedTarget).toBeNull();
  });

  it("recommends a lower existing profile for critical 1080p telemetry", () => {
    const recommendation = advisorFor(quality("quality-sharp"), {
      bitrateKbps: 1200,
      fps: 18,
      droppedFrames: 2
    });

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.severity).toBe("fail");
    expect(recommendation.suggestedTarget?.profileId).toBe("quality-balanced");
    expect(recommendation.recommendation).toContain("Balanced 720p");
  });

  it("keeps a portrait 1080p60 high-bitrate downgrade portrait", () => {
    const recommendation = advisorFor(portraitHighQuality(), {
      bitrateKbps: 1200,
      fps: 18,
      droppedFrames: 2
    });

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.suggestedTarget).toMatchObject({
      profileId: null,
      width: 1080,
      height: 1920,
      fps: 30,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 160
    });
  });

  it("keeps a portrait 540p60 downgrade monotonic in encoder load", () => {
    const target: QualityProfile = {
      id: "quality-custom-portrait-540p60",
      name: "Custom 540p60 Portrait",
      width: 540,
      height: 960,
      fps: 60,
      videoBitrateKbps: 7000,
      audioBitrateKbps: 160
    };
    const recommendation = advisorFor(target, {
      bitrateKbps: 1200,
      fps: 18,
      droppedFrames: 2
    });
    const suggested = recommendation.suggestedTarget;

    expect(recommendation.action).toBe("lower-quality");
    expect(suggested).not.toBeNull();
    expect(suggested).not.toMatchObject({
      width: 1080,
      height: 1920,
      fps: 30,
      videoBitrateKbps: 6000
    });
    if (!suggested) {
      throw new Error("Expected a safe lower-quality target");
    }

    const currentPixelsPerFrame = target.width * target.height;
    const currentPixelsPerSecond = currentPixelsPerFrame * target.fps;
    const currentQualityCost = target.videoBitrateKbps + Math.round(currentPixelsPerSecond / 10000);
    const suggestedPixelsPerFrame = suggested.width * suggested.height;
    const suggestedPixelsPerSecond = suggestedPixelsPerFrame * suggested.fps;
    const suggestedQualityCost =
      suggested.videoBitrateKbps + Math.round(suggestedPixelsPerSecond / 10000);

    expect(suggested.height).toBeGreaterThan(suggested.width);
    expect(suggested.width).toBeLessThanOrEqual(target.width);
    expect(suggested.height).toBeLessThanOrEqual(target.height);
    expect(suggestedPixelsPerFrame).toBeLessThanOrEqual(currentPixelsPerFrame);
    expect(suggestedPixelsPerSecond).toBeLessThanOrEqual(currentPixelsPerSecond);
    expect(suggestedQualityCost).toBeLessThan(currentQualityCost);
  });

  it("creates a custom safer target when already on the lowest profile", () => {
    const recommendation = advisorFor(quality("quality-balanced"), {
      bitrateKbps: 2500,
      droppedFrames: 1
    });

    expect(recommendation.action).toBe("monitor");
    expect(recommendation.severity).toBe("warn");
    expect(recommendation.suggestedTarget?.profileId).toBeNull();
    expect(recommendation.suggestedTarget?.videoBitrateKbps).toBe(2500);
  });

  it("does not raise a custom audio target to obtain a lower video preset", () => {
    const target: QualityProfile = {
      ...quality("quality-balanced"),
      id: "quality-custom-low-audio",
      name: "720p30 low audio",
      videoBitrateKbps: 3600,
      audioBitrateKbps: 64
    };
    const recommendation = advisorFor(target, { bitrateKbps: 1000, droppedFrames: 5 });
    const suggested = recommendation.suggestedTarget;
    const profile = { ...createDefaultStudioProfile(), quality: target };
    expect(recommendation.action).toBe("lower-quality");
    expect(suggested).toMatchObject({
      profileId: null,
      width: target.width,
      height: target.height,
      fps: target.fps,
      videoBitrateKbps: 3500,
      audioBitrateKbps: target.audioBitrateKbps,
      estimatedUploadKbps: 4455
    });
    expect(suggested?.videoBitrateKbps).toBeLessThan(target.videoBitrateKbps);
    expect(suggested?.estimatedUploadKbps).toBeLessThan(recommendation.currentTarget.estimatedUploadKbps);
    expect(canApplyStreamQualityAdvisorTargetLive(profile, suggested, { videoBitrate: true, audioBitrate: false, fps: false })).toBe(true);
    expect(applyStreamQualityAdvisorTarget(profile, suggested).quality.audioBitrateKbps).toBe(64);
  });

  it("preserves portrait video geometry without arming a live frame-rate change", () => {
    const target = { ...portraitHighQuality(), audioBitrateKbps: 64 };
    const recommendation = advisorFor(target, { bitrateKbps: 1200, fps: 18, droppedFrames: 2 });
    const suggested = recommendation.suggestedTarget;
    const profile = { ...createDefaultStudioProfile(), quality: target };
    expect(suggested).toMatchObject({
      profileId: null,
      width: 1080,
      height: 1920,
      fps: 30,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 64
    });
    expect(canApplyStreamQualityAdvisorTargetLive(profile, suggested, { videoBitrate: true, audioBitrate: false, fps: false })).toBe(false);
  });

  it("reduces 30 fps at the bitrate floor instead of returning a no-op target", () => {
    const target: QualityProfile = {
      id: "quality-floor-30",
      name: "Floor 540p30",
      width: 960,
      height: 540,
      fps: 30,
      videoBitrateKbps: 900,
      audioBitrateKbps: 64
    };
    const recommendation = advisorFor(target, {
      bitrateKbps: 200,
      fps: 8,
      droppedFrames: 2
    });

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.suggestedTarget).toMatchObject({
      width: 960,
      height: 540,
      fps: 24,
      videoBitrateKbps: 900
    });
  });

  it("returns no target when bitrate and frame rate are already at their floors", () => {
    const target: QualityProfile = {
      id: "quality-floor-24",
      name: "Floor 540p24",
      width: 960,
      height: 540,
      fps: 24,
      videoBitrateKbps: 900,
      audioBitrateKbps: 64
    };
    const recommendation = advisorFor(target, {
      bitrateKbps: 200,
      fps: 8,
      droppedFrames: 2
    });

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.suggestedTarget).toBeNull();
    expect(recommendation.summary).toContain("no lower target");
    expect(recommendation.recommendation).toContain("reduce scene load");
    expect(recommendation.recommendation).not.toContain("Lower bitrate and FPS");
  });

  it.each([
    ["memory-critical", "fail", "stop", "fewer scene sources"],
    ["bitrate-missing", "fail", "reconnect", "check encoder output"],
    ["fps-low", "warn", "monitor", "reduce scene load"]
  ] as const)("keeps %s guidance actionable without a lower target", (code, severity, action, guidance) => {
    const target: QualityProfile = {
      ...quality("quality-balanced"),
      id: "quality-floor-24",
      width: 960,
      height: 540,
      fps: 24,
      videoBitrateKbps: 900,
      audioBitrateKbps: 64
    };
    const result = advisorForIncidents(target, [{
      code, severity, label: "Quality", message: "Measured issue.", recommendation: "Check the stream."
    }]);
    expect(result).toMatchObject({ action, suggestedTarget: null });
    expect(result.recommendation).toContain(guidance);
    expect(result.recommendation).not.toContain("suggested lower quality target");
  });

  it.each([24, 25] as const)("never raises a %i fps stream while lowering quality", (fps) => {
    const target: QualityProfile = {
      id: `quality-custom-${fps}`,
      name: `Custom ${fps}`,
      width: 1280,
      height: 720,
      fps,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 128
    };
    const recommendation = advisorFor(target, {
      bitrateKbps: 1200,
      fps: Math.max(1, fps - 12),
      droppedFrames: 2
    });

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.suggestedTarget).toMatchObject({
      profileId: null,
      fps,
      videoBitrateKbps: 4300
    });
  });

  it("prefers reconnect when live telemetry is missing", () => {
    const recommendation = advisorFor(quality("quality-balanced"), {
      bitrateKbps: 0,
      fps: 0,
      elapsedSeconds: 12
    });

    expect(recommendation.action).toBe("reconnect");
    expect(recommendation.severity).toBe("fail");
    expect(recommendation.summary).toContain("Telemetry is missing");
  });

  it("stops instead of lowering an unrelated target for a resolution mismatch", () => {
    const recommendation = advisorForIncidents(quality("quality-sharp"), [{
      code: "encoder-resolution-mismatch",
      severity: "fail",
      label: "Encoder resolution mismatch",
      message: "The encoder is producing 1280x720 instead of 1920x1080.",
      recommendation: "Restart the encoder."
    }]);

    expect(recommendation).toMatchObject({
      action: "stop",
      severity: "fail",
      summary: "Stop recommended for an encoder resolution mismatch.",
      suggestedTarget: null
    });
  });

  it("reconnects once when active native encoder proof remains unavailable", () => {
    const recommendation = advisorForIncidents(quality("quality-balanced"), [{
      code: "encoder-output-unverified",
      severity: "fail",
      label: "Encoder output unverified",
      message: "Fresh output proof is unavailable.",
      recommendation: "Reconnect."
    }]);

    expect(recommendation).toMatchObject({
      action: "reconnect",
      severity: "fail",
      summary: "Native encoder output proof is missing.",
      suggestedTarget: null
    });
  });

  it("prefers a 30 fps target for a measured encoder FPS mismatch", () => {
    const recommendation = advisorForIncidents(quality("quality-motion"), [{
      code: "encoder-fps-mismatch",
      severity: "fail",
      label: "Encoder FPS mismatch",
      message: "Measured output is below the selected 60 fps target.",
      recommendation: "Lower FPS.",
      observedFps: 30,
      targetFps: 60
    }]);

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.suggestedTarget?.fps).toBe(30);
  });

  it("uses the nearest supported lower cadence for a measured 30 fps mismatch", () => {
    const recommendation = advisorForIncidents(quality("quality-balanced"), [{
      code: "encoder-fps-mismatch",
      severity: "fail",
      label: "Encoder FPS mismatch",
      message: "Measured output is below the selected 30 fps target.",
      recommendation: "Lower FPS.",
      observedFps: 24,
      targetFps: 30
    }]);

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.suggestedTarget).toMatchObject({
      profileId: null,
      fps: 24
    });
  });

  it.each([
    { observedFps: 49, expectedFps: 50, expectedProfile: null },
    { observedFps: 46, expectedFps: 30, expectedProfile: "quality-balanced" }
  ])("uses a measured-safe $expectedFps fps restart target for $observedFps fps output", ({ observedFps, expectedFps, expectedProfile }) => {
    const target = quality("quality-motion");
    const recommendation = advisorForIncidents(target, [{
      code: "encoder-fps-mismatch", severity: "fail", label: "Encoder FPS mismatch",
      message: "Measured below target.", recommendation: "Lower FPS.", observedFps, targetFps: 60
    }]);

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.suggestedTarget).toMatchObject({ profileId: expectedProfile, width: 1280, height: 720, fps: expectedFps });
    const canApplyLiveTarget = canApplyStreamQualityAdvisorTargetLive(
      { ...createDefaultStudioProfile(), quality: target }, recommendation.suggestedTarget,
      { videoBitrate: true, audioBitrate: false, fps: false }
    );
    expect(canApplyLiveTarget).toBe(false);
    expect(createStreamQualityAutomationDecision({
      advisor: recommendation, streamStatus: "live", elapsedSeconds: 60, canApplyLiveTarget
    })).toMatchObject({ command: "alert", title: "Quality downgrade armed" });
  });

  it.each([24, 30] as const)("does not suggest an unsupported cadence for 18 fps output at a %i fps target", (fps) => {
    const recommendation = advisorForIncidents({ ...quality("quality-balanced"), fps }, [{
      code: "encoder-fps-mismatch", severity: "fail", label: "Encoder FPS mismatch",
      message: "Measured below target.", recommendation: "Lower FPS.", observedFps: 18, targetFps: fps
    }]);

    expect(recommendation).toMatchObject({ action: "stop", severity: "fail", suggestedTarget: null });
    expect(recommendation.recommendation).toContain("reduce scene load");
    expect(createStreamQualityAutomationDecision({
      advisor: recommendation, streamStatus: "live", elapsedSeconds: 60, canApplyLiveTarget: true
    })).toMatchObject({ command: "alert", suggestedTarget: null });
  });

  it.each(["thermal-serious", "battery-low", "memory-warning"] as const)("keeps the 30 fps device-pressure cap for %s", (code) => {
    const recommendation = advisorForIncidents(quality("quality-motion"), [{
      code: "encoder-fps-mismatch", severity: "fail", label: "Encoder FPS mismatch",
      message: "Measured below target.", recommendation: "Lower FPS.", observedFps: 49, targetFps: 60
    }, { code, severity: "warn", label: "Device pressure", message: "Reduce load.", recommendation: "Reduce load." }]);
    expect(recommendation.suggestedTarget?.fps).toBe(30);
  });

  it("stops instead of lowering quality when measured FPS exceeds the target", () => {
    const recommendation = advisorForIncidents(quality("quality-balanced"), [{
      code: "encoder-fps-mismatch",
      severity: "fail",
      label: "Encoder FPS mismatch",
      message: "Measured output exceeds the selected 30 fps target.",
      recommendation: "Recreate the encoder.",
      observedFps: 60,
      targetFps: 30
    }]);

    expect(recommendation).toMatchObject({
      action: "stop",
      severity: "fail",
      summary: "Stop recommended because encoder FPS exceeds the selected target.",
      suggestedTarget: null
    });
  });

  it("fails safe when legacy FPS mismatch evidence has no direction", () => {
    const recommendation = advisorForIncidents(quality("quality-balanced"), [{
      code: "encoder-fps-mismatch",
      severity: "fail",
      label: "Encoder FPS mismatch",
      message: "Measured output differs from the selected target.",
      recommendation: "Recreate the encoder."
    }]);

    expect(recommendation).toMatchObject({
      action: "stop",
      severity: "fail",
      suggestedTarget: null
    });
  });

  it("recommends checking connectivity and reconnecting when the network is unavailable", () => {
    const recommendation = advisorFor(
      quality("quality-motion"),
      {},
      device({ network: network({ status: "unavailable", transport: "wifi" }) })
    );

    expect(recommendation.action).toBe("reconnect");
    expect(recommendation.severity).toBe("fail");
    expect(recommendation.summary).toContain("Network connection is unavailable");
    expect(recommendation.recommendation).toContain("restore connectivity");
    expect(recommendation.suggestedTarget).toBeNull();
  });

  it("lowers a 60 fps target under serious thermal pressure", () => {
    const recommendation = advisorFor(
      quality("quality-motion"),
      {},
      device({ thermalState: "serious" })
    );

    expect(recommendation.action).toBe("lower-quality");
    expect(recommendation.severity).toBe("fail");
    expect(recommendation.suggestedTarget?.profileId).toBe("quality-balanced");
    expect(recommendation.reason).toContain("Thermal pressure");
  });

  it("recommends stopping for critical thermal or battery shutdown risk", () => {
    for (const deviceState of [
      device({ thermalState: "critical" }),
      device({ batteryLevelPercent: 5 })
    ]) {
      const recommendation = advisorFor(quality("quality-motion"), {}, deviceState);

      expect(recommendation.action).toBe("stop");
      expect(recommendation.severity).toBe("fail");
      expect(recommendation.summary).toBe("Stop recommended for device safety.");
    }
  });

  it("recommends stopping before critical memory pressure terminates the publisher", () => {
    const recommendation = advisorFor(
      quality("quality-motion"),
      {},
      device({ memoryPressureState: "critical", availableMemoryBytes: 48 * 1024 * 1024 })
    );

    expect(recommendation.action).toBe("stop");
    expect(recommendation.severity).toBe("fail");
    expect(recommendation.summary).toBe("Stop recommended for critical memory pressure.");
    expect(recommendation.suggestedTarget?.fps).toBe(30);
  });

  it("applies an existing suggested quality profile to the studio profile", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      quality: quality("quality-sharp")
    };
    const recommendation = advisorFor(profile.quality, {
      bitrateKbps: 1200,
      fps: 18
    });

    const updated = applyStreamQualityAdvisorTarget(profile, recommendation.suggestedTarget);

    expect(updated.quality.id).toBe("quality-balanced");
    expect(updated.quality.name).toBe("Balanced 720p");
  });

  it("applies a portrait lower-profile recommendation without resolving it back to landscape", () => {
    const quality = portraitHighQuality();
    const profile = { ...createDefaultStudioProfile(), quality };
    const recommendation = advisorFor(quality, {
      bitrateKbps: 1200,
      fps: 18,
      droppedFrames: 2
    });

    const updated = applyStreamQualityAdvisorTarget(profile, recommendation.suggestedTarget);
    const normalized = normalizeStudioProfile(updated);

    expect(updated.quality).toMatchObject({
      width: 1080,
      height: 1920,
      fps: 30,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 160
    });
    expect(normalized.quality).toMatchObject({
      id: "quality-custom",
      width: 1080,
      height: 1920
    });
  });

  it("applies a custom safer target when no lower preset exists", () => {
    const profile = createDefaultStudioProfile();
    const recommendation = advisorFor(profile.quality, {
      bitrateKbps: 1200,
      fps: 18
    });

    const updated = applyStreamQualityAdvisorTarget(profile, recommendation.suggestedTarget);

    expect(updated.quality.id).toBe("quality-advisor-custom");
    expect(updated.quality.name).toContain("Custom safer");
    expect(updated.quality.fps).toBe(30);
    expect(updated.quality.videoBitrateKbps).toBe(2500);
  });

  it.each([24, 25, 30, 50, 60] as const)("preserves a supported %i fps custom advisor target", (fps) => {
    const profile = createDefaultStudioProfile();
    const updated = applyStreamQualityAdvisorTarget(profile, {
      profileId: null,
      profileName: `Custom ${fps}`,
      width: 1280,
      height: 720,
      fps,
      videoBitrateKbps: 3000,
      audioBitrateKbps: 128,
      estimatedUploadKbps: 3910
    });

    expect(updated.quality.fps).toBe(fps);
  });

  it("falls back to 30 fps for an unsupported advisor target", () => {
    const updated = applyStreamQualityAdvisorTarget(createDefaultStudioProfile(), {
      profileId: null,
      profileName: "Unsupported cadence",
      width: 1280,
      height: 720,
      fps: 48,
      videoBitrateKbps: 3000,
      audioBitrateKbps: 128,
      estimatedUploadKbps: 3910
    });

    expect(updated.quality.fps).toBe(30);
  });

  it("labels custom portrait fallback targets by their short edge", () => {
    const portrait: QualityProfile = {
      id: "quality-custom-portrait",
      name: "Custom portrait",
      width: 540,
      height: 960,
      fps: 60,
      videoBitrateKbps: 1800,
      audioBitrateKbps: 128
    };
    const recommendation = advisorFor(portrait, {}, device({ thermalState: "serious" }));

    expect(recommendation.suggestedTarget?.profileName).toBe("Custom safer 540p30 Portrait");
  });

  it("allows live changes only when every changed encoder setting is supported", () => {
    const motionProfile = {
      ...createDefaultStudioProfile(),
      quality: quality("quality-motion")
    };
    const sharpProfile = {
      ...createDefaultStudioProfile(),
      quality: quality("quality-sharp")
    };

    const motionTarget = advisorFor(quality("quality-motion"), {
      bitrateKbps: 1200,
      fps: 18
    }).suggestedTarget;
    const sharpTarget = advisorFor(quality("quality-sharp"), {
      bitrateKbps: 1200,
      fps: 18
    }).suggestedTarget;
    const bitrateOnlyTarget = {
      ...advisorFor(quality("quality-balanced"), { droppedFrames: 1 }).suggestedTarget!,
      width: motionProfile.quality.width,
      height: motionProfile.quality.height,
      fps: motionProfile.quality.fps,
      audioBitrateKbps: motionProfile.quality.audioBitrateKbps
    };

    expect(canApplyStreamQualityAdvisorTargetLive(motionProfile, motionTarget)).toBe(false);
    expect(
      canApplyStreamQualityAdvisorTargetLive(motionProfile, motionTarget, {
        videoBitrate: true,
        audioBitrate: true,
        fps: true
      })
    ).toBe(true);
    expect(
      canApplyStreamQualityAdvisorTargetLive(motionProfile, motionTarget, {
        videoBitrate: true,
        audioBitrate: false,
        fps: false
      })
    ).toBe(false);
    expect(
      canApplyStreamQualityAdvisorTargetLive(motionProfile, bitrateOnlyTarget, {
        videoBitrate: true,
        audioBitrate: false,
        fps: false
      })
    ).toBe(true);
    expect(
      canApplyStreamQualityAdvisorTargetLive(sharpProfile, sharpTarget, {
        videoBitrate: true,
        audioBitrate: true,
        fps: true
      })
    ).toBe(false);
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
