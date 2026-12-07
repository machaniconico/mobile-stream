import { describe, expect, it } from "vitest";
import { createDefaultScene, updateSource } from "../domain/scene";
import { applyPreparedVrmAssetIfCurrent } from "./vrmAssetWorkflow";

const vrmScene = () => {
  const scene = createDefaultScene();
  return updateSource(scene, "source-avatar", (source) => ({
    ...source,
    id: "source-vrm",
    kind: "vrm" as const,
    modelId: "avatar",
    modelUri: "file:///original.vrm",
    expression: "neutral" as const,
    mouthOpen: 0,
    blink: 0
  }));
};

describe("VRM asset workflow", () => {
  it("applies a prepared URI to the latest scene while preserving concurrent edits", () => {
    const initial = vrmScene();
    const edited = updateSource(initial, "source-vrm", (source) => ({
      ...source,
      name: "Manually renamed",
      transform: { ...source.transform, x: 0.73 }
    }));

    const result = applyPreparedVrmAssetIfCurrent(
      edited,
      "source-vrm",
      initial.id,
      "file:///original.vrm",
      "  file:///prepared.vrm  "
    );
    const source = result.scene.sources.find((candidate) => candidate.id === "source-vrm");

    expect(result.status).toBe("applied");
    expect(source).toMatchObject({
      name: "Manually renamed",
      modelUri: "file:///prepared.vrm",
      transform: { x: 0.73 }
    });
  });

  it("rejects results after the model URI or scene changes", () => {
    const initial = vrmScene();
    const changedModel = updateSource(initial, "source-vrm", (source) => ({
      ...source,
      modelUri: "file:///newer.vrm"
    }));

    expect(
      applyPreparedVrmAssetIfCurrent(
        changedModel,
        "source-vrm",
        initial.id,
        "file:///original.vrm",
        "file:///prepared.vrm"
      ).status
    ).toBe("stale");
    expect(
      applyPreparedVrmAssetIfCurrent(
        { ...initial, id: "scene-other" },
        "source-vrm",
        initial.id,
        "file:///original.vrm",
        "file:///prepared.vrm"
      ).status
    ).toBe("stale");
  });

  it("rejects an empty native result", () => {
    const initial = vrmScene();
    const result = applyPreparedVrmAssetIfCurrent(
      initial,
      "source-vrm",
      initial.id,
      "file:///original.vrm",
      "   "
    );

    expect(result).toEqual({ scene: initial, status: "invalid-uri" });
  });
});
