import { Pressable, StyleSheet, Text, View } from "react-native";
import type { VoicePitchEngine } from "../domain/voicePitchEngine";
import {
  VOICE_PITCH_ENGINE_PANEL_MIN_TOUCH_SIZE,
  type VoicePitchEnginePanelModel,
  type VoicePitchEnginePanelTone
} from "./voicePitchEngineUi";

// Render-only panel for the flag-gated voice pitch engine selector. All copy and state live in the view model.

interface VoicePitchEnginePanelProps {
  model: VoicePitchEnginePanelModel;
  onSelect: (engine: VoicePitchEngine) => void;
}

const toneStyle = (tone: VoicePitchEnginePanelTone) => {
  switch (tone) {
    case "pass":
      return styles.statusPass;
    case "warn":
      return styles.statusWarn;
    case "fail":
      return styles.statusFail;
    default:
      return styles.statusInfo;
  }
};

export const VoicePitchEnginePanel = ({ model, onSelect }: VoicePitchEnginePanelProps) => (
  <View style={styles.container}>
    <View style={styles.header}>
      <Text style={styles.title}>{model.title}</Text>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>{model.badge}</Text>
      </View>
    </View>
    <Text style={styles.body}>{model.description}</Text>

    <View accessibilityRole="radiogroup" accessibilityLabel={model.groupAccessibilityLabel} style={styles.options}>
      {model.options.map((option) => (
        <Pressable
          key={option.engine}
          hitSlop={8}
          accessibilityRole="radio"
          accessibilityState={{ checked: option.selected, disabled: option.disabled }}
          accessibilityLabel={option.accessibilityLabel}
          accessibilityHint={option.accessibilityHint}
          disabled={option.disabled}
          style={({ pressed }) => [
            styles.option,
            option.selected && styles.optionSelected,
            pressed && !option.disabled && styles.optionSelected,
            option.disabled && styles.optionDisabled
          ]}
          onPress={() => {
            if (!option.disabled && !option.selected) {
              onSelect(option.engine);
            }
          }}
        >
          <View style={styles.optionContent}>
            <View
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              style={[styles.radioOuter, option.selected && styles.radioOuterSelected]}
            >
              {option.selected ? <View style={styles.radioInner} /> : null}
            </View>
            <Text style={styles.optionText}>{option.label}</Text>
          </View>
        </Pressable>
      ))}
    </View>

    <Text style={styles.note}>{model.applyNote}</Text>
    {model.preflightNotice ? <Text style={styles.preflight}>{model.preflightNotice}</Text> : null}

    <View
      accessibilityLiveRegion="polite"
      accessibilityLabel={model.status.accessibilitySummary}
      style={[styles.status, toneStyle(model.status.tone)]}
    >
      <Text style={styles.statusScope}>{model.status.scopeLabel}</Text>
      <Text style={styles.statusHeadline}>{model.status.headline}</Text>
      <Text style={styles.body}>{model.status.detail}</Text>
      {model.status.rows.map((row) => (
        <View key={row.id} style={styles.row}>
          <Text style={styles.rowLabel}>{row.label}</Text>
          <Text style={styles.rowValue}>{row.value}</Text>
        </View>
      ))}
    </View>
  </View>
);

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 8,
    borderColor: "rgba(245, 158, 11, 0.58)",
    backgroundColor: "#181820",
    padding: 12,
    gap: 10
  },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8
  },
  title: {
    color: "#f4f4f5",
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "800"
  },
  badge: {
    borderWidth: 1,
    borderRadius: 8,
    borderColor: "rgba(245, 158, 11, 0.58)",
    paddingHorizontal: 8,
    paddingVertical: 2
  },
  badgeText: {
    color: "#f4f4f5",
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "700"
  },
  body: {
    color: "#a1a1aa",
    fontSize: 12,
    lineHeight: 19
  },
  options: {
    gap: 8
  },
  option: {
    minHeight: VOICE_PITCH_ENGINE_PANEL_MIN_TOUCH_SIZE,
    borderWidth: 1,
    borderRadius: 8,
    borderColor: "#505064",
    backgroundColor: "#181820",
    paddingHorizontal: 12,
    justifyContent: "center"
  },
  optionSelected: {
    borderColor: "#2dd4bf",
    backgroundColor: "rgba(45, 212, 191, 0.16)"
  },
  optionDisabled: {
    opacity: 0.48
  },
  optionContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: "#505064",
    alignItems: "center",
    justifyContent: "center"
  },
  radioOuterSelected: {
    borderColor: "#2dd4bf"
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#2dd4bf"
  },
  optionText: {
    flexShrink: 1,
    color: "#f4f4f5",
    fontSize: 13,
    lineHeight: 20,
    fontWeight: "700"
  },
  note: {
    color: "#a1a1aa",
    fontSize: 12,
    lineHeight: 19
  },
  preflight: {
    color: "#f4f4f5",
    fontSize: 12,
    lineHeight: 19,
    borderWidth: 1,
    borderRadius: 8,
    borderColor: "rgba(245, 158, 11, 0.58)",
    padding: 8
  },
  status: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 8,
    backgroundColor: "#181820",
    padding: 10,
    gap: 4
  },
  statusPass: {
    borderColor: "rgba(34, 197, 94, 0.44)"
  },
  statusWarn: {
    borderColor: "rgba(245, 158, 11, 0.58)"
  },
  statusFail: {
    borderColor: "rgba(251, 113, 133, 0.64)"
  },
  statusInfo: {
    borderColor: "rgba(148, 163, 184, 0.38)"
  },
  statusScope: {
    color: "#a1a1aa",
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "700"
  },
  statusHeadline: {
    color: "#f4f4f5",
    fontSize: 13,
    lineHeight: 20,
    fontWeight: "800"
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12
  },
  rowLabel: {
    color: "#a1a1aa",
    fontSize: 12,
    lineHeight: 19
  },
  rowValue: {
    flexShrink: 1,
    color: "#f4f4f5",
    fontSize: 12,
    lineHeight: 19,
    textAlign: "right"
  }
});
