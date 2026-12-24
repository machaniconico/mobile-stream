// S7 independent acceptance tests (SPEC §7.2, startup wiring). Locked before implementation.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOnboardingUiState,
  resolveInitialOnboardingVisibility,
  selectOnboardingPresentation
} from "../domain/onboarding";
import { createOnboardingController } from "../native/useOnboardingController";
import { loadOnboardingState, saveOnboardingState } from "./onboardingStore";

const rn = vi.hoisted(() => ({ NativeModules: {} as Record<string, any>, Platform: { OS: "android" } }));
vi.mock("react-native", () => rn);

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ISO = "2026-12-25T01:02:03.456Z";

/** Returns the text from the "(" at `open` through its matching ")". */
const balanced = (source: string, open: number): string => {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    if (source[index] === ")" && (depth -= 1) === 0) return source.slice(open, index + 1);
  }
  return "";
};
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  expect(start, from).toBeGreaterThanOrEqual(0);
  expect(end, to).toBeGreaterThan(start);
  return source.slice(start, end);
};

let stored: string | null = null;
const nativeSave = vi.fn((json: string) => {
  stored = json;
  return Promise.resolve(true);
});

/** Mirrors the SPEC §5.2 startup sequence on top of the real store, gate and controller. */
const boot = async (profileStatus: "absent" | "loaded", e2eActive = false) => {
  const persisted = await loadOnboardingState();
  const environment: any = { streamStatus: "idle", privacyShieldSceneActive: false, e2eActive };
  const visibility = resolveInitialOnboardingVisibility({
    storedProfileState: profileStatus === "loaded" ? "present" : profileStatus,
    e2eActive,
    persisted,
    storageAvailable: persisted.status !== "unavailable",
    streamStatus: "idle"
  });
  const pending: Array<boolean | Promise<boolean>> = [];
  const controller = createOnboardingController({
    save: (state) => {
      const result = saveOnboardingState(state);
      pending.push(result);
      return result;
    },
    getEnvironment: () => environment,
    onStateChange: () => {},
    initialState: createOnboardingUiState()
  });
  controller.dispatch({ type: "startup-resolved", visibility, persisted });
  const presentation = () => selectOnboardingPresentation(controller.getState(), environment);
  return { controller, visibility, presentation, flush: () => Promise.all(pending) };
};

describe("OB-STORE startup wiring", () => {
  beforeEach(() => {
    stored = null;
    nativeSave.mockClear();
    rn.NativeModules.LiveCasterNative = {
      loadOnboardingState: vi.fn(() => Promise.resolve(stored)),
      saveOnboardingState: nativeSave
    };
  });

  it("OB-STORE-30 web app wires the gate from a one time initializer", () => {
    const source = read("../app/App.tsx");
    for (const name of ["loadOnboardingState", "isOnboardingStorageAvailable", "resolveInitialOnboardingVisibility("]) {
      expect(source).toContain(name);
    }
    const initializers = [...source.matchAll(/\buseState(?:<[^(]*>)?\(/g)]
      .map((match) => balanced(source, match.index! + match[0].length - 1))
      .filter((call) => /^\(\s*(?:\(\s*\)\s*(?::[^=]+)?=>|function\b)/.test(call));
    expect(initializers.some((call) => call.includes("loadOnboardingState("))).toBe(true);
    expect(source).toMatch(/e2eActive:\s*false/);
    expect(source).toMatch(/activeSceneId\s*===\s*privacyShieldSceneId|privacyShieldSceneId\s*===\s*[\w.]*activeSceneId/);
  });

  it("OB-STORE-31 web privacy shield handler is untouched by onboarding", () => {
    const block = between(read("../app/App.tsx"), "const activatePrivacyShield =", "const updatePlatformChatSettings =");
    expect(block).not.toMatch(/onboard/i);
  });

  it("OB-STORE-32 mobile resolves onboarding after the initial diagnosis gate", () => {
    const source = read("./MobileApp.tsx");
    const gate = source.indexOf("shouldRunInitialDeviceQualityDiagnosis(");
    const run = source.indexOf('run("initial")', gate);
    const load = source.indexOf("loadOnboardingState(");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(run).toBeGreaterThan(gate);
    expect(load).toBeGreaterThan(run);
    for (const input of [
      "e2eRequested.current", "e2eProfileActive.current", "pendingE2ePublishProfile.current !== null"
    ]) {
      expect(source.slice(load)).toContain(input);
    }
  });

  it("OB-STORE-33 mobile shield prelude and e2e effects are untouched by onboarding", () => {
    const source = read("./MobileApp.tsx");
    const shield = between(
      source,
      "const activatePrivacyShield = useCallback(async () => {",
      "const updatePlatformChatSettings ="
    );
    expect(shield).not.toMatch(/onboard/i);
    expect(shield).toMatch(/clearChatReadout\(\);[\s\S]*?if\s*\(\s*privacyShieldInFlight/);
    const listener = source.indexOf('addListener("LiveCasterE2ePublish"');
    expect(listener).toBeGreaterThanOrEqual(0);
    const start = source.lastIndexOf("useEffect(", listener);
    const effect = balanced(source, start + "useEffect".length);
    expect(effect).toContain('addListener("LiveCasterE2ePublish"');
    expect(effect).not.toMatch(/onboard/i);
  });

  it("OB-STORE-34 mobile environment derives e2e from the publish request state", () => {
    expect(read("./MobileApp.tsx")).toMatch(/e2eActive:\s*e2ePublishRequest !== null/);
  });

  it("OB-STORE-35 first launch integration shows the banner and a completed run suppresses it", async () => {
    const first = await boot("absent");
    expect(first.presentation().bannerVisible).toBe(true);
    first.controller.dispatch({ type: "open" });
    for (let index = 0; index < 3; index += 1) first.controller.dispatch({ type: "next" });
    first.controller.dispatch({ type: "complete", nowMs: Date.parse(ISO) });
    await first.flush();
    expect(stored).toBe(`{"version":1,"status":"completed","lastStepIndex":3,"completedAt":"${ISO}"}`);
    const second = await boot("absent");
    expect(second.visibility.reason).toBe("already-finished");
    expect(second.presentation().bannerVisible).toBe(false);
  });

  it("OB-STORE-36 e2e launch never shows the banner", async () => {
    const run = await boot("absent", true);
    expect(run.visibility.reason).toBe("e2e-active");
    expect(run.presentation().bannerVisible).toBe(false);
    run.controller.dispatch({ type: "open" });
    run.controller.dispatch({ type: "dismiss-banner" });
    await run.flush();
    expect(nativeSave).not.toHaveBeenCalled();
  });

  it("OB-STORE-37 existing profile launch never shows the banner", async () => {
    const run = await boot("loaded");
    expect(run.visibility.reason).toBe("profile-not-absent");
    expect(run.presentation().bannerVisible).toBe(false);
  });
});
