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

describe("iOS native scene transitions", () => {
  const swiftTest = it.skipIf(!swiftSdk);
  swiftTest("executes PTS state changes and Core Image pixel blending", () => {
    runSwift(swiftProgram, [
      "BroadcastSceneTransition.swift",
      "BroadcastPixelBufferPool.swift",
      "BroadcastVideoFrameRenderer.swift",
      "BroadcastSceneTransitionFrameBlender.swift",
    ], "iOS scene transition behavioral tests passed");
  });

  swiftTest("binds VRM proof to current draws and rejects late render completions", () => {
    runSwift(vrmProgram, ["BroadcastVrmRenderer.swift"], "VRM lifecycle passed");
  }, 30_000);

  swiftTest("pins GPU frames across Fade, checks quad orientation and recovers on CPU", () => {
    runSwift(vrmProgram, ["BroadcastVrmRenderer.swift", "BroadcastVrmGpuCompositor.swift", "BroadcastPixelBufferPool.swift"],
      "GPU lifecycle passed", ["-D", "VRM_GPU_DIRECT"]);
  }, 30_000);

  swiftTest("keeps the outgoing Fade pixelBuffer valid across slot exhaustion, rejected frames and failed proof", () => {
    const source = readFileSync("ios/MobileLiveCasterBroadcastUpload/BroadcastVrmRendererBridge.mm", "utf8");
    const part = (from, to) => {
      const start = source.indexOf(from);
      const end = source.indexOf(to, start);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      return source.slice(start, end);
    };
    // Exercise production storage, selection, submission, and teardown with a fake
    // Filament driver. No device or IOSurface allocation is required here.
    const program = `
#include <array>
#include <atomic>
#include <cassert>
#include <memory>
using CVPixelBufferRef = int *;
int released = 0;
void CVPixelBufferRelease(int *value) { ++released; delete value; }
struct View {};
struct SwapChain {};
struct Engine {
    int destroyed = 0;
    bool finished = true;
    bool initializes = true;
    void flushAndWait() {}
    bool flushAndWait(unsigned long long) { return finished; }
    void destroy(SwapChain *chain) { ++destroyed; delete chain; }
};
struct Renderer {
    int attempts = 0;
    int rejections = 0;
    bool beginFrame(SwapChain *) { return ++attempts > rejections; }
    void render(View *) {}
    void endFrame() {}
};
${part("struct AvatarStorage {", "    CVMetalTextureCacheRef cache")}
    void *cache = nullptr;
    void CFRelease(void *) {}
    bool prove(int *) { return proof; }
public:
    bool proof = true;
    void allocate(int count) {
        for (int i = 0; i < count; ++i) {
            slots[i].storage = std::make_shared<AvatarStorage>();
            slots[i].storage->buffer = new int(i);
            slots[i].chain = new SwapChain();
        }
    }
${part("    explicit AvatarTargets(", "    bool initialize()")}
    bool initialize() { allocate(3); return engine.initializes; }
${part("    AvatarLease render(", "class FilamentSession")}
struct Session {
    Engine *_engine;
    Renderer *_renderer;
    View *_view = nullptr;
    std::unique_ptr<AvatarTargets> _targets;
    bool gpuDirectEnabled = true;
    int cpuRetries = 0;
    ${part("    void disableGpuDirect()", "    CGImageRef render(")}
    void *render(AvatarLease &lease) {
        constexpr bool NO = false;
        int visibleAlphaSamples = 0;
        bool transparentCorners = false;
${part("        if (gpuDirectEnabled) {", "        CGImageRef image = renderImage")}
        ++cpuRetries;
        return this;
    }
};
CVPixelBufferRef pixelBuffer(const AvatarLease &_lease) {
${part("    return _lease && _lease->valid.load()", "\n}")}
}
int main() {
    Engine engine;
    Renderer renderer;
    Session session{&engine, &renderer};
    AvatarLease pin, second, third;
    assert(!session.render(pin) && !session.render(second) && !session.render(third));
    auto outgoing = pixelBuffer(pin);
    assert(outgoing && *outgoing == 0 && *second->buffer == 1 && *third->buffer == 2);
    auto expectPoseFallback = [&] {
        AvatarLease pose;
        assert(session.render(pose) && !pose && session.gpuDirectEnabled);
        assert(pixelBuffer(pin) == outgoing && *outgoing == 0 && !engine.destroyed);
    };
    expectPoseFallback(); // All slots leased.
    second.reset();
    session._targets->proof = false;
    expectPoseFallback(); // Empty incoming pose during Fade.
    session._targets->proof = true;
    renderer.attempts = 0;
    renderer.rejections = 3;
    expectPoseFallback();
    assert(renderer.attempts == 3 && session.cpuRetries == 3);
    renderer.attempts = 0;
    renderer.rejections = 2;
    assert(!session.render(second) && renderer.attempts == 3);
    assert(*second->buffer == 1 && pixelBuffer(pin) == outgoing);
    second.reset();
    third.reset();
    engine.finished = false;
    assert(session.render(second) && !second && !session.gpuDirectEnabled);
    assert(!pixelBuffer(pin) && engine.destroyed == 3 && released == 2);
    pin.reset();
    assert(released == 3);
    { AvatarTargets partial(engine); partial.allocate(2); }
    assert(engine.destroyed == 5 && released == 5);
    engine.initializes = false;
    engine.finished = true;
    Session failed{&engine, &renderer};
    assert(failed.render(second) && !failed.gpuDirectEnabled && !failed._targets);
}
`;
    const dir = mkdtempSync(join(tmpdir(), "vrm-slots-"));
    try {
      const executable = join(dir, "slots");
      const compile = spawnSync("xcrun", ["--sdk", "macosx", "clang++", "-std=c++20", "-x", "c++", "-", "-o", executable],
        { input: program, encoding: "utf8" });
      expect(compile.status, compile.stderr).toBe(0);
      const run = spawnSync(executable, [], { encoding: "utf8" });
      expect(run.status, run.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function runSwift(program, sources, expected, flags = []) {
    const workspace = resolve(import.meta.dirname, "..");
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-transition-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "transition-tests");
    writeFileSync(mainSource, program, "utf8");

    try {
      const compilation = spawnSync(
        "xcrun",
        [
          "--sdk",
          "macosx",
          "swiftc",
          "-sdk",
          swiftSdk,
          ...flags,
          ...sources.map((file) => `ios/MobileLiveCasterBroadcastUpload/${file}`),
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain(expected);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  }

  it("keeps the bridge, App Group handoff, pipeline, telemetry, and target membership connected", () => {
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
    const objectiveCBridge = readFileSync("ios/MobileLiveCaster/LiveCasterNativeBridge.m", "utf8");
    const sampleHandler = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const blender = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/BroadcastSceneTransitionFrameBlender.swift",
      "utf8",
    );
    const pool = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/BroadcastPixelBufferPool.swift",
      "utf8",
    );
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

    expect(objectiveCBridge).toContain("transitionJson:(NSString *)transitionJson");
    expect(bridge).toContain("@objc(updateScene:transitionJson:resolver:rejecter:)");
    expect(bridge).toContain('payload["transitionJson"] = transitionJSON');
    expect(bridge).toMatch(
      /let resolvedTransitionJSON = nextTransitionJSON\.trimmingCharacters[\s\S]*?\? self\.transitionJSON[\s\S]*?: nextTransitionJSON/,
    );
    expect(bridge).toContain("transitionJSON: self.transitionJSON");
    expect(bridge).toMatch(/private func completeStopAcknowledgementLocked\(\)[\s\S]*?transitionJSON = ""/);

    expect(sampleHandler).toContain('Self.stringValue(["transitionJson", "transitionJSON"]');
    expect(sampleHandler).toContain("BroadcastSceneTransition.parse(json: transitionJSON)");
    expect(sampleHandler).toContain("let incomingSampleBuffer = sceneCompositor?.compose(sampleBuffer)");
    expect(sampleHandler).toContain("let outgoingSampleBuffer = outgoingSceneCompositor.compose(sampleBuffer)");
    expect(sampleHandler).toContain("CMSampleBufferGetPresentationTimeStamp(sampleBuffer)");
    expect(sampleHandler).toContain("fallbackTimeSeconds: ProcessInfo.processInfo.systemUptime");
    expect(sampleHandler).toContain("if transitionChanged, let sceneTransition");
    expect(sampleHandler).not.toContain("if let sceneTransition = nextConfiguration.sceneTransition");
    expect(sampleHandler).toContain("private let sceneTransitionLock = NSLock()");
    expect(sampleHandler).toMatch(/private func transitionFrame[\s\S]*?sceneTransitionLock\.performLocked/);
    expect(sampleHandler).toMatch(/private func sceneCompositionSummary[\s\S]*?sceneTransitionLock\.performLocked/);
    expect(sampleHandler).toContain("sceneTransitionState.downgradeActiveFadeToCut(");

    expect(blender).toContain('CIFilter(name: "CIDissolveTransition")');
    expect(blender).toContain("videoFrameRenderer.aspectFitImage(");
    expect(blender).not.toContain("scaleX: CGFloat(width) / max(extent.width, 1)");
    expect(blender).toContain("pixelBufferPool ?? BroadcastPixelBufferPool(");
    expect(blender).not.toContain("CVPixelBufferCreate(");
    expect(pool).toContain("kCVPixelBufferIOSurfacePropertiesKey");
    expect(blender).toContain("CVBufferPropagateAttachments");

    for (const field of [
      "transitionStatus",
      "transitionId",
      "transitionKind",
      "transitionDurationMs",
      "transitionProgress",
      "transitionCompletedCount",
      "transitionInterruptedCount",
      "transitionDowngradedCount",
      "transitionLastCompletedAt",
    ]) {
      expect(bridge).toContain(`"${field}"`);
    }
    expect(bridge).toContain('sceneComposition.intValue("transitionDowngradedCount")');
    expect(project).toContain("BroadcastSceneTransition.swift in Sources");
    expect(project).toContain("BroadcastSceneTransitionFrameBlender.swift in Sources");
    expect(project).toContain("BroadcastPixelBufferPool.swift in Sources");
  });
});

const swiftProgram = `import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

func transitionJSON(
    id: String,
    kind: String = "fade",
    durationMs: Int = 1_000,
    forceCut: Bool = false
) -> String {
    """
    {"schemaVersion":1,"transitionId":"\\(id)","kind":"\\(kind)","durationMs":\\(durationMs),"forceCut":\\(forceCut),"outgoingRenderGraph":[{"id":"screen","kind":"screen","order":0}]}
    """
}

func parsedTransition(
    id: String,
    kind: String = "fade",
    durationMs: Int = 1_000,
    forceCut: Bool = false
) -> BroadcastSceneTransition {
    guard let transition = BroadcastSceneTransition.parse(
        json: transitionJSON(id: id, kind: kind, durationMs: durationMs, forceCut: forceCut)
    ) else {
        fputs("FAILED: transition did not parse\\n", stderr)
        exit(1)
    }
    return transition
}

do {
    let fade = parsedTransition(id: "native-transition-100-1")
    var state = BroadcastSceneTransitionStateMachine()
    require(state.telemetry.transitionKind == "cut", "idle telemetry must satisfy the cut/fade contract")
    require(state.accept(fade, completedAtMillis: 1_000) == .fade(fade), "fade must start")

    let first = state.frame(presentationTimeSeconds: 20, completedAtMillis: 1_000)
    require(first?.progress == 0 && first?.completed == false, "first frame must be progress zero")
    let midpoint = state.frame(presentationTimeSeconds: 20.5, completedAtMillis: 1_500)
    require(abs((midpoint?.progress ?? -1) - 0.5) < 0.000_001, "midpoint must be progress 0.5")
    let final = state.frame(presentationTimeSeconds: 21, completedAtMillis: 2_000)
    require(final?.progress == 1 && final?.completed == true, "duration endpoint must complete")
    require(state.telemetry.transitionStatus == .completed, "fade must report completed")
    require(state.telemetry.transitionCompletedCount == 1, "fade must complete once")

    require(state.accept(fade, completedAtMillis: 3_000) == .ignored, "duplicate ID must not restart")
    let stale = parsedTransition(id: "native-transition-zz-9")
    require(state.accept(stale, completedAtMillis: 3_000) == .ignored, "stale ID must not restart")
    require(state.telemetry.transitionCompletedCount == 1, "ignored IDs must preserve counters")
}

do {
    let fade = parsedTransition(id: "native-transition-150-2")
    var state = BroadcastSceneTransitionStateMachine()
    _ = state.accept(fade, completedAtMillis: 1_000)
    require(
        state.frame(presentationTimeSeconds: 20, fallbackTimeSeconds: 100, completedAtMillis: 1_000)?.progress == 0,
        "fallback test must start at zero"
    )
    let invalidPTS = state.frame(
        presentationTimeSeconds: .nan,
        fallbackTimeSeconds: 100.5,
        completedAtMillis: 1_500
    )
    require(abs((invalidPTS?.progress ?? -1) - 0.5) < 0.000_001, "invalid PTS must use monotonic fallback")
    let backwardPTS = state.frame(
        presentationTimeSeconds: 10,
        fallbackTimeSeconds: 100.75,
        completedAtMillis: 1_750
    )
    require(abs((backwardPTS?.progress ?? -1) - 0.75) < 0.000_001, "backward PTS must use monotonic fallback")
}

do {
    let first = parsedTransition(id: "native-transition-200-1", durationMs: 2_000)
    let replacement = parsedTransition(id: "native-transition-200-2", durationMs: 500)
    var state = BroadcastSceneTransitionStateMachine()
    _ = state.accept(first, completedAtMillis: 1_000)
    _ = state.frame(presentationTimeSeconds: 30, completedAtMillis: 1_000)
    require(state.accept(replacement, completedAtMillis: 1_100) == .fade(replacement), "new ID must replace fade")
    require(state.telemetry.transitionInterruptedCount == 1, "replacement must count an interruption")
    require(state.frame(presentationTimeSeconds: 40, completedAtMillis: 1_100)?.progress == 0, "replacement must start at zero")
}

do {
    var state = BroadcastSceneTransitionStateMachine()
    let cut = parsedTransition(id: "native-transition-300-1", kind: "cut", durationMs: 1_000)
    require(state.accept(cut, completedAtMillis: 5_000) == .cut(cut), "cut must apply immediately")
    require(state.telemetry.transitionStatus == .cut, "cut status must be visible")
    require(state.telemetry.transitionProgress == 1, "cut progress must be complete")

    let privacyCut = parsedTransition(
        id: "native-transition-300-2",
        kind: "fade",
        durationMs: 2_000,
        forceCut: true
    )
    require(privacyCut.effectiveKind == .cut, "forceCut must override fade")
    require(state.accept(privacyCut, completedAtMillis: 6_000) == .cut(privacyCut), "forceCut must apply immediately")
    require(state.telemetry.transitionDurationMs == 0, "forceCut duration must be zero")
    require(state.telemetry.transitionDowngradedCount == 0, "iOS must not report transition downgrades")
}

do {
    let active = parsedTransition(id: "native-transition-350-2")
    var state = BroadcastSceneTransitionStateMachine()
    _ = state.accept(active, completedAtMillis: 1_000)
    _ = state.frame(presentationTimeSeconds: 1, completedAtMillis: 1_000)
    let staleSafetyCut = parsedTransition(
        id: "native-transition-350-1",
        kind: "fade",
        durationMs: 1_000,
        forceCut: true
    )
    require(state.accept(staleSafetyCut, completedAtMillis: 1_100) == .cut(staleSafetyCut), "stale forceCut must apply")
    require(state.telemetry.transitionStatus == .cut, "stale forceCut must clear active fade")
    require(state.telemetry.transitionCompletedCount == 0, "stale forceCut must not double count completion")
    require(state.telemetry.transitionInterruptedCount == 1, "stale forceCut must retain interruption evidence")
}

do {
    let fade = parsedTransition(id: "native-transition-360-1")
    var state = BroadcastSceneTransitionStateMachine()
    _ = state.accept(fade, completedAtMillis: 1_000)
    require(state.downgradeActiveFadeToCut(completedAtMillis: 1_100), "active fade must downgrade")
    require(state.telemetry.transitionStatus == .downgraded, "downgrade status must be retained")
    require(state.telemetry.transitionDowngradedCount == 1, "downgrade count must increment")
    require(state.telemetry.transitionCompletedCount == 1, "downgraded fade must complete once")
}

require(BroadcastSceneTransitionBlendMath.blendChannel(outgoing: 20, incoming: 220, progress: 0) == 20, "blend start math")
require(BroadcastSceneTransitionBlendMath.blendChannel(outgoing: 20, incoming: 220, progress: 0.5) == 120, "blend midpoint math")
require(BroadcastSceneTransitionBlendMath.blendChannel(outgoing: 20, incoming: 220, progress: 1) == 220, "blend end math")

func makeSample(
    red: UInt8,
    green: UInt8,
    blue: UInt8,
    width: Int = 1,
    height: Int = 1,
    colorSpace: CGColorSpace? = nil
) -> CMSampleBuffer {
    let attributes: [CFString: Any] = [
        kCVPixelBufferCGImageCompatibilityKey: true,
        kCVPixelBufferCGBitmapContextCompatibilityKey: true,
        kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary
    ]
    var pixelBuffer: CVPixelBuffer?
    require(
        CVPixelBufferCreate(
            kCFAllocatorDefault,
            width,
            height,
            kCVPixelFormatType_32BGRA,
            attributes as CFDictionary,
            &pixelBuffer
        ) == kCVReturnSuccess,
        "pixel buffer creation"
    )
    guard let pixelBuffer else { exit(1) }
    CVPixelBufferLockBaseAddress(pixelBuffer, [])
    let bytes = CVPixelBufferGetBaseAddress(pixelBuffer)!.assumingMemoryBound(to: UInt8.self)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    for y in 0..<height {
        for x in 0..<width {
            let offset = y * bytesPerRow + x * 4
            bytes[offset] = blue
            bytes[offset + 1] = green
            bytes[offset + 2] = red
            bytes[offset + 3] = 255
        }
    }
    CVPixelBufferUnlockBaseAddress(pixelBuffer, [])
    if let colorSpace {
        CVBufferSetAttachment(
            pixelBuffer,
            kCVImageBufferCGColorSpaceKey,
            colorSpace,
            .shouldPropagate
        )
    }

    var formatDescription: CMVideoFormatDescription?
    require(
        CMVideoFormatDescriptionCreateForImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pixelBuffer,
            formatDescriptionOut: &formatDescription
        ) == noErr,
        "format description creation"
    )
    var timing = CMSampleTimingInfo(
        duration: CMTime(value: 1, timescale: 30),
        presentationTimeStamp: CMTime(value: 1, timescale: 30),
        decodeTimeStamp: .invalid
    )
    var sampleBuffer: CMSampleBuffer?
    require(
        CMSampleBufferCreateReadyWithImageBuffer(
            allocator: kCFAllocatorDefault,
            imageBuffer: pixelBuffer,
            formatDescription: formatDescription!,
            sampleTiming: &timing,
            sampleBufferOut: &sampleBuffer
        ) == noErr,
        "sample buffer creation"
    )
    return sampleBuffer!
}

func rgba(
    _ sampleBuffer: CMSampleBuffer,
    x: Int = 0,
    y: Int = 0
) -> (UInt8, UInt8, UInt8, UInt8) {
    let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer)!
    CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
    let bytes = CVPixelBufferGetBaseAddress(pixelBuffer)!.assumingMemoryBound(to: UInt8.self)
    let offset = y * CVPixelBufferGetBytesPerRow(pixelBuffer) + x * 4
    return (bytes[offset + 2], bytes[offset + 1], bytes[offset], bytes[offset + 3])
}

func requireColorSpace(
    _ sampleBuffer: CMSampleBuffer,
    equals expected: CGColorSpace,
    _ message: String
) {
    let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer)!
    guard let actual = CVBufferCopyAttachment(
        pixelBuffer,
        kCVImageBufferCGColorSpaceKey,
        nil
    ) else {
        fputs("FAILED: \\(message) missing color space\\n", stderr)
        exit(1)
    }
    require(CFEqual(actual, expected), "\\(message) color space")
}

do {
    let displayP3 = CGColorSpace(name: CGColorSpace.displayP3)!
    let outgoing = makeSample(red: 255, green: 0, blue: 0, colorSpace: displayP3)
    let incoming = makeSample(red: 0, green: 0, blue: 255, colorSpace: displayP3)
    let blender = BroadcastSceneTransitionFrameBlender(width: 1, height: 1)
    let failingBlender = BroadcastSceneTransitionFrameBlender(
        width: 1,
        height: 1,
        pixelBufferFactory: { _, _ in nil }
    )
    require(
        failingBlender.blend(outgoing: outgoing, incoming: incoming, source: incoming, progress: 0.5) == nil,
        "injected pixel-buffer failure must fail deterministically"
    )

    let startSample = blender.blend(outgoing: outgoing, incoming: incoming, source: incoming, progress: 0)!
    requireColorSpace(startSample, equals: displayP3, "Fade start")
    let start = rgba(startSample)
    require(start.0 >= 250 && start.2 <= 5 && start.3 >= 250, "Core Image blend start pixel")
    let midpointSample = blender.blend(outgoing: outgoing, incoming: incoming, source: incoming, progress: 0.5)!
    requireColorSpace(midpointSample, equals: displayP3, "Fade midpoint")
    let midpoint = rgba(midpointSample)
    require((180...195).contains(Int(midpoint.0)), "Core Image color-managed midpoint red")
    require((180...195).contains(Int(midpoint.2)), "Core Image color-managed midpoint blue")
    require(abs(Int(midpoint.0) - Int(midpoint.2)) <= 2, "Core Image midpoint channels must stay balanced")
    require(midpoint.3 >= 250, "Core Image midpoint alpha")
    let endSample = blender.blend(outgoing: outgoing, incoming: incoming, source: incoming, progress: 1)!
    requireColorSpace(endSample, equals: displayP3, "Fade end")
    let end = rgba(endSample)
    require(end.0 <= 5 && end.2 >= 250 && end.3 >= 250, "Core Image blend end pixel")
}

do {
    let portrait = makeSample(red: 255, green: 0, blue: 0, width: 2, height: 4)
    let landscape = makeSample(red: 0, green: 0, blue: 255, width: 8, height: 4)
    let blender = BroadcastSceneTransitionFrameBlender(width: 8, height: 4)

    let start = blender.blend(
        outgoing: portrait,
        incoming: landscape,
        source: landscape,
        progress: 0
    )!
    let startBar = rgba(start, x: 0, y: 2)
    let startCenter = rgba(start, x: 3, y: 2)
    require(startBar.0 <= 5 && startBar.1 <= 5 && startBar.2 <= 5, "mismatched Fade start must retain black bars")
    require(startCenter.0 >= 250 && startCenter.2 <= 5, "mismatched Fade start must preserve source color")

    let end = blender.blend(
        outgoing: portrait,
        incoming: landscape,
        source: landscape,
        progress: 1
    )!
    let endEdge = rgba(end, x: 0, y: 2)
    require(endEdge.0 <= 5 && endEdge.2 >= 250, "mismatched Fade end must fill the landscape output")
}

print("iOS scene transition behavioral tests passed")
`;

const vrmProgram = `import CoreGraphics
import CoreVideo
import Metal
import Foundation
func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

// Stand in for the Objective-C bridge, leaving the production worker and its locks intact.
let BroadcastVrmRendererErrorDomain = "test-renderer"
enum BroadcastVrmRendererErrorCode: Int { case transientFrame = 3 }
struct BroadcastVrmRendererResult {
    let image: CGImage?
    let pixelBuffer: CVPixelBuffer?
    let modelLoaded = true
    let productionCompatible = true
    let appliedBoneCount = 1
    let appliedExpressionCount = 1
    let visibleAlphaSamples: Int
    let transparentCorners: Bool
}

final class BroadcastVrmRendererBridge {
    var gpuDirectEnabled = false
    func disableGpuDirect() { gpuDirectEnabled = false }
    static let started = DispatchSemaphore(value: 0)
    static let resume = DispatchSemaphore(value: 0)
    func releaseResources() {}
    func renderModel(at url: URL, poseJSON: String) throws -> BroadcastVrmRendererResult {
        Self.started.signal()
        require(Self.resume.wait(timeout: .now() + 5) == .success, "worker blocked")
        if poseJSON == "failure" {
            throw NSError(domain: BroadcastVrmRendererErrorDomain, code: 3)
        }
        let image = CGContext(data: nil, width: 2, height: 2, bitsPerComponent: 8, bytesPerRow: 8,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.makeImage()!
        var avatar: CVPixelBuffer?
        if gpuDirectEnabled {
            require(CVPixelBufferCreate(nil, 8, 8, kCVPixelFormatType_32BGRA, nil, &avatar) == kCVReturnSuccess, "avatar")
        }
        return BroadcastVrmRendererResult(image: avatar == nil ? image : nil, pixelBuffer: avatar, visibleAlphaSamples: poseJSON == "blank" ? 15 : 16,
            transparentCorners: poseJSON != "opaque")
    }
}

func awaitRender() {
    require(BroadcastVrmRendererBridge.started.wait(timeout: .now() + 5) == .success, "render must start")
}

func finishRender() { BroadcastVrmRendererBridge.resume.signal() }

do {
    let root = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
    func source(_ pose: String, _ name: String = "one") -> BroadcastVrmSourceReference {
        let file = root.appendingPathComponent(name + ".vrm")
        try! Data([1]).write(to: file)
        return BroadcastVrmSourceReference(id: "avatar", modelURI: file.path, poseJSON: pose)
    }
    let a = source("a"), b = source("b"), replacement = source("c", "two")
    let renderer = BroadcastVrmRenderer()
    func evidence(_ node: BroadcastVrmSourceReference, _ frame: BroadcastVrmFrame? = nil) -> BroadcastVrmRendererEvidence {
        renderer.evidence(for: [node], drawn: frame)
    }
    func awaitOutcome(_ node: BroadcastVrmSourceReference, successes: Int, failures: Int = 0) {
        let deadline = Date().addingTimeInterval(3)
        while Date() < deadline {
            let result = evidence(node)
            if result.renderSuccessCount == successes && result.renderFailureAttemptCount == failures { return }
            Thread.sleep(forTimeInterval: 0.005)
        }
        require(false, "unexpected render outcomes")
    }
    do {
        let tracking = BroadcastVrmRenderer()
        _ = tracking.frame(for: a)
        awaitRender()
        _ = tracking.frame(for: b)
        finishRender()
        awaitRender()
        let previous = tracking.frame(for: b)
        require(previous != nil, "superseded A is available during B")
        require(tracking.evidence(for: [b], drawn: previous).renderedSourceCount == 0, "A cannot prove B")
        finishRender()
        let deadline = Date().addingTimeInterval(3)
        while tracking.evidence(for: [b], drawn: nil).renderSuccessCount < 2 && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.005)
        }
        let current = tracking.frame(for: b)
        require(tracking.evidence(for: [b], drawn: current).status == "ready", "B proves B")
        _ = tracking.frame(for: source("failure"))
        awaitRender()
        _ = tracking.frame(for: a)
        finishRender()
        awaitRender()
        let failed = tracking.evidence(for: [a], drawn: current)
        require(failed.status == "failed" && failed.renderFailureAttemptCount == 1, "superseded failure recorded")
        finishRender()
        tracking.releaseResources()
    }
    #if VRM_GPU_DIRECT
    do {
        let retry = BroadcastVrmRenderer()
        _ = retry.frame(for: a)
        awaitRender()
        retry.disableGpuDirect()
        finishRender()
        _ = retry.frame(for: a)
        awaitRender()
        finishRender()
        let deadline = Date().addingTimeInterval(3)
        while retry.evidence(for: [a], drawn: nil).renderSuccessCount == 0 && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.005)
        }
        let cpu = retry.frame(for: a)
        require(cpu?.image != nil && cpu?.pixelBuffer == nil, "CPU retry")
        let proof = retry.evidence(for: [a], drawn: cpu)
        require(proof.status == "ready" && proof.renderSuccessCount == 1, "discard late GPU result")
        retry.releaseResources()
    }
    #endif
    require(renderer.pinOutgoing(a) == nil, "missing Fade pin requires downgrade")
    _ = renderer.frame(for: a)
    awaitRender()
    _ = renderer.frame(for: b)
    _ = renderer.frame(for: a)
    finishRender()
    awaitRender()
    let firstA = renderer.frame(for: a)
    require(firstA != nil && evidence(a, firstA).renderedSourceCount == 0, "A-B-A needs a new proof")
    finishRender()
    awaitOutcome(a, successes: 2)
    var pin = renderer.pinOutgoing(a)
    weak var old = pin
    #if VRM_GPU_DIRECT
    require(pin?.pixelBuffer != nil && pin?.image == nil, "GPU Fade lease")
    #else
    require(pin?.pixelBuffer == nil && pin?.image != nil, "CPU is the default")
    #endif
    require(pin?.proven == true && pin?.modelKey == a.modelURI, "valid Fade pin")
    require(evidence(a).renderMissingCount == 1 && evidence(a).status != "ready", "prepared or skipped frame")
    require(evidence(a, pin).status == "ready" && evidence(a, pin).appliedBoneCount == 1, "current draw")
    require(evidence(b, pin).renderedSourceCount == 0, "same model, different scene pose")
    let overflow = renderer.evidence(for: [replacement, a], drawn: pin)
    require(overflow.renderedSourceCount == 1 && overflow.renderMissingCount == 1 && overflow.status == "failed",
            "count only the active overlay when another model is skipped")
    renderer.evictUnlessActive(b)
    renderer.evictUnlessActive(a)
    _ = renderer.frame(for: a)
    awaitRender()
    require(evidence(a, pin).renderedSourceCount == 0, "invalidated pose must be rendered again")
    require(renderer.frame(for: replacement) == nil, "same ID model change drops continuity")
    finishRender()
    awaitRender()
    require(evidence(replacement).renderSuccessCount == 2, "old model cannot publish")
    finishRender()
    awaitOutcome(replacement, successes: 3)
    let current = renderer.frame(for: replacement)
    #if VRM_GPU_DIRECT
    require(pin?.pixelBuffer !== current?.pixelBuffer, "incoming must not reuse pinned storage")
    #endif
    require(pin?.generation != current?.generation && old != nil, "Fade keeps outgoing image")
    require(evidence(replacement, pin).renderedSourceCount == 0, "outgoing cannot prove incoming")
    pin = nil
    require(old == nil && evidence(replacement, current).status == "ready", "pin released without stomping incoming")
    let failure = source("failure", "two")
    require(renderer.frame(for: failure) === current, "retained image for continuity")
    awaitRender()
    require(evidence(failure, current).renderedSourceCount == 0, "old pose not proof")
    renderer.evictUnlessActive(nil)
    finishRender()
    for (index, pose) in ["blank", "opaque"].enumerated() {
        let invalid = source(pose, pose)
        _ = renderer.frame(for: invalid)
        awaitRender()
        require(evidence(invalid).renderFailureAttemptCount == index, "evicted failure rejected")
        finishRender()
        awaitOutcome(invalid, successes: 3, failures: index + 1)
        require(renderer.pinOutgoing(invalid) == nil && evidence(invalid).status == "failed", "probe required")
    }
    _ = renderer.frame(for: a)
    awaitRender()
    finishRender()
    awaitOutcome(a, successes: 4, failures: 2)
    _ = renderer.frame(for: b)
    awaitRender()
    require(renderer.pinOutgoing(a) != nil, "continuity pin before stop")
    DispatchQueue.global().async {
        while renderer.pinOutgoing(a) != nil { Thread.sleep(forTimeInterval: 0.001) }
        finishRender()
    }
    renderer.releaseResources()
    require(renderer.frame(for: a) == nil && evidence(a).renderedSourceCount == 0, "stop invalidates frame")
    require(evidence(b).renderSuccessCount == 4, "stop rejects in-flight success")
}

#if VRM_GPU_DIRECT
let rect = CGRect(x: 0, y: 0, width: 8, height: 8)
let quad = BroadcastVrmGpuCompositor.vertices(rect: rect, radians: 0, size: rect.size)
require(quad.first == SIMD4<Float>(-1, 1, 0, 0) && quad.last == SIMD4<Float>(1, -1, 1, 1), "top-left UVs")
let rotated = BroadcastVrmGpuCompositor.vertices(rect: rect, radians: .pi / 2, size: rect.size)
require(rotated.first == SIMD4<Float>(1, 1, 0, 0), "clockwise center rotation")

if MTLCreateSystemDefaultDevice() != nil {
    let pool = BroadcastPixelBufferPool(width: 8, height: 8)
    let avatar = pool.makePixelBuffer()!, output = pool.makePixelBuffer()!
    func pixels(_ buffer: CVPixelBuffer, _ body: (Int, Int, UnsafeMutablePointer<UInt8>) -> Void) {
        require(CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess, "lock")
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        let start = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
        for y in 0..<8 {
            for x in 0..<8 { body(x, y, start + y * CVPixelBufferGetBytesPerRow(buffer) + 4 * x) }
        }
    }
    pixels(avatar) { _, y, p in
        p[0] = y < 4 ? 0 : 128
        p[1] = 0
        p[2] = y < 4 ? 128 : 0
        p[3] = 128
    }
    let gpu = BroadcastVrmGpuCompositor()!
    for background: [UInt8] in [[0,0,0], [255,255,255], [0,255,0]] {
        pixels(output) { _, _, p in
            for i in 0..<3 { p[i] = background[i] }
            p[3] = 255
        }
        require(gpu.draw(avatar, into: output, rect: rect, radians: 0, opacity: 0.5), "Metal draw")
        pixels(output) { _, y, p in
            for i in 0..<3 {
                let expected = (background[i] == 0 ? 0 : 191) + (i == (y < 4 ? 2 : 0) ? 64 : 0)
                require(abs(Int(p[i]) - expected) <= 1, "premultiplied overlay orientation")
            }
            require(p[3] == 255, "opaque output")
        }
    }
}
print("GPU lifecycle passed")
#endif
print("VRM lifecycle passed")
`;
