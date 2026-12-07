import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const swiftSdkLookup =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = swiftSdkLookup.status === 0 ? swiftSdkLookup.stdout.trim() : "";

describe("iOS ReplayKit sample ingress", () => {
  it.skipIf(!swiftSdk)("bounds latency and preserves media ordering in the Swift state machine", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const bufferSource = join(
      workspace,
      "ios/MobileLiveCasterBroadcastUpload/BroadcastSampleIngressBuffer.swift"
    );
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-ingress-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "ingress-tests");

    writeFileSync(
      mainSource,
      `import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

final class TestPayload {
    let id: String

    init(_ id: String) {
        self.id = id
    }
}

final class LockedEvents {
    private let lock = NSLock()
    private var storage: [String] = []

    func append(_ value: String) {
        lock.lock()
        storage.append(value)
        lock.unlock()
    }

    var values: [String] {
        lock.lock()
        defer { lock.unlock() }
        return storage
    }
}

do {
    var buffer = BroadcastSampleIngressBuffer<String>()
    let started = buffer.start()
    require(started.acceptingSamples, "start must accept samples")
    require(started.maxPendingAudioSamples == 24, "production audio capacity must be bounded at 24")

    for value in 1...30 {
        let result = buffer.enqueue(kind: .appAudio) { "a\\(value)" }
        require(result.accepted, "active audio must be accepted")
        require(result.shouldScheduleDrain == (value == 1), "one coalesced drain must serve a burst")
    }
    require(buffer.snapshot.pendingAudioSamples == 24, "audio backlog must never exceed capacity")
    require(buffer.snapshot.droppedAudioSamples == 6, "oldest overflow audio must be counted")

    var retainedAudio: [String] = []
    while let delivery = buffer.dequeue() {
        retainedAudio.append(delivery.payload)
    }
    require(retainedAudio == (7...30).map { "a\\($0)" }, "audio ring must evict the oldest samples")
    let completed = buffer.completeDrainPass(generation: started.generation)
    require(completed?.shouldScheduleDrain == false, "an empty drain must release scheduling ownership")
    require(buffer.snapshot.drainScheduled == false, "completed drain must be idle")
}

do {
    var buffer = BroadcastSampleIngressBuffer<String>(maxPendingAudioSamples: 3)
    let started = buffer.start()
    _ = buffer.enqueue(kind: .video) { "video-1" }
    _ = buffer.enqueue(kind: .appAudio) { "audio-2" }
    _ = buffer.enqueue(kind: .video) { "video-3" }
    require(buffer.snapshot.pendingVideoSamples == 1, "only the latest video may remain pending")
    require(buffer.snapshot.droppedVideoSamples == 1, "replaced video must be counted")
    require(buffer.dequeue()?.payload == "audio-2", "remaining samples must follow arrival order")
    require(buffer.dequeue()?.payload == "video-3", "latest replacement video must follow older audio")
    require(buffer.completeDrainPass(generation: started.generation)?.shouldScheduleDrain == false, "drain must finish")
}

do {
    var buffer = BroadcastSampleIngressBuffer<String>()
    _ = buffer.start()
    for value in 1...6 {
        _ = buffer.enqueue(kind: .appAudio) { "audio-\\(value)" }
    }
    _ = buffer.enqueue(kind: .video) { "video-1" }
    require(buffer.dequeue()?.payload == "audio-1", "older audio should retain normal ordering")
    _ = buffer.enqueue(kind: .video) { "video-2" }
    require(buffer.dequeue()?.payload == "audio-2", "normal ordering may serve two audio samples")
    _ = buffer.enqueue(kind: .video) { "video-3" }
    require(buffer.dequeue()?.payload == "video-3", "continuous video replacement must not starve video")
}

do {
    var buffer = BroadcastSampleIngressBuffer<String>()
    _ = buffer.start()
    _ = buffer.enqueue(kind: .appAudio) { "audio-1" }
    _ = buffer.enqueue(kind: .appAudio) { "audio-2" }
    _ = buffer.enqueue(kind: .appAudio) { "audio-3" }
    require(buffer.dequeue()?.payload == "audio-1", "audio-only work must remain FIFO")
    require(buffer.dequeue()?.payload == "audio-2", "audio-only work must not spend video fairness")
    _ = buffer.enqueue(kind: .video) { "video-new" }
    require(buffer.dequeue()?.payload == "audio-3", "video fairness must begin only after video is pending")
    require(buffer.dequeue()?.payload == "video-new", "video must follow the bounded older-audio allowance")
}

do {
    var buffer = BroadcastSampleIngressBuffer<String>()
    _ = buffer.start()
    let paused = buffer.pauseAndDiscard()
    var factoryCalls = 0
    let rejected = buffer.enqueue(kind: .microphoneAudio) {
        factoryCalls += 1
        return "must-not-copy"
    }
    require(!rejected.accepted && !rejected.copyFailed, "paused input must be rejected before copying")
    require(factoryCalls == 0, "paused input must not retain ReplayKit buffers")
    require(rejected.snapshot.droppedAudioSamples == 1, "paused rejection must be diagnosed")
    require(buffer.resume().acceptingSamples, "pause may resume the same session")

    let failedCopy = buffer.enqueue(kind: .video) { nil }
    require(failedCopy.copyFailed, "copy failure must be explicit")
    require(failedCopy.shouldScheduleDrain, "copy failure telemetry must reach the pipeline")
    require(failedCopy.snapshot.copyFailureCount == 1, "copy failures must be counted")
    require(failedCopy.snapshot.droppedVideoSamples == 1, "failed copies must count as drops")
    require(buffer.completeDrainPass(generation: paused.generation)?.shouldScheduleDrain == false, "telemetry-only drain must finish")
}

do {
    var buffer = BroadcastSampleIngressBuffer<String>()
    let started = buffer.start()
    _ = buffer.enqueue(kind: .video) { "pending" }
    let stopped = buffer.stopAndDiscard()
    require(stopped.generation != started.generation, "stop must invalidate scheduled drains")
    require(!buffer.isCurrentDrain(generation: started.generation), "stale drain must not consume a new lifecycle")
    require(stopped.pendingVideoSamples == 0 && stopped.droppedVideoSamples == 1, "stop must discard pending media")
    require(!buffer.resume().acceptingSamples, "a stopped session must not resume")
}

do {
    let queue = DispatchQueue(label: "sample-ingress-copy-lifetime")
    let delivered = DispatchSemaphore(value: 0)
    let events = LockedEvents()
    let coordinator = BroadcastSampleIngressCoordinator<TestPayload>(
        pipelineQueue: queue,
        copyPayload: { TestPayload("copy-\\($0.id)") },
        telemetryHandler: { _ in },
        sampleHandler: { delivery in
            events.append(delivery.payload.id)
            delivered.signal()
        }
    )
    _ = coordinator.start()
    var original: TestPayload? = TestPayload("original")
    weak var weakOriginal = original
    coordinator.enqueue(original!, kind: .video)
    original = nil
    require(weakOriginal == nil, "async ingress must not retain the callback-owned original")
    require(delivered.wait(timeout: .now() + 2) == .success, "copied payload must drain asynchronously")
    require(events.values == ["copy-original"], "the asynchronous handler must receive only the copy")
}

do {
    let queue = DispatchQueue(label: "sample-ingress-generation")
    queue.suspend()
    let delivered = DispatchSemaphore(value: 0)
    let events = LockedEvents()
    let coordinator = BroadcastSampleIngressCoordinator<TestPayload>(
        pipelineQueue: queue,
        copyPayload: { TestPayload("copy-\\($0.id)") },
        telemetryHandler: { _ in },
        sampleHandler: { delivery in
            events.append(delivery.payload.id)
            delivered.signal()
        }
    )
    _ = coordinator.start()
    coordinator.enqueue(TestPayload("stale"), kind: .video)
    _ = coordinator.stopAndDiscard()
    _ = coordinator.start()
    coordinator.enqueue(TestPayload("current"), kind: .video)
    queue.resume()
    require(delivered.wait(timeout: .now() + 2) == .success, "current generation must drain")
    Thread.sleep(forTimeInterval: 0.05)
    require(events.values == ["copy-current"], "a stale scheduled drain must not cross generations")
}

do {
    let queue = DispatchQueue(label: "sample-ingress-inflight-generation")
    let events = LockedEvents()
    var coordinator: BroadcastSampleIngressCoordinator<TestPayload>!
    var pauseOnTelemetry = true
    coordinator = BroadcastSampleIngressCoordinator<TestPayload>(
        pipelineQueue: queue,
        copyPayload: { TestPayload("copy-\\($0.id)") },
        telemetryHandler: { _ in
            if pauseOnTelemetry {
                pauseOnTelemetry = false
                _ = coordinator.pauseAndDiscard()
            }
        },
        sampleHandler: { delivery in
            events.append(delivery.payload.id)
        }
    )
    _ = coordinator.start()
    coordinator.enqueue(TestPayload("stale-after-telemetry"), kind: .appAudio)
    queue.sync {}
    require(events.values.isEmpty, "a dequeued sample invalidated during telemetry must not cross pause")
}

do {
    let queue = DispatchQueue(label: "sample-ingress-delivery-linearization")
    let deliveryStarted = DispatchSemaphore(value: 0)
    let releaseDelivery = DispatchSemaphore(value: 0)
    let pauseStarted = DispatchSemaphore(value: 0)
    let pauseReturned = DispatchSemaphore(value: 0)
    let coordinator = BroadcastSampleIngressCoordinator<TestPayload>(
        pipelineQueue: queue,
        copyPayload: { TestPayload("copy-\\($0.id)") },
        telemetryHandler: { _ in },
        sampleHandler: { _ in
            deliveryStarted.signal()
            _ = releaseDelivery.wait(timeout: .now() + 2)
        }
    )
    _ = coordinator.start()
    coordinator.enqueue(TestPayload("in-flight"), kind: .video)
    require(deliveryStarted.wait(timeout: .now() + 2) == .success, "delivery permit must become active")
    DispatchQueue.global().async {
        pauseStarted.signal()
        _ = coordinator.pauseAndDiscard()
        pauseReturned.signal()
    }
    require(pauseStarted.wait(timeout: .now() + 2) == .success, "pause contender must start")
    require(
        pauseReturned.wait(timeout: .now() + 0.05) == .timedOut,
        "pause must wait for an already-authorized delivery"
    )
    releaseDelivery.signal()
    require(
        pauseReturned.wait(timeout: .now() + 2) == .success,
        "pause must return after the in-flight delivery releases its permit"
    )
    require(!coordinator.snapshot.acceptingSamples, "pause must leave ingress closed")
}

do {
    let queue = DispatchQueue(label: "sample-ingress-reentrant-stop")
    let stopReturned = DispatchSemaphore(value: 0)
    var coordinator: BroadcastSampleIngressCoordinator<TestPayload>!
    coordinator = BroadcastSampleIngressCoordinator<TestPayload>(
        pipelineQueue: queue,
        copyPayload: { TestPayload("copy-\\($0.id)") },
        telemetryHandler: { _ in },
        sampleHandler: { _ in
            _ = coordinator.stopAndDiscard()
            stopReturned.signal()
        }
    )
    _ = coordinator.start()
    coordinator.enqueue(TestPayload("fatal-boundary"), kind: .video)
    require(
        stopReturned.wait(timeout: .now() + 2) == .success,
        "a pipeline failure must be able to stop ingress from inside delivery"
    )
    require(!coordinator.snapshot.acceptingSamples, "reentrant stop must close ingress")
}

do {
    let queue = DispatchQueue(label: "sample-ingress-drain-fairness")
    queue.suspend()
    let delivered = DispatchSemaphore(value: 0)
    let events = LockedEvents()
    let coordinator = BroadcastSampleIngressCoordinator<TestPayload>(
        pipelineQueue: queue,
        maxPendingAudioSamples: 24,
        maxDrainItemsPerPass: 8,
        copyPayload: { TestPayload($0.id) },
        telemetryHandler: { _ in },
        sampleHandler: { delivery in
            events.append(delivery.payload.id)
            delivered.signal()
        }
    )
    _ = coordinator.start()
    for value in 1...20 {
        coordinator.enqueue(TestPayload("sample-\\(value)"), kind: .appAudio)
    }
    queue.async {
        events.append("control")
    }
    queue.resume()
    for _ in 1...20 {
        require(delivered.wait(timeout: .now() + 2) == .success, "all bounded audio must drain")
    }
    queue.sync {}
    require(events.values[8] == "control", "an eight-item drain pass must yield to lifecycle work")
}

print("iOS ReplayKit sample ingress behavioral tests passed")
`,
      "utf8"
    );

    try {
      const targetArchitecture = process.arch === "arm64" ? "arm64" : "x86_64";
      const compilation = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          swiftSdk,
          "-target",
          `${targetArchitecture}-apple-macosx15.0`,
          bufferSource,
          mainSource,
          "-o",
          executable
        ],
        { cwd: workspace, encoding: "utf8" }
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS ReplayKit sample ingress behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("copies ReplayKit buffers before returning and drains them in fair bounded passes", () => {
    const handler = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift",
      "utf8"
    );
    const ingressBuffer = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/BroadcastSampleIngressBuffer.swift",
      "utf8"
    );
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
    const runtimeTypes = readFileSync("src/domain/nativeRuntime.ts", "utf8");
    const iosRuntime = readFileSync("src/mobile/IOSLiveCaster.ts", "utf8");
    const processSampleBuffer = functionBlock(
      handler,
      "override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType)"
    );

    expect(handler).toContain("CMSampleBufferCreateCopy(");
    expect(handler).toContain("BroadcastSampleIngressCoordinator<CMSampleBuffer>(");
    expect(ingressBuffer).toContain("maxPendingAudioSamples: Int = 24");
    expect(ingressBuffer).toContain("maxDrainItemsPerPass: Int = 8");
    expect(ingressBuffer).toContain("while drainedItems < maxDrainItemsPerPass");
    expect(ingressBuffer).toContain("guard beginDelivery(generation: delivery.generation) else");
    expect(ingressBuffer).toContain("while deliveryInFlight");
    expect(ingressBuffer).toContain("lock.wait()");
    expect(ingressBuffer).toContain("lock.broadcast()");
    expect(ingressBuffer).toContain("buffer.completeDrainPass(generation: generation)");
    expect(handler).toContain("audioEncoder?.resetForDiscontinuity()");
    expect(handler).toContain("snapshot.droppedAudioSamples > stats.ingressDroppedAudioSamples");
    expect(processSampleBuffer).toContain("sampleIngress.enqueue(sampleBuffer, kind: .video)");
    expect(processSampleBuffer).toContain("sampleIngress.enqueue(sampleBuffer, kind: .appAudio)");
    expect(processSampleBuffer).toContain("sampleIngress.enqueue(sampleBuffer, kind: .microphoneAudio)");
    expect(processSampleBuffer).not.toContain("pipelineQueue.sync");
    expect(project).toContain("BroadcastSampleIngressBuffer.swift in Sources");
    expect(project.match(/C30000000000000000000001/g)).toHaveLength(2);

    for (const key of [
      "ingressDroppedVideoSamples",
      "ingressDroppedAudioSamples",
      "ingressCopyFailureCount",
      "ingressPendingVideoSamples",
      "ingressPendingAudioSamples",
      "ingressMaxPendingAudioSamples"
    ]) {
      expect(handler).toContain(`"${key}"`);
      expect(bridge).toContain(`"${key}"`);
      expect(runtimeTypes).toContain(`${key}?: number`);
      expect(iosRuntime).toContain(`${key}: runtime.publisher?.${key} ?? 0`);
    }
  });
});

const functionBlock = (source, signature) => {
  const start = source.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Unterminated function: ${signature}`);
};
