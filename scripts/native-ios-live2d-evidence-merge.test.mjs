// D-PR5a 受け入れテスト B1-B9(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S6b が優先)。
// 実装より先に書いた Red のテスト。対象の Swift を macOS 向けに 1 回だけ swiftc でビルドし、ケースごとに引数で実行する。
//
// 仮定した API(spec に明記が無く、文言から最小の形を決めた物):
//  - BroadcastLive2DRendererSummaryFields のメンバー名は既存の BroadcastLive2DPoseSummary と同名
//    (rendererStatus / rendererBackend / sdkAvailable / sdkCoreVersion / sdkFingerprintVerified / sdkMode /
//    sdkReleaseTrustVerified / modelLoadedCount / renderedSourceCount / renderMissingCount / renderFailureCount /
//    renderAttemptCount / renderSuccessCount / renderedPixelCount / poseAppliedSourceCount)に、追補の 4 項目
//    renderCoalescedRequestCount / lastRenderDurationMs / maxRenderDurationMs / lastRenderFailureCode を足した形。
//  - B8 の 1 行 JSON 生成は
//    BroadcastLive2DEvidenceMerge.jsonLine(fields:sourceCount:posePayloadCount:activePoseCount:missingPoseCount:) -> String
//    (キーは Android の 19 個と同名で接頭辞なし + 追加 4 個: renderCoalescedRequestCount / lastRenderDurationMs /
//    maxRenderDurationMs / lastRenderFailureCode)。置き場所は BroadcastLive2DEvidenceMerge の static 関数と仮定。
//  - merge の「カウントは素通し」は、RendererEvidence のカウント類がそのまま SummaryFields に入ること。
//    evidence.coalescedRequestCount は renderCoalescedRequestCount に、lastFailureCode は lastRenderFailureCode に対応する。
//  - B1/B2 の入力 evidence の backendAvailable は既定(false)。B4-B6 は backendAvailable = true の evidence を使う。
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

const sources = [
  "BroadcastLive2DRenderBackend.swift",
  "BroadcastLive2DRenderer.swift",
  "BroadcastLive2DRendererEvidence.swift",
  "BroadcastLive2DMemoryPolicy.swift",
  "BroadcastLive2DEvidenceLogger.swift",
  "BroadcastLive2DPoseContract.swift"
].map((name) => `ios/MobileLiveCasterBroadcastUpload/${name}`);

const cases = [
  ["B1", "zeroSourcesIsNotRequired"],
  ["B2", "noBackendAndNoSdkStaysUnavailableWithEveryRenderCountZero"],
  ["B3", "noBackendWithSdkReportsSdkBoundRendererMissing"],
  ["B4", "nonProductionBackendNeverReportsReady"],
  ["B5", "productionBackendNameWithoutSdkNeverReportsReady"],
  ["B6", "onlyProductionBackendWithAvailableSdkPassesReady"],
  ["B7", "sdkStatusNormalization"],
  ["B8", "evidenceJsonLineHasAndroidParityKeys"],
  ["B9", "sdkFingerprintRequiresExactly64LowercaseAsciiHexBytes"]
];

describe.skipIf(!hasSwiftToolchain)("iOS Live2D evidence merge (Swift)", () => {
  let directory;
  let built;

  // 1 回だけビルドし、失敗はすべてのケースへ同じエラーとして返す(ケースごとに Red として数えるため)
  function build() {
    if (built) {
      if (built.error) throw built.error;
      return built.executable;
    }
    try {
      for (const source of sources) {
        if (!existsSync(source)) throw new Error(`Missing implementation file: ${source}`);
      }
      directory = mkdtempSync(join(tmpdir(), "mlc-live2d-"));
      const main = join(directory, "main.swift");
      const executable = join(directory, "test");
      writeFileSync(main, harness);
      const result = spawnSync("xcrun", [
        "--sdk", "macosx", "swiftc", "-sdk", swiftSdk.stdout.trim(), ...sources, main, "-o", executable
      ], { encoding: "utf8" });
      if (result.status !== 0) throw new Error(`swiftc failed:\n${result.stderr}`);
      built = { executable };
    } catch (error) {
      built = { error };
      throw error;
    }
    return built.executable;
  }

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  for (const [id, name] of cases) {
    it(`${id} ${name}`, () => {
      const result = spawnSync(build(), [id], { encoding: "utf8", timeout: 60_000 });
      if (result.status !== 0) throw new Error(`${id} failed (status ${result.status}, signal ${result.signal})\n${result.stderr}`);
      expect(result.stdout.trim()).toBe(`OK ${id}`);
    }, 400_000);
  }
});

const harness = String.raw`
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
func expect(_ condition: Bool, _ message: @autoclosure () -> String) {
    if !condition { fail(message()) }
}
func eq<T: Equatable>(_ actual: T, _ expected: T, _ name: String) {
    if actual != expected { fail("\(name)\nExpected \(expected)\nActual \(actual)") }
}

let production = BroadcastLive2DRenderBackendNames.cubismMetal
let validFingerprint = String(repeating: "0123456789abcdef", count: 4)

let sdkDev = BroadcastLive2DSdkStatus.normalized(
    compiledWithSdk: true, coreVersion: 100663297, fingerprint: validFingerprint, mode: "development", releaseTrustVerified: false
)

func evidence(status: String, backend: String, available: Bool = true) -> BroadcastLive2DRendererEvidence {
    var e = BroadcastLive2DRendererEvidence()
    e.backendAvailable = available
    e.status = status
    e.backend = backend
    e.modelLoadedCount = 1
    e.renderedSourceCount = status == "ready" ? 1 : 0
    e.renderMissingCount = status == "ready" ? 0 : 1
    e.renderFailureCount = status == "failed" ? 1 : 0
    e.renderAttemptCount = 3
    e.renderSuccessCount = 2
    e.renderedPixelCount = 100
    e.poseAppliedSourceCount = 1
    e.coalescedRequestCount = 4
    e.lastRenderDurationMs = 7
    e.maxRenderDurationMs = 9
    e.lastFailureCode = status == "failed" ? "render-failure" : "none"
    return e
}

func assertSdkFieldsAreEmpty(_ f: BroadcastLive2DRendererSummaryFields, _ name: String) {
    eq(f.sdkAvailable, false, "\(name) sdkAvailable")
    eq(f.sdkCoreVersion, 0, "\(name) sdkCoreVersion")
    eq(f.sdkFingerprintVerified, false, "\(name) sdkFingerprintVerified")
    eq(f.sdkMode, "none", "\(name) sdkMode")
    eq(f.sdkReleaseTrustVerified, false, "\(name) sdkReleaseTrustVerified")
}

var cases: [String: () -> Void] = [:]

cases["B1"] = {
    let f = BroadcastLive2DEvidenceMerge.merge(sourceCount: 0, evidence: evidence(status: "ready", backend: production), sdk: sdkDev)
    eq(f.rendererStatus, "not-required", "status")
    eq(f.rendererBackend, "none", "backend")
    assertSdkFieldsAreEmpty(f, "B1")
    eq(f.modelLoadedCount, 0, "modelLoadedCount")
    eq(f.renderedSourceCount, 0, "renderedSourceCount")
    eq(f.renderMissingCount, 0, "renderMissingCount")
    eq(f.renderFailureCount, 0, "renderFailureCount")
    eq(f.renderAttemptCount, 0, "renderAttemptCount")
    eq(f.renderSuccessCount, 0, "renderSuccessCount")
    eq(f.renderedPixelCount, 0, "renderedPixelCount")
    eq(f.poseAppliedSourceCount, 0, "poseAppliedSourceCount")
    eq(f.renderCoalescedRequestCount, 0, "renderCoalescedRequestCount")
    eq(f.lastRenderDurationMs, 0, "lastRenderDurationMs")
    eq(f.maxRenderDurationMs, 0, "maxRenderDurationMs")
}

cases["B2"] = {
    let f = BroadcastLive2DEvidenceMerge.merge(sourceCount: 1, evidence: BroadcastLive2DRendererEvidence(), sdk: .none)
    eq(f.rendererStatus, "unavailable", "status")
    eq(f.rendererBackend, "none", "backend")
    eq(f.renderMissingCount, 1, "renderMissingCount")
    eq(f.modelLoadedCount, 0, "modelLoadedCount")
    eq(f.renderedSourceCount, 0, "renderedSourceCount")
    eq(f.renderFailureCount, 0, "renderFailureCount")
    eq(f.renderAttemptCount, 0, "renderAttemptCount")
    eq(f.renderSuccessCount, 0, "renderSuccessCount")
    eq(f.renderedPixelCount, 0, "renderedPixelCount")
    eq(f.poseAppliedSourceCount, 0, "poseAppliedSourceCount")
    eq(f.renderCoalescedRequestCount, 0, "renderCoalescedRequestCount")
    eq(f.lastRenderDurationMs, 0, "lastRenderDurationMs")
    eq(f.maxRenderDurationMs, 0, "maxRenderDurationMs")
    eq(f.lastRenderFailureCode, "none", "lastRenderFailureCode")
}

cases["B3"] = {
    let f = BroadcastLive2DEvidenceMerge.merge(sourceCount: 1, evidence: BroadcastLive2DRendererEvidence(), sdk: sdkDev)
    eq(f.rendererStatus, "sdk-bound-renderer-missing", "status")
    eq(f.rendererBackend, BroadcastLive2DRenderBackendNames.cubismMetalBinding, "backend")
    eq(f.sdkAvailable, true, "sdkAvailable")
    eq(f.sdkFingerprintVerified, true, "sdkFingerprintVerified")
    eq(f.sdkMode, "development", "sdkMode")
    eq(f.sdkReleaseTrustVerified, false, "sdkReleaseTrustVerified")
}

cases["B4"] = {
    let input = evidence(status: "ready", backend: "fake-puppet")
    let f = BroadcastLive2DEvidenceMerge.merge(sourceCount: 1, evidence: input, sdk: sdkDev)
    eq(f.rendererStatus, "sdk-bound-renderer-missing", "status")
    eq(f.rendererBackend, "fake-puppet", "backend")
    eq(f.modelLoadedCount, input.modelLoadedCount, "modelLoadedCount")
    eq(f.renderedSourceCount, input.renderedSourceCount, "renderedSourceCount")
    eq(f.renderMissingCount, input.renderMissingCount, "renderMissingCount")
    eq(f.renderFailureCount, input.renderFailureCount, "renderFailureCount")
    eq(f.renderAttemptCount, input.renderAttemptCount, "renderAttemptCount")
    eq(f.renderSuccessCount, input.renderSuccessCount, "renderSuccessCount")
    eq(f.renderedPixelCount, input.renderedPixelCount, "renderedPixelCount")
    eq(f.poseAppliedSourceCount, input.poseAppliedSourceCount, "poseAppliedSourceCount")
    eq(f.renderCoalescedRequestCount, input.coalescedRequestCount, "renderCoalescedRequestCount")
    eq(f.lastRenderDurationMs, input.lastRenderDurationMs, "lastRenderDurationMs")
    eq(f.maxRenderDurationMs, input.maxRenderDurationMs, "maxRenderDurationMs")
    eq(f.lastRenderFailureCode, input.lastFailureCode, "lastRenderFailureCode")
}

cases["B5"] = {
    let f = BroadcastLive2DEvidenceMerge.merge(sourceCount: 1, evidence: evidence(status: "ready", backend: production), sdk: .none)
    eq(f.rendererStatus, "unavailable", "status")
}

cases["B6"] = {
    for status in ["ready", "loading", "failed"] {
        let f = BroadcastLive2DEvidenceMerge.merge(sourceCount: 1, evidence: evidence(status: status, backend: production), sdk: sdkDev)
        eq(f.rendererStatus, status, "status for \(status)")
        eq(f.rendererBackend, production, "backend for \(status)")
    }
}

cases["B7"] = {
    func normalized(compiled: Bool = true, core: Int = 100663297, fingerprint: String = validFingerprint,
                    mode: String = "development", trust: Bool = false) -> BroadcastLive2DSdkStatus {
        BroadcastLive2DSdkStatus.normalized(
            compiledWithSdk: compiled, coreVersion: core, fingerprint: fingerprint, mode: mode, releaseTrustVerified: trust
        )
    }
    eq(normalized(compiled: false), BroadcastLive2DSdkStatus.none, "compiled false")
    eq(normalized(fingerprint: "ABC").available, false, "fingerprint ABC")
    eq(normalized(mode: " Release ").mode, "release", "mode ' Release '")
    eq(normalized(mode: "debug").mode, "none", "mode debug")
    eq(normalized(mode: "development", trust: true).releaseTrustVerified, false, "trust with development mode")
    eq(normalized(core: 0).available, false, "coreVersion 0")
}

func isBool(_ value: Any) -> Bool {
    guard let number = value as? NSNumber else { return false }
    return CFGetTypeID(number) == CFBooleanGetTypeID()
}
func isInt(_ value: Any) -> Bool {
    guard let number = value as? NSNumber else { return false }
    return CFGetTypeID(number) != CFBooleanGetTypeID() && CFNumberIsFloatType(number) == false
}

cases["B8"] = {
    let input = evidence(status: "ready", backend: production)
    let fields = BroadcastLive2DEvidenceMerge.merge(sourceCount: 3, evidence: input, sdk: sdkDev)
    let line = BroadcastLive2DEvidenceMerge.jsonLine(
        fields: fields, sourceCount: 3, posePayloadCount: 2, activePoseCount: 1, missingPoseCount: 1
    )
    expect(!line.contains("\n") && !line.contains("\r"), "the line must not contain a newline")
    guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { fail("not a JSON object: \(line)") }
    let ints = [
        "sourceCount", "posePayloadCount", "activePoseCount", "missingPoseCount", "sdkCoreVersion", "modelLoadedCount",
        "renderedSourceCount", "renderMissingCount", "renderFailureCount", "renderAttemptCount", "renderSuccessCount",
        "renderedPixelCount", "poseAppliedSourceCount", "renderCoalescedRequestCount", "lastRenderDurationMs", "maxRenderDurationMs"
    ]
    let strings = ["rendererStatus", "rendererBackend", "sdkMode", "lastRenderFailureCode"]
    let bools = ["sdkAvailable", "sdkFingerprintVerified", "sdkReleaseTrustVerified"]
    for key in ints { expect(object[key].map(isInt) == true, "\(key) must be an integer: \(line)") }
    for key in strings { expect(object[key] is String, "\(key) must be a string: \(line)") }
    for key in bools { expect(object[key].map(isBool) == true, "\(key) must be a boolean: \(line)") }
    let expectedKeys = Set(ints + strings + bools)
    eq(expectedKeys.count, 23, "expected key set size")
    eq(Set(object.keys), expectedKeys, "the line must have exactly the 19 Android keys plus the 4 added keys")
    eq(object["sourceCount"] as? Int, 3, "sourceCount value")
    eq(object["rendererStatus"] as? String, fields.rendererStatus, "rendererStatus value")
    for key in ["fingerprint", "sdkFingerprint", "runtimeStatuses", "modelJsonUri", "modelURI", "uri"] {
        expect(object[key] == nil, "\(key) must not be present")
    }
    expect(!line.contains("file://"), "no URI may appear in the line")
}

cases["B9"] = {
    func status(_ fingerprint: String) -> BroadcastLive2DSdkStatus {
        BroadcastLive2DSdkStatus.normalized(
            compiledWithSdk: true, coreVersion: 100663297, fingerprint: fingerprint, mode: "development", releaseTrustVerified: false
        )
    }
    func verified(_ sdk: BroadcastLive2DSdkStatus) -> Bool {
        BroadcastLive2DEvidenceMerge.merge(sourceCount: 1, evidence: BroadcastLive2DRendererEvidence(), sdk: sdk).sdkFingerprintVerified
    }
    let control = validFingerprint
    eq(status(control).available, true, "control available")
    eq(verified(status(control)), true, "control verified")
    let rejected: [(String, String)] = [
        ("uppercase", control.uppercased()),
        ("fullwidth zero", "\u{FF10}" + String(control.dropFirst())),
        ("trailing newline", control + "\n"),
        ("surrounding newlines", "\n" + control + "\n"),
        ("63 digits", String(control.dropLast())),
        ("65 digits", control + "0")
    ]
    for (name, fingerprint) in rejected {
        eq(status(fingerprint).available, false, "\(name) available")
        eq(verified(status(fingerprint)), false, "\(name) verified")
    }
}

guard CommandLine.arguments.count > 1, let run = cases[CommandLine.arguments[1]] else {
    fail("unknown case \(CommandLine.arguments.dropFirst())")
}
run()
print("OK \(CommandLine.arguments[1])")
`;
