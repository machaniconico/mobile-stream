// S7 independent acceptance tests (SPEC §5). Locked before implementation.
// The view model shape is not given by SPEC; it is fixed here:
//   { pads: [{ id, label, accessibilityLabel, disabled, disabledReason }],
//     bgm: { muted, volume, playDisabled, stopDisabled, fadeDisabled, fadeDisabledReason },
//     se: { muted, volume, stopAll: { label, disabled } },
//     structural: { importDisabled, deleteDisabled, renameDisabled, reason },
//     transportDisabledReason, ducking: { label }, errorMessage, noticeMessage }
//   Absent reasons/messages are null.
import { describe, expect, it } from "vitest";
import { MockSoundboardEngine } from "../native/MockSoundboardEngine";
import type { SoundboardRuntimeState } from "../native/SoundboardEngine";
import { applyEmergencyBroadcastMute, createDefaultStudioProfile } from "./profiles";
import { normalizeSoundboardProfile } from "./soundboard";
import { createSoundboardViewModel } from "./soundboardView";

const LOCKED = "配信中は編集できません";
const IDLE_ONLY = "配信中のみ再生できます（端末からは聞こえません）";

const runtime = (patch: Partial<SoundboardRuntimeState> = {}): SoundboardRuntimeState => ({
  ...new MockSoundboardEngine().getState(),
  ...patch
});
const profile = () => createDefaultStudioProfile().soundboard;
const view = (
  state = runtime(),
  { soundboard = profile(), setupLocked = false, streamStatus = "idle" as "idle" | "live" } = {}
) => createSoundboardViewModel(soundboard, state, { setupLocked, streamStatus });

describe("soundboard view model", () => {
  it("SB-VM-01 builds pads with labels and accessibility text", () => {
    const vm = view();
    expect(vm.pads).toHaveLength(8);
    expect(vm.pads.map((pad) => pad.id)).toEqual(profile().se.pads.map((pad) => pad.id));
    for (const pad of vm.pads) {
      expect(pad.accessibilityLabel).toBe(`効果音「${pad.label}」を再生`);
      expect(pad.disabled).toBe(false);
    }
    expect(vm.pads[0].accessibilityLabel).toBe("効果音「拍手」を再生");
    expect(vm.se.stopAll.label).toBe("すべての効果音を停止");
    expect(vm.errorMessage).toBeNull();
    expect(vm.noticeMessage).toBeNull();
  });

  it("SB-VM-02 marks structural controls as locked while live", () => {
    const open = view();
    expect(open.structural).toMatchObject({ importDisabled: false, deleteDisabled: false, renameDisabled: false });
    expect(open.bgm.fadeDisabled).toBe(false);

    const vm = view(runtime(), { setupLocked: true, streamStatus: "live" });
    expect(vm.structural).toMatchObject({ importDisabled: true, deleteDisabled: true, renameDisabled: true });
    expect(vm.structural.reason).toContain(LOCKED);
    expect(vm.bgm.fadeDisabled).toBe(true);
    expect(vm.bgm.fadeDisabledReason).toContain(LOCKED);
    expect(vm.bgm.playDisabled).toBe(false);
    expect(vm.bgm.stopDisabled).toBe(false);
    expect(vm.pads.every((pad) => !pad.disabled)).toBe(true);
    expect(vm.se.stopAll.disabled).toBe(false);
  });

  it("SB-VM-03 keeps transport enabled during platform API work", () => {
    const vm = view(runtime(), { setupLocked: true, streamStatus: "idle" });
    expect(vm.bgm.playDisabled).toBe(false);
    expect(vm.bgm.stopDisabled).toBe(false);
    expect(vm.se.stopAll.disabled).toBe(false);
    expect(vm.pads.every((pad) => !pad.disabled)).toBe(true);
    expect(vm.transportDisabledReason).toBeNull();
  });

  it("SB-VM-04 explains idle-disabled playback on broadcast-only backends", () => {
    const state = runtime();
    const broadcastOnly = { ...state, capability: { ...state.capability, auditionWhenIdle: false } };
    const vm = view(broadcastOnly);
    expect(vm.bgm.playDisabled).toBe(true);
    expect(vm.pads.every((pad) => pad.disabled)).toBe(true);
    expect(vm.transportDisabledReason).toBe(IDLE_ONLY);
    const live = view(broadcastOnly, { streamStatus: "live" });
    expect(live.bgm.playDisabled).toBe(false);
    expect(live.transportDisabledReason).toBeNull();
  });

  it("SB-VM-05 describes each ducking state in text", () => {
    const base = runtime().ducking;
    const label = (patch: Partial<SoundboardRuntimeState["ducking"]>) =>
      view(runtime({ ducking: { ...base, enabled: true, active: false, currentGain: 1, sidechainStatus: "ok", ...patch } }))
        .ducking.label;
    expect(label({ enabled: false })).toBe("オフ");
    expect(label({})).toBe("待機中");
    expect(label({ active: true, currentGain: 0.2511886 })).toBe("減衰中 −12 dB");
    expect(label({ sidechainStatus: "mic-unavailable" })).toBe("マイク未接続");
    expect(label({ sidechainStatus: "mic-muted" })).toBe("マイクがミュート中");
    expect(label({ sidechainStatus: "unsupported" })).toBe("このモードでは非対応");
  });

  it("SB-VM-06 maps every error code to a fixed message", () => {
    const generic = "音声の操作に失敗しました。";
    const table: Record<string, string> = {
      "unsupported-format": "WAV 形式のファイルを選んでください。",
      "unsupported-encoding": "この WAV の圧縮形式には対応していません（PCM / 32bit float のみ）。",
      "unsupported-channel-layout": "モノラルまたはステレオの音声のみ取り込めます。",
      "unsupported-sample-rate": "このサンプルレートには対応していません。",
      "file-too-large": "ファイルが大きすぎます。",
      "duration-too-short": "音声が短すぎます。",
      "duration-too-long": "音声が長すぎます。",
      "corrupt-file": "ファイルを読み取れませんでした。",
      "empty-audio": "音声データが空です。",
      "slot-limit-reached": "これ以上追加できません。不要なものを削除してください。",
      "read-failed": "読み込みに失敗しました。",
      "storage-failed": "保存に失敗しました。",
      "import-busy": "取り込み中です。",
      "live-locked": "配信中は編集できません。",
      "clip-missing": "音声が見つかりません。取り込み直してください。",
      "bus-muted": "ミュート中のため再生しません。",
      "not-live": "配信中のみ再生できます。",
      "not-supported": "この環境では利用できません。",
      "audio-context-blocked": "ブラウザーが音声再生を止めています。もう一度押してください。",
      timeout: generic,
      "engine-failed": generic,
      "stale-config": generic,
      unknown: generic,
      "/private/var/raw error": generic
    };
    for (const [code, message] of Object.entries(table)) {
      const vm = view(runtime({ lastError: code as SoundboardRuntimeState["lastError"] }));
      expect(vm.errorMessage, code).toBe(message);
    }
  });

  it("SB-VM-07 shows the shield notice and muted buses", () => {
    const shielded = applyEmergencyBroadcastMute(createDefaultStudioProfile()).soundboard;
    const state = runtime();
    const vm = view(
      { ...state, bgm: { ...state.bgm, transport: "stopped", lastStopReason: "privacy-shield" }, panicEpoch: 1 },
      { soundboard: shielded }
    );
    expect(vm.noticeMessage).toContain("Privacy Shield により BGM と効果音を停止しました");
    expect(vm.bgm).toMatchObject({ muted: true, volume: 0 });
    expect(vm.se).toMatchObject({ muted: true, volume: 0 });
  });

  it("SB-VM-08 flags missing media on pads", () => {
    const soundboard = normalizeSoundboardProfile({
      se: {
        pads: [{
          id: "pad-user-gone",
          label: "gone",
          volume: 1,
          source: {
            kind: "user",
            clip: {
              id: "sb-se-gone", label: "gone", durationMs: 500, sampleRate: 48000, channels: 1,
              byteLength: 48000, checksum: "0123abcd"
            }
          }
        }]
      }
    });
    const vm = view(runtime({ clips: { "sb-se-gone": "missing" } }), { soundboard });
    const pad = vm.pads.find((candidate) => candidate.id === "pad-user-gone");
    expect(pad?.disabled).toBe(true);
    expect(pad?.disabledReason).toContain("取り込み直してください");
    expect(vm.pads[0].disabled).toBe(false);
  });
});
