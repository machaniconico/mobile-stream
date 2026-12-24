import { NativeLocalTestRecordingPlayerView } from "./NativeLocalTestRecordingPlayerView";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { createLocalTestRecordingViewModel } from "../domain/localTestRecordingView";
import type { LocalTestRecordingPanelProps } from "../native/useLocalTestRecordingController";

export function MobileLocalTestRecordingPanel({ localTestRecording: r, ...options }: LocalTestRecordingPanelProps) {
  const vm = createLocalTestRecordingViewModel(r.runtime, { ...r, ...options, hasPlaybackSource: r.playback?.kind === "native-player" });
  const { clip, mic } = vm;
  const showMic = mic.visible || r.runtime.capability.playback === "native-player";
  function action(label: string, run: () => unknown, primary = false, disabled = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        accessibilityHint={disabled ? (vm.startDisabledReason ?? undefined) : undefined}
        onPress={() => void run()}
        style={({ pressed }) => [
          styles.control,
          primary && styles.primary,
          disabled && styles.disabled,
          pressed && styles.pressed
        ]}
      >
        <Text style={styles.text}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.stack}>
      <Text accessibilityRole="header" style={styles.title}>
        {vm.title}
      </Text>
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {vm.announcement}
      </Text>
      {vm.errorText && (
        <Text accessibilityRole="alert" style={styles.error}>
          {vm.errorText}
        </Text>
      )}
      {vm.stopVisible && (
        <View
          accessible
          accessibilityLabel="録画の経過"
          accessibilityRole="progressbar"
          accessibilityValue={vm.progressValue}
        >
          <Text style={styles.text}>
            {vm.elapsedLabel}　{vm.remainingLabel}
          </Text>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${vm.progress * 100}%` }]} />
          </View>
        </View>
      )}
      {clip && (
        <>
          <Text style={styles.text}>
            {clip.durationLabel}　映像あり　{clip.audioBadge}
          </Text>
          <Text style={styles.text}>
            {[clip.resolutionLabel, clip.fpsLabel, clip.bitrateLabel, clip.sizeLabel].join(" · ")}
          </Text>
          {r.playback?.kind === "native-player" && (
            <NativeLocalTestRecordingPlayerView clipId={r.playback.clipId} style={styles.player} />
          )}
          {vm.playbackUnavailableText && <Text style={styles.text}>{vm.playbackUnavailableText}</Text>}
          {vm.audioNoticeText && <Text style={styles.text}>{vm.audioNoticeText}</Text>}
          {vm.exportVisible && action("ダウンロード（任意・ローカルのみ）", r.exportClip)}
          {vm.discardVisible && action("録画を削除", r.discard)}
        </>
      )}
      <Text style={styles.text}>録画時間</Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="録画時間">
        {vm.durationOptions.map(({ ms, label, selected }) => (
          <Pressable
            key={ms}
            accessibilityLabel={label}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled: vm.durationDisabled }}
            disabled={vm.durationDisabled}
            onPress={() => r.setDurationMs(ms)}
            style={({ pressed }) => [
              styles.control,
              styles.option,
              selected && styles.selected,
              vm.durationDisabled && styles.disabled,
              pressed && styles.pressed
            ]}
          >
            <Text style={styles.text}>
              {selected ? "● " : "○ "}
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      {showMic && (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel="マイク音声を含める"
          accessibilityState={{ checked: mic.checked, disabled: mic.disabled }}
          disabled={mic.disabled}
          style={[styles.control, mic.checked && styles.selected]}
          onPress={() => r.setIncludeMic(!mic.checked)}
        >
          <Text style={styles.text}>マイク音声を含める　{mic.checked ? "オン" : "オフ"}</Text>
        </Pressable>
      )}
      {showMic && mic.reason && <Text style={styles.text}>{mic.reason}</Text>}
      {vm.stopVisible && action("録画を停止", r.stop, true)}
      {vm.cancelVisible && action("中止して破棄", () => r.abort("user"))}
      {clip && <Text style={styles.text}>次の録画を開始すると、現在の録画は削除されます。</Text>}
      {action("テスト録画を開始", r.start, true, vm.startDisabled)}
      {vm.startDisabledReason && <Text style={styles.text}>{vm.startDisabledReason}</Text>}
      <Text style={styles.text}>{vm.privacyNote}</Text>
      {vm.audioScopeNote && <Text style={styles.text}>{vm.audioScopeNote}</Text>}
    </View>
  );
}
const styles = StyleSheet.create({
  player: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000" },
  stack: { gap: 10, paddingVertical: 12 },
  title: { fontSize: 18, fontWeight: "700", color: "#f8fafc" },
  text: { fontSize: 15, color: "#f8fafc", flexShrink: 1 },
  error: { fontSize: 15, color: "#fecaca" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  control: {
    minHeight: 48,
    minWidth: 48,
    padding: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#8090ab",
    backgroundColor: "#242838"
  },
  option: { flexGrow: 1 },
  selected: { borderColor: "#2dd4bf", backgroundColor: "#104648" },
  primary: { minHeight: 56, backgroundColor: "#601d2b", borderColor: "#fb7185" },
  disabled: { backgroundColor: "#14161f", borderStyle: "dashed", borderColor: "#8090ab" },
  pressed: { backgroundColor: "#424a63" },
  track: { marginTop: 8, backgroundColor: "#424a63" },
  fill: { height: 6, backgroundColor: "#2dd4bf" }
});
