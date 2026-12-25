import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { authorMuteAction, useChatPronunciation, type ChatControlProps } from "../app/useChatPronunciation";

export function MobileChatPronunciationControls(props: ChatControlProps) {
  const [expanded, setExpanded] = useState(false);
  const { authors, dictionary, authorLabel, count, summary, hint } = useChatPronunciation(props);
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{authorLabel}　{count}</Text>
      <TextInput accessibilityLabel={authorLabel} multiline numberOfLines={2} autoCapitalize="none" autoCorrect={false}
        style={[styles.input, styles.authors]} placeholder={"viewer_a\nSmith, John"} placeholderTextColor="#9aa4b8"
        value={authors.value} onChangeText={authors.change} onBlur={authors.blur} />
      <Pressable accessibilityRole="button" accessibilityLabel="ミュート反映"
        accessibilityState={{ disabled: !authors.dirty }} disabled={!authors.dirty}
        style={[styles.button, styles.apply]} onPress={authors.blur}>
        <Text style={authors.dirty ? styles.action : styles.label}>適用</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.button}
        onPress={() => setExpanded(value => !value)}>
        <Text style={styles.action}>{expanded ? "▾" : "▸"} {summary}</Text>
      </Pressable>
      {expanded && (
        <>
          <Text style={styles.label}>{hint}</Text>
          <TextInput accessibilityLabel="読み仮名辞書" multiline autoCapitalize="none" autoCorrect={false}
            style={[styles.input, styles.dictionary]} placeholder={"w=わら\n888=ぱちぱち"} placeholderTextColor="#9aa4b8"
            value={dictionary.value} onChangeText={dictionary.change} onBlur={dictionary.blur} />
        </>
      )}
    </View>
  );
}

export function MobileChatAuthorMuteButton(props: ChatControlProps & { author: string }) {
  const action = authorMuteAction(props);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={action.accessibleLabel}
      accessibilityState={{ selected: action.muted, disabled: action.disabled }}
      disabled={action.disabled} style={[styles.button, action.muted && styles.selected]} onPress={action.toggle}>
      <Text style={action.disabled ? styles.label : styles.action}>{action.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6, minWidth: 0 },
  label: { fontSize: 12, lineHeight: 18, color: "#b9c5d8" },
  input: { minHeight: 44, borderRadius: 8, padding: 10, backgroundColor: "#101723", color: "#f1f5f9",
    fontSize: 14, borderWidth: 1, borderColor: "#39475a" },
  authors: { minHeight: 58, paddingVertical: 6, lineHeight: 19, textAlignVertical: "top" },
  dictionary: { minHeight: 100, maxHeight: 180, textAlignVertical: "top" },
  button: { minHeight: 44, justifyContent: "center", paddingHorizontal: 10, borderRadius: 8, backgroundColor: "#172633" },
  apply: { alignSelf: "flex-start" },
  selected: { backgroundColor: "#115e59" },
  action: { color: "#99f6e4", fontSize: 13, fontWeight: "700" }
});
