import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { AvatarExpression } from "../domain/avatar";
import type { ReactionMode } from "../domain/avatarExpressionShortcuts";
import type { AvatarExpressionControls } from "../native/useAvatarExpressionOverride";

const expressions = [
  { value: "neutral", label: "通常" },
  { value: "happy", label: "笑顔" },
  { value: "angry", label: "怒り" },
  { value: "surprised", label: "驚き" }
] as const satisfies readonly { value: AvatarExpression; label: string }[];

const modeLabels: Record<ReactionMode, string> = {
  "timed-3s": "3秒",
  "timed-5s": "5秒",
  hold: "固定"
};
const modes: readonly ReactionMode[] = ["timed-3s", "timed-5s", "hold"];

export function MobileAvatarExpressionShortcutsPanel({ controls }: { controls: AvatarExpressionControls }) {
  const { active, activeMode, clear, enabled, mode, press, setMode } = controls;
  const [expanded, setExpanded] = useState(false);
  const activeLabel = expressions.find(item => item.value === active)?.label;
  const status = enabled ? activeLabel ?? "自動" : "利用できません";
  const duration = enabled && activeLabel && activeMode ? `（${modeLabels[activeMode]}）` : "";

  return (
    <View style={styles.panel} accessibilityLabel="表情ショートカット">
      <View style={styles.row}>
        {expressions.map(({ value, label }) => (
          <ExpressionButton key={value} label={label} disabled={!enabled} selected={enabled && active === value}
            onPress={() => press(value)} />
        ))}
        <ExpressionButton label="自動へ戻す" disabled={!enabled} onPress={clear} />
        <ExpressionButton label="表情設定" expanded={expanded} onPress={() => setExpanded(value => !value)} />
        <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.status}>
          {`表情：${status}${duration}`}
        </Text>
      </View>
      {expanded && (
        <View style={styles.row} accessibilityLabel="表情の持続時間">
          {modes.map(value => (
            <ExpressionButton key={value} label={modeLabels[value]} selected={mode === value}
              onPress={() => setMode(value)} />
          ))}
        </View>
      )}
    </View>
  );
}

function ExpressionButton({ label, disabled, expanded, selected, onPress }: {
  label: string;
  disabled?: boolean;
  expanded?: boolean;
  selected?: boolean;
  onPress(): void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled, expanded, selected }} disabled={disabled} focusable={!disabled}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onPress}
      style={({ pressed }) => [styles.button, selected && styles.selected, focused && styles.focus,
        pressed && styles.pressed, disabled && styles.disabled]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { minWidth: 0, padding: 8, gap: 6, borderRadius: 8, backgroundColor: "#14161f" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  button: {
    minWidth: 48, minHeight: 48, maxWidth: "100%", paddingHorizontal: 8, paddingVertical: 4,
    alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#6b7590", borderRadius: 8,
    backgroundColor: "#242838"
  },
  selected: { borderColor: "#2dd4bf", backgroundColor: "#14413e" },
  focus: { borderColor: "#99f6e4" },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.65 },
  buttonText: { color: "#f8fafc", fontSize: 13, fontWeight: "600" },
  status: { color: "#b9c5d8", fontSize: 12, flexShrink: 1 }
});
