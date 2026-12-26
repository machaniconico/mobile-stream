import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  appendStreamMarker,
  createMarkerChapters,
  formatMarkerTimestamp,
  getMarkerSecond,
  MARKER_CATEGORIES,
  MAX_STREAM_MARKERS,
  sanitizeMarkerLabel,
  type MarkerCategory,
  type StreamMarker
} from "../domain/streamMarkers";
import type { StreamStatus } from "../domain/streamState";

export interface StreamMarkers {
  markers: readonly StreamMarker[];
  canAdd: boolean;
  add(category?: MarkerCategory, label?: string): void;
  feedback: string;
  chapters: string;
  warnings: string[];
  sessionId: number | null;
}

type MarkerSession = Pick<StreamMarkers, "sessionId" | "markers" | "feedback">;

function createMarkerSession(sessionId: number | null): MarkerSession {
  return { sessionId, markers: [], feedback: "" };
}

export function useStreamMarkers({ status, startedAt, elapsedSeconds }: {
  status: StreamStatus;
  startedAt: number | null;
  elapsedSeconds: number;
}): StreamMarkers {
  const liveSessionId = status === "live" && startedAt !== null && Number.isFinite(startedAt) && startedAt > 0
    ? startedAt
    : null;
  const second = getMarkerSecond(elapsedSeconds);
  const [storedSession, setSession] = useState(() => createMarkerSession(liveSessionId));
  const session = liveSessionId !== null && liveSessionId !== storedSession.sessionId
    ? createMarkerSession(liveSessionId)
    : storedSession;
  if (session !== storedSession) setSession(session);

  const canAdd = liveSessionId !== null && liveSessionId === session.sessionId && second !== null;
  const capture = useRef<{ sessionId: number; second: number } | null>(null);
  useLayoutEffect(() => {
    capture.current = canAdd ? { sessionId: liveSessionId, second } : null;
    return () => { capture.current = null; };
  }, [canAdd, liveSessionId, second]);

  const add = useCallback((category: MarkerCategory = MARKER_CATEGORIES[0], label = "") => {
    const activeCapture = capture.current;
    if (!activeCapture) return;

    const marker = {
      elapsedSeconds: activeCapture.second,
      category,
      label: sanitizeMarkerLabel(label, category)
    };
    setSession(current => {
      if (current.sessionId !== activeCapture.sessionId) return current;
      const { markers, status } = appendStreamMarker(current.markers, marker);
      const feedback = {
        added: `${formatMarkerTimestamp(marker.elapsedSeconds)} にマーカーを追加しました。`,
        duplicate: "同じ秒のマーカーは登録済みです。",
        full: `マーカーは${MAX_STREAM_MARKERS}件までです。`
      }[status];
      return { ...current, markers, feedback };
    });
  }, []);

  const { chapters, warnings } = useMemo(() => createMarkerChapters(session.markers), [session.markers]);
  return { ...session, canAdd, add, chapters, warnings };
}
