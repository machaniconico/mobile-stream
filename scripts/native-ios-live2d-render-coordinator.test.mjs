// D-PR5a 受け入れテスト A1-A34(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S6b が優先)。
// 実装より先に書いた Red のテスト。対象の Swift を macOS 向けに 1 回だけ swiftc でビルドし、ケースごとに引数で実行する。
//
// 仮定した API(spec に明記が無く、文言から最小の形を決めた物):
//  - 対象ファイルは BroadcastLive2DRenderBackend / Renderer / RendererEvidence / MemoryPolicy / EvidenceLogger の各 .swift と
//    BroadcastLive2DPoseContract.swift の 6 本を一括でコンパイルする(型の置き場所に依存しないため)。
//  - FakeBackend / FakeFactory / 手動 executor / 手動時計は spec (d) の「共通の fake」どおりテスト側に持つ。
//  - BroadcastLive2DRendererEnvironment は spec の 3 クロージャのメンバーワイズ init で組み立てる。
//  - evidence(for:) が返す BroadcastLive2DRendererEvidence の status は、backend 名や SDK の有無にかかわらず
//    renderer 単体の状態("not-required" は返さず、ソース 0 件のみ "not-required"、factory 無しは "unavailable")。
//  - A19 の「modelLoaded 1」は、描画に成功したソースが 1 件のとき modelLoadedCount == 1。
//  - A25 の「失敗試行数」は、fake が throw した回数(最初の 1 回だけ throw させる)。
//  - 「advance(秒)」は期限が来た物を、実行中に新しく期限が来た物も含めて、期限順・登録順にすべて実行する。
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
  ["A1", "firstRequestReturnsNilThenPublishesFrame"],
  ["A2", "identicalRequestAfterPublishDoesNotRenderAgain"],
  ["A3", "burstOfPosesCoalescesToLatestPose"],
  ["A4", "staleFrameIsServedWhileNewerPoseIsPending"],
  ["A5", "minimumRenderIntervalIsEnforced"],
  ["A6", "backendFailureClearsFrameAndRecordsFailure"],
  ["A7", "failedSourceRetriesOnlyAfterRetryInterval"],
  ["A8", "backendFactoryFailureIsRecordedAsRenderFailure"],
  ["A9", "modelChangeNeverServesPreviousModelFrame"],
  ["A10", "sourceStatesAreBoundedToTwoMostRecentSources"],
  ["A11", "releaseDuringInFlightRenderDiscardsResultAndDestroysBackend"],
  ["A12", "releaseIsIdempotent"],
  ["A13", "backendCallsOnlyHappenInsideExecutor"],
  ["A14", "blankSourceIdOrModelUriReturnsNilWithoutBackend"],
  ["A15", "oversizedPoseIsRejectedWithoutCallingBackend"],
  ["A16", "evidenceIsNotRequiredForNoSources"],
  ["A17", "evidenceIsUnavailableWithoutFactory"],
  ["A18", "evidenceFailsWhenSceneExceedsMaxSourceCount"],
  ["A19", "evidenceCountsPixelsAndPoseAppliedSources"],
  ["A20", "criticalMemoryPressureDestroysBackendAndSuspends"],
  ["A21", "warningMemoryPressureKeepsRendering"],
  ["A22", "resumeAfterNormalRetriesAfterRetryInterval"],
  ["A23", "lowAvailableMemoryBeforeRenderPurges"],
  ["A24", "switchingBackendNameDestroysPreviousBeforeCreatingNext"],
  ["A25", "concurrentCallersKeepCountersConsistent"],
  ["A26", "lastAndMaxRenderDurationAreRecorded"],
  ["A27", "scenePayloadRequiresStringModelUriAndPoseJson"],
  ["A28", "poseByteLimitAcceptsExactUtf8LimitAndRejectsOneMore"],
  ["A29", "whitespaceOnlySourceIdDoesNotScheduleRender"],
  ["A30", "unknownBackendErrorClearsFrameAndRecordsRenderFailure"],
  ["A31", "inFlightOldModelCannotPublishAfterSourceSwitch"],
  ["A32", "releaseEnqueuesOldDestroyBeforeReplacementCreate"],
  ["A33", "liveEnvironmentClockIsMonotonicUptime"],
  ["A34", "backwardClockDoesNotStallOrGoNegative"]
];

describe.skipIf(!hasSwiftToolchain)("iOS Live2D render coordinator (Swift)", () => {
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
      const result = spawnSync(build(), [id], { encoding: "utf8", timeout: 90_000 });
      if (result.status !== 0) throw new Error(`${id} failed (status ${result.status}, signal ${result.signal})\n${result.stderr}`);
      expect(result.stdout.trim()).toBe(`OK ${id}`);
    }, 400_000);
  }
});

const harness = String.raw`
import Foundation
import CoreGraphics

// MARK: - 基本ヘルパー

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
func near(_ actual: Double, _ expected: Double, _ tolerance: Double, _ name: String) {
    if abs(actual - expected) > tolerance { fail("\(name)\nExpected \(expected) +- \(tolerance)\nActual \(actual)") }
}

let production = BroadcastLive2DRenderBackendNames.cubismMetal
let uriA = "file:///assets/live2d-package-a/A.model3.json"
let uriB = "file:///assets/live2d-package-b/B.model3.json"
let uriP = "file:///assets/live2d-package-p/P.puppet.json"
let p1 = #"{"status":"active","seq":1}"#
let p2 = #"{"status":"active","seq":2}"#
let p3 = #"{"status":"active","seq":3}"#
let MiB: UInt64 = 1024 * 1024

struct TestError: Error {}

func makeImage(_ width: Int, _ height: Int, green: Bool = false) -> CGImage {
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.setFillColor(red: 0, green: green ? 1 : 0.5, blue: 0, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()!
}

// MARK: - 手動時計・手動 executor

final class Clock { var t: TimeInterval = 0 }

final class Executor {
    struct Item { let due: TimeInterval; let seq: Int; let work: () -> Void }
    let clock: Clock
    var items: [Item] = []
    var seq = 0
    var scheduledCount = 0
    var delays: [TimeInterval] = []
    var running = 0
    init(_ clock: Clock) { self.clock = clock }
    var pendingCount: Int { items.count }

    func schedule(_ delay: TimeInterval, _ work: @escaping () -> Void) {
        scheduledCount += 1
        delays.append(delay)
        items.append(Item(due: clock.t + delay, seq: seq, work: work))
        seq += 1
    }

    func advance(_ seconds: TimeInterval) {
        let target = clock.t + seconds
        while true {
            let due = items.enumerated().filter { $0.element.due <= target + 1e-9 }
            guard let next = due.min(by: { ($0.element.due, $0.element.seq) < ($1.element.due, $1.element.seq) }) else { break }
            items.remove(at: next.offset)
            clock.t = max(clock.t, next.element.due)
            running += 1
            next.element.work()
            running -= 1
        }
        clock.t = max(clock.t, target)
    }
}

final class World {
    let clock = Clock()
    let exec: Executor
    var events: [String] = []
    var callerActive = false
    var violations: [String] = []
    var available: UInt64 = 0
    init() { exec = Executor(clock) }
    func log(_ event: String) { events.append(event) }
    func noteBackendCall(_ what: String) {
        if exec.running == 0 || callerActive { violations.append(what) }
    }
}

// MARK: - FakeBackend / FakeFactory / Resolver

final class FakeFactory: BroadcastLive2DRenderBackendFactory {
    let backendName: String
    let label: String
    let world: World
    var createCount = 0
    var createError: Error?
    var visible = 100
    var applied = 3
    var green = false
    var renderHook: ((Int, BroadcastLive2DRenderRequest) throws -> Void)?
    var backends: [FakeBackend] = []
    var requests: [BroadcastLive2DRenderRequest] = []
    var images: [CGImage] = []
    var imageByPose: [String: CGImage] = [:]
    var queueLabels: [String] = []
    var thrown = 0
    var inFlight = 0
    var maxInFlight = 0
    let lock = NSLock()

    init(name: String, label: String, world: World) { backendName = name; self.label = label; self.world = world }

    var renderCount: Int { lock.lock(); defer { lock.unlock() }; return requests.count }
    var destroyCount: Int { lock.lock(); defer { lock.unlock() }; return backends.reduce(0) { $0 + $1.destroyCount } }
    var thrownCount: Int { lock.lock(); defer { lock.unlock() }; return thrown }
    var maxInFlightCount: Int { lock.lock(); defer { lock.unlock() }; return maxInFlight }
    func image(forPose pose: String) -> CGImage? { lock.lock(); defer { lock.unlock() }; return imageByPose[pose] }

    func create() throws -> BroadcastLive2DRenderBackend {
        world.noteBackendCall("\(label).create")
        lock.lock()
        createCount += 1
        queueLabels.append(String(cString: __dispatch_queue_get_label(nil)))
        lock.unlock()
        world.log("\(label).create")
        if let createError { throw createError }
        let backend = FakeBackend(self)
        lock.lock(); backends.append(backend); lock.unlock()
        return backend
    }
}

final class FakeBackend: BroadcastLive2DRenderBackend {
    let factory: FakeFactory
    var destroyCount = 0
    init(_ factory: FakeFactory) { self.factory = factory }

    func render(_ request: BroadcastLive2DRenderRequest) throws -> BroadcastLive2DRenderOutcome {
        let f = factory
        f.world.noteBackendCall("\(f.label).render")
        f.lock.lock()
        f.inFlight += 1
        f.maxInFlight = max(f.maxInFlight, f.inFlight)
        f.requests.append(request)
        f.queueLabels.append(String(cString: __dispatch_queue_get_label(nil)))
        let index = f.requests.count
        f.lock.unlock()
        f.world.log("\(f.label).render.begin")
        defer {
            f.lock.lock(); f.inFlight -= 1; f.lock.unlock()
            f.world.log("\(f.label).render.end")
        }
        if let hook = f.renderHook {
            do { try hook(index, request) } catch { f.lock.lock(); f.thrown += 1; f.lock.unlock(); throw error }
        }
        let image = makeImage(request.width, request.height, green: f.green)
        f.lock.lock()
        f.images.append(image)
        f.imageByPose[request.poseJSON] = image
        f.lock.unlock()
        return BroadcastLive2DRenderOutcome(image: image, visiblePixelCount: f.visible, appliedParameterCount: f.applied)
    }

    func destroy() {
        factory.world.noteBackendCall("\(factory.label).destroy")
        factory.lock.lock()
        destroyCount += 1
        factory.queueLabels.append(String(cString: __dispatch_queue_get_label(nil)))
        factory.lock.unlock()
        factory.world.log("\(factory.label).destroy")
    }
}

final class FakeResolver: BroadcastLive2DBackendResolving {
    var routes: [(suffix: String, factory: BroadcastLive2DRenderBackendFactory)]
    init(_ routes: [(suffix: String, factory: BroadcastLive2DRenderBackendFactory)]) { self.routes = routes }
    func factory(forModelURI modelURI: String) -> BroadcastLive2DRenderBackendFactory? {
        routes.first { modelURI.hasSuffix($0.suffix) }?.factory
    }
}

struct Rig {
    let world: World
    let factory: FakeFactory
    let renderer: BroadcastLive2DRenderer
}

func manualEnvironment(_ world: World) -> BroadcastLive2DRendererEnvironment {
    BroadcastLive2DRendererEnvironment(
        now: { world.clock.t },
        executeAfter: { delay, work in world.exec.schedule(delay, work) },
        availableMemoryBytes: { world.available }
    )
}

func makeRig(world: World = World(), name: String = production, label: String = "X") -> Rig {
    let factory = FakeFactory(name: name, label: label, world: world)
    let resolver = FakeResolver([(".model3.json", factory)])
    let renderer = BroadcastLive2DRenderer(resolver: resolver, environment: manualEnvironment(world))
    return Rig(world: world, factory: factory, renderer: renderer)
}

func source(_ id: String = "s1", _ uri: String = uriA) -> BroadcastLive2DSourceReference {
    BroadcastLive2DSourceReference(id: id, modelURI: uri)
}
func evidence(_ rig: Rig, _ sources: [BroadcastLive2DSourceReference]? = nil) -> BroadcastLive2DRendererEvidence {
    rig.renderer.evidence(for: sources ?? [source()])
}
func frame(_ rig: Rig, _ id: String = "s1", _ uri: String = uriA, _ pose: String = p1) -> CGImage? {
    rig.renderer.frame(sourceID: id, modelURI: uri, poseJSON: pose)
}
// frame(nil) → 即時実行 → frame(画像) までを行い、公開された画像を返す
@discardableResult
func prime(_ rig: Rig, _ id: String = "s1", _ uri: String = uriA, _ pose: String = p1) -> CGImage {
    expect(frame(rig, id, uri, pose) == nil, "first frame() of a fresh request must be nil")
    rig.world.exec.advance(0)
    guard let image = frame(rig, id, uri, pose) else { fail("frame() did not publish the rendered image") }
    return image
}
func settle(_ rig: Rig) { rig.world.exec.advance(1) }
func setClock(_ rig: Rig, _ t: TimeInterval) { rig.world.clock.t = t }

func largePose(utf8Bytes total: Int, emoji: Bool = false) -> String {
    let head = emoji ? "{\"e\":\"😀\",\"x\":\"" : "{\"x\":\""
    let tail = "\"}"
    let padding = total - head.utf8.count - tail.utf8.count
    return head + String(repeating: "a", count: padding) + tail
}

var cases: [String: () -> Void] = [:]

// MARK: - A1-A10

cases["A1"] = {
    let rig = makeRig()
    expect(frame(rig) == nil, "first request must return nil")
    rig.world.exec.advance(0)
    guard let image = frame(rig) else { fail("second request must return the rendered frame") }
    expect(image === rig.factory.images[0], "returned image must be the fake's image instance")
    eq(rig.factory.renderCount, 1, "render count")
    eq(rig.factory.requests[0], BroadcastLive2DRenderRequest(sourceID: "s1", modelURI: uriA, poseJSON: p1, width: 512, height: 768), "render request")
}

cases["A2"] = {
    let rig = makeRig()
    prime(rig)
    for _ in 0..<3 { _ = frame(rig) }
    rig.world.exec.advance(1)
    eq(rig.factory.renderCount, 1, "render count after identical requests")
}

cases["A3"] = {
    let rig = makeRig()
    _ = frame(rig, "s1", uriA, p1)
    _ = frame(rig, "s1", uriA, p2)
    _ = frame(rig, "s1", uriA, p3)
    rig.world.exec.advance(0)
    eq(rig.factory.renderCount, 1, "render count")
    eq(rig.factory.requests[0].poseJSON, p3, "rendered pose")
    eq(evidence(rig).coalescedRequestCount, 2, "coalescedRequestCount")
}

cases["A4"] = {
    let rig = makeRig()
    let image1 = prime(rig, "s1", uriA, p1)
    guard let stale = frame(rig, "s1", uriA, p2) else { fail("stale frame must be served while a newer pose is pending") }
    expect(stale === image1, "stale frame must be the p1 image")
    let pending = evidence(rig)
    eq(pending.status, "loading", "status while pending")
    eq(pending.renderedSourceCount, 0, "rendered while pending")
    eq(pending.renderMissingCount, 1, "missing while pending")
    rig.world.exec.advance(0.18)
    guard let image2 = frame(rig, "s1", uriA, p2) else { fail("p2 frame must be published after advance(0.18)") }
    expect(image2 !== image1, "p2 frame must be a new image")
    expect(image2 === rig.factory.images[1], "p2 frame must be the second rendered image")
    eq(evidence(rig).status, "ready", "status after p2")
}

cases["A5"] = {
    let rig = makeRig()
    prime(rig, "s1", uriA, p1)
    setClock(rig, 0.05)
    _ = frame(rig, "s1", uriA, p2)
    near(rig.world.exec.delays.last ?? -1, 0.13, 0.001, "scheduled delay")
    rig.world.exec.advance(0.12)
    eq(rig.factory.renderCount, 1, "render count before the interval elapsed")
    rig.world.exec.advance(0.01)
    eq(rig.factory.renderCount, 2, "render count after the interval elapsed")
}

cases["A6"] = {
    let rig = makeRig()
    rig.factory.renderHook = { index, _ in if index == 2 { throw BroadcastLive2DRenderError.invalidInput("bad") } }
    prime(rig, "s1", uriA, p1)
    _ = frame(rig, "s1", uriA, p2)
    rig.world.exec.advance(0.18)
    expect(frame(rig, "s1", uriA, p2) == nil, "failed render must clear the frame")
    let e = evidence(rig)
    eq(e.status, "failed", "status")
    eq(e.renderFailureCount, 1, "failure count")
    eq(e.lastFailureCode, "invalid-input", "failure code")
    eq(e.renderAttemptCount, 2, "attempt count")
    eq(e.renderSuccessCount, 1, "success count")
    eq(rig.factory.destroyCount, 1, "destroy count")
}

cases["A7"] = {
    let rig = makeRig()
    rig.factory.renderHook = { index, _ in if index == 1 { throw BroadcastLive2DRenderError.invalidInput("bad") } }
    setClock(rig, 100)
    _ = frame(rig)
    rig.world.exec.advance(0)
    eq(evidence(rig).status, "failed", "status after the first failure")
    setClock(rig, 102.9)
    let before = rig.world.exec.scheduledCount
    expect(frame(rig) == nil, "frame inside the retry interval must be nil")
    eq(rig.world.exec.scheduledCount, before, "no retry may be scheduled before 3 seconds")
    setClock(rig, 103.0)
    expect(frame(rig) == nil, "retry frame is not published yet")
    expect(rig.world.exec.scheduledCount > before, "retry must be scheduled at 3 seconds")
    eq(evidence(rig).status, "loading", "status after the retry is scheduled")
    rig.world.exec.advance(0)
    eq(rig.factory.createCount, 2, "create count after the retry")
}

cases["A8"] = {
    let rig = makeRig()
    rig.factory.createError = BroadcastLive2DRenderError.rendererState("no backend")
    _ = frame(rig)
    rig.world.exec.advance(0)
    let e = evidence(rig)
    eq(e.status, "failed", "status")
    eq(e.lastFailureCode, "renderer-state", "failure code")
    eq(e.renderAttemptCount, 1, "attempt count")
}

cases["A9"] = {
    let rig = makeRig()
    prime(rig, "s1", uriA, p1)
    expect(frame(rig, "s1", uriB, p1) == nil, "a changed model must never serve the previous model frame")
    eq(evidence(rig, [source("s1", uriB)]).status, "loading", "status after the model change")
}

cases["A10"] = {
    let rig = makeRig()
    for id in ["s1", "s2", "s3"] {
        _ = frame(rig, id, uriA, p1)
        settle(rig)
        expect(frame(rig, id, uriA, p1) != nil, "\(id) must be published")
    }
    expect(frame(rig, "s1", uriA, p1) == nil, "s1 must have been evicted")
    expect(frame(rig, "s3", uriA, p1) != nil, "s3 must still have its frame")
}

// MARK: - A11-A15

cases["A11"] = {
    let rig = makeRig()
    var destroysAtHook = -1
    rig.factory.renderHook = { _, _ in
        rig.renderer.releaseResources()
        destroysAtHook = rig.factory.destroyCount
    }
    _ = frame(rig)
    rig.world.exec.advance(0)
    eq(destroysAtHook, 0, "destroy must not run inside the in-flight render")
    expect(frame(rig) == nil, "frame after release must be nil")
    eq(evidence(rig).renderSuccessCount, 0, "success count")
    eq(rig.factory.destroyCount, 1, "destroy count")
    let end = rig.world.events.firstIndex(of: "X.render.end")
    let destroy = rig.world.events.firstIndex(of: "X.destroy")
    expect(end != nil && destroy != nil && end! < destroy!, "destroy must run after render returned: \(rig.world.events)")
}

cases["A12"] = {
    let rig = makeRig()
    prime(rig)
    rig.renderer.releaseResources()
    rig.renderer.releaseResources()
    rig.world.exec.advance(1)
    eq(rig.factory.destroyCount, 1, "destroy count")
    eq(rig.factory.createCount, 1, "create count")
}

cases["A13"] = {
    let rig = makeRig()
    let world = rig.world
    func call(_ body: () -> Void) { world.callerActive = true; body(); world.callerActive = false }
    call { _ = frame(rig, "s1", uriA, p1) }
    world.exec.advance(0)
    call { _ = frame(rig, "s1", uriA, p1) }
    call { _ = frame(rig, "s1", uriA, p2) }
    world.exec.advance(0.18)
    call { rig.renderer.handleMemoryPressure(.warning) }
    call { _ = evidence(rig) }
    call { rig.renderer.handleMemoryPressure(.critical) }
    world.exec.advance(0)
    world.clock.t += 4
    call { rig.renderer.handleMemoryPressure(.normal) }
    call { _ = frame(rig, "s1", uriA, p3) }
    world.exec.advance(1)
    call { rig.renderer.releaseResources() }
    world.exec.advance(1)
    eq(world.violations, [], "backend calls outside the executor or during a caller API call")
    expect(rig.factory.createCount >= 2, "scenario must create at least twice")
    expect(rig.factory.renderCount >= 3, "scenario must render at least three times")
    expect(rig.factory.destroyCount >= 2, "scenario must destroy at least twice")
}

cases["A14"] = {
    let rig = makeRig()
    expect(frame(rig, "", uriA, p1) == nil, "empty source id")
    expect(frame(rig, "s1", "  ", p1) == nil, "blank model uri")
    settle(rig)
    eq(rig.world.exec.scheduledCount, 0, "scheduled work")
    eq(rig.factory.createCount, 0, "create count")
}

cases["A15"] = {
    let rig = makeRig()
    let pose = largePose(utf8Bytes: 262_145)
    eq(pose.utf8.count, 262_145, "fixture size")
    expect(frame(rig, "s1", uriA, pose) == nil, "oversized pose frame")
    settle(rig)
    eq(rig.factory.renderCount, 0, "render count")
    let e = evidence(rig)
    eq(e.status, "failed", "status")
    eq(e.lastFailureCode, "invalid-input", "failure code")
    eq(e.renderAttemptCount, 1, "attempt count")
}

// MARK: - A16-A19

cases["A16"] = {
    let rig = makeRig()
    let e = rig.renderer.evidence(for: [])
    eq(e.status, "not-required", "status")
    eq(e.backend, "none", "backend")
    eq(e.renderedSourceCount, 0, "rendered")
    eq(e.renderMissingCount, 0, "missing")
    eq(e.renderFailureCount, 0, "failure")
}

cases["A17"] = {
    let world = World()
    let emptyResolver = FakeResolver([])
    let renderers = [
        BroadcastLive2DRenderer(resolver: nil, environment: manualEnvironment(world)),
        BroadcastLive2DRenderer(resolver: emptyResolver, environment: manualEnvironment(world))
    ]
    for renderer in renderers {
        expect(!renderer.canRender(modelURI: uriA), "canRender must be false without a factory")
        expect(renderer.frame(sourceID: "s1", modelURI: uriA, poseJSON: p1) == nil, "frame must be nil without a factory")
        world.exec.advance(1)
        let e = renderer.evidence(for: [source()])
        eq(e.backendAvailable, false, "backendAvailable")
        eq(e.status, "unavailable", "status")
        eq(e.backend, "none", "backend")
        eq(e.renderMissingCount, 1, "missing")
        eq(e.renderAttemptCount, 0, "attempt")
    }
}

cases["A18"] = {
    let rig = makeRig()
    prime(rig, "s1", uriA, p1)
    let e = evidence(rig, [source("s1", uriA), source("s2", uriA)])
    eq(e.status, "failed", "status")
    eq(e.renderFailureCount, 1, "failure count")
    eq(e.renderedSourceCount, 1, "rendered")
    eq(e.renderMissingCount, 1, "missing")
}

cases["A19"] = {
    let visible = makeRig()
    visible.factory.visible = 100
    visible.factory.applied = 3
    prime(visible)
    let a = evidence(visible)
    eq(a.renderedPixelCount, 100, "pixel count")
    eq(a.poseAppliedSourceCount, 1, "poseApplied (3 parameters)")
    eq(a.modelLoadedCount, 1, "modelLoaded")
    let none = makeRig()
    none.factory.visible = 100
    none.factory.applied = 0
    prime(none)
    eq(evidence(none).poseAppliedSourceCount, 0, "poseApplied (0 parameters)")
}

// MARK: - A20-A23

cases["A20"] = {
    let rig = makeRig()
    prime(rig, "s1", uriA, p1)
    rig.renderer.handleMemoryPressure(.critical)
    rig.world.exec.advance(0)
    let before = rig.world.exec.scheduledCount
    expect(frame(rig, "s1", uriA, p2) == nil, "frame under critical pressure")
    eq(rig.world.exec.scheduledCount, before, "no new reservation under critical pressure")
    eq(rig.factory.destroyCount, 1, "destroy count")
    let e = evidence(rig)
    eq(e.status, "failed", "status")
    eq(e.renderFailureCount, 1, "failure count")
    eq(e.lastFailureCode, "memory-pressure", "failure code")
}

cases["A21"] = {
    let rig = makeRig()
    prime(rig, "s1", uriA, p1)
    rig.renderer.handleMemoryPressure(.warning)
    _ = frame(rig, "s1", uriA, p2)
    rig.world.exec.advance(0.18)
    eq(rig.factory.destroyCount, 0, "destroy count")
    eq(rig.factory.renderCount, 2, "render count")
    _ = frame(rig, "s1", uriA, p2)
    eq(evidence(rig).status, "ready", "status")
}

cases["A22"] = {
    let rig = makeRig()
    prime(rig, "s1", uriA, p1)
    setClock(rig, 1.0)
    rig.renderer.handleMemoryPressure(.critical)
    rig.world.exec.advance(0)
    rig.renderer.handleMemoryPressure(.normal)
    setClock(rig, 2.0)
    let before = rig.world.exec.scheduledCount
    expect(frame(rig, "s1", uriA, p2) == nil, "frame 1 second after the pressure")
    eq(rig.world.exec.scheduledCount, before, "no reservation 1 second after the pressure")
    setClock(rig, 4.0)
    expect(frame(rig, "s1", uriA, p2) == nil, "frame 3 seconds after the pressure is not published yet")
    expect(rig.world.exec.scheduledCount > before, "reservation 3 seconds after the pressure")
    rig.world.exec.advance(0.18)
    eq(rig.factory.createCount, 2, "create count after resuming")
    expect(frame(rig, "s1", uriA, p2) != nil, "frame after resuming")
    eq(evidence(rig).status, "ready", "status after resuming")
}

cases["A23"] = {
    let low = makeRig()
    low.world.available = 6 * MiB - 1
    _ = frame(low)
    low.world.exec.advance(0)
    eq(low.factory.renderCount, 0, "render count with low memory")
    eq(low.factory.createCount, 0, "create count with low memory")
    let e = evidence(low)
    eq(e.status, "failed", "status with low memory")
    eq(e.lastFailureCode, "memory-pressure", "failure code with low memory")
    eq(e.renderAttemptCount, 0, "attempt count with low memory")

    // 読込済みの状態から残量が下限を割る
    let loaded = makeRig()
    prime(loaded, "s1", uriA, p1)
    loaded.world.available = 6 * MiB - 1
    _ = frame(loaded, "s1", uriA, p2)
    loaded.world.exec.advance(0.18)
    expect(frame(loaded, "s1", uriA, p2) == nil, "frame after the purge must be nil")
    eq(loaded.factory.renderCount, 1, "render count stays 1 after the purge")
    eq(loaded.factory.destroyCount, 1, "destroy count after the purge")
    let purged = evidence(loaded)
    eq(purged.status, "failed", "status after the purge")
    eq(purged.lastFailureCode, "memory-pressure", "failure code after the purge")
    eq(purged.renderAttemptCount, 1, "attempt count stays 1 after the purge")

    let unknown = makeRig()
    unknown.world.available = 0
    prime(unknown)
    eq(evidence(unknown).status, "ready", "status with unknown memory")
}

// MARK: - A24-A26

cases["A24"] = {
    let world = World()
    let x = FakeFactory(name: production, label: "X", world: world)
    let y = FakeFactory(name: "fake-puppet", label: "Y", world: world)
    let resolver = FakeResolver([(".model3.json", x), (".puppet.json", y)])
    let renderer = BroadcastLive2DRenderer(resolver: resolver, environment: manualEnvironment(world))
    let rig = Rig(world: world, factory: x, renderer: renderer)
    prime(rig, "s1", uriA, p1)
    expect(frame(rig, "s1", uriP, p1) == nil, "frame right after the backend switch")
    settle(rig)
    guard let image = frame(rig, "s1", uriP, p1) else { fail("puppet frame must be published") }
    expect(image === y.images[0], "must return the Y image")
    let order = world.events.filter { !$0.hasSuffix(".end") }
    eq(order, ["X.create", "X.render.begin", "X.destroy", "Y.create", "Y.render.begin"], "backend call order")
    eq(evidence(rig, [source("s1", uriP)]).backend, "fake-puppet", "backend name")
}

cases["A25"] = {
    let world = World()
    let factory = FakeFactory(name: production, label: "X", world: world)
    factory.renderHook = { index, _ in
        Thread.sleep(forTimeInterval: 0.002)
        if index == 1 { throw BroadcastLive2DRenderError.invalidInput("first") }
    }
    let renderer = BroadcastLive2DRenderer(resolver: FakeResolver([(".model3.json", factory)]), environment: .live)
    DispatchQueue.concurrentPerform(iterations: 8) { _ in
        for _ in 0..<500 {
            _ = renderer.frame(sourceID: "s1", modelURI: uriA, poseJSON: "{\"v\":\(Int.random(in: 0..<50))}")
            usleep(500)
        }
    }
    let finalPose = #"{"v":"final"}"#
    var published: CGImage?
    let deadline = Date().addingTimeInterval(20)
    while Date() < deadline {
        // 直前の pose の古いフレームも返るため、final pose 用に生成された画像そのものが公開されるまで待つ
        let image = renderer.frame(sourceID: "s1", modelURI: uriA, poseJSON: finalPose)
        if let image, let target = factory.image(forPose: finalPose), image === target { published = image; break }
        usleep(20_000)
    }
    guard let published else { fail("final pose frame was never published") }
    Thread.sleep(forTimeInterval: 0.5)
    let e = renderer.evidence(for: [source()])
    expect(e.renderSuccessCount >= 1, "success count must be at least 1")
    eq(e.renderAttemptCount, e.renderSuccessCount + factory.thrownCount, "attempt == success + failed attempts")
    eq(e.status, "ready", "status")
    let maxInFlight = factory.maxInFlightCount
    expect(maxInFlight <= 1, "backend renders must be serialized (max in flight \(maxInFlight))")
    guard let expected = factory.image(forPose: finalPose) else { fail("final pose was never rendered") }
    expect(published === expected, "published frame must be the final pose's frame")
    guard let again = renderer.frame(sourceID: "s1", modelURI: uriA, poseJSON: finalPose) else { fail("final frame disappeared") }
    expect(again === expected, "final frame must stay published")
}

cases["A26"] = {
    let rig = makeRig()
    rig.factory.renderHook = { index, _ in rig.world.clock.t += index == 1 ? 0.25 : 0.125 }
    prime(rig, "s1", uriA, p1)
    var e = evidence(rig)
    eq(e.lastRenderDurationMs, 250, "last duration after the first render")
    eq(e.maxRenderDurationMs, 250, "max duration after the first render")
    setClock(rig, 1.0)
    _ = frame(rig, "s1", uriA, p2)
    rig.world.exec.advance(0)
    e = evidence(rig)
    eq(e.lastRenderDurationMs, 125, "last duration after the second render")
    eq(e.maxRenderDurationMs, 250, "max duration after the second render")
}

// MARK: - A27-A34

func parsePayload(_ json: String) -> BroadcastLive2DScenePayload? {
    let object = try! JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
    return BroadcastLive2DScenePayload.parse(object)
}

cases["A27"] = {
    let uri = "\"file:///assets/live2d-package-a/A.model3.json\""
    let pose = "\"{\\\"status\\\":\\\"active\\\"}\""
    let poseText = #"{"status":"active"}"#
    // (a) 数値の URI
    expect(parsePayload("{\"modelJsonUri\":42,\"live2dRuntimePoseJson\":\(pose)}") == nil, "(a) numeric uri")
    // (b) true / 空白 / キー無し
    expect(parsePayload("{\"modelJsonUri\":true,\"live2dRuntimePoseJson\":\(pose)}") == nil, "(b) boolean uri")
    expect(parsePayload("{\"modelJsonUri\":\"  \",\"live2dRuntimePoseJson\":\(pose)}") == nil, "(b) blank uri")
    expect(parsePayload("{\"live2dRuntimePoseJson\":\(pose)}") == nil, "(b) missing uri")
    // (c) pose が true
    let c = parsePayload("{\"modelJsonUri\":\(uri),\"live2dRuntimePoseJson\":true}")
    eq(c, BroadcastLive2DScenePayload(modelURI: uriA, poseJSON: ""), "(c) boolean pose")
    // (d) pose が配列 / 辞書 / キー無し
    let d1 = parsePayload("{\"modelJsonUri\":\(uri),\"live2dRuntimePoseJson\":[1,2]}")
    eq(d1, BroadcastLive2DScenePayload(modelURI: uriA, poseJSON: ""), "(d) array pose")
    let d2 = parsePayload("{\"modelJsonUri\":\(uri),\"live2dRuntimePoseJson\":{\"status\":\"active\"}}")
    eq(d2, BroadcastLive2DScenePayload(modelURI: uriA, poseJSON: ""), "(d) dictionary pose")
    let d3 = parsePayload("{\"modelJsonUri\":\(uri)}")
    eq(d3, BroadcastLive2DScenePayload(modelURI: uriA, poseJSON: ""), "(d) missing pose")
    // (e) どちらも文字列
    let e = parsePayload("{\"modelJsonUri\":\(uri),\"live2dRuntimePoseJson\":\(pose)}")
    eq(e, BroadcastLive2DScenePayload(modelURI: uriA, poseJSON: poseText), "(e) both strings")
}

cases["A28"] = {
    for total in [262_143, 262_144] {
        let rig = makeRig()
        let pose = largePose(utf8Bytes: total, emoji: true)
        eq(pose.utf8.count, total, "fixture size")
        _ = frame(rig, "s1", uriA, pose)
        rig.world.exec.advance(0)
        eq(rig.factory.renderCount, 1, "render count at \(total) bytes")
        eq(rig.factory.requests[0].poseJSON, pose, "pose passed to the backend at \(total) bytes")
        eq(evidence(rig).renderSuccessCount, 1, "success count at \(total) bytes")
    }
    let rig = makeRig()
    let pose = largePose(utf8Bytes: 262_145, emoji: true)
    eq(pose.utf8.count, 262_145, "fixture size")
    _ = frame(rig, "s1", uriA, pose)
    settle(rig)
    eq(rig.factory.renderCount, 0, "render count at 262145 bytes")
    let e = evidence(rig)
    eq(e.status, "failed", "status at 262145 bytes")
    eq(e.lastFailureCode, "invalid-input", "failure code at 262145 bytes")
}

cases["A29"] = {
    for id in ["\t\n", "\u{00A0}", "\u{3000}"] {
        let rig = makeRig()
        expect(frame(rig, id, uriA, p1) == nil, "whitespace-only source id returns nil")
        settle(rig)
        eq(rig.world.exec.scheduledCount, 0, "scheduled work for a whitespace-only source id")
        eq(rig.factory.createCount, 0, "create count for a whitespace-only source id")
    }
    let control = makeRig()
    _ = frame(control, "s1", uriA, p1)
    settle(control)
    expect(frame(control, "s1", uriA, p1) != nil, "control source id must render")
}

cases["A30"] = {
    let rig = makeRig()
    rig.factory.renderHook = { index, _ in if index == 2 { throw TestError() } }
    prime(rig, "s1", uriA, p1)
    setClock(rig, 1.0)
    _ = frame(rig, "s1", uriA, p2)
    rig.world.exec.advance(0)
    expect(frame(rig, "s1", uriA, p2) == nil, "frame after an unknown error")
    let e = evidence(rig)
    eq(e.status, "failed", "status")
    eq(e.renderFailureCount, 1, "failure count")
    eq(e.lastFailureCode, "render-failure", "failure code")
    eq(rig.factory.destroyCount, 1, "destroy count")
    setClock(rig, 4.0)
    expect(frame(rig, "s1", uriA, p2) == nil, "retry frame is not published yet")
    rig.world.exec.advance(0.18)
    eq(rig.factory.createCount, 2, "create count after the retry")
    expect(frame(rig, "s1", uriA, p2) != nil, "frame after the retry")
    eq(evidence(rig).status, "ready", "status after the retry")
}

cases["A31"] = {
    for failing in [false, true] {
        let mode = failing ? "(ii) throws" : "(i) succeeds"
        let rig = makeRig()
        var hookCalled = false
        var hookResult: CGImage?
        var returned: [CGImage] = []
        rig.factory.renderHook = { index, _ in
            guard index == 1 else { return }
            hookCalled = true
            hookResult = frame(rig, "s1", uriB, p1)
            if failing { throw BroadcastLive2DRenderError.invalidInput("old model failed") }
        }
        expect(frame(rig, "s1", uriA, p1) == nil, "\(mode): first frame")
        rig.world.exec.advance(0)
        expect(hookCalled, "\(mode): the hook must run")
        expect(hookResult == nil, "\(mode): frame() inside the render hook must return nil without blocking")
        if let image = frame(rig, "s1", uriB, p1) { returned.append(image) }
        eq(returned.count, 0, "\(mode): B frame right after A finished")
        let pending = evidence(rig, [source("s1", uriB)])
        eq(pending.status, "loading", "\(mode): status")
        eq(pending.renderFailureCount, 0, "\(mode): failure count")
        eq(pending.lastFailureCode, "none", "\(mode): failure code")
        eq(pending.renderSuccessCount, 0, "\(mode): success count")
        rig.world.exec.advance(0.18)
        guard let image = frame(rig, "s1", uriB, p1) else { fail("\(mode): B frame must be published") }
        expect(image === rig.factory.images.last!, "\(mode): must be B's image")
        if !failing { expect(image !== rig.factory.images[0], "\(mode): A's image must never be returned") }
        let done = evidence(rig, [source("s1", uriB)])
        eq(done.status, "ready", "\(mode): final status")
        eq(done.renderSuccessCount, 1, "\(mode): final success count")
        eq(done.renderAttemptCount, 2, "\(mode): final attempt count")
    }
}

func waitUntil(_ seconds: TimeInterval, _ condition: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while Date() < deadline {
        if condition() { return true }
        usleep(10_000)
    }
    return condition()
}

cases["A32"] = {
    // (1) 同じ手動 executor を共有する 2 インスタンス
    let world = World()
    let f1 = FakeFactory(name: production, label: "R1", world: world)
    let f2 = FakeFactory(name: production, label: "R2", world: world)
    let r1 = BroadcastLive2DRenderer(resolver: FakeResolver([(".model3.json", f1)]), environment: manualEnvironment(world))
    let r2 = BroadcastLive2DRenderer(resolver: FakeResolver([(".model3.json", f2)]), environment: manualEnvironment(world))
    var destroysAtHook = -1
    var r2Frame: CGImage?
    var hookCalled = false
    f1.renderHook = { _, _ in
        hookCalled = true
        r1.releaseResources()
        destroysAtHook = f1.destroyCount
        r2Frame = r2.frame(sourceID: "s1", modelURI: uriA, poseJSON: p1)
    }
    _ = r1.frame(sourceID: "s1", modelURI: uriA, poseJSON: p1)
    world.exec.advance(1)
    expect(hookCalled, "(1) the hook must run")
    eq(destroysAtHook, 0, "(1) R1.destroy must not have run inside the hook")
    expect(r2Frame == nil, "(1) R2.frame inside the hook must return nil")
    eq(f1.destroyCount, 1, "(1) R1.destroy count")
    func index(_ event: String) -> Int {
        guard let i = world.events.firstIndex(of: event) else { fail("(1) missing event \(event): \(world.events)") }
        return i
    }
    expect(index("R1.create") < index("R1.render.begin"), "(1) R1.create before R1.render")
    expect(index("R1.render.begin") < index("R1.render.end"), "(1) R1.render begin before end")
    expect(index("R1.render.end") < index("R1.destroy"), "(1) R1.destroy after R1.render returned: \(world.events)")
    expect(index("R1.destroy") < index("R2.create"), "(1) R1.destroy before R2.create: \(world.events)")
    expect(index("R2.create") < index("R2.render.begin"), "(1) R2.create before R2.render")

    // (2) .live 環境の 2 インスタンスは同じ描画キューで動く
    let live1 = FakeFactory(name: production, label: "L1", world: World())
    let live2 = FakeFactory(name: production, label: "L2", world: World())
    let a = BroadcastLive2DRenderer(resolver: FakeResolver([(".model3.json", live1)]), environment: .live)
    let b = BroadcastLive2DRenderer(resolver: FakeResolver([(".model3.json", live2)]), environment: .live)
    _ = a.frame(sourceID: "s1", modelURI: uriA, poseJSON: p1)
    expect(waitUntil(10) { a.frame(sourceID: "s1", modelURI: uriA, poseJSON: p1) != nil }, "(2) A must publish a frame")
    a.releaseResources()
    _ = b.frame(sourceID: "s1", modelURI: uriA, poseJSON: p1)
    expect(waitUntil(10) { b.frame(sourceID: "s1", modelURI: uriA, poseJSON: p1) != nil }, "(2) B must publish a frame")
    b.releaseResources()
    expect(waitUntil(10) { live1.destroyCount == 1 && live2.destroyCount == 1 }, "(2) both backends must be destroyed")
    let labels = live1.queueLabels + live2.queueLabels
    expect(labels.count >= 6, "(2) create, render and destroy must be recorded for both instances: \(labels)")
    for label in labels {
        eq(label, "MobileLiveCaster.broadcast.live2d-render", "(2) queue label")
    }
}

cases["A33"] = {
    var previous = -Double.infinity
    for _ in 0..<3 {
        let value = BroadcastLive2DRendererEnvironment.live.now()
        near(value, ProcessInfo.processInfo.systemUptime, 0.05, "live now() vs systemUptime")
        expect(value >= previous, "live now() must not decrease")
        previous = value
        usleep(20_000)
    }
}

cases["A34"] = {
    // (i) 失敗後に時計が戻っても 1 時間待たない
    let failed = makeRig()
    failed.factory.renderHook = { index, _ in if index == 1 { throw BroadcastLive2DRenderError.invalidInput("bad") } }
    setClock(failed, 10_000)
    _ = frame(failed)
    failed.world.exec.advance(0)
    eq(evidence(failed).status, "failed", "(i) status after the failure")
    setClock(failed, 6_400)
    let before = failed.world.exec.scheduledCount
    expect(frame(failed) == nil, "(i) retry frame is not published yet")
    expect(failed.world.exec.scheduledCount > before, "(i) retry must be scheduled immediately")
    let retryDelay = failed.world.exec.delays.last ?? -1
    expect(retryDelay >= 0 && retryDelay <= 0.18 + 0.001, "(i) retry delay must be within [0, 0.18] but was \(retryDelay)")
    eq(evidence(failed).status, "loading", "(i) status after the retry is scheduled")

    // (ii) 描画完了後に時計が戻っても予約遅延は [0, 0.18]
    let rendered = makeRig()
    setClock(rendered, 10_000)
    prime(rendered, "s1", uriA, p1)
    setClock(rendered, 6_400)
    let beforeRender = rendered.world.exec.scheduledCount
    _ = frame(rendered, "s1", uriA, p2)
    expect(rendered.world.exec.scheduledCount > beforeRender, "(ii) next render must be scheduled")
    let delay = rendered.world.exec.delays.last ?? -1
    expect(delay >= 0 && delay <= 0.18 + 0.001, "(ii) delay must be within [0, 0.18] but was \(delay)")

    // (iii) 描画中に時計が戻っても所要時間は 0 に切り上げ、最大値は減らない
    let rolled = makeRig()
    rolled.factory.renderHook = { index, _ in rolled.world.clock.t += index == 1 ? 0.020 : -5 }
    prime(rolled, "s1", uriA, p1)
    eq(evidence(rolled).maxRenderDurationMs, 20, "(iii) max after the first render")
    setClock(rolled, 0.25)
    _ = frame(rolled, "s1", uriA, p2)
    rolled.world.exec.advance(0)
    let e = evidence(rolled)
    eq(e.lastRenderDurationMs, 0, "(iii) last duration after the clock moved back")
    eq(e.maxRenderDurationMs, 20, "(iii) max duration must not decrease")
}

// MARK: - 実行

guard CommandLine.arguments.count > 1, let run = cases[CommandLine.arguments[1]] else {
    fail("unknown case \(CommandLine.arguments.dropFirst())")
}
run()
print("OK \(CommandLine.arguments[1])")
`;
