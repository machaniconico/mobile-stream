import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeLive2DRendererTelemetry } from "../domain/live2dRendererEvidence";
import { createDefaultStudioProfile } from "../domain/profiles";
import { createReadinessReport } from "../domain/readiness";
import { createDefaultScene } from "../domain/scene";
import {
  createStreamDiagnosticReport,
  createStreamDiagnostics,
  formatStreamDiagnosticReport,
  serializeStreamDiagnosticReport
} from "../domain/streamDiagnostics";
import { initialStreamState, type StreamStatus } from "../domain/streamState";
import type { NativeEngineSnapshot } from "../native/LiveCasterNative";

const bridge = vi.hoisted(() => ({
  getSnapshot: vi.fn<() => Promise<NativeEngineSnapshot>>(),
  reconnect: vi.fn<() => Promise<NativeEngineSnapshot>>(),
  listeners: new Set<(snapshot: NativeEngineSnapshot) => void>()
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  NativeModules: { LiveCasterNative: { getSnapshot: bridge.getSnapshot, reconnect: bridge.reconnect } },
  NativeEventEmitter: class {
    addListener(_name: string, listener: (snapshot: NativeEngineSnapshot) => void) {
      bridge.listeners.add(listener);
      return { remove: () => bridge.listeners.delete(listener) };
    }
  }
}));

import { AndroidLiveCaster } from "./AndroidLiveCaster";
import { IOSLiveCaster } from "./IOSLiveCaster";
import { isConfirmedAndroidIdle } from "./nativeSnapshotSequence";

const snapshot = (status: StreamStatus, snapshotSequence?: number): NativeEngineSnapshot => ({
  platform: "android",
  snapshotSequence,
  state: { ...initialStreamState, status },
  health: initialStreamState.health,
  nativeRuntime: null
});

const emit = (status: StreamStatus, sequence?: number) => {
  bridge.listeners.forEach((listener) => listener(snapshot(status, sequence)));
};

describe("Android credential setup access", () => {
  it("requires a confirmed native idle snapshot rather than the initial idle placeholder", () => {
    expect(isConfirmedAndroidIdle(snapshot("idle"))).toBe(false);
    expect(isConfirmedAndroidIdle(snapshot("idle", 0))).toBe(false);
    expect(isConfirmedAndroidIdle(snapshot("idle", 1.5))).toBe(false);
    expect(isConfirmedAndroidIdle({ ...snapshot("idle", 2), platform: "ios" })).toBe(false);
    expect(isConfirmedAndroidIdle(snapshot("idle", 2))).toBe(true);
  });

  it.each(["preparing", "live", "reconnecting", "stopping", "failed"] as const)(
    "blocks setup for native %s",
    (status) => expect(isConfirmedAndroidIdle(snapshot(status, 2))).toBe(false)
  );
});

describe.each([
  {
    platform: "android",
    LiveCaster: AndroidLiveCaster,
    publisher: { videoEncoderBackend: "mediacodec-h264", audioEncoderBackend: "mediacodec-aac" },
    runtimeCompositorBackend: "android-canvas-mediacodec",
    live2dRendererBackend: "cubism-native-opengles"
  },
  {
    platform: "ios",
    LiveCaster: IOSLiveCaster,
    publisher: { videoEncoderBackend: "videotoolbox-h264", audioEncoderBackend: "audiotoolbox-aac" },
    runtimeCompositorBackend: "ios-replaykit-coregraphics",
    live2dRendererBackend: "cubism-native-metal"
  }
] as const)("$platform Live2D renderer telemetry", ({ platform, LiveCaster, publisher, runtimeCompositorBackend, live2dRendererBackend }) => {
  const readSnapshot = async (metrics: Record<string, unknown>) => {
    bridge.reconnect.mockResolvedValueOnce({
      ...snapshot("live", 1),
      platform,
      nativeRuntime: {
        updatedAt: Date.now(),
        publisher,
        composition: {
          status: "applied",
          runtimeCompositorBackend,
          runtimeCompositedFrameCount: 1,
          live2dSourceCount: 1,
          live2dRendererStatus: "ready",
          live2dRendererBackend,
          live2dSdkAvailable: true,
          live2dSdkCoreVersion: 1,
          live2dSdkMode: "release",
          live2dSdkFingerprintVerified: true,
          live2dSdkReleaseTrustVerified: true,
          live2dModelLoadedCount: 1,
          live2dRenderedSourceCount: 1,
          live2dRenderedPixelCount: 1,
          live2dPosePayloadCount: 1,
          live2dActivePoseCount: 1,
          live2dMissingPoseCount: 0,
          live2dPoseAppliedSourceCount: 1,
          live2dRenderMissingCount: 0,
          live2dRenderAttemptCount: 1,
          live2dRenderSuccessCount: 1,
          live2dRenderFailureCount: 0,
          ...metrics
        }
      } as NativeEngineSnapshot["nativeRuntime"]
    });
    const engine = new LiveCaster();
    await engine.reconnect();
    return engine.getSnapshot();
  };

  const diagnosticsFor = (current: Awaited<ReturnType<typeof readSnapshot>>) => {
    const scene = createDefaultScene();
    const profile = createDefaultStudioProfile();
    return createStreamDiagnostics(scene, profile, createReadinessReport(scene, profile), current);
  };

  it("preserves all four renderer metrics through the evidence tracker", async () => {
    const current = await readSnapshot({
      live2dRenderCoalescedRequestCount: 8,
      live2dLastRenderDurationMs: 180.5,
      live2dMaxRenderDurationMs: 1_240.25,
      live2dLastRenderFailureCode: "model-io"
    });
    expect(current.nativeRuntime?.composition).toMatchObject({
      live2dRenderCoalescedRequestCount: 8,
      live2dLastRenderDurationMs: 180.5,
      live2dMaxRenderDurationMs: 1_240.25,
      live2dLastRenderFailureCode: "model-io",
      live2dEvidenceVerdict: "settled"
    });
  });

  it("defaults omitted renderer metrics", async () => {
    const current = await readSnapshot({});
    expect(current.nativeRuntime?.composition).toMatchObject({
      live2dRenderCoalescedRequestCount: 0,
      live2dLastRenderDurationMs: 0,
      live2dMaxRenderDurationMs: 0,
      live2dLastRenderFailureCode: "none"
    });
    expect(diagnosticsFor(current).checks.find((check) => check.label === "Native runtime")?.status).toBe("pass");
  });

  it.each([
    ["negative coalesced count", { live2dRenderCoalescedRequestCount: -2 }],
    ["NaN last duration", { live2dLastRenderDurationMs: Number.NaN }],
    ["infinite max duration", { live2dMaxRenderDurationMs: Number.POSITIVE_INFINITY }],
    ["string max duration", { live2dMaxRenderDurationMs: "1240" }]
  ] as const)("detects malformed telemetry: %s", async (_name, metrics) => {
    const current = await readSnapshot(metrics);
    const composition = current.nativeRuntime!.composition;
    expect(composition).toMatchObject(metrics);
    expect(describeLive2DRendererTelemetry(composition).malformedTelemetry).toBe(true);
    expect(diagnosticsFor(current).checks.find((check) => check.label === "Native runtime")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("cannot be accepted as evidence")
    });
  });

  const rawFailure = "file:///private/avatar.model3.json?token=private-marker";
  it.each([
    ["non-string", 7],
    ["unrecognized string", rawFailure]
  ] as const)("reports a bounded render failure for %s codes", async (_name, code) => {
    const current = await readSnapshot({ live2dLastRenderFailureCode: code });
    const composition = current.nativeRuntime!.composition;
    expect(composition.live2dLastRenderFailureCode).toBe(code);
    expect(describeLive2DRendererTelemetry(composition).lastFailureCode).toBe("render-failure");
    const diagnostics = diagnosticsFor(current);
    expect(diagnostics.checks.find((check) => check.label === "Native runtime")).toMatchObject({
      status: "warn",
      code: "native-runtime-live2d-render-recovered-failures"
    });
    const report = createStreamDiagnosticReport(diagnostics);
    for (const exported of [serializeStreamDiagnosticReport(report), formatStreamDiagnosticReport(report)]) {
      expect(exported).toContain("render-failure");
      expect(exported).not.toContain("private-marker");
      expect(exported).not.toContain("avatar.model3.json");
    }
  });
});

describe.each([AndroidLiveCaster, IOSLiveCaster])("%s snapshot refresh", (LiveCaster) => {
  beforeEach(() => {
    bridge.getSnapshot.mockReset();
    bridge.reconnect.mockReset();
    bridge.listeners.clear();
  });

  it("keeps a state event that arrived while the initial read was pending", async () => {
    let resolveRead!: (value: NativeEngineSnapshot) => void;
    bridge.getSnapshot.mockImplementationOnce(() => new Promise((resolve) => {
      resolveRead = resolve;
    }));
    const engine = new LiveCaster();
    const observed: StreamStatus[] = [];
    const unsubscribe = engine.subscribe((value) => observed.push(value.state.status));
    emit("live");
    resolveRead(snapshot("idle"));
    await Promise.resolve();

    expect(observed).toEqual(["idle", "live"]);
    expect(engine.getSnapshot().state.status).toBe("live");
    unsubscribe();
  });

  it("ignores older command responses and events, and applies a newer read", async () => {
    let resolveRead!: (value: NativeEngineSnapshot) => void;
    let resolveReconnect!: (value: NativeEngineSnapshot) => void;
    bridge.getSnapshot.mockImplementationOnce(() => new Promise((resolve) => {
      resolveRead = resolve;
    }));
    bridge.reconnect.mockImplementationOnce(() => new Promise((resolve) => {
      resolveReconnect = resolve;
    }));
    const engine = new LiveCaster();
    const observed: StreamStatus[] = [];
    const unsubscribe = engine.subscribe((value) => observed.push(value.state.status));
    const reconnect = engine.reconnect();
    emit("live", 3);
    resolveReconnect(snapshot("reconnecting", 2));
    await reconnect;
    emit("reconnecting", 1);
    emit("reconnecting", 3);
    resolveRead(snapshot("stopping", 4));
    await Promise.resolve();

    expect(observed).toEqual(["idle", "live", "stopping"]);
    unsubscribe();
  });

  it("applies a successful read and keeps receiving events after a failed read", async () => {
    bridge.getSnapshot.mockResolvedValueOnce(snapshot("live")).mockRejectedValueOnce(new Error("read failed"));
    const engine = new LiveCaster();
    const unsubscribe = engine.subscribe(() => undefined);
    await Promise.resolve();
    expect(engine.getSnapshot().state.status).toBe("live");

    const unsubscribeSecond = engine.subscribe(() => undefined);
    await Promise.resolve();
    emit("stopping");
    expect(engine.getSnapshot().state.status).toBe("stopping");
    unsubscribeSecond();
    unsubscribe();
  });
});
