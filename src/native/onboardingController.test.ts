// S7 independent acceptance tests (SPEC §7.2, controller). Locked before implementation.
import { describe, expect, it, vi } from "vitest";
import {
  createOnboardingUiState,
  reduceOnboarding,
  resolveInitialOnboardingVisibility
} from "../domain/onboarding";
import { createOnboardingController } from "./useOnboardingController";

const ENV0: any = { streamStatus: "idle", privacyShieldSceneActive: false, e2eActive: false };
const ISO = "2026-12-25T01:02:03.456Z";
const st = (status: string, lastStepIndex: number) => ({ version: 1, status, lastStepIndex });

const eligibleState = () => {
  const persisted: any = { status: "absent" };
  const visibility = resolveInitialOnboardingVisibility({
    storedProfileState: "absent", e2eActive: false, persisted, storageAvailable: true, streamStatus: "idle"
  });
  return reduceOnboarding(createOnboardingUiState(), { type: "startup-resolved", visibility, persisted }, ENV0).state;
};

const setup = (options: { save?: any; initialState?: any; environment?: () => any } = {}) => {
  const log: string[] = [];
  const save = vi.fn((state: any) => {
    log.push("save");
    return options.save ? options.save(state) : true;
  });
  const onStateChange = vi.fn((_state: any) => { log.push("state"); });
  const controller = createOnboardingController({
    save,
    onStateChange,
    getEnvironment: options.environment ?? (() => ENV0),
    initialState: options.initialState ?? eligibleState()
  });
  return { controller, save, onStateChange, log };
};

describe("OB-STORE controller", () => {
  it("OB-STORE-20 controller notifies state then saves once per persisting event", () => {
    const { controller, save, onStateChange, log } = setup();
    controller.dispatch({ type: "open" });
    expect(onStateChange).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(0);
    log.length = 0;
    controller.dispatch({ type: "next" });
    expect(onStateChange).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(st("pending", 1));
    expect(log).toEqual(["state", "save"]);
  });

  it("OB-STORE-21 controller ignores no-op events", () => {
    const unresolved = setup({ initialState: createOnboardingUiState() });
    unresolved.controller.dispatch({ type: "open" });
    expect(unresolved.onStateChange).not.toHaveBeenCalled();
    expect(unresolved.save).not.toHaveBeenCalled();
    const atStart = setup();
    atStart.controller.dispatch({ type: "open" });
    atStart.onStateChange.mockClear();
    atStart.controller.dispatch({ type: "back" });
    expect(atStart.onStateChange).not.toHaveBeenCalled();
    expect(atStart.save).not.toHaveBeenCalled();
  });

  it("OB-STORE-22 controller survives save failures", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const failures = [
        () => false,
        () => { throw new Error("sync"); },
        () => Promise.reject(new Error("async"))
      ];
      for (const failure of failures) {
        const { controller, save } = setup({ save: failure });
        controller.dispatch({ type: "open" });
        expect(() => controller.dispatch({ type: "skip" })).not.toThrow();
        expect(save).toHaveBeenCalledTimes(1);
        expect(controller.getState().wizardOpen).toBe(false);
        expect(controller.getState().persisted?.status).toBe("skipped");
      }
      await new Promise((done) => setTimeout(done, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("OB-STORE-23 interrupt never triggers a save", () => {
    for (const reason of ["stream-active", "privacy-shield", "e2e"] as const) {
      const { controller, save } = setup();
      controller.dispatch({ type: "open" });
      controller.dispatch({ type: "interrupt", reason });
      expect(controller.getState().wizardOpen).toBe(false);
      expect(save).not.toHaveBeenCalled();
    }
  });

  it("OB-STORE-24 controller reads the environment at dispatch time", () => {
    let environment = ENV0;
    const { controller, save, onStateChange } = setup({ environment: () => environment });
    const before = controller.getState();
    environment = { ...ENV0, streamStatus: "live" };
    controller.dispatch({ type: "open" });
    expect(controller.getState()).toBe(before);
    expect(onStateChange).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("OB-STORE-25 full first run flow persists pending then completed", () => {
    const { controller, save } = setup();
    controller.dispatch({ type: "open" });
    for (let index = 0; index < 3; index += 1) controller.dispatch({ type: "next" });
    controller.dispatch({ type: "complete", nowMs: Date.parse(ISO) });
    expect(save.mock.calls.map(([state]) => state)).toEqual([
      st("pending", 1), st("pending", 2), st("pending", 3), { ...st("completed", 3), completedAt: ISO }
    ]);
  });
});
