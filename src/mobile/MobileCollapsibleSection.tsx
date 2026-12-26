import { useState, type ReactNode } from "react";
import * as ReactNative from "react-native";

const { Pressable, StyleSheet, Text, View } = ReactNative;

export interface DisclosureOptions {
  testID: string;
  summary: string;
  defaultExpanded?: boolean;
  retainBody?: boolean;
  alwaysVisible?: ReactNode;
  tone?: "neutral" | "warning" | "error";
}

export function MobileCollapsibleSection({
  title, summary, testID, defaultExpanded = false, retainBody, alwaysVisible, tone = "neutral", children
}: DisclosureOptions & { title: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [opened, setOpened] = useState(defaultExpanded);
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.stack}>
      <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel={title} accessibilityValue={{ text: summary }}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onPress={() => {
          if (expanded && "Keyboard" in ReactNative) {
            ReactNative.Keyboard?.dismiss?.();
          }
          setOpened(true);
          setExpanded(current => !current);
        }}
        style={({ pressed }) => [styles.header, pressed && styles.pressed, focused && styles.focused]}>
        <View style={styles.copy}>
          <Text style={styles.title}>{title}</Text>
          <Text style={[styles.summary, styles[tone]]}>{summary}</Text>
        </View>
        <Text accessible={false} importantForAccessibility="no" style={styles.arrow}>{expanded ? "▴" : "▾"}</Text>
      </Pressable>
      {alwaysVisible}
      {(expanded || (retainBody && opened)) && (
        <View style={expanded ? styles.stack : styles.hidden} pointerEvents={expanded ? "auto" : "none"}
          accessibilityElementsHidden={!expanded} importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}>
          {children}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10 },
  header: {
    alignSelf: "stretch", minWidth: 48, minHeight: 48, padding: 10, gap: 8,
    flexDirection: "row", alignItems: "center", backgroundColor: "#1c1f2b",
    borderWidth: 2, borderRadius: 8, borderColor: "#2b3042"
  },
  pressed: { backgroundColor: "#2b3042" },
  focused: { borderColor: "#2dd4bf" },
  copy: { flex: 1, gap: 4 },
  title: { color: "#f8fafc", fontSize: 16, fontWeight: "700" },
  summary: { fontSize: 14 },
  neutral: { color: "#cbd5e1" },
  warning: { color: "#fde68a" },
  error: { color: "#fca5a5" },
  arrow: { color: "#2dd4bf", fontSize: 18 },
  hidden: { display: "none" }
});
