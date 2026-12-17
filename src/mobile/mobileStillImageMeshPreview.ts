import {
  createCertifiedAvatarIllustrationPreviewMesh,
  type AvatarIllustrationPreviewMesh
} from "../domain/avatarIllustrationMesh";
import { defaultAvatarIllustrationRig, type AvatarIllustrationRig, type AvatarMotion } from "../domain/scene";
import { createStillImageMeshPreviewPose } from "../domain/stillImageMeshPreviewPose";

/** At most this many lattice dots are turned into native views, whatever the grid density. */
export const mobileStillImageLatticeSampleLimit = { columns: 9, rows: 17 } as const;

const displacedThreshold = 1e-6;

export interface MobileStillImageMeshStatus {
  foldFree: boolean;
  clamped: boolean;
  displacementScale: number;
  maxDisplacement: number;
  minimumTriangleAreaRatio: number;
  columns: number;
  rows: number;
  vertexCount: number;
  triangleCount: number;
}

export interface MobileStillImageRigMap {
  faceBand: { top: number; height: number };
  lines: { label: "H" | "E" | "M" | "S"; side: "left" | "right"; yPercent: number }[];
  anchors: { label: "F" | "L" | "R" | "M"; xPercent: number; yPercent: number }[];
}

export interface MobileStillImageLatticePoint {
  xPercent: number;
  yPercent: number;
  displaced: boolean;
}

export type MobileStillImageStageTransform = (
  | { translateX: number }
  | { translateY: number }
  | { rotate: string }
  | { skewX: string }
  | { skewY: string }
  | { scaleX: number }
  | { scaleY: number }
)[];

export interface MobileStillImageMeshPreviewModel {
  deformationMode: AvatarIllustrationRig["deformationMode"];
  /** null for slices-v1, which has no mesh to certify. */
  mesh: MobileStillImageMeshStatus | null;
  rigMap: MobileStillImageRigMap;
  latticePoints: MobileStillImageLatticePoint[];
  stageTransform: MobileStillImageStageTransform;
}

const finiteOr = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));
const percent = (value: number, fallback: number): number => clamp(finiteOr(value, fallback) * 100, 0, 100);

const createRigMap = (rig: AvatarIllustrationRig): MobileStillImageRigMap => {
  const fallback = defaultAvatarIllustrationRig();
  const faceCenterY = finiteOr(rig.faceCenterY, fallback.faceCenterY);
  const faceRange = finiteOr(rig.faceRange, fallback.faceRange);
  const top = percent(faceCenterY - faceRange / 2, 0);
  const bottom = percent(faceCenterY + faceRange / 2, 0);
  const eyeY = percent(rig.eyeLineY, fallback.eyeLineY);
  const mouthY = percent(rig.mouthLineY, fallback.mouthLineY);
  return {
    faceBand: { top, height: Math.min(100 - top, Math.max(6, bottom - top)) },
    lines: [
      { label: "H", side: "left", yPercent: percent(rig.hairLineY, fallback.hairLineY) },
      { label: "E", side: "right", yPercent: eyeY },
      { label: "M", side: "left", yPercent: mouthY },
      { label: "S", side: "right", yPercent: percent(rig.shoulderLineY, fallback.shoulderLineY) }
    ],
    anchors: [
      { label: "F", xPercent: percent(rig.faceCenterX, fallback.faceCenterX), yPercent: percent(faceCenterY, 0) },
      { label: "L", xPercent: percent(rig.leftEyeX, fallback.leftEyeX), yPercent: eyeY },
      { label: "R", xPercent: percent(rig.rightEyeX, fallback.rightEyeX), yPercent: eyeY },
      { label: "M", xPercent: percent(rig.mouthCenterX, fallback.mouthCenterX), yPercent: mouthY }
    ]
  };
};

/** Re-checks the drawn triangles themselves, so the badge never rests on the reported ratio alone. */
const isFoldFree = ({ positions, indices, minimumTriangleAreaRatio }: AvatarIllustrationPreviewMesh): boolean => {
  if (!(minimumTriangleAreaRatio > 0) || !positions.every(Number.isFinite)) {
    return false;
  }
  for (let offset = 0; offset < indices.length; offset += 3) {
    const a = indices[offset] * 2;
    const b = indices[offset + 1] * 2;
    const c = indices[offset + 2] * 2;
    const signedArea =
      (positions[b] - positions[a]) * (positions[c + 1] - positions[a + 1]) -
      (positions[b + 1] - positions[a + 1]) * (positions[c] - positions[a]);
    if (!(signedArea > 0)) {
      return false;
    }
  }
  return true;
};

/**
 * One dot per bucket of neighbouring vertices. A bucket shows its most displaced vertex, so thinning a dense grid
 * cannot hide a wink or a jaw drop that only moves a few vertices.
 */
const sampleLattice = ({
  columns,
  rows,
  identityPositions,
  positions
}: AvatarIllustrationPreviewMesh): MobileStillImageLatticePoint[] => {
  const sampleColumns = Math.min(columns + 1, mobileStillImageLatticeSampleLimit.columns);
  const sampleRows = Math.min(rows + 1, mobileStillImageLatticeSampleLimit.rows);
  const displacementAt = (vertex: number): number =>
    Math.hypot(
      positions[vertex * 2] - identityPositions[vertex * 2],
      positions[vertex * 2 + 1] - identityPositions[vertex * 2 + 1]
    );
  const chosen: { vertex: number; displacement: number }[] = [];
  for (let sampleRow = 0; sampleRow < sampleRows; sampleRow += 1) {
    for (let sampleColumn = 0; sampleColumn < sampleColumns; sampleColumn += 1) {
      const row = Math.round((sampleRow * rows) / (sampleRows - 1));
      const column = Math.round((sampleColumn * columns) / (sampleColumns - 1));
      const vertex = row * (columns + 1) + column;
      chosen.push({ vertex, displacement: displacementAt(vertex) });
    }
  }
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const bucket =
        Math.round((row * (sampleRows - 1)) / rows) * sampleColumns +
        Math.round((column * (sampleColumns - 1)) / columns);
      const vertex = row * (columns + 1) + column;
      const displacement = displacementAt(vertex);
      if (displacement > chosen[bucket].displacement + displacedThreshold) {
        chosen[bucket] = { vertex, displacement };
      }
    }
  }
  return chosen.map(({ vertex, displacement }) => ({
    xPercent: percent(positions[vertex * 2], 0),
    yPercent: percent(positions[vertex * 2 + 1], 0),
    displaced: displacement > displacedThreshold
  }));
};

/** mesh-v1 keeps whole-avatar translation and roll only; slices-v1 keeps the legacy skew / scale cues. */
const createStageTransform = (
  rig: AvatarIllustrationRig,
  motion: AvatarMotion,
  mouthOpen: number
): MobileStillImageStageTransform => {
  const channel = (value: number): number => clamp(finiteOr(value, 0), -1, 1);
  const unit = (value: number): number => clamp(finiteOr(value, 0), 0, 1);
  const fallback = defaultAvatarIllustrationRig();
  const shoulderTravel = 12 + unit(finiteOr(rig.shoulderLineY, fallback.shoulderLineY)) * 12;
  const placement: MobileStillImageStageTransform = [
    { translateX: channel(motion.headX) * 72 + channel(motion.shoulderSway) * shoulderTravel },
    { translateY: (-channel(motion.bodyBounce) + channel(motion.breathing) + channel(motion.headY)) * 72 },
    { rotate: `${channel(motion.bodyLean) * 10 + channel(motion.headRoll) * 18}deg` }
  ];
  if (rig.deformationMode === "mesh-v1") {
    return placement;
  }
  const faceRange = clamp(finiteOr(rig.faceRange, fallback.faceRange), 0, 1);
  const hairLineY = unit(finiteOr(rig.hairLineY, fallback.hairLineY));
  const mouthLevel = Math.max(unit(mouthOpen), unit(motion.mouthDeform));
  return [
    ...placement,
    { skewX: `${channel(motion.meshWarp) * (3.5 + faceRange * 3)}deg` },
    { skewY: `${channel(motion.hairSway) * (2.4 - hairLineY)}deg` },
    { scaleX: Math.max(0.84, 1 - Math.abs(channel(motion.headYaw)) * 0.08 - unit(motion.depthTilt) * 0.045) },
    { scaleY: Math.max(0.9, 1 - Math.abs(channel(motion.headPitch)) * 0.04 + mouthLevel * 0.018) }
  ];
};

export const buildMobileStillImageMeshPreviewModel = (
  rig: AvatarIllustrationRig,
  motion: AvatarMotion,
  blink: number,
  mouthOpen: number
): MobileStillImageMeshPreviewModel => {
  const mesh =
    rig.deformationMode === "mesh-v1"
      ? createCertifiedAvatarIllustrationPreviewMesh(rig, createStillImageMeshPreviewPose(motion, blink, mouthOpen))
      : null;
  return {
    deformationMode: rig.deformationMode,
    mesh: mesh && {
      foldFree: isFoldFree(mesh),
      clamped: mesh.appliedScale < 1,
      displacementScale: mesh.appliedScale,
      maxDisplacement: mesh.maxDisplacement,
      minimumTriangleAreaRatio: mesh.minimumTriangleAreaRatio,
      columns: mesh.columns,
      rows: mesh.rows,
      vertexCount: mesh.positions.length / 2,
      triangleCount: mesh.indices.length / 3
    },
    rigMap: createRigMap(rig),
    latticePoints: mesh ? sampleLattice(mesh) : [],
    stageTransform: createStageTransform(rig, motion, mouthOpen)
  };
};

export const describeMobileStillImageMesh = (
  mesh: MobileStillImageMeshStatus | null
): { label: string; tone: "ready" | "review" | "blocked" | "neutral" } => {
  if (!mesh) {
    return { label: "従来方式・メッシュ認定なし", tone: "neutral" };
  }
  const grid = `メッシュ ${mesh.columns}×${mesh.rows}`;
  if (!mesh.foldFree) {
    return { label: `${grid}・折れを検出`, tone: "blocked" };
  }
  return mesh.clamped
    ? { label: `${grid}・変位クランプ済`, tone: "review" }
    : { label: `${grid}・折れなし`, tone: "ready" };
};

export const describeMobileStillImageRigMap = ({ mesh, rigMap }: MobileStillImageMeshPreviewModel): string => {
  const names = { H: "生え際", E: "目", M: "口", S: "肩" } as const;
  const lines = rigMap.lines.map((line) => `${names[line.label]} ${Math.round(line.yPercent)}%`).join("、");
  return `リグマップ。${describeMobileStillImageMesh(mesh).label}。${lines}`;
};

export type MobileStillImageLoadPhase = "loading" | "ready" | "error";

export type MobileStillImageLoadEvent = "load" | "error";

/** A failure stays visible until the image view is remounted (retry or another picture). */
export const reduceMobileStillImageLoadState = (
  phase: MobileStillImageLoadPhase,
  event: MobileStillImageLoadEvent
): MobileStillImageLoadPhase => (phase === "error" || event === "error" ? "error" : "ready");

/** What the stage knows about one source's picture, so recovery can render outside the source box. */
export interface MobileStillImageSourceLoad {
  imageUri: string;
  status: MobileStillImageLoadPhase;
  /** Bumped by retry so the preview is remounted and requests the file again. */
  retryCount: number;
}

export type MobileStillImageSourceLoads = Readonly<Record<string, MobileStillImageSourceLoad>>;

export const reportMobileStillImageSourceLoad = (
  loads: MobileStillImageSourceLoads,
  sourceId: string,
  imageUri: string,
  status: MobileStillImageLoadPhase
): MobileStillImageSourceLoads => {
  const current = loads[sourceId];
  if (current?.imageUri === imageUri && current.status === status) {
    return loads;
  }
  return { ...loads, [sourceId]: { imageUri, status, retryCount: current?.retryCount ?? 0 } };
};

export const retryMobileStillImageSourceLoad = (
  loads: MobileStillImageSourceLoads,
  sourceId: string
): MobileStillImageSourceLoads => {
  const current = loads[sourceId];
  if (current?.status !== "error") {
    return loads;
  }
  return { ...loads, [sourceId]: { ...current, status: "loading", retryCount: current.retryCount + 1 } };
};

/** A recorded failure only counts while the source still points at the picture that failed. */
export const hasMobileStillImageSourceFailed = (
  loads: MobileStillImageSourceLoads,
  sourceId: string,
  imageUri: string
): boolean => loads[sourceId]?.status === "error" && loads[sourceId].imageUri === imageUri;
