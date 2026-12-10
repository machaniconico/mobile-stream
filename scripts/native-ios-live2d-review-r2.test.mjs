// D-PR5a 2 回目のレビューで割れた指摘 3 件の再現テスト R2-1〜R2-3(通れば指摘は再現せず、落ちれば実在)。
// 指摘の壊れる入力をそのまま 1 ケースずつにしたもの。実物の Extension Sources を Mac Catalyst 向け
// (arm64-apple-ios15.1-macabi)に 1 回だけビルドし、ケースごとに引数で実行する(ビルド手順は sdkless-composition と同じ)。
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const swiftSdk = process.platform === "darwin"
  ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
  : null;
const hasSwiftToolchain = swiftSdk?.status === 0
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;

const pbxprojPath = "ios/MobileLiveCaster.xcodeproj/project.pbxproj";
const arch = process.arch === "arm64" ? "arm64" : "x86_64";

const vrmBridgeStub = String.raw`#import "BroadcastVrmRendererBridge.h"
@implementation BroadcastVrmRendererResult
- (CGImageRef)image { return NULL; }
- (BOOL)modelLoaded { return NO; }
- (NSInteger)appliedBoneCount { return 0; }
- (NSInteger)appliedExpressionCount { return 0; }
- (BOOL)productionCompatible { return NO; }
@end
@implementation BroadcastVrmRendererBridge
- (BroadcastVrmRendererResult *)renderModelAtURL:(NSURL *)u poseJSON:(NSString *)p error:(NSError **)e { if (e) *e = [NSError errorWithDomain:@"stub" code:1 userInfo:nil]; return nil; }
- (void)releaseResources {}
@end
`;

const cases = [
  ["R2-1", "memoryPressureHandlerReenteringMonitorDoesNotDeadlockRegistration"],
  ["R2-2", "evidenceMessageDropsNoAttemptClauseAfterFailedAttempt"],
  ["R2-3", "overlayIsNeverBothAppliedAndSkipped"]
];

function extensionSwiftNames(pbxproj) {
  const phases = [...pbxproj.matchAll(/\/\* Sources \*\/ = \{\s*isa = PBXSourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/gu)];
  const extension = phases.find((phase) => phase[1].includes("SampleHandler.swift in Sources"));
  if (!extension) throw new Error("Extension Sources build phase (containing SampleHandler.swift) not found in project.pbxproj");
  return [...extension[1].matchAll(/([A-Za-z0-9_+-]+\.swift) in Sources/gu)].map((match) => match[1]);
}

function bridgingHeader(pbxproj) {
  const match = pbxproj.match(/SWIFT_OBJC_BRIDGING_HEADER = ([^;]+);/u);
  if (!match) throw new Error("SWIFT_OBJC_BRIDGING_HEADER not found in project.pbxproj");
  return match[1].trim().replace(/^"|"$/gu, "");
}

function walk(directory, names = new Map()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "Pods" || entry.name === "build" || entry.name === "DerivedData") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path, names);
    else if (!names.has(entry.name)) names.set(entry.name, path);
  }
  return names;
}

function buildCatalyst(directory) {
  const pbxproj = readFileSync(pbxprojPath, "utf8");
  const byName = walk("ios");
  const swiftFiles = extensionSwiftNames(pbxproj).map((name) => {
    const path = byName.get(name);
    if (!path) throw new Error(`project.pbxproj lists ${name} but no such file exists under ios/`);
    return resolve(path);
  });
  const header = resolve("ios", bridgingHeader(pbxproj));
  const sdk = swiftSdk.stdout.trim();
  const target = `${arch}-apple-ios15.1-macabi`;
  const catalystFrameworks = `${sdk}/System/iOSSupport/System/Library/Frameworks`;
  const stub = join(directory, "vrm-stub.m");
  const stubObject = join(directory, "vrm-stub.o");
  writeFileSync(stub, vrmBridgeStub);
  const clang = spawnSync("xcrun", [
    "--sdk", "macosx", "clang", "-target", target, "-isysroot", sdk, "-iframework", catalystFrameworks,
    "-I", resolve(header, ".."), "-x", "objective-c", "-c", stub, "-o", stubObject
  ], { encoding: "utf8" });
  if (clang.status !== 0) throw new Error(`clang failed for ${stub}:\n${clang.stderr}`);
  const objects = [stubObject];
  const live2dBridge = byName.get("BroadcastLive2DCubismBridge.mm");
  if (live2dBridge) {
    const bridgeObject = join(directory, "live2d-bridge.o");
    const bridgeClang = spawnSync("xcrun", [
      "--sdk", "macosx", "clang", "-target", target, "-isysroot", sdk, "-iframework", catalystFrameworks,
      "-I", resolve(header, ".."), "-x", "objective-c++", "-fobjc-arc", "-c", resolve(live2dBridge), "-o", bridgeObject
    ], { encoding: "utf8" });
    if (bridgeClang.status !== 0) throw new Error(`clang failed for ${live2dBridge}:\n${bridgeClang.stderr}`);
    objects.push(bridgeObject);
  }
  // トップレベルのコードは main.swift という名前のファイルにだけ書ける
  mkdirSync(join(directory, "main"), { recursive: true });
  const mainPath = join(directory, "main", "main.swift");
  writeFileSync(mainPath, harness);
  const executable = join(directory, "review-r2");
  const build = spawnSync("xcrun", [
    "--sdk", "macosx", "swiftc", "-target", target, "-sdk", sdk,
    "-F", catalystFrameworks, "-I", `${sdk}/System/iOSSupport/usr/lib/swift`,
    "-import-objc-header", header, ...swiftFiles, mainPath, ...objects, "-o", executable
  ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (build.status !== 0) throw new Error(`swiftc failed:\n${build.stderr}`);
  return executable;
}

describe.skipIf(!hasSwiftToolchain)("iOS Live2D D-PR5a review round 2 (Mac Catalyst)", () => {
  let directory;
  let built;

  // 1 回だけビルドし、失敗はすべてのケースへ同じエラーとして返す
  function build() {
    if (built) {
      if (built.error) throw built.error;
      return built.executable;
    }
    try {
      directory = mkdtempSync(join(tmpdir(), "mlc-live2d-review-r2-"));
      built = { executable: buildCatalyst(directory) };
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
    }, 600_000);
  }
});

const harness = String.raw`
import CoreGraphics
import CoreMedia
import CoreVideo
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

let MiB: UInt64 = 1024 * 1024
let side = 64
let modelURI = "file:///x/A.model3.json"
let poseText = #"{"status":"active"}"#

func solidImage(_ width: Int, _ height: Int, green: CGFloat) -> CGImage {
    let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.setFillColor(red: 0, green: green, blue: 0, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()!
}

func makeSample() -> CMSampleBuffer {
    var pixelBuffer: CVPixelBuffer?
    CVPixelBufferCreate(nil, side, side, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pixelBuffer)
    let buffer = pixelBuffer!
    CVPixelBufferLockBaseAddress(buffer, [])
    let base = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
    let rowBytes = CVPixelBufferGetBytesPerRow(buffer)
    for y in 0..<side {
        for x in 0..<side {
            let p = base + y * rowBytes + x * 4
            p[0] = UInt8(x & 255); p[1] = UInt8(y & 255); p[2] = 77; p[3] = 255
        }
    }
    CVPixelBufferUnlockBaseAddress(buffer, [])
    var format: CMVideoFormatDescription?
    CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: buffer, formatDescriptionOut: &format)
    var timing = CMSampleTimingInfo(
        duration: CMTime(value: 1, timescale: 30), presentationTimeStamp: CMTime(value: 123, timescale: 30), decodeTimeStamp: .invalid
    )
    var sample: CMSampleBuffer?
    CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: buffer, formatDescription: format!, sampleTiming: &timing, sampleBufferOut: &sample)
    return sample!
}

func graphJSON(_ nodes: [[String: Any]]) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: nodes, options: [.sortedKeys]), encoding: .utf8)!
}

// MARK: - 手動 executor と fake

final class Exec {
    var now: TimeInterval = 0
    var queue: [() -> Void] = []
    var scheduledCount = 0
    func schedule(_ work: @escaping () -> Void) { scheduledCount += 1; queue.append(work) }
    func drain() { while !queue.isEmpty { queue.removeFirst()() } }
}

final class Factory: BroadcastLive2DRenderBackendFactory {
    let backendName: String
    let label: String
    let green: CGFloat
    var images: [CGImage] = []
    var log: (String) -> Void
    init(name: String, label: String, green: CGFloat, log: @escaping (String) -> Void) {
        backendName = name; self.label = label; self.green = green; self.log = log
    }
    func create() throws -> BroadcastLive2DRenderBackend { log("\(label).create"); return Backend(self) }
}
final class Backend: BroadcastLive2DRenderBackend {
    let factory: Factory
    init(_ factory: Factory) { self.factory = factory }
    func render(_ request: BroadcastLive2DRenderRequest) throws -> BroadcastLive2DRenderOutcome {
        factory.log("\(factory.label).render")
        let image = solidImage(request.width, request.height, green: factory.green)
        factory.images.append(image)
        return BroadcastLive2DRenderOutcome(image: image, visiblePixelCount: request.width * request.height, appliedParameterCount: 3)
    }
    func destroy() { factory.log("\(factory.label).destroy") }
}
final class Resolver: BroadcastLive2DBackendResolving {
    var factory: BroadcastLive2DRenderBackendFactory
    init(_ factory: BroadcastLive2DRenderBackendFactory) { self.factory = factory }
    func factory(forModelURI modelURI: String) -> BroadcastLive2DRenderBackendFactory? { factory }
}
// 1 回目の問い合わせだけ factory を返し、2 回目以降は nil を返す
final class FlakyResolver: BroadcastLive2DBackendResolving {
    let factory: BroadcastLive2DRenderBackendFactory
    var lookups = 0
    init(_ factory: BroadcastLive2DRenderBackendFactory) { self.factory = factory }
    func factory(forModelURI modelURI: String) -> BroadcastLive2DRenderBackendFactory? {
        lookups += 1
        return lookups == 1 ? factory : nil
    }
}
struct RenderBoom: Error {}
final class ThrowingFactory: BroadcastLive2DRenderBackendFactory {
    let backendName = "fake-puppet"
    func create() throws -> BroadcastLive2DRenderBackend { ThrowingBackend() }
}
final class ThrowingBackend: BroadcastLive2DRenderBackend {
    func render(_ request: BroadcastLive2DRenderRequest) throws -> BroadcastLive2DRenderOutcome { throw RenderBoom() }
    func destroy() {}
}

func environment(_ exec: Exec, available: UInt64 = 0) -> BroadcastLive2DRendererEnvironment {
    BroadcastLive2DRendererEnvironment(
        now: { exec.now },
        executeAfter: { _, work in exec.schedule(work) },
        availableMemoryBytes: { available }
    )
}

let availableSdk = BroadcastLive2DSdkStatus.normalized(
    compiledWithSdk: true, coreVersion: 5_000_000, fingerprint: String(repeating: "a", count: 64),
    mode: "release", releaseTrustVerified: true
)

var cases: [String: () -> Void] = [:]

// MARK: - R2-1 登録時に同期で呼ばれるハンドラが monitor に再入しても登録が戻る

cases["R2-1"] = {
    let monitor = BroadcastDeviceResourceMonitor.shared
    let done = DispatchSemaphore(value: 0)
    Thread.detachNewThread {
        monitor.setLive2DMemoryPressureHandler { _ in monitor.setLive2DMemoryPressureHandler(nil) }
        done.signal()
    }
    if done.wait(timeout: .now() + 5) == .timedOut {
        fail("setLive2DMemoryPressureHandler did not return within 5s: deadlock re-entering memoryPressureLock from the handler")
    }
    monitor.setLive2DMemoryPressureHandler(nil)
}

// MARK: - R2-2 描画を試みた後に「描画を試みていない」と言わない

cases["R2-2"] = {
    let exec = Exec()
    let renderer = BroadcastLive2DRenderer(resolver: Resolver(ThrowingFactory()), environment: environment(exec))
    let center: [String: Any] = ["x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5, "opacity": 1]
    let graph = graphJSON([
        ["id": "scr", "kind": "screen", "order": 0],
        ["id": "l2d", "kind": "live2d", "order": 1, "transform": center,
         "payload": ["modelJsonUri": modelURI, "live2dRuntimePoseJson": poseText]]
    ])
    let compositor = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graph, live2dRenderer: renderer)
    let input = makeSample()
    _ = compositor.compose(input)
    exec.drain()
    _ = compositor.compose(input)
    let summary = compositor.summary.live2dPoseSummary
    expect(summary.renderAttemptCount >= 1, "precondition: the throwing render must be recorded as an attempt (attempts \(summary.renderAttemptCount))")
    guard let message = summary.evidenceMessage else { fail("evidenceMessage must exist") }
    expect(!message.contains("no native Live2D render pass attempted"), "message contradicts attempts \(summary.renderAttemptCount): \(message)")
}

// MARK: - R2-3 同じ overlay が「描画対象」と「skip」の両方に入らない

cases["R2-3"] = {
    let exec = Exec()
    let factory = Factory(name: "fake-puppet", label: "X", green: 1) { _ in }
    let resolver = FlakyResolver(factory)
    let renderer = BroadcastLive2DRenderer(resolver: resolver, environment: environment(exec))
    let graph = graphJSON([
        ["id": "scr", "kind": "screen", "order": 0],
        ["id": "l2d", "kind": "live2d", "order": 1,
         "payload": ["modelJsonUri": modelURI, "live2dRuntimePoseJson": poseText]]
    ])
    let compositor = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graph, live2dRenderer: renderer)
    let summary = compositor.summary
    let applied = summary.appliedKinds.contains("live2d")
    let skipped = summary.skippedKinds.contains("live2d")
    expect(!(applied && skipped), "live2d is both applied (\(summary.appliedKinds)) and skipped (\(summary.skippedKinds)) after \(resolver.lookups) resolver lookups")
}

guard CommandLine.arguments.count > 1, let run = cases[CommandLine.arguments[1]] else {
    fail("unknown case \(CommandLine.arguments.dropFirst())")
}
run()
print("OK \(CommandLine.arguments[1])")
`;
