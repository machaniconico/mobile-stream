import { isAvatarExpression, type AvatarExpression } from "./avatar";
import { privacyShieldSceneId, type SceneDocument } from "./scene";

export type ReactionMode = "timed-3s" | "timed-5s" | "hold";

export type AvatarExpressionOverride =
  | { mode: "hold"; expression: AvatarExpression }
  | { mode: Exclude<ReactionMode, "hold">; expression: AvatarExpression; startedAt: number; expiresAt: number };

const isValidTime = (time: number): boolean =>
  Number.isFinite(time) && time >= 0 && time <= Number.MAX_SAFE_INTEGER;

export function createTimedAvatarExpressionOverride(
  mode: Exclude<ReactionMode, "hold">,
  expression: AvatarExpression,
  durationMs: number,
  now: number
): AvatarExpressionOverride | null {
  const expiresAt = now + durationMs;
  if (!isAvatarExpression(expression) || !isValidTime(now) || !isValidTime(expiresAt) ||
      expiresAt <= now || !Number.isFinite(durationMs)) {
    return null;
  }
  return { mode, expression, startedAt: now, expiresAt };
}

export function getActiveAvatarExpressionOverride(
  override: AvatarExpressionOverride | null,
  now: number
): AvatarExpressionOverride | null {
  if (!override || !isAvatarExpression(override.expression)) return null;
  if (override.mode === "hold") return override;
  if (override.mode !== "timed-3s" && override.mode !== "timed-5s") return null;
  return isValidTime(now) && isValidTime(override.startedAt) && isValidTime(override.expiresAt) &&
    now >= override.startedAt && now < override.expiresAt ? override : null;
}

type TrackingExpressionContext = {
  trackingEnabled: boolean;
  trackingExpression: AvatarExpression;
};

function selectExpression<Manual extends string>(
  active: AvatarExpression | null,
  { trackingEnabled, trackingExpression }: TrackingExpressionContext,
  manualExpression: Manual
): AvatarExpression | Manual {
  return active ?? (trackingEnabled ? trackingExpression : manualExpression);
}

export function resolveEffectiveAvatarExpression<Manual extends string>(
  { override, manualExpression, now, ...tracking }: TrackingExpressionContext & {
    override: AvatarExpressionOverride | null;
    manualExpression: Manual;
    now: number;
  }
): AvatarExpression | Manual {
  return selectExpression(getActiveAvatarExpressionOverride(override, now)?.expression ?? null, tracking, manualExpression);
}

const isExpressionSource = (source: SceneDocument["sources"][number]) =>
  source.kind === "pngtuber" || source.kind === "live2d" || source.kind === "vrm";

export function canUseAvatarExpressionShortcuts(scene: SceneDocument): boolean {
  const name = scene.name.trim().toLowerCase();
  return scene.id !== privacyShieldSceneId && name !== "privacy shield" && name !== "blackout" &&
    !("preset" in scene && scene.preset === "privacy") && !("blackout" in scene && scene.blackout === true) &&
    !scene.sources.some((source) => source.id === "source-privacy-shield-background") &&
    scene.sources.some((source) => source.visible && isExpressionSource(source));
}

export function projectAvatarExpressions(
  scene: SceneDocument,
  context: TrackingExpressionContext & { active: AvatarExpression | null }
): SceneDocument {
  const active = canUseAvatarExpressionShortcuts(scene) ? context.active : null;
  let changed = false;
  const sources = scene.sources.map((source) => {
    if (!isExpressionSource(source)) return source;
    const expression = selectExpression(source.visible ? active : null, context, source.expression);
    if (expression === source.expression) return source;
    changed = true;
    return { ...source, expression };
  });
  return changed ? { ...scene, sources } : scene;
}
