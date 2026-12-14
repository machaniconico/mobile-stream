import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// PR B static contract tests (SPEC section 7.11, X1 .. X7): the JS side of the voice pitch engine and the native sources
// must agree on constant names, telemetry keys and fallback reasons without running either side.

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

const STREAMING = "android/app/src/main/java/com/mobilelivecaster/streaming";
const SIGNALSMITH_FLAG_KEY = "voicePitchSignalsmithEnabled";
const TELEMETRY_KEYS = [
  "micEffectsVoicePitchEngineRequested",
  "micEffectsVoicePitchEngineActive",
  "micEffectsVoicePitchEngineFallbackReason",
  "micEffectsVoicePitchEngineFailureCount"
];
const FALLBACK_REASONS = ["build-flag-disabled", "publisher-unsupported", "native-library-unavailable", "engine-create-failed"];

// build.gradle line exactly as it was before this PR (main@bcae0a5, unchanged since the flag was introduced in PR A).
const GRADLE_FLAG_LINE =
  'def voicePitchSignalsmithEnabled = project.findProperty("liveCasterVoicePitchSignalsmithEnabled")?.toString() == "true"';
const GRADLE_BUILD_CONFIG_LINE =
  'buildConfigField "boolean", "VOICE_PITCH_SIGNALSMITH_ENABLED", voicePitchSignalsmithEnabled.toString()';

describe("native voice pitch engine js contract", () => {
  it("native module exports both constant maps", () => {
    const source = read(`${STREAMING}/LiveCasterNativeModule.kt`);
    const start = source.indexOf("fun getConstants()");
    expect(start, "getConstants declaration").toBeGreaterThanOrEqual(0);

    // The constants expression is a single statement; read until the next member declaration.
    const rest = source.slice(start);
    const nextMember = rest.slice(1).search(/\n\s*(@\w+|override fun|fun |private fun |internal fun )/);
    const body = nextMember === -1 ? rest : rest.slice(0, nextMember + 1);

    expect(body).toContain("LayeredRigNativeConstants.values(reactContext.filesDir)");
    expect(body).toContain("VoicePitchNativeConstants.values()");
  });

  it("kotlin and js agree on the flag constant name", () => {
    const kotlin = read(`${STREAMING}/VoicePitchNativeConstants.kt`);
    const kotlinKey = /SIGNALSMITH_ENABLED_KEY\s*=\s*"([^"]+)"/.exec(kotlin)?.[1];
    expect(kotlinKey).toBe(SIGNALSMITH_FLAG_KEY);

    const js = read("src/domain/voicePitchEngine.ts");
    const jsKey = /VOICE_PITCH_SIGNALSMITH_ENABLED_CONSTANT\s*=\s*"([^"]+)"/.exec(js)?.[1];
    expect(jsKey).toBe(SIGNALSMITH_FLAG_KEY);
    expect(jsKey).toBe(kotlinKey);
  });

  it("js ingests every voice pitch engine telemetry key android emits", () => {
    const module = read(`${STREAMING}/LiveCasterModule.kt`);
    const emitted = [...module.matchAll(/put(?:String|Int|Boolean|Double)\("(micEffectsVoicePitchEngine\w+)"/g)].map((match) => match[1]);
    expect([...emitted].sort()).toEqual([...TELEMETRY_KEYS].sort());

    const nativeRuntime = read("src/domain/nativeRuntime.ts");
    const sessionSummary = read("src/domain/streamSessionSummary.ts");
    for (const key of emitted) {
      expect(nativeRuntime, `nativeRuntime.ts ${key}`).toContain(key);
      expect(sessionSummary, `streamSessionSummary.ts ${key}`).toContain(key);
    }
  });

  it("js allowlists every fallback reason android can emit", () => {
    const kotlinSources = [`${STREAMING}/MicProcessingEffect.kt`, `${STREAMING}/AndroidMediaCodecDirectStream.kt`].map(read).join("\n");
    const js = read("src/domain/voicePitchEngine.ts");

    for (const reason of FALLBACK_REASONS) {
      expect(kotlinSources, `kotlin ${reason}`).toContain(`"${reason}"`);
      expect(js, `voicePitchEngine.ts ${reason}`).toContain(reason);
    }
  });

  it("the build flag still defaults to off", () => {
    const gradle = read("android/app/build.gradle");
    expect(gradle.split("\n")).toContain(GRADLE_FLAG_LINE);
    expect(gradle.split("\n").map((line) => line.trim())).toContain(GRADLE_BUILD_CONFIG_LINE);
  });

  it("ios exposes the signalsmith flag through a dedicated constants type", () => {
    const bridge = read("ios/MobileLiveCaster/LiveCasterBridge.swift");
    const constantsStart = bridge.indexOf("constantsToExport(");
    expect(constantsStart, "constantsToExport declaration").toBeGreaterThanOrEqual(0);
    expect(
      bridge.slice(constantsStart).includes("LiveCasterVoicePitchFeature.constants()"),
      "constantsToExport must merge LiveCasterVoicePitchFeature.constants()"
    ).toBe(true);

    const feature = read("ios/MobileLiveCaster/LiveCasterVoicePitchFeature.swift");
    const iosKey = /signalsmithEnabledConstantKey\s*=\s*"([^"]+)"/.exec(feature)?.[1];
    expect(iosKey).toBe(SIGNALSMITH_FLAG_KEY);

    const js = read("src/domain/voicePitchEngine.ts");
    const jsKey = /VOICE_PITCH_SIGNALSMITH_ENABLED_CONSTANT\s*=\s*"([^"]+)"/.exec(js)?.[1];
    expect(iosKey).toBe(jsKey);
  });

  it("both gate implementations define the voice pitch issue", () => {
    expect(read("src/domain/commercialReleaseGate.ts")).toContain("voice-pitch-engine-experimental");
    expect(read("scripts/verify-commercial-release-bundle.mjs")).toContain("voice-pitch-engine-experimental");
  });
});
