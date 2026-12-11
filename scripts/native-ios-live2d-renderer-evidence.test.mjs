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
const pbxproj = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");
const policyFile = "LiveCasterLive2DRendererEvidencePolicy.swift";

// [Extension の辞書キー, BroadcastLive2DPoseSummary のプロパティ名](15 + 4 項目)
const rendererFields = [
  ["live2dRendererStatus", "rendererStatus"],
  ["live2dRendererBackend", "rendererBackend"],
  ["live2dSdkAvailable", "sdkAvailable"],
  ["live2dSdkCoreVersion", "sdkCoreVersion"],
  ["live2dSdkFingerprintVerified", "sdkFingerprintVerified"],
  ["live2dSdkMode", "sdkMode"],
  ["live2dSdkReleaseTrustVerified", "sdkReleaseTrustVerified"],
  ["live2dModelLoadedCount", "modelLoadedCount"],
  ["live2dRenderedSourceCount", "renderedSourceCount"],
  ["live2dRenderMissingCount", "renderMissingCount"],
  ["live2dRenderFailureCount", "renderFailureCount"],
  ["live2dRenderAttemptCount", "renderAttemptCount"],
  ["live2dRenderSuccessCount", "renderSuccessCount"],
  ["live2dRenderedPixelCount", "renderedPixelCount"],
  ["live2dPoseAppliedSourceCount", "poseAppliedSourceCount"],
  ["live2dRenderCoalescedRequestCount", "renderCoalescedRequestCount"],
  ["live2dLastRenderDurationMs", "lastRenderDurationMs"],
  ["live2dMaxRenderDurationMs", "maxRenderDurationMs"],
  ["live2dLastRenderFailureCode", "lastRenderFailureCode"]
];

describe("iOS Live2D renderer evidence contract", () => {
  it("I1a hostPassesThroughLive2DRendererEvidence", () => {
    expect(rendererFields).toHaveLength(19);
    for (const [externalName, summaryName] of rendererFields) {
      expect(compositionDictionary).toContain(
        `"${externalName}": live2dPoseSummary.${summaryName}`
      );
    }

    // nativeRuntimeMap は新しい方針の関数を、自分の stale 引数を渡して呼ぶ
    const call = hostRuntimeMap.match(
      /LiveCasterLive2DRendererEvidencePolicy\s*\.\s*compositionFields\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/u
    );
    expect(
      call !== null,
      "nativeRuntimeMap calls LiveCasterLive2DRendererEvidencePolicy.compositionFields("
    ).toBe(true);
    expect(call[1]).toMatch(/\bstale:\s*stale\s*(?:,|$)/u);

    // composition 節に 19 キーへの固定値の代入が残っていない。型を変換する既存の読み出しも使わない
    for (const [externalName] of rendererFields) {
      expect(
        hostComposition.match(
          new RegExp(
            `"${externalName}"\\s*:\\s*(?:"[^"]*"|true\\b|false\\b|-?\\d+|live2dSourceCount\\b|live2dRendererStatus\\b)`,
            "u"
          )
        )?.[0],
        `no literal assignment to ${externalName} in the host composition`
      ).toBeUndefined();
      expect(
        hostRuntimeMap.match(
          new RegExp(`sceneComposition\\.(?:stringValue|boolValue|intValue|doubleValue)\\(\\s*"${externalName}"`, "u")
        )?.[0],
        `${externalName} is not read through the coercing accessors`
      ).toBeUndefined();
    }

    expect(
      /let\s+live2dRendererStatus\s*=\s*live2dSourceCount\s*>\s*0\s*\?/u.test(bridge),
      "the fixed live2dRendererStatus expression is gone from LiveCasterBridge.swift"
    ).toBe(false);

    const sourcesPhases = Array.from(
      pbxproj.matchAll(/\/\* Sources \*\/ = \{\s*isa = PBXSourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/gu),
      (match) => match[1]
    );
    const host = sourcesPhases.find((files) => files.includes("LiveCasterSceneStore.swift in Sources"));
    const extension = sourcesPhases.find((files) => files.includes("SampleHandler.swift in Sources"));
    expect(host, "host Sources phase").toBeDefined();
    expect(extension, "Extension Sources phase").toBeDefined();
    expect(host.includes(`${policyFile} in Sources`), `${policyFile} is in the host Sources`).toBe(true);
    expect(extension.includes(policyFile), `${policyFile} is not in the Extension Sources`).toBe(false);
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
