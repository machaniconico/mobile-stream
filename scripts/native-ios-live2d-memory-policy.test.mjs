// D-PR5a 受け入れテスト D1-D7(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S6b が優先)。
// 実装より先に書いた Red のテスト。対象の Swift を macOS 向けに 1 回だけ swiftc でビルドし、ケースごとに引数で実行する。
//
// 仮定した API(spec に明記が無く、文言から最小の形を決めた物):
//  - planTextures が返す BroadcastLive2DTexturePlan は次の 3 つを公開する。
//      sampleSize: Int                              // 縮小率(長辺が maxTextureEdge 以下になる最小の 2 冪から、予算に収まるまで 8 まで上げる。全テクスチャで共通)
//      decodedBounds: [(width: Int, height: Int)]   // 縮小後の寸法(入力と同じ順)
//      totalDecodedBytes: UInt64                    // 縮小後の RGBA 合計(幅 x 高さ x 4 の総和)
//  - テクスチャの縮小後寸法は、spec の例(2048→1024、4096x2048→1024x512)に合わせて幅・高さを縮小率で割った値。
//  - D5 の「予算 0.4 MiB」は 0.4 * 1024 * 1024 を切り捨てた整数バイト。
//  - メモリ方針の定数は spec (b) の既定値を使う。型は spec の宣言どおり、reserve/purgeFloor/fixedOverhead は UInt64、
//    maxMocBytes / maxJsonBytes / maxTextureCount / maxTextureEdge / maxDecodedTextureBytes / maxSampleSize は Int(型注釈が無いため整数リテラルの既定)。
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
  ["D1", "admitsRequiresCostPlusReserve"],
  ["D2", "shouldPurgeOnCriticalOrBelowFloor"],
  ["D3", "estimatedCostFormula"],
  ["D4", "planBoundsLongEdgeToMaxEdge"],
  ["D5", "planRaisesSampleSizeUntilBudgetFitsOrFails"],
  ["D6", "planRejectsInvalidCountsAndBounds"],
  ["D7", "productionLimitsAreLocked"]
];

describe.skipIf(!hasSwiftToolchain)("iOS Live2D memory policy (Swift)", () => {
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
func eq<T: Equatable>(_ actual: T, _ expected: T, _ name: String) {
    if actual != expected { fail("\(name)\nExpected \(expected)\nActual \(actual)") }
}

let MiB: UInt64 = 1024 * 1024
let policy = BroadcastLive2DMemoryPolicy()

func planFailureCode(_ bounds: [(width: Int, height: Int)], _ budget: UInt64) -> String? {
    do {
        _ = try policy.planTextures(bounds: bounds, budgetBytes: budget)
        return nil
    } catch {
        return BroadcastLive2DRenderError.failureCode(for: error)
    }
}

var cases: [String: () -> Void] = [:]

cases["D1"] = {
    eq(policy.admits(estimatedCostBytes: 10 * MiB, availableBytes: 0), true, "unknown available memory is admitted")
    eq(policy.admits(estimatedCostBytes: 10 * MiB, availableBytes: 22 * MiB), true, "cost + reserve is admitted")
    eq(policy.admits(estimatedCostBytes: 10 * MiB, availableBytes: 22 * MiB - 1), false, "one byte below cost + reserve is rejected")
}

cases["D2"] = {
    eq(policy.shouldPurge(level: .critical, availableBytes: 100 * MiB), true, "critical")
    eq(policy.shouldPurge(level: .normal, availableBytes: 6 * MiB - 1), true, "one byte below the floor")
    eq(policy.shouldPurge(level: .normal, availableBytes: 6 * MiB), false, "exactly at the floor")
    eq(policy.shouldPurge(level: .warning, availableBytes: 0), false, "warning with unknown memory")
    eq(policy.shouldPurge(level: .normal, availableBytes: 0), false, "normal with unknown memory")
}

cases["D3"] = {
    eq(policy.estimatedCostBytes(mocBytes: 1 * MiB, decodedTextureBytes: 8 * MiB), 21 * MiB, "estimated cost")
}

cases["D4"] = {
    let budget = 16 * MiB
    let a = try! policy.planTextures(bounds: [(width: 2048, height: 2048)], budgetBytes: budget)
    eq(a.sampleSize, 2, "2048x2048 sampleSize")
    eq(a.decodedBounds.count, 1, "2048x2048 count")
    eq(a.decodedBounds[0].width, 1024, "2048x2048 width")
    eq(a.decodedBounds[0].height, 1024, "2048x2048 height")
    let b = try! policy.planTextures(bounds: [(width: 4096, height: 2048)], budgetBytes: budget)
    eq(b.sampleSize, 4, "4096x2048 sampleSize")
    eq(b.decodedBounds[0].width, 1024, "4096x2048 width")
    eq(b.decodedBounds[0].height, 512, "4096x2048 height")
    let c = try! policy.planTextures(bounds: [(width: 1000, height: 500)], budgetBytes: budget)
    eq(c.sampleSize, 1, "1000x500 sampleSize")
    eq(c.decodedBounds[0].width, 1000, "1000x500 width")
    eq(c.decodedBounds[0].height, 500, "1000x500 height")
}

cases["D5"] = {
    let bounds = [(width: 2048, height: 2048), (width: 2048, height: 2048)]
    let fits = try! policy.planTextures(bounds: bounds, budgetBytes: 3 * MiB)
    eq(fits.sampleSize, 4, "sampleSize for a 3 MiB budget")
    eq(fits.totalDecodedBytes, 2 * MiB, "total decoded bytes for a 3 MiB budget")
    eq(planFailureCode(bounds, UInt64(0.4 * Double(MiB))), "memory-pressure", "a 0.4 MiB budget cannot fit even at the maximum sample size")
}

cases["D6"] = {
    eq(planFailureCode([], 16 * MiB), "invalid-input", "zero textures")
    eq(planFailureCode(Array(repeating: (width: 64, height: 64), count: 17), 16 * MiB), "invalid-input", "17 textures")
    eq(planFailureCode([(width: 0, height: 10)], 16 * MiB), "invalid-input", "zero width")
}

cases["D7"] = {
    let p = BroadcastLive2DMemoryPolicy()
    eq(p.reserveBytes, 12 * MiB, "reserveBytes")
    eq(p.purgeFloorBytes, 6 * MiB, "purgeFloorBytes")
    eq(p.fixedOverheadBytes, 10 * MiB, "fixedOverheadBytes")
    eq(p.maxMocBytes, 8 * Int(MiB), "maxMocBytes")
    eq(p.maxJsonBytes, 2 * Int(MiB), "maxJsonBytes")
    eq(p.maxTextureCount, 16, "maxTextureCount")
    eq(p.maxTextureEdge, 1024, "maxTextureEdge")
    eq(p.maxDecodedTextureBytes, 16 * Int(MiB), "maxDecodedTextureBytes")
    eq(p.maxSampleSize, 8, "maxSampleSize")
}

guard CommandLine.arguments.count > 1, let run = cases[CommandLine.arguments[1]] else {
    fail("unknown case \(CommandLine.arguments.dropFirst())")
}
run()
print("OK \(CommandLine.arguments[1])")
`;
