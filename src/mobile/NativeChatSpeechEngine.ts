import { NativeModules } from "react-native";
import { getChatSpeechPlaybackTimeoutMs, type ChatSpeechEngine, type ChatSpeechRequest } from "../native/ChatSpeechEngine";

interface LiveCasterSpeechModule {
  speak(text: string, rate: number, pitch: number, volume: number): Promise<boolean>;
  stop(): Promise<boolean>;
}

const nativeSpeech = NativeModules.LiveCasterSpeech as LiveCasterSpeechModule | undefined;
const NATIVE_SPEECH_STOP_TIMEOUT_MS = 1_000;

export class NativeChatSpeechEngine implements ChatSpeechEngine {
  private activeAttempt: symbol | null = null;

  async speak(request: ChatSpeechRequest): Promise<void> {
    if (!nativeSpeech) {
      throw new Error("Native chat speech module is unavailable.");
    }
    const attempt = Symbol();
    this.activeAttempt = attempt;
    let spoken: boolean;
    try {
      spoken = await withTimeout(
        nativeSpeech.speak(request.text, request.rate, request.pitch, request.volume),
        getChatSpeechPlaybackTimeoutMs(request.text),
        "Native chat speech timed out."
      );
    } catch (error) {
      if (error instanceof NativeChatSpeechTimeoutError && this.activeAttempt === attempt) {
        try {
          await withTimeout(
            nativeSpeech.stop(),
            NATIVE_SPEECH_STOP_TIMEOUT_MS,
            "Native chat speech cancellation timed out."
          );
        } catch {
          // Preserve the timeout as the operator-facing failure after best-effort cancellation.
        }
      }
      throw error;
    } finally {
      if (this.activeAttempt === attempt) this.activeAttempt = null;
    }
    if (!spoken) {
      throw new Error("Native chat speech failed.");
    }
  }

  async stop(): Promise<void> {
    this.activeAttempt = null;
    if (!nativeSpeech) {
      return;
    }
    let acknowledged: boolean;
    try {
      acknowledged = await nativeSpeech.stop();
    } catch {
      acknowledged = false;
    }
    if (acknowledged !== true) throw new Error("Native chat speech stop not confirmed.");
  }
}

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  // Native promises may settle after the timeout, so retain a rejection observer.
  const observedPromise = promise.catch((error: unknown) => {
    throw error;
  });
  try {
    return await Promise.race([
      observedPromise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new NativeChatSpeechTimeoutError(message)), timeoutMs);
      })
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
};

class NativeChatSpeechTimeoutError extends Error {
  override readonly name = "NativeChatSpeechTimeoutError";
}
