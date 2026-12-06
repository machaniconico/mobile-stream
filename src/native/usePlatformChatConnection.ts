import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatMessage } from "../domain/chatReader";
import { errorToSafeMessage } from "../domain/sensitiveText";
import {
  createPlatformChatAutoConnectPlan,
  createInitialPlatformChatReconnectState,
  createPlatformChatConnectionState,
  createPlatformChatReconnectDecision,
  createTwitchIrcAuthenticationCommands,
  fetchYouTubeLiveChatPage,
  getPlatformChatNetworkReadiness,
  normalizePlatformChatAuthSession,
  parseTwitchIrcPayload,
  TWITCH_IRC_WEBSOCKET_URL,
  type PlatformChatAuthSession,
  type PlatformChatAutoConnectPlan,
  type PlatformChatConnectionState,
  type PlatformChatReconnectDecision,
  type PlatformChatReconnectPolicy
} from "../domain/platformChatConnection";
import type { PlatformChatSettings } from "../domain/platformChat";

interface PlatformChatConnectionOptions {
  settings: PlatformChatSettings;
  auth: PlatformChatAuthSession;
  onMessages(messages: ChatMessage[]): void;
  autoReconnect?: {
    enabled: boolean;
    streamActive: boolean;
    chatReaderEnabled: boolean;
    policy?: Partial<PlatformChatReconnectPolicy>;
    onDecision?(decision: PlatformChatReconnectDecision): void;
  };
}

interface PlatformChatSocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

type PlatformChatSocketConstructor = new (url: string) => PlatformChatSocket;

interface PlatformChatInputs {
  settings: PlatformChatSettings;
  auth: PlatformChatAuthSession;
}

interface PlatformChatSnapshot {
  connection: PlatformChatConnectionState;
  twitchAttemptId: number | null;
}

export const TWITCH_CHAT_CONNECTION_LOST_MESSAGE = "Twitch chat connection lost.";

export const usePlatformChatConnection = ({ settings, auth, onMessages, autoReconnect }: PlatformChatConnectionOptions) => {
  const [{ connection, twitchAttemptId }, setSnapshot] = useState<PlatformChatSnapshot>(() => ({
    connection: createPlatformChatConnectionState(),
    twitchAttemptId: null
  }));
  const setConnection = useCallback((
    update: PlatformChatConnectionState | ((current: PlatformChatConnectionState) => PlatformChatConnectionState),
    twitchAttemptId: number | null = null
  ) => {
    setSnapshot((current) => ({
      connection: typeof update === "function" ? update(current.connection) : update,
      twitchAttemptId
    }));
  }, []);
  const connectionRef = useRef(connection);
  const pollingInputsRef = useRef<PlatformChatInputs>({ settings, auth });
  const committedInputsRef = useRef<PlatformChatInputs>({ settings, auth });
  const onMessagesRef = useRef(onMessages);
  const autoReconnectRef = useRef(autoReconnect);
  const reconnectDecisionRef = useRef(autoReconnect?.onDecision);
  const reconnectStateRef = useRef(createInitialPlatformChatReconnectState());
  const activeRef = useRef(false);
  const connectionIdRef = useRef(0);
  const connectionKeyRef = useRef(createPlatformChatConnectionKey(settings, auth));
  const twitchAttemptKeyRef = useRef<string | null>(null);
  const youtubeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerKeyRef = useRef<string | null>(null);
  const socketRef = useRef<PlatformChatSocket | null>(null);

  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  useEffect(() => {
    pollingInputsRef.current = { settings, auth };
  }, [auth, settings]);

  useEffect(() => {
    onMessagesRef.current = onMessages;
  }, [onMessages]);

  useEffect(() => {
    autoReconnectRef.current = autoReconnect;
    reconnectDecisionRef.current = autoReconnect?.onDecision;
  }, [autoReconnect]);

  const clearYoutubeTimer = useCallback(() => {
    if (youtubeTimerRef.current) {
      clearTimeout(youtubeTimerRef.current);
      youtubeTimerRef.current = null;
    }
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectTimerKeyRef.current = null;
  }, []);

  const closeConnection = useCallback(() => {
    activeRef.current = false;
    connectionIdRef.current += 1;
    clearYoutubeTimer();
    twitchAttemptKeyRef.current = null;
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket) closePlatformChatSocket(socket);
  }, [clearYoutubeTimer]);

  const disconnect = useCallback(() => {
    closeConnection();
    clearReconnectTimer();
    setConnection(createPlatformChatConnectionState("idle", "Not connected."));
  }, [clearReconnectTimer, closeConnection, setConnection]);

  useLayoutEffect(() => {
    committedInputsRef.current = { settings, auth };
    const attemptKey = twitchAttemptKeyRef.current;
    if (attemptKey === null) return;
    const nextKey = createPlatformChatConnectionKey(settings, auth);
    if (attemptKey !== nextKey) {
      connectionKeyRef.current = nextKey;
      reconnectStateRef.current = createInitialPlatformChatReconnectState();
      disconnect();
    }
  }, [auth, disconnect, settings]);

  useLayoutEffect(() => () => {
    closeConnection();
    clearReconnectTimer();
  }, [clearReconnectTimer, closeConnection]);

  const pollYouTube = useCallback(
    async (connectionId: number, cursor: string | null, initialInputs?: PlatformChatInputs) => {
      if (!isCurrentConnection(activeRef, connectionIdRef, connectionId)) {
        return;
      }

      setConnection((current) => ({
        ...current,
        phase: current.phase === "connected" ? "connected" : "connecting",
        label: current.phase === "connected" ? "Connected" : "Connecting",
        message: cursor ? "Polling YouTube chat." : "Connecting to YouTube chat.",
        nextPollAt: null
      }));

      try {
        const inputs = initialInputs ?? pollingInputsRef.current;
        const page = await fetchYouTubeLiveChatPage(inputs.settings, inputs.auth, cursor, fetch);
        if (!isCurrentConnection(activeRef, connectionIdRef, connectionId)) {
          return;
        }

        if (page.ingest.messages.length > 0) {
          onMessagesRef.current(page.ingest.messages);
        }

        const now = Date.now();
        const nextPollAt = now + page.nextPollIntervalMs;
        setConnection((current) => ({
          phase: "connected",
          label: "Connected",
          message: `YouTube chat polling every ${Math.round(page.nextPollIntervalMs / 1000)}s.`,
          lastReceivedAt: page.ingest.messages.at(-1)?.receivedAt ?? current.lastReceivedAt,
          nextPollAt
        }));
        youtubeTimerRef.current = setTimeout(() => void pollYouTube(connectionId, page.nextCursor), page.nextPollIntervalMs);
      } catch (error) {
        if (!isCurrentConnection(activeRef, connectionIdRef, connectionId)) {
          return;
        }
        activeRef.current = false;
        setConnection(createPlatformChatConnectionState("failed", toSafeErrorMessage(error)));
      }
    },
    [setConnection]
  );

  const connectTwitch = useCallback((connectionId: number, inputs: PlatformChatInputs) => {
    const SocketCtor = (globalThis as unknown as { WebSocket?: PlatformChatSocketConstructor }).WebSocket;
    if (!SocketCtor) {
      setConnection(createPlatformChatConnectionState("failed", "WebSocket is not available in this runtime."), connectionId);
      return;
    }

    const socket = new SocketCtor(TWITCH_IRC_WEBSOCKET_URL);
    socketRef.current = socket;
    setConnection(createPlatformChatConnectionState("connecting", "Connecting to Twitch chat."), connectionId);
    const isCurrentSocket = () =>
      isCurrentConnection(activeRef, connectionIdRef, connectionId) && socketRef.current === socket;
    const failSocket = (message: string) => {
      if (!isCurrentSocket()) return;
      activeRef.current = false;
      socketRef.current = null;
      setConnection(createPlatformChatConnectionState("failed", message), connectionId);
      closePlatformChatSocket(socket);
    };

    socket.onopen = () => {
      if (!isCurrentSocket()) {
        return;
      }
      try {
        for (const command of createTwitchIrcAuthenticationCommands(inputs.settings, inputs.auth)) {
          if (!isCurrentSocket()) return;
          socket.send(command);
        }
      } catch (error) {
        failSocket(toSafeErrorMessage(error));
      }
    };

    socket.onmessage = (event) => {
      if (!isCurrentSocket()) {
        return;
      }
      if (typeof event.data !== "string") {
        return;
      }

      const result = parseTwitchIrcPayload(event.data);
      for (const pong of result.pongResponses) {
        if (!isCurrentSocket()) return;
        socket.send(pong);
      }
      if (!isCurrentSocket()) return;

      if (result.notices.some((notice) => /authentication failed|improperly formatted auth/i.test(notice))) {
        failSocket("Twitch authentication failed.");
        return;
      }

      if (result.messages.length > 0) {
        onMessagesRef.current(result.messages);
      }
      if (!isCurrentSocket()) return;

      setConnection((current) => ({
        phase: "connected",
        label: "Connected",
        message: "Twitch IRC chat is connected.",
        lastReceivedAt: result.messages.at(-1)?.receivedAt ?? current.lastReceivedAt,
        nextPollAt: null
      }), connectionId);
    };

    socket.onerror = () => {
      if (isCurrentSocket()) {
        setConnection(createPlatformChatConnectionState("failed", TWITCH_CHAT_CONNECTION_LOST_MESSAGE), connectionId);
      }
    };

    socket.onclose = () => {
      if (isCurrentSocket()) {
        activeRef.current = false;
        socketRef.current = null;
        setConnection(createPlatformChatConnectionState("failed", TWITCH_CHAT_CONNECTION_LOST_MESSAGE), connectionId);
      }
    };
  }, [setConnection]);

  const connect = useCallback(() => {
    closeConnection();
    clearReconnectTimer();
    reconnectStateRef.current = {
      ...reconnectStateRef.current,
      scheduledKey: null
    };
    const inputs = committedInputsRef.current;
    const key = createPlatformChatConnectionKey(inputs.settings, inputs.auth);
    connectionKeyRef.current = key;
    const normalizedAuth = normalizePlatformChatAuthSession(inputs.auth);
    const readiness = getPlatformChatNetworkReadiness(inputs.settings, normalizedAuth);

    if (readiness.status !== "ready") {
      setConnection(createPlatformChatConnectionState(readiness.status, readiness.message));
      return;
    }

    connectionIdRef.current += 1;
    const connectionId = connectionIdRef.current;
    activeRef.current = true;
    if (inputs.settings.platform === "youtube") {
      void pollYouTube(connectionId, null, inputs);
      return;
    }

    twitchAttemptKeyRef.current = key;
    connectTwitch(connectionId, inputs);
  }, [clearReconnectTimer, closeConnection, connectTwitch, pollYouTube, setConnection]);

  const ensureConnected = useCallback(
    (chatReaderEnabled = true): PlatformChatAutoConnectPlan => {
      const inputs = committedInputsRef.current;
      const plan = createPlatformChatAutoConnectPlan(
        inputs.settings,
        normalizePlatformChatAuthSession(inputs.auth),
        chatReaderEnabled,
        connectionRef.current
      );

      if (plan.action === "connect") {
        connect();
      }

      return plan;
    },
    [connect]
  );

  useEffect(() => {
    // React can flush a retired attempt's status after a replacement has already connected.
    if (twitchAttemptId !== null && twitchAttemptId !== connectionIdRef.current) return;

    const decision = createPlatformChatReconnectDecision({
      settings,
      auth,
      chatReaderEnabled: autoReconnect?.chatReaderEnabled === true,
      streamActive: autoReconnect?.enabled === true && autoReconnect.streamActive === true,
      connection,
      state: reconnectStateRef.current,
      policy: autoReconnect?.policy
    });
    reconnectStateRef.current = decision.state;

    if (decision.command === "cancel") {
      clearReconnectTimer();
      return;
    }

    if (decision.command === "give-up") {
      clearReconnectTimer();
      reconnectDecisionRef.current?.(decision);
      return;
    }

    if (decision.command !== "schedule-reconnect" || !decision.key) {
      return;
    }

    if (reconnectTimerKeyRef.current === decision.key) {
      return;
    }

    clearReconnectTimer();
    const connectionId = connectionIdRef.current;
    reconnectTimerKeyRef.current = decision.key;
    const timer = setTimeout(() => {
      if (reconnectTimerRef.current !== timer || connectionIdRef.current !== connectionId) return;
      reconnectTimerRef.current = null;
      reconnectTimerKeyRef.current = null;
      reconnectStateRef.current = {
        ...reconnectStateRef.current,
        scheduledKey: null
      };
      const reconnectOptions = autoReconnectRef.current;
      const inputs = committedInputsRef.current;
      const reconnectPlan = createPlatformChatAutoConnectPlan(
        inputs.settings,
        normalizePlatformChatAuthSession(inputs.auth),
        reconnectOptions?.chatReaderEnabled === true,
        connectionRef.current
      );

      if (reconnectOptions?.enabled === true && reconnectOptions.streamActive === true && reconnectPlan.action === "connect") {
        connect();
      }
    }, Math.max(0, decision.delayMs ?? 0));
    reconnectTimerRef.current = timer;
    reconnectDecisionRef.current?.(decision);
  }, [
    auth,
    autoReconnect?.chatReaderEnabled,
    autoReconnect?.enabled,
    autoReconnect?.policy?.baseDelayMs,
    autoReconnect?.policy?.enabled,
    autoReconnect?.policy?.maxAttempts,
    autoReconnect?.policy?.maxDelayMs,
    autoReconnect?.streamActive,
    clearReconnectTimer,
    connect,
    connection,
    settings,
    twitchAttemptId
  ]);

  useEffect(() => {
    const nextKey = createPlatformChatConnectionKey(settings, auth);
    if (connectionKeyRef.current === nextKey) {
      return;
    }
    connectionKeyRef.current = nextKey;
    if (connection.phase === "connecting" || connection.phase === "connected") {
      disconnect();
    }
  }, [auth, connection.phase, disconnect, settings]);

  useEffect(() => {
    if (!settings.enabled) {
      disconnect();
    }
  }, [disconnect, settings.enabled]);

  return {
    connection,
    connect,
    disconnect,
    ensureConnected
  };
};

const toSafeErrorMessage = (error: unknown): string => {
  return errorToSafeMessage(error, "Platform chat connection failed.");
};

const closePlatformChatSocket = (socket: PlatformChatSocket): void => {
  try {
    socket.close();
  } catch {
    // The attempt was already invalidated, even when native close fails.
  }
};

const isCurrentConnection = (
  activeRef: { current: boolean },
  connectionIdRef: { current: number },
  connectionId: number
): boolean => activeRef.current && connectionIdRef.current === connectionId;

export const createPlatformChatConnectionKey = (settings: PlatformChatSettings, auth: PlatformChatAuthSession): string => {
  const normalizedAuth = normalizePlatformChatAuthSession(auth);
  return [
    settings.enabled ? "1" : "0",
    settings.platform,
    settings.youtubeLiveChatId,
    settings.twitchChannel,
    authTokenFingerprint(normalizedAuth.youtubeAccessToken),
    authTokenFingerprint(normalizedAuth.twitchOauthToken),
    normalizedAuth.twitchLogin
  ].join("\u001f");
};

const authTokenFingerprint = (token: string): string => (token ? `token-${hashString(token)}` : "none");

const hashString = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};
