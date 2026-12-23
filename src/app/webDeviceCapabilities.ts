import type { DeviceCapabilityReport } from "../domain/deviceQualityDiagnosis";

interface WebEnvironment {
  navigator?: { hardwareConcurrency?: unknown; deviceMemory?: unknown };
  document?: Pick<Document, "createElement">;
}

const webgl2Available = (env: WebEnvironment) => {
  try {
    if (!env.document) return null;
    const context = env.document.createElement("canvas").getContext("webgl2");
    if (!context) return false;
    try {
      context.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // Context creation already confirmed support. Explicit release is best effort.
    }
    return true;
  } catch {
    return null;
  }
};

export const collectWebDeviceCapabilities = async (env: WebEnvironment = globalThis): Promise<DeviceCapabilityReport> => {
  const cores = env.navigator?.hardwareConcurrency;
  const memory = env.navigator?.deviceMemory;
  return {
    source: "web", sampledAt: Date.now(),
    cpuCores: typeof cores === "number" && Number.isInteger(cores) && cores >= 1 && cores <= 64 ? cores : null,
    memoryGb: typeof memory === "number" && Number.isFinite(memory) && memory > 0 ? Math.min(memory, 8) : null,
    webgl2: env.navigator ? webgl2Available(env) : null,
    lowRamDevice: null, apiLevel: null, osMajorVersion: null, lowPowerMode: null, thermalState: "unknown"
  };
};
