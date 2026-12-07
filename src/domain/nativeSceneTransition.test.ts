import { describe, expect, it } from "vitest";
import { createSceneFromTemplate, ensureLiveCaptionTextSource, toAndroidRenderGraph } from "./scene";
import {
  createNativeSceneTransitionEnvelope,
  createNativeSceneTransitionId,
  createNativeSceneTransitionRequest,
  formatNativeSceneTransitionMetric,
  nativeSceneTransitionMaximumDurationMs,
  serializeNativeSceneTransition
} from "./nativeSceneTransition";

describe("native scene transitions", () => {
  it("creates bounded fade requests with an outgoing render graph", () => {
    const outgoingScene = createSceneFromTemplate("main");
    const request = createNativeSceneTransitionRequest(
      outgoingScene,
      { kind: "fade", durationMs: 9_999 },
      { now: 1_000 }
    );
    const envelope = createNativeSceneTransitionEnvelope(request);

    expect(request.transitionId).toMatch(/^native-transition-/);
    expect(envelope).toMatchObject({
      schemaVersion: 1,
      kind: "fade",
      durationMs: nativeSceneTransitionMaximumDurationMs,
      forceCut: false
    });
    expect(envelope.outgoingRenderGraph.length).toBeGreaterThan(0);
  });

  it("turns zero-duration and forced transitions into immediate cuts", () => {
    const outgoingScene = createSceneFromTemplate("main");
    const zero = createNativeSceneTransitionRequest(outgoingScene, { kind: "fade", durationMs: 0 });
    const forced = createNativeSceneTransitionRequest(
      outgoingScene,
      { kind: "fade", durationMs: 500 },
      { forceCut: true }
    );

    expect(createNativeSceneTransitionEnvelope(zero)).toMatchObject({ kind: "cut", durationMs: 0, forceCut: false });
    expect(createNativeSceneTransitionEnvelope(forced)).toMatchObject({ kind: "cut", durationMs: 0, forceCut: true });
  });

  it("serializes no transition as an empty native payload", () => {
    expect(serializeNativeSceneTransition(undefined)).toBe("");
    expect(serializeNativeSceneTransition(null)).toBe("");
  });

  it("preserves Android caption deadlines in the outgoing transition graph", () => {
    const scene = ensureLiveCaptionTextSource(createSceneFromTemplate("main"));
    const request = createNativeSceneTransitionRequest(scene, { kind: "fade", durationMs: 300 });
    const runtime = { captions: [{ text: "first", timestampMs: 1_000 }], captionHoldMillis: 8_000 };
    const subtitlePayload = (builder?: typeof toAndroidRenderGraph) =>
      createNativeSceneTransitionEnvelope(request, runtime, builder).outgoingRenderGraph
        .find((node) => node.payload.contentSource === "runtime-caption")?.payload;
    expect(subtitlePayload()?.captionPlaybackJson).toBeUndefined();
    expect(JSON.parse(String(subtitlePayload(toAndroidRenderGraph)?.captionPlaybackJson)).stages)
      .toEqual([{ expiresAtMs: 9_000, text: "first" }]);
  });

  it("generates a unique transition id for the same timestamp", () => {
    expect(createNativeSceneTransitionId(5_000)).not.toBe(createNativeSceneTransitionId(5_000));
  });

  it("keeps transition ids monotonic when wall-clock time moves backwards", () => {
    const first = createNativeSceneTransitionId(10_000);
    const second = createNativeSceneTransitionId(9_000);
    const [, , firstTimestamp, firstSequence] = first.split("-");
    const [, , secondTimestamp, secondSequence] = second.split("-");

    expect(secondTimestamp).toBe(firstTimestamp);
    expect(Number.parseInt(secondSequence, 36)).toBeGreaterThan(Number.parseInt(firstSequence, 36));
  });

  it("replaces non-canonical caller-supplied ids before serialization", () => {
    const outgoingScene = createSceneFromTemplate("main");
    const envelope = createNativeSceneTransitionEnvelope({
      ...createNativeSceneTransitionRequest(outgoingScene, { kind: "fade", durationMs: 300 }),
      transitionId: "not-a-native-transition-id"
    });

    expect(envelope.transitionId).toMatch(/^native-transition-[A-Za-z0-9]+-[A-Za-z0-9]+$/);
  });

  it("formats bounded native transition telemetry", () => {
    expect(
      formatNativeSceneTransitionMetric({
        transitionStatus: "running",
        transitionKind: "fade",
        transitionProgress: 1.5,
        transitionCompletedCount: 3,
        transitionInterruptedCount: 1,
        transitionDowngradedCount: 2
      })
    ).toBe("transition running fade 100% / done 3 interrupted 1 downgraded 2");
    expect(
      formatNativeSceneTransitionMetric({
        transitionStatus: "running",
        transitionKind: "fade",
        transitionProgress: Number.NaN
      })
    ).toContain("fade 0%");
  });
});
