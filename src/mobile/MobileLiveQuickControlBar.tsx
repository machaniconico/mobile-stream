import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLiveQuickControl, type LiveQuickControlProps } from "../native/useLiveQuickControl";

export function MobileLiveQuickControlBar(props: LiveQuickControlProps) {
  const { controls, execute, feedback, setupLockGuidance } = useLiveQuickControl(props);
  return (
    <View style={styles.bar} accessibilityLabel="配信用クイック操作">
      {controls.map(({ action, label, shortcut, name, pressed, disabled }) => (
        <Pressable key={shortcut} accessibilityRole="button" accessibilityLabel={name}
          accessibilityState={{ selected: pressed, disabled }} disabled={disabled}
          onPress={() => execute(action)}
          style={({ pressed: down }) => [
            styles.button, pressed && styles.selected,
            pressed && (action.type === "toggle-control-lock" || action.type === "toggle-mic-mute") && styles.warning,
            disabled && styles.disabled, down && styles.down
          ]}>
          <Text style={styles.label}>{label}</Text>
        </Pressable>
      ))}
      {props.setupLocked && <Text style={styles.status}>{setupLockGuidance}</Text>}
      {feedback && feedback !== setupLockGuidance ? (
        <Text style={styles.status} role="status" aria-live="polite" accessibilityLiveRegion="polite">{feedback}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", flexWrap: "wrap", gap: 4, padding: 8, backgroundColor: "#14161f", borderRadius: 8 },
  button: {
    minWidth: 44, minHeight: 44, maxWidth: "100%", paddingHorizontal: 8, justifyContent: "center",
    alignItems: "center", borderWidth: 1, borderColor: "#6b7590", borderRadius: 8, backgroundColor: "#242838"
  },
  selected: { borderColor: "#2dd4bf", backgroundColor: "#14413e" },
  warning: { borderColor: "#f59e0b", backgroundColor: "#513618" },
  disabled: { opacity: 0.65 },
  down: { opacity: 0.8 },
  label: { color: "#f8fafc", fontSize: 13, fontWeight: "600" },
  status: { width: "100%", color: "#aab4c8", fontSize: 12 }
});
