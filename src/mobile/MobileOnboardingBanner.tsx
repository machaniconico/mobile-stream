import { Pressable, StyleSheet, Text, View } from "react-native";
import { onboardingCopy as copy, type OnboardingBannerProps } from "../domain/onboarding";

export function MobileOnboardingBanner({ mode, onStart, onDismiss }: OnboardingBannerProps) {
  return (
    <View style={styles.banner} accessibilityRole="summary" accessibilityLabel={copy.bannerRegionLabel}>
      <Text style={styles.heading}>{copy.bannerTitle}</Text>
      <Text style={styles.body}>{copy.bannerBody}</Text>
      <View style={styles.row}>
        <Pressable testID="onboarding-banner-start" accessibilityRole="button" style={styles.start} onPress={onStart}>
          <Text style={styles.primary}>{mode === "resume" ? copy.bannerResume : copy.bannerStart}</Text>
        </Pressable>
        <Pressable testID="onboarding-banner-dismiss" accessibilityRole="button" style={styles.dismiss} onPress={onDismiss}>
          <Text style={styles.body}>{copy.bannerDismiss}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { padding: 16, gap: 10, backgroundColor: "#12252a", borderColor: "#317f79", borderWidth: 1, borderRadius: 12 },
  heading: { fontSize: 18, fontWeight: "700", color: "#f8fafc" },
  body: { fontSize: 14, lineHeight: 22, color: "#d1dbe6" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  start: { minHeight: 44, flexGrow: 1, justifyContent: "center", backgroundColor: "#5eead4", padding: 10, borderRadius: 8 },
  primary: { color: "#092923", fontSize: 15, textAlign: "center", fontWeight: "700" },
  dismiss: { minHeight: 44, minWidth: 44, justifyContent: "center", padding: 10 }
});
