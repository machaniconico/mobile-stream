// R3 acceptance tests for the iOS voice pitch wiring (SPEC section 6.3, W1-W13).
// Written before the implementation; do not edit after the criteria are locked.
// Static checks only: they run on every OS and need no Swift toolchain.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) => {
  const absolute = join(repoRoot, relativePath);
  expect(existsSync(absolute), `${relativePath} must exist`).toBe(true);
  return readFileSync(absolute, "utf8");
};

const FLAG = "LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED";
const EXTENSION_DIR = "ios/MobileLiveCasterBroadcastUpload";
const HOST_DIR = "ios/MobileLiveCaster";
const PBXPROJ = "ios/MobileLiveCaster.xcodeproj/project.pbxproj";
const XCCONFIGS = [
  `${EXTENSION_DIR}/MobileLiveCasterBroadcastUpload.debug.xcconfig`,
  `${EXTENSION_DIR}/MobileLiveCasterBroadcastUpload.release.xcconfig`
];
const SAMPLE_HANDLER = `${EXTENSION_DIR}/SampleHandler.swift`;
const ENGINE_FILE = `${EXTENSION_DIR}/BroadcastVoicePitchEngine.swift`;
const FEATURE_FILE = `${HOST_DIR}/LiveCasterVoicePitchFeature.swift`;
const HOST_BRIDGE = `${HOST_DIR}/LiveCasterBridge.swift`;
const TELEMETRY_KEYS = [
  "micEffectsVoicePitchEngineRequested",
  "micEffectsVoicePitchEngineActive",
  "micEffectsVoicePitchEngineFallbackReason",
  "micEffectsVoicePitchEngineFailureCount"
];
const SHORT_TELEMETRY_KEYS = ["voicePitchEngineRequested", "voicePitchEngineActive", "voicePitchEngineFallbackReason", "voicePitchEngineFailureCount"];
const FALLBACK_REASONS = ["build-flag-disabled", "publisher-unsupported", "native-library-unavailable", "engine-create-failed"];

const count = (text, needle) => text.split(needle).length - 1;

// Placeholder markers are spelled in pieces so that this file never contains them itself.
const placeholderPattern = new RegExp(`${["TO", "DO"].join("")}|${["FIX", "ME"].join("")}`);

// ---- Swift source helpers (same brace-matching approach as native-microphone-effects.test.mjs) ----

function declarationBlock(source, signature) {
  const start = source.indexOf(signature);
  expect(start, `declaration ${signature} must exist`).toBeGreaterThanOrEqual(0);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Unterminated declaration: ${signature}`);
}

// Splits a Swift source into lines and walks the `#if` groups. Only the exact directive `#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED`
// opens a flag group; unrelated groups are tracked only for nesting. `flagOnText` is the text of the flag branches (directives
// excluded); `flagOffText` is everything else, i.e. the flag-off view with the `#else` branches kept.
function splitFlagRegions(source) {
  const flagOn = [];
  const flagOff = [];
  const stack = [];
  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    const top = stack[stack.length - 1];
    if (trimmed === `#if ${FLAG}`) {
      stack.push({ flag: true, inElse: false });
      continue;
    }
    if (/^#if\b/.test(trimmed)) {
      stack.push({ flag: false, inElse: false });
    } else if (trimmed === "#else" && top?.flag) {
      top.inElse = true;
      continue;
    } else if (trimmed === "#endif") {
      const closed = stack.pop();
      if (closed?.flag) continue;
    }
    (stack.some((entry) => entry.flag && !entry.inElse) ? flagOn : flagOff).push(line);
  }
  return { flagOnText: flagOn.join("\n"), flagOffText: flagOff.join("\n") };
}

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

const meaningfulLines = (text) =>
  stripComments(text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

// ---- project.pbxproj helpers ----

function buildConfigurationBlocks(pbxproj) {
  return [...pbxproj.matchAll(/\n\t\t[0-9A-F]{24} \/\* [^*]+ \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;[\s\S]*?\n\t\t\};/g)].map((match) => match[0]);
}

// Returns the file names listed in the Sources build phase of a native target.
function sourceFilesOf(pbxproj, targetName) {
  const targets = [...pbxproj.matchAll(/\n\t\t[0-9A-F]{24} \/\* ([^*]+) \*\/ = \{\n\t\t\tisa = PBXNativeTarget;[\s\S]*?\n\t\t\};/g)];
  const target = targets.find((match) => match[1] === targetName);
  expect(target, `PBXNativeTarget ${targetName} must exist`).toBeDefined();
  const phases = /buildPhases = \(([\s\S]*?)\);/.exec(target[0])?.[1] ?? "";
  const phaseIds = [...phases.matchAll(/([0-9A-F]{24}) \/\* Sources \*\//g)].map((match) => match[1]);
  expect(phaseIds.length, `${targetName} must have a Sources build phase`).toBe(1);
  const phaseBlock = new RegExp(`\\n\\t\\t${phaseIds[0]} /\\* Sources \\*/ = \\{[\\s\\S]*?\\n\\t\\t\\};`).exec(pbxproj)?.[0] ?? "";
  expect(phaseBlock.length, `Sources phase block of ${targetName}`).toBeGreaterThan(0);
  return [...phaseBlock.matchAll(/\/\* ([^*]+?) in Sources \*\//g)].map((match) => match[1]);
}

function walk(directory, files = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (["Pods", "build", "DerivedData", "node_modules", ".git"].includes(entry.name)) continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) walk(absolute, files);
    else if (entry.isFile()) files.push(absolute);
  }
  return files;
}

describe("ios voice pitch wiring", () => {
  it("the build flag ships disabled at project level and is never enabled", () => {
    const pbxproj = read(PBXPROJ);
    expect(count(pbxproj, `${FLAG} = NO;`), "exactly two disabled definitions").toBe(2);
    expect(count(pbxproj, `${FLAG} = YES;`), "no enabled definition").toBe(0);
    expect(count(pbxproj, `${FLAG} =`), "no other assignment forms").toBe(2);

    const blocks = buildConfigurationBlocks(pbxproj).filter((block) => block.includes(`${FLAG} = NO;`));
    expect(blocks.length, "the two definitions live in two different build configurations").toBe(2);
    for (const block of blocks) {
      expect(block, "the definition must be at project level (the block that sets the C++ standard)").toContain("CLANG_CXX_LANGUAGE_STANDARD");
      expect(count(block, `${FLAG} = NO;`)).toBe(1);
    }

    for (const path of XCCONFIGS) {
      const xcconfig = read(path);
      expect(
        xcconfig.split("\n").some((line) => new RegExp(`^\\s*${FLAG}\\s*=`).test(line)),
        `${path} must not assign the flag`
      ).toBe(false);
    }
    expect(count(pbxproj, "LIVECASTER_LAYERED_RIG_ENABLED = NO;"), "the layered rig flag stays at two definitions").toBe(2);
    expect(count(pbxproj, "LIVECASTER_LAYERED_RIG_ENABLED = YES;")).toBe(0);
  });

  it("extension xcconfigs gate every voice pitch setting on the literal YES suffix", () => {
    const expectedDefinitions = {
      MLC_VOICE_PITCH_DEFINITIONS_YES: "MLC_VOICE_PITCH_SIGNALSMITH_ENABLED=1",
      MLC_VOICE_PITCH_SWIFT_CONDITIONS_YES: FLAG,
      MLC_VOICE_PITCH_HEADERS_YES: '"$(SRCROOT)/../shared/cpp/voice-pitch"',
      MLC_VOICE_PITCH_SYSTEM_HEADERS_YES:
        '"$(SRCROOT)/../third_party/signalsmith/signalsmith-stretch/include" "$(SRCROOT)/../third_party/signalsmith/signalsmith-linear/include"'
    };
    const settingSuffix = (variable) => `$(${variable}_$(${FLAG}))`;
    const expectedSettings = {
      GCC_PREPROCESSOR_DEFINITIONS: {
        existing: ["$(inherited)", "$(MLC_LIVE2D_NATIVE_DEFINITIONS_$(MLC_LIVE2D_NATIVE_REQUIRED))"],
        voicePitch: settingSuffix("MLC_VOICE_PITCH_DEFINITIONS")
      },
      HEADER_SEARCH_PATHS: {
        existing: ["$(inherited)", "$(MLC_LIVE2D_NATIVE_HEADERS_$(MLC_LIVE2D_NATIVE_REQUIRED))"],
        voicePitch: settingSuffix("MLC_VOICE_PITCH_HEADERS")
      },
      SYSTEM_HEADER_SEARCH_PATHS: { existing: ["$(inherited)"], voicePitch: settingSuffix("MLC_VOICE_PITCH_SYSTEM_HEADERS") },
      SWIFT_ACTIVE_COMPILATION_CONDITIONS: { existing: ["$(inherited)"], voicePitch: settingSuffix("MLC_VOICE_PITCH_SWIFT_CONDITIONS") }
    };

    const contents = XCCONFIGS.map((path) => read(path));
    for (const [index, xcconfig] of contents.entries()) {
      const path = XCCONFIGS[index];
      const rows = xcconfig.split("\n");

      const definitions = rows.map((row) => /^(MLC_VOICE_PITCH_\w+)\s*=\s*(.*)$/.exec(row)).filter(Boolean);
      expect(
        definitions.map((match) => match[1]).sort(),
        `${path}: only the four _YES variables are defined`
      ).toEqual(Object.keys(expectedDefinitions).sort());
      for (const [, name, value] of definitions) {
        expect(name, `${path}: ${name} must carry the _YES suffix`).toMatch(/_YES$/);
        expect(value.trim(), `${path}: ${name}`).toBe(expectedDefinitions[name]);
      }

      for (const [setting, { existing, voicePitch }] of Object.entries(expectedSettings)) {
        const row = rows.find((candidate) => new RegExp(`^${setting}\\s*=`).test(candidate));
        expect(row, `${path}: ${setting} must be set`).toBeDefined();
        const tokens = row.slice(row.indexOf("=") + 1).trim().split(/\s+/);
        expect(tokens, `${path}: ${setting} keeps its existing right-hand side and appends the YES-gated variable`).toEqual([
          ...existing,
          voicePitch
        ]);
      }
      // The Live2D terms stay where they were.
      expect(xcconfig).toContain("MLC_LIVE2D_NATIVE_LINK_FLAGS_$(MLC_LIVE2D_NATIVE_REQUIRED)");
      expect(xcconfig).toContain("EXCLUDED_ARCHS[sdk=iphonesimulator*]");
    }

    expect(contents[0].split("\n").slice(1), "debug and release differ only in the first line").toEqual(contents[1].split("\n").slice(1));
  });

  it("only guarded units join the targets and shared sources stay out of the project", () => {
    const pbxproj = read(PBXPROJ);
    const extensionSources = sourceFilesOf(pbxproj, "MobileLiveCasterBroadcastUpload");
    const hostSources = sourceFilesOf(pbxproj, "MobileLiveCaster");
    const occurrences = (files, name) => files.filter((file) => file === name).length;

    expect(occurrences(extensionSources, "MlcVoicePitchBridge.cpp"), "extension: bridge cpp").toBe(1);
    expect(occurrences(extensionSources, "BroadcastVoicePitchEngine.swift"), "extension: engine swift").toBe(1);
    expect(occurrences(hostSources, "MlcVoicePitchBridge.cpp"), "host: bridge cpp").toBe(0);
    expect(occurrences(hostSources, "BroadcastVoicePitchEngine.swift"), "host: engine swift").toBe(0);
    expect(occurrences(hostSources, "LiveCasterVoicePitchFeature.swift"), "host: feature swift").toBe(1);
    expect(occurrences(extensionSources, "LiveCasterVoicePitchFeature.swift"), "extension: feature swift").toBe(0);

    for (const forbidden of ["MlcVoicePitchShifter", "signalsmith-stretch", "third_party"]) {
      expect(pbxproj.includes(forbidden), `project.pbxproj must not mention ${forbidden}`).toBe(false);
    }

    const offenders = walk(join(repoRoot, "ios"))
      .filter((path) => statSync(path).size < 5_000_000)
      .filter((path) => readFileSync(path).toString("latin1").includes("SIGNALSMITH_USE_"))
      .map((path) => relative(repoRoot, path));
    expect(offenders, "no optional Signalsmith FFT backend may be defined under ios/").toEqual([]);
  });

  it("bridging header imports the plain C bridge header", () => {
    const header = read(`${EXTENSION_DIR}/MobileLiveCasterBroadcastUpload-Bridging-Header.h`);
    const imports = header.split("\n").map((line) => line.trim());
    expect(imports).toContain('#import "MlcVoicePitchBridge.h"');
    expect(imports).toContain('#import "BroadcastVrmRendererBridge.h"');
    expect(imports).toContain('#import "BroadcastLive2DCubismBridge.h"');
    expect(existsSync(join(repoRoot, EXTENSION_DIR, "MlcVoicePitchBridge.h")), "the imported header must sit next to the bridging header").toBe(true);
  });

  it("swift engine file is entirely inside the flag guard", () => {
    const { flagOffText } = splitFlagRegions(read(ENGINE_FILE));
    expect(meaningfulLines(flagOffText)).toEqual(["import Foundation"]);
    const source = read(ENGINE_FILE);
    expect(source.includes(`#if ${FLAG}`), "the engine file must open a flag region").toBe(true);
  });

  it("host exposes the flag through the info plist and constantsToExport", () => {
    const plist = read(`${HOST_DIR}/Info.plist`);
    expect(
      /<key>LiveCasterVoicePitchSignalsmithEnabled<\/key>\s*<string>\$\(LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED\)<\/string>/.test(plist),
      "host Info.plist must map LiveCasterVoicePitchSignalsmithEnabled to the build setting"
    ).toBe(true);

    const bridge = read(HOST_BRIDGE);
    const constantsStart = bridge.indexOf("constantsToExport(");
    expect(constantsStart, "constantsToExport must exist").toBeGreaterThanOrEqual(0);
    const constants = declarationBlock(bridge.slice(constantsStart), "constantsToExport(");
    expect(constants).toContain('"layeredRigEnabled"');
    expect(constants).toContain("LiveCasterVoicePitchFeature.constants()");

    const extensionPlist = read(`${EXTENSION_DIR}/Info.plist`);
    expect(extensionPlist.includes("LiveCasterVoicePitchSignalsmithEnabled"), "extension Info.plist must not carry the flag key").toBe(false);
    expect(extensionPlist.includes("LIVECASTER_VOICE_PITCH"), "extension Info.plist must not reference the build setting").toBe(false);
  });

  it("host forwards the strict engine token and flattens four telemetry keys", () => {
    const bridge = read(HOST_BRIDGE);
    const configuration = declarationBlock(bridge, "struct LiveCasterMicEffectsConfiguration");
    expect(configuration).toContain("let voicePitchEngine: String");
    expect(configuration).toContain('"voicePitchEngine": voicePitchEngine');

    const rows = configuration.split("\n");
    const readIndex = rows.findIndex(
      (row) => row.includes('"voicePitchEngine"') && !row.includes('"voicePitchEngine": voicePitchEngine') && !row.includes("let voicePitchEngine")
    );
    expect(readIndex, "the payload read of voicePitchEngine").toBeGreaterThanOrEqual(0);
    const readWindow = rows.slice(Math.max(0, readIndex - 1), readIndex + 3).join("\n");
    expect(readWindow, "strict String cast").toContain("as? String");
    expect(readWindow, "exact token comparison").toContain('== "signalsmith"');

    for (const key of TELEMETRY_KEYS) {
      expect(count(bridge, `"${key}"`), `${key} appears exactly once in LiveCasterBridge.swift`).toBe(1);
      expect(
        new RegExp(`"${key}"\\s*:\\s*LiveCasterVoicePitchFeature\\.telemetry\\w+\\(`).test(bridge),
        `${key} must be produced by a LiveCasterVoicePitchFeature.telemetry* function`
      ).toBe(true);
    }

    const complete = declarationBlock(bridge, "func hasCompleteMicEffectsSettingsPayload()");
    expect(complete.includes("voicePitchEngine"), "hasCompleteMicEffectsSettingsPayload must not depend on the new field").toBe(false);
  });

  it("ios and js agree on telemetry keys and fallback reasons", () => {
    const handler = read(SAMPLE_HANDLER);
    const stats = declarationBlock(handler, "struct BroadcastAudioEncoderStats");
    for (const key of SHORT_TELEMETRY_KEYS) {
      expect(stats, `extension stats key ${key}`).toContain(`"${key}"`);
    }

    const nativeRuntime = read("src/domain/nativeRuntime.ts");
    const sessionSummary = read("src/domain/streamSessionSummary.ts");
    for (const key of TELEMETRY_KEYS) {
      expect(nativeRuntime, `nativeRuntime.ts ${key}`).toContain(key);
      expect(sessionSummary, `streamSessionSummary.ts ${key}`).toContain(key);
    }

    const extensionSwift = `${handler}\n${read(ENGINE_FILE)}`;
    expect(extensionSwift).toContain('"build-flag-disabled"');
    expect(extensionSwift).toContain('"engine-create-failed"');
    expect(extensionSwift.includes('"publisher-unsupported"'), "android-only reason in the extension").toBe(false);
    expect(extensionSwift.includes('"native-library-unavailable"'), "android-only reason in the extension").toBe(false);

    const feature = read(FEATURE_FILE);
    const jsReasons = read("src/domain/voicePitchEngine.ts");
    for (const reason of FALLBACK_REASONS) {
      expect(feature, `host allowlist ${reason}`).toContain(`"${reason}"`);
      expect(jsReasons, `voicePitchEngine.ts ${reason}`).toContain(reason);
    }
  });

  it("block path code sits after the legacy loop and never inside it", () => {
    const handler = read(SAMPLE_HANDLER);
    const processor = declarationBlock(handler, "private final class BroadcastMicrophoneProcessor");

    const resetMatch = /\n {4}func reset\(\)/.exec(processor);
    expect(resetMatch, "the processor's own func reset()").not.toBeNull();
    const blockIndex = processor.indexOf("func processWithBlockEngine");
    expect(blockIndex, "func processWithBlockEngine must exist inside the processor").toBeGreaterThanOrEqual(0);
    expect(blockIndex, "the block path must come after func reset()").toBeGreaterThan(resetMatch.index);

    const { flagOffText } = splitFlagRegions(processor);
    expect(flagOffText.includes("processWithBlockEngine"), "flag-off processor text must not mention the block path").toBe(false);
    expect(flagOffText.includes("BroadcastBlockVoicePitchEngine"), "flag-off processor text must not mention the block engine").toBe(false);
  });

  it("flag directives use only the canonical form", () => {
    for (const path of [SAMPLE_HANDLER, ENGINE_FILE]) {
      const source = read(path);
      const flagRows = source.split("\n").filter((row) => row.includes(FLAG));
      expect(flagRows.length, `${path} must use the flag at least once`).toBeGreaterThan(0);
      for (const row of flagRows) {
        expect(row.trim(), `${path}: non-canonical flag directive`).toBe(`#if ${FLAG}`);
      }
    }
  });

  it("flag regions add no logging, locks, dispatch, or boxing", () => {
    const forbidden = [
      /\bprint\(/,
      /NSLog/,
      /os_log/,
      /\bLogger\(/,
      /NSLock/,
      /DispatchQueue/,
      /DispatchSemaphore/,
      /objc_sync/,
      /NSNumber/,
      /as Any/,
      /\bfatalError\(/,
      /try!/
    ];
    for (const path of [SAMPLE_HANDLER, ENGINE_FILE]) {
      const { flagOnText } = splitFlagRegions(read(path));
      const code = stripComments(flagOnText);
      expect(code.trim().length, `${path} must contain flag regions`).toBeGreaterThan(0);
      for (const pattern of forbidden) {
        expect(pattern.test(code), `${path}: flag regions must not contain ${pattern}`).toBe(false);
      }
    }
  });

  it("encoder glue routes delay, residual, and timestamp shift through the session", () => {
    const handler = read(SAMPLE_HANDLER);
    const encoder = declarationBlock(handler, "final class BroadcastAudioEncoder");
    const { flagOnText } = splitFlagRegions(encoder);
    for (const fragment of [
      "materialize(",
      "alignAppAudio(",
      "alignMicrophone(",
      "processWithBlockEngine(",
      ".budgetFrames",
      "resetAlignment()",
      "close()"
    ]) {
      expect(flagOnText, `encoder flag region must contain ${fragment}`).toContain(fragment);
    }
  });

  it("new voice pitch sources carry no placeholders", () => {
    const files = [
      `${EXTENSION_DIR}/MlcVoicePitchBridge.h`,
      `${EXTENSION_DIR}/MlcVoicePitchBridge.cpp`,
      ENGINE_FILE,
      FEATURE_FILE,
      "scripts/verify-ios-voice-pitch-appex.mjs",
      "scripts/verify-ios-voice-pitch-legacy-text.mjs"
    ];
    for (const path of files) {
      const source = read(path);
      expect(source.length, `${path} must not be empty`).toBeGreaterThan(0);
      expect(placeholderPattern.test(source), `${path} must not contain placeholder markers`).toBe(false);
    }
  });
});
