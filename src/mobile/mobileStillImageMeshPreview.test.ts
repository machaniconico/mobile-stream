import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Image: "img",
  Pressable: "button",
  Text: "span",
  View: "div",
  StyleSheet: { create: <T>(styles: T): T => styles }
}));

import { createStillImageMeshPreviewPose as createWebPose } from "../app/webStillImageMeshPreview";
import { createCertifiedAvatarIllustrationPreviewMesh } from "../domain/avatarIllustrationMesh";
import { defaultAvatarIllustrationRig, defaultAvatarMotion, type AvatarIllustrationRig } from "../domain/scene";
import { createStillImageMeshPreviewPose } from "../domain/stillImageMeshPreviewPose";
import {
  MobileStillImageAvatarFrame,
  MobileStillImageAvatarPreview,
  MobileStillImageRecoveryList
} from "./MobileStillImageAvatarPreview";
import { MobileStillImageRigMapCard } from "./MobileStillImageRigMapCard";
import {
  buildMobileStillImageMeshPreviewModel,
  describeMobileStillImageMesh,
  describeMobileStillImageRigMap,
  hasMobileStillImageSourceFailed,
  mobileStillImageLatticeSampleLimit,
  reduceMobileStillImageLoadState,
  reportMobileStillImageSourceLoad,
  retryMobileStillImageSourceLoad
} from "./mobileStillImageMeshPreview";

const maximumLatticePoints = mobileStillImageLatticeSampleLimit.columns * mobileStillImageLatticeSampleLimit.rows;
const idle = defaultAvatarMotion();
const extreme = defaultAvatarMotion({
  headYaw: 1,
  headPitch: -1,
  headRoll: 1,
  headX: 1,
  headY: -1,
  meshWarp: 1,
  depthTilt: 1,
  hairSway: -1,
  shoulderSway: 1,
  mouthDeform: 1,
  leftEyeSquint: 1,
  rightEyeSquint: 1
});
const corrupt = {
  ...idle,
  headYaw: Number.NaN,
  headPitch: Number.POSITIVE_INFINITY,
  headRoll: Number.NaN,
  headX: 1e308,
  headY: Number.NEGATIVE_INFINITY,
  bodyLean: Number.NaN,
  bodyBounce: Number.NaN,
  breathing: Number.NaN,
  depthTilt: Number.NaN,
  meshWarp: Number.POSITIVE_INFINITY,
  hairSway: Number.NaN,
  shoulderSway: Number.NaN,
  mouthDeform: Number.NaN,
  leftEyeSquint: Number.NaN,
  rightEyeSquint: Number.POSITIVE_INFINITY
};

const expectPercent = (value: number) => {
  expect(Number.isFinite(value)).toBe(true);
  expect(value).toBeGreaterThanOrEqual(0);
  expect(value).toBeLessThanOrEqual(100);
};

const expectBoundedModel = (model: ReturnType<typeof buildMobileStillImageMeshPreviewModel>) => {
  expectPercent(model.rigMap.faceBand.top);
  expectPercent(model.rigMap.faceBand.height);
  expectPercent(model.rigMap.faceBand.top + model.rigMap.faceBand.height);
  model.rigMap.lines.forEach((line) => expectPercent(line.yPercent));
  model.rigMap.anchors.forEach((anchor) => {
    expectPercent(anchor.xPercent);
    expectPercent(anchor.yPercent);
  });
  expect(model.latticePoints.length).toBeLessThanOrEqual(maximumLatticePoints);
  model.latticePoints.forEach((point) => {
    expectPercent(point.xPercent);
    expectPercent(point.yPercent);
  });
  expect(JSON.stringify(model.stageTransform)).not.toMatch(/NaN|Infinity|null/);
};

describe("still-image preview pose parity", () => {
  it("is the same function for Web and Mobile", () => {
    expect(createWebPose).toBe(createStillImageMeshPreviewPose);
  });

  it("keeps independent eye squints over the shared blink", () => {
    const winking = defaultAvatarMotion({ leftEyeSquint: 0.8, rightEyeSquint: 0 });
    expect(createStillImageMeshPreviewPose(winking, 0.4, 0)).toMatchObject({ leftBlink: 0.8, rightBlink: 0 });
    expect(createStillImageMeshPreviewPose(idle, 0.4, 0)).toMatchObject({ leftBlink: 0.4, rightBlink: 0.4 });
  });

  it("weights yaw and warp together", () => {
    const motion = defaultAvatarMotion({ headYaw: 0.5, meshWarp: 0.7 });
    expect(createStillImageMeshPreviewPose(motion, 0, 0).headYaw).toBeCloseTo(0.5 + 0.7 * (4.5 / 7), 10);
  });

  it("clamps non-finite inputs", () => {
    const pose = createStillImageMeshPreviewPose(corrupt, Number.NaN, Number.POSITIVE_INFINITY);
    expect(pose).toMatchObject({ headYaw: 0, leftBlink: 0, rightBlink: 0, mouthOpen: 0, mouthDeform: 0 });
    const mesh = createCertifiedAvatarIllustrationPreviewMesh(defaultAvatarIllustrationRig(), pose);
    expect(mesh.positions.every(Number.isFinite)).toBe(true);
  });
});

describe("buildMobileStillImageMeshPreviewModel", () => {
  it("certifies an idle mesh and reports its grid", () => {
    const model = buildMobileStillImageMeshPreviewModel(defaultAvatarIllustrationRig(), idle, 0, 0);
    expect(model.mesh).toMatchObject({
      foldFree: true,
      clamped: false,
      displacementScale: 1,
      maxDisplacement: 0,
      columns: 8,
      rows: 16,
      vertexCount: 153,
      triangleCount: 256
    });
    expect(model.latticePoints).toHaveLength(153);
    expect(model.latticePoints.some((point) => point.displaced)).toBe(false);
    expect(describeMobileStillImageMesh(model.mesh)).toEqual({ label: "メッシュ 8×16・折れなし", tone: "ready" });
  });

  it("uses the certified mesh of the shared pose", () => {
    const rig = defaultAvatarIllustrationRig();
    const model = buildMobileStillImageMeshPreviewModel(rig, extreme, 1, 1);
    const mesh = createCertifiedAvatarIllustrationPreviewMesh(rig, createWebPose(extreme, 1, 1));
    expect(model.mesh?.maxDisplacement).toBe(mesh.maxDisplacement);
    expect(model.mesh?.displacementScale).toBe(mesh.appliedScale);
    // An 8x16 grid is not thinned, so dots and vertices share indices.
    expect(model.latticePoints[75]).toMatchObject({
      xPercent: mesh.positions[150] * 100,
      yPercent: mesh.positions[151] * 100
    });
  });

  it.each([
    [4, 8],
    [8, 16],
    [16, 32]
  ])("stays fold-free and bounded at extreme poses on a %i×%i grid", (meshColumns, meshRows) => {
    for (const overrides of [{}, { eyeLineY: 0.4, mouthLineY: 0.47 }, { leftEyeX: 0.05, rightEyeX: 0.95 }]) {
      const rig = defaultAvatarIllustrationRig({ meshColumns, meshRows, ...overrides });
      for (const motion of [extreme, defaultAvatarMotion({ ...extreme, headYaw: -1, headPitch: 1, hairSway: 1 })]) {
        const model = buildMobileStillImageMeshPreviewModel(rig, motion, 1, 1);
        expect(model.mesh?.foldFree).toBe(true);
        expect(model.mesh?.minimumTriangleAreaRatio).toBeGreaterThan(0);
        expect(model.latticePoints.some((point) => point.displaced)).toBe(true);
        expectBoundedModel(model);
      }
    }
  });

  it("never drops a wink when thinning the densest grid", () => {
    const rig = defaultAvatarIllustrationRig({ meshColumns: 16, meshRows: 32 });
    const wink = defaultAvatarMotion({ leftEyeSquint: 1, rightEyeSquint: 0 });
    const model = buildMobileStillImageMeshPreviewModel(rig, wink, 0, 0);
    expect(model.latticePoints).toHaveLength(maximumLatticePoints);
    const displaced = model.latticePoints.filter((point) => point.displaced);
    expect(displaced.length).toBeGreaterThan(0);
    expect(displaced.every((point) => point.xPercent < 50)).toBe(true);
  });

  it("flags attenuated displacement as clamped while staying fold-free", () => {
    const rig = defaultAvatarIllustrationRig({ meshColumns: 16, meshRows: 32, eyeLineY: 0.45, mouthLineY: 0.8 });
    const model = buildMobileStillImageMeshPreviewModel(rig, extreme, 1, 1);
    expect(model.mesh).toMatchObject({ clamped: true, foldFree: true });
    expect(model.mesh?.displacementScale).toBeGreaterThan(0);
    expect(model.mesh?.displacementScale).toBeLessThan(1);
    expect(describeMobileStillImageMesh(model.mesh)).toEqual({ label: "メッシュ 16×32・変位クランプ済", tone: "review" });
    expect(describeMobileStillImageMesh({ ...model.mesh!, foldFree: false })).toEqual({
      label: "メッシュ 16×32・折れを検出",
      tone: "blocked"
    });
  });

  it("skips the mesh and keeps the legacy transform for slices-v1", () => {
    const rig = defaultAvatarIllustrationRig({ deformationMode: "slices-v1" });
    const model = buildMobileStillImageMeshPreviewModel(rig, extreme, 1, 1);
    expect(model.mesh).toBeNull();
    expect(model.latticePoints).toEqual([]);
    expect(model.stageTransform.map((entry) => Object.keys(entry)[0])).toEqual([
      "translateX",
      "translateY",
      "rotate",
      "skewX",
      "skewY",
      "scaleX",
      "scaleY"
    ]);
    expectBoundedModel(model);
  });

  it("keeps only whole-avatar placement for mesh-v1", () => {
    const motion = defaultAvatarMotion({ headX: 0.5, shoulderSway: 0.25, headRoll: 0.5, meshWarp: 1, headYaw: 1 });
    const model = buildMobileStillImageMeshPreviewModel(defaultAvatarIllustrationRig(), motion, 0, 0);
    expect(model.stageTransform).toEqual([
      { translateX: 0.5 * 72 + 0.25 * (12 + 0.62 * 12) },
      { translateY: 0 },
      { rotate: "9deg" }
    ]);
  });

  it.each(["mesh-v1", "slices-v1"] as const)("returns finite clamped output for corrupt %s input", (deformationMode) => {
    const rig: AvatarIllustrationRig = {
      ...defaultAvatarIllustrationRig({ deformationMode }),
      faceCenterX: Number.NaN,
      faceCenterY: 9,
      faceRange: Number.POSITIVE_INFINITY,
      hairLineY: -4,
      shoulderLineY: Number.NaN,
      leftEyeX: -1,
      rightEyeX: 2,
      eyeLineY: Number.NaN,
      mouthLineY: Number.NEGATIVE_INFINITY,
      meshColumns: Number.NaN,
      meshRows: 1e9
    };
    const model = buildMobileStillImageMeshPreviewModel(rig, corrupt, Number.NaN, Number.NaN);
    expectBoundedModel(model);
    if (model.mesh) {
      expect(model.mesh.foldFree).toBe(true);
    }
  });

  it("summarizes the rig map for screen readers", () => {
    const model = buildMobileStillImageMeshPreviewModel(defaultAvatarIllustrationRig(), idle, 0, 0);
    expect(describeMobileStillImageRigMap(model)).toBe(
      "リグマップ。メッシュ 8×16・折れなし。生え際 34%、目 35%、口 50%、肩 62%"
    );
  });
});

type ElementProps = Record<string, unknown> & { children?: ReactNode };

const findElements = (node: ReactNode, type: string): ReactElement<ElementProps>[] => {
  if (Array.isArray(node)) {
    return node.flatMap((child) => findElements(child, type));
  }
  if (!isValidElement<ElementProps>(node)) {
    return [];
  }
  return [...(node.type === type ? [node] : []), ...findElements(node.props.children, type)];
};

describe("still-image load states", () => {
  const props = {
    imageUri: "file:///avatar.png",
    rig: defaultAvatarIllustrationRig(),
    motion: idle,
    blink: 0,
    mouthOpen: 0,
    retryCount: 0
  };

  it("keeps a failure until the preview is remounted", () => {
    expect(reduceMobileStillImageLoadState("loading", "load")).toBe("ready");
    expect(reduceMobileStillImageLoadState("loading", "error")).toBe("error");
    expect(reduceMobileStillImageLoadState("ready", "error")).toBe("error");
    expect(reduceMobileStillImageLoadState("error", "load")).toBe("error");
  });

  it("remounts the stateful preview for another picture or a retry", () => {
    const key = MobileStillImageAvatarPreview(props).key;
    expect(MobileStillImageAvatarPreview({ ...props }).key).toBe(key);
    expect(MobileStillImageAvatarPreview({ ...props, imageUri: "file:///other.png" }).key).not.toBe(key);
    expect(MobileStillImageAvatarPreview({ ...props, retryCount: 1 }).key).not.toBe(key);
  });

  it("shows a loading cue over the image until it loads", () => {
    const markup = renderToStaticMarkup(createElement(MobileStillImageAvatarPreview, props));
    expect(markup).toContain("画像を読込中");
    expect(markup).toContain("静止画アバター。メッシュ 8×16・折れなし");
    const onLoadEvent = vi.fn();
    const frame = MobileStillImageAvatarFrame({ ...props, phase: "ready", onLoadEvent });
    expect(renderToStaticMarkup(frame)).not.toContain("画像を読込中");
    const [image] = findElements(frame, "img");
    (image.props.onLoad as () => void)();
    (image.props.onError as () => void)();
    expect(onLoadEvent.mock.calls).toEqual([["load"], ["error"]]);
  });

  it("shows a failure inside the clipped source box without any control", () => {
    const frame = MobileStillImageAvatarFrame({ ...props, phase: "error", onLoadEvent: vi.fn() });
    expect(findElements(frame, "img")).toEqual([]);
    expect(findElements(frame, "button")).toEqual([]);
    expect(findElements(frame, "span").map((text) => text.props.children)).toContain("画像を読み込めません");
  });

  it("records failures per picture and clears them for a retry or a new picture", () => {
    const failed = reportMobileStillImageSourceLoad({}, "a", "file:///a.png", "error");
    expect(hasMobileStillImageSourceFailed(failed, "a", "file:///a.png")).toBe(true);
    expect(hasMobileStillImageSourceFailed(failed, "a", "file:///b.png")).toBe(false);
    expect(hasMobileStillImageSourceFailed(failed, "b", "file:///a.png")).toBe(false);
    expect(reportMobileStillImageSourceLoad(failed, "a", "file:///a.png", "error")).toBe(failed);

    const retried = retryMobileStillImageSourceLoad(failed, "a");
    expect(retried.a).toEqual({ imageUri: "file:///a.png", status: "loading", retryCount: 1 });
    expect(retryMobileStillImageSourceLoad(retried, "a")).toBe(retried);
    expect(retryMobileStillImageSourceLoad(retried, "missing")).toBe(retried);
    // The count survives later reports, so the preview is not remounted again by them.
    expect(reportMobileStillImageSourceLoad(retried, "a", "file:///b.png", "loading").a.retryCount).toBe(1);
  });

  it("offers a 44pt reload button for each failed source", () => {
    const onRetry = vi.fn();
    const list = MobileStillImageRecoveryList({ failures: [{ id: "a", name: "アバター" }], onRetry });
    const [retry] = findElements(list, "button");
    expect(retry.props.accessibilityLabel).toBe("「アバター」の画像を再読み込み");
    const style = (retry.props.style as (state: { pressed: boolean }) => { minHeight?: number }[])({ pressed: false });
    expect(style[0].minHeight).toBeGreaterThanOrEqual(44);
    (retry.props.onPress as () => void)();
    expect(onRetry).toHaveBeenCalledWith("a");
    expect(findElements(MobileStillImageRecoveryList({ failures: [], onRetry }), "button")).toEqual([]);
  });
});

describe("MobileStillImageRigMapCard", () => {
  const render = (deformationMode: "mesh-v1" | "slices-v1") =>
    MobileStillImageRigMapCard({
      rig: defaultAvatarIllustrationRig({ deformationMode }),
      motion: idle,
      blink: 0,
      mouthOpen: 0
    });

  it("shows the certification badge and hides decorative nodes from screen readers", () => {
    const card = render("mesh-v1");
    const views = findElements(card, "div");
    const map = views.find((view) => view.props.accessibilityRole === "image");
    expect(map?.props.accessibilityLabel).toContain("メッシュ 8×16・折れなし");
    const [plot] = findElements(map?.props.children, "div");
    expect(plot.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(plot.props.accessibilityElementsHidden).toBe(true);
    const markup = renderToStaticMarkup(card);
    expect(markup).toContain("メッシュ 8×16・折れなし");
    expect(markup).toContain("画像の画素は変形しません");
  });

  it("shows the anchors without a lattice for slices-v1", () => {
    const markup = renderToStaticMarkup(render("slices-v1"));
    expect(markup).toContain("従来方式・メッシュ認定なし");
    expect(markup).not.toContain("適用率");
    for (const label of ["H", "E", "M", "S", "F", "L", "R"]) {
      expect(markup).toContain(`>${label}</span>`);
    }
  });
});
