import { describe, expect, it } from "vitest";
import { collectLayeredRigPackageIds } from "./layeredRigSource";
import {
  createDefaultScene,
  createSource,
  defaultAvatarMotion,
  normalizeSceneCollection,
  normalizeSceneDocument,
  stripTransientSceneRuntime,
  type LayeredRigSource,
  type SceneCollection,
  type SceneDocument,
  type SceneSource,
  type SourceKind
} from "./scene";

// Acceptance tests for the layered-rig scene source (PR 5, R3, SPEC §7.1).

const HASH = "a".repeat(64);
const PACKAGE_ID = `rig-${HASH}`;

const createRig = (overrides: Partial<LayeredRigSource> = {}): LayeredRigSource => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") {
    throw new Error(`createSource("layered-rig") returned kind ${source.kind}`);
  }
  return { ...source, ...overrides };
};

const sceneWith = (sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), sources });

// Builds the raw (untrusted, possibly malformed) JSON-shaped source the persistence layer would read back.
const rawRig = (overrides: Record<string, unknown> = {}, omit: string[] = []): Record<string, unknown> => {
  const raw: Record<string, unknown> = { ...createRig(), ...overrides };
  for (const key of omit) {
    delete raw[key];
  }
  return raw;
};

const normalizeRaw = (raw: Record<string, unknown>): LayeredRigSource => {
  const scene = normalizeSceneDocument({ ...createDefaultScene(), sources: [raw] });
  const source = scene.sources[0];
  if (!source || source.kind !== "layered-rig") {
    throw new Error(`layered-rig source was not retained (got ${String(source?.kind)})`);
  }
  return source;
};

const findRigs = (scene: SceneDocument): LayeredRigSource[] =>
  scene.sources.flatMap((source) => (source.kind === "layered-rig" ? [source] : []));

describe("layered-rig scene source", () => {
  // T-A01
  it("creates a layered-rig source with neutral defaults", () => {
    const source = createSource("layered-rig");

    expect(Object.keys(source).sort()).toEqual(
      [
        "id",
        "kind",
        "name",
        "visible",
        "locked",
        "blendMode",
        "transform",
        "packageId",
        "packageHash",
        "breathingAmplitude",
        "mouthOpen",
        "blink",
        "motion"
      ].sort()
    );
    expect(source.id.startsWith("source-layered-rig")).toBe(true);
    expect(source).toMatchObject({
      kind: "layered-rig",
      name: "Layered Rig",
      visible: true,
      locked: false,
      blendMode: "normal",
      packageId: "",
      packageHash: "",
      breathingAmplitude: 1,
      mouthOpen: 0,
      blink: 0,
      motion: defaultAvatarMotion()
    });
    expect(source.transform).toMatchObject({ x: 0.12, y: 0.12, width: 0.32, height: 0.24 });
    expect(source.transform).toEqual(createSource("pngtuber").transform);
    expect("blinkL" in source).toBe(false);
    expect("blinkR" in source).toBe(false);
  });

  // T-A02
  it("keeps all eight legacy kinds and layered-rig when normalizing a mixed scene", () => {
    const kinds: SourceKind[] = ["screen", "pngtuber", "live2d", "vrm", "image", "solid", "text", "chat", "layered-rig"];
    const scene = normalizeSceneDocument(sceneWith(kinds.map((kind) => createSource(kind))));

    expect(scene.sources.map((source) => source.kind)).toEqual(kinds);
  });

  // T-A03
  it("round-trips a valid layered-rig source through JSON persistence", () => {
    const scene = sceneWith([createRig({ packageId: PACKAGE_ID, packageHash: HASH, breathingAmplitude: 0.4 })]);

    expect(normalizeSceneDocument(JSON.parse(JSON.stringify(scene)))).toEqual(scene);
  });

  // T-A04
  it("is idempotent", () => {
    const dirty = sceneWith([
      rawRig({
        packageId: " rig-a",
        packageHash: "A".repeat(64),
        breathingAmplitude: "0.5",
        mouthOpen: 7,
        blink: -3,
        blinkL: 4,
        blinkR: "x",
        motion: { headYaw: 9, headPitch: Number.NaN },
        packageDirectory: "/abs/rig-a",
        expression: "happy"
      }) as unknown as SceneSource,
      rawRig({ packageId: "rig-ok", packageHash: HASH, blinkR: 0.25 }) as unknown as SceneSource
    ]);

    const once = normalizeSceneDocument(dirty);
    const twice = normalizeSceneDocument(once);

    expect(findRigs(once)).toHaveLength(2);
    expect(twice).toEqual(once);
  });

  // T-A05
  it("rejects unsafe package ids", () => {
    const unsafeIds: unknown[] = [
      "",
      " ",
      " rig-a",
      "rig-a ",
      "rig-a\n",
      "../rig",
      "rig/a",
      "/abs/rig-a",
      "file:///x/rig-a",
      "rig\\a",
      "rig\u0000a",
      ".rig",
      "-rig",
      "_rig",
      "rig.a",
      "リグ",
      "a".repeat(97),
      5,
      null,
      {},
      []
    ];

    for (const packageId of unsafeIds) {
      const source = normalizeRaw(rawRig({ packageId, packageHash: HASH }));
      expect(source.packageId, `packageId ${JSON.stringify(packageId)}`).toBe("");
    }
  });

  // T-A06
  it("accepts package ids at the pattern boundaries", () => {
    const boundaryIds = ["a", "A0_-", "a".repeat(96), `rig-${HASH}`];

    for (const packageId of boundaryIds) {
      expect(normalizeRaw(rawRig({ packageId })).packageId).toBe(packageId);
    }
  });

  // T-A07
  it("accepts only 64 lowercase hex package hashes", () => {
    expect(normalizeRaw(rawRig({ packageId: "rig-a", packageHash: HASH })).packageHash).toBe(HASH);

    const invalidHashes: unknown[] = ["A".repeat(64), "a".repeat(63), "a".repeat(65), `g${"a".repeat(63)}`, "", 5, null];
    for (const packageHash of invalidHashes) {
      const source = normalizeRaw(rawRig({ packageId: "rig-a", packageHash }));
      expect(source.packageHash, `packageHash ${JSON.stringify(packageHash)}`).toBe("");
      expect(source.packageId).toBe("rig-a");
    }
  });

  // T-A08
  it("clears the package hash when the package id is invalid", () => {
    const source = normalizeRaw(rawRig({ packageId: "../rig", packageHash: HASH }));

    expect(source.packageId).toBe("");
    expect(source.packageHash).toBe("");
  });

  // T-A09
  it("sanitizes non-finite and out-of-range numbers", () => {
    const amplitudeInputs: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, "0.5", null, undefined, -1, 2];
    const amplitudes = amplitudeInputs.map((value) =>
      value === undefined
        ? normalizeRaw(rawRig({}, ["breathingAmplitude"])).breathingAmplitude
        : normalizeRaw(rawRig({ breathingAmplitude: value })).breathingAmplitude
    );
    expect(amplitudes).toEqual([1, 1, 1, 1, 1, 0, 1]);

    for (const key of ["mouthOpen", "blink"] as const) {
      const values = [Number.NaN, -1, 2].map((value) => normalizeRaw(rawRig({ [key]: value }))[key]);
      expect(values, key).toEqual([0, 0, 1]);
    }
  });

  // T-A10
  it("keeps per-eye blink only when finite", () => {
    const kept = normalizeRaw(rawRig({ blinkL: 0.3, blinkR: 5 }));
    expect(kept.blinkL).toBe(0.3);
    expect(kept.blinkR).toBe(1);

    const rejected: unknown[] = ["0.5", null, Number.NaN, Number.POSITIVE_INFINITY, true];
    for (const value of rejected) {
      const source = normalizeRaw(rawRig({ blinkL: value, blinkR: value }));
      expect("blinkL" in source, `blinkL ${String(value)}`).toBe(false);
      expect("blinkR" in source, `blinkR ${String(value)}`).toBe(false);
    }
  });

  // T-A11
  it("normalizes motion with the shared avatar rules", () => {
    expect(normalizeRaw(rawRig({ motion: "x" })).motion).toEqual(defaultAvatarMotion());

    const clamped = normalizeRaw(rawRig({ motion: { headYaw: 5, headPitch: Number.NaN } })).motion;
    expect(clamped.headYaw).toBe(1);
    expect(clamped.headPitch).toBe(0);
  });

  // T-A12
  it("drops unknown fields and path aliases", () => {
    const source = normalizeRaw(
      rawRig({
        packageDirectory: "/data/x/rig-a",
        expression: "happy",
        foo: 1,
        package: "rig-a"
      })
    );

    expect(Object.keys(source).sort()).toEqual(
      [
        "id",
        "kind",
        "name",
        "visible",
        "locked",
        "blendMode",
        "transform",
        "packageId",
        "packageHash",
        "breathingAmplitude",
        "mouthOpen",
        "blink",
        "motion"
      ].sort()
    );
    expect(source.packageId).toBe("");
  });

  // T-A13
  it("falls back to defaults for missing base fields", () => {
    const scene = normalizeSceneDocument({ ...createDefaultScene(), sources: [{ kind: "layered-rig" }] });
    const [source] = findRigs(scene);

    expect(source).toBeDefined();
    expect(source.id.startsWith("source-layered-rig")).toBe(true);
    expect(source.name).toBe("Layered Rig");
    expect(source.blendMode).toBe("normal");
  });

  // T-A14
  it("resets transient pose but keeps the package binding when stripping runtime", () => {
    const rig = createRig({
      packageId: PACKAGE_ID,
      packageHash: HASH,
      breathingAmplitude: 0.4,
      mouthOpen: 0.7,
      blink: 0.5,
      blinkL: 0.2,
      blinkR: 0.3,
      motion: defaultAvatarMotion({ headYaw: 0.5, headPitch: -0.25 })
    });

    const [stripped] = findRigs(stripTransientSceneRuntime(sceneWith([rig])));

    expect(stripped.mouthOpen).toBe(0);
    expect(stripped.blink).toBe(0);
    expect(stripped.motion).toEqual(defaultAvatarMotion());
    expect("blinkL" in stripped).toBe(false);
    expect("blinkR" in stripped).toBe(false);
    expect(stripped.packageId).toBe(PACKAGE_ID);
    expect(stripped.packageHash).toBe(HASH);
    expect(stripped.breathingAmplitude).toBe(0.4);
  });

  // T-A15
  it("persists layered-rig sources in every scene of a collection", () => {
    const sceneA: SceneDocument = { ...sceneWith([createRig({ packageId: "rig-a" })]), id: "scene-a", name: "A" };
    const sceneB: SceneDocument = { ...sceneWith([createRig({ packageId: "rig-b" })]), id: "scene-b", name: "B" };
    const collection: SceneCollection = {
      version: 1,
      activeSceneId: "scene-a",
      transition: { kind: "cut", durationMs: 0 },
      scenes: [sceneA, sceneB]
    };

    const normalized = normalizeSceneCollection(JSON.parse(JSON.stringify(collection)));
    expect(normalized.scenes.map((scene) => findRigs(scene).map((rig) => rig.packageId))).toEqual([["rig-a"], ["rig-b"]]);

    const legacy = normalizeSceneCollection({ ...sceneA });
    expect(legacy.scenes).toHaveLength(1);
    expect(findRigs(legacy.scenes[0]).map((rig) => rig.packageId)).toEqual(["rig-a"]);
  });

  // T-A16
  it("collects unique package ids across scenes", () => {
    const sceneA: SceneDocument = {
      ...sceneWith([createRig({ packageId: "a" }), createRig({ packageId: "" })]),
      id: "scene-a"
    };
    const sceneB: SceneDocument = {
      ...sceneWith([createRig({ packageId: "b" }), createRig({ packageId: "a" })]),
      id: "scene-b"
    };
    const collection: SceneCollection = {
      version: 1,
      activeSceneId: "scene-a",
      transition: { kind: "cut", durationMs: 0 },
      scenes: [sceneA, sceneB]
    };

    expect(collectLayeredRigPackageIds(collection)).toEqual(["a", "b"]);
    expect(collectLayeredRigPackageIds(sceneA)).toEqual(["a"]);
  });

  // T-A17
  it("keeps scene and collection version at 1", () => {
    const scene = normalizeSceneDocument(sceneWith([createRig({ packageId: "rig-a" })]));
    const collection = normalizeSceneCollection({
      version: 1,
      activeSceneId: scene.id,
      transition: { kind: "cut", durationMs: 0 },
      scenes: [scene]
    });

    expect(scene.version).toBe(1);
    expect(collection.version).toBe(1);
    expect(collection.scenes.every((entry) => entry.version === 1)).toBe(true);
  });
});
