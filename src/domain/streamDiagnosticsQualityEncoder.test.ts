import { describe, expect, it } from "vitest";
import {
  applyCustomQualitySettings,
  createDefaultStudioProfile,
  saveCustomQualityPreset,
  type StudioProfile
} from "./profiles";
import { createReadinessReport } from "./readiness";
import { createDefaultScene } from "./scene";
import {
  createStreamDiagnosticReport,
  createStreamDiagnostics,
  formatStreamDiagnosticReport,
  serializeStreamDiagnosticReport
} from "./streamDiagnostics";
import { initialStreamState } from "./streamState";

const DEFAULTS = {
  keyframeIntervalSec: 2,
  videoProfile: "baseline",
  bitrateMode: "cbr",
  audioSampleRateHz: 44100,
  audioChannels: 2
};
const ADVANCED = {
  keyframeIntervalSec: 4,
  videoProfile: "high",
  bitrateMode: "vbr",
  audioSampleRateHz: 48000,
  audioChannels: 1
} as const;

const advancedProfile = () => applyCustomQualitySettings(createDefaultStudioProfile(), ADVANCED);

const diagnosticsFor = (profile: StudioProfile) => {
  const scene = createDefaultScene();
  return createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), {
    state: { status: "idle" },
    health: initialStreamState.health
  });
};

const textFor = (profile: StudioProfile) =>
  formatStreamDiagnosticReport(createStreamDiagnosticReport(diagnosticsFor(profile)));

describe("stream diagnostics encoder settings", () => {
  it("DG-01 reports default encoder settings as applied", () => {
    const { quality } = diagnosticsFor(createDefaultStudioProfile());
    expect(quality.encoderSettings).toEqual(DEFAULTS);
    expect(quality.encoderSettingsApplied).toBe(true);
    expect(quality).toMatchObject({
      resolution: "1280x720",
      width: 1280,
      height: 720,
      fps: 30,
      targetVideoBitrateKbps: 3500,
      targetAudioBitrateKbps: 128,
      estimatedUploadKbps: 4535
    });
  });

  it("DG-02 reports non-default settings as not applied", () => {
    const { quality } = diagnosticsFor(advancedProfile());
    expect(quality.encoderSettings).toEqual(ADVANCED);
    expect(quality.encoderSettingsApplied).toBe(false);
  });

  it("DG-03 surfaces the readiness warning as a diagnostic check", () => {
    expect(diagnosticsFor(advancedProfile()).checks).toContainEqual(
      expect.objectContaining({ code: "readiness-quality-encoder-settings-not-applied", status: "warn" })
    );
  });

  it("DG-04 prints the default encoder line in the text report", () => {
    expect(textFor(createDefaultStudioProfile())).toContain(
      "- Encoder settings: keyframe 2 s / baseline / CBR / 44100 Hz / 2 ch / native applied"
    );
  });

  it("DG-05 prints the non-default encoder line in the text report", () => {
    expect(textFor(advancedProfile())).toContain(
      "- Encoder settings: keyframe 4 s / high / VBR / 48000 Hz / 1 ch / native defaults in use"
    );
  });

  it("DG-06 places the encoder line directly after the upload target line", () => {
    const lines = textFor(createDefaultStudioProfile()).split("\n");
    const index = lines.findIndex((line) => line.startsWith("- Upload target:"));
    expect(index).toBeGreaterThanOrEqual(0);
    expect(lines[index + 1]?.startsWith("- Encoder settings:")).toBe(true);
  });

  it("DG-07 never exports custom preset names", () => {
    const saved = saveCustomQualityPreset(createDefaultStudioProfile(), { name: "ZZPRESETSENTINEL" });
    if (!saved.ok) {
      throw new Error("Expected the preset to be saved");
    }
    const report = createStreamDiagnosticReport(diagnosticsFor(saved.profile));
    expect(formatStreamDiagnosticReport(report)).not.toContain("ZZPRESETSENTINEL");
    expect(serializeStreamDiagnosticReport(report)).not.toContain("ZZPRESETSENTINEL");
  });

  it("DG-08 keeps report version 2", () => {
    const report = createStreamDiagnosticReport(diagnosticsFor(createDefaultStudioProfile()));
    expect(report.app.reportVersion).toBe(2);
  });
});
