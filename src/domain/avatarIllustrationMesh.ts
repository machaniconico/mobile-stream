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
