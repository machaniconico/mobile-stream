import { useRef, useState } from "react";
import { canExecuteQuickControlAction, formatQuickControlFeedback, quickSceneIndices, type QuickShortcutAction } from "../domain/liveQuickControl";
import type { StudioProfile } from "../domain/profiles";
import { createSoundboardViewModel } from "../domain/soundboardView";
import type { SoundboardPanelProps } from "./useSoundboardController";

export type LiveQuickControlProps = Omit<SoundboardPanelProps, "soundboard"> & {
  soundboard?: SoundboardPanelProps["soundboard"];
  scenes: readonly { id: string; name: string }[];
  activeSceneId: string;
  sceneSwitchLocked: boolean;
  profile: StudioProfile;
  onProfileChange(profile: StudioProfile): void;
  onSceneSwitch(id: string): void;
  onPrivacyShieldActivate(): void | Promise<void>;
};

export function useLiveQuickControl(props: LiveQuickControlProps) {
  const { profile, scenes, soundboard, sceneSwitchLocked, setupLocked } = props;
  const [controlLocked, setControlLocked] = useState(false);
  const [status, setStatus] = useState({ scope: { setupLocked }, message: "" });
  const { scope } = status;
  const sameSetupState = scope.setupLocked === setupLocked;
  if (!sameSetupState) {
    setStatus({ scope: { setupLocked }, message: "" });
  }
  const latest = useRef(0);
  const { mic } = profile.broadcastMixer;
  const board = soundboard && createSoundboardViewModel(soundboard.profile, soundboard.runtime, props);
  const bgm = board?.bgm;
  const pad = board?.pads[0];
  const check = (action: QuickShortcutAction) => canExecuteQuickControlAction(action, {
    controlLocked, sceneSwitchLocked, setupLocked, hasSoundboard: !!soundboard, sceneCount: scenes.length
  });
  const micMuteAction = { type: "toggle-mic-mute" } as const;
  const setupLockGuidance = setupLocked ? check(micMuteAction).reason : undefined;

  function setFeedback(message: string) {
    // Ignore feedback from actions started before the current setup lock state.
    setStatus(current => current.scope === scope ? { scope, message } : current);
  }

  function execute(action: QuickShortcutAction): boolean {
    const permission = check(action);
    if (!permission.allowed) {
      if (!controlLocked && action.type !== "toggle-mic-mute") return false;
      ++latest.current;
      setFeedback(permission.reason!);
      return true;
    }
    const id = ++latest.current;
    const announce = (detail?: string) => setFeedback(formatQuickControlFeedback(action, detail));
    // Late audio results must not replace newer lock or privacy feedback.
    const failed = () => {
      if (id === latest.current) setFeedback("操作に失敗しました。");
    };
    function play(pending: Promise<{ ok: boolean }>, detail: string) {
      void pending.then(result => {
        if (!result.ok) failed();
        else if (id === latest.current) announce(detail);
      }, failed);
      return true;
    }
    switch (action.type) {
      case "toggle-control-lock":
        setControlLocked(!controlLocked);
        announce(controlLocked ? "ロック解除" : "ロック中");
        break;
      case "switch-scene":
        props.onSceneSwitch(scenes[action.index].id);
        announce(scenes[action.index].name);
        break;
      case "toggle-mic-mute":
        props.onProfileChange({
          ...profile,
          broadcastMixer: { ...profile.broadcastMixer, mic: { ...mic, muted: !mic.muted } }
        });
        announce(mic.muted ? "ON" : "ミュート");
        break;
      case "activate-privacy-shield":
        announce();
        void Promise.resolve(props.onPrivacyShieldActivate()).catch(failed);
        break;
      case "toggle-bgm":
        if (!soundboard || !bgm) return false;
        if (bgm.playReason) {
          setFeedback(bgm.playReason);
          return true;
        }
        return play(bgm.playing ? soundboard.pauseBgm()
          : bgm.paused ? soundboard.resumeBgm() : soundboard.playBgm(bgm.selectedTrackId),
          bgm.playing ? "一時停止" : "再生");
      case "trigger-se":
        if (!soundboard || !pad) return false;
        if (pad.disabledReason) {
          setFeedback(pad.disabledReason);
          return true;
        }
        return play(soundboard.triggerPad(pad.id), pad.label);
    }
    return true;
  }

  function control(action: QuickShortcutAction, label: string, shortcut: string, pressed?: boolean, name = label) {
    return { action, label, shortcut, pressed, name, disabled: !check(action).allowed };
  }
  const controls = [
    control({ type: "toggle-control-lock" }, controlLocked ? "ロック中" : "操作ロック", "Alt+L", controlLocked),
    ...quickSceneIndices.slice(0, scenes.length).map(index => {
      const scene = scenes[index];
      return control({ type: "switch-scene", index }, String(index + 1), `Alt+${index + 1}`,
        scene.id === props.activeSceneId, `シーン${index + 1}：${scene.name}`);
    }),
    control(micMuteAction, mic.muted ? "マイク ミュート" : "マイク ON", "Alt+M", mic.muted),
    ...(bgm ? [
      control({ type: "toggle-bgm" }, bgm.playing ? "BGM Ⅱ" : "BGM ▶", "Alt+B", bgm.playing, bgm.playLabel),
      control({ type: "trigger-se", padIndex: 0 }, "SE", "Alt+E", undefined, `SE：${pad?.accessibilityLabel ?? "効果音"}`)
    ] : [])
  ];
  return { controls, controlLocked, execute, feedback: sameSetupState ? status.message : "", setupLockGuidance };
}
