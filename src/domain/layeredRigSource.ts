import type { LayeredRigSource, RenderGraphRuntime, SceneCollection, SceneDocument } from "./scene";

// Layered-rig scene source contract (PR 5 SPEC §2). Only type imports from scene.ts so the
// module graph stays acyclic at runtime.

export const LAYERED_RIG_PACKAGE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
export const LAYERED_RIG_PACKAGE_HASH_PATTERN = /^[0-9a-f]{64}$/;
export const LAYERED_RIG_ANDROID_PACKAGES_DIRECTORY_NAME = "layered-rig-packages";
export const LAYERED_RIG_POSE_KEYS = [
  "headYaw",
  "headPitch",
  "headRoll",
  "mouthOpen",
  "blink",
  "blinkL",
  "blinkR",
  "breathing"
] as const;
export const LAYERED_RIG_SOURCE_DEFAULT_ENABLED = false;

const ANDROID_PACKAGES_ROOT_MAX_LENGTH = 900;

export interface LayeredRigRuntimeOptions {
  enabled?: boolean;
  androidPackagesRoot?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const finiteOr = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const clampTo = (value: unknown, min: number, max: number): number => Math.max(min, Math.min(max, finiteOr(value, 0)));

export const normalizeLayeredRigPackageId = (value: unknown): string =>
  typeof value === "string" && LAYERED_RIG_PACKAGE_ID_PATTERN.test(value) ? value : "";

export const normalizeLayeredRigPackageHash = (value: unknown): string =>
  typeof value === "string" && LAYERED_RIG_PACKAGE_HASH_PATTERN.test(value) ? value : "";

export const normalizeLayeredRigAndroidPackagesRoot = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  if (value.length < 1 || value.length > ANDROID_PACKAGES_ROOT_MAX_LENGTH) {
    return null;
  }
  if (!value.startsWith("/") || value.endsWith("/") || value.includes("\u0000")) {
    return null;
  }
  const segments = value.slice(1).split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return null;
  }
  return segments[segments.length - 1] === LAYERED_RIG_ANDROID_PACKAGES_DIRECTORY_NAME ? value : null;
};

export const isLayeredRigEnabled = (runtime: Pick<RenderGraphRuntime, "layeredRig"> | undefined): boolean => {
  const enabled = runtime?.layeredRig?.enabled;
  return enabled === undefined ? LAYERED_RIG_SOURCE_DEFAULT_ENABLED : enabled === true;
};

export const resolveLayeredRigRuntimeOptions = (nativeConstants: unknown): LayeredRigRuntimeOptions => {
  if (!isRecord(nativeConstants)) {
    return { enabled: false };
  }
  const options: LayeredRigRuntimeOptions = { enabled: nativeConstants.layeredRigEnabled === true };
  const androidPackagesRoot = normalizeLayeredRigAndroidPackagesRoot(nativeConstants.layeredRigPackagesRoot);
  if (androidPackagesRoot !== null) {
    options.androidPackagesRoot = androidPackagesRoot;
  }
  return options;
};

export const withLayeredRigRuntime = (runtime: RenderGraphRuntime | undefined, nativeConstants: unknown): RenderGraphRuntime => {
  const base = runtime ?? {};
  if (base.layeredRig) {
    return base;
  }
  return { ...base, layeredRig: resolveLayeredRigRuntimeOptions(nativeConstants) };
};

export const createLayeredRigNodePayload = (
  source: LayeredRigSource,
  target: "ios" | "android",
  options: LayeredRigRuntimeOptions | undefined
): Record<string, string | number> | null => {
  if (!source.visible || !isLayeredRigEnabled({ layeredRig: options })) {
    return null;
  }
  const packageId = normalizeLayeredRigPackageId(source.packageId);
  if (packageId === "") {
    return null;
  }
  let packageDirectory = packageId;
  if (target === "android") {
    const root = normalizeLayeredRigAndroidPackagesRoot(options?.androidPackagesRoot);
    if (root === null) {
      return null;
    }
    packageDirectory = `${root}/${packageId}`;
  }

  const payload: Record<string, string | number> = { packageDirectory };
  const packageHash = normalizeLayeredRigPackageHash(source.packageHash);
  if (packageHash !== "") {
    payload.packageHash = packageHash;
  }
  const motion = source.motion;
  payload.headYaw = clampTo(motion?.headYaw, -1, 1);
  payload.headPitch = clampTo(motion?.headPitch, -1, 1);
  payload.headRoll = clampTo(motion?.headRoll, -1, 1);
  payload.mouthOpen = clampTo(source.mouthOpen, 0, 1);
  payload.blink = clampTo(source.blink, 0, 1);
  if (typeof source.blinkL === "number" && Number.isFinite(source.blinkL)) {
    payload.blinkL = clampTo(source.blinkL, 0, 1);
  }
  if (typeof source.blinkR === "number" && Number.isFinite(source.blinkR)) {
    payload.blinkR = clampTo(source.blinkR, 0, 1);
  }
  payload.breathing = clampTo(source.breathingAmplitude, 0, 1);
  return payload;
};

export const collectLayeredRigPackageIds = (value: SceneCollection | SceneDocument): string[] => {
  const scenes: SceneDocument[] = "scenes" in value && Array.isArray(value.scenes) ? value.scenes : [value as SceneDocument];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const scene of scenes) {
    for (const source of scene.sources ?? []) {
      if (source.kind !== "layered-rig" || source.packageId === "" || seen.has(source.packageId)) {
        continue;
      }
      seen.add(source.packageId);
      ids.push(source.packageId);
    }
  }
  return ids;
};
