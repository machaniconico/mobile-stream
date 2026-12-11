// D-PR6a 受け入れテスト (A1-A14)。実装より先に仮定した API:
//   ./live2dRendererEvidence
//     class Live2DRendererEvidenceTracker
//       accept(runtime: NativeRuntimeTelemetry | null, nowMs: number): NativeRuntimeTelemetry | null
//     hasLive2DReleaseProof(fields: NativeRuntimeComposition, platform: NativeRuntimePlatform | string | null | undefined): boolean
//   ./nativeRuntime
//     isProductionLive2DRendererBackend(platform: NativeRuntimePlatform | string | null | undefined, backend: string | null | undefined): boolean
//     NativeRuntimeComposition の任意項目:
//       live2dEvidenceVerdict?: "settled" | "unsettled"
//       live2dEvidenceViolations?: string[]  // "no-ready-sample" | "invalid-status" | "render-failure" | "pending-renders" | "sdk-changed"
//       live2dEvidenceSampleCount?: number
//       live2dEvidenceReadySampleCount?: number
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  formatLive2DPoseMetricLabel,
  formatLive2DRendererMetric,
  hasLive2DReleaseProof,
  Live2DRendererEvidenceTracker
} from "./live2dRendererEvidence";
import {
  isProductionLive2DRendererBackend,
  type NativeRuntimeComposition,
  type NativeRuntimePlatform,
  type NativeRuntimeTelemetry
} from "./nativeRuntime";

// D-PR6 SPEC の「live2d* 24 項目」
const live2dKeys = [
  "live2dSourceCount",
  "live2dPosePayloadCount",
  "live2dActivePoseCount",
  "live2dMissingPoseCount",
  "live2dRuntimeStatuses",
  "live2dRendererStatus",
  "live2dRendererBackend",
  "live2dSdkAvailable",
  "live2dSdkCoreVersion",
  "live2dSdkFingerprintVerified",
  "live2dSdkMode",
  "live2dSdkReleaseTrustVerified",
  "live2dModelLoadedCount",
  "live2dRenderedSourceCount",
  "live2dRenderMissingCount",
  "live2dRenderFailureCount",
  "live2dRenderAttemptCount",
  "live2dRenderSuccessCount",
  "live2dRenderedPixelCount",
  "live2dPoseAppliedSourceCount",
  "live2dRenderCoalescedRequestCount",
  "live2dLastRenderDurationMs",
  "live2dMaxRenderDurationMs",
  "live2dLastRenderFailureCode"
] as const satisfies readonly (keyof NativeRuntimeComposition)[];

const pickLive2D = (composition: NativeRuntimeComposition) =>
  Object.fromEntries(live2dKeys.map((key) => [key, composition[key]]));

const productionBackend = (platform: NativeRuntimePlatform): string =>
  platform === "ios" ? "cubism-native-metal" : "cubism-native-opengles";

// R: fixture と同形の ready サンプル
const readyFields = (platform: NativeRuntimePlatform = "ios"): NativeRuntimeComposition => ({
  status: "applied",
  appliedCount: 1,
  skippedCount: 0,
  skippedKinds: [],
  message: "Native overlays applied",
  live2dSourceCount: 1,
  live2dPosePayloadCount: 1,
  live2dActivePoseCount: 1,
  live2dMissingPoseCount: 0,
  live2dRuntimeStatuses: ["active"],
  live2dRendererStatus: "ready",
  live2dRendererBackend: productionBackend(platform),
  live2dSdkAvailable: true,
  live2dSdkCoreVersion: 100_663_297,
  live2dSdkFingerprintVerified: true,
  live2dSdkMode: "release",
  live2dSdkReleaseTrustVerified: true,
  live2dModelLoadedCount: 1,
  live2dRenderedSourceCount: 1,
  live2dRenderMissingCount: 0,
  live2dRenderFailureCount: 0,
  live2dRenderAttemptCount: 1,
  live2dRenderSuccessCount: 1,
  live2dRenderedPixelCount: 71_129,
  live2dPoseAppliedSourceCount: 1,
  live2dRenderCoalescedRequestCount: 2,
  live2dLastRenderDurationMs: 12,
  live2dMaxRenderDurationMs: 30,
  live2dLastRenderFailureCode: "none"
});

// L: 定常 loading サンプル
const loadingFields = (platform: NativeRuntimePlatform = "ios"): NativeRuntimeComposition => ({
  ...readyFields(platform),
  live2dRuntimeStatuses: ["loading"],
  live2dRendererStatus: "loading",
  live2dRenderedSourceCount: 0,
  live2dRenderMissingCount: 1,
  live2dRenderedPixelCount: 0,
  live2dPoseAppliedSourceCount: 0,
  live2dRenderCoalescedRequestCount: 3,
  live2dLastRenderDurationMs: 17,
  live2dMaxRenderDurationMs: 41
});

const telemetry = (
  composition: NativeRuntimeComposition,
  updatedAt: number,
  update: Partial<Omit<NativeRuntimeTelemetry, "composition" | "updatedAt">> = {}
): NativeRuntimeTelemetry => ({
  platform: "ios",
  runtimeStatus: "live",
  updatedAt,
  stale: false,
  elapsedSeconds: 10,
  videoFrames: 300,
  encodedBytes: 1_000_000,
  droppedFrames: 0,
  publisher: {
    state: "published",
    videoEncoderBackend: "videotoolbox-h264",
    audioEncoderBackend: "audiotoolbox-aac",
    reconnectAttempts: 0,
    sentVideoFrames: 300,
    sentAudioFrames: 500,
    droppedVideoFrames: 0,
    droppedAudioFrames: 0,
    bytesWritten: 1_000_000,
    cacheSize: 120,
    itemsInCache: 0,
    congested: false,
    lastError: ""
  },
  composition,
  message: "live",
  ...update
});

const ready = (attempt: number, success: number, update: Partial<NativeRuntimeComposition> = {}) => ({
  ...readyFields(),
  live2dRenderAttemptCount: attempt,
  live2dRenderSuccessCount: success,
  ...update
});

const loading = (attempt: number, success: number, update: Partial<NativeRuntimeComposition> = {}) => ({
  ...loadingFields(),
  live2dRenderAttemptCount: attempt,
  live2dRenderSuccessCount: success,
  ...update
});

const accept = (
  tracker: Live2DRendererEvidenceTracker,
  composition: NativeRuntimeComposition,
  at: number,
  update: Partial<Omit<NativeRuntimeTelemetry, "composition" | "updatedAt">> = {},
  now = at
): NativeRuntimeComposition => {
  const accepted = tracker.accept(telemetry(composition, at, update), now);
  if (!accepted) {
    throw new Error("Expected accepted native runtime telemetry.");
  }
  return accepted.composition;
};

// updatedAt を 1000 ms ずつ増やし、now を同値にして順に投入する
const feed = (tracker: Live2DRendererEvidenceTracker, ...samples: NativeRuntimeComposition[]) =>
  samples.map((sample, index) => accept(tracker, sample, (index + 1) * 1_000));

describe("live2d production renderer backend", () => {
  it("accepts only the platform production backend", () => {
    expect(isProductionLive2DRendererBackend("ios", "cubism-native-metal")).toBe(true);
    expect(isProductionLive2DRendererBackend("android", "cubism-native-opengles")).toBe(true);

    const rejected: Array<[string | null, string | null]> = [
      ["ios", "cubism-native-opengles"],
      ["android", "cubism-native-metal"],
      ["ios", "cubism-native-metal-binding"],
      ["android", "cubism-native-opengles-binding"],
      ["ios", "none"],
      ["android", "none"],
      ["ios", "canvas-preview"],
      ["android", "canvas-preview"],
      ["ios", "fake-test-pattern"],
      ["android", "fake-test-pattern"],
      ["ios", ""],
      ["android", ""],
      ["ios", null],
      ["android", null],
      ["ios", " cubism-native-metal"],
      ["android", " cubism-native-opengles"],
      ["web", "cubism-native-metal"],
      ["web", "cubism-native-opengles"],
      [null, "cubism-native-metal"],
      [null, "cubism-native-opengles"]
    ];

    for (const [platform, backend] of rejected) {
      expect(isProductionLive2DRendererBackend(platform, backend), `${platform} / ${JSON.stringify(backend)}`).toBe(false);
    }
  });
});

describe("live2d renderer evidence tracker", () => {
  it("settles a loading snapshot to the last ready sample", () => {
    const readySample = ready(1, 1);
    const [, result] = feed(new Live2DRendererEvidenceTracker(), readySample, loading(2, 1));

    expect(result?.live2dEvidenceVerdict).toBe("settled");
    expect(pickLive2D(result!)).toEqual(pickLive2D(readySample));
    expect(result?.live2dEvidenceReadySampleCount).toBe(1);
    expect(result?.live2dEvidenceSampleCount).toBe(2);
  });

  it("passes a ready snapshot through unchanged", () => {
    const readySample = ready(1, 1);
    const [result] = feed(new Live2DRendererEvidenceTracker(), readySample);

    expect(result?.live2dEvidenceVerdict).toBe("settled");
    expect(pickLive2D(result!)).toEqual(pickLive2D(readySample));
  });

  it("stays unsettled until a ready sample is observed", () => {
    const results = feed(new Live2DRendererEvidenceTracker(), loading(1, 0), loading(1, 0));

    for (const result of results) {
      expect(result.live2dEvidenceVerdict).toBe("unsettled");
      expect(result.live2dEvidenceViolations).toContain("no-ready-sample");
      expect(result.live2dRendererStatus).toBe("loading");
    }
  });

  it.each(["failed", "unavailable", "sdk-bound-renderer-missing", "paused"])(
    "keeps a session unsettled after any non-rendering status (%s)",
    (status) => {
      const invalid = ready(2, 2, {
        live2dRendererStatus: status as NativeRuntimeComposition["live2dRendererStatus"]
      });
      const [, , third] = feed(new Live2DRendererEvidenceTracker(), ready(1, 1), invalid, ready(3, 3));

      expect(third?.live2dEvidenceVerdict).toBe("unsettled");
      expect(third?.live2dEvidenceViolations).toContain("invalid-status");
    }
  );

  it("keeps a session unsettled after any positive render failure count", () => {
    const [, , third] = feed(
      new Live2DRendererEvidenceTracker(),
      ready(1, 1),
      loading(2, 1, { live2dRenderFailureCount: 1 }),
      ready(3, 3)
    );

    expect(third?.live2dEvidenceVerdict).toBe("unsettled");
    expect(third?.live2dEvidenceViolations).toContain("render-failure");
  });

  it("rejects more than one pending render on the final sample", () => {
    const [, second, third] = feed(new Live2DRendererEvidenceTracker(), ready(4, 4), loading(6, 4), loading(6, 5));

    expect(second?.live2dEvidenceVerdict).toBe("unsettled");
    expect(second?.live2dEvidenceViolations).toContain("pending-renders");
    expect(third?.live2dEvidenceVerdict).toBe("settled");

    // attempt < success (未完が負)、NaN
    for (const [attempt, success] of [
      [4, 5],
      [Number.NaN, 4],
      [4, Number.NaN]
    ] as const) {
      const [, final] = feed(new Live2DRendererEvidenceTracker(), ready(4, 4), loading(attempt, success));
      expect(final?.live2dEvidenceVerdict, `${attempt}/${success}`).toBe("unsettled");
    }
  });

  it.each<[string, Partial<NativeRuntimeComposition>]>([
    ["sdkMode", { live2dSdkMode: "development" }],
    ["sdkAvailable", { live2dSdkAvailable: false }],
    ["sdkCoreVersion", { live2dSdkCoreVersion: 100_663_298 }],
    ["sdkFingerprintVerified", { live2dSdkFingerprintVerified: false }],
    ["sdkReleaseTrustVerified", { live2dSdkReleaseTrustVerified: false }],
    ["rendererBackend", { live2dRendererBackend: "cubism-native-opengles" }]
  ])("rejects sdk identity changes between the selected and final samples (%s)", (_field, change) => {
    const [first, final] = feed(new Live2DRendererEvidenceTracker(), ready(1, 1), loading(2, 1, change));

    expect(first?.live2dEvidenceVerdict).toBe("settled");
    expect(final?.live2dEvidenceVerdict).toBe("unsettled");
    expect(final?.live2dEvidenceViolations).toContain("sdk-changed");
  });

  it.each<[string, { updatedAt: number; now: number; stale?: boolean }]>([
    ["stale flag", { updatedAt: 2_000, now: 2_000, stale: true }],
    ["replayed updatedAt", { updatedAt: 1_000, now: 2_000 }],
    ["older updatedAt", { updatedAt: 900, now: 2_000 }],
    ["aged more than 10 seconds", { updatedAt: 2_000, now: 12_001 }],
    ["more than 60 seconds in the future", { updatedAt: 62_001, now: 2_000 }],
    ["zero updatedAt", { updatedAt: 0, now: 2_000 }],
    ["NaN updatedAt", { updatedAt: Number.NaN, now: 2_000 }]
  ])("ignores stale, replayed, aged, and future samples (%s)", (_label, { updatedAt, now, stale = false }) => {
    const tracker = new Live2DRendererEvidenceTracker();
    accept(tracker, ready(1, 1), 1_000);

    const result = accept(
      tracker,
      ready(2, 1, { live2dRendererStatus: "failed", live2dRenderFailureCount: 1 }),
      updatedAt,
      { stale },
      now
    );

    expect(result.live2dEvidenceSampleCount).toBe(1);
    expect(result.live2dEvidenceVerdict).toBe("settled");
    expect(result.live2dRendererStatus).toBe("ready");
    expect(result.live2dRenderFailureCount).toBe(0);
  });

  it("leaves an aged ready snapshot unsettled when no fresh sample exists", () => {
    const aged = accept(new Live2DRendererEvidenceTracker(), ready(1, 1), 1_000, {}, 11_001);
    expect(aged.live2dEvidenceVerdict).toBe("unsettled");
    expect(aged.live2dEvidenceViolations).toContain("no-ready-sample");

    const boundary = accept(new Live2DRendererEvidenceTracker(), ready(1, 1), 1_000, {}, 11_000);
    expect(boundary.live2dEvidenceVerdict).toBe("settled");
  });

  it("resets the window on a new session, platform change, or source count change", () => {
    const afterNull = new Live2DRendererEvidenceTracker();
    accept(afterNull, ready(1, 1), 1_000);
    expect(afterNull.accept(null, 2_000)).toBeNull();
    const newSession = accept(afterNull, loading(2, 1), 3_000);

    const platformTracker = new Live2DRendererEvidenceTracker();
    accept(platformTracker, ready(1, 1), 1_000);
    const platformChanged = accept(
      platformTracker,
      { ...loadingFields("android"), live2dRenderAttemptCount: 2, live2dRenderSuccessCount: 1 },
      2_000,
      { platform: "android" }
    );

    const sourceTracker = new Live2DRendererEvidenceTracker();
    accept(sourceTracker, ready(1, 1), 1_000);
    const sourceCountChanged = accept(sourceTracker, loading(2, 1, { live2dSourceCount: 2 }), 2_000);

    for (const result of [newSession, platformChanged, sourceCountChanged]) {
      expect(result.live2dEvidenceVerdict).toBe("unsettled");
      expect(result.live2dEvidenceViolations).toContain("no-ready-sample");
    }
  });

  it("leaves telemetry without live2d sources untouched", () => {
    const input = telemetry(
      {
        status: "screen-only",
        appliedCount: 0,
        skippedCount: 0,
        skippedKinds: [],
        message: "screen only",
        live2dSourceCount: 0,
        live2dRendererStatus: "not-required",
        live2dRendererBackend: "none"
      },
      1_000
    );
    const expected = structuredClone(input);

    const result = new Live2DRendererEvidenceTracker().accept(input, 1_000);

    expect(result).toEqual(expected);
    expect(result?.composition.live2dEvidenceVerdict).toBeUndefined();
  });

  it("reproduces the android e2e verifier on the recorded fixture", () => {
    const log = readFileSync(
      new URL("../../scripts/fixtures/android-live2d-evidence-run.MOzavl.logcat.txt", import.meta.url),
      "utf8"
    );
    const records = log
      .split(/\r?\n/u)
      .filter((line) => line.includes("LiveCasterLive2DEvidence:"))
      .map((line) => JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>);
    expect(records).toHaveLength(13);
    const samples = records.map(
      (record): NativeRuntimeComposition => ({
        status: "applied",
        appliedCount: 1,
        skippedCount: 0,
        skippedKinds: [],
        message: "Native overlays applied",
        ...Object.fromEntries(
          Object.entries(record).map(([key, value]) => [`live2d${key.charAt(0).toUpperCase()}${key.slice(1)}`, value])
        )
      })
    );

    const run = (inputs: NativeRuntimeComposition[]) => {
      const tracker = new Live2DRendererEvidenceTracker();
      return inputs.map((input, index) => accept(tracker, input, (index + 1) * 1_000, { platform: "android" })).at(-1)!;
    };
    const result = run(samples);

    expect(result.live2dEvidenceVerdict).toBe("settled");
    expect(result.live2dEvidenceSampleCount).toBe(13);
    expect(result.live2dEvidenceReadySampleCount).toBe(
      records.filter((record) => record.rendererStatus === "ready").length
    );
    // 選択サンプルは 13 行目
    expect(result.live2dRendererStatus).toBe("ready");
    expect(result.live2dRenderAttemptCount).toBe(14);
    expect(result.live2dRenderSuccessCount).toBe(14);
    expect(hasLive2DReleaseProof(result, "android")).toBe(false);

    const trusted = run(
      samples.map((sample) => ({ ...sample, live2dSdkMode: "release", live2dSdkReleaseTrustVerified: true }))
    );
    expect(trusted.live2dEvidenceVerdict).toBe("settled");
    expect(hasLive2DReleaseProof(trusted, "android")).toBe(true);
  });
});

describe("live2d release proof", () => {
  it("requires every release criterion on the settled record", () => {
    const passing: NativeRuntimeComposition = { ...readyFields("ios"), live2dEvidenceVerdict: "settled" };
    expect(hasLive2DReleaseProof(passing, "ios")).toBe(true);

    const broken: Array<[string, Partial<NativeRuntimeComposition>]> = [
      ["status loading", { live2dRendererStatus: "loading" }],
      ["other platform backend", { live2dRendererBackend: "cubism-native-opengles" }],
      ["binding-only backend", { live2dRendererBackend: "cubism-native-metal-binding" }],
      ["no backend", { live2dRendererBackend: "none" }],
      ["sdk unavailable", { live2dSdkAvailable: false }],
      ["core version 0", { live2dSdkCoreVersion: 0 }],
      ["unverified fingerprint", { live2dSdkFingerprintVerified: false }],
      ["development mode", { live2dSdkMode: "development" }],
      ["no sdk mode", { live2dSdkMode: "none" }],
      ["missing release trust", { live2dSdkReleaseTrustVerified: false }],
      ["model not loaded", { live2dModelLoadedCount: 0 }],
      ["source not rendered", { live2dRenderedSourceCount: 0 }],
      ["render missing", { live2dRenderMissingCount: 1 }],
      ["render failure", { live2dRenderFailureCount: 1 }],
      ["no render attempt", { live2dRenderAttemptCount: 0 }],
      ["no render success", { live2dRenderSuccessCount: 0 }],
      ["no rendered pixels", { live2dRenderedPixelCount: 0 }],
      ["pose not applied", { live2dPoseAppliedSourceCount: 0 }],
      ["missing pose payload", { live2dPosePayloadCount: 0 }],
      ["missing active pose", { live2dActivePoseCount: 0 }],
      ["missing pose", { live2dMissingPoseCount: 1 }],
      ["unsettled verdict", { live2dEvidenceVerdict: "unsettled" }]
    ];

    for (const [label, change] of broken) {
      expect(hasLive2DReleaseProof({ ...passing, ...change }, "ios"), label).toBe(false);
    }

    expect(
      hasLive2DReleaseProof(
        {
          status: "screen-only",
          appliedCount: 0,
          skippedCount: 0,
          skippedKinds: [],
          message: "screen only",
          live2dSourceCount: 0
        },
        "ios"
      )
    ).toBe(true);
  });
});

describe("live2d renderer evidence tracker with untrusted native snapshots", () => {
  it("does not throw on a non-array live2dRuntimeStatuses value and drops it", () => {
    const malformed = { ...ready(1, 1), live2dRuntimeStatuses: {} } as unknown as NativeRuntimeComposition;
    const tracker = new Live2DRendererEvidenceTracker();

    let result: NativeRuntimeComposition | undefined;
    expect(() => {
      result = accept(tracker, malformed, 1_000);
    }).not.toThrow();
    expect(Array.isArray(result?.live2dRuntimeStatuses) || result?.live2dRuntimeStatuses === undefined).toBe(true);
    expect(() => formatLive2DPoseMetricLabel(result)).not.toThrow();
  });

  it("keeps an omitted live2dRenderFailureCount unreported instead of treating it as zero", () => {
    const omitted = { ...ready(1, 1), live2dRenderFailureCount: undefined };
    const [result] = feed(new Live2DRendererEvidenceTracker(), omitted);

    expect(result?.live2dRenderFailureCount).toBeUndefined();
    expect(result?.live2dEvidenceVerdict).toBe("unsettled");
    expect(result?.live2dEvidenceViolations).toContain("render-failure");
    expect(hasLive2DReleaseProof(result!, "ios")).toBe(false);
    expect(formatLive2DRendererMetric(result!)).toContain("failed unreported");
    expect(formatLive2DRendererMetric(result!)).not.toContain("failed 0");
  });
});
