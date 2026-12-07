import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

describe("iOS audio PCM queue", () => {
  it.skipIf(!swiftSdk)("preserves FIFO order across wraparound, growth, padding, and reset", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const queueSource = join(
      workspace,
      "ios/MobileLiveCasterBroadcastUpload/BroadcastPCMQueue.swift",
    );
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-pcm-queue-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "pcm-queue-tests");

    writeFileSync(
      mainSource,
      `import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

do {
    var queue = BroadcastPCMQueue(initialCapacity: 4)
    queue.append(contentsOf: [1, 2, 3])
    require(queue.count == 3, "append must update the unread count")
    require(queue.dequeue(sampleCount: 2) == [1, 2], "dequeue must preserve FIFO order")
    queue.append(contentsOf: [4, 5, 6])
    require(queue.dequeue(sampleCount: 4) == [3, 4, 5, 6], "wrapped storage must remain FIFO")
    require(queue.count == 0, "fully drained queue must be empty")
}

do {
    var queue = BroadcastPCMQueue(initialCapacity: 4)
    queue.append(contentsOf: [1, 2, 3, 4])
    require(queue.dequeue(sampleCount: 3) == [1, 2, 3], "growth setup must consume the prefix")
    queue.append(contentsOf: [5, 6, 7, 8, 9, 10])
    require(
        queue.dequeue(sampleCount: 9) == [4, 5, 6, 7, 8, 9, 10, 0, 0],
        "growth must retain wrapped samples and pad an undersized dequeue"
    )
    require(queue.count == 0, "padded dequeue must consume only available samples")
}

do {
    var queue = BroadcastPCMQueue(initialCapacity: 2)
    queue.append(contentsOf: [11, 12])
    queue.removeAll(keepingCapacity: true)
    require(queue.count == 0, "capacity-preserving reset must discard unread samples")
    queue.append(contentsOf: [13, 14, 15])
    require(queue.dequeue(sampleCount: 3) == [13, 14, 15], "queue must work after a retained reset")
    queue.removeAll(keepingCapacity: false)
    queue.append(contentsOf: [16])
    require(queue.dequeue(sampleCount: 1) == [16], "queue must regrow after releasing storage")
    require(queue.dequeue(sampleCount: 0).isEmpty, "zero-sized dequeue must be empty")
}

do {
    var queue = BroadcastPCMQueue(initialCapacity: 8)
    for batch in 0..<500 {
        let base = Float(batch * 16)
        let samples = (0..<16).map { base + Float($0) }
        queue.append(contentsOf: samples)
        require(queue.dequeue(sampleCount: 16) == samples, "repeated audio chunks must not reorder")
    }
}

print("iOS audio PCM queue behavioral tests passed")
`,
      "utf8",
    );

    try {
      const architecture = process.arch === "arm64" ? "arm64" : "x86_64";
      const compilation = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          swiftSdk,
          "-target",
          `${architecture}-apple-macosx15.0`,
          queueSource,
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS audio PCM queue behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("keeps the ring buffer wired to both mixer inputs and the extension target", () => {
    const handler = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
      "utf8",
    );
    const queue = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/BroadcastPCMQueue.swift",
      "utf8",
    );
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");
    const encoder = classBlock(handler, "final class BroadcastAudioEncoder");

    expect(encoder).toContain("private var appPCMQueue = BroadcastPCMQueue()\n");
    expect(encoder).toContain("private var microphonePCMQueue = BroadcastPCMQueue()\n");
    expect(encoder).toContain(
      "let appSamples = appPCMQueue.dequeue(sampleCount: chunkSamples)",
    );
    expect(encoder).toContain(
      "let microphoneSamples = microphonePCMQueue.dequeue(sampleCount: chunkSamples)",
    );
    expect(encoder).not.toContain("let includeApp =");
    expect(encoder).not.toContain("let includeMicrophone =");
    expect(encoder).not.toContain("removeFirst(");
    expect(queue).not.toContain("removeFirst(");
    const hostSources =
      project.match(/13B07F871A680F5B00A75B9A \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/)?.[0] ?? "";
    const extensionSources =
      project.match(/B10000000000000000000009 \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/)?.[0] ?? "";
    expect(hostSources).not.toContain("BroadcastPCMQueue.swift");
    expect(extensionSources).toContain("BroadcastPCMQueue.swift in Sources");
    expect(project.match(/C40000000000000000000001/g)).toHaveLength(2);
  });
});

const classBlock = (source, signature) => {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Unterminated class: ${signature}`);
};
