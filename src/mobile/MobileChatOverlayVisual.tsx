import { View, Text, StyleSheet } from "react-native";
import { useEffect, useState, useRef } from "react";
import {
  chatOverlayPresetTokens,
  parseChatOverlayPayload,
  resolveChatOverlayFrame,
  observeChatOverlayArrivals,
  rgbaFromHex
} from "../domain/chatOverlay";
import type { ChatOverlaySource, RenderNode } from "../domain/scene";

interface Props {
  source: ChatOverlaySource;
  node?: RenderNode;
  nowMs?: number;
  reduceMotion?: boolean;
}
export function MobileChatOverlayVisual({ source, node, nowMs, reduceMotion }: Props) {
  const model = parseChatOverlayPayload(node?.payload);
  const { style } = model;
  const tokens = chatOverlayPresetTokens[style.stylePreset];
  const fontSize = Math.max(
    9,
    Math.min(source.fontSize / 2, source.transform.width * 52, source.transform.height * 132)
  );
  const height = fontSize * tokens.rowHeightRatio;
  const starts = useRef<Readonly<Record<string, number>>>({});
  const [, tick] = useState(0);
  const now = nowMs ?? Date.now();
  const observed = nowMs === undefined ? observeChatOverlayArrivals(starts.current, model.messages, now) : undefined;
  const { rows, animating } = resolveChatOverlayFrame(model, now, {
    startAtMsByKey: observed,
    reduceMotion: reduceMotion
  });
  useEffect(() => {
    if (!observed) return;
    starts.current = observed;
    if (!animating) return;
    const timer = setTimeout(() => tick((n) => n + 1), 16);
    return () => clearTimeout(timer);
  });
  const empty = !rows.length && !model.fallbackLines.length;
  const lines = empty ? ["コメントオーバーレイ"] : model.fallbackLines;
  const backgroundColor = rgbaFromHex(source.backgroundColor, source.backgroundOpacity);
  const rowBackground = rgbaFromHex(tokens.rowBackgroundColor, tokens.rowBackgroundOpacity);
  const classic = style.stylePreset === "classic";
  return (
    <View
      testID="chat-overlay-visual"
      style={[styles.root, { backgroundColor, gap: classic ? 3 : tokens.rowGapRatio * fontSize }]}
    >
      {rows.length
        ? rows.map((row, index) => {
            const { entry, accentColor } = row;
            const bar = tokens.accentBar || row.kind !== "normal";
            const chip = (type: string, label: string) =>
              label ? (
                <Text
                  testID={"chat-overlay-chip-" + type}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[styles.chip, { fontSize: fontSize * 0.62, borderColor: accentColor ?? style.accentColor }]}
                >
                  {label}
                </Text>
              ) : null;
            return (
              <View
                key={row.id || index}
                testID={"chat-overlay-row-" + index}
                style={[
                  styles.row,
                  {
                    height,
                    backgroundColor: rowBackground,
                    borderRadius: fontSize * tokens.rowRadiusRatio,
                    paddingHorizontal: classic && !accentColor ? 0 : fontSize * 0.4
                  },
                  bar && { borderLeftWidth: fontSize * 0.18, borderLeftColor: accentColor ?? style.accentColor },
                  entry.progress < 1 && {
                    opacity: entry.opacity,
                    transform: [{ translateY: entry.translateY * height }, { scale: entry.scale }]
                  }
                ]}
              >
                {accentColor && <View style={[styles.tint, { backgroundColor: rgbaFromHex(accentColor, 0.22) }]} />}
                {chip("platform", row.platformLabel)}
                {chip("pinned", row.pinnedLabel)}
                {chip("badge", row.badgeLabel)}
                <Text numberOfLines={1} style={[styles.line, styles.body, { color: source.color, fontSize }]}>
                  {model.showAuthor ? row.author + ": " + row.body : row.body}
                </Text>
                {chip("amount", row.amountLabel)}
              </View>
            );
          })
        : lines.map((line, index) => (
            <Text
              key={index}
              numberOfLines={1}
              style={[styles.line, { color: empty ? "#9aa4b8" : source.color, fontSize }]}
            >
              {line}
            </Text>
          ))}
    </View>
  );
}
const styles = StyleSheet.create({
  root: {
    width: "100%",
    height: "100%",
    justifyContent: "flex-end",
    paddingHorizontal: 8,
    paddingVertical: 6,
    overflow: "hidden"
  },
  row: { flexDirection: "row", alignItems: "center", gap: 3, overflow: "hidden" },
  tint: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  body: { flex: 1, minWidth: "35%", flexShrink: 0 },
  chip: {
    fontWeight: "800",
    color: "#f8fafc",
    backgroundColor: "#07080b",
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 2,
    maxWidth: "32%",
    flexShrink: 1
  },
  line: {
    fontWeight: "900",
    textShadowColor: "rgba(0, 0, 0, 0.82)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 4
  }
});
