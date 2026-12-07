import { describe, expect, it, vi } from "vitest";

const nativeSceneStore = vi.hoisted(() => ({
  prepareLive2DModelAsset: vi.fn(),
  pickLive2DModelAsset: vi.fn(),
  discardLive2DModelAsset: vi.fn()
}));

vi.mock("react-native", () => ({
  NativeModules: {
    LiveCasterSceneStore: nativeSceneStore
  }
}));

import {
  discardLive2DModelAsset,
  normalizeNativeStillImageAnalysis,
  pickLive2DModelAsset,
  prepareLive2DModelAsset
} from "./sceneStore";

const pixelAnalysis = {
  confidence: 0.74,
  source: "pixel-features",
  faceCenter: { x: 0.5, y: 0.42, confidence: 0.74 },
  leftEye: { x: 0.42, y: 0.34, confidence: 0.74 },
  rightEye: { x: 0.58, y: 0.34, confidence: 0.74 },
  mouthCenter: { x: 0.5, y: 0.52, confidence: 0.74 },
  hairLineY: 0.25,
  shoulderLineY: 0.7
};

describe("mobile scene-store still-image analysis", () => {
  it("maps native semantic detector faces through the shared auto-rig contract", () => {
    const analysis = normalizeNativeStillImageAnalysis(
      JSON.stringify({
        imageAspectRatio: 2,
        imageAnalysis: {
          imageAspectRatio: 2,
          foregroundBounds: null,
          foregroundCoverage: 1,
          confidence: 1
        },
        landmarkAnalysis: pixelAnalysis,
        detectorInput: {
          width: 200,
          height: 100,
          faces: [
            {
              boundingBox: { x: 50, y: 10, width: 100, height: 80 },
              confidence: 0.9,
              landmarks: [
                { type: "eye", locations: [{ x: 124, y: 38 }] },
                { type: "mouth", locations: [{ x: 100, y: 64 }] },
                { type: "eye", locations: [{ x: 76, y: 36 }] }
              ]
            }
          ]
        }
      })
    );

    expect(analysis.landmarkAnalysis).toMatchObject({
      source: "semantic-detector",
      confidence: 0.9,
      leftEye: { x: 0.38, y: 0.36 },
      rightEye: { x: 0.62, y: 0.38 },
      mouthCenter: { x: 0.5, y: 0.64 }
    });
  });

  it("keeps stronger pixel evidence when a native detector face is low-confidence", () => {
    const analysis = normalizeNativeStillImageAnalysis(
      JSON.stringify({
        imageAspectRatio: 1,
        imageAnalysis: {
          imageAspectRatio: 1,
          foregroundBounds: null,
          foregroundCoverage: 1,
          confidence: 1
        },
        landmarkAnalysis: pixelAnalysis,
        detectorInput: {
          width: 100,
          height: 100,
          faces: [{ boundingBox: { x: 20, y: 10, width: 60, height: 70 }, confidence: 0.56 }]
        }
      })
    );

    expect(analysis.landmarkAnalysis).toMatchObject({ source: "pixel-features", confidence: 0.74 });
  });

  it("rejects malformed detector payloads without discarding valid pixel fallback", () => {
    const analysis = normalizeNativeStillImageAnalysis(
      JSON.stringify({
        imageAspectRatio: 1,
        imageAnalysis: {
          imageAspectRatio: 1,
          foregroundBounds: null,
          foregroundCoverage: 1,
          confidence: 1
        },
        landmarkAnalysis: pixelAnalysis,
        detectorInput: {
          width: 100,
          height: 100,
          faces: [{ boundingBox: { x: 0, y: 0, width: -1, height: 50 } }]
        }
      })
    );

    expect(analysis.landmarkAnalysis).toMatchObject({ source: "pixel-features", confidence: 0.74 });
  });

  it("drops out-of-frame native landmarks before semantic selection", () => {
    const strongerPixelAnalysis = { ...pixelAnalysis, confidence: 0.8 };
    const analysis = normalizeNativeStillImageAnalysis(
      JSON.stringify({
        imageAspectRatio: 1,
        landmarkAnalysis: strongerPixelAnalysis,
        detectorInput: {
          width: 100,
          height: 100,
          faces: [
            {
              boundingBox: { x: 20, y: 10, width: 60, height: 75 },
              confidence: 0.95,
              landmarks: [
                { type: "eye", locations: [{ x: -400, y: 36 }] },
                { type: "eye", locations: [{ x: 500, y: 36 }] },
                { type: "mouth", locations: [{ x: 500, y: 62 }] }
              ]
            }
          ]
        }
      })
    );

    expect(analysis.landmarkAnalysis).toMatchObject({ source: "pixel-features", confidence: 0.8 });
  });
});

describe("mobile scene-store Live2D package bridge", () => {
  it("normalizes package input and delegates preparation to the native store", async () => {
    nativeSceneStore.prepareLive2DModelAsset.mockResolvedValueOnce("file:///prepared/avatar.model3.json");

    await expect(prepareLive2DModelAsset("  file:///source/avatar  ", "Avatar Package")).resolves.toBe(
      "file:///prepared/avatar.model3.json"
    );
    expect(nativeSceneStore.prepareLive2DModelAsset).toHaveBeenCalledWith(
      "file:///source/avatar",
      "Avatar Package"
    );
  });

  it("delegates folder picking and keeps cancellation nullable", async () => {
    nativeSceneStore.pickLive2DModelAsset.mockResolvedValueOnce(null);

    await expect(pickLive2DModelAsset("Avatar Package")).resolves.toBeNull();
    expect(nativeSceneStore.pickLive2DModelAsset).toHaveBeenCalledWith("Avatar Package");
  });

  it("does not invoke native package preparation for an empty URI", async () => {
    nativeSceneStore.prepareLive2DModelAsset.mockClear();

    await expect(prepareLive2DModelAsset("  ")).resolves.toBe("");
    expect(nativeSceneStore.prepareLive2DModelAsset).not.toHaveBeenCalled();
  });

  it("fails closed when package preparation is absent from an older native binary", async () => {
    const prepare = nativeSceneStore.prepareLive2DModelAsset;
    (nativeSceneStore as { prepareLive2DModelAsset?: typeof prepare }).prepareLive2DModelAsset = undefined;
    try {
      await expect(prepareLive2DModelAsset("file:///source/avatar")).rejects.toThrow(
        "Native Live2D model package preparation is unavailable"
      );
    } finally {
      nativeSceneStore.prepareLive2DModelAsset = prepare;
    }
  });

  it("delegates best-effort cleanup only for non-empty prepared package URIs", async () => {
    nativeSceneStore.discardLive2DModelAsset.mockResolvedValueOnce(true);

    await expect(discardLive2DModelAsset("  file:///prepared/avatar.model3.json  ")).resolves.toBe(true);
    expect(nativeSceneStore.discardLive2DModelAsset).toHaveBeenCalledWith(
      "file:///prepared/avatar.model3.json"
    );
    await expect(discardLive2DModelAsset("  ")).resolves.toBe(false);
  });
});
