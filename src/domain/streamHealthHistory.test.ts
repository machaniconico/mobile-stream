import { describe, expect, it } from "vitest";
import {
  appendStreamHealthSample,
  createStreamHealthSample,
  streamHealthHistoryStartedAt,
  summarizeStreamHealthHistory,
  type StreamHealthSample
} from "./streamHealthHistory";
import { initialStreamState, type StreamHealth } from "./streamState";

const health = (update: Partial<StreamHealth> = {}): StreamHealth => ({
  ...initialStreamState.health,
  ...update
});

const sample = (update: Partial<StreamHealthSample> = {}): StreamHealthSample => ({
  at: "2026-06-23T00:00:00.000Z",
  status: "live",
  elapsedSeconds: 1,
  bitrateKbps: 3500,
  fps: 30,
  droppedFrames: 0,
  reconnectAttempts: 0,
  ...update
});

describe("stream health history", () => {
  it("samples only live and reconnecting telemetry", () => {
    expect(createStreamHealthSample({ state: { status: "idle" }, health: health() })).toBeNull();
    expect(
      createStreamHealthSample(
        {
          state: { status: "live" },
          health: health({ elapsedSeconds: 2, bitrateKbps: 3400, fps: 30 })
        },
        new Date("2026-06-23T00:00:02.000Z")
      )
    ).toEqual({
      at: "2026-06-23T00:00:02.000Z",
      status: "live",
      elapsedSeconds: 2,
      bitrateKbps: 3400,
      fps: 30,
      droppedFrames: 0,
      reconnectAttempts: 0
    });
  });

  it("deduplicates adjacent samples and keeps the configured limit", () => {
    const first = sample();
    const second = sample({ elapsedSeconds: 2, bitrateKbps: 3600 });

    const retainedFirst = appendStreamHealthSample([], first);
    expect(retainedFirst).toEqual([
      {
        ...first,
        cumulativeHistory: expect.objectContaining({ sampleCount: 1, startedAt: first.at })
      }
    ]);
    expect(appendStreamHealthSample(retainedFirst, first)).toEqual(retainedFirst);
    expect(appendStreamHealthSample(retainedFirst, second, 1)).toEqual([
      {
        ...second,
        cumulativeHistory: expect.objectContaining({ sampleCount: 2, startedAt: first.at })
      }
    ]);
  });

  it("preserves full-session quality evidence after raw samples roll over", () => {
    let samples: StreamHealthSample[] = [];
    for (let index = 0; index < 8; index += 1) {
      samples = appendStreamHealthSample(
        samples,
        sample({
          at: new Date(Date.UTC(2026, 5, 23, 0, 0, index * 10)).toISOString(),
          elapsedSeconds: index * 10,
          bitrateKbps: index === 0 ? 900 : 3500,
          fps: index === 0 ? 12 : 30,
          droppedFrames: index >= 1 ? 2 : 0,
          reconnectAttempts: index >= 1 ? 1 : 0
        }),
        3
      );
    }

    const summary = summarizeStreamHealthHistory(samples, { bitrateKbps: 3500, fps: 30 });

    expect(samples).toHaveLength(3);
    expect(streamHealthHistoryStartedAt(samples)).toBe("2026-06-23T00:00:00.000Z");
    expect(summary).toMatchObject({
      sampleCount: 8,
      durationSeconds: 70,
      minimumBitrateKbps: 900,
      maximumBitrateKbps: 3500,
      minimumFps: 12,
      droppedFrameIncrease: 2,
      observedDroppedFrames: 2,
      observedReconnectAttempts: 1,
      stability: "unstable"
    });
  });

  it("rejects malformed cumulative metadata and falls back to retained samples", () => {
    const first = sample({ elapsedSeconds: 10, bitrateKbps: 3200 });
    const second = sample({ elapsedSeconds: 20, bitrateKbps: 3400, droppedFrames: 2 });
    const samples = [
      first,
      {
        ...second,
        cumulativeHistory: {
          startedAt: "2026-06-23T00:00:20.000Z",
          startElapsedSeconds: 30,
          sampleCount: 1,
          bitrateKbpsTotal: 100,
          fpsTotal: 1,
          minimumBitrateKbps: 4000,
          maximumBitrateKbps: 1000,
          minimumFps: 30,
          droppedFrameIncrease: 0,
          observedDroppedFrames: 0,
          observedReconnectAttempts: 0
        }
      }
    ];

    expect(summarizeStreamHealthHistory(samples, { bitrateKbps: 3500, fps: 30 })).toMatchObject({
      sampleCount: 2,
      durationSeconds: 10,
      averageBitrateKbps: 3300,
      minimumBitrateKbps: 3200,
      maximumBitrateKbps: 3400,
      droppedFrameIncrease: 2,
      observedDroppedFrames: 2
    });
    expect(streamHealthHistoryStartedAt(samples)).toBe(first.at);
  });

  it("summarizes stable history", () => {
    const summary = summarizeStreamHealthHistory(
      [
        sample({ elapsedSeconds: 1, bitrateKbps: 3550, fps: 30 }),
        sample({ elapsedSeconds: 4, bitrateKbps: 3450, fps: 30 })
      ],
      { bitrateKbps: 3500, fps: 30 }
    );

    expect(summary.stability).toBe("stable");
    expect(summary.sampleCount).toBe(2);
    expect(summary.durationSeconds).toBe(3);
    expect(summary.averageBitrateKbps).toBe(3500);
    expect(summary.minimumFps).toBe(30);
  });

  it("marks low average quality as watch", () => {
    const summary = summarizeStreamHealthHistory(
      [
        sample({ elapsedSeconds: 1, bitrateKbps: 2500, fps: 26 }),
        sample({ elapsedSeconds: 4, bitrateKbps: 2450, fps: 26, droppedFrames: 1 })
      ],
      { bitrateKbps: 3500, fps: 30 }
    );

    expect(summary.stability).toBe("watch");
    expect(summary.droppedFrameIncrease).toBe(1);
  });

  it("marks reconnect history as unstable", () => {
    const summary = summarizeStreamHealthHistory(
      [
        sample({ elapsedSeconds: 1, bitrateKbps: 3400, fps: 30 }),
        sample({ elapsedSeconds: 4, bitrateKbps: 3400, fps: 30, reconnectAttempts: 1 })
      ],
      { bitrateKbps: 3500, fps: 30 }
    );

    expect(summary.stability).toBe("unstable");
    expect(summary.summary).toContain("Unstable");
  });

  it("counts drops and reconnects already present in the first retained sample", () => {
    const summary = summarizeStreamHealthHistory(
      [
        sample({ elapsedSeconds: 10, droppedFrames: 3, reconnectAttempts: 1 }),
        sample({ elapsedSeconds: 20, droppedFrames: 3, reconnectAttempts: 1 })
      ],
      { bitrateKbps: 3500, fps: 30 }
    );

    expect(summary.droppedFrameIncrease).toBe(3);
    expect(summary.observedReconnectAttempts).toBe(1);
    expect(summary.stability).toBe("unstable");
  });

  it("accumulates counter increases across reset reconnect episodes", () => {
    let samples: StreamHealthSample[] = [];
    for (const [index, droppedFrames, reconnectAttempts] of [
      [0, 0, 0],
      [1, 2, 1],
      [2, 0, 0],
      [3, 3, 1]
    ] as const) {
      samples = appendStreamHealthSample(
        samples,
        sample({
          at: new Date(Date.UTC(2026, 5, 23, 0, 0, index * 10)).toISOString(),
          elapsedSeconds: index * 10,
          droppedFrames,
          reconnectAttempts
        }),
        2
      );
    }

    const summary = summarizeStreamHealthHistory(samples, { bitrateKbps: 3500, fps: 30 });
    expect(summary.droppedFrameIncrease).toBe(5);
    expect(summary.observedReconnectAttempts).toBe(2);
  });
});
