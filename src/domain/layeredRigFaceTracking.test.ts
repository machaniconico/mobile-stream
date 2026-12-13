import { describe, expect, it } from "vitest";
import {
  applyFaceTrackingRuntime,
  clearFaceTrackingMotion,
  createFaceTrackingRuntimeState,
  defaultFaceTrackingProfile,
  type FaceTrackingProfile,
  type FaceTrackingRuntimeState
} from "./faceTracking";
import {
  createDefaultScene,
  createSource,
  defaultAvatarMotion,
  toRenderGraph,
  type LayeredRigSource,
  type SceneDocument,
  type SceneSource
} from "./scene";

// Acceptance tests for layered-rig face tracking (PR 5, R3, SPEC §7.3).
// Unless noted: profile.enabled is true, inputMode is not native-camera, and runtime.status is "tracking".

const HASH = "a".repeat(64);
const PACKAGE_ID = `rig-${HASH}`;

const profile = (overrides: Partial<FaceTrackingProfile> = {}): FaceTrackingProfile => ({
  ...defaultFaceTrackingProfile,
  enabled: true,
  inputMode: "simulated",
  ...overrides
});

const runtime = (overrides: Partial<FaceTrackingRuntimeState> = {}): FaceTrackingRuntimeState => ({
  ...createFaceTrackingRuntimeState(0),
  status: "tracking",
  ...overrides
});

// Runtime state with no per-eye values at all (the keys are optional on the type).
const runtimeWithoutPerEye = (overrides: Partial<FaceTrackingRuntimeState> = {}): FaceTrackingRuntimeState => {
  const state = runtime(overrides);
  if (!("leftEyeSquint" in overrides)) delete state.leftEyeSquint;
  if (!("rightEyeSquint" in overrides)) delete state.rightEyeSquint;
  return state;
};

const createRig = (overrides: Partial<LayeredRigSource> = {}): LayeredRigSource => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") {
    throw new Error(`createSource("layered-rig") returned kind ${source.kind}`);
  }
  return { ...source, packageId: PACKAGE_ID, packageHash: HASH, ...overrides };
};

const sceneWith = (sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), sources });

const rigOf = (scene: SceneDocument): LayeredRigSource => {
  const rig = scene.sources.find((source) => source.kind === "layered-rig");
  if (!rig || rig.kind !== "layered-rig") {
    throw new Error("scene has no layered-rig source");
  }
  return rig;
};

const sourceById = (scene: SceneDocument, id: string): SceneSource => {
  const source = scene.sources.find((entry) => entry.id === id);
  if (!source) {
    throw new Error(`missing source ${id}`);
  }
  return source;
};

describe("layered-rig face tracking", () => {
  // T-C01
  it("applies tracked mouth, blink, and head motion to a layered-rig source", () => {
    const live2d = createSource("live2d");
    const rig = createRig();
    const next = applyFaceTrackingRuntime(
      sceneWith([live2d, rig]),
      runtime({ mouthOpen: 0.6, blink: 0.4, yaw: 0.5, pitch: -0.3, roll: 0.2 }),
      profile()
    );

    const nextRig = rigOf(next);
    const nextLive2d = sourceById(next, live2d.id);
    expect(nextRig.mouthOpen).toBe(0.6);
    expect(nextRig.blink).toBe(0.4);
    expect(nextLive2d.kind).toBe("live2d");
    if (nextLive2d.kind === "live2d") {
      expect(nextLive2d.motion).not.toEqual(defaultAvatarMotion());
      expect(nextRig.motion).toEqual(nextLive2d.motion);
    }
  });

  // T-C02
  it("crosses screen-side eye values onto character-side blink keys", () => {
    const rig = createRig();
    const next = applyFaceTrackingRuntime(
      sceneWith([rig]),
      runtime({ leftEyeSquint: 0.9, rightEyeSquint: 0.1 }),
      profile()
    );

    const nextRig = rigOf(next);
    expect(nextRig.blinkR).toBe(0.9);
    expect(nextRig.blinkL).toBe(0.1);

    const [node] = toRenderGraph(next, { layeredRig: { enabled: true } });
    expect(node.kind).toBe("layered-rig");
    expect(node.payload.blinkR).toBe(0.9);
    expect(node.payload.blinkL).toBe(0.1);
  });

  // T-C03
  it("omits per-eye blink when the runtime has no per-eye values", () => {
    const next = applyFaceTrackingRuntime(sceneWith([createRig()]), runtimeWithoutPerEye({ blink: 0.4 }), profile());

    const nextRig = rigOf(next);
    expect("blinkL" in nextRig).toBe(false);
    expect("blinkR" in nextRig).toBe(false);

    const [node] = toRenderGraph(next, { layeredRig: { enabled: true } });
    expect("blinkL" in node.payload).toBe(false);
    expect("blinkR" in node.payload).toBe(false);
    expect(node.payload.blink).toBe(0.4);
  });

  // T-C04
  it("treats each eye independently", () => {
    const next = applyFaceTrackingRuntime(
      sceneWith([createRig()]),
      runtimeWithoutPerEye({ leftEyeSquint: 0.7 }),
      profile()
    );

    const nextRig = rigOf(next);
    expect(nextRig.blinkR).toBe(0.7);
    expect("blinkL" in nextRig).toBe(false);
  });

  // T-C05
  it("drops non-finite per-eye values", () => {
    const next = applyFaceTrackingRuntime(
      sceneWith([createRig({ blinkL: 0.2, blinkR: 0.3 })]),
      runtime({ leftEyeSquint: Number.NaN, rightEyeSquint: Number.POSITIVE_INFINITY }),
      profile()
    );

    const nextRig = rigOf(next);
    expect("blinkL" in nextRig).toBe(false);
    expect("blinkR" in nextRig).toBe(false);
  });

  // T-C06
  it("scales controls while tracking is lost", () => {
    const next = applyFaceTrackingRuntime(
      sceneWith([createRig()]),
      runtime({ status: "lost", mouthOpen: 1, blink: 1, leftEyeSquint: 1, rightEyeSquint: 1 }),
      profile()
    );

    const nextRig = rigOf(next);
    expect(nextRig.mouthOpen).toBeCloseTo(0.35, 12);
    expect(nextRig.blink).toBeCloseTo(0.35, 12);
    expect(nextRig.blinkL).toBeCloseTo(0.35, 12);
    expect(nextRig.blinkR).toBeCloseTo(0.35, 12);
  });

  // T-C07
  it("clamps scaled values into range", () => {
    const next = applyFaceTrackingRuntime(
      sceneWith([createRig()]),
      runtime({ mouthOpen: 3, leftEyeSquint: 9 }),
      profile()
    );

    const nextRig = rigOf(next);
    expect(nextRig.mouthOpen).toBe(1);
    expect(nextRig.blinkR).toBe(1);
  });

  // T-C08
  it("returns to neutral motion when tracking is disabled", () => {
    const rig = createRig({
      mouthOpen: 0.5,
      blinkL: 0.2,
      blinkR: 0.3,
      motion: defaultAvatarMotion({ headYaw: 0.6, headPitch: -0.4 })
    });
    const next = applyFaceTrackingRuntime(sceneWith([rig]), runtime({ mouthOpen: 0.9 }), profile({ enabled: false }));

    const nextRig = rigOf(next);
    expect(nextRig.motion).toEqual(defaultAvatarMotion());
    expect(nextRig.mouthOpen).toBe(0.5);
    expect("blinkL" in nextRig).toBe(false);
    expect("blinkR" in nextRig).toBe(false);
  });

  // T-C09
  it("clears layered-rig motion with clearFaceTrackingMotion", () => {
    const rig = createRig({
      mouthOpen: 0.5,
      blinkL: 0.2,
      blinkR: 0.3,
      motion: defaultAvatarMotion({ headYaw: 0.6, headPitch: -0.4 })
    });
    const next = clearFaceTrackingMotion(sceneWith([rig]));

    const nextRig = rigOf(next);
    expect(nextRig.motion).toEqual(defaultAvatarMotion());
    expect(nextRig.mouthOpen).toBe(0.5);
    expect("blinkL" in nextRig).toBe(false);
    expect("blinkR" in nextRig).toBe(false);
  });

  // T-C10
  it("does not change existing avatar sources in the same scene", () => {
    const pngtuber = createSource("pngtuber");
    const live2d = createSource("live2d");
    const vrm = createSource("vrm");
    const tracked = runtime({ mouthOpen: 0.6, blink: 0.4, yaw: 0.5, leftEyeSquint: 0.9, rightEyeSquint: 0.1 });
    const trackingProfile = profile();

    const without = applyFaceTrackingRuntime(sceneWith([pngtuber, live2d, vrm]), tracked, trackingProfile);
    const rig = createRig();
    const withRig = applyFaceTrackingRuntime(sceneWith([pngtuber, live2d, vrm, rig]), tracked, trackingProfile);

    for (const source of [pngtuber, live2d, vrm]) {
      expect(sourceById(withRig, source.id)).toEqual(sourceById(without, source.id));
    }
    expect("expression" in rigOf(withRig)).toBe(false);
  });
});
