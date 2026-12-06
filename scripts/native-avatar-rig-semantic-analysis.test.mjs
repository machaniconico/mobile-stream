import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const androidSceneStore = readFileSync(
  "android/app/src/main/java/com/mobilelivecaster/streaming/SceneStoreModule.kt",
  "utf8"
);
const iosSceneStore = readFileSync("ios/MobileLiveCaster/LiveCasterSceneStore.swift", "utf8");
const mobileSceneStore = readFileSync("src/mobile/sceneStore.ts", "utf8");
const sceneDomain = readFileSync("src/domain/scene.ts", "utf8");

describe("native avatar illustration semantic analysis", () => {
  it("runs Android ML Kit face landmarks as a bounded optional enhancement", () => {
    expect(androidSceneStore).toContain("InputImage.fromBitmap(analysisBitmap, 0)");
    expect(androidSceneStore).toContain("FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE");
    expect(androidSceneStore).toContain("FaceDetectorOptions.LANDMARK_MODE_ALL");
    expect(androidSceneStore).toContain("FaceDetectorOptions.CONTOUR_MODE_ALL");
    expect(androidSceneStore).toContain(".take(4)");
    expect(androidSceneStore).toContain('result.put("detectorInput", detectorInput)');
    expect(androidSceneStore).toContain("observeStillImageFaceDetectionTask(");
    expect(androidSceneStore).toContain("task.addOnCompleteListener(executor)");
    expect(androidSceneStore).toContain("completedTask.isSuccessful");
    expect(androidSceneStore).not.toContain(".addOnSuccessListener(directExecutor)");
    expect(androidSceneStore).not.toContain(".addOnFailureListener(directExecutor)");
    expect(androidSceneStore).toContain("promise.resolve(result.toString())");
    expect(androidSceneStore).toContain("detector.close()");
    expect(androidSceneStore).toContain("recycleBitmap(analysisBitmap)");
    expect(androidSceneStore).toContain('.put("source", "pixel-features")');
  });

  it("runs iOS Vision landmarks in upright rendered-image coordinates", () => {
    expect(iosSceneStore).toContain("import Vision");
    expect(iosSceneStore).toContain("VNDetectFaceLandmarksRequest()");
    expect(iosSceneStore).toContain("VNImageRequestHandler(cgImage: image, orientation: .up");
    expect(iosSceneStore).toContain(".prefix(4)");
    expect(iosSceneStore).toContain('result["detectorInput"] = detectorInput');
    expect(iosSceneStore).toContain('"y": (1 - Double(imageY)) * Double(height)');
    expect(iosSceneStore).toContain('"source": "pixel-features"');
  });

  it("normalizes native detector payloads through the shared semantic selector", () => {
    expect(mobileSceneStore).toContain("normalizeNativeDetectorInput(parsed.detectorInput)");
    expect(mobileSceneStore).toContain("createAvatarIllustrationLandmarkAnalysisFromDetector(detectorInput)");
    expect(mobileSceneStore).toContain("selectAvatarIllustrationLandmarkAnalysis(");
    expect(mobileSceneStore).toContain(".slice(0, 8)");
    expect(mobileSceneStore).toContain(".slice(0, 64)");
    expect(sceneDomain).toContain('source: "semantic-detector"');
    expect(sceneDomain).toContain("boxCenterX * 2 - singleEye.x");
    expect(sceneDomain).toContain(".sort((left, right) => left.x - right.x)");
    expect(sceneDomain).toContain("aggregateConfidence < 0.55");
    expect(sceneDomain).toContain("pixelAnalysis.confidence >= detectorAnalysis.confidence");
  });
});
