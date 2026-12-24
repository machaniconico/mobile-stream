import { expect, it, vi } from "vitest";
import { NativeLocalTestRecordingEngine } from "./NativeLocalTestRecordingEngine";

let emit: (json: string) => void;
vi.mock("react-native", () => ({
  NativeEventEmitter: class {
    addListener(_name: string, listener: typeof emit) {
      emit = listener;
      return { remove() {} };
    }
  }
}));

it.each(["user", "max-duration"] as const)("preserves auto-stop during a pending %s stop", async reason => {
  let rejectStop!: (error: unknown) => void;
  const pending = new Promise<string>((_, reject) => { rejectStop = reject; });
  const module = {
    testRecordingEnabled: true,
    testRecordingGetState: async () => JSON.stringify(engine.getState()),
    testRecordingStop: vi.fn(() => pending),
    testRecordingStart: vi.fn(),
    testRecordingAbort: vi.fn(),
    testRecordingDiscard: vi.fn()
  };
  const engine: NativeLocalTestRecordingEngine = new NativeLocalTestRecordingEngine({ module, platform: "android" });
  const unsubscribe = engine.subscribe(() => {});
  const recording = { ...engine.getState(), status: "recording", epoch: 4 };
  emit(JSON.stringify(recording));
  const stop = engine.stop(reason);
  expect(module.testRecordingStop).toHaveBeenCalledOnce();
  const clip = {
    clipId: "tr-s9-1", durationMs: 5000, width: 1280, height: 720, fps: 30,
    videoBitrateKbps: 3500, audioBitrateKbps: 128, mimeType: "video/mp4",
    audioIncluded: true, byteLength: 1024, createdAt: 1000
  };
  emit(JSON.stringify({ ...recording, status: "ready", stopReason: "max-duration", clip }));
  rejectStop({ code: "not-recording" });
  expect(await stop).toEqual({ ok: false, code: "not-recording" });
  expect(engine.getState()).toMatchObject({ status: "ready", epoch: 4, clip, lastError: null });
  expect(engine.getPlaybackSource()?.clipId).toBe(clip.clipId);
  unsubscribe();
});
