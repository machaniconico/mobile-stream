import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { StudioProfile } from "../domain/profiles";
import { privacyShieldSceneId, selectActiveScene, type SceneCollection } from "../domain/scene";
import type { StreamStatus } from "../domain/streamState";
import { applyStreamTemplate, builtInStreamTemplates, saveStreamTemplate, type StreamTemplate } from "../domain/streamTemplates";
import type { SoundboardPanelBinding } from "./useSoundboardController";

interface TemplateSetup {
  profile: StudioProfile;
  sceneCollection: SceneCollection;
}

export function syncStreamTemplateBgm(
  soundboard: Pick<SoundboardPanelBinding, "syncBgmTrack">,
  next: StudioProfile,
  previous: StudioProfile
) {
  const trackId = next.soundboard.bgm.selectedTrackId;
  if (trackId !== previous.soundboard.bgm.selectedTrackId) {
    void soundboard.syncBgmTrack(trackId);
  }
}

interface StreamTemplateOptions extends TemplateSetup {
  streamStatus: StreamStatus;
  operationBusy: boolean;
  platformApiBusy: boolean;
  getStreamStatus(): StreamStatus;
  hasPendingOperation(): boolean;
  getSecrets(profile: StudioProfile): readonly string[];
  commit(next: TemplateSetup, previous: TemplateSetup): void;
}

interface TemplateUndo {
  before: TemplateSetup;
  after: TemplateSetup;
}

interface TemplateState {
  custom: readonly StreamTemplate[];
  message: string;
  undo: TemplateUndo | null;
}

export interface StreamTemplatesBinding {
  custom: readonly StreamTemplate[];
  locked: boolean;
  canUndo: boolean;
  message: string;
  apply(id: string): void;
  undo(): void;
  save(name: string): boolean;
  remove(id: string): void;
}

const initialState: TemplateState = { custom: [], message: "", undo: null };

const sameSetup = (a: TemplateSetup, b: TemplateSetup) =>
  a.profile === b.profile && a.sceneCollection === b.sceneCollection;

const isActiveStream = (status: StreamStatus) =>
  status === "live" || status === "reconnecting" || status === "preparing" || status === "stopping";

function isLocked(options: StreamTemplateOptions) {
  if (isActiveStream(options.streamStatus) || options.operationBusy || options.platformApiBusy) return true;

  const activeScene = selectActiveScene(options.sceneCollection);
  return options.sceneCollection.activeSceneId === privacyShieldSceneId ||
    activeScene.id === privacyShieldSceneId || activeScene.name.trim().toLowerCase() === "privacy shield";
}

export function useStreamTemplates(options: StreamTemplateOptions): StreamTemplatesBinding {
  const latest = useRef<StreamTemplateOptions | null>(null);
  const [state, setState] = useState(initialState);
  const currentState = useRef(state);
  const sequence = useRef(0);

  const update = useCallback((patch: Partial<TemplateState>) => {
    currentState.current = { ...currentState.current, ...patch };
    setState(currentState.current);
  }, []);

  useLayoutEffect(() => {
    latest.current = options;
    const previous = currentState.current.undo;
    if (previous && !sameSetup(previous.after, options)) {
      update({ undo: null, message: "設定が編集されたため、テンプレートの適用を取り消せなくなりました。" });
    }
    return () => { latest.current = null; };
  });

  const apply = useCallback((id: string) => {
    const current = latest.current;
    if (!current) return;
    if (isLocked(current) || isActiveStream(current.getStreamStatus()) || current.hasPendingOperation()) {
      update({ message: "現在は配信テンプレートを適用できません。" });
      return;
    }
    const template = builtInStreamTemplates.find((item) => item.id === id) ??
      currentState.current.custom.find((item) => item.id === id);
    if (!template) return;

    const before = { profile: current.profile, sceneCollection: current.sceneCollection };
    const { profile, sceneCollection, notes } = applyStreamTemplate(before.profile, before.sceneCollection, template, Date.now());
    const after = { profile, sceneCollection };
    if (sameSetup(before, after)) {
      update({ message: ["適用による変更はありません。", ...notes].join(" ") });
      return;
    }
    current.commit(after, before);
    latest.current = { ...current, ...after };
    update({ undo: { before, after }, message: ["配信テンプレートを適用しました。", ...notes].join(" ") });
  }, [update]);

  const undo = useCallback(() => {
    const current = latest.current;
    const previous = currentState.current.undo;
    if (!current || !previous) return;
    if (isLocked(current) || isActiveStream(current.getStreamStatus()) || current.hasPendingOperation()) {
      update({ message: "現在はテンプレートの適用を取り消せません。" });
      return;
    }
    if (!sameSetup(previous.after, current)) return;

    current.commit(previous.before, previous.after);
    latest.current = { ...current, ...previous.before };
    update({ undo: null, message: "テンプレート適用前の状態に戻しました。" });
  }, [update]);

  const save = useCallback((name: string) => {
    const current = latest.current;
    if (!current) return false;
    const result = saveStreamTemplate(
      currentState.current.custom, name, current.profile, current.sceneCollection,
      current.getSecrets(current.profile), Date.now(), `stream-template-custom-${++sequence.current}`
    );
    update({ custom: result.custom, message: result.message });
    return result.ok;
  }, [update]);

  const remove = useCallback((id: string) => {
    const { custom } = currentState.current;
    if (!latest.current || !custom.some((item) => item.id === id)) return;
    update({ custom: custom.filter((item) => item.id !== id), message: "カスタムテンプレートを削除しました。" });
  }, [update]);

  return {
    custom: state.custom,
    locked: isLocked(options),
    canUndo: state.undo !== null && sameSetup(state.undo.after, options),
    message: state.message,
    apply, undo, save, remove
  };
}
