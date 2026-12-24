// S7 independent acceptance tests (SPEC §7.4 / §7.5, native source contracts). Locked before implementation.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { onboardingStateCanonicalPattern } from "../domain/onboarding";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const androidDir = "../../android/app/src/main/java/com/mobilelivecaster/streaming";

/** Locates an iOS source by file name, skipping generated and dependency directories. */
const readIos = (name: string): string => {
  const root = fileURLToPath(new URL("../../ios", import.meta.url));
  const search = (directory: string): string | null => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name === "Pods" || entry.name === "build") continue;
        const found = search(join(directory, entry.name));
        if (found) return found;
      } else if (basename(entry.name) === name) {
        return join(directory, entry.name);
      }
    }
    return null;
  };
  const path = search(root);
  expect(path, name).not.toBeNull();
  return readFileSync(path!, "utf8");
};

/** Returns the declaration starting at `signature` through its matching closing brace. */
const block = (source: string, signature: string): string => {
  const start = source.indexOf(signature);
  expect(start, signature).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = source.indexOf("{", start); index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}" && (depth -= 1) === 0) return source.slice(start, index + 1);
  }
  return "";
};

const unescapeQuotes = (source: string) => source.replace(/\\+"/g, '"');
const patternFragments = ['"status":"(?:pending|skipped)"', '"completedAt":"[0-9]{4}-'];

const nativeModule = () => read(`${androidDir}/LiveCasterNativeModule.kt`);
const onboardingBlocks = () => {
  const source = nativeModule();
  return [
    block(source, "fun loadOnboardingState(promise: Promise)"),
    block(source, "fun saveOnboardingState(stateJson: String?, promise: Promise)")
  ].join("\n");
};

describe("OB-AND source contracts", () => {
  it("OB-AND-11 native module exposes both methods on the shared first run prefs", () => {
    const source = nativeModule();
    expect(source).toMatch(/@ReactMethod\s+fun loadOnboardingState\(promise: Promise\)/);
    expect(source).toMatch(/@ReactMethod\s+fun saveOnboardingState\(stateJson: String\?, promise: Promise\)/);
    expect(source).toContain("AndroidOnboardingStateStore");
    const blocks = onboardingBlocks();
    expect(blocks).toContain(".commit()");
    expect(blocks).not.toContain(".apply()");
  });

  it("OB-AND-12 native module leaves the diagnosis latch and prefs intact", () => {
    const source = nativeModule();
    expect(source).toContain('"initial_quality_diagnosis_claimed"');
    expect(source).toContain("AndroidInitialQualityDiagnosisLatch.claim(");
    expect(onboardingBlocks()).not.toContain(".clear()");
    expect(source).toContain("onboarding_state_unavailable");
  });

  it("OB-AND-13 android store has no android or json dependency", () => {
    const source = read(`${androidDir}/AndroidOnboardingStateStore.kt`);
    expect(source).not.toContain("import android.");
    expect(source).not.toContain("org.json");
  });
});

describe("OB-IOS source contracts", () => {
  const swift = () => readIos("LiveCasterBridge.swift");

  it("OB-IOS-01 swift bridge exposes load and save with the objc selectors", () => {
    const source = swift();
    expect(source).toContain("@objc(loadOnboardingState:rejecter:)");
    expect(source).toContain("@objc(saveOnboardingState:resolver:rejecter:)");
  });

  it("OB-IOS-02 swift bridge uses the dedicated user defaults key", () => {
    const source = swift();
    expect(source).toContain('"mobileLiveCaster.onboardingStateV1"');
    expect(source).toContain('"mobileLiveCaster.initialQualityDiagnosisClaimed"');
  });

  it("OB-IOS-03 swift save verifies with a read back and clears on empty input", () => {
    const store = block(swift(), "enum LiveCasterOnboardingStateStore");
    for (const fragment of ["set(", "string(forKey:", "removeObject(forKey:", "maxLength = 256", "utf16.count"]) {
      expect(store).toContain(fragment);
    }
  });

  it("OB-IOS-04 swift validates the canonical pattern", () => {
    const source = unescapeQuotes(swift());
    for (const fragment of patternFragments) expect(source).toContain(fragment);
  });

  it("OB-IOS-05 swift load rejects instead of leaking invalid values", () => {
    expect(swift()).toContain("onboarding_state_unavailable");
  });

  it("OB-IOS-06 objc bridge declares both extern methods", () => {
    const source = readIos("LiveCasterNativeBridge.m");
    expect(source).toContain("RCT_EXTERN_METHOD(loadOnboardingState:(RCTPromiseResolveBlock)resolve");
    expect(source).toContain("RCT_EXTERN_METHOD(saveOnboardingState:(NSString *)stateJson");
    expect(source).toContain("claimInitialQualityDiagnosis");
  });

  it("OB-IOS-07 xcode project and pods are untouched", () => {
    expect(read("../../ios/MobileLiveCaster.xcodeproj/project.pbxproj")).not.toMatch(/[Oo]nboarding/);
    expect(read("../../ios/Podfile")).not.toMatch(/[Oo]nboarding/);
  });

  it("OB-IOS-08 all three platforms share one canonical pattern", () => {
    const sources = [
      onboardingStateCanonicalPattern.source,
      read(`${androidDir}/AndroidOnboardingStateStore.kt`),
      swift()
    ].map(unescapeQuotes);
    for (const source of sources) {
      for (const fragment of patternFragments) expect(source).toContain(fragment);
    }
  });
});
