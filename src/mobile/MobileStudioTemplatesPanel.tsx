import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { builtInStreamTemplates } from "../domain/streamTemplates";
import type { StreamTemplatesBinding } from "../native/useStreamTemplates";

export function MobileStudioTemplatesPanel({ streamTemplates: binding }: { streamTemplates: StreamTemplatesBinding }) {
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState("");
  const [focused, setFocused] = useState<string | null>(null);
  const summary = `カスタム ${binding.custom.length}件 ・ ${binding.locked ? "適用ロック中" : "適用可能"}`;
  const canSave = name.trim().length > 0;

  function save() {
    if (canSave && binding.save(name)) setName("");
  }

  function button(
    id: string,
    text: string,
    action: () => void,
    { label = text, disabled = false, expanded }: { label?: string; disabled?: boolean; expanded?: boolean } = {}
  ) {
    return (
      <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ disabled, expanded }}
        accessibilityValue={id === "disclosure" && !expanded ? { text: summary } : undefined}
        disabled={disabled} onPress={() => { if (!disabled) action(); }}
        onFocus={() => setFocused(id)} onBlur={() => setFocused(null)}
        style={({ pressed }) => [
          styles.button, id === "disclosure" && styles.disclosure, disabled && styles.disabled,
          pressed && styles.pressed, focused === id && styles.focused
        ]}>
        {id === "disclosure" ? (
          <View style={styles.copy}>
            <Text style={styles.heading}>{text}</Text>
            {!expanded && <Text style={binding.locked ? styles.lock : styles.note}>{summary}</Text>}
          </View>
        ) : <Text style={styles.label}>{text}</Text>}
        {id === "disclosure" && <Text style={styles.label} importantForAccessibility="no">{expanded ? "▴" : "▾"}</Text>}
      </Pressable>
    );
  }

  return (
    <View style={styles.panel}>
      {button("disclosure", "配信テンプレート", () => setExpanded(!expanded), { expanded })}
      {expanded && (
        <View style={styles.details}>
          {[...builtInStreamTemplates, ...binding.custom].map((template, index) => (
            <View key={template.id} style={styles.row}>
              <Text style={styles.name}>{template.name}</Text>
              <View style={styles.actions}>
                {button(`apply-${template.id}`, "適用", () => binding.apply(template.id), {
                  label: `${template.name}を適用`, disabled: binding.locked
                })}
                {index >= builtInStreamTemplates.length && button(
                  `remove-${template.id}`, "削除", () => binding.remove(template.id), { label: `${template.name}を削除` }
                )}
              </View>
            </View>
          ))}
          <Text style={styles.note}>カスタムはこのセッション中のみ、最大8件保存できます。</Text>
          <Text style={styles.label}>テンプレート名</Text>
          <TextInput accessibilityLabel="テンプレート名" value={name} onChangeText={setName} onSubmitEditing={save}
            placeholder="例：週末雑談枠" placeholderTextColor="#cbd5e1"
            autoCapitalize="none" autoCorrect={false} submitBehavior="submit"
            onFocus={() => setFocused("name")} onBlur={() => setFocused(null)}
            style={[styles.input, focused === "name" && styles.focused]} />
          {button("save", "保存", save, { disabled: !canSave })}
          {binding.canUndo && button("undo", "テンプレートの適用を取り消す", binding.undo, { disabled: binding.locked })}
          {binding.locked && <Text style={styles.lock}>配信や設定の処理中、プライバシーシールド作動中は適用と取り消しができません。</Text>}
          <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.status}>{binding.message}</Text>
        </View>
      )}
    </View>
  );
}

const body = { color: "#f8fafc", fontSize: 15, lineHeight: 23 };
const border = { borderRadius: 8, borderWidth: 1, borderColor: "#8090ab" };
const styles = StyleSheet.create({
  panel: { ...border, backgroundColor: "#14161f", padding: 12, gap: 12, marginVertical: 8 },
  details: { gap: 8 },
  row: { borderBottomWidth: 1, borderBottomColor: "#4b5567", paddingBottom: 6, gap: 6 },
  name: { ...body, fontWeight: "600" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  button: {
    ...border, borderWidth: 2, minWidth: 48, minHeight: 48, paddingVertical: 6, paddingHorizontal: 10,
    alignItems: "center", justifyContent: "center", backgroundColor: "#242838"
  },
  disclosure: { flexDirection: "row", justifyContent: "space-between", backgroundColor: "#14161f", borderColor: "transparent", gap: 6 },
  copy: { flex: 1, gap: 4 },
  heading: { ...body, fontSize: 17, fontWeight: "700", flexShrink: 1 },
  label: { ...body, fontWeight: "700", textAlign: "center" },
  note: { ...body, color: "#cbd5e1" },
  lock: { ...body, color: "#fde68a" },
  status: { ...body, color: "#99f6e4" },
  input: { ...border, ...body, borderWidth: 2, minHeight: 48, padding: 8, backgroundColor: "#14161f" },
  focused: { borderColor: "#99f6e4" },
  disabled: { borderStyle: "dashed", opacity: 0.65 },
  pressed: { opacity: 0.8 }
});
