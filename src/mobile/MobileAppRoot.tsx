import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppCrashBoundary, type AppCrashFallbackContext } from "../app/AppCrashBoundary";
import type { LiveCasterNative, NativeEngineSnapshot } from "../native/LiveCasterNative";
import { stopNativeStreamWithConfirmation } from "../native/NativeStreamStopConfirmation";
import { MobileApp, createMobileLiveCaster } from "./MobileApp";

type EmergencyStopStatus = "idle" | "stopping" | "stopped" | "failed";

const MobileCrashFallback = ({
  incident,
  retry,
  engine,
  snapshot
}: AppCrashFallbackContext & {
  engine: LiveCasterNative;
  snapshot: NativeEngineSnapshot;
}) => {
  const [stopStatus, setStopStatus] = useState<EmergencyStopStatus>("idle");
  const streamMayBeActive = snapshot.state.status !== "idle";
  const showStopControls = streamMayBeActive || stopStatus !== "idle";
  const stopBroadcast = useCallback(async () => {
    if (stopStatus === "stopping" || stopStatus === "stopped") {
      return;
    }
    setStopStatus("stopping");
    try {
      await stopNativeStreamWithConfirmation(engine);
      setStopStatus("stopped");
    } catch {
      setStopStatus("failed");
    }
  }, [engine, stopStatus]);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <View accessibilityRole="alert" style={styles.panel}>
          <Text style={styles.product}>MobileLiveCaster</Text>
          <Text style={styles.title}>Studio UI stopped</Text>
          <Text style={styles.message}>
            The control screen could not continue safely. Error details and credentials are not displayed.
          </Text>
          <Text selectable style={styles.incident}>Incident {incident?.id ?? "being recorded"}</Text>
          {showStopControls ? (
            <>
              <Text style={styles.warning}>The native broadcast may still be active.</Text>
              <Pressable
                accessibilityRole="button"
                disabled={stopStatus === "stopping" || stopStatus === "stopped"}
                onPress={() => void stopBroadcast()}
                style={({ pressed }) => [
                  styles.button,
                  styles.stopButton,
                  pressed && styles.buttonPressed,
                  (stopStatus === "stopping" || stopStatus === "stopped") && styles.buttonDisabled
                ]}
              >
                {stopStatus === "stopping" ? <ActivityIndicator color="#ffffff" /> : null}
                <Text style={styles.buttonText}>{stopStatus === "stopped" ? "Broadcast stopped" : "Stop broadcast"}</Text>
              </Pressable>
              {stopStatus === "failed" ? (
                <Text style={styles.stopFailure}>Stop could not be confirmed. Check the platform dashboard.</Text>
              ) : null}
            </>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={retry}
            style={({ pressed }) => [styles.button, styles.retryButton, pressed && styles.buttonPressed]}
          >
            <Text style={styles.buttonText}>Restart Studio</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
};

export const MobileAppRoot = () => {
  const engine = useMemo(() => createMobileLiveCaster(), []);
  const [snapshot, setSnapshot] = useState<NativeEngineSnapshot>(() => engine.getSnapshot());

  useEffect(() => engine.subscribe(setSnapshot), [engine]);

  return (
    <AppCrashBoundary
      surface="mobile"
      renderFallback={(context) => (
        <MobileCrashFallback {...context} engine={engine} snapshot={snapshot} />
      )}
    >
      <MobileApp engine={engine} />
    </AppCrashBoundary>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#111216"
  },
  panel: {
    flex: 1,
    justifyContent: "center",
    gap: 14,
    paddingHorizontal: 24,
    paddingVertical: 32
  },
  product: {
    color: "#a7f3d0",
    fontSize: 13,
    fontWeight: "800",
    textTransform: "uppercase"
  },
  title: {
    color: "#f8fafc",
    fontSize: 28,
    fontWeight: "800"
  },
  message: {
    color: "#cbd5e1",
    fontSize: 16,
    lineHeight: 24
  },
  incident: {
    color: "#94a3b8",
    fontFamily: "monospace",
    fontSize: 12
  },
  warning: {
    color: "#fde68a",
    fontSize: 14,
    fontWeight: "700"
  },
  button: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
    borderRadius: 6,
    paddingHorizontal: 18
  },
  retryButton: {
    backgroundColor: "#2563eb"
  },
  stopButton: {
    backgroundColor: "#be123c"
  },
  buttonPressed: {
    opacity: 0.78
  },
  buttonDisabled: {
    opacity: 0.58
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "800"
  },
  stopFailure: {
    color: "#fecdd3",
    fontSize: 13,
    lineHeight: 19
  }
});
