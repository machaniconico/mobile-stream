import type {
  SingleImageMaskPrior, SingleImageSegmentationBackend
} from "../domain/singleImageLayeredRigMaskPrior";
import {
  singleImageInputError, SINGLE_IMAGE_RIG_MAX_DECODED_PIXELS, SINGLE_IMAGE_RIG_MAX_DIMENSION,
  type SingleImageRigInput
} from "../domain/singleImageLayeredRigSegmentation";

type Rgb = readonly [number, number, number];
type Provider = "webgpu" | "wasm";

export interface WebOrtForegroundModelManifest {
  version: string;
  modelUrl: string;
  runtimeModuleUrl: string;
  wasmPaths?: string;
  sha256: string;
  maxBytes: number;
  inputWidth: number;
  inputHeight: number;
  inputName?: string;
  outputName?: string;
  mean?: Rgb;
  std?: Rgb;
}

interface OrtMatteTensor {
  data: unknown;
  dims: readonly number[];
}

export interface OrtWebSessionLike {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtMatteTensor>>;
  release?(): void | Promise<void>;
}

export interface OrtWebRuntimeLike {
  env: { wasm: { numThreads?: number; proxy?: boolean; wasmPaths?: string } };
  Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => unknown;
  InferenceSession: {
    create(bytes: Uint8Array, options: { executionProviders: Provider[] }): Promise<OrtWebSessionLike>;
  };
}

interface ModelDependencies {
  baseOrigin?: string;
  fetchImpl?: typeof fetch;
  cacheStorage?: CacheStorage | null;
}

export interface WebOrtForegroundMattingOptions extends ModelDependencies {
  enabled: boolean;
  manifest?: WebOrtForegroundModelManifest;
  preferWebGpu?: boolean;
  downloadTimeoutMs?: number;
  timeoutMs?: number;
  runtimeLoader?: (url: string) => Promise<OrtWebRuntimeLike>;
  hasWebGpu?: () => boolean;
}

const MODEL_CACHE = "web-layered-rig-ort-models-v1";
const MAX_MODEL_BYTES = 16 * 1024 * 1024;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 30_000;
const DEFAULT_INFERENCE_TIMEOUT_MS = 15_000;
const NORMALIZATION: Rgb = [0.5, 0.5, 0.5];
const SHA256_HEX = /^[0-9a-f]{64}$/;
const boundedInteger = (value: number, max: number) => Number.isSafeInteger(value) && value > 0 && value <= max;
const nonemptyText = (value: unknown) => typeof value === "string" && value.trim().length > 0;
const validRgb = (value: Rgb, validComponent: (component: number) => boolean) =>
  Array.isArray(value) && value.length === 3 && [value[0], value[1], value[2]].every(validComponent);

type FailureReason = "missing-manifest" | "invalid-manifest" | "invalid-asset-url" | "invalid-input"
  | "invalid-model-response" | "model-byte-limit" | "model-integrity-check-failed" | "model-fetch-failed"
  | "invalid-model-output" | "runtime-load-failed" | "inference-failed" | "timeout";

class MattingFailure extends Error {
  constructor(readonly reason: FailureReason) {
    super(reason);
  }
}

const isAbortError = (error: unknown) => typeof error === "object" && error !== null
  && "name" in error && error.name === "AbortError";

const callerAbortError = (signal: AbortSignal) =>
  isAbortError(signal.reason) ? signal.reason : new DOMException("Foreground matting cancelled", "AbortError");

async function withFailureReason<T>(operation: () => Promise<T>, reason: FailureReason): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof MattingFailure || isAbortError(error)) throw error;
    throw new MattingFailure(reason);
  }
}

function validateManifest(manifest: WebOrtForegroundModelManifest) {
  const mean = manifest.mean === undefined ? NORMALIZATION : manifest.mean;
  const std = manifest.std === undefined ? NORMALIZATION : manifest.std;
  if (!nonemptyText(manifest.version) || typeof manifest.sha256 !== "string" || !SHA256_HEX.test(manifest.sha256)
    || !boundedInteger(manifest.maxBytes, MAX_MODEL_BYTES)
    || !boundedInteger(manifest.inputWidth, 1024) || !boundedInteger(manifest.inputHeight, 1024)
    || (manifest.inputName !== undefined && !nonemptyText(manifest.inputName))
    || (manifest.outputName !== undefined && !nonemptyText(manifest.outputName))
    || !validRgb(mean, Number.isFinite) || !validRgb(std, component => Number.isFinite(component) && component > 0)
    || mean.some((component, i) => [0, 1].some(endpoint =>
      !Number.isFinite(Math.fround((endpoint - component) / std[i]))))) {
    throw new MattingFailure("invalid-manifest");
  }
}

export function assertSameOriginAssetUrl(url: string, baseOrigin?: string): string {
  try {
    const origin = new URL(baseOrigin ?? globalThis.location?.origin);
    if (typeof url !== "string" || !url || /[\u0000-\u0020\u007f\\]/u.test(url) || url.startsWith("//")
      || (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^https?:\/\/[^/]/i.test(url))) {
      throw new Error();
    }
    const asset = new URL(url, origin.origin);
    if (!["http:", "https:"].includes(asset.protocol) || asset.origin !== origin.origin
      || /^https?:\/\/[^/?#]*@/i.test(url) || url.includes("#")) {
      throw new Error();
    }
    return asset.href;
  } catch {
    throw new MattingFailure("invalid-asset-url");
  }
}

export async function verifyModelBytesSha256(bytes: Uint8Array, expectedHex: string): Promise<boolean> {
  if (typeof expectedHex !== "string" || !SHA256_HEX.test(expectedHex)) return false;
  const data = bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : Uint8Array.from(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return hex === expectedHex;
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(signal.reason);
    };
    operation.then(value => {
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    }, error => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

async function withPhaseTimeout<T>(operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number | undefined, defaultTimeoutMs: number, callerSignal?: AbortSignal): Promise<T> {
  if (callerSignal?.aborted) throw callerAbortError(callerSignal);
  const controller = new AbortController();
  const cancel = () => {
    if (callerSignal) controller.abort(callerAbortError(callerSignal));
  };
  callerSignal?.addEventListener("abort", cancel, { once: true });
  const duration = timeoutMs !== undefined && boundedInteger(timeoutMs, 2_147_483_647)
    ? timeoutMs : defaultTimeoutMs;
  const timer = setTimeout(() => controller.abort(new MattingFailure("timeout")), duration);
  try {
    return await abortable(operation(controller.signal), controller.signal);
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", cancel);
  }
}

async function readVerifiedResponse(response: Response, url: string, manifest: WebOrtForegroundModelManifest,
  signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const declared = response.headers.get("content-length");
  const body = response.body;
  if (!response.ok || response.redirected || (response.url && response.url !== url) || !body) {
    void body?.cancel().catch(() => undefined);
    throw new MattingFailure("invalid-model-response");
  }
  if (declared !== null && (!/^\d+$/.test(declared) || !boundedInteger(Number(declared), manifest.maxBytes))) {
    void body.cancel().catch(() => undefined);
    throw new MattingFailure("model-byte-limit");
  }
  const reader = body.getReader();
  let buffer = new Uint8Array(Math.min(64 * 1024, manifest.maxBytes));
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      const nextLength = length + value.byteLength;
      if (nextLength > manifest.maxBytes) throw new MattingFailure("model-byte-limit");
      if (nextLength > buffer.length) {
        const grown = new Uint8Array(Math.min(manifest.maxBytes, Math.max(nextLength, 2 * buffer.length)));
        grown.set(buffer.subarray(0, length));
        buffer = grown;
      }
      buffer.set(value, length);
      length = nextLength;
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = buffer.length === length ? buffer : buffer.slice(0, length);
  if (length === 0 || !await abortable(verifyModelBytesSha256(bytes, manifest.sha256), signal)) {
    throw new MattingFailure("model-integrity-check-failed");
  }
  return bytes;
}

async function cacheOperation<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  signal.throwIfAborted();
  try {
    return await abortable(operation(), signal);
  } catch {
    signal.throwIfAborted();
  }
}

export async function loadVerifiedModelBytes(manifest: WebOrtForegroundModelManifest,
  { baseOrigin, fetchImpl = (...args) => globalThis.fetch(...args), cacheStorage }: ModelDependencies,
  signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  signal.throwIfAborted();
  validateManifest(manifest);
  const url = assertSameOriginAssetUrl(manifest.modelUrl, baseOrigin);
  const cache = await cacheOperation(async () => {
    const storage = cacheStorage === undefined ? globalThis.caches : cacheStorage;
    return storage?.open(MODEL_CACHE);
  }, signal);
  if (cache) {
    const cached = await cacheOperation(() => cache.match(url), signal);
    if (cached) {
      try {
        return await readVerifiedResponse(cached, url, manifest, signal);
      } catch {
        await cacheOperation(() => cache.delete(url), signal);
      }
    }
  }
  signal.throwIfAborted();
  const bytes = await withFailureReason(async () => {
    const response = await abortable(fetchImpl(url, { signal, redirect: "error", cache: "no-store" }), signal);
    return readVerifiedResponse(response, url, manifest, signal);
  }, "model-fetch-failed");
  if (cache) await cacheOperation(() => cache.put(url, new Response(bytes)), signal);
  return bytes;
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));

function sampleBilinear(x: number, y: number, width: number, height: number, sample: (index: number) => number) {
  x = clamp(x, width - 1);
  y = clamp(y, height - 1);
  const left = Math.floor(x), top = Math.floor(y);
  const right = Math.min(left + 1, width - 1), bottom = Math.min(top + 1, height - 1);
  const dx = x - left, dy = y - top;
  const upper = sample(top * width + left) * (1 - dx) + sample(top * width + right) * dx;
  const lower = sample(bottom * width + left) * (1 - dx) + sample(bottom * width + right) * dx;
  return upper * (1 - dy) + lower * dy;
}

export function preprocessRgbaToNchw(image: SingleImageRigInput, width: number, height: number,
  mean: Rgb = NORMALIZATION, std: Rgb = NORMALIZATION): Float32Array {
  const planeLength = width * height;
  const output = new Float32Array(3 * planeLength);
  for (let channel = 0; channel < 3; channel++) {
    const sample = (index: number) => image.data[4 * index + channel] * image.data[4 * index + 3] / (255 * 255);
    for (let y = 0; y < height; y++) {
      const sourceY = (y + 0.5) * image.height / height - 0.5;
      for (let x = 0; x < width; x++) {
        const sourceX = (x + 0.5) * image.width / width - 0.5;
        const rgb = sampleBilinear(sourceX, sourceY, image.width, image.height, sample);
        output[channel * planeLength + y * width + x] = (rgb - mean[channel]) / std[channel];
      }
    }
  }
  return output;
}

export function postprocessMatteToMaskPrior(outputData: Float32Array | Uint8Array,
  outWidth: number, outHeight: number, srcWidth: number, srcHeight: number): SingleImageMaskPrior | null {
  if (![outWidth, outHeight].every(value => boundedInteger(value, Number.MAX_SAFE_INTEGER))
    || ![srcWidth, srcHeight].every(value => boundedInteger(value, SINGLE_IMAGE_RIG_MAX_DIMENSION))
    || srcWidth * srcHeight > SINGLE_IMAGE_RIG_MAX_DECODED_PIXELS
    || outputData.length !== outWidth * outHeight || !outputData.every(Number.isFinite)) return null;
  const foregroundProb = new Float32Array(srcWidth * srcHeight);
  const divisor = outputData instanceof Uint8Array ? 255 : 1;
  const sample = (index: number) => clamp(outputData[index] / divisor, 1);
  const prior: SingleImageMaskPrior = { coordinateSpace: "source", width: srcWidth, height: srcHeight, foregroundProb };
  if (outWidth === srcWidth && outHeight === srcHeight) {
    for (let i = 0; i < foregroundProb.length; i++) foregroundProb[i] = sample(i);
    return prior;
  }
  for (let y = 0; y < srcHeight; y++) {
    const sourceY = (y + 0.5) * outHeight / srcHeight - 0.5;
    for (let x = 0; x < srcWidth; x++) {
      const sourceX = (x + 0.5) * outWidth / srcWidth - 0.5;
      foregroundProb[y * srcWidth + x] = sampleBilinear(sourceX, sourceY, outWidth, outHeight, sample);
    }
  }
  return prior;
}

async function loadRuntime(url: string): Promise<OrtWebRuntimeLike> {
  return import(/* @vite-ignore */ url);
}

async function predictWithProvider(runtime: OrtWebRuntimeLike, bytes: Uint8Array, feeds: Record<string, unknown>,
  outputName: string, input: SingleImageRigInput, provider: Provider, signal: AbortSignal) {
  const session = await runtime.InferenceSession.create(bytes, { executionProviders: [provider] });
  try {
    signal.throwIfAborted();
    const outputs = await abortable(session.run(feeds), signal);
    const output = Object.hasOwn(outputs, outputName) ? outputs[outputName] : undefined;
    if (output && (output.data instanceof Float32Array || output.data instanceof Uint8Array)
      && output.dims.length >= 2 && output.dims.slice(0, -2).every(size => size === 1)) {
      const prior = postprocessMatteToMaskPrior(output.data, output.dims.at(-1)!, output.dims.at(-2)!,
        input.width, input.height);
      if (prior) return prior;
    }
    throw new MattingFailure("invalid-model-output");
  } finally {
    try {
      await session.release?.();
    } catch {
      // Keep the inference result or failure if the runtime fails to dispose the session.
    }
  }
}

interface WebOrtForegroundMattingBackend extends SingleImageSegmentationBackend {
  lastProvider: Provider | null;
  lastFallbackReason?: string;
}

export function createWebOrtForegroundMattingBackend(options: WebOrtForegroundMattingOptions): WebOrtForegroundMattingBackend {
  async function predict(input: SingleImageRigInput, callerSignal: AbortSignal | undefined) {
    const { manifest, baseOrigin, preferWebGpu = true, runtimeLoader = loadRuntime,
      hasWebGpu = () => !!(globalThis.navigator && "gpu" in globalThis.navigator && globalThis.navigator.gpu) } = options;
    if (!manifest) throw new MattingFailure("missing-manifest");
    if (singleImageInputError(input)) throw new MattingFailure("invalid-input");
    validateManifest(manifest);
    const runtimeUrl = assertSameOriginAssetUrl(manifest.runtimeModuleUrl, baseOrigin);
    const wasmPaths = manifest.wasmPaths === undefined ? undefined : assertSameOriginAssetUrl(manifest.wasmPaths, baseOrigin);
    const bytes = await withPhaseTimeout(signal => loadVerifiedModelBytes(manifest, options, signal),
      options.downloadTimeoutMs, DEFAULT_DOWNLOAD_TIMEOUT_MS, callerSignal);
    return withPhaseTimeout(async signal => {
      const runtime = await withFailureReason(() => runtimeLoader(runtimeUrl), "runtime-load-failed");
      signal.throwIfAborted();
      runtime.env.wasm.numThreads = 1;
      runtime.env.wasm.proxy = false;
      if (wasmPaths !== undefined) runtime.env.wasm.wasmPaths = wasmPaths;
      const data = preprocessRgbaToNchw(input, manifest.inputWidth, manifest.inputHeight, manifest.mean, manifest.std);
      const tensor = new runtime.Tensor("float32", data, [1, 3, manifest.inputHeight, manifest.inputWidth]);
      const feeds = { [manifest.inputName ?? "input"]: tensor };
      const outputName = manifest.outputName ?? "output";
      if (preferWebGpu && hasWebGpu()) {
        try {
          const prior = await predictWithProvider(runtime, bytes, feeds, outputName, input, "webgpu", signal);
          return { prior, provider: "webgpu" as const };
        } catch (error) {
          signal.throwIfAborted();
          if (isAbortError(error)) throw error;
        }
      }
      const prior = await predictWithProvider(runtime, bytes, feeds, outputName, input, "wasm", signal);
      return { prior, provider: "wasm" as const };
    }, options.timeoutMs, DEFAULT_INFERENCE_TIMEOUT_MS, callerSignal);
  }

  const backend: WebOrtForegroundMattingBackend = {
    id: "ort",
    lastProvider: null,
    async predict(input, { signal } = {}) {
      if (signal?.aborted) throw callerAbortError(signal);
      backend.lastProvider = null;
      backend.lastFallbackReason = undefined;
      if (!options.enabled) return null;

      try {
        const { prior, provider } = await predict(input, signal);
        if (signal?.aborted) throw callerAbortError(signal);
        backend.lastProvider = provider;
        return prior;
      } catch (error) {
        if (signal?.aborted) throw callerAbortError(signal);
        if (isAbortError(error)) throw error;
        backend.lastFallbackReason = error instanceof MattingFailure ? error.reason : "inference-failed";
        return null;
      }
    }
  };
  return backend;
}
