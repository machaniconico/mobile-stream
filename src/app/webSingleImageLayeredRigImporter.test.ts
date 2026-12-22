import * as writer from "../domain/layeredRigPackageWriter";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAYERED_RIG_ERROR_CODES } from "../domain/layeredRigPackageContract";
import { createLayeredRigPackageZip, LAYERED_RIG_PACKAGE_FILE_NAMES } from "../domain/layeredRigPackageWriter";
import { portrait } from "../domain/singleImageLayeredRigFixture";
import {
  getSingleImageLayeredRigErrorMessage,
  importSingleImageLayeredRigFile,
  MAX_SINGLE_IMAGE_BYTES,
  readSingleImageSize,
  type SingleImageLayeredRigImportReasonCode
} from "./webSingleImageLayeredRigImporter";
import type { SingleImageLayeredRigSynthesisRequest } from "./webSingleImageLayeredRigWorker";

const { loadMattingBackend } = vi.hoisted(() => ({ loadMattingBackend: vi.fn() }));
vi.mock(import("./webLayeredRigOrtMattingBackend"), async (importOriginal) => {
  loadMattingBackend();
  return importOriginal();
});

const { PNG } = createRequire(import.meta.url)("pngjs");
const mlForegroundMatting = {
  enabled: true,
  manifest: {
    version: "v1",
    modelUrl: "/models/matte-v1.onnx",
    runtimeModuleUrl: "/models/ort-v1.mjs",
    sha256: "0".repeat(64),
    maxBytes: 4096,
    inputWidth: 64,
    inputHeight: 64
  },
  preferWebGpu: false,
  downloadTimeoutMs: 2000,
  timeoutMs: 1000
} satisfies NonNullable<SingleImageLayeredRigSynthesisRequest["mlForegroundMatting"]>;

type Rgba = { width: number; height: number; data: Uint8Array | Uint8ClampedArray };

const pngFile = ({ width, height, data }: Rgba) => {
  const png = new PNG({ width, height });
  png.data = Buffer.from(data);
  return new File([Uint8Array.from(PNG.sync.write(png))], "art.png", { type: "image/png" });
};

/** Only the 24 header bytes the size guard reads. */
const pngHeaderFile = (width: number, height: number) => {
  const bytes = new Uint8Array(24);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x89504e47);
  view.setUint32(4, 0x0d0a1a0a);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([bytes], "large.png", { type: "image/png" });
};

const decodeBitmap = vi.fn(async (file: Blob, _options?: ImageBitmapOptions) => {
  const { width, height, data } = PNG.sync.read(Buffer.from(await file.arrayBuffer()));
  return { width, height, data, close: vi.fn() };
});

beforeEach(() => {
  decodeBitmap.mockClear();
  vi.stubGlobal("createImageBitmap", decodeBitmap);
  vi.stubGlobal("ImageData", class { constructor(readonly data: Uint8ClampedArray) {} });
  vi.stubGlobal("document", {
    createElement: () => {
      let drawn: Rgba;
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: (bitmap: Rgba) => { drawn = bitmap; },
          getImageData: () => ({ data: new Uint8ClampedArray(drawn.data) }),
          putImageData: () => {}
        }),
        toBlob: (done: BlobCallback) => done(new Blob(["preview"], { type: "image/png" })),
        toDataURL: () => "data:image/png;base64,preview"
      };
    }
  });
});

afterEach(() => vi.unstubAllGlobals());

const expectOperatorMessage = (message: string) => {
  expect(message).toMatch(/[ぁ-ん]/);
  expect(message).not.toMatch(/E_[A-Z]|Error|\/|src\./);
};

describe("single image input guards", () => {
  it("refuses a file over 16 MiB before reading it", async () => {
    const file = new File([new Uint8Array(MAX_SINGLE_IMAGE_BYTES + 1)], "huge.png");
    const read = vi.spyOn(file, "arrayBuffer");
    const result = await importSingleImageLayeredRigFile(file);
    expect(result).toMatchObject({ ok: false, grade: "blocked", reasonCodes: ["E_IMAGE_TOO_LARGE"] });
    expect(read).not.toHaveBeenCalled();
    expect(decodeBitmap).not.toHaveBeenCalled();
  });

  it.each([[4097, 1], [1, 4097], [2897, 2897]])("refuses %i x %i before decoding pixels", async (width, height) => {
    const result = await importSingleImageLayeredRigFile(pngHeaderFile(width, height));
    expect(result).toMatchObject({ ok: false, reasonCodes: ["E_ILLUSTRATION_DIMENSIONS"] });
    expect(decodeBitmap).not.toHaveBeenCalled();
  });

  it("checks the decoded size again in case the header understates it", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 5000, height: 10, close })));
    const result = await importSingleImageLayeredRigFile(pngHeaderFile(10, 10));
    expect(result).toMatchObject({ ok: false, reasonCodes: ["E_ILLUSTRATION_DIMENSIONS"] });
    expect(close).toHaveBeenCalled();
  });

  it("refuses other formats and reports a broken image", async () => {
    const other = await importSingleImageLayeredRigFile(new File(["GIF89a-not-supported"], "a.gif"));
    expect(other).toMatchObject({ ok: false, reasonCodes: ["E_IMAGE_FORMAT"] });
    const broken = await importSingleImageLayeredRigFile(pngHeaderFile(10, 10));
    expect(broken).toMatchObject({ ok: false, reasonCodes: ["E_IMAGE_DECODE_FAILED"] });
  });

  it("reads JPEG and WebP sizes from their headers", () => {
    const jpeg = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 0x02, 0x00, 0x03, 0x00, 1, 0, 0, 0
    ]);
    expect(readSingleImageSize(jpeg)).toEqual({ width: 768, height: 512 });
    const webp = (fourcc: string, body: number[]) =>
      Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP" + fourcc), 0, 0, 0, 0, ...body]);
    expect(readSingleImageSize(webp("VP8X", [0, 0, 0, 0, 0xff, 0x02, 0, 0xff, 0x01, 0])))
      .toEqual({ width: 768, height: 512 });
    expect(readSingleImageSize(webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, 0x00, 0x03, 0x00, 0x02])))
      .toEqual({ width: 768, height: 512 });
    // 14-bit width-1 and height-1 packed little-endian.
    expect(readSingleImageSize(webp("VP8L", [0x2f, 0xff, 0xc2, 0x7f, 0x00, 0, 0, 0, 0, 0])))
      .toEqual({ width: 768, height: 512 });
    expect(readSingleImageSize(Uint8Array.of(1, 2, 3))).toBeNull();
    expect(readSingleImageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0, 0, 0]))).toBeNull();
  });
});

describe("single image layered rig synthesis", () => {
  it("builds a package, ZIP and diagnostics without a Worker", async () => {
    expect(typeof Worker).toBe("undefined");
    const detectLandmarks = vi.fn(async () => null);
    const result = await importSingleImageLayeredRigFile(pngFile(portrait().image), { detectLandmarks });
    if (!result.ok) throw new Error(result.message);
    expect(decodeBitmap.mock.calls[0][1]).toEqual({ imageOrientation: "from-image" });
    expect(detectLandmarks).toHaveBeenCalledWith(expect.anything(), 512, 768);
    expect(result.packageId).toBe(`rig-${result.packageHash}`);
    expect(result.packageHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.files.map((file) => file.name)).toEqual(LAYERED_RIG_PACKAGE_FILE_NAMES);
    expect(Buffer.from(result.zip).equals(Buffer.from(await createLayeredRigPackageZip(result.files)))).toBe(true);
    expect(Buffer.from(result.zip).includes(`${result.packageId}/rig.json`)).toBe(true);
    expect(result.previewUri).toBe("data:image/png;base64,preview");
    expect(result.diagnostics).toMatchObject({ grade: "ready", partCount: 20, downfitAttempts: 0, warnings: [] });
    const { generateLayeredRigFromSingleImage } = await import("../domain/singleImageLayeredRigGenerator");
    const original = await generateLayeredRigFromSingleImage(portrait().image);
    if (!original.ok) throw new Error(original.reasonCodes.join());
    expect(result.diagnostics.parts).toEqual(result.summary.parts.map(({ id }) => {
      const { observedPixels, confidence, absentOptional } = original.segmentation.partMasks[id];
      return { id, observedPixels, confidence, absentOptional, reconstructedPixels: original.reconstruction.reconstructedPixels[id] };
    }));
    expect(result.diagnostics.reconstructedPixelsTotal).toBe(
      result.diagnostics.parts?.reduce((sum, part) => sum + part.reconstructedPixels!, 0));
    expect(result.diagnostics.reconstructedPixelsTotal).toBeGreaterThan(0);
    expect(result.diagnostics.medianRgbError).toBeLessThanOrEqual(3);
    expect(result.diagnostics.p95RgbError).toBeLessThanOrEqual(16);
  });

  it("returns an operator message and no package for a blank image", async () => {
    const blank = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    const result = await importSingleImageLayeredRigFile(pngFile(blank));
    if (result.ok) throw new Error("A blank image must not produce a package");
    expect(result.diagnostics.parts).toBeUndefined();
    expect(result.diagnostics.reconstructedPixelsTotal).toBeUndefined();
    expect(result.reasonCodes).toEqual(["E_ILLUSTRATION_EMPTY"]);
    expect(result.message).toBe(getSingleImageLayeredRigErrorMessage("E_ILLUSTRATION_EMPTY"));
    expectOperatorMessage(result.message);
    expect(result).not.toHaveProperty("zip");
    expect(result).not.toHaveProperty("packageId");
  });

  it("has a Japanese message for every reason and contract code", () => {
    const codes: (SingleImageLayeredRigImportReasonCode | undefined)[] = [
      ...LAYERED_RIG_ERROR_CODES, undefined, "E_ILLUSTRATION_INPUT_INVALID", "E_ILLUSTRATION_DIMENSIONS",
      "E_ILLUSTRATION_EMPTY", "E_FOREGROUND_AMBIGUOUS", "E_LANDMARKS_UNSUPPORTED", "E_PART_EVIDENCE",
      "E_OCCLUSION_UNSUPPORTED", "E_RIG_BUDGET", "E_SOURCE_FIDELITY", "E_PACKAGE_DIGEST", "E_IMAGE_TOO_LARGE",
      "E_IMAGE_FORMAT", "E_IMAGE_DECODE_FAILED", "E_IMAGE_SYNTHESIS_FAILED"
    ];
    for (const code of codes) expectOperatorMessage(getSingleImageLayeredRigErrorMessage(code).replace("HTTPSまたはlocalhost", ""));
  });
});

describe("cancellation and the worker boundary", () => {
  it("rejects with AbortError before and during landmark detection", async () => {
    const before = new AbortController();
    before.abort();
    await expect(importSingleImageLayeredRigFile(pngHeaderFile(10, 10), { signal: before.signal }))
      .rejects.toMatchObject({ name: "AbortError" });

    const during = new AbortController();
    const detectLandmarks = () => {
      during.abort();
      return new Promise<null>(() => {});
    };
    await expect(importSingleImageLayeredRigFile(pngFile(portrait().image), { signal: during.signal, detectLandmarks }))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  const stubWorker = (reply: (
    worker: { onmessage: ((event: unknown) => void) | null },
    request: SingleImageLayeredRigSynthesisRequest
  ) => void) => {
    const instances: StubWorker[] = [];
    class StubWorker {
      onmessage: ((event: unknown) => void) | null = null;
      terminate = vi.fn();
      postMessage = vi.fn((request: SingleImageLayeredRigSynthesisRequest, _transfer: ArrayBuffer[]) =>
        queueMicrotask(() => reply(this, request)));
      constructor() { instances.push(this); }
    }
    vi.stubGlobal("Worker", StubWorker);
    return instances;
  };

  const stubSynthesizingWorker = () => stubWorker((worker, request) => {
    void import("./webSingleImageLayeredRigWorker")
      .then(({ synthesizeSingleImageLayeredRig }) => synthesizeSingleImageLayeredRig(request))
      .then((data) => worker.onmessage?.({ data }), () => worker.onmessage?.({ data: null }));
  });

  it.each([true, false])("A2-05 passes full and partial maps with worker=%s", async worker => {
    const instances = worker ? stubSynthesizingWorker() : [];
    const { image, detectorAnalysis: d } = portrait();
    for (const manualAnchors of [
      { eyeL: d.rightEye, eyeR: d.leftEye, mouth: d.mouthCenter, neck: { x: 0.5, y: 437 / 768 } },
      { eyeL: d.rightEye }
    ]) {
      const result = await importSingleImageLayeredRigFile(pngFile(image), { manualAnchors, includeAnchorEditorData: true });
      expect(result.ok).toBe(true);
      expect(result.sourcePreview).toMatchObject({ width: 512, height: 768, blob: expect.any(Blob) });
      const detected = result.diagnostics.anchorEditor!.detectedAnchors;
      expect(detected.eyeL).toMatchObject({ point: d.rightEye, evidence: "observed", provenance: "manual" });
      expect(detected.neck?.provenance).toBe(manualAnchors.neck ? "manual" : "pixel-features");
      if (worker) {
        const instance = instances.at(-1)!;
        expect(instance.postMessage.mock.calls[0][0]).toMatchObject({ manualAnchors, includeAnchorEditorData: true });
        expect(instance.terminate).toHaveBeenCalledOnce();
      }
    }
  });

  it("A2-05 keeps proposals and observed points separate on rejection", async () => {
    for (const missingEye of [true, false]) {
      const { image, detectorAnalysis } = portrait({ missingEye, missingMouth: !missingEye });
      const result = await importSingleImageLayeredRigFile(pngFile(image), {
        includeAnchorEditorData: true, detectLandmarks: async () => detectorAnalysis
      });
      expect(result.ok).toBe(false);
      expect(result.sourcePreview?.blob.type).toBe("image/png");
      const detected = result.diagnostics.anchorEditor!.detectedAnchors;
      expect(detected.eyeR?.evidence).toBe(missingEye ? "proposal" : "observed");
      expect(detected.mouth?.evidence).toBe("proposal");
      expect(detected.neck?.evidence).toBe(missingEye ? undefined : "observed");
    }
  });

  it("A2-05 aborts pending decode and closes the late bitmap", async () => {
    const controller = new AbortController();
    const close = vi.fn();
    let release!: () => void;
    vi.stubGlobal("createImageBitmap", () => new Promise(resolve => {
      release = () => resolve({ width: 512, height: 768, close });
      controller.abort();
    }));
    await expect(importSingleImageLayeredRigFile(pngHeaderFile(512, 768), { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    release();
    await Promise.resolve();
    expect(close).toHaveBeenCalledOnce();
  });

  it("A2-05 rejects immediately while ZIP creation is pending", async () => {
    const controller = new AbortController();
    let release!: () => void;
    const zip = vi.spyOn(writer, "createLayeredRigPackageZip").mockImplementation(() => new Promise(resolve => {
      release = () => resolve(new Uint8Array(1));
      controller.abort();
    }));
    try {
      await expect(importSingleImageLayeredRigFile(pngFile(portrait().image), { signal: controller.signal }))
        .rejects.toMatchObject({ name: "AbortError" });
      expect(zip).toHaveBeenCalledOnce();
      release();
    } finally { zip.mockRestore(); }
  });

  it("leaves matting off without loading the backend or making requests", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const instances = stubSynthesizingWorker();
    const result = await importSingleImageLayeredRigFile(pngFile(portrait().image));
    const [{ postMessage }] = instances;
    expect(result).toMatchObject({ ok: true, diagnostics: { segmentationBackend: "rules" } });
    expect(postMessage.mock.calls[0][0]).not.toHaveProperty("mlForegroundMatting");
    expect(loadMattingBackend).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("transfers the RGBA buffer to the worker and terminates it on abort", async () => {
    const controller = new AbortController();
    const instances = stubWorker(() => controller.abort());
    await expect(importSingleImageLayeredRigFile(pngFile(portrait().image), { signal: controller.signal, mlForegroundMatting }))
      .rejects.toMatchObject({ name: "AbortError" });
    const [{ postMessage, terminate }] = instances;
    const [request, transfer] = postMessage.mock.calls[0];
    expect(request).toMatchObject({ width: 512, height: 768, mlForegroundMatting });
    expect(transfer).toEqual([request.data.buffer]);
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it.each([
    { sha256: "invalid", requested: false, reason: "invalid-manifest" },
    { sha256: mlForegroundMatting.manifest.sha256, requested: true, reason: "model-fetch-failed" }
  ])("uses rules after a matting error: $reason", async ({ sha256, requested, reason }) => {
    const fetch = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("location", new URL("https://studio.example/"));
    const instances = stubSynthesizingWorker();
    const config = { ...mlForegroundMatting, manifest: { ...mlForegroundMatting.manifest, sha256 } };
    const detectorAnalysis = { confidence: 0.9, source: "semantic-detector" } as const;
    const result = await importSingleImageLayeredRigFile(pngFile(portrait().image), {
      mlForegroundMatting: config,
      detectLandmarks: async () => detectorAnalysis
    });
    const [{ postMessage, terminate }] = instances;
    expect(result).toMatchObject({
      ok: true,
      diagnostics: { segmentationBackend: "ort-fallback-rules", mlFallbackReason: reason }
    });
    expect(postMessage.mock.calls[0][0]).toMatchObject({ detectorAnalysis, mlForegroundMatting: config });
    expect(fetch).toHaveBeenCalledTimes(Number(requested));
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it("reports a failed worker without a package and releases it", async () => {
    const instances = stubWorker((worker) => worker.onmessage?.({ data: null }));
    const result = await importSingleImageLayeredRigFile(pngFile(portrait().image));
    expect(result).toMatchObject({ ok: false, reasonCodes: ["E_IMAGE_SYNTHESIS_FAILED"] });
    expect(instances[0].terminate).toHaveBeenCalledTimes(1);
  });

  it("uses rules directly when a Worker cannot be constructed even with matting enabled", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw new Error("blocked by CSP"); } });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = await importSingleImageLayeredRigFile(pngFile(portrait().image), { mlForegroundMatting });
    expect(result).toMatchObject({ ok: true, diagnostics: { segmentationBackend: "rules" } });
    expect(fetch).not.toHaveBeenCalled();
  });
});
