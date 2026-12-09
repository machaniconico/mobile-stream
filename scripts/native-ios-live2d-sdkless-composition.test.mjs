// D-PR5a 受け入れテスト S1-S4(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S6b の表 S)。
// 実装より先に書いた Red のテスト。実物の BroadcastSceneCompositor を Mac Catalyst 向け(arm64-apple-ios15.1-macabi)に
// ビルドして実行する(手順は追補の実測プローブと同じ)。候補版(作業ツリー)と、S2 の基準版(git の d281986)を 1 回ずつビルドする。
//
// 仮定したこと(spec に明記が無く、文言から最小の形を決めた物):
//  - ビルドする Swift は、それぞれの版の project.pbxproj の Extension Sources(SampleHandler.swift を含む Sources フェーズ)にある .swift 全部。
//    ファイルは名前で ios/ 以下から探す(候補版は作業ツリーを走査するので未追跡のファイルも対象。基準版は git ls-tree)。
//  - bridging header は pbxproj の SWIFT_OBJC_BRIDGING_HEADER の値。VRM bridge の ObjC スタブはテスト側が作る。
//    ios/MobileLiveCasterBroadcastUpload/BroadcastLive2DCubismBridge.mm があればスタブにせず、そのままコンパイルする。
//  - S3/S4 の fake は BroadcastLive2DRenderBackend* プロトコルを実装し、BroadcastLive2DRenderer(resolver:environment:) に
//    手動 executor 付きの BroadcastLive2DRendererEnvironment を渡して、合成器の live2dRenderer: に注入する。
//    S3/S4 の「executor を消化」は、予約済みのクロージャを期限に関係なく全部実行すること。
//  - S4 の live2d ノードは transform = {x: 0.25, y: 0.25, width: 0.5, height: 0.5, opacity: 1}(キャンバス中央 50%)。
//    fake の backend 名は "fake-puppet"(本番名ではない物)。
//  - S2 の「asDictionary() の値の比較」は JSON 化した値の深い比較(JSON にできない値は文字列化)。
//  - 候補版のハーネスは S1/S3/S4 と S2 を 1 本にまとめて 1 回だけビルドする(S3/S4 が新しい型を使うので、実装が無い間は全ケースがビルドで失敗する)。
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const swiftSdk = process.platform === "darwin"
  ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
  : null;
const hasSwiftToolchain = swiftSdk?.status === 0
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;

const baselineCommit = "d281986";
const pbxprojPath = "ios/MobileLiveCaster.xcodeproj/project.pbxproj";
const live2dBridgeSource = "ios/MobileLiveCasterBroadcastUpload/BroadcastLive2DCubismBridge.mm";
const arch = process.arch === "arm64" ? "arm64" : "x86_64";
const expectedAddedKeys = {
  live2dRenderCoalescedRequestCount: 0,
  live2dLastRenderDurationMs: 0,
  live2dMaxRenderDurationMs: 0,
  live2dLastRenderFailureCode: "none"
};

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

function git(args, options = {}) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...options });
}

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

// 作業ツリーの ios/ を名前で引ける形にし、ビルド入力を返す
function candidateInputs() {
  const pbxproj = readFileSync(pbxprojPath, "utf8");
  const byName = walk("ios");
  const swiftFiles = extensionSwiftNames(pbxproj).map((name) => {
    const path = byName.get(name);
    if (!path) throw new Error(`project.pbxproj lists ${name} but no such file exists under ios/`);
    return resolve(path);
  });
  return { swiftFiles, header: resolve("ios", bridgingHeader(pbxproj)) };
}

// 基準コミットの ios/ を directory に書き出し、ビルド入力を返す。到達できなければ失敗する(skip しない)
function baselineInputs(directory) {
  try {
    git(["cat-file", "-e", `${baselineCommit}^{commit}`], { stdio: "pipe" });
  } catch {
    throw new Error(`Baseline commit ${baselineCommit} is not reachable. CI must check out full history (fetch-depth: 0).`);
  }
  const pbxproj = git(["show", `${baselineCommit}:${pbxprojPath}`]);
  const paths = git(["ls-tree", "-r", "--name-only", baselineCommit, "ios"]).split("\n").filter(Boolean)
    .filter((path) => !path.startsWith("ios/Pods/"));
  const byName = new Map();
  for (const path of paths) if (!byName.has(basename(path))) byName.set(basename(path), path);
  const write = (path) => {
    const target = join(directory, path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, execFileSync("git", ["show", `${baselineCommit}:${path}`], { maxBuffer: 256 * 1024 * 1024 }));
    return target;
  };
  const swiftFiles = extensionSwiftNames(pbxproj).map((name) => {
    const path = byName.get(name);
    if (!path) throw new Error(`Baseline project.pbxproj lists ${name} but ${baselineCommit} has no such file`);
    return write(path);
  });
  const headerRelative = `ios/${bridgingHeader(pbxproj)}`;
  return { swiftFiles, header: write(headerRelative) };
}

function buildCatalyst({ directory, name, swiftFiles, header, main, live2dBridge }) {
  const sdk = swiftSdk.stdout.trim();
  const target = `${arch}-apple-ios15.1-macabi`;
  const catalystFrameworks = `${sdk}/System/iOSSupport/System/Library/Frameworks`;
  const headerDirectory = resolve(header, "..");
  const objects = [];
  const compile = (source, output, language) => {
    const result = spawnSync("xcrun", [
      "--sdk", "macosx", "clang", "-target", target, "-isysroot", sdk, "-iframework", catalystFrameworks,
      "-I", headerDirectory, "-x", language, "-c", source, "-o", output
    ], { encoding: "utf8" });
    if (result.status !== 0) throw new Error(`clang failed for ${source}:\n${result.stderr}`);
    objects.push(output);
  };
  const stub = join(directory, `${name}-vrm-stub.m`);
  writeFileSync(stub, vrmBridgeStub);
  compile(stub, join(directory, `${name}-vrm-stub.o`), "objective-c");
  if (live2dBridge) compile(live2dBridge, join(directory, `${name}-live2d-bridge.o`), "objective-c++");
  // トップレベルのコードは main.swift という名前のファイルにだけ書ける
  mkdirSync(join(directory, `${name}-main`), { recursive: true });
  const mainPath = join(directory, `${name}-main`, "main.swift");
  writeFileSync(mainPath, main);
  const executable = join(directory, name);
  const build = spawnSync("xcrun", [
    "--sdk", "macosx", "swiftc", "-target", target, "-sdk", sdk,
    "-F", catalystFrameworks, "-I", `${sdk}/System/iOSSupport/usr/lib/swift`,
    "-import-objc-header", header, ...swiftFiles, mainPath, ...objects, "-o", executable
  ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (build.status !== 0) throw new Error(`swiftc (${name}) failed:\n${build.stderr}`);
  return executable;
}

function runHarness(executable, argument) {
  const result = spawnSync(executable, [argument], { encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${argument} failed (status ${result.status}, signal ${result.signal})\n${result.stderr}`);
  return result.stdout;
}

describe.skipIf(!hasSwiftToolchain)("iOS Live2D SDK-less composition (Mac Catalyst)", () => {
  let directory;
  let built;

  // 基準版と候補版を 1 回だけビルドし、失敗はすべてのケースへ同じエラーとして返す(ケースごとに Red として数えるため)
  function build() {
    if (built) {
      if (built.error) throw built.error;
      return built;
    }
    try {
      directory = mkdtempSync(join(tmpdir(), "mlc-live2d-sdkless-"));
      const base = baselineInputs(join(directory, "baseline-tree"));
      const baseline = buildCatalyst({ directory, name: "baseline", ...base, main: commonHarness + dispatcher });
      const current = candidateInputs();
      const candidate = buildCatalyst({
        directory,
        name: "candidate",
        ...current,
        main: commonHarness + candidateHarness + dispatcher,
        live2dBridge: existsSync(live2dBridgeSource) ? resolve(live2dBridgeSource) : null
      });
      built = { baseline, candidate };
    } catch (error) {
      built = { error };
      throw error;
    }
    return built;
  }

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it("S1 sdklessLive2DNodeContributesNoBytes", () => {
    expect(runHarness(build().candidate, "S1").trim()).toBe("OK S1");
  }, 600_000);

  it("S2 sdklessCompositionMatchesBaselineByteForByte", () => {
    const before = JSON.parse(runHarness(build().baseline, "S2"));
    const after = JSON.parse(runHarness(build().candidate, "S2"));
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    for (const path of Object.keys(before)) {
      for (const compositor of Object.keys(before[path])) {
        const label = `${path}/${compositor}`;
        const was = before[path][compositor];
        const now = after[path]?.[compositor];
        expect(now, `${label} exists in the candidate`).toBeDefined();
        expect(now.frames, `${label} output frames (bytes and PTS)`).toEqual(was.frames);
        expect(now.skippedKinds, `${label} skippedKinds`).toEqual(was.skippedKinds);
        for (const [key, value] of Object.entries(was.dictionary)) {
          expect(now.dictionary[key], `${label} asDictionary()[${key}]`).toEqual(value);
        }
        const added = Object.fromEntries(Object.entries(now.dictionary).filter(([key]) => !(key in was.dictionary)));
        expect(added, `${label} keys only the candidate has`).toEqual(expectedAddedKeys);
      }
    }
  }, 600_000);

  it("S3 compositorRejectsNonStringLive2DPayload", () => {
    expect(runHarness(build().candidate, "S3").trim()).toBe("OK S3");
  }, 600_000);

  it("S4 fakeBackendPixelsAreCompositedButNeverReady", () => {
    expect(runHarness(build().candidate, "S4").trim()).toBe("OK S4");
  }, 600_000);
});

// 基準版と候補版の両方でビルドできる共通部分(基準版に無い API は使わない)
const commonHarness = String.raw`
import CoreGraphics
import CoreMedia
import CoreVideo
import CryptoKit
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

let side = 64

func makeSample(_ index: Int) -> CMSampleBuffer {
    var pixelBuffer: CVPixelBuffer?
    CVPixelBufferCreate(nil, side, side, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pixelBuffer)
    let buffer = pixelBuffer!
    CVPixelBufferLockBaseAddress(buffer, [])
    let base = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
    let rowBytes = CVPixelBufferGetBytesPerRow(buffer)
    for y in 0..<side {
        for x in 0..<side {
            let p = base + y * rowBytes + x * 4
            p[0] = UInt8((x + index * 7) & 255)
            p[1] = UInt8((y + index * 3) & 255)
            p[2] = 77
            p[3] = 255
        }
    }
    CVPixelBufferUnlockBaseAddress(buffer, [])
    var format: CMVideoFormatDescription?
    CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: buffer, formatDescriptionOut: &format)
    var timing = CMSampleTimingInfo(
        duration: CMTime(value: 1, timescale: 30),
        presentationTimeStamp: CMTime(value: CMTimeValue(123 + index), timescale: 30),
        decodeTimeStamp: .invalid
    )
    var sample: CMSampleBuffer?
    CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: buffer, formatDescription: format!, sampleTiming: &timing, sampleBufferOut: &sample)
    return sample!
}

func pixelHash(_ sample: CMSampleBuffer) -> String {
    let buffer = CMSampleBufferGetImageBuffer(sample)!
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer), rowBytes = CVPixelBufferGetBytesPerRow(buffer)
    let base = CVPixelBufferGetBaseAddress(buffer)!
    var hasher = SHA256()
    for y in 0..<height { hasher.update(bufferPointer: UnsafeRawBufferPointer(start: base + y * rowBytes, count: width * 4)) }
    return "\(width)x\(height) " + hasher.finalize().map { String(format: "%02x", $0) }.joined()
}

// BGRA の 1 画素
func pixel(_ sample: CMSampleBuffer, _ x: Int, _ y: Int) -> [Int] {
    let buffer = CMSampleBufferGetImageBuffer(sample)!
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    let base = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
    let p = base + y * CVPixelBufferGetBytesPerRow(buffer) + x * 4
    return [Int(p[0]), Int(p[1]), Int(p[2]), Int(p[3])]
}

func ptsValue(_ sample: CMSampleBuffer) -> Int64 { Int64(CMSampleBufferGetPresentationTimeStamp(sample).value) }

let modelURI = "file:///x/A.model3.json"
let poseText = #"{"status":"active"}"#
let screenNode: [String: Any] = ["id": "scr", "kind": "screen", "order": 0]
let solidNode: [String: Any] = [
    "id": "sol", "kind": "solid", "order": 2,
    "transform": ["x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5, "opacity": 1],
    "payload": ["color": "#ff0000"]
]
func live2dNode(modelJsonUri: Any? = modelURI, pose: Any? = poseText, transform: [String: Any]? = nil) -> [String: Any] {
    var payload: [String: Any] = [:]
    if let modelJsonUri { payload["modelJsonUri"] = modelJsonUri }
    if let pose { payload["live2dRuntimePoseJson"] = pose }
    var node: [String: Any] = ["id": "l2d", "kind": "live2d", "order": 1, "payload": payload]
    if let transform { node["transform"] = transform }
    return node
}
func graphJSON(_ nodes: [[String: Any]]) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: nodes, options: [.sortedKeys]), encoding: .utf8)!
}
let graphP = graphJSON([screenNode, live2dNode()])
let graphP0 = graphJSON([screenNode])
let graphQ = graphJSON([screenNode, live2dNode(), solidNode])
let graphQ0 = graphJSON([screenNode, solidNode])

// JSON にできる形へ(JSON にできない値は文字列化)
func sanitize(_ value: Any) -> Any {
    if let dictionary = value as? [String: Any] { return dictionary.mapValues(sanitize) }
    if let array = value as? [Any] { return array.map(sanitize) }
    if let string = value as? String { return string }
    if let number = value as? NSNumber {
        if CFGetTypeID(number) == CFBooleanGetTypeID() { return number.boolValue }
        if number.doubleValue.isFinite { return number }
        return String(describing: number)
    }
    if value is NSNull { return value }
    return String(describing: value)
}

func compositionRecord(_ compositor: BroadcastSceneCompositor, _ inputs: [CMSampleBuffer], _ order: [Int]) -> [[String: Any]] {
    order.map { index in
        let output = compositor.compose(inputs[index])
        return ["hash": pixelHash(output), "pts": ptsValue(output)]
    }
}
func summaryRecord(_ compositor: BroadcastSceneCompositor, frames: [[String: Any]]) -> [String: Any] {
    let summary = compositor.summary
    return ["frames": frames, "skippedKinds": summary.skippedKinds, "dictionary": sanitize(summary.asDictionary())]
}

let inputs = (0..<3).map(makeSample)
var cases: [String: () -> Void] = [:]

// 3 経路: 開始 / 更新(同じプールで合成器を作り直す) / 遷移(同じプールで 2 つを交互に)
cases["S2"] = {
    var report: [String: [String: Any]] = [:]

    let startP = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graphP)
    let startPFrames = compositionRecord(startP, inputs, [0, 1, 2])
    let startQ = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graphQ)
    let startQFrames = compositionRecord(startQ, inputs, [0, 1, 2])
    report["start"] = ["P": summaryRecord(startP, frames: startPFrames), "Q": summaryRecord(startQ, frames: startQFrames)]

    let updatePool = BroadcastPixelBufferPool(width: side, height: side)
    let updateP = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graphP, pixelBufferPool: updatePool)
    let updatePFrames = compositionRecord(updateP, inputs, [0, 1, 2])
    let updateQ = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graphQ, pixelBufferPool: updatePool)
    let updateQFrames = compositionRecord(updateQ, inputs, [0, 1, 2])
    report["update"] = ["P": summaryRecord(updateP, frames: updatePFrames), "Q": summaryRecord(updateQ, frames: updateQFrames)]

    let transitionPool = BroadcastPixelBufferPool(width: side, height: side)
    let transitionP = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graphP, pixelBufferPool: transitionPool)
    let transitionQ = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graphQ, pixelBufferPool: transitionPool)
    var transitionPFrames: [[String: Any]] = []
    var transitionQFrames: [[String: Any]] = []
    for index in 0..<3 {
        transitionPFrames += compositionRecord(transitionP, inputs, [index])
        transitionQFrames += compositionRecord(transitionQ, inputs, [index])
    }
    report["transition"] = [
        "P": summaryRecord(transitionP, frames: transitionPFrames),
        "Q": summaryRecord(transitionQ, frames: transitionQFrames)
    ]

    let data = try! JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
}
`;

// 候補版だけで使う部分(live2dRenderer: を持つ合成器と、新しい型)
const candidateHarness = String.raw`
// MARK: - S1

cases["S1"] = {
    let pairs: [(String, String, String, Bool)] = [("P", graphP, graphP0, true), ("Q", graphQ, graphQ0, false)]
    for (name, graph, plainGraph, returnsInput) in pairs {
        let withLive2D = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graph)
        let without = BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: plainGraph)
        for (index, input) in inputs.enumerated() {
            let a = withLive2D.compose(input)
            let b = without.compose(input)
            eq(pixelHash(a), pixelHash(b), "\(name) frame \(index): output bytes with and without the live2d node")
            eq(ptsValue(a), ptsValue(input), "\(name) frame \(index): PTS")
            if returnsInput { expect(a === input, "\(name) frame \(index): must return the input CMSampleBuffer object") }
        }
        let summary = withLive2D.summary
        eq(summary.skippedKinds, ["live2d"], "\(name) skippedKinds")
        let dictionary = summary.asDictionary()
        eq(dictionary["live2dRendererStatus"] as? String, "unavailable", "\(name) live2dRendererStatus")
        eq(dictionary["live2dRendererBackend"] as? String, "none", "\(name) live2dRendererBackend")
        eq(dictionary["live2dRenderMissingCount"] as? Int, 1, "\(name) live2dRenderMissingCount")
        eq(dictionary["live2dRenderAttemptCount"] as? Int, 0, "\(name) live2dRenderAttemptCount")
    }
}

// MARK: - S3 / S4 の fake

final class ManualExecutor {
    var queue: [() -> Void] = []
    func schedule(_ work: @escaping () -> Void) { queue.append(work) }
    func drain() {
        while !queue.isEmpty { queue.removeFirst()() }
    }
}

func solidImage(_ width: Int, _ height: Int, red: CGFloat, green: CGFloat, blue: CGFloat) -> CGImage {
    let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()!
}

final class SFactory: BroadcastLive2DRenderBackendFactory {
    let backendName: String
    var createCount = 0
    var requests: [BroadcastLive2DRenderRequest] = []
    init(name: String) { backendName = name }
    func create() throws -> BroadcastLive2DRenderBackend { createCount += 1; return SBackend(self) }
}
final class SBackend: BroadcastLive2DRenderBackend {
    let factory: SFactory
    init(_ factory: SFactory) { self.factory = factory }
    func render(_ request: BroadcastLive2DRenderRequest) throws -> BroadcastLive2DRenderOutcome {
        factory.requests.append(request)
        return BroadcastLive2DRenderOutcome(
            image: solidImage(request.width, request.height, red: 0, green: 1, blue: 0),
            visiblePixelCount: request.width * request.height,
            appliedParameterCount: 3
        )
    }
    func destroy() {}
}
final class SResolver: BroadcastLive2DBackendResolving {
    let factory: SFactory
    init(_ factory: SFactory) { self.factory = factory }
    func factory(forModelURI modelURI: String) -> BroadcastLive2DRenderBackendFactory? { factory }
}

func injectedCompositor(graph: String, factory: SFactory, executor: ManualExecutor) -> BroadcastSceneCompositor {
    let environment = BroadcastLive2DRendererEnvironment(
        now: { 0 },
        executeAfter: { _, work in executor.schedule(work) },
        availableMemoryBytes: { 0 }
    )
    let renderer = BroadcastLive2DRenderer(resolver: SResolver(factory), environment: environment)
    return BroadcastSceneCompositor(width: side, height: side, renderGraphJSON: graph, live2dRenderer: renderer)
}

// MARK: - S3

cases["S3"] = {
    // (a) modelJsonUri が数値
    do {
        let factory = SFactory(name: "fake-puppet")
        let executor = ManualExecutor()
        let compositor = injectedCompositor(graph: graphJSON([screenNode, live2dNode(modelJsonUri: 42)]), factory: factory, executor: executor)
        _ = compositor.compose(inputs[0])
        executor.drain()
        eq(compositor.summary.skippedKinds, ["live2d"], "(a) skippedKinds")
        eq(factory.createCount, 0, "(a) create count")
    }
    // (b) URI は正しく、pose が真偽値
    do {
        let factory = SFactory(name: "fake-puppet")
        let executor = ManualExecutor()
        let compositor = injectedCompositor(graph: graphJSON([screenNode, live2dNode(pose: true)]), factory: factory, executor: executor)
        _ = compositor.compose(inputs[0])
        executor.drain()
        eq(factory.requests.count, 1, "(b) render count")
        eq(factory.requests.first?.poseJSON, "", "(b) poseJSON passed to the backend")
    }
    // (c) どちらも文字列
    do {
        let factory = SFactory(name: "fake-puppet")
        let executor = ManualExecutor()
        let compositor = injectedCompositor(graph: graphJSON([screenNode, live2dNode()]), factory: factory, executor: executor)
        _ = compositor.compose(inputs[0])
        executor.drain()
        eq(factory.requests.count, 1, "(c) render count")
        eq(factory.requests.first?.modelURI, modelURI, "(c) modelURI passed to the backend")
        eq(factory.requests.first?.poseJSON, poseText, "(c) poseJSON passed to the backend")
    }
}

// MARK: - S4

cases["S4"] = {
    let factory = SFactory(name: "fake-puppet")
    let executor = ManualExecutor()
    let center: [String: Any] = ["x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5, "opacity": 1]
    let graph = graphJSON([screenNode, live2dNode(transform: center)])
    let compositor = injectedCompositor(graph: graph, factory: factory, executor: executor)
    let input = inputs[0]
    let first = compositor.compose(input)
    eq(pixel(first, 32, 32), pixel(input, 32, 32), "first composition: center pixel equals the input")
    executor.drain()
    let second = compositor.compose(input)
    let green = pixel(second, 32, 32)
    expect(abs(green[0] - 0) <= 2 && abs(green[1] - 255) <= 2 && abs(green[2] - 0) <= 2, "second composition: center pixel must be green (BGRA \(green))")
    eq(pixel(second, 0, 0), pixel(first, 0, 0), "second composition: corner pixel is unchanged")
    let summary = compositor.summary
    expect(!summary.skippedKinds.contains("live2d"), "live2d must not be in skippedKinds: \(summary.skippedKinds)")
    let dictionary = summary.asDictionary()
    eq(dictionary["live2dRendererStatus"] as? String, "unavailable", "a non-production backend must not report ready")
    eq(dictionary["live2dRenderSuccessCount"] as? Int, 1, "live2dRenderSuccessCount")
}
`;

const dispatcher = String.raw`
guard CommandLine.arguments.count > 1, let run = cases[CommandLine.arguments[1]] else {
    fail("unknown case \(CommandLine.arguments.dropFirst())")
}
run()
if CommandLine.arguments[1] != "S2" { print("OK \(CommandLine.arguments[1])") }
`;
