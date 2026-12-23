import {
  classifyDeviceTier, deviceQualityLadder, type DeviceCapabilityReport,
  type DeviceQualityDiagnosisFailureCode, type DeviceQualityDiagnosisResult, type DeviceQualityDiagnosisTrigger
} from "../domain/deviceQualityDiagnosis";
import {
  createCompletedEncoderCompatibility, EncoderCompatibilityTimeoutError, withEncoderCompatibilityTimeout,
  type NativeEncoderCompatibilityReport
} from "../domain/encoderCompatibility";
import { defaultQualityEncoderSettings, resolveQualityEncoderSettings, sparseEncoderSettings, type StudioProfile } from "../domain/profiles";

export interface DeviceQualityDiagnosisDeps {
  getCapabilities(): Promise<DeviceCapabilityReport | null>;
  inspect(profile: StudioProfile): Promise<NativeEncoderCompatibilityReport>;
  canContinue(): boolean;
  now(): number;
}
export type DeviceQualityDiagnosisOutcome =
  | { status: "completed"; result: DeviceQualityDiagnosisResult }
  | { status: "failed"; failure: DeviceQualityDiagnosisFailureCode };

export const deviceCapabilitiesTimeoutMs = 3_000;
export const deviceQualityProbeTimeoutMs = 8_000;
export const deviceQualityDiagnosisBudgetMs = 20_000;

const failed = (failure: DeviceQualityDiagnosisFailureCode): DeviceQualityDiagnosisOutcome =>
  ({ status: "failed", failure });

export const runDeviceQualityDiagnosis = async (
  deps: DeviceQualityDiagnosisDeps,
  { trigger, profile, enginePlatform }: {
    trigger: DeviceQualityDiagnosisTrigger;
    profile: StudioProfile;
    enginePlatform: "mock" | "ios" | "android";
  }
): Promise<DeviceQualityDiagnosisOutcome> => {
  try {
    if (!deps.canContinue()) return failed("superseded");
    const deadline = deps.now() + deviceQualityDiagnosisBudgetMs;
    let capabilities: DeviceCapabilityReport | null;
    try {
      capabilities = await withEncoderCompatibilityTimeout(deps.getCapabilities(), deviceCapabilitiesTimeoutMs);
    } catch {
      return failed("capabilities-unavailable");
    }
    if (!capabilities) return failed("capabilities-unavailable");
    const classification = classifyDeviceTier(capabilities);
    if (classification.confidence === "fallback") return failed("insufficient-signals");

    const { hardwareTier, reasons } = classification;
    const probes: DeviceQualityDiagnosisResult["probes"] = [];
    for (const { presetId, tier, quality } of deviceQualityLadder(profile.quality, classification.tier, trigger)) {
      if (!deps.canContinue()) return failed("superseded");
      const remaining = deadline - deps.now();
      if (remaining <= 0) return failed("timeout");
      if (Object.keys(sparseEncoderSettings(quality)).length) return failed("probe-error");
      const candidate = { ...profile, quality };
      const report = await withEncoderCompatibilityTimeout(
        deps.inspect(candidate), Math.min(remaining, deviceQualityProbeTimeoutMs)
      );
      const completedAt = deps.now();
      if (completedAt >= deadline) return failed("timeout");
      const outcome = createCompletedEncoderCompatibility(candidate, report).status;
      if (outcome !== "supported" && outcome !== "warning" && outcome !== "unsupported") return failed("probe-error");
      probes.push({ presetId, outcome });
      const upperTier = tier === "high" || tier === "ultra";
      if (outcome === "unsupported" || (outcome === "warning" && upperTier)) continue;

      reasons.push(outcome === "warning" ? "encoder-warning" : "encoder-verified");
      if (probes.length > 1) reasons.push("encoder-stepped-down");
      const android = enginePlatform === "android";
      const allowHigh = enginePlatform === "ios" || (android && profile.androidPublisherMode === "mediacodec");
      return {
        status: "completed",
        result: {
          schemaVersion: 1, trigger, completedAt, capabilities, hardwareTier, tier, presetId, quality,
          encoderSettings: resolveQualityEncoderSettings(quality, defaultQualityEncoderSettings),
          encoderSettingsPolicy: android && profile.androidPublisherMode === "rootencoder"
            ? "defaults-required" : "defaults-recommended",
          videoProfileHint: upperTier && allowHigh ? "high" : null,
          probes, reasons
        }
      };
    }
    return failed("no-supported-preset");
  } catch (error) {
    return failed(error instanceof EncoderCompatibilityTimeoutError ? "timeout" : "probe-error");
  }
};
