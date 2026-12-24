import { useState } from "react";
import { Pressable, Text, View, StyleSheet } from "react-native";
import {
  chatEffectLabels,
  chatAnimationLabels,
  chatOverlayToggles,
  chatOutputNote,
  chatSourceHint,
  chatMessageKinds,
  chatOverlayStylePresetIds,
  chatOverlayPresetTokens,
  chatOverlayEntryAnimationIds,
  resolveChatOverlayStyle,
  type ChatOverlayEffectsPanelProps
} from "../domain/chatOverlay";

export function MobileChatOverlayEffectsPanel({
  source,
  pinned,
  canPinLatest,
  setupLocked,
  effects,
  onStyleChange
}: ChatOverlayEffectsPanelProps) {
  const [status, setStatus] = useState("");
  const style = resolveChatOverlayStyle(source);
  function control(
    label: string,
    action: () => void,
    role: "button" | "radio" | "switch",
    disabled: boolean,
    checked?: boolean,
    accessibilityLabel = label
  ) {
    return (
      <Pressable
        key={label}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={role}
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
        style={[
          styles.button,
          role !== "switch" && styles.cell,
          checked && styles.selected,
          disabled && styles.disabled
        ]}
        onPress={() => {
          if (!disabled && !(role === "radio" && checked)) action();
        }}
      >
        <Text style={styles.label}>{label}</Text>
        {role === "switch" && <Text style={styles.note}>{checked ? "オン" : "オフ"}</Text>}
      </Pressable>
    );
  }
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>
        コメント演出
      </Text>
      <Text style={styles.note}>テスト演出</Text>
      <View style={styles.grid}>
        {chatMessageKinds.map((id) =>
          control(
            chatEffectLabels[id],
            () => {
              effects.onTestEffect(id);
              setStatus("テスト演出を表示しました");
            },
            "button",
            false,
            undefined,
            "テスト演出「" + chatEffectLabels[id] + "」を表示"
          )
        )}
        {control(
          "最新コメントを固定",
          () => {
            effects.onPinLatest();
            setStatus("最新コメントを固定しました");
          },
          "button",
          !canPinLatest
        )}
        {control(
          "固定を解除",
          () => {
            effects.onUnpin();
            setStatus("固定を解除しました");
          },
          "button",
          !pinned
        )}
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.note}>
        {status}
      </Text>
      {!effects.programOutputSupported && <Text style={styles.note}>{chatOutputNote}</Text>}
      {source ? (
        <>
          <Text style={styles.note}>コメントの見た目</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="コメントの見た目" style={styles.grid}>
            {chatOverlayStylePresetIds.map((stylePreset) =>
              control(
                chatOverlayPresetTokens[stylePreset].label,
                () => onStyleChange({ stylePreset }),
                "radio",
                setupLocked,
                stylePreset === style.stylePreset
              )
            )}
          </View>
          {chatOverlayToggles.map(([key, label]) =>
            control(label, () => onStyleChange({ [key]: !style[key] }), "switch", setupLocked, style[key])
          )}
          <Text style={styles.note}>登場アニメーション</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="登場アニメーション" style={styles.grid}>
            {chatOverlayEntryAnimationIds.map((entryAnimation) =>
              control(
                chatAnimationLabels[entryAnimation],
                () => onStyleChange({ entryAnimation }),
                "radio",
                setupLocked,
                entryAnimation === style.entryAnimation
              )
            )}
          </View>
        </>
      ) : (
        <Text style={styles.note}>{chatSourceHint}</Text>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderColor: "#2b3042", borderRadius: 12, padding: 12, backgroundColor: "#14161f", gap: 10 },
  title: { fontSize: 16, fontWeight: "900", color: "#f8fafc" },
  note: { color: "#9aa4b8", fontSize: 13, lineHeight: 19 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  cell: { flexBasis: "46%", flexGrow: 1 },
  button: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#6b7590",
    backgroundColor: "#1c1f2b"
  },
  selected: { borderColor: "#2dd4bf", borderWidth: 2, backgroundColor: "#242838" },
  disabled: { opacity: 0.55 },
  label: { flexShrink: 1, textAlign: "center", color: "#f8fafc", fontWeight: "700" }
});
