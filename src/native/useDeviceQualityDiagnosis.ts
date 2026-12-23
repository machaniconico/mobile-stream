import { useLayoutEffect, useRef, useState } from "react";
import type { DeviceQualityDiagnosisState, DeviceQualityDiagnosisTrigger } from "../domain/deviceQualityDiagnosis";
import { matchesQualityPreset, type StudioProfile } from "../domain/profiles";
import { runDeviceQualityDiagnosis, type DeviceQualityDiagnosisDeps } from "./deviceQualityDiagnosisRunner";
import type { NativeEngineSnapshot } from "./LiveCasterNative";

interface ControllerOptions extends DeviceQualityDiagnosisDeps {
  enginePlatform: NativeEngineSnapshot["platform"];
  getProfile(): StudioProfile;
  setProfile(update: (current: StudioProfile) => StudioProfile): void;
  onStateChange(state: DeviceQualityDiagnosisState): void;
  afterCommit?(finish: () => void): void;
}

export const createDeviceQualityDiagnosisController = (options: ControllerOptions) => {
  let state: DeviceQualityDiagnosisState = { phase: "idle" };
  const publish = (next: DeviceQualityDiagnosisState) => {
    state = next;
    options.onStateChange(next);
  };
  const afterCommit = options.afterCommit ?? ((finish) => finish());

  const run = async (trigger: DeviceQualityDiagnosisTrigger = "manual") => {
    if (state.phase === "running") return;
    const baseline = options.getProfile();
    const unchanged = (current: StudioProfile) => options.canContinue() &&
      current.quality === baseline.quality && current.androidPublisherMode === baseline.androidPublisherMode;
    const canContinue = () => unchanged(options.getProfile());
    const superseded = () => publish({ phase: "failed", trigger, failure: "superseded" });
    publish({ phase: "running", trigger });
    const outcome = await runDeviceQualityDiagnosis(
      { ...options, canContinue }, { trigger, profile: baseline, enginePlatform: options.enginePlatform }
    );
    if (!canContinue()) return superseded();
    if (outcome.status === "failed") return publish({ phase: "failed", trigger, failure: outcome.failure });
    const { result } = outcome;
    if (matchesQualityPreset(baseline.quality, result.quality)) {
      return publish({ phase: "completed", result, applied: false, undone: false, previousQuality: null });
    }
    options.setProfile(current => unchanged(current) ? { ...current, quality: result.quality } : current);
    if (options.afterCommit) await new Promise<void>(resolve => afterCommit(resolve));
    if (options.getProfile().quality !== result.quality) return superseded();
    publish({ phase: "completed", result, applied: true, undone: false, previousQuality: baseline.quality });
  };

  const undo = () => {
    const snapshot = state;
    if (snapshot.phase !== "completed" || !snapshot.applied || snapshot.undone) return;
    const { previousQuality, result } = snapshot;
    const canUndo = (current: StudioProfile) => options.canContinue() && current.quality === result.quality;
    if (!previousQuality || !canUndo(options.getProfile())) return;
    options.setProfile(current => canUndo(current) ? { ...current, quality: previousQuality } : current);
    afterCommit(() => {
      if (state === snapshot && options.getProfile().quality === previousQuality) publish({ ...snapshot, undone: true });
    });
  };
  return { getState: () => state, run, undo };
};

type HookOptions = Omit<ControllerOptions, "getProfile" | "onStateChange" | "afterCommit" | "now"> & {
  profile: StudioProfile;
};

export const useDeviceQualityDiagnosis = (options: HookOptions) => {
  const latest = useRef(options);
  const mounted = useRef(true);
  const [state, setState] = useState<DeviceQualityDiagnosisState>({ phase: "idle" });
  // The profile owner dispatches to a reducer. Confirm the committed quality even if it rejected the update.
  const [commit, setCommit] = useState<(() => void) | null>(null);
  useLayoutEffect(() => {
    latest.current = options;
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => { commit?.(); }, [commit]);
  const [controller] = useState(() => createDeviceQualityDiagnosisController({
    get enginePlatform() { return latest.current.enginePlatform; },
    getProfile: () => latest.current.profile,
    setProfile: update => latest.current.setProfile(update),
    getCapabilities: () => latest.current.getCapabilities(),
    inspect: profile => latest.current.inspect(profile),
    canContinue: () => mounted.current && latest.current.canContinue(),
    now: Date.now,
    onStateChange: setState,
    afterCommit: finish => setCommit(() => finish)
  }));
  return { state, run: controller.run, undo: controller.undo };
};
