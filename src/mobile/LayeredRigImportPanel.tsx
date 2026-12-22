import { LayeredRigAnchorEditorMobile, type EditorHandlers } from "./LayeredRigAnchorEditorMobile";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import {
  nextLayeredRigBreathingAmplitude,
  type LayeredRigImportPanelAction,
  type LayeredRigImportPanelModel,
  type LayeredRigRuntimeBadge
} from "./layeredRigImportUi";

// Layered-rig package panel (PR 6 SPEC §6.3). Renders the view model only: every state, label,
// hint and disabled flag comes from createLayeredRigImportPanelModel. Uses the studio's existing
// colour tokens, 46 x 44 minimum touch targets, text alongside every colour cue, and no motion
// beyond the platform ActivityIndicator.

interface LayeredRigImportPanelProps {
  model: LayeredRigImportPanelModel;
  editorHandlers?: EditorHandlers;
  onImport(): void;
  onImportZip?(): void;
  onImportIllustration?(): void;
  onRemove(): void;
  onBreathingChange(value: number): void;
}

const PanelButton = ({ action, onPress }: { action: LayeredRigImportPanelAction; onPress(): void }) => (
  <Pressable
    hitSlop={8}
    accessibilityRole={action.accessibilityRole}
    accessibilityLabel={action.accessibilityLabel}
    accessibilityHint={action.accessibilityHint}
    accessibilityState={action.accessibilityState}
    disabled={action.disabled}
    onPress={onPress}
    style={[
      styles.button,
      action.variant === "primary" && styles.primaryButton,
      action.variant === "danger" && styles.dangerButton,
      action.disabled && styles.disabledButton
    ]}
  >
    {action.accessibilityState.busy ? (
      <ActivityIndicator size="small" color={action.variant === "primary" ? "#062d18" : "#f8fafc"} style={styles.buttonIndicator} />
    ) : null}
    <Text style={[styles.buttonText, action.variant === "primary" && styles.primaryButtonText]}>{action.label}</Text>
  </Pressable>
);

const RuntimeBadge = ({ badge }: { badge: LayeredRigRuntimeBadge }) => (
  <View
    accessible
    accessibilityRole="text"
    accessibilityLabel={badge.accessibilityLabel}
    accessibilityLiveRegion="polite"
    style={[
      styles.badge,
      badge.tone === "success" && styles.badgeSuccess,
      badge.tone === "warning" && styles.badgeWarning,
      badge.tone === "error" && styles.badgeError
    ]}
  >
    {badge.tone === "pending" ? <ActivityIndicator size="small" color="#a1a1aa" style={styles.badgeIndicator} /> : null}
    <Text
      style={[
        styles.badgeText,
        badge.tone === "success" && styles.successText,
        badge.tone === "warning" && styles.warningText,
        badge.tone === "error" && styles.errorText
      ]}
    >
      {badge.text}
    </Text>
  </View>
);

export const LayeredRigImportPanel = ({
  model,
  editorHandlers,
  onImport,
  onImportZip,
  onImportIllustration,
  onRemove,
  onBreathingChange
}: LayeredRigImportPanelProps) => {
  const { breathing } = model;
  const pressHandlerFor = (id: LayeredRigImportPanelAction["id"]): (() => void) => {
    if (id === "remove") {
      return onRemove;
    }
    if (id === "import-zip" || id === "replace-zip" || id === "retry-zip") {
      // Never fall back to onImport: a ZIP button must not open the folder picker.
      return () => onImportZip?.();
    }
    if (id === "import-illustration" || id === "replace-illustration" || id === "retry-illustration") {
      return () => onImportIllustration?.();
    }
    return onImport;
  };
  const changeBreathing = (direction: -1 | 1) => {
    if (breathing.disabled) {
      return;
    }
    onBreathingChange(nextLayeredRigBreathingAmplitude(breathing.value, direction));
  };
  const fillPercent = `${Math.round(Math.max(0, Math.min(1, breathing.value)) * 100)}%` as const;

  return (
    <View style={styles.panel}>
      <Text style={styles.title} accessibilityRole="header">
        Layered Rig パッケージ
      </Text>

      {model.packageLabel !== null ? (
        <View style={styles.packageRow} accessible accessibilityLabel={model.packageAccessibilityLabel ?? model.packageLabel}>
          <Text style={styles.caption}>パッケージ</Text>
          <Text style={styles.packageText} numberOfLines={1}>
            {model.packageLabel}
          </Text>
        </View>
      ) : null}

      <View
        style={[styles.status, model.statusTone === "error" && styles.statusError, model.statusTone === "success" && styles.statusSuccess]}
        accessible
        accessibilityRole={model.statusRole === "alert" ? "alert" : "text"}
        accessibilityLiveRegion="polite"
        accessibilityState={{ busy: model.statusTone === "pending" }}
        accessibilityLabel={model.errorCode !== null ? `${model.statusText} コード：${model.errorCode}` : model.statusText}
      >
        <View style={styles.statusLine}>
          {model.statusTone === "pending" ? <ActivityIndicator size="small" color="#a1a1aa" style={styles.statusIndicator} /> : null}
          <Text
            style={[
              styles.statusText,
              model.statusTone === "success" && styles.successText,
              model.statusTone === "error" && styles.errorText
            ]}
          >
            {model.statusText}
          </Text>
        </View>
        {model.errorCode !== null ? (
          <Text style={styles.codeText} selectable>
            コード：{model.errorCode}
          </Text>
        ) : null}
      </View>

      {model.lockedReason !== null ? <Text style={styles.caption}>{model.lockedReason}</Text> : null}

      {model.editor && editorHandlers ? (
        <LayeredRigAnchorEditorMobile key={model.editor.state.session.sessionId} view={model.editor} {...editorHandlers} />
      ) : null}

      {model.actions.length > 0 ? (
        <View style={styles.actions}>
          {model.actions.map((action) => (
            <PanelButton key={action.id} action={action} onPress={pressHandlerFor(action.id)} />
          ))}
        </View>
      ) : null}

      {breathing.visible ? (
        <View style={styles.breathing}>
          <View
            style={styles.breathingHeader}
            accessible
            accessibilityLabel={breathing.label}
            accessibilityValue={{ text: breathing.valueText }}
          >
            <Text style={styles.caption}>{breathing.label}</Text>
            <Text style={styles.breathingValue}>{breathing.valueText}</Text>
          </View>
          <View style={styles.breathingControls}>
            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={breathing.decreaseLabel}
              accessibilityHint={`現在 ${breathing.valueText}`}
              accessibilityState={{ disabled: breathing.disabled, busy: false }}
              disabled={breathing.disabled}
              onPress={() => changeBreathing(-1)}
              style={[styles.stepButton, breathing.disabled && styles.disabledButton]}
            >
              <Text style={styles.buttonText}>-5</Text>
            </Pressable>
            <View style={styles.track} importantForAccessibility="no-hide-descendants">
              <View style={[styles.trackFill, { width: fillPercent }]} />
            </View>
            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={breathing.increaseLabel}
              accessibilityHint={`現在 ${breathing.valueText}`}
              accessibilityState={{ disabled: breathing.disabled, busy: false }}
              disabled={breathing.disabled}
              onPress={() => changeBreathing(1)}
              style={[styles.stepButton, breathing.disabled && styles.disabledButton]}
            >
              <Text style={styles.buttonText}>+5</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {model.runtime !== null ? <RuntimeBadge badge={model.runtime} /> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  panel: {
    gap: 10,
    borderWidth: 1,
    borderColor: "#343442",
    borderRadius: 8,
    backgroundColor: "#20202a",
    padding: 12
  },
  title: {
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "800"
  },
  caption: {
    color: "#a1a1aa",
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 18
  },
  packageRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8
  },
  packageText: {
    flexShrink: 1,
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"]
  },
  status: {
    gap: 4,
    borderWidth: 1,
    borderColor: "#343442",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8
  },
  statusSuccess: {
    borderColor: "#bbf7d0"
  },
  statusError: {
    borderColor: "#fecdd3",
    backgroundColor: "rgba(251, 113, 133, 0.16)"
  },
  statusLine: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8
  },
  statusIndicator: {
    marginTop: 1
  },
  statusText: {
    flex: 1,
    color: "#a1a1aa",
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 19
  },
  successText: {
    color: "#bbf7d0"
  },
  errorText: {
    color: "#fecdd3"
  },
  warningText: {
    color: "#fde68a"
  },
  codeText: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"]
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  button: {
    minHeight: 46,
    minWidth: 44,
    maxWidth: "100%",
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#343442",
    borderRadius: 8,
    backgroundColor: "#20202a",
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  primaryButton: {
    borderColor: "#22c55e",
    backgroundColor: "#22c55e"
  },
  dangerButton: {
    borderColor: "rgba(251, 113, 133, 0.54)",
    backgroundColor: "rgba(251, 113, 133, 0.16)"
  },
  disabledButton: {
    opacity: 0.48
  },
  buttonIndicator: {
    marginRight: 2
  },
  buttonText: {
    flexShrink: 1,
    color: "#f8fafc",
    fontWeight: "800",
    textAlign: "center"
  },
  primaryButtonText: {
    color: "#062d18"
  },
  breathing: {
    gap: 6
  },
  breathingHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8
  },
  breathingValue: {
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: "800",
    fontVariant: ["tabular-nums"]
  },
  breathingControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  stepButton: {
    minHeight: 46,
    minWidth: 66,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#343442",
    borderRadius: 8,
    backgroundColor: "#20202a",
    paddingHorizontal: 8
  },
  track: {
    flex: 1,
    height: 6,
    borderRadius: 8,
    backgroundColor: "#343442",
    overflow: "hidden"
  },
  trackFill: {
    height: 6,
    backgroundColor: "#22c55e"
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#343442",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8
  },
  badgeSuccess: {
    borderColor: "#bbf7d0"
  },
  badgeWarning: {
    borderColor: "rgba(245, 158, 11, 0.54)",
    backgroundColor: "rgba(245, 158, 11, 0.14)"
  },
  badgeError: {
    borderColor: "#fecdd3",
    backgroundColor: "rgba(251, 113, 133, 0.16)"
  },
  badgeIndicator: {
    marginRight: 2
  },
  badgeText: {
    flex: 1,
    color: "#a1a1aa",
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 17
  }
});
