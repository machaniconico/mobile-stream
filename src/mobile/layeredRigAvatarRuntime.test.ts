import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyFaceTrackingRuntime,
  clearFaceTrackingMotion,
  createFaceTrackingRuntimeState,
  defaultFaceTrackingProfile,
  type FaceTrackingProfile,
  type FaceTrackingRuntimeState
} from "../domain/faceTracking";
import { createDefaultScene, createSource, type LayeredRigSource, type SceneDocument, type SceneSource } from "../domain/scene";
import { applyAvatarRuntimeToLayeredRigs } from "./layeredRigAvatarRuntime";

// PR 6 acceptance tests (SPEC section 8.9, AR-1 .. AR-8): the avatar runtime (microphone mouth, auto blink) reaches layered rigs.

const HASH = "a".repeat(64);

const makeRig = (id: string, overrides: Partial<LayeredRigSource> = {}): LayeredRigSource => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") {
    throw new Error(`createSource("layered-rig") returned kind ${source.kind}`);
  }
  return { ...source, id, packageId: `rig-${HASH}`, packageHash: HASH, ...overrides };
};

const sceneWith = (sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), sources });

const rigsOf = (scene: SceneDocument): LayeredRigSource[] =>
  scene.sources.filter((source): source is LayeredRigSource => source.kind === "layered-rig");

const enabledProfile = (overrides: Partial<FaceTrackingProfile> = {}): FaceTrackingProfile => ({
  ...defaultFaceTrackingProfile,
  enabled: true,
  inputMode: "simulated",
  ...overrides
});

const trackingRuntime = (overrides: Partial<FaceTrackingRuntimeState> = {}): FaceTrackingRuntimeState => ({
  ...createFaceTrackingRuntimeState(0),
  status: "tracking",
  mouthOpen: 0.2,
  blink: 0.1,
  confidence: 1,
  ...overrides
});

describe("layered-rig avatar runtime", () => {
  it("returns the same scene when there is no layered rig", () => {
    const scene = createDefaultScene();
    expect(rigsOf(scene)).toHaveLength(0);

    expect(applyAvatarRuntimeToLayeredRigs(scene, 0.7, 1)).toBe(scene);
  });

  it("writes mouthOpen and blink to every layered rig", () => {
    const scene = sceneWith([makeRig("rig-1"), makeRig("rig-2")]);

    const result = applyAvatarRuntimeToLayeredRigs(scene, 0.7, 1);

    const rigs = rigsOf(result);
    expect(rigs).toHaveLength(2);
    for (const rig of rigs) {
      expect(rig.mouthOpen).toBe(0.7);
      expect(rig.blink).toBe(1);
    }
  });

  it("clamps and sanitizes the values", () => {
    const scene = sceneWith([makeRig("rig-1")]);

    const clamped = rigsOf(applyAvatarRuntimeToLayeredRigs(scene, 2, -1))[0];
    expect(clamped?.mouthOpen).toBe(1);
    expect(clamped?.blink).toBe(0);

    const nonFinite = rigsOf(applyAvatarRuntimeToLayeredRigs(scene, Number.NaN, Number.POSITIVE_INFINITY))[0];
    expect(nonFinite?.mouthOpen).toBe(0);
    expect(nonFinite?.blink).toBe(0);
  });

  it("adds no expression key and keeps every other field", () => {
    const rig = makeRig("rig-1", {
      blinkL: 0.3,
      breathingAmplitude: 0.45,
      motion: { ...makeRig("motion-source").motion, headYaw: 0.25, headPitch: -0.5 }
    });
    const scene = sceneWith([rig]);

    const result = rigsOf(applyAvatarRuntimeToLayeredRigs(scene, 0.7, 1))[0] as LayeredRigSource;

    expect(Object.keys(result).sort()).toEqual(Object.keys(rig).sort());
    expect("expression" in result).toBe(false);
    expect(result.packageId).toBe(rig.packageId);
    expect(result.packageHash).toBe(rig.packageHash);
    expect(result.breathingAmplitude).toBe(0.45);
    expect(result.blinkL).toBe(0.3);
    expect(result.motion).toEqual(rig.motion);
    expect(result.transform).toEqual(rig.transform);
    expect(result.id).toBe("rig-1");
  });

  it("leaves other source kinds untouched", () => {
    const pngtuber = createSource("pngtuber");
    const scene = sceneWith([pngtuber, makeRig("rig-1")]);

    const result = applyAvatarRuntimeToLayeredRigs(scene, 0.7, 1);

    expect(result.sources[0]).toBe(pngtuber);
    expect(rigsOf(result)[0]?.mouthOpen).toBe(0.7);
  });

  it("keeps mic and auto-blink values when face tracking is off", () => {
    const scene = sceneWith([makeRig("rig-1", { blinkL: 0.2, blinkR: 0.4 })]);

    const result = clearFaceTrackingMotion(applyAvatarRuntimeToLayeredRigs(scene, 0.7, 1));

    const rig = rigsOf(result)[0] as LayeredRigSource;
    expect(rig.mouthOpen).toBe(0.7);
    expect(rig.blink).toBe(1);
    expect("blinkL" in rig).toBe(false);
    expect("blinkR" in rig).toBe(false);
  });

  it("lets face tracking override when it is on", () => {
    const scene = sceneWith([makeRig("rig-1")]);
    const runtime = trackingRuntime();
    const profile = enabledProfile();

    const trackedAfterAvatar = applyFaceTrackingRuntime(applyAvatarRuntimeToLayeredRigs(scene, 0.7, 1), runtime, profile);
    const trackedDirectly = applyFaceTrackingRuntime(scene, runtime, profile);

    const after = rigsOf(trackedAfterAvatar)[0] as LayeredRigSource;
    const direct = rigsOf(trackedDirectly)[0] as LayeredRigSource;
    expect(after.mouthOpen).toBe(direct.mouthOpen);
    expect(after.blink).toBe(direct.blink);
    expect(after.mouthOpen).not.toBe(0.7);
    expect(after.blink).not.toBe(1);
  });

  it("MobileApp routes avatar runtime through the helper", () => {
    const source = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

    expect(source).toContain("applyAvatarRuntimeToLayeredRigs(");
    expect(source).toContain('source.kind === "pngtuber" || source.kind === "live2d" || source.kind === "vrm";');
  });
});
