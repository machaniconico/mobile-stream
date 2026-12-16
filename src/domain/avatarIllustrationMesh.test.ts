import { describe, expect, it } from "vitest";
import {
  avatarIllustrationMeshDefaultColumns,
  avatarIllustrationMeshDefaultRows,
  avatarIllustrationMeshMaxDisplacement,
  avatarIllustrationMeshMinimumTriangleAreaRatio,
  createAvatarIllustrationMesh,
  createCertifiedAvatarIllustrationPreviewMesh,
  type AvatarIllustrationMeshMotionInput,
  type AvatarIllustrationMeshRigInput,
  type AvatarIllustrationPreviewMesh
} from "./avatarIllustrationMesh";
import { defaultAvatarIllustrationRig } from "./scene";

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

const vertexCount = (mesh: AvatarIllustrationPreviewMesh): number => (mesh.columns + 1) * (mesh.rows + 1);

/** Independent recomputation over both diagonal splits of every cell. */
const measuredMinimumAreaRatio = (mesh: AvatarIllustrationPreviewMesh): number => {
  const area = (vertices: Float32Array, [a, b, c]: number[]) =>
    (vertices[b * 2] - vertices[a * 2]) * (vertices[c * 2 + 1] - vertices[a * 2 + 1]) -
    (vertices[b * 2 + 1] - vertices[a * 2 + 1]) * (vertices[c * 2] - vertices[a * 2]);
  let minimum = Number.POSITIVE_INFINITY;
  for (let row = 0; row < mesh.rows; row += 1) {
    for (let column = 0; column < mesh.columns; column += 1) {
      const tl = row * (mesh.columns + 1) + column;
      const tr = tl + 1;
      const bl = tl + mesh.columns + 1;
      const br = bl + 1;
      for (const triangle of [[tl, tr, bl], [tr, br, bl], [tl, tr, br], [tl, br, bl]]) {
        minimum = Math.min(minimum, area(mesh.positions, triangle) / area(mesh.identityPositions, triangle));
      }
    }
  }
  return minimum;
};

const delta = (mesh: AvatarIllustrationPreviewMesh, column: number, row: number): [number, number] => {
  const offset = vertexOffset(column, row, mesh.columns);
  return [
    mesh.positions[offset] - mesh.identityPositions[offset],
    mesh.positions[offset + 1] - mesh.identityPositions[offset + 1]
  ];
};

const expectCertified = (mesh: AvatarIllustrationPreviewMesh) => {
  expect(mesh.positions).toBeInstanceOf(Float32Array);
  expect(mesh.positions).toHaveLength(vertexCount(mesh) * 2);
  expect(mesh.positions.every(Number.isFinite)).toBe(true);
  expect(measuredMinimumAreaRatio(mesh)).toBeGreaterThanOrEqual(avatarIllustrationMeshMinimumTriangleAreaRatio);
  for (let row = 0; row <= mesh.rows; row += 1) {
    for (let column = 0; column <= mesh.columns; column += 1) {
      const [dx, dy] = delta(mesh, column, row);
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(avatarIllustrationMeshMaxDisplacement);
      if (row === 0 || row === mesh.rows || column === 0 || column === mesh.columns) {
        expect(dx === 0 && dy === 0).toBe(true);
      }
    }
  }
};

describe("certified avatar illustration preview mesh", () => {
  const rigs: [string, AvatarIllustrationMeshRigInput][] = [
    ["centered", testRig()],
    ["off-center", testRig({ faceCenterX: 0.34, leftEyeX: 0.19, rightEyeX: 0.45, mouthCenterX: 0.33 })],
    ["collapsed", testRig({ leftEyeX: 0.5, rightEyeX: 0.5, eyeLineY: 0.5, mouthLineY: 0.5, shoulderLineY: 0.5 })],
    [
      "reversed",
      testRig({ leftEyeX: 0.7, rightEyeX: 0.3, eyeLineY: 0.6, mouthLineY: 0.3, hairLineY: 0.9, shoulderLineY: 0.1 })
    ],
    ["edge-bound", testRig({ leftEyeX: 0.02, rightEyeX: 0.98, eyeLineY: 0.01, mouthLineY: 0.99, shoulderLineY: 1 })]
  ];

  it.each([
    [4, 8],
    [8, 16],
    [16, 32]
  ])("stays fold-free, bounded and border-pinned across extreme poses on %ix%i", (columns, rows) => {
    for (const [, rig] of rigs) {
      for (const headYaw of [-1, 0, 1]) {
        for (const headPitch of [-1, 0, 1]) {
          for (const sway of [-1, 0, 1]) {
            for (const leftBlink of [0, 1]) {
              for (const rightBlink of [0, 1]) {
                for (const mouthOpen of [0, 1]) {
                  const pose = { headYaw, headPitch, sway, leftBlink, rightBlink, mouthOpen, depthTilt: 1 };
                  const mesh = createCertifiedAvatarIllustrationPreviewMesh(rig, pose, { columns, rows });
                  expect([mesh.columns, mesh.rows]).toEqual([columns, rows]);
                  expectCertified(mesh);
                }
              }
            }
          }
        }
      }
    }
  });

  it("does not have to damp an ordinary rig at maximum pose", () => {
    const pose = { headYaw: 1, headPitch: -1, sway: 1, blink: 1, mouthOpen: 1, depthTilt: 1 };
    for (const [columns, rows] of [[4, 8], [8, 16], [16, 32]]) {
      expect(createCertifiedAvatarIllustrationPreviewMesh(testRig(), pose, { columns, rows }).appliedScale).toBe(1);
    }
  });

  it("opens the jaw monotonically while the upper face stays put", () => {
    const rig = testRig();
    const meshes = [0, 0.5, 1].map((mouthOpen) => createCertifiedAvatarIllustrationPreviewMesh(rig, { mouthOpen }));
    const lipRow = rig.mouthLineY * 32;
    for (let row = 0; row <= 32; row += 1) {
      for (let column = 0; column <= 16; column += 1) {
        const [closed, half, open] = meshes.map((mesh) => delta(mesh, column, row));
        expect(closed).toEqual([0, 0]);
        expect([half[0], open[0]]).toEqual([0, 0]);
        if (row <= lipRow) {
          expect([half[1], open[1]]).toEqual([0, 0]);
        } else {
          expect(half[1]).toBeGreaterThanOrEqual(0);
          expect(open[1]).toBeGreaterThanOrEqual(half[1]);
        }
      }
    }
    const chin = delta(meshes[2], 8, 20);
    expect(chin[1]).toBeGreaterThan(delta(meshes[1], 8, 20)[1]);
    expect(delta(meshes[1], 8, 20)[1]).toBeGreaterThan(0.005);
    const fromDeform = createCertifiedAvatarIllustrationPreviewMesh(rig, { mouthDeform: 1, mouthOpen: 0.2 });
    expect(fromDeform.positions).toEqual(meshes[2].positions);
  });

  it("winks one eye without touching the other eye or the mouth, and mirrors exactly", () => {
    const rig = testRig({ faceCenterX: 0.46, leftEyeX: 0.3, rightEyeX: 0.58, mouthCenterX: 0.47 });
    const wink = createCertifiedAvatarIllustrationPreviewMesh(rig, { blink: 0, leftBlink: 1 });
    const seamX = (rig.leftEyeX + rig.rightEyeX) / 2;
    let moved = 0;
    for (let row = 0; row <= wink.rows; row += 1) {
      for (let column = 0; column <= wink.columns; column += 1) {
        const [dx, dy] = delta(wink, column, row);
        const x = column / wink.columns;
        const y = row / wink.rows;
        if (dx === 0 && dy === 0) continue;
        moved += 1;
        expect(dx).toBe(0);
        expect(x).toBeLessThan(seamX);
        expect(y).toBeLessThan((rig.eyeLineY + rig.mouthLineY) / 2);
        expect(Math.sign(dy)).toBe(Math.sign(rig.eyeLineY - y));
      }
    }
    expect(moved).toBeGreaterThan(0);

    const pose = { headYaw: 0.7, headPitch: 0.4, leftBlink: 0.9, rightBlink: 0.2, mouthOpen: 0.8, sway: 0.6, depthTilt: 0.8 };
    const mesh = createCertifiedAvatarIllustrationPreviewMesh(rig, pose);
    const mirrored = createCertifiedAvatarIllustrationPreviewMesh(
      { ...rig, faceCenterX: 1 - rig.faceCenterX, leftEyeX: 1 - rig.rightEyeX, rightEyeX: 1 - rig.leftEyeX, mouthCenterX: 1 - rig.mouthCenterX },
      { ...pose, headYaw: -pose.headYaw, sway: -pose.sway, leftBlink: pose.rightBlink, rightBlink: pose.leftBlink }
    );
    for (let row = 0; row <= mesh.rows; row += 1) {
      for (let column = 0; column <= mesh.columns; column += 1) {
        const offset = vertexOffset(column, row, mesh.columns);
        const other = vertexOffset(mesh.columns - column, row, mesh.columns);
        expect(Math.abs(mirrored.positions[other] - (1 - mesh.positions[offset]))).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(mirrored.positions[other + 1] - mesh.positions[offset + 1])).toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it("still winks on the default 8x16 grid when the lid band is narrower than one row", () => {
    const rig = defaultAvatarIllustrationRig({ eyeLineY: 0.375, hairLineY: 0.34 });
    for (const side of ["leftBlink", "rightBlink"] as const) {
      const mesh = createCertifiedAvatarIllustrationPreviewMesh(rig, { [side]: 1 });
      expect([mesh.columns, mesh.rows]).toEqual([8, 16]);
      expect(mesh.maxDisplacement).toBeGreaterThan(0);
      expectCertified(mesh);
      for (let row = 0; row <= mesh.rows; row += 1) {
        for (let column = 0; column <= mesh.columns; column += 1) {
          const [dx, dy] = delta(mesh, column, row);
          if (dx === 0 && dy === 0) continue;
          expect(dx).toBe(0);
          expect((column / mesh.columns - 0.5) * (side === "leftBlink" ? -1 : 1)).toBeGreaterThan(0);
          expect(row / mesh.rows).toBeLessThan((rig.eyeLineY + rig.mouthLineY) / 2);
        }
      }
    }
  });

  it("still winks on the default 8x16 grid when narrow eye spacing leaves no column inside the raw eye radius", () => {
    const rig = defaultAvatarIllustrationRig({ eyeLineY: 0.375, hairLineY: 0.34, leftEyeX: 0.44, rightEyeX: 0.56 });
    for (const side of ["leftBlink", "rightBlink"] as const) {
      const mesh = createCertifiedAvatarIllustrationPreviewMesh(rig, { [side]: 1 });
      expect([mesh.columns, mesh.rows]).toEqual([8, 16]);
      expect(mesh.maxDisplacement).toBeGreaterThan(0);
      expect(mesh.maxDisplacement).toBeLessThanOrEqual(avatarIllustrationMeshMaxDisplacement);
      expectCertified(mesh);
      for (let row = 0; row <= mesh.rows; row += 1) {
        for (let column = 0; column <= mesh.columns; column += 1) {
          const [dx, dy] = delta(mesh, column, row);
          if (dx === 0 && dy === 0) continue;
          expect(dx).toBe(0);
          // The seam column x = 0.5 and the opposite eye stay untouched.
          expect((column / mesh.columns - 0.5) * (side === "leftBlink" ? -1 : 1)).toBeGreaterThan(0);
          expect(row / mesh.rows).toBeLessThan((rig.eyeLineY + rig.mouthLineY) / 2);
        }
      }
    }
    const left = createCertifiedAvatarIllustrationPreviewMesh(rig, { leftBlink: 1 });
    const right = createCertifiedAvatarIllustrationPreviewMesh(rig, { rightBlink: 1 });
    for (let row = 0; row <= left.rows; row += 1) {
      for (let column = 0; column <= left.columns; column += 1) {
        const offset = vertexOffset(column, row, left.columns);
        const other = vertexOffset(left.columns - column, row, left.columns);
        expect(Math.abs(right.positions[other] - (1 - left.positions[offset]))).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(right.positions[other + 1] - left.positions[offset + 1])).toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it("layers parallax as hair 0.80, face 1.00 and shoulders 0.25 without tearing", () => {
    const rig = testRig();
    for (const [pose, axis] of [[{ headYaw: 1, depthTilt: 1 }, 0], [{ headPitch: 1, depthTilt: 1 }, 1]] as const) {
      const mesh = createCertifiedAvatarIllustrationPreviewMesh(rig, pose);
      const face = delta(mesh, 8, 14)[axis];
      expect(face).toBeGreaterThan(0.01);
      expect(delta(mesh, 8, 5)[axis] / face).toBeCloseTo(0.8, 4);
      expect(delta(mesh, 8, 27)[axis] / face).toBeCloseTo(0.25, 4);
      for (let row = 0; row < mesh.rows; row += 1) {
        for (let column = 0; column < mesh.columns; column += 1) {
          const here = delta(mesh, column, row)[axis];
          expect(Math.abs(delta(mesh, column + 1, row)[axis] - here)).toBeLessThan(0.015);
          expect(Math.abs(delta(mesh, column, row + 1)[axis] - here)).toBeLessThan(0.008);
        }
      }
    }
    const shallow = createCertifiedAvatarIllustrationPreviewMesh(rig, { headYaw: -1 });
    expect(delta(shallow, 8, 14)[0]).toBeCloseTo(-0.011, 6);
  });

  it("returns exact identity when neutral and sanitizes frozen or non-finite input", () => {
    const neutral = createCertifiedAvatarIllustrationPreviewMesh(testRig({ meshColumns: undefined, meshRows: undefined }));
    expect([neutral.columns, neutral.rows]).toEqual([8, 16]);
    expect(neutral.positions).toEqual(neutral.identityPositions);
    expect(neutral.positions).not.toBe(neutral.identityPositions);
    expect([neutral.appliedScale, neutral.maxDisplacement, neutral.minimumTriangleAreaRatio]).toEqual([1, 0, 1]);
    expect(neutral.indices).toHaveLength(8 * 16 * 6);

    const hostilePose = Object.freeze({
      headYaw: Number.NaN,
      headPitch: Number.POSITIVE_INFINITY,
      blink: Number.NaN,
      leftBlink: Number.NEGATIVE_INFINITY,
      mouthOpen: Number.NaN,
      mouthDeform: Number.POSITIVE_INFINITY,
      sway: Number.NaN,
      depthTilt: Number.NaN
    });
    expect(createCertifiedAvatarIllustrationPreviewMesh(testRig(), hostilePose).maxDisplacement).toBe(0);

    const hostileRig = Object.freeze(
      testRig({ faceCenterX: Number.NaN, faceRange: Number.POSITIVE_INFINITY, leftEyeX: Number.NaN, meshColumns: 99, meshRows: -4 })
    );
    const pose = Object.freeze({ headYaw: 9, headPitch: -9, blink: 9, mouthOpen: 9, sway: -9, depthTilt: 9 });
    const first = createCertifiedAvatarIllustrationPreviewMesh(hostileRig, pose);
    expect([first.columns, first.rows]).toEqual([16, 8]);
    expectCertified(first);
    expect(createCertifiedAvatarIllustrationPreviewMesh(hostileRig, pose)).toEqual(first);
  });
});
