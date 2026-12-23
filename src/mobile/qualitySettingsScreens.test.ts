import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const mobile = readFileSync(new URL("./MobileStudioScreen.tsx", import.meta.url), "utf8");
const web = readFileSync(new URL("../screens/LiveSetupScreen.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../app/App.tsx", import.meta.url), "utf8");
const mapp = readFileSync(new URL("./MobileApp.tsx", import.meta.url), "utf8");

const expectAll = (sources: string[], fragments: string[]) => {
  for (const source of sources) {
    for (const fragment of fragments) {
      expect(source).toContain(fragment);
    }
  }
};

describe("quality settings screens", () => {
  it("SC-01 drives both screens from the shared editor model", () => {
    expectAll([mobile, web], ["createQualityEditorModel("]);
  });

  it("SC-02 parses direct bitrate input through the shared parser", () => {
    expectAll([mobile, web], ["parseVideoBitrateInput("]);
  });

  it("SC-03 offers numeric keyboards for direct bitrate input", () => {
    expectAll([web], ['inputMode="numeric"']);
    expectAll([mobile], ['keyboardType="number-pad"']);
  });

  it("SC-04 associates input errors with the bitrate field on web", () => {
    expectAll([web], ["aria-invalid", "aria-describedby"]);
  });

  it("SC-05 wires custom preset save, apply, and delete on both screens", () => {
    expectAll(
      [mobile, web],
      [
        "saveCustomQualityPreset(",
        "applyCustomQualityPreset(",
        "deleteCustomQualityPreset(",
        "customQualityPresetErrorMessage("
      ]
    );
  });

  it("SC-06 exposes an expandable advanced section", () => {
    expectAll([web], ["aria-expanded", "quality-advanced-settings"]);
    expectAll([mobile], ["expanded:", "詳細設定"]);
  });

  it("SC-07 renders all encoder option groups from the model", () => {
    expectAll(
      [mobile, web],
      [
        "advanced.keyframeInterval",
        "advanced.videoProfile",
        "advanced.bitrateMode",
        "advanced.audioSampleRate",
        "advanced.audioChannels"
      ]
    );
  });

  it("SC-08 shows the not-applied notice and lock notes from the model", () => {
    expectAll([mobile, web], ["pendingNativeNotice", "lockNote", "liveNote"]);
  });

  it("SC-09 exposes a live bitrate apply action", () => {
    expectAll([mobile, web], ["onLiveVideoBitrateApply"]);
  });

  it("SC-10 keeps the locked fieldset for pre-live settings on web", () => {
    expectAll([web], ['<fieldset className="quality-custom-settings" disabled={locked}>']);
  });

  it("SC-11 uses the shared touch target and tabular numerals", () => {
    expectAll([mobile], ["QUALITY_EDITOR_MIN_TOUCH_SIZE", "tabular-nums"]);
    expectAll([css], [".quality-advanced-settings", ".quality-custom-presets", "tabular-nums", "min-height: 44px"]);
  });

  it("SC-12 never injects preset names as HTML", () => {
    expect(web).not.toContain("dangerouslySetInnerHTML");
  });

  it("SC-13 gates live bitrate changes in both apps", () => {
    expectAll(
      [app, mapp],
      [
        "canChangeVideoBitrateLive(",
        "createLiveVideoBitrateProfile(",
        'kind: "quality-update"',
        "Live video bitrate update failed"
      ]
    );
  });

  it("SC-14 lists all built-in presets and resolutions from the shared catalog", () => {
    expectAll([mobile, web], ["qualityProfiles.map", "orientedQualityResolutionOptions.map"]);
  });
});
