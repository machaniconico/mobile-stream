import { describe, expect, it } from "vitest";
import { createDefaultScene, defaultAvatarIllustrationRig, updateSource } from "../domain/scene";
import {
  applyPreparedStillImageAssetIfCurrent,
  applyStillImageAutoRigIfCurrent,
  hasStillImageRigInferenceEvidence
} from "./stillImageAssetWorkflow";

const semanticRigInput = {
  imageAspectRatio: 0.75,
  landmarkAnalysis: {
    confidence: 0.94,
    source: "semantic-detector" as const,
    faceCenter: { x: 0.51, y: 0.39 },
    leftEye: { x: 0.39, y: 0.32 },
    rightEye: { x: 0.61, y: 0.32 },
    mouthCenter: { x: 0.52, y: 0.49 },
    hairLineY: 0.2,
    shoulderLineY: 0.68
  }
};

const pngSource = (scene: ReturnType<typeof createDefaultScene>) =>
  scene.sources.find((source) => source.kind === "pngtuber");

describe("mobile still-image asset workflow", () => {
  it("atomically applies a prepared PNGTuber URI and inferred rig while preserving topology", () => {
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "content://old-avatar",
            illustrationRig: defaultAvatarIllustrationRig({
              ...source.illustrationRig,
              deformationMode: "slices-v1",
              meshColumns: 12,
              meshRows: 24,
              sliceCount: 28,
              eyeLineY: 0.5
            })
          }
        : source
    );

    const result = applyPreparedStillImageAssetIfCurrent(
      scene,
      "source-avatar",
      scene.id,
      "content://old-avatar",
      "  file:///prepared/avatar.png  ",
      semanticRigInput
    );
    const avatar = pngSource(result.scene);

    expect(result.status).toBe("applied");
    expect(result.rigApplied).toBe(true);
    expect(avatar?.kind === "pngtuber" ? avatar.imageUri : null).toBe("file:///prepared/avatar.png");
    expect(avatar?.kind === "pngtuber" ? avatar.illustrationRig : null).toMatchObject({
      deformationMode: "slices-v1",
      meshColumns: 12,
      meshRows: 24,
      sliceCount: 28,
      leftEyeX: 0.39,
      rightEyeX: 0.61,
      eyeLineY: 0.32,
      mouthCenterX: 0.52,
      mouthLineY: 0.49
    });
  });

  it("updates a regular image without applying avatar rig analysis", () => {
    const base = createDefaultScene();
    const scene = updateSource(base, "source-avatar", (source) =>
      source.kind === "pngtuber" ? { ...source, kind: "image" as const, uri: "content://old-image" } : source
    );

    const result = applyPreparedStillImageAssetIfCurrent(
      scene,
      "source-avatar",
      scene.id,
      "content://old-image",
      "file:///prepared/image.png",
      semanticRigInput
    );
    const image = result.scene.sources.find((source) => source.id === "source-avatar");

    expect(result).toMatchObject({ status: "applied", rigApplied: false, rigStatus: "not-applicable" });
    expect(image?.kind === "image" ? image.uri : null).toBe("file:///prepared/image.png");
  });

  it("updates the prepared URI but preserves manual rig tuning when analysis has no evidence", () => {
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "content://old-avatar",
            illustrationRig: defaultAvatarIllustrationRig({ ...source.illustrationRig, faceCenterY: 0.57 })
          }
        : source
    );

    const result = applyPreparedStillImageAssetIfCurrent(
      scene,
      "source-avatar",
      scene.id,
      "content://old-avatar",
      "file:///prepared/avatar.png"
    );

    expect(result).toMatchObject({ status: "applied", rigApplied: false, rigStatus: "no-evidence" });
    expect(pngSource(result.scene)?.kind === "pngtuber" ? pngSource(result.scene)?.illustrationRig.faceCenterY : null).toBe(0.57);
  });

  it("discards prepared and auto-rig results after the source URI changes", () => {
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber" ? { ...source, imageUri: "file:///newer-avatar.png" } : source
    );

    const prepared = applyPreparedStillImageAssetIfCurrent(
      scene,
      "source-avatar",
      scene.id,
      "file:///older-avatar.png",
      "file:///stale-prepared.png",
      semanticRigInput
    );
    const autoRig = applyStillImageAutoRigIfCurrent(
      scene,
      "source-avatar",
      scene.id,
      "file:///older-avatar.png",
      semanticRigInput
    );

    expect(prepared).toMatchObject({ scene, status: "stale", rigApplied: false, rigStatus: "stale" });
    expect(autoRig).toMatchObject({ scene, status: "stale", rigApplied: false, rigStatus: "stale" });
  });

  it("requires real analysis evidence before a manual Auto rig mutation", () => {
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber" ? { ...source, imageUri: "file:///avatar.png" } : source
    );

    expect(hasStillImageRigInferenceEvidence({ imageAspectRatio: Number.NaN })).toBe(false);
    expect(hasStillImageRigInferenceEvidence({ imageAspectRatio: 0.75 })).toBe(true);
    expect(applyStillImageAutoRigIfCurrent(scene, "source-avatar", scene.id, "file:///avatar.png", {})).toMatchObject({
      scene,
      status: "no-evidence",
      rigApplied: false,
      rigStatus: "no-evidence"
    });
  });

  it("updates a prepared URI without overwriting newer manual rig tuning", () => {
    const original = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber" ? { ...source, imageUri: "content://avatar" } : source
    );
    const expectedRig = pngSource(original)?.kind === "pngtuber" ? pngSource(original)?.illustrationRig : undefined;
    const tuned = updateSource(original, "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            illustrationRig: defaultAvatarIllustrationRig({ ...source.illustrationRig, faceCenterY: 0.58 })
          }
        : source
    );

    const result = applyPreparedStillImageAssetIfCurrent(
      tuned,
      "source-avatar",
      tuned.id,
      "content://avatar",
      "file:///prepared/avatar.png",
      semanticRigInput,
      expectedRig
    );

    expect(result).toMatchObject({ status: "applied", rigApplied: false, rigStatus: "stale" });
    expect(pngSource(result.scene)?.kind === "pngtuber" ? pngSource(result.scene)?.illustrationRig.faceCenterY : null).toBe(0.58);
    expect(pngSource(result.scene)?.kind === "pngtuber" ? pngSource(result.scene)?.imageUri : null).toBe(
      "file:///prepared/avatar.png"
    );
  });

  it("discards a result when another scene has the same source id and URI", () => {
    const original = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber" ? { ...source, imageUri: "content://avatar" } : source
    );
    const otherScene = { ...original, id: "scene-other" };

    const result = applyPreparedStillImageAssetIfCurrent(
      otherScene,
      "source-avatar",
      original.id,
      "content://avatar",
      "file:///prepared/avatar.png",
      semanticRigInput
    );

    expect(result).toMatchObject({ scene: otherScene, status: "stale", rigApplied: false, rigStatus: "stale" });
  });
});
