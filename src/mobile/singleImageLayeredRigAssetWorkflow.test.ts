import { afterEach, describe, expect, it, vi } from "vitest";
import { fromByteArray } from "base64-js";
import { portrait } from "../domain/singleImageLayeredRigFixture";
import * as generator from "../domain/singleImageLayeredRigGenerator";
import { createDefaultScene, createSource, type SceneDocument } from "../domain/scene";
import type { MobileMlSegmentationModelManifest } from "./mobileLayeredRigMlSegmentationBridge";
import { runSingleImageLayeredRigAssetWorkflow as run } from "./singleImageLayeredRigAssetWorkflow";

const hash = "b".repeat(64);
const prepared = { packageId: `rig-${hash}`, packageHash: hash };
const request = { generation: 1, sceneId: "main", sourceId: "rig", expectedPackageId: "rig-old" };
const image = { width: 1, height: 1, rgbaBase64: "AQIDBA==" };
const zip = Uint8Array.of(1, 2, 3);
const manifest: MobileMlSegmentationModelManifest = {
  version: "v1", modelId: "portrait-matte", sha256: hash, maxBytes: 4096, inputWidth: 256, inputHeight: 256,
  preprocessingVersion: "v1", labelSchemaVersion: "v1", deliverySource: "on-demand-asset-pack",
  platform: "ios", format: "coreml-mlpackage"
};
const nativePrior = { space: "source", width: 1, height: 1, foregroundProbBase64: "/w==",
  backend: "ios-coreml", inferenceMs: 3 };

function scene(id: string, packageId: string): SceneDocument {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") throw new Error("Layered Rig source unavailable");
  return { ...createDefaultScene(), id, sources: [{ ...source, id: request.sourceId, packageId }] };
}

function harness() {
  const initial = scene(request.sceneId, request.expectedPackageId);
  let current = initial;
  const state = { current: () => current, scenes: [initial], generation: 1, locked: false };
  const deps = {
    pick: vi.fn<() => Promise<unknown>>().mockResolvedValue(image),
    stage: vi.fn<(zip: Uint8Array, retains: readonly string[]) => Promise<unknown>>().mockResolvedValue(prepared),
    setPhase: vi.fn(),
    yieldToUi: vi.fn(async () => undefined),
    currentScene: () => state.current(),
    currentScenes: () => state.scenes,
    isCurrent: (generation: number) => state.generation === generation && !state.locked,
    publish: vi.fn((_generation: number, next: SceneDocument) => { current = next; return true; }),
    discard: vi.fn(async () => true),
    canDiscard: () => true
  };
  return { deps, state, initial };
}

const mockGeneration = (result: Partial<generator.SingleImageLayeredRigGenerationResult>) =>
  result as generator.SingleImageLayeredRigGenerationResult;

const mockReady = (createZip = vi.fn(async (): Promise<Uint8Array<ArrayBuffer>> => zip)) =>
  vi.spyOn(generator, "generateLayeredRigFromSingleImage").mockResolvedValue(mockGeneration({
    ok: true, grade: "ready", packageId: hash, createZip
  }));

const failed = (code: string) => ({ status: "failed", error: { code } });

describe("single image layered rig asset workflow", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("yields after the generating phase, retains latest scenes, then publishes and discards the replaced package", async () => {
    const { deps, state } = harness();
    const generate = mockReady();
    deps.yieldToUi.mockImplementation(async () => {
      expect(deps.setPhase).toHaveBeenLastCalledWith("generating");
      expect(generate).not.toHaveBeenCalled();
      state.scenes.push(scene("other", "rig-new-retain"));
    });
    await expect(run(deps, request)).resolves.toMatchObject({ status: "applied", ...prepared });
    expect(deps.setPhase.mock.calls).toEqual([["picking"], ["generating"], ["staging"]]);
    expect(generate).toHaveBeenCalledWith({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 4) }, { sha256: expect.any(Function) });
    expect(deps.stage).toHaveBeenCalledWith(zip, ["rig-old", "rig-new-retain"]);
    expect(state.current().sources[0]).toMatchObject(prepared);
    expect(deps.discard).toHaveBeenCalledWith("rig-old");
    expect(deps.publish.mock.invocationCallOrder[0]).toBeLessThan(deps.discard.mock.invocationCallOrder[0]);
  });

  it("keeps a replaced package referenced by another scene", async () => {
    const { deps, state } = harness();
    mockReady();
    state.scenes.push(scene("other", request.expectedPackageId));
    await expect(run(deps, request)).resolves.toMatchObject({ status: "applied" });
    expect(deps.discard).not.toHaveBeenCalled();
  });

  it("quiets picker cancellation and rejects malformed dimensions, alphabet, padding and byte counts", async () => {
    const { deps, state, initial } = harness();
    const generate = mockReady();
    deps.pick.mockResolvedValueOnce(null);
    await expect(run(deps, request)).resolves.toEqual({ status: "cancelled" });
    for (const payload of [undefined, [], { ...image, width: 0 }, { ...image, height: 1.5 },
      { ...image, rgbaBase64: "AQ_DBA==" }, { ...image, rgbaBase64: "AQIDBB==" },
      { ...image, rgbaBase64: "AQIDBAA=" }, { ...image, rgbaBase64: "AQID" }]) {
      deps.pick.mockResolvedValueOnce(payload);
      await expect(run(deps, request)).resolves.toMatchObject(failed("E_IMAGE_DECODE_FAILED"));
    }
    expect(generate).not.toHaveBeenCalled();
    expect(deps.stage).not.toHaveBeenCalled();
    expect(state.current()).toBe(initial);
  });

  it.each([
    ["review", "E_RIG_GENERATION_REVIEW"], ["blocked", "E_RIG_GENERATION_BLOCKED"]
  ] as const)("offers another illustration for a %s result with no reason codes", async (grade, code) => {
    const { deps, state, initial } = harness();
    vi.spyOn(generator, "generateLayeredRigFromSingleImage").mockResolvedValue(mockGeneration({
      ok: false, grade, reasonCodes: []
    }));
    await expect(run(deps, request)).resolves.toMatchObject({ status: "failed", error: { code, recovery: "pick-another" } });
    expect(deps.stage).not.toHaveBeenCalled();
    expect(state.current()).toBe(initial);
  });

  it("handles generator and ZIP exceptions, and rejects over-limit ZIPs before staging", async () => {
    const { deps, state, initial } = harness();
    const broken = new Error("private exception details");
    const buildZip = vi.fn(async (): Promise<Uint8Array<ArrayBuffer>> => zip);
    mockReady(buildZip).mockRejectedValueOnce(broken);
    await expect(run(deps, request)).resolves.toMatchObject(failed("E_IMAGE_SYNTHESIS_FAILED"));
    buildZip.mockRejectedValueOnce(broken);
    await expect(run(deps, request)).resolves.toMatchObject(failed("E_IMAGE_SYNTHESIS_FAILED"));
    buildZip.mockResolvedValueOnce(new Uint8Array(2_621_441));
    await expect(run(deps, request)).resolves.toMatchObject(failed("E_RIG_GENERATED_ZIP_TOO_LARGE"));
    expect(deps.stage).not.toHaveBeenCalled();
    expect(state.current()).toBe(initial);
  });

  it("keeps the active package on invalid stage results or native rejection", async () => {
    const { deps, state, initial } = harness();
    mockReady();
    const other = "a".repeat(64);
    for (const result of [null, { ...prepared, packageId: "rig-other" }, { packageId: `rig-${other}`, packageHash: other }]) {
      deps.stage.mockResolvedValueOnce(result);
      await expect(run(deps, request)).resolves.toMatchObject(failed("layered_rig_result_invalid"));
    }
    deps.stage.mockRejectedValueOnce({ code: "layered_rig_storage_quota", message: "/private/path" });
    await expect(run(deps, request)).resolves.toMatchObject(failed("layered_rig_storage_quota"));
    deps.pick.mockRejectedValueOnce({ code: "E_IMAGE_FORMAT", message: "/private/path" });
    await expect(run(deps, request)).resolves.toMatchObject(failed("E_IMAGE_FORMAT"));
    deps.pick.mockRejectedValueOnce({ code: "unrecognized_code", message: "E_UNKNOWN_DETAIL" });
    await expect(run(deps, request)).resolves.toMatchObject(failed("E_RIG_UNKNOWN"));
    expect(deps.publish).not.toHaveBeenCalled();
    expect(deps.discard).not.toHaveBeenCalled();
    expect(state.current()).toBe(initial);
  });

  it("stops when the operation is superseded during pick or setup locks before staging", async () => {
    const { deps, state, initial } = harness();
    const generate = mockReady();
    deps.pick.mockImplementationOnce(async () => { state.generation += 1; return image; });
    await expect(run(deps, request)).resolves.toEqual({ status: "superseded" });
    expect(generate).not.toHaveBeenCalled();
    state.generation = request.generation;
    deps.setPhase.mockImplementation((phase) => { if (phase === "staging") state.locked = true; });
    await expect(run(deps, request)).resolves.toEqual({ status: "superseded" });
    expect(deps.stage).not.toHaveBeenCalled();
    expect(state.current()).toBe(initial);
  });

  it("leaves the staged package for pruning if scene, source, or operation changes before publication", async () => {
    const changes = [scene("other", "rig-old"), scene("main", "rig-third"), { ...scene("main", "rig-old"), sources: [] }];
    mockReady();
    for (const changed of changes) {
      const { deps, state } = harness();
      deps.stage.mockImplementationOnce(async () => { state.current = () => changed; return prepared; });
      await expect(run(deps, request)).resolves.toEqual({ status: "stale" });
      expect(deps.publish).not.toHaveBeenCalled();
      expect(deps.discard).not.toHaveBeenCalled();
    }
    const { deps, state } = harness();
    deps.stage.mockImplementationOnce(async () => { state.generation += 1; return prepared; });
    await expect(run(deps, request)).resolves.toEqual({ status: "superseded" });
    expect(deps.publish).not.toHaveBeenCalled();
    expect(deps.discard).not.toHaveBeenCalled();
  });

  it("produces identical portrait digest and ZIP through the mobile workflow without WebCrypto", async () => {
    const { image: { width, height, data } } = portrait();
    const reference = await generator.generateLayeredRigFromSingleImage({ width, height, data });
    if (!reference.ok) throw new Error("Fixture could not be generated");
    const expectedZip = await reference.createZip();
    vi.stubGlobal("crypto", undefined);
    const { deps } = harness();
    deps.pick.mockResolvedValueOnce({ width, height, rgbaBase64: Buffer.from(data).toString("base64") });
    const expected = { packageId: `rig-${reference.packageId}`, packageHash: reference.packageId };
    deps.stage.mockResolvedValueOnce(expected);
    await expect(run(deps, request)).resolves.toMatchObject({ status: "applied", ...expected });
    expect(Buffer.from(deps.stage.mock.calls[0][0]).equals(expectedZip)).toBe(true);
  }, 15000);

  it("preserves the generator options and bypasses the bridge when ML is explicitly off", async () => {
    const { deps } = harness();
    const generate = mockReady();
    const predictForegroundPrior = vi.fn(async () => nativePrior);
    const mlSegmentation = { enabled: false, manifest, bridge: { predictForegroundPrior } };

    await expect(run({ ...deps, mlSegmentation }, request)).resolves.toMatchObject({ status: "applied", ...prepared });
    expect(generate.mock.calls[0][1]).toEqual({ sha256: expect.any(Function) });
    expect(predictForegroundPrior).not.toHaveBeenCalled();
  });

  it("passes the native prior to the generator and applies its package when ML is enabled", async () => {
    const { deps } = harness();
    const predictForegroundPrior = vi.fn<(request: unknown) => Promise<unknown>>().mockResolvedValue(nativePrior);
    const mlSegmentation = { enabled: true, manifest, bridge: { predictForegroundPrior } };
    deps.pick.mockResolvedValueOnce({ ...image, nativeImageHandle: "picked-image" });
    mockReady().mockImplementationOnce(async (source, options) => {
      const prior = await options?.segmentationBackend?.predict(source);
      expect(prior?.foregroundProb).toEqual(Uint8Array.of(255));
      return mockGeneration({ ok: true, grade: "ready", packageId: hash, createZip: async () => zip });
    });

    await expect(run({ ...deps, mlSegmentation }, request)).resolves.toMatchObject({ status: "applied", ...prepared });
    expect(predictForegroundPrior).toHaveBeenCalledWith(expect.objectContaining({
      operationGeneration: request.generation, nativeImageHandle: "picked-image"
    }));
    expect(predictForegroundPrior.mock.calls[0][0]).not.toHaveProperty("rgbaBase64");
    expect(deps.publish).toHaveBeenCalledOnce();
  });

  it("applies the unchanged rules-based package after a native inference error", async () => {
    const { deps } = harness();
    const { image: { width, height, data } } = portrait();
    const reference = await generator.generateLayeredRigFromSingleImage({ width, height, data });
    if (!reference.ok) throw new Error("Fixture could not be generated");
    const expected = { packageId: `rig-${reference.packageId}`, packageHash: reference.packageId };
    const predictForegroundPrior = vi.fn().mockRejectedValue(new Error("/private/picked-image"));
    const mlSegmentation = { enabled: true, manifest, bridge: { predictForegroundPrior } };
    deps.pick.mockResolvedValueOnce({
      width, height, rgbaBase64: fromByteArray(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    });
    deps.stage.mockResolvedValueOnce(expected);

    await expect(run({ ...deps, mlSegmentation }, request)).resolves.toMatchObject({ status: "applied", ...expected });
    expect(predictForegroundPrior).toHaveBeenCalledOnce();
    expect(deps.stage.mock.calls[0][0]).toEqual(await reference.createZip());
  }, 15000);

  it("supersedes a generation that becomes stale during inference without staging or publishing", async () => {
    const { deps, state, initial } = harness();
    const predictForegroundPrior = vi.fn(async () => {
      state.generation += 1;
      return nativePrior;
    });
    const mlSegmentation = { enabled: true, manifest, bridge: { predictForegroundPrior } };

    await expect(run({ ...deps, mlSegmentation }, request)).resolves.toEqual({ status: "superseded" });
    expect(predictForegroundPrior).toHaveBeenCalledOnce();
    expect(deps.stage).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(state.current()).toBe(initial);
  });
});
