import {
  qualityProfiles, selectQualityPresetPreservingOrientation,
  type QualityProfile, type QualityEncoderSettings
} from "./profiles";

export type DeviceTier = "entry" | "standard" | "high" | "ultra";
export type DeviceCapabilitySource = "android" | "ios" | "web" | "mock";
export type DeviceThermalState = "nominal" | "fair" | "serious" | "critical" | "unknown";
export interface DeviceCapabilityReport {
  source: DeviceCapabilitySource;
  sampledAt: number;
  memoryGb: number | null;        // 0.5 刻み、0.5..64
  cpuCores: number | null;        // 整数 1..64
  lowRamDevice: boolean | null;
  apiLevel: number | null;        // android のみ
  osMajorVersion: number | null;  // ios のみ
  webgl2: boolean | null;         // web のみ
  lowPowerMode: boolean | null;
  thermalState: DeviceThermalState;
}

export type DeviceQualityReasonCode =
  | "memory-entry"
  | "memory-standard"
  | "memory-high"
  | "memory-ultra"
  | "memory-unknown"
  | "low-ram-device"
  | "cpu-limited"
  | "cpu-unknown"
  | "os-legacy"
  | "webgl2-unavailable"
  | "low-power-mode"
  | "thermal-elevated"
  | "encoder-verified"
  | "encoder-stepped-down"
  | "encoder-warning";

export type DeviceQualityDiagnosisTrigger = "initial" | "manual";
export type DeviceQualityDiagnosisFailureCode =
  | "capabilities-unavailable" | "insufficient-signals" | "probe-error"
  | "timeout" | "no-supported-preset" | "superseded";
export interface DeviceQualityDiagnosisResult {
  schemaVersion: 1;
  trigger: DeviceQualityDiagnosisTrigger;
  completedAt: number;
  capabilities: DeviceCapabilityReport;
  hardwareTier: DeviceTier;
  tier: DeviceTier;                       // 採用プリセットに対応するティア
  presetId: string;                       // 組み込み 5 id のいずれか
  quality: QualityProfile;                // 向きを保持、エンコーダ詳細キーなし
  encoderSettings: QualityEncoderSettings;            // 常に defaultQualityEncoderSettings と等値
  encoderSettingsPolicy: "defaults-required" | "defaults-recommended";
  videoProfileHint: "high" | null;
  probes: Array<{ presetId: string; outcome: "supported" | "warning" | "unsupported" }>;
  reasons: DeviceQualityReasonCode[];
}

export type DeviceQualityDiagnosisState =
  | { phase: "idle" }
  | { phase: "running"; trigger: DeviceQualityDiagnosisTrigger }
  | { phase: "completed"; result: DeviceQualityDiagnosisResult;
      applied: boolean; undone: boolean; previousQuality: QualityProfile | null }
  | { phase: "failed"; trigger: DeviceQualityDiagnosisTrigger;
      failure: DeviceQualityDiagnosisFailureCode };

const isInteger = (value: unknown): value is number => Number.isInteger(value);
const isFlag = (value: unknown): value is boolean | null => value === null || typeof value === "boolean";
const isThermalState = (value: unknown): value is DeviceThermalState =>
  value === "nominal" || value === "fair" || value === "serious" || value === "critical" || value === "unknown";

export const normalizeNativeDeviceCapabilities = (
  platform: "ios" | "android", value: unknown
): DeviceCapabilityReport | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const {
    schemaVersion, platform: source, sampledAt, totalMemoryBytes, cpuCoreCount,
    lowRamDevice, apiLevel, osMajorVersion, lowPowerMode, thermalState
  } = value as Record<string, unknown>;
  if (
    schemaVersion !== 1 || source !== platform ||
    typeof sampledAt !== "number" || !Number.isFinite(sampledAt) || sampledAt <= 0 ||
    typeof totalMemoryBytes !== "number" || !Number.isFinite(totalMemoryBytes) ||
    !isInteger(cpuCoreCount) || !isInteger(apiLevel) || !isInteger(osMajorVersion) ||
    !isFlag(lowRamDevice) || !isFlag(lowPowerMode) || !isThermalState(thermalState)
  ) return null;
  return {
    source: platform, sampledAt,
    memoryGb: totalMemoryBytes > 0 ? Math.min(64, Math.max(0.5, Math.round(totalMemoryBytes / 2 ** 29) / 2)) : null,
    cpuCores: cpuCoreCount >= 1 && cpuCoreCount <= 64 ? cpuCoreCount : null,
    lowRamDevice: platform === "android" ? lowRamDevice : null,
    apiLevel: platform === "android" && apiLevel > 0 ? apiLevel : null,
    osMajorVersion: platform === "ios" && osMajorVersion > 0 ? osMajorVersion : null,
    webgl2: null, lowPowerMode, thermalState
  };
};

const memoryTier = ({ memoryGb: m, source }: DeviceCapabilityReport): DeviceTier => {
  if (m === null) return source === "web" ? "high" : "standard";
  if (source === "web") return m <= 2 ? "entry" : m < 8 ? "standard" : "ultra";
  if (source === "ios") return m <= 1.5 ? "entry" : m <= 3 ? "standard" : m <= 4.5 ? "high" : "ultra";
  return m <= 3 ? "entry" : m <= 4.5 ? "standard" : m <= 6.5 ? "high" : "ultra";
};

const cpuCeiling = (source: DeviceCapabilitySource, cores: number): DeviceTier => {
  if (source === "web") return cores <= 2 ? "entry" : cores <= 4 ? "standard" : cores <= 7 ? "high" : "ultra";
  if (source === "ios") return cores <= 2 ? "standard" : cores <= 5 ? "high" : "ultra";
  return cores <= 4 ? "entry" : cores <= 7 ? "standard" : "ultra";
};

const tierRank = { entry: 0, standard: 1, high: 2, ultra: 3 };

export const classifyDeviceTier = (report: DeviceCapabilityReport) => {
  const { source, memoryGb, cpuCores, apiLevel, thermalState } = report;
  let tier = memoryTier(report);
  const reasons: DeviceQualityReasonCode[] = [memoryGb === null ? "memory-unknown" : `memory-${tier}`];
  const cap = (limit: DeviceTier, reason: DeviceQualityReasonCode) => {
    if (tierRank[limit] < tierRank[tier]) {
      tier = limit;
      reasons.push(reason);
    }
  };
  if (report.lowRamDevice) cap("entry", "low-ram-device");
  if (cpuCores === null) cap("standard", "cpu-unknown");
  else cap(cpuCeiling(source, cpuCores), "cpu-limited");
  if (source === "android" && apiLevel !== null && apiLevel < 29) cap("high", "os-legacy");
  if (source === "web" && report.webgl2 === false) cap("standard", "webgl2-unavailable");
  const hardwareTier = tier;
  if (report.lowPowerMode) cap("high", "low-power-mode");
  if (thermalState === "serious" || thermalState === "critical") cap("standard", "thermal-elevated");
  const missing = Number(memoryGb === null) + Number(cpuCores === null);
  const confidence = (["measured", "partial", "fallback"] as const)[missing];
  return { hardwareTier, tier, confidence, reasons };
};

const ladder = [
  ["quality-ultra", "ultra"],
  ["quality-sharp", "high"],
  ["quality-motion", "high"],
  ["quality-balanced", "standard"],
  ["quality-lightweight", "entry"]
] as const;

export const deviceQualityLadder = (current: QualityProfile, ceiling: DeviceTier, trigger: DeviceQualityDiagnosisTrigger) =>
  ladder.slice(ladder.findIndex(([, tier]) => tier === ceiling))
    .slice(0, trigger === "manual" ? 5 : 3)
    .map(([presetId, tier]) => {
      const preset = qualityProfiles.find((item) => item.id === presetId);
      if (!preset) throw new Error("Missing quality preset");
      return { presetId, tier, quality: selectQualityPresetPreservingOrientation(current, preset) };
    });
