import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sampleHandler = readFileSync(
  "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
  "utf8"
);
const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");

const sliceBetween = (source, startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);

  expect(start, `missing start marker: ${startMarker}`).toBeGreaterThanOrEqual(0);
  expect(end, `missing end marker: ${endMarker}`).toBeGreaterThan(start);
  return source.slice(start, end);
};

const sliceFrom = (source, marker) => {
  const start = source.indexOf(marker);
  expect(start, `missing marker: ${marker}`).toBeGreaterThanOrEqual(0);
  return source.slice(start);
};

const summary = sliceBetween(
  sampleHandler,
  "struct BroadcastLive2DPoseSummary: Equatable",
  "struct BroadcastVrmPoseSummary: Equatable"
);
const compositionSummary = sliceBetween(
  sampleHandler,
  "struct BroadcastSceneCompositionSummary: Equatable",
  "struct BroadcastLive2DPoseSummary: Equatable"
);
const compositionDictionary = sliceFrom(
  compositionSummary,
  "func asDictionary() -> [String: Any]"
);
const poseSummarizer = sliceBetween(
  sampleHandler,
  "private static func summarizeLive2DPosePayloads",
  "private static func summarizeVrmPosePayloads"
);
const hostRuntimeMap = sliceBetween(
  bridge,
  "private static func nativeRuntimeMap(",
  "private static func nativeEncoderProbeMap("
);
const hostComposition = sliceBetween(
  hostRuntimeMap,
  '"composition": [',
  '"vrmSourceCount"'
);
const hostLive2DDerivation = sliceBetween(
  hostRuntimeMap,
  "let live2dSourceCount",
  "let parseFailed"
);

const rendererFields = [
  ["live2dRendererStatus", "rendererStatus", "live2dRendererStatus"],
  ["live2dRendererBackend", "rendererBackend", '"none"'],
  ["live2dSdkAvailable", "sdkAvailable", "false"],
  ["live2dSdkCoreVersion", "sdkCoreVersion", "0"],
  ["live2dSdkFingerprintVerified", "sdkFingerprintVerified", "false"],
  ["live2dSdkMode", "sdkMode", '"none"'],
  ["live2dSdkReleaseTrustVerified", "sdkReleaseTrustVerified", "false"],
  ["live2dModelLoadedCount", "modelLoadedCount", "0"],
  ["live2dRenderedSourceCount", "renderedSourceCount", "0"],
  ["live2dRenderMissingCount", "renderMissingCount", "live2dSourceCount"],
  ["live2dRenderFailureCount", "renderFailureCount", "0"],
  ["live2dRenderAttemptCount", "renderAttemptCount", "0"],
  ["live2dRenderSuccessCount", "renderSuccessCount", "0"],
  ["live2dRenderedPixelCount", "renderedPixelCount", "0"],
  ["live2dPoseAppliedSourceCount", "poseAppliedSourceCount", "0"]
];

describe("iOS Live2D renderer evidence contract", () => {
  it("exports every renderer field from native composition to the host bridge", () => {
    for (const [externalName, summaryName, hostValue] of rendererFields) {
      expect(compositionDictionary).toContain(
        `"${externalName}": live2dPoseSummary.${summaryName}`
      );
      expect(hostComposition).toContain(`"${externalName}": ${hostValue}`);
      expect(hostComposition).not.toMatch(
        new RegExp(`sceneComposition\\.(?:stringValue|boolValue|intValue)\\(\\s*"${externalName}"`)
      );
    }

    expect(hostLive2DDerivation).toContain(
      'let live2dRendererStatus = live2dSourceCount > 0 ? "unavailable" : "not-required"'
    );
    expect(hostLive2DDerivation).not.toContain('sceneComposition.stringValue("live2dRendererStatus"');
    expect(hostLive2DDerivation).not.toMatch(/"(?:ready|success)"/i);
  });

  it("reports not-required with zero evidence when there is no Live2D source", () => {
    const empty = sliceBetween(
      summary,
      "static let empty = BroadcastLive2DPoseSummary(",
      "static func rendererUnavailable("
    );

    expect(empty).toContain('rendererStatus: "not-required"');
    expect(empty).toContain('rendererBackend: "none"');
    expect(empty).toContain("sdkAvailable: false");
    expect(empty).toContain("sdkCoreVersion: 0");
    expect(empty).toContain("sdkFingerprintVerified: false");
    expect(empty).toContain('sdkMode: "none"');
    expect(empty).toContain("sdkReleaseTrustVerified: false");
    for (const field of [
      "modelLoadedCount",
      "renderedSourceCount",
      "renderMissingCount",
      "renderFailureCount",
      "renderAttemptCount",
      "renderSuccessCount",
      "renderedPixelCount",
      "poseAppliedSourceCount"
    ]) {
      expect(empty).toContain(`${field}: 0`);
    }
  });

  it("fails closed when Live2D sources exist and never claims a renderer success", () => {
    const unavailable = sliceBetween(
      summary,
      "static func rendererUnavailable(",
      "var evidenceMessage: String?"
    );
    const rendererStatuses = Array.from(
      summary.matchAll(/rendererStatus:\s*"([^"]+)"/g),
      (match) => match[1]
    );

    expect(poseSummarizer).toContain("guard !live2dNodes.isEmpty else");
    expect(poseSummarizer).toContain("return .empty");
    expect(poseSummarizer).toContain(
      "return BroadcastLive2DPoseSummary.rendererUnavailable("
    );
    expect(unavailable).toContain('rendererStatus: "unavailable"');
    expect(unavailable).toContain('rendererBackend: "none"');
    expect(unavailable).toContain("sdkAvailable: false");
    expect(unavailable).toContain("sdkCoreVersion: 0");
    expect(unavailable).toContain("sdkFingerprintVerified: false");
    expect(unavailable).toContain('sdkMode: "none"');
    expect(unavailable).toContain("sdkReleaseTrustVerified: false");
    expect(unavailable).toContain("renderMissingCount: max(0, sourceCount)");
    for (const field of [
      "modelLoadedCount",
      "renderedSourceCount",
      "renderFailureCount",
      "renderAttemptCount",
      "renderSuccessCount",
      "renderedPixelCount",
      "poseAppliedSourceCount"
    ]) {
      expect(unavailable).toContain(`${field}: 0`);
    }

    expect(rendererStatuses).toEqual(["not-required", "unavailable"]);
    expect(rendererStatuses).not.toContain("ready");
    expect(rendererStatuses).not.toContain("success");
    expect(summary).toContain("fail-closed: Cubism SDK unavailable");
    expect(summary).toContain("no native Live2D render pass attempted");
    expect(summary).toContain("no Live2D pixels rendered");
  });
});
