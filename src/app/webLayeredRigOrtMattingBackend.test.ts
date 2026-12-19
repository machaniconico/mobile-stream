import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateLayeredRigPackage } from "../domain/layeredRigPackageContract";
import { portrait } from "../domain/singleImageLayeredRigFixture";
import { generateLayeredRigFromSingleImage as generate } from "../domain/singleImageLayeredRigGenerator";
import {
  assertSameOriginAssetUrl, createWebOrtForegroundMattingBackend as createBackend,
  loadVerifiedModelBytes, postprocessMatteToMaskPrior, preprocessRgbaToNchw, verifyModelBytesSha256,
  type OrtWebRuntimeLike, type WebOrtForegroundModelManifest
} from "./webLayeredRigOrtMattingBackend";

const baseOrigin = "https://example.test";
const model = new Uint8Array([1, 2, 3]);
const manifest: WebOrtForegroundModelManifest = {
  version: "v1",
  modelUrl: "/assets/matte.onnx",
  runtimeModuleUrl: "/assets/ort.mjs",
  wasmPaths: "/assets/wasm/",
  sha256: createHash("sha256").update(model).digest("hex"),
  maxBytes: 8,
  inputWidth: 2,
  inputHeight: 1
};
const image = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 0]) };
const fetchModel = () => Promise.resolve(new Response(model));
const signal = () => new AbortController().signal;

afterEach(() => vi.useRealTimers());

function fakeRuntime() {
  const wasm = { numThreads: 4, proxy: true, wasmPaths: "" };
  const release = vi.fn();
  const run = vi.fn<Awaited<ReturnType<OrtWebRuntimeLike["InferenceSession"]["create"]>>["run"]>(
    async () => ({ output: { data: Uint8Array.of(0, 255), dims: [1, 1, 1, 2] } })
  );
  const create = vi.fn<OrtWebRuntimeLike["InferenceSession"]["create"]>(async () => ({ run, release }));
  const runtime: OrtWebRuntimeLike = {
    env: { wasm },
    Tensor: class {
      constructor(readonly type: string, readonly data: Float32Array, readonly dims: readonly number[]) {}
    },
    InferenceSession: { create }
  };
  return { runtime, wasm, create, run, release };
}

describe("foreground model assets", () => {
  it("accepts same-origin HTTP(S) URLs and rejects ambiguous or foreign URLs", () => {
    expect(assertSameOriginAssetUrl("models/matte.onnx", baseOrigin)).toBe(baseOrigin + "/models/matte.onnx");
    expect(assertSameOriginAssetUrl(baseOrigin + "/ort.mjs?v=2", baseOrigin)).toBe(baseOrigin + "/ort.mjs?v=2");
    expect(assertSameOriginAssetUrl("/ort.mjs", "http://localhost:5173")).toBe("http://localhost:5173/ort.mjs");
    for (const asset of ["//example.test/model", "https://other.test/ort.mjs", "http://example.test/ort.mjs",
      "https:models/matte.onnx", "https:///example.test/ort.mjs", "blob:https://example.test/xyz",
      "data:text/javascript,1", "https://x@example.test/ort.mjs", "https://@example.test/ort.mjs",
      "\\example.test\\ort.mjs", "/a#b", " /a"]) {
      expect(() => assertSameOriginAssetUrl(asset, baseOrigin)).toThrow("invalid-asset-url");
    }
  });

  it("enforces declared and streamed byte limits before returning the model", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(model, { headers: { "Content-Length": "9" } }))
      .mockResolvedValueOnce(new Response(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9), { headers: { "Content-Length": "3" } }));
    for (let i = 0; i < 2; i++) {
      await expect(loadVerifiedModelBytes(manifest, { baseOrigin, fetchImpl: request }, signal()))
        .rejects.toThrow("model-byte-limit");
    }
    expect(request).toHaveBeenCalledWith(baseOrigin + manifest.modelUrl, expect.objectContaining({ redirect: "error" }));
    await expect(loadVerifiedModelBytes({ ...manifest, maxBytes: 16 * 1024 ** 2 + 1 },
      { baseOrigin, fetchImpl: request }, signal())).rejects.toThrow("invalid-manifest");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("checks SHA-256 on network responses and refuses a redirected response", async () => {
    expect(await verifyModelBytesSha256(model, manifest.sha256)).toBe(true);
    expect(await verifyModelBytesSha256(model, manifest.sha256.toUpperCase())).toBe(false);
    expect(await verifyModelBytesSha256(Uint8Array.of(3, 2, 1), manifest.sha256)).toBe(false);
    await expect(loadVerifiedModelBytes(manifest, {
      baseOrigin, fetchImpl: async () => new Response(Uint8Array.of(3, 2, 1))
    }, signal())).rejects.toThrow("model-integrity-check-failed");
    const redirected = Object.defineProperty(new Response(model), "redirected", { value: true });
    await expect(loadVerifiedModelBytes(manifest, {
      baseOrigin, fetchImpl: async () => redirected
    }, signal())).rejects.toThrow("invalid-model-response");
  });

  it("deletes corrupt and oversized cache entries and verifies fresh or offline bytes", async () => {
    const cache = {
      match: vi.fn()
        .mockResolvedValueOnce(new Response(Uint8Array.of(3, 2, 1)))
        .mockResolvedValueOnce(new Response(model, { headers: { "Content-Length": "9" } }))
        .mockResolvedValueOnce(new Response(model))
        .mockResolvedValueOnce(new Response(Uint8Array.of(3, 2, 1))),
      delete: vi.fn(async () => true),
      put: vi.fn(async () => {})
    };
    const cacheStorage = { open: vi.fn(async () => cache) } as unknown as CacheStorage;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(fetchModel)
      .mockRejectedValue(new Error("offline"));
    const load = () => loadVerifiedModelBytes(manifest, { baseOrigin, fetchImpl, cacheStorage }, signal());

    await expect(load()).resolves.toEqual(model);
    expect(cache.delete).toHaveBeenCalledWith(baseOrigin + manifest.modelUrl);
    expect(cache.put).toHaveBeenCalledWith(baseOrigin + manifest.modelUrl, expect.any(Response));
    await expect(load()).rejects.toThrow("model-fetch-failed");
    await expect(load()).resolves.toEqual(model);
    await expect(load()).rejects.toThrow("model-fetch-failed");
    expect(cache.delete).toHaveBeenCalledTimes(3);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("loads verified bytes when cache access fails", async () => {
    const cacheStorage = { open: vi.fn(async () => { throw new Error("cache access failed"); }) } as unknown as CacheStorage;
    await expect(loadVerifiedModelBytes(manifest, { baseOrigin, fetchImpl: fetchModel, cacheStorage }, signal()))
      .resolves.toEqual(model);
  });
});

describe("foreground matte conversion", () => {
  it("bilinearly samples premultiplied RGBA in normalized channel planes", () => {
    expect([...preprocessRgbaToNchw(image, 2, 1)]).toEqual([1, -1, -1, -1, -1, -1]);
    expect([...preprocessRgbaToNchw(image, 1, 1)]).toEqual([0, -1, -1]);
    expect([...preprocessRgbaToNchw(image, 1, 1, [0, 0, 0], [1, 1, 1])]).toEqual([0.5, 0, 0]);
  });

  it("clamps floating mattes, scales byte mattes, and rejects invalid planes or source dimensions", () => {
    const floats = postprocessMatteToMaskPrior(Float32Array.of(-1, 2), 2, 1, 3, 1);
    expect(floats).toEqual({ coordinateSpace: "source", width: 3, height: 1, foregroundProb: Float32Array.of(0, 0.5, 1) });
    const bytes = postprocessMatteToMaskPrior(Uint8Array.of(0, 255), 2, 1, 2, 1);
    expect(bytes?.foregroundProb).toEqual(Float32Array.of(0, 1));
    expect(postprocessMatteToMaskPrior(Float32Array.of(Number.NaN), 1, 1, 2, 1)).toBeNull();
    expect(postprocessMatteToMaskPrior(Float32Array.of(0), 2, 1, 2, 1)).toBeNull();
    expect(postprocessMatteToMaskPrior(Float32Array.of(0), 1, 1, 4097, 1)).toBeNull();
    expect(postprocessMatteToMaskPrior(Float32Array.of(0), 1, 1, 4096, 4096)).toBeNull();
  });
});

describe("ONNX Runtime foreground backend", () => {
  it("does no work when disabled and imports only after URL, manifest and model integrity validation", async () => {
    const request = vi.fn(fetchModel);
    const runtimeLoader = vi.fn(async () => fakeRuntime().runtime);
    const options = { enabled: true, baseOrigin, fetchImpl: request, runtimeLoader };
    const disabled = createBackend({ ...options, enabled: false, manifest });
    await expect(disabled.predict(image)).resolves.toBeNull();
    for (const change of [{ runtimeModuleUrl: "//example.test/ort.mjs" }, { wasmPaths: "https://other.test/" },
      { version: "" }, { inputWidth: 1025 }, { inputName: " " }, { mean: [Infinity, 0, 0] as const },
      { std: [1, 0, 1] as const }, { std: [1, 1e-100, 1] as const }]) {
      const failed = createBackend({ ...options, manifest: { ...manifest, ...change } });
      await expect(failed.predict(image)).resolves.toBeNull();
      expect(["invalid-asset-url", "invalid-manifest"]).toContain(failed.lastFallbackReason);
    }
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(new Response(Uint8Array.of(3, 2, 1)));
    const failed = createBackend({ ...options, manifest });
    await expect(failed.predict(image)).resolves.toBeNull();
    expect(failed.lastFallbackReason).toBe("model-integrity-check-failed");
    expect(runtimeLoader).not.toHaveBeenCalled();
  });

  it("uses rule fallback without runtime import when the streamed model exceeds the byte limit", async () => {
    const runtimeLoader = vi.fn(async () => fakeRuntime().runtime);
    const backend = createBackend({ enabled: true, manifest, baseOrigin, runtimeLoader,
      fetchImpl: async () => new Response(new Uint8Array(9), { headers: { "Content-Length": "3" } }) });
    await expect(backend.predict(image)).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("model-byte-limit");
    expect(runtimeLoader).not.toHaveBeenCalled();
  });

  it("uses rule fallback without runtime import when the cache is corrupt and the network is offline", async () => {
    const cache = {
      match: vi.fn(async () => new Response(Uint8Array.of(3, 2, 1))),
      delete: vi.fn(async () => true)
    };
    const cacheStorage = { open: vi.fn(async () => cache) } as unknown as CacheStorage;
    const runtimeLoader = vi.fn(async () => fakeRuntime().runtime);
    const backend = createBackend({ enabled: true, manifest, baseOrigin, cacheStorage, runtimeLoader,
      fetchImpl: async () => { throw new Error("offline"); } });
    await expect(backend.predict(image)).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("model-fetch-failed");
    expect(cache.delete).toHaveBeenCalledWith(baseOrigin + manifest.modelUrl);
    expect(runtimeLoader).not.toHaveBeenCalled();
  });

  it("falls back from WebGPU inference to single-threaded WASM and releases both sessions", async () => {
    const { runtime, wasm, create, run, release } = fakeRuntime();
    run.mockRejectedValueOnce(new Error("WebGPU inference failed"));
    const runtimeLoader = vi.fn(async () => runtime);
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel, runtimeLoader,
      hasWebGpu: () => true });

    const prior = await backend.predict(image);
    expect(prior?.foregroundProb).toEqual(Float32Array.of(0, 1));
    expect(runtimeLoader).toHaveBeenCalledWith(baseOrigin + manifest.runtimeModuleUrl);
    expect(wasm).toEqual({ numThreads: 1, proxy: false, wasmPaths: baseOrigin + manifest.wasmPaths });
    expect(create.mock.calls).toEqual([[model, { executionProviders: ["webgpu"] }], [model, { executionProviders: ["wasm"] }]]);
    expect(run).toHaveBeenLastCalledWith({ input: { type: "float32", data: Float32Array.of(1, -1, -1, -1, -1, -1),
      dims: [1, 3, 1, 2] } });
    expect(release).toHaveBeenCalledTimes(2);
    expect(backend.lastProvider).toBe("wasm");
  });

  it("falls back to WASM when WebGPU session creation fails", async () => {
    const { runtime, create, release } = fakeRuntime();
    create.mockRejectedValueOnce(new Error("WebGPU session failed"));
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel,
      runtimeLoader: async () => runtime, hasWebGpu: () => true });

    expect((await backend.predict(image))?.foregroundProb).toEqual(Float32Array.of(0, 1));
    expect(create.mock.calls).toEqual([[model, { executionProviders: ["webgpu"] }], [model, { executionProviders: ["wasm"] }]]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(backend.lastProvider).toBe("wasm");
  });

  it("returns a stable fallback reason when neither provider can create a session", async () => {
    const { runtime, create, run } = fakeRuntime();
    create.mockRejectedValue(new Error("session failed"));
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel,
      runtimeLoader: async () => runtime, hasWebGpu: () => true });
    await expect(backend.predict(image)).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("inference-failed");
    expect(backend.lastProvider).toBeNull();
    expect(create.mock.calls).toEqual([[model, { executionProviders: ["webgpu"] }], [model, { executionProviders: ["wasm"] }]]);
    expect(run).not.toHaveBeenCalled();
  });

  it("uses a successful WebGPU session and respects configured tensor names", async () => {
    const { runtime, create, run, release } = fakeRuntime();
    run.mockResolvedValueOnce({ customMatte: { data: Float32Array.of(0, 1), dims: [1, 2] } });
    const backend = createBackend({ enabled: true, baseOrigin, fetchImpl: fetchModel, runtimeLoader: async () => runtime,
      manifest: { ...manifest, inputName: "customImage", outputName: "customMatte" }, hasWebGpu: () => true });

    expect((await backend.predict(image))?.foregroundProb).toEqual(Float32Array.of(0, 1));
    expect(create.mock.calls).toEqual([[model, { executionProviders: ["webgpu"] }]]);
    expect(run).toHaveBeenCalledWith({ customImage: expect.anything() });
    expect(release).toHaveBeenCalledTimes(1);
    expect(backend.lastProvider).toBe("webgpu");
  });

  it("returns a stable fallback reason for an invalid output", async () => {
    const { runtime, create, run, release } = fakeRuntime();
    run.mockResolvedValueOnce({ output: { data: Float32Array.of(0, 1), dims: [1, 2, 1, 1] } });
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel,
      runtimeLoader: async () => runtime, hasWebGpu: () => true, preferWebGpu: false });

    await expect(backend.predict(image)).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("invalid-model-output");
    expect(create.mock.calls).toEqual([[model, { executionProviders: ["wasm"] }]]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("predicts successfully after a download that exceeds the inference budget", async () => {
    vi.useFakeTimers();
    const { runtime } = fakeRuntime();
    const runtimeLoader = vi.fn(async () => runtime);
    const fetchImpl = () => new Promise<Response>(resolve => {
      setTimeout(() => resolve(new Response(model)), 20_000);
    });
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl, runtimeLoader,
      cacheStorage: null, hasWebGpu: () => false });
    const pending = backend.predict(image);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(runtimeLoader).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await pending)?.foregroundProb).toEqual(Float32Array.of(0, 1));
    expect(backend.lastProvider).toBe("wasm");
    expect(backend.lastFallbackReason).toBeUndefined();
  });

  it.each([undefined, 20])("times out an unresponsive download with option %s", async downloadTimeoutMs => {
    vi.useFakeTimers();
    const request = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const runtimeLoader = vi.fn(async () => fakeRuntime().runtime);
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: request, runtimeLoader,
      cacheStorage: null, downloadTimeoutMs, timeoutMs: 10 });
    const pending = backend.predict(image);
    await vi.advanceTimersByTimeAsync((downloadTimeoutMs ?? 30_000) - 1);
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(false);
    expect(backend.lastFallbackReason).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("timeout");
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(runtimeLoader).not.toHaveBeenCalled();
  });

  it.each([undefined, 20])("shares the inference budget between session creation and run with option %s", async timeoutMs => {
    vi.useFakeTimers();
    const { runtime, create, run, release } = fakeRuntime();
    const budget = timeoutMs ?? 15_000;
    const started = new Promise<void>(resolve => {
      create.mockImplementationOnce(() => {
        resolve();
        return new Promise(resolveSession => {
          setTimeout(() => resolveSession({ run, release }), budget - 5);
        });
      });
    });
    run.mockImplementationOnce(() => new Promise(() => {}));
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel,
      runtimeLoader: async () => runtime, hasWebGpu: () => true, cacheStorage: null, timeoutMs });
    const pending = backend.predict(image);
    await started;
    await vi.advanceTimersByTimeAsync(budget - 1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(backend.lastFallbackReason).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBeNull();
    expect(backend.lastFallbackReason).toBe("timeout");
    expect(release).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("rethrows cancellation immediately when fetch is pending and does no runtime import", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const runtimeLoader = vi.fn(async () => fakeRuntime().runtime);
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl, runtimeLoader });
    const pending = expect(backend.predict(image, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    controller.abort("superseded");
    await pending;
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(runtimeLoader).not.toHaveBeenCalled();
    expect(backend.lastFallbackReason).toBeUndefined();
  });

  it("rethrows cancellation and releases the session even if WebGPU inference never completes", async () => {
    const controller = new AbortController();
    const { runtime, create, run, release } = fakeRuntime();
    run.mockImplementationOnce(() => new Promise(() => {}));
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel,
      runtimeLoader: async () => runtime, hasWebGpu: () => true });
    const pending = expect(backend.predict(image, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    controller.abort();
    await pending;
    expect(release).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("releases a session that finishes creation after cancellation without running it", async () => {
    const controller = new AbortController();
    const { runtime, create, run, release } = fakeRuntime();
    let finishCreation = () => {};
    create.mockImplementationOnce(() => new Promise(resolve => {
      finishCreation = () => resolve({ run, release });
    }));
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel,
      runtimeLoader: async () => runtime, hasWebGpu: () => true });
    const pending = expect(backend.predict(image, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    controller.abort();
    await pending;
    finishCreation();
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    expect(run).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each(["fetch", "runtime", "inference"])("rethrows AbortError from %s without using the rule fallback", async stage => {
    const error = new DOMException("cancelled", "AbortError");
    const { runtime, create, run } = fakeRuntime();
    if (stage === "inference") run.mockRejectedValueOnce(error);
    const backend = createBackend({ enabled: true, manifest, baseOrigin, hasWebGpu: () => true,
      fetchImpl: stage === "fetch" ? async () => { throw error; } : fetchModel,
      runtimeLoader: async () => {
        if (stage === "runtime") throw error;
        return runtime;
      } });
    await expect(backend.predict(image)).rejects.toBe(error);
    expect(backend.lastFallbackReason).toBeUndefined();
    expect(create).toHaveBeenCalledTimes(stage === "inference" ? 1 : 0);
  });

  it("generates a ready v1 package from an opaque gradient using a model-provided matte", async () => {
    const { image: source, detectorAnalysis } = portrait();
    const matte = new Uint8Array(source.width * source.height);
    for (let i = 0; i < matte.length; i++) {
      matte[i] = source.data[4 * i + 3];
      if (!matte[i]) source.data.set([i % source.width / 2, Math.floor(i / source.width) / 3, 140, 255], 4 * i);
    }
    const { runtime, run } = fakeRuntime();
    run.mockResolvedValueOnce({ output: { data: matte, dims: [1, 1, source.height, source.width] } });
    const backend = createBackend({ enabled: true, manifest, baseOrigin, fetchImpl: fetchModel,
      runtimeLoader: async () => runtime, hasWebGpu: () => false });

    expect(await generate(source, { detectorAnalysis })).toMatchObject({ ok: false, reasonCodes: ["E_FOREGROUND_AMBIGUOUS"] });
    const result = await generate(source, { detectorAnalysis, segmentationBackend: backend });
    if (!result.ok) throw new Error(result.reasonCodes.join());
    expect(result.grade).toBe("ready");
    expect(backend.lastProvider).toBe("wasm");
    const entries = result.files.map(({ name, bytes }) => ({
      name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    expect(validateLayeredRigPackage({ entries, rigJson: result.files[0].bytes })).toEqual({ ok: true });
    expect(JSON.parse(new TextDecoder().decode(result.files[0].bytes)).schemaVersion).toBe(1);
  });
});
