import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  createSpeechText,
  markChatMessageSpeaking,
  markChatMessageSpoken,
  selectNextReadableMessage,
  type ChatMessage,
  type ChatReaderState
} from "../domain/chatReader";

export interface ChatSpeechRequest {
  messageId: string;
  text: string;
  rate: number;
  pitch: number;
  volume: number;
}

export interface ChatSpeechEngine {
  speak(request: ChatSpeechRequest): Promise<void>;
  stop(): Promise<void>;
}

export const getChatSpeechPlaybackTimeoutMs = (text: string): number => {
  const textLength = Array.from(text).length;
  return Math.round(clamp(6000 + textLength * 120, 6000, 45000));
};

export const formatChatSpeechFailureLogMessage = (error: unknown): string => {
  const message = normalizeSingleLine(error instanceof Error ? error.message : typeof error === "string" ? error : "");
  return safeChatSpeechFailureMessages.has(message) ? message : "Playback failed; details omitted.";
};

export interface ChatSpeechQueueEvent {
  phase: "started" | "spoken" | "failed";
  message: ChatMessage;
  textLength: number;
}

export type ChatSpeechStopStatus = "idle" | "retrying" | "stalled" | "unconfirmed";

const CHAT_SPEECH_STOP_STALL_MS = 5_000;

export const getChatSpeechStopMessage = (status: ChatSpeechStopStatus): string => {
  switch (status) {
    case "retrying": return "Stopping readout...";
    case "stalled": return "Stop not confirmed. Audio may still be playing. Waiting for the speech engine.";
    case "unconfirmed": return "Readout stop not confirmed";
    case "idle": return "";
  }
};

export const useChatSpeechStopAnnouncement = (status: ChatSpeechStopStatus): string => {
  const previousStatus = useRef<ChatSpeechStopStatus>("idle");
  const [announcement, setAnnouncement] = useState(() => getChatSpeechStopMessage(status));
  useEffect(() => {
    setAnnouncement(status === "idle" && previousStatus.current === "stalled"
      ? "Speech engine responded."
      : getChatSpeechStopMessage(status));
    previousStatus.current = status;
  }, [status]);
  return announcement;
};

export const useChatSpeechQueue = (
  state: ChatReaderState,
  setState: Dispatch<SetStateAction<ChatReaderState>>,
  engine: ChatSpeechEngine,
  options: {
    onSpeechEvent?(event: ChatSpeechQueueEvent): void;
  } = {}
) => {
  const activeSpeech = useRef<{ message: ChatMessage } | null>(null);
  const pendingStop = useRef<Promise<void> | null>(null);
  const stopStallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  const stopUnconfirmed = useRef(false);
  const [stopStatus, setStopStatus] = useState<ChatSpeechStopStatus>("idle");
  const [stopVersion, setStopVersion] = useState(0);
  const onSpeechEvent = options.onSpeechEvent;

  const clearStopStallTimer = useCallback(() => {
    if (stopStallTimer.current !== null) clearTimeout(stopStallTimer.current);
    stopStallTimer.current = null;
  }, []);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeSpeech.current = null;
      clearStopStallTimer();
    };
  }, [clearStopStallTimer]);

  const stopSpeech = useCallback((retryUnconfirmed: boolean): Promise<void> => {
    if (pendingStop.current) return pendingStop.current;
    if (!mounted.current) return Promise.resolve();
    const active = activeSpeech.current;
    if (!active && !(retryUnconfirmed && stopUnconfirmed.current)) return Promise.resolve();

    // Invalidate this invocation and install the stop gate before the engine can settle it.
    activeSpeech.current = null;
    const stop = Promise.resolve()
      .then(() => {
        const completion = engine.stop();
        if (mounted.current) {
          stopStallTimer.current = setTimeout(() => {
            if (!mounted.current || pendingStop.current !== stop) return;
            stopStallTimer.current = null;
            // A late native stop can still affect newer audio, so this timer only reports the delay.
            setStopStatus("stalled");
            console.warn("Chat speech stop has not responded");
          }, CHAT_SPEECH_STOP_STALL_MS);
        }
        return completion;
      })
      .then(
        () => {
          clearStopStallTimer();
          stopUnconfirmed.current = false;
          if (mounted.current) setStopStatus("idle");
        },
        (error) => {
          clearStopStallTimer();
          stopUnconfirmed.current = true;
          if (!mounted.current) return;
          setStopStatus("unconfirmed");
          console.warn("Chat speech stop failed", formatChatSpeechFailureLogMessage(error));
        }
      )
      .finally(() => {
        pendingStop.current = null;
        if (mounted.current) setStopVersion((version) => version + 1);
      });
    pendingStop.current = stop;
    if (stopUnconfirmed.current) setStopStatus("retrying");
    if (active) setState((current) => markChatMessageSpoken(current, active.message));
    return stop;
  }, [clearStopStallTimer, engine, setState]);
  const cancelSpeech = useCallback(({ retryUnconfirmed = true } = {}) => stopSpeech(retryUnconfirmed), [stopSpeech]);

  useLayoutEffect(() => {
    if (!state.settings.enabled || (!state.speakingMessageId && state.queue.length === 0)) {
      void stopSpeech(false);
    }
  }, [stopSpeech, state.settings.enabled, state.queue.length, state.speakingMessageId]);

  useEffect(() => {
    if (!mounted.current || activeSpeech.current || pendingStop.current) {
      return;
    }

    const message = selectNextReadableMessage(state);
    if (!message) {
      return;
    }

    const text = createSpeechText(message, state.settings);
    if (!text) {
      setState((current) => markChatMessageSpoken(current, message));
      return;
    }

    const active = { message };
    activeSpeech.current = active;
    setState((current) => markChatMessageSpeaking(current, message.id));

    const finish = (phase: "spoken" | "failed", error?: unknown) => {
      if (activeSpeech.current !== active) return;
      activeSpeech.current = null;
      setState((current) => markChatMessageSpoken(current, message));
      if (phase === "failed") console.warn("Chat speech failed", formatChatSpeechFailureLogMessage(error));
      onSpeechEvent?.({ phase, message, textLength: text.length });
    };

    onSpeechEvent?.({ phase: "started", message, textLength: text.length });
    void (async () => {
      if (activeSpeech.current !== active) return;
      try {
        await engine.speak({
          messageId: message.id,
          text,
          rate: state.settings.rate,
          pitch: state.settings.pitch,
          volume: state.settings.volume
        });
      } catch (error) {
        finish("failed", error);
        return;
      }
      finish("spoken");
    })();
  }, [engine, onSpeechEvent, setState, state, stopVersion]);

  return { cancelSpeech, stopStatus };
};

const safeChatSpeechFailureMessages = new Set([
  "Web speech synthesis is unavailable.",
  "Web speech synthesis failed.",
  "Web speech synthesis timed out.",
  "Native chat speech module is unavailable.",
  "Native chat speech failed.",
  "Native chat speech timed out.",
  "Text-to-speech engine is not available",
  "Text-to-speech engine is not ready",
  "Text-to-speech engine rejected the utterance",
  "Text-to-speech queue is full"
]);

const normalizeSingleLine = (value: string): string => value.replace(/\s+/g, " ").trim().slice(0, 180);

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
