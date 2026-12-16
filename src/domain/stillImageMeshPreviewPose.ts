import type { AvatarIllustrationPreviewPoseInput } from "./avatarIllustrationMesh";
import type { AvatarMotion } from "./scene";

/** DOM-free pose resolution shared by the Web canvas preview and the React Native mesh preview. */

const finite = (value: number | undefined): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const clamp01 = (value: number | undefined): number => Math.max(0, Math.min(1, finite(value)));

/**
 * Tracked per-eye channels win outright: `blink` is often their average, which would half-close a winking eye's
 * partner. Idle (both zero) or unusable channels leave the shared / manual blink in charge.
 */
const resolvePreviewBlinks = (motion: AvatarMotion, blink: number): { leftBlink: number; rightBlink: number } => {
  const { leftEyeSquint: left, rightEyeSquint: right } = motion;
  const hasIndependentEyes =
    typeof left === "number" &&
    typeof right === "number" &&
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    (left > 0 || right > 0 || Math.abs(left - right) > 1e-6);
  return hasIndependentEyes
    ? { leftBlink: clamp01(left), rightBlink: clamp01(right) }
    : { leftBlink: clamp01(blink), rightBlink: clamp01(blink) };
};

export const createStillImageMeshPreviewPose = (
  motion: AvatarMotion,
  blink: number,
  mouthOpen: number
): AvatarIllustrationPreviewPoseInput => ({
  // Same yaw / warp weighting as the CSS skew (7deg / 4.5deg) that the mesh replaces.
  headYaw: finite(motion.headYaw) + finite(motion.meshWarp) * (4.5 / 7),
  headPitch: motion.headPitch,
  ...resolvePreviewBlinks(motion, blink),
  mouthOpen: finite(mouthOpen),
  mouthDeform: finite(motion.mouthDeform),
  sway: motion.hairSway,
  depthTilt: motion.depthTilt
});
