// D-PR5a 受け入れテスト C1-C5(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S6b が優先)。
// 実装より先に書いた Red のテスト。対象の Swift を macOS 向けに 1 回だけ swiftc でビルドし、ケースごとに引数で実行する。
//
// 仮定した API(spec に明記が無く、Android の Live2DEvidenceLogger と spec の文言から最小の形を決めた物):
//  - final class BroadcastLive2DEvidenceLogger
//      init(now: @escaping () -> TimeInterval,
//           schedule: @escaping (TimeInterval, @escaping () -> Void) -> Void,   // 遅延(秒)と遅延コールバック。cancel は受け取らない
//           log: @escaping (String) -> Void)
//      func submit(_ json: String)
//      func flush()
//    時間の単位は秒(最短 1000ms 間隔 = 1.0 秒)。遅延コールバックの取り消しは実装内部の無効化で行う
//    (C5 の「古いコールバックは何も出さない」に対応するため、テスト側の schedule は取り消さず、古いコールバックも実行する)。
//  - 手動スケジューラは、遅延コールバックを (期限, クロージャ) として記録する。時計はテストが直接動かす。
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
  ["C1", "logsFinalFailureAtTrailingEdgeWithoutAnotherSubmit"],
  ["C2", "logsOnlyNewestSummaryInWindow"],
  ["C3", "identicalSummaryDoesNotLogAndCancelsOutdatedPending"],
  ["C4", "flushLogsPendingSummaryAndCancelsTrailingCallback"],
  ["C5", "staleLoggerCallbackCannotConsumePendingAfterFlush"]
];

describe.skipIf(!hasSwiftToolchain)("iOS Live2D evidence logger (Swift)", () => {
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

let ready = #"{"rendererStatus":"ready","renderFailureCount":0}"#
let loading = #"{"rendererStatus":"loading"}"#
let failedOnce = #"{"rendererStatus":"failed","renderFailureCount":1}"#
let failedTwice = #"{"rendererStatus":"failed","renderFailureCount":2}"#

// 手動スケジューラ。取り消しは無く、古いコールバックも呼べる。
final class Harness {
    struct Scheduled { let due: TimeInterval; let work: () -> Void }
    var now: TimeInterval = 0
    var scheduled: [Scheduled] = []
    var logged: [(time: TimeInterval, json: String)] = []
    var lines: [String] { logged.map(\.json) }
    var logger: BroadcastLive2DEvidenceLogger!

    init() {
        logger = BroadcastLive2DEvidenceLogger(
            now: { [unowned self] in self.now },
            schedule: { [unowned self] delay, work in self.scheduled.append(Scheduled(due: self.now + delay, work: work)) },
            log: { [unowned self] json in self.logged.append((self.now, json)) }
        )
    }

    // 期限が来た(登録済み・未実行の)コールバックを、期限順に実行して時計を target まで進める
    func advance(to target: TimeInterval) {
        while let index = scheduled.indices.filter({ scheduled[$0].due <= target + 1e-9 }).min(by: { scheduled[$0].due < scheduled[$1].due }) {
            let item = scheduled.remove(at: index)
            now = max(now, item.due)
            item.work()
        }
        now = max(now, target)
    }
}

var cases: [String: () -> Void] = [:]

cases["C1"] = {
    let h = Harness()
    h.logger.submit(ready)
    eq(h.lines, [ready], "a is logged immediately")
    h.advance(to: 0.2)
    h.logger.submit(failedOnce)
    h.advance(to: 0.999)
    eq(h.lines, [ready], "b must not be logged before the trailing edge")
    h.advance(to: 1.0)
    eq(h.lines, [ready, failedOnce], "b is logged at t=1.0 without another submit")
}

cases["C2"] = {
    let h = Harness()
    h.logger.submit(ready)
    h.advance(to: 0.1)
    h.logger.submit(loading)
    h.advance(to: 0.2)
    h.logger.submit(failedTwice)
    h.advance(to: 5)
    eq(h.lines, [ready, failedTwice], "only a and c are logged")
}

cases["C3"] = {
    let h = Harness()
    h.logger.submit(ready)
    h.advance(to: 0.2)
    h.logger.submit(failedOnce)
    h.advance(to: 0.4)
    h.logger.submit(ready)
    h.advance(to: 5)
    eq(h.lines, [ready], "an identical summary must cancel the outdated pending one")
}

cases["C4"] = {
    let h = Harness()
    h.logger.submit(ready)
    h.advance(to: 0.2)
    h.logger.submit(failedOnce)
    h.logger.flush()
    eq(h.lines, [ready, failedOnce], "flush logs the pending summary immediately")
    h.advance(to: 2)
    eq(h.lines, [ready, failedOnce], "nothing is logged after the flush")
}

cases["C5"] = {
    let h = Harness()
    h.logger.submit(ready)                     // t=0: a
    h.advance(to: 0.2)
    h.logger.submit(failedOnce)                // t=0.2: b、遅延コールバック CB1
    guard let cb1 = h.scheduled.last?.work else { fail("b must schedule a trailing callback (CB1)") }
    h.advance(to: 0.3)
    h.logger.flush()                           // t=0.3: b を即出力
    eq(h.lines, [ready, failedOnce], "flush logs b")
    h.advance(to: 0.4)
    h.logger.submit(failedTwice)               // t=0.4: c、遅延コールバック CB2
    guard let cb2 = h.scheduled.last?.work else { fail("c must schedule a trailing callback (CB2)") }
    h.scheduled.removeAll()                    // 自動実行を止め、CB1 と CB2 を手で順に実行する
    h.now = 1.0
    cb1()
    eq(h.lines, [ready, failedOnce], "the stale CB1 must log nothing")
    h.now = 1.3
    cb2()
    eq(h.lines, [ready, failedOnce, failedTwice], "CB2 logs c exactly once")
    let times = h.logged.map(\.time)
    eq(times.count, 3, "number of lines")
    if abs(times[0] - 0) > 1e-6 || abs(times[1] - 0.3) > 1e-6 || abs(times[2] - 1.3) > 1e-6 {
        fail("log times must be 0, 0.3 and 1.3 but were \(times)")
    }
}

guard CommandLine.arguments.count > 1, let run = cases[CommandLine.arguments[1]] else {
    fail("unknown case \(CommandLine.arguments.dropFirst())")
}
run()
print("OK \(CommandLine.arguments[1])")
`;
