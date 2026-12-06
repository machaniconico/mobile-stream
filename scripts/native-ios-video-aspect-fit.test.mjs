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

describe("iOS ReplayKit aspect-fit video rendering", () => {
  it.skipIf(!swiftSdk)("preserves source geometry and renders deterministic black bars", () => {
    const workspace = resolve(import.meta.dirname, "..");
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-aspect-fit-"));
    const mainSource = join(temporaryDirectory, "main.swift");
    const executable = join(temporaryDirectory, "aspect-fit-tests");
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
          "ios/MobileLiveCasterBroadcastUpload/BroadcastPixelBufferPool.swift",
          "ios/MobileLiveCasterBroadcastUpload/BroadcastVideoFrameRenderer.swift",
          mainSource,
          "-o",
          executable,
        ],
        { cwd: workspace, encoding: "utf8" },
      );
      expect(compilation.status, compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { cwd: workspace, encoding: "utf8" });
      expect(execution.status, execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS aspect-fit behavioral tests passed");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("keeps the renderer connected to the ReplayKit compositor target", () => {
    const sampleHandler = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const renderer = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/BroadcastVideoFrameRenderer.swift",
      "utf8",
    );
    const pool = readFileSync(
      "ios/MobileLiveCasterBroadcastUpload/BroadcastPixelBufferPool.swift",
      "utf8",
    );
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

    expect(sampleHandler).toContain("private let videoFrameRenderer = BroadcastVideoFrameRenderer()");
    expect(sampleHandler).toContain("videoFrameRenderer.renderAspectFit(");
    expect(sampleHandler).toContain("RPVideoSampleOrientationKey as CFString");
    expect(sampleHandler).toContain("pixelBufferPool.makePixelBuffer()");
    expect(sampleHandler).toContain("let requiresOutputFrame = !overlayNodes.isEmpty ||");
    expect(sampleHandler).toContain("runtimeCompositedFrameCount > 0 || !overlayNodes.isEmpty");
    expect(sampleHandler).not.toContain("let xScale = CGFloat(targetWidth)");
    expect(sampleHandler).not.toContain("let yScale = CGFloat(targetHeight)");
    expect(renderer).toContain("positionedImage.composited(over: backgroundImage)");
    expect(renderer).toContain("CVBufferPropagateAttachments(inputPixelBuffer, outputPixelBuffer)");
    expect(renderer).toContain("sourceImage.oriented(forExifOrientation: normalizedOrientation)");
    expect(pool).toContain("CVPixelBufferPoolCreatePixelBuffer(");
    expect(project).toContain("BroadcastVideoFrameRenderer.swift in Sources");
    expect(project).toContain("BroadcastPixelBufferPool.swift in Sources");
  });
});

const swiftProgram = `import CoreGraphics
import CoreImage
import CoreVideo
import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAILED: \\(message)\\n", stderr)
        exit(1)
    }
}

func isClose(_ actual: CGFloat, _ expected: CGFloat, tolerance: CGFloat = 0.000_001) -> Bool {
    abs(actual - expected) <= tolerance
}

func requireRect(_ actual: CGRect, _ expected: CGRect, _ message: String) {
    require(isClose(actual.minX, expected.minX), "\\(message) minX")
    require(isClose(actual.minY, expected.minY), "\\(message) minY")
    require(isClose(actual.width, expected.width), "\\(message) width")
    require(isClose(actual.height, expected.height), "\\(message) height")
}

func layout(source: CGRect, output: CGSize) -> BroadcastVideoAspectFitLayout {
    guard let value = BroadcastVideoAspectFitLayout.make(sourceExtent: source, outputSize: output) else {
        fputs("FAILED: expected valid layout\\n", stderr)
        exit(1)
    }
    return value
}

do {
    let landscape = layout(
        source: CGRect(x: 0, y: 0, width: 1_920, height: 1_080),
        output: CGSize(width: 1_280, height: 720)
    )
    require(isClose(landscape.scale, 2.0 / 3.0), "16:9 scale must be uniform")
    requireRect(
        landscape.destinationRect,
        CGRect(x: 0, y: 0, width: 1_280, height: 720),
        "16:9 layout"
    )

    let portraitToLandscape = layout(
        source: CGRect(x: 12, y: 24, width: 1_080, height: 1_920),
        output: CGSize(width: 1_280, height: 720)
    )
    require(isClose(portraitToLandscape.scale, 0.375), "portrait scale must use output height")
    requireRect(
        portraitToLandscape.destinationRect,
        CGRect(x: 437.5, y: 0, width: 405, height: 720),
        "portrait pillarbox"
    )

    let landscapeToPortrait = layout(
        source: CGRect(x: 0, y: 0, width: 1_920, height: 1_080),
        output: CGSize(width: 720, height: 1_280)
    )
    requireRect(
        landscapeToPortrait.destinationRect,
        CGRect(x: 0, y: 437.5, width: 720, height: 405),
        "landscape letterbox"
    )

    let fourByThree = layout(
        source: CGRect(x: 0, y: 0, width: 1_024, height: 768),
        output: CGSize(width: 1_280, height: 720)
    )
    requireRect(
        fourByThree.destinationRect,
        CGRect(x: 160, y: 0, width: 960, height: 720),
        "4:3 pillarbox"
    )

    require(
        BroadcastVideoAspectFitLayout.make(
            sourceExtent: CGRect(x: 0, y: 0, width: 0, height: 720),
            outputSize: CGSize(width: 1_280, height: 720)
        ) == nil,
        "zero-width input must be rejected"
    )
    require(
        BroadcastVideoAspectFitLayout.make(
            sourceExtent: CGRect(x: 0, y: 0, width: CGFloat.infinity, height: 720),
            outputSize: CGSize(width: 1_280, height: 720)
        ) == nil,
        "non-finite input must be rejected"
    )
}

func makePixelBuffer(width: Int, height: Int) -> CVPixelBuffer {
    var pixelBuffer: CVPixelBuffer?
    let status = CVPixelBufferCreate(
        kCFAllocatorDefault,
        width,
        height,
        kCVPixelFormatType_32BGRA,
        nil,
        &pixelBuffer
    )
    require(status == kCVReturnSuccess, "pixel buffer creation must succeed")
    return pixelBuffer!
}

func fill(_ pixelBuffer: CVPixelBuffer, blue: UInt8, green: UInt8, red: UInt8, alpha: UInt8) {
    CVPixelBufferLockBaseAddress(pixelBuffer, [])
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }
    let width = CVPixelBufferGetWidth(pixelBuffer)
    let height = CVPixelBufferGetHeight(pixelBuffer)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer)!.assumingMemoryBound(to: UInt8.self)
    for y in 0..<height {
        for x in 0..<width {
            let offset = y * bytesPerRow + x * 4
            baseAddress[offset] = blue
            baseAddress[offset + 1] = green
            baseAddress[offset + 2] = red
            baseAddress[offset + 3] = alpha
        }
    }
}

func pixel(_ pixelBuffer: CVPixelBuffer, x: Int, y: Int) -> (UInt8, UInt8, UInt8, UInt8) {
    CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer)!.assumingMemoryBound(to: UInt8.self)
    let offset = y * bytesPerRow + x * 4
    return (
        baseAddress[offset],
        baseAddress[offset + 1],
        baseAddress[offset + 2],
        baseAddress[offset + 3]
    )
}

func fillRedMatrix(_ pixelBuffer: CVPixelBuffer, values: [UInt8]) {
    let width = CVPixelBufferGetWidth(pixelBuffer)
    let height = CVPixelBufferGetHeight(pixelBuffer)
    require(values.count == width * height, "red matrix size")
    CVPixelBufferLockBaseAddress(pixelBuffer, [])
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer)!.assumingMemoryBound(to: UInt8.self)
    for y in 0..<height {
        for x in 0..<width {
            let offset = y * bytesPerRow + x * 4
            baseAddress[offset] = 0
            baseAddress[offset + 1] = 0
            baseAddress[offset + 2] = values[y * width + x]
            baseAddress[offset + 3] = 255
        }
    }
}

func requireRedMatrix(
    _ pixelBuffer: CVPixelBuffer,
    width: Int,
    height: Int,
    expected: [UInt8],
    message: String
) {
    require(CVPixelBufferGetWidth(pixelBuffer) == width, "\\(message) width")
    require(CVPixelBufferGetHeight(pixelBuffer) == height, "\\(message) height")
    require(expected.count == width * height, "\\(message) expected matrix size")
    for y in 0..<height {
        for x in 0..<width {
            let actual = pixel(pixelBuffer, x: x, y: y)
            let expectedRed = expected[y * width + x]
            require(abs(Int(actual.2) - Int(expectedRed)) <= 3, "\\(message) red at \\(x),\\(y)")
            require(actual.0 <= 3 && actual.1 <= 3 && actual.3 >= 252, "\\(message) channels at \\(x),\\(y)")
        }
    }
}

do {
    let input = makePixelBuffer(width: 2, height: 4)
    let output = makePixelBuffer(width: 8, height: 4)
    fill(input, blue: 0, green: 0, red: 255, alpha: 255)
    fill(output, blue: 255, green: 0, red: 0, alpha: 255)
    let displayP3 = CGColorSpace(name: CGColorSpace.displayP3)!
    CVBufferSetAttachment(
        input,
        kCVImageBufferCGColorSpaceKey,
        displayP3,
        .shouldPropagate
    )

    let renderer = BroadcastVideoFrameRenderer(
        context: CIContext(options: [.useSoftwareRenderer: true])
    )
    require(
        renderer.renderAspectFit(inputPixelBuffer: input, outputPixelBuffer: output),
        "pixel rendering must succeed"
    )

    let leftBar = pixel(output, x: 0, y: 2)
    let center = pixel(output, x: 3, y: 2)
    let rightBar = pixel(output, x: 7, y: 2)
    require(leftBar.0 < 5 && leftBar.1 < 5 && leftBar.2 < 5 && leftBar.3 > 250, "left bar must be opaque black")
    require(center.0 < 5 && center.1 < 5 && center.2 > 250 && center.3 > 250, "center must preserve the red source")
    require(rightBar.0 < 5 && rightBar.1 < 5 && rightBar.2 < 5 && rightBar.3 > 250, "right bar must be opaque black")
    guard let outputColorSpace = CVBufferCopyAttachment(
        output,
        kCVImageBufferCGColorSpaceKey,
        nil
    ) else {
        fputs("FAILED: propagating color-space attachment must be retained\\n", stderr)
        exit(1)
    }
    require(
        CFEqual(outputColorSpace, displayP3),
        "propagated color-space attachment must remain Display P3"
    )

    let rotatedOutput = makePixelBuffer(width: 8, height: 4)
    fill(rotatedOutput, blue: 255, green: 0, red: 0, alpha: 255)
    require(
        renderer.renderAspectFit(
            inputPixelBuffer: input,
            outputPixelBuffer: rotatedOutput,
            exifOrientation: 6
        ),
        "rotated pixel rendering must succeed"
    )
    let rotatedLeftEdge = pixel(rotatedOutput, x: 0, y: 2)
    let rotatedRightEdge = pixel(rotatedOutput, x: 7, y: 2)
    require(rotatedLeftEdge.2 > 250, "90-degree orientation must swap dimensions before fitting")
    require(rotatedRightEdge.2 > 250, "rotated source must fill the matching landscape output")

    let pool = BroadcastPixelBufferPool(width: 8, height: 4)
    for _ in 0..<20 {
        autoreleasepool {
            guard let pooledBuffer = pool.makePixelBuffer() else {
                fputs("FAILED: pooled pixel buffer creation\\n", stderr)
                exit(1)
            }
            require(CVPixelBufferGetWidth(pooledBuffer) == 8, "pooled width")
            require(CVPixelBufferGetHeight(pooledBuffer) == 4, "pooled height")
        }
    }
    pool.flushExcessBuffers()
}

do {
    let renderer = BroadcastVideoFrameRenderer(
        context: CIContext(options: [.useSoftwareRenderer: true])
    )
    let input = makePixelBuffer(width: 2, height: 3)
    fillRedMatrix(input, values: [20, 40, 60, 80, 100, 120])
    let orientationCases: [(Int32, Int, Int, [UInt8], String)] = [
        (1, 2, 3, [20, 40, 60, 80, 100, 120], "up"),
        (2, 2, 3, [40, 20, 80, 60, 120, 100], "up mirrored"),
        (3, 2, 3, [120, 100, 80, 60, 40, 20], "down"),
        (4, 2, 3, [100, 120, 60, 80, 20, 40], "down mirrored"),
        (5, 3, 2, [20, 60, 100, 40, 80, 120], "left mirrored"),
        (6, 3, 2, [100, 60, 20, 120, 80, 40], "right"),
        (7, 3, 2, [120, 80, 40, 100, 60, 20], "right mirrored"),
        (8, 3, 2, [40, 80, 120, 20, 60, 100], "left")
    ]
    for (orientation, width, height, expected, name) in orientationCases {
        let output = makePixelBuffer(width: width, height: height)
        fill(output, blue: 255, green: 255, red: 255, alpha: 255)
        require(
            renderer.renderAspectFit(
                inputPixelBuffer: input,
                outputPixelBuffer: output,
                exifOrientation: orientation
            ),
            "\\(name) orientation render"
        )
        requireRedMatrix(
            output,
            width: width,
            height: height,
            expected: expected,
            message: name
        )
    }
}

print("iOS aspect-fit behavioral tests passed")
`;
