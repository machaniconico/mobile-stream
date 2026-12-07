import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sdkLookup =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkLookup.status === 0 ? sdkLookup.stdout.trim() : "";

describe("iOS scene asset file copy", () => {
  it.skipIf(!swiftSdk)("executes bounded, atomic, no-follow copy policies", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-scene-asset-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "scene-asset-file-tests");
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
          "ios/MobileLiveCaster/LiveCasterSceneAssetFile.swift",
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("Scene asset file behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });
});

const swiftProgram = `import Foundation

let fileManager = FileManager.default
let root = fileManager.temporaryDirectory.appendingPathComponent(
    "scene-asset-file-policy-\\(UUID().uuidString)",
    isDirectory: true
)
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
        require(
            error.localizedDescription.localizedCaseInsensitiveContains(expected),
            "\\(label) threw unexpected error: \\(error.localizedDescription)"
        )
    }
}

func write(_ data: Data, to url: URL) throws {
    try fileManager.createDirectory(
        at: url.deletingLastPathComponent(),
        withIntermediateDirectories: true
    )
    try data.write(to: url)
}

func entries(at directory: URL) -> [String] {
    (try? fileManager.contentsOfDirectory(atPath: directory.path)) ?? []
}

do {
    let source = root.appendingPathComponent("success-source.png")
    let destination = root.appendingPathComponent("success-assets", isDirectory: true)
    let payload = Data("scene-asset-content".utf8)
    try write(payload, to: source)

    let copied = try LiveCasterSceneAssetFile.copy(
        from: source,
        into: destination,
        destinationFileName: "avatar.png",
        maximumBytes: 1_024
    )
    require(copied == destination.appendingPathComponent("avatar.png"), "copy result URL")
    let copiedPayload = try Data(contentsOf: copied)
    require(copiedPayload == payload, "copy preserves content")
    require(
        !entries(at: destination).contains(where: {
            $0.hasPrefix(LiveCasterSceneAssetFile.stagingFilePrefix)
        }),
        "successful copy removes staging file"
    )
}

do {
    let source = root.appendingPathComponent("oversized-source.vrm")
    let destination = root.appendingPathComponent("oversized-assets", isDirectory: true)
    try write(Data(repeating: 0x41, count: 33), to: source)
    requireThrows("oversized source", containing: "size limit") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "avatar.vrm",
            maximumBytes: 32
        )
    }
    require(!fileManager.fileExists(atPath: destination.appendingPathComponent("avatar.vrm").path), "oversized source is not committed")
}

do {
    let source = root.appendingPathComponent("empty-source.png")
    let destination = root.appendingPathComponent("empty-assets", isDirectory: true)
    try write(Data(), to: source)
    requireThrows("empty source", containing: "empty") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "empty.png",
            maximumBytes: 64
        )
    }
}

do {
    let realSource = root.appendingPathComponent("real-source.png")
    let linkedSource = root.appendingPathComponent("linked-source.png")
    let destination = root.appendingPathComponent("source-link-assets", isDirectory: true)
    try write(Data("outside".utf8), to: realSource)
    try fileManager.createSymbolicLink(at: linkedSource, withDestinationURL: realSource)
    requireThrows("source symbolic link", containing: "source is unavailable") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: linkedSource,
            into: destination,
            destinationFileName: "linked.png",
            maximumBytes: 64
        )
    }
}

do {
    let source = root.appendingPathComponent("existing-source.png")
    let destination = root.appendingPathComponent("existing-assets", isDirectory: true)
    let existing = destination.appendingPathComponent("avatar.png")
    try write(Data("new".utf8), to: source)
    try write(Data("existing".utf8), to: existing)
    requireThrows("existing destination", containing: "already exists") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "avatar.png",
            maximumBytes: 64
        )
    }
    let existingPayload = try Data(contentsOf: existing)
    require(existingPayload == Data("existing".utf8), "existing destination is not overwritten")
}

do {
    let source = root.appendingPathComponent("racing-source.png")
    let destination = root.appendingPathComponent("racing-assets", isDirectory: true)
    let racingDestination = destination.appendingPathComponent("avatar.png")
    try write(Data(repeating: 0x45, count: 96 * 1_024), to: source)
    var continuationChecks = 0
    requireThrows("racing destination", containing: "already exists") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "avatar.png",
            maximumBytes: 128 * 1_024,
            shouldContinue: {
                continuationChecks += 1
                if continuationChecks == 2 {
                    try! Data("racing-writer".utf8).write(to: racingDestination)
                }
                return true
            }
        )
    }
    let racingPayload = try Data(contentsOf: racingDestination)
    require(racingPayload == Data("racing-writer".utf8), "exclusive commit preserves racing destination")
    require(
        !entries(at: destination).contains(where: {
            $0.hasPrefix(LiveCasterSceneAssetFile.stagingFilePrefix)
        }),
        "failed racing commit removes staging file"
    )
}

do {
    let source = root.appendingPathComponent("destination-link-source.png")
    let destination = root.appendingPathComponent("destination-link-assets", isDirectory: true)
    let outside = root.appendingPathComponent("outside-destination.png")
    let linkedDestination = destination.appendingPathComponent("avatar.png")
    try write(Data("new".utf8), to: source)
    try write(Data("outside".utf8), to: outside)
    try fileManager.createDirectory(at: destination, withIntermediateDirectories: true)
    try fileManager.createSymbolicLink(at: linkedDestination, withDestinationURL: outside)
    requireThrows("destination symbolic link", containing: "already exists") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "avatar.png",
            maximumBytes: 64
        )
    }
    let outsidePayload = try Data(contentsOf: outside)
    require(outsidePayload == Data("outside".utf8), "destination link target is unchanged")
}

do {
    let source = root.appendingPathComponent("cancelled-source.png")
    let destination = root.appendingPathComponent("cancelled-assets", isDirectory: true)
    try write(Data(repeating: 0x42, count: 192 * 1_024), to: source)
    var continuationChecks = 0
    requireThrows("cancelled copy", containing: "cancelled") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "cancelled.png",
            maximumBytes: 256 * 1_024,
            shouldContinue: {
                continuationChecks += 1
                return continuationChecks < 3
            }
        )
    }
    require(!fileManager.fileExists(atPath: destination.appendingPathComponent("cancelled.png").path), "cancelled copy is not committed")
    require(
        !entries(at: destination).contains(where: {
            $0.hasPrefix(LiveCasterSceneAssetFile.stagingFilePrefix)
        }),
        "cancelled copy removes staging file"
    )
}

do {
    let source = root.appendingPathComponent("mutating-source.png")
    let destination = root.appendingPathComponent("mutating-assets", isDirectory: true)
    try write(Data(repeating: 0x43, count: 192 * 1_024), to: source)
    var continuationChecks = 0
    requireThrows("mutating source", containing: "changed while it was copied") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "mutating.png",
            maximumBytes: 256 * 1_024,
            shouldContinue: {
                continuationChecks += 1
                if continuationChecks == 3 {
                    let handle = try! FileHandle(forWritingTo: source)
                    _ = try! handle.seekToEnd()
                    try! handle.write(contentsOf: Data([0x44]))
                    try! handle.close()
                }
                return true
            }
        )
    }
    require(!fileManager.fileExists(atPath: destination.appendingPathComponent("mutating.png").path), "mutating source is not committed")
    require(
        !entries(at: destination).contains(where: {
            $0.hasPrefix(LiveCasterSceneAssetFile.stagingFilePrefix)
        }),
        "mutating source removes staging file"
    )
}

do {
    let source = root.appendingPathComponent("traversal-source.png")
    let destination = root.appendingPathComponent("traversal-assets", isDirectory: true)
    try write(Data("content".utf8), to: source)
    requireThrows("destination traversal", containing: "destination name is invalid") {
        _ = try LiveCasterSceneAssetFile.copy(
            from: source,
            into: destination,
            destinationFileName: "../escaped.png",
            maximumBytes: 64
        )
    }
    require(!fileManager.fileExists(atPath: root.appendingPathComponent("escaped.png").path), "traversal cannot escape destination")
}

do {
    let source = root.appendingPathComponent("stale-source.png")
    let destination = root.appendingPathComponent("stale-assets", isDirectory: true)
    let stale = destination.appendingPathComponent(
        "\\(LiveCasterSceneAssetFile.stagingFilePrefix)abandoned"
    )
    try write(Data("content".utf8), to: source)
    try write(Data("partial".utf8), to: stale)
    _ = try LiveCasterSceneAssetFile.copy(
        from: source,
        into: destination,
        destinationFileName: "avatar.png",
        maximumBytes: 64
    )
    require(!fileManager.fileExists(atPath: stale.path), "stale staging file is scavenged")
}

print("Scene asset file behavioral tests passed")
`;
