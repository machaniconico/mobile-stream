import { fromByteArray, toByteArray } from "base64-js";
import {
  SINGLE_IMAGE_RIG_CANVAS_SIZE,
  validateSingleImageMaskPrior,
  type SingleImageMaskPrior,
  type SingleImageSegmentationBackend
} from "../domain/singleImageLayeredRigMaskPrior";
import { singleImageInputError } from "../domain/singleImageLayeredRigSegmentation";

export const MOBILE_ML_SEGMENTATION_MAX_MODEL_BYTES = 15 * 1024 * 1024;
export const MOBILE_ML_SEGMENTATION_MAX_INPUT_DIMENSION = 1024;
export const MOBILE_ML_SEGMENTATION_DEFAULT_TIMEOUT_MS = 5000;

interface MobileMlSegmentationManifestFields {
  version: string;
  modelId: string;
  sha256: string;
  maxBytes: number;
  inputWidth: number;
  inputHeight: number;
  preprocessingVersion: string;
  labelSchemaVersion: string;
  deliverySource: "on-demand-asset-pack" | "verified-https-cache";
}

export type MobileMlSegmentationModelManifest = MobileMlSegmentationManifestFields & (
  | {
    platform: "ios";
    format: "coreml-mlpackage";
    computeUnits?: "cpuAndNeuralEngine" | "all" | "cpuOnly";
    minOsVersion?: string;
  }
  | {
    platform: "android";
    format: "onnx-ort-mobile" | "tflite-litert";
    executionProvider?: "xnnpack" | "cpu";
    minApiLevel?: number;
  }
);

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const boundedText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max && value.trim().length > 0 && !CONTROL_CHARACTERS.test(value);
const positiveInteger = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= max;
const nonnegativeFinite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function validateMobileMlSegmentationModelManifest(value: unknown): MobileMlSegmentationModelManifest | null {
  if (!isRecord(value)) return null;
  const {
    version, modelId, sha256, maxBytes, inputWidth, inputHeight, preprocessingVersion, labelSchemaVersion,
    deliverySource, platform, format, computeUnits, minOsVersion, executionProvider, minApiLevel
  } = value;
  if (!boundedText(version, 64) || !boundedText(modelId, 64) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(modelId) || modelId.includes("..") ||
      typeof sha256 !== "string" || sha256.length !== 64 || !/^[a-f0-9]{64}$/.test(sha256) ||
      !positiveInteger(maxBytes, MOBILE_ML_SEGMENTATION_MAX_MODEL_BYTES) ||
      !positiveInteger(inputWidth, MOBILE_ML_SEGMENTATION_MAX_INPUT_DIMENSION) ||
      !positiveInteger(inputHeight, MOBILE_ML_SEGMENTATION_MAX_INPUT_DIMENSION) ||
      !boundedText(preprocessingVersion, 32) || !boundedText(labelSchemaVersion, 32) ||
      (deliverySource !== "on-demand-asset-pack" && deliverySource !== "verified-https-cache")) return null;

  const fields: MobileMlSegmentationManifestFields = {
    version, modelId, sha256, maxBytes, inputWidth, inputHeight, preprocessingVersion, labelSchemaVersion, deliverySource
  };
  if (platform === "ios" && format === "coreml-mlpackage") {
    if (computeUnits !== undefined && computeUnits !== "cpuAndNeuralEngine" && computeUnits !== "all" &&
        computeUnits !== "cpuOnly") return null;
    if (minOsVersion !== undefined && (typeof minOsVersion !== "string" ||
        CONTROL_CHARACTERS.test(minOsVersion) || !/^\d+(?:\.\d+){1,2}$/.test(minOsVersion))) return null;
    return { ...fields, platform, format,
      ...(computeUnits !== undefined ? { computeUnits } : {}),
      ...(minOsVersion !== undefined ? { minOsVersion } : {})
    };
  }
  if (platform === "android" && (format === "onnx-ort-mobile" || format === "tflite-litert")) {
    if (executionProvider !== undefined && executionProvider !== "xnnpack" && executionProvider !== "cpu") return null;
    if (minApiLevel !== undefined && (!positiveInteger(minApiLevel) || minApiLevel < 24)) return null;
    return { ...fields, platform, format,
      ...(executionProvider !== undefined ? { executionProvider } : {}),
      ...(minApiLevel !== undefined ? { minApiLevel } : {})
    };
  }
  return null;
}

export type MobileNativeSegmentationBackendId =
  | "ios-coreml"
  | "android-ort-xnnpack"
  | "android-ort-cpu"
  | "android-litert";

export interface MobileNativeSegmentationRequest {
  width: number;
  height: number;
  nativeImageHandle?: string;
  rgbaBase64?: string;
  manifest: MobileMlSegmentationModelManifest;
  timeoutMs: number;
  operationGeneration?: number;
}

export interface MobileNativeLayeredRigSegmentationBridge {
  predictForegroundPrior(request: MobileNativeSegmentationRequest): Promise<unknown>;
}

function isCanonicalBase64(value: unknown, bytes: number): value is string {
  if (typeof value !== "string" || value.length !== Math.ceil(bytes / 3) * 4) return false;
  const padding = (3 - bytes % 3) % 3;
  const dataEnd = value.length - padding;
  return value.slice(dataEnd) === "=".repeat(padding) && !/[^A-Za-z0-9+/]/.test(value.slice(0, dataEnd)) &&
    (padding === 0 || BASE64_ALPHABET.indexOf(value[dataEnd - 1]) % (padding === 1 ? 4 : 16) === 0);
}

interface NormalizedMobileNativePriorResponse {
  prior: SingleImageMaskPrior;
  backend: MobileNativeSegmentationBackendId;
  inferenceMs: number;
  peakMemoryDeltaBytes?: number;
}

export function normalizeMobileNativePriorResponse(
  raw: unknown, expectedWidth: number, expectedHeight: number
): NormalizedMobileNativePriorResponse | null {
  if (!isRecord(raw) || !positiveInteger(expectedWidth) || !positiveInteger(expectedHeight)) return null;
  const { space, width, height, foregroundProbBase64, partLabelsBase64, backend, inferenceMs, peakMemoryDeltaBytes } = raw;
  if (!positiveInteger(width) || !positiveInteger(height)) return null;
  if (space === "source") {
    if (width !== expectedWidth || height !== expectedHeight) return null;
  } else if (space !== "canvas" || width !== SINGLE_IMAGE_RIG_CANVAS_SIZE || height !== SINGLE_IMAGE_RIG_CANVAS_SIZE) {
    return null;
  }
  if (backend !== "ios-coreml" && backend !== "android-ort-xnnpack" &&
      backend !== "android-ort-cpu" && backend !== "android-litert") return null;
  if (!nonnegativeFinite(inferenceMs) || (peakMemoryDeltaBytes !== undefined && !nonnegativeFinite(peakMemoryDeltaBytes))) {
    return null;
  }
  const pixels = width * height;
  if (!positiveInteger(pixels) || !isCanonicalBase64(foregroundProbBase64, pixels) ||
      (partLabelsBase64 !== undefined && !isCanonicalBase64(partLabelsBase64, pixels))) return null;

  const prior = validateSingleImageMaskPrior({
    coordinateSpace: space,
    width,
    height,
    foregroundProb: toByteArray(foregroundProbBase64),
    ...(partLabelsBase64 !== undefined ? { partLabels: toByteArray(partLabelsBase64) } : {})
  }, expectedWidth, expectedHeight);
  return prior ? { prior, backend, inferenceMs,
    ...(peakMemoryDeltaBytes !== undefined ? { peakMemoryDeltaBytes } : {})
  } : null;
}

export type MobileNativeMlFallbackReason =
  | "disabled"
  | "bridge-unavailable"
  | "invalid-manifest"
  | "superseded"
  | "invalid-input"
  | "timeout"
  | "native-error"
  | "invalid-prior";

interface MobileNativeSegmentationBackendOptions {
  enabled: boolean;
  manifest?: MobileMlSegmentationModelManifest;
  bridge?: MobileNativeLayeredRigSegmentationBridge | null;
  timeoutMs?: number;
  nativeImageHandle?: string;
  rgbaBase64?: string;
  operationGeneration?: number;
  isCurrent?: () => boolean;
}

interface MobileNativeSegmentationBackend extends SingleImageSegmentationBackend {
  readonly id: "mobile-native-ml";
  lastBackend: MobileNativeSegmentationBackendId | null;
  lastInferenceMs?: number;
  lastPeakMemoryDeltaBytes?: number;
  lastFallbackReason?: MobileNativeMlFallbackReason;
}

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw Object.assign(new Error("Mobile segmentation cancelled"), { name: "AbortError" });
};

export function createMobileNativeSegmentationBackend({
  enabled, manifest, bridge, timeoutMs = MOBILE_ML_SEGMENTATION_DEFAULT_TIMEOUT_MS,
  nativeImageHandle, rgbaBase64, operationGeneration, isCurrent
}: MobileNativeSegmentationBackendOptions): MobileNativeSegmentationBackend {
  const fallback = (reason: MobileNativeMlFallbackReason) => {
    backend.lastFallbackReason = reason;
    return null;
  };
  const backend: MobileNativeSegmentationBackend = {
    id: "mobile-native-ml",
    lastBackend: null,
    async predict(input, { signal } = {}) {
      backend.lastBackend = null;
      backend.lastFallbackReason = undefined;
      backend.lastInferenceMs = undefined;
      backend.lastPeakMemoryDeltaBytes = undefined;
      throwIfAborted(signal);
      if (enabled !== true) return fallback("disabled");
      if (!bridge || typeof bridge.predictForegroundPrior !== "function") return fallback("bridge-unavailable");
      const model = validateMobileMlSegmentationModelManifest(manifest);
      if (!model) return fallback("invalid-manifest");
      if (isCurrent?.() === false) return fallback("superseded");
      if (singleImageInputError(input) || !positiveInteger(timeoutMs, 2_147_483_647)) return fallback("invalid-input");

      const { width, height, data } = input;
      const request: MobileNativeSegmentationRequest = {
        width, height, manifest: model, timeoutMs,
        ...(operationGeneration !== undefined ? { operationGeneration } : {})
      };
      if (typeof nativeImageHandle === "string" && nativeImageHandle.trim().length > 0) {
        request.nativeImageHandle = nativeImageHandle;
      } else if (rgbaBase64 !== undefined) {
        if (!isCanonicalBase64(rgbaBase64, data.length)) return fallback("invalid-input");
        request.rgbaBase64 = rgbaBase64;
      } else {
        request.rgbaBase64 = fromByteArray(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      }

      const timedOut = Symbol("mobile segmentation timeout");
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;
      let response: unknown;
      let nativeFailed = false;
      try {
        throwIfAborted(signal);
        const interruption = new Promise(resolve => {
          timer = setTimeout(() => resolve(timedOut), timeoutMs);
          if (signal) {
            onAbort = () => resolve(undefined);
            signal.addEventListener("abort", onAbort, { once: true });
          }
        });
        response = await Promise.race([bridge.predictForegroundPrior(request), interruption]);
      } catch {
        nativeFailed = true;
      } finally {
        clearTimeout(timer);
        if (onAbort) signal?.removeEventListener("abort", onAbort);
      }
      throwIfAborted(signal);
      if (isCurrent?.() === false) return fallback("superseded");
      if (nativeFailed) return fallback("native-error");
      if (response === timedOut) return fallback("timeout");
      const result = normalizeMobileNativePriorResponse(response, width, height);
      if (!result) return fallback("invalid-prior");
      backend.lastBackend = result.backend;
      backend.lastInferenceMs = result.inferenceMs;
      backend.lastPeakMemoryDeltaBytes = result.peakMemoryDeltaBytes;
      return result.prior;
    }
  };
  return backend;
}
