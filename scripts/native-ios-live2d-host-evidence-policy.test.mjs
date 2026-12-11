// D-PR5d 受け入れテスト I1b(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S9 の §2 / §3 が優先)。
// 実装より先に書いた Red のテスト。ios/MobileLiveCaster/LiveCasterLive2DRendererEvidencePolicy.swift を
// 単体で macOS 向けに 1 回だけ swiftc でビルドする。入力は JSON 文字列を JSONSerialization で辞書にした物、
// 出力は戻り値を JSON にした物で、比較は JS 側で行う(true と 1、3 と "3" は区別される)。
//
// 追補が固定している API:
//  - LiveCasterLive2DRendererEvidencePolicy.compositionFields(sceneComposition: [String: Any], sourceCount: Int, stale: Bool)
//    -> [String: Any]。戻り値のキーは 19 個ちょうど。依存は Foundation だけ。
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const swiftSdk = process.platform === "darwin"
  ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
  : null;
const hasSwiftToolchain = swiftSdk?.status === 0
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;

const source = "ios/MobileLiveCaster/LiveCasterLive2DRendererEvidencePolicy.swift";

// フォールバック値 F
const fallback = (sourceCount) => ({
  live2dRendererStatus: sourceCount > 0 ? "unavailable" : "not-required",
  live2dRendererBackend: "none",
  live2dSdkAvailable: false,
  live2dSdkCoreVersion: 0,
  live2dSdkFingerprintVerified: false,
  live2dSdkMode: "none",
  live2dSdkReleaseTrustVerified: false,
  live2dModelLoadedCount: 0,
  live2dRenderedSourceCount: 0,
  live2dRenderMissingCount: sourceCount,
  live2dRenderFailureCount: 0,
  live2dRenderAttemptCount: 0,
  live2dRenderSuccessCount: 0,
  live2dRenderedPixelCount: 0,
  live2dPoseAppliedSourceCount: 0,
  live2dRenderCoalescedRequestCount: 0,
  live2dLastRenderDurationMs: 0,
  live2dMaxRenderDurationMs: 0,
  live2dLastRenderFailureCode: "none"
});

// 妥当な ready 一式。カウントは項目の取り違えが分かるよう全部違う値にする
const validReady = {
  live2dRendererStatus: "ready",
  live2dRendererBackend: "cubism-native-metal",
  live2dSdkAvailable: true,
  live2dSdkCoreVersion: 100663297,
  live2dSdkFingerprintVerified: true,
  live2dSdkMode: "development",
  live2dSdkReleaseTrustVerified: false,
  live2dModelLoadedCount: 2,
  live2dRenderedSourceCount: 3,
  live2dRenderMissingCount: 4,
  live2dRenderFailureCount: 5,
  live2dRenderAttemptCount: 6,
  live2dRenderSuccessCount: 7,
  live2dRenderedPixelCount: 8,
  live2dPoseAppliedSourceCount: 9,
  live2dRenderCoalescedRequestCount: 10,
  live2dLastRenderDurationMs: 11,
  live2dMaxRenderDurationMs: 12,
  live2dLastRenderFailureCode: "model-io"
};

const booleanFields = [
  "live2dSdkAvailable",
  "live2dSdkFingerprintVerified",
  "live2dSdkReleaseTrustVerified"
];
const integerFields = [
  "live2dSdkCoreVersion",
  "live2dModelLoadedCount",
  "live2dRenderedSourceCount",
  "live2dRenderMissingCount",
  "live2dRenderFailureCount",
  "live2dRenderAttemptCount",
  "live2dRenderSuccessCount",
  "live2dRenderedPixelCount",
  "live2dPoseAppliedSourceCount",
  "live2dRenderCoalescedRequestCount",
  "live2dLastRenderDurationMs",
  "live2dMaxRenderDurationMs"
];

const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
// value が undefined のときはキーそのものを外す
const withField = (key, value) => value === undefined ? without(validReady, key) : { ...validReady, [key]: value };

describe.skipIf(!hasSwiftToolchain)("iOS Live2D host renderer evidence policy (Swift)", () => {
  let directory;
  let built;

  // 1 回だけビルドし、失敗はすべてのケースへ同じエラーとして返す(ケースごとに Red として数えるため)
  function build() {
    if (built) {
      if (built.error) throw built.error;
      return built.executable;
    }
    try {
      if (!existsSync(source)) throw new Error(`Missing implementation file: ${source}`);
      directory = mkdtempSync(join(tmpdir(), "mlc-live2d-host-policy-"));
      const main = join(directory, "main.swift");
      const executable = join(directory, "test");
      writeFileSync(main, harness);
      const result = spawnSync("xcrun", [
        "--sdk", "macosx", "swiftc", "-sdk", swiftSdk.stdout.trim(), source, main, "-o", executable
      ], { encoding: "utf8" });
      if (result.status !== 0) throw new Error(`swiftc failed:\n${result.stderr}`);
      built = { executable };
    } catch (error) {
      built = { error };
      throw error;
    }
    return built.executable;
  }

  function compositionFields(sceneComposition, { sourceCount = 1, stale = false } = {}) {
    const input = JSON.stringify(sceneComposition);
    const result = spawnSync(build(), [input, String(sourceCount), String(stale)], { encoding: "utf8", timeout: 60_000 });
    if (result.status !== 0) throw new Error(`harness failed (status ${result.status}, signal ${result.signal})\n${result.stderr}`);
    return JSON.parse(result.stdout);
  }

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it("I1b passesValidReady", () => {
    const extra = { live2dSourceCount: 1, live2dRuntimeStatuses: ["active"], appliedCount: 1 };
    const output = compositionFields({ ...validReady, ...extra });
    expect(Object.keys(output)).toHaveLength(19);
    expect(output).toEqual(validReady);

    const release = { ...validReady, live2dSdkMode: "release", live2dSdkReleaseTrustVerified: true };
    expect(compositionFields(release)).toEqual(release);
  }, 400_000);

  it("I1b staleAlwaysFallsBack", () => {
    for (const sourceCount of [1, 0]) {
      expect(compositionFields(validReady, { sourceCount, stale: true }), `sourceCount ${sourceCount}`)
        .toEqual(fallback(sourceCount));
    }
  }, 400_000);

  it("I1b statusAllowList", () => {
    for (const status of ["not-required", "unavailable", "sdk-bound-renderer-missing", "loading", "ready", "failed"]) {
      expect(compositionFields(withField("live2dRendererStatus", status)), status)
        .toEqual(withField("live2dRendererStatus", status));
    }
    for (const status of ["READY", " ready", "success", 42, undefined]) {
      for (const sourceCount of [1, 0]) {
        expect(
          compositionFields(withField("live2dRendererStatus", status), { sourceCount }),
          `${JSON.stringify(status) ?? "missing"}, sourceCount ${sourceCount}`
        ).toEqual({ ...validReady, live2dRendererStatus: fallback(sourceCount).live2dRendererStatus });
      }
    }
  }, 400_000);

  it("I1b backendAllowList", () => {
    for (const backend of ["none", "cubism-native-metal", "cubism-native-metal-binding"]) {
      expect(compositionFields(withField("live2dRendererBackend", backend)), backend)
        .toEqual(withField("live2dRendererBackend", backend));
    }
    for (const backend of ["fake-puppet", "cubism-native-opengles", undefined]) {
      expect(compositionFields(withField("live2dRendererBackend", backend)), backend ?? "missing")
        .toEqual({ ...validReady, live2dRendererBackend: "none" });
    }
  }, 400_000);

  it("I1b sdkModeAllowList", () => {
    for (const mode of ["none", "development", "release"]) {
      expect(compositionFields(withField("live2dSdkMode", mode)), mode).toEqual(withField("live2dSdkMode", mode));
    }
    for (const mode of ["Release", "debug"]) {
      expect(compositionFields(withField("live2dSdkMode", mode)), mode)
        .toEqual({ ...validReady, live2dSdkMode: "none" });
    }
  }, 400_000);

  it("I1b strictBooleans", () => {
    for (const field of booleanFields) {
      for (const [input, expected] of [[1, false], ["true", false], [true, true]]) {
        expect(compositionFields(withField(field, input))[field], `${field} = ${JSON.stringify(input)}`).toBe(expected);
      }
    }
  }, 400_000);

  it("I1b strictIntegers", () => {
    // renderMissingCount のフォールバックは sourceCount なので missingCountFallback で確かめる
    for (const field of integerFields.filter((name) => name !== "live2dRenderMissingCount")) {
      for (const [input, expected] of [[-1, 0], [1.5, 0], ["3", 0], [true, 0], [2 ** 53, 0], [7, 7]]) {
        expect(compositionFields(withField(field, input))[field], `${field} = ${JSON.stringify(input)}`).toBe(expected);
      }
    }
    // 上限 9,007,199,254,740,991 ちょうどは通る
    expect(compositionFields(withField("live2dRenderSuccessCount", Number.MAX_SAFE_INTEGER)).live2dRenderSuccessCount)
      .toBe(Number.MAX_SAFE_INTEGER);
  }, 400_000);

  it("I1b missingCountFallback", () => {
    expect(compositionFields(withField("live2dRenderMissingCount", "x"), { sourceCount: 2 }).live2dRenderMissingCount)
      .toBe(2);
    for (const input of [-1, 1.5, true, undefined]) {
      expect(
        compositionFields(withField("live2dRenderMissingCount", input), { sourceCount: 2 }).live2dRenderMissingCount,
        JSON.stringify(input) ?? "missing"
      ).toBe(2);
    }
    // 0 は妥当な値なので sourceCount に置き換えない
    expect(compositionFields(withField("live2dRenderMissingCount", 0), { sourceCount: 2 }).live2dRenderMissingCount)
      .toBe(0);
  }, 400_000);

  it("I1b failureCodeAllowList", () => {
    const allowed = [
      "none", "invalid-input", "model-not-found", "model-io",
      "asset-access", "memory-pressure", "renderer-state", "render-failure"
    ];
    for (const code of allowed) {
      expect(compositionFields(withField("live2dLastRenderFailureCode", code)), code)
        .toEqual(withField("live2dLastRenderFailureCode", code));
    }
    expect(compositionFields(withField("live2dLastRenderFailureCode", "/var/x/a.moc3")))
      .toEqual({ ...validReady, live2dLastRenderFailureCode: "render-failure" });
    expect(compositionFields(withField("live2dLastRenderFailureCode", undefined)))
      .toEqual({ ...validReady, live2dLastRenderFailureCode: "none" });
  }, 400_000);

  it("I1b emptyComposition", () => {
    for (const sourceCount of [0, 1]) {
      expect(compositionFields({}, { sourceCount }), `sourceCount ${sourceCount}`).toEqual(fallback(sourceCount));
    }
  }, 400_000);
});

const harness = String.raw`
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

guard CommandLine.arguments.count == 4,
      let object = try? JSONSerialization.jsonObject(with: Data(CommandLine.arguments[1].utf8)),
      let sceneComposition = object as? [String: Any],
      let sourceCount = Int(CommandLine.arguments[2]),
      let stale = Bool(CommandLine.arguments[3]) else {
    fail("usage: <sceneComposition JSON> <sourceCount> <stale>")
}

let fields: [String: Any] = LiveCasterLive2DRendererEvidencePolicy.compositionFields(
    sceneComposition: sceneComposition, sourceCount: sourceCount, stale: stale
)
guard JSONSerialization.isValidJSONObject(fields) else { fail("the result is not JSON serializable: \(fields)") }
let data = try! JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])
print(String(decoding: data, as: UTF8.self))
`;
