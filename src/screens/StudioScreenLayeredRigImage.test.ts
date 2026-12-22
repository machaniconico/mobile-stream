import { LayeredRigAnchorEditor } from "./LayeredRigAnchorEditor";
import { readFileSync } from "node:fs";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LAYERED_RIG_LAYER_IDS, validateLayeredRigPackage } from "../domain/layeredRigPackageContract";
import type { LayeredRigSecondaryMotion } from "../domain/layeredRigSecondaryMotion";
import { createDefaultScene, createSource, type SceneDocument, type SceneSource } from "../domain/scene";
import { portrait } from "../domain/singleImageLayeredRigFixture";
import { generateLayeredRigFromSingleImage } from "../domain/singleImageLayeredRigGenerator";
import {
  applyLayeredRigImport,
  sameRigTarget,
  runLayeredRigImport,
  type LayeredRigImportContext,
  type LayeredRigImportRequest
} from "./layeredRigImportGuard";
import LayeredRigWebGlPreview, {
  createLayeredRigPreviewPose,
  createLayeredRigRenderer,
  layeredRigBreathingOffset,
  layeredRigExpression,
  layeredRigVertexShader,
  readLayeredRigPreviewModel,
  startLayeredRigPreviewFrames,
  withLayeredRigBitmaps,
  type LayeredRigPreviewModel,
  type LayeredRigRenderer
} from "./LayeredRigWebGlPreview";

vi.mock("react", { spy: true });

const oldHash = "a".repeat(64);
const next = { packageId: `rig-${"b".repeat(64)}`, packageHash: "b".repeat(64) };
const rigSource = () => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") throw new Error("Expected a layered-rig source");
  return { ...source, packageId: `rig-${oldHash}`, packageHash: oldHash };
};

describe("single image generation guards", () => {
  const source = rigSource();
  const scene: SceneDocument = { ...createDefaultScene(), sources: [source] };
  const request: LayeredRigImportRequest = {
    sceneId: scene.id, sourceId: source.id, packageId: source.packageId, packageHash: source.packageHash
  };
  const replace = (patch: Partial<SceneSource>) =>
    ({ ...scene, sources: [{ ...source, ...patch } as SceneSource] });

  /** Mirrors the Studio settle step: a fresh result is applied, anything else leaves the scene alone. */
  const run = async (
    latest: LayeredRigImportContext,
    { cancelled = false, fails = false }: { cancelled?: boolean; fails?: boolean } = {}
  ) => {
    let current = latest.scene;
    const settle = vi.fn((_value: typeof next, fresh: boolean) => {
      if (fresh) current = applyLayeredRigImport(current, request, next);
    });
    const fail = vi.fn();
    await runLayeredRigImport({
      isCurrent: () => !cancelled,
      context: () => latest,
      request,
      produce: async () => {
        if (fails) throw new Error("worker failed");
        return next;
      },
      settle,
      fail
    });
    return { current, settle, fail };
  };

  it("applies a fresh result to the requesting source only", async () => {
    const { current } = await run({ scene, setupLocked: false });
    expect(current.sources[0]).toMatchObject(next);
  });

  it.each<[string, LayeredRigImportContext]>([
    ["the setup is locked", { scene, setupLocked: true }],
    ["another scene is active", { scene: { ...scene, id: "other-scene" }, setupLocked: false }],
    ["the source was removed", { scene: { ...scene, sources: [] }, setupLocked: false }],
    ["the source was locked", { scene: replace({ locked: true }), setupLocked: false }],
    ["the source was replaced", { scene: replace({ id: "replacement" }), setupLocked: false }],
    ["the package changed", { scene: replace({ packageId: "rig-newer", packageHash: "c".repeat(64) }), setupLocked: false }]
  ])("keeps the current source and package when %s", async (_name, latest) => {
    const { current, settle } = await run(latest);
    expect(settle).toHaveBeenCalledWith(next, false);
    expect(current).toBe(latest.scene);
  });

  it("also refuses a stale package inside the scene updater", () => {
    const newer = replace({ packageId: "rig-newer" });
    expect(applyLayeredRigImport(newer, request, next).sources[0]).toBe(newer.sources[0]);
    const other = { ...scene, id: "other-scene" };
    expect(applyLayeredRigImport(other, request, next)).toBe(other);
  });

  it("stays silent after cancel, whether the job succeeds or fails", async () => {
    for (const fails of [false, true]) {
      const { current, settle, fail } = await run({ scene, setupLocked: false }, { cancelled: true, fails });
      expect(settle).not.toHaveBeenCalled();
      expect(fail).not.toHaveBeenCalled();
      expect(current).toBe(scene);
    }
  });

  it("reports a failed job without touching the source", async () => {
    const { current, settle, fail } = await run({ scene, setupLocked: false }, { fails: true });
    expect(fail).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
    expect(current).toBe(scene);
  });

  it("wires the Studio inspector through the guard with lazy chunks", () => {
    const studio = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
    expect(studio).toContain("PSDから取り込む");
    expect(studio).toContain("一枚絵から自動生成 (PNG/WebP/JPEG)");
    expect(studio).toContain("キャンセル");
    expect(studio).toContain('await import("../app/webSingleImageLayeredRigImporter")');
    expect(studio).toContain('import("./LayeredRigWebGlPreview")');
    expect(studio).not.toMatch(/^import (?!type).*(webSingleImageLayeredRigImporter|\.\/LayeredRigWebGlPreview)/m);
    expect(studio).toContain("if (!result.ok) {");
    expect(studio).toContain("applyLayeredRigImport(current, request");
    expect(studio.match(/await runLayeredRigImport\(/g)).toHaveLength(2);
  });
});

describe("web posed layered-rig preview", () => {
  const anchors = {
    face: [384, 270], neck: [384, 420], mouth: [384, 369],
    eyes: { L: { lashLine: [456, 280], lashDrop: 10 }, R: { lashLine: [312, 278], lashDrop: 8 } }
  } as const;
  const neutral = createLayeredRigPreviewPose(rigSource());
  const closed = { ...neutral, blinkL: 1 };

  it("maps a source to the native pose with per-eye blink and finite clamps", () => {
    const source = { ...rigSource(), blink: 0.4, blinkL: 1.5, mouthOpen: Number.NaN, breathingAmplitude: 2 };
    expect(createLayeredRigPreviewPose(source)).toMatchObject({
      blinkL: 1, blinkR: 0.4, mouthOpen: 0, breathingAmplitude: 1, headYaw: 0
    });
  });

  it("matches the native source and side expressions", () => {
    expect(layeredRigExpression({ source: "mouth", side: null }, anchors, neutral)).toEqual([369, 0.13, 0, 1]);
    expect(layeredRigExpression({ source: "mouth", side: null }, anchors, { ...neutral, mouthOpen: 1 }))
      .toEqual([369, 1, 0, 1]);
    const [pivot, scale, drop, opacity] = layeredRigExpression({ source: "eyewhite", side: "L" }, anchors, closed);
    expect([pivot, drop]).toEqual([280, 0]);
    expect(opacity).toBeCloseTo(0);
    expect(scale).toBeCloseTo(0.06);
    const lash = layeredRigExpression({ source: "eyelash", side: "L" }, anchors, closed);
    expect([lash[0], lash[2], lash[3]]).toEqual([270, 10, 1]);
    expect(lash[1]).toBeCloseTo(0.32);
    expect(layeredRigExpression({ source: "irides", side: "R" }, anchors, closed)).toEqual([278, 1, 0, 1]);
    expect(layeredRigExpression({ source: "face", side: null }, anchors, closed)).toEqual([0, 1, 0, 1]);
    expect(layeredRigBreathingOffset(1.2, 1)).toBeCloseTo(1.5);
    expect(layeredRigBreathingOffset(Number.POSITIVE_INFINITY, 1)).toBe(0);
  });

  it("keeps the vertex deformation identical to the Android shader", () => {
    const kotlin = readFileSync(new URL(
      "../../android/app/src/main/java/com/mobilelivecaster/streaming/AndroidLayeredRigGlesRenderer.kt",
      import.meta.url
    ), "utf8");
    const native = kotlin.split('internal val vertexSource = """')[1].split('""".trimIndent()')[0];
    const lines = (code: string) => code.split("\n").map((line) => line.trim()).filter(Boolean);
    expect(lines(layeredRigVertexShader)).toEqual(lines(native));
  });

  const fakeGl = (overrides: Record<string, unknown> = {}) => {
    const calls = new Map<string, ReturnType<typeof vi.fn>>();
    const gl: Record<string, unknown> = new Proxy(overrides, {
      get(target, name: string) {
        if (name in target) return target[name];
        if (/^[A-Z_0-9]+$/.test(name)) return name === "NO_ERROR" ? 0 : name;
        if (!calls.has(name)) {
          calls.set(name, vi.fn(() => name === "getProgramParameter" ? true
            : name === "getError" ? 0
            : name.startsWith("create") ? { name } : undefined));
        }
        return calls.get(name);
      }
    });
    return gl as Record<string, ReturnType<typeof vi.fn>>;
  };
  const canvasWith = (context: unknown) =>
    ({ width: 768, height: 768, isConnected: true, getContext: () => context }) as unknown as HTMLCanvasElement;

  it("draws the generated package in drawOrder with premultiplied blending and frees every object", async () => {
    const result = await generateLayeredRigFromSingleImage(portrait().image);
    if (!result.ok) throw new Error(result.reasonCodes.join());
    const model = readLayeredRigPreviewModel(result.files);
    if (!model) throw new Error("Expected a readable preview model");
    const textures = new Map(model.layers.map((layer) => [layer.texture, { layer: layer.id } as unknown as TexImageSource]));
    const gl = fakeGl();
    const renderer = createLayeredRigRenderer(canvasWith(gl), model, textures);

    expect(renderer?.draw(neutral, 0)).toBe(true);
    expect(gl.texImage2D.mock.calls.map((call) => (call.at(-1) as { layer: string }).layer)).toEqual(model.drawOrder);
    expect(gl.drawElements).toHaveBeenCalledTimes(20);
    expect(gl.blendFunc).toHaveBeenCalledWith("ONE", "ONE_MINUS_SRC_ALPHA");

    renderer?.dispose(false);
    expect(gl.deleteTexture).toHaveBeenCalledTimes(20);
    expect(gl.deleteVertexArray).toHaveBeenCalledTimes(20);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(40);
    expect(gl.deleteShader).toHaveBeenCalledTimes(2);
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
    expect(gl.getExtension).not.toHaveBeenCalled();

    expect(createLayeredRigRenderer(canvasWith(null), model, textures)).toBeNull();
    const broken = fakeGl({ getProgramParameter: () => false });
    expect(createLayeredRigRenderer(canvasWith(broken), model, textures)).toBeNull();
    expect(broken.deleteProgram).toHaveBeenCalledTimes(1);
    const missing = fakeGl();
    expect(createLayeredRigRenderer(canvasWith(missing), model, new Map())).toBeNull();
    expect(missing.deleteTexture).toHaveBeenCalledTimes(1);

    expect(readLayeredRigPreviewModel(result.files.slice(0, 5))).toBeNull();
  });

  const layer = (id: string, texture = `${id}.png`) => ({
    id, texture, source: "eyewhite", side: "L" as const, rect: { x: 0, y: 0, width: 2, height: 2 },
    headWeight: 1, depth: 0, vertices: [0, 0, 2, 0, 0, 2], triangles: [0, 1, 2]
  });
  // Two layers are enough for the renderer and bitmap helpers, which do not validate the package.
  const smallRig: LayeredRigPreviewModel = {
    width: 768, height: 768, anchors, drawOrder: ["a", "b"], layers: [layer("a"), layer("b")]
  };

  it("uploads sway for the hair and topwear only and clears every uniform in static draws", () => {
    const layers = [
      { ...layer("front-hair"), rect: { x: 0, y: 100, width: 2, height: 200 } },
      { ...layer("back-hair"), depth: 1, rect: { x: 0, y: 120, width: 2, height: 300 } },
      { ...layer("topwear"), rect: { x: 0, y: 400, width: 2, height: 80 } },
      layer("face")
    ];
    const model = { ...smallRig, drawOrder: layers.map(({ id }) => id), layers };
    const textures = new Map(layers.map(({ texture }) => [texture, {} as TexImageSource]));
    const gl = fakeGl({ getUniformLocation: (_program: unknown, name: string) => name });
    const renderer = createLayeredRigRenderer(canvasWith(gl), model, textures);
    const uniforms = () => gl.uniform4f.mock.calls.filter(([name]) => name === "sway").map((call) => call.slice(1));
    const pose = { ...closed, headYaw: 0.5, headRoll: -0.2, breathingAmplitude: 1 };

    expect(renderer?.draw(pose, 1.2, [0.5, -0.5])).toBe(true);
    expect(uniforms()).toEqual([
      [4, -2.25, 100, Math.fround(1 / 200)],
      [-4, 2, 120, Math.fround(1 / 300)],
      [1.375, -0.9375, 420, Math.fround(1 / 60)],
      [0, 0, 0, 0]
    ]);
    gl.uniform4f.mockClear();
    expect(renderer?.draw(pose, 1.2)).toBe(true);
    const omitted = gl.uniform4f.mock.calls.slice();
    expect(uniforms()).toEqual(layers.map(() => [0, 0, 0, 0]));
    for (const sway of [[0, 0], [-0, -0], [Number.NaN, 0.5], [0.5, Infinity]] as const) {
      gl.uniform4f.mockClear();
      expect(renderer?.draw(pose, 1.2, sway)).toBe(true);
      expect(gl.uniform4f.mock.calls).toEqual(omitted);
    }
  });

  const mockPreviewFrames = () => {
    const frames = new Map<number, FrameRequestCallback>();
    let now = 0;
    let nextFrame = 0;
    const visibility = Object.assign(new EventTarget(), { hidden: false });
    const media = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal("document", visibility);
    vi.stubGlobal("performance", { now: () => now });
    vi.stubGlobal("window", {
      matchMedia: () => media,
      requestAnimationFrame: (draw: FrameRequestCallback) => {
        const id = nextFrame++;
        frames.set(id, draw);
        return id;
      },
      cancelAnimationFrame: (id: number) => frames.delete(id)
    });
    const tick = () => {
      const [id, callback] = [...frames][0];
      frames.delete(id);
      now += 16;
      callback(now - 20);
    };
    return { frames, tick, visibility, media };
  };

  it("draws the final settled zero once and leaves no RAF queued", () => {
    const { frames, tick } = mockPreviewFrames();
    const draw = vi.fn<LayeredRigRenderer["draw"]>(() => true);
    const renderer = { draw, dispose: vi.fn() };
    const motion = { current: null as LayeredRigSecondaryMotion | null };
    const onDraw = vi.fn();
    let stop = () => {};
    try {
      const rest = { ...neutral, breathingAmplitude: 0 };
      stop = startLayeredRigPreviewFrames(renderer, rest, motion, onDraw);
      expect(draw).toHaveBeenLastCalledWith(rest, 0, [0, 0]);
      expect(frames.size).toBe(0);
      stop();

      const turn = { ...rest, headYaw: 1 };
      stop = startLayeredRigPreviewFrames(renderer, turn, motion, onDraw);
      expect(draw).toHaveBeenLastCalledWith(turn, 0, [0, 0]);
      expect(frames.size).toBe(1);
      draw.mockClear();
      for (let i = 0; i < 125 && frames.size > 0; i++) tick();
      const renderedSway = draw.mock.calls.map(([, , sway]) => sway);
      expect(renderedSway[0]?.[0]).toBeLessThan(0);
      expect(renderedSway.filter((sway) => sway?.every((axis) => axis === 0))).toEqual([[0, 0]]);
      expect(renderedSway.at(-1)).toEqual([0, 0]);
      expect(frames.size).toBe(0);
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  it("clears residual sway and RAF on hidden, reduced-motion, and failed frames", () => {
    const { frames, tick, visibility, media } = mockPreviewFrames();
    const draw = vi.fn<LayeredRigRenderer["draw"]>(() => true);
    const renderer = { draw, dispose: vi.fn() };
    const motion = { current: null as LayeredRigSecondaryMotion | null };
    const onDraw = vi.fn();
    const resting = { ...neutral, breathingAmplitude: 1 };
    const turn = { ...resting, headYaw: 1 };
    let stop = () => {};
    try {
      stop = startLayeredRigPreviewFrames(renderer, resting, motion, onDraw);
      stop();
      stop = startLayeredRigPreviewFrames(renderer, turn, motion, onDraw);
      tick();
      expect(draw.mock.lastCall?.[2]?.[0]).toBeLessThan(0);

      visibility.hidden = true;
      visibility.dispatchEvent(new Event("visibilitychange"));
      expect(motion.current).toBeNull();
      expect(frames.size).toBe(0);
      visibility.hidden = false;
      visibility.dispatchEvent(new Event("visibilitychange"));
      expect(draw.mock.lastCall?.[2]).toEqual([0, 0]);
      expect(frames.size).toBe(1);

      stop();
      stop = startLayeredRigPreviewFrames(renderer, resting, motion, onDraw);
      tick();
      expect(draw.mock.lastCall?.[2]?.[0]).toBeGreaterThan(0);
      media.matches = true;
      media.dispatchEvent(new Event("change"));
      expect(draw).toHaveBeenLastCalledWith(resting, 0, undefined);
      expect(motion.current).toBeNull();
      expect(frames.size).toBe(0);
      media.matches = false;
      media.dispatchEvent(new Event("change"));
      expect(draw.mock.lastCall?.[2]).toEqual([0, 0]);

      draw.mockReturnValueOnce(false);
      tick();
      expect(onDraw).toHaveBeenLastCalledWith(false);
      expect(motion.current).toBeNull();
      expect(frames.size).toBe(0);
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  const rigFiles = (rig: unknown) => ["rig.json", "a.png", "b.png"].map((name) => ({
    name, bytes: new TextEncoder().encode(name === "rig.json" ? JSON.stringify(rig) : name)
  }));

  // A minimal package that passes the v1 contract: all 20 layers, 2x2 rects and matching PNG IHDR heads.
  const v1Layer = (id: string) => ({
    id, source: id.replace(/-[LR]$/, ""), side: id.endsWith("-L") ? "L" : id.endsWith("-R") ? "R" : null,
    texture: `${id}.png`, rect: { x: 0, y: 0, width: 2, height: 2 },
    headWeight: 1, depth: 0, vertices: [0, 0, 2, 0, 0, 2], triangles: [0, 1, 2]
  });
  type V1Layer = ReturnType<typeof v1Layer>;
  const v1Rig = {
    schemaVersion: 1, width: 768, height: 768, anchors,
    drawOrder: [...LAYERED_RIG_LAYER_IDS], layers: LAYERED_RIG_LAYER_IDS.map(v1Layer)
  };
  const pngHead = ({ width, height }: { width: number; height: number }) => {
    const bytes = new Uint8Array(33);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
  };
  const v1Files = (rig: unknown) => [
    { name: "rig.json", bytes: new TextEncoder().encode(JSON.stringify(rig)) },
    ...LAYERED_RIG_LAYER_IDS.map((id) => ({ name: `${id}.png`, bytes: pngHead({ width: 2, height: 2 }) }))
  ];
  const withLayers = (patch: (item: V1Layer, index: number) => Partial<V1Layer>) =>
    ({ ...v1Rig, layers: v1Rig.layers.map((item, index) => ({ ...item, ...patch(item, index) })) });
  const contract = (rig: unknown) => {
    const files = v1Files(rig);
    const entries = files.map(({ name, bytes }) => ({ name, kind: "file" as const, byteLength: bytes.length, head: bytes.subarray(0, 33) }));
    return validateLayeredRigPackage({ entries, rigJson: files[0].bytes });
  };

  it("accepts a minimal valid v1 package and rejects an incomplete one", () => {
    expect(contract(v1Rig)).toEqual({ ok: true });
    expect(readLayeredRigPreviewModel(v1Files(v1Rig))).not.toBeNull();
    expect(readLayeredRigPreviewModel(v1Files(v1Rig).slice(0, 19))).toBeNull();
    expect(readLayeredRigPreviewModel(rigFiles(smallRig))).toBeNull();
  });

  it("rejects an empty rig so the still image stays instead of a blank canvas", () => {
    for (const patch of [
      { drawOrder: [], layers: [] },
      { drawOrder: [] },
      { layers: [] },
      { layers: v1Rig.layers.map((item) => ({ ...item, triangles: [] })) }
    ]) {
      expect(readLayeredRigPreviewModel(v1Files({ ...v1Rig, ...patch }))).toBeNull();
    }
  });

  it.each<[string, Partial<V1Layer>]>([
    ["all-degenerate [0, 0, 0] triangles", { triangles: [0, 0, 0] }],
    ["collinear vertices", { vertices: [0, 0, 1, 1, 2, 2] }],
    ["an out-of-range triangle index", { triangles: [0, 1, 3] }],
    ["a negative triangle index", { triangles: [0, 1, -1] }],
    ["a fractional triangle index", { triangles: [0, 1, 1.5] }],
    ["a triangle count that is not a multiple of 3", { triangles: [0, 1, 2, 0] }],
    ["an odd vertex count", { vertices: [0, 0, 2, 0, 0, 2, 1] }],
    ["a non-finite vertex", { vertices: [0, 0, 2, 0, 0, null as unknown as number] }],
    ["vertices whose area product overflows to Infinity", { vertices: [0, 0, 1e200, 1e200, 2e200, 2e200] }],
    ["a vertex outside the canvas width", { vertices: [0, 0, 769, 0, 0, 2] }],
    ["a negative vertex coordinate", { vertices: [0, -1, 2, 0, 0, 2] }]
  ])("rejects a rig whose meshes violate the v1 contract: %s", (_name, patch) => {
    expect(readLayeredRigPreviewModel(v1Files(withLayers(() => patch)))).toBeNull();
  });

  it("rejects meshes over the v1 vertex limit before they could overflow Uint16 indices", () => {
    const vertices = (count: number) => {
      const values = new Array<number>(count * 2).fill(0);
      values.splice(0, 6, 0, 0, 2, 0, 0, 2);
      return values;
    };
    const overV1 = withLayers((_item, index) => index === 0 ? { vertices: vertices(2049) } : {});
    expect(contract(overV1)).toEqual({ ok: false, code: "E_VERTEX_COUNT" });
    expect(readLayeredRigPreviewModel(v1Files(overV1))).toBeNull();
    const overUint16 = withLayers((_item, index) => index === 0
      ? { vertices: vertices(65537), triangles: [0, 1, 65536] } : {});
    expect(readLayeredRigPreviewModel(v1Files(overUint16))).toBeNull();
  });

  it("rejects a rig with one invalid layer even when the others are valid", () => {
    const rig = withLayers((_item, index) => index === 0 ? { triangles: [0, 1, 9] } : {});
    expect(readLayeredRigPreviewModel(v1Files(rig))).toBeNull();
  });

  it.each<[string, unknown]>([
    ["anchors", null],
    ["a short face point", { ...anchors, face: [384] }],
    ["a non-numeric neck", { ...anchors, neck: [384, "420"] }],
    ["a null mouth coordinate", { ...anchors, mouth: [null, 369] }],
    ["eyes", { ...anchors, eyes: undefined }],
    ["eyes.L", { ...anchors, eyes: { R: anchors.eyes.R } }],
    ["eyes.R.lashLine", { ...anchors, eyes: { ...anchors.eyes, R: { lashDrop: 8 } } }],
    ["eyes.L.lashDrop", { ...anchors, eyes: { ...anchors.eyes, L: { lashLine: [456, 280] } } }]
  ])("rejects malformed anchors: %s", (_name, broken) => {
    expect(readLayeredRigPreviewModel(v1Files({ ...v1Rig, anchors: broken }))).toBeNull();
  });

  it("reports a failed frame instead of throwing when an anchor is missing at draw time", () => {
    const model = { ...smallRig, anchors: { ...anchors, eyes: { R: anchors.eyes.R } } };
    const textures = new Map(model.layers.map((item) => [item.texture, {} as TexImageSource]));
    const renderer = createLayeredRigRenderer(canvasWith(fakeGl()), model as unknown as LayeredRigPreviewModel, textures);
    expect(renderer?.draw(neutral, 0)).toBe(false);
  });

  it("closes a bitmap that resolves after another texture has already failed to decode", async () => {
    const close = vi.fn();
    let resolveLate = () => {};
    const decode = vi.fn()
      .mockRejectedValueOnce(new Error("corrupt PNG"))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveLate = () => resolve({ close }); }));
    vi.stubGlobal("createImageBitmap", decode);
    try {
      const use = vi.fn();
      const model = { ...smallRig, layers: [...smallRig.layers, layer("c", "b.png")] };
      const settled = vi.fn();
      const pending = withLayeredRigBitmaps(model, rigFiles(model), use).catch(settled);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(settled).not.toHaveBeenCalled();
      resolveLate();
      await pending;
      expect(decode).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(1);
      expect(settled).toHaveBeenCalledTimes(1);
      expect(use).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("starts on the still image and only mounts a canvas when package files are in memory", () => {
    const props = { source: rigSource(), previewUri: "data:image/png;base64,fixture" };
    const still = renderToStaticMarkup(createElement(LayeredRigWebGlPreview, props));
    expect(still).toContain('src="data:image/png;base64,fixture"');
    expect(still).not.toContain("<canvas");
    const loading = renderToStaticMarkup(createElement(LayeredRigWebGlPreview, { ...props, files: [] }));
    expect(loading).toContain('src="data:image/png;base64,fixture"');
    expect(loading).toContain('data-ready="false"');
  });
});

it("loads ZIP and PSD on demand and limits ZIP freshness to the selected source", async () => {
  const studio = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
  for (const adapter of ["webLayeredRigPsdImporter", "webLayeredRigZipImporter"]) {
    expect(studio).toContain(`await import("../app/${adapter}")`);
    expect(studio).not.toMatch(new RegExp(`^import (?!type).*${adapter}`, "m"));
  }
  const source = rigSource();
  const scene = { ...createDefaultScene(), sources: [source] };
  const { canApplyLayeredRigImport } = await import("./layeredRigImportGuard");
  const request = { ...source, sceneId: scene.id, sourceId: source.id };
  const context = { scene, setupLocked: false, selectedSourceId: "other" };
  expect(canApplyLayeredRigImport(context, request)).toBe(true);
  expect(canApplyLayeredRigImport(context, { ...request, requireSelection: true })).toBe(false);
});

it("clears the selected source's ZIP success notice when its package is removed", async () => {
  const { clearLayeredRigImportStatus } = await import("./StudioScreen");
  const notice = { kind: "zip", sourceKey: "selected", notice: "v1 パッケージを検証して適用しました" } as const;
  expect(clearLayeredRigImportStatus(notice, "selected")).toBeUndefined();
  expect(clearLayeredRigImportStatus(notice, "other")).toBe(notice);
  const studio = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
  const clearHandler = studio.match(/const clearSelectedLayeredRig = [\s\S]*?\n  \};/)?.[0];
  expect(clearHandler).toContain("clearLayeredRigImportStatus(status, selectedRigKey)");
});

it("uses complete static overrides and releases all seven inputs for normal", async () => {
  const { rigPresetPose, RigPresets } = await import("./LayeredRigControls");
  const zero = { headYaw: 0, headPitch: 0, headRoll: 0, blinkL: 0, blinkR: 0, mouthOpen: 0, breathingAmplitude: 0 };
  expect(rigPresetPose("normal")).toBeUndefined();
  expect(rigPresetPose("blink")).toEqual({ ...zero, blinkL: 1, blinkR: 1 });
  expect(rigPresetPose("mouthOpen")).toEqual({ ...zero, mouthOpen: 1 });
  expect(rigPresetPose("turnLeft")).toEqual({ ...zero, headYaw: -0.75 });
  expect(rigPresetPose("turnRight")).toEqual({ ...zero, headYaw: 0.75 });
  const html = renderToStaticMarkup(createElement(RigPresets, { value: "blink", onChange: vi.fn() }));
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  expect(html.match(/aria-pressed="false"/g)).toHaveLength(4);
});

it("omits unobserved confidence and unmeasured reconstruction, keeps measured zeros", async () => {
  const { LayeredRigDiagnosticsList } = await import("./LayeredRigControls");
  const html = renderToStaticMarkup(createElement(LayeredRigDiagnosticsList, {
    diagnostics: { grade: "review", partCount: 0, warnings: [], parts: [
      { id: "face", observedPixels: 21, absentOptional: false, confidence: 0.8679, reconstructedPixels: 0 },
      { id: "objects", observedPixels: 0, absentOptional: true, confidence: 0 }
    ] }
  }));
  expect(html).toContain("分離を確認 1 / 2");
  expect(html).toContain("86.8%");
  expect(html).toContain("元画像に見つからない任意パーツ");
  expect(html).not.toContain("確度 0%");
  expect(html.match(/補完 0 px/g)).toHaveLength(1);
});

it.each([undefined, 0, 2])("shows downfit diagnostics only for positive attempts (%s)", async downfitAttempts => {
  const { LayeredRigDiagnosticsList } = await import("./LayeredRigControls");
  const html = renderToStaticMarkup(createElement(LayeredRigDiagnosticsList, {
    diagnostics: { grade: "review", partCount: 0, warnings: [], parts: [], downfitAttempts }
  }));
  if (downfitAttempts === 2) {
    expect(html).toContain("<dt>上限に合わせた縮小</dt><dd>2 回</dd>");
  } else {
    expect(html).not.toContain("上限に合わせた縮小");
  }
});


describe("A2-06 to A2-08 anchor inspector", () => {
  const props = {
    preview: { url: "blob:test", width: 512, height: 768 }, automaticAnchors: { mouth: { x: 0.5, y: 0.48 } },
    value: {}, pending: false, locked: false, onChange: vi.fn(), onRegenerate: vi.fn()
  };
  const html = (patch: Partial<Parameters<typeof LayeredRigAnchorEditor>[0]>) =>
    renderToStaticMarkup(createElement(LayeredRigAnchorEditor, { ...props, ...patch }));

  it("distinguishes placeholders, automatic points and invalid manual pairs", () => {
    const result = html({ value: { eyeL: { x: 0.3, y: 0.4 }, eyeR: { x: 0.6, y: 0.4 } } });
    expect(result.match(/aria-invalid="true"/g)).toHaveLength(4);
    expect(result.match(/aria-describedby="[^"]+-errors"/g)).toHaveLength(4);
    expect(result.match(/>手動</g)).toHaveLength(2);
    expect(result).toContain("未検出");
    expect(result).toContain("自動");
    expect(result).toContain("50% / 48%");
    expect(result).toMatch(/disabled="">この位置で再生成/);
    expect(result).toContain('aria-label="調整する部位"');
    expect(result.match(/のピン /g)).toHaveLength(4);
  });
  it.each([{ locked: true }, { pending: true }])("disables every action %j", patch => {
    expect(html(patch).match(/disabled=""/g)).toHaveLength(10);
  });
  it("retains the session across locks and same-hash apply only while the target matches", () => {
    const source = rigSource();
    const scene = { ...createDefaultScene(), sources: [source] };
    const request = { ...source, sceneId: scene.id, sourceId: source.id, requireSelection: true };
    expect(sameRigTarget({ ...source, locked: true }, request)).toBe(true);
    expect(sameRigTarget(applyLayeredRigImport(scene, request, source).sources[0], request)).toBe(true);
    expect(sameRigTarget({ ...source, ...next }, request)).toBe(false);
    expect(sameRigTarget({ ...source, packageId: "", packageHash: "" }, request)).toBe(false);
  });
  it.each([true, false])("ignores late success or failure after supersession %s", async success => {
    const source = rigSource();
    const scene = { ...createDefaultScene(), sources: [source] };
    const request = { ...source, sceneId: scene.id, sourceId: source.id, requireSelection: true };
    let current = true;
    const settle = vi.fn(), fail = vi.fn();
    let release!: () => void;
    const task = runLayeredRigImport({
      request, context: () => ({ scene, selectedSourceId: source.id, setupLocked: false }),
      isCurrent: () => current, settle, fail,
      produce: () => new Promise((resolve, reject) => { release = () => success ? resolve(next) : reject(new Error()); })
    });
    current = false;
    release();
    await task;
    expect(settle).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });
});

describe("anchor editor interactions", () => {
  function mountEditor() {
    // The Node suite drives the rendered handlers and layout effects without a browser dependency.
    const slots: unknown[] = [];
    const cleanups = new Map<number, () => void>();
    let layoutEffects: (() => void)[] = [];
    let cursor = 0;
    vi.mocked(React.useId).mockReturnValue("anchor-editor");
    vi.mocked(React.useRef).mockImplementation(initial => {
      const index = cursor++;
      slots[index] ??= { current: initial };
      return slots[index] as { current: unknown };
    });
    vi.mocked(React.useState).mockImplementation((initial?: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], next => { slots[index] = next; }];
    });
    vi.mocked(React.useLayoutEffect).mockImplementation((effect, deps) => {
      const index = cursor++;
      const previous = slots[index] as typeof deps;
      if (deps && previous && deps.length === previous.length && deps.every((dep, i) => Object.is(dep, previous[i]))) return;
      slots[index] = deps;
      layoutEffects.push(() => {
        cleanups.get(index)?.();
        cleanups.delete(index);
        const cleanup = effect();
        if (cleanup) cleanups.set(index, cleanup);
      });
    });

    const body = { isConnected: true, matches: () => false };
    const doc = Object.assign(new EventTarget(), { body, activeElement: body as typeof body | null });
    const win = new EventTarget();
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", win);
    const image = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
    const regenerate = { disabled: false, ownerDocument: doc, focus: vi.fn() };
    const props: Parameters<typeof LayeredRigAnchorEditor>[0] = {
      preview: { url: "blob:test", width: 4096, height: 768 }, automaticAnchors: { mouth: { x: 0.5, y: 0.5 } },
      value: {}, pending: false, locked: false, onChange: vi.fn(value => { props.value = value; }), onRegenerate: vi.fn()
    };
    type NodeProps = {
      children?: React.ReactNode;
      className?: string;
      disabled?: boolean;
      ref?: { current: unknown };
      "data-part"?: string;
      "aria-pressed"?: boolean;
      onClick?: () => void;
      onKeyDown?: (event: { key: string; preventDefault: () => void }) => void;
      onPointerDown?: (event: { pointerId: number; isPrimary: boolean; button: number; clientX: number; clientY: number }) => void;
      onPointerUp?: NodeProps["onPointerDown"];
    };
    function nodes(node: React.ReactNode): React.ReactElement<NodeProps>[] {
      return React.Children.toArray(node).filter(React.isValidElement<NodeProps>)
        .flatMap(child => [child, ...nodes(child.props.children)]);
    }
    function render(patch: Partial<typeof props> = {}) {
      Object.assign(props, patch);
      cursor = 0;
      layoutEffects = [];
      const tree = nodes(LayeredRigAnchorEditor(props));
      const byClass = (className: string) => tree.find(node => node.props.className?.split(" ").includes(className))!.props;
      const picture = tree.find(node => node.type === "img")!.props;
      const regenerateButton = byClass("rig-anchor-regenerate");
      picture.ref!.current = image;
      regenerate.disabled = !!regenerateButton.disabled;
      regenerateButton.ref!.current = regenerate;
      layoutEffects.forEach(run => run());
      return {
        picture, live: byClass("rig-anchor-live").children,
        mouth: tree.find(node => node.props["data-part"] === "mouth")!.props,
        placeMouth: tree.filter(node => typeof node.props["aria-pressed"] === "boolean")[2].props
      };
    }
    return { doc, win, props, render, regenerate, unmount: () => cleanups.forEach(cleanup => cleanup()) };
  }

  afterEach(() => {
    vi.mocked(React.useId).mockReset();
    vi.mocked(React.useRef).mockReset();
    vi.mocked(React.useState).mockReset();
    vi.mocked(React.useLayoutEffect).mockReset();
    vi.unstubAllGlobals();
  });

  it("updates the live message after both one-pixel moves on a 4096px image", () => {
    const { render, props } = mountEditor();
    const right = { key: "ArrowRight", preventDefault: vi.fn() };
    render().mouth.onKeyDown!(right);
    const first = render();
    first.mouth.onKeyDown!(right);
    const second = render();

    expect(props.value.mouth?.x).toBe(2050 / 4096);
    expect(first.live).toBe("口 50.0% / 50.0% (2049, 384 px)");
    expect(second.live).toBe("口 50.0% / 50.0% (2050, 384 px)");
  });

  it("updates the live message after each of five one-pixel moves from the center of a 1129px image", () => {
    const { render, props } = mountEditor();
    const right = { key: "ArrowRight", preventDefault: vi.fn() };
    let editor = render({ preview: { ...props.preview, width: 1129 } });
    const seen = [];
    for (let step = 0; step < 5; step++) {
      editor.mouth.onKeyDown!(right);
      editor = render();
      seen.push(editor.live);
    }

    expect(seen).toEqual([
      "口 50.1% / 50.0% (566, 384 px)",
      "口 50.2% / 50.0% (567, 384 px)",
      "口 50.3% / 50.0% (568, 384 px)",
      "口 50.4% / 50.0% (569, 384 px)",
      "口 50.4% / 50.0% (570, 384 px)"
    ]);
  });

  it("preserves focus on another enabled control when regeneration ends", () => {
    const { doc, regenerate, render } = mountEditor();
    render({ pending: true });
    const otherButton = { isConnected: true, matches: () => false };
    doc.activeElement = otherButton;
    render({ pending: false });

    expect(regenerate.focus).not.toHaveBeenCalled();
    expect(doc.activeElement).toBe(otherButton);
  });

  it.each([
    ["the body after the cancel button disappears", undefined],
    ["absent", null],
    ["detached", { isConnected: false, matches: () => false }],
    ["disabled", { isConnected: true, matches: () => true }]
  ])("returns focus to regeneration when the active element is %s", (_description, activeElement) => {
    const { doc, regenerate, render } = mountEditor();
    render({ pending: true });
    doc.activeElement = activeElement === undefined ? doc.body : activeElement;
    render({ pending: false });

    expect(regenerate.focus).toHaveBeenCalledTimes(1);
  });

  it.each(["pointerup", "pointercancel"])("discards a placement press after an outside %s", outsideEvent => {
    const { win, props, render, unmount } = mountEditor();
    const press = { pointerId: 1, isPrimary: true, button: 0, clientX: 60, clientY: 70 };
    try {
      render().placeMouth.onClick!();
      const { picture } = render();
      picture.onPointerDown!(press);
      win.dispatchEvent(Object.assign(new Event(outsideEvent), { pointerId: 1 }));

      // Another press began outside the image and reused the mouse pointer ID.
      picture.onPointerUp!(press);
      expect(props.onChange).not.toHaveBeenCalled();

      picture.onPointerDown!(press);
      picture.onPointerUp!(press);
      expect(props.onChange).toHaveBeenCalledExactlyOnceWith({ mouth: { x: 0.6, y: 0.7 } });
    } finally {
      unmount();
    }
  });

  it.each(["mode exit", "unmount"])("removes placement listeners on %s", end => {
    const { win, render, unmount } = mountEditor();
    const added = vi.spyOn(win, "addEventListener");
    const removed = vi.spyOn(win, "removeEventListener");
    render().placeMouth.onClick!();
    const { placeMouth } = render();
    if (end === "mode exit") {
      placeMouth.onClick!();
      render();
    } else unmount();

    expect(added.mock.calls.map(([type]) => type)).toEqual(["pointerup", "pointercancel"]);
    expect(removed.mock.calls).toEqual(added.mock.calls);
  });
});

it("A2-07 discards rejected jobs after a context change even before ticket cleanup", async () => {
  const source = rigSource();
  const scene = { ...createDefaultScene(), sources: [source] };
  const request = { ...source, sceneId: scene.id, sourceId: source.id, requireSelection: true };
  const context = { scene, selectedSourceId: source.id, setupLocked: false };
  for (const patch of [{ selectedSourceId: "other" }, { setupLocked: true }, { scene: { ...scene, id: "other" } },
    { scene: { ...scene, sources: [] } }, { scene: { ...scene, sources: [{ ...source, locked: true }] } },
    { scene: { ...scene, sources: [{ ...source, ...next }] } }]) {
    const fail = vi.fn();
    await runLayeredRigImport({
      request, context: () => ({ ...context, ...patch }), isCurrent: () => true,
      produce: async () => { throw new Error("late image failure"); }, settle: vi.fn(), fail
    });
    expect(fail).not.toHaveBeenCalled();
  }
});
