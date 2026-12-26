import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isAvatarExpression, type AvatarExpression } from "../domain/avatar";
import {
  canUseAvatarExpressionShortcuts,
  createTimedAvatarExpressionOverride,
  getActiveAvatarExpressionOverride,
  type AvatarExpressionOverride,
  type ReactionMode
} from "../domain/avatarExpressionShortcuts";
import type { SceneDocument } from "../domain/scene";

export type AvatarExpressionControls = {
  mode: ReactionMode;
  setMode: (mode: ReactionMode) => void;
  active: AvatarExpression | null;
  activeMode: ReactionMode | null;
  enabled: boolean;
  press: (expression: AvatarExpression) => void;
  clear: () => void;
};

// Transition callbacks need the last committed frame even as avatar motion changes.
export function useProgramSceneRef(scene: SceneDocument) {
  const ref = useRef(scene);
  useLayoutEffect(() => {
    ref.current = scene;
  }, [scene]);
  return ref;
}

export function useAvatarExpressionOverride(scene: SceneDocument) {
  const enabled = canUseAvatarExpressionShortcuts(scene);
  const [mode, updateMode] = useState<ReactionMode>("timed-3s");
  const [selection, setSelection] = useState<{ sceneId: string; override: AvatarExpressionOverride } | null>(null);
  const latestMode = useRef(mode);
  const latestSelection = useRef(selection);
  const latestScene = useRef({ id: scene.id, enabled });
  const now = Date.now();
  const updateSelection = useCallback((next: typeof selection) => {
    latestSelection.current = next;
    setSelection(next);
  }, []);

  const clear = useCallback(() => {
    if (latestSelection.current) updateSelection(null);
  }, [updateSelection]);

  const expire = useCallback((now: number) => {
    if (latestSelection.current && !getActiveAvatarExpressionOverride(latestSelection.current.override, now)) {
      clear();
    }
  }, [clear]);

  const suspend = useCallback(() => {
    latestScene.current.enabled = false;
    clear();
  }, [clear]);

  useLayoutEffect(() => {
    latestScene.current = { id: scene.id, enabled };
    if (!enabled || latestSelection.current?.sceneId !== scene.id) clear();
  }, [clear, enabled, scene.id]);

  useLayoutEffect(() => {
    expire(now);
  });

  useEffect(() => {
    const override = selection?.override;
    if (!override || override.mode === "hold") return undefined;

    const expiresAt = override.expiresAt;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (latestSelection.current !== selection) return;
      const now = Date.now();
      expire(now);
      if (latestSelection.current === selection) {
        timer = setTimeout(schedule, expiresAt - now);
      }
    }
    schedule();
    return () => clearTimeout(timer);
  }, [expire, selection]);

  const setMode = useCallback((next: ReactionMode) => {
    latestMode.current = next;
    updateMode(next);
  }, []);

  const press = useCallback((expression: AvatarExpression) => {
    const { id, enabled: canPress } = latestScene.current;
    if (!canPress || !isAvatarExpression(expression)) return;

    const now = Date.now();
    const currentMode = latestMode.current;
    expire(now);
    if (currentMode === "hold" && latestSelection.current?.override.expression === expression) {
      clear();
      return;
    }

    const next: AvatarExpressionOverride | null = currentMode === "hold"
      ? { mode: "hold", expression }
      : createTimedAvatarExpressionOverride(currentMode, expression, currentMode === "timed-3s" ? 3000 : 5000, now);
    if (next) updateSelection({ sceneId: id, override: next });
  }, [clear, expire, updateSelection]);

  const override = enabled && selection?.sceneId === scene.id
    ? getActiveAvatarExpressionOverride(selection.override, now)
    : null;
  const controls: AvatarExpressionControls = {
    mode, setMode, active: override?.expression ?? null, activeMode: override?.mode ?? null, enabled, press, clear
  };
  return { controls, expire, suspend };
}
