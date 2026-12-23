import { describe, expect, it } from "vitest";
import { createEncoderCompatibilityProfileKey } from "./encoderCompatibility";
import {
  createDefaultStudioProfile,
  qualityProfiles,
  saveCustomQualityPreset,
  type QualityProfile,
  type StudioProfile
} from "./profiles";
import { createStreamHealthSample, summarizeStreamHealthHistory, type StreamHealthSample } from "./streamHealthHistory";
import {
  applyStreamQualityAdvisorTarget,
  canApplyStreamQualityAdvisorTargetLive,
  commitAppliedLiveQuality,
  createStreamQualityAdvisor,
  streamQualityAdvisorDefaultProfiles
} from "./streamQualityAdvisor";
import { createStreamQualityIncidents } from "./streamQualityIncidents";
import { createQualityProfileOwnerState, reduceQualityProfileOwner } from "./streamQualityProfileOwner";
import { createStreamRecoveryStatus } from "./streamRecovery";
import { initialStreamState, type StreamHealth } from "./streamState";

const P = qualityProfiles;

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

const advisorFor = (target: QualityProfile, health: Partial<StreamHealth>, availableProfiles?: QualityProfile[]) => {
  const liveSnapshot = { ...snapshot(target, health), nativeRuntime: null };
  const samples = [
    createStreamHealthSample(snapshot(target, { elapsedSeconds: 1 }), new Date("2026-06-23T00:00:01.000Z")),
    createStreamHealthSample(snapshot(target, { elapsedSeconds: 6, ...health }), new Date("2026-06-23T00:00:06.000Z"))
  ].filter((sample): sample is StreamHealthSample => Boolean(sample));
  return createStreamQualityAdvisor({
    quality: target,
    incidents: createStreamQualityIncidents(liveSnapshot, target),
    recovery: createStreamRecoveryStatus(liveSnapshot, target),
    history: summarizeStreamHealthHistory(samples, { bitrateKbps: target.videoBitrateKbps, fps: target.fps }),
    ...(availableProfiles ? { availableProfiles } : {})
  });
};

const withQuality = (quality: QualityProfile): StudioProfile => ({ ...createDefaultStudioProfile(), quality });

const balancedTarget = {
  profileId: "quality-balanced",
  profileName: "Balanced 720p",
  width: 1280,
  height: 720,
  fps: 30,
  videoBitrateKbps: 3500,
  audioBitrateKbps: 128,
  estimatedUploadKbps: 4535
};

const allNonDefault = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;

describe("stream quality advisor encoder settings", () => {
  it("AD-01 keeps the advisor default candidates on the three legacy presets", () => {
    expect(streamQualityAdvisorDefaultProfiles).toHaveLength(3);
    streamQualityAdvisorDefaultProfiles.forEach((profile, index) => expect(profile).toBe(P[index]));
  });

  it("AD-02 does not suggest Lightweight by default", () => {
    const { suggestedTarget } = advisorFor(P[0], { bitrateKbps: 1200, fps: 18 });
    expect(suggestedTarget?.profileId).toBeNull();
    expect(suggestedTarget?.videoBitrateKbps).toBe(2500);
  });

  it("AD-03 suggests Lightweight when the caller opts into all presets", () => {
    const { suggestedTarget } = advisorFor(P[0], { bitrateKbps: 1200, fps: 18 }, qualityProfiles);
    expect(suggestedTarget?.profileId).toBe("quality-lightweight");
  });

  it("AD-04 steps Ultra down to Sharp with the default candidates", () => {
    expect(P[4]).toBeDefined();
    const { suggestedTarget } = advisorFor(P[4], { bitrateKbps: 1200, fps: 18, droppedFrames: 2 });
    expect(suggestedTarget?.profileId).toBe("quality-sharp");
  });

  it("AD-05 applies a preset target by identity when encoder settings are default", () => {
    expect(applyStreamQualityAdvisorTarget(withQuality(P[1]), balancedTarget).quality).toBe(P[0]);
  });

  it("AD-06 keeps non-default encoder settings when applying a preset target", () => {
    const profile = withQuality({
      id: "quality-custom",
      name: "Custom 1080p30",
      width: 1920,
      height: 1080,
      fps: 30,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 160,
      keyframeIntervalSec: 4
    });
    expect(applyStreamQualityAdvisorTarget(profile, balancedTarget).quality).toEqual({
      id: "quality-advisor-custom",
      name: "Balanced 720p",
      width: 1280,
      height: 720,
      fps: 30,
      videoBitrateKbps: 3500,
      audioBitrateKbps: 128,
      keyframeIntervalSec: 4
    });
  });

  it("AD-07 keeps non-default encoder settings when applying a custom target", () => {
    const profile = withQuality({ ...P[0], id: "quality-custom", bitrateMode: "vbr" });
    const target = { ...balancedTarget, profileId: null, profileName: "Custom safer 720p30", videoBitrateKbps: 2500 };
    expect(applyStreamQualityAdvisorTarget(profile, target).quality).toEqual({
      id: "quality-advisor-custom",
      name: "Custom safer 720p30",
      width: 1280,
      height: 720,
      fps: 30,
      videoBitrateKbps: 2500,
      audioBitrateKbps: 128,
      bitrateMode: "vbr"
    });
  });

  it("AD-08 returns the same profile for a null target", () => {
    const profile = createDefaultStudioProfile();
    expect(applyStreamQualityAdvisorTarget(profile, null)).toBe(profile);
  });

  it("AD-09 ignores encoder settings in the live-apply decision", () => {
    const profile = withQuality(P[2]);
    const target = { ...balancedTarget, profileId: null, fps: 60, audioBitrateKbps: 160, videoBitrateKbps: 2500 };
    const capabilities = { videoBitrate: true, audioBitrate: false, fps: false };
    const advanced = withQuality({ ...P[2], keyframeIntervalSec: 4, videoProfile: "high" });

    expect(canApplyStreamQualityAdvisorTargetLive(profile, target, capabilities)).toBe(true);
    expect(canApplyStreamQualityAdvisorTargetLive(advanced, target, capabilities)).toBe(true);
  });

  it("AD-10 commits an applied live quality with its encoder keys", () => {
    const requestedFrom = createDefaultStudioProfile();
    const committed = commitAppliedLiveQuality(requestedFrom, requestedFrom, {
      ...requestedFrom.quality,
      videoBitrateKbps: 1900,
      bitrateMode: "vbr"
    });
    expect(committed.quality.bitrateMode).toBe("vbr");
  });

  it("AD-11 keeps presets when applying an advisor target", () => {
    const saved = saveCustomQualityPreset(createDefaultStudioProfile(), { name: "Kept" });
    if (!saved.ok) {
      throw new Error("Expected the preset to be saved");
    }
    const updated = applyStreamQualityAdvisorTarget(saved.profile, { ...balancedTarget, profileId: "quality-sharp" });
    expect(updated.customQualityPresets).toBe(saved.profile.customQualityPresets);
  });

  it("PO-01 counts an encoder-only operator change as a target change", () => {
    const state = createQualityProfileOwnerState(createDefaultStudioProfile());
    const update = withQuality({ ...P[0], id: "quality-custom", keyframeIntervalSec: 3 });
    const next = reduceQualityProfileOwner(state, { type: "operator-update", update });
    expect(next.operatorRevision).toBe(state.operatorRevision + 1);
  });

  it("PO-02 does not count an equivalent encoder state as a change", () => {
    const state = createQualityProfileOwnerState(createDefaultStudioProfile());
    const update = { ...state.profile, quality: { ...P[0], keyframeIntervalSec: 2 as const } };
    const next = reduceQualityProfileOwner(state, { type: "operator-update", update });
    expect(next.operatorRevision).toBe(state.operatorRevision);
    expect(next.profile).toBe(update);
  });

  it("PO-03 does not count a preset-list change as a target change", () => {
    const state = createQualityProfileOwnerState(createDefaultStudioProfile());
    const saved = saveCustomQualityPreset(state.profile, { name: "Listed" });
    if (!saved.ok) {
      throw new Error("Expected the preset to be saved");
    }
    const next = reduceQualityProfileOwner(state, { type: "operator-update", update: saved.profile });
    expect(next.operatorRevision).toBe(state.operatorRevision);
    expect(next.profile).toBe(saved.profile);
  });

  it("EC-01 extends the encoder check key with non-default encoder settings in Phase 2", () => {
    const advanced = withQuality({ ...P[0], id: "quality-custom", ...allNonDefault });
    expect(createEncoderCompatibilityProfileKey(createDefaultStudioProfile())).toBe("1280:720:30:3500:128");
    expect(createEncoderCompatibilityProfileKey(advanced)).toBe("1280:720:30:3500:128:4:high:vbr:48000:1");
  });
});
