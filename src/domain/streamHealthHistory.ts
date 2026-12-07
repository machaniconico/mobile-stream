import type { StreamHealth, StreamStatus } from "./streamState";

export type StreamHealthHistoryStability = "unknown" | "stable" | "watch" | "unstable";

export interface StreamHealthCumulativeHistory {
  startedAt: string;
  startElapsedSeconds: number;
  sampleCount: number;
  bitrateKbpsTotal: number;
  fpsTotal: number;
  minimumBitrateKbps: number;
  maximumBitrateKbps: number;
  minimumFps: number;
  droppedFrameIncrease: number;
  observedDroppedFrames: number;
  observedReconnectAttempts: number;
}

export interface StreamHealthSample {
  at: string;
  status: "live" | "reconnecting";
  elapsedSeconds: number;
  bitrateKbps: number;
  fps: number;
  droppedFrames: number;
  reconnectAttempts: number;
  cumulativeHistory?: StreamHealthCumulativeHistory;
}

export interface StreamHealthHistorySummary {
  sampleCount: number;
  durationSeconds: number;
  averageBitrateKbps: number;
  minimumBitrateKbps: number;
  maximumBitrateKbps: number;
  averageFps: number;
  minimumFps: number;
  droppedFrameIncrease: number;
  observedDroppedFrames: number;
  observedReconnectAttempts: number;
  stability: StreamHealthHistoryStability;
  summary: string;
}

export interface StreamHealthHistorySnapshot {
  state: {
    status: StreamStatus;
  };
  health: StreamHealth;
}

export const maxStreamHealthSamples = 300;

export const createStreamHealthSample = (
  snapshot: StreamHealthHistorySnapshot,
  now: Date = new Date()
): StreamHealthSample | null => {
  if (snapshot.state.status !== "live" && snapshot.state.status !== "reconnecting") {
    return null;
  }

  return {
    at: now.toISOString(),
    status: snapshot.state.status,
    elapsedSeconds: snapshot.health.elapsedSeconds,
    bitrateKbps: snapshot.health.bitrateKbps,
    fps: snapshot.health.fps,
    droppedFrames: snapshot.health.droppedFrames,
    reconnectAttempts: snapshot.health.reconnectAttempts
  };
};

export const appendStreamHealthSample = (
  samples: StreamHealthSample[],
  sample: StreamHealthSample | null,
  maxSamples = maxStreamHealthSamples
): StreamHealthSample[] => {
  if (!sample) {
    return samples;
  }

  const previous = samples.at(-1);
  if (previous && isDuplicateSample(previous, sample)) {
    return samples;
  }

  const cumulativeHistory = previous
    ? advanceCumulativeHistory(resolveCumulativeHistory(samples), previous, sample)
    : createInitialCumulativeHistory(sample);
  const retainedLimit = Number.isFinite(maxSamples) ? Math.max(1, Math.floor(maxSamples)) : maxStreamHealthSamples;
  return [...samples, { ...sample, cumulativeHistory }].slice(-retainedLimit);
};

export const streamHealthHistoryStartedAt = (samples: StreamHealthSample[]): string | null =>
  samples.length > 0 ? resolveCumulativeHistory(samples).startedAt : null;

export const summarizeStreamHealthHistory = (
  samples: StreamHealthSample[],
  target: { bitrateKbps: number; fps: number }
): StreamHealthHistorySummary => {
  if (samples.length === 0) {
    return {
      sampleCount: 0,
      durationSeconds: 0,
      averageBitrateKbps: 0,
      minimumBitrateKbps: 0,
      maximumBitrateKbps: 0,
      averageFps: 0,
      minimumFps: 0,
      droppedFrameIncrease: 0,
      observedDroppedFrames: 0,
      observedReconnectAttempts: 0,
      stability: "unknown",
      summary: "No stream health history captured yet."
    };
  }

  const last = samples[samples.length - 1];
  const cumulativeHistory = resolveCumulativeHistory(samples);
  const sampleCount = cumulativeHistory.sampleCount;
  const observedDroppedFrames = cumulativeHistory.observedDroppedFrames;
  const observedReconnectAttempts = cumulativeHistory.observedReconnectAttempts;
  const droppedFrameIncrease = cumulativeHistory.droppedFrameIncrease;
  const averageBitrateKbps = Math.round(cumulativeHistory.bitrateKbpsTotal / Math.max(1, sampleCount));
  const averageFps = roundOneDecimal(cumulativeHistory.fpsTotal / Math.max(1, sampleCount));
  const minimumBitrateKbps = cumulativeHistory.minimumBitrateKbps;
  const minimumFps = cumulativeHistory.minimumFps;
  const stability = summarizeStability({
    sampleCount,
    averageBitrateKbps,
    minimumBitrateKbps,
    averageFps,
    minimumFps,
    droppedFrameIncrease,
    observedReconnectAttempts,
    target
  });

  return {
    sampleCount,
    durationSeconds: Math.max(0, last.elapsedSeconds - cumulativeHistory.startElapsedSeconds),
    averageBitrateKbps,
    minimumBitrateKbps,
    maximumBitrateKbps: cumulativeHistory.maximumBitrateKbps,
    averageFps,
    minimumFps,
    droppedFrameIncrease,
    observedDroppedFrames,
    observedReconnectAttempts,
    stability,
    summary: createHistorySummary(stability, averageBitrateKbps, averageFps, droppedFrameIncrease, observedReconnectAttempts)
  };
};

const isDuplicateSample = (previous: StreamHealthSample, sample: StreamHealthSample): boolean =>
  previous.status === sample.status &&
  previous.elapsedSeconds === sample.elapsedSeconds &&
  previous.bitrateKbps === sample.bitrateKbps &&
  previous.fps === sample.fps &&
  previous.droppedFrames === sample.droppedFrames &&
  previous.reconnectAttempts === sample.reconnectAttempts;

const resolveCumulativeHistory = (samples: StreamHealthSample[]): StreamHealthCumulativeHistory => {
  const retained = samples.at(-1)?.cumulativeHistory;
  if (retained && isValidCumulativeHistory(retained, samples)) {
    return retained;
  }

  const [first, ...remaining] = samples;
  return remaining.reduce(
    (history, current, index) => advanceCumulativeHistory(history, samples[index], current),
    createInitialCumulativeHistory(first)
  );
};

const createInitialCumulativeHistory = (sample: StreamHealthSample): StreamHealthCumulativeHistory => ({
  startedAt: sample.at,
  startElapsedSeconds: sample.elapsedSeconds,
  sampleCount: 1,
  bitrateKbpsTotal: sample.bitrateKbps,
  fpsTotal: sample.fps,
  minimumBitrateKbps: sample.bitrateKbps,
  maximumBitrateKbps: sample.bitrateKbps,
  minimumFps: sample.fps,
  droppedFrameIncrease: sample.droppedFrames,
  observedDroppedFrames: sample.droppedFrames,
  observedReconnectAttempts: sample.reconnectAttempts
});

const counterIncrease = (previous: number, current: number): number =>
  current >= previous ? current - previous : current;

const advanceCumulativeHistory = (
  history: StreamHealthCumulativeHistory,
  previous: StreamHealthSample,
  current: StreamHealthSample
): StreamHealthCumulativeHistory => ({
  ...history,
  sampleCount: history.sampleCount + 1,
  bitrateKbpsTotal: history.bitrateKbpsTotal + current.bitrateKbps,
  fpsTotal: history.fpsTotal + current.fps,
  minimumBitrateKbps: Math.min(history.minimumBitrateKbps, current.bitrateKbps),
  maximumBitrateKbps: Math.max(history.maximumBitrateKbps, current.bitrateKbps),
  minimumFps: Math.min(history.minimumFps, current.fps),
  droppedFrameIncrease:
    history.droppedFrameIncrease + counterIncrease(previous.droppedFrames, current.droppedFrames),
  observedDroppedFrames: Math.max(history.observedDroppedFrames, current.droppedFrames),
  observedReconnectAttempts:
    history.observedReconnectAttempts + counterIncrease(previous.reconnectAttempts, current.reconnectAttempts)
});

const isValidCumulativeHistory = (
  history: StreamHealthCumulativeHistory,
  samples: StreamHealthSample[]
): boolean => {
  const last = samples.at(-1);
  if (!last) {
    return false;
  }
  const retainedMaximumDroppedFrames = Math.max(...samples.map((sample) => sample.droppedFrames));
  const retainedMaximumReconnectAttempts = Math.max(...samples.map((sample) => sample.reconnectAttempts));
  const retainedDroppedFrameIncrease = samples.reduce(
    (total, sample, index) =>
      index === 0
        ? sample.droppedFrames
        : total + counterIncrease(samples[index - 1].droppedFrames, sample.droppedFrames),
    0
  );
  const retainedReconnectAttemptIncrease = samples.reduce(
    (total, sample, index) =>
      index === 0
        ? sample.reconnectAttempts
        : total + counterIncrease(samples[index - 1].reconnectAttempts, sample.reconnectAttempts),
    0
  );
  return (
    typeof history.startedAt === "string" &&
    Number.isFinite(Date.parse(history.startedAt)) &&
    Number.isFinite(history.startElapsedSeconds) &&
    history.startElapsedSeconds >= 0 &&
    history.startElapsedSeconds <= last.elapsedSeconds &&
    Number.isSafeInteger(history.sampleCount) &&
    history.sampleCount >= samples.length &&
    history.sampleCount > 0 &&
    [
      history.bitrateKbpsTotal,
      history.fpsTotal,
      history.minimumBitrateKbps,
      history.maximumBitrateKbps,
      history.minimumFps,
      history.droppedFrameIncrease,
      history.observedDroppedFrames,
      history.observedReconnectAttempts
    ].every((value) => Number.isFinite(value) && value >= 0) &&
    history.minimumBitrateKbps <= history.maximumBitrateKbps &&
    history.bitrateKbpsTotal >= history.minimumBitrateKbps * history.sampleCount &&
    history.bitrateKbpsTotal <= history.maximumBitrateKbps * history.sampleCount &&
    history.fpsTotal >= history.minimumFps * history.sampleCount &&
    history.droppedFrameIncrease >= retainedDroppedFrameIncrease &&
    history.droppedFrameIncrease >= history.observedDroppedFrames &&
    history.observedDroppedFrames >= retainedMaximumDroppedFrames &&
    history.observedReconnectAttempts >= retainedReconnectAttemptIncrease &&
    history.observedReconnectAttempts >= retainedMaximumReconnectAttempts
  );
};

const roundOneDecimal = (value: number): number => Math.round(value * 10) / 10;

const summarizeStability = ({
  sampleCount,
  averageBitrateKbps,
  minimumBitrateKbps,
  averageFps,
  minimumFps,
  droppedFrameIncrease,
  observedReconnectAttempts,
  target
}: {
  sampleCount: number;
  averageBitrateKbps: number;
  minimumBitrateKbps: number;
  averageFps: number;
  minimumFps: number;
  droppedFrameIncrease: number;
  observedReconnectAttempts: number;
  target: { bitrateKbps: number; fps: number };
}): StreamHealthHistoryStability => {
  if (sampleCount < 2) {
    return "unknown";
  }

  const criticalBitrate = Math.round(target.bitrateKbps * 0.35);
  const lowBitrate = Math.round(target.bitrateKbps * 0.75);
  const criticalFps = Math.max(1, target.fps - 12);
  const lowFps = Math.max(1, target.fps - 5);

  const bitrateIsCritical = minimumBitrateKbps > 0 && minimumBitrateKbps < criticalBitrate;
  const fpsIsCritical = minimumFps > 0 && minimumFps < criticalFps;

  if (bitrateIsCritical || fpsIsCritical || observedReconnectAttempts > 0) {
    return "unstable";
  }

  if (averageBitrateKbps < lowBitrate || averageFps < lowFps || droppedFrameIncrease > 0) {
    return "watch";
  }

  return "stable";
};

const createHistorySummary = (
  stability: StreamHealthHistoryStability,
  averageBitrateKbps: number,
  averageFps: number,
  droppedFrameIncrease: number,
  observedReconnectAttempts: number
): string => {
  if (stability === "unknown") {
    return "Collecting stream health history.";
  }

  const base = `Avg ${averageBitrateKbps} kbps / ${averageFps} fps, +${droppedFrameIncrease} drops, ${observedReconnectAttempts} reconnects.`;
  if (stability === "stable") {
    return `Stable history. ${base}`;
  }
  if (stability === "watch") {
    return `Watch history. ${base}`;
  }
  return `Unstable history. ${base}`;
};
