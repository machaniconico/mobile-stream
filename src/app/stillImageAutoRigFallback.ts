import type {
  AvatarIllustrationForegroundBounds,
  AvatarIllustrationLandmarkAnalysis,
  AvatarIllustrationLandmarkPoint
} from "../domain/scene";

export interface StillImageRgbaPixels {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

const alphaThreshold = 16;
const minimumLumaDrop = 24;
const searchRadiusX = 0.1;
const searchRadiusY = 0.035;
const maximumStrokeWidth = 0.16;
const maximumStrokeHeight = 0.07;
const minimumStrokePixels = 3;
const requiredScoreLead = 1.25;

/**
 * Snaps a winning pixel-feature result onto the dark strokes next to each seed.
 * All three anchors move together or the baseline is returned as is.
 */
export const refineStillImageAutoRigAnchors = (
  pixels: StillImageRgbaPixels,
  analysis: AvatarIllustrationLandmarkAnalysis | null,
  foregroundBounds?: AvatarIllustrationForegroundBounds | null
): AvatarIllustrationLandmarkAnalysis | null => {
  const { leftEye, rightEye, mouthCenter } = analysis ?? {};
  if (analysis?.source !== "pixel-features" || !leftEye || !rightEye || !mouthCenter) {
    return analysis;
  }
  // Seeds off the image are not evidence; snapping one back onto a nearby stroke would invent an anchor.
  const insideImage = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;
  if (![leftEye, rightEye, mouthCenter].every(({ x, y }) => insideImage(x) && insideImage(y))) {
    return analysis;
  }
  const { width, height, data } = pixels;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || data.length < width * height * 4) {
    return analysis;
  }

  const foregroundHeight = (foregroundBounds?.height ?? 1) * height;
  const distance = Math.max(2, Math.round(0.02 * foregroundHeight));
  const contrast = createStrokeContrast(pixels, distance);
  const refinedLeft = findStroke(width, height, contrast, leftEye);
  const refinedRight = findStroke(width, height, contrast, rightEye);
  const refinedMouth = findStroke(width, height, contrast, mouthCenter);
  if (!refinedLeft || !refinedRight || !refinedMouth) {
    return analysis;
  }

  const eyeMouthGap = refinedMouth.y - (refinedLeft.y + refinedRight.y) / 2;
  if (
    !(refinedLeft.x < refinedMouth.x && refinedMouth.x < refinedRight.x) ||
    eyeMouthGap < 0.1 ||
    eyeMouthGap > 0.34
  ) {
    return analysis;
  }

  return {
    ...analysis,
    leftEye: { ...leftEye, ...refinedLeft },
    rightEye: { ...rightEye, ...refinedRight },
    mouthCenter: { ...mouthCenter, ...refinedMouth }
  };
};

/** Luma drop of a pixel against both vertical neighbours at `distance`; 0 when it is not part of a stroke. */
const createStrokeContrast = ({ width, height, data }: StillImageRgbaPixels, distance: number) => {
  const opaqueLuma = (x: number, y: number): number | null => {
    const offset = (y * width + x) * 4;
    return data[offset + 3] > alphaThreshold
      ? 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2]
      : null;
  };
  return (x: number, y: number): number => {
    if (y < distance || y + distance >= height) {
      return 0;
    }
    const center = opaqueLuma(x, y);
    const above = opaqueLuma(x, y - distance);
    const below = opaqueLuma(x, y + distance);
    if (center === null || above === null || below === null) {
      return 0;
    }
    const drop = Math.min(above, below) - center;
    return drop >= minimumLumaDrop ? drop : 0;
  };
};

const findStroke = (
  width: number,
  height: number,
  contrast: (x: number, y: number) => number,
  seed: AvatarIllustrationLandmarkPoint
): { x: number; y: number } | null => {
  const minX = Math.max(0, Math.floor((seed.x - searchRadiusX) * width));
  const maxX = Math.min(width - 1, Math.ceil((seed.x + searchRadiusX) * width));
  const minY = Math.max(0, Math.floor((seed.y - searchRadiusY) * height));
  const maxY = Math.min(height - 1, Math.ceil((seed.y + searchRadiusY) * height));
  const visited = new Uint8Array(width * height);
  const strokes: { x: number; y: number; score: number }[] = [];

  for (let startY = minY; startY <= maxY; startY += 1) {
    for (let startX = minX; startX <= maxX; startX += 1) {
      if (visited[startY * width + startX] || contrast(startX, startY) === 0) {
        continue;
      }
      // Follow the stroke beyond the window, so a long fringe or collar line cannot pose as a short one.
      const stack = [startY * width + startX];
      visited[startY * width + startX] = 1;
      let score = 0;
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      let left = startX;
      let right = startX;
      let top = startY;
      let bottom = startY;
      while (stack.length > 0) {
        const index = stack.pop() as number;
        const x = index % width;
        const y = (index - x) / width;
        const weight = contrast(x, y);
        score += weight;
        sumX += (x + 0.5) * weight;
        sumY += (y + 0.5) * weight;
        count += 1;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        for (let nextY = Math.max(0, y - 1); nextY <= Math.min(height - 1, y + 1); nextY += 1) {
          for (let nextX = Math.max(0, x - 1); nextX <= Math.min(width - 1, x + 1); nextX += 1) {
            const next = nextY * width + nextX;
            if (!visited[next] && contrast(nextX, nextY) > 0) {
              visited[next] = 1;
              stack.push(next);
            }
          }
        }
      }
      const centroidX = sumX / score;
      const centroidY = sumY / score;
      if (
        count >= minimumStrokePixels &&
        right - left + 1 <= maximumStrokeWidth * width &&
        bottom - top + 1 <= maximumStrokeHeight * height &&
        centroidX >= minX &&
        centroidX <= maxX + 1 &&
        centroidY >= minY &&
        centroidY <= maxY + 1
      ) {
        strokes.push({ x: centroidX / width, y: centroidY / height, score });
      }
    }
  }

  strokes.sort((first, second) => second.score - first.score);
  const [best, runnerUp] = strokes;
  if (!best || (runnerUp && best.score < runnerUp.score * requiredScoreLead)) {
    return null;
  }
  return { x: best.x, y: best.y };
};
