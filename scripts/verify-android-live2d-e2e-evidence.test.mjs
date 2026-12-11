import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { poseCriteria, rendererCriteria } from "./verify-android-live2d-e2e-evidence.mjs";

const cli = fileURLToPath(new URL("./verify-android-live2d-e2e-evidence.mjs", import.meta.url));
const artifacts = fileURLToPath(new URL("../.artifacts/", import.meta.url));
const fixture = {
  sourceCount: 1,
  posePayloadCount: 1,
  activePoseCount: 1,
  missingPoseCount: 0,
  rendererStatus: "ready",
  rendererBackend: "cubism-native-opengles",
  sdkAvailable: true,
  sdkCoreVersion: 1,
  sdkFingerprintVerified: true,
  sdkMode: "release",
  sdkReleaseTrustVerified: true,
  modelLoadedCount: 1,
  renderedSourceCount: 1,
  renderMissingCount: 0,
  renderFailureCount: 0,
  renderAttemptCount: 1,
  renderSuccessCount: 1,
  renderedPixelCount: 1,
  poseAppliedSourceCount: 1,
};
const development = { ...fixture, sdkMode: "development", sdkReleaseTrustVerified: false };
const loading = { ...development, rendererStatus: "loading", renderAttemptCount: 2 };
const tagline = (payload) => `12-08 12:00:00.000  101  102 I LiveCasterLive2DEvidence: ${payload}`;
const jsonLines = (...entries) => entries.map((entry) => JSON.stringify(entry)).join("\n");
const observedEvidence = readFileSync(
  new URL("./fixtures/android-live2d-evidence-run.MOzavl.logcat.txt", import.meta.url), "utf8"
).trimEnd().split("\n");
let directory;

beforeAll(() => {
  mkdirSync(artifacts, { recursive: true });
  directory = mkdtempSync(resolve(artifacts, "live2d-verifier-test."));
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function run(log, expected = 1) {
  const input = resolve(directory, "logcat.txt");
  const reportFile = resolve(directory, "report.json");
  writeFileSync(input, log);
  const result = spawnSync(process.execPath, [
    cli, `--evidence=${input}`, `--expected-sources=${expected}`, `--report-json=${reportFile}`,
  ], { encoding: "utf8" });
  expect(result.error).toBeUndefined();
  const report = JSON.parse(result.stdout);
  expect(JSON.parse(readFileSync(reportFile, "utf8"))).toEqual(report);
  return { exit: result.status, report };
}

describe("Android Live2D E2E evidence verifier", () => {
  it.each(Object.entries({
    sourceCount: 0,
    posePayloadCount: 0,
    activePoseCount: 0,
    missingPoseCount: 1,
    rendererStatus: "loading",
    rendererBackend: "cubism-native-metal",
    sdkAvailable: false,
    sdkCoreVersion: 0,
    sdkFingerprintVerified: false,
    sdkMode: "development",
    sdkReleaseTrustVerified: false,
    modelLoadedCount: 0,
    renderedSourceCount: 0,
    renderMissingCount: 1,
    renderFailureCount: 1,
    renderAttemptCount: 0,
    renderSuccessCount: 0,
    renderedPixelCount: 0,
    poseAppliedSourceCount: 0,
  }))("fails when only %s is invalid", (field, badValue) => {
    const { exit, report } = run(JSON.stringify({ ...fixture, [field]: badValue }));
    expect(exit).toBe(1);
    expect(report).toMatchObject({ status: "failed", failedCriteria: [field] });
  });

  it("passes release evidence and handles brief logcat format", () => {
    const { exit, report } = run(`I/LiveCasterLive2DEvidence( 101): ${JSON.stringify(fixture)}`);
    expect(exit).toBe(0);
    expect(report).toMatchObject({ status: "release-proof", failedCriteria: [] });
  });

  it("passes pipeline evidence when only the two release criteria fail", () => {
    const { exit, report } = run(tagline(JSON.stringify(development)));
    expect(exit).toBe(0);
    expect(report).toMatchObject({
      status: "pipeline-proof-release-blocked",
      failedCriteria: ["sdkMode", "sdkReleaseTrustVerified"],
    });
    expect(run(JSON.stringify({ ...development, renderedPixelCount: 0 })).exit).toBe(1);
  });

  it("fails on missing evidence", () => {
    const { exit, report } = run("--------- beginning of main\nI ReactNativeJS: starting");
    expect(exit).toBe(1);
    expect(report.error).toMatch(/Missing LiveCasterLive2DEvidence/);
  });

  it("fails on malformed last evidence even after a passing line", () => {
    const { exit, report } = run(`${tagline(JSON.stringify(fixture))}\n${tagline("{broken")}`);
    expect(exit).toBe(1);
    expect(report).toMatchObject({ failedCriteria: ["evidence"], line: "{broken" });
    expect(run(`${JSON.stringify(fixture)}\n{broken\n`).exit).toBe(1);
    expect(run(`${tagline("{broken")}\n${tagline(JSON.stringify(fixture))}`).exit).toBe(1);
  });

  it("uses the last ready record and ignores later unrelated logcat entries", () => {
    const { exit, report } = run([
      tagline(JSON.stringify(fixture)),
      tagline(JSON.stringify(development)),
      "12-08 12:00:01.000  101  102 I ReactNativeJS: mentions I LiveCasterLive2DEvidence: without logging it",
    ].join("\n"));
    expect(exit).toBe(0);
    expect(report.status).toBe("pipeline-proof-release-blocked");
    expect(report.selection).toEqual({ index: 2, count: 2 });
    expect(run([development, fixture].map((entry) => JSON.stringify(entry)).join("\n")).report.status)
      .toBe("release-proof");
  });

  it("accepts the captured run and its first eight lines ending in a blink render", () => {
    expect(observedEvidence).toHaveLength(13);
    const full = run(observedEvidence.join("\n"));
    expect(full.exit).toBe(0);
    expect(full.report).toMatchObject({
      status: "pipeline-proof-release-blocked",
      selection: { index: 13, count: 13 },
    });
    const prefix = run(observedEvidence.slice(0, 8).join("\n"));
    expect(prefix.exit).toBe(0);
    expect(prefix.report).toMatchObject({
      status: "pipeline-proof-release-blocked",
      failedCriteria: ["sdkMode", "sdkReleaseTrustVerified"],
      selection: { index: 7, count: 8 },
      rules: {
        selection: { passed: true, reason: expect.stringContaining("(7)") },
        gate: { passed: false, reason: expect.stringContaining("the two release checks") },
        freshness: { passed: true, reason: expect.stringContaining("7 attempts - 6 successes") },
        sdkConsistency: { passed: true },
      },
    });
  });

  it("fails when every line is loading", () => {
    const { exit, report } = run(jsonLines(loading, loading));
    expect(exit).toBe(1);
    expect(report).toMatchObject({
      status: "failed",
      selection: { index: null, count: 2 },
      rules: { selection: { passed: false } },
    });
  });

  it.each([
    ["earlier render failure", [{ ...loading, renderFailureCount: 1 }, development, loading],
      "renderFailures", "1 (1)"],
    ["two pending renders on the final line", [development, { ...loading, renderAttemptCount: 3 }],
      "freshness", "= 2"],
    ["SDK field changing on the final line", [development, { ...loading, sdkCoreVersion: 2 }],
      "sdkConsistency", "sdkCoreVersion"],
    ["earlier failed status", [{ ...loading, rendererStatus: "failed" }, development, loading],
      "rendererStatuses", '1 ("failed")'],
  ])("fails with %s", (_, entries, rule, reason) => {
    const { exit, report } = run(jsonLines(...entries));
    expect(exit).toBe(1);
    expect(report).toMatchObject({
      status: "failed",
      rules: { [rule]: { passed: false, reason: expect.stringContaining(reason) } },
    });
  });

  it("applies the gate to the last ready line even when an earlier ready line passed", () => {
    const { exit, report } = run(jsonLines(development, { ...development, renderedPixelCount: 0 }, loading));
    expect(exit).toBe(1);
    expect(report.selection).toEqual({ index: 2, count: 3 });
    expect(report.failedCriteria).toContain("renderedPixelCount");
  });

  it("matches the gate for zero sources and enforces minimum counts for multiple sources", () => {
    expect(run(JSON.stringify({ ...fixture, sourceCount: 0 }), 0).report.status).toBe("release-proof");
    expect(run('{"sourceCount":0}', 0).exit).toBe(1);
    expect(run('{"sourceCount":0}', 1).exit).toBe(1);
    expect(run(JSON.stringify(fixture), 0).report.failedCriteria).toEqual(["sourceCount"]);
    expect(run(JSON.stringify({ ...fixture, sourceCount: 2 }), 2).report.failedCriteria).toEqual([
      "posePayloadCount", "activePoseCount", "modelLoadedCount", "renderedSourceCount", "poseAppliedSourceCount",
    ]);
  });

  it("rejects coerced numbers, infinite counts, and invalid expected counts", () => {
    expect(run(JSON.stringify({ ...fixture, renderMissingCount: "0" })).exit).toBe(1);
    expect(run(JSON.stringify(fixture).replace('"sdkCoreVersion":1', '"sdkCoreVersion":1e400')).exit).toBe(1);
    expect(run(JSON.stringify(fixture), -1).exit).toBe(1);
  });

  it("checks exactly the Live2D manifest fields referenced by both release gate predicates", () => {
    const gate = readFileSync(new URL("../src/domain/commercialReleaseGate.ts", import.meta.url), "utf8");
    for (const [name, criteria] of [
      ["Pose", poseCriteria],
      ["Renderer", { sourceCount: poseCriteria.sourceCount, ...rendererCriteria }],
    ]) {
      const body = gate.match(new RegExp(String.raw`const hasManifestLive2D${name}Proof = \([\s\S]*?\n\};`, "u"))?.[0];
      expect(body).toBeDefined();
      const fields = new Set(body.match(/\bnativeRuntimeLive2d\w+/gu));
      expect(fields).toEqual(new Set(Object.keys(criteria).map((field) =>
        `nativeRuntimeLive2d${field[0].toUpperCase()}${field.slice(1)}`
      )));
    }
  });

  it("keeps the compositor evidence logger private and reachable only under BuildConfig.DEBUG", () => {
    const compositor = readFileSync(new URL(
      "../android/app/src/main/java/com/mobilelivecaster/streaming/AndroidSceneCompositor.kt", import.meta.url
    ), "utf8");
    expect(compositor).toContain("import com.mobilelivecaster.BuildConfig");
    expect(compositor.match(/^.*\blogLive2DEvidence\b.*$/gmu)?.map((line) => line.trim())).toEqual([
      "if (BuildConfig.DEBUG) logLive2DEvidence(summary)",
      "private fun logLive2DEvidence(summary: AndroidLive2DPoseSummary) {",
    ]);
    const logger = compositor.match(/private fun logLive2DEvidence\([^\n]+\n([\s\S]*?)\n {4}\}/u)?.[1];
    const debugLogger = compositor.match(/private val live2DEvidenceLogger = if \(BuildConfig\.DEBUG\) \{([\s\S]*?)\n {4}\} else \{\n {8}null\n {4}\}/u)?.[1];
    expect(debugLogger).toContain('Log.i("LiveCasterLive2DEvidence", json)');
    expect(compositor.match(/^.*\blive2DEvidenceLogger\b.*$/gmu)?.map((line) => line.trim())).toEqual([
      "private val live2DEvidenceLogger = if (BuildConfig.DEBUG) {",
      "if (BuildConfig.DEBUG) live2DEvidenceLogger?.flush()",
      "live2DEvidenceLogger?.submit(json)",
    ]);
    expect(compositor.match(/"LiveCasterLive2DEvidence"/gu)).toHaveLength(1);
    expect([...logger.matchAll(/\.put\("(\w+)", summary\.(\w+)\)/gu)].map(([, key, property]) => {
      expect(property).toBe(key);
      return key;
    }).sort()).toEqual(Object.keys({ ...poseCriteria, ...rendererCriteria }).sort());
  });
});

// D-PR5d 受け入れテスト I2(追補 S9)。--expected-backend= の許可値は cubism-native-opengles(既定)と cubism-native-metal。
describe("Live2D E2E evidence verifier expected backend (D-PR5d)", () => {
  function runWithArgs(log, ...args) {
    const input = resolve(directory, "logcat-backend.txt");
    const reportFile = resolve(directory, "report-backend.json");
    rmSync(reportFile, { force: true });
    writeFileSync(input, log);
    const result = spawnSync(process.execPath, [
      cli, `--evidence=${input}`, "--expected-sources=1", `--report-json=${reportFile}`, ...args,
    ], { encoding: "utf8" });
    expect(result.error).toBeUndefined();
    expect(result.stdout, `no report on stdout for ${args.join(" ")}\n${result.stderr}`).not.toBe("");
    const report = JSON.parse(result.stdout);
    expect(JSON.parse(readFileSync(reportFile, "utf8"))).toEqual(report);
    return { exit: result.status, report };
  }

  it("I2 verifierAcceptsExpectedBackendOption", () => {
    const metalOption = "--expected-backend=cubism-native-metal";
    // iOS の evidence 行は追加 4 キー入りの 23 キー
    const iosKeys = {
      renderCoalescedRequestCount: 0,
      lastRenderDurationMs: 12,
      maxRenderDurationMs: 20,
      lastRenderFailureCode: "none",
    };
    const metalDevelopment = { ...development, ...iosKeys, rendererBackend: "cubism-native-metal" };
    expect(Object.keys(metalDevelopment)).toHaveLength(23);

    const accepted = runWithArgs(JSON.stringify(metalDevelopment), metalOption);
    expect(accepted.exit).toBe(0);
    expect(accepted.report).toMatchObject({
      status: "pipeline-proof-release-blocked",
      failedCriteria: ["sdkMode", "sdkReleaseTrustVerified"],
    });

    const byDefault = runWithArgs(JSON.stringify(metalDevelopment));
    expect(byDefault.exit).toBe(1);
    expect(byDefault.report.status).toBe("failed");
    expect(byDefault.report.failedCriteria).toContain("rendererBackend");

    const opengles = runWithArgs(JSON.stringify({ ...development, ...iosKeys }), metalOption);
    expect(opengles.exit).toBe(1);
    expect(opengles.report.status).toBe("failed");
    expect(opengles.report.failedCriteria).toContain("rendererBackend");

    const release = runWithArgs(
      JSON.stringify({ ...fixture, ...iosKeys, rendererBackend: "cubism-native-metal" }), metalOption
    );
    expect(release.exit).toBe(0);
    expect(release.report).toMatchObject({ status: "release-proof", failedCriteria: [] });

    for (const option of ["--expected-backend=fake-puppet", "--expected-backend="]) {
      const rejected = runWithArgs(JSON.stringify(metalDevelopment), option);
      expect(rejected.exit, option).toBe(1);
      expect(rejected.report, option).toMatchObject({ status: "failed", failedCriteria: ["input"] });
    }

    // 既定値を明示しても結果は指定なしと同じ
    const explicitDefault = runWithArgs(JSON.stringify(fixture), "--expected-backend=cubism-native-opengles");
    expect(explicitDefault.exit).toBe(0);
    expect(explicitDefault.report).toMatchObject({ status: "release-proof", failedCriteria: [] });
  });
});
