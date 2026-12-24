import { useCallback, useMemo, useRef, useState, useLayoutEffect, type SetStateAction } from "react";
import { applyEmergencyBroadcastMute, type StudioProfile } from "../domain/profiles";
import type { StreamStatus } from "../domain/streamState";
import type { SoundboardEngine } from "./SoundboardEngine";
import { createSoundboardController } from "./soundboardController";

export function useSoundboardController(
  engine: SoundboardEngine | undefined,
  profile: StudioProfile,
  setProfile: (update: SetStateAction<StudioProfile>) => void,
  status: StreamStatus,
  busy: boolean
) {
  const current = useRef(profile);
  const controller = useMemo(
    () =>
      createSoundboardController({
        engine,
        getProfile: () => current.current,
        onProfileChange: ({ soundboard }) => {
          current.current = { ...current.current, soundboard };
          setProfile((previous) => ({ ...previous, soundboard }));
        },
        now: () => Date.now()
      }),
    [engine, setProfile]
  );
  // Platform calls may complete with a profile captured before a mixer edit or Shield.
  const preserveSoundboard = useCallback(
    (incoming: StudioProfile) => ({
      ...incoming,
      soundboard: current.current.soundboard
    }),
    []
  );
  const panicStop = useCallback(
    (reason: Parameters<typeof controller.panicStop>[0]) => {
      const pending = controller.panicStop(reason);
      if (reason === "privacy-shield") current.current = applyEmergencyBroadcastMute(current.current);
      return pending;
    },
    [controller]
  );
  const [runtime, setRuntime] = useState(() => controller.getState());
  useLayoutEffect(() => {
    const update = () => setRuntime(controller.getState());
    const off = controller.subscribe(update);
    update();
    return () => {
      off();
      controller.dispose();
    };
  }, [controller]);
  useLayoutEffect(() => {
    current.current = profile;
    controller.setSetupLocked(busy || (status !== "idle" && status !== "failed"));
    controller.setStreamStatus(status);
  }, [profile, busy, status, controller]);
  useLayoutEffect(() => {
    void controller.sync();
  }, [controller, profile.soundboard, profile.micEffects, profile.broadcastMixer.mic]);
  return {
    ...controller,
    panicStop,
    preserveSoundboard,
    micConnected: engine?.micConnected,
    profile: profile.soundboard,
    runtime
  };
}
export type SoundboardPanelBinding = ReturnType<typeof useSoundboardController>;
export type SoundboardPanelProps = {
  soundboard: SoundboardPanelBinding;
  setupLocked: boolean;
  streamStatus: StreamStatus;
};
