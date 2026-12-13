import type { SceneDocument } from "../domain/scene";

// Microphone mouth and auto blink for layered rigs (PR 6 SPEC §5.3). `isAvatarSource` in
// MobileApp.tsx stays a type guard for the three `expression`-bearing kinds, so rigs get their
// runtime values here instead. Only `mouthOpen` and `blink` are written.

const clampUnit = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

export const applyAvatarRuntimeToLayeredRigs = (scene: SceneDocument, mouthOpen: number, blink: number): SceneDocument => {
  if (!scene.sources.some((source) => source.kind === "layered-rig")) {
    return scene;
  }
  const nextMouthOpen = clampUnit(mouthOpen);
  const nextBlink = clampUnit(blink);
  return {
    ...scene,
    sources: scene.sources.map((source) =>
      source.kind === "layered-rig" ? { ...source, mouthOpen: nextMouthOpen, blink: nextBlink } : source
    )
  };
};
