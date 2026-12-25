import { Pressable, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { studioBackupLimits } from "../domain/studioBackup";
import {
  createStudioBackupViewModel, studioBackupCopy as copy, type StudioBackupPanelProps
} from "../native/useStudioBackupController";

export function MobileStudioBackupPanel({ studioBackup: binding }: StudioBackupPanelProps) {
  const vm = createStudioBackupViewModel(binding);
  async function share() {
    const result = binding.onExport();
    if (!result.ok) return;
    try {
      const response = await Share.share({ message: result.json, title: "MobileLiveCaster " + copy.title });
      binding.onTransferReport(response.action === Share.dismissedAction ? "share-dismissed" : "shared");
    } catch {
      binding.onTransferReport("share-failed");
    }
  }
  const button = (id: string, label: string, disabled: boolean, action: () => void) => (
    <Pressable testID={"studio-backup-" + id} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled }} accessibilityHint={vm.lockText ?? undefined}
      disabled={disabled} onPress={() => { if (!disabled) return action(); }}
      style={({ pressed }) => [styles.button, id === "apply" && styles.apply, id === "undo" && styles.undo,
        disabled && styles.disabled, pressed && styles.pressed]}>
      <Text style={[styles.label, id === "apply" && !disabled && styles.applyLabel]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.stack}>
      <Text style={styles.heading} accessibilityRole="header">{copy.title}</Text>
      <Text style={styles.body}>{copy.description}</Text>
      <Text style={styles.note}>{copy.privacyNote}</Text>
      <Text style={styles.body}>{copy.assetNote}</Text>
      {vm.lockText && <Text style={styles.warning} accessibilityLiveRegion="polite">{vm.lockText}</Text>}
      {button("share", copy.share, vm.exportDisabled, share)}
      {vm.exportNote && <Text style={styles.warning}>{vm.exportNote}</Text>}
      <Text style={styles.label}>{copy.inputLabel}</Text>
      <TextInput testID="studio-backup-input" accessibilityLabel={copy.inputLabel} style={styles.input}
        multiline autoCapitalize="none" autoCorrect={false} spellCheck={false} textAlignVertical="top"
        maxLength={studioBackupLimits.maxChars + 1} editable={!vm.inputDisabled}
        value={binding.state.draftText} onChangeText={binding.onDraftTextChange} />
      {button("preview", copy.preview, vm.previewDisabled, binding.onPreview)}
      {vm.previewVisible && <View style={styles.card}>
        <Text style={styles.heading} accessibilityRole="header">{copy.previewTitle}</Text>
        {vm.summaryRows.map(row => <Text key={row.label} style={styles.body}>{row.label + ": " + row.value}</Text>)}
        {vm.warningTexts.map(text => <Text key={text} style={styles.warning}>{text}</Text>)}
        <Text style={styles.note}>{vm.keepNote}</Text>
        {button("apply", copy.applyMobile, vm.applyDisabled, binding.onApply)}
        {button("cancel", copy.cancel, vm.locked, binding.onCancelPreview)}
      </View>}
      {vm.statusText && <Text style={styles.note} accessibilityLiveRegion="polite">{vm.statusText}</Text>}
      {vm.errorText && <Text style={styles.error} accessibilityRole="alert">{vm.errorText}</Text>}
      {vm.undoVisible && <View style={styles.stack}>
        {button("undo", copy.undo, vm.undoDisabled, binding.onUndo)}
        <Text style={styles.body}>{copy.undoHint}</Text>
      </View>}
    </View>
  );
}

const body = { color: "#f8fafc", fontSize: 15, lineHeight: 23 };
const border = { borderRadius: 8, borderWidth: 1, borderColor: "#8090ab" };
const styles = StyleSheet.create({
  stack: { gap: 10, paddingVertical: 12 },
  card: { ...border, padding: 12, backgroundColor: "#242838", gap: 10 },
  heading: { ...body, fontSize: 18, fontWeight: "700" },
  body,
  note: { ...body, color: "#99f6e4" },
  warning: { ...body, color: "#fde68a" },
  error: { ...body, color: "#fecaca" },
  label: { ...body, fontWeight: "700" },
  input: { ...border, ...body, height: 160, padding: 12, backgroundColor: "#14161f" },
  button: { ...border, minHeight: 48, padding: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#242838" },
  apply: { backgroundColor: "#5eead4" },
  applyLabel: { color: "#14161f" },
  undo: { borderColor: "#5eead4" },
  pressed: { opacity: 0.8 },
  disabled: { borderStyle: "dashed", backgroundColor: "#14161f", opacity: 0.7 }
});
