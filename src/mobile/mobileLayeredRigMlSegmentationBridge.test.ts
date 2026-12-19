import { fromByteArray } from "base64-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateLayeredRigPackage } from "../domain/layeredRigPackageContract";
import { portrait } from "../domain/singleImageLayeredRigFixture";
import { generateLayeredRigFromSingleImage as generate } from "../domain/singleImageLayeredRigGenerator";
import {
  createMobileNativeSegmentationBackend as createBackend,
  normalizeMobileNativePriorResponse as normalizePrior,
  validateMobileMlSegmentationModelManifest as validateManifest,
  type MobileMlSegmentationModelManifest,
  type MobileNativeSegmentationRequest
} from "./mobileLayeredRigMlSegmentationBridge";

const manifest: MobileMlSegmentationModelManifest = {
  platform: "ios", format: "coreml-mlpackage", computeUnits: "cpuAndNeuralEngine", minOsVersion: "17.0.1",
  version: "v1", modelId: "portrait-matte_v1", sha256: "a".repeat(64), maxBytes: 15 * 1024 * 1024,
  inputWidth: 1024, inputHeight: 256, preprocessingVersion: "v1", labelSchemaVersion: "v1",
  deliverySource: "on-demand-asset-pack"
};
const androidManifest = {
  ...manifest, computeUnits: undefined, minOsVersion: undefined, platform: "android", format: "onnx-ort-mobile",
  executionProvider: "xnnpack", minApiLevel: 24, deliverySource: "verified-https-cache"
};
const image = { width: 2, height: 1, data: Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 0) };
const response = {
  space: "source", width: 2, height: 1, foregroundProbBase64: "/wA=", partLabelsBase64: "/wE=",
  backend: "ios-coreml", inferenceMs: 2.5, peakMemoryDeltaBytes: 32768
};
const normalized = {
  prior: { coordinateSpace: "source", width: 2, height: 1, foregroundProb: Uint8Array.of(255, 0),
    partLabels: Uint8Array.of(255, 1) },
  backend: "ios-coreml", inferenceMs: 2.5, peakMemoryDeltaBytes: 32768
};

function mockBridge() {
  const predictForegroundPrior = vi.fn<(request: MobileNativeSegmentationRequest) => Promise<unknown>>()
    .mockResolvedValue(response);
  return { predictForegroundPrior };
}

function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(fulfill => { resolve = fulfill; });
  return { promise, resolve };
}

describe("mobile segmentation manifest", () => {
  it("accepts iOS and Android model variants", () => {
    expect(validateManifest(manifest)).toStrictEqual(manifest);
    const { computeUnits, minOsVersion, ...expected } = androidManifest;
    expect(validateManifest(androidManifest)).toStrictEqual(expected);
    const litert = { ...expected, format: "tflite-litert", executionProvider: "cpu" };
    expect(validateManifest(litert)).toStrictEqual(litert);
  });

  it("rejects invalid discriminants, model metadata, dimensions and size limits", () => {
    for (const invalid of [null, [], {}, ...[
      { platform: "web" }, { format: "onnx-ort-mobile" }, { computeUnits: "gpu" },
      { minOsVersion: "17" }, { minOsVersion: "17.0\n" }, { minOsVersion: "17.0.1.2" },
      { modelId: "../matte" }, { modelId: "a..b" }, { modelId: "a/b" }, { modelId: "-matte" },
      { modelId: "a".repeat(65) }, { version: "" }, { version: "v".repeat(65) }, { version: "v\u007f1" },
      { sha256: "A".repeat(64) }, { sha256: "a".repeat(63) }, { maxBytes: manifest.maxBytes + 1 },
      { maxBytes: 0 }, { inputWidth: 1025 }, { inputHeight: 2.5 }, { inputHeight: "256" },
      { preprocessingVersion: " " }, { labelSchemaVersion: "v".repeat(33) }, { deliverySource: "file" }
    ].map(patch => ({ ...manifest, ...patch }))]) {
      expect(validateManifest(invalid)).toBeNull();
    }
    for (const patch of [{ format: "coreml-mlpackage" }, { executionProvider: "gpu" }, { minApiLevel: 23 },
      { minApiLevel: 24.5 }, { minApiLevel: Number.MAX_SAFE_INTEGER + 1 }]) {
      expect(validateManifest({ ...androidManifest, ...patch })).toBeNull();
    }
  });
});

describe("mobile segmentation prior normalization", () => {
  it("decodes source and 768-square canvas planes via the domain prior contract", () => {
    expect(normalizePrior(response, 2, 1)).toStrictEqual(normalized);
    const canvas = new Uint8Array(768 ** 2);
    for (const backend of ["android-ort-xnnpack", "android-ort-cpu", "android-litert"]) {
      expect(normalizePrior({
        space: "canvas", width: 768, height: 768, foregroundProbBase64: fromByteArray(canvas),
        backend, inferenceMs: 0
      }, 2, 1)).toStrictEqual({
        prior: { coordinateSpace: "canvas", width: 768, height: 768, foregroundProb: canvas },
        backend, inferenceMs: 0
      });
    }
  });

  it("rejects malformed planes, labels, coordinate spaces and telemetry", () => {
    for (const patch of [
      { width: 1 }, { height: 0 }, { height: "1" }, { width: 768, height: 767, space: "canvas" },
      { space: "model" }, { foregroundProbBase64: "_wA=" }, { foregroundProbBase64: "/wB=" },
      { foregroundProbBase64: "/wA" }, { foregroundProbBase64: "/w==" }, { foregroundProbBase64: "/w==/w==" },
      { foregroundProbBase64: "/wA\n" }, { partLabelsBase64: null }, { partLabelsBase64: "/w==" },
      { partLabelsBase64: fromByteArray(Uint8Array.of(254, 0)) }, { backend: "native" },
      { inferenceMs: -1 }, { inferenceMs: NaN }, { inferenceMs: "1" },
      { peakMemoryDeltaBytes: -1 }, { peakMemoryDeltaBytes: Infinity }
    ]) {
      expect(normalizePrior({ ...response, ...patch }, 2, 1)).toBeNull();
    }
    expect(normalizePrior(response, 1, 1)).toBeNull();
    expect(normalizePrior({}, 2, 1)).toBeNull();
  });
});

describe("mobile native segmentation backend", () => {
  afterEach(() => vi.useRealTimers());

  it("prefers a native handle and exposes only normalized telemetry", async () => {
    const bridge = mockBridge();
    const backend = createBackend({ enabled: true, manifest, bridge, nativeImageHandle: "picked-image",
      rgbaBase64: "AQID/wQFBgA=", operationGeneration: 7 });
    await expect(backend.predict(image)).resolves.toStrictEqual(normalized.prior);
    expect(bridge.predictForegroundPrior.mock.calls).toStrictEqual([[{
      width: 2, height: 1, manifest, nativeImageHandle: "picked-image", operationGeneration: 7, timeoutMs: 5000
    }]]);
    expect(backend).toMatchObject({
      id: "mobile-native-ml", lastBackend: "ios-coreml", lastInferenceMs: 2.5, lastPeakMemoryDeltaBytes: 32768
    });
    expect(backend.lastFallbackReason).toBeUndefined();
  });

  it("sends RGBA when a native handle is unavailable", async () => {
    const bridge = mockBridge();
    const backend = createBackend({ enabled: true, manifest, bridge, nativeImageHandle: "", timeoutMs: 50 });
    await expect(backend.predict(image)).resolves.toStrictEqual(normalized.prior);
    expect(bridge.predictForegroundPrior.mock.calls).toStrictEqual([[{
      width: 2, height: 1, manifest, rgbaBase64: fromByteArray(image.data), timeoutMs: 50
    }]]);
  });

  it("does not call native when disabled, unavailable, superseded or given invalid configuration or input", async () => {
    const bridge = mockBridge();
    const options = { enabled: true, manifest, bridge };
    for (const [overrides, reason, input] of [
      [{ enabled: false }, "disabled", image],
      [{ bridge: null }, "bridge-unavailable", image],
      [{ manifest: { ...manifest, inputWidth: 0 } }, "invalid-manifest", image],
      [{ isCurrent: () => false }, "superseded", image],
      [{}, "invalid-input", { ...image, data: Uint8Array.of(1) }],
      [{ rgbaBase64: "AA==" }, "invalid-input", image],
      [{ timeoutMs: 0 }, "invalid-input", image]
    ] as const) {
      const backend = createBackend({ ...options, ...overrides });
      await expect(backend.predict(input)).resolves.toBeNull();
      expect(backend.lastFallbackReason).toBe(reason);
    }
    expect(bridge.predictForegroundPrior).not.toHaveBeenCalled();
  });

  it("reports safe fallback reasons and clears metrics after bad native results or supersession", async () => {
    const bridge = mockBridge();
    let current = true;
    const backend = createBackend({ enabled: true, manifest, bridge, isCurrent: () => current });
    await expect(backend.predict(image)).resolves.toStrictEqual(normalized.prior);
    bridge.predictForegroundPrior.mockRejectedValueOnce(new Error("/private/picker/image.png"));
    await expect(backend.predict(image)).resolves.toBeNull();
    expect(backend).toMatchObject({
      lastFallbackReason: "native-error", lastBackend: null, lastInferenceMs: undefined, lastPeakMemoryDeltaBytes: undefined
    });
    bridge.predictForegroundPrior.mockResolvedValueOnce({ ...response, foregroundProbBase64: "AA==" });
    await expect(backend.predict(image)).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("invalid-prior");

    bridge.predictForegroundPrior.mockImplementationOnce(async () => {
      current = false;
      return response;
    });
    await expect(backend.predict(image)).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("superseded");
    expect(backend.lastBackend).toBeNull();
  });

  it("times out stalled inference and discards the eventual response", async () => {
    vi.useFakeTimers();
    const bridge = mockBridge();
    const native = deferred();
    bridge.predictForegroundPrior.mockReturnValueOnce(native.promise);
    const backend = createBackend({ enabled: true, manifest, bridge });
    let settled = false;
    const prediction = backend.predict(image).finally(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(prediction).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
    native.resolve(response);
    await native.promise;
    expect(backend.lastBackend).toBeNull();
  });

  it("rejects aborts before and during inference and clears the pending timeout", async () => {
    vi.useFakeTimers();
    const bridge = mockBridge();
    const backend = createBackend({ enabled: true, manifest, bridge });
    const aborted = new AbortController();
    aborted.abort();
    await expect(backend.predict(image, { signal: aborted.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(bridge.predictForegroundPrior).not.toHaveBeenCalled();

    const native = deferred();
    bridge.predictForegroundPrior.mockReturnValueOnce(native.promise);
    const inFlight = new AbortController();
    const rejected = expect(backend.predict(image, { signal: inFlight.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(bridge.predictForegroundPrior).toHaveBeenCalledOnce();
    inFlight.abort(new Error("/private/picker/image.png"));
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
    expect(backend.lastFallbackReason).toBeUndefined();
    native.resolve(response);
  });

  it("uses a native foreground prediction to generate a ready v1 package from an opaque gradient", async () => {
    const { image: input } = portrait();
    const foreground = new Uint8Array(input.width * input.height);
    for (let i = 0; i < foreground.length; i++) {
      foreground[i] = input.data[4 * i + 3];
      if (foreground[i] === 0) {
        input.data.set([i % input.width / 2, Math.floor(i / input.width) / 3, 140, 255], 4 * i);
      }
    }
    expect(await generate(input)).toMatchObject({ ok: false, reasonCodes: ["E_FOREGROUND_AMBIGUOUS"] });
    const bridge = mockBridge();
    bridge.predictForegroundPrior.mockResolvedValueOnce({
      space: "source", width: input.width, height: input.height, foregroundProbBase64: fromByteArray(foreground),
      backend: "ios-coreml", inferenceMs: 12
    });
    const backend = createBackend({ enabled: true, manifest, bridge });
    const result = await generate(input, { segmentationBackend: backend });
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.grade).toBe("ready");
    expect(backend.lastBackend).toBe("ios-coreml");
    expect(bridge.predictForegroundPrior).toHaveBeenCalledOnce();
    const entries = result.files.map(({ name, bytes }) => ({
      name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    expect(validateLayeredRigPackage({ entries, rigJson: result.files[0].bytes })).toEqual({ ok: true });
  }, 15000);
});
