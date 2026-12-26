import { useState } from "react";
import { Pressable, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { MARKER_CATEGORIES, type MarkerCategory } from "../domain/streamMarkers";
import { useStreamMarkers } from "../native/useStreamMarkers";

type MarkerEditorProps = Pick<ReturnType<typeof useStreamMarkers>, "canAdd" | "add" | "chapters" | "warnings"> & {
  count: number;
};

export function MobileStreamMarkersPanel(props: Parameters<typeof useStreamMarkers>[0]) {
  const { markers, canAdd, add, chapters, warnings, sessionId, feedback } = useStreamMarkers(props);
  const [expanded, setExpanded] = useState(false);

  return (
    <View style={styles.panel} accessibilityLabel="配信マーカー">
      <View style={styles.row}>
        <MarkerButton label="見どころ" accessibilityLabel="見どころを追加" disabled={!canAdd} onPress={() => add()} />
        <Text style={styles.text}>マーカー {markers.length}件</Text>
        <MarkerButton label="マーカー詳細" expanded={expanded} onPress={() => setExpanded(value => !value)} />
      </View>
      {feedback ? <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.text}>{feedback}</Text> : null}
      {expanded && <MarkerEditor key={sessionId} count={markers.length} canAdd={canAdd} add={add}
        chapters={chapters} warnings={warnings} />}
    </View>
  );
}

function MarkerEditor({ count, canAdd, add, chapters, warnings }: MarkerEditorProps) {
  const [category, setCategory] = useState<MarkerCategory>(MARKER_CATEGORIES[0]);
  const [label, setLabel] = useState("");
  const [labelFocused, setLabelFocused] = useState(false);
  const [transfer, setTransfer] = useState<{ count: number; pending: boolean; message: string } | null>(null);
  const current = transfer?.count === count ? transfer : null;

  async function share() {
    if (!chapters || current?.pending) return;
    const attempt = { count, pending: true, message: "" };
    setTransfer(attempt);
    let message: string;
    try {
      const result = await Share.share({ message: chapters });
      message = result.action === Share.dismissedAction ? "共有をキャンセルしました。" : "チャプターを共有しました。";
    } catch {
      message = "共有できませんでした。プレビューからテキストを選択してコピーしてください。";
    }
    setTransfer(value => value === attempt ? { count, pending: false, message } : value);
  }

  return (
    <View style={styles.details}>
      <Text style={styles.text}>マーカーの種類</Text>
      <View style={styles.row}>
        {MARKER_CATEGORIES.map(preset => (
          <MarkerButton key={preset} label={preset} selected={preset === category} onPress={() => setCategory(preset)} />
        ))}
      </View>
      <Text style={styles.text}>ラベル（任意）</Text>
      <TextInput accessibilityLabel="ラベル（任意）" value={label} onChangeText={setLabel}
        style={[styles.input, labelFocused && styles.focus]} onFocus={() => setLabelFocused(true)}
        onBlur={() => setLabelFocused(false)} />
      <View style={styles.row}>
        <MarkerButton label="マーカーを追加" onPress={() => add(category, label)} disabled={!canAdd} />
      </View>
      <Text style={styles.text}>チャプタープレビュー</Text>
      <Text selectable style={styles.preview} accessibilityLabel={chapters || "マーカーはありません。"}>
        {chapters || "マーカーはありません。"}
      </Text>
      {warnings.map(warning => <Text key={warning} style={styles.warning}>{warning}</Text>)}
      <View style={styles.row}>
        <MarkerButton label="チャプターを共有" onPress={share} disabled={!chapters || current?.pending} />
      </View>
      {current?.message ? (
        <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.text}>{current.message}</Text>
      ) : null}
    </View>
  );
}

function MarkerButton({ label, accessibilityLabel, disabled, expanded, selected, onPress }: {
  label: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  expanded?: boolean;
  selected?: boolean;
  onPress(): void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, expanded, selected }} disabled={disabled}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onPress}
      style={({ pressed }) => [styles.button, selected && styles.selected, focused && styles.focus,
        pressed && styles.pressed, disabled && styles.disabled]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { padding: 8, gap: 6, minWidth: 0, borderRadius: 8, backgroundColor: "#14161f" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  details: { minWidth: 0, gap: 6 },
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
  text: { color: "#b9c5d8", fontSize: 12, flexShrink: 1 },
  input: {
    minWidth: 0, minHeight: 48, borderRadius: 8, borderWidth: 2, borderColor: "#39475a", padding: 8,
    backgroundColor: "#101723", color: "#f1f5f9", fontSize: 14
  },
  preview: { minWidth: 0, padding: 8, borderRadius: 8, backgroundColor: "#101723", color: "#f1f5f9", fontSize: 13 },
  warning: { color: "#fde68a", fontSize: 12 }
});
