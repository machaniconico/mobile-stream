// R3 acceptance tests for scripts/verify-ios-voice-pitch-legacy-text.mjs (SPEC section 6.7, G1-G6).
// Written before the implementation; do not edit after the criteria are locked.
//
// The CLI is `node scripts/verify-ios-voice-pitch-legacy-text.mjs --base <git ref>`; it compares
// `git show <ref>:ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift` with the working tree (SPEC invariant I-1).
// The SPEC asks the script to export pure functions so that these tests can use synthetic strings. The export names are
// fixed here, because the SPEC leaves them open:
//
//   stripFlagRegions(source: string): string
//     Removes every `#if LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED` branch together with its directive lines and keeps
//     the `#else` branch verbatim (indentation included) without the directive lines. Unrelated `#if` / `#else` /
//     `#elseif` / `#endif` groups are copied untouched. Negated, compound, or `#elseif` forms of the flag throw an Error.
//
//   compareLegacyText(baseSource: string, currentSource: string): { ok: boolean, errors: string[] }
//     Strips flag regions from the current source, then requires the result to equal the base source outside the two
//     allowed declarations (`struct BroadcastMicEffectsConfiguration`, `struct BroadcastAudioEncoderStats`). Inside those
//     two declarations every base line must remain, in order, as a subsequence of the current lines (additions only).
//     Never throws for a plain difference; the CLI turns `ok: false` into a non-zero exit code.
//
// Importing the module must not run the CLI.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = join(repoRoot, "scripts/verify-ios-voice-pitch-legacy-text.mjs");
const FLAG = "LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED";

async function loadModule() {
  expect(existsSync(scriptPath), "scripts/verify-ios-voice-pitch-legacy-text.mjs must exist").toBe(true);
  const module = await import(pathToFileURL(scriptPath).href);
  expect(typeof module.stripFlagRegions, "stripFlagRegions export").toBe("function");
  expect(typeof module.compareLegacyText, "compareLegacyText export").toBe("function");
  return module;
}

const lines = (...rows) => `${rows.join("\n")}\n`;

// A miniature SampleHandler: two allowed declarations and one unrelated declaration.
function sampleHandler({ configurationLines = [], statsLines = [], middleLines = [], tailLines = [] } = {}) {
  return lines(
    "import Foundation",
    "",
    "struct BroadcastMicEffectsConfiguration: Equatable {",
    "    let enabled: Bool",
    "    let voicePitchSemitones: Float",
    ...configurationLines,
    "}",
    "",
    "final class BroadcastMicrophoneProcessor {",
    "    func process(_ samples: [Float]) -> [Float] {",
    "        return samples",
    "    }",
    "    func reset() {",
    "    }",
    ...middleLines,
    "}",
    "",
    "struct BroadcastAudioEncoderStats: Equatable {",
    "    private(set) var processedFrames = 0",
    "    mutating func record(_ frames: Int) {",
    "        processedFrames += frames",
    "    }",
    ...statsLines,
    "}",
    "",
    "let trailer = 1",
    ...tailLines
  );
}

describe("verify ios voice pitch legacy text", () => {
  it("additive flag regions are removed", async () => {
    const { stripFlagRegions } = await loadModule();
    const source = lines("let a = 1", `#if ${FLAG}`, "let flagged = 2", "let alsoFlagged = 3", "#endif", "let b = 4");
    expect(stripFlagRegions(source)).toBe(lines("let a = 1", "let b = 4"));

    const twoRegions = lines(
      "let a = 1",
      `#if ${FLAG}`,
      "let first = 2",
      "#endif",
      "let b = 3",
      `#if ${FLAG}`,
      "let second = 4",
      "#endif",
      "let c = 5"
    );
    expect(stripFlagRegions(twoRegions)).toBe(lines("let a = 1", "let b = 3", "let c = 5"));

    const untouched = lines("let a = 1", "#if DEBUG", "let debugOnly = 2", "#endif", "let b = 3");
    expect(stripFlagRegions(untouched)).toBe(untouched);
  });

  it("else branches are kept verbatim", async () => {
    const { stripFlagRegions } = await loadModule();
    const source = lines(
      "func f() {",
      `#if ${FLAG}`,
      "        flaggedBody()",
      "#else",
      "        legacyBody()      // trailing comment and   spacing",
      "            deeper()",
      "#endif",
      "}"
    );
    expect(stripFlagRegions(source)).toBe(
      lines("func f() {", "        legacyBody()      // trailing comment and   spacing", "            deeper()", "}")
    );
  });

  it("unrelated conditionals nested inside a flag region are skipped correctly", async () => {
    const { stripFlagRegions } = await loadModule();
    const nested = lines(
      "let a = 1",
      `#if ${FLAG}`,
      "#if DEBUG",
      "let debugFlagged = 2",
      "#endif",
      "let flagged = 3",
      "#endif",
      "let b = 4"
    );
    expect(stripFlagRegions(nested)).toBe(lines("let a = 1", "let b = 4"));

    // The `#else` of the inner conditional belongs to the inner conditional, not to the flag region.
    const innerElse = lines(
      "let a = 1",
      `#if ${FLAG}`,
      "#if DEBUG",
      "let x = 2",
      "#else",
      "let y = 3",
      "#endif",
      "let z = 4",
      "#endif",
      "let b = 5"
    );
    expect(stripFlagRegions(innerElse)).toBe(lines("let a = 1", "let b = 5"));

    // Unrelated conditionals inside the kept `#else` branch survive verbatim.
    const insideElse = lines(
      `#if ${FLAG}`,
      "let flagged = 1",
      "#else",
      "#if DEBUG",
      "let debugLegacy = 2",
      "#endif",
      "let legacy = 3",
      "#endif"
    );
    expect(stripFlagRegions(insideElse)).toBe(lines("#if DEBUG", "let debugLegacy = 2", "#endif", "let legacy = 3"));

    // A nested `#elseif` that belongs to an unrelated conditional is not a flag-level `#elseif`.
    const innerElseIf = lines(
      `#if ${FLAG}`,
      "#if os(iOS)",
      "let ios = 1",
      "#elseif os(macOS)",
      "let mac = 2",
      "#endif",
      "#endif",
      "let tail = 3"
    );
    expect(stripFlagRegions(innerElseIf)).toBe(lines("let tail = 3"));
  });

  it("negated, compound, and elseif forms are rejected", async () => {
    const { stripFlagRegions } = await loadModule();
    const rejected = [
      lines(`#if !${FLAG}`, "let a = 1", "#endif"),
      lines(`#if ${FLAG} && DEBUG`, "let a = 1", "#endif"),
      lines(`#if DEBUG && ${FLAG}`, "let a = 1", "#endif"),
      lines(`#if ${FLAG} || DEBUG`, "let a = 1", "#endif"),
      lines(`#if ${FLAG}`, "let a = 1", "#elseif DEBUG", "let b = 2", "#endif"),
      lines(`#if ${FLAG}`, "let a = 1", `#elseif ${FLAG}`, "let b = 2", "#else", "let c = 3", "#endif")
    ];
    for (const source of rejected) {
      expect(() => stripFlagRegions(source), source).toThrow(Error);
    }
    // The canonical form on its own is accepted.
    expect(() => stripFlagRegions(lines(`#if ${FLAG}`, "let a = 1", "#endif"))).not.toThrow();
  });

  it("any difference outside the two allowed declarations is reported", async () => {
    const { compareLegacyText } = await loadModule();
    const base = sampleHandler();

    const identical = compareLegacyText(base, base);
    expect(identical.ok, identical.errors.join("\n")).toBe(true);
    expect(identical.errors).toEqual([]);

    // Flag regions anywhere, including outside the two declarations, are removed before the comparison.
    const flaggedOutside = sampleHandler({
      middleLines: [`#if ${FLAG}`, "    func processWithBlockEngine() {", "    }", "#endif"],
      tailLines: [`#if ${FLAG}`, "let flaggedTrailer = 2", "#endif"]
    });
    const flaggedResult = compareLegacyText(base, flaggedOutside);
    expect(flaggedResult.ok, flaggedResult.errors.join("\n")).toBe(true);

    // One character in the unrelated processor class.
    const processorEdit = base.replace("return samples", "return samplez");
    expect(processorEdit).not.toBe(base);
    const processorResult = compareLegacyText(base, processorEdit);
    expect(processorResult.ok).toBe(false);
    expect(processorResult.errors.length).toBeGreaterThan(0);

    // One character in the trailing code and in the import line.
    for (const edited of [base.replace("let trailer = 1", "let trailer = 2"), base.replace("import Foundation", "import Foundatio")]) {
      expect(edited).not.toBe(base);
      expect(compareLegacyText(base, edited).ok).toBe(false);
    }

    // An unconditional addition outside the two declarations is also a difference.
    const unconditionalAddition = sampleHandler({ middleLines: ["    func added() {", "    }"] });
    expect(compareLegacyText(base, unconditionalAddition).ok).toBe(false);

    // Removing one of the allowed declarations entirely is never acceptable.
    const withoutStats = base.replace(/struct BroadcastAudioEncoderStats[\s\S]*?\n}\n\n/, "");
    expect(withoutStats).not.toBe(base);
    expect(compareLegacyText(base, withoutStats).ok).toBe(false);
  });

  it("allowed declarations accept additions and reject edits or deletions", async () => {
    const { compareLegacyText } = await loadModule();
    const base = sampleHandler();

    // Additions: before, between, and after the base lines of each declaration.
    const configurationAddition = sampleHandler({
      configurationLines: ["    let voicePitchEngine: String", "    static var voicePitchSignalsmithCompiled: Bool { false }"]
    });
    const configurationResult = compareLegacyText(base, configurationAddition);
    expect(configurationResult.ok, configurationResult.errors.join("\n")).toBe(true);

    const statsAddition = sampleHandler({
      statsLines: [
        '    private(set) var micEffectsVoicePitchEngineRequested = "legacy"',
        "    mutating func recordVoicePitchEngineFailures(_ count: Int) {",
        "    }"
      ]
    });
    const statsResult = compareLegacyText(base, statsAddition);
    expect(statsResult.ok, statsResult.errors.join("\n")).toBe(true);

    const interleaved = base
      .replace("    let enabled: Bool", "    let voicePitchEngine: String\n    let enabled: Bool")
      .replace("    let voicePitchSemitones: Float", "    let voicePitchSemitones: Float\n    let anotherAddition: Int");
    expect(interleaved).not.toBe(base);
    const interleavedResult = compareLegacyText(base, interleaved);
    expect(interleavedResult.ok, interleavedResult.errors.join("\n")).toBe(true);

    // Flag regions inside the allowed declarations are removed first, so they never count as edits either way.
    const flaggedInside = sampleHandler({
      configurationLines: [`#if ${FLAG}`, "    static var voicePitchSignalsmithCompiled: Bool { true }", "#else", "#endif"],
      statsLines: [`#if ${FLAG}`, "    var flaggedOnly = 1", "#endif"]
    });
    const flaggedInsideResult = compareLegacyText(base, flaggedInside);
    expect(flaggedInsideResult.ok, flaggedInsideResult.errors.join("\n")).toBe(true);

    // Edits: a changed line is not a preserved line.
    const configurationEdit = base.replace("    let enabled: Bool", "    let enabled: Bool?");
    expect(compareLegacyText(base, configurationEdit).ok).toBe(false);
    const statsEdit = base.replace("processedFrames += frames", "processedFrames += frames + 1");
    expect(compareLegacyText(base, statsEdit).ok).toBe(false);
    const indentationEdit = base.replace("    let enabled: Bool", "      let enabled: Bool");
    expect(compareLegacyText(base, indentationEdit).ok).toBe(false);

    // Deletions: a missing base line fails even when something else was added.
    const configurationDeletion = base.replace("    let voicePitchSemitones: Float\n", "    let voicePitchEngine: String\n");
    expect(configurationDeletion).not.toBe(base);
    expect(compareLegacyText(base, configurationDeletion).ok).toBe(false);
    const statsDeletion = base.replace("        processedFrames += frames\n", "");
    expect(statsDeletion).not.toBe(base);
    expect(compareLegacyText(base, statsDeletion).ok).toBe(false);

    // Reordering the base lines breaks the subsequence property.
    const reordered = base.replace(
      "    let enabled: Bool\n    let voicePitchSemitones: Float\n",
      "    let voicePitchSemitones: Float\n    let enabled: Bool\n"
    );
    expect(reordered).not.toBe(base);
    expect(compareLegacyText(base, reordered).ok).toBe(false);
  });
});
