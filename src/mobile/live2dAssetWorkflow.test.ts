import { describe, expect, it } from "vitest";
import { createDefaultScene, updateSource } from "../domain/scene";
import {
  applyPreparedLive2DAssetIfCurrent,
  isLive2DModelAssetReferenced
} from "./live2dAssetWorkflow";

const live2DScene = () =>
  updateSource(createDefaultScene(), "source-avatar", (source) => ({
    ...source,
    id: "source-live2d",
    kind: "live2d" as const,
    modelId: "avatar",
    modelJsonUri: "file:///original/avatar.model3.json",
    expression: "neutral",
    mouthOpen: 0,
    blink: 0
  }));

describe("Live2D asset workflow", () => {
  it("applies a prepared package URI while preserving concurrent source edits", () => {
    const initial = live2DScene();
    const edited = updateSource(initial, "source-live2d", (source) => ({
      ...source,
      name: "Renamed avatar",
      transform: { ...source.transform, x: 0.67 }
    }));

    const result = applyPreparedLive2DAssetIfCurrent(
      edited,
      "source-live2d",
      initial.id,
      "file:///original/avatar.model3.json",
      "  file:///prepared/avatar.model3.json  "
    );

    expect(result.status).toBe("applied");
    expect(result.scene.sources.find((source) => source.id === "source-live2d")).toMatchObject({
      name: "Renamed avatar",
      modelJsonUri: "file:///prepared/avatar.model3.json",
      transform: { x: 0.67 }
    });
  });

  it("discards stale package results after the scene, source type, or URI changes", () => {
    const initial = live2DScene();
    const changedUri = updateSource(initial, "source-live2d", (source) => ({
      ...source,
      modelJsonUri: "file:///newer/avatar.model3.json"
    }));
    const changedType = updateSource(initial, "source-live2d", (source) => ({
      ...source,
      kind: "image" as const,
      uri: "file:///avatar.png"
    }));

    expect(
      applyPreparedLive2DAssetIfCurrent(
        changedUri,
        "source-live2d",
        initial.id,
        "file:///original/avatar.model3.json",
        "file:///prepared/avatar.model3.json"
      ).status
    ).toBe("stale");
    expect(
      applyPreparedLive2DAssetIfCurrent(
        changedType,
        "source-live2d",
        initial.id,
        "file:///original/avatar.model3.json",
        "file:///prepared/avatar.model3.json"
      ).status
    ).toBe("stale");
    expect(
      applyPreparedLive2DAssetIfCurrent(
        { ...initial, id: "other-scene" },
        "source-live2d",
        initial.id,
        "file:///original/avatar.model3.json",
        "file:///prepared/avatar.model3.json"
      ).status
    ).toBe("stale");
  });

  it("rejects an empty native package result", () => {
    const scene = live2DScene();
    expect(
      applyPreparedLive2DAssetIfCurrent(
        scene,
        "source-live2d",
        scene.id,
        "file:///original/avatar.model3.json",
        "  "
      )
    ).toEqual({ scene, status: "invalid-uri" });
  });

  it("retains a replaced package while another scene still references it", () => {
    const activeScene = live2DScene();
    const replacementScene = updateSource(activeScene, "source-live2d", (source) => ({
      ...source,
      modelJsonUri: "file:///prepared/avatar.model3.json"
    }));
    const sharedScene = {
      ...live2DScene(),
      id: "scene-shared"
    };

    expect(
      isLive2DModelAssetReferenced(
        [activeScene, sharedScene],
        "file:///original/avatar.model3.json",
        replacementScene
      )
    ).toBe(true);
    expect(
      isLive2DModelAssetReferenced(
        [activeScene],
        "file:///original/avatar.model3.json",
        replacementScene
      )
    ).toBe(false);
  });
});
