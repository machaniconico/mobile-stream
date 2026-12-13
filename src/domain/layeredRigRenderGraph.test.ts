import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  LAYERED_RIG_PACKAGE_HASH_PATTERN,
  LAYERED_RIG_PACKAGE_ID_PATTERN,
  LAYERED_RIG_POSE_KEYS,
  resolveLayeredRigRuntimeOptions,
  withLayeredRigRuntime
} from "./layeredRigSource";
import {
  createDefaultScene,
  createSource,
  defaultAvatarMotion,
  toAndroidRenderGraph,
  toRenderGraph,
  type LayeredRigSource,
  type RenderGraphRuntime,
  type RenderNode,
  type SceneDocument,
  type SceneSource
} from "./scene";

// Acceptance tests for the layered-rig RenderGraph node contract (PR 5, R3, SPEC §7.2).

const ROOT = "/data/user/0/com.mobilelivecaster/files/layered-rig-packages";
const HASH = "a".repeat(64);
const PACKAGE_ID = `rig-${HASH}`;
const NOW_MS = 1_700_000_000_000;

const fixture: {
  poseKeys: string[];
  packageIdPattern: string;
  packageHashPattern: string;
} = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "__fixtures__", "layered-rig-render-node-contract.json"), "utf8")
);

const createRig = (overrides: Partial<LayeredRigSource> = {}): LayeredRigSource => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") {
    throw new Error(`createSource("layered-rig") returned kind ${source.kind}`);
  }
  return { ...source, packageId: PACKAGE_ID, packageHash: HASH, ...overrides };
};

const sceneWith = (sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), sources });

const iosRuntime: RenderGraphRuntime = { nowMs: NOW_MS, layeredRig: { enabled: true } };
const androidRuntime: RenderGraphRuntime = { nowMs: NOW_MS, layeredRig: { enabled: true, androidPackagesRoot: ROOT } };

// Intentionally malformed runtime values arrive from the native bridge untyped.
const malformedRuntime = (value: unknown): RenderGraphRuntime => value as RenderGraphRuntime;

const rigNodes = (graph: RenderNode[]): RenderNode[] => graph.filter((node) => node.kind === "layered-rig");

const onlyRigNode = (graph: RenderNode[]): RenderNode => {
  const nodes = rigNodes(graph);
  expect(nodes).toHaveLength(1);
  return nodes[0];
};

const sortedKeys = (record: object): string[] => Object.keys(record).sort();

const scenarios = (): LayeredRigSource[] => [
  createRig({ packageId: "rig-a", packageHash: "" }),
  createRig({
    breathingAmplitude: 0.25,
    mouthOpen: 0.5,
    blink: 0.8,
    blinkL: 0.1,
    blinkR: 0.9,
    motion: defaultAvatarMotion({ headYaw: 0.4, headPitch: -0.2, headRoll: 0.1 })
  }),
  createRig({
    breathingAmplitude: Number.NEGATIVE_INFINITY,
    mouthOpen: Number.NaN,
    blink: Number.POSITIVE_INFINITY,
    blinkL: Number.NaN,
    blinkR: Number.POSITIVE_INFINITY,
    motion: defaultAvatarMotion({ headYaw: Number.POSITIVE_INFINITY, headPitch: Number.NaN, headRoll: Number.NEGATIVE_INFINITY })
  }),
  createRig({
    breathingAmplitude: 5,
    mouthOpen: 3,
    blink: -2,
    blinkL: -1,
    blinkR: 7,
    motion: defaultAvatarMotion({ headYaw: 9, headPitch: -9, headRoll: 2 })
  })
];

describe("layered-rig render graph contract", () => {
  // T-B01
  it("omits layered-rig nodes unless the flag is strictly true", () => {
    const scene = sceneWith([createSource("solid"), createRig(), createSource("image")]);
    const runtimes: RenderGraphRuntime[] = [
      {},
      { layeredRig: {} },
      { layeredRig: { enabled: false } },
      malformedRuntime({ layeredRig: { enabled: "true" } }),
      malformedRuntime({ layeredRig: { enabled: 1 } })
    ];

    for (const runtime of runtimes) {
      for (const graph of [
        toRenderGraph(scene, runtime),
        toAndroidRenderGraph(scene, { ...runtime, layeredRig: { ...runtime.layeredRig, androidPackagesRoot: ROOT } })
      ]) {
        expect(rigNodes(graph), JSON.stringify(runtime)).toHaveLength(0);
        expect(graph.map((node) => node.kind)).toEqual(["solid", "image"]);
        expect(graph.map((node) => node.order)).toEqual([0, 1]);
      }
    }
  });

  // T-B02
  it("emits the iOS node with the package id as packageDirectory", () => {
    const rig = createRig();
    const node = onlyRigNode(toRenderGraph(sceneWith([rig]), iosRuntime));

    expect(node.id).toBe(rig.id);
    expect(sortedKeys(node.payload)).toEqual([
      "blink",
      "breathing",
      "headPitch",
      "headRoll",
      "headYaw",
      "mouthOpen",
      "packageDirectory",
      "packageHash"
    ]);
    expect(node.payload.packageDirectory).toBe(rig.packageId);
    expect(node.payload.packageHash).toBe(HASH);
  });

  // T-B03
  it("omits the packageHash key when the hash is unknown", () => {
    const node = onlyRigNode(toRenderGraph(sceneWith([createRig({ packageHash: "" })]), iosRuntime));

    expect("packageHash" in node.payload).toBe(false);
    const serialized = JSON.stringify(node);
    expect(serialized).not.toContain("packageHash");
    expect(serialized).not.toContain("null");
  });

  // T-B04
  it("emits only finite numbers and strings", () => {
    for (const rig of scenarios()) {
      for (const graph of [toRenderGraph(sceneWith([rig]), iosRuntime), toAndroidRenderGraph(sceneWith([rig]), androidRuntime)]) {
        const node = onlyRigNode(graph);
        for (const [key, value] of Object.entries(node.payload)) {
          const valid = typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
          expect(valid, `${key}=${String(value)}`).toBe(true);
        }
        expect(JSON.parse(JSON.stringify(node.payload))).toStrictEqual(node.payload);
      }
    }
  });

  // T-B05
  it("emits the Android node as an absolute path under the packages root", () => {
    const rig = createRig();
    const node = onlyRigNode(toAndroidRenderGraph(sceneWith([rig]), androidRuntime));

    expect(node.payload.packageDirectory).toBe(`${ROOT}/${rig.packageId}`);
    expect(String(node.payload.packageDirectory).length).toBeLessThanOrEqual(1024);

    const maxRoot = `/${"a".repeat(900 - 1 - 1 - "layered-rig-packages".length)}/layered-rig-packages`;
    expect(maxRoot).toHaveLength(900);
    const maxNode = onlyRigNode(
      toAndroidRenderGraph(sceneWith([rig]), { layeredRig: { enabled: true, androidPackagesRoot: maxRoot } })
    );
    expect(maxNode.payload.packageDirectory).toBe(`${maxRoot}/${rig.packageId}`);
    expect(String(maxNode.payload.packageDirectory).length).toBeLessThanOrEqual(1024);
  });

  // T-B06
  it("omits the Android node when the packages root is missing or malformed", () => {
    const tooLong = `/${"a".repeat(901 - 1 - 1 - "layered-rig-packages".length)}/layered-rig-packages`;
    expect(tooLong).toHaveLength(901);
    const roots: Array<string | undefined> = [
      undefined,
      "",
      "relative/layered-rig-packages",
      `${ROOT}/`,
      "/x/other",
      "/x/../layered-rig-packages",
      "/x//layered-rig-packages",
      "file:///x/layered-rig-packages",
      "/x\u0000y/layered-rig-packages",
      tooLong
    ];
    const scene = sceneWith([createSource("solid"), createRig()]);

    for (const androidPackagesRoot of roots) {
      const graph = toAndroidRenderGraph(scene, { layeredRig: { enabled: true, androidPackagesRoot } });
      expect(rigNodes(graph), JSON.stringify(androidPackagesRoot)).toHaveLength(0);
      expect(graph.map((node) => node.kind)).toEqual(["solid"]);
    }
  });

  // T-B07
  it("ignores the Android packages root for the iOS graph", () => {
    const rig = createRig();
    const node = onlyRigNode(toRenderGraph(sceneWith([rig]), androidRuntime));

    expect(node.payload.packageDirectory).toBe(rig.packageId);
  });

  // T-B08
  it("omits sources without a package id or visibility", () => {
    for (const rig of [createRig({ packageId: "", packageHash: "" }), createRig({ visible: false })]) {
      const scene = sceneWith([rig]);
      expect(rigNodes(toRenderGraph(scene, iosRuntime))).toHaveLength(0);
      expect(rigNodes(toAndroidRenderGraph(scene, androidRuntime))).toHaveLength(0);
    }
  });

  // T-B09
  it("maps head pose from motion and clamps it", () => {
    const rig = createRig({ motion: defaultAvatarMotion({ headYaw: 0.4, headPitch: -5, headRoll: Number.NaN }) });
    const node = onlyRigNode(toRenderGraph(sceneWith([rig]), iosRuntime));

    expect(node.payload.headYaw).toBe(0.4);
    expect(node.payload.headPitch).toBe(-1);
    expect(node.payload.headRoll).toBe(0);
  });

  // T-B10
  it("emits common blink and optional per-eye blink", () => {
    const common = onlyRigNode(toRenderGraph(sceneWith([createRig({ blink: 0.8 })]), iosRuntime));
    expect(common.payload.blink).toBe(0.8);
    expect("blinkL" in common.payload).toBe(false);
    expect("blinkR" in common.payload).toBe(false);

    const leftOnly = onlyRigNode(toRenderGraph(sceneWith([createRig({ blink: 0.8, blinkL: 0.1 })]), iosRuntime));
    expect(leftOnly.payload.blink).toBe(0.8);
    expect(leftOnly.payload.blinkL).toBe(0.1);
    expect("blinkR" in leftOnly.payload).toBe(false);

    const invalidLeft = onlyRigNode(toRenderGraph(sceneWith([createRig({ blink: 0.8, blinkL: Number.NaN })]), iosRuntime));
    expect("blinkL" in invalidLeft.payload).toBe(false);
    expect(invalidLeft.payload.blink).toBe(0.8);
  });

  // T-B11
  it("takes breathing from breathingAmplitude, not from motion", () => {
    const rig = createRig({ breathingAmplitude: 0.25, motion: defaultAvatarMotion({ breathing: 0.9 }) });
    const node = onlyRigNode(toRenderGraph(sceneWith([rig]), iosRuntime));

    expect(node.payload.breathing).toBe(0.25);
  });

  // T-B12
  it("emits every renderable layered-rig source in scene order", () => {
    const first = createRig({ packageId: "rig-first" });
    const second = createRig({ packageId: "rig-second" });

    const adjacent = rigNodes(toRenderGraph(sceneWith([first, second]), iosRuntime));
    expect(adjacent.map((node) => node.id)).toEqual([first.id, second.id]);
    expect(adjacent.map((node) => node.order)).toEqual([0, 1]);
    expect(adjacent.map((node) => node.payload.packageDirectory)).toEqual(["rig-first", "rig-second"]);

    const separated = toAndroidRenderGraph(sceneWith([first, createSource("solid"), second]), androidRuntime);
    expect(separated.map((node) => node.kind)).toEqual(["layered-rig", "solid", "layered-rig"]);
    expect(separated.map((node) => node.order)).toEqual([0, 1, 2]);
    expect(rigNodes(separated).map((node) => node.payload.packageDirectory)).toEqual([
      `${ROOT}/rig-first`,
      `${ROOT}/rig-second`
    ]);
  });

  // T-B13
  it("matches the shared render-node fixture constants", () => {
    expect(fixture.poseKeys).toEqual([...LAYERED_RIG_POSE_KEYS]);
    expect(fixture.packageIdPattern).toBe(LAYERED_RIG_PACKAGE_ID_PATTERN.source);
    expect(fixture.packageHashPattern).toBe(LAYERED_RIG_PACKAGE_HASH_PATTERN.source);
  });

  // T-B14
  it("satisfies the Android parser rules for every emitted payload", () => {
    const allowedKeys = new Set([
      "packageDirectory",
      "packageHash",
      "headYaw",
      "headPitch",
      "headRoll",
      "mouthOpen",
      "blink",
      "blinkL",
      "blinkR",
      "breathing"
    ]);
    const signedKeys = new Set(["headYaw", "headPitch", "headRoll"]);
    const emitted = scenarios().flatMap((rig) => rigNodes(toAndroidRenderGraph(sceneWith([rig]), androidRuntime)));
    expect(emitted).toHaveLength(scenarios().length);

    for (const node of emitted) {
      const payload = node.payload;
      for (const key of Object.keys(payload)) {
        expect(allowedKeys.has(key), `unexpected key ${key}`).toBe(true);
      }
      const directory = String(payload.packageDirectory);
      expect(directory.startsWith(`${ROOT}/`)).toBe(true);
      expect(LAYERED_RIG_PACKAGE_ID_PATTERN.test(directory.slice(ROOT.length + 1))).toBe(true);
      if ("packageHash" in payload) {
        expect(LAYERED_RIG_PACKAGE_HASH_PATTERN.test(String(payload.packageHash))).toBe(true);
      }
      for (const key of ["headYaw", "headPitch", "headRoll", "mouthOpen", "blink", "blinkL", "blinkR", "breathing"]) {
        if (!(key in payload)) {
          continue;
        }
        const value = payload[key];
        expect(typeof value, key).toBe("number");
        expect(Number.isFinite(value), key).toBe(true);
        const min = signedKeys.has(key) ? -1 : 0;
        expect(value as number, key).toBeGreaterThanOrEqual(min);
        expect(value as number, key).toBeLessThanOrEqual(1);
      }
    }
  });

  // T-B15
  it("resolves runtime options from native constants", () => {
    expect(resolveLayeredRigRuntimeOptions({ layeredRigEnabled: true, layeredRigPackagesRoot: ROOT })).toEqual({
      enabled: true,
      androidPackagesRoot: ROOT
    });
    expect(resolveLayeredRigRuntimeOptions({ layeredRigEnabled: "true" })).toEqual({ enabled: false });
    expect(resolveLayeredRigRuntimeOptions(null)).toEqual({ enabled: false });
    expect(resolveLayeredRigRuntimeOptions(42)).toEqual({ enabled: false });
  });

  // T-B16
  it("fills layeredRig runtime only when absent", () => {
    const constants = { layeredRigEnabled: true, layeredRigPackagesRoot: ROOT };

    const filled = withLayeredRigRuntime({ nowMs: 1 }, constants);
    expect(filled.nowMs).toBe(1);
    expect(filled.layeredRig).toEqual({ enabled: true, androidPackagesRoot: ROOT });

    const existing: RenderGraphRuntime = { layeredRig: { enabled: false } };
    const kept = withLayeredRigRuntime(existing, constants);
    expect(kept).toEqual({ layeredRig: { enabled: false } });
    expect(kept.layeredRig).toBe(existing.layeredRig);
  });

  // T-B17
  it("leaves graphs without layered-rig untouched by the flag", () => {
    const scene = createDefaultScene();
    const plainRuntime: RenderGraphRuntime = { nowMs: NOW_MS };

    expect(toRenderGraph(scene, { ...plainRuntime, layeredRig: { enabled: true } })).toEqual(toRenderGraph(scene, plainRuntime));
    expect(toAndroidRenderGraph(scene, androidRuntime)).toEqual(toAndroidRenderGraph(scene, plainRuntime));
    expect(toRenderGraph(scene, { ...plainRuntime, layeredRig: { enabled: false } })).toEqual(
      toRenderGraph(scene, plainRuntime)
    );
  });
});
