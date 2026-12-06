import { describe, expect, it } from "vitest";
import {
  createAvatarIllustrationRigQuality,
  createAvatarIllustrationRigTuningSummary
} from "./avatarIllustrationRigQuality";
import { defaultAvatarIllustrationRig } from "./scene";

describe("avatar illustration rig quality", () => {
  it("grades a well-spaced still-image rig as ready", () => {
    const summary = createAvatarIllustrationRigTuningSummary(
      defaultAvatarIllustrationRig({
        faceCenterY: 0.47,
        faceRange: 0.38,
        hairLineY: 0.22,
        eyeLineY: 0.35,
        mouthLineY: 0.52,
        shoulderLineY: 0.78,
        sliceCount: 24
      })
    );

    expect(summary.grade).toBe("ready");
    expect(summary.partSeparationScore).toBe(100);
    expect(summary.depthContinuityScore).toBe(100);
    expect(summary.semanticSegmentScore).toBe(100);
    expect(summary.eyeMouthSegmentScore).toBe(100);
    expect(summary.horizontalAnchorScore).toBe(100);
    expect(summary.meshContractScore).toBe(100);
    expect(summary.localizedMeshReady).toBe(true);
    expect(summary.highFidelityScore).toBe(100);
    expect(summary.issues).toEqual([]);
  });

  it("reports tuning issues for cramped part separation and weak depth continuity", () => {
    const summary = createAvatarIllustrationRigTuningSummary(
      defaultAvatarIllustrationRig({
        faceCenterY: 0.46,
        faceRange: 0.34,
        hairLineY: 0.345,
        eyeLineY: 0.35,
        mouthLineY: 0.43,
        shoulderLineY: 0.5,
        sliceCount: 12
      })
    );

    expect(summary.grade).toBe("blocked");
    expect(summary.partSeparationScore).toBe(0);
    expect(summary.depthContinuityScore).toBe(0);
    expect(summary.semanticSegmentScore).toBe(0);
    expect(summary.eyeMouthSegmentScore).toBe(0);
    expect(summary.horizontalAnchorScore).toBe(100);
    expect(summary.highFidelityScore).toBe(0);
    expect(summary.issues).toEqual(
      expect.arrayContaining([
        "Eye and mouth lines need 12-34% vertical separation.",
        "Hair line should leave 3-24% headroom above the eyes.",
        "Shoulder line should stay 14-42% below the mouth.",
        "Semantic face, eye, mouth, and body regions need clearer separation for single-image tracking.",
        "Eye and mouth part segments need clearer independent deformation bands for blink and lip-sync."
      ])
    );
  });

  it("blocks rigs whose eye and mouth anchors are horizontally unbalanced", () => {
    const summary = createAvatarIllustrationRigTuningSummary(
      defaultAvatarIllustrationRig({
        faceCenterX: 0.78,
        faceCenterY: 0.47,
        faceRange: 0.38,
        hairLineY: 0.22,
        leftEyeX: 0.47,
        rightEyeX: 0.53,
        eyeLineY: 0.35,
        mouthCenterX: 0.84,
        mouthLineY: 0.52,
        shoulderLineY: 0.78,
        sliceCount: 24
      })
    );

    expect(summary.grade).toBe("blocked");
    expect(summary.horizontalAnchorScore).toBe(0);
    expect(summary.highFidelityScore).toBe(0);
    expect(summary.issues).toContain(
      "Face, eye, and mouth horizontal anchors need balanced spacing for localized single-image deformation."
    );
  });

  it("reports a face center that cannot support stable 2.5D rotation", () => {
    const summary = createAvatarIllustrationRigTuningSummary(
      defaultAvatarIllustrationRig({
        faceCenterY: 0.34,
        faceRange: 0.42,
        hairLineY: 0.22,
        eyeLineY: 0.35,
        mouthLineY: 0.52,
        shoulderLineY: 0.78
      })
    );

    expect(summary.grade).toBe("blocked");
    expect(summary.issues).toContain(
      "Face center should stay between the eye and mouth lines for stable 2.5D rotation."
    );
  });

  it("grades mesh and legacy production topology without conflating their contracts", () => {
    const undersized = createAvatarIllustrationRigTuningSummary(
      defaultAvatarIllustrationRig({
        faceCenterY: 0.47,
        faceRange: 0.38,
        hairLineY: 0.22,
        eyeLineY: 0.35,
        mouthLineY: 0.52,
        shoulderLineY: 0.78,
        meshColumns: 4,
        meshRows: 8
      })
    );
    const legacy = createAvatarIllustrationRigTuningSummary(
      defaultAvatarIllustrationRig({
        deformationMode: "slices-v1",
        faceCenterY: 0.47,
        faceRange: 0.38,
        hairLineY: 0.22,
        eyeLineY: 0.35,
        mouthLineY: 0.52,
        shoulderLineY: 0.78,
        sliceCount: 24
      })
    );
    const sparseLegacy = createAvatarIllustrationRigTuningSummary(
      defaultAvatarIllustrationRig({
        deformationMode: "slices-v1",
        faceCenterY: 0.47,
        faceRange: 0.38,
        hairLineY: 0.22,
        eyeLineY: 0.35,
        mouthLineY: 0.52,
        shoulderLineY: 0.78,
        sliceCount: 12
      })
    );

    expect(undersized.meshContractScore).toBe(70);
    expect(undersized.grade).toBe("review");
    expect(undersized.localizedMeshReady).toBe(false);
    expect(legacy.meshContractScore).toBe(100);
    expect(legacy.grade).toBe("ready");
    expect(legacy.localizedMeshReady).toBe(false);
    expect(legacy.issues).toEqual([]);
    expect(sparseLegacy.meshContractScore).toBe(48);
    expect(sparseLegacy.grade).toBe("blocked");
    expect(sparseLegacy.issues).toContain("Rig should use at least 20 slices for production deformation.");
    expect(sparseLegacy.issues).not.toContain(
      "Localized high-fidelity deformation requires a mesh-v1 grid of at least 8 x 16 cells."
    );
  });

  it("does not report localized mesh readiness while a tuning issue remains", () => {
    const rig = defaultAvatarIllustrationRig({
        faceCenterY: 0.47,
        faceRange: 0.38,
        hairLineY: 0.321,
        eyeLineY: 0.35,
        mouthLineY: 0.52,
        shoulderLineY: 0.78
      });
    const quality = createAvatarIllustrationRigQuality(rig);
    const summary = createAvatarIllustrationRigTuningSummary(rig);

    expect(quality.localizedMeshReady).toBe(false);
    expect(summary.highFidelityScore).toBeGreaterThanOrEqual(90);
    expect(summary.grade).toBe("review");
    expect(summary.issues).toContain("Hair line should leave 3-24% headroom above the eyes.");
    expect(summary.localizedMeshReady).toBe(false);
  });
});
