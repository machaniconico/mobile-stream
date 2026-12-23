import { describe, expect, it } from "vitest";
import {
  applyCustomQualityPreset,
  applyCustomQualitySettings,
  applyDestinationPreset,
  applyEmergencyBroadcastMute,
  applyMicEffectPreset,
  applyQualityOrientation,
  clearStreamKey,
  createDefaultStudioProfile,
  deleteCustomQualityPreset,
  isCustomQualityPresetId,
  matchesCustomQualityPreset,
  normalizeCustomQualityPresets,
  normalizeStudioProfile,
  qualityProfiles,
  sanitizeCustomQualityPresetName,
  saveCustomQualityPreset,
  stripSensitiveProfileData,
  type CustomQualityPreset,
  type StudioProfile
} from "./profiles";

const LEGACY7 = ["id", "name", "width", "height", "fps", "videoBitrateKbps", "audioBitrateKbps"];
const ID_PATTERN = /^custom-preset-[a-z0-9]{1,16}-[a-z0-9]{1,8}$/;
const NOW = 1_700_000_000_000;
const balancedValues = { width: 1280, height: 720, fps: 30, videoBitrateKbps: 3500, audioBitrateKbps: 128 };

const save = (profile: StudioProfile, name: string, overwrite?: boolean) =>
  saveCustomQualityPreset(profile, { name, overwrite }, { now: NOW });

const saveOk = (profile: StudioProfile, name: string, overwrite?: boolean) => {
  const result = save(profile, name, overwrite);
  if (!result.ok) {
    throw new Error(`Expected preset "${name}" to be saved, got ${result.reason}`);
  }
  return result;
};

const withPresets = (names: string[], profile = createDefaultStudioProfile()): StudioProfile =>
  names.reduce((current, name) => saveOk(current, name).profile, profile);

const eightNames = Array.from({ length: 8 }, (_, index) => `Preset ${index + 1}`);

const raidProfile = () =>
  applyCustomQualitySettings(createDefaultStudioProfile(), {
    width: 1600,
    height: 900,
    fps: 60,
    videoBitrateKbps: 7000,
    audioBitrateKbps: 160,
    keyframeIntervalSec: 1,
    bitrateMode: "vbr"
  });

const withStreamKey = (profile: StudioProfile, streamKey: string): StudioProfile => ({
  ...profile,
  destination: { ...profile.destination, streamKey }
});

const appliedRaid = () => {
  const saved = saveOk(raidProfile(), "Raid night");
  const reset = { ...saved.profile, quality: createDefaultStudioProfile().quality };
  return { preset: saved.preset, before: reset, after: applyCustomQualityPreset(reset, saved.preset.id) };
};

const invalidIdInput = [
  { id: "quality-balanced", name: "A" },
  { id: "custom-preset-abc-1", name: "B" },
  { id: "custom-preset-abc-1", name: "C" },
  { id: 42, name: "D" }
];

describe("custom quality presets", () => {
  it("CP-01 starts with a fresh empty preset list", () => {
    const first = createDefaultStudioProfile();
    const second = createDefaultStudioProfile();
    expect(first.customQualityPresets).toEqual([]);
    expect(second.customQualityPresets).toEqual([]);
    expect(first.customQualityPresets).not.toBe(second.customQualityPresets);
  });

  it.each<[unknown, string]>([
    ["  My  Preset \n", "My Preset"],
    ["a\u0000b\u001Fc\u007Fd\u0085e", "a b c d e"],
    ["<script>alert(1)</script>", "scriptalert(1)/script"],
    ["ab\u200B\u202E\u2066cd\uFEFF", "abcd"],
    ["  \t\n ", ""],
    ["あ".repeat(40), "あ".repeat(32)],
    ["a".repeat(31) + " bcd", "a".repeat(31)],
    ["😀".repeat(33), "😀".repeat(32)],
    ["a\uD800b", "ab"],
    ["e\u0301", "\u00e9"],
    ["配信\u3000用", "配信 用"],
    [123, ""],
    [null, ""],
    [undefined, ""],
    [{}, ""]
  ])("CP-02 sanitizes preset names (%j)", (input, expected) => {
    expect(sanitizeCustomQualityPresetName(input)).toBe(expected);
  });

  it("CP-03 saves the current quality under a sanitized name", () => {
    const profile = raidProfile();
    const result = saveOk(profile, " Raid  night ");
    expect(result.ok).toBe(true);
    expect(result.preset).toEqual({
      id: expect.stringMatching(ID_PATTERN),
      name: "Raid night",
      width: 1600,
      height: 900,
      fps: 60,
      videoBitrateKbps: 7000,
      audioBitrateKbps: 160,
      keyframeIntervalSec: 1,
      bitrateMode: "vbr"
    });
    expect(result.profile.customQualityPresets).toEqual([result.preset]);
    expect(result.profile.quality).toBe(profile.quality);
    expect(profile.customQualityPresets).toEqual([]);
  });

  it("CP-04 stores a default-encoder quality with exactly seven keys", () => {
    const { preset } = saveOk(createDefaultStudioProfile(), "Base");
    expect(Object.keys(preset).sort()).toEqual([...LEGACY7].sort());
  });

  it("CP-05 never stores a built-in id as the preset id", () => {
    const { preset } = saveOk(createDefaultStudioProfile(), "Base");
    expect(isCustomQualityPresetId(preset.id)).toBe(true);
    expect(preset).toMatchObject(balancedValues);
  });

  it("CP-06 generates unique ids for the same timestamp", () => {
    const profile = withPresets(["A", "B"]);
    const [first, second] = profile.customQualityPresets;
    expect(first.id).not.toBe(second.id);
    expect(first.id).toMatch(ID_PATTERN);
    expect(second.id).toMatch(ID_PATTERN);
  });

  it("CP-07 rejects an empty name without changing the profile", () => {
    const profile = createDefaultStudioProfile();
    const result = save(profile, "  \t ");
    expect(result).toMatchObject({ ok: false, reason: "name-empty" });
    expect(result.profile).toBe(profile);
  });

  it("CP-08 rejects a duplicate name case- and width-insensitively", () => {
    const profile = withPresets(["Raid Night"]);
    for (const name of ["raid night", "ＲＡＩＤ\u3000night"]) {
      const result = save(profile, name);
      expect(result, name).toMatchObject({ ok: false, reason: "name-duplicate" });
      expect(result.profile).toBe(profile);
    }
  });

  it("CP-09 overwrites a same-name preset in place when requested", () => {
    const three = withPresets(["First", "Raid Night", "Third"]);
    const targetId = three.customQualityPresets[1].id;
    const changed = applyCustomQualitySettings(three, { videoBitrateKbps: 8000 });
    const result = saveOk(changed, "raid night", true);
    expect(result.ok).toBe(true);
    expect(result.profile.customQualityPresets).toHaveLength(3);
    expect(result.profile.customQualityPresets[1]).toMatchObject({
      id: targetId,
      name: "raid night",
      videoBitrateKbps: 8000
    });
  });

  it("CP-10 rejects a ninth preset and still allows overwrite at the limit", () => {
    const full = withPresets(eightNames);
    const ninth = save(full, "Ninth");
    expect(ninth).toMatchObject({ ok: false, reason: "limit-reached" });
    expect(ninth.profile).toBe(full);
    const overwritten = saveOk(full, "Preset 3", true);
    expect(overwritten.ok).toBe(true);
    expect(overwritten.profile.customQualityPresets).toHaveLength(8);
  });

  it("CP-11 rejects a name containing the stream key", () => {
    const base = createDefaultStudioProfile();
    expect(save(withStreamKey(base, "abcd-1234-efgh"), "key abcd-1234-efgh")).toMatchObject({
      ok: false,
      reason: "name-sensitive"
    });
    expect(save(withStreamKey(base, "abc"), "abc preset").ok).toBe(true);
    expect(save(withStreamKey(base, ""), "abc preset").ok).toBe(true);
  });

  it("CP-12 reports failures in a fixed precedence", () => {
    const full = withPresets(eightNames);
    expect(save(full, "   ")).toMatchObject({ ok: false, reason: "name-empty" });

    const existing = withStreamKey(withPresets(["key abcd-1234-efgh"]), "abcd-1234-efgh");
    expect(save(existing, "key abcd-1234-efgh")).toMatchObject({ ok: false, reason: "name-sensitive" });

    expect(save(full, "Preset 1")).toMatchObject({ ok: false, reason: "name-duplicate" });
  });

  it("CP-13 applies a preset as a custom quality", () => {
    const { before, after } = appliedRaid();
    expect(after.quality).toEqual({
      id: "quality-custom",
      name: "Custom 900p60",
      width: 1600,
      height: 900,
      fps: 60,
      videoBitrateKbps: 7000,
      audioBitrateKbps: 160,
      keyframeIntervalSec: 1,
      bitrateMode: "vbr"
    });
    expect(after.customQualityPresets).toBe(before.customQualityPresets);
  });

  it("CP-14 returns the same profile for an unknown preset id", () => {
    const profile = withPresets(["A"]);
    expect(applyCustomQualityPreset(profile, "custom-preset-zz-1")).toBe(profile);
    expect(deleteCustomQualityPreset(profile, "custom-preset-zz-1")).toBe(profile);
  });

  it("CP-15 restores the saved orientation regardless of the current one", () => {
    const portrait = applyCustomQualitySettings(createDefaultStudioProfile(), { width: 720, height: 1280 });
    const saved = saveOk(portrait, "Portrait");
    const landscape = { ...saved.profile, quality: createDefaultStudioProfile().quality };
    expect(applyCustomQualityPreset(landscape, saved.preset.id).quality).toMatchObject({ width: 720, height: 1280 });
  });

  it("CP-16 matches a preset only when every setting is equal", () => {
    const { preset, after } = appliedRaid();
    const quality = after.quality;
    expect(matchesCustomQualityPreset(quality, preset)).toBe(true);
    expect(matchesCustomQualityPreset({ ...quality, videoBitrateKbps: quality.videoBitrateKbps + 50 }, preset)).toBe(false);
    expect(matchesCustomQualityPreset({ ...quality, keyframeIntervalSec: 3 }, preset)).toBe(false);
    expect(matchesCustomQualityPreset({ ...quality, width: quality.height, height: quality.width }, preset)).toBe(false);
  });

  it("CP-17 deletes only the selected preset and keeps the active quality", () => {
    const profile = withPresets(["First", "Second", "Third"]);
    const snapshot = JSON.parse(JSON.stringify(profile));
    const updated = deleteCustomQualityPreset(profile, profile.customQualityPresets[1].id);
    expect(updated.customQualityPresets.map((preset) => preset.name)).toEqual(["First", "Third"]);
    expect(updated.quality).toBe(profile.quality);
    expect(JSON.parse(JSON.stringify(profile))).toEqual(snapshot);
  });

  it("CP-18 normalizes non-array input to an empty list", () => {
    for (const input of [null, undefined, {}, "x", 5]) {
      expect(normalizeCustomQualityPresets(input)).toEqual([]);
    }
  });

  it("CP-19 drops non-object entries and entries without a usable name", () => {
    const presets = normalizeCustomQualityPresets([null, 5, [], { name: "  " }, { name: "Keep" }]);
    expect(presets).toHaveLength(1);
    expect(presets[0]).toMatchObject({ name: "Keep", ...balancedValues });
  });

  it("CP-20 clamps persisted preset values like a custom quality", () => {
    const [preset] = normalizeCustomQualityPresets([
      {
        id: "custom-preset-a-1",
        name: "X",
        width: 99999,
        height: -20,
        fps: 29,
        videoBitrateKbps: 50000,
        audioBitrateKbps: -10,
        keyframeIntervalSec: 9
      }
    ]);
    expect(preset).toMatchObject({
      width: 3840,
      height: 360,
      fps: 30,
      videoBitrateKbps: 12000,
      audioBitrateKbps: 64
    });
    expect("keyframeIntervalSec" in preset).toBe(false);
  });

  it("CP-21 re-identifies invalid, reserved, and duplicate ids deterministically", () => {
    expect(normalizeCustomQualityPresets(invalidIdInput).map((preset) => preset.id)).toEqual([
      "custom-preset-recovered-1",
      "custom-preset-abc-1",
      "custom-preset-recovered-2",
      "custom-preset-recovered-3"
    ]);
  });

  it("CP-22 skips recovered ids that are already taken", () => {
    const presets = normalizeCustomQualityPresets([
      { id: "custom-preset-recovered-1", name: "A" },
      { id: "bad", name: "B" }
    ]);
    expect(presets[1].id).toBe("custom-preset-recovered-2");
  });

  it("CP-23 keeps the first preset when names collide", () => {
    const presets = normalizeCustomQualityPresets([{ name: "A" }, { name: "a " }, { name: "B" }]);
    expect(presets.map((preset) => preset.name)).toEqual(["A", "B"]);
  });

  it("CP-24 keeps at most eight presets in order", () => {
    const input = Array.from({ length: 10 }, (_, index) => ({ id: `custom-preset-a-${index + 1}`, name: `N${index + 1}` }));
    expect(normalizeCustomQualityPresets(input).map((preset) => preset.name)).toEqual([
      "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8"
    ]);
  });

  it("CP-25 normalizes idempotently, without mutation, and survives JSON", () => {
    const copy = JSON.parse(JSON.stringify(invalidIdInput));
    const once = normalizeCustomQualityPresets(invalidIdInput);
    expect(once).toHaveLength(4);
    expect(normalizeCustomQualityPresets(once)).toEqual(once);
    expect(invalidIdInput).toEqual(copy);
    expect(JSON.parse(JSON.stringify(once))).toEqual(once);
  });

  it("CP-26 integrates preset normalization into the studio profile", () => {
    const valid: CustomQualityPreset[] = withPresets(["A", "B"]).customQualityPresets;
    expect(normalizeStudioProfile({}).customQualityPresets).toEqual([]);
    expect(normalizeStudioProfile({ customQualityPresets: "oops" as never }).customQualityPresets).toEqual([]);
    expect(normalizeStudioProfile({ customQualityPresets: valid }).customQualityPresets).toEqual(valid);
  });

  it("CP-27 keeps presets through sensitive-data stripping", () => {
    const profile = withStreamKey(withPresets(["A"]), "secret-stream-key");
    const stripped = stripSensitiveProfileData(profile);
    expect(stripped.destination.streamKey).toBe("");
    expect(stripped.customQualityPresets).toBe(profile.customQualityPresets);
  });

  it("CP-28 keeps presets through unrelated profile transforms", () => {
    const profile = withStreamKey(withPresets(["A"]), "secret-stream-key");
    const results = [
      applyDestinationPreset(profile, "twitch-tokyo"),
      clearStreamKey(profile),
      applyMicEffectPreset(profile, "broadcast"),
      applyEmergencyBroadcastMute(profile),
      applyCustomQualitySettings(profile, { fps: 60 }),
      applyQualityOrientation(profile, "portrait")
    ];
    expect(profile.customQualityPresets).toHaveLength(1);
    for (const result of results) {
      expect(result.customQualityPresets).toBe(profile.customQualityPresets);
    }
    expect(qualityProfiles.map((preset) => preset.id)).not.toContain(profile.customQualityPresets[0].id);
  });
});
