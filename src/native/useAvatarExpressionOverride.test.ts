import { readFileSync } from "node:fs";
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createDefaultScene, createSceneFromTemplate, type SceneDocument } from "../domain/scene";
import { projectAvatarExpressions } from "../domain/avatarExpressionShortcuts";
import { createNativeSceneTransitionRequest } from "../domain/nativeSceneTransition";
import { useAvatarExpressionOverride, useProgramSceneRef } from "./useAvatarExpressionOverride";

const main = createDefaultScene();
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mountHook() {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const host = {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    addEventListener() {},
    ownerDocument: { nodeType: 9, addEventListener() {} }
  };
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const mounted = root = createRoot(host as unknown as HTMLElement);
  let result: ReturnType<typeof useAvatarExpressionOverride>;
  let programSceneRef!: ReturnType<typeof useProgramSceneRef>;

  function Probe({ scene }: { scene: SceneDocument }) {
    result = useAvatarExpressionOverride(scene);
    programSceneRef = useProgramSceneRef(projectAvatarExpressions(scene, {
      active: result.controls.active, trackingEnabled: false, trackingExpression: "neutral"
    }));
    return null;
  }
  function render(scene = main) {
    act(() => mounted.render(createElement(StrictMode, null, createElement(Probe, { scene }))));
    return result;
  }

  render();
  return { render, current: () => result, programSceneRef };
}

it("freezes the latest projected reaction for a fade even after clearing the override", () => {
  const hook = mountHook();
  const { press, clear } = hook.current().controls;
  act(() => press("happy"));
  const fromScene = hook.programSceneRef.current;
  act(() => clear());
  const request = createNativeSceneTransitionRequest(fromScene, { kind: "fade", durationMs: 300 });
  expect(request.outgoingScene.sources).toContainEqual(expect.objectContaining({ expression: "happy" }));
  expect(hook.programSceneRef.current).toBe(main);
  expect(main.sources).not.toContainEqual(expect.objectContaining({ expression: "happy" }));
});

it.each(["../app/App.tsx", "../mobile/MobileApp.tsx"])("uses the live frame for all scene changes in %s", path => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  expect(source).toContain("const programSceneRef = useProgramSceneRef(scene)");
  for (const action of ["switchScene", "createScene", "duplicateScene"]) {
    const start = source.indexOf(`const ${action} = useCallback(`);
    expect(start).toBeGreaterThan(-1);
    const handler = source.slice(start, source.indexOf("  }, [", start));
    expect(handler).toMatch(/const fromScene = programSceneRef\.current;[\s\S]*clearExpressionOverride\(\)/);
    expect(handler).toMatch(/createNativeSceneTransitionRequest\(\s*fromScene,\s*sceneCollection\.transition/);
    expect(handler).toContain("startSceneTransitionPreview(fromScene, sceneCollection.transition)");
  }
});

it("refreshes timed presses and uses a changed mode only on the next press", () => {
  const hook = mountHook();
  const { press, setMode } = hook.current().controls;
  expect(hook.current().controls.mode).toBe("timed-3s");
  act(() => press("happy"));
  act(() => vi.advanceTimersByTime(1500));
  act(() => press("happy"));
  act(() => setMode("timed-5s"));
  expect(hook.current().controls).toMatchObject({ active: "happy", activeMode: "timed-3s", mode: "timed-5s" });

  act(() => vi.advanceTimersByTime(2999));
  expect(hook.current().controls.active).toBe("happy");
  act(() => vi.advanceTimersByTime(1));
  expect(hook.current().controls.active).toBeNull();

  act(() => press("angry"));
  act(() => vi.advanceTimersByTime(4999));
  expect(hook.current().controls).toMatchObject({ active: "angry", activeMode: "timed-5s" });
  act(() => vi.advanceTimersByTime(1));
  expect(hook.current().controls.active).toBeNull();
});

it("replaces a timed reaction with a hold, then toggles or clears it", () => {
  const hook = mountHook();
  const { press, setMode, clear } = hook.current().controls;
  act(() => press("surprised"));
  act(() => {
    setMode("hold");
    press("neutral");
  });
  act(() => vi.advanceTimersByTime(6000));
  expect(hook.current().controls).toMatchObject({ active: "neutral", activeMode: "hold" });

  act(() => press("happy"));
  expect(hook.current().controls.active).toBe("happy");
  act(() => press("happy"));
  expect(hook.current().controls.active).toBeNull();
  act(() => {
    press("angry");
    clear();
    clear();
  });
  expect(hook.current().controls.active).toBeNull();
});

it("clears the same timed reaction when the next press is in hold mode", () => {
  const hook = mountHook();
  const { press, setMode } = hook.current().controls;
  act(() => press("happy"));
  act(() => setMode("hold"));
  expect(hook.current().controls).toMatchObject({ active: "happy", activeMode: "timed-3s", mode: "hold" });
  act(() => press("happy"));
  expect(hook.current().controls.active).toBeNull();
});

it("clears after invalid or backward clock samples and never restores the old reaction", () => {
  const hook = mountHook();
  const { press } = hook.current().controls;
  for (const time of [NaN, Infinity, 9999]) {
    act(() => press("happy"));
    const clock = vi.spyOn(Date, "now").mockReturnValue(time);
    expect(hook.render().controls.active).toBeNull();
    clock.mockRestore();
    expect(hook.render().controls.active).toBeNull();
  }

  act(() => press("angry"));
  act(() => hook.current().expire(9999));
  expect(hook.current().controls.active).toBeNull();
});

it("clears on switch and when an avatar becomes hidden or Shield is requested", () => {
  const hook = mountHook();
  const { press, setMode } = hook.current().controls;
  act(() => {
    setMode("hold");
    press("happy");
  });
  expect(hook.render({ ...main, id: "different" }).controls.active).toBeNull();
  expect(hook.render().controls.active).toBeNull();
  act(() => press("angry"));
  const hidden = { ...main, sources: main.sources.map((source) => ({ ...source, visible: false })) };
  expect(hook.render(hidden).controls).toMatchObject({ active: null, enabled: false });
  act(() => press("neutral"));
  expect(hook.render().controls.active).toBeNull();

  act(() => {
    press("surprised");
    hook.current().suspend();
    press("happy");
  });
  expect(hook.current().controls.active).toBeNull();
  expect(hook.render(createSceneFromTemplate("privacy-shield")).controls.enabled).toBe(false);
  act(() => press("happy"));
  expect(hook.render().controls.active).toBeNull();
  act(() => press("neutral"));
  expect(hook.current().controls.active).toBe("neutral");
});
