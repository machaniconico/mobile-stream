import { describe, expect, it } from "vitest";
import { createNativeCompositionReport } from "./nativeComposition";
import { createDefaultScene, createSource, setVisibility, updateSource } from "./scene";

const appGroupAvatarUri = "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.png";
const appGroupVrmUri = "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.vrm";
const androidAppVrmUri = "file:///data/user/0/com.mobilelivecaster/files/scene-assets/avatar.glb";
const appGroupLive2DUri = "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/hiyori/hiyori.model3.json";

const screenSource = () => ({ ...createSource("screen"), id: "source-screen", visible: true });
const live2dSource = (id: string) => ({
  ...createSource("live2d"),
  id,
  visible: true,
  modelJsonUri: appGroupLive2DUri
});
// 配列の順がそのまま重なり順 (後ろほど上)
const sceneWithSources = (...sources: ReturnType<typeof createDefaultScene>["sources"]) => ({
  ...createDefaultScene(),
  sources
});

describe("native composition report", () => {
  it("warns when a visible source is below the native screen capture layer", () => {
    const report = createNativeCompositionReport(createDefaultScene());

    expect(report.status).toBe("warn");
    expect(report.coverage).toBe("preview-only-overlays");
    expect(report.requiresNativeCompositor).toBe(true);
    expect(report.screenSourceCount).toBe(1);
    expect(report.avatarSourceCount).toBe(1);
    expect(report.nativeOverlayCount).toBe(4);
    expect(report.stillImageOverlayCount).toBe(1);
    expect(report.textOverlayCount).toBe(2);
    expect(report.captionOverlayCount).toBe(1);
    expect(report.chatOverlayCount).toBe(1);
    expect(report.previewOnlySourceCount).toBe(1);
    expect(report.unsupportedSourceKinds).toEqual(["solid"]);
    expect(report.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["native-compositor-solid"])
    );
  });

  it("passes when native-supported overlays are above the screen layer", () => {
    const scene = updateSource(
      setVisibility(createDefaultScene(), "source-background", false),
      "source-avatar",
      (source) => (source.kind === "pngtuber" ? { ...source, imageUri: appGroupAvatarUri } : source)
    );

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("pass");
    expect(report.coverage).toBe("native-overlays");
    expect(report.requiresNativeCompositor).toBe(false);
    expect(report.nativeOverlayCount).toBe(4);
    expect(report.stillImageOverlayCount).toBe(1);
    expect(report.textOverlayCount).toBe(2);
    expect(report.captionOverlayCount).toBe(1);
    expect(report.chatOverlayCount).toBe(1);
    expect(report.previewOnlySourceCount).toBe(0);
    expect(report.assetIssueCount).toBe(0);
    expect(report.fileBackedAssetIssueCount).toBe(0);
    expect(report.issues).toHaveLength(0);
  });

  it("warns when native still-image overlays use host-sandbox file URLs", () => {
    const scene = updateSource(
      setVisibility(createDefaultScene(), "source-background", false),
      "source-avatar",
      (source) =>
        source.kind === "pngtuber"
          ? {
              ...source,
              imageUri: "file:///var/mobile/Containers/Data/Application/APP/Documents/avatar.png"
            }
          : source
    );

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("warn");
    expect(report.coverage).toBe("native-overlays");
    expect(report.assetIssueCount).toBe(1);
    expect(report.fileBackedAssetIssueCount).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toEqual(["native-compositor-asset-file-sandbox"]);
    expect(report.recommendedNextStep).toContain("App Group");
  });

  it.each([
    ["iOS App Group", appGroupVrmUri],
    ["Android app-local scene assets", androidAppVrmUri]
  ])("renders a prepared VRM model from %s as a native overlay", (_location, modelUri) => {
    const scene = updateSource(
      setVisibility(createDefaultScene(), "source-background", false),
      "source-avatar",
      (source) =>
        source.kind === "pngtuber"
          ? {
              ...createSource("vrm"),
              id: source.id,
              visible: true,
              modelUri,
              transform: source.transform
            }
          : source
    );

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("pass");
    expect(report.avatarSourceCount).toBe(1);
    expect(report.nativeOverlayCount).toBe(4);
    expect(report.previewOnlySourceCount).toBe(0);
    expect(report.assetIssueCount).toBe(0);
    expect(report.unsupportedSourceKinds).toEqual([]);
    expect(report.issues).toHaveLength(0);
  });

  it("treats a visible live2d overlay above the screen as a native overlay", () => {
    const report = createNativeCompositionReport(sceneWithSources(screenSource(), live2dSource("source-live2d")));

    expect(report.coverage).toBe("native-overlays");
    expect(report.status).toBe("pass");
    expect(report.avatarSourceCount).toBe(1);
    expect(report.nativeOverlayCount).toBe(1);
    expect(report.previewOnlySourceCount).toBe(0);
    expect(report.unsupportedSourceKinds).toEqual([]);
    expect(report.issues).toEqual([]);
  });

  it("keeps a live2d source below the screen preview-only", () => {
    const report = createNativeCompositionReport(sceneWithSources(live2dSource("source-live2d"), screenSource()));

    expect(report.coverage).toBe("preview-only-overlays");
    expect(report.status).toBe("warn");
    expect(report.unsupportedSourceKinds).toEqual(["live2d"]);
    expect(report.recommendedNextStep).not.toContain("renderer lands");
  });

  it("warns when more than one visible live2d overlay is configured", () => {
    const report = createNativeCompositionReport(
      sceneWithSources(screenSource(), live2dSource("source-live2d"), live2dSource("source-live2d-second"))
    );

    expect(report.coverage).toBe("native-overlays");
    expect(report.status).toBe("warn");
    const limitIssues = report.issues.filter((issue) => issue.code === "native-compositor-live2d-source-limit");
    expect(limitIssues).toHaveLength(1);
    expect(limitIssues[0]?.sourceId).toBe("source-live2d-second");
  });

  it.each([
    ["missing", "", "native-compositor-vrm-model-missing"],
    ["remote", "https://example.test/avatar.vrm", "native-compositor-vrm-model-remote"],
    [
      "an unprepared Android content URI",
      "content://com.android.providers.downloads.documents/document/avatar.vrm",
      "native-compositor-vrm-model-uri-scheme"
    ],
    [
      "relative",
      "models/avatar.vrm",
      "native-compositor-vrm-model-relative"
    ],
    [
      "unsupported extension",
      "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar.bin",
      "native-compositor-vrm-model-extension"
    ],
    [
      "host sandbox",
      "file:///var/mobile/Containers/Data/Application/APP/Documents/avatar.vrm",
      "native-compositor-vrm-model-file-sandbox"
    ],
    [
      "raw path traversal",
      "/data/user/0/com.mobilelivecaster/files/scene-assets/../private/avatar.vrm",
      "native-compositor-vrm-model-file-sandbox"
    ],
    [
      "percent-encoded path traversal",
      "file:///data/user/0/com.mobilelivecaster/files/scene-assets/%2e%2e/private/avatar.vrm",
      "native-compositor-vrm-model-file-sandbox"
    ]
  ])("warns when a native VRM model URI is %s", (_case, modelUri, expectedCode) => {
    const scene = updateSource(
      setVisibility(createDefaultScene(), "source-background", false),
      "source-avatar",
      (source) =>
        source.kind === "pngtuber"
          ? {
              ...createSource("vrm"),
              id: source.id,
              visible: true,
              modelUri,
              transform: source.transform
            }
          : source
    );

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("warn");
    expect(report.coverage).toBe("native-overlays");
    expect(report.previewOnlySourceCount).toBe(0);
    expect(report.unsupportedSourceKinds).toEqual([]);
    expect(report.assetIssueCount).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toEqual([expectedCode]);
  });

  it("warns when a scene exceeds the one-VRM native renderer limit", () => {
    const first = updateSource(
      setVisibility(createDefaultScene(), "source-background", false),
      "source-avatar",
      (source) =>
        source.kind === "pngtuber"
          ? {
              ...createSource("vrm"),
              id: source.id,
              visible: true,
              modelUri: appGroupVrmUri,
              transform: source.transform
            }
          : source
    );
    const second = {
      ...createSource("vrm"),
      id: "source-avatar-second",
      visible: true,
      modelUri: "file:///private/var/mobile/Containers/Shared/AppGroup/ABCDEF/avatar-second.vrm"
    };
    const scene = { ...first, sources: [...first.sources, second] };

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("warn");
    expect(report.avatarSourceCount).toBe(2);
    expect(report.assetIssueCount).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain("native-compositor-vrm-source-limit");
  });

  it("warns when native still-image overlays use URI schemes the iOS extension cannot load", () => {
    const scene = updateSource(
      setVisibility(createDefaultScene(), "source-background", false),
      "source-avatar",
      (source) =>
        source.kind === "pngtuber"
          ? {
              ...source,
              imageUri: "content://media/external/images/media/42"
            }
          : source
    );

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("warn");
    expect(report.assetIssueCount).toBe(1);
    expect(report.fileBackedAssetIssueCount).toBe(0);
    expect(report.issues[0]?.code).toBe("native-compositor-asset-uri-scheme");
    expect(report.issues[0]?.message).toContain("Android content URI");
  });

  it("keeps diagnostics stable when file paths contain literal percent characters", () => {
    const scene = updateSource(
      setVisibility(createDefaultScene(), "source-background", false),
      "source-avatar",
      (source) =>
        source.kind === "pngtuber"
          ? {
              ...source,
              imageUri: "/var/mobile/Containers/Data/Application/APP/Documents/100%ready/avatar.png"
            }
          : source
    );

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("warn");
    expect(report.assetIssueCount).toBe(1);
    expect(report.issues[0]?.code).toBe("native-compositor-asset-file-sandbox");
  });

  it("passes for screen-only native publishing", () => {
    const scene = createDefaultScene().sources
      .filter((source) => source.kind !== "screen")
      .reduce((currentScene, source) => setVisibility(currentScene, source.id, false), createDefaultScene());

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("pass");
    expect(report.coverage).toBe("screen-only");
    expect(report.requiresNativeCompositor).toBe(false);
    expect(report.nativeOverlayCount).toBe(0);
    expect(report.textOverlayCount).toBe(0);
    expect(report.captionOverlayCount).toBe(0);
    expect(report.chatOverlayCount).toBe(0);
    expect(report.previewOnlySourceCount).toBe(0);
    expect(report.issues).toHaveLength(0);
  });

  it("warns when every visible source needs native composition", () => {
    const scene = setVisibility(createDefaultScene(), "source-screen", false);

    const report = createNativeCompositionReport(scene);

    expect(report.status).toBe("warn");
    expect(report.coverage).toBe("no-screen-capture");
    expect(report.screenSourceCount).toBe(0);
    expect(report.nativeOverlayCount).toBe(5);
    expect(report.textOverlayCount).toBe(2);
    expect(report.captionOverlayCount).toBe(1);
    expect(report.chatOverlayCount).toBe(1);
    expect(report.requiresNativeCompositor).toBe(true);
  });
});
