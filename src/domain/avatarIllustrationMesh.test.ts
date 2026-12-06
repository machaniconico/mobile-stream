import { describe, expect, it } from "vitest";
import {
  avatarIllustrationMeshDefaultColumns,
  avatarIllustrationMeshDefaultRows,
  avatarIllustrationMeshMaxDisplacement,
  avatarIllustrationMeshMinimumTriangleAreaRatio,
  createAvatarIllustrationMesh,
  type AvatarIllustrationMeshMotionInput,
  type AvatarIllustrationMeshRigInput
} from "./avatarIllustrationMesh";

const testRig = (overrides: Partial<AvatarIllustrationMeshRigInput> = {}): AvatarIllustrationMeshRigInput => ({
  faceCenterX: 0.5,
  faceCenterY: 0.45,
  faceRange: 0.4,
  hairLineY: 0.2,
  shoulderLineY: 0.78,
  leftEyeX: 0.36,
  rightEyeX: 0.64,
  eyeLineY: 0.35,
  mouthCenterX: 0.5,
  mouthLineY: 0.56,
  meshColumns: 16,
  meshRows: 32,
  ...overrides
});

const maximumMotion = (overrides: AvatarIllustrationMeshMotionInput = {}): AvatarIllustrationMeshMotionInput => ({
  meshWarp: 1,
  depthTilt: 1,
  leftEyeSquint: 1,
  rightEyeSquint: 1,
  mouthDeform: 1,
  hairSway: 1,
  shoulderSway: 1,
  ...overrides
});

const vertexOffset = (column: number, row: number, columns: number): number =>
  (row * (columns + 1) + column) * 2;

const displacementAt = (identity: number[], deformed: number[], offset: number): number =>
  Math.hypot(deformed[offset] - identity[offset], deformed[offset + 1] - identity[offset + 1]);

const changedOffsets = (identity: number[], deformed: number[], threshold = 1e-14): number[] => {
  const offsets: number[] = [];
  for (let offset = 0; offset < identity.length; offset += 2) {
    if (displacementAt(identity, deformed, offset) > threshold) {
      offsets.push(offset);
    }
  }
  return offsets;
};

const maximumDisplacementNear = (
  identity: number[],
  deformed: number[],
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number
): number => {
  let maximum = 0;
  for (let offset = 0; offset < identity.length; offset += 2) {
    if (
      Math.abs(identity[offset] - centerX) <= radiusX &&
      Math.abs(identity[offset + 1] - centerY) <= radiusY
    ) {
      maximum = Math.max(maximum, displacementAt(identity, deformed, offset));
    }
  }
  return maximum;
};

describe("avatar illustration mesh-v1", () => {
  it("returns the exact identity grid for neutral motion and uses 8x16 cells by default", () => {
    const mesh = createAvatarIllustrationMesh(testRig({ meshColumns: undefined, meshRows: undefined }));

    expect(mesh.columns).toBe(avatarIllustrationMeshDefaultColumns);
    expect(mesh.rows).toBe(avatarIllustrationMeshDefaultRows);
    expect(mesh.identityVertices).toHaveLength((mesh.columns + 1) * (mesh.rows + 1) * 2);
    expect(mesh.deformedVertices).toEqual(mesh.identityVertices);
    expect(mesh.appliedScale).toBe(1);
    expect(mesh.maxDisplacement).toBe(0);
    expect(mesh.minimumTriangleAreaRatio).toBe(1);
  });

  it("compresses only the left-eye neighborhood toward its anchor", () => {
    const rig = testRig();
    const mesh = createAvatarIllustrationMesh(rig, { leftEyeSquint: 1 });
    const changed = changedOffsets(mesh.identityVertices, mesh.deformedVertices);

    expect(changed.length).toBeGreaterThan(0);
    for (const offset of changed) {
      const x = mesh.identityVertices[offset];
      const y = mesh.identityVertices[offset + 1];
      expect(Math.abs(x - rig.leftEyeX)).toBeLessThan(0.095);
      expect(Math.abs(y - rig.eyeLineY)).toBeLessThan(0.075);
      expect(Math.abs(mesh.deformedVertices[offset + 1] - rig.eyeLineY)).toBeLessThan(
        Math.abs(y - rig.eyeLineY)
      );
    }

    expect(
      maximumDisplacementNear(
        mesh.identityVertices,
        mesh.deformedVertices,
        rig.rightEyeX,
        rig.eyeLineY,
        0.05,
        0.06
      )
    ).toBeLessThan(1e-14);
    expect(
      maximumDisplacementNear(
        mesh.identityVertices,
        mesh.deformedVertices,
        rig.mouthCenterX,
        rig.mouthLineY,
        0.12,
        0.08
      )
    ).toBeLessThan(1e-14);
    expect(
      maximumDisplacementNear(
        mesh.identityVertices,
        mesh.deformedVertices,
        rig.faceCenterX,
        rig.shoulderLineY,
        0.3,
        0.08
      )
    ).toBeLessThan(1e-14);
  });

  it("expands the mouth locally away from the mouth center line", () => {
    const rig = testRig();
    const mesh = createAvatarIllustrationMesh(rig, { mouthDeform: 1 });
    const changed = changedOffsets(mesh.identityVertices, mesh.deformedVertices);

    expect(changed.length).toBeGreaterThan(0);
    for (const offset of changed) {
      const x = mesh.identityVertices[offset];
      const y = mesh.identityVertices[offset + 1];
      const deltaY = mesh.deformedVertices[offset + 1] - y;
      expect(Math.abs(x - rig.mouthCenterX)).toBeLessThan(0.17);
      expect(Math.abs(y - rig.mouthLineY)).toBeLessThan(0.13);
      expect(Math.sign(deltaY)).toBe(Math.sign(y - rig.mouthLineY));
      expect(mesh.deformedVertices[offset]).toBe(x);
    }

    expect(
      maximumDisplacementNear(
        mesh.identityVertices,
        mesh.deformedVertices,
        rig.leftEyeX,
        rig.eyeLineY,
        0.08,
        0.06
      )
    ).toBeLessThan(1e-14);
  });

  it("keeps every outer-boundary vertex fixed", () => {
    const rig = testRig();
    const mesh = createAvatarIllustrationMesh(rig, maximumMotion({ hairSway: -1, shoulderSway: -1 }));

    for (let row = 0; row <= mesh.rows; row += 1) {
      for (let column = 0; column <= mesh.columns; column += 1) {
        if (row !== 0 && row !== mesh.rows && column !== 0 && column !== mesh.columns) {
          continue;
        }
        const offset = vertexOffset(column, row, mesh.columns);
        expect(mesh.deformedVertices.slice(offset, offset + 2)).toEqual(
          mesh.identityVertices.slice(offset, offset + 2)
        );
      }
    }
  });

  it("clamps grid dimensions and keeps maximum motion finite, bounded, and area-safe", () => {
    const mesh = createAvatarIllustrationMesh(
      testRig({
        faceCenterX: Number.NaN,
        faceCenterY: Number.POSITIVE_INFINITY,
        faceRange: Number.NEGATIVE_INFINITY,
        meshColumns: 99,
        meshRows: -4
      }),
      maximumMotion({ hairSway: -1 })
    );

    expect(mesh.columns).toBe(16);
    expect(mesh.rows).toBe(8);
    expect(mesh.identityVertices.every(Number.isFinite)).toBe(true);
    expect(mesh.deformedVertices.every(Number.isFinite)).toBe(true);
    expect(mesh.appliedScale).toBeGreaterThanOrEqual(0);
    expect(mesh.appliedScale).toBeLessThanOrEqual(1);
    expect(mesh.maxDisplacement).toBeLessThanOrEqual(avatarIllustrationMeshMaxDisplacement);
    expect(mesh.minimumTriangleAreaRatio).toBeGreaterThanOrEqual(
      avatarIllustrationMeshMinimumTriangleAreaRatio
    );
  });

  it("is mirror-symmetric for mirrored anchors and signed horizontal motion", () => {
    const rig = testRig({ faceCenterX: 0.46, leftEyeX: 0.3, rightEyeX: 0.58, mouthCenterX: 0.47 });
    const motion: AvatarIllustrationMeshMotionInput = {
      meshWarp: 0.7,
      depthTilt: 0.8,
      leftEyeSquint: 0.9,
      rightEyeSquint: 0.25,
      mouthDeform: 0.8,
      hairSway: 0.6,
      shoulderSway: -0.5
    };
    const mirroredRig = testRig({
      ...rig,
      faceCenterX: 1 - rig.faceCenterX,
      leftEyeX: 1 - rig.rightEyeX,
      rightEyeX: 1 - rig.leftEyeX,
      mouthCenterX: 1 - rig.mouthCenterX
    });
    const mirroredMotion: AvatarIllustrationMeshMotionInput = {
      ...motion,
      meshWarp: -motion.meshWarp!,
      leftEyeSquint: motion.rightEyeSquint,
      rightEyeSquint: motion.leftEyeSquint,
      hairSway: -motion.hairSway!,
      shoulderSway: -motion.shoulderSway!
    };
    const mesh = createAvatarIllustrationMesh(rig, motion);
    const mirroredMesh = createAvatarIllustrationMesh(mirroredRig, mirroredMotion);

    expect(mirroredMesh.appliedScale).toBeCloseTo(mesh.appliedScale, 14);
    for (let row = 0; row <= mesh.rows; row += 1) {
      for (let column = 0; column <= mesh.columns; column += 1) {
        const offset = vertexOffset(column, row, mesh.columns);
        const mirroredOffset = vertexOffset(mesh.columns - column, row, mesh.columns);
        expect(mirroredMesh.deformedVertices[mirroredOffset]).toBeCloseTo(
          1 - mesh.deformedVertices[offset],
          12
        );
        expect(mirroredMesh.deformedVertices[mirroredOffset + 1]).toBeCloseTo(
          mesh.deformedVertices[offset + 1],
          12
        );
      }
    }
  });

  it("matches the cross-platform canonical mesh vertices", () => {
    const mesh = createAvatarIllustrationMesh(
      testRig({
        faceCenterX: 0.46,
        leftEyeX: 0.31,
        rightEyeX: 0.57,
        mouthCenterX: 0.47,
        meshColumns: 8,
        meshRows: 16
      }),
      {
        meshWarp: 0.7,
        depthTilt: 0.8,
        leftEyeSquint: 0.9,
        rightEyeSquint: 0.25,
        mouthDeform: 0.8,
        hairSway: 0.6,
        shoulderSway: -0.5
      }
    );
    const expected = [
      [2, 5, 0.2535852952013197, 0.3141617582959152],
      [3, 6, 0.38269396862496935, 0.3716012829229261],
      [4, 7, 0.5132836111524881, 0.4372860227336987],
      [5, 8, 0.6345038719670761, 0.5004900284775634],
      [6, 12, 0.7481600972681285, 0.75]
    ] as const;

    expect(mesh.appliedScale).toBe(1);
    expect(mesh.maxDisplacement).toBeCloseTo(0.018789768581345845, 12);
    expect(mesh.minimumTriangleAreaRatio).toBeCloseTo(0.8289229671331662, 12);
    for (const [column, row, expectedX, expectedY] of expected) {
      const offset = vertexOffset(column, row, mesh.columns);
      expect(mesh.deformedVertices[offset]).toBeCloseTo(expectedX, 12);
      expect(mesh.deformedVertices[offset + 1]).toBeCloseTo(expectedY, 12);
    }
  });
});
