import { useEffect, useRef } from "react";
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import {
  onboardingCopy as copy, formatOnboardingStepIndicator, formatOnboardingStepIndicatorLabel,
  type OnboardingWizardModalProps
} from "../domain/onboarding";
import { onboardingStepBlocks, onboardingNavigation, type StepProps, type WizardAction } from "../native/useOnboardingController";

function button(action: WizardAction, role: "button" | "radio" | "switch" = "button") {
  return (
    <Pressable key={action.id} testID={"onboarding-" + action.id} accessibilityRole={role}
      accessibilityLabel={action.id === "wizard-close" ? copy.closeLabel : action.label} accessibilityState={{ checked: action.checked, disabled: !!action.disabled }}
      disabled={action.disabled} onPress={action.run}
      style={[styles.button, action.checked && styles.selected, action.primary && styles.primary, action.disabled && styles.disabled]}>
      <Text style={[styles.label, action.primary && styles.dark]}>
        {role === "radio" ? (action.checked ? "◉  " : "○  ") : ""}{action.label}
      </Text>
      {role === "switch" && <Text style={styles.state}>{action.checked ? "ON" : "OFF"}</Text>}
    </Pressable>
  );
}

export function MobileOnboardingWizardStepContent(props: StepProps) {
  return <View style={styles.stack}>{onboardingStepBlocks(props).map((block, index) => {
    switch (block.kind) {
      case "choices": return (
        <View key={block.label} style={styles.stack} accessibilityRole="radiogroup" accessibilityLabel={block.label}>
          <Text style={styles.section}>{block.label}</Text>
          {block.options.map(option => button(option, "radio"))}
        </View>
      );
      case "field": return (
        <View key={block.id} style={styles.stack}>
          <Text style={styles.section}>{block.label}</Text>
          <TextInput testID={"onboarding-" + block.id} accessibilityLabel={block.label} secureTextEntry={block.secure}
            style={[styles.input, props.setupLocked && styles.disabled]} editable={!props.setupLocked}
            autoCorrect={false} autoCapitalize="none" autoComplete="off" maxLength={block.secure ? 512 : undefined}
            value={block.value} onChangeText={block.change} />
        </View>
      );
      case "note": return (
        <View key={index}>
          {block.title && <Text style={styles.section}>{block.title}</Text>}
          <Text style={[styles.note, block.warning && styles.warning]}>{block.label}</Text>
        </View>
      );
      default: return button(block.action, block.kind === "switch" ? "switch" : "button");
    }
  })}</View>;
}

export function MobileOnboardingWizardFooter(props: StepProps) {
  return <View style={styles.footer}>{onboardingNavigation(props).map(action => button(action))}</View>;
}

export function MobileOnboardingWizardModal(props: OnboardingWizardModalProps) {
  const { width, fontScale } = useWindowDimensions();
  const { open, stepIndex, onClose } = props;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      close.current();
      return true;
    });
    return () => subscription.remove();
  }, [open]);
  if (!open) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.backdrop]} accessibilityViewIsModal={true}>
      <View style={[styles.dialog, { width: Math.min(560, width - 24) }]}>
        <ScrollView key={stepIndex} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
          contentContainerStyle={[styles.content, (width <= 320 || fontScale >= 1.4) && styles.compact]}>
          <View style={styles.header}>
            <Text style={styles.section}>{copy.wizardTitle}</Text>
            <Text accessibilityLiveRegion="polite" accessibilityLabel={formatOnboardingStepIndicatorLabel(stepIndex)}
              style={styles.state}>{formatOnboardingStepIndicator(stepIndex)}</Text>
            {button({ id: "wizard-close", label: "×", run: onClose })}
          </View>
          <View style={styles.track}><View style={[styles.progress, { width: `${(stepIndex + 1) * 25}%` }]} /></View>
          <Text accessibilityRole="header" style={styles.title}>{copy.stepTitles[stepIndex]}</Text>
          <MobileOnboardingWizardStepContent {...props} />
          <MobileOnboardingWizardFooter {...props} />
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: "rgba(4,6,12,0.84)", justifyContent: "center", alignItems: "center", paddingVertical: 24 },
  dialog: { maxHeight: "100%", maxWidth: "100%", backgroundColor: "#14161f", borderRadius: 12, overflow: "hidden" },
  content: { padding: 20, gap: 14 },
  compact: { padding: 12 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  track: { height: 4, backgroundColor: "#343a50", borderRadius: 2 },
  progress: { height: 4, backgroundColor: "#5eead4", borderRadius: 2 },
  title: { fontSize: 21, fontWeight: "700", color: "#f8fafc" },
  section: { color: "#dbe5f3", fontWeight: "700", fontSize: 15, marginVertical: 4 },
  stack: { gap: 8 },
  note: { color: "#c0cada", fontSize: 14, lineHeight: 22 },
  warning: { color: "#fcd88a" },
  button: { minHeight: 46, minWidth: 46, borderRadius: 8, padding: 12, borderWidth: 1, borderColor: "#666e86",
    backgroundColor: "#1c1f2b", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  label: { color: "#f8fafc", fontSize: 15, fontWeight: "600", flexShrink: 1 },
  selected: { backgroundColor: "#103a39", borderColor: "#5eead4" },
  state: { color: "#5eead4", fontWeight: "700", marginLeft: "auto" },
  disabled: { opacity: 0.5 },
  primary: { backgroundColor: "#5eead4", borderColor: "#5eead4" },
  dark: { color: "#092923" },
  input: { minHeight: 48, fontSize: 16, color: "#fff", borderWidth: 1, borderRadius: 8, borderColor: "#778399", padding: 10 },
  footer: { gap: 8, borderTopWidth: 1, borderTopColor: "#343a50", paddingTop: 16 }
});
