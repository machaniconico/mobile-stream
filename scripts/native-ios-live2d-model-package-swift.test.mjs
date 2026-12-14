import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sdkLookup =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkLookup.status === 0 ? sdkLookup.stdout.trim() : "";

describe("iOS Live2D model package import", () => {
  it.skipIf(!swiftSdk)("executes validation, safe copy, ambiguity, and limit policies", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-live2d-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "live2d-package-tests");
    writeFileSync(mainSource, swiftProgram, "utf8");

    try {
      const compilation = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          swiftSdk,
          "ios/MobileLiveCaster/LiveCasterLive2DModelPackage.swift",
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("Live2D model package behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  }, 60_000);

  it("keeps the React Native bridge, folder picker, security scope, and host target connected", () => {
    const policy = readFileSync(
      "ios/MobileLiveCaster/LiveCasterLive2DModelPackage.swift",
      "utf8",
    );
    const sceneStore = readFileSync("ios/MobileLiveCaster/LiveCasterSceneStore.swift", "utf8");
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterSceneStoreBridge.m", "utf8");
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

    expect(policy.match(/^import .+$/gm)).toEqual(["import Darwin", "import Foundation"]);
    expect(policy).toContain("maximumDepth = 16");
    expect(policy).toContain("maximumEntryCount = 1_024");
    expect(policy).toContain("maximumFileCount = 512");
    expect(policy).toContain("maximumFileSize = 64 * 1024 * 1024");
    expect(policy).toContain("maximumTotalSize = 256 * 1024 * 1024");
    expect(policy).toContain("maximumManifestSize = 2 * 1024 * 1024");
    expect(policy).toContain("maximumStoredPackageSize = 512 * 1024 * 1024");
    expect(policy).toContain('packageDirectoryPrefix = "live2d-package-"');
    expect(policy).toContain('stagingDirectoryPrefix = ".live2d-staging-"');
    expect(policy).toContain('cleanupDirectoryPrefix = ".live2d-cleanup-"');
    expect(policy).toContain('cleanupOwnershipMarkerFileName = ".live2d-cleanup-owned-v1"');
    expect(policy).toContain('packageFormatMarkerFileName = ".live2d-package-format-v1"');
    expect(policy).toContain('packageCommitMarkerFileName = ".live2d-package-committed-v1"');
    expect(policy).toContain("private static let storageLock = NSLock()");
    expect(policy).toContain("try scavengeIncompleteTransactions(storageLease: storageLease)");
    expect(policy).toContain("private static func withPackageStorageLock<T>(");
    expect(policy).toContain("liveCasterFlock(parentDescriptor, Int32(LOCK_EX))");
    expect(policy).toContain("liveCasterFlock(parentDescriptor, Int32(LOCK_UN))");
    expect(policy).not.toContain("Darwin.lockf(");
    expect(policy).not.toContain("storageLockFileName");
    expect(policy).toContain("mkdirat(");
    expect(policy).toContain("renameatx_np(");
    expect(policy).toContain("UInt32(RENAME_EXCL)");
    expect(policy).toContain("try synchronizeStagingDirectories(");
    expect(policy).toContain(
      "try synchronizeDirectoryDescriptor(storageLease.destinationDescriptor)",
    );
    expect(policy).not.toContain("FileManager.default.moveItem(at: stagingURL, to: finalURL)");
    expect(policy).toContain("try removeOwnedDirectory(");
    expect(policy).toContain("cleanupDirectoryPrefix");
    expect(policy).toContain("try removeDirectoryContents(");
    expect(policy).toContain("fdopendir(");
    expect(policy).toContain("unlinkat(");
    expect(policy).toContain("try writePackageMarker(");
    expect(policy).toContain("packageMarkerMatches(");
    expect(policy).toContain("ensureCleanupOwnershipMarker(rootDescriptor:");
    expect(policy).toContain("cleanupOwnershipMarkerMatches(");
    expect(policy).not.toContain("try? FileManager.default.removeItem(at: stagingURL)");
    expect(policy).not.toContain("FileManager.default.removeItem(at: directoryURL)");
    expect(policy).toContain("try requireStorageLeaseActive(storageLease)");
    expect(policy).toContain("fstatat(");
    expect(policy).toContain("AT_SYMLINK_NOFOLLOW");
    expect(policy).toContain("private static func copyFile(");
    expect(policy).toContain("toRootDescriptor destinationRootDescriptor: Int32");
    expect(policy).toContain("fromRootDescriptor: destinationRootDescriptor");
    expect(policy).toContain("private static func createOutputFile(");
    expect(policy).toContain("FileManager.default.enumerator(");
    expect(policy).toContain("O_NOFOLLOW");
    expect(policy).toContain("O_EXCL");
    expect(policy).toContain("fstat(input.fileDescriptor, &metadata)");
    expect(policy).toContain("FileIdentity(metadata) == identity");
    expect(policy).toContain("shouldContinue: () -> Bool = { true }");
    expect(policy).toContain("throw PackageError.importCancelled");

    expect(sceneStore).toContain("@objc(prepareLive2DModelAsset:filenameHint:resolver:rejecter:)");
    expect(sceneStore).toContain("@objc(pickLive2DModelAsset:resolver:rejecter:)");
    expect(sceneStore).toContain("sourceURL.startAccessingSecurityScopedResource()");
    expect(sceneStore).toContain("sourceURL.stopAccessingSecurityScopedResource()");
    expect(sceneStore).toContain("accessGranted || isAppOwnedSourceURL(sourceURL)");
    expect(sceneStore).toContain("External Live2D folders must be selected through the system folder picker");
    expect(sceneStore).toContain("NSFileCoordinator(filePresenter: nil)");
    expect(sceneStore).toContain("options: [.withoutChanges]");
    expect(sceneStore).toContain("sceneAssetIOQueue.async");
    expect(sceneStore).toContain("RCTInvalidating");
    expect(sceneStore).toContain("pendingAssetOperations");
    expect(sceneStore).toContain("isAssetOperationActive(operationID)");
    expect(sceneStore).toContain("discardLive2DModelAsset");
    expect(sceneStore).toMatch(
      /presentSceneAssetPicker\s*\([\s\S]*?assetKind:\s*\.live2DModelPackage[\s\S]*?contentTypes:\s*\[\.folder\]/,
    );
    expect(sceneStore).toMatch(
      /documentPickerWasCancelled[\s\S]*?takeStillImagePicker\s*\(matching:\s*controller\)[\s\S]*?pending\.resolve\(nil\)/,
    );

    expect(bridge).toContain("prepareLive2DModelAsset:(NSString *)sourceURI");
    expect(bridge).toContain("pickLive2DModelAsset:(NSString *)filenameHint");
    expect(bridge).toContain("discardLive2DModelAsset:(NSString *)modelJsonURI");
    expect(project.match(/LiveCasterLive2DModelPackage\.swift in Sources/g)).toHaveLength(2);
    expect(project.match(/F61000000000000000000001/g)).toHaveLength(2);
    const broadcastSources = project.match(
      /B10000000000000000000009 \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/,
    )?.[0];
    expect(broadcastSources).toBeDefined();
    expect(broadcastSources).not.toContain("LiveCasterLive2DModelPackage.swift");
  });
});

const swiftProgram = `import Darwin
import Foundation

@_silgen_name("flock")
func testFlock(_ descriptor: Int32, _ operation: Int32) -> Int32

let fileManager = FileManager.default
let root = fileManager.temporaryDirectory.appendingPathComponent("live2d-policy-\\(UUID().uuidString)", isDirectory: true)
try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
defer { try? fileManager.removeItem(at: root) }

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

func requireThrows(_ label: String, containing expected: String, _ body: () throws -> Void) {
    do {
        try body()
        fputs("FAILED: \\(label) did not throw\\n", stderr)
        exit(1)
    } catch {
        require(error.localizedDescription.contains(expected), "\\(label) threw unexpected error: \\(error)")
    }
}

func write(_ data: Data, to url: URL) throws {
    try fileManager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: url)
}

func writeText(_ value: String, to url: URL) throws {
    try write(Data(value.utf8), to: url)
}

func writeSparseFile(_ url: URL, size: UInt64) throws {
    try fileManager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    fileManager.createFile(atPath: url.path, contents: nil)
    let handle = try FileHandle(forWritingTo: url)
    try handle.truncate(atOffset: size)
    try handle.close()
}

func assetEntries(at directory: URL) -> [String] {
    ((try? fileManager.contentsOfDirectory(atPath: directory.path)) ?? [])
        .filter { $0 != ".live2d-import.lock" }
}

func manifest(fileReferences: [String: Any]) throws -> Data {
    try JSONSerialization.data(withJSONObject: ["Version": 3, "FileReferences": fileReferences], options: [.sortedKeys])
}

@discardableResult
func makeValidPackage(_ name: String) throws -> URL {
    let package = root.appendingPathComponent(name, isDirectory: true)
    let model = package.appendingPathComponent("Model/Hiyori.model3.json")
    let references: [String: Any] = [
        "Moc": "Hiyori.moc3",
        "Textures": ["textures/texture_00.png", "textures/texture_01.png"],
        "Expressions": [["Name": "smile", "File": "expressions/smile.exp3.json"]],
        "Motions": ["Idle": [["File": "motions/idle.motion3.json", "Sound": "motions/idle.wav"]]],
        "Physics": "Hiyori.physics3.json",
        "Pose": "Hiyori.pose3.json",
        "UserData": "Hiyori.userdata3.json",
        "DisplayInfo": "Hiyori.cdi3.json",
    ]
    try write(try manifest(fileReferences: references), to: model)
    for relativePath in [
        "Hiyori.moc3",
        "textures/texture_00.png",
        "textures/texture_01.png",
        "expressions/smile.exp3.json",
        "motions/idle.motion3.json",
        "motions/idle.wav",
        "Hiyori.physics3.json",
        "Hiyori.pose3.json",
        "Hiyori.userdata3.json",
        "Hiyori.cdi3.json",
    ] {
        try writeText("asset", to: package.appendingPathComponent("Model/\\(relativePath)"))
    }
    try writeText("ignored", to: package.appendingPathComponent(".DS_Store"))
    try writeText("ignored", to: package.appendingPathComponent("__MACOSX/._Hiyori.moc3"))
    return package
}

if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--crash-after-promotion" {
    do {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true),
            into: URL(fileURLWithPath: CommandLine.arguments[3], isDirectory: true),
            filenameHint: "crash-recovery",
            testHooks: .init(
                transactionIdentifier: "crash-after-promotion",
                afterPromotion: {
                    _exit(97)
                }
            )
        )
        exit(3)
    } catch {
        fputs("CRASH CHILD FAILED EARLY: \\(error.localizedDescription)\\n", stderr)
        exit(2)
    }
}

if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--fixed-collision-child" {
    do {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true),
            into: URL(fileURLWithPath: CommandLine.arguments[3], isDirectory: true),
            filenameHint: "shared-collision",
            testHooks: .init(transactionIdentifier: "shared-collision")
        )
        exit(0)
    } catch {
        fputs("COLLISION CHILD FAILED: \\(error.localizedDescription)\\n", stderr)
        exit(2)
    }
}

if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--lock-child" {
    do {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true),
            into: URL(fileURLWithPath: CommandLine.arguments[3], isDirectory: true),
            filenameHint: "lock-child"
        )
        exit(0)
    } catch {
        fputs("LOCK CHILD FAILED: \\(error.localizedDescription)\\n", stderr)
        exit(2)
    }
}

do {
    let package = try makeValidPackage("normal")
    let validation = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    require(validation.manifestRelativePath == "Model/Hiyori.model3.json", "nested manifest selection")
    require(validation.referencedRelativePaths.count == 10, "all model3 references must be collected")
    require(validation.referencedRelativePaths.contains("Model/motions/idle.motion3.json"), "motion reference collection")
    require(validation.referencedRelativePaths.contains("Model/motions/idle.wav"), "motion sound reference collection")

    let destination = root.appendingPathComponent("scene-assets", isDirectory: true)
    let importedManifest = try LiveCasterLive2DModelPackage.importPackage(
        from: package,
        into: destination,
        filenameHint: "../../My Live2D.model3.json"
    )
    require(importedManifest.isFileURL, "import result must be a file URL")
    require(fileManager.fileExists(atPath: importedManifest.path), "imported manifest must exist")
    require(importedManifest.path.hasPrefix(destination.path + "/"), "import must remain in scene-assets")
    let destinationEntries = assetEntries(at: destination)
    require(destinationEntries.count == 1, "only the committed package should remain")
    require(!destinationEntries.contains(where: { $0.hasPrefix(".live2d-staging-") }), "staging must be removed")
    let importedPackage = importedManifest.deletingLastPathComponent().deletingLastPathComponent()
    require(
        fileManager.fileExists(atPath: importedPackage.appendingPathComponent(".live2d-package-format-v1").path),
        "committed package format marker"
    )
    require(
        fileManager.fileExists(atPath: importedPackage.appendingPathComponent(".live2d-package-committed-v1").path),
        "committed package completion marker"
    )
    require(!fileManager.fileExists(atPath: importedPackage.appendingPathComponent(".DS_Store").path), "hidden metadata must not be copied")
    let packageRemoved = try LiveCasterLive2DModelPackage.discardImportedPackage(
        modelJsonURL: importedManifest,
        from: destination
    )
    require(packageRemoved, "imported package cleanup")
    require(!fileManager.fileExists(atPath: importedManifest.path), "discarded manifest must be removed")
}

do {
    let package = try makeValidPackage("stale-staging")
    let destination = root.appendingPathComponent("stale-staging-assets", isDirectory: true)
    let stale = destination.appendingPathComponent(".live2d-staging-abandoned/partial.bin")
    let staleOwnershipMarker = destination.appendingPathComponent(
        ".live2d-staging-abandoned/.live2d-cleanup-owned-v1"
    )
    let outsideDirectory = root.appendingPathComponent("stale-staging-outside", isDirectory: true)
    let outsideMarker = outsideDirectory.appendingPathComponent("keep.txt")
    let staleLink = destination.appendingPathComponent(".live2d-staging-linked")
    try writeText("partial", to: stale)
    try writeText("MobileLiveCaster Live2D cleanup owned 1\\n", to: staleOwnershipMarker)
    try writeText("unchanged", to: outsideMarker)
    try fileManager.createSymbolicLink(at: staleLink, withDestinationURL: outsideDirectory)
    let importedManifest = try LiveCasterLive2DModelPackage.importPackage(
        from: package,
        into: destination,
        filenameHint: "stale-staging"
    )
    require(!fileManager.fileExists(atPath: stale.path), "stale staging directory is scavenged")
    require(!fileManager.fileExists(atPath: staleLink.path), "stale staging symlink is removed")
    let outsideMarkerData = try Data(contentsOf: outsideMarker)
    require(
        outsideMarkerData == Data("unchanged".utf8),
        "stale staging symlink target is preserved"
    )
    require(assetEntries(at: destination).count == 1, "stale staging cleanup retains only committed package")
    _ = try LiveCasterLive2DModelPackage.discardImportedPackage(
        modelJsonURL: importedManifest,
        from: destination
    )
}

do {
    let package = try makeValidPackage("destination-symlink")
    let destination = root.appendingPathComponent("destination-symlink-assets", isDirectory: true)
    let outsideDirectory = root.appendingPathComponent("outside-destination-target", isDirectory: true)
    let outsideMarker = outsideDirectory.appendingPathComponent("keep.txt")
    try writeText("unchanged", to: outsideMarker)
    try fileManager.createSymbolicLink(at: destination, withDestinationURL: outsideDirectory)
    requireThrows("symbolic destination directory", containing: "destination is unavailable") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "destination-symlink"
        )
    }
    let outsideData = try Data(contentsOf: outsideMarker)
    require(outsideData == Data("unchanged".utf8), "symbolic destination target is unchanged")
    require(
        assetEntries(at: outsideDirectory) == ["keep.txt"],
        "symbolic destination cannot start an import"
    )
}

do {
    let package = try makeValidPackage("process-lock")
    let destination = root.appendingPathComponent("process-lock-assets", isDirectory: true)
    try fileManager.createDirectory(at: destination, withIntermediateDirectories: true)
    let legacyLockURL = destination.appendingPathComponent(".live2d-import.lock")
    require(
        fileManager.createFile(atPath: legacyLockURL.path, contents: Data()),
        "legacy lock pathname is created"
    )
    let parentDescriptor = Darwin.open(root.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    require(parentDescriptor >= 0, "parent directory opens for process lock")
    require(
        testFlock(parentDescriptor, Int32(LOCK_EX)) == 0,
        "parent acquires stable directory process lock"
    )

    let child = Process()
    child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
    child.arguments = ["--lock-child", package.path, destination.path]
    let childError = Pipe()
    child.standardError = childError
    try child.run()
    Thread.sleep(forTimeInterval: 0.25)
    require(child.isRunning, "second process waits for the storage lock")
    try fileManager.removeItem(at: legacyLockURL)
    require(
        fileManager.createFile(atPath: legacyLockURL.path, contents: Data("replacement".utf8)),
        "legacy lock pathname is replaced while child waits"
    )
    Thread.sleep(forTimeInterval: 0.15)
    require(child.isRunning, "lock pathname replacement cannot split the directory lock domain")
    require(
        !assetEntries(at: destination).contains(where: { $0.hasPrefix("live2d-package-") }),
        "blocked process cannot commit early"
    )

    require(
        testFlock(parentDescriptor, Int32(LOCK_UN)) == 0,
        "parent releases stable directory process lock"
    )
    Darwin.close(parentDescriptor)
    child.waitUntilExit()
    let childErrorData = childError.fileHandleForReading.readDataToEndOfFile()
    let childErrorText = String(data: childErrorData, encoding: .utf8) ?? ""
    require(child.terminationStatus == 0, "second process imports after unlock: \\(childErrorText)")
    require(
        assetEntries(at: destination).contains(where: { $0.hasPrefix("live2d-package-") }),
        "second process commits after lock release"
    )
}

do {
    let package = try makeValidPackage("staging-root-substitution")
    let destination = root.appendingPathComponent("staging-root-substitution-assets", isDirectory: true)
    let capturedOriginal = destination.appendingPathComponent("captured-original", isDirectory: true)
    let replacementMarker = destination.appendingPathComponent(
        ".live2d-staging-staging-root-substitution/replacement.txt"
    )
    var substitutedRoot = false
    requireThrows("staging root substitution", containing: "destination is unavailable") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "staging-root-substitution",
            testHooks: .init(
                transactionIdentifier: "staging-root-substitution",
                afterStagingDirectoryCreated: { stagingURL in
                    try fileManager.moveItem(at: stagingURL, to: capturedOriginal)
                    try writeText("unowned", to: replacementMarker)
                    substitutedRoot = true
                }
            )
        )
    }
    require(substitutedRoot, "staging root substitution hook ran")
    let replacementMarkerData = try Data(contentsOf: replacementMarker)
    require(
        replacementMarkerData == Data("unowned".utf8),
        "staging creation does not adopt or delete a replacement directory"
    )
    require(fileManager.fileExists(atPath: capturedOriginal.path), "original staging identity is retained")
    require(
        !assetEntries(at: destination).contains(where: { $0.hasPrefix("live2d-package-") }),
        "staging root substitution cannot commit"
    )
}

do {
    let package = try makeValidPackage("destination-symlink-race")
    let destination = root.appendingPathComponent("destination-symlink-race-assets", isDirectory: true)
    let outsideDirectory = root.appendingPathComponent("destination-symlink-race-outside", isDirectory: true)
    let outsideMarker = outsideDirectory.appendingPathComponent("keep.txt")
    try writeText("unchanged", to: outsideMarker)
    var substitutedDirectory = false
    requireThrows("destination ancestor symlink substitution", containing: "destination is unavailable") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "destination-symlink-race",
            testHooks: .init(
                transactionIdentifier: "destination-symlink-race",
                beforeCopyFile: { _, stagingURL in
                    guard !substitutedDirectory else {
                        return
                    }
                    let textures = stagingURL.appendingPathComponent("Model/textures", isDirectory: true)
                    let displaced = stagingURL.appendingPathComponent("Model/textures-original", isDirectory: true)
                    try fileManager.moveItem(at: textures, to: displaced)
                    try fileManager.createSymbolicLink(at: textures, withDestinationURL: outsideDirectory)
                    substitutedDirectory = true
                }
            )
        )
    }
    require(substitutedDirectory, "destination substitution hook ran")
    let outsideMarkerData = try Data(contentsOf: outsideMarker)
    require(
        outsideMarkerData == Data("unchanged".utf8),
        "descriptor-relative copy preserves symlink target"
    )
    require(
        ((try? fileManager.contentsOfDirectory(atPath: outsideDirectory.path)) ?? []) == ["keep.txt"],
        "descriptor-relative copy writes nothing through the substituted ancestor"
    )
    require(assetEntries(at: destination).isEmpty, "destination substitution leaves no package or staging")
}

do {
    let package = try makeValidPackage("promotion-source-substitution")
    let destination = root.appendingPathComponent("promotion-source-substitution-assets", isDirectory: true)
    let capturedOriginal = destination.appendingPathComponent("captured-original", isDirectory: true)
    let finalPackage = destination.appendingPathComponent(
        "live2d-package-promotion-source-substitution-promotion-source-substitution",
        isDirectory: true
    )
    let replacementMarker = finalPackage.appendingPathComponent("replacement.txt")
    var substitutedPromotionSource = false
    requireThrows("promotion source substitution", containing: "rollback cleanup failed") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "promotion-source-substitution",
            testHooks: .init(
                transactionIdentifier: "promotion-source-substitution",
                beforePromotion: { stagingURL, _ in
                    try fileManager.moveItem(at: stagingURL, to: capturedOriginal)
                    try writeText("unowned", to: stagingURL.appendingPathComponent("replacement.txt"))
                    substitutedPromotionSource = true
                }
            )
        )
    }
    require(substitutedPromotionSource, "promotion source substitution hook ran")
    let replacementMarkerData = try Data(contentsOf: replacementMarker)
    require(
        replacementMarkerData == Data("unowned".utf8),
        "failed promotion verification preserves replacement data"
    )
    require(
        fileManager.fileExists(atPath: capturedOriginal.appendingPathComponent(".live2d-package-format-v1").path),
        "original staging identity remains recoverable"
    )
    require(
        !fileManager.fileExists(atPath: finalPackage.appendingPathComponent(".live2d-package-committed-v1").path),
        "substituted promotion never receives a commit marker"
    )
}

do {
    let package = try makeValidPackage("promotion-collision")
    let destination = root.appendingPathComponent("promotion-collision-assets", isDirectory: true)
    let finalPackage = destination.appendingPathComponent(
        "live2d-package-promotion-collision-promotion-collision",
        isDirectory: true
    )
    let collisionMarker = finalPackage.appendingPathComponent("keep.txt")
    try writeText("unchanged", to: collisionMarker)
    requireThrows("exclusive promotion collision", containing: "destination is unavailable") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "promotion-collision",
            testHooks: .init(transactionIdentifier: "promotion-collision")
        )
    }
    let collisionMarkerData = try Data(contentsOf: collisionMarker)
    require(
        collisionMarkerData == Data("unchanged".utf8),
        "exclusive promotion preserves the existing package"
    )
    require(
        !assetEntries(at: destination).contains(where: { $0.hasPrefix(".live2d-staging-") }),
        "promotion collision removes only owned staging"
    )
}

do {
    let package = try makeValidPackage("simultaneous-promotion-collision")
    let destination = root.appendingPathComponent("simultaneous-promotion-collision-assets", isDirectory: true)
    try fileManager.createDirectory(at: destination, withIntermediateDirectories: true)
    let parentDescriptor = Darwin.open(root.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    require(parentDescriptor >= 0, "collision parent directory opens")
    require(
        testFlock(parentDescriptor, Int32(LOCK_EX)) == 0,
        "collision parent lock holds both children"
    )
    var children: [Process] = []
    var errorPipes: [Pipe] = []
    for _ in 0..<2 {
        let child = Process()
        child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        child.arguments = ["--fixed-collision-child", package.path, destination.path]
        let errorPipe = Pipe()
        child.standardError = errorPipe
        try child.run()
        children.append(child)
        errorPipes.append(errorPipe)
    }
    Thread.sleep(forTimeInterval: 0.2)
    require(children.allSatisfy { $0.isRunning }, "both collision children wait on the parent lock")
    require(
        testFlock(parentDescriptor, Int32(LOCK_UN)) == 0,
        "collision parent lock releases children"
    )
    Darwin.close(parentDescriptor)
    children.forEach { $0.waitUntilExit() }
    let statuses = children.map { $0.terminationStatus }.sorted()
    let childErrors = errorPipes.map {
        String(data: $0.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
    }.joined(separator: " | ")
    require(statuses == [0, 2], "exactly one simultaneous promotion wins: \\(statuses), \\(childErrors)")
    let committedPackages = assetEntries(at: destination).filter { $0.hasPrefix("live2d-package-") }
    require(committedPackages.count == 1, "simultaneous collision retains exactly one package")
    require(
        !assetEntries(at: destination).contains(where: {
            $0.hasPrefix(".live2d-staging-") || $0.hasPrefix(".live2d-cleanup-")
        }),
        "simultaneous collision leaves no transaction directory"
    )
    let committedRoot = destination.appendingPathComponent(committedPackages[0], isDirectory: true)
    require(
        fileManager.fileExists(atPath: committedRoot.appendingPathComponent(".live2d-package-committed-v1").path),
        "simultaneous promotion winner is durably marked committed"
    )
}

do {
    let package = try makeValidPackage("forced-rollback")
    let destination = root.appendingPathComponent("forced-rollback-assets", isDirectory: true)
    requireThrows("post-promotion rollback", containing: "forced rollback") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "forced-rollback",
            testHooks: .init(
                transactionIdentifier: "forced-rollback",
                afterPromotion: {
                    throw NSError(
                        domain: "Live2DModelPackageTests",
                        code: 1,
                        userInfo: [NSLocalizedDescriptionKey: "forced rollback"]
                    )
                }
            )
        )
    }
    require(assetEntries(at: destination).isEmpty, "post-promotion failure removes the promoted package")
}

do {
    let package = try makeValidPackage("rollback-replacement")
    let destination = root.appendingPathComponent("rollback-replacement-assets", isDirectory: true)
    let finalPackage = destination.appendingPathComponent(
        "live2d-package-rollback-replacement-rollback-replacement",
        isDirectory: true
    )
    let capturedOriginal = destination.appendingPathComponent("captured-original", isDirectory: true)
    let replacementMarker = finalPackage.appendingPathComponent("replacement.txt")
    requireThrows("rollback replacement ownership", containing: "rollback cleanup failed") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "rollback-replacement",
            testHooks: .init(
                transactionIdentifier: "rollback-replacement",
                afterPromotion: {
                    try fileManager.moveItem(at: finalPackage, to: capturedOriginal)
                    try writeText("unowned", to: replacementMarker)
                    throw NSError(
                        domain: "Live2DModelPackageTests",
                        code: 2,
                        userInfo: [NSLocalizedDescriptionKey: "forced rollback replacement"]
                    )
                }
            )
        )
    }
    let replacementMarkerData = try Data(contentsOf: replacementMarker)
    require(
        replacementMarkerData == Data("unowned".utf8),
        "rollback refuses to delete replacement data"
    )
    require(
        fileManager.fileExists(atPath: capturedOriginal.appendingPathComponent(".live2d-package-format-v1").path),
        "rollback reports rather than hiding a renamed owned package"
    )
}

do {
    let package = try makeValidPackage("cleanup-quarantine-substitution")
    let destination = root.appendingPathComponent("cleanup-quarantine-substitution-assets", isDirectory: true)
    let finalPackage = destination.appendingPathComponent(
        "live2d-package-cleanup-quarantine-substitution-cleanup-quarantine-substitution",
        isDirectory: true
    )
    let capturedOriginal = destination.appendingPathComponent("captured-original", isDirectory: true)
    var substitutedBeforeQuarantine = false
    requireThrows("cleanup quarantine substitution", containing: "rollback cleanup failed") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "cleanup-quarantine-substitution",
            testHooks: .init(
                transactionIdentifier: "cleanup-quarantine-substitution",
                afterPromotion: {
                    throw NSError(
                        domain: "Live2DModelPackageTests",
                        code: 3,
                        userInfo: [NSLocalizedDescriptionKey: "force quarantine cleanup"]
                    )
                },
                beforeCleanupQuarantine: { ownedURL in
                    require(ownedURL.path == finalPackage.path, "cleanup hook receives promoted package")
                    try fileManager.moveItem(at: ownedURL, to: capturedOriginal)
                    try writeText("unowned", to: ownedURL.appendingPathComponent("replacement.txt"))
                    substitutedBeforeQuarantine = true
                }
            )
        )
    }
    require(substitutedBeforeQuarantine, "cleanup quarantine substitution hook ran")
    let quarantines = assetEntries(at: destination).filter { $0.hasPrefix(".live2d-cleanup-") }
    require(quarantines.count == 1, "replacement is isolated under one quarantine name")
    let quarantinedReplacement = destination
        .appendingPathComponent(quarantines[0], isDirectory: true)
        .appendingPathComponent("replacement.txt")
    let quarantinedReplacementData = try Data(contentsOf: quarantinedReplacement)
    require(
        quarantinedReplacementData == Data("unowned".utf8),
        "failed quarantine verification does not delete replacement data"
    )
    require(
        !fileManager.fileExists(
            atPath: destination
                .appendingPathComponent(quarantines[0], isDirectory: true)
                .appendingPathComponent(".live2d-cleanup-owned-v1")
                .path
        ),
        "replacement quarantine never receives ownership evidence"
    )
    let emptyCrashQuarantine = destination.appendingPathComponent(
        ".live2d-cleanup-empty-crash-window",
        isDirectory: true
    )
    try fileManager.createDirectory(at: emptyCrashQuarantine, withIntermediateDirectories: false)
    let recoveredManifest = try LiveCasterLive2DModelPackage.importPackage(
        from: package,
        into: destination,
        filenameHint: "cleanup-quarantine-recovery",
        testHooks: .init(transactionIdentifier: "cleanup-quarantine-recovery")
    )
    require(fileManager.fileExists(atPath: recoveredManifest.path), "next import proceeds around unowned quarantine")
    require(
        !fileManager.fileExists(atPath: emptyCrashQuarantine.path),
        "next import removes an unmarked cleanup directory only when it is proven empty"
    )
    let replacementAfterRecovery = try Data(contentsOf: quarantinedReplacement)
    require(
        replacementAfterRecovery == Data("unowned".utf8),
        "next import preserves quarantine without ownership evidence"
    )
}

do {
    let package = try makeValidPackage("crash-recovery")
    let destination = root.appendingPathComponent("crash-recovery-assets", isDirectory: true)
    let crashedPackage = destination.appendingPathComponent(
        "live2d-package-crash-recovery-crash-after-promotion",
        isDirectory: true
    )
    let child = Process()
    child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
    child.arguments = ["--crash-after-promotion", package.path, destination.path]
    let childError = Pipe()
    child.standardError = childError
    try child.run()
    child.waitUntilExit()
    let childErrorText = String(
        data: childError.fileHandleForReading.readDataToEndOfFile(),
        encoding: .utf8
    ) ?? ""
    require(child.terminationStatus == 97, "child terminates after promotion: \\(childErrorText)")
    require(fileManager.fileExists(atPath: crashedPackage.path), "crash leaves promoted directory visible")
    require(
        fileManager.fileExists(atPath: crashedPackage.appendingPathComponent(".live2d-package-format-v1").path),
        "crash-left final package retains transaction format marker"
    )
    require(
        !fileManager.fileExists(atPath: crashedPackage.appendingPathComponent(".live2d-package-committed-v1").path),
        "crash before commit marker remains incomplete"
    )
    let recoveredManifest = try LiveCasterLive2DModelPackage.importPackage(
        from: package,
        into: destination,
        filenameHint: "crash-recovery-next",
        testHooks: .init(transactionIdentifier: "crash-recovery-next")
    )
    require(!fileManager.fileExists(atPath: crashedPackage.path), "next import scavenges crash-left final package")
    require(fileManager.fileExists(atPath: recoveredManifest.path), "next import commits after crash recovery")
    require(
        assetEntries(at: destination).filter({ $0.hasPrefix("live2d-package-") }).count == 1,
        "crash recovery retains only the committed replacement package"
    )
}

do {
    let package = root.appendingPathComponent("missing-required", isDirectory: true)
    try write(try manifest(fileReferences: ["Textures": ["texture.png"]]), to: package.appendingPathComponent("model.model3.json"))
    try writeText("texture", to: package.appendingPathComponent("texture.png"))
    requireThrows("missing Moc", containing: "Moc is required") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = try makeValidPackage("cancelled-import")
    let destination = root.appendingPathComponent("cancelled-assets", isDirectory: true)
    var continuationChecks = 0
    requireThrows("cooperative cancellation", containing: "was cancelled") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "cancelled",
            shouldContinue: {
                continuationChecks += 1
                return continuationChecks < 3
            }
        )
    }
    let remainingEntries = assetEntries(at: destination)
    require(remainingEntries.isEmpty, "cancelled import must remove staging data")
}

do {
    let package = try makeValidPackage("same-size-replacement")
    let sourceFile = package.appendingPathComponent("Model/Hiyori.moc3")
    let destination = root.appendingPathComponent("same-size-replacement-assets", isDirectory: true)
    var continuationChecks = 0
    requireThrows("same-size source replacement", containing: "changed while it was being imported") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "same-size-replacement",
            shouldContinue: {
                continuationChecks += 1
                if continuationChecks == 2 {
                    try! fileManager.removeItem(at: sourceFile)
                    try! writeText("other", to: sourceFile)
                }
                return true
            }
        )
    }
    let remainingEntries = assetEntries(at: destination)
    require(remainingEntries.isEmpty, "same-size replacement must not commit or retain staging data")
}

do {
    let package = try makeValidPackage("ancestor-symlink-race")
    let modelDirectory = package.appendingPathComponent("Model", isDirectory: true)
    let originalDirectory = package.appendingPathComponent("Model-original", isDirectory: true)
    let outsideDirectory = root.appendingPathComponent("outside-model", isDirectory: true)
    try fileManager.copyItem(at: modelDirectory, to: outsideDirectory)
    let destination = root.appendingPathComponent("ancestor-race-assets", isDirectory: true)
    var continuationChecks = 0
    requireThrows("ancestor symlink substitution", containing: "changed while it was being imported") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: destination,
            filenameHint: "ancestor-race",
            shouldContinue: {
                continuationChecks += 1
                if continuationChecks == 2 {
                    try! fileManager.moveItem(at: modelDirectory, to: originalDirectory)
                    try! fileManager.createSymbolicLink(at: modelDirectory, withDestinationURL: outsideDirectory)
                }
                return true
            }
        )
    }
    let remainingEntries = assetEntries(at: destination)
    require(remainingEntries.isEmpty, "ancestor substitution must not commit or retain staging data")
}

do {
    let package = root.appendingPathComponent("missing-reference", isDirectory: true)
    try write(try manifest(fileReferences: ["Moc": "missing.moc3", "Textures": ["texture.png"]]), to: package.appendingPathComponent("model.model3.json"))
    try writeText("texture", to: package.appendingPathComponent("texture.png"))
    requireThrows("missing reference", containing: "references a missing file") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = root.appendingPathComponent("unsafe", isDirectory: true)
    try write(try manifest(fileReferences: ["Moc": "../outside.moc3", "Textures": ["texture.png"]]), to: package.appendingPathComponent("model.model3.json"))
    try writeText("texture", to: package.appendingPathComponent("texture.png"))
    try writeText("outside", to: root.appendingPathComponent("outside.moc3"))
    requireThrows("path traversal", containing: "unsafe path") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = try makeValidPackage("destination-inside-source")
    requireThrows("source contains destination", containing: "must not contain scene asset storage") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: package,
            into: package.appendingPathComponent("scene-assets", isDirectory: true),
            filenameHint: "unsafe"
        )
    }
}

do {
    let package = root.appendingPathComponent("remote-reference", isDirectory: true)
    try write(try manifest(fileReferences: ["Moc": "https:model.moc3", "Textures": ["texture.png"]]), to: package.appendingPathComponent("model.model3.json"))
    try writeText("moc", to: package.appendingPathComponent("https:model.moc3"))
    try writeText("texture", to: package.appendingPathComponent("texture.png"))
    requireThrows("remote reference", containing: "unsafe path") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = try makeValidPackage("symlink")
    try fileManager.createSymbolicLink(
        at: package.appendingPathComponent("linked.bin"),
        withDestinationURL: root.appendingPathComponent("outside.moc3")
    )
    requireThrows("symbolic link", containing: "symbolic link") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = try makeValidPackage("multiple")
    try writeText("{}", to: package.appendingPathComponent("second.model3.json"))
    requireThrows("multiple manifests", containing: "multiple .model3.json") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = try makeValidPackage("depth-limit")
    var deepDirectory = package
    for index in 1...17 {
        deepDirectory.appendPathComponent("d\\(index)", isDirectory: true)
    }
    try writeText("deep", to: deepDirectory.appendingPathComponent("file.bin"))
    requireThrows("depth limit", containing: "maximum depth of 16") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = try makeValidPackage("ignored-entry-count-limit")
    for index in 0...LiveCasterLive2DModelPackage.maximumEntryCount {
        try writeText("ignored", to: package.appendingPathComponent(".ignored-\\(index)"))
    }
    requireThrows("ignored entry count limit", containing: "maximum of 1024 entries") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = try makeValidPackage("entry-count-limit")
    for index in 0...LiveCasterLive2DModelPackage.maximumEntryCount {
        try fileManager.createDirectory(
            at: package.appendingPathComponent("empty-\\(index)", isDirectory: true),
            withIntermediateDirectories: false
        )
    }
    requireThrows("entry count limit", containing: "maximum of 1024 entries") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let source = try makeValidPackage("storage-quota-source")
    let destination = root.appendingPathComponent("storage-quota-assets", isDirectory: true)
    for packageIndex in 0..<2 {
        let retained = destination.appendingPathComponent(
            "\\(LiveCasterLive2DModelPackage.packageDirectoryPrefix)retained-\\(packageIndex)",
            isDirectory: true
        )
        for fileIndex in 0..<4 {
            try writeSparseFile(
                retained.appendingPathComponent("file-\\(fileIndex).bin"),
                size: UInt64(LiveCasterLive2DModelPackage.maximumFileSize)
            )
        }
    }
    requireThrows("retained storage quota", containing: "retained size limit of 512 MiB") {
        _ = try LiveCasterLive2DModelPackage.importPackage(
            from: source,
            into: destination,
            filenameHint: "quota"
        )
    }
}

do {
    let package = root.appendingPathComponent("file-count-limit", isDirectory: true)
    try write(try manifest(fileReferences: ["Moc": "model.moc3", "Textures": ["texture.png"]]), to: package.appendingPathComponent("model.model3.json"))
    try writeText("moc", to: package.appendingPathComponent("model.moc3"))
    try writeText("texture", to: package.appendingPathComponent("texture.png"))
    for index in 0..<510 {
        try writeText("x", to: package.appendingPathComponent("extra-\\(index).bin"))
    }
    requireThrows("file count limit", containing: "maximum of 512 files") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = root.appendingPathComponent("file-size-limit", isDirectory: true)
    try write(try manifest(fileReferences: ["Moc": "model.moc3", "Textures": ["texture.png"]]), to: package.appendingPathComponent("model.model3.json"))
    try writeText("moc", to: package.appendingPathComponent("model.moc3"))
    try writeText("texture", to: package.appendingPathComponent("texture.png"))
    try writeSparseFile(package.appendingPathComponent("oversized.bin"), size: UInt64(LiveCasterLive2DModelPackage.maximumFileSize + 1))
    requireThrows("file size limit", containing: "exceeds 64 MiB") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = root.appendingPathComponent("total-size-limit", isDirectory: true)
    try write(try manifest(fileReferences: ["Moc": "model.moc3", "Textures": ["texture.png"]]), to: package.appendingPathComponent("model.model3.json"))
    for name in ["model.moc3", "texture.png", "extra-a.bin", "extra-b.bin"] {
        try writeSparseFile(package.appendingPathComponent(name), size: UInt64(LiveCasterLive2DModelPackage.maximumFileSize))
    }
    requireThrows("total size limit", containing: "total size limit of 256 MiB") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

do {
    let package = root.appendingPathComponent("manifest-size-limit", isDirectory: true)
    let prefix = try manifest(fileReferences: ["Moc": "model.moc3", "Textures": ["texture.png"]])
    var oversizedManifest = prefix
    oversizedManifest.append(Data(repeating: 0x20, count: LiveCasterLive2DModelPackage.maximumManifestSize + 1 - prefix.count))
    try write(oversizedManifest, to: package.appendingPathComponent("model.model3.json"))
    try writeText("moc", to: package.appendingPathComponent("model.moc3"))
    try writeText("texture", to: package.appendingPathComponent("texture.png"))
    requireThrows("manifest size limit", containing: "manifest exceeds 2 MiB") {
        _ = try LiveCasterLive2DModelPackage.validatePackage(at: package)
    }
}

print("Live2D model package behavioral tests passed")
`;
