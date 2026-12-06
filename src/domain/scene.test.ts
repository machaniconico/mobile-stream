import { describe, expect, it } from "vitest";
import {
  addSource,
  analyzeAvatarIllustrationAlphaMask,
  activateTimedTextSource,
  applyQuickTextOverlayDeckCue,
  applyQuickTextOverlayPreset,
  applyInferredAvatarIllustrationRig,
  applyTextOverlayPresetStyle,
  addSceneToCollection,
  activatePrivacyShieldScene,
  createAvatarIllustrationLandmarkAnalysisFromDetector,
  createAvatarIllustrationLandmarkAnalysisFromPixelFeatures,
  createDefaultSceneCollection,
  createDefaultScene,
  createLiveCaptionTextSource,
  createQuickTextOverlayDeck,
  createSceneFromTemplate,
  createSubtitleTextSource,
  createSource,
  createTextOverlayPresetSource,
  createTextOverlayRuntimeStatus,
  defaultQuickTextOverlayDeckInput,
  duplicateActiveScene,
  ensureLiveCaptionTextSource,
  formatTimerOverlayText,
  hideLiveCaptionTextSources,
  hideTextOverlays,
  inferAvatarIllustrationRig,
  manualTextOverlayPresets,
  normalizeQuickTextOverlayDeckInput,
  quickTextOverlayDurationPresets,
  quickTextOverlayPresetActions,
  normalizeSceneCollection,
  normalizeSceneDocument,
  placeLiveCaptionPreset,
  quickTextOverlayPresets,
  quickTextOverlayPresetGroups,
  pinQuickTextOverlayPreset,
  type QuickTextOverlayPresetId,
  queueQuickTextOverlayPreset,
  queueTimedTextOverlay,
  reorderSource,
  selectQuickTextOverlayPreset,
  selectActiveScene,
  selectLiveCaptionTextSource,
  setActiveScene,
  setLocked,
  setVisibility,
  selectAvatarIllustrationLandmarkAnalysis,
  showPersistentTextOverlay,
  showQuickTextOverlayPreset,
  showTimedTextOverlay,
  stripTransientSceneCollectionRuntime,
  stripTransientSceneRuntime,
  syncLiveCaptionTextSourceForSettings,
  toAndroidRenderGraph,
  toRenderGraph,
  updateQuickTextOverlayDeckInput,
  updateSource,
  updateSceneTransition,
  updateTransform
} from "./scene";

describe("scene document", () => {
  it("creates a default OBS-like render graph", () => {
    const scene = createDefaultScene();
    const graph = toRenderGraph(scene);

    expect(scene.sources).toHaveLength(6);
    expect(graph.map((node) => node.kind)).toEqual(["solid", "screen", "pngtuber", "text", "text", "chat"]);
    expect(graph.find((node) => node.id === "source-subtitle")?.payload).toMatchObject({
      mode: "subtitle",
      align: "center",
      backgroundOpacity: 0.46,
      outlineWidth: 5,
      maxLines: 2
    });
  });

  it("creates an OBS-like scene collection with live-switchable presets", () => {
    const collection = createDefaultSceneCollection();

    expect(collection.activeSceneId).toBe("scene-main");
    expect(collection.transition).toEqual({ kind: "fade", durationMs: 300 });
    expect(collection.scenes.map((scene) => scene.name)).toEqual(["Main Scene", "Starting Soon", "Break", "Privacy Shield"]);
    expect(selectActiveScene(collection).id).toBe("scene-main");
    expect(collection.scenes.find((scene) => scene.id === "scene-starting-soon")?.sources.map((source) => source.kind)).toEqual([
      "solid",
      "text",
      "pngtuber",
      "chat"
    ]);
    expect(collection.scenes.find((scene) => scene.id === "scene-privacy-shield")?.sources.map((source) => source.kind)).toEqual([
      "solid",
      "text"
    ]);
  });

  it("normalizes legacy single-scene persistence into a scene collection", () => {
    const scene = createDefaultScene();
    const collection = normalizeSceneCollection({
      ...scene,
      id: "legacy-scene",
      name: "Legacy"
    });

    expect(collection.activeSceneId).toBe("legacy-scene");
    expect(collection.transition).toEqual({ kind: "fade", durationMs: 300 });
    expect(collection.scenes).toHaveLength(1);
    expect(selectActiveScene(collection).name).toBe("Legacy");
  });

  it("normalizes and updates scene transition settings", () => {
    const collection = normalizeSceneCollection({
      version: 1,
      activeSceneId: "scene-main",
      transition: { kind: "invalid", durationMs: 99999 },
      scenes: [createDefaultScene()]
    });
    const updated = updateSceneTransition(collection, { kind: "cut", durationMs: -5 });

    expect(collection.transition).toEqual({ kind: "fade", durationMs: 2000 });
    expect(updated.transition).toEqual({ kind: "cut", durationMs: 0 });
    expect(selectActiveScene(updated).id).toBe("scene-main");
  });

  it("switches, adds, and duplicates active scenes without mutating the originals", () => {
    const collection = createDefaultSceneCollection();
    const switched = setActiveScene(collection, "scene-break");
    const withStartingScene = addSceneToCollection(switched, createSceneFromTemplate("starting-soon"));
    const duplicated = duplicateActiveScene(withStartingScene);

    expect(selectActiveScene(switched).name).toBe("Break");
    expect(withStartingScene.scenes).toHaveLength(5);
    expect(duplicated.scenes).toHaveLength(6);
    expect(selectActiveScene(duplicated).name).toBe("Starting Soon Copy");
    expect(duplicated.scenes.at(-1)?.sources[0]?.id).not.toBe(selectActiveScene(withStartingScene).sources[0]?.id);
    expect(collection.activeSceneId).toBe("scene-main");
  });

  it("duplicates active scenes from stripped runtime sources", () => {
    const nowMs = 1000;
    const sceneWithActiveText = showTimedTextOverlay(createDefaultScene(), {
      text: "Live now",
      nowMs,
      durationMs: 5000
    });
    const sceneWithQueuedText = queueTimedTextOverlay(sceneWithActiveText, {
      text: "Queued next",
      nowMs,
      durationMs: 5000
    });
    const sceneWithAvatarRuntime = updateSource(sceneWithQueuedText, "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            mouthOpen: 0.8,
            blink: 0.5,
            motion: { ...source.motion, headYaw: 0.4, confidence: 0.9 }
          }
        : source
    );
    const duplicated = duplicateActiveScene({
      version: 1,
      activeSceneId: sceneWithAvatarRuntime.id,
      transition: { kind: "fade", durationMs: 300 },
      scenes: [sceneWithAvatarRuntime]
    });
    const duplicate = selectActiveScene(duplicated);
    const duplicateAvatar = duplicate.sources.find((source) => source.kind === "pngtuber");

    expect(duplicate.sources.some((source) => source.kind === "text" && source.id.startsWith("source-queued-subtitle-"))).toBe(false);
    expect(duplicateAvatar).toMatchObject({
      mouthOpen: 0,
      blink: 0,
      motion: expect.objectContaining({ headYaw: 0, confidence: 0 })
    });
  });

  it("normalizes duplicate source ids within a scene before updates", () => {
    const first = { ...createSource("text"), id: "duplicate-source", text: "First" };
    const second = { ...createSource("text"), id: "duplicate-source", text: "Second" };
    const normalized = normalizeSceneDocument({
      ...createDefaultScene(),
      sources: [first, second]
    });
    const ids = normalized.sources.map((source) => source.id);
    const updated = updateSource(normalized, normalized.sources[0].id, (source) =>
      source.kind === "text" ? { ...source, text: "Changed" } : source
    );

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe("duplicate-source");
    expect(ids[1]).toBe("duplicate-source-2");
    expect(updated.sources.filter((source) => source.kind === "text" && source.text === "Changed")).toHaveLength(1);
    expect(updated.sources.find((source) => source.id === "duplicate-source-2")).toMatchObject({ text: "Second" });
  });

  it("activates or creates the privacy shield scene for emergency blackout use", () => {
    const collection = createDefaultSceneCollection();
    const activated = activatePrivacyShieldScene(collection);
    const legacyCollection = normalizeSceneCollection({
      version: 1,
      activeSceneId: "scene-main",
      scenes: [createDefaultScene()]
    });
    const created = activatePrivacyShieldScene(legacyCollection);

    expect(activated.activeSceneId).toBe("scene-privacy-shield");
    expect(selectActiveScene(activated).sources.map((source) => source.kind)).toEqual(["solid", "text"]);
    expect(created.activeSceneId).toBe("scene-privacy-shield");
    expect(created.scenes).toHaveLength(2);
  });

  it("adds, hides, locks, and reorders sources", () => {
    const scene = createDefaultScene();
    const text = createSource("text");
    const withText = addSource(scene, text);
    const hidden = setVisibility(withText, text.id, false);
    const locked = setLocked(hidden, text.id, true);
    const reordered = reorderSource(locked, text.id, -1);

    expect(locked.sources.find((source) => source.id === text.id)?.visible).toBe(false);
    expect(locked.sources.find((source) => source.id === text.id)?.locked).toBe(true);
    expect(reordered.sources.at(-2)?.id).toBe(text.id);
    expect(toRenderGraph(reordered).some((node) => node.id === text.id)).toBe(false);
  });

  it("clamps transforms to mobile-safe bounds", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();

    const updated = updateTransform(scene, avatar!.id, {
      x: 2,
      y: -1,
      width: 4,
      height: -3,
      opacity: 3,
      rotation: 240
    });

    const nextAvatar = updated.sources.find((source) => source.id === avatar!.id);
    expect(nextAvatar?.transform).toMatchObject({
      x: 1,
      y: 0,
      width: 1,
      height: 0,
      opacity: 1,
      rotation: 180
    });
  });

  it("builds render payloads for legacy avatar sources without motion or rig data", () => {
    const scene = createDefaultScene();
    const legacyScene = {
      ...scene,
      sources: scene.sources.map((source) => {
        if (source.kind !== "pngtuber") {
          return source;
        }
        const { illustrationRig: _illustrationRig, motion: _motion, ...legacyAvatar } = source;
        return legacyAvatar;
      })
    } as typeof scene;

    const avatarNode = toRenderGraph(legacyScene).find((node) => node.kind === "pngtuber");

    expect(avatarNode?.payload.trackingConfidence).toBe(0);
    expect(avatarNode?.payload.headYaw).toBe(0);
    expect(avatarNode?.payload.meshWarp).toBe(0);
    expect(avatarNode?.payload.eyeSquint).toBe(0);
    expect(avatarNode?.payload.leftEyeSquint).toBe(0);
    expect(avatarNode?.payload.rightEyeSquint).toBe(0);
    expect(avatarNode?.payload.rigDeformationMode).toBe("slices-v1");
    expect(avatarNode?.payload.rigMeshColumns).toBe(8);
    expect(avatarNode?.payload.rigMeshRows).toBe(16);
    expect(avatarNode?.payload.rigFaceCenterX).toBe(0.5);
    expect(avatarNode?.payload.rigFaceCenterY).toBe(0.39);
    expect(avatarNode?.payload.rigLeftEyeX).toBe(0.42);
    expect(avatarNode?.payload.rigRightEyeX).toBe(0.58);
    expect(avatarNode?.payload.rigMouthCenterX).toBe(0.5);
    expect(avatarNode?.payload.rigSliceCount).toBe(24);
    expect(avatarNode?.payload.imageUri).toBe("");
  });

  it("keeps persisted legacy illustration rigs on slices-v1 while new inferred rigs use mesh-v1", () => {
    const scene = createDefaultScene();
    const legacyScene = {
      ...scene,
      sources: scene.sources.map((source) => {
        if (source.kind !== "pngtuber") {
          return source;
        }
        const {
          deformationMode: _deformationMode,
          meshColumns: _meshColumns,
          meshRows: _meshRows,
          ...legacyRig
        } = source.illustrationRig;
        return { ...source, illustrationRig: legacyRig };
      })
    };
    const normalized = normalizeSceneDocument(legacyScene);
    const legacyAvatar = normalized.sources.find((source) => source.kind === "pngtuber");
    const missingRigScene = {
      ...scene,
      sources: scene.sources.map((source) => {
        if (source.kind !== "pngtuber") {
          return source;
        }
        const { illustrationRig: _illustrationRig, ...sourceWithoutRig } = source;
        return sourceWithoutRig;
      })
    };
    const inferredAvatar = normalizeSceneDocument(missingRigScene).sources.find((source) => source.kind === "pngtuber");
    const inferred = inferAvatarIllustrationRig();

    expect(legacyAvatar?.illustrationRig).toMatchObject({
      deformationMode: "slices-v1",
      meshColumns: 8,
      meshRows: 16
    });
    expect(inferredAvatar?.illustrationRig).toMatchObject({
      deformationMode: "slices-v1",
      meshColumns: 8,
      meshRows: 16,
      faceCenterY: 0.39
    });
    expect(inferred).toMatchObject({ deformationMode: "mesh-v1", meshColumns: 8, meshRows: 16 });
  });

  it("rounds and clamps persisted illustration mesh dimensions", () => {
    const scene = createDefaultScene();
    const persisted = {
      ...scene,
      sources: scene.sources.map((source) =>
        source.kind === "pngtuber"
          ? {
              ...source,
              illustrationRig: {
                ...source.illustrationRig,
                deformationMode: "mesh-v1",
                meshColumns: 99.6,
                meshRows: -4.2
              }
            }
          : source
      )
    };
    const avatar = normalizeSceneDocument(persisted).sources.find((source) => source.kind === "pngtuber");

    expect(avatar?.illustrationRig).toMatchObject({
      deformationMode: "mesh-v1",
      meshColumns: 16,
      meshRows: 8
    });
  });

  it("renders mesh grid and independent eye squint payload values", () => {
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            illustrationRig: { ...source.illustrationRig, deformationMode: "mesh-v1", meshColumns: 12, meshRows: 24 },
            motion: {
              ...source.motion,
              leftEyeSquint: 0.8,
              rightEyeSquint: 0.2,
              eyeSquint: 0.5
            }
          }
        : source
    );
    const payload = toRenderGraph(scene).find((node) => node.id === "source-avatar")?.payload;

    expect(payload).toMatchObject({
      rigDeformationMode: "mesh-v1",
      rigMeshColumns: 12,
      rigMeshRows: 24,
      leftEyeSquint: 0.8,
      rightEyeSquint: 0.2,
      eyeSquint: 0.5
    });
  });

  it("persists and renders Live2D model3 JSON URIs", () => {
    const live2d = createSource("live2d");
    if (live2d.kind !== "live2d") {
      throw new Error("Expected Live2D source.");
    }
    const { leftEyeSquint: _leftEyeSquint, rightEyeSquint: _rightEyeSquint, ...legacyLive2dMotion } = live2d.motion;
    const scene = addSource(createDefaultScene(), {
      ...live2d,
      modelId: "hiyori",
      modelJsonUri: " file:///models/hiyori/hiyori.model3.json\n",
      mouthOpen: 0.42,
      motion: {
        ...legacyLive2dMotion,
        headYaw: 0.5,
        headPitch: -0.25,
        eyeSquint: 0.6,
        mouthDeform: 0.72,
        confidence: 0.88
      }
    });
    const normalized = normalizeSceneDocument(scene);
    const live2dSource = normalized.sources.find((source) => source.kind === "live2d");
    const live2dNode = toRenderGraph(normalized).find((node) => node.kind === "live2d");

    expect(live2dSource).toMatchObject({
      modelId: "hiyori",
      modelJsonUri: "file:///models/hiyori/hiyori.model3.json",
      mouthOpen: 0.42
    });
    expect(live2dNode?.payload).toMatchObject({
      modelJsonUri: "file:///models/hiyori/hiyori.model3.json",
      trackingConfidence: 0.88,
      live2dRuntimeStatus: "active",
      live2dParamAngleX: 15,
      live2dParamAngleY: 5.5,
      live2dParamMouthOpenY: 0.72,
      live2dLookAtYaw: 0.5
    });
    expect(live2dSource?.motion).toMatchObject({ eyeSquint: 0.6, leftEyeSquint: 0.6, rightEyeSquint: 0.6 });
    expect(live2dNode?.payload).not.toHaveProperty("leftEyeSquint");
    expect(live2dNode?.payload).not.toHaveProperty("rightEyeSquint");
    expect(live2dNode?.payload).not.toHaveProperty("rigDeformationMode");
    expect(live2dNode?.payload).not.toHaveProperty("rigMeshColumns");
    expect(live2dNode?.payload).not.toHaveProperty("rigMeshRows");
    expect(JSON.parse(String(live2dNode?.payload.live2dRuntimePoseJson))).toMatchObject({
      status: "active",
      confidence: 0.88,
      parameters: {
        ParamAngleX: 15,
        ParamMouthOpenY: 0.72
      }
    });
  });

  it("persists and renders VRM model URIs for VRoid sources", () => {
    const vrm = createSource("vrm");
    if (vrm.kind !== "vrm") {
      throw new Error("Expected VRM source.");
    }
    const { leftEyeSquint: _leftEyeSquint, rightEyeSquint: _rightEyeSquint, ...legacyVrmMotion } = vrm.motion;
    const scene = addSource(createDefaultScene(), {
      ...vrm,
      modelId: "vroid-avatar",
      modelUri: " file:///models/vroid/avatar.vrm\n",
      mouthOpen: 0.42,
      motion: { ...legacyVrmMotion, headYaw: 0.31, eyeSquint: 0.6, confidence: 0.88 }
    });
    const normalized = normalizeSceneDocument(scene);
    const vrmSource = normalized.sources.find((source) => source.kind === "vrm");
    const vrmNode = toRenderGraph(normalized).find((node) => node.kind === "vrm");

    expect(vrmSource).toMatchObject({
      modelId: "vroid-avatar",
      modelUri: "file:///models/vroid/avatar.vrm",
      mouthOpen: 0.42
    });
    expect(vrmNode?.payload).toMatchObject({
      modelUri: "file:///models/vroid/avatar.vrm",
      headYaw: 0.31,
      trackingConfidence: 0.88,
      vrmRuntimeStatus: "active",
      vrmLookAtYaw: 0.31
    });
    expect(vrmSource?.motion).toMatchObject({ eyeSquint: 0.6, leftEyeSquint: 0.6, rightEyeSquint: 0.6 });
    expect(vrmNode?.payload).not.toHaveProperty("leftEyeSquint");
    expect(vrmNode?.payload).not.toHaveProperty("rightEyeSquint");
    expect(vrmNode?.payload).not.toHaveProperty("rigDeformationMode");
    expect(vrmNode?.payload).not.toHaveProperty("rigMeshColumns");
    expect(vrmNode?.payload).not.toHaveProperty("rigMeshRows");
    expect(JSON.parse(String(vrmNode?.payload.vrmRuntimePoseJson))).toMatchObject({
      status: "active",
      confidence: 0.88,
      expressions: {
        neutral: 0
      }
    });
  });

  it("infers still-image illustration rig landmarks from avatar framing", () => {
    const canvas = { width: 1920, height: 1080, fps: 30 };
    const bust = inferAvatarIllustrationRig({ canvas, transform: { width: 0.3, height: 0.42 } });
    const fullBody = inferAvatarIllustrationRig({ canvas, transform: { width: 0.18, height: 0.7 } });
    const closeUp = inferAvatarIllustrationRig({ canvas, transform: { width: 0.62, height: 0.24 } });

    expect(fullBody.faceCenterY).toBeLessThan(bust.faceCenterY);
    expect(fullBody.sliceCount).toBeGreaterThan(bust.sliceCount);
    expect(closeUp.faceRange).toBeGreaterThan(bust.faceRange);
    expect(closeUp.shoulderLineY).toBeGreaterThan(bust.shoulderLineY);
    expect(bust).toMatchObject({ deformationMode: "mesh-v1", meshColumns: 8, meshRows: 16 });
  });

  it("applies inferred illustration rig to selected PNGTuber sources", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();

    const reframed = updateTransform(scene, avatar!.id, { width: 0.18, height: 0.72 });
    const rigged = applyInferredAvatarIllustrationRig(reframed, avatar!.id, { mouthLineY: 0.42 });
    const riggedAvatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(riggedAvatar?.kind).toBe("pngtuber");
    expect(riggedAvatar?.illustrationRig).toMatchObject({
      faceCenterY: 0.32,
      shoulderLineY: 0.54,
      mouthLineY: 0.42,
      sliceCount: 24
    });
  });

  it("preserves manual deformation topology during auto rig unless explicitly overridden", () => {
    const scene = updateSource(createDefaultScene(), "source-avatar", (source) =>
      source.kind === "pngtuber"
        ? {
            ...source,
            illustrationRig: {
              ...source.illustrationRig,
              deformationMode: "slices-v1",
              meshColumns: 12,
              meshRows: 24,
              sliceCount: 28
            }
          }
        : source
    );

    const preserved = applyInferredAvatarIllustrationRig(scene, "source-avatar");
    const overridden = applyInferredAvatarIllustrationRig(preserved, "source-avatar", {
      deformationMode: "mesh-v1",
      meshColumns: 10,
      meshRows: 20,
      sliceCount: 30
    });
    const preservedAvatar = preserved.sources.find((source) => source.id === "source-avatar");
    const overriddenAvatar = overridden.sources.find((source) => source.id === "source-avatar");

    expect(preservedAvatar?.kind === "pngtuber" ? preservedAvatar.illustrationRig : null).toMatchObject({
      deformationMode: "slices-v1",
      meshColumns: 12,
      meshRows: 24,
      sliceCount: 28
    });
    expect(overriddenAvatar?.kind === "pngtuber" ? overriddenAvatar.illustrationRig : null).toMatchObject({
      deformationMode: "mesh-v1",
      meshColumns: 10,
      meshRows: 20,
      sliceCount: 30
    });
  });

  it("uses still-image aspect ratio when auto-rigging a selected PNGTuber source", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();

    const closeUpByFrame = updateTransform(scene, avatar!.id, { width: 0.58, height: 0.32 });
    const tallImageRigged = applyInferredAvatarIllustrationRig(closeUpByFrame, avatar!.id, {}, { imageAspectRatio: 0.52 });
    const riggedAvatar = tallImageRigged.sources.find((source) => source.kind === "pngtuber");

    expect(riggedAvatar?.kind).toBe("pngtuber");
    expect(riggedAvatar?.illustrationRig).toMatchObject({
      faceCenterY: 0.32,
      faceRange: 0.24,
      shoulderLineY: 0.54,
      sliceCount: 24
    });
  });

  it("uses alpha-mask foreground analysis when auto-rigging a padded still image", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();
    const width = 100;
    const height = 100;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 10; y < 96; y += 1) {
      for (let x = 38; x < 62; x += 1) {
        pixels[(y * width + x) * 4 + 3] = 255;
      }
    }

    const imageAnalysis = analyzeAvatarIllustrationAlphaMask({
      width,
      height,
      data: pixels,
      sampleStep: 1
    });
    const rigged = applyInferredAvatarIllustrationRig(scene, avatar!.id, {}, { imageAnalysis });
    const riggedAvatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(imageAnalysis?.foregroundBounds).toMatchObject({
      top: 0.1,
      bottom: 0.96
    });
    expect(riggedAvatar?.kind).toBe("pngtuber");
    expect(riggedAvatar?.illustrationRig.faceCenterY).toBeCloseTo(0.375, 2);
    expect(riggedAvatar?.illustrationRig.eyeLineY).toBeCloseTo(0.341, 2);
    expect(riggedAvatar?.illustrationRig.mouthLineY).toBeCloseTo(0.435, 2);
    expect(riggedAvatar?.illustrationRig.shoulderLineY).toBeCloseTo(0.564, 2);
    expect(riggedAvatar?.illustrationRig.sliceCount).toBe(24);
  });

  it("uses dark eye and mouth pixel features when auto-rigging a still illustration", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();
    const width = 100;
    const height = 100;
    const pixels = new Uint8ClampedArray(width * height * 4);
    const paint = (left: number, top: number, right: number, bottom: number, color: [number, number, number, number]) => {
      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) {
          const offset = (y * width + x) * 4;
          pixels[offset] = color[0];
          pixels[offset + 1] = color[1];
          pixels[offset + 2] = color[2];
          pixels[offset + 3] = color[3];
        }
      }
    };
    paint(24, 8, 76, 92, [238, 204, 184, 255]);
    paint(34, 32, 46, 34, [24, 20, 28, 255]);
    paint(54, 32, 66, 34, [24, 20, 28, 255]);
    paint(44, 52, 58, 54, [36, 18, 24, 255]);

    const imageAnalysis = analyzeAvatarIllustrationAlphaMask({
      width,
      height,
      data: pixels,
      sampleStep: 1
    });
    const landmarkAnalysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({
      width,
      height,
      data: pixels,
      foregroundBounds: imageAnalysis?.foregroundBounds ?? null,
      sampleStep: 1
    });
    const rigged = applyInferredAvatarIllustrationRig(scene, avatar!.id, {}, { imageAnalysis, landmarkAnalysis });
    const riggedAvatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(landmarkAnalysis?.confidence).toBeGreaterThan(0.65);
    expect(landmarkAnalysis?.leftEye?.x).toBeCloseTo(0.4, 2);
    expect(landmarkAnalysis?.leftEye?.y).toBeCloseTo(0.33, 2);
    expect(landmarkAnalysis?.rightEye?.x).toBeCloseTo(0.6, 2);
    expect(landmarkAnalysis?.rightEye?.y).toBeCloseTo(0.33, 2);
    expect(landmarkAnalysis?.mouthCenter?.x).toBeCloseTo(0.51, 2);
    expect(landmarkAnalysis?.mouthCenter?.y).toBeCloseTo(0.53, 2);
    expect(riggedAvatar?.kind).toBe("pngtuber");
    expect(riggedAvatar?.illustrationRig.leftEyeX).toBeCloseTo(0.4, 2);
    expect(riggedAvatar?.illustrationRig.rightEyeX).toBeCloseTo(0.6, 2);
    expect(riggedAvatar?.illustrationRig.mouthCenterX).toBeCloseTo(0.51, 2);
    expect(riggedAvatar?.illustrationRig.eyeLineY).toBeCloseTo(0.33, 2);
    expect(riggedAvatar?.illustrationRig.mouthLineY).toBeCloseTo(0.53, 2);
    expect(riggedAvatar?.illustrationRig.sliceCount).toBe(24);
  });

  it.each([true, false])("does not let a dark collar hide mouth evidence (mouth drawn: %s)", (drawMouth) => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const stroke = (x0: number, x1: number, y0: number, y1: number, luma: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          data.fill(luma, (y * width + x) * 4, (y * width + x) * 4 + 3);
        }
      }
    };
    stroke(30, 42, 31, 33, 20);
    stroke(58, 70, 31, 33, 20);
    stroke(15, 85, 73, 76, 12);
    stroke(14, 30, 49, 51, 35);
    if (drawMouth) stroke(46, 54, 47, 49, 90);

    const analysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({ width, height, data });
    if (drawMouth) {
      expect(analysis?.mouthCenter?.x).toBeCloseTo(0.5, 2);
      expect(analysis?.mouthCenter?.y).toBeCloseTo(0.48, 2);
      expect(analysis?.leftEye?.y).toBeCloseTo(0.32, 2);
    } else {
      expect(analysis).toBeNull();
    }
  });

  it("does not accept an off-axis stroke just beyond the original mouth gap limit", () => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const [y, start, end] of [[17, 30, 38], [17, 62, 70], [51, 15, 17]]) {
      for (let x = start; x < end; x++) {
        const offset = (y * width + x) * 4;
        data.fill(0, offset, offset + 3);
      }
    }
    expect(createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({ width, height, data })).toBeNull();
  });

  it.each(["face", 18, 20, 24, "flat", "transparent"])("requires localized eye evidence in a dark illustration (%s)", (pattern) => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4);
    const paint = (x0: number, x1: number, y0: number, y1: number, luma: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const offset = (y * width + x) * 4;
          data.fill(luma, offset, offset + 3);
          data[offset + 3] = 255;
        }
      }
    };
    paint(0, 100, 0, 100, 24);
    if (pattern !== "flat") {
      paint(32, 68, 18, 55, 110);
      paint(46, 54, 42, 43, 35);
      if (pattern === "face" || pattern === "transparent") {
        paint(40, 46, 28, 29, 20);
        paint(54, 60, 28, 29, 20);
      } else if (typeof pattern === "number") {
        paint(50 - pattern / 2, 50 + pattern / 2, 28, 29, 20);
      }
      if (pattern === "transparent") {
        for (let x = 32; x < 68; x++) data[(27 * width + x) * 4 + 3] = 0;
      }
    }
    const analysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({ width, height, data });
    if (pattern === "face") {
      expect(analysis?.leftEye?.x).toBeCloseTo(0.43, 2);
      expect(analysis?.rightEye?.x).toBeCloseTo(0.57, 2);
      expect(analysis?.mouthCenter?.x).toBeCloseTo(0.5, 2);
      expect(analysis?.mouthCenter?.y).toBeCloseTo(0.425, 2);
      expect(analysis?.confidence).toBeLessThanOrEqual(0.8);
    } else {
      expect(analysis).toBeNull();
    }
  });

  it.each(["pair", "one", "stripe"])("refines both eye anchors together when hair biases the broad eye line (%s)", (pattern) => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const stroke = (start: number, end: number, y: number) => {
      for (let x = start; x < end; x++) {
        const offset = (y * width + x) * 4;
        data.fill(20, offset, offset + 3);
      }
    };
    stroke(18, 32, 31);
    stroke(68, 82, 31);
    if (pattern === "stripe") stroke(37, 63, 31);
    else stroke(40, 45, 31);
    if (pattern === "pair") stroke(55, 60, 31);
    stroke(45, 55, 52);
    const analysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({ width, height, data });
    const [left, right] = pattern === "pair" ? [0.425, 0.575] : pattern === "one" ? [0.296, 0.75] : [0.339, 0.661];
    expect(analysis?.leftEye?.x).toBeCloseTo(left, 2);
    expect(analysis?.rightEye?.x).toBeCloseTo(right, 2);
    expect(analysis?.leftEye?.y).toBeCloseTo(0.315, 2);
    expect(analysis?.mouthCenter?.x).toBeCloseTo(0.5, 2);
  });

  it("keeps the broad eye anchors when the refined pair is off-center from the mouth", () => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const [y, start, end] of [[31, 18, 32], [31, 68, 82], [31, 40, 42], [31, 50, 52], [52, 45, 55]]) {
      for (let x = start; x < end; x++) {
        const offset = (y * width + x) * 4;
        data.fill(20, offset, offset + 3);
      }
    }
    const analysis = createAvatarIllustrationLandmarkAnalysisFromPixelFeatures({
      width, height, data, foregroundBounds: { left: 0.18, right: 0.82, top: 0, bottom: 1, width: 0.64, height: 1 }
    });
    expect(analysis?.leftEye?.x).toBeCloseTo(0.27, 2);
    expect(analysis?.rightEye?.x).toBeCloseTo(0.72, 2);
    expect(analysis?.mouthCenter?.x).toBeCloseTo(0.5, 2);
  });

  it("falls back to aspect geometry when alpha analysis only finds a full opaque canvas", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();
    const closeUpByFrame = updateTransform(scene, avatar!.id, { width: 0.62, height: 0.24 });
    const width = 80;
    const height = 80;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let index = 3; index < pixels.length; index += 4) {
      pixels[index] = 255;
    }

    const imageAnalysis = analyzeAvatarIllustrationAlphaMask({
      width,
      height,
      data: pixels,
      sampleStep: 1
    });
    const rigged = applyInferredAvatarIllustrationRig(closeUpByFrame, avatar!.id, {}, { imageAnalysis });
    const riggedAvatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(imageAnalysis?.foregroundBounds).toMatchObject({
      top: 0,
      bottom: 1
    });
    expect(riggedAvatar?.kind).toBe("pngtuber");
    expect(riggedAvatar?.illustrationRig).toMatchObject({
      faceCenterY: 0.46,
      faceRange: 0.48,
      shoulderLineY: 0.82,
      sliceCount: 24
    });
  });

  it("uses semantic face landmarks over alpha geometry when auto-rigging", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();
    const imageAnalysis = analyzeAvatarIllustrationAlphaMask({
      width: 100,
      height: 100,
      data: new Uint8ClampedArray(100 * 100 * 4).fill(255),
      sampleStep: 1
    });
    const rigged = applyInferredAvatarIllustrationRig(scene, avatar!.id, {}, {
      imageAnalysis,
      landmarkAnalysis: {
        confidence: 0.9,
        faceCenter: { x: 0.5, y: 0.4, confidence: 0.92 },
        leftEye: { x: 0.42, y: 0.31, confidence: 0.88 },
        rightEye: { x: 0.58, y: 0.33, confidence: 0.88 },
        mouthCenter: { x: 0.5, y: 0.49, confidence: 0.9 },
        hairLineY: 0.19,
        shoulderLineY: 0.68
      }
    });
    const riggedAvatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(riggedAvatar?.kind).toBe("pngtuber");
    expect(riggedAvatar?.illustrationRig.faceCenterX).toBeCloseTo(0.5, 3);
    expect(riggedAvatar?.illustrationRig.faceCenterY).toBeCloseTo(0.4, 3);
    expect(riggedAvatar?.illustrationRig.leftEyeX).toBeCloseTo(0.42, 3);
    expect(riggedAvatar?.illustrationRig.rightEyeX).toBeCloseTo(0.58, 3);
    expect(riggedAvatar?.illustrationRig.eyeLineY).toBeCloseTo(0.32, 3);
    expect(riggedAvatar?.illustrationRig.mouthCenterX).toBeCloseTo(0.5, 3);
    expect(riggedAvatar?.illustrationRig.mouthLineY).toBeCloseTo(0.49, 3);
    expect(riggedAvatar?.illustrationRig.hairLineY).toBeCloseTo(0.19, 3);
    expect(riggedAvatar?.illustrationRig.shoulderLineY).toBeCloseTo(0.68, 3);
    expect(riggedAvatar?.illustrationRig.faceRange).toBeCloseTo(0.345, 3);
    expect(riggedAvatar?.illustrationRig.sliceCount).toBe(24);
  });

  it("maps detector face landmarks into semantic auto-rig input", () => {
    const analysis = createAvatarIllustrationLandmarkAnalysisFromDetector({
      width: 200,
      height: 100,
      faces: [
        {
          boundingBox: { x: 60, y: 10, width: 80, height: 70 },
          confidence: 0.86,
          landmarks: [
            { type: "eye", locations: [{ x: 88, y: 36 }] },
            { type: "mouth", locations: [{ x: 100, y: 60 }], confidence: 0.9 },
            { type: "eye", locations: [{ x: 112, y: 38 }] }
          ]
        }
      ]
    });

    expect(analysis).not.toBeNull();
    expect(analysis?.source).toBe("semantic-detector");
    expect(analysis?.confidence).toBeCloseTo(0.86, 3);
    expect(analysis?.leftEye?.x).toBeCloseTo(0.44, 3);
    expect(analysis?.leftEye?.y).toBeCloseTo(0.36, 3);
    expect(analysis?.rightEye?.x).toBeCloseTo(0.56, 3);
    expect(analysis?.rightEye?.y).toBeCloseTo(0.38, 3);
    expect(analysis?.mouthCenter?.x).toBeCloseTo(0.5, 3);
    expect(analysis?.mouthCenter?.y).toBeCloseTo(0.6, 3);
    expect(analysis?.faceCenter?.y).toBeCloseTo(0.478, 3);
    expect(analysis?.hairLineY).toBe(0);
    expect(analysis?.shoulderLineY).toBe(1);
  });

  it("treats explicit detector eye and mouth landmarks as high-confidence rig input", () => {
    const analysis = createAvatarIllustrationLandmarkAnalysisFromDetector({
      width: 200,
      height: 100,
      faces: [
        {
          boundingBox: { x: 60, y: 10, width: 80, height: 70 },
          landmarks: [
            { type: "eye", locations: [{ x: 88, y: 36 }] },
            { type: "mouth", locations: [{ x: 100, y: 60 }] },
            { type: "eye", locations: [{ x: 112, y: 38 }] }
          ]
        }
      ]
    });

    expect(analysis?.confidence).toBeGreaterThanOrEqual(0.86);
    expect(analysis?.leftEye?.y).toBeCloseTo(0.36, 3);
    expect(analysis?.rightEye?.y).toBeCloseTo(0.38, 3);
    expect(analysis?.mouthCenter?.y).toBeCloseTo(0.6, 3);
  });

  it("normalizes anatomically labelled detector eyes into visual left-to-right rig anchors", () => {
    const scene = createDefaultScene();
    const analysis = createAvatarIllustrationLandmarkAnalysisFromDetector({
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
    });
    const rigged = applyInferredAvatarIllustrationRig(scene, "source-avatar", {}, { landmarkAnalysis: analysis });
    const avatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(analysis?.leftEye?.x).toBeCloseTo(0.38, 3);
    expect(analysis?.rightEye?.x).toBeCloseTo(0.62, 3);
    expect(avatar?.kind === "pngtuber" ? avatar.illustrationRig.leftEyeX : null).toBeCloseTo(0.38, 3);
    expect(avatar?.kind === "pngtuber" ? avatar.illustrationRig.rightEyeX : null).toBeCloseTo(0.62, 3);
  });

  it("mirrors a single semantic eye around the detected face center", () => {
    const analysis = createAvatarIllustrationLandmarkAnalysisFromDetector({
      width: 200,
      height: 100,
      faces: [
        {
          boundingBox: { x: 50, y: 10, width: 100, height: 80 },
          landmarks: [
            { type: "eye", locations: [{ x: 74, y: 36 }], confidence: 0.9 },
            { type: "mouth", locations: [{ x: 100, y: 64 }], confidence: 0.9 }
          ]
        }
      ]
    });

    expect(analysis?.leftEye?.x).toBeCloseTo(0.37, 3);
    expect(analysis?.rightEye?.x).toBeCloseTo(0.63, 3);
    expect(analysis?.rightEye?.confidence).toBeLessThan(analysis?.leftEye?.confidence ?? 0);
  });

  it("prefers confident semantic landmarks and otherwise keeps stronger pixel evidence", () => {
    const detector = { confidence: 0.84, source: "semantic-detector" as const };
    const weakDetector = { confidence: 0.7, source: "semantic-detector" as const };
    const pixel = { confidence: 0.8, source: "pixel-features" as const };

    expect(selectAvatarIllustrationLandmarkAnalysis(detector, pixel)).toBe(detector);
    expect(selectAvatarIllustrationLandmarkAnalysis(weakDetector, pixel)).toBe(pixel);
    expect(selectAvatarIllustrationLandmarkAnalysis(null, pixel)).toBe(pixel);
  });

  it("does not promote unusable detector landmarks above valid pixel evidence", () => {
    const detector = createAvatarIllustrationLandmarkAnalysisFromDetector({
      width: 100,
      height: 100,
      faces: [
        {
          boundingBox: { x: 20, y: 10, width: 60, height: 75 },
          confidence: 0.95,
          landmarks: [
            { type: "eye", confidence: 0.1, locations: [{ x: 38, y: 36 }] },
            { type: "eye", confidence: 0.1, locations: [{ x: 62, y: 36 }] },
            { type: "mouth", confidence: 0.1, locations: [{ x: 50, y: 62 }] }
          ]
        }
      ]
    });
    const pixel = { confidence: 0.8, source: "pixel-features" as const };

    expect(detector?.confidence).toBe(0.74);
    expect(selectAvatarIllustrationLandmarkAnalysis(detector, pixel)).toBe(pixel);
  });

  it("ignores detector landmarks outside normalized image coordinates", () => {
    const detector = createAvatarIllustrationLandmarkAnalysisFromDetector({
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
    });

    expect(detector?.confidence).toBe(0.74);
    expect(detector?.leftEye?.x).toBeCloseTo(0.404, 3);
    expect(detector?.rightEye?.x).toBeCloseTo(0.596, 3);
    expect(detector?.mouthCenter?.x).toBeCloseTo(0.5, 3);
  });

  it("keeps a detected face from using eye and mouth points elsewhere in the image", () => {
    const detector = createAvatarIllustrationLandmarkAnalysisFromDetector({
      width: 100,
      height: 100,
      faces: [{
        boundingBox: { x: 30, y: 20, width: 40, height: 50 },
        confidence: 0.95,
        landmarks: [
          { type: "eye", confidence: 0.95, locations: [{ x: 7, y: 34 }] },
          { type: "eye", confidence: 0.95, locations: [{ x: 94, y: 34 }] },
          { type: "mouth", confidence: 0.95, locations: [{ x: 90, y: 82 }] }
        ]
      }]
    });
    const pixel = {
      confidence: 0.8,
      source: "pixel-features" as const,
      leftEye: { x: 0.43, y: 0.38 },
      rightEye: { x: 0.57, y: 0.38 },
      mouthCenter: { x: 0.51, y: 0.55 }
    };

    expect(detector?.confidence).toBe(0.74);
    expect(detector?.mouthCenter?.x).toBeCloseTo(0.5);
    expect(selectAvatarIllustrationLandmarkAnalysis(detector, pixel)).toBe(pixel);
  });

  it("tolerates small face-box error but excludes distant samples before averaging", () => {
    const analysis = createAvatarIllustrationLandmarkAnalysisFromDetector({
      width: 100,
      height: 100,
      faces: [{
        boundingBox: { x: 30, y: 20, width: 40, height: 50 },
        landmarks: [
          { type: "eye", locations: [{ x: 28, y: 34 }, { x: 5, y: 90 }] },
          { type: "eye", locations: [{ x: 64, y: 36 }] },
          { type: "mouth", locations: [{ x: 50, y: 72 }, { x: 91, y: 50 }] }
        ]
      }]
    });

    expect(analysis?.leftEye).toMatchObject({ x: 0.28, y: 0.34 });
    expect(analysis?.rightEye).toMatchObject({ x: 0.64, y: 0.36 });
    expect(analysis?.mouthCenter).toMatchObject({ x: 0.5, y: 0.72 });
    expect(analysis?.confidence).toBeGreaterThanOrEqual(0.86);
  });

  it.each([[15, 30, 48], [15.1, 30.2, 48.32]])(
    "accepts a detector landmark at a face-box tolerance boundary (%s, %s, %s)",
    (x, width, edge) => {
      const analysis = createAvatarIllustrationLandmarkAnalysisFromDetector({
        width: 100,
        height: 100,
        faces: [{
          boundingBox: { x, y: 20, width, height: 50 },
          landmarks: [{ type: "mouth", locations: [{ x: edge, y: 50 }, { x: edge + 0.001, y: 50 }] }]
        }]
      });

      expect(analysis?.mouthCenter?.x).toBe(edge / 100);
    }
  );

  it("synthesizes conservative landmarks from a detector face box", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();
    const landmarkAnalysis = createAvatarIllustrationLandmarkAnalysisFromDetector({
      width: 200,
      height: 100,
      faces: [
        {
          boundingBox: { x: 50, y: 20, width: 100, height: 50 },
          confidence: 0.4
        }
      ]
    });
    const rigged = applyInferredAvatarIllustrationRig(scene, avatar!.id, {}, { landmarkAnalysis });
    const riggedAvatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(landmarkAnalysis?.confidence).toBeCloseTo(0.62, 3);
    expect(landmarkAnalysis?.leftEye?.y).toBeCloseTo(0.41, 3);
    expect(landmarkAnalysis?.rightEye?.y).toBeCloseTo(0.41, 3);
    expect(landmarkAnalysis?.mouthCenter?.y).toBeCloseTo(0.57, 3);
    expect(riggedAvatar?.kind).toBe("pngtuber");
    expect(riggedAvatar?.illustrationRig.eyeLineY).toBeCloseTo(0.41, 3);
    expect(riggedAvatar?.illustrationRig.mouthLineY).toBeCloseTo(0.57, 3);
    expect(riggedAvatar?.illustrationRig.sliceCount).toBe(24);
  });

  it("keeps landmark auto-rig output ordered when optional landmarks are noisy", () => {
    const scene = createDefaultScene();
    const avatar = scene.sources.find((source) => source.kind === "pngtuber");
    expect(avatar).toBeDefined();
    const rigged = applyInferredAvatarIllustrationRig(scene, avatar!.id, {}, {
      landmarkAnalysis: {
        confidence: 0.9,
        leftEye: { x: -12, y: 0.32, confidence: 0.88 },
        mouthCenter: { x: 12, y: 0.34, confidence: 0.9 },
        hairLineY: 0.4,
        shoulderLineY: 0.35
      }
    });
    const riggedAvatar = rigged.sources.find((source) => source.kind === "pngtuber");

    expect(riggedAvatar?.kind).toBe("pngtuber");
    const rig = riggedAvatar?.kind === "pngtuber" ? riggedAvatar.illustrationRig : null;
    expect(rig).not.toBeNull();
    expect(rig!.hairLineY).toBeLessThan(rig!.eyeLineY);
    expect(rig!.mouthLineY).toBeGreaterThan(rig!.eyeLineY);
    expect(rig!.shoulderLineY).toBeGreaterThan(rig!.mouthLineY);
    expect(rig!.mouthLineY - rig!.eyeLineY).toBeGreaterThan(0.1);
    expect(rig!.shoulderLineY - rig!.mouthLineY).toBeGreaterThanOrEqual(0.12);
  });

  it("builds transparent chat overlay payloads from runtime comments without persisting message text", () => {
    const scene = createDefaultScene();
    const graph = toRenderGraph(scene, {
      chatMessages: [
        { author: "macha", body: "  first   comment https://example.com/secret  ", source: "youtube" },
        { author: "viewer", body: "second\u202e comment", source: "twitch" }
      ]
    });

    const chatNode = graph.find((node) => node.kind === "chat");
    const persisted = stripTransientSceneRuntime(scene);
    const persistedChat = persisted.sources.find((source) => source.kind === "chat");

    expect(chatNode?.payload).toMatchObject({
      text: "macha: first comment [link]\nviewer: second comment",
      backgroundOpacity: 0,
      showAuthor: true,
      maxMessageLength: 160,
      redactUrls: true
    });
    expect(String(chatNode?.payload.messagesJson)).toContain("first comment");
    expect(String(chatNode?.payload.messagesJson)).not.toContain("example.com");
    expect(String(chatNode?.payload.messagesJson)).not.toContain("\u202e");
    expect(JSON.stringify(persistedChat)).not.toContain("first comment");
  });

  it("keeps pinned chat runtime messages first without persisting pinned text", () => {
    const scene = createDefaultScene();
    const graph = toRenderGraph(scene, {
      chatMessages: [
        { author: "pinned", body: "pin https://example.com/private", source: "youtube", pinned: true },
        { author: "viewer", body: "recent comment", source: "twitch" }
      ]
    });

    const chatNode = graph.find((node) => node.kind === "chat");
    const messages = JSON.parse(String(chatNode?.payload.messagesJson));
    const persisted = stripTransientSceneRuntime(scene);

    expect(chatNode?.payload.text).toBe("pinned: pin [link]\nviewer: recent comment");
    expect(messages[0]).toMatchObject({
      author: "pinned",
      body: "pin [link]",
      source: "youtube",
      pinned: true
    });
    expect(messages[1]).toMatchObject({
      author: "viewer",
      body: "recent comment",
      pinned: false
    });
    expect(JSON.stringify(persisted)).not.toContain("pin https://example.com/private");
    expect(JSON.stringify(persisted)).not.toContain("recent comment");
  });

  it("redacts sensitive runtime chat overlay payloads even when URL redaction is disabled", () => {
    const scene = updateSource(createDefaultScene(), "source-chat", (source) =>
      source.kind === "chat"
        ? {
            ...source,
            redactUrls: false
          }
        : source
    );
    const graph = toRenderGraph(scene, {
      chatMessages: [
        {
          author: "Bearer author-secret-token-12345",
          body:
            "Authorization: Bearer body-secret-token-12345 mobilelivecaster://oauth/youtube?code=oauth-code-secret&access_token=access-token-secret",
          source: "youtube"
        }
      ]
    });

    const chatNode = graph.find((node) => node.kind === "chat");
    const payloadText = String(chatNode?.payload.text);
    const messagesJson = String(chatNode?.payload.messagesJson);

    expect(payloadText).toContain("Bearer [redacted]: Authorization: Bearer [redacted]");
    expect(messagesJson).toContain("[oauth callback redacted]");
    expect(messagesJson).not.toContain("mobilelivecaster://oauth");
    expect(`${payloadText}\n${messagesJson}`).not.toContain("author-secret-token-12345");
    expect(`${payloadText}\n${messagesJson}`).not.toContain("body-secret-token-12345");
    expect(`${payloadText}\n${messagesJson}`).not.toContain("oauth-code-secret");
    expect(`${payloadText}\n${messagesJson}`).not.toContain("access-token-secret");
  });

  it.each([true, false])("applies the overlay URL policy to chat authors on both render graphs (redactUrls=%s)", (redactUrls) => {
    const scene = updateSource(createDefaultScene(), "source-chat", (source) =>
      source.kind === "chat" ? { ...source, redactUrls } : source
    );
    const raw = "Viewer example.org/room";
    const runtime = { chatMessages: [{ author: raw, body: "Hello!", pinned: true }] };
    const author = redactUrls ? "Viewer [link]" : raw;

    for (const graph of [toRenderGraph(scene, runtime), toAndroidRenderGraph(scene, runtime)]) {
      const payload = graph.find((node) => node.kind === "chat")?.payload;
      expect(payload?.text).toBe(`${author}: Hello!`);
      expect(JSON.parse(String(payload?.messagesJson))).toMatchObject([{ author, pinned: true }]);
    }
  });

  it("redacts contact details and protocol-less links from runtime chat overlay payloads", () => {
    const scene = createDefaultScene();
    const graph = toRenderGraph(scene, {
      chatMessages: [
        {
          author: "viewer@example.com",
          body: "visit www.example.com/private or example.org/room, call 090-1234-5678, join discord.gg/privateRoom",
          source: "youtube"
        }
      ]
    });

    const chatNode = graph.find((node) => node.kind === "chat");
    const payloadText = String(chatNode?.payload.text);
    const messagesJson = String(chatNode?.payload.messagesJson);
    const rendered = `${payloadText}\n${messagesJson}`;

    expect(payloadText).toContain("[email redacted]: visit [link] or [link], call [phone redacted], join [link]");
    expect(rendered).not.toContain("viewer@example.com");
    expect(rendered).not.toContain("www.example.com");
    expect(rendered).not.toContain("example.org");
    expect(rendered).not.toContain("090-1234-5678");
    expect(rendered).not.toContain("discord.gg/privateRoom");
  });

  it("renders manual text overlays with sanitized bounded lines", () => {
    const subtitle = {
      ...createSubtitleTextSource(),
      maxLines: 2,
      text:
        "Launch note Authorization: Bearer manual-caption-secret\n" +
        "Callback https://example.com/oauth?access_token=manual-access-secret\u202e visible\n" +
        "Dropped stream_key=manual-stream-secret"
    };
    const graph = toRenderGraph(addSource(createDefaultScene(), subtitle));
    const node = graph.find((item) => item.id === subtitle.id);
    const payloadText = String(node?.payload.text);

    expect(payloadText.split("\n")).toHaveLength(2);
    expect(payloadText).toContain("Authorization: Bearer [redacted]");
    expect(payloadText).toContain("access_token=[redacted]");
    expect(payloadText).not.toContain("\u202e");
    expect(payloadText).not.toContain("manual-caption-secret");
    expect(payloadText).not.toContain("manual-access-secret");
    expect(payloadText).not.toContain("manual-stream-secret");
  });

  it("keeps legacy text overlays renderable when maxLines is missing", () => {
    const legacyText = {
      ...createSubtitleTextSource(),
      text: "Legacy subtitle",
      maxLines: undefined as unknown as number
    };
    const graph = toRenderGraph(addSource(createDefaultScene(), legacyText));
    const node = graph.find((item) => item.id === legacyText.id);

    expect(node?.payload.text).toBe("Legacy subtitle");
  });

  it("renders timed text overlays only while the activated display window is active", () => {
    const nowMs = 120000;
    const text = {
      ...createTextOverlayPresetSource("notice"),
      id: "timed-notice",
      visibilityMode: "timed" as const,
      displayDurationMs: 5000,
      activatedAtMs: 0
    };
    const scene = addSource(createDefaultScene(), text);
    const inactiveGraph = toRenderGraph(scene, { nowMs });
    const activeScene = activateTimedTextSource(scene, text.id, nowMs);
    const futureGraph = toRenderGraph(activeScene, { nowMs: nowMs - 1000 });
    const activeGraph = toRenderGraph(activeScene, { nowMs: nowMs + 3000 });
    const expiredGraph = toRenderGraph(activeScene, { nowMs: nowMs + 6000 });
    const activeNode = activeGraph.find((node) => node.id === text.id);

    expect(inactiveGraph.some((node) => node.id === text.id)).toBe(false);
    expect(futureGraph.some((node) => node.id === text.id)).toBe(false);
    expect(activeNode?.payload).toMatchObject({
      visibilityMode: "timed",
      displayDurationMs: 5000,
      activatedAtMs: nowMs,
      remainingMs: 2000
    });
    expect(expiredGraph.some((node) => node.id === text.id)).toBe(false);
  });

  it("formats countdown and uptime timer overlay text at duration boundaries", () => {
    const nowMs = 1_000_000;
    const countdown = {
      ...createTextOverlayPresetSource("starting-soon-countdown"),
      text: "配信開始まで",
      countdownTargetMs: nowMs + 5 * 60 * 1000
    };
    const uptime = {
      ...createTextOverlayPresetSource("uptime-badge"),
      text: "経過",
      activatedAtMs: nowMs
    };

    expect(formatTimerOverlayText(nowMs, countdown)).toBe("配信開始まで 05:00");
    expect(formatTimerOverlayText(nowMs + 59 * 1000, countdown)).toBe("配信開始まで 04:01");
    expect(formatTimerOverlayText(nowMs + 60 * 1000, countdown)).toBe("配信開始まで 04:00");
    expect(formatTimerOverlayText(nowMs + 3_600_000, { ...countdown, countdownTargetMs: nowMs + 3_600_000 + 1000 })).toBe(
      "配信開始まで 00:01"
    );
    expect(formatTimerOverlayText(nowMs, uptime)).toBe("経過 00:00");
    expect(formatTimerOverlayText(nowMs + 60 * 1000, uptime)).toBe("経過 01:00");
    expect(formatTimerOverlayText(nowMs + 3_723_000, uptime)).toBe("経過 01:02:03");
  });

  it("switches completed countdown timers to editable complete text", () => {
    const nowMs = 2_000_000;
    const countdown = {
      ...createTextOverlayPresetSource("starting-soon-countdown"),
      countdownTargetMs: nowMs,
      timerCompleteText: "まもなく開始します"
    };

    expect(formatTimerOverlayText(nowMs, countdown)).toBe("まもなく開始します");
    expect(formatTimerOverlayText(nowMs + 1, countdown)).toBe("まもなく開始します");
  });

  it("renders timer text overlays through normal text payloads without persisting current values", () => {
    const nowMs = 10_000_000;
    const countdown = {
      ...createTextOverlayPresetSource("starting-soon-countdown"),
      id: "timer-countdown",
      text: "配信開始まで",
      countdownTargetMs: nowMs + 90_000,
      activatedAtMs: nowMs - 30_000
    };
    const uptime = {
      ...createTextOverlayPresetSource("uptime-badge"),
      id: "timer-uptime",
      text: "経過",
      activatedAtMs: nowMs - 65_000
    };
    const scene = addSource(addSource(createDefaultScene(), countdown), uptime);
    const graph = toRenderGraph(scene, {
      nowMs,
      streamStartedAtMs: nowMs - 3_723_000
    });
    const normalized = normalizeSceneDocument(JSON.parse(JSON.stringify(scene)));
    const persisted = stripTransientSceneRuntime(normalized);

    expect(graph.find((node) => node.id === "timer-countdown")?.payload).toMatchObject({
      text: "配信開始まで 01:30",
      timerMode: "countdown",
      countdownTargetMs: nowMs + 90_000
    });
    expect(graph.find((node) => node.id === "timer-uptime")?.payload).toMatchObject({
      text: "経過 01:02:03",
      timerMode: "uptime"
    });
    expect(persisted.sources.find((source) => source.id === "timer-countdown")).toMatchObject({
      kind: "text",
      timerMode: "countdown",
      countdownTargetMs: nowMs + 90_000,
      activatedAtMs: 0
    });
    expect(JSON.stringify(persisted)).not.toContain("01:30");
    expect(JSON.stringify(persisted)).not.toContain("01:02:03");
  });

  it("shows a quick timed subtitle without mutating existing subtitle sources", () => {
    const nowMs = 90000;
    const scene = createDefaultScene();
    const nextScene = showTimedTextOverlay(scene, {
      text: "  配信中の一時字幕  ",
      durationMs: 3200,
      nowMs
    });
    const quickSubtitle = nextScene.sources.find((source) => source.kind === "text" && source.name === "Quick Subtitle");
    const defaultSubtitle = nextScene.sources.find((source) => source.id === "source-subtitle");
    const graph = toRenderGraph(nextScene, { nowMs: nowMs + 1200 });
    const quickNode = graph.find((node) => node.id === quickSubtitle?.id);

    expect(defaultSubtitle).toMatchObject({
      text: "字幕テキスト",
      visibilityMode: "always"
    });
    expect(quickSubtitle).toMatchObject({
      kind: "text",
      mode: "subtitle",
      contentSource: "manual",
      text: "配信中の一時字幕",
      visibilityMode: "timed",
      displayDurationMs: 3200,
      activatedAtMs: nowMs
    });
    expect(quickNode?.payload).toMatchObject({
      text: "配信中の一時字幕",
      remainingMs: 2000
    });
    expect(toRenderGraph(nextScene, { nowMs: nowMs + 4000 }).some((node) => node.id === quickSubtitle?.id)).toBe(false);
  });

  it("exposes quick manual text display presets without live-caption runtime sources", () => {
    expect(manualTextOverlayPresets.map((preset) => preset.presetId)).toEqual([
      "subtitle",
      "lower-third",
      "notice",
      "ticker",
      "badge",
      "title",
      "starting-soon-countdown",
      "uptime-badge"
    ]);
  });

  it("exposes shared quick subtitle hold-time presets for web and mobile controls", () => {
    expect(quickTextOverlayDurationPresets).toEqual([
      { id: "short", label: "3s", durationMs: 3000 },
      { id: "standard", label: "5s", durationMs: 5000 },
      { id: "long", label: "8s", durationMs: 8000 },
      { id: "extended", label: "12s", durationMs: 12000 }
    ]);
  });

  it("applies selected quick text display presets to timed, queued, and pinned overlays", () => {
    const nowMs = 91000;
    const emptyScene = { ...createDefaultScene(), sources: [] };
    const timed = showTimedTextOverlay(emptyScene, {
      text: "中央通知",
      presetId: "notice",
      durationMs: 4000,
      nowMs
    });
    const queued = queueTimedTextOverlay(emptyScene, {
      text: "下部ニュース",
      presetId: "ticker",
      durationMs: 5000,
      nowMs
    });
    const pinned = showPersistentTextOverlay(emptyScene, {
      text: "LIVE",
      presetId: "badge",
      nowMs
    });

    expect(timed.sources.find((source) => source.kind === "text" && source.name === "Quick Subtitle")).toMatchObject({
      mode: "label",
      text: "中央通知",
      visibilityMode: "timed",
      transform: expect.objectContaining({ x: 0.18, y: 0.4 })
    });
    expect(queued.sources.find((source) => source.kind === "text" && source.name === "Queued Subtitle")).toMatchObject({
      mode: "ticker",
      text: "下部ニュース",
      transform: expect.objectContaining({ x: 0, width: 1 })
    });
    expect(pinned.sources.find((source) => source.kind === "text" && source.name === "Pinned Text")).toMatchObject({
      mode: "label",
      text: "LIVE",
      backgroundColor: "#dc2626",
      visibilityMode: "always"
    });
  });

  it("queues timed subtitles after the current timed text window", () => {
    const nowMs = 92000;
    const sceneWithActiveSubtitle = showTimedTextOverlay(createDefaultScene(), {
      text: "first subtitle",
      durationMs: 4000,
      nowMs
    });
    const queuedScene = queueTimedTextOverlay(sceneWithActiveSubtitle, {
      text: "second subtitle",
      durationMs: 3000,
      nowMs: nowMs + 1000
    });
    const quickSubtitle = queuedScene.sources.find((source) => source.kind === "text" && source.name === "Quick Subtitle");
    const queuedSubtitle = queuedScene.sources.find((source) => source.kind === "text" && source.name === "Queued Subtitle");
    const beforeQueuedGraph = toRenderGraph(queuedScene, { nowMs: nowMs + 3500 });
    const queuedGraph = toRenderGraph(queuedScene, { nowMs: nowMs + 5000 });
    const expiredGraph = toRenderGraph(queuedScene, { nowMs: nowMs + 7200 });
    const queuedNode = queuedGraph.find((node) => node.id === queuedSubtitle?.id);

    expect(queuedSubtitle).toMatchObject({
      kind: "text",
      name: "Queued Subtitle",
      text: "second subtitle",
      visibilityMode: "timed",
      displayDurationMs: 3000,
      activatedAtMs: nowMs + 4000
    });
    expect(beforeQueuedGraph.some((node) => node.id === quickSubtitle?.id)).toBe(true);
    expect(beforeQueuedGraph.some((node) => node.id === queuedSubtitle?.id)).toBe(false);
    expect(queuedGraph.some((node) => node.id === quickSubtitle?.id)).toBe(false);
    expect(queuedNode?.payload).toMatchObject({
      text: "second subtitle",
      remainingMs: 2000
    });
    expect(expiredGraph.some((node) => node.id === queuedSubtitle?.id)).toBe(false);
  });

  it("summarizes active, queued, pinned, and caption text overlays for live controls", () => {
    const nowMs = 94000;
    const emptyScene = { ...createDefaultScene(), sources: [] };
    const active = showTimedTextOverlay(emptyScene, {
      text: "first subtitle",
      durationMs: 5000,
      nowMs
    });
    const queued = queueTimedTextOverlay(active, {
      text: "second subtitle",
      durationMs: 3000,
      nowMs: nowMs + 500
    });
    const pinned = showPersistentTextOverlay(queued, {
      text: "pinned notice",
      presetId: "lower-third",
      nowMs
    });
    const captioned = addSource(pinned, createLiveCaptionTextSource());

    const duringFirst = createTextOverlayRuntimeStatus(captioned, {
      captions: [{ text: "caption cue", speaker: "host", timestampMs: nowMs }],
      captionsEnabled: true,
      nowMs: nowMs + 1000
    });
    const duringQueued = createTextOverlayRuntimeStatus(captioned, {
      captionsEnabled: true,
      nowMs: nowMs + 5600
    });
    const captionsDisabled = createTextOverlayRuntimeStatus(captioned, {
      captionsEnabled: false,
      nowMs: nowMs + 1000
    });

    expect(duringFirst).toMatchObject({
      sourceCount: 4,
      visibleSourceCount: 4,
      activeSourceCount: 3,
      activeManualSourceCount: 2,
      activeCaptionSourceCount: 1,
      timedSourceCount: 2,
      queuedSourceCount: 1,
      pinnedSourceCount: 1,
      remainingMs: 4000,
      previewText: "first subtitle",
      nextQueuedStartMs: nowMs + 5000,
      nextQueuedRemainingMs: 4000,
      queuedPreviewText: "second subtitle"
    });
    expect(duringFirst.nextExpirationMs).toBe(nowMs + 5000);
    expect(duringQueued).toMatchObject({
      activeManualSourceCount: 2,
      queuedSourceCount: 0,
      remainingMs: 2400,
      previewText: "second subtitle",
      nextQueuedStartMs: null,
      nextQueuedRemainingMs: 0,
      queuedPreviewText: ""
    });
    expect(captionsDisabled.activeCaptionSourceCount).toBe(0);
  });

  it("previews the latest active quick text instead of older pinned defaults", () => {
    const nowMs = 94600;
    const scene = showTimedTextOverlay(createDefaultScene(), {
      text: "fresh quick text",
      durationMs: 5000,
      nowMs
    });

    const status = createTextOverlayRuntimeStatus(scene, { nowMs: nowMs + 750 });

    expect(status.previewText).toBe("fresh quick text");
    expect(status.remainingMs).toBe(4250);
  });

  it("chains multiple queued subtitles and omits queued runtime text from persistence", () => {
    const nowMs = 93000;
    const first = showTimedTextOverlay(createDefaultScene(), {
      text: "first subtitle",
      durationMs: 2000,
      nowMs
    });
    const second = queueTimedTextOverlay(first, {
      text: "second subtitle",
      durationMs: 3000,
      nowMs: nowMs + 500
    });
    const third = queueTimedTextOverlay(second, {
      text: "third subtitle",
      durationMs: 4000,
      nowMs: nowMs + 1000
    });
    const queuedSubtitles = third.sources.flatMap((source) =>
      source.kind === "text" && source.name === "Queued Subtitle" ? [source] : []
    );
    const thirdNode = toRenderGraph(third, { nowMs: nowMs + 5600 }).find((node) => node.id === queuedSubtitles[1]?.id);
    const manuallyNamedQueuedText = {
      ...createTextOverlayPresetSource("notice"),
      id: "manual-queued-name",
      name: "Queued Subtitle",
      visibilityMode: "timed" as const,
      activatedAtMs: nowMs + 1200
    };
    const persisted = stripTransientSceneRuntime(addSource(third, manuallyNamedQueuedText));

    expect(queuedSubtitles.map((source) => source.activatedAtMs)).toEqual([nowMs + 2000, nowMs + 5000]);
    expect(thirdNode?.payload).toMatchObject({
      text: "third subtitle",
      remainingMs: 3400
    });
    expect(persisted.sources.some((source) => source.id.startsWith("source-queued-subtitle-"))).toBe(false);
    expect(persisted.sources.find((source) => source.id === "manual-queued-name")).toMatchObject({
      name: "Queued Subtitle",
      activatedAtMs: 0
    });
  });

  it("keeps repeated timed queue use from accumulating expired transient sources", () => {
    const initial = createDefaultScene();
    let scene = initial;
    for (let index = 0; index < 64; index++) {
      scene = queueTimedTextOverlay(scene, {
        text: `cue ${index}`,
        nowMs: 100000 + index * 3000,
        durationMs: 3000
      });
    }
    expect(scene.sources).toHaveLength(initial.sources.length + 1);
    expect(scene.sources.at(-1)).toMatchObject({ text: "cue 63" });
    expect(scene.sources.slice(0, -1)).toEqual(initial.sources);
  });

  it("reclaims only expired runtime queue entries and preserves scheduled program output", () => {
    const nowMs = 100000;
    const manual = {
      ...createTextOverlayPresetSource("notice"),
      id: "handmade-queued-label",
      name: "Queued Subtitle",
      visibilityMode: "timed" as const,
      activatedAtMs: nowMs - 10000
    };
    const start = addSource(createDefaultScene(), manual);
    const expired = queueTimedTextOverlay(start, { text: "past", nowMs, durationMs: 3000 });
    const active = queueTimedTextOverlay(expired, { text: "active", nowMs: nowMs + 100, durationMs: 3000 });
    const pending = queueTimedTextOverlay(active, { text: "pending", nowMs: nowMs + 200, durationMs: 3000 });
    const joined = "\u{1f469}\u200d\u{1f4bb}";
    const scene = queueTimedTextOverlay(pending, { text: joined, nowMs: nowMs + 4000, durationMs: 3000 });
    expect(scene.sources.some((source) => source.id === expired.sources.at(-1)?.id)).toBe(false);
    expect(scene.sources).toContainEqual(manual);
    expect(scene.sources).toContainEqual(active.sources.at(-1));
    expect(scene.sources).toContainEqual(pending.sources.at(-1));
    const added = scene.sources.at(-1);
    expect(added).toMatchObject({ activatedAtMs: nowMs + 9000, text: joined });
    for (const render of [toRenderGraph, toAndroidRenderGraph]) {
      expect(render(scene, { nowMs: nowMs + 8999 }).some((node) => node.id === added?.id)).toBe(false);
      expect(render(scene, { nowMs: nowMs + 9000 }).find((node) => node.id === added?.id)?.payload.text).toBe(joined);
    }
  });

  it("preserves deliberately retained queue sources and selected styling on a new reservation", () => {
    const nowMs = 100000;
    const initial = queueTimedTextOverlay(createDefaultScene(), { text: "selected", nowMs, durationMs: 3000 });
    const selected = initial.sources.at(-1)!;
    if (selected.kind !== "text") throw new Error("expected a queued text source");
    const protectedSources = [
      { ...selected, id: "source-queued-subtitle-locked", locked: true },
      { ...selected, id: "source-queued-subtitle-hidden", visible: false },
      { ...selected, id: "source-queued-subtitle-pinned", visibilityMode: "always" as const }
    ];
    const scene = { ...initial, sources: [...initial.sources, ...protectedSources] };
    const next = queueTimedTextOverlay(scene, { text: "next", nowMs: nowMs + 5000, sourceId: selected.id });
    expect(next.sources.slice(0, -1)).toEqual(scene.sources);
    expect(next.sources.at(-1)).toMatchObject({ text: "next", transform: selected.transform, activatedAtMs: nowMs + 5000 });
  });

  it("preserves a cue when adding another just before its display expires", () => {
    const first = queueTimedTextOverlay(createDefaultScene(), { text: "first", nowMs: 100000, durationMs: 3000 });
    const firstId = first.sources.at(-1)?.id;
    const beforeExpiry = 102999.5;
    const next = queueTimedTextOverlay(first, { text: "next", nowMs: beforeExpiry, durationMs: 3000 });
    const nextId = next.sources.at(-1)?.id;
    for (const render of [toRenderGraph, toAndroidRenderGraph]) {
      expect(render(first, { nowMs: beforeExpiry }).find((node) => node.id === firstId)?.payload.text).toBe("first");
      expect(render(next, { nowMs: beforeExpiry }).find((node) => node.id === firstId)?.payload.text).toBe("first");
      expect(render(next, { nowMs: 103000 }).find((node) => node.id === nextId)?.payload.text).toBe("next");
    }
    const atExpiry = queueTimedTextOverlay(first, { text: "next", nowMs: 103000, durationMs: 3000 });
    expect(atExpiry.sources.some((source) => source.id === firstId)).toBe(false);
  });

  it("reuses the quick subtitle source and redacts sensitive quick text in render output", () => {
    const nowMs = 100000;
    const sceneWithQuickSubtitle = showTimedTextOverlay(createDefaultScene(), {
      text: "first quick subtitle",
      durationMs: 5000,
      nowMs
    });
    const quickSubtitle = sceneWithQuickSubtitle.sources.find(
      (source) => source.kind === "text" && source.name === "Quick Subtitle"
    );
    const updated = showTimedTextOverlay(sceneWithQuickSubtitle, {
      text:
        "Authorization: Bearer quick-caption-secret-12345\n" +
        "callback mobilelivecaster://oauth/youtube?access_token=quick-access-secret",
      durationMs: 7000,
      nowMs: nowMs + 500
    });
    const updatedQuickSubtitles = updated.sources.filter((source) => source.kind === "text" && source.name === "Quick Subtitle");
    const graph = toRenderGraph(updated, { nowMs: nowMs + 600 });
    const quickNode = graph.find((node) => node.id === quickSubtitle?.id);
    const payloadText = String(quickNode?.payload.text);

    expect(updatedQuickSubtitles).toHaveLength(1);
    expect(updatedQuickSubtitles[0]).toMatchObject({
      id: quickSubtitle?.id,
      displayDurationMs: 7000,
      activatedAtMs: nowMs + 500
    });
    expect(payloadText).toContain("Authorization: Bearer [redacted]");
    expect(payloadText).toContain("[oauth callback redacted]");
    expect(payloadText).not.toContain("mobilelivecaster://oauth");
    expect(payloadText).not.toContain("quick-caption-secret-12345");
    expect(payloadText).not.toContain("quick-access-secret");
  });

  it.each([
    ["timed", showTimedTextOverlay],
    ["queued", queueTimedTextOverlay],
    ["pinned", showPersistentTextOverlay]
  ] as const)("keeps joined emoji intact in %s manual text and both render graphs", (_mode, showText) => {
    const nowMs = 100000;
    const joined = "\u{1f469}\u200d\u{1f4bb}";
    const expected = "\u914d\u4fe1 " + joined + " go live";
    const original = createDefaultScene();
    const scene = showText(original, {
      text: "\u914d\u4fe1 " + joined + " go\u200dlive\u202e",
      nowMs
    });
    const source = scene.sources.find((item) => !original.sources.some((old) => old.id === item.id));
    expect(source).toMatchObject({ kind: "text", text: expected });
    for (const graph of [toRenderGraph(scene, { nowMs }), toAndroidRenderGraph(scene, { nowMs })]) {
      expect(graph.find((node) => node.id === source?.id)?.payload.text).toBe(expected);
    }
  });

  it("shows one-tap quick text presets as timed program overlays", () => {
    const nowMs = 104000;
    const nextScene = showQuickTextOverlayPreset(createDefaultScene(), "please-wait", { nowMs });
    const preset = selectQuickTextOverlayPreset("please-wait");
    const quickSubtitle = nextScene.sources.find((source) => source.kind === "text" && source.name === "Quick Subtitle");
    const graph = toRenderGraph(nextScene, { nowMs: nowMs + 1500 });
    const quickNode = graph.find((node) => node.id === quickSubtitle?.id);

    expect(quickTextOverlayPresets.map((item) => item.id)).toContain("please-wait");
    expect(preset).toMatchObject({
      category: "notice",
      label: "少し待って",
      text: "少しお待ちください",
      presetId: "notice",
      durationMs: 7000
    });
    expect(quickSubtitle).toMatchObject({
      kind: "text",
      name: "Quick Subtitle",
      text: "少しお待ちください",
      mode: "label",
      visibilityMode: "timed",
      displayDurationMs: 7000,
      activatedAtMs: nowMs
    });
    expect(quickNode?.payload).toMatchObject({
      text: "少しお待ちください",
      remainingMs: 5500
    });
  });

  it("queues and pins quick text presets for scripted subtitle operation", () => {
    const nowMs = 104500;
    const scene = showQuickTextOverlayPreset(createDefaultScene(), "welcome", { nowMs, durationMs: 3000 });
    const queued = queueQuickTextOverlayPreset(scene, "ending-soon", { nowMs: nowMs + 500, durationMs: 8000 });
    const pinned = pinQuickTextOverlayPreset(queued, "stream-trouble", { nowMs: nowMs + 1000 });
    const queuedSource = pinned.sources.find((source) => source.kind === "text" && source.name === "Queued Subtitle");
    const pinnedSource = pinned.sources.find((source) => source.kind === "text" && source.name === "Pinned Text");

    expect(quickTextOverlayPresetActions.map((option) => option.action)).toEqual(["show", "queue", "pin"]);
    expect(queuedSource).toMatchObject({
      text: "まもなく配信を終了します",
      mode: "label",
      visibilityMode: "timed",
      displayDurationMs: 8000,
      activatedAtMs: nowMs + 3000
    });
    expect(pinnedSource).toMatchObject({
      text: "配信が不安定なため調整中です",
      mode: "label",
      visibilityMode: "always",
      activatedAtMs: nowMs + 1000
    });
    expect(toRenderGraph(pinned, { nowMs: nowMs + 3400 }).find((node) => node.id === queuedSource?.id)?.payload).toMatchObject({
      text: "まもなく配信を終了します",
      remainingMs: 7600
    });
  });

  it("applies quick text preset actions through a shared action API", () => {
    const nowMs = 105000;
    const shown = applyQuickTextOverlayPreset(createDefaultScene(), "mic-check", "show", { nowMs });
    const queued = applyQuickTextOverlayPreset(shown, "please-wait", "queue", { nowMs: nowMs + 500 });
    const pinned = applyQuickTextOverlayPreset(queued, "spoiler-alert", "pin", { nowMs: nowMs + 1000 });

    expect(shown.sources.find((source) => source.kind === "text" && source.name === "Quick Subtitle")).toMatchObject({
      text: "マイク音量を確認中です",
      displayDurationMs: 6000
    });
    expect(queued.sources.find((source) => source.kind === "text" && source.name === "Queued Subtitle")).toMatchObject({
      text: "少しお待ちください",
      displayDurationMs: 7000,
      activatedAtMs: nowMs + 6000
    });
    expect(pinned.sources.find((source) => source.kind === "text" && source.name === "Pinned Text")).toMatchObject({
      text: "ここからネタバレ注意",
      backgroundColor: "#dc2626",
      visibilityMode: "always"
    });
    expect(applyQuickTextOverlayPreset(pinned, "missing" as QuickTextOverlayPresetId, "show")).toBe(pinned);
  });

  it("builds custom quick text decks from multiline subtitle scripts", () => {
    const defaultDeck = createQuickTextOverlayDeck(defaultQuickTextOverlayDeckInput);
    const deck = createQuickTextOverlayDeck(
      [
        "[notice] 少しお待ちください",
        "[badge] ネタバレ注意",
        "[unknown] フォールバック表示",
        "Authorization: Bearer deck-secret-12345"
      ].join("\n"),
      {
        defaultPresetId: "ticker",
        defaultDurationMs: 9500,
        maxCueCount: 4
      }
    );

    expect(defaultDeck).toHaveLength(5);
    expect(defaultDeck[0]).toMatchObject({
      label: "初見さん歓迎です",
      text: "初見さん歓迎です",
      presetId: "subtitle"
    });
    expect(deck).toHaveLength(4);
    expect(deck[0]).toMatchObject({
      label: "少しお待ちください",
      text: "少しお待ちください",
      presetId: "notice",
      durationMs: 9500
    });
    expect(deck[1]).toMatchObject({
      label: "ネタバレ注意",
      presetId: "badge"
    });
    expect(deck[2]).toMatchObject({
      text: "フォールバック表示",
      presetId: "ticker"
    });
    expect(deck[3]?.text).toContain("Authorization: Bearer [redacted]");
    expect(deck[3]?.text).not.toContain("deck-secret-12345");
  });

  it("persists custom quick text deck input with the scene document", () => {
    const scene = updateQuickTextOverlayDeckInput(
      createDefaultScene(),
      [
        "[subtitle] 保存される字幕",
        "   ",
        "[notice] Authorization: Bearer saved-deck-secret-12345",
        "[badge] Q&A"
      ].join("\n")
    );
    const normalized = normalizeSceneDocument(JSON.parse(JSON.stringify(scene)));
    const persisted = stripTransientSceneRuntime(normalized);
    const deck = createQuickTextOverlayDeck(persisted.quickTextOverlayDeckInput ?? "");

    expect(persisted.quickTextOverlayDeckInput).toBe(
      "[subtitle] 保存される字幕\n[notice] Authorization: Bearer [redacted]\n[badge] Q&A"
    );
    expect(JSON.stringify(persisted)).not.toContain("saved-deck-secret-12345");
    expect(deck.map((cue) => cue.text)).toEqual(["保存される字幕", "Authorization: Bearer [redacted]", "Q&A"]);
  });

  it("normalizes legacy scenes with the default quick text deck", () => {
    const legacy = createDefaultScene();
    const { quickTextOverlayDeckInput: _deck, ...withoutDeck } = legacy;
    const normalized = normalizeSceneDocument(withoutDeck);

    expect(normalized.quickTextOverlayDeckInput).toBe(defaultQuickTextOverlayDeckInput);
    expect(normalizeQuickTextOverlayDeckInput(" \n[subtitle] 1\n[notice] 2\n")).toBe("[subtitle] 1\n[notice] 2");
  });

  it("preserves a joined emoji through deck storage, button label and program output", () => {
    const text = "\u914d\u4fe1 \u{1f469}\u200d\u{1f4bb}";
    const input = "[notice] " + text;
    const edited = updateQuickTextOverlayDeckInput(createDefaultScene(), input);
    const restored = normalizeSceneDocument(JSON.parse(JSON.stringify(edited)));
    expect(restored.quickTextOverlayDeckInput).toBe(input);
    const [cue] = createQuickTextOverlayDeck(restored.quickTextOverlayDeckInput ?? "");
    expect(cue).toMatchObject({ label: text, text, presetId: "notice" });
    const nowMs = 100000;
    const shown = applyQuickTextOverlayDeckCue(restored, cue!, "show", { nowMs });
    for (const graph of [toRenderGraph(shown, { nowMs }), toAndroidRenderGraph(shown, { nowMs })]) {
      expect(graph.some((node) => node.payload.text === text)).toBe(true);
    }
  });

  it("does not cut a joined emoji at the overall deck input limit", () => {
    const joined = "\u{1f469}\u200d\u{1f4bb}";
    const prefix = "a".repeat(1197);
    expect(normalizeQuickTextOverlayDeckInput(prefix + joined + "tail")).toBe(prefix);
    expect(normalizeQuickTextOverlayDeckInput(prefix + "aa\n" + joined)).toBe(prefix + "aa");
  });

  it("does not cut a joined emoji to make a short deck button label", () => {
    const joined = "\u{1f469}\u200d\u{1f4bb}";
    const prefix = "a".repeat(17);
    const [cue] = createQuickTextOverlayDeck(prefix + joined + "tail");
    expect(cue?.label).toBe(prefix + "\u2026");
    expect(cue?.text).toBe(prefix + joined + "tail");
  });

  it("keeps deck text canonical when truncation removes the neighbor of a joiner", () => {
    const prefix = "a".repeat(1197);
    const edited = updateQuickTextOverlayDeckInput(createDefaultScene(), prefix + "\u0645\u06cc\u200c\u0631\u0648\u0645");
    const restored = normalizeSceneDocument(JSON.parse(JSON.stringify(edited)));
    expect(edited.quickTextOverlayDeckInput?.endsWith("\u200c")).toBe(false);
    expect(restored.quickTextOverlayDeckInput).toBe(edited.quickTextOverlayDeckInput);
  });

  it("applies custom quick text deck cues through show, queue, and pin actions", () => {
    const nowMs = 105500;
    const [noticeCue, badgeCue] = createQuickTextOverlayDeck("[notice] 休憩中です\n[badge] Q&A", {
      defaultDurationMs: 6000
    });
    const shown = applyQuickTextOverlayDeckCue(createDefaultScene(), noticeCue!, "show", {
      nowMs,
      durationMs: 4000
    });
    const queued = applyQuickTextOverlayDeckCue(shown, badgeCue!, "queue", {
      nowMs: nowMs + 500,
      durationMs: 3000
    });
    const pinned = applyQuickTextOverlayDeckCue(queued, badgeCue!, "pin", {
      nowMs: nowMs + 1000
    });

    expect(shown.sources.find((source) => source.kind === "text" && source.name === "Quick Subtitle")).toMatchObject({
      text: "休憩中です",
      mode: "label",
      displayDurationMs: 4000,
      transform: { x: 0.18, y: 0.4, width: 0.64, height: 0.18 }
    });
    expect(queued.sources.find((source) => source.kind === "text" && source.name === "Queued Subtitle")).toMatchObject({
      text: "Q&A",
      mode: "label",
      displayDurationMs: 3000,
      activatedAtMs: nowMs + 4000
    });
    expect(pinned.sources.find((source) => source.kind === "text" && source.name === "Pinned Text")).toMatchObject({
      text: "Q&A",
      backgroundColor: "#dc2626",
      visibilityMode: "always",
      activatedAtMs: nowMs + 1000
    });
  });

  it("restyles the reusable quick overlay when a different quick text preset is shown", () => {
    const nowMs = 106000;
    const firstScene = showQuickTextOverlayPreset(createDefaultScene(), "welcome", { nowMs });
    const updated = showQuickTextOverlayPreset(firstScene, "follow-reminder", { nowMs: nowMs + 1000 });
    const quickSubtitles = updated.sources.filter((source) => source.kind === "text" && source.name === "Quick Subtitle");
    const graph = toRenderGraph(updated, { nowMs: nowMs + 2000 });
    const quickNode = graph.find((node) => node.id === quickSubtitles[0]?.id);

    expect(quickSubtitles).toHaveLength(1);
    expect(quickSubtitles[0]).toMatchObject({
      mode: "ticker",
      text: "フォロー・高評価お願いします",
      displayDurationMs: 8000,
      activatedAtMs: nowMs + 1000,
      transform: { x: 0, y: 0.91, width: 1, height: 0.09 }
    });
    expect(quickNode?.payload).toMatchObject({
      mode: "ticker",
      text: "フォロー・高評価お願いします",
      remainingMs: 7000
    });
  });

  it("organizes quick subtitle and text display presets for live operation", () => {
    const nowMs = 108000;
    const groupedPresetIds = quickTextOverlayPresetGroups.flatMap((group) => group.presets.map((preset) => preset.id));
    const nextScene = showQuickTextOverlayPreset(createDefaultScene(), "pinned-comment", { nowMs });
    const quickSubtitle = nextScene.sources.find((source) => source.kind === "text" && source.name === "Quick Subtitle");
    const quickNode = toRenderGraph(nextScene, { nowMs: nowMs + 2500 }).find((node) => node.id === quickSubtitle?.id);

    expect(quickTextOverlayPresetGroups.map((group) => group.category)).toEqual([
      "subtitle",
      "notice",
      "engagement",
      "timer",
      "safety"
    ]);
    expect(groupedPresetIds).toHaveLength(quickTextOverlayPresets.length);
    expect([...groupedPresetIds].sort()).toEqual([...quickTextOverlayPresets.map((preset) => preset.id)].sort());
    expect(selectQuickTextOverlayPreset("ending-soon")).toMatchObject({
      category: "notice",
      text: "まもなく配信を終了します",
      presetId: "notice"
    });
    expect(selectQuickTextOverlayPreset("stream-trouble")).toMatchObject({
      category: "notice",
      durationMs: 8000
    });
    expect(selectQuickTextOverlayPreset("starting-soon-countdown")).toMatchObject({
      category: "timer",
      text: "配信開始まで",
      presetId: "starting-soon-countdown"
    });
    expect(selectQuickTextOverlayPreset("uptime-badge")).toMatchObject({
      category: "timer",
      text: "経過",
      presetId: "uptime-badge"
    });
    expect(quickSubtitle).toMatchObject({
      mode: "label",
      text: "固定コメントを確認してください",
      displayDurationMs: 9000,
      transform: { x: 0.05, y: 0.72, width: 0.52, height: 0.18 }
    });
    expect(quickNode?.payload).toMatchObject({
      text: "固定コメントを確認してください",
      remainingMs: 6500
    });
  });

  it("can target an existing manual text source for quick timed display", () => {
    const nowMs = 110000;
    const scene = createDefaultScene();
    const nextScene = showTimedTextOverlay(scene, {
      sourceId: "source-subtitle",
      text: "selected subtitle",
      durationMs: 2600,
      nowMs
    });
    const subtitle = nextScene.sources.find((source) => source.id === "source-subtitle");

    expect(nextScene.sources.filter((source) => source.kind === "text" && source.name === "Quick Subtitle")).toHaveLength(0);
    expect(subtitle).toMatchObject({
      text: "selected subtitle",
      visibilityMode: "timed",
      displayDurationMs: 2600,
      activatedAtMs: nowMs
    });
  });

  it("pins persistent subtitle and text overlays for program display", () => {
    const nowMs = 112000;
    const nextScene = showPersistentTextOverlay(createDefaultScene(), {
      text: "  固定表示するテキスト  ",
      presetId: "lower-third",
      nowMs
    });
    const pinned = nextScene.sources.find((source) => source.kind === "text" && source.name === "Pinned Text");
    const node = toRenderGraph(nextScene, { nowMs: nowMs + 10000 }).find((item) => item.id === pinned?.id);

    expect(pinned).toMatchObject({
      kind: "text",
      mode: "label",
      contentSource: "manual",
      text: "固定表示するテキスト",
      visibilityMode: "always",
      visible: true,
      activatedAtMs: nowMs,
      transform: { x: 0.05, y: 0.72, width: 0.52, height: 0.18 }
    });
    expect(node?.payload).toMatchObject({
      text: "固定表示するテキスト",
      visibilityMode: "always"
    });
  });

  it("updates selected manual text sources when pinning persistent text", () => {
    const scene = createDefaultScene();
    const nextScene = showPersistentTextOverlay(scene, {
      sourceId: "source-subtitle",
      text: "選択中の字幕を固定",
      presetId: "notice",
      nowMs: 114000
    });
    const subtitle = nextScene.sources.find((source) => source.id === "source-subtitle");

    expect(nextScene.sources.filter((source) => source.kind === "text" && source.name === "Pinned Text")).toHaveLength(0);
    expect(subtitle).toMatchObject({
      name: "Subtitle",
      text: "選択中の字幕を固定",
      mode: "label",
      visibilityMode: "always",
      visible: true,
      activatedAtMs: 114000,
      transform: { x: 0.18, y: 0.4, width: 0.64, height: 0.18 }
    });
  });

  it("hides manual text overlays without disabling runtime live captions", () => {
    const scene = addSource(showPersistentTextOverlay(createDefaultScene(), { text: "固定テキスト" }), createLiveCaptionTextSource());
    const hidden = hideTextOverlays(scene);

    expect(hidden.sources.filter((source) => source.kind === "text" && source.contentSource === "manual" && source.visible)).toHaveLength(0);
    expect(hidden.sources.find((source) => source.kind === "text" && source.contentSource === "runtime-caption")).toMatchObject({
      visible: true
    });
  });

  it("ignores blank quick timed subtitle text", () => {
    const scene = createDefaultScene();
    const nextScene = showTimedTextOverlay(scene, {
      text: " \n\t ",
      nowMs: 120000
    });

    expect(nextScene).toBe(scene);
  });

  it("preserves timed text behavior when applying text overlay preset styling", () => {
    const source = {
      ...createSubtitleTextSource(),
      id: "timed-subtitle",
      visibilityMode: "timed" as const,
      displayDurationMs: 8000,
      activatedAtMs: 4242
    };
    const styled = applyTextOverlayPresetStyle(source, "notice");

    expect(styled).toMatchObject({
      id: "timed-subtitle",
      name: "Center Notice",
      visibilityMode: "timed",
      displayDurationMs: 8000,
      activatedAtMs: 4242
    });
  });

  it("builds live caption overlay payloads from runtime cues without persisting caption text", () => {
    const liveCaption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), liveCaption);
    const graph = toRenderGraph(scene, {
      captions: [
        {
          speaker: "Macha",
          text: "dropped cue",
          language: "ja-JP",
          confidence: 0.7,
          isFinal: true,
          timestampMs: 500
        },
        {
          speaker: "Macha",
          text: "older cue",
          language: "ja-JP",
          confidence: 0.8,
          isFinal: true,
          timestampMs: 1000
        },
        {
          speaker: "Macha",
          text: "middle cue",
          language: "ja-JP",
          confidence: 0.9,
          isFinal: true,
          timestampMs: 1500
        },
        {
          speaker: "Bearer caption-speaker-secret viewer@example.com",
          text:
            "current caption https://example.com/private example.org/room Authorization: Bearer caption-body-secret 090-1234-5678 discord.gg/privateRoom",
          language: "ja-JP",
          confidence: 2,
          isFinal: false,
          timestampMs: 2000
        }
      ]
    });

    const captionNode = graph.find((node) => node.id === liveCaption.id);
    const payloadText = String(captionNode?.payload.text);
    const captionCuesJson = String(captionNode?.payload.captionCuesJson);
    const persisted = stripTransientSceneRuntime(scene);

    expect(captionNode?.payload).toMatchObject({
      mode: "caption",
      contentSource: "runtime-caption",
      showCaptionSpeaker: false,
      maxLines: 3
    });
    expect(payloadText).toBe(
      "older cue\nmiddle cue\ncurrent caption [link] [link] Authorization: Bearer [redacted] [phone redacted] [link]"
    );
    expect(payloadText).not.toContain("dropped cue");
    expect(captionCuesJson).toContain("\"confidence\":1");
    expect(captionCuesJson).not.toContain("dropped cue");
    expect(captionCuesJson).not.toContain("example.com");
    expect(captionCuesJson).not.toContain("example.org");
    expect(captionCuesJson).not.toContain("caption-speaker-secret");
    expect(captionCuesJson).not.toContain("caption-body-secret");
    expect(captionCuesJson).not.toContain("viewer@example.com");
    expect(captionCuesJson).not.toContain("090-1234-5678");
    expect(captionCuesJson).not.toContain("discord.gg/privateRoom");
    expect(JSON.stringify(persisted)).not.toContain("current caption");
  });

  it("prepares Android-only caption playback with independent deadlines and a final fallback", () => {
    const caption = { ...createLiveCaptionTextSource(), showCaptionSpeaker: true };
    const scene = addSource(createDefaultScene(), caption);
    const runtime = {
      captionHoldMillis: 8_000,
      captions: [
        { text: "later", speaker: "Host", timestampMs: 2_000 },
        { text: "earlier", timestampMs: 1_000 },
        { text: "same expiry", timestampMs: 2_000 }
      ]
    };
    const android = toAndroidRenderGraph(scene, runtime);
    const payload = android.find((node) => node.id === caption.id)?.payload;
    expect(JSON.parse(String(payload?.captionPlaybackJson))).toEqual({
      stages: [
        { expiresAtMs: 9_000, text: "Host: later\nearlier\nsame expiry" },
        { expiresAtMs: 10_000, text: "Host: later\nsame expiry" }
      ],
      finalText: caption.text
    });
    expect(toRenderGraph(scene, runtime).find((node) => node.id === caption.id)?.payload)
      .not.toHaveProperty("captionPlaybackJson");
    expect(android.find((node) => node.id === "source-subtitle")?.payload)
      .not.toHaveProperty("captionPlaybackJson");
    expect(toAndroidRenderGraph(scene, { ...runtime, captionsEnabled: false }).some((node) => node.id === caption.id))
      .toBe(false);
  });

  it("ensures a visible live caption text overlay without duplicating existing sources", () => {
    const scene = createDefaultScene();
    const withLiveCaption = ensureLiveCaptionTextSource(scene);
    const liveCaption = selectLiveCaptionTextSource(withLiveCaption);

    expect(liveCaption).toMatchObject({
      kind: "text",
      name: "Live Captions",
      visible: true,
      mode: "caption",
      contentSource: "runtime-caption"
    });
    expect(withLiveCaption.sources.filter((source) => source.kind === "text" && source.contentSource === "runtime-caption")).toHaveLength(1);

    const unchanged = ensureLiveCaptionTextSource(withLiveCaption);
    expect(unchanged.sources.filter((source) => source.kind === "text" && source.contentSource === "runtime-caption")).toHaveLength(1);
  });

  it("re-shows a hidden live caption text overlay when captions are enabled", () => {
    const hiddenCaption = {
      ...createLiveCaptionTextSource(),
      visible: false,
      transform: { x: 0.22, y: 0.66, width: 0.5, height: 0.2, rotation: 0, opacity: 1 }
    };
    const scene = addSource(createDefaultScene(), hiddenCaption);
    const updated = ensureLiveCaptionTextSource(scene);
    const liveCaption = selectLiveCaptionTextSource(updated);

    expect(liveCaption).toMatchObject({
      id: hiddenCaption.id,
      visible: true,
      transform: hiddenCaption.transform
    });
    expect(updated.sources.filter((source) => source.kind === "text" && source.contentSource === "runtime-caption")).toHaveLength(1);
  });

  it("keeps a newly enabled caption clear of the default text, chat, and avatar", () => {
    const scene = createDefaultScene();
    const updated = ensureLiveCaptionTextSource(scene);
    const caption = selectLiveCaptionTextSource(updated)!;
    const c = caption.transform;
    for (const source of scene.sources.filter(({ kind }) => kind !== "solid" && kind !== "screen")) {
      const s = source.transform;
      expect(c.y + c.height <= s.y || c.y >= s.y + s.height ||
        c.x + c.width <= s.x || c.x >= s.x + s.width, source.name).toBe(true);
    }
    expect(c.y).toBeGreaterThan(0);
    expect(c.y + c.height).toBeLessThan(1);
    expect(updated.sources.slice(0, -1)).toEqual(scene.sources);
  });

  it("keeps the preferred placement when obstacles are hidden or transparent", () => {
    const scene = createDefaultScene();
    const caption = createLiveCaptionTextSource();
    const clearScene = {
      ...scene,
      sources: scene.sources.map((source) => source.kind === "text"
        ? { ...source, visible: false }
        : { ...source, transform: { ...source.transform, opacity: 0 } })
    };
    expect(placeLiveCaptionPreset(clearScene, caption)).toBe(caption);
  });

  it("does not change size or style and keeps the preset when every row is occupied", () => {
    const caption = createLiveCaptionTextSource();
    const scene = createDefaultScene();
    const full = { ...createSubtitleTextSource(), transform: { ...caption.transform, y: 0, height: 1 } };
    expect(placeLiveCaptionPreset({ ...scene, sources: [full] }, caption)).toBe(caption);
  });

  it("avoids a rotated overlay's on-canvas bounds when applying the caption preset", () => {
    const scene = createDefaultScene();
    const caption = createLiveCaptionTextSource();
    const tall = {
      ...createSubtitleTextSource(),
      transform: { x: 0.02, y: 0.63, width: 0.2, height: 0.4, opacity: 1, rotation: 45 }
    };
    const input = { ...scene, sources: [tall, caption] };
    const placed = placeLiveCaptionPreset(input, caption);
    expect(placed.transform.y + placed.transform.height).toBeLessThan(tall.transform.y);
    expect(placed).toEqual({ ...caption, transform: { ...caption.transform, y: placed.transform.y } });
  });

  it("uses the output aspect ratio rather than the stored scene for rotation", () => {
    const caption = createLiveCaptionTextSource();
    const rotatedLabel = {
      ...createSubtitleTextSource(),
      transform: { x: 0, y: 0.7, width: 0.06, height: 0.24, opacity: 1, rotation: 90 }
    };
    const scene = { ...createDefaultScene(), sources: [rotatedLabel] };
    expect(placeLiveCaptionPreset(scene, caption)).toBe(caption);
    const portrait = placeLiveCaptionPreset(scene, caption, { width: 720, height: 1280 });
    expect(portrait.transform.y + portrait.transform.height).toBeLessThan(0.8);
  });

  it("syncs live caption text overlays only when captions are being enabled", () => {
    const scene = createDefaultScene();
    const languageOnlySettings = { language: "ja-JP" };
    const unchanged = syncLiveCaptionTextSourceForSettings(scene, languageOnlySettings);
    const enabled = syncLiveCaptionTextSourceForSettings(scene, { enabled: true });
    const disabled = syncLiveCaptionTextSourceForSettings(enabled, { enabled: false });

    expect(unchanged).toBe(scene);
    expect(selectLiveCaptionTextSource(unchanged)).toBeNull();
    expect(selectLiveCaptionTextSource(enabled)).toMatchObject({
      visible: true,
      contentSource: "runtime-caption"
    });
    expect(selectLiveCaptionTextSource(disabled)).toMatchObject({
      visible: false,
      contentSource: "runtime-caption"
    });
    expect(disabled.sources.find((source) => source.id === "source-subtitle")).toMatchObject({
      kind: "text",
      visible: true,
      contentSource: "manual"
    });
  });

  it("hides every visible live caption text source without changing manual text overlays", () => {
    const firstCaption = createLiveCaptionTextSource();
    const secondCaption = {
      ...createLiveCaptionTextSource(),
      id: "source-second-live-caption",
      text: "Custom fallback"
    };
    const scene = [firstCaption, secondCaption].reduce(addSource, createDefaultScene());
    const hidden = hideLiveCaptionTextSources(scene);

    expect(
      hidden.sources
        .filter((source) => source.kind === "text" && source.contentSource === "runtime-caption")
        .map((source) => source.visible)
    ).toEqual([false, false]);
    expect(hidden.sources.find((source) => source.id === "source-label")).toMatchObject({
      kind: "text",
      visible: true,
      contentSource: "manual"
    });
  });

  it("omits visible runtime-caption sources from render graphs when live captions are disabled", () => {
    const liveCaption = createLiveCaptionTextSource();
    const scene = addSource(createDefaultScene(), liveCaption);
    const disabledGraph = toRenderGraph(scene, {
      captionsEnabled: false,
      captions: [{ text: "should not render", isFinal: true }]
    });
    const enabledGraph = toRenderGraph(scene, {
      captionsEnabled: true,
      captions: [{ text: "should render", isFinal: true }]
    });

    expect(disabledGraph.find((node) => node.id === liveCaption.id)).toBeUndefined();
    expect(disabledGraph.find((node) => node.id === "source-subtitle")).toBeDefined();
    expect(enabledGraph.find((node) => node.id === liveCaption.id)?.payload.text).toBe("should render");
  });

  it("can show speaker names for live caption overlays", () => {
    const liveCaption = {
      ...createLiveCaptionTextSource(),
      showCaptionSpeaker: true
    };
    const graph = toRenderGraph(addSource(createDefaultScene(), liveCaption), {
      captions: [{ speaker: "Host", text: "字幕テスト" }]
    });
    const captionNode = graph.find((node) => node.id === liveCaption.id);

    expect(captionNode?.payload.text).toBe("Host: 字幕テスト");
  });

  it("bounds speaker-prefixed live caption lines before rendering", () => {
    const liveCaption = {
      ...createLiveCaptionTextSource(),
      showCaptionSpeaker: true
    };
    const graph = toRenderGraph(addSource(createDefaultScene(), liveCaption), {
      captions: [
        {
          speaker: `Host ${"speaker ".repeat(12)}`,
          text: `Authorization: Bearer caption-line-secret ${"long caption ".repeat(40)}`,
          isFinal: true
        }
      ]
    });
    const captionNode = graph.find((node) => node.id === liveCaption.id);
    const payloadText = String(captionNode?.payload.text);

    expect(payloadText.length).toBeLessThanOrEqual(220);
    expect(payloadText).toContain("Authorization: Bearer [redacted]");
    expect(payloadText).not.toContain("caption-line-secret");
    expect(payloadText.endsWith("...")).toBe(true);
  });

  it("breaks very long manual text tokens before render output", () => {
    const longToken = "A".repeat(140);
    const scene = updateSource(createDefaultScene(), "source-subtitle", (source) =>
      source.kind === "text"
        ? {
            ...source,
            text: `Notice ${longToken}`,
            maxLines: 1
          }
        : source
    );
    const subtitleNode = toRenderGraph(scene).find((node) => node.id === "source-subtitle");
    const payloadText = String(subtitleNode?.payload.text);

    expect(payloadText).not.toContain(longToken);
    expect(payloadText.split(/\s+/).every((token) => Array.from(token).length <= 48)).toBe(true);
    expect(payloadText.length).toBeLessThanOrEqual(220);
  });

  it("breaks long chat overlay tokens even when raw URLs are intentionally visible", () => {
    const longUrl = `https://example.com/${"pathsegment".repeat(12)}`;
    const scene = updateSource(createDefaultScene(), "source-chat", (source) =>
      source.kind === "chat"
        ? {
            ...source,
            redactUrls: false,
            maxMessageLength: 240
          }
        : source
    );
    const chatNode = toRenderGraph(scene, {
      chatMessages: [{ author: "Viewer", body: longUrl }]
    }).find((node) => node.id === "source-chat");
    const payloadText = String(chatNode?.payload.text);

    expect(payloadText).not.toContain(longUrl);
    expect(payloadText).toContain("https://example.com/");
    expect(payloadText.split(/\s+/).every((token) => Array.from(token).length <= 48)).toBe(true);
  });

  it("normalizes persisted scene data into safe renderable sources", () => {
    const scene = normalizeSceneDocument({
      version: 1,
      id: "saved",
      name: "Saved Scene",
      canvas: { width: 99999, height: -1, fps: 240 },
      sources: [
        {
          id: "bad-transform",
          kind: "text",
          name: "Caption",
          visible: true,
          locked: false,
          blendMode: "invalid",
          text: "Hello",
          color: "#fff",
          fontSize: 999,
          transform: { x: 2, y: -1, width: 5, height: -5, rotation: 999, opacity: 4 }
        },
        {
          id: "avatar-with-image",
          kind: "pngtuber",
          name: "Avatar",
          visible: true,
          locked: false,
          blendMode: "normal",
          avatarId: "avatar-custom",
          imageUri: "content://avatar/still.png",
          illustrationRig: {
            faceCenterY: 3,
            faceRange: -1,
            hairLineY: -1,
            shoulderLineY: 2,
            eyeLineY: 2,
            mouthLineY: -1,
            sliceCount: 99
          },
          expression: "happy",
          mouthOpen: 0.2,
          blink: 0,
          motion: { headYaw: 3, depthTilt: 2, meshWarp: -9, shoulderSway: 4, confidence: 2 },
          transform: { x: 0.2, y: 0.2, width: 0.3, height: 0.4, rotation: 0, opacity: 1 }
        },
        {
          id: "chat-overlay",
          kind: "chat",
          name: "Comments",
          visible: true,
          locked: false,
          blendMode: "normal",
          maxMessages: 99,
          maxMessageLength: 999,
          showAuthor: false,
          redactUrls: false,
          color: "#fff",
          fontSize: 999,
          backgroundColor: "#000000",
          backgroundOpacity: 2,
          transform: { x: 0.1, y: 0.6, width: 0.5, height: 0.2, rotation: 0, opacity: 1 }
        },
        { kind: "missing-required" }
      ]
    });

    expect(scene.id).toBe("saved");
    expect(scene.canvas).toEqual({ width: 7680, height: 1, fps: 120 });
    expect(scene.sources).toHaveLength(3);
    expect(scene.sources[0]).toMatchObject({
      id: "bad-transform",
      kind: "text",
      blendMode: "normal",
      fontSize: 180,
      mode: "label",
      contentSource: "manual",
      align: "center",
      showCaptionSpeaker: true,
      visibilityMode: "always",
      displayDurationMs: 5000,
      activatedAtMs: 0,
      backgroundOpacity: 0,
      outlineWidth: 3,
      maxLines: 1,
      transform: { x: 1, y: 0, width: 1, height: 0, rotation: 180, opacity: 1 }
    });
    expect(scene.sources[1]).toMatchObject({
      id: "avatar-with-image",
      kind: "pngtuber",
      imageUri: "content://avatar/still.png",
      illustrationRig: {
        faceCenterY: 0.85,
        faceRange: 0.08,
        hairLineY: 0.05,
        shoulderLineY: 0.95,
        eyeLineY: 0.65,
        mouthLineY: 0.25,
        sliceCount: 40
      },
      motion: { headYaw: 1, depthTilt: 1, meshWarp: -1, shoulderSway: 1, confidence: 1 }
    });
    expect(scene.sources[2]).toMatchObject({
      id: "chat-overlay",
      kind: "chat",
      maxMessages: 8,
      maxMessageLength: 240,
      showAuthor: false,
      redactUrls: false,
      fontSize: 120,
      backgroundOpacity: 1
    });
  });

  it("creates subtitle text sources with readable lower-third defaults", () => {
    const subtitle = createSubtitleTextSource();
    const graph = toRenderGraph(addSource(createDefaultScene(), subtitle));
    const node = graph.find((candidate) => candidate.id === subtitle.id);

    expect(subtitle).toMatchObject({
      kind: "text",
      name: "Subtitle",
      mode: "subtitle",
      contentSource: "manual",
      align: "center",
      showCaptionSpeaker: true,
      backgroundOpacity: 0.46,
      outlineWidth: 5,
      maxLines: 2,
      transform: { x: 0.16, y: 0.77, width: 0.68, height: 0.16 }
    });
    expect(node?.payload).toMatchObject({
      mode: "subtitle",
      contentSource: "manual",
      align: "center",
      backgroundColor: "#000000",
      outlineColor: "#000000"
    });
  });

  it("creates OBS-style text overlay presets for manual copy, status text, tickers, and live captions", () => {
    const title = createTextOverlayPresetSource("title");
    const lowerThird = createTextOverlayPresetSource("lower-third");
    const notice = createTextOverlayPresetSource("notice");
    const ticker = createTextOverlayPresetSource("ticker");
    const badge = createTextOverlayPresetSource("badge");
    const startingSoon = {
      ...createTextOverlayPresetSource("starting-soon-countdown"),
      countdownTargetMs: 2_000_000
    };
    const uptimeBadge = {
      ...createTextOverlayPresetSource("uptime-badge"),
      activatedAtMs: 1_000_000
    };
    const liveCaption = createTextOverlayPresetSource("live-caption");
    const scene = [title, lowerThird, notice, ticker, badge, startingSoon, uptimeBadge, liveCaption].reduce(addSource, createDefaultScene());
    const graph = toRenderGraph(scene, {
      captions: [{ speaker: "Host", text: "ライブ字幕テスト" }],
      nowMs: 1_700_000,
      streamStartedAtMs: 1_000_000
    });

    expect(title).toMatchObject({
      kind: "text",
      name: "Title Text",
      mode: "label",
      contentSource: "manual",
      align: "center",
      maxLines: 1,
      backgroundOpacity: 0,
      transform: { x: 0.12, y: 0.05, width: 0.76, height: 0.14 }
    });
    expect(lowerThird).toMatchObject({
      kind: "text",
      name: "Lower Third",
      mode: "label",
      contentSource: "manual",
      align: "left",
      maxLines: 2,
      backgroundOpacity: 0.36,
      transform: { x: 0.05, y: 0.72, width: 0.52, height: 0.18 }
    });
    expect(notice).toMatchObject({
      kind: "text",
      name: "Center Notice",
      mode: "label",
      contentSource: "manual",
      align: "center",
      maxLines: 2,
      backgroundOpacity: 0.44,
      transform: { x: 0.18, y: 0.4, width: 0.64, height: 0.18 }
    });
    expect(ticker).toMatchObject({
      kind: "text",
      name: "Ticker",
      mode: "ticker",
      contentSource: "manual",
      maxLines: 1,
      backgroundOpacity: 0.52,
      transform: { x: 0, y: 0.91, width: 1, height: 0.09 }
    });
    expect(badge).toMatchObject({
      kind: "text",
      name: "Corner Badge",
      mode: "label",
      contentSource: "manual",
      align: "center",
      maxLines: 1,
      backgroundColor: "#dc2626",
      backgroundOpacity: 0.78,
      transform: { x: 0.79, y: 0.06, width: 0.16, height: 0.08 }
    });
    expect(startingSoon).toMatchObject({
      kind: "text",
      name: "Starting Soon Countdown",
      mode: "label",
      timerMode: "countdown",
      timerCompleteText: "まもなく開始…",
      transform: { x: 0.16, y: 0.34, width: 0.68, height: 0.16 }
    });
    expect(uptimeBadge).toMatchObject({
      kind: "text",
      name: "Uptime Badge",
      mode: "label",
      timerMode: "uptime",
      backgroundColor: "#0f766e",
      transform: { x: 0.74, y: 0.16, width: 0.21, height: 0.08 }
    });
    expect(liveCaption).toMatchObject({
      kind: "text",
      mode: "caption",
      contentSource: "runtime-caption",
      showCaptionSpeaker: false,
      maxLines: 3
    });
    expect(graph.find((node) => node.id === title.id)?.payload.text).toBe("配信タイトル");
    expect(graph.find((node) => node.id === lowerThird.id)?.payload.text).toBe("配信タイトル / 告知テキスト");
    expect(graph.find((node) => node.id === notice.id)?.payload.text).toBe("少しお待ちください");
    expect(graph.find((node) => node.id === ticker.id)?.payload.mode).toBe("ticker");
    expect(graph.find((node) => node.id === badge.id)?.payload.text).toBe("LIVE");
    expect(graph.find((node) => node.id === startingSoon.id)?.payload.text).toBe("配信開始まで 05:00");
    expect(graph.find((node) => node.id === uptimeBadge.id)?.payload.text).toBe("経過 11:40");
    expect(graph.find((node) => node.id === liveCaption.id)?.payload.text).toBe("ライブ字幕テスト");
  });

  it("applies text overlay preset styling without replacing the current text source identity or copy", () => {
    const source = {
      ...createSubtitleTextSource(),
      id: "selected-text",
      name: "Custom Text",
      text: "現在の告知",
      visible: false,
      locked: true
    };
    const styled = applyTextOverlayPresetStyle(source, "badge");

    expect(styled).toMatchObject({
      id: "selected-text",
      name: "Corner Badge",
      text: "現在の告知",
      visible: false,
      locked: true,
      mode: "label",
      align: "center",
      backgroundColor: "#dc2626",
      transform: { x: 0.79, y: 0.06, width: 0.16, height: 0.08 }
    });
  });

  it("strips transient avatar and timed text runtime before scene persistence", () => {
    const scene = createDefaultScene();
    const persisted = stripTransientSceneRuntime({
      ...scene,
      sources: [
        ...scene.sources.map((source) =>
          source.kind === "pngtuber"
            ? {
                ...source,
                mouthOpen: 0.9,
                blink: 0.8,
                motion: {
                  ...source.motion,
                  headYaw: 0.7,
                  meshWarp: 0.5,
                  hairSway: -0.4,
                  confidence: 1
                }
              }
            : source
        ),
        {
          ...createTextOverlayPresetSource("notice"),
          id: "active-timed-text",
          visibilityMode: "timed",
          activatedAtMs: 123456
        }
      ]
    });

    const avatar = persisted.sources.find((source) => source.kind === "pngtuber");
    const timedText = persisted.sources.find((source) => source.id === "active-timed-text");

    expect(avatar?.mouthOpen).toBe(0);
    expect(avatar?.blink).toBe(0);
    expect(avatar?.motion.headYaw).toBe(0);
    expect(avatar?.motion.meshWarp).toBe(0);
    expect(avatar?.motion.hairSway).toBe(0);
    expect(avatar?.motion.confidence).toBe(0);
    expect(timedText).toMatchObject({
      kind: "text",
      visibilityMode: "timed",
      activatedAtMs: 0
    });
  });

  it("strips transient avatar runtime from every persisted scene", () => {
    const collection = createDefaultSceneCollection();
    const withRuntime = {
      ...collection,
      scenes: collection.scenes.map((scene) => ({
        ...scene,
        sources: scene.sources.map((source) =>
          source.kind === "pngtuber"
            ? {
                ...source,
                mouthOpen: 1,
                blink: 1,
                motion: { ...source.motion, headYaw: 1, confidence: 1 }
              }
            : source
        )
      }))
    };

    const persisted = stripTransientSceneCollectionRuntime(withRuntime);

    for (const scene of persisted.scenes) {
      const avatar = scene.sources.find((source) => source.kind === "pngtuber");
      if (!avatar) {
        expect(scene.id).toBe("scene-privacy-shield");
        continue;
      }
      expect(avatar.mouthOpen).toBe(0);
      expect(avatar.blink).toBe(0);
      expect(avatar.motion.headYaw).toBe(0);
      expect(avatar.motion.confidence).toBe(0);
    }
  });
});
