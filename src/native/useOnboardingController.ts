import { applyDestinationPreset, destinationPresets, type StudioProfile } from "../domain/profiles";
import { privacyShieldSceneId, type SceneDocument } from "../domain/scene";
import { chatOverlayStylePresetIds, chatOverlayPresetTokens, chatSourceHint, chatOutputNote } from "../domain/chatOverlay";
import {
  onboardingCopy as copy, type OnboardingWizardModalProps, onboardingQualities, onboardingStreamStyleIds,
  resolveOnboardingQualityPresetId, resolveOnboardingStreamStyle, resolveOnboardingChatPreset,
  applyOnboardingQualityPreset, applyOnboardingStreamStyle, applyOnboardingChatPreset,
  setOnboardingCustomServerUrl, setOnboardingStreamKey, isOnboardingMixerChannelEnabled,
  setOnboardingMixerChannelEnabled, setOnboardingHeadphonesOnly, createOnboardingReadinessSummary
} from "../domain/onboarding";
import { useEffect, useRef, useState } from "react";
import {
  createOnboardingUiState, reduceOnboarding, selectOnboardingPresentation,
  type OnboardingEnvironment, type OnboardingEvent, type OnboardingInitialVisibility, type OnboardingLoadResult,
  type OnboardingScreenBinding, type OnboardingState, type OnboardingUiState
} from "../domain/onboarding";

export interface OnboardingControllerOptions {
  save(state: OnboardingState): boolean | Promise<boolean>;
  getEnvironment(): OnboardingEnvironment;
  onStateChange(state: OnboardingUiState): void;
  initialState?: OnboardingUiState;
}

export function createOnboardingController(options: OnboardingControllerOptions) {
  let state = options.initialState ?? createOnboardingUiState();
  return {
    getState: () => state,
    dispatch(event: OnboardingEvent) {
      const next = reduceOnboarding(state, event, options.getEnvironment());
      if (state === next.state) return;
      state = next.state;
      options.onStateChange(state);
      if (next.persist) {
        try {
          void Promise.resolve(options.save(next.persist)).catch(() => false);
        } catch {
          // Keep the session usable even if persistence is blocked.
        }
      }
    }
  };
}

export function useOnboardingController(options: {
  save: OnboardingControllerOptions["save"];
  environment: OnboardingEnvironment;
  startup?: { visibility: OnboardingInitialVisibility; persisted: OnboardingLoadResult };
}) {
  const { startup, environment } = options;
  const latest = useRef(options);
  latest.current = options;
  const [state, setState] = useState(() => {
    const initial = createOnboardingUiState();
    return startup ? reduceOnboarding(initial, { type: "startup-resolved", ...startup }, environment).state : initial;
  });
  const [{ dispatch }] = useState(() => createOnboardingController({
    initialState: state, getEnvironment: () => latest.current.environment,
    onStateChange: setState, save: value => latest.current.save(value)
  }));
  const presentation = selectOnboardingPresentation(state, environment);
  useEffect(() => {
    if (environment.e2eActive && !state.e2eSuppressed) dispatch({ type: "interrupt", reason: "e2e" });
  }, [environment.e2eActive, state.e2eSuppressed, dispatch]);
  useEffect(() => {
    if (state.wizardOpen && !presentation.wizardOpen) {
      const reason = environment.e2eActive ? "e2e" : environment.privacyShieldSceneActive ? "privacy-shield" : "stream-active";
      dispatch({ type: "interrupt", reason });
    }
  }, [state.wizardOpen, presentation.wizardOpen, environment.e2eActive, environment.privacyShieldSceneActive, dispatch]);

  const binding: OnboardingScreenBinding = {
    presentation,
    onOpen: () => dispatch({ type: "open" }),
    onNext: () => dispatch({ type: "next" }),
    onBack: () => dispatch({ type: "back" }),
    onSkip: () => dispatch({ type: "skip" }),
    onClose: () => dispatch({ type: "close" }),
    onDismissBanner: () => dispatch({ type: "dismiss-banner" }),
    onComplete: () => dispatch({ type: "complete", nowMs: Date.now() })
  };
  return { state, presentation, dispatch, binding };
}

export type StepProps = Omit<OnboardingWizardModalProps, "open">;
export interface WizardAction {
  id: string;
  label: string;
  run(): void;
  checked?: boolean;
  disabled?: boolean;
  primary?: boolean;
}

type StepBlock =
  | { kind: "choices"; label: string; options: WizardAction[] }
  | { kind: "field"; label: string; id: string; secure: boolean; value: string; change(value: string): void }
  | { kind: "note"; label: string; warning?: boolean; title?: string }
  | { kind: "action" | "switch"; action: WizardAction };

// Keep action identifiers, edit guards and displayed values identical across both renderers.
export function onboardingStepBlocks(props: StepProps): StepBlock[] {
  const { profile, scene, selectedSourceId, setupLocked, deviceQualityDiagnosis: diagnosis } = props;
  const update = (next: StudioProfile) => {
    if (!setupLocked && next !== profile) props.onProfileChange(next);
  };
  const edit = (next: SceneDocument) => {
    if (!setupLocked && next !== scene) props.onSceneChange(next);
  };
  const blocks: StepBlock[] = [];
  const note = (label: string, warning = false, title?: string) => blocks.push({ kind: "note", label, warning, title });
  function choices<T extends string>(label: string, prefix: string, items: readonly { id: T; name: string }[],
    selected: string | null, select: (id: T) => void, locked = false) {
    const disabled = setupLocked || locked;
    blocks.push({ kind: "choices", label, options: items.map(({ id, name }) => ({
      id: prefix + ":" + id, label: name, checked: selected === id, disabled,
      run: () => { if (!disabled) select(id); }
    })) });
  }
  switch (props.stepIndex) {
    case 0: {
      const { destination } = profile;
      choices("配信先", "destination-preset", destinationPresets, destination.presetId,
        id => { if (destination.presetId !== id) update(applyDestinationPreset(profile, id)); });
      if (destination.platform === "custom") {
        blocks.push({ kind: "field", id: "server-url-input", label: copy.serverUrlLabel, secure: false,
          value: destination.serverUrl, change: value => update(setOnboardingCustomServerUrl(profile, value)) });
      }
      blocks.push({ kind: "field", id: "stream-key-input", label: copy.streamKeyLabel, secure: true,
        value: destination.streamKey, change: value => update(setOnboardingStreamKey(profile, value)) });
      note(copy.streamKeyHint);
      break;
    }
    case 1: {
      const message = diagnosis.phase === "completed" ?
        copy.diagnosisRecommended + onboardingQualities.find(p => p.id === diagnosis.result.presetId)?.name :
        diagnosis.phase === "running" ? copy.diagnosisRunning :
        diagnosis.phase === "failed" ? copy.diagnosisFailed : copy.diagnosisIdle;
      note(message, diagnosis.phase === "failed", copy.diagnosisTitle);
      const disabled = setupLocked || diagnosis.phase === "running";
      blocks.push({ kind: "action", action: { id: "diagnosis-run", label: copy.diagnosisRun, disabled,
        run: () => { if (!disabled) props.onDeviceQualityDiagnosisRun(); } } });
      choices("画質", "quality-preset", onboardingQualities, resolveOnboardingQualityPresetId(profile),
        id => update(applyOnboardingQualityPreset(profile, id)));
      break;
    }
    case 2: {
      const locked = scene.id === privacyShieldSceneId;
      const style = resolveOnboardingStreamStyle(scene);
      const chat = resolveOnboardingChatPreset(scene, selectedSourceId);
      choices("配信スタイル", "stream-style", onboardingStreamStyleIds.map(id => ({ id, name: copy.streamStyleLabels[id] })),
        style, id => edit(applyOnboardingStreamStyle(scene, id)), locked);
      if (locked) note(copy.streamStylePrivacyLocked);
      if (style === "screen-model") note(copy.streamStyleModelHint);
      choices(copy.chatPresetTitle, "chat-preset", chatOverlayStylePresetIds.map(id => ({ id, name: chatOverlayPresetTokens[id].label })),
        chat, id => edit(applyOnboardingChatPreset(scene, selectedSourceId, id)), locked || !chat);
      if (!chat) note(chatSourceHint);
      if (!props.chatProgramOutputSupported) note(chatOutputNote);
      break;
    }
    case 3: {
      for (const channel of ["mic", "appAudio"] as const) {
        const checked = isOnboardingMixerChannelEnabled(profile, channel);
        blocks.push({ kind: "switch", action: {
          id: channel === "mic" ? "audio-mic" : "audio-app", label: channel === "mic" ? copy.micLabel : copy.appAudioLabel,
          checked, disabled: setupLocked, run: () => update(setOnboardingMixerChannelEnabled(profile, channel, !checked))
        } });
      }
      const checked = profile.micEffects.monitorHeadphonesOnly;
      blocks.push({ kind: "switch", action: { id: "audio-headphones-only", label: copy.headphonesOnlyLabel, checked,
        disabled: setupLocked, run: () => update(setOnboardingHeadphonesOnly(profile, !checked)) } });
      note(copy.headphonesGuide);
      if (profile.micEffects.monitorEnabled && !checked) note(copy.headphonesWarning, true);
      const summary = createOnboardingReadinessSummary(props.readiness);
      note(summary.headline, !summary.canStart, "配信準備");
      for (const issue of summary.issues) note(issue.message, true);
    }
  }
  return blocks;
}

export function onboardingNavigation(props: StepProps): WizardAction[] {
  const actions: WizardAction[] = [
    { id: "nav-back", label: copy.back, run: props.onBack, disabled: props.stepIndex === 0 },
    { id: "nav-skip", label: copy.skip, run: props.onSkip }
  ];
  if (props.stepIndex < 3) actions.push({ id: "nav-next", label: copy.next, run: props.onNext, primary: true });
  else {
    if (props.canOpenLocalTestRecording) actions.push({
      id: "nav-complete-recording", label: copy.completeToRecording, run: props.onCompleteToLocalTestRecording
    });
    actions.push({ id: "nav-complete", label: copy.complete, run: props.onComplete, primary: true });
  }
  return actions;
}
