// D-PR5b 受け入れテスト E1-E10(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補が優先)。
// 実装より先に書いた Red のテスト。E1-E9 は対象の Swift を macOS 向けに 1 回だけ swiftc でビルドしてケースごとに実行し、
// E10 はソース文字列の検査(OS 非依存)。
//
// 仮定した API(spec に明記が無く、文言から最小の形を決めた物):
//  - 対象は ios/MobileLiveCasterBroadcastUpload/BroadcastLive2DPackageReader.swift。5a の 6 本と合わせてコンパイルできる
//    (UIKit / ObjC bridge / bridging header に依存しない)。
//  - BroadcastLive2DPackageReader(assetsRoot: URL, policy: BroadcastLive2DMemoryPolicy)
//  - func parse(modelURI: String) throws -> BroadcastLive2DPackageReference   // 型名はテストから参照しない
//  - func read(_ reference: BroadcastLive2DPackageReference) throws -> BroadcastLive2DPackage   // 型名はテストから参照しない
//  - 拒否は BroadcastLive2DRenderError の throw。parse と read のどちらが投げるかは問わない。
//  - modelURI は URL.absoluteString 形式の file:// URI を受理する(素の絶対パスを受理するかは問わない)。
//  - read の戻り値は次の 4 つを公開する。
//      moc: Data                    // moc3 の全バイト
//      textures: [Data]             // FileReferences.Textures の順の、デコード前のファイル全バイト
//      pose3: Data?                 // FileReferences.Pose のファイル全バイト(参照が無ければ nil)
//      groups: Live2DModelGroups    // BroadcastLive2DPoseContract.parseGroups と同じ型
//  - E9 用の読込後フック: reader の `var afterReadHook: (() -> Void)?`。read が全ファイルを読み終えた後、
//    commit マーカーを最後に確認する前に、read 1 回につきちょうど 1 回呼ぶ。
//  - package ディレクトリ名は接頭辞 `live2d-package-` だけを要求する(spec の例が `live2d-package-x` のため、
//    Android のような UUID 接尾辞は要求しない)。
//  - commit マーカーの内容はホスト(LiveCasterLive2DModelPackage.swift)が書く物と同じ。
//  - E7 の「上限超の manifest」は policy.maxJsonBytes を超える model3.json。上限ちょうどの moc は受理する。
//  - E5 は Moc に加えて Textures / Pose の参照でも同じく invalid-input とする。
//
// D-PR5c の追加(E11、追補 S8 2(a))で仮定した API:
//  - func read(_ reference: BroadcastLive2DPackageReference, availableBytes: UInt64 = 0) throws -> BroadcastLive2DPackage
//    追加の任意引数は availableBytes だけで、既定値 0 は「残量不明」(従来どおり静的上限だけ)。E1-E10 の read(_:) 呼び出しは無変更で通る。
//  - availableBytes > 0 のとき、テクスチャの圧縮ファイルサイズ(fstat)の累計 C の予算は
//    availableBytes − policy.reserveBytes − policy.estimatedCostBytes(mocBytes:, decodedTextureBytes: 0)(下回れば 0)。
//    C が予算を超えるファイルは読まずに memory-pressure を投げる。afterReadHook は呼ばれない。C == 予算は受理する。
//  - E11 は E1-E9 のビルドを壊さないように、別の実行ファイルにする。
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const swiftSdk = process.platform === "darwin"
  ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
  : null;
const hasSwiftToolchain = swiftSdk?.status === 0
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;

const readerSource = "ios/MobileLiveCasterBroadcastUpload/BroadcastLive2DPackageReader.swift";
const sources = [
  ...[
    "BroadcastLive2DRenderBackend.swift",
    "BroadcastLive2DRenderer.swift",
    "BroadcastLive2DRendererEvidence.swift",
    "BroadcastLive2DMemoryPolicy.swift",
    "BroadcastLive2DEvidenceLogger.swift",
    "BroadcastLive2DPoseContract.swift"
  ].map((name) => `ios/MobileLiveCasterBroadcastUpload/${name}`),
  readerSource
];

const cases = [
  ["E1", "acceptsCommittedPackageManifestUnderAssetsRoot"],
  ["E2", "rejectsUriOutsideAssetsRoot"],
  ["E3", "rejectsPackageWithoutCommitMarker"],
  ["E4", "rejectsSymlinkedFileEscapingPackage"],
  ["E5", "rejectsTraversalInFileReferences"],
  ["E6", "missingMocIsModelNotFound"],
  ["E7", "oversizedFilesAreRejected"],
  ["E8", "invalidManifestIsInvalidInput"],
  ["E9", "commitMarkerRemovedDuringReadFails"]
];

describe.skipIf(!hasSwiftToolchain)("iOS Live2D package reader (Swift)", () => {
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

describe.skipIf(!hasSwiftToolchain)("iOS Live2D package reader compressed budget (Swift, D-PR5c)", () => {
  let directory;

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it("E11 compressedTextureBudgetRejectsBeforeRead", () => {
    for (const source of sources) {
      if (!existsSync(source)) throw new Error(`Missing implementation file: ${source}`);
    }
    directory = mkdtempSync(join(tmpdir(), "mlc-live2d-budget-"));
    const main = join(directory, "main.swift");
    const executable = join(directory, "test");
    writeFileSync(main, budgetHarness);
    const build = spawnSync("xcrun", [
      "--sdk", "macosx", "swiftc", "-sdk", swiftSdk.stdout.trim(), ...sources, main, "-o", executable
    ], { encoding: "utf8" });
    if (build.status !== 0) throw new Error(`swiftc failed:\n${build.stderr}`);
    const result = spawnSync(executable, [mkdtempSync(join(directory, "E11-"))], { encoding: "utf8", timeout: 60_000 });
    if (result.status !== 0) throw new Error(`E11 failed (status ${result.status}, signal ${result.signal})\n${result.stderr}`);
    expect(result.stdout.trim()).toBe("OK E11");
  }, 400_000);
});

describe("iOS Live2D package reader (source contract)", () => {
  it("E10 readerDoesNotMemoryMap", () => {
    if (!existsSync(readerSource)) throw new Error(`Missing implementation file: ${readerSource}`);
    const source = readFileSync(readerSource, "utf8");
    for (const forbidden of ["mappedIfSafe", "alwaysMapped", "mmap("]) {
      expect(source.includes(forbidden), `reader must not contain ${forbidden}`).toBe(false);
    }
  });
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

guard CommandLine.arguments.count > 2 else { fail("usage: <case> <work directory>") }

func canonical(_ path: String) -> String {
    guard let resolved = realpath(path, nil) else { fail("realpath failed: \(path)") }
    defer { free(resolved) }
    return String(cString: resolved)
}

let files = FileManager.default
let work = URL(fileURLWithPath: canonical(CommandLine.arguments[2]), isDirectory: true)
// assetsRoot の外にも書けるように、work の 1 段下を root にする
let root = work.appendingPathComponent("assets", isDirectory: true)

let markerName = ".live2d-package-committed-v1"
let markerData = Data("MobileLiveCaster Live2D package committed 1\n".utf8)
let mocData = Data("MOC3-fixture-bytes".utf8)
// ファイル名の辞書順と manifest の順を逆にして、manifest 順であることを区別する
let texturePaths = ["textures/texture_b.png", "textures/texture_a.png"]
let textureData = [Data("first-texture".utf8), Data("second-texture".utf8)]
let pose3Data = Data(#"{"Type":"Live2D Pose","Groups":[]}"#.utf8)

func write(_ data: Data, _ url: URL) {
    do {
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url)
    } catch {
        fail("fixture write failed: \(url.path): \(error)")
    }
}

func remove(_ url: URL) {
    do { try files.removeItem(at: url) } catch { fail("fixture remove failed: \(url.path): \(error)") }
}

func manifest(moc: String = "X.moc3", textures: [String] = texturePaths, pose: String? = "X.pose3.json") -> Data {
    var references: [String: Any] = ["Moc": moc, "Textures": textures]
    if let pose = pose { references["Pose"] = pose }
    let object: [String: Any] = [
        "Version": 3,
        "FileReferences": references,
        "Groups": [
            ["Target": "Parameter", "Name": "EyeBlink", "Ids": ["ParamEyeLOpen", "ParamEyeROpen"]],
            ["Target": "Parameter", "Name": "LipSync", "Ids": ["ParamMouthOpenY"]]
        ]
    ]
    return try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
}

@discardableResult
func makePackage(_ directory: URL, committed: Bool = true) -> URL {
    write(manifest(), directory.appendingPathComponent("X.model3.json"))
    write(mocData, directory.appendingPathComponent("X.moc3"))
    for (path, data) in zip(texturePaths, textureData) {
        write(data, directory.appendingPathComponent(path))
    }
    write(pose3Data, directory.appendingPathComponent("X.pose3.json"))
    if committed { write(markerData, directory.appendingPathComponent(markerName)) }
    return directory
}

func freshPackage(_ suffix: String = "x", committed: Bool = true) -> URL {
    makePackage(root.appendingPathComponent("live2d-package-\(suffix)", isDirectory: true), committed: committed)
}

func modelURI(_ package: URL) -> String {
    package.appendingPathComponent("X.model3.json").absoluteString
}

func failureCode(_ uri: String, policy: BroadcastLive2DMemoryPolicy = BroadcastLive2DMemoryPolicy()) -> String {
    do {
        let reader = BroadcastLive2DPackageReader(assetsRoot: root, policy: policy)
        _ = try reader.read(try reader.parse(modelURI: uri))
        return "accepted"
    } catch {
        return BroadcastLive2DRenderError.failureCode(for: error)
    }
}

// 否定ケースの前提(同じ fixture が、壊す前は読めること)
func expectAccepted(_ uri: String, _ name: String, policy: BroadcastLive2DMemoryPolicy = BroadcastLive2DMemoryPolicy()) {
    eq(failureCode(uri, policy: policy), "accepted", name)
}

var cases: [String: () throws -> Void] = [:]

cases["E1"] = {
    let package = freshPackage()
    let reader = BroadcastLive2DPackageReader(assetsRoot: root, policy: BroadcastLive2DMemoryPolicy())
    let model = try reader.read(try reader.parse(modelURI: modelURI(package)))
    eq(model.moc, mocData, "moc bytes")
    eq(model.textures.count, 2, "texture count")
    eq(model.textures, textureData, "textures in manifest order")
    eq(model.pose3, Optional(pose3Data), "pose3 bytes")
    eq(model.groups.eyeBlink, ["ParamEyeLOpen", "ParamEyeROpen"], "EyeBlink group")
    eq(model.groups.lipSync, ["ParamMouthOpenY"], "LipSync group")
}

cases["E2"] = {
    let package = freshPackage()
    expectAccepted(modelURI(package), "control package")

    // 中身の揃った package を root の外に置き、場所の検査だけで落ちることを確かめる
    let other = makePackage(work.appendingPathComponent("other/live2d-package-x", isDirectory: true))
    eq(failureCode(modelURI(other)), "asset-access", "package outside the assets root")
    eq(failureCode("file:///tmp/other/x.model3.json"), "asset-access", "file URI /tmp/other/x.model3.json")
    eq(failureCode("/tmp/other/x.model3.json"), "asset-access", "path /tmp/other/x.model3.json")

    write(manifest(), work.appendingPathComponent("x.model3.json"))
    eq(failureCode("file://" + root.path + "/../x.model3.json"), "asset-access", "<root>/../x.model3.json")
    eq(failureCode(root.path + "/../x.model3.json"), "asset-access", "plain path <root>/../x.model3.json")
    eq(
        failureCode("file://" + root.path + "/live2d-package-x/../../other/live2d-package-x/X.model3.json"),
        "asset-access", "dot segments that leave the root through a package"
    )

    let evil = makePackage(work.appendingPathComponent("assets-evil/live2d-package-x", isDirectory: true))
    eq(failureCode(modelURI(evil)), "asset-access", "<root>-evil sibling sharing the string prefix")

    eq(failureCode("https://example.com/live2d-package-x/X.model3.json"), "asset-access", "https URI")
    eq(failureCode("https://example.com" + package.path + "/X.model3.json"), "asset-access", "https URI carrying a valid path")

    write(Data("png".utf8), package.appendingPathComponent("texture.png"))
    eq(failureCode(package.appendingPathComponent("texture.png").absoluteString), "asset-access", "texture.png inside the package")

    let unprefixed = makePackage(root.appendingPathComponent("other-package-x", isDirectory: true))
    eq(failureCode(modelURI(unprefixed)), "asset-access", "directory without the live2d-package- prefix")
}

cases["E3"] = {
    let package = freshPackage(committed: false)
    eq(failureCode(modelURI(package)), "model-not-found", "package without the commit marker")
    write(markerData, package.appendingPathComponent(markerName))
    expectAccepted(modelURI(package), "the same package once committed")
}

cases["E4"] = {
    let package = freshPackage()
    expectAccepted(modelURI(package), "control package")

    // root の内側でも package の外なら拒否する
    let sibling = freshPackage("y")
    let outsideTargets = [
        work.appendingPathComponent("outside.png"),
        sibling.appendingPathComponent(texturePaths[0])
    ]
    write(textureData[0], outsideTargets[0])
    let link = package.appendingPathComponent(texturePaths[0])
    for target in outsideTargets {
        remove(link)
        try files.createSymbolicLink(at: link, withDestinationURL: target)
        eq(failureCode(modelURI(package)), "asset-access", "texture symlinked to \(target.path)")
    }
}

cases["E5"] = {
    let package = freshPackage()
    expectAccepted(modelURI(package), "control package")
    let manifestURL = package.appendingPathComponent("X.model3.json")
    // 参照先は実在させ、「ファイルが無い」ではなく参照の形で落ちることを確かめる
    write(mocData, root.appendingPathComponent("b/a.moc3"))
    write(textureData[0], root.appendingPathComponent("b/a.png"))
    write(pose3Data, root.appendingPathComponent("b/a.pose3.json"))
    let absoluteMoc = package.appendingPathComponent("X.moc3").path

    let variants: [(String, Data)] = [
        ("Moc ../b/a.moc3", manifest(moc: "../b/a.moc3")),
        ("absolute Moc inside the package", manifest(moc: absoluteMoc)),
        ("absolute Moc outside the package", manifest(moc: root.appendingPathComponent("b/a.moc3").path)),
        ("Textures ../b/a.png", manifest(textures: [texturePaths[0], "../b/a.png"])),
        ("Pose ../b/a.pose3.json", manifest(pose: "../b/a.pose3.json"))
    ]
    for (name, data) in variants {
        write(data, manifestURL)
        eq(failureCode(modelURI(package)), "invalid-input", name)
    }
}

cases["E6"] = {
    let package = freshPackage()
    expectAccepted(modelURI(package), "control package")
    remove(package.appendingPathComponent("X.moc3"))
    eq(failureCode(modelURI(package)), "model-not-found", "deleted moc")
}

cases["E7"] = {
    let package = freshPackage()
    let mocURL = package.appendingPathComponent("X.moc3")

    var smallMoc = BroadcastLive2DMemoryPolicy()
    smallMoc.maxMocBytes = 16
    write(Data(repeating: 0x41, count: 16), mocURL)
    expectAccepted(modelURI(package), "moc exactly at the 16 byte limit", policy: smallMoc)
    write(Data(repeating: 0x41, count: 17), mocURL)
    eq(failureCode(modelURI(package), policy: smallMoc), "invalid-input", "17 byte moc with a 16 byte limit")

    write(mocData, mocURL)
    expectAccepted(modelURI(package), "control package with default limits")
    var smallJson = BroadcastLive2DMemoryPolicy()
    smallJson.maxJsonBytes = manifest().count - 1
    eq(failureCode(modelURI(package), policy: smallJson), "invalid-input", "manifest one byte over the JSON limit")
}

cases["E8"] = {
    let package = freshPackage()
    expectAccepted(modelURI(package), "control package")
    let manifestURL = package.appendingPathComponent("X.model3.json")

    // 17 件はすべて実在させ、件数だけで落ちることを確かめる
    let many = (0..<17).map { "textures/many_\($0).png" }
    for path in many { write(textureData[0], package.appendingPathComponent(path)) }
    write(manifest(textures: Array(many.prefix(16))), manifestURL)
    expectAccepted(modelURI(package), "16 textures")

    let variants: [(String, Data)] = [
        ("broken JSON", Data("{".utf8)),
        ("missing FileReferences", Data(#"{"Version":3}"#.utf8)),
        ("zero textures", manifest(textures: [])),
        ("17 textures", manifest(textures: many))
    ]
    for (name, data) in variants {
        write(data, manifestURL)
        eq(failureCode(modelURI(package)), "invalid-input", name)
    }
}

cases["E9"] = {
    let package = freshPackage()
    let marker = package.appendingPathComponent(markerName)

    var calls = 0
    var control = BroadcastLive2DPackageReader(assetsRoot: root, policy: BroadcastLive2DMemoryPolicy())
    control.afterReadHook = { calls += 1 }
    _ = try control.read(try control.parse(modelURI: modelURI(package)))
    eq(calls, 1, "afterReadHook runs once per read")

    var removals = 0
    var reader = BroadcastLive2DPackageReader(assetsRoot: root, policy: BroadcastLive2DMemoryPolicy())
    reader.afterReadHook = {
        removals += 1
        remove(marker)
    }
    do {
        _ = try reader.read(try reader.parse(modelURI: modelURI(package)))
        fail("read must fail when the commit marker disappears during the read")
    } catch {
        eq(BroadcastLive2DRenderError.failureCode(for: error), "model-not-found", "marker removed during read")
    }
    eq(removals, 1, "the hook removed the marker")
    expect(!files.fileExists(atPath: marker.path), "marker is gone")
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

const budgetHarness = String.raw`
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
func eq<T: Equatable>(_ actual: T, _ expected: T, _ name: String) {
    if actual != expected { fail("\(name)\nExpected \(expected)\nActual \(actual)") }
}

guard CommandLine.arguments.count > 1 else { fail("usage: <work directory>") }
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true).resolvingSymlinksInPath()
    .appendingPathComponent("assets", isDirectory: true)
let package = root.appendingPathComponent("live2d-package-x", isDirectory: true)
let MiB: UInt64 = 1024 * 1024
let mocData = Data("MOC3-fixture-bytes".utf8)

func write(_ data: Data, _ name: String) {
    let url = package.appendingPathComponent(name)
    do {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url)
    } catch {
        fail("fixture write failed: \(url.path): \(error)")
    }
}

let manifest: [String: Any] = [
    "Version": 3,
    "FileReferences": ["Moc": "X.moc3", "Textures": ["textures/a.png", "textures/b.png"]]
]
write(try! JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys, .withoutEscapingSlashes]), "X.model3.json")
write(mocData, "X.moc3")
write(Data(repeating: 0x41, count: Int(MiB)), "textures/a.png")
write(Data(repeating: 0x42, count: Int(MiB)), "textures/b.png")
write(Data("MobileLiveCaster Live2D package committed 1\n".utf8), ".live2d-package-committed-v1")

let policy = BroadcastLive2DMemoryPolicy()
// 圧縮テクスチャの予算が 0 になる残量
let base = policy.reserveBytes + policy.estimatedCostBytes(mocBytes: UInt64(mocData.count), decodedTextureBytes: 0)

func attempt(_ availableBytes: UInt64?) -> (code: String, hookCalls: Int, textureBytes: [Int]) {
    var hookCalls = 0
    var reader = BroadcastLive2DPackageReader(assetsRoot: root, policy: policy)
    reader.afterReadHook = { hookCalls += 1 }
    do {
        let reference = try reader.parse(modelURI: package.appendingPathComponent("X.model3.json").absoluteString)
        let model: BroadcastLive2DPackage
        if let availableBytes {
            model = try reader.read(reference, availableBytes: availableBytes)
        } else {
            model = try reader.read(reference)
        }
        return ("accepted", hookCalls, model.textures.map { $0.count })
    } catch {
        return (BroadcastLive2DRenderError.failureCode(for: error), hookCalls, [])
    }
}

func expectAccepted(_ availableBytes: UInt64?, _ name: String) {
    let result = attempt(availableBytes)
    eq(result.code, "accepted", name)
    eq(result.hookCalls, 1, "\(name): afterReadHook")
    eq(result.textureBytes, [Int(MiB), Int(MiB)], "\(name): textures")
}

func expectMemoryPressure(_ availableBytes: UInt64, _ name: String) {
    let result = attempt(availableBytes)
    eq(result.code, "memory-pressure", name)
    eq(result.hookCalls, 0, "\(name): afterReadHook must not run")
}

expectMemoryPressure(base + MiB + MiB / 2, "budget 1.5 MiB for 2 MiB of textures")
expectMemoryPressure(base + 2 * MiB - 1, "budget one byte short")
expectMemoryPressure(base + MiB - 1, "budget smaller than the first texture")
expectMemoryPressure(base, "budget zero")
expectMemoryPressure(1, "available below the reserve must not underflow")
expectAccepted(base + 2 * MiB, "budget equal to the total")
expectAccepted(0, "unknown budget")
expectAccepted(nil, "read(_:) without the new argument")
print("OK E11")
`;
