import { NativeModules } from "react-native";
import type { FaceTrackingFrame, FaceTrackingProfile } from "../domain/faceTracking";
import type { AvatarIllustrationLandmarkAnalysis, AvatarIllustrationLandmarkPoint } from "../domain/scene";

interface NativeFaceTrackingFrame {
  yaw?: number;
  pitch?: number;
  roll?: number;
  mouthOpen?: number;
  leftBlink?: number;
  rightBlink?: number;
  smile?: number;
  browRaise?: number;
  confidence?: number;
  timestamp?: number;
  faceLandmarkAnalysis?: NativeFaceLandmarkAnalysis | null;
}

interface NativeFaceLandmarkAnalysis {
  confidence?: number;
  faceCenter?: NativeFaceLandmarkPoint | null;
  leftEye?: NativeFaceLandmarkPoint | null;
  rightEye?: NativeFaceLandmarkPoint | null;
  mouthCenter?: NativeFaceLandmarkPoint | null;
  hairLineY?: number | null;
  shoulderLineY?: number | null;
}

interface NativeFaceLandmarkPoint {
  x?: number;
  y?: number;
  confidence?: number;
}

interface LiveCasterFaceTrackerModule {
  start(optionsJson: string): Promise<boolean>;
  stop(): Promise<boolean>;
  getLatestFrame(): Promise<NativeFaceTrackingFrame | null>;
}

const nativeFaceTracker = NativeModules.LiveCasterFaceTracker as LiveCasterFaceTrackerModule | undefined;
const RETRY_DELAY_MS = 5_000;

export const canUseNativeFaceTracking = (): boolean => Boolean(nativeFaceTracker);

interface CameraOwner {
  input: NativeFaceTrackingInput;
  bridge: LiveCasterFaceTrackerModule;
  phase: "starting" | "running" | "retired";
  startPending: boolean;
  stopPending: boolean;
  earlyStopSent: boolean;
  stopRetry: ReturnType<typeof setTimeout> | null;
  latestFrame: FaceTrackingFrame | null;
}

// The native module outlives any individual MobileApp wrapper.
let owner: CameraOwner | null = null;
let pollPending = false;
let nextStartAt = 0;

const observeBridge = <T>(
  operation: "start" | "stop" | "poll",
  invoke: () => Promise<T>,
  settle: (value: T | undefined) => void
): void => {
  let warnings = 0;
  const warn = () => {
    console.warn(`Face tracking ${operation} has not responded`);
    if (++warnings < 5) timer = setTimeout(warn, 60_000);
  };
  let timer = setTimeout(warn, 10_000);
  const finish = (value?: T) => {
    clearTimeout(timer);
    settle(value);
  };
  try {
    void invoke().then(finish, () => finish());
  } catch {
    finish();
  }
};

const drainCamera = (retired: CameraOwner): void => {
  if (owner !== retired || retired.stopPending || retired.stopRetry !== null) return;
  const early = retired.startPending;
  // A Stop sent while a permission-gated Start is in flight cannot confirm shutdown.
  if (early && retired.earlyStopSent) return;
  if (early) retired.earlyStopSent = true;
  retired.stopPending = true;
  observeBridge("stop", () => retired.bridge.stop(), (result) => {
    retired.stopPending = false;
    if (early) {
      if (!retired.startPending) drainCamera(retired);
    } else if (result === true) {
      owner = null;
    } else {
      retired.stopRetry = setTimeout(() => {
        retired.stopRetry = null;
        drainCamera(retired);
      }, RETRY_DELAY_MS);
    }
  });
};

const startCamera = (request: CameraOwner, rigMode: FaceTrackingProfile["rigMode"]): void => {
  observeBridge("start", () => request.bridge.start(JSON.stringify({ rigMode })), (result) => {
    request.startPending = false;
    if (request.phase === "retired") {
      drainCamera(request);
    } else if (result === true) {
      request.phase = "running";
    } else {
      nextStartAt = Date.now() + RETRY_DELAY_MS;
      if (result === false) {
        owner = null;
      } else {
        request.phase = "retired";
        drainCamera(request);
      }
    }
  });
};

const pollCamera = (request: CameraOwner): void => {
  if (pollPending) return;
  pollPending = true;
  observeBridge("poll", () => request.bridge.getLatestFrame(), (frame) => {
    pollPending = false;
    if (owner === request && request.phase === "running") {
      request.latestFrame = frame ? normalizeNativeFrame(frame) : null;
    }
  });
};

export class NativeFaceTrackingInput {
  isAvailable(): boolean {
    return canUseNativeFaceTracking();
  }

  refresh(profile: FaceTrackingProfile, now = Date.now()): void {
    if (!nativeFaceTracker || profile.inputMode !== "native-camera" || !profile.enabled) {
      this.stop();
      return;
    }

    if (!owner) {
      if (now < nextStartAt) return;
      owner = {
        input: this,
        bridge: nativeFaceTracker,
        phase: "starting",
        startPending: true,
        stopPending: false,
        earlyStopSent: false,
        stopRetry: null,
        latestFrame: null
      };
      startCamera(owner, profile.rigMode);
    } else if (owner.input === this && owner.phase === "running") {
      pollCamera(owner);
    }
  }

  readFrame(now = Date.now()): FaceTrackingFrame | null {
    const frame = owner?.input === this && owner.phase === "running" ? owner.latestFrame : null;
    if (!frame) return null;
    const age = now - frame.timestamp;
    return age >= 0 && age <= 800 ? frame : null;
  }

  stop(): void {
    if (owner?.input !== this || owner.phase === "retired") return;
    owner.phase = "retired";
    owner.latestFrame = null;
    drainCamera(owner);
  }
}

const normalizeNativeFrame = (frame: NativeFaceTrackingFrame): FaceTrackingFrame | null => {
  const { timestamp } = frame;
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp > Date.now()) return null;
  return {
    yaw: finiteOr(frame.yaw, 0),
    pitch: finiteOr(frame.pitch, 0),
    roll: finiteOr(frame.roll, 0),
    mouthOpen: finiteOr(frame.mouthOpen, 0),
    leftBlink: finiteOr(frame.leftBlink, 0),
    rightBlink: finiteOr(frame.rightBlink, 0),
    smile: finiteOr(frame.smile, 0),
    browRaise: finiteOr(frame.browRaise, 0),
    confidence: finiteOr(frame.confidence, 0),
    timestamp,
    faceLandmarkAnalysis: normalizeNativeLandmarkAnalysis(frame.faceLandmarkAnalysis)
  };
};

const finiteOr = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const normalizeNativeLandmarkAnalysis = (
  analysis: NativeFaceLandmarkAnalysis | null | undefined
): AvatarIllustrationLandmarkAnalysis | null => {
  if (!analysis) {
    return null;
  }
  const confidence = clamp01(finiteOr(analysis.confidence, 0));
  if (confidence <= 0) {
    return null;
  }
  return {
    confidence,
    faceCenter: normalizeNativeLandmarkPoint(analysis.faceCenter),
    leftEye: normalizeNativeLandmarkPoint(analysis.leftEye),
    rightEye: normalizeNativeLandmarkPoint(analysis.rightEye),
    mouthCenter: normalizeNativeLandmarkPoint(analysis.mouthCenter),
    hairLineY: normalizeNativeY(analysis.hairLineY),
    shoulderLineY: normalizeNativeY(analysis.shoulderLineY)
  };
};

const normalizeNativeLandmarkPoint = (
  point: NativeFaceLandmarkPoint | null | undefined
): AvatarIllustrationLandmarkPoint | null => {
  if (!point) {
    return null;
  }
  const x = normalizeNativeY(point.x);
  const y = normalizeNativeY(point.y);
  if (x === null || y === null) {
    return null;
  }
  return {
    x,
    y,
    confidence: clamp01(finiteOr(point.confidence, 1))
  };
};

const normalizeNativeY = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
