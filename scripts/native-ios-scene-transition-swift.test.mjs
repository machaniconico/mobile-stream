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
  it.skipIf(!swiftSdk)("executes PTS state changes and Core Image pixel blending", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-transition-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "transition-tests");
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
          "ios/MobileLiveCasterBroadcastUpload/BroadcastSceneTransition.swift",
          "ios/MobileLiveCasterBroadcastUpload/BroadcastPixelBufferPool.swift",
          "ios/MobileLiveCasterBroadcastUpload/BroadcastVideoFrameRenderer.swift",
          "ios/MobileLiveCasterBroadcastUpload/BroadcastSceneTransitionFrameBlender.swift",
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS scene transition behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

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
