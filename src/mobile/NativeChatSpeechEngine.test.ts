import { afterEach, describe, expect, it, vi } from "vitest";
import { getChatSpeechPlaybackTimeoutMs } from "../native/ChatSpeechEngine";

const request = {
  messageId: "chat-1",
  text: "private chat text",
  rate: 1,
  pitch: 1,
  volume: 0.8
};

describe("NativeChatSpeechEngine", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
    vi.doUnmock("react-native");
  });

  it("dispatches stop before a later speak in the same turn", async () => {
    const calls: string[] = [];
    vi.doMock("react-native", () => ({
      NativeModules: { LiveCasterSpeech: {
        stop: async () => { calls.push("stop"); return true; },
        speak: async () => { calls.push("speak"); return true; }
      } }
    }));
    const { NativeChatSpeechEngine } = await import("./NativeChatSpeechEngine");
    const engine = new NativeChatSpeechEngine();

    const stop = engine.stop();
    const speak = engine.speak(request);

    await Promise.all([stop, speak]);
    expect(calls).toEqual(["stop", "speak"]);
  });

  it("fails when the native speech module is unavailable", async () => {
    vi.doMock("react-native", () => ({
      NativeModules: {}
    }));
    const { NativeChatSpeechEngine } = await import("./NativeChatSpeechEngine");

    await expect(new NativeChatSpeechEngine().speak(request)).rejects.toThrow("Native chat speech module is unavailable.");
  });

  it("fails when the native speech module rejects playback", async () => {
    const speak = vi.fn(async () => false);
    vi.doMock("react-native", () => ({
      NativeModules: {
        LiveCasterSpeech: {
          speak,
          stop: vi.fn(async () => true)
        }
      }
    }));
    const { NativeChatSpeechEngine } = await import("./NativeChatSpeechEngine");

    await expect(new NativeChatSpeechEngine().speak(request)).rejects.toThrow("Native chat speech failed.");
    expect(speak).toHaveBeenCalledWith(request.text, request.rate, request.pitch, request.volume);
  });

  it("bounds cancellation when native speech playback and stop never resolve", async () => {
    vi.useFakeTimers();
    const speak = vi.fn(() => new Promise<boolean>(() => undefined));
    const stop = vi.fn(() => new Promise<boolean>(() => undefined));
    vi.doMock("react-native", () => ({
      NativeModules: {
        LiveCasterSpeech: {
          speak,
          stop
        }
      }
    }));
    const { NativeChatSpeechEngine } = await import("./NativeChatSpeechEngine");

    const promise = new NativeChatSpeechEngine().speak(request);
    let settled = false;
    const outcome = promise.then(
      () => {
        settled = true;
        return null;
      },
      (error: unknown) => {
        settled = true;
        return error;
      }
    );
    await vi.advanceTimersByTimeAsync(getChatSpeechPlaybackTimeoutMs(request.text));

    expect(speak).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(settled).toBe(false);

    await vi.runAllTimersAsync();

    await expect(outcome).resolves.toMatchObject({ message: "Native chat speech timed out." });
  });

  it("keeps the timeout failure when native cancellation also fails", async () => {
    vi.useFakeTimers();
    const stop = vi.fn(async () => {
      throw new Error("private native stop detail");
    });
    vi.doMock("react-native", () => ({
      NativeModules: {
        LiveCasterSpeech: {
          speak: vi.fn(() => new Promise<boolean>(() => undefined)),
          stop
        }
      }
    }));
    const { NativeChatSpeechEngine } = await import("./NativeChatSpeechEngine");

    const promise = new NativeChatSpeechEngine().speak(request);
    const outcome = promise.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(getChatSpeechPlaybackTimeoutMs(request.text));

    await expect(outcome).resolves.toMatchObject({ message: "Native chat speech timed out." });
    expect(stop).toHaveBeenCalledOnce();
  });

  it("observes native rejections that arrive after both timeout races", async () => {
    vi.useFakeTimers();
    let rejectSpeak: ((error: Error) => void) | undefined;
    let rejectStop: ((error: Error) => void) | undefined;
    const speak = vi.fn(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectSpeak = reject;
        })
    );
    const stop = vi.fn(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectStop = reject;
        })
    );
    vi.doMock("react-native", () => ({
      NativeModules: {
        LiveCasterSpeech: {
          speak,
          stop
        }
      }
    }));
    const { NativeChatSpeechEngine } = await import("./NativeChatSpeechEngine");

    const outcome = new NativeChatSpeechEngine().speak(request).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(getChatSpeechPlaybackTimeoutMs(request.text));
    await vi.runAllTimersAsync();

    await expect(outcome).resolves.toMatchObject({ message: "Native chat speech timed out." });
    rejectSpeak?.(new Error("private late speak detail"));
    rejectStop?.(new Error("private late stop detail"));
    await Promise.resolve();
  });

  it("does not stop new native playback when a cancelled attempt later times out", async () => {
    vi.useFakeTimers();
    const stop = vi.fn(async () => true);
    let finishNext!: (value: boolean) => void;
    const speak = vi.fn<() => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementationOnce(() => new Promise((resolve) => { finishNext = resolve; }));
    vi.doMock("react-native", () => ({ NativeModules: { LiveCasterSpeech: { speak, stop } } }));
    const { NativeChatSpeechEngine } = await import("./NativeChatSpeechEngine");

    const engine = new NativeChatSpeechEngine();
    void engine.speak(request).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    await engine.stop();
    const next = engine.speak(request);

    await vi.advanceTimersByTimeAsync(getChatSpeechPlaybackTimeoutMs(request.text) - 1_000);

    expect(stop).toHaveBeenCalledOnce();
    finishNext(true);
    await expect(next).resolves.toBeUndefined();
  });
});
