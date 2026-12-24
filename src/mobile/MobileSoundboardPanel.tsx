import { useState } from "react";
import { Alert, Pressable, Text, TextInput, View, StyleSheet } from "react-native";
import { createSoundboardViewModel } from "../domain/soundboardView";
import type { SoundboardPanelProps } from "../native/useSoundboardController";

export function MobileSoundboardPanel({ soundboard: s, ...options }: SoundboardPanelProps) {
  const [edit, setEdit] = useState(false);
  const vm = createSoundboardViewModel(s.profile, s.runtime, options);
  const { bgm: b, pads, se, transportDisabledReason: reason, structural } = vm;
  if (!s.runtime.capability.supported) return null;
  function button(
    label: string,
    action: () => unknown,
    hint: string | null = null,
    active = false,
    kind: "pad" | "stop" | "control" = "control",
    name = label
  ) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityState={{ disabled: !!hint, selected: active }}
        accessibilityHint={hint ?? undefined}
        disabled={!!hint}
        onPress={() => void action()}
        style={[
          styles.button,
          kind === "pad" && styles.pad,
          kind === "stop" && styles.stop,
          active && styles.active,
          hint && styles.disabled
        ]}
      >
        <Text style={styles.text}>
          {active ? "▶ " : ""}
          {label}
        </Text>
      </Pressable>
    );
  }
  function step(label: string, value: number, change: (value: number) => void, fade = false) {
    const n = fade ? 100 : 0.05,
      hint = fade ? structural.reason : null;
    return (
      <View style={styles.row}>
        <Text style={styles.text}>
          {label} {fade ? value + " ms" : Math.round(value * 100) + "%"}
        </Text>
        {button("−", () => change(value - n), hint, false, "control", label + "を下げる")}
        {button("＋", () => change(value + n), hint, false, "control", label + "を上げる")}
      </View>
    );
  }
  function master(bus: "bgm" | "se") {
    const name = bus === "bgm" ? "BGM" : "効果音",
      channel = s.profile[bus];
    return (
      <View style={styles.stack}>
        {step(name + " 音量", channel.volume, (v) => s.setVolume(bus, v))}
        {button(name + (channel.muted ? " ミュート解除" : " ミュート"), () => s.toggleMute(bus))}
      </View>
    );
  }
  function remove(label: string, action: () => unknown) {
    return button(
      label + " を削除",
      () =>
        Alert.alert("音源を削除しますか？", label, [
          { text: "キャンセル", style: "cancel" },
          { text: "削除", style: "destructive", onPress: () => void action() }
        ]),
      structural.reason
    );
  }
  return (
    <View style={styles.stack}>
      <Text style={styles.text}>サウンドボード · 配信中も操作できます</Text>
      <Text style={styles.text}>
        BGM {b.status}　{b.time}
      </Text>
      <View style={styles.row}>
        {b.tracks.map((t) => (
          <View key={t.id}>{button(t.label, () => s.selectBgmTrack(t.id), null, t.id === b.selectedTrackId)}</View>
        ))}
      </View>
      <View style={styles.row}>
        {button(
          b.playLabel,
          () => (b.playing ? s.pauseBgm() : b.paused ? s.resumeBgm() : s.playBgm(b.selectedTrackId)),
          b.playReason
        )}
        {button("停止", () => s.stopBgm(), reason)}
        {button("ループ", () => s.toggleLoop(), null, b.loop)}
      </View>
      {master("bgm")}
      <Text style={styles.text}>↘ ダッキング · {vm.ducking.label}　検出はマイクエフェクトで設定できます。</Text>
      {button("BGM も下げる", () => s.toggleDuck(), null, s.profile.duckBgm)}
      {master("se")}
      <View style={styles.row}>
        {pads.map((pad) => (
          <View key={pad.id} style={styles.slot}>
            {button(
              pad.label,
              () => s.triggerPad(pad.id),
              pad.disabledReason,
              pad.active,
              "pad",
              pad.accessibilityLabel
            )}
          </View>
        ))}
      </View>
      {button(se.stopAll.label, () => s.stopAllSe(), reason, false, "stop")}
      <Text style={styles.text} accessibilityLiveRegion="polite">
        {vm.noticeMessage ?? b.status}
      </Text>
      {vm.errorMessage && (
        <Text style={styles.text} accessibilityRole="alert">
          {vm.errorMessage}
        </Text>
      )}
      {[...new Set([reason, structural.reason, b.playReason, ...pads.map((p) => p.disabledReason)])].map(
        (v) =>
          v && (
            <Text key={v} style={styles.text}>
              {v}
            </Text>
          )
      )}
      {button(edit ? "編集を閉じる" : "音源・フェード・パッド音量を編集", () => setEdit(!edit))}
      {edit && (
        <>
          {step("フェードイン", b.fadeInMs, (v) => s.setFade("fadeInMs", v), true)}
          {step("フェードアウト", b.fadeOutMs, (v) => s.setFade("fadeOutMs", v), true)}
          {s.runtime.capability.userImport && (
            <>
              {button("BGM を取り込む", () => s.importClip("bgm"), structural.reason)}
              {button("効果音を取り込む", () => s.importClip("se"), structural.reason)}
            </>
          )}
          {b.userTracks.map((t) => (
            <View key={t.id}>{remove(t.label, () => s.removeUserTrack(t.id))}</View>
          ))}
          {pads.map((pad) => (
            <View key={pad.id} style={styles.stack}>
              {step(pad.label, pad.volume, (v) => s.setPadVolume(pad.id, v))}
              {pad.source.kind === "user" && (
                <>
                  <TextInput
                    accessibilityLabel="効果音の名前"
                    style={[styles.text, styles.button]}
                    defaultValue={pad.label}
                    editable={!options.setupLocked}
                    accessibilityState={{ disabled: options.setupLocked }}
                    accessibilityHint={structural.reason ?? undefined}
                    onEndEditing={(e) => void s.renamePad(pad.id, e.nativeEvent.text)}
                  />
                  {remove(pad.label, () => s.removeUserPad(pad.id))}
                </>
              )}
            </View>
          ))}
        </>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  stack: { gap: 8, paddingVertical: 8 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  text: { color: "#f8fafc", fontSize: 15, flexShrink: 1 },
  button: {
    minHeight: 48,
    minWidth: 48,
    justifyContent: "center",
    alignItems: "center",
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#8090ab",
    backgroundColor: "#242838"
  },
  slot: { flexGrow: 1, flexBasis: 136 },
  pad: { minWidth: 64, minHeight: 64 },
  stop: { marginTop: 8, minHeight: 56, backgroundColor: "#601d2b", borderColor: "#fb7185" },
  active: { borderWidth: 2, borderColor: "#2dd4bf", backgroundColor: "#104648" },
  disabled: { borderStyle: "dashed", backgroundColor: "#14161f" }
});
