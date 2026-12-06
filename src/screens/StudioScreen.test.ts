import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("web stream announcement UI", () => {
  const studioSource = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
  const setupSource = readFileSync(new URL("./LiveSetupScreen.tsx", import.meta.url), "utf8");

  it("surfaces redaction and truncation warnings in live and setup previews", () => {
    expect(studioSource).toContain("streamAnnouncementPreview.sensitiveValueRemoved");
    expect(studioSource).toContain("streamAnnouncementPreview.truncated");
    expect(studioSource).toContain("announcement shortened to Discord limit");
    expect(setupSource).toContain("streamAnnouncementPreview.sensitiveValueRemoved");
    expect(setupSource).toContain("streamAnnouncementPreview.truncated");
    expect(setupSource).toContain("announcement shortened to Discord limit");
  });

  it("exposes professional custom stream quality controls in live setup", () => {
    expect(setupSource).toContain("orientedQualityResolutionOptions.map");
    expect(setupSource).toContain('type="range"');
    expect(setupSource).toContain("qualitySettingsLimits.videoBitrateKbps");
    expect(setupSource).toContain("qualitySettingsLimits.audioBitrateKbps");
    expect(setupSource).toContain("applyCustomQualitySettings(profile, update)");
    expect(setupSource).toContain("selectQualityPresetPreservingOrientation(profile.quality, quality)");
    expect(setupSource).toContain("matchesQualityPreset(profile.quality, quality)");
    expect(setupSource).toContain("{quality.name} ({appliedQuality.width}x{appliedQuality.height})");
    expect(setupSource).toContain("Upload target");
  });

  it("switches between landscape and portrait stream output", () => {
    expect(setupSource).toContain("getQualityOrientation(profile.quality)");
    expect(setupSource).toContain("getQualityResolutionOptions(qualityOrientation)");
    expect(setupSource).toContain("applyQualityOrientation(profile, orientation)");
    expect(setupSource).toContain('role="radiogroup" aria-label="stream orientation"');
    expect(setupSource).toContain("RectangleVertical");
    expect(studioSource).toContain("quality={profile.quality}");
    expect(studioSource).toContain('program-stage ${portrait ? "portrait" : "landscape"}');
    expect(studioSource).toContain('aspectRatio: `${quality.width} / ${quality.height}`');
  });

  it("exposes localized mesh controls with an explicit legacy fallback", () => {
    expect(studioSource).toContain('aria-label="Avatar deformation mode"');
    expect(studioSource).toContain('updateSelectedIllustrationRig("deformationMode", "mesh-v1")');
    expect(studioSource).toContain('updateSelectedIllustrationRig("deformationMode", "slices-v1")');
    expect(studioSource).toContain('label="Mesh columns"');
    expect(studioSource).toContain('label="Mesh rows"');
    expect(studioSource).toContain('label="Rig slices"');
    expect(studioSource).toContain('label={rig.deformationMode === "mesh-v1" ? "Mesh" : "Slices"}');
  });

  it("shows native device resource telemetry in diagnostics", () => {
    expect(studioSource).toContain("deviceResourceMetricLabel");
    expect(studioSource).toContain("Device resources");
    expect(studioSource).toContain("batteryLevelPercent");
    expect(studioSource).toContain("lowPowerMode");
  });

  it("shows VRM render operation telemetry in current and retained diagnostics", () => {
    expect(studioSource).toContain("vrmRenderTelemetryMetricLabel(diagnostics.nativeRuntime.composition)");
    expect(studioSource).toContain("vrmRenderTelemetryMetricLabel(summary.nativeRuntime)");
    expect(studioSource).toContain("vrmRenderTelemetryMetricLabel(run.nativeRuntime)");
    expect(studioSource).toContain("render attempts ${metrics.vrmRenderAttemptCount ?? 0}");
    expect(studioSource).toContain("success ${metrics.vrmRenderSuccessCount ?? 0}");
    expect(studioSource).toContain("failed ${metrics.vrmRenderFailureAttemptCount ?? 0}");
    expect(studioSource).toContain("coalesced ${metrics.vrmRenderCoalescedRequestCount ?? 0}");
    expect(studioSource).toContain("last ${metrics.vrmLastRenderDurationMs ?? 0}ms");
    expect(studioSource).toContain("max ${metrics.vrmMaxRenderDurationMs ?? 0}ms");
    expect(studioSource).toContain('last failure ${metrics.vrmLastRenderFailureCode || "none"}');
  });

  it("labels real PCM evidence in audio diagnostics", () => {
    expect(studioSource).toContain("audioSilenceGuard.evidenceSource");
    expect(studioSource).toContain("formatBroadcastPcmMeter(diagnostics.audio.audioGuard)");
    expect(studioSource).toContain("Audio silence");
  });

  it("shows current and retained native media continuity evidence", () => {
    expect(studioSource).toContain("nativeRuntimeContinuityMetricLabel");
    expect(studioSource).toContain("continuity ${continuity.status} incidents");
    expect(studioSource).toContain("continuity ${summary.nativeRuntime.continuityStatus} incidents");
    expect(studioSource).toContain("continuity ${run.nativeRuntime.continuityStatus} incidents");
  });

  it("shows and applies the active platform quality recommendation", () => {
    expect(setupSource).toContain("createPlatformQualityRecommendation(profile)");
    expect(setupSource).toContain("platform-quality-recommendation");
    expect(setupSource).toContain("applyPlatformQualityRecommendation(profile)");
    expect(setupSource).toContain("platformQualityRecommendation.changes.map");
    expect(setupSource).toContain("Apply ${platformQualityRecommendation.platformLabel} target");
  });
});
