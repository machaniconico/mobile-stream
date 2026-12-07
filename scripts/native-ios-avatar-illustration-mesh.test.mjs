import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const meshSource = join(root, "ios/MobileLiveCasterBroadcastUpload/BroadcastAvatarIllustrationMesh.swift");
const sampleHandlerSource = join(root, "ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift");
const projectSource = join(root, "ios/MobileLiveCaster.xcodeproj/project.pbxproj");

const hasSwiftToolchain =
  process.platform === "darwin" &&
  spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" }).status === 0;

const harness = String.raw`
import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    guard condition() else {
        fputs("FAIL: \(message)\n", stderr)
        exit(1)
    }
}

func requireClose(_ actual: Double, _ expected: Double, _ message: String) {
    require(abs(actual - expected) < 1e-12, "\(message): expected \(expected), got \(actual)")
}

func requireRect(
    _ geometry: BroadcastAvatarIllustrationRenderGeometry?,
    _ expected: BroadcastAvatarIllustrationRenderRect,
    inside bounds: BroadcastAvatarIllustrationRenderRect,
    _ message: String
) {
    guard let rect = geometry?.rect else {
        require(false, "\(message): geometry missing")
        return
    }
    requireClose(rect.minX, expected.minX, "\(message) minX")
    requireClose(rect.minY, expected.minY, "\(message) minY")
    requireClose(rect.width, expected.width, "\(message) width")
    requireClose(rect.height, expected.height, "\(message) height")
    require([rect.minX, rect.minY, rect.width, rect.height].allSatisfy(\.isFinite), "\(message): non-finite rect")
    require(rect.minX >= bounds.minX && rect.minY >= bounds.minY, "\(message): origin escaped bounds")
    require(rect.minX + rect.width <= bounds.minX + bounds.width, "\(message): width escaped bounds")
    require(rect.minY + rect.height <= bounds.minY + bounds.height, "\(message): height escaped bounds")
}

func neutralVertices(columns: Int, rows: Int) -> [Double] {
    var result: [Double] = []
    for row in 0...rows {
        for column in 0...columns {
            result.append(Double(column) / Double(columns))
            result.append(Double(row) / Double(rows))
        }
    }
    return result
}

func distance(_ vertices: [Double], _ neutral: [Double], _ offset: Int) -> Double {
    hypot(vertices[offset] - neutral[offset], vertices[offset + 1] - neutral[offset + 1])
}

var rig = BroadcastAvatarIllustrationMeshRig()
rig.meshColumns = 16
rig.meshRows = 32
rig.faceCenterX = 0.5
rig.faceCenterY = 0.45
rig.faceRange = 0.4
rig.hairLineY = 0.2
rig.shoulderLineY = 0.78
rig.leftEyeX = 0.36
rig.rightEyeX = 0.64
rig.eyeLineY = 0.35
rig.mouthCenterX = 0.5
rig.mouthLineY = 0.56

let negativeOriginGeometry = BroadcastAvatarIllustrationRenderGeometry(
    rect: BroadcastAvatarIllustrationRenderRect(minX: -180, minY: -240, width: 360, height: 480)
)
let sourcePoint = negativeOriginGeometry.meshSourcePoint(column: 2, row: 4, columns: 8, rows: 16)
require(abs(sourcePoint.x + 90) < 1e-12 && abs(sourcePoint.y + 120) < 1e-12, "negative-origin mesh source mapping")
var mappedVertices = neutralVertices(columns: 8, rows: 16)
let mappedOffset = (4 * 9 + 2) * 2
mappedVertices[mappedOffset] = 0.3
mappedVertices[mappedOffset + 1] = 0.2
let destinationPoint = negativeOriginGeometry.meshDestinationPoint(
    column: 2,
    row: 4,
    columns: 8,
    vertices: mappedVertices
)
require(abs(destinationPoint.x + 72) < 1e-12 && abs(destinationPoint.y + 144) < 1e-12, "negative-origin mesh destination mapping")
let sliceGeometry = negativeOriginGeometry.slice(index: 3, count: 24)
require(sliceGeometry != nil, "negative-origin slice geometry missing")
require(abs(sliceGeometry!.normalizedCenterY - 3.5 / 24) < 1e-12, "slice normalized center mapping")
require(abs(sliceGeometry!.clipRect.minX + 208.8) < 1e-12, "slice clip X mapping")
require(abs(sliceGeometry!.clipRect.minY + 180) < 1e-12, "slice clip Y mapping")
require(abs(sliceGeometry!.clipRect.width - 417.6) < 1e-12, "slice clip width mapping")
require(abs(sliceGeometry!.clipRect.height - 21) < 1e-12, "slice clip overlap mapping")

let aspectFitBounds = BroadcastAvatarIllustrationRenderRect(minX: -150, minY: -100, width: 300, height: 200)
requireRect(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(sourceWidth: 300, sourceHeight: 600, in: aspectFitBounds),
    BroadcastAvatarIllustrationRenderRect(minX: -50, minY: -100, width: 100, height: 200),
    inside: aspectFitBounds,
    "portrait aspect-fit"
)
requireRect(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(sourceWidth: 600, sourceHeight: 300, in: aspectFitBounds),
    BroadcastAvatarIllustrationRenderRect(minX: -150, minY: -75, width: 300, height: 150),
    inside: aspectFitBounds,
    "landscape aspect-fit"
)
requireRect(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(sourceWidth: 400, sourceHeight: 400, in: aspectFitBounds),
    BroadcastAvatarIllustrationRenderRect(minX: -100, minY: -100, width: 200, height: 200),
    inside: aspectFitBounds,
    "square aspect-fit"
)
let wideSyntheticBounds = BroadcastAvatarIllustrationRenderRect(minX: -200, minY: -100, width: 400, height: 200)
requireRect(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(sourceWidth: 720, sourceHeight: 960, in: wideSyntheticBounds),
    BroadcastAvatarIllustrationRenderRect(minX: -75, minY: -100, width: 150, height: 200),
    inside: wideSyntheticBounds,
    "wide synthetic PNGTuber aspect-fit"
)
let tallSyntheticBounds = BroadcastAvatarIllustrationRenderRect(minX: -60, minY: -150, width: 120, height: 300)
requireRect(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(sourceWidth: 720, sourceHeight: 960, in: tallSyntheticBounds),
    BroadcastAvatarIllustrationRenderRect(minX: -60, minY: -80, width: 120, height: 160),
    inside: tallSyntheticBounds,
    "tall synthetic PNGTuber aspect-fit"
)
require(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(sourceWidth: 0, sourceHeight: 600, in: aspectFitBounds) == nil,
    "zero source width must fail closed"
)
require(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(sourceWidth: 300, sourceHeight: -.infinity, in: aspectFitBounds) == nil,
    "non-finite source height must fail closed"
)
require(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(
        sourceWidth: 300,
        sourceHeight: 600,
        in: BroadcastAvatarIllustrationRenderRect(minX: 0, minY: 0, width: .nan, height: 200)
    ) == nil,
    "non-finite render width must fail closed"
)
require(
    BroadcastAvatarIllustrationRenderGeometry.aspectFit(
        sourceWidth: 300,
        sourceHeight: 600,
        in: BroadcastAvatarIllustrationRenderRect(minX: 0, minY: 0, width: 300, height: -1)
    ) == nil,
    "negative render height must fail closed"
)

let blinkOnly = BroadcastAvatarIllustrationExpressionResolver.resolve(blink: 0.72)
requireClose(blinkOnly.eyeSquint, 0.72, "blink-only global eye resolution")
requireClose(blinkOnly.leftEyeSquint, 0.72, "blink-only left-eye resolution")
requireClose(blinkOnly.rightEyeSquint, 0.72, "blink-only right-eye resolution")
requireClose(blinkOnly.mouthDeform, 0, "blink-only mouth resolution")

let mouthOnly = BroadcastAvatarIllustrationExpressionResolver.resolve(mouthOpen: 0.64)
requireClose(mouthOnly.eyeSquint, 0, "mouth-only eye resolution")
requireClose(mouthOnly.mouthDeform, 0.64, "mouth-only deformation resolution")

let combinedExpressions = BroadcastAvatarIllustrationExpressionResolver.resolve(
    blink: 0.4,
    eyeSquint: 0.3,
    leftEyeSquint: 0.2,
    rightEyeSquint: 0.8,
    mouthOpen: 0.7,
    mouthDeform: 0.5
)
requireClose(combinedExpressions.eyeSquint, 0.4, "combined global eye resolution")
requireClose(combinedExpressions.leftEyeSquint, 0.4, "combined left-eye resolution")
requireClose(combinedExpressions.rightEyeSquint, 0.8, "combined right-eye resolution")
requireClose(combinedExpressions.mouthDeform, 0.7, "combined mouth resolution")

let splitEyeExpressions = BroadcastAvatarIllustrationExpressionResolver.resolve(
    leftEyeSquint: 0.2,
    rightEyeSquint: 0.8
)
requireClose(splitEyeExpressions.eyeSquint, 0.5, "missing aggregate eye resolution")
requireClose(splitEyeExpressions.leftEyeSquint, 0.2, "missing aggregate left-eye resolution")
requireClose(splitEyeExpressions.rightEyeSquint, 0.8, "missing aggregate right-eye resolution")

let blinkingSplitEyeExpressions = BroadcastAvatarIllustrationExpressionResolver.resolve(
    blink: 0.65,
    leftEyeSquint: 0.2,
    rightEyeSquint: 0.8
)
requireClose(blinkingSplitEyeExpressions.eyeSquint, 0.65, "blink-adjusted derived aggregate eye resolution")
requireClose(blinkingSplitEyeExpressions.leftEyeSquint, 0.65, "blink-adjusted split left-eye resolution")
requireClose(blinkingSplitEyeExpressions.rightEyeSquint, 0.8, "blink-adjusted split right-eye resolution")

let explicitZeroAggregate = BroadcastAvatarIllustrationExpressionResolver.resolve(
    eyeSquint: 0,
    leftEyeSquint: 0.2,
    rightEyeSquint: 0.8
)
requireClose(explicitZeroAggregate.eyeSquint, 0, "explicit zero aggregate eye resolution")
requireClose(explicitZeroAggregate.leftEyeSquint, 0.2, "explicit zero aggregate left-eye resolution")
requireClose(explicitZeroAggregate.rightEyeSquint, 0.8, "explicit zero aggregate right-eye resolution")

requireClose(
    BroadcastAvatarIllustrationFallbackGeometry.eyeHeight(squint: 1),
    5,
    "closed fallback eye height"
)
requireClose(
    BroadcastAvatarIllustrationFallbackGeometry.eyeHeight(squint: 0),
    42,
    "open fallback eye height"
)
requireClose(
    BroadcastAvatarIllustrationFallbackGeometry.eyeHeight(squint: .nan),
    42,
    "non-finite fallback eye height"
)

let neutral = neutralVertices(columns: rig.meshColumns, rows: rig.meshRows)
let identity = BroadcastAvatarIllustrationMeshGenerator.generate(rig: rig)
require(identity.vertices == neutral, "neutral motion must return the exact identity grid")
require(identity.safety.maxDisplacement == 0, "neutral maximum displacement")

var leftMotion = BroadcastAvatarIllustrationMeshMotion()
leftMotion.leftEyeSquint = 1
leftMotion.rightEyeSquint = 0
let leftEye = BroadcastAvatarIllustrationMeshGenerator.generate(rig: rig, motion: leftMotion)
var changedEyeVertices = 0
for offset in stride(from: 0, to: neutral.count, by: 2) where distance(leftEye.vertices, neutral, offset) > 1e-12 {
    changedEyeVertices += 1
    require(neutral[offset] < 0.5, "left squint changed the right half")
    require(abs(neutral[offset + 1] - rig.eyeLineY) < 0.085, "left squint escaped compact eye support")
}
require(changedEyeVertices > 0, "left squint did not deform a grid vertex")

var legacyEyeMotion = BroadcastAvatarIllustrationMeshMotion()
legacyEyeMotion.eyeSquint = 0.75
var explicitEyeMotion = BroadcastAvatarIllustrationMeshMotion()
explicitEyeMotion.eyeSquint = 0.75
explicitEyeMotion.leftEyeSquint = 0.75
explicitEyeMotion.rightEyeSquint = 0.75
require(
    BroadcastAvatarIllustrationMeshGenerator.generate(rig: rig, motion: legacyEyeMotion).vertices ==
        BroadcastAvatarIllustrationMeshGenerator.generate(rig: rig, motion: explicitEyeMotion).vertices,
    "missing per-eye values did not fall back to eyeSquint"
)

var mouthMotion = BroadcastAvatarIllustrationMeshMotion()
mouthMotion.mouthDeform = 1
let mouth = BroadcastAvatarIllustrationMeshGenerator.generate(rig: rig, motion: mouthMotion)
var changedMouthVertices = 0
for offset in stride(from: 0, to: neutral.count, by: 2) where distance(mouth.vertices, neutral, offset) > 1e-12 {
    changedMouthVertices += 1
    let x = neutral[offset]
    let y = neutral[offset + 1]
    require(abs(x - rig.mouthCenterX) < 0.18, "mouth escaped horizontal compact support")
    require(abs(y - rig.mouthLineY) < 0.14, "mouth escaped vertical compact support")
    require((mouth.vertices[offset + 1] - y) * (y - rig.mouthLineY) > 0, "mouth did not expand away from its center")
}
require(changedMouthVertices > 0, "mouth did not deform a grid vertex")

var stress = BroadcastAvatarIllustrationMeshMotion()
stress.meshWarp = 1
stress.depthTilt = 1
stress.leftEyeSquint = 1
stress.rightEyeSquint = 1
stress.mouthDeform = 1
stress.hairSway = -1
stress.shoulderSway = 1
var unsafeRig = rig
unsafeRig.meshColumns = 99
unsafeRig.meshRows = -4
unsafeRig.faceCenterX = .nan
let safe = BroadcastAvatarIllustrationMeshGenerator.generate(rig: unsafeRig, motion: stress)
require(safe.meshColumns == 16 && safe.meshRows == 8, "grid bounds were not clamped")
require(safe.safety.isFinite, "stress mesh contains non-finite values")
require(safe.safety.outerBoundaryFixed, "stress mesh moved the outer boundary")
require(safe.safety.maxDisplacement <= BroadcastAvatarIllustrationMeshGenerator.maxDisplacement, "maximum displacement exceeded")
require(safe.safety.minTriangleAreaRatio >= BroadcastAvatarIllustrationMeshGenerator.minimumTriangleAreaRatio, "triangle area ratio became unsafe")

let safeNeutral = neutralVertices(columns: safe.meshColumns, rows: safe.meshRows)
let safeVertexColumns = safe.meshColumns + 1
for row in 0...safe.meshRows {
    for column in 0...safe.meshColumns where row == 0 || row == safe.meshRows || column == 0 || column == safe.meshColumns {
        let offset = (row * safeVertexColumns + column) * 2
        require(safe.vertices[offset] == safeNeutral[offset] && safe.vertices[offset + 1] == safeNeutral[offset + 1], "outer vertex moved")
    }
}

var asymmetricRig = rig
asymmetricRig.faceCenterX = 0.46
asymmetricRig.leftEyeX = 0.31
asymmetricRig.rightEyeX = 0.57
asymmetricRig.mouthCenterX = 0.47
var asymmetricMotion = BroadcastAvatarIllustrationMeshMotion()
asymmetricMotion.meshWarp = 0.7
asymmetricMotion.depthTilt = 0.8
asymmetricMotion.leftEyeSquint = 0.9
asymmetricMotion.rightEyeSquint = 0.25
asymmetricMotion.mouthDeform = 0.8
asymmetricMotion.hairSway = 0.6
asymmetricMotion.shoulderSway = -0.5
var mirroredRig = asymmetricRig
mirroredRig.faceCenterX = 1 - asymmetricRig.faceCenterX
mirroredRig.leftEyeX = 1 - asymmetricRig.rightEyeX
mirroredRig.rightEyeX = 1 - asymmetricRig.leftEyeX
mirroredRig.mouthCenterX = 1 - asymmetricRig.mouthCenterX
var mirroredMotion = asymmetricMotion
mirroredMotion.meshWarp = -asymmetricMotion.meshWarp
mirroredMotion.leftEyeSquint = asymmetricMotion.rightEyeSquint
mirroredMotion.rightEyeSquint = asymmetricMotion.leftEyeSquint
mirroredMotion.hairSway = -asymmetricMotion.hairSway
mirroredMotion.shoulderSway = -asymmetricMotion.shoulderSway
let original = BroadcastAvatarIllustrationMeshGenerator.generate(rig: asymmetricRig, motion: asymmetricMotion)
let mirrored = BroadcastAvatarIllustrationMeshGenerator.generate(rig: mirroredRig, motion: mirroredMotion)
let originalVertexColumns = original.meshColumns + 1
for row in 0...original.meshRows {
    for column in 0...original.meshColumns {
        let offset = (row * originalVertexColumns + column) * 2
        let mirroredOffset = (row * originalVertexColumns + original.meshColumns - column) * 2
        require(abs(mirrored.vertices[mirroredOffset] - (1 - original.vertices[offset])) < 1e-12, "mirror X mismatch")
        require(abs(mirrored.vertices[mirroredOffset + 1] - original.vertices[offset + 1]) < 1e-12, "mirror Y mismatch")
    }
}

var canonicalRig = rig
canonicalRig.meshColumns = 8
canonicalRig.meshRows = 16
canonicalRig.faceCenterX = 0.46
canonicalRig.leftEyeX = 0.31
canonicalRig.rightEyeX = 0.57
canonicalRig.mouthCenterX = 0.47
let canonical = BroadcastAvatarIllustrationMeshGenerator.generate(rig: canonicalRig, motion: asymmetricMotion)
let canonicalExpected: [(Int, Int, Double, Double)] = [
    (2, 5, 0.2535852952013197, 0.3141617582959152),
    (3, 6, 0.38269396862496935, 0.3716012829229261),
    (4, 7, 0.5132836111524881, 0.4372860227336987),
    (5, 8, 0.6345038719670761, 0.5004900284775634),
    (6, 12, 0.7481600972681285, 0.75)
]
require(abs(canonical.safety.appliedDisplacementScale - 1) < 1e-12, "canonical displacement scale mismatch")
require(abs(canonical.safety.maxDisplacement - 0.018789768581345845) < 1e-12, "canonical maximum displacement mismatch")
require(abs(canonical.safety.minTriangleAreaRatio - 0.8289229671331662) < 1e-12, "canonical triangle area mismatch")
for (column, row, expectedX, expectedY) in canonicalExpected {
    let offset = (row * (canonical.meshColumns + 1) + column) * 2
    require(abs(canonical.vertices[offset] - expectedX) < 1e-12, "canonical X mismatch")
    require(abs(canonical.vertices[offset + 1] - expectedY) < 1e-12, "canonical Y mismatch")
}

print("avatar-illustration-mesh-ok")
`;

describe("native iOS avatar illustration mesh", () => {
  it.skipIf(!hasSwiftToolchain)("compiles and dynamically verifies aspect-fit, expressions, and mesh-v1 geometry", () => {
    const directory = mkdtempSync(join(tmpdir(), "mobile-live-caster-avatar-mesh-"));
    try {
      const mainSource = join(directory, "main.swift");
      const executable = join(directory, "avatar-mesh-test");
      writeFileSync(mainSource, harness);
      const sdk = execFileSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" }).trim();
      execFileSync("xcrun", ["--sdk", "macosx", "swiftc", "-sdk", sdk, meshSource, mainSource, "-o", executable], {
        encoding: "utf8"
      });
      expect(execFileSync(executable, { encoding: "utf8" })).toContain("avatar-illustration-mesh-ok");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("wires mesh payload parsing, triangle rendering, and extension-only Xcode membership", () => {
    const sampleHandler = readFileSync(sampleHandlerSource, "utf8");
    const project = readFileSync(projectSource, "utf8");
    for (const key of [
      "rigDeformationMode",
      "rigMeshColumns",
      "rigMeshRows",
      "blink",
      "mouthOpen",
      "eyeSquint",
      "leftEyeSquint",
      "rightEyeSquint"
    ]) {
      expect(sampleHandler).toContain(`"${key}"`);
    }
    expect(sampleHandler).toContain("BroadcastAvatarIllustrationExpressionResolver.resolve");
    expect(sampleHandler).toContain('blink: Double(node.payload.cgFloatValue("blink"))');
    expect(sampleHandler).toContain('mouthOpen: Double(node.payload.cgFloatValue("mouthOpen"))');
    expect(sampleHandler).toContain("BroadcastAvatarIllustrationMeshGenerator.generate");
    expect(sampleHandler).toContain("drawRiggedIllustration(image.image, motion: motion, in: context, rect: rect)");
    expect(sampleHandler).toContain("drawMeshRiggedIllustration");
    expect(sampleHandler).toContain("drawIllustrationMeshTriangle");
    expect(sampleHandler).toContain("BroadcastAvatarIllustrationRenderGeometry.aspectFit");
    expect(sampleHandler).toContain("sourceWidth: Double(image.size.width)");
    expect(sampleHandler).toContain("context.clip(to: contentRect)");
    expect(sampleHandler).toContain("image.draw(in: contentRect)");
    expect(sampleHandler).toContain("renderGeometry: renderGeometry");
    expect(sampleHandler).toContain("renderGeometry.meshSourcePoint");
    expect(sampleHandler).toContain("renderGeometry.meshDestinationPoint");
    expect(sampleHandler).toContain("renderGeometry.slice(index: index, count: sliceCount)");
    expect(sampleHandler).not.toContain("illustrationCacheKey");
    expect(sampleHandler).not.toContain("stillImageCache.store(riggedImage");
    expect(sampleHandler).toContain('stringValue("rigDeformationMode", fallback: "slices-v1")');
    expect(sampleHandler).toContain('let eyeSquint = node.payload["eyeSquint"].map');
    expect(sampleHandler).toContain('cgFloatValue("leftEyeSquint", fallback: eyeSquint ?? 0)');
    expect(sampleHandler).toContain('cgFloatValue("rightEyeSquint", fallback: eyeSquint ?? 0)');
    expect(sampleHandler).toContain('eyeSquint: eyeSquint.map { Double($0) }');
    expect(sampleHandler).toContain("squint: Double(motion.leftEyeSquint)");
    expect(sampleHandler).toContain("squint: Double(motion.rightEyeSquint)");
    expect(sampleHandler).toContain("leftEyeHeight / 2");
    expect(sampleHandler).toContain("rightEyeHeight / 2");
    expect(sampleHandler).not.toContain("let eyeClose = motion.eyeSquint");
    expect(sampleHandler).toContain("let mouthLevel = motion.mouthDeform");
    expect(sampleHandler).toContain('case "mesh-v1"');
    const loadedIllustrationCall = sampleHandler.indexOf("drawRiggedIllustration(image.image, motion: motion, in: context, rect: rect)");
    const fallbackStart = sampleHandler.indexOf("guard let fallbackRenderGeometry");
    const fallbackEnd = sampleHandler.indexOf("private func drawRiggedIllustration", fallbackStart);
    expect(fallbackStart).toBeGreaterThan(loadedIllustrationCall);
    expect(fallbackEnd).toBeGreaterThan(fallbackStart);
    const syntheticFallback = sampleHandler.slice(fallbackStart, fallbackEnd);
    expect(syntheticFallback).toContain("sourceWidth: 720");
    expect(syntheticFallback).toContain("sourceHeight: 960");
    expect(syntheticFallback).toContain("context.clip(to: fallbackRect)");
    expect(syntheticFallback.match(/into: fallbackRect/g)).toHaveLength(6);
    expect(syntheticFallback).not.toContain("into: rect");
    expect(sampleHandler).toContain("context.setAlpha(node.transform.opacity)");
    expect(sampleHandler).toContain("context.rotate(by: rotation(for: node) * .pi / 180)");
    expect(project).toMatch(/BroadcastAvatarIllustrationMesh\.swift in Sources/);
    expect(project).toMatch(/MobileLiveCasterBroadcastUpload[\s\S]*BroadcastAvatarIllustrationMesh\.swift/);
    const hostSources = project.match(/13B07F871A680F5B00A75B9A \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/)?.[0] ?? "";
    const extensionSources = project.match(/B10000000000000000000009 \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/)?.[0] ?? "";
    expect(hostSources).not.toContain("BroadcastAvatarIllustrationMesh.swift");
    expect(extensionSources).toContain("BroadcastAvatarIllustrationMesh.swift in Sources");
  });
});
