// D-PR5b 受け入れテスト F1-F16(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補が優先)。
// 実装より先に書いた Red のテスト。対象の Swift を macOS 向けに 1 回だけ swiftc でビルドし、ケースごとに引数で実行する。
// fake bridge、fake decoder、E と同じ形の一時 package を使う。F15 / F16 だけ実物の BroadcastLive2DTextureDecoder を使う。
//
// 仮定した API(spec に明記が無く、文言から最小の形を決めた物):
//  - 対象は ios/MobileLiveCasterBroadcastUpload/ の BroadcastLive2DPackageReader / BroadcastLive2DTextureDecoder /
//    BroadcastLive2DCubismBackend の各 .swift。5a の 6 本と合わせて macOS 向けにコンパイルできる。
//    下記の型はすべてこの 3 本(または 5a の 6 本)に置く。BroadcastLive2DCubismBridgeAdapter.swift は ObjC bridge に
//    依存するのでコンパイル対象に含めない。resolver も ObjC のクラスメソッドを直接呼ばず、値を引数で受ける。
//  - bridge のプロトコル(ObjC の BroadcastLive2DCubismBridge を Swift らしくした形。values は [Float]):
//      protocol BroadcastLive2DCubismBridging: AnyObject {
//          func loadModel(moc3: Data, pose3JSON: Data?, textureCount: Int) throws -> [String]   // パラメータ ID 一覧
//          func bindTexture(index: Int, premultipliedRGBA: Data, width: Int, height: Int) throws
//          func render(width: Int, height: Int, parameterIDs: [String], values: [Float]) throws -> BroadcastLive2DCubismBridgeFrame
//          func unloadModel()
//          func releaseResources()
//      }
//      struct BroadcastLive2DCubismBridgeFrame { let image: CGImage; let visiblePixelCount: Int }   // メンバーワイズ init
//  - decoder のプロトコルと実装:
//      protocol BroadcastLive2DTextureDecoding {
//          func bounds(of data: Data) throws -> (width: Int, height: Int)                        // デコードせず寸法だけ
//          func decode(_ data: Data, sampleSize: Int) throws -> BroadcastLive2DDecodedTexture
//      }
//      struct BroadcastLive2DDecodedTexture { let width: Int; let height: Int; let premultipliedRGBA: Data }   // メンバーワイズ init。行の詰め物なし
//      BroadcastLive2DTextureDecoder(): BroadcastLive2DTextureDecoding
//  - backend:
//      BroadcastLive2DCubismBackend(bridge: BroadcastLive2DCubismBridging, decoder: BroadcastLive2DTextureDecoding,
//                                   assetsRoot: URL, policy: BroadcastLive2DMemoryPolicy,
//                                   availableMemoryBytes: @escaping () -> UInt64): BroadcastLive2DRenderBackend
//  - resolver:
//      BroadcastLive2DCubismBackendResolver(sdk: BroadcastLive2DSdkStatus, abiVersion: Int, assetsRoot: URL,
//                                           decoder: BroadcastLive2DTextureDecoding,
//                                           makeBridge: @escaping () throws -> BroadcastLive2DCubismBridging): BroadcastLive2DBackendResolving
//    makeBridge は factory の create() で呼ぶ。factory(forModelURI:) は pipeline キューから呼ばれるので bridge を作らない。
//    受理する ABI は 1 だけ。
//  - F12 の「releaseResources は 1 回」は bridge の releaseResources() の呼び出し回数。
//  - F13 は height ではなく spec どおり width を範囲外にする。上限ちょうどの width 2048 は受理する。
//  - F7 は負の側(-1e300)も -Float.greatestFiniteMagnitude に丸める。
//  - 失敗コードは BroadcastLive2DRenderError.failureCode(for:) で判定する(bridge 自体が投げたエラーの型は問わない)。
//
// D-PR5c の追加(F17、追補 S8 2(a))で仮定したこと:
//  - BroadcastLive2DCubismBackend の init などの公開 API は変えない。backend が availableMemoryBytes() の値を reader に渡す。
//  - 入場判定は「estimatedCostBytes(moc, 展開後テクスチャ) + C <= available − reserve」(C は圧縮テクスチャのファイルサイズ合計)、
//    テクスチャ予算は available − reserve − estimatedCostBytes(moc, 0) − C。available == 0 は従来どおり。
//  - F17 は 8192² のテクスチャ(縮小率 8 でしか上限に収まらない)を使い、縮小で C の分を吸収できないようにする。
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
  "BroadcastLive2DPoseContract.swift",
  "BroadcastLive2DPackageReader.swift",
  "BroadcastLive2DTextureDecoder.swift",
  "BroadcastLive2DCubismBackend.swift"
].map((name) => `ios/MobileLiveCasterBroadcastUpload/${name}`);

const cases = [
  ["F1", "firstRenderLoadsModelBindsTexturesThenRenders"],
  ["F2", "secondRenderWithSameModelDoesNotReload"],
  ["F3", "modelChangeUnloadsBeforeLoadingNext"],
  ["F4", "sendsOnlyResolvedAssignmentsInContractOrder"],
  ["F5", "blankPoseRendersNeutralWithZeroAppliedParameters"],
  ["F6", "malformedPoseThrowsInvalidInputWithoutRendering"],
  ["F7", "hugeParameterValueIsClampedToFiniteFloat"],
  ["F8", "emptyNativeFrameThrowsRendererState"],
  ["F9", "failedLoadLeavesNoModelAndNextRenderReloads"],
  ["F10", "memoryAdmissionRejectsBeforeCoreLoad"],
  ["F11", "largeTexturesAreDecodedWithPlannedSampleSize"],
  ["F12", "destroyIsIdempotentAndRenderAfterDestroyFails"],
  ["F13", "outOfRangeOutputSizeIsRejected"],
  ["F14", "resolverGatesOnSdkAbiAndReferenceKind"],
  ["F15", "decoderProducesPremultipliedRgba"],
  ["F16", "decoderDownsamplesAndRejectsGarbage"],
  ["F17", "admissionCountsCompressedTextureBytes"]
];

describe.skipIf(!hasSwiftToolchain)("iOS Live2D Cubism backend (Swift)", () => {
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
      const executable = build();
      const work = mkdtempSync(join(directory, `${id}-`));
      const result = spawnSync(executable, [id, work], { encoding: "utf8", timeout: 60_000 });
      if (result.status !== 0) throw new Error(`${id} failed (status ${result.status}, signal ${result.signal})\n${result.stderr}`);
      expect(result.stdout.trim()).toBe(`OK ${id}`);
    }, 400_000);
  }
});

const harness = String.raw`
import Foundation
import CoreGraphics
import ImageIO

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
func failureCode(_ body: () throws -> Void) -> String {
    do {
        try body()
        return "no error"
    } catch {
        return BroadcastLive2DRenderError.failureCode(for: error)
    }
}

guard CommandLine.arguments.count > 2 else { fail("usage: <case> <work directory>") }

func canonical(_ path: String) -> String {
    guard let resolved = realpath(path, nil) else { fail("realpath failed: \(path)") }
    defer { free(resolved) }
    return String(cString: resolved)
}

let files = FileManager.default
let work = URL(fileURLWithPath: canonical(CommandLine.arguments[2]), isDirectory: true)
let root = work.appendingPathComponent("assets", isDirectory: true)
let MiB: UInt64 = 1024 * 1024

// MARK: - 一時 package

let texturePaths = ["textures/texture_b.png", "textures/texture_a.png"]
let pose3Data = Data(#"{"Type":"Live2D Pose","Groups":[]}"#.utf8)

func mocData(_ name: String) -> Data { Data("MOC3-\(name)".utf8) }
// 先頭バイトでどのテクスチャかを区別する
let textureData = [Data([0x11, 1, 2, 3]), Data([0x22, 4, 5, 6])]

func write(_ data: Data, _ url: URL) {
    do {
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url)
    } catch {
        fail("fixture write failed: \(url.path): \(error)")
    }
}

func makePackage(_ name: String) -> String {
    let package = root.appendingPathComponent("live2d-package-\(name)", isDirectory: true)
    let manifest: [String: Any] = [
        "Version": 3,
        "FileReferences": ["Moc": "X.moc3", "Textures": texturePaths, "Pose": "X.pose3.json"],
        "Groups": [
            ["Target": "Parameter", "Name": "EyeBlink", "Ids": ["ParamEyeLOpen", "ParamEyeROpen"]],
            ["Target": "Parameter", "Name": "LipSync", "Ids": ["ParamMouthOpenY"]]
        ]
    ]
    let manifestURL = package.appendingPathComponent("X.model3.json")
    write(try! JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys, .withoutEscapingSlashes]), manifestURL)
    write(mocData(name), package.appendingPathComponent("X.moc3"))
    for (path, data) in zip(texturePaths, textureData) {
        write(data, package.appendingPathComponent(path))
    }
    write(pose3Data, package.appendingPathComponent("X.pose3.json"))
    write(Data("MobileLiveCaster Live2D package committed 1\n".utf8), package.appendingPathComponent(".live2d-package-committed-v1"))
    return manifestURL.absoluteString
}

// MARK: - fake

func makeImage(_ width: Int, _ height: Int) -> CGImage {
    let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.setFillColor(red: 0, green: 1, blue: 0, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()!
}

struct FakeBridgeError: Error {}

final class FakeBridge: BroadcastLive2DCubismBridging {
    var log: [String] = []
    var parameterIds = ["ParamAngleX", "ParamAngleY", "ParamEyeLOpen", "ParamMouthOpenY"]
    var visiblePixelCount = 100
    var failingBindIndex: Int?
    var loadedMocs: [Data] = []
    var loadedPose3: [Data?] = []
    var boundTextures: [(data: Data, width: Int, height: Int)] = []
    var renderedIds: [[String]] = []
    var renderedValues: [[Float]] = []

    var loadCount: Int { log.filter { $0.hasPrefix("loadModel") }.count }
    var renderCount: Int { log.filter { $0.hasPrefix("render") }.count }
    var unloadCount: Int { log.filter { $0 == "unloadModel" }.count }
    var releaseCount: Int { log.filter { $0 == "releaseResources" }.count }

    func loadModel(moc3: Data, pose3JSON: Data?, textureCount: Int) throws -> [String] {
        log.append("loadModel(\(textureCount))")
        loadedMocs.append(moc3)
        loadedPose3.append(pose3JSON)
        return parameterIds
    }

    func bindTexture(index: Int, premultipliedRGBA: Data, width: Int, height: Int) throws {
        log.append("bind(\(index))")
        if index == failingBindIndex { throw FakeBridgeError() }
        boundTextures.append((data: premultipliedRGBA, width: width, height: height))
    }

    func render(width: Int, height: Int, parameterIDs: [String], values: [Float]) throws -> BroadcastLive2DCubismBridgeFrame {
        log.append("render(\(width),\(height))")
        renderedIds.append(parameterIDs)
        renderedValues.append(values)
        return BroadcastLive2DCubismBridgeFrame(image: makeImage(width, height), visiblePixelCount: visiblePixelCount)
    }

    func unloadModel() { log.append("unloadModel") }
    func releaseResources() { log.append("releaseResources") }
}

final class FakeDecoder: BroadcastLive2DTextureDecoding {
    var edge = 64
    var decodedInputs: [Data] = []
    var sampleSizes: [Int] = []

    func bounds(of data: Data) throws -> (width: Int, height: Int) { (width: edge, height: edge) }

    func decode(_ data: Data, sampleSize: Int) throws -> BroadcastLive2DDecodedTexture {
        decodedInputs.append(data)
        sampleSizes.append(sampleSize)
        let side = max(1, edge / max(1, sampleSize))
        return BroadcastLive2DDecodedTexture(
            width: side, height: side,
            premultipliedRGBA: Data(repeating: data.first ?? 0, count: side * side * 4)
        )
    }
}

func makeBackend(_ bridge: FakeBridge, _ decoder: FakeDecoder, available: UInt64 = 0) throws -> BroadcastLive2DRenderBackend {
    try BroadcastLive2DCubismBackend(
        bridge: bridge, decoder: decoder, assetsRoot: root, policy: BroadcastLive2DMemoryPolicy(),
        availableMemoryBytes: { available }
    )
}

func request(_ uri: String, pose: String = "", width: Int = 512, height: Int = 768) -> BroadcastLive2DRenderRequest {
    BroadcastLive2DRenderRequest(sourceID: "s1", modelURI: uri, poseJSON: pose, width: width, height: height)
}

let fullLoadAndRender = ["loadModel(2)", "bind(0)", "bind(1)", "render(512,768)"]

// MARK: - PNG

func makePNG(width: Int, height: Int, straightRGBA: [UInt8]) -> Data {
    expect(straightRGBA.count == width * height * 4, "png fixture byte count")
    let image = CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
        provider: CGDataProvider(data: Data(straightRGBA) as CFData)!,
        decode: nil, shouldInterpolate: false, intent: .defaultIntent
    )!
    let output = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(output, "public.png" as CFString, 1, nil) else {
        fail("PNG destination")
    }
    CGImageDestinationAddImage(destination, image, nil)
    expect(CGImageDestinationFinalize(destination), "PNG finalize")
    let data = output as Data
    expect(data.starts(with: [0x89, 0x50, 0x4E, 0x47]), "PNG signature")
    return data
}

// MARK: - ケース

var cases: [String: () throws -> Void] = [:]

cases["F1"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let decoder = FakeDecoder()
    let backend = try makeBackend(bridge, decoder)
    let outcome = try backend.render(request(uri))
    eq(bridge.log, fullLoadAndRender, "bridge call order")
    eq(bridge.loadedMocs, [mocData("a")], "moc passed to the bridge")
    eq(bridge.loadedPose3, [Optional(pose3Data)], "pose3 passed to the bridge")
    eq(decoder.decodedInputs, textureData, "textures decoded in manifest order")
    eq(bridge.boundTextures.count, 2, "bound texture count")
    for (index, texture) in bridge.boundTextures.enumerated() {
        eq(texture.width, 64, "texture \(index) width")
        eq(texture.height, 64, "texture \(index) height")
        eq(texture.data, Data(repeating: textureData[index][0], count: 64 * 64 * 4), "texture \(index) pixels")
    }
    eq(outcome.image.width, 512, "image width")
    eq(outcome.image.height, 768, "image height")
    eq(outcome.visiblePixelCount, 100, "visible pixel count")
}

cases["F2"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let backend = try makeBackend(bridge, FakeDecoder())
    _ = try backend.render(request(uri))
    _ = try backend.render(request(uri, pose: #"{"parameters":{"ParamAngleX":5}}"#))
    eq(bridge.loadCount, 1, "loadModel count")
    eq(bridge.renderCount, 2, "render count")
    eq(bridge.log, fullLoadAndRender + ["render(512,768)"], "bridge call order")
}

cases["F3"] = {
    let a = makePackage("a")
    let b = makePackage("b")
    let bridge = FakeBridge()
    let backend = try makeBackend(bridge, FakeDecoder())
    _ = try backend.render(request(a))
    _ = try backend.render(request(b))
    eq(bridge.log, fullLoadAndRender + ["unloadModel"] + fullLoadAndRender, "unload happens before the next load")
    eq(bridge.loadedMocs, [mocData("a"), mocData("b")], "second load uses model B")
}

cases["F4"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    // 契約順ではない順で返し、並びがモデル側の順に依存しないことを確かめる
    bridge.parameterIds = ["ParamMouthOpenY", "ParamAngleX", "ParamEyeLOpen"]
    let backend = try makeBackend(bridge, FakeDecoder())
    let pose = #"{"status":"active","parameters":{"ParamUnknown":1,"ParamMouthOpenY":0.5,"ParamEyeLOpen":0.2,"ParamAngleX":10}}"#
    let outcome = try backend.render(request(uri, pose: pose))
    eq(bridge.renderedIds, [["ParamAngleX", "ParamEyeLOpen", "ParamMouthOpenY"]], "parameter ids in contract order")
    eq(bridge.renderedValues, [[Float(10), Float(0.2), Float(0.5)]], "parameter values")
    eq(outcome.appliedParameterCount, 3, "applied parameter count")
}

cases["F5"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let backend = try makeBackend(bridge, FakeDecoder())
    for pose in ["", "  "] {
        let outcome = try backend.render(request(uri, pose: pose))
        eq(outcome.appliedParameterCount, 0, "applied count for pose '\(pose)'")
        eq(outcome.visiblePixelCount, 100, "neutral render succeeds for pose '\(pose)'")
    }
    eq(bridge.renderedIds, [[String](), [String]()], "no parameter ids")
    eq(bridge.renderedValues, [[Float](), [Float]()], "no parameter values")
}

cases["F6"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let backend = try makeBackend(bridge, FakeDecoder())
    eq(failureCode { _ = try backend.render(request(uri, pose: "{")) }, "invalid-input", "malformed pose")
    eq(bridge.renderCount, 0, "bridge render count")
}

cases["F7"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let backend = try makeBackend(bridge, FakeDecoder())
    let outcome = try backend.render(request(uri, pose: #"{"parameters":{"ParamAngleX":1e300,"ParamAngleY":-1e300}}"#))
    eq(bridge.renderedIds, [["ParamAngleX", "ParamAngleY"]], "parameter ids")
    eq(bridge.renderedValues, [[Float.greatestFiniteMagnitude, -Float.greatestFiniteMagnitude]], "clamped values")
    eq(outcome.appliedParameterCount, 2, "applied parameter count")
}

cases["F8"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    bridge.visiblePixelCount = 0
    let backend = try makeBackend(bridge, FakeDecoder())
    eq(failureCode { _ = try backend.render(request(uri)) }, "renderer-state", "empty native frame")
    eq(bridge.renderCount, 1, "bridge render was reached")
}

cases["F9"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    bridge.failingBindIndex = 1
    let backend = try makeBackend(bridge, FakeDecoder())
    expect(failureCode { _ = try backend.render(request(uri)) } != "no error", "render must throw when bind(1) fails")
    eq(bridge.log, ["loadModel(2)", "bind(0)", "bind(1)", "unloadModel"], "failed load is unloaded")

    bridge.failingBindIndex = nil
    bridge.log = []
    _ = try backend.render(request(uri))
    eq(bridge.log.filter { $0 != "unloadModel" }, fullLoadAndRender, "next render reloads the model")
}

cases["F10"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let decoder = FakeDecoder()
    decoder.edge = 2048
    let backend = try makeBackend(bridge, decoder, available: 13 * MiB)
    eq(failureCode { _ = try backend.render(request(uri)) }, "memory-pressure", "admission with 13 MiB available")
    eq(bridge.loadCount, 0, "loadModel count")
    eq(decoder.sampleSizes.count, 0, "decode count")
    eq(bridge.renderCount, 0, "render count")
}

cases["F11"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let decoder = FakeDecoder()
    decoder.edge = 2048
    let backend = try makeBackend(bridge, decoder, available: 0)
    _ = try backend.render(request(uri))
    eq(decoder.sampleSizes, [2, 2], "planned sample size")
    eq(bridge.boundTextures.map { $0.width }, [1024, 1024], "bound widths")
    eq(bridge.boundTextures.map { $0.height }, [1024, 1024], "bound heights")
}

cases["F12"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let backend = try makeBackend(bridge, FakeDecoder())
    _ = try backend.render(request(uri))
    backend.destroy()
    backend.destroy()
    eq(bridge.releaseCount, 1, "releaseResources count")
    eq(failureCode { _ = try backend.render(request(uri)) }, "renderer-state", "render after destroy")
    eq(bridge.loadCount, 1, "no reload after destroy")
    eq(bridge.renderCount, 1, "no native render after destroy")
    eq(bridge.releaseCount, 1, "releaseResources count after the rejected render")
}

cases["F13"] = {
    let uri = makePackage("a")
    let bridge = FakeBridge()
    let backend = try makeBackend(bridge, FakeDecoder())
    for width in [0, 2049] {
        eq(failureCode { _ = try backend.render(request(uri, width: width)) }, "invalid-input", "width \(width)")
    }
    eq(bridge.renderCount, 0, "no native render for out of range sizes")
    let outcome = try backend.render(request(uri, width: 2048))
    eq(outcome.image.width, 2048, "width 2048 is accepted")
}

cases["F14"] = {
    let uri = makePackage("a")
    let puppet = uri.replacingOccurrences(of: ".model3.json", with: ".puppet.json")
    let sdk = BroadcastLive2DSdkStatus.normalized(
        compiledWithSdk: true, coreVersion: 100663297,
        fingerprint: String(repeating: "0123456789abcdef", count: 4),
        mode: "development", releaseTrustVerified: false
    )
    expect(sdk.available, "fixture SDK status is available")

    let bridge = FakeBridge()
    var bridgeCreations = 0
    func resolver(_ sdk: BroadcastLive2DSdkStatus, _ abiVersion: Int) -> BroadcastLive2DBackendResolving {
        BroadcastLive2DCubismBackendResolver(
            sdk: sdk, abiVersion: abiVersion, assetsRoot: root, decoder: FakeDecoder(),
            makeBridge: {
                bridgeCreations += 1
                return bridge
            }
        )
    }

    expect(resolver(.none, 1).factory(forModelURI: uri) == nil, "no SDK")
    expect(resolver(sdk, 0).factory(forModelURI: uri) == nil, "available SDK with ABI 0")
    expect(resolver(sdk, 2).factory(forModelURI: uri) == nil, "available SDK with ABI 2")
    expect(resolver(sdk, 1).factory(forModelURI: puppet) == nil, ".puppet.json reference")
    guard let factory = resolver(sdk, 1).factory(forModelURI: uri) else {
        fail("available SDK, ABI 1 and .model3.json must resolve a factory")
    }
    eq(factory.backendName, "cubism-native-metal", "backend name")
    eq(bridgeCreations, 0, "resolving does not create a bridge")

    let backend = try factory.create()
    eq(bridgeCreations, 1, "create() makes one bridge")
    _ = try backend.render(request(uri))
    eq(bridge.renderCount, 1, "the created backend renders through that bridge")
    backend.destroy()
}

cases["F15"] = {
    let png = makePNG(width: 2, height: 1, straightRGBA: [255, 0, 0, 128, 0, 0, 255, 255])
    let decoder: BroadcastLive2DTextureDecoding = BroadcastLive2DTextureDecoder()
    let texture = try decoder.decode(png, sampleSize: 1)
    eq(texture.width, 2, "width")
    eq(texture.height, 1, "height")
    let bytes = [UInt8](texture.premultipliedRGBA)
    eq(bytes.count, 8, "byte count")
    expect((127...129).contains(Int(bytes[0])), "premultiplied red must be 128 +- 1, was \(bytes)")
    eq(Array(bytes[1...]), [0, 0, 128, 0, 0, 255, 255] as [UInt8], "remaining bytes")
}

cases["F16"] = {
    var pixels: [UInt8] = []
    for _ in 0..<(64 * 32) { pixels += [10, 200, 30, 255] }
    let png = makePNG(width: 64, height: 32, straightRGBA: pixels)
    let decoder: BroadcastLive2DTextureDecoding = BroadcastLive2DTextureDecoder()
    let bounds = try decoder.bounds(of: png)
    eq(bounds.width, 64, "source width")
    eq(bounds.height, 32, "source height")
    let texture = try decoder.decode(png, sampleSize: 2)
    eq(texture.width, 32, "downsampled width")
    eq(texture.height, 16, "downsampled height")
    eq(texture.premultipliedRGBA.count, 32 * 16 * 4, "downsampled byte count")

    // 再現できるように固定 seed の線形合同法で作る
    var state: UInt32 = 0x2545F491
    let garbage = Data((0..<512).map { _ -> UInt8 in
        state = state &* 1664525 &+ 1013904223
        return UInt8(truncatingIfNeeded: state >> 24)
    })
    eq(failureCode { _ = try decoder.decode(garbage, sampleSize: 1) }, "invalid-input", "decode of random bytes")
    eq(failureCode { _ = try decoder.bounds(of: garbage) }, "invalid-input", "bounds of random bytes")
}

cases["F17"] = {
    let uri = makePackage("a")
    for path in texturePaths {
        write(Data(repeating: 0x11, count: Int(MiB)), root.appendingPathComponent("live2d-package-a/\(path)"))
    }
    let policy = BroadcastLive2DMemoryPolicy()
    let compressedTotal = 2 * MiB
    let decodedTotal = 2 * 1024 * 1024 * 4 as UInt64
    let exact = policy.reserveBytes
        + policy.estimatedCostBytes(mocBytes: UInt64(mocData("a").count), decodedTextureBytes: decodedTotal)
        + compressedTotal

    func attempt(_ available: UInt64) throws -> (code: String, bridge: FakeBridge, decoder: FakeDecoder) {
        let bridge = FakeBridge()
        let decoder = FakeDecoder()
        decoder.edge = 8192
        let backend = try makeBackend(bridge, decoder, available: available)
        let code = failureCode { _ = try backend.render(request(uri)) }
        backend.destroy()
        return (code, bridge, decoder)
    }

    let short = try attempt(exact - 1)
    eq(short.code, "memory-pressure", "one byte short once the compressed bytes are counted")
    eq(short.bridge.loadCount, 0, "loadModel count")
    eq(short.decoder.sampleSizes.count, 0, "decode count")

    let enough = try attempt(exact)
    eq(enough.code, "no error", "exactly enough")
    eq(enough.decoder.sampleSizes, [8, 8], "sample size at the boundary")

    let unknown = try attempt(0)
    eq(unknown.code, "no error", "unknown available memory")
    eq(unknown.bridge.loadCount, 1, "loadModel count with unknown available memory")
}

guard let run = cases[CommandLine.arguments[1]] else {
    fail("unknown case \(CommandLine.arguments[1])")
}
do {
    try files.createDirectory(at: root, withIntermediateDirectories: true)
    try run()
} catch {
    fail("unexpected error: \(error)")
}
print("OK \(CommandLine.arguments[1])")
`;
