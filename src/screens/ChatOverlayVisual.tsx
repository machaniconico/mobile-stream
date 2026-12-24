import { useEffect, useState, useRef, type CSSProperties } from "react";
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
export function ChatOverlayVisual({ source, node, nowMs, reduceMotion }: Props) {
  const model = parseChatOverlayPayload(node?.payload);
  const { style } = model;
  const tokens = chatOverlayPresetTokens[style.stylePreset];
  const fontSize = Math.max(
    10,
    Math.min(source.fontSize / 2, source.transform.width * 52, source.transform.height * 132)
  );
  const starts = useRef<Readonly<Record<string, number>>>({});
  const [, tick] = useState(0);
  const now = nowMs ?? Date.now();
  const observed = nowMs === undefined ? observeChatOverlayArrivals(starts.current, model.messages, now) : undefined;
  const { rows, animating } = resolveChatOverlayFrame(model, now, {
    startAtMsByKey: observed,
    reduceMotion:
      reduceMotion ?? (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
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
    <div
      className={empty ? "chat-overlay-visual empty" : "chat-overlay-visual"}
      data-style-preset={style.stylePreset}
      data-dense={rows.length > 3 || undefined}
      style={{
        color: source.color,
        fontSize,
        backgroundColor,
        "--chat-rows": rows.length || lines.length,
        "--chat-row-gap": tokens.rowGapRatio
      } as CSSProperties}
    >
      {rows.length
        ? rows.map((row, index) => {
            const { entry, accentColor } = row;
            // ロール付きの固定行は accentRole がロール側になるため、pinned で判定する
            const emphasized = row.pinned && style.highlightPinned;
            const bar = tokens.accentBar || row.kind !== "normal";
            const tint = accentColor && rgbaFromHex(accentColor, 0.22);
            const body = model.showAuthor ? row.author + ": " + row.body : row.body;
            const chip = (type: string, label: string) =>
              label ? (
                <span
                  className="chat-overlay-chip"
                  data-chip={type}
                  // 配信先の識別色は行の演出色に引きずられないよう CSS で固定する
                  style={type === "platform" ? undefined : { borderColor: row.accentColor ?? style.accentColor }}
                >
                  {label}
                </span>
              ) : null;
            const hasChips = !!(row.platformLabel || row.pinnedLabel || row.badgeLabel || row.amountLabel);
            return (
              <span
                key={row.id || index}
                className={row.accentRole === "pinned" ? "pinned" : undefined}
                data-kind={row.kind}
                data-pinned={String(row.pinned)}
                data-accent-role={row.accentRole}
                data-emphasis={emphasized ? "pinned" : undefined}
                style={{
                  "--chat-accent": accentColor ?? style.accentColor,
                  ...(!classic && {
                    backgroundColor: rowBackground,
                    borderRadius: tokens.rowRadiusRatio + "em",
                    padding: "0 0.4em"
                  }),
                  ...(bar && {
                    borderLeft: "0.18em solid " + (accentColor ?? style.accentColor),
                    paddingLeft: "0.4em"
                  }),
                  ...(tint && {
                    backgroundImage: "linear-gradient(" + tint + ", " + tint + ")",
                    backgroundColor: rowBackground
                  }),
                  ...(entry.progress < 1 && {
                    opacity: entry.opacity,
                    transform: "translateY(" + entry.translateY * 100 + "%) scale(" + entry.scale + ")"
                  })
                } as CSSProperties}
                data-chips={hasChips || undefined}
              >
                {chip("platform", row.platformLabel)}
                {chip("pinned", row.pinnedLabel)}
                {chip("badge", row.badgeLabel)}
                {hasChips ? <span className="chat-overlay-body">{body}</span> : body}
                {chip("amount", row.amountLabel)}
              </span>
            );
          })
        : lines.map((line, index) => <span key={index}>{line}</span>)}
    </div>
  );
}
