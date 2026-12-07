import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  start: vi.fn<() => Promise<boolean>>(),
  stop: vi.fn<() => Promise<boolean>>(),
  listeners: new Map<string, (event: { status: string; message?: string }) => void>()
}));

vi.mock("react-native", () => ({
  NativeModules: { LiveCasterSpeechRecognition: bridge },
  NativeEventEmitter: class {
    addListener(name: string, listener: (event: { status: string; message?: string }) => void) {
      bridge.listeners.set(name, listener);
      return { remove: () => bridge.listeners.delete(name) };
    }
  }
}));

import { NativeLiveCaptionEngine } from "./NativeLiveCaptionEngine";

describe("native live caption status", () => {
  beforeEach(() => {
    bridge.listeners.clear();
    vi.resetAllMocks();
    bridge.stop.mockResolvedValue(true);
  });

  const start = async () => {
    const onStatus = vi.fn();
    await new NativeLiveCaptionEngine().start({
      language: "ja-JP",
      interimResults: true,
      onCue: vi.fn(),
      onStatus
    });
    return onStatus.mock.calls;
  };

  it("keeps the native unsupported status when start resolves false", async () => {
    const message = "Android speech recognition service is not available on this device.";
    bridge.start.mockImplementation(async () => {
      bridge.listeners.get("LiveCaptionStatus")?.({ status: "unsupported", message });
      return false;
    });
    expect(await start()).toEqual([["unsupported", message]]);
  });

  it("does not invent a listening status when no native event arrives", async () => {
    bridge.start.mockResolvedValue(false);
    expect(await start()).toEqual([]);
  });

  it("does not overwrite a native error received before successful command acknowledgement", async () => {
    bridge.start.mockImplementation(async () => {
      const deliver = bridge.listeners.get("LiveCaptionStatus");
      deliver?.({ status: "listening" });
      deliver?.({ status: "error", message: "Audio recording failed during speech recognition." });
      return true;
    });
    expect(await start()).toEqual([
      ["listening", undefined],
      ["error", "Audio recording failed during speech recognition."]
    ]);
  });
});
