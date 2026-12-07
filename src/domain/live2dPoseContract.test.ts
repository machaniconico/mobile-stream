import { describe, expect, it } from "vitest";
import { createSource } from "./scene";
import { createLive2DRuntimePose, serializeLive2DRuntimePose } from "./live2dRuntime";
import fixture from "./__fixtures__/live2d-pose-contract.json";

const source = createSource("live2d");
if (source.kind !== "live2d") {
  throw new Error("Expected Live2D source.");
}

const inputs = {
  idle: source,
  "typical active": {
    ...source,
    expression: "happy",
    mouthOpen: 0.4,
    blink: 0.2,
    motion: {
      ...source.motion,
      headYaw: 0.5,
      headPitch: -0.25,
      headRoll: 0.2,
      bodyLean: 0.35,
      bodyBounce: 0.08,
      breathing: 0.04,
      eyeSquint: 0.45,
      mouthDeform: 0.72,
      shoulderSway: -0.4,
      confidence: 0.91
    }
  },
  "clamp extremes": {
    ...source,
    expression: "surprised",
    mouthOpen: 3,
    blink: 2,
    motion: {
      ...source.motion,
      headYaw: 9,
      headPitch: -8,
      headRoll: -7,
      bodyLean: 4,
      bodyBounce: 2,
      confidence: 2
    }
  },
  "unknown expression": { ...source, expression: "custom-preset" }
} satisfies Record<string, Parameters<typeof createLive2DRuntimePose>[0]>;

describe("Live2D pose contract fixture", () => {
  it("covers exactly the producer inputs", () => {
    expect(fixture.filter((entry) => entry.fromProducer).map((entry) => entry.name).sort())
      .toEqual(Object.keys(inputs).sort());
  });

  it.each(Object.entries(inputs))("preserves serialized bytes for %s", (name, input) => {
    const entry = fixture.find((candidate) => candidate.name === name);
    const poseJson = serializeLive2DRuntimePose(createLive2DRuntimePose(input));
    expect(poseJson).toBe(entry?.poseJson);
    expect(JSON.parse(poseJson)).toEqual(entry?.expected);
  });

  it("drives native canonical assignment order from the producer", () => {
    const pose = createLive2DRuntimePose(inputs["typical active"]);
    const entry = fixture.find((candidate) => candidate.name === "full canonical order");
    expect(entry?.poseJson).toBe(serializeLive2DRuntimePose(pose));
    expect(entry?.expectedAssignments?.map(({ id }) => id)).toEqual(Object.keys(pose.parameters));
  });
});
