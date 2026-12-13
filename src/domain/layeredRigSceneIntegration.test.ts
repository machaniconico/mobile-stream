import { describe, expect, it } from "vitest";
import { createAvatarRuntimeStateFromScene } from "./avatar";
import { normalizeNativeLayeredRigComposition } from "./layeredRigRuntime";
import { createNativeCompositionReport, type NativeCompositionIssue, type NativeCompositionReport } from "./nativeComposition";
import { createDefaultStudioProfile } from "./profiles";
import { createReadinessReport, type ReadinessIssue } from "./readiness";
import {
  createDefaultScene,
  createSource,
  defaultAvatarMotion,
  toAndroidRenderGraph,
  toRenderGraph,
  type LayeredRigSource,
  type RenderGraphRuntime,
  type SceneDocument,
  type SceneSource,
  type SourceKind,
  type Transform
} from "./scene";
import { createSceneCompositionFingerprint, createSceneCompositionSourcePayloadSummary } from "./sceneFingerprint";
import { createStreamDiagnostics } from "./streamDiagnostics";
import { initialStreamState, type StreamHealth } from "./streamState";
import { createStreamStartPreflightReport } from "./streamStartPreflight";
import { createSupportBundle, formatSupportBundle, serializeSupportBundle } from "./supportBundle";

// Acceptance tests for layered-rig scene integration (PR 5, R3, SPEC §7.4).

const ROOT = "/data/user/0/com.mobilelivecaster/files/layered-rig-packages";
const HASH = "0123456789abcdef".repeat(4);
const PACKAGE_ID = `rig-${HASH}`;
const NOW_MS = 1_700_000_000_000;

const createRig = (overrides: Partial<LayeredRigSource> = {}): LayeredRigSource => {
  const source = createSource("layered-rig");
  if (source.kind !== "layered-rig") {
    throw new Error(`createSource("layered-rig") returned kind ${source.kind}`);
  }
  return { ...source, packageId: PACKAGE_ID, packageHash: HASH, ...overrides };
};

const sceneWith = (sources: SceneSource[]): SceneDocument => ({ ...createDefaultScene(), sources });

const nativeReport = (scene: SceneDocument, layeredRigEnabled?: boolean): NativeCompositionReport =>
  layeredRigEnabled === undefined ? createNativeCompositionReport(scene) : createNativeCompositionReport(scene, { layeredRigEnabled });

const issuesWithCode = (report: NativeCompositionReport, code: string): NativeCompositionIssue[] =>
  report.issues.filter((issue) => issue.code === code);

const readiness = (scene: SceneDocument) => createReadinessReport(scene, createDefaultStudioProfile());

const readinessIssue = (scene: SceneDocument, code: string): ReadinessIssue | undefined =>
  readiness(scene).issues.find((issue) => issue.code === code);

const health = (): StreamHealth => ({ ...initialStreamState.health });

const supportBundleOf = (scene: SceneDocument) => {
  const profile = createDefaultStudioProfile();
  const report = createReadinessReport(scene, profile);
  const diagnostics = createStreamDiagnostics(scene, profile, report, { state: { status: "idle" }, health: health() });
  const preflight = createStreamStartPreflightReport({ readiness: report, streamStatus: "idle" });
  return createSupportBundle({ scene, profile, readiness: report, preflight, diagnostics });
};

const sourceKeyLiterals: Record<Exclude<SourceKind, "layered-rig">, string[]> = {
  screen: [
    "blendMode", "captureMode", "id", "kind", "locked", "name", "transform", "visible"
  ],
  pngtuber: [
    "avatarId", "blendMode", "blink", "expression", "id", "illustrationRig", "imageUri", "kind",
    "locked", "motion", "mouthOpen", "name", "transform", "visible"
  ],
  live2d: [
    "blendMode", "blink", "expression", "id", "kind", "locked", "modelId", "modelJsonUri", "motion",
    "mouthOpen", "name", "transform", "visible"
  ],
  vrm: [
    "blendMode", "blink", "expression", "id", "kind", "locked", "modelId", "modelUri", "motion",
    "mouthOpen", "name", "transform", "visible"
  ],
  image: [
    "blendMode", "id", "kind", "locked", "name", "transform", "uri", "visible"
  ],
  solid: [
    "blendMode", "color", "id", "kind", "locked", "name", "transform", "visible"
  ],
  text: [
    "activatedAtMs", "align", "backgroundColor", "backgroundOpacity", "blendMode", "color",
    "contentSource", "countdownTargetMs", "displayDurationMs", "fontSize", "id", "kind", "locked",
    "maxLines", "mode", "name", "outlineColor", "outlineWidth", "showCaptionSpeaker", "text",
    "timerCompleteText", "timerMode", "transform", "visibilityMode", "visible"
  ],
  chat: [
    "backgroundColor", "backgroundOpacity", "blendMode", "color", "fontSize", "id", "kind", "locked",
    "maxMessageLength", "maxMessages", "name", "redactUrls", "showAuthor", "transform", "visible"
  ]
};

const payloadKeyLiterals: Record<"screen" | "pngtuber" | "live2d" | "vrm" | "image" | "solid", string[]> = {
  screen: [
    "captureMode"
  ],
  pngtuber: [
    "avatarId", "blink", "bodyBounce", "bodyLean", "breathing", "depthTilt", "expression", "eyeSquint",
    "hairSway", "headPitch", "headRoll", "headX", "headY", "headYaw", "imageUri", "leftEyeSquint",
    "meshWarp", "mouthDeform", "mouthOpen", "rigDeformationMode", "rigEyeLineY", "rigFaceCenterX",
    "rigFaceCenterY", "rigFaceRange", "rigHairLineY", "rigLeftEyeX", "rigMeshColumns", "rigMeshRows",
    "rigMouthCenterX", "rigMouthLineY", "rigRightEyeX", "rigShoulderLineY", "rigSliceCount",
    "rightEyeSquint", "shoulderSway", "trackingConfidence"
  ],
  live2d: [
    "blink", "bodyBounce", "bodyLean", "breathing", "depthTilt", "expression", "eyeSquint", "hairSway",
    "headPitch", "headRoll", "headX", "headY", "headYaw", "live2dLookAtPitch", "live2dLookAtYaw",
    "live2dParamAngleX", "live2dParamAngleY", "live2dParamAngleZ", "live2dParamBodyAngleX",
    "live2dParamBodyAngleY", "live2dParamBreath", "live2dParamCheek", "live2dParamEyeLOpen",
    "live2dParamEyeROpen", "live2dParamMouthForm", "live2dParamMouthOpenY", "live2dRuntimePoseJson",
    "live2dRuntimeStatus", "meshWarp", "modelId", "modelJsonUri", "mouthDeform", "mouthOpen",
    "shoulderSway", "trackingConfidence"
  ],
  vrm: [
    "blink", "bodyBounce", "bodyLean", "breathing", "depthTilt", "expression", "eyeSquint", "hairSway",
    "headPitch", "headRoll", "headX", "headY", "headYaw", "meshWarp", "modelId", "modelUri",
    "mouthDeform", "mouthOpen", "shoulderSway", "trackingConfidence", "vrmLookAtPitch", "vrmLookAtYaw",
    "vrmRootOffsetX", "vrmRootOffsetY", "vrmRootOffsetZ", "vrmRuntimePoseJson", "vrmRuntimeStatus"
  ],
  image: [
    "uri"
  ],
  solid: [
    "color"
  ]
};

describe("layered-rig scene integration", () => {
  // T-D01
  it("reports a layered-rig overlay as preview-only while the flag is off", () => {
    const rig = createRig();
    const report = nativeReport(sceneWith([createSource("screen"), rig]));

    expect(report.coverage).toBe("preview-only-overlays");
    expect(report.unsupportedSourceKinds).toEqual(["layered-rig"]);
    expect(report.avatarSourceCount).toBe(1);
    expect(report.nativeOverlayCount).toBe(0);
    const issues = issuesWithCode(report, "native-compositor-layered-rig");
    expect(issues).toHaveLength(1);
    expect(issues[0].sourceId).toBe(rig.id);
    expect(issues[0].action.length).toBeGreaterThan(0);

    const explicitlyOff = nativeReport(sceneWith([createSource("screen"), rig]), false);
    expect(explicitlyOff).toEqual(report);
  });

  // T-D02
  it("counts a prepared layered-rig as a native overlay when enabled", () => {
    const report = nativeReport(sceneWith([createSource("screen"), createRig()]), true);

    expect(report.status).toBe("pass");
    expect(report.coverage).toBe("native-overlays");
    expect(report.nativeOverlayCount).toBe(1);
    expect(report.avatarSourceCount).toBe(1);
    expect(report.issues).toEqual([]);
  });

  // T-D03
  it("warns when an enabled layered-rig has no package", () => {
    const rig = createRig({ packageId: "", packageHash: "" });
    const report = nativeReport(sceneWith([createSource("screen"), rig]), true);

    const issues = issuesWithCode(report, "native-compositor-layered-rig-package-missing");
    expect(issues).toHaveLength(1);
    expect(issues[0].sourceId).toBe(rig.id);
    expect(issues[0].status).toBe("warn");
    expect(report.assetIssueCount).toBe(1);
    expect(report.fileBackedAssetIssueCount).toBe(0);
  });

  // T-D04
  it("warns for each layered-rig beyond the first", () => {
    const rigs = [createRig(), createRig(), createRig()];
    const report = nativeReport(sceneWith([createSource("screen"), ...rigs]), true);

    const issues = issuesWithCode(report, "native-compositor-layered-rig-source-limit");
    expect(issues).toHaveLength(2);
    expect(issues.map((issue) => issue.sourceId)).toEqual([rigs[1].id, rigs[2].id]);
    expect(issues.every((issue) => issue.status === "warn")).toBe(true);
    expect(report.fileBackedAssetIssueCount).toBe(0);
  });

  // T-D05
  it("warns once when a layered-rig shares the overlay with Live2D or VRM", () => {
    const code = "native-compositor-layered-rig-avatar-coexistence";
    const rig = createRig();

    for (const other of [createSource("live2d"), createSource("vrm")]) {
      const issues = issuesWithCode(nativeReport(sceneWith([createSource("screen"), rig, other]), true), code);
      expect(issues, other.kind).toHaveLength(1);
      expect(issues[0].sourceId).toBe(rig.id);
      expect(issues[0].status).toBe("warn");
    }

    const both = nativeReport(sceneWith([createSource("screen"), rig, createSource("live2d"), createSource("vrm")]), true);
    expect(issuesWithCode(both, code)).toHaveLength(1);

    const pngtuber = nativeReport(sceneWith([createSource("screen"), rig, createSource("pngtuber")]), true);
    expect(issuesWithCode(pngtuber, code)).toHaveLength(0);
  });

  // T-D06
  it("keeps a layered-rig below the screen preview-only", () => {
    const rig = createRig();
    const report = nativeReport(sceneWith([rig, createSource("screen")]), true);

    expect(report.nativeOverlayCount).toBe(0);
    const issues = issuesWithCode(report, "native-compositor-layered-rig");
    expect(issues).toHaveLength(1);
    expect(issues[0].sourceId).toBe(rig.id);
  });

  // T-D07
  it("returns identical reports for scenes without layered-rig", () => {
    const scenes = [
      createDefaultScene(),
      sceneWith([createSource("screen"), createSource("pngtuber"), createSource("live2d"), createSource("vrm")]),
      sceneWith([
        createSource("screen"),
        createSource("image"),
        createSource("solid"),
        createSource("text"),
        createSource("chat")
      ])
    ];

    for (const scene of scenes) {
      const baseline = createNativeCompositionReport(scene);
      expect(createNativeCompositionReport(scene, {})).toEqual(baseline);
      expect(createNativeCompositionReport(scene, { layeredRigEnabled: true })).toEqual(baseline);
    }
  });

  // T-D08
  it("adds readiness warnings for missing packages and extra rigs", () => {
    const missing = createRig({ packageId: "", packageHash: "" });
    const missingScene = sceneWith([createSource("screen"), missing]);
    const missingIssue = readinessIssue(missingScene, "scene-layered-rig-package-missing");
    expect(missingIssue).toMatchObject({ severity: "warning", field: "scene" });
    expect(readinessIssue(missingScene, "scene-layered-rig-source-limit")).toBeUndefined();

    const twoScene = sceneWith([createSource("screen"), createRig(), createRig()]);
    const limitIssue = readinessIssue(twoScene, "scene-layered-rig-source-limit");
    expect(limitIssue).toMatchObject({ severity: "warning", field: "scene" });
    expect(readinessIssue(twoScene, "scene-layered-rig-package-missing")).toBeUndefined();

    const hiddenScene = sceneWith([createSource("screen"), createRig({ packageId: "", packageHash: "", visible: false })]);
    expect(readinessIssue(hiddenScene, "scene-layered-rig-package-missing")).toBeUndefined();
    expect(readinessIssue(hiddenScene, "scene-layered-rig-source-limit")).toBeUndefined();
  });

  // T-D09
  it("treats a layered-rig as an avatar for overlay overlap warnings", () => {
    const code = "scene-chat-overlay-avatar-overlap-risk";
    const overlap: Transform = { ...createSource("pngtuber").transform, x: 0.5, y: 0.4, width: 0.3, height: 0.4 };
    const chat = { ...createSource("chat"), transform: overlap };

    const withRig = sceneWith([createSource("screen"), createRig({ transform: overlap }), chat]);
    const withPngtuber = sceneWith([createSource("screen"), { ...createSource("pngtuber"), transform: overlap }, chat]);

    expect(readinessIssue(withPngtuber, code)).toBeDefined();
    expect(readinessIssue(withRig, code) !== undefined).toBe(readinessIssue(withPngtuber, code) !== undefined);
  });

  // T-D10
  it("summarizes the layered-rig payload without ids or full hashes", () => {
    const rig = createRig({ breathingAmplitude: 0.6 });

    expect(createSceneCompositionSourcePayloadSummary(rig)).toStrictEqual({
      hasPackageId: true,
      packageHashPrefix: HASH.slice(0, 12),
      breathingAmplitude: 0.6
    });
    expect(createSceneCompositionSourcePayloadSummary(createRig({ packageId: "", packageHash: "" }))).toStrictEqual({
      hasPackageId: false,
      packageHashPrefix: "",
      breathingAmplitude: 1
    });
  });

  // T-D11
  it("keeps the composition fingerprint stable under pose changes", () => {
    const base = createRig();
    const baseline = createSceneCompositionFingerprint(sceneWith([base]));

    const posed = {
      ...base,
      mouthOpen: 0.7,
      blink: 0.5,
      blinkL: 0.2,
      motion: defaultAvatarMotion({ headYaw: 0.5, headPitch: -0.5 })
    };
    expect(createSceneCompositionFingerprint(sceneWith([posed]))).toBe(baseline);

    expect(createSceneCompositionFingerprint(sceneWith([{ ...base, packageHash: "b".repeat(64) }]))).not.toBe(baseline);
    expect(createSceneCompositionFingerprint(sceneWith([{ ...base, breathingAmplitude: 0.5 }]))).not.toBe(baseline);
  });

  // T-D12
  it("counts layered-rig sources in the support bundle without bumping the version", () => {
    const bundle = supportBundleOf(sceneWith([createSource("screen"), createRig()]));

    expect(bundle.scene.sourceCounts["layered-rig"]).toBe(1);
    expect(bundle.app.bundleVersion).toBe(64);
  });

  // T-D13
  it("never exports package ids, full hashes, or paths in the support bundle", () => {
    const scene = sceneWith([createSource("screen"), createRig()]);
    const bundle = supportBundleOf(scene);
    const androidNode = toAndroidRenderGraph(scene, { layeredRig: { enabled: true, androidPackagesRoot: ROOT } }).find(
      (node) => node.kind === "layered-rig"
    );
    expect(androidNode?.payload.packageDirectory).toBe(`${ROOT}/${PACKAGE_ID}`);

    for (const output of [serializeSupportBundle(bundle), formatSupportBundle(bundle)]) {
      expect(output).not.toContain(PACKAGE_ID);
      expect(output).not.toContain(HASH);
      expect(output).not.toContain("packageDirectory");
      expect(output).not.toContain("androidPackagesRoot");
      expect(output).not.toContain(ROOT);
    }
  });

  // T-D14
  it("derives the avatar runtime state from a layered-rig source", () => {
    const onlyRig = createAvatarRuntimeStateFromScene(sceneWith([createRig({ mouthOpen: 0.5, blink: 0.25 })]));
    expect(onlyRig.expression).toBe("neutral");
    expect(onlyRig.mouthOpen).toBe(0.5);
    expect(onlyRig.blink).toBe(0.25);

    const pngtuber = { ...createSource("pngtuber"), expression: "happy" as const, mouthOpen: 0.2, blink: 0.1 };
    const withoutRig = createAvatarRuntimeStateFromScene(sceneWith([pngtuber]));
    const withRig = createAvatarRuntimeStateFromScene(sceneWith([pngtuber, createRig({ mouthOpen: 0.9 })]));
    expect(withoutRig.expression).toBe("happy");
    expect(withRig).toEqual(withoutRig);
  });

  // T-D15
  it("normalizes native layered-rig status", () => {
    const valid = {
      layeredRigStatus: "ready",
      layeredRigFailureCode: "none",
      layeredRigMemoryTier: "normal",
      layeredRigSourceCount: 2,
      layeredRigIgnoredSourceCount: 1,
      layeredRigRenderedSourceCount: 1,
      layeredRigOutputEdge: 384,
      layeredRigPoseStale: true
    };

    expect(normalizeNativeLayeredRigComposition(valid)).toEqual({
      status: "ready",
      failureCode: "none",
      memoryTier: "normal",
      sourceCount: 2,
      ignoredSourceCount: 1,
      renderedSourceCount: 1,
      outputEdge: 384,
      poseStale: true
    });
    expect(
      normalizeNativeLayeredRigComposition({
        ...valid,
        layeredRigStatus: "failed",
        layeredRigFailureCode: "E_RIG_MEMORY_STOPPED",
        layeredRigMemoryTier: "stopped"
      })
    ).toMatchObject({ status: "failed", failureCode: "E_RIG_MEMORY_STOPPED", memoryTier: "stopped" });
    for (const tier of ["loads-suspended", "reduced"]) {
      expect(normalizeNativeLayeredRigComposition({ ...valid, layeredRigMemoryTier: tier })?.memoryTier).toBe(tier);
    }
    for (const status of ["not-required", "loading"]) {
      expect(normalizeNativeLayeredRigComposition({ ...valid, layeredRigStatus: status })?.status).toBe(status);
    }

    expect(normalizeNativeLayeredRigComposition({ ...valid, layeredRigStatus: "bogus" })).toMatchObject({
      status: "failed",
      failureCode: "E_RIG_UNKNOWN"
    });
    expect(normalizeNativeLayeredRigComposition({ ...valid, layeredRigFailureCode: "/var/x" })).toMatchObject({
      status: "ready",
      failureCode: "E_RIG_UNKNOWN"
    });
    expect(normalizeNativeLayeredRigComposition({ ...valid, layeredRigMemoryTier: "bogus" })?.memoryTier).toBe("unknown");

    const numeric = normalizeNativeLayeredRigComposition({
      ...valid,
      layeredRigSourceCount: -1,
      layeredRigIgnoredSourceCount: 1.5,
      layeredRigRenderedSourceCount: Number.NaN,
      layeredRigOutputEdge: Number.POSITIVE_INFINITY
    });
    expect(numeric).toMatchObject({ sourceCount: 0, ignoredSourceCount: 0, renderedSourceCount: 0, outputEdge: 0 });
    expect(normalizeNativeLayeredRigComposition({ ...valid, layeredRigSourceCount: "3" })?.sourceCount).toBe(0);

    expect(normalizeNativeLayeredRigComposition({})).toBeUndefined();
    expect(normalizeNativeLayeredRigComposition(null)).toBeUndefined();
    expect(normalizeNativeLayeredRigComposition({ ...valid, layeredRigStatus: 3 })).toBeUndefined();
  });

  // T-D16
  it("keeps the default field sets of legacy sources", () => {
    // Literals pinned from `main` scene.ts createSource (lines 1840-1940).
    for (const [kind, keys] of Object.entries(sourceKeyLiterals)) {
      expect(Object.keys(createSource(kind as Exclude<SourceKind, "layered-rig">)).sort(), kind).toEqual(keys);
    }
  });

  // T-D17
  it("keeps the render payload key sets of legacy sources", () => {
    // Literals pinned from `main` scene.ts sourcePayload (lines 2852-2976).
    const kinds = ["screen", "pngtuber", "live2d", "vrm", "image", "solid"] as const;
    const scene = sceneWith(kinds.map((kind) => createSource(kind)));
    const expectedCounts = { screen: 1, pngtuber: 36, live2d: 35, vrm: 27, image: 1, solid: 1 };

    for (const runtime of [
      { nowMs: NOW_MS },
      { nowMs: NOW_MS, layeredRig: { enabled: true, androidPackagesRoot: ROOT } }
    ] satisfies RenderGraphRuntime[]) {
      const graph = toRenderGraph(scene, runtime);
      expect(graph.map((node) => node.kind)).toEqual([...kinds]);
      for (const node of graph) {
        const keys = Object.keys(node.payload).sort();
        expect(keys, node.kind).toEqual(payloadKeyLiterals[node.kind as (typeof kinds)[number]]);
        expect(keys.length, node.kind).toBe(expectedCounts[node.kind as (typeof kinds)[number]]);
      }
    }

    const textAndChat = sceneWith([createSource("text"), createSource("chat")]);
    const plain: RenderGraphRuntime = { nowMs: NOW_MS };
    const flagged: RenderGraphRuntime = { nowMs: NOW_MS, layeredRig: { enabled: true, androidPackagesRoot: ROOT } };
    expect(toRenderGraph(textAndChat, flagged)).toEqual(toRenderGraph(textAndChat, plain));
    expect(toAndroidRenderGraph(textAndChat, flagged)).toEqual(toAndroidRenderGraph(textAndChat, plain));
  });
});
