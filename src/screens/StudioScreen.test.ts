import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  createStillImageMeshPreviewPose,
  createStillImageMeshRenderer,
  loadStillImageMeshTexture
} from "../app/webStillImageMeshPreview";
import { createCertifiedAvatarIllustrationPreviewMesh } from "../domain/avatarIllustrationMesh";
import {
  createDefaultScene,
  createSource,
  defaultAvatarIllustrationRig,
  defaultAvatarMotion,
  duplicateActiveScene,
  selectActiveScene
} from "../domain/scene";
import { StillImageAvatarPreview } from "./StillImageAvatarPreview";
import { layeredRigPackageKey } from "./StudioScreen";

describe("web layered-rig session assets", () => {
  it("shares the preview and ZIP with a duplicated scene by package ID and hash", () => {
    const packageHash = "a".repeat(64);
    const packageId = `rig-${packageHash}`;
    const source = { ...createSource("layered-rig"), packageId, packageHash };
    const scene = { ...createDefaultScene(), sources: [source] };
    const duplicate = selectActiveScene(duplicateActiveScene({
      version: 1, activeSceneId: scene.id, scenes: [scene], transition: { kind: "cut", durationMs: 0 }
    }));
    const copiedSource = duplicate.sources[0];
    expect(duplicate.id).not.toBe(scene.id);
    expect(copiedSource.id).not.toBe(source.id);
    if (copiedSource.kind !== "layered-rig") throw new Error("Expected the duplicated layered-rig source");

    const asset = { previewUri: "data:image/png;base64,fixture", zip: Uint8Array.of(1, 2, 3) };
    const assets = new Map([[layeredRigPackageKey(source), asset]]);
    expect(assets.get(layeredRigPackageKey(copiedSource))).toBe(asset);
    expect(assets.has(layeredRigPackageKey({ packageId, packageHash: "b".repeat(64) }))).toBe(false);
    expect(assets.has(layeredRigPackageKey({ packageId: `rig-${"b".repeat(64)}`, packageHash }))).toBe(false);

    const studioSource = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
    expect(studioSource).toContain("layeredRigAssets.get(layeredRigPackageKey(selectedSource))");
    expect(studioSource).toContain("downloadLayeredRigZip(selectedRigAsset)");
    expect(studioSource).toContain("layeredRigAssets.get(layeredRigPackageKey(source))?.previewUri");
  });
});

describe("web stream announcement UI", () => {
  const studioSource = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
  const setupSource = readFileSync(new URL("./LiveSetupScreen.tsx", import.meta.url), "utf8");

  it("surfaces redaction and truncation warnings in live and setup previews", () => {
    expect(studioSource).toContain("streamAnnouncementPreview.sensitiveValueRemoved");
    expect(studioSource).toContain("streamAnnouncementPreview.truncated");
    expect(studioSource).toContain("Discord文字数上限に合わせて短縮済み");
    expect(setupSource).toContain("streamAnnouncementPreview.sensitiveValueRemoved");
    expect(setupSource).toContain("streamAnnouncementPreview.truncated");
    expect(setupSource).toContain("Discord文字数上限に合わせて短縮済み");
  });

  it("exposes professional custom stream quality controls in live setup", () => {
    expect(setupSource).toContain("orientedQualityResolutionOptions.map");
    expect(setupSource).toContain('type="range"');
    expect(setupSource).toContain("qualitySettingsLimits.videoBitrateKbps");
    expect(setupSource).toContain("qualitySettingsLimits.audioBitrateKbps");
    expect(setupSource).toContain("applyCustomQualitySettings(profile, update)");
    expect(setupSource).toContain("selectQualityPresetPreservingOrientation(profile.quality, quality)");
    expect(setupSource).toContain("matchesQualityPreset(profile.quality, quality)");
    expect(setupSource).toContain("{quality.name} ({appliedQuality.width}x{appliedQuality.height})");
    expect(setupSource).toContain("推奨上り帯域");
  });

  it("switches between landscape and portrait stream output", () => {
    expect(setupSource).toContain("getQualityOrientation(profile.quality)");
    expect(setupSource).toContain("getQualityResolutionOptions(qualityOrientation)");
    expect(setupSource).toContain("applyQualityOrientation(profile, orientation)");
    expect(setupSource).toContain('role="radiogroup" aria-label="配信画面の向き"');
    expect(setupSource).toContain("RectangleVertical");
    expect(studioSource).toContain("quality={profile.quality}");
    expect(studioSource).toContain('program-stage ${portrait ? "portrait" : "landscape"}');
    expect(studioSource).toContain('aspectRatio: `${quality.width} / ${quality.height}`');
  });

  it("exposes localized mesh controls with an explicit legacy fallback", () => {
    expect(studioSource).toContain('aria-label="アバター変形方式"');
    expect(studioSource).toContain('updateSelectedIllustrationRig("deformationMode", "mesh-v1")');
    expect(studioSource).toContain('updateSelectedIllustrationRig("deformationMode", "slices-v1")');
    expect(studioSource).toContain('label="メッシュ列数"');
    expect(studioSource).toContain('label="メッシュ行数"');
    expect(studioSource).toContain('label="リグ分割数"');
    expect(studioSource).toContain('label={rig.deformationMode === "mesh-v1" ? "メッシュ" : "分割"}');
  });

  it("shows native device resource telemetry in diagnostics", () => {
    expect(studioSource).toContain("deviceResourceMetricLabel");
    expect(studioSource).toContain("端末リソース");
    expect(studioSource).toContain("batteryLevelPercent");
    expect(studioSource).toContain("lowPowerMode");
  });

  it("shows VRM render operation telemetry in current and retained diagnostics", () => {
    expect(studioSource).toContain("vrmRenderTelemetryMetricLabel(diagnostics.nativeRuntime.composition)");
    expect(studioSource).toContain("vrmRenderTelemetryMetricLabel(summary.nativeRuntime)");
    expect(studioSource).toContain("vrmRenderTelemetryMetricLabel(run.nativeRuntime)");
    expect(studioSource).toContain("render attempts ${metrics.vrmRenderAttemptCount ?? 0}");
    expect(studioSource).toContain("success ${metrics.vrmRenderSuccessCount ?? 0}");
    expect(studioSource).toContain("failed ${metrics.vrmRenderFailureAttemptCount ?? 0}");
    expect(studioSource).toContain("coalesced ${metrics.vrmRenderCoalescedRequestCount ?? 0}");
    expect(studioSource).toContain("last ${metrics.vrmLastRenderDurationMs ?? 0}ms");
    expect(studioSource).toContain("max ${metrics.vrmMaxRenderDurationMs ?? 0}ms");
    expect(studioSource).toContain('last failure ${metrics.vrmLastRenderFailureCode || "none"}');
  });

  it("labels real PCM evidence in audio diagnostics", () => {
    expect(studioSource).toContain("audioSilenceGuard.evidenceSource");
    expect(studioSource).toContain("formatBroadcastPcmMeter(diagnostics.audio.audioGuard)");
    expect(studioSource).toContain("Audio silence");
  });

  it("shows current and retained native media continuity evidence", () => {
    expect(studioSource).toContain("nativeRuntimeContinuityMetricLabel");
    expect(studioSource).toContain("continuity ${continuity.status} incidents");
    expect(studioSource).toContain("continuity ${summary.nativeRuntime.continuityStatus} incidents");
    expect(studioSource).toContain("continuity ${run.nativeRuntime.continuityStatus} incidents");
  });

  it("shows and applies the active platform quality recommendation", () => {
    expect(setupSource).toContain("createPlatformQualityRecommendation(profile)");
    expect(setupSource).toContain("platform-quality-recommendation");
    expect(setupSource).toContain("applyPlatformQualityRecommendation(profile)");
    expect(setupSource).toContain("platformQualityRecommendation.changes.map");
    expect(setupSource).toContain("${platformQualityRecommendation.platformLabel}の推奨設定を適用");
  });
});

describe("web still-image mesh preview", () => {
  const render = (deformationMode: "mesh-v1" | "slices-v1") =>
    renderToStaticMarkup(
      createElement(StillImageAvatarPreview, {
        imageUri: "data:image/png;base64,fixture",
        rig: defaultAvatarIllustrationRig({ deformationMode }),
        pose: {},
        imageTransform: "skew(3deg)",
        meshTransform: "rotate(1deg)",
        transformOrigin: "50% 42%"
      })
    );

  it("keeps the plain <img> path for slices-v1", () => {
    const markup = render("slices-v1");
    expect(markup).toContain('<img src="data:image/png;base64,fixture" alt=""/>');
    expect(markup).toContain("skew(3deg)");
    expect(markup).not.toContain("<canvas");
  });

  it("shows the <img> with its original transform until the mesh-v1 canvas has drawn", () => {
    const markup = render("mesh-v1");
    expect(markup).toContain('<img src="data:image/png;base64,fixture" alt=""/>');
    expect(markup).toContain("skew(3deg)");
    expect(markup).toContain('data-ready="false"');
  });

  it("is what the Studio still-image preview renders, with skew kept off the mesh transform", () => {
    const studioSource = readFileSync(new URL("./StudioScreen.tsx", import.meta.url), "utf8");
    expect(studioSource).toContain("<StillImageAvatarPreview");
    expect(studioSource).toContain("pose={createStillImageMeshPreviewPose(motion, source.blink, source.mouthOpen)}");
    const meshTransform = studioSource.split("\n").find((line) => line.includes("meshTransform={")) ?? "";
    expect(meshTransform).toContain("bodyTransform");
    expect(meshTransform).toContain("rotate(");
    expect(meshTransform).not.toMatch(/skew|scale|headTransform/);
    expect(studioSource).toContain("refineStillImageAutoRigAnchors(");
  });

  it("maps tracked motion to a single local pose", () => {
    const motion = defaultAvatarMotion({
      headYaw: 0.5,
      meshWarp: 0.7,
      headPitch: -0.2,
      hairSway: 0.3,
      shoulderSway: 0.9,
      depthTilt: 0.4,
      mouthDeform: 0.6,
      leftEyeSquint: 0.8,
      rightEyeSquint: 0.1
    });
    expect(createStillImageMeshPreviewPose(motion, 0.25, 0.3)).toEqual({
      headYaw: 0.5 + 0.7 * (4.5 / 7),
      headPitch: -0.2,
      leftBlink: 0.8,
      rightBlink: 0.1,
      mouthOpen: 0.3,
      mouthDeform: 0.6,
      sway: 0.3,
      depthTilt: 0.4
    });
  });

  it("keeps a tracked wink independent of the shared average blink", () => {
    const pose = createStillImageMeshPreviewPose(defaultAvatarMotion({ leftEyeSquint: 1, rightEyeSquint: 0 }), 0.5, 0);
    expect([pose.leftBlink, pose.rightBlink]).toEqual([1, 0]);
  });

  it("falls back to the shared blink when the eye channels are idle or unusable", () => {
    const blinks = (motion: ReturnType<typeof defaultAvatarMotion>) => {
      const pose = createStillImageMeshPreviewPose(motion, 0.6, 0);
      return [pose.leftBlink, pose.rightBlink];
    };
    expect(blinks(defaultAvatarMotion())).toEqual([0.6, 0.6]);
    expect(blinks({ ...defaultAvatarMotion(), leftEyeSquint: undefined, rightEyeSquint: undefined })).toEqual([0.6, 0.6]);
    expect(blinks({ ...defaultAvatarMotion(), leftEyeSquint: Number.NaN, rightEyeSquint: 1 })).toEqual([0.6, 0.6]);
  });

  const createFakeContext = (overrides: Record<string, unknown> = {}) => {
    const calls = new Map<string, ReturnType<typeof vi.fn>>();
    const results: Record<string, unknown> = {
      isContextLost: false,
      getProgramParameter: true,
      getError: 0,
      getAttribLocation: 0,
      createProgram: {},
      createShader: {}
    };
    return new Proxy(overrides, {
      get(target, name: string) {
        if (name in target) return target[name];
        if (/^[A-Z_0-9]+$/.test(name)) return name === "NO_ERROR" ? 0 : name;
        if (!calls.has(name)) calls.set(name, vi.fn(() => results[name]));
        return calls.get(name);
      }
    }) as unknown as Record<string, ReturnType<typeof vi.fn>>;
  };
  const texture = { source: {} as TexImageSource, width: 100, height: 200 };
  const canvasWith = (context: unknown) =>
    ({ width: 200, height: 200, getContext: () => context }) as unknown as HTMLCanvasElement;

  it("draws the certified mesh aspect-fitted and indexed", () => {
    const gl = createFakeContext();
    const renderer = createStillImageMeshRenderer(canvasWith(gl), texture);
    const mesh = createCertifiedAvatarIllustrationPreviewMesh(defaultAvatarIllustrationRig());

    expect(renderer?.draw(mesh)).toBe(true);
    expect(gl.drawElements).toHaveBeenCalledWith("TRIANGLES", mesh.indices.length, "UNSIGNED_SHORT", 0);
    const clip = gl.bufferData.mock.calls[0][1] as Float32Array;
    // A 1:2 image in a square canvas is pillarboxed to the middle half.
    expect([clip[0], clip[1]]).toEqual([-0.5, 1]);
    expect([clip[clip.length - 2], clip[clip.length - 1]]).toEqual([0.5, -1]);
    renderer?.dispose(false);
    expect(gl.getExtension).not.toHaveBeenCalled();
  });

  it("reports every graphics failure so the caller can keep the <img>", () => {
    expect(createStillImageMeshRenderer(canvasWith(null), texture)).toBeNull();
    expect(createStillImageMeshRenderer(canvasWith(createFakeContext({ isContextLost: () => true })), texture)).toBeNull();
    expect(createStillImageMeshRenderer(canvasWith(createFakeContext({ createShader: () => null })), texture)).toBeNull();
    expect(
      createStillImageMeshRenderer(canvasWith(createFakeContext({ getProgramParameter: () => false })), texture)
    ).toBeNull();
    expect(createStillImageMeshRenderer(canvasWith(createFakeContext({ getError: () => 1282 })), texture)).toBeNull();
    const tainted = createFakeContext({
      texImage2D: () => {
        throw new Error("SecurityError");
      }
    });
    expect(createStillImageMeshRenderer(canvasWith(tainted), texture)).toBeNull();
  });

  it("reports a draw-time WebGL error so the fallback <img> stays visible", () => {
    let drawn = false;
    const gl = createFakeContext({
      drawElements: () => {
        drawn = true;
      },
      getError: () => (drawn ? 1282 : 0)
    });
    const renderer = createStillImageMeshRenderer(canvasWith(gl), texture);

    expect(renderer).not.toBeNull();
    expect(renderer?.draw(createCertifiedAvatarIllustrationPreviewMesh(defaultAvatarIllustrationRig()))).toBe(false);
  });

  const createTrackedContext = (overrides: Record<string, unknown>) => {
    const program = {};
    const shaders = [{}, {}];
    const buffers = [{}, {}, {}];
    const textureHandle = {};
    let shaderCount = 0;
    let bufferCount = 0;
    const gl = createFakeContext({
      createProgram: () => program,
      createShader: () => shaders[shaderCount++],
      createBuffer: () => buffers[bufferCount++],
      createTexture: () => textureHandle,
      ...overrides
    });
    return { gl, program, shaders, buffers, textureHandle };
  };

  it("deletes the program and shaders when linking fails", () => {
    const { gl, program, shaders } = createTrackedContext({ getProgramParameter: () => false });

    expect(createStillImageMeshRenderer(canvasWith(gl), texture)).toBeNull();
    expect(gl.deleteShader.mock.calls.map(([shader]) => shader)).toEqual(shaders);
    expect(gl.deleteProgram).toHaveBeenCalledWith(program);
  });

  it.each<[string, Record<string, unknown>]>([
    [
      "the texture upload throws",
      {
        texImage2D: () => {
          throw new Error("SecurityError");
        }
      }
    ],
    ["the texture upload reports a GL error", { getError: () => 1282 }],
    ["an attribute is missing", { getAttribLocation: () => -1 }]
  ])("deletes every allocation when %s", (_name, overrides) => {
    const { gl, program, shaders, buffers, textureHandle } = createTrackedContext(overrides);

    expect(createStillImageMeshRenderer(canvasWith(gl), texture)).toBeNull();
    expect(gl.deleteShader.mock.calls.map(([shader]) => shader)).toEqual(shaders);
    expect(gl.deleteProgram).toHaveBeenCalledWith(program);
    expect(gl.deleteBuffer.mock.calls.map(([buffer]) => buffer)).toEqual(buffers);
    expect(gl.deleteTexture).toHaveBeenCalledWith(textureHandle);
  });

  const createBindingTrackedContext = (overrides: Record<string, unknown> = {}) => {
    const state = {
      currentProgram: null as unknown,
      arrayBuffer: null as unknown,
      elementBuffer: null as unknown,
      texture2d: null as unknown,
      deletedWhileBound: [] as string[]
    };
    const tracked = createTrackedContext({
      useProgram: vi.fn((next: unknown) => {
        state.currentProgram = next;
      }),
      bindBuffer: vi.fn((target: string, buffer: unknown) => {
        if (target === "ARRAY_BUFFER") state.arrayBuffer = buffer;
        else state.elementBuffer = buffer;
      }),
      bindTexture: vi.fn((_target: string, handle: unknown) => {
        state.texture2d = handle;
      }),
      deleteProgram: vi.fn((target: unknown) => {
        if (target && target === state.currentProgram) state.deletedWhileBound.push("program");
      }),
      deleteBuffer: vi.fn((target: unknown) => {
        if (target && (target === state.arrayBuffer || target === state.elementBuffer)) {
          state.deletedWhileBound.push("buffer");
        }
      }),
      deleteTexture: vi.fn((target: unknown) => {
        if (target && target === state.texture2d) state.deletedWhileBound.push("texture");
      }),
      ...overrides
    });
    return { ...tracked, state };
  };

  it("unbinds the program before deleting it when a tainted texture upload throws SecurityError", () => {
    const { gl, program, state } = createBindingTrackedContext({
      texImage2D: () => {
        throw new DOMException("tainted canvas", "SecurityError");
      }
    });

    expect(createStillImageMeshRenderer(canvasWith(gl), texture)).toBeNull();
    expect(gl.useProgram).toHaveBeenCalledWith(program);
    expect(gl.useProgram).toHaveBeenLastCalledWith(null);
    expect(gl.deleteProgram).toHaveBeenCalledWith(program);
    const unbindOrder = gl.useProgram.mock.invocationCallOrder.at(-1) ?? Number.POSITIVE_INFINITY;
    expect(unbindOrder).toBeLessThan(gl.deleteProgram.mock.invocationCallOrder[0]);
    expect(state.currentProgram).toBeNull();
    expect(state.texture2d).toBeNull();
    expect(state.deletedWhileBound).toEqual([]);
  });

  it("unbinds program, buffers and texture before deleting them on dispose", () => {
    const { gl, state } = createBindingTrackedContext();
    const renderer = createStillImageMeshRenderer(canvasWith(gl), texture);
    expect(renderer?.draw(createCertifiedAvatarIllustrationPreviewMesh(defaultAvatarIllustrationRig()))).toBe(true);
    expect(state.currentProgram).not.toBeNull();
    expect(state.elementBuffer).not.toBeNull();

    renderer?.dispose(false);
    expect(state.currentProgram).toBeNull();
    expect([state.arrayBuffer, state.elementBuffer, state.texture2d]).toEqual([null, null, null]);
    expect(state.deletedWhileBound).toEqual([]);
  });

  it("resolves null for images that cannot become a texture", async () => {
    const fakeImage = (naturalWidth: number, fails: boolean) => {
      const image = {
        naturalWidth,
        naturalHeight: naturalWidth,
        crossOrigin: null as string | null,
        onload: null as null | (() => void),
        onerror: null as null | (() => void),
        set src(_value: string) {
          queueMicrotask(() => (fails ? image.onerror?.() : image.onload?.()));
        }
      };
      return image;
    };
    const load = (uri: string, image: ReturnType<typeof fakeImage>) =>
      loadStillImageMeshTexture(uri, () => image as unknown as HTMLImageElement);

    await expect(load("data:x", fakeImage(64, true))).resolves.toBeNull();
    await expect(load("data:x", fakeImage(0, false))).resolves.toBeNull();
    const remote = fakeImage(64, false);
    await expect(load("https://example.com/a.png", remote)).resolves.toMatchObject({ width: 64, height: 64 });
    expect(remote.crossOrigin).toBe("anonymous");
  });
});
