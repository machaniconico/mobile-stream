export const avatarIllustrationMeshDefaultColumns = 8;
export const avatarIllustrationMeshDefaultRows = 16;
export const avatarIllustrationMeshMaxDisplacement = 0.04;
export const avatarIllustrationMeshMinimumTriangleAreaRatio = 0.25;

const minimumColumns = 4;
const maximumColumns = 16;
const minimumRows = 8;
const maximumRows = 32;
const displacementScaleStep = 0.8;
const maximumSafetyIterations = 64;
const displacementLimit = avatarIllustrationMeshMaxDisplacement - 1e-7;

export interface AvatarIllustrationMeshRigInput {
  faceCenterX: number;
  faceCenterY: number;
  faceRange: number;
  hairLineY: number;
  shoulderLineY: number;
  leftEyeX: number;
  rightEyeX: number;
  eyeLineY: number;
  mouthCenterX: number;
  mouthLineY: number;
  meshColumns?: number;
  meshRows?: number;
}

export interface AvatarIllustrationMeshMotionInput {
  meshWarp?: number;
  depthTilt?: number;
  leftEyeSquint?: number;
  rightEyeSquint?: number;
  mouthDeform?: number;
  hairSway?: number;
  shoulderSway?: number;
}

export interface AvatarIllustrationMesh {
  columns: number;
  rows: number;
  identityVertices: number[];
  deformedVertices: number[];
  appliedScale: number;
  maxDisplacement: number;
  minimumTriangleAreaRatio: number;
}

interface NormalizedRig {
  columns: number;
  rows: number;
  faceCenterX: number;
  faceCenterY: number;
  faceRange: number;
  hairLineY: number;
  shoulderLineY: number;
  leftEyeX: number;
  rightEyeX: number;
  eyeLineY: number;
  mouthCenterX: number;
  mouthLineY: number;
}

interface NormalizedMotion {
  meshWarp: number;
  depthTilt: number;
  leftEyeSquint: number;
  rightEyeSquint: number;
  mouthDeform: number;
  hairSway: number;
  shoulderSway: number;
}

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

const finiteOr = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const normalizedCoordinate = (value: number, fallback: number): number =>
  clamp(finiteOr(value, fallback), 0, 1);

const normalizedCellCount = (
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number
): number => Math.round(clamp(finiteOr(value, fallback), minimum, maximum));

const normalizeRig = (rig: Readonly<AvatarIllustrationMeshRigInput>): NormalizedRig => ({
  columns: normalizedCellCount(
    rig.meshColumns,
    avatarIllustrationMeshDefaultColumns,
    minimumColumns,
    maximumColumns
  ),
  rows: normalizedCellCount(rig.meshRows, avatarIllustrationMeshDefaultRows, minimumRows, maximumRows),
  faceCenterX: normalizedCoordinate(rig.faceCenterX, 0.5),
  faceCenterY: normalizedCoordinate(rig.faceCenterY, 0.42),
  faceRange: clamp(finiteOr(rig.faceRange, 0.34), 0.08, 0.6),
  hairLineY: normalizedCoordinate(rig.hairLineY, 0.34),
  shoulderLineY: normalizedCoordinate(rig.shoulderLineY, 0.62),
  leftEyeX: normalizedCoordinate(rig.leftEyeX, 0.42),
  rightEyeX: normalizedCoordinate(rig.rightEyeX, 0.58),
  eyeLineY: normalizedCoordinate(rig.eyeLineY, 0.35),
  mouthCenterX: normalizedCoordinate(rig.mouthCenterX, 0.5),
  mouthLineY: normalizedCoordinate(rig.mouthLineY, 0.5)
});

const normalizeMotion = (motion: Readonly<AvatarIllustrationMeshMotionInput>): NormalizedMotion => ({
  meshWarp: clamp(finiteOr(motion.meshWarp, 0), -1, 1),
  depthTilt: clamp(finiteOr(motion.depthTilt, 0), 0, 1),
  leftEyeSquint: clamp(finiteOr(motion.leftEyeSquint, 0), 0, 1),
  rightEyeSquint: clamp(finiteOr(motion.rightEyeSquint, 0), 0, 1),
  mouthDeform: clamp(finiteOr(motion.mouthDeform, 0), 0, 1),
  hairSway: clamp(finiteOr(motion.hairSway, 0), -1, 1),
  shoulderSway: clamp(finiteOr(motion.shoulderSway, 0), -1, 1)
});

const compactRbf = (
  x: number,
  y: number,
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number
): number => {
  const relativeX = (x - centerX) / radiusX;
  const relativeY = (y - centerY) / radiusY;
  const support = Math.max(0, 1 - relativeX * relativeX - relativeY * relativeY);
  return support * support;
};

const createIdentityVertices = (columns: number, rows: number): number[] => {
  const vertexColumns = columns + 1;
  const vertices = new Array<number>(vertexColumns * (rows + 1) * 2);

  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const offset = (row * vertexColumns + column) * 2;
      vertices[offset] = column / columns;
      vertices[offset + 1] = row / rows;
    }
  }

  return vertices;
};

const createDisplacements = (
  identityVertices: number[],
  rig: Readonly<NormalizedRig>,
  motion: Readonly<NormalizedMotion>
): number[] => {
  const displacements = new Array<number>(identityVertices.length).fill(0);
  const eyeSeparation = Math.max(Math.abs(rig.rightEyeX - rig.leftEyeX), 0.08);
  const eyeRadiusX = clamp(eyeSeparation * 0.42, 0.045, 0.095);
  const eyeRadiusY = clamp(rig.faceRange * 0.17, 0.04, 0.085);
  const mouthRadiusX = clamp(Math.max(eyeSeparation * 0.72, rig.faceRange * 0.32), 0.075, 0.18);
  const mouthRadiusY = clamp(rig.faceRange * 0.28, 0.06, 0.14);
  const faceRadiusX = clamp(Math.max(eyeSeparation * 1.35, rig.faceRange * 0.72), 0.12, 0.42);
  const faceRadiusY = clamp(rig.faceRange * 0.68, 0.09, 0.4);
  const hairCenterY = (rig.hairLineY + rig.eyeLineY) / 2;
  const hairRadiusY = clamp(Math.abs(rig.eyeLineY - rig.hairLineY) * 0.52, 0.025, 0.14);
  const shoulderRadiusY = clamp(
    Math.max((1 - rig.shoulderLineY) * 0.32, rig.faceRange * 0.18),
    0.055,
    0.18
  );
  const vertexColumns = rig.columns + 1;

  for (let row = 1; row < rig.rows; row += 1) {
    for (let column = 1; column < rig.columns; column += 1) {
      const offset = (row * vertexColumns + column) * 2;
      const x = identityVertices[offset];
      const y = identityVertices[offset + 1];
      let displacementX = 0;
      let displacementY = 0;

      const leftEyeWeight = compactRbf(x, y, rig.leftEyeX, rig.eyeLineY, eyeRadiusX, eyeRadiusY);
      const rightEyeWeight = compactRbf(x, y, rig.rightEyeX, rig.eyeLineY, eyeRadiusX, eyeRadiusY);
      displacementY += (rig.eyeLineY - y) * 0.68 * motion.leftEyeSquint * leftEyeWeight;
      displacementY += (rig.eyeLineY - y) * 0.68 * motion.rightEyeSquint * rightEyeWeight;

      const mouthWeight = compactRbf(x, y, rig.mouthCenterX, rig.mouthLineY, mouthRadiusX, mouthRadiusY);
      displacementY += Math.sign(y - rig.mouthLineY) * 0.02 * motion.mouthDeform * mouthWeight;

      const faceWeight = compactRbf(x, y, rig.faceCenterX, rig.faceCenterY, faceRadiusX, faceRadiusY);
      const faceX = (x - rig.faceCenterX) / faceRadiusX;
      const faceY = (y - rig.faceCenterY) / faceRadiusY;
      displacementX += motion.meshWarp * 0.018 * faceWeight;
      displacementX += motion.depthTilt * 0.012 * faceX * faceWeight;
      displacementY += motion.depthTilt * 0.006 * faceY * faceWeight;

      const hairWeight = compactRbf(x, y, rig.faceCenterX, hairCenterY, faceRadiusX * 1.08, hairRadiusY);
      displacementX += motion.hairSway * 0.02 * hairWeight;

      const shoulderWeight = compactRbf(x, y, rig.faceCenterX, rig.shoulderLineY, 0.46, shoulderRadiusY);
      displacementX += motion.shoulderSway * 0.02 * shoulderWeight;

      const displacementLength = Math.hypot(displacementX, displacementY);
      const localScale = displacementLength > displacementLimit ? displacementLimit / displacementLength : 1;
      displacements[offset] = displacementX * localScale;
      displacements[offset + 1] = displacementY * localScale;
    }
  }

  return displacements;
};

const applyDisplacements = (identity: number[], displacements: number[], scale: number): number[] =>
  identity.map((coordinate, index) => coordinate + displacements[index] * scale);

const signedDoubleTriangleArea = (vertices: number[], first: number, second: number, third: number): number => {
  const firstOffset = first * 2;
  const secondOffset = second * 2;
  const thirdOffset = third * 2;
  return (
    (vertices[secondOffset] - vertices[firstOffset]) *
      (vertices[thirdOffset + 1] - vertices[firstOffset + 1]) -
    (vertices[secondOffset + 1] - vertices[firstOffset + 1]) *
      (vertices[thirdOffset] - vertices[firstOffset])
  );
};

const findMinimumTriangleAreaRatio = (vertices: number[], columns: number, rows: number): number => {
  const vertexColumns = columns + 1;
  const identityDoubleArea = 1 / (columns * rows);
  let minimumRatio = Number.POSITIVE_INFINITY;

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const topLeft = row * vertexColumns + column;
      const topRight = topLeft + 1;
      const bottomLeft = topLeft + vertexColumns;
      const bottomRight = bottomLeft + 1;
      minimumRatio = Math.min(
        minimumRatio,
        signedDoubleTriangleArea(vertices, topLeft, topRight, bottomLeft) / identityDoubleArea,
        signedDoubleTriangleArea(vertices, topRight, bottomRight, bottomLeft) / identityDoubleArea
      );
    }
  }

  return Number.isFinite(minimumRatio) ? minimumRatio : 0;
};

const findMaximumDisplacement = (identity: number[], deformed: number[]): number => {
  let maximum = 0;
  for (let offset = 0; offset < identity.length; offset += 2) {
    maximum = Math.max(
      maximum,
      Math.hypot(deformed[offset] - identity[offset], deformed[offset + 1] - identity[offset + 1])
    );
  }
  return maximum;
};

export const createAvatarIllustrationMesh = (
  inputRig: Readonly<AvatarIllustrationMeshRigInput>,
  inputMotion: Readonly<AvatarIllustrationMeshMotionInput> = {}
): AvatarIllustrationMesh => {
  const rig = normalizeRig(inputRig);
  const motion = normalizeMotion(inputMotion);
  const identityVertices = createIdentityVertices(rig.columns, rig.rows);
  const displacements = createDisplacements(identityVertices, rig, motion);

  if (displacements.every((value) => value === 0)) {
    return {
      columns: rig.columns,
      rows: rig.rows,
      identityVertices,
      deformedVertices: [...identityVertices],
      appliedScale: 1,
      maxDisplacement: 0,
      minimumTriangleAreaRatio: 1
    };
  }

  let appliedScale = 1;
  for (let iteration = 0; iteration < maximumSafetyIterations; iteration += 1) {
    const deformedVertices = applyDisplacements(identityVertices, displacements, appliedScale);
    const minimumTriangleAreaRatio = findMinimumTriangleAreaRatio(deformedVertices, rig.columns, rig.rows);

    if (
      deformedVertices.every(Number.isFinite) &&
      minimumTriangleAreaRatio >= avatarIllustrationMeshMinimumTriangleAreaRatio
    ) {
      return {
        columns: rig.columns,
        rows: rig.rows,
        identityVertices,
        deformedVertices,
        appliedScale,
        maxDisplacement: findMaximumDisplacement(identityVertices, deformedVertices),
        minimumTriangleAreaRatio
      };
    }

    appliedScale *= displacementScaleStep;
  }

  return {
    columns: rig.columns,
    rows: rig.rows,
    identityVertices,
    deformedVertices: [...identityVertices],
    appliedScale: 0,
    maxDisplacement: 0,
    minimumTriangleAreaRatio: 1
  };
};

// Certified preview mesh: render-only, additive to mesh-v1. The canonical function above stays the cross-platform contract.

export interface AvatarIllustrationPreviewPoseInput {
  headYaw?: number;
  headPitch?: number;
  blink?: number;
  leftBlink?: number;
  rightBlink?: number;
  mouthOpen?: number;
  mouthDeform?: number;
  sway?: number;
  depthTilt?: number;
}

export interface AvatarIllustrationPreviewGrid {
  columns?: number;
  rows?: number;
}

export interface AvatarIllustrationPreviewMesh {
  columns: number;
  rows: number;
  identityPositions: Float32Array;
  positions: Float32Array;
  indices: Uint16Array;
  appliedScale: number;
  maxDisplacement: number;
  minimumTriangleAreaRatio: number;
}

interface NormalizedPreviewPose {
  headYaw: number;
  headPitch: number;
  leftBlink: number;
  rightBlink: number;
  mouthOpen: number;
  sway: number;
  depthTilt: number;
}

const previewYawAmplitude = 0.022;
const previewPitchAmplitude = 0.016;
const previewSwayAmplitude = 0.012;
// depthTilt only modulates half of the parallax so small tracked angles stay visible.
const previewDepthBase = 0.5;
const previewHairGain = 0.8;
const previewShoulderGain = 0.25;
const previewUpperLidPull = 0.7;
const previewLowerLidPull = 0.45;
const previewJawAngle = 0.45;
const previewJawProjection = 0.9;
// Solve slightly above the floor so Float32 quantization cannot push a triangle below it.
const previewAreaSolveFloor = avatarIllustrationMeshMinimumTriangleAreaRatio + 1e-4;
const previewBisectionSteps = 18;

const smoothstep = (start: number, end: number, value: number): number => {
  const t = clamp((value - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
};

const normalizePreviewPose = (pose: Readonly<AvatarIllustrationPreviewPoseInput>): NormalizedPreviewPose => {
  const sharedBlink = finiteOr(pose.blink, 0);
  return {
    headYaw: clamp(finiteOr(pose.headYaw, 0), -1, 1),
    headPitch: clamp(finiteOr(pose.headPitch, 0), -1, 1),
    leftBlink: clamp(finiteOr(pose.leftBlink, sharedBlink), 0, 1),
    rightBlink: clamp(finiteOr(pose.rightBlink, sharedBlink), 0, 1),
    mouthOpen: clamp(Math.max(finiteOr(pose.mouthOpen, 0), finiteOr(pose.mouthDeform, 0)), 0, 1),
    sway: clamp(finiteOr(pose.sway, 0), -1, 1),
    depthTilt: clamp(finiteOr(pose.depthTilt, 0), 0, 1)
  };
};

/** Grid columns that separate the two eyes. A half-cell tie pins both neighbours to stay mirror-symmetric. */
const findEyeSeam = (rig: Readonly<NormalizedRig>): { left: number; right: number } | null => {
  if (rig.rightEyeX - rig.leftEyeX < 0.04) {
    return null;
  }
  const position = ((rig.leftEyeX + rig.rightEyeX) / 2) * rig.columns;
  const lower = Math.floor(position);
  const tie = Math.abs(position - lower - 0.5) < 1e-6;
  const left = (tie ? lower : Math.round(position)) / rig.columns;
  const right = (tie ? lower + 1 : Math.round(position)) / rig.columns;
  return rig.leftEyeX < left - 1e-9 && right < rig.rightEyeX - 1e-9 ? { left, right } : null;
};

/** Grid row that separates the eye band from the mouth band. */
const findMouthSeam = (rig: Readonly<NormalizedRig>): number | null => {
  if (rig.mouthLineY - rig.eyeLineY < 0.06) {
    return null;
  }
  const seam = Math.round(((rig.eyeLineY + rig.mouthLineY) / 2) * rig.rows) / rig.rows;
  return rig.eyeLineY < seam - 1e-9 && seam < rig.mouthLineY - 1e-9 ? seam : null;
};

const createPreviewDisplacements = (
  identity: number[],
  rig: Readonly<NormalizedRig>,
  pose: Readonly<NormalizedPreviewPose>
): number[] => {
  const displacements = new Array<number>(identity.length).fill(0);
  const eyeSeam = findEyeSeam(rig);
  const mouthSeam = findMouthSeam(rig);
  const eyeSeparation = eyeSeam ? rig.rightEyeX - rig.leftEyeX : clamp(rig.faceRange * 0.6, 0.08, 0.3);

  const shoulderY = Math.max(rig.shoulderLineY, rig.mouthLineY + 0.08);
  const mouthToShoulder = shoulderY - rig.mouthLineY;
  const chinY = clamp(
    rig.mouthLineY + (rig.mouthLineY - rig.eyeLineY) * 0.45,
    rig.mouthLineY + mouthToShoulder * 0.35,
    rig.mouthLineY + mouthToShoulder * 0.75
  );
  const hairY = Math.min(rig.hairLineY, rig.eyeLineY - 0.04);
  const faceEndY = Math.max(chinY, rig.eyeLineY);
  const shoulderStartY = Math.max(shoulderY, faceEndY + 0.04);

  const eyeRadiusX = clamp(eyeSeparation * 0.5, 0.05, 0.14);
  const upperLidBand = clamp(rig.eyeLineY - rig.hairLineY, 0.035, 0.1);
  // A lid band thinner than one grid row can miss every movable vertex, which would silently drop the wink.
  const minimumLidExtent = 1.15 / rig.rows;
  const upperLidExtent = Math.max(upperLidBand, minimumLidExtent);
  const lowerLidExtent =
    mouthSeam === null
      ? 0
      : Math.min(Math.max(clamp(upperLidBand * 0.75, 0.03, 0.065), minimumLidExtent), mouthSeam - rig.eyeLineY);

  const jawDepth = Math.min(chinY - rig.mouthLineY, 0.1, (1 - rig.mouthLineY) / 2.5);
  const jawAngle = previewJawAngle * pose.mouthOpen;
  const jawStretch = Math.cos(jawAngle) + previewJawProjection * Math.sin(jawAngle) - 1;
  const mouthCoreX = clamp(eyeSeparation * 0.3, 0.035, 0.09);

  const depth = previewDepthBase + (1 - previewDepthBase) * pose.depthTilt;
  const yawShift = pose.headYaw * previewYawAmplitude * depth;
  const pitchShift = pose.headPitch * previewPitchAmplitude * depth;
  const swayShift = pose.sway * previewSwayAmplitude;

  // Each eye only moves columns strictly on its own side of the seam, so the reach may widen past the seam
  // without the two lids ever sharing a vertex. A reach narrower than the nearest movable column would drop the wink.
  const cellWidth = 1 / rig.columns;
  const lidReachX = (eyeX: number, seamX: number): number => {
    const base = Math.min(eyeRadiusX, Math.abs(seamX - eyeX));
    const side = Math.sign(seamX - eyeX);
    let nearest = Number.POSITIVE_INFINITY;
    for (let column = 1; column < rig.columns; column += 1) {
      const columnX = column / rig.columns;
      if ((seamX - columnX) * side > 1e-9) {
        nearest = Math.min(nearest, Math.abs(columnX - eyeX));
      }
    }
    return Number.isFinite(nearest) ? Math.max(base, nearest + cellWidth * 0.25) : base;
  };
  const leftLidReachX = eyeSeam ? lidReachX(rig.leftEyeX, eyeSeam.left) : 0;
  const rightLidReachX = eyeSeam ? lidReachX(rig.rightEyeX, eyeSeam.right) : 0;

  const lidDisplacement = (
    x: number,
    y: number,
    eyeX: number,
    seamX: number,
    reachX: number,
    blink: number
  ): number => {
    const distance = rig.eyeLineY - y;
    const extent = distance > 0 ? upperLidExtent : lowerLidExtent;
    const onEyeSide = (seamX - x) * Math.sign(seamX - eyeX) > 1e-9;
    if (blink === 0 || !onEyeSide || Math.abs(distance) >= extent || Math.abs(x - eyeX) >= reachX) {
      return 0;
    }
    const weight =
      (1 - smoothstep(extent * 0.5, extent, Math.abs(distance))) *
      (1 - smoothstep(reachX * 0.5, reachX, Math.abs(x - eyeX)));
    return distance * (distance > 0 ? previewUpperLidPull : previewLowerLidPull) * blink * weight;
  };

  const vertexColumns = rig.columns + 1;
  for (let row = 1; row < rig.rows; row += 1) {
    for (let column = 1; column < rig.columns; column += 1) {
      const offset = (row * vertexColumns + column) * 2;
      const x = identity[offset];
      const y = identity[offset + 1];
      let displacementX = 0;
      let displacementY = 0;

      if (eyeSeam && mouthSeam !== null && y < mouthSeam - 1e-9) {
        displacementY += lidDisplacement(x, y, rig.leftEyeX, eyeSeam.left, leftLidReachX, pose.leftBlink);
        displacementY += lidDisplacement(x, y, rig.rightEyeX, eyeSeam.right, rightLidReachX, pose.rightBlink);
      }

      const belowLip = y - rig.mouthLineY;
      if (mouthSeam !== null && jawDepth > 0.005 && belowLip > 0 && jawStretch > 0) {
        const weight =
          smoothstep(0, Math.min(0.02, jawDepth / 2), belowLip) *
          (1 - smoothstep(jawDepth, jawDepth * 2, belowLip)) *
          (1 - smoothstep(mouthCoreX, mouthCoreX * 2.2, Math.abs(x - rig.mouthCenterX)));
        displacementY += Math.min(belowLip, jawDepth) * jawStretch * weight;
      }

      const borderWeight =
        smoothstep(0, 0.16, x) * smoothstep(0, 0.16, 1 - x) * smoothstep(0, 0.12, y) * smoothstep(0, 0.12, 1 - y);
      const layerGain =
        previewHairGain +
        (1 - previewHairGain) * smoothstep(hairY, rig.eyeLineY, y) -
        (1 - previewShoulderGain) * smoothstep(faceEndY, shoulderStartY, y);
      displacementX += yawShift * layerGain * borderWeight;
      displacementY += pitchShift * layerGain * borderWeight;
      displacementX += swayShift * (1 - smoothstep(hairY, rig.eyeLineY, y)) * borderWeight;

      const length = Math.hypot(displacementX, displacementY);
      const cap = length > displacementLimit ? displacementLimit / length : 1;
      displacements[offset] = displacementX * cap;
      displacements[offset + 1] = displacementY * cap;
    }
  }

  return displacements;
};

/** Visits both diagonal splits of every cell, so the certificate does not depend on the renderer's choice. */
const forEachPreviewTriangle = (
  columns: number,
  rows: number,
  visit: (first: number, second: number, third: number) => void
): void => {
  const vertexColumns = columns + 1;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const topLeft = row * vertexColumns + column;
      const topRight = topLeft + 1;
      const bottomLeft = topLeft + vertexColumns;
      const bottomRight = bottomLeft + 1;
      visit(topLeft, topRight, bottomLeft);
      visit(topRight, bottomRight, bottomLeft);
      visit(topLeft, topRight, bottomRight);
      visit(topLeft, bottomRight, bottomLeft);
    }
  }
};

/** min over t in [0, scale] of area(t) / area(0); each triangle's ratio is a quadratic in t. */
const minimumAreaRatioUpTo = (
  identity: number[],
  displacements: number[],
  columns: number,
  rows: number,
  scale: number
): number => {
  let minimum = 1;
  forEachPreviewTriangle(columns, rows, (first, second, third) => {
    const a = first * 2;
    const b = second * 2;
    const c = third * 2;
    const ux = identity[b] - identity[a];
    const uy = identity[b + 1] - identity[a + 1];
    const vx = identity[c] - identity[a];
    const vy = identity[c + 1] - identity[a + 1];
    const dux = displacements[b] - displacements[a];
    const duy = displacements[b + 1] - displacements[a + 1];
    const dvx = displacements[c] - displacements[a];
    const dvy = displacements[c + 1] - displacements[a + 1];
    const area = ux * vy - uy * vx;
    const linear = (ux * dvy - uy * dvx + dux * vy - duy * vx) / area;
    const quadratic = (dux * dvy - duy * dvx) / area;
    minimum = Math.min(minimum, quadratic * scale * scale + linear * scale + 1);
    const vertex = quadratic > 0 ? -linear / (2 * quadratic) : -1;
    if (vertex > 0 && vertex < scale) {
      minimum = Math.min(minimum, 1 - (linear * linear) / (4 * quadratic));
    }
  });
  return minimum;
};

const findSafePreviewScale = (identity: number[], displacements: number[], columns: number, rows: number): number => {
  const isSafe = (scale: number) =>
    minimumAreaRatioUpTo(identity, displacements, columns, rows, scale) >= previewAreaSolveFloor;
  if (isSafe(1)) {
    return 1;
  }
  let safe = 0;
  let unsafe = 1;
  for (let step = 0; step < previewBisectionSteps; step += 1) {
    const middle = (safe + unsafe) / 2;
    if (isSafe(middle)) {
      safe = middle;
    } else {
      unsafe = middle;
    }
  }
  return safe;
};

const measurePreviewPositions = (
  identity: Float32Array,
  positions: Float32Array,
  columns: number,
  rows: number
): { maxDisplacement: number; minimumTriangleAreaRatio: number } => {
  let maxDisplacement = 0;
  for (let offset = 0; offset < identity.length; offset += 2) {
    maxDisplacement = Math.max(
      maxDisplacement,
      Math.hypot(positions[offset] - identity[offset], positions[offset + 1] - identity[offset + 1])
    );
  }
  const doubleArea = (vertices: Float32Array, first: number, second: number, third: number) =>
    (vertices[second * 2] - vertices[first * 2]) * (vertices[third * 2 + 1] - vertices[first * 2 + 1]) -
    (vertices[second * 2 + 1] - vertices[first * 2 + 1]) * (vertices[third * 2] - vertices[first * 2]);
  let minimumTriangleAreaRatio = Number.POSITIVE_INFINITY;
  forEachPreviewTriangle(columns, rows, (first, second, third) => {
    const ratio = doubleArea(positions, first, second, third) / doubleArea(identity, first, second, third);
    minimumTriangleAreaRatio = Math.min(minimumTriangleAreaRatio, ratio);
  });
  return { maxDisplacement, minimumTriangleAreaRatio };
};

const createPreviewIndices = (columns: number, rows: number): Uint16Array => {
  const indices: number[] = [];
  const vertexColumns = columns + 1;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const topLeft = row * vertexColumns + column;
      const bottomLeft = topLeft + vertexColumns;
      indices.push(topLeft, topLeft + 1, bottomLeft, topLeft + 1, bottomLeft + 1, bottomLeft);
    }
  }
  return Uint16Array.from(indices);
};

export const createCertifiedAvatarIllustrationPreviewMesh = (
  inputRig: Readonly<AvatarIllustrationMeshRigInput>,
  inputPose: Readonly<AvatarIllustrationPreviewPoseInput> = {},
  grid: Readonly<AvatarIllustrationPreviewGrid> = {}
): AvatarIllustrationPreviewMesh => {
  const rig = normalizeRig({
    ...inputRig,
    meshColumns: grid.columns ?? inputRig.meshColumns,
    meshRows: grid.rows ?? inputRig.meshRows
  });
  const { columns, rows } = rig;
  const identity = createIdentityVertices(columns, rows);
  const displacements = createPreviewDisplacements(identity, rig, normalizePreviewPose(inputPose));
  const identityPositions = Float32Array.from(identity);
  const indices = createPreviewIndices(columns, rows);
  const identityMesh = (appliedScale: number): AvatarIllustrationPreviewMesh => ({
    columns,
    rows,
    identityPositions,
    positions: identityPositions.slice(),
    indices,
    appliedScale,
    maxDisplacement: 0,
    minimumTriangleAreaRatio: 1
  });

  if (displacements.every((value) => value === 0)) {
    return identityMesh(1);
  }

  const appliedScale = findSafePreviewScale(identity, displacements, columns, rows);
  const positions = Float32Array.from(applyDisplacements(identity, displacements, appliedScale));
  const measured = measurePreviewPositions(identityPositions, positions, columns, rows);
  const certified =
    positions.every(Number.isFinite) &&
    measured.minimumTriangleAreaRatio >= avatarIllustrationMeshMinimumTriangleAreaRatio &&
    measured.maxDisplacement <= avatarIllustrationMeshMaxDisplacement;

  return certified
    ? { columns, rows, identityPositions, positions, indices, appliedScale, ...measured }
    : identityMesh(0);
};
