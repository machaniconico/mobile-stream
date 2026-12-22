import type { LayeredRigAnchors, LayeredRigPreparedPart } from "./layeredRigPackageWriter";

export type LayeredRigSway = readonly [x: number, y: number];
export type LayeredRigSwayUniform = readonly [dx: number, dy: number, rootY: number, invSpan: number];

type HeadPose = { headYaw: number; headPitch: number; headRoll: number };

export type LayeredRigSecondaryMotion = Readonly<{
  sway: LayeredRigSway;
  velocity: LayeredRigSway;
  input: LayeredRigSway;
  lastTimestampUs: number | null;
  remainder: number;
  steps: number;
  settled: boolean;
}>;

const zero: LayeredRigSway = Object.freeze([0, 0] as const);
const zeroUniform: LayeredRigSwayUniform = Object.freeze([0, 0, 0, 0] as const);
const stepsPerSecond = 120;
const stepSeconds = 1 / stepsPerSecond;
const microsecondsPerSecond = 1_000_000;
const maxElapsedUs = 250_000;
const resetElapsedUs = 1_000_000;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const normalizePose = (value: number): number => Number.isFinite(value) ? Math.fround(clamp(value, -1, 1)) : 0;
const isFinitePair = ([x, y]: LayeredRigSway): boolean => Number.isFinite(x) && Number.isFinite(y);
const limitVelocity = (value: number): number => clamp(value, -18, 18);

export function createLayeredRigSecondaryMotion(): LayeredRigSecondaryMotion {
  return rest(zero, null);
}

function rest(input: LayeredRigSway, lastTimestampUs: number | null): LayeredRigSecondaryMotion {
  return { sway: zero, velocity: zero, input, lastTimestampUs, remainder: 0, steps: 0, settled: true };
}

function stepAxis(x: number, v: number): [position: number, velocity: number] {
  v = limitVelocity(v + (-144 * x - 16 * v) * stepSeconds);
  x = clamp(x + v * stepSeconds, -1, 1);
  if ((x === 1 && v > 0) || (x === -1 && v < 0)) v = 0;
  if (Math.abs(x) <= 0.0001 && Math.abs(v) <= 0.001) return [0, 0];
  return [x, v];
}

/** Advance one playback instance with a monotonic clock in integer microseconds. */
export function advanceLayeredRigSecondaryMotion(
  state: LayeredRigSecondaryMotion,
  pose: HeadPose,
  nowUs: number
): LayeredRigSecondaryMotion {
  if (!Number.isSafeInteger(nowUs) || nowUs < 0) return state;
  const elapsedUs = state.lastTimestampUs === null ? 0 : nowUs - state.lastTimestampUs;
  if (Number.isFinite(elapsedUs) && elapsedUs < 0) return state;

  const input: LayeredRigSway = [
    clamp(normalizePose(pose.headYaw) + 0.25 * normalizePose(pose.headRoll), -1, 1),
    normalizePose(pose.headPitch)
  ];
  if (state.lastTimestampUs === null || !Number.isFinite(elapsedUs) ||
      !isFinitePair(state.sway) || !isFinitePair(state.velocity) ||
      !isFinitePair(state.input) || !Number.isSafeInteger(state.remainder) ||
      state.remainder < 0 || state.remainder >= microsecondsPerSecond ||
      (!state.settled && elapsedUs >= resetElapsedUs)) {
    return rest(input, nowUs);
  }

  let [x, y] = state.sway;
  let [vx, vy] = state.velocity;
  let remainder = state.settled ? 0 : state.remainder + Math.min(elapsedUs, maxElapsedUs) * stepsPerSecond;
  let steps = 0;
  while (remainder >= microsecondsPerSecond) {
    [x, vx] = stepAxis(x, vx);
    [y, vy] = stepAxis(y, vy);
    steps += 1;
    remainder -= microsecondsPerSecond;
    if (x === 0 && y === 0 && vx === 0 && vy === 0) {
      remainder = 0;
      break;
    }
  }

  if (input[0] !== state.input[0]) vx = limitVelocity(vx - 12 * (input[0] - state.input[0]));
  if (input[1] !== state.input[1]) vy = limitVelocity(vy - 12 * (input[1] - state.input[1]));
  return {
    sway: [x, y],
    velocity: [vx, vy],
    input,
    lastTimestampUs: nowUs,
    remainder,
    steps,
    settled: x === 0 && y === 0 && vx === 0 && vy === 0
  };
}

const layerSwayCoefficients = {
  "front-hair": { spring: [5, 3], parallax: [4, 2], maxOffset: [8, 4.5] },
  "back-hair": { spring: [4, 3], parallax: [-12, -7], maxOffset: [7, 4] },
  topwear: { spring: [2, 1.5], parallax: [1, 0.5], maxOffset: [2.5, 1.75] }
} as const;

export function computeLayeredRigLayerSway(
  { id, depth, rect }: Pick<LayeredRigPreparedPart, "id" | "depth" | "rect">,
  { neck }: Pick<LayeredRigAnchors, "neck">,
  sway: LayeredRigSway
): LayeredRigSwayUniform {
  if ((id !== "front-hair" && id !== "back-hair" && id !== "topwear") || !isFinitePair(sway)) {
    return zeroUniform;
  }
  const { spring, parallax, maxOffset } = layerSwayCoefficients[id];
  const depthGain = 0.75 + 0.25 * clamp(depth, 0, 1);
  const dx = Math.fround(clamp(sway[0] * (spring[0] + parallax[0] * depthGain), -maxOffset[0], maxOffset[0])) || 0;
  const dy = Math.fround(clamp(sway[1] * (spring[1] + parallax[1] * depthGain), -maxOffset[1], maxOffset[1])) || 0;
  if (dx === 0 && dy === 0) return zeroUniform;

  const rootY = id === "topwear" ? Math.max(rect.y, neck[1]) : rect.y;
  const invSpan = 1 / Math.max(32, rect.y + rect.height - rootY);
  return [dx, dy, Math.fround(rootY), Math.fround(invSpan)];
}
