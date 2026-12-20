import { fromByteArray } from "base64-js";
import { NativeModules } from "react-native";
import { LAYERED_RIG_PACKAGE_ID_PATTERN, resolveLayeredRigRuntimeOptions } from "../domain/layeredRigSource";
import {
  invalidLayeredRigResult,
  normalizePreparedLayeredRigPackage,
  validateGeneratedLayeredRigZip,
  validateLayeredRigIllustration,
  type LayeredRigIllustration
} from "./layeredRigAssetWorkflow";
import type {
  MobileNativeLayeredRigSegmentationBridge,
  MobileNativeSegmentationRequest
} from "./mobileLayeredRigMlSegmentationBridge";

// Thin wrapper around the native layered-rig package entry points (PR 6 SPEC §5.1).
// Both platforms expose them on LiveCasterSceneStore; the feature flag comes from the
// LiveCasterNative constants. Native rejections are passed through untouched so the
// workflow can classify them (SPEC §5.2).

export interface PreparedLayeredRigPackage {
  packageId: string;
  packageHash: string;
}

interface LayeredRigSceneStoreModule {
  pickLayeredRigPackage?(retainPackageIds: string[]): Promise<unknown>;
  pickLayeredRigZipPackage?(retainPackageIds: string[]): Promise<unknown>;
  pickLayeredRigIllustration?(): Promise<unknown>;
  predictLayeredRigForegroundPrior?(requestJson: string): Promise<unknown>;
  stageGeneratedLayeredRigZip?(zipBase64: string, retainPackageIds: string[]): Promise<unknown>;
  prepareLayeredRigPackage?(sourceUri: string, retainPackageIds: string[]): Promise<unknown>;
  discardLayeredRigPackage?(packageId: string): Promise<unknown>;
}

const UNAVAILABLE_CODE = "layered_rig_import_unavailable";
const PUBLISHED_PACKAGE_ID_PATTERN = /^rig-[A-Za-z0-9_-]{0,92}$/;

const sceneStoreModule = (): LayeredRigSceneStoreModule | undefined => {
  const candidate: unknown = (NativeModules as Record<string, unknown> | undefined)?.LiveCasterSceneStore;
  return typeof candidate === "object" && candidate !== null ? (candidate as LayeredRigSceneStoreModule) : undefined;
};

const unavailableError = (): Error & { code: string } =>
  Object.assign(new Error("Layered rig import is unavailable"), { code: UNAVAILABLE_CODE });

const sanitizeRetainPackageIds = (retainPackageIds: readonly string[]): string[] => {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const id of retainPackageIds) {
    if (typeof id !== "string" || !LAYERED_RIG_PACKAGE_ID_PATTERN.test(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    ids.push(id);
  }
  return ids;
};

export const isMobileLayeredRigEnabled = (): boolean =>
  resolveLayeredRigRuntimeOptions((NativeModules as Record<string, unknown> | undefined)?.LiveCasterNative).enabled === true;

export const isLayeredRigImportSupported = (): boolean => {
  if (!isMobileLayeredRigEnabled()) {
    return false;
  }
  const store = sceneStoreModule();
  return typeof store?.pickLayeredRigPackage === "function" && typeof store.discardLayeredRigPackage === "function";
};

export const isLayeredRigZipImportSupported = (): boolean => {
  if (!isMobileLayeredRigEnabled()) {
    return false;
  }
  const store = sceneStoreModule();
  return typeof store?.pickLayeredRigZipPackage === "function" && typeof store.discardLayeredRigPackage === "function";
};

export const isLayeredRigGenerationSupported = (): boolean => {
  if (!isMobileLayeredRigEnabled()) return false;
  const store = sceneStoreModule();
  return typeof store?.pickLayeredRigIllustration === "function" &&
    typeof store.stageGeneratedLayeredRigZip === "function" && typeof store.discardLayeredRigPackage === "function";
};

const requireLayeredRigGenerationEnabled = (): void => {
  if (!isMobileLayeredRigEnabled()) {
    throw Object.assign(new Error("Layered rig is disabled"), { code: "layered_rig_feature_disabled" });
  }
};

export const predictLayeredRigForegroundPrior = async (request: MobileNativeSegmentationRequest): Promise<unknown> => {
  requireLayeredRigGenerationEnabled();
  const store = sceneStoreModule();
  if (typeof store?.predictLayeredRigForegroundPrior !== "function") {
    throw Object.assign(new Error("Layered rig ML segmentation is unavailable"), {
      code: "layered_rig_ml_segmentation_unavailable"
    });
  }
  const result = await store.predictLayeredRigForegroundPrior(JSON.stringify(request));
  return typeof result === "string" ? JSON.parse(result) : result;
};

export const createNativeLayeredRigMlSegmentationBridge = (): MobileNativeLayeredRigSegmentationBridge | null =>
  isMobileLayeredRigEnabled() && typeof sceneStoreModule()?.predictLayeredRigForegroundPrior === "function"
    ? { predictForegroundPrior: predictLayeredRigForegroundPrior }
    : null;

export const pickLayeredRigIllustration = async (): Promise<LayeredRigIllustration | null> => {
  requireLayeredRigGenerationEnabled();
  const store = sceneStoreModule();
  if (typeof store?.pickLayeredRigIllustration !== "function") throw unavailableError();
  const result = await store.pickLayeredRigIllustration();
  return result === null ? null : validateLayeredRigIllustration(result);
};

export const stageGeneratedLayeredRigZip = async (
  zipBytes: Uint8Array,
  retainPackageIds: readonly string[]
): Promise<PreparedLayeredRigPackage> => {
  requireLayeredRigGenerationEnabled();
  const store = sceneStoreModule();
  if (typeof store?.stageGeneratedLayeredRigZip !== "function") throw unavailableError();
  validateGeneratedLayeredRigZip(zipBytes);
  const result = normalizePreparedLayeredRigPackage(
    await store.stageGeneratedLayeredRigZip(fromByteArray(zipBytes), sanitizeRetainPackageIds(retainPackageIds))
  );
  if (!result) throw invalidLayeredRigResult();
  return result;
};

export const pickLayeredRigPackage = async (retainPackageIds: readonly string[]): Promise<unknown> => {
  const store = sceneStoreModule();
  if (typeof store?.pickLayeredRigPackage !== "function") {
    throw unavailableError();
  }
  return store.pickLayeredRigPackage(sanitizeRetainPackageIds(retainPackageIds));
};

export const pickLayeredRigZipPackage = async (retainPackageIds: readonly string[]): Promise<unknown> => {
  const store = sceneStoreModule();
  if (typeof store?.pickLayeredRigZipPackage !== "function") {
    throw unavailableError();
  }
  return store.pickLayeredRigZipPackage(sanitizeRetainPackageIds(retainPackageIds));
};

export const prepareLayeredRigPackage = async (sourceUri: string, retainPackageIds: readonly string[]): Promise<unknown> => {
  const store = sceneStoreModule();
  if (typeof store?.prepareLayeredRigPackage !== "function") {
    throw unavailableError();
  }
  return store.prepareLayeredRigPackage(sourceUri.trim(), sanitizeRetainPackageIds(retainPackageIds));
};

export const discardLayeredRigPackage = async (packageId: string): Promise<boolean> => {
  if (typeof packageId !== "string" || !PUBLISHED_PACKAGE_ID_PATTERN.test(packageId)) {
    return false;
  }
  const store = sceneStoreModule();
  if (typeof store?.discardLayeredRigPackage !== "function") {
    return false;
  }
  try {
    return (await store.discardLayeredRigPackage(packageId)) === true;
  } catch {
    return false;
  }
};
