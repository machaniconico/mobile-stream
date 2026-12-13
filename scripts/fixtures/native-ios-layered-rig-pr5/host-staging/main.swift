import Foundation

// Behavioral harness for PR 5 SPEC §7.6 (host staging + scene handoff).
// One line per case: `PASS <id>` or `FAIL <id> <detail>`. The final line is `COMPLETE <count>`.
// argv[1] is a context JSON written by scripts/native-ios-layered-rig-host-staging.test.mjs.

typealias Staging = LiveCasterLayeredRigPackageStaging
typealias Handoff = LiveCasterLayeredRigSceneHandoff
typealias Pose = BroadcastLayeredRigPoseValues
typealias Contract = BroadcastLayeredRigPackageContract
typealias StageResult = Result<Staging.StagedPackage, Staging.StagingError>

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

func expect(_ condition: Bool, _ message: @autoclosure () -> String) throws {
    if !condition { throw Failure(message()) }
}

final class Box<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: T?
    func set(_ value: T) { lock.lock(); stored = value; lock.unlock() }
    func get() -> T? { lock.lock(); defer { lock.unlock() }; return stored }
}

final class ResultList: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [StageResult] = []
    func add(_ value: StageResult) { lock.lock(); stored.append(value); lock.unlock() }
    var all: [StageResult] { lock.lock(); defer { lock.unlock() }; return stored }
}

var reportedIDs: [String] = []

func report(_ id: String, _ body: () throws -> Void) {
    reportedIDs.append(id)
    let line: String
    do {
        try body()
        line = "PASS \(id)"
    } catch {
        let detail = "\(error)".replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\r", with: " ")
        line = "FAIL \(id) \(detail)"
    }
    print(line)
    fflush(stdout)
}

// MARK: - Context

let contextURL = URL(fileURLWithPath: CommandLine.arguments[1])
guard let contextObject = try? JSONSerialization.jsonObject(with: Data(contentsOf: contextURL)) as? [String: Any],
      let fixturePath = contextObject["fixture"] as? String,
      let scratchPath = contextObject["scratch"] as? String,
      let validPackagePath = contextObject["validPackage"] as? String,
      let expectedDigest = contextObject["expectedDigest"] as? String else {
    FileHandle.standardError.write(Data("invalid harness context\n".utf8))
    exit(2)
}

let fm = FileManager.default
let scratchRoot = URL(fileURLWithPath: scratchPath, isDirectory: true)
let validPackage = URL(fileURLWithPath: validPackagePath, isDirectory: true)
let expectedPackageID = "rig-" + expectedDigest
let packageFileNames = ["rig.json"] + Contract.layerIds.map { $0 + ".png" }
let hashA = String(repeating: "a", count: 64)
let hashB = String(repeating: "b", count: 64)

// MARK: - File helpers

struct CaseDir {
    let root: URL
    let assets: URL
    let source: URL
    var packagesRoot: URL { assets.appendingPathComponent("layered-rig-packages", isDirectory: true) }
}

func makeCase(_ name: String) throws -> CaseDir {
    let root = scratchRoot.appendingPathComponent(name, isDirectory: true)
    let assets = root.appendingPathComponent("scene-assets", isDirectory: true)
    let source = root.appendingPathComponent("source", isDirectory: true)
    try fm.createDirectory(at: assets, withIntermediateDirectories: true)
    try fm.copyItem(at: validPackage, to: source)
    return CaseDir(root: root, assets: assets, source: source)
}

func listing(_ url: URL) -> [String] {
    ((try? fm.contentsOfDirectory(atPath: url.path)) ?? []).sorted()
}

func publishedNames(_ c: CaseDir) -> [String] { listing(c.packagesRoot).filter { $0.hasPrefix("rig-") } }
func stagingNames(_ c: CaseDir) -> [String] { listing(c.packagesRoot).filter { $0.hasPrefix(".staging-") } }

func attributes(_ url: URL) -> [FileAttributeKey: Any]? { try? fm.attributesOfItem(atPath: url.path) }
func permissions(_ url: URL) -> Int? { (attributes(url)?[.posixPermissions] as? NSNumber).map { $0.intValue & 0o777 } }
func inode(_ url: URL) -> UInt64? { (attributes(url)?[.systemFileNumber] as? NSNumber)?.uint64Value }
func isRegularFile(_ url: URL) -> Bool { (attributes(url)?[.type] as? FileAttributeType) == .typeRegular }
func isRealDirectory(_ url: URL) -> Bool { (attributes(url)?[.type] as? FileAttributeType) == .typeDirectory }
func exists(_ url: URL) -> Bool { attributes(url) != nil }

func requireCompletePackage(_ directory: URL, equalTo source: URL, label: String) throws {
    try expect(isRealDirectory(directory), "\(label): not a real directory")
    try expect(listing(directory) == packageFileNames.sorted(), "\(label): file set differs: \(listing(directory))")
    for name in packageFileNames {
        let file = directory.appendingPathComponent(name)
        try expect(isRegularFile(file), "\(label): \(name) is not a regular file")
        try expect(permissions(file) == 0o600, "\(label): \(name) mode \(String(describing: permissions(file)))")
        let actual = try Data(contentsOf: file)
        let original = try Data(contentsOf: source.appendingPathComponent(name))
        try expect(actual == original, "\(label): \(name) content differs")
    }
    try expect(Contract.validateDirectory(atPath: directory.path).ok, "\(label): contract rejects the published package")
}

func attempt(_ c: CaseDir, source: URL? = nil, assets: URL? = nil, retain: Set<String> = [],
             shouldContinue: () -> Bool = { true }, hooks: Staging.TestHooks? = nil) throws -> StageResult {
    do {
        return .success(try Staging.stage(
            sourceDirectory: source ?? c.source, sceneAssetsDirectory: assets ?? c.assets,
            retainPackageIDs: retain, shouldContinue: shouldContinue, hooks: hooks
        ))
    } catch let error as Staging.StagingError {
        return .failure(error)
    }
}

func requireStaged(_ result: StageResult, label: String) throws -> Staging.StagedPackage {
    switch result {
    case .success(let staged): return staged
    case .failure(let error): throw Failure("\(label): unexpected failure \(error.code)")
    }
}

func requireStageError(_ result: StageResult, _ code: String, label: String) throws {
    switch result {
    case .success(let staged): throw Failure("\(label): expected \(code), staged \(staged.packageID)")
    case .failure(let error): try expect(error.code == code, "\(label): expected \(code), got \(error.code)")
    }
}

func fakePackageID(_ n: Int) -> String {
    "rig-" + String(repeating: String(n % 16, radix: 16), count: 64)
}

func createFakePackage(_ c: CaseDir, id: String) throws {
    let directory = c.packagesRoot.appendingPathComponent(id, isDirectory: true)
    try fm.createDirectory(at: directory, withIntermediateDirectories: true)
    try Data("marker".utf8).write(to: directory.appendingPathComponent("marker"))
}

func createPackagesRoot(_ c: CaseDir) throws {
    try fm.createDirectory(at: c.packagesRoot, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
}

// MARK: - Staging cases

report("SW-S1") {
    let c = try makeCase("s1")
    let staged = try requireStaged(try attempt(c), label: "stage")
    try expect(staged.packageID == expectedPackageID, "id \(staged.packageID) != \(expectedPackageID)")
    try expect(staged.packageHash == expectedDigest, "hash \(staged.packageHash)")
    try expect(staged.alreadyPresent == false, "alreadyPresent")
    try expect(publishedNames(c) == [expectedPackageID], "published \(publishedNames(c))")
    try requireCompletePackage(c.packagesRoot.appendingPathComponent(expectedPackageID), equalTo: c.source, label: "published")
}

report("SW-S2") {
    let c = try makeCase("s2")
    let first = try requireStaged(try attempt(c), label: "first")
    let directory = c.packagesRoot.appendingPathComponent(first.packageID)
    let before = inode(directory)
    let second = try requireStaged(try attempt(c), label: "second")
    try expect(first.alreadyPresent == false, "first alreadyPresent")
    try expect(second.alreadyPresent == true, "second alreadyPresent")
    try expect(second.packageID == first.packageID && second.packageHash == first.packageHash, "ids differ")
    try expect(before != nil && inode(directory) == before, "inode changed \(String(describing: before)) -> \(String(describing: inode(directory)))")
    try expect(publishedNames(c).count == 1 && stagingNames(c).isEmpty, "leftovers \(listing(c.packagesRoot))")
}

report("SW-S3") {
    let c = try makeCase("s3")
    var hookCalls = 0
    var duringPublish: [String] = []
    var hooks = Staging.TestHooks()
    hooks.beforePublish = { _ in
        hookCalls += 1
        duringPublish = listing(c.packagesRoot).filter { $0.hasPrefix("rig-") }
    }
    let staged = try requireStaged(try attempt(c, hooks: hooks), label: "stage")
    try expect(hookCalls == 1, "beforePublish called \(hookCalls) times")
    try expect(duringPublish.isEmpty, "visible before publish: \(duringPublish)")
    try expect(publishedNames(c) == [staged.packageID], "published \(publishedNames(c))")
    try requireCompletePackage(c.packagesRoot.appendingPathComponent(staged.packageID), equalTo: c.source, label: "published")
}

report("SW-S4") {
    struct InjectedFailure: Error {}
    let c = try makeCase("s4")
    var hooks = Staging.TestHooks()
    hooks.beforePublish = { _ in throw InjectedFailure() }
    try requireStageError(try attempt(c, hooks: hooks), "E_RIG_STAGE_IO", label: "publish failure")
    try expect(publishedNames(c).isEmpty, "published \(publishedNames(c))")
    try expect(stagingNames(c).isEmpty, "staging leftovers \(stagingNames(c))")
}

report("SW-S5") {
    typealias Prepare = (CaseDir) throws -> URL
    let cases: [(String, String, Prepare)] = [
        ("png-symlink", "E_FS_SYMLINK", { c in
            let png = c.source.appendingPathComponent("face.png")
            try fm.removeItem(at: png)
            try fm.createSymbolicLink(at: png, withDestinationURL: c.source.appendingPathComponent("rig.json"))
            return c.source
        }),
        ("root-symlink", "E_FS_ROOT_INVALID", { c in
            let link = c.root.appendingPathComponent("source-link", isDirectory: true)
            try fm.createSymbolicLink(at: link, withDestinationURL: c.source)
            return link
        }),
        ("extra-file", "E_FS_UNEXPECTED_ENTRY", { c in
            try Data("x".utf8).write(to: c.source.appendingPathComponent("extra.txt"))
            return c.source
        }),
        ("fifo-texture", "E_FS_NOT_REGULAR", { c in
            let png = c.source.appendingPathComponent("face.png")
            try fm.removeItem(at: png)
            guard mkfifo(png.path, 0o600) == 0 else { throw Failure("mkfifo failed errno \(errno)") }
            return c.source
        }),
        ("rig-json-oversize", "E_JSON_TOO_LARGE", { c in
            let url = c.source.appendingPathComponent("rig.json")
            var data = try Data(contentsOf: url)
            try expect(data.count < 262_145, "base rig.json already too large")
            data.append(Data(repeating: 0x20, count: 262_145 - data.count))
            try data.write(to: url)
            return c.source
        }),
        ("ihdr-mismatch", "E_PNG_IHDR_MISMATCH", { c in
            let url = c.source.appendingPathComponent("face.png")
            var data = try Data(contentsOf: url)
            data[data.startIndex + 19] = 0x2d   // width 300 -> 301
            try data.write(to: url)
            return c.source
        }),
        ("png-missing", "E_FS_MISSING_TEXTURE", { c in
            try fm.removeItem(at: c.source.appendingPathComponent("face.png"))
            return c.source
        })
    ]
    for (name, code, prepare) in cases {
        let c = try makeCase("s5-\(name)")
        let source = try prepare(c)
        let done = DispatchSemaphore(value: 0)
        let outcome = Box<StageResult>()
        let thrown = Box<String>()
        let started = Date()
        Thread.detachNewThread {
            do { outcome.set(try attempt(c, source: source)) } catch { thrown.set("\(error)") }
            done.signal()
        }
        if done.wait(timeout: .now() + 5) == .timedOut { throw Failure("\(name): stage did not return within 5 s") }
        try expect(Date().timeIntervalSince(started) < 5, "\(name): too slow")
        if let message = thrown.get() { throw Failure("\(name): unexpected error \(message)") }
        guard let result = outcome.get() else { throw Failure("\(name): no result") }
        try requireStageError(result, code, label: name)
        try expect(publishedNames(c).isEmpty, "\(name): published \(publishedNames(c))")
        try expect(stagingNames(c).isEmpty, "\(name): staging leftovers \(stagingNames(c))")
    }
}

report("SW-S6") {
    let swaps: [(String, (URL) throws -> Void)] = [
        ("symlink", { source in
            let png = source.appendingPathComponent("face.png")
            try fm.removeItem(at: png)
            try fm.createSymbolicLink(at: png, withDestinationURL: source.appendingPathComponent("rig.json"))
        }),
        ("different-content", { source in
            let url = source.appendingPathComponent("face.png")
            var data = try Data(contentsOf: url)
            data[data.startIndex + 19] = 0x2d   // IHDR width no longer matches rig.json
            try fm.removeItem(at: url)
            try data.write(to: url)
        })
    ]
    for (name, swap) in swaps {
        let c = try makeCase("s6-\(name)")
        var hookCalls = 0
        var swapError: Error?
        var hooks = Staging.TestHooks()
        hooks.afterSourceValidation = {
            hookCalls += 1
            do { try swap(c.source) } catch { swapError = error }
        }
        let result = try attempt(c, hooks: hooks)
        try expect(swapError == nil, "\(name): swap failed \(String(describing: swapError))")
        try expect(hookCalls == 1, "\(name): afterSourceValidation called \(hookCalls) times")
        try requireStageError(result, "E_RIG_STAGE_SOURCE_CHANGED", label: name)
        try expect(publishedNames(c).isEmpty, "\(name): published \(publishedNames(c))")
        try expect(stagingNames(c).isEmpty, "\(name): staging leftovers \(stagingNames(c))")
    }
}

report("SW-S7") {
    // (a) the packages root is a symlink to a directory outside the scene assets.
    let a = try makeCase("s7-root-link")
    let outside = a.root.appendingPathComponent("outside", isDirectory: true)
    try fm.createDirectory(at: outside, withIntermediateDirectories: false)
    try fm.createSymbolicLink(at: a.packagesRoot, withDestinationURL: outside)
    try requireStageError(try attempt(a), "E_RIG_STAGE_ROOT_INVALID", label: "packages root symlink")
    try expect(listing(outside).isEmpty, "wrote through the packages root link: \(listing(outside))")

    // (b) scene-assets itself is a symlink.
    let b = try makeCase("s7-assets-link")
    let realAssets = b.root.appendingPathComponent("real-assets", isDirectory: true)
    try fm.createDirectory(at: realAssets, withIntermediateDirectories: false)
    let linkedAssets = b.root.appendingPathComponent("linked-assets", isDirectory: true)
    try fm.createSymbolicLink(at: linkedAssets, withDestinationURL: realAssets)
    try requireStageError(try attempt(b, assets: linkedAssets), "E_RIG_STAGE_ROOT_INVALID", label: "scene-assets symlink")
    try expect(listing(realAssets).isEmpty, "wrote through the scene-assets link: \(listing(realAssets))")
}

report("SW-S8") {
    let c = try makeCase("s8")
    try expect(!exists(c.packagesRoot), "root exists before staging")
    _ = try requireStaged(try attempt(c), label: "stage")
    try expect(isRealDirectory(c.packagesRoot), "root not created")
    try expect(permissions(c.packagesRoot) == 0o700, "root mode \(String(describing: permissions(c.packagesRoot)))")
}

report("SW-S9") {
    let c = try makeCase("s9")
    try createPackagesRoot(c)
    let root = c.packagesRoot
    for name in [".staging-x", ".trash-y", "live2d-package-z", ".scene-asset-staging-w"] {
        let directory = root.appendingPathComponent(name, isDirectory: true)
        try fm.createDirectory(at: directory, withIntermediateDirectories: false)
        try Data("leftover".utf8).write(to: directory.appendingPathComponent("file"))
    }
    try Data("png".utf8).write(to: root.appendingPathComponent("foo.png"))
    _ = try requireStaged(try attempt(c), label: "stage")
    try expect(!exists(root.appendingPathComponent(".staging-x")), ".staging-x survived")
    try expect(!exists(root.appendingPathComponent(".trash-y")), ".trash-y survived")
    for name in ["live2d-package-z", "foo.png", ".scene-asset-staging-w"] {
        try expect(exists(root.appendingPathComponent(name)), "\(name) was removed")
    }
}

report("SW-S10") {
    let c = try makeCase("s10")
    let a = fakePackageID(1)
    let b = fakePackageID(2)
    try createFakePackage(c, id: a)
    try createFakePackage(c, id: b)
    let staged = try requireStaged(try attempt(c, retain: [a]), label: "stage")
    try expect(publishedNames(c) == [a, staged.packageID].sorted(), "published \(publishedNames(c))")
    try expect(!exists(c.packagesRoot.appendingPathComponent(b)), "unretained package survived")
    try expect(exists(c.packagesRoot.appendingPathComponent(a).appendingPathComponent("marker")), "retained package damaged")
}

report("SW-S11") {
    let c = try makeCase("s11")
    let ids = (0..<Staging.maximumStoredPackageCount).map { fakePackageID($0) }
    try expect(ids.count == 16 && Set(ids).count == 16, "fixture ids")
    for id in ids { try createFakePackage(c, id: id) }
    try requireStageError(try attempt(c, retain: Set(ids)), "E_RIG_STAGE_QUOTA", label: "quota")
    try expect(publishedNames(c) == ids.sorted(), "published \(publishedNames(c))")
    for id in ids {
        try expect(exists(c.packagesRoot.appendingPathComponent(id).appendingPathComponent("marker")), "\(id) damaged")
    }
    try expect(stagingNames(c).isEmpty, "staging leftovers \(stagingNames(c))")
}

report("SW-S12") {
    let c = try makeCase("s12")
    var calls = 0
    let result = try attempt(c, shouldContinue: {
        calls += 1
        return calls < 3
    })
    try requireStageError(result, "E_RIG_STAGE_CANCELLED", label: "cancel")
    try expect(calls >= 3, "shouldContinue was consulted only \(calls) times")
    try expect(publishedNames(c).isEmpty, "published \(publishedNames(c))")
    try expect(stagingNames(c).isEmpty, "staging leftovers \(stagingNames(c))")
}

report("SW-S13") {
    let c = try makeCase("s13")
    try createPackagesRoot(c)
    let corrupted = c.packagesRoot.appendingPathComponent(expectedPackageID, isDirectory: true)
    try fm.createDirectory(at: corrupted, withIntermediateDirectories: false)
    try Data("not a package".utf8).write(to: corrupted.appendingPathComponent("rig.json"))
    let staged = try requireStaged(try attempt(c), label: "stage")
    try expect(staged.packageID == expectedPackageID, "id \(staged.packageID)")
    try expect(staged.alreadyPresent == false, "corrupted directory was treated as present")
    try requireCompletePackage(corrupted, equalTo: c.source, label: "replacement")
    let recomputed = BroadcastLayeredRigPackageDigest.digest(directoryAtPath: corrupted.path)
    try expect(recomputed.digest == expectedDigest, "digest after replacement \(String(describing: recomputed.digest))")
    try expect(stagingNames(c).isEmpty, "staging leftovers \(stagingNames(c))")
}

report("SW-S14") {
    let c = try makeCase("s14")
    let results = ResultList()
    let errors = Box<String>()
    DispatchQueue.concurrentPerform(iterations: 2) { _ in
        do { results.add(try attempt(c)) } catch { errors.set("\(error)") }
    }
    if let message = errors.get() { throw Failure("unexpected error \(message)") }
    try expect(results.all.count == 2, "results \(results.all.count)")
    for result in results.all {
        let staged = try requireStaged(result, label: "concurrent stage")
        try expect(staged.packageID == expectedPackageID, "id \(staged.packageID)")
    }
    try expect(publishedNames(c) == [expectedPackageID], "published \(publishedNames(c))")
    try expect(stagingNames(c).isEmpty, "staging leftovers \(stagingNames(c))")
    try requireCompletePackage(c.packagesRoot.appendingPathComponent(expectedPackageID), equalTo: c.source, label: "published")
}

report("SW-S15") {
    let c = try makeCase("s15")
    let staged = try requireStaged(try attempt(c), label: "first stage")
    let published = c.packagesRoot.appendingPathComponent(staged.packageID, isDirectory: true)
    try requireStageError(try attempt(c, source: published, retain: [staged.packageID]), "E_RIG_STAGE_SOURCE_INVALID", label: "source inside root")
    try expect(publishedNames(c) == [staged.packageID], "published \(publishedNames(c))")
    try requireCompletePackage(published, equalTo: c.source, label: "published package intact")
}

report("SW-S16") {
    let c = try makeCase("s16")
    let staged = try requireStaged(try attempt(c), label: "stage")
    let published = c.packagesRoot.appendingPathComponent(staged.packageID, isDirectory: true)
    let other = fakePackageID(7)
    try createFakePackage(c, id: other)
    let decoys = [".staging-1", "live2d-package-a"]
    for name in decoys {
        try fm.createDirectory(at: c.packagesRoot.appendingPathComponent(name), withIntermediateDirectories: false)
    }
    let outsideTarget = c.assets.appendingPathComponent("x", isDirectory: true)
    try fm.createDirectory(at: outsideTarget, withIntermediateDirectories: false)

    try expect(try Staging.discard(packageID: staged.packageID, sceneAssetsDirectory: c.assets) == true, "first discard")
    try expect(!exists(published), "package survived discard")
    try expect(try Staging.discard(packageID: staged.packageID, sceneAssetsDirectory: c.assets) == false, "second discard")
    for invalid in ["../x", "", ".staging-1", "live2d-package-a"] {
        do {
            _ = try Staging.discard(packageID: invalid, sceneAssetsDirectory: c.assets)
            throw Failure("discard accepted \(invalid.debugDescription)")
        } catch let error as Staging.StagingError {
            try expect(error.code == "E_RIG_STAGE_PACKAGE_ID", "\(invalid.debugDescription): code \(error.code)")
        }
        try expect(exists(c.packagesRoot.appendingPathComponent(other).appendingPathComponent("marker")), "\(invalid.debugDescription): removed another package")
        try expect(exists(outsideTarget), "\(invalid.debugDescription): removed a sibling directory")
        for name in decoys {
            try expect(exists(c.packagesRoot.appendingPathComponent(name)), "\(invalid.debugDescription): removed \(name)")
        }
    }
}

// MARK: - Handoff helpers

func jsonText(_ object: Any, sorted: Bool = false) throws -> String {
    let options: JSONSerialization.WritingOptions = sorted ? [.sortedKeys] : []
    return String(decoding: try JSONSerialization.data(withJSONObject: object, options: options), as: UTF8.self)
}

func parseNodes(_ text: String) throws -> [[String: Any]] {
    guard let nodes = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String: Any]] else {
        throw Failure("not an array of objects: \(text.prefix(120))")
    }
    return nodes
}

func node(_ id: String, _ kind: String, order: Int?, payload: [String: Any] = [:], extra: [String: Any] = [:]) -> [String: Any] {
    var result: [String: Any] = ["id": id, "kind": kind, "transform": ["x": 0.1, "y": 0.2, "width": 0.3, "height": 0.4], "payload": payload]
    if let order { result["order"] = order }
    for (key, value) in extra { result[key] = value }
    return result
}

func rigPayload(directory: Any = "rig-a", hash: Any? = nil, yaw: Double = 0.5) -> [String: Any] {
    var payload: [String: Any] = [
        "packageDirectory": directory, "headYaw": yaw, "headPitch": 0.25, "headRoll": -0.125, "mouthOpen": 0.75,
        "blink": 0.5, "blinkL": 0.25, "blinkR": 0.875, "breathing": 0.5, "unknownKey": 7
    ]
    if let hash { payload["packageHash"] = hash }
    return payload
}

func equalJSON(_ left: Any, _ right: Any) -> Bool { (left as AnyObject).isEqual(right) }

func rigNode(in nodes: [[String: Any]]) -> [String: Any]? { nodes.first { ($0["kind"] as? String) == "layered-rig" } }
func payloadKeys(_ node: [String: Any]?) -> Set<String> { Set(((node?["payload"] as? [String: Any]) ?? [:]).keys) }

func splitEnabled(_ text: String) -> Handoff.Split { Handoff.split(renderGraphJSON: text, featureEnabled: true) }

// MARK: - Split cases

report("SW-H1") {
    let inputs = [
        #"[ {"id" : "s",  "kind":"screen", "order":0 ,"payload":{"x":1.0,"y":1e2, "z":0.10, "u":"é"} } ,"# + "\n" +
        #"  {"id":"i","kind":"image","order":1,"payload":{ } } ]"# + "\n",
        "[]",
        #"[{"payload":{"b":2,"a":1},"kind":"solid","id":"c","order":3}]"#
    ]
    for input in inputs {
        for enabled in [true, false] {
            let result = Handoff.split(renderGraphJSON: input, featureEnabled: enabled)
            try expect(result.structuralRenderGraphJSON == input, "output differs for enabled=\(enabled): \(result.structuralRenderGraphJSON.prefix(120))")
            try expect(result.containsLayeredRig == false, "containsLayeredRig")
        }
    }
}

report("SW-H2") {
    let inputs = [
        #"[{"id":"a","kind":"layered-rig","payload":"#,
        #"{"kind":"layered-rig","nodes":[]}"#,
        #"[{"id":"a","kind":"image","order":0,"payload":{"label":"layered-rig"}}]"#,
        #"["layered-rig",1]"#,
        #"[{"id":"a","kind":"layered-rig-extra","order":0,"payload":{}}]"#,
        "layered-rig"
    ]
    for input in inputs {
        for enabled in [true, false] {
            let result = Handoff.split(renderGraphJSON: input, featureEnabled: enabled)
            try expect(result.structuralRenderGraphJSON == input, "output differs for \(input.prefix(60)) enabled=\(enabled)")
            try expect(result.containsLayeredRig == false, "containsLayeredRig for \(input.prefix(60))")
        }
    }
}

report("SW-H3") {
    let screen = node("s", "screen", order: 0, payload: ["x": 1])
    let image = node("i", "image", order: 2, payload: ["label": "layered-rig", "n": 0.5])
    let input = try jsonText([screen, node("r", "layered-rig", order: 1, payload: rigPayload(hash: hashA)), image])
    let result = Handoff.split(renderGraphJSON: input, featureEnabled: false)
    try expect(result.containsLayeredRig == false, "containsLayeredRig")
    let nodes = try parseNodes(result.structuralRenderGraphJSON)
    try expect(nodes.count == 2 && rigNode(in: nodes) == nil, "rig node survived: \(nodes.count)")
    try expect(equalJSON(nodes, [screen, image]), "other nodes changed")
}

report("SW-H4") {
    let screen = node("s", "screen", order: 0)
    for hash in [hashA, nil] as [String?] {
        let rig = node("r", "layered-rig", order: 1, payload: rigPayload(hash: hash), extra: ["opacity": 0.5])
        let result = splitEnabled(try jsonText([screen, rig]))
        try expect(result.containsLayeredRig, "containsLayeredRig")
        let nodes = try parseNodes(result.structuralRenderGraphJSON)
        guard let out = rigNode(in: nodes) else { throw Failure("rig node missing") }
        let expectedKeys: Set<String> = hash == nil ? ["packageDirectory"] : ["packageDirectory", "packageHash"]
        try expect(payloadKeys(out) == expectedKeys, "payload keys \(payloadKeys(out).sorted())")
        let payload = out["payload"] as? [String: Any]
        try expect(payload?["packageDirectory"] as? String == "rig-a", "packageDirectory")
        for key in ["id", "kind", "order", "transform", "opacity"] {
            try expect(equalJSON(out[key] as Any, rig[key] as Any), "node field \(key) changed")
        }
    }
}

report("SW-H5") {
    let paths: [(String, Any)] = [
        ("absolute", "/var/mobile/Containers/Shared/AppGroup/ABC/scene-assets/layered-rig-packages/rig-a"),
        ("file-url", "file:///private/var/x/rig-a"),
        ("dotdot", "../xsecret"),
        ("nested", "asecret/bsecret"),
        ("97-chars", String(repeating: "a", count: 97)),
        ("number", 5)
    ]
    for (name, value) in paths {
        let input = try jsonText([node("s", "screen", order: 0), node("r", "layered-rig", order: 1, payload: rigPayload(directory: value, hash: hashA))])
        let result = splitEnabled(input)
        let nodes = try parseNodes(result.structuralRenderGraphJSON)
        try expect(nodes.count == 2, "\(name): node count \(nodes.count)")
        guard let out = rigNode(in: nodes) else { throw Failure("\(name): rig node missing") }
        try expect(!payloadKeys(out).contains("packageDirectory"), "\(name): packageDirectory persisted")
        if let text = value as? String {
            for variant in [text, text.replacingOccurrences(of: "/", with: "\\/")] {
                try expect(!result.structuralRenderGraphJSON.contains(variant), "\(name): path text leaked")
            }
        }
    }
}

report("SW-H6") {
    let hashes: [(String, Any)] = [("valid", hashA), ("malformed", "NOT-A-HASH 123"), ("null", NSNull())]
    for (name, hash) in hashes {
        let input = try jsonText([node("s", "screen", order: 0), node("r", "layered-rig", order: 1, payload: rigPayload(hash: hash))])
        let nodes = try parseNodes(splitEnabled(input).structuralRenderGraphJSON)
        guard let out = rigNode(in: nodes), let payload = out["payload"] as? [String: Any], let value = payload["packageHash"] else {
            throw Failure("\(name): packageHash key missing")
        }
        try expect(equalJSON(value, hash), "\(name): value changed to \(value)")
        if hash is NSNull { try expect(value is NSNull, "null became \(type(of: value))") }
    }
}

report("SW-H7") {
    let inputs = [
        #"[{"id":"s","kind":"screen","order":0,"payload":{}},{"id":"r","kind":"layered-rig","order":1,"transform":{"x":0.1},"payload":{"packageDirectory":"rig-a","packageHash":"\#(hashA)","headYaw":0.1,"mouthOpen":0.2}}]"#,
        #"[{"order":0,"kind":"screen","id":"s","payload":{}},{"payload":{"mouthOpen":0.9,"packageHash":"\#(hashA)","headRoll":0.3,"blinkL":1,"packageDirectory":"rig-a","headYaw":-0.7},"transform":{"x":0.1},"kind":"layered-rig","order":1,"id":"r"}]"#,
        "[ {\"kind\" : \"screen\", \"id\":\"s\", \"payload\": {}, \"order\": 0},\n {\"order\":1, \"id\":\"r\", \"kind\":\"layered-rig\",\n  \"payload\":{\"breathing\":1, \"packageDirectory\":\"rig-a\", \"blink\":0.4, \"packageHash\":\"\(hashA)\", \"unknown\":true}, \"transform\":{\"x\":0.1}} ]"
    ]
    let outputs = inputs.map { splitEnabled($0) }
    for output in outputs { try expect(output.containsLayeredRig, "containsLayeredRig") }
    try expect(outputs[0].structuralRenderGraphJSON == outputs[1].structuralRenderGraphJSON, "input 1 vs 2 differ")
    try expect(outputs[0].structuralRenderGraphJSON == outputs[2].structuralRenderGraphJSON, "input 1 vs 3 differ")
    try expect(outputs[0].activeSourceID == "r", "activeSourceID \(String(describing: outputs[0].activeSourceID))")
}

report("SW-H8") {
    let base: [[String: Any]] = [
        node("s", "screen", order: 0, payload: ["x": 1]),
        node("r", "layered-rig", order: 1, payload: rigPayload(hash: hashA)),
        node("i", "image", order: 2, payload: ["label": "x"])
    ]
    let baseline = splitEnabled(try jsonText(base)).structuralRenderGraphJSON
    let mutations: [(String, ([[String: Any]]) -> [[String: Any]])] = [
        ("packageDirectory", { nodes in
            var nodes = nodes; var payload = nodes[1]["payload"] as! [String: Any]; payload["packageDirectory"] = "rig-b"; nodes[1]["payload"] = payload; return nodes
        }),
        ("packageHash", { nodes in
            var nodes = nodes; var payload = nodes[1]["payload"] as! [String: Any]; payload["packageHash"] = hashB; nodes[1]["payload"] = payload; return nodes
        }),
        ("transform", { nodes in
            var nodes = nodes; nodes[1]["transform"] = ["x": 0.5, "y": 0.2, "width": 0.3, "height": 0.4]; return nodes
        }),
        ("order", { nodes in
            var nodes = nodes; nodes[1]["order"] = 5; return nodes
        }),
        ("id", { nodes in
            var nodes = nodes; nodes[1]["id"] = "r2"; return nodes
        }),
        ("other-node-payload", { nodes in
            var nodes = nodes; nodes[2]["payload"] = ["label": "y"]; return nodes
        })
    ]
    try expect(!baseline.isEmpty, "baseline empty")
    for (name, mutate) in mutations {
        let changed = splitEnabled(try jsonText(mutate(base))).structuralRenderGraphJSON
        try expect(changed != baseline, "\(name): structural JSON did not change")
    }
}

report("SW-H9") {
    guard let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: fixturePath))) as? [String: Any],
          let selectionCases = fixture["selectionCases"] as? [[String: Any]], !selectionCases.isEmpty else {
        throw Failure("selectionCases missing from the shared fixture")
    }
    for selectionCase in selectionCases {
        let id = selectionCase["id"] as? String ?? "?"
        guard let specs = selectionCase["nodes"] as? [[String: Any]], let expected = selectionCase["expect"] as? [String: Any] else {
            throw Failure("\(id): malformed fixture case")
        }
        var nodes: [[String: Any]] = []
        for (index, spec) in specs.enumerated() {
            let kind = spec["kind"] as? String ?? ""
            let nodeID = spec["id"] as? String ?? "node-\(index)"
            let payload: [String: Any] = kind == "layered-rig" ? rigPayload(yaw: Double(index + 1) / 10) : [:]
            nodes.append(node(nodeID, kind, order: spec["order"] as? Int, payload: payload))
        }
        let result = splitEnabled(try jsonText(nodes))
        let expectedID = expected["activeID"] as? String
        try expect(result.activeSourceID == expectedID, "\(id): activeSourceID \(String(describing: result.activeSourceID)) != \(String(describing: expectedID))")
        if let expectedID {
            guard let index = nodes.firstIndex(where: { ($0["id"] as? String) == expectedID }) else { throw Failure("\(id): active id not in graph") }
            try expect(result.activePose?.headYaw == Double(index + 1) / 10, "\(id): activePose \(String(describing: result.activePose))")
            try expect(result.containsLayeredRig, "\(id): containsLayeredRig")
        } else {
            try expect(result.activePose == nil, "\(id): activePose should be nil")
        }
    }
}

report("SW-H10") {
    let input = #"[{"id":"s","kind":"screen","order":0,"payload":{"v":0.1,"big":9007199254740991,"u":"日本語 é ✓ 😀","nested":"{\"a\":[1,2],\"b\":\"c\"}","neg":-1.5e-7,"flag":true,"nothing":null}},"#
        + #"{"id":"r","kind":"layered-rig","order":1,"payload":{"packageDirectory":"rig-a","headYaw":0.3}},"#
        + #"{"id":"i","kind":"image","order":2,"payload":{"list":[1,2.5,"x",{"k":[]}],"empty":{}}}]"#
    let before = try parseNodes(input).filter { ($0["kind"] as? String) != "layered-rig" }
    let result = splitEnabled(input)
    let after = try parseNodes(result.structuralRenderGraphJSON)
    try expect(after.count == 3, "node count \(after.count)")
    let afterOthers = after.filter { ($0["kind"] as? String) != "layered-rig" }
    try expect(equalJSON(afterOthers, before), "non-rig nodes changed value")
    try expect(result.structuralRenderGraphJSON.contains("9007199254740991"), "large integer lost precision")
    try expect(result.structuralRenderGraphJSON.contains("日本語"), "unicode was escaped or lost")
}

report("SW-H11") {
    let input = try jsonText([
        node("s", "screen", order: 0, payload: ["b": 1, "a": 2, "c": ["z": 1, "y": 2]]),
        node("r", "layered-rig", order: 1, payload: rigPayload(hash: hashA)),
        node("i", "image", order: 2, payload: ["q": 1.5])
    ])
    let first = splitEnabled(input)
    let second = splitEnabled(input)
    try expect(first == second, "split results differ")
    try expect(first.structuralRenderGraphJSON == second.structuralRenderGraphJSON, "bytes differ")
    for _ in 0..<10 {
        try expect(splitEnabled(input).structuralRenderGraphJSON == first.structuralRenderGraphJSON, "bytes differ on repeat")
    }
}

report("SW-H12") {
    var poseOnlyCount = 0
    for bits in 0..<16 {
        let contains = bits & 1 != 0
        let same = bits & 2 != 0
        let transitionEmpty = bits & 4 != 0
        let handoff = bits & 8 != 0
        let next = Handoff.Split(structuralRenderGraphJSON: "S", containsLayeredRig: contains, activeSourceID: nil, activePose: nil)
        let decision = Handoff.decideUpdate(previousStructuralJSON: same ? "S" : "T", next: next, transitionJSONIsEmpty: transitionEmpty, hasActiveHandoff: handoff)
        let expected: Handoff.Decision = (contains && same && transitionEmpty && handoff) ? .poseOnly : .structural
        try expect(decision == expected, "bits \(bits): got \(decision), expected \(expected)")
        if decision == .poseOnly { poseOnlyCount += 1 }
    }
    try expect(poseOnlyCount == 1, "poseOnly combinations \(poseOnlyCount)")
    let next = Handoff.Split(structuralRenderGraphJSON: "S", containsLayeredRig: true, activeSourceID: nil, activePose: nil)
    try expect(Handoff.decideUpdate(previousStructuralJSON: nil, next: next, transitionJSONIsEmpty: true, hasActiveHandoff: true) == .structural, "nil previous")
}

// MARK: - Publisher cases

final class ManualClock {
    var now: Int64 = 0
    private var counter = 0
    private var tasks: [(due: Int64, order: Int, work: () -> Void)] = []

    func schedule(_ delayMs: Int64, _ work: @escaping () -> Void) {
        counter += 1
        tasks.append((now + max(0, delayMs), counter, work))
    }

    func advance(to target: Int64) {
        while let next = tasks.filter({ $0.due <= target }).min(by: { ($0.due, $0.order) < ($1.due, $1.order) }) {
            tasks.removeAll { $0.order == next.order }
            now = max(now, next.due)
            next.work()
        }
        now = max(now, target)
    }
}

final class PublisherRig {
    let clock = ManualClock()
    var writes: [[String: Any]] = []
    var sessions = 0
    var publisher: LiveCasterLayeredRigPosePublisher!

    init() {
        publisher = LiveCasterLayeredRigPosePublisher(
            write: { [unowned self] dictionary in self.writes.append(dictionary) },
            nowMs: { [unowned self] in self.clock.now },
            schedule: { [unowned self] delay, work in self.clock.schedule(delay, work) },
            makeSessionID: { [unowned self] in
                self.sessions += 1
                return "session-\(self.sessions)"
            }
        )
    }

    func sample(_ index: Int) throws -> BroadcastLayeredRigPoseSample {
        guard writes.indices.contains(index) else { throw Failure("write \(index) missing (have \(writes.count))") }
        guard let decoded = BroadcastLayeredRigPoseSample.decode(writes[index]) else { throw Failure("write \(index) does not decode") }
        return decoded
    }
}

func pose(_ v: Double) -> Pose {
    Pose(headYaw: v, headPitch: v / 2, headRoll: -v, mouthOpen: v, blinkL: v / 4, blinkR: v / 8, breathing: v)
}

report("SW-H13") {
    let rig = PublisherRig()
    rig.clock.advance(to: 1_000)
    rig.publisher.beginSession(handoffID: "handoff-1")
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.5))
    try expect(rig.writes.count == 1, "writes \(rig.writes.count)")
    let sample = try rig.sample(0)
    try expect(sample.sequence == 1, "sequence \(sample.sequence)")
    try expect(sample.handoffID == "handoff-1", "handoffID \(sample.handoffID)")
    try expect(sample.sessionID == "session-1", "sessionID \(sample.sessionID)")
    try expect(sample.sourceID == "src-1", "sourceID \(sample.sourceID)")
    try expect(sample.sessionStartedAtMs == 1_000, "sessionStartedAtMs \(sample.sessionStartedAtMs)")
    try expect(sample.pose == pose(0.5), "pose \(sample.pose)")
}

report("SW-H14") {
    let rig = PublisherRig()
    rig.publisher.beginSession(handoffID: "handoff-1")
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.125))
    rig.clock.advance(to: 10)
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.25))
    rig.clock.advance(to: 20)
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.5))
    try expect(rig.writes.count == 1, "burst wrote immediately: \(rig.writes.count)")
    rig.clock.advance(to: 65)
    try expect(rig.writes.count == 1, "wrote before the interval elapsed: \(rig.writes.count)")
    rig.clock.advance(to: 66)
    try expect(rig.writes.count == 2, "writes at 66 ms: \(rig.writes.count)")
    let first = try rig.sample(0)
    let second = try rig.sample(1)
    try expect(first.pose == pose(0.125) && first.sequence == 1, "first write \(first.pose) seq \(first.sequence)")
    try expect(second.pose == pose(0.5) && second.sequence == 2, "second write \(second.pose) seq \(second.sequence)")
    rig.clock.advance(to: 1_000)
    try expect(rig.writes.count == 2, "extra writes after the flush: \(rig.writes.count)")
}

report("SW-H15") {
    let rig = PublisherRig()
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.5))
    rig.clock.advance(to: 500)
    try expect(rig.writes.isEmpty, "wrote without a session: \(rig.writes.count)")
    rig.publisher.beginSession(handoffID: "handoff-1")
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.5))
    rig.publisher.endSession()
    let baseline = rig.writes.count
    rig.clock.advance(to: 1_000)
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.25))
    rig.clock.advance(to: 2_000)
    try expect(rig.writes.count == baseline, "wrote after the session ended: \(rig.writes.count) vs \(baseline)")
}

report("SW-H16") {
    let rig = PublisherRig()
    rig.publisher.beginSession(handoffID: "handoff-1")
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.5))
    rig.clock.advance(to: 5)
    rig.publisher.endSession()
    try expect(rig.writes.count == 2, "writes \(rig.writes.count)")
    let published = try rig.sample(0)
    let neutral = try rig.sample(1)
    try expect(neutral.sequence == published.sequence + 1, "sequence \(neutral.sequence) after \(published.sequence)")
    try expect(neutral.pose == .neutral, "neutral pose \(neutral.pose)")
    try expect(neutral.sessionID == published.sessionID && neutral.sourceID == "src-1", "session or source changed")
    rig.clock.advance(to: 1_000)
    try expect(rig.writes.count == 2, "writes after end \(rig.writes.count)")
}

report("SW-H17") {
    let rig = PublisherRig()
    rig.clock.advance(to: 100)
    rig.publisher.beginSession(handoffID: "handoff-1")
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.5))
    rig.clock.advance(to: 200)
    rig.publisher.beginSession(handoffID: "handoff-2")
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.25))
    rig.clock.advance(to: 400)
    try expect(rig.writes.count >= 2, "writes \(rig.writes.count)")
    let first = try rig.sample(0)
    let last = try rig.sample(rig.writes.count - 1)
    try expect(first.sessionID != last.sessionID, "session ids equal \(first.sessionID)")
    try expect(first.sequence == 1 && last.sequence == 1, "sequences \(first.sequence), \(last.sequence)")
    try expect(last.sessionStartedAtMs >= first.sessionStartedAtMs, "sessionStartedAt decreased")
    try expect(last.handoffID == "handoff-2" && first.handoffID == "handoff-1", "handoff ids")
    try expect(last.pose == pose(0.25), "last pose \(last.pose)")
}

report("SW-H18") {
    let rig = PublisherRig()
    rig.clock.advance(to: 1_000)
    rig.publisher.beginSession(handoffID: "handoff-1")
    rig.publisher.publish(sourceID: "src-1", pose: pose(0.5))
    try expect(rig.writes.count == 1, "writes \(rig.writes.count)")
    var receiver = BroadcastLayeredRigPoseReceiver(handoffID: "handoff-1")
    let offer = receiver.offer(rig.writes[0], nowMs: 5_000)
    try expect(offer == .accepted, "offer \(offer)")
    let resolved = receiver.resolve(activeSourceID: "src-1", fallback: .neutral, nowMs: 5_000)
    try expect(resolved.pose == pose(0.5) && resolved.stale == false, "resolved \(resolved)")
    var other = BroadcastLayeredRigPoseReceiver(handoffID: "handoff-other")
    try expect(other.offer(rig.writes[0], nowMs: 5_000) == .rejected("handoff"), "other handoff accepted")
}

// MARK: - Evidence cases

let evidenceKeys = [
    "layeredRigSourceCount", "layeredRigIgnoredSourceCount", "layeredRigStatus", "layeredRigFailureCode",
    "layeredRigRenderedSourceCount", "layeredRigMemoryTier", "layeredRigOutputEdge", "layeredRigRenderAttemptCount",
    "layeredRigRenderSuccessCount", "layeredRigCoalescedPoseCount", "layeredRigStaleDiscardCount",
    "layeredRigPoseAcceptedCount", "layeredRigPoseRejectedCount", "layeredRigPoseStale",
    "layeredRigInvalidPoseFieldCount", "layeredRigGeneration"
]

func validEvidence() -> [String: Any] {
    [
        "layeredRigSourceCount": 2, "layeredRigIgnoredSourceCount": 1, "layeredRigStatus": "ready",
        "layeredRigFailureCode": "none", "layeredRigRenderedSourceCount": 1, "layeredRigMemoryTier": "reduced",
        "layeredRigOutputEdge": 256, "layeredRigRenderAttemptCount": 9, "layeredRigRenderSuccessCount": 8,
        "layeredRigCoalescedPoseCount": 4, "layeredRigStaleDiscardCount": 1, "layeredRigPoseAcceptedCount": 30,
        "layeredRigPoseRejectedCount": 2, "layeredRigPoseStale": true, "layeredRigInvalidPoseFieldCount": 3,
        "layeredRigGeneration": 5
    ]
}

func sanitized(_ modify: (inout [String: Any]) -> Void) -> [String: Any] {
    var input = validEvidence()
    modify(&input)
    return LiveCasterLayeredRigEvidencePolicy.sanitize(sceneComposition: input, isFresh: true)
}

func intValue(_ value: Any?) -> Int? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
    return number.intValue
}

report("SW-H19") {
    try expect(evidenceKeys.count == 16 && Set(evidenceKeys).count == 16, "harness key list")
    try expect(Set(LiveCasterLayeredRigEvidencePolicy.keys) == Set(evidenceKeys) && LiveCasterLayeredRigEvidencePolicy.keys.count == 16,
               "keys \(LiveCasterLayeredRigEvidencePolicy.keys)")
    var input = validEvidence()
    input["layeredRigPackageId"] = "rig-secret"
    input["activeRenderGraphUpdatedAt"] = "2026-01-01T00:00:00Z"
    input["layeredRigExtra"] = 1
    input["somethingElse"] = ["a": 1]
    let output = LiveCasterLayeredRigEvidencePolicy.sanitize(sceneComposition: input, isFresh: true)
    try expect(Set(output.keys) == Set(evidenceKeys), "keys \(output.keys.sorted())")
    try expect(equalJSON(output, validEvidence()), "values changed: \(output)")
}

report("SW-H20") {
    let output = LiveCasterLayeredRigEvidencePolicy.sanitize(sceneComposition: validEvidence(), isFresh: false)
    try expect(output.isEmpty, "stale evidence leaked \(output.keys.sorted())")
}

report("SW-H21") {
    let status = sanitized { $0["layeredRigStatus"] = "melting" }
    try expect(status["layeredRigStatus"] as? String == "failed", "status \(String(describing: status["layeredRigStatus"]))")
    try expect(status["layeredRigFailureCode"] as? String == "E_RIG_UNKNOWN", "status failureCode \(String(describing: status["layeredRigFailureCode"]))")

    let path = sanitized { $0["layeredRigFailureCode"] = "/var/mobile/x" }
    try expect(path["layeredRigFailureCode"] as? String == "E_RIG_UNKNOWN", "path code \(String(describing: path["layeredRigFailureCode"]))")

    let lower = sanitized { $0["layeredRigFailureCode"] = "e_rig_load_io" }
    try expect(lower["layeredRigFailureCode"] as? String == "E_RIG_UNKNOWN", "lowercase code \(String(describing: lower["layeredRigFailureCode"]))")

    let tooLong = sanitized { $0["layeredRigFailureCode"] = "E_" + String(repeating: "A", count: 61) }
    try expect(tooLong["layeredRigFailureCode"] as? String == "E_RIG_UNKNOWN", "61-char code kept")

    let accepted = sanitized { $0["layeredRigFailureCode"] = "E_RIG_GPU_FAILED"; $0["layeredRigStatus"] = "failed" }
    try expect(accepted["layeredRigFailureCode"] as? String == "E_RIG_GPU_FAILED", "valid code replaced")

    let tier = sanitized { $0["layeredRigMemoryTier"] = "panic" }
    try expect(tier["layeredRigMemoryTier"] as? String == "unknown", "tier \(String(describing: tier["layeredRigMemoryTier"]))")

    let negative = sanitized { $0["layeredRigRenderAttemptCount"] = -3 }
    try expect(intValue(negative["layeredRigRenderAttemptCount"]) == 0, "negative \(String(describing: negative["layeredRigRenderAttemptCount"]))")

    let fractional = sanitized { $0["layeredRigOutputEdge"] = 1.5 }
    try expect(intValue(fractional["layeredRigOutputEdge"]) == 0, "fraction \(String(describing: fractional["layeredRigOutputEdge"]))")

    let text = sanitized { $0["layeredRigGeneration"] = "5" }
    try expect(intValue(text["layeredRigGeneration"]) == 0, "string number \(String(describing: text["layeredRigGeneration"]))")
}

print("COMPLETE \(reportedIDs.count)")
fflush(stdout)
exit(0)
