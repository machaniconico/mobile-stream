import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { localTestRecordingLimits } from "../domain/localTestRecording";
import type { StudioProfile } from "../domain/profiles";
import type { StreamStatus } from "../domain/streamState";
import type { LocalTestRecordingEngine } from "./LocalTestRecordingEngine";
import { createLocalTestRecordingController } from "./localTestRecordingController";

export function useLocalTestRecordingController(
  engine: LocalTestRecordingEngine | undefined,
  profile: StudioProfile,
  status: StreamStatus,
  busy: boolean
) {
  const current = useRef(profile);
  const controller = useMemo(
    () => createLocalTestRecordingController({ engine, getProfile: () => current.current, now: () => Date.now() }),
    [engine]
  );
  const [runtime, setRuntime] = useState(() => controller.getState());
  const [durationMs, setDurationMs] = useState<number>(localTestRecordingLimits.defaultDurationMs);
  const [includeMic, setIncludeMic] = useState(false);
  useLayoutEffect(() => {
    const off = controller.subscribe(setRuntime);
    setRuntime(controller.getState());
    return () => {
      off();
      controller.dispose();
    };
  }, [controller]);
  useLayoutEffect(() => {
    current.current = profile;
    controller.setOperationBusy(busy);
    controller.setStreamStatus(status);
  }, [controller, profile, status, busy]);
  const { mic } = profile.broadcastMixer;
  return {
    runtime,
    durationMs,
    setDurationMs,
    includeMic,
    setIncludeMic,
    micMuted: mic.muted || mic.volume <= 0,
    playback: controller.getPlaybackSource(),
    start: () => controller.start(durationMs, { includeMic }),
    stop: controller.stop,
    discard: controller.discard,
    exportClip: controller.exportClip,
    abort: controller.abort
  };
}
export type LocalTestRecordingPanelBinding = ReturnType<typeof useLocalTestRecordingController>;
export interface LocalTestRecordingPanelProps {
  localTestRecording: LocalTestRecordingPanelBinding;
  streamStatus: StreamStatus;
  setupLocked: boolean;
}
