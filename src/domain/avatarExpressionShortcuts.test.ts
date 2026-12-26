import { expect, it } from "vitest";
import {
  canUseAvatarExpressionShortcuts,
  createTimedAvatarExpressionOverride,
  projectAvatarExpressions,
  resolveEffectiveAvatarExpression,
  type AvatarExpressionOverride
} from "./avatarExpressionShortcuts";
import {
  createDefaultScene,
  createSceneFromTemplate,
  createSource,
  toAndroidRenderGraph,
  toRenderGraph,
  type SceneDocument
} from "./scene";

it("resolves override, current tracking expression, then authored expression", () => {
  const override = createTimedAvatarExpressionOverride("timed-3s", "happy", 3000, 1000);
  const context = { override, trackingEnabled: true, trackingExpression: "angry", manualExpression: "surprised" } as const;
  expect(resolveEffectiveAvatarExpression({ ...context, now: 999 })).toBe("angry");
  expect(resolveEffectiveAvatarExpression({ ...context, now: 1000 })).toBe("happy");
  expect(resolveEffectiveAvatarExpression({ ...context, now: 3999 })).toBe("happy");
  expect(resolveEffectiveAvatarExpression({ ...context, now: 4000 })).toBe("angry");
  expect(resolveEffectiveAvatarExpression({ ...context, now: NaN })).toBe("angry");
  expect(resolveEffectiveAvatarExpression({ ...context, trackingEnabled: false, now: Infinity })).toBe("surprised");

  const hold = { expression: "neutral", mode: "hold" } as const;
  expect(resolveEffectiveAvatarExpression({ ...context, override: hold, now: NaN })).toBe("neutral");
});

it("rejects invalid duration, clock, deadline, or expression", () => {
  for (const duration of [-1, 0, NaN, Infinity, -Infinity]) {
    expect(createTimedAvatarExpressionOverride("timed-3s", "angry", duration, 1000)).toBeNull();
  }
  for (const now of [-1, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER]) {
    expect(createTimedAvatarExpressionOverride("timed-5s", "angry", 5000, now)).toBeNull();
  }
  const context = { trackingEnabled: false, trackingExpression: "neutral", manualExpression: "angry", now: 1 } as const;
  for (const override of [
    { mode: "hold", expression: "unknown" },
    { mode: "timed-3s", expression: "happy", startedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER + 1 },
    { mode: "timed-3s", expression: "happy", startedAt: 1, expiresAt: 1 },
    { mode: "timed-3s", expression: "happy", startedAt: NaN, expiresAt: 5000 }
  ]) {
    expect(resolveEffectiveAvatarExpression({ ...context, override: override as AvatarExpressionOverride })).toBe("angry");
  }
});

it("disables shortcuts in privacy scenes and when no supported avatar is visible", () => {
  const ordinary = createDefaultScene();
  const shield = createSceneFromTemplate("privacy-shield");
  const renamedShield = { ...shield, id: "other", name: "Other", sources: [...shield.sources, ...ordinary.sources] };
  expect(canUseAvatarExpressionShortcuts(ordinary)).toBe(true);
  expect(canUseAvatarExpressionShortcuts({ ...shield, sources: ordinary.sources })).toBe(false);
  expect(canUseAvatarExpressionShortcuts(renamedShield)).toBe(false);
  expect(canUseAvatarExpressionShortcuts({ ...ordinary, name: " Privacy Shield " })).toBe(false);
  expect(canUseAvatarExpressionShortcuts({ ...ordinary, name: "Blackout" })).toBe(false);

  const privacyPreset = { ...ordinary, preset: "privacy" };
  const blackout = { ...ordinary, blackout: true };
  expect(canUseAvatarExpressionShortcuts(privacyPreset)).toBe(false);
  expect(canUseAvatarExpressionShortcuts(blackout)).toBe(false);
  expect(canUseAvatarExpressionShortcuts({
    ...ordinary,
    sources: [...ordinary.sources.map((source) => ({ ...source, visible: false })), createSource("layered-rig")]
  })).toBe(false);
});

it("projects reactions to render graphs without changing source motion or authored data", () => {
  const sources = (["pngtuber", "live2d", "vrm"] as const).map((kind) => ({
    ...createSource(kind),
    id: kind,
    expression: "angry",
    mouthOpen: 0.5,
    blink: 0.2
  }));
  const scene: SceneDocument = { ...createDefaultScene(), sources };
  const project = (active: "happy" | null, trackingEnabled: boolean, trackingExpression: "neutral" | "surprised") =>
    projectAvatarExpressions(scene, { active, trackingEnabled, trackingExpression });
  const reaction = project("happy", true, "neutral");

  expect(reaction.sources).toEqual(sources.map((source) => ({ ...source, expression: "happy" })));
  expect(toRenderGraph(reaction).map(({ payload }) => payload.expression)).toEqual(["happy", "happy", "happy"]);
  expect(toAndroidRenderGraph(reaction).map(({ payload }) => payload.expression)).toEqual(["happy", "happy", "happy"]);
  expect(project(null, true, "surprised").sources).toEqual(sources.map((source) => ({ ...source, expression: "surprised" })));
  expect(project(null, false, "surprised")).toBe(scene);
  expect(scene.sources.map((source) => "expression" in source ? source.expression : undefined)).toEqual(["angry", "angry", "angry"]);
});
