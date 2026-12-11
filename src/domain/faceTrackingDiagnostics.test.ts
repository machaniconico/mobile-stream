import { describe, expect, it } from "vitest";
import type { NativeRuntimeComposition } from "./nativeRuntime";
import { createDefaultStudioProfile } from "./profiles";
import { createDefaultScene, createSource, updateSource } from "./scene";
import { createFaceTrackingDiagnostics } from "./faceTrackingDiagnostics";

const readyVrmComposition = (): NativeRuntimeComposition => ({
  status: "applied",
  appliedCount: 1,
  skippedCount: 0,
  skippedKinds: [],
  vrmSourceCount: 1,
  vrmPosePayloadCount: 1,
  vrmActivePoseCount: 1,
  vrmMissingPoseCount: 0,
  vrmModelUriCount: 1,
  vrmModelVersions: ["1.0"],
  vrmHumanoidBoneCount: 55,
  vrmExpressionCount: 8,
  vrmMeshPrimitiveCount: 4,
  vrmSkinnedMeshPrimitiveCount: 4,
  vrmSkinJointCount: 55,
  vrmPositionAccessorCount: 4,
  vrmVertexCount: 12_480,
  vrmIndexCount: 36_240,
  vrmBoundsAccessorCount: 4,
  vrmSkinningAttributePrimitiveCount: 4,
  vrmTrianglePrimitiveCount: 4,
  vrmUnsupportedPrimitiveModeCount: 0,
  vrmNormalAccessorCount: 4,
  vrmTexcoordAccessorCount: 4,
  vrmMorphTargetCount: 8,
  vrmMaterialCount: 3,
  vrmTextureCount: 3,
  vrmImageCount: 3,
  vrmUnsupportedImageMimeCount: 0,
  vrmTransparentMaterialCount: 1,
  vrmPoseBoneCount: 7,
  vrmPoseBoneAppliedCount: 7,
  vrmPoseBoneUnsupportedCount: 0,
  vrmPoseExpressionCount: 3,
  vrmPoseExpressionAppliedCount: 3,
  vrmPoseExpressionUnsupportedCount: 0,
  vrmRuntimeStatuses: ["active"],
  vrmRendererStatus: "ready",
  vrmRendererBackend: "metal-scene-kit",
  vrmModelLoadedCount: 1,
  vrmRenderedSourceCount: 1,
  vrmRenderMissingCount: 0,
  vrmRenderFailureCount: 0,
  message: "Native VRM renderer applied"
});

const readyLive2DComposition = (update: Partial<NativeRuntimeComposition> = {}): NativeRuntimeComposition => ({
  status: "applied",
  appliedCount: 1,
  skippedCount: 0,
  skippedKinds: [],
  live2dSourceCount: 1,
  live2dPosePayloadCount: 1,
  live2dActivePoseCount: 1,
  live2dMissingPoseCount: 0,
  live2dRuntimeStatuses: ["active"],
  live2dRendererStatus: "ready",
  live2dRendererBackend: "cubism-native-metal",
  live2dSdkAvailable: true,
  live2dSdkCoreVersion: 0x05030000,
  live2dSdkFingerprintVerified: true,
  live2dSdkMode: "release",
  live2dSdkReleaseTrustVerified: true,
  live2dModelLoadedCount: 1,
  live2dRenderedSourceCount: 1,
  live2dRenderMissingCount: 0,
  live2dRenderFailureCount: 0,
  live2dRenderAttemptCount: 120,
  live2dRenderSuccessCount: 120,
  live2dRenderedPixelCount: 921_600,
  live2dPoseAppliedSourceCount: 1,
  message: "Native Live2D renderer applied",
  ...update
});

const nativeCameraProfile = () => ({
  ...createDefaultStudioProfile(),
  faceTracking: {
    ...createDefaultStudioProfile().faceTracking,
    enabled: true,
    inputMode: "native-camera" as const
  }
});

const readyTrackingRuntime = () => ({
  status: "tracking" as const,
  yaw: 0.2,
  pitch: 0.1,
  roll: 0,
  mouthOpen: 0.4,
  blink: 0,
  smile: 0.4,
  browRaise: 0.2,
  confidence: 0.92,
  faceLandmarkConfidence: 0.81,
  expression: "neutral" as const,
  lastFrameAt: 1_000
});

const live2dOnlyScene = () =>
  updateSource(createDefaultScene(), "source-avatar", (source) => {
    const live2d = createSource("live2d");
    if (source.kind !== "pngtuber" || live2d.kind !== "live2d") {
      return source;
    }
    return {
      ...live2d,
      id: source.id,
      transform: source.transform,
      modelJsonUri: "file:///shared/hiyori/hiyori.model3.json",
      motion: { ...source.motion, headYaw: 0.22, mouthDeform: 0.31, confidence: 0.91 }
    };
  });

describe("face tracking diagnostics", () => {
  it("passes live2d-only tracking when the native cubism renderer proves release-trusted output", () => {
    const diagnostics = createFaceTrackingDiagnostics(live2dOnlyScene(), nativeCameraProfile(), readyTrackingRuntime(), {
      nativeRuntimeComposition: readyLive2DComposition(),
      platform: "ios"
    });

    expect(diagnostics.status).toBe("pass");
    expect(diagnostics.nativeLive2DRendererReady).toBe(true);
    expect(diagnostics.visiblePngTuberCount).toBe(0);
    expect(diagnostics.visibleVrmCount).toBe(0);
    expect(diagnostics.visibleLive2DCount).toBe(1);
  });

  it.each<[string, NativeRuntimeComposition | null, "ios" | "android" | null]>([
    ["no native composition", null, "ios"],
    ["a development SDK", readyLive2DComposition({ live2dSdkMode: "development" }), "ios"],
    ["missing release trust", readyLive2DComposition({ live2dSdkReleaseTrustVerified: false }), "ios"],
    ["a loading renderer", readyLive2DComposition({ live2dRendererStatus: "loading" }), "ios"],
    ["unsettled evidence", readyLive2DComposition({ live2dEvidenceVerdict: "unsettled" }), "ios"],
    ["a binding-only backend", readyLive2DComposition({ live2dRendererBackend: "cubism-native-metal-binding" }), "ios"],
    ["the other OS backend", readyLive2DComposition({ live2dRendererBackend: "cubism-native-opengles" }), "ios"],
    ["an unknown platform", readyLive2DComposition(), null]
  ])("warns for live2d-only tracking without release-trusted renderer proof (%s)", (_label, composition, platform) => {
    const scene = live2dOnlyScene();
    const baseline = createFaceTrackingDiagnostics(scene, nativeCameraProfile(), readyTrackingRuntime(), {
      nativeRuntimeComposition: readyLive2DComposition(),
      platform: "ios"
    });
    expect(baseline.nativeLive2DRendererReady).toBe(true);

    const diagnostics = createFaceTrackingDiagnostics(scene, nativeCameraProfile(), readyTrackingRuntime(), {
      nativeRuntimeComposition: composition,
      platform
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.nativeLive2DRendererReady).toBe(false);
    expect(diagnostics.summary).toContain("release-trusted native Cubism renderer proof");
  });

  it("warns when vrm is ready but a visible live2d source is not", () => {
    const vrm = createSource("vrm");
    if (vrm.kind !== "vrm") {
      throw new Error("Expected VRM source.");
    }
    const live2dScene = live2dOnlyScene();
    const scene = {
      ...live2dScene,
      sources: [
        ...live2dScene.sources,
        { ...vrm, id: "source-avatar-vrm", visible: true, modelUri: "file:///shared/avatar.vrm" }
      ]
    };
    const diagnosticsFor = (live2dTrust: boolean) =>
      createFaceTrackingDiagnostics(scene, nativeCameraProfile(), readyTrackingRuntime(), {
        nativeRuntimeComposition: {
          ...readyVrmComposition(),
          ...readyLive2DComposition({ live2dSdkReleaseTrustVerified: live2dTrust }),
          appliedCount: 2
        },
        platform: "ios"
      });

    const live2dNotReady = diagnosticsFor(false);
    const bothReady = diagnosticsFor(true);

    expect(live2dNotReady.nativeVrmRendererReady).toBe(true);
    expect(live2dNotReady.nativeLive2DRendererReady).toBe(false);
    expect(live2dNotReady.status).toBe("warn");
    expect(bothReady.nativeVrmRendererReady).toBe(true);
    expect(bothReady.nativeLive2DRendererReady).toBe(true);
    expect(bothReady.status).toBe("pass");
  });


  it("stays informational when face tracking is disabled", () => {
    const diagnostics = createFaceTrackingDiagnostics(createDefaultScene(), createDefaultStudioProfile());

    expect(diagnostics.status).toBe("info");
    expect(diagnostics.summary).toBe("Face tracking is disabled.");
  });

  it("warns when enabled tracking still uses simulated input", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "simulated" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber" ? { ...source, imageUri: "file:///shared/avatar.png" } : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile);

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.summary).toContain("simulated input");
    expect(diagnostics.preparedPngTuberCount).toBe(1);
  });

  it("passes when native camera tracking has a prepared PNGTuber and active runtime", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral" as const,
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("pass");
    expect(diagnostics.runtimeStatus).toBe("tracking");
    expect(diagnostics.runtimeAgeMs).toBeNull();
    expect(diagnostics.runtimeFresh).toBe(true);
    expect(diagnostics.activeMotionCount).toBe(1);
    expect(diagnostics.rigIssueCount).toBe(0);
    expect(diagnostics.rigQualityScore).toBe(100);
    expect(diagnostics.rigQualityGrade).toBe("ready");
    expect(diagnostics.rigPartSeparationScore).toBe(100);
    expect(diagnostics.rigDepthContinuityScore).toBe(100);
    expect(diagnostics.rigSemanticSegmentScore).toBe(100);
    expect(diagnostics.rigEyeMouthSegmentScore).toBe(100);
    expect(diagnostics.rigHighFidelityScore).toBe(100);
    expect(diagnostics.rigHighFidelityGrade).toBe("ready");
    expect(diagnostics.faceLandmarkConfidence).toBeCloseTo(0.81, 3);
    expect(diagnostics.faceLandmarkReady).toBe(true);
    expect(diagnostics.landmarkMotionScale).toBeCloseTo(0.886, 3);
    expect(diagnostics.faceControlScale).toBeCloseTo(0.886, 3);
  });

  it("passes for VRM-only avatar motion when native VRM renderer proof is ready", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const vrm = createSource("vrm");
    if (vrm.kind !== "vrm") {
      throw new Error("Expected VRM source.");
    }
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...vrm,
            id: source.id,
            transform: source.transform,
            modelUri: "file:///shared/avatar.vrm",
            motion: { ...source.motion, headYaw: 0.22, mouthDeform: 0.31, confidence: 0.91 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(
      scene,
      profile,
      {
        status: "tracking",
        yaw: 0.2,
        pitch: 0.1,
        roll: 0,
        mouthOpen: 0.4,
        blink: 0,
        smile: 0.4,
        browRaise: 0.2,
        confidence: 0.92,
        faceLandmarkConfidence: 0.81,
        expression: "neutral",
        lastFrameAt: 1_000
      },
      { nativeRuntimeComposition: readyVrmComposition() }
    );

    expect(diagnostics.status).toBe("pass");
    expect(diagnostics.visiblePngTuberCount).toBe(0);
    expect(diagnostics.visibleVrmCount).toBe(1);
    expect(diagnostics.nativeVrmRendererReady).toBe(true);
    expect(diagnostics.preparedPngTuberCount).toBe(0);
    expect(diagnostics.rigQualityScore).toBe(100);
    expect(diagnostics.rigQualityGrade).toBe("ready");
    expect(diagnostics.rigEyeMouthSegmentScore).toBe(100);
    expect(diagnostics.summary).toContain("native-rendered VRM/VRoid");
  });

  it("warns when native camera tracking has weak face landmark confidence", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.42,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.faceLandmarkReady).toBe(false);
    expect(diagnostics.summary).toContain("landmark confidence is 42%");
  });

  it("warns when prepared PNGTuber rig lines are not production-safe", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            illustrationRig: {
              ...source.illustrationRig,
              hairLineY: 0.42,
              eyeLineY: 0.34,
              mouthLineY: 0.38,
              shoulderLineY: 0.39,
              sliceCount: 12
            },
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.rigIssueCount).toBeGreaterThan(0);
    expect(diagnostics.rigQualityScore).toBeLessThan(90);
    expect(diagnostics.rigQualityGrade).not.toBe("ready");
    expect(diagnostics.summary).toContain("Still-image avatar rig needs review");
    expect(diagnostics.rigIssueSummary).toContain("Line order must stay hair < eyes < mouth < shoulders");
    expect(diagnostics.rigHighFidelityScore).toBeLessThan(90);
    expect(diagnostics.rigSemanticSegmentScore).toBeLessThan(90);
    expect(diagnostics.rigEyeMouthSegmentScore).toBeLessThan(90);
  });

  it("warns when a still-image rig cannot separate blink and mouth deformation like an IRIAM-style avatar", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            illustrationRig: {
              ...source.illustrationRig,
              hairLineY: 0.3,
              eyeLineY: 0.34,
              mouthLineY: 0.45,
              shoulderLineY: 0.64,
              sliceCount: 24
            },
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.rigIssueSummary).toContain("Eye and mouth lines need 12-34% vertical separation");
    expect(diagnostics.rigPartSeparationScore).toBeLessThan(90);
    expect(diagnostics.rigSemanticSegmentScore).toBeLessThan(90);
    expect(diagnostics.rigEyeMouthSegmentScore).toBeLessThan(90);
    expect(diagnostics.rigHighFidelityGrade).toBe("review");
  });

  it("warns when a production-safe still-image rig still has shallow pseudo-depth continuity", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            illustrationRig: {
              ...source.illustrationRig,
              faceCenterY: 0.415,
              faceRange: 0.254,
              hairLineY: 0.31,
              eyeLineY: 0.34,
              mouthLineY: 0.49,
              shoulderLineY: 0.63,
              sliceCount: 24
            },
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.summary).toContain("high-fidelity score");
    expect(diagnostics.rigIssueCount).toBe(0);
    expect(diagnostics.rigDepthContinuityScore).toBeLessThan(80);
    expect(diagnostics.rigHighFidelityGrade).toBe("review");
  });

  it("warns when semantic face/body segments are too compressed for single-image tracking", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            illustrationRig: {
              ...source.illustrationRig,
              faceCenterY: 0.45,
              faceRange: 0.23,
              hairLineY: 0.31,
              eyeLineY: 0.34,
              mouthLineY: 0.46,
              shoulderLineY: 0.58,
              sliceCount: 24
            },
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.rigSemanticSegmentScore).toBeLessThan(70);
    expect(diagnostics.rigEyeMouthSegmentScore).toBeLessThan(70);
    expect(diagnostics.rigIssueSummary).toContain("Semantic face, eye, mouth, and body regions");
    expect(diagnostics.rigIssueSummary).toContain("Eye and mouth part segments");
  });

  it("warns when a still-image rig lacks headroom for high-fidelity blink and hair motion", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            illustrationRig: {
              ...source.illustrationRig,
              hairLineY: 0.325,
              eyeLineY: 0.34,
              mouthLineY: 0.49,
              shoulderLineY: 0.64,
              sliceCount: 24
            },
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.rigQualityGrade).toBe("blocked");
    expect(diagnostics.rigIssueSummary).toContain("Hair line should leave 3-24% headroom");
  });

  it("warns when a still-image rig face center cannot support stable 2.5D rotation", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            illustrationRig: {
              ...source.illustrationRig,
              faceCenterY: 0.24,
              faceRange: 0.6,
              hairLineY: 0.29,
              eyeLineY: 0.34,
              mouthLineY: 0.49,
              shoulderLineY: 0.64,
              sliceCount: 24
            },
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.rigQualityScore).toBe(0);
    expect(diagnostics.rigSemanticSegmentScore).toBeLessThan(70);
    expect(diagnostics.rigEyeMouthSegmentScore).toBeLessThan(70);
    expect(diagnostics.rigIssueSummary).toContain("Face center should stay between the eye and mouth lines");
  });

  it("evaluates mesh and legacy slice topology without cross-mode penalties", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const runtime = {
      status: "tracking" as const,
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral" as const,
      lastFrameAt: 1_000
    };
    const diagnosticsFor = (overrides: Record<string, unknown>) =>
      createFaceTrackingDiagnostics(
        updateSource(createDefaultScene(), "source-avatar", (source) =>
          source.kind === "pngtuber"
            ? {
                ...source,
                imageUri: "file:///shared/avatar.png",
                illustrationRig: { ...source.illustrationRig, ...overrides },
                motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
              }
            : source
        ),
        profile,
        runtime
      );

    const productionMeshWithIrrelevantLegacyCount = diagnosticsFor({ sliceCount: 12 });
    const undersizedMesh = diagnosticsFor({ meshColumns: 4, meshRows: 8, sliceCount: 24 });
    const sparseLegacySlices = diagnosticsFor({ deformationMode: "slices-v1", sliceCount: 12 });

    expect(productionMeshWithIrrelevantLegacyCount.rigQualityGrade).toBe("ready");
    expect(productionMeshWithIrrelevantLegacyCount.rigIssueSummary).not.toContain("slices");
    expect(undersizedMesh.rigQualityGrade).toBe("review");
    expect(undersizedMesh.rigIssueSummary).toContain("mesh-v1 grid of at least 8 x 16 cells");
    expect(sparseLegacySlices.rigQualityGrade).toBe("blocked");
    expect(sparseLegacySlices.rigIssueSummary).toContain("at least 20 slices");
  });

  it("warns when the native camera runtime stops reporting fresh frames", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            imageUri: "file:///shared/avatar.png",
            motion: { ...source.motion, headYaw: 0.2, confidence: 0.92 }
          }
        : source
    );

    const diagnostics = createFaceTrackingDiagnostics(
      scene,
      profile,
      {
        status: "tracking",
        yaw: 0.2,
        pitch: 0.1,
        roll: 0,
        mouthOpen: 0.4,
        blink: 0,
        smile: 0.4,
        browRaise: 0.2,
        confidence: 0.92,
        expression: "neutral",
        lastFrameAt: 1_000
      },
      { now: 2_700 }
    );

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.runtimeAgeMs).toBe(1700);
    expect(diagnostics.runtimeFresh).toBe(false);
    expect(diagnostics.summary).toContain("runtime is stale");
  });

  it("warns when native tracking is active but no avatar motion is applied", () => {
    const profile = {
      ...createDefaultStudioProfile(),
      faceTracking: {
        ...createDefaultStudioProfile().faceTracking,
        enabled: true,
        inputMode: "native-camera" as const
      }
    };
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber" ? { ...source, imageUri: "file:///shared/avatar.png" } : source
    );

    const diagnostics = createFaceTrackingDiagnostics(scene, profile, {
      status: "tracking",
      yaw: 0.2,
      pitch: 0.1,
      roll: 0,
      mouthOpen: 0.4,
      blink: 0,
      smile: 0.4,
      browRaise: 0.2,
      confidence: 0.92,
      faceLandmarkConfidence: 0.81,
      expression: "neutral",
      lastFrameAt: 1_000
    });

    expect(diagnostics.status).toBe("warn");
    expect(diagnostics.activeMotionCount).toBe(0);
    expect(diagnostics.summary).toContain("no visible avatar source has applied motion");
  });
});
