import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspace = resolve(import.meta.dirname, "..");
const read = (path) => readFileSync(join(workspace, path), "utf8");

describe("iOS still-image anchor refinement", () => {
  it.skipIf(process.platform !== "darwin")("matches the browser fixtures and handles premultiplied RGBA", () => {
    const directory = mkdtempSync(join(tmpdir(), "still-image-anchor-refiner-"));
    const main = join(directory, "main.swift");
    const executable = join(directory, "anchor-refiner-tests");
    try {
      writeFileSync(main, swiftProgram);
      const compilation = spawnSync("xcrun", [
        "--sdk", "macosx", "swiftc",
        "-module-cache-path", join(directory, "module-cache"),
        "ios/MobileLiveCaster/LiveCasterStillImageAnchorRefiner.swift",
        main, "-o", executable
      ], { cwd: workspace, encoding: "utf8" });
      expect(compilation.status, compilation.error?.message || compilation.stderr || compilation.stdout).toBe(0);

      const execution = spawnSync(executable, [], { encoding: "utf8" });
      expect(execution.status, execution.error?.message || execution.stderr || execution.stdout).toBe(0);
      expect(execution.stdout).toContain("iOS still-image anchor refinement parity passed");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 60_000);

  it("includes the refiner in the app Sources phase and invokes it for complete pixel-feature anchors", () => {
    const project = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    const target = project.match(/\/\* MobileLiveCaster \*\/ = \{\s*isa = PBXNativeTarget;[\s\S]*?\n\t\t\};/)?.[0];
    const sourcesId = target?.match(/([A-F0-9]+) \/\* Sources \*\//)?.[1];
    expect(sourcesId).toBeDefined();
    const sources = project.match(new RegExp(`${sourcesId} /\\* Sources \\*/ = \\{[\\s\\S]*?\\n\\t\\t\\};`))?.[0];
    expect(sources).toContain("LiveCasterStillImageAnchorRefiner.swift in Sources");

    const store = read("ios/MobileLiveCaster/LiveCasterSceneStore.swift");
    const pixelFeatures = store.split("private func createPixelFeatureLandmarks(")[1]
      .split("private func createVisionDetectorInput(")[0];
    expect(pixelFeatures).toMatch(/if let leftSeed = outputLeftEye, let rightSeed = outputRightEye,\s*let refined = LiveCasterStillImageAnchorRefiner\.refine\(/);
    expect(pixelFeatures).toContain("premultipliedAlpha: true");
    expect(pixelFeatures).toMatch(/"faceCenter": NativeRigPoint\(\s*x: mouthCenter.x,/);
    expect(pixelFeatures).toContain('"mouthCenter": outputMouthCenter.withConfidence(confidence).dictionary()');
    expect(store.match(/LiveCasterStillImageAnchorRefiner\.refine\(/g)).toHaveLength(1);
  });
});

const swiftProgram = String.raw`
import Foundation

typealias Refiner = LiveCasterStillImageAnchorRefiner
typealias Point = Refiner.Point
typealias Anchors = Refiner.Anchors
typealias RGBA = [UInt8]

let width = 240
let height = 320
let skin: RGBA = [236, 204, 186, 255]
let ink: RGBA = [28, 22, 30, 255]

func check(_ condition: Bool, _ message: String) {
    if !condition {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}

func point(_ x: Int, _ y: Int) -> Point {
    Point(x: (Double(x) + 0.5) / Double(width), y: (Double(y) + 0.5) / Double(height))
}

func seeded(_ truth: Anchors) -> Anchors {
    Anchors(
        leftEye: Point(x: truth.leftEye.x - 0.045, y: truth.leftEye.y + 0.02),
        rightEye: Point(x: truth.rightEye.x + 0.04, y: truth.rightEye.y - 0.018),
        mouthCenter: Point(x: truth.mouthCenter.x + 0.035, y: truth.mouthCenter.y + 0.022)
    )
}

func writePixel(_ pixels: inout [UInt8], _ x: Int, _ y: Int, _ color: RGBA) {
    let offset = (y * width + x) * 4
    pixels[offset..<(offset + 4)] = color[0..<4]
}

func fill(_ pixels: inout [UInt8], _ x0: Int, _ y0: Int, _ x1: Int, _ y1: Int, _ color: RGBA) {
    for y in max(0, y0)...min(height - 1, y1) {
        for x in max(0, x0)...min(width - 1, x1) {
            writePixel(&pixels, x, y, color)
        }
    }
}

func ellipse(_ pixels: inout [UInt8], _ cx: Int, _ cy: Int, _ rx: Int, _ ry: Int, _ color: RGBA) {
    for y in (cy - ry)...(cy + ry) {
        for x in (cx - rx)...(cx + rx) {
            let dx = Double(x - cx) / Double(rx)
            let dy = Double(y - cy) / Double(ry)
            if dx * dx + dy * dy <= 1 { writePixel(&pixels, x, y, color) }
        }
    }
}

struct Portrait {
    let pixels: [UInt8]
    let truth: Anchors
    let boundsHeight: Double
    var seeds: Anchors { seeded(truth) }

    init(
        opaqueBackground: Bool = false, shift: Int = 0, bangs: Bool = false,
        collar: Bool = false, faintSpecks: Bool = false, mouth: Bool = true, twinInk: RGBA? = nil
    ) {
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        func box(_ x0: Int, _ y0: Int, _ x1: Int, _ y1: Int, _ color: RGBA) {
            fill(&pixels, x0 + shift, y0, x1 + shift, y1, color)
        }

        if opaqueBackground { fill(&pixels, 0, 0, width - 1, height - 1, [214, 224, 240, 255]) }
        ellipse(&pixels, 120 + shift, 120, 72, 92, skin)
        box(70, 200, 170, 300, skin)
        if bangs {
            let hair: RGBA = [62, 40, 34, 255]
            box(56, 70, 184, 100, hair)
            for x in [70, 120, 170] { box(x - 2, 100, x + 2, 128, hair) }
        }
        if collar { box(56, 204, 184, 212, ink) }
        ellipse(&pixels, 94 + shift, 120, 8, 3, ink)
        ellipse(&pixels, 146 + shift, 120, 8, 3, ink)
        if mouth { ellipse(&pixels, 120 + shift, 176, 11, 2, ink) }
        if faintSpecks {
            for (x, y) in [(106, 112), (134, 128), (132, 170)] {
                box(x, y, x + 2, y + 1, [178, 142, 128, 255])
            }
        }
        if let twinInk { ellipse(&pixels, 72 + shift, 120, 8, 3, twinInk) }
        self.pixels = pixels
        truth = Anchors(leftEye: point(94 + shift, 120), rightEye: point(146 + shift, 120), mouthCenter: point(120 + shift, 176))
        // The browser alpha-mask fixture spans rows 28 through 300, inclusive.
        boundsHeight = opaqueBackground ? 1 : 273 / Double(height)
    }

    func refine(_ seeds: Anchors? = nil, input: [UInt8]? = nil) -> Anchors? {
        let anchors = seeds ?? self.seeds
        return Refiner.refine(
            pixels: input ?? pixels, width: width, height: height,
            leftEye: anchors.leftEye, rightEye: anchors.rightEye, mouthCenter: anchors.mouthCenter,
            foregroundBoundsHeight: boundsHeight
        )
    }
}

func points(_ anchors: Anchors) -> [Point] {
    [anchors.leftEye, anchors.rightEye, anchors.mouthCenter]
}

func meanError(_ actual: Anchors, _ expected: Anchors) -> Double {
    zip(points(actual), points(expected)).map { result, truth in
        hypot((result.x - truth.x) * Double(width), (result.y - truth.y) * Double(height))
    }.reduce(0, +) / 3
}

func checkAnchors(_ actual: Anchors?, _ expected: Anchors, _ name: String) {
    guard let actual else {
        check(false, "\(name): expected refined anchors")
        return
    }
    for (result, truth) in zip(points(actual), points(expected)) {
        check(abs(result.x - truth.x) <= 1e-12 && abs(result.y - truth.y) <= 1e-12,
              "\(name): expected \(truth), got \(result)")
    }
}

for (name, portrait) in [
    ("transparent padding", Portrait()),
    ("opaque background", Portrait(opaqueBackground: true)),
    ("bangs", Portrait(bangs: true)),
    ("dark collar", Portrait(collar: true)),
    ("shifted framing", Portrait(shift: -34)),
    ("combined distractors", Portrait(shift: 28, bangs: true, collar: true, faintSpecks: true))
] {
    let refined = portrait.refine()
    checkAnchors(refined, portrait.truth, name)
    if let refined {
        check(meanError(refined, portrait.truth) <= meanError(portrait.seeds, portrait.truth) * 0.7, name)
    }
}

check(Portrait(mouth: false).refine() == nil, "a missing mouth should prevent all snapping")
check(Portrait(twinInk: ink).refine() == nil, "equal strokes should be rejected")
check(Portrait(twinInk: [50, 46, 50, 255]).refine() == nil, "a lead below 1.25 should be rejected")
check(Portrait(twinInk: [76, 76, 76, 255]).refine() != nil, "a lead above 1.25 should snap")

let portrait = Portrait()
let truth = portrait.truth
let seeds = portrait.seeds
let swapped = Anchors(leftEye: truth.rightEye, rightEye: truth.leftEye, mouthCenter: truth.mouthCenter)
check(portrait.refine(seeded(swapped)) == nil, "swapped eyes should be rejected")
for mouthY in [144, 232] {
    var pixels = portrait.pixels
    fill(&pixels, 109, 174, 131, 178, skin)
    fill(&pixels, 104, mouthY - 7, 136, mouthY + 7, skin)
    fill(&pixels, 116, mouthY, 124, mouthY, ink)
    let anchors = Anchors(leftEye: seeds.leftEye, rightEye: seeds.rightEye, mouthCenter: point(120, mouthY))
    check(portrait.refine(anchors, input: pixels) == nil, "implausible vertical gap at y=\(mouthY)")
}

var longBangs = portrait.pixels
fill(&longBangs, 50, 117, 137, 123, skin)
fill(&longBangs, 50, 120, 137, 120, ink)
check(portrait.refine(input: longBangs) == nil, "bangs that extend beyond the search window should be rejected")
var longCollar = portrait.pixels
fill(&longCollar, 68, 174, 172, 178, skin)
fill(&longCollar, 68, 176, 172, 176, ink)
check(portrait.refine(input: longCollar) == nil, "a collar extending beyond the search window should be rejected")

check(portrait.refine(input: [UInt8](repeating: 255, count: 16)) == nil, "undersized image")
check(portrait.refine(input: [UInt8](repeating: 0, count: width * height * 4)) == nil, "transparent image")
for (w, h) in [(0, height), (width, -1), (Int.max, Int.max)] {
    check(Refiner.refine(pixels: portrait.pixels, width: w, height: h, leftEye: seeds.leftEye,
                         rightEye: seeds.rightEye, mouthCenter: seeds.mouthCenter) == nil, "invalid image dimensions")
}
check(Refiner.refine(pixels: portrait.pixels, width: width, height: height, leftEye: seeds.leftEye,
                     rightEye: nil, mouthCenter: seeds.mouthCenter) == nil, "incomplete seeds")
check(Refiner.refine(pixels: portrait.pixels, width: width, height: height, leftEye: nil,
                     rightEye: nil, mouthCenter: nil) == nil, "missing seeds")

let left = Portrait(shift: -84)
let leftInside = Anchors(leftEye: left.truth.leftEye, rightEye: left.seeds.rightEye, mouthCenter: left.seeds.mouthCenter)
let leftOutside = Anchors(leftEye: Point(x: -0.01, y: leftInside.leftEye.y),
                          rightEye: leftInside.rightEye, mouthCenter: leftInside.mouthCenter)
check(left.refine(leftInside) != nil && left.refine(leftOutside) == nil, "out-of-frame left eye")
let right = Portrait(shift: 84)
let rightInside = Anchors(leftEye: right.seeds.leftEye, rightEye: right.truth.rightEye, mouthCenter: right.seeds.mouthCenter)
let rightOutside = Anchors(leftEye: rightInside.leftEye, rightEye: Point(x: 1.01, y: rightInside.rightEye.y),
                           mouthCenter: rightInside.mouthCenter)
check(right.refine(rightInside) != nil && right.refine(rightOutside) == nil, "out-of-frame right eye")
for invalid in [Double.nan, Double.infinity, -0.01, 1.01] {
    let anchors = Anchors(leftEye: seeds.leftEye, rightEye: seeds.rightEye, mouthCenter: Point(x: truth.mouthCenter.x, y: invalid))
    check(portrait.refine(anchors) == nil, "invalid mouth seed y")
}

let selected = Anchors(
    leftEye: Point(x: 0.4229166666666667, y: 0.37656249999999963),
    rightEye: Point(x: 0.5812499999999999, y: 0.37656249999999963),
    mouthCenter: Point(x: 0.5020833333333329, y: 0.5515624999999997)
)
checkAnchors(portrait.refine(selected), truth, "seeds from browser analyzer and selector")

var diagonal = portrait.pixels
fill(&diagonal, 86, 112, 102, 128, [200, 200, 200, 255])
writePixel(&diagonal, 93, 119, [80, 80, 80, 17])
writePixel(&diagonal, 94, 120, [120, 120, 120, 17])
writePixel(&diagonal, 95, 121, [160, 160, 160, 17])
let weighted = Point(x: 93.0 + 7.0 / 6.0, y: 119.0 + 7.0 / 6.0)
let weightedLeft = Point(x: weighted.x / Double(width), y: weighted.y / Double(height))
checkAnchors(portrait.refine(input: diagonal),
             Anchors(leftEye: weightedLeft, rightEye: truth.rightEye, mouthCenter: truth.mouthCenter),
             "contrast-weighted 8-connected stroke")
writePixel(&diagonal, 94, 120, [120, 120, 120, 16])
check(portrait.refine(input: diagonal) == nil, "alpha at the cutoff should split the stroke")

func refine(_ pixels: [UInt8], boundsHeight: Double? = nil, premultiplied: Bool = false) -> Anchors? {
    Refiner.refine(pixels: pixels, width: width, height: height, leftEye: seeds.leftEye,
                   rightEye: seeds.rightEye, mouthCenter: seeds.mouthCenter,
                   foregroundBoundsHeight: boundsHeight, premultipliedAlpha: premultiplied)
}

let fullHeight = refine(portrait.pixels)
checkAnchors(fullHeight, truth, "default foreground height")
for invalid in [0, -1, Double.nan, Double.infinity] {
    check(refine(portrait.pixels, boundsHeight: invalid) == fullHeight, "invalid foreground height should use full height")
}

// Alpha 51 makes 200 and 100 exactly representable as premultiplied 40 and 20.
var rgba = [UInt8](repeating: 0, count: width * height * 4)
fill(&rgba, 0, 0, width - 1, height - 1, [200, 200, 200, 51])
for x in [94, 146] { fill(&rgba, x - 4, 120, x + 4, 120, [100, 100, 100, 51]) }
fill(&rgba, 115, 176, 125, 176, [100, 100, 100, 51])
let premultiplied = rgba.enumerated().map { index, channel in index % 4 == 3 ? channel : channel / 5 }
let raw = refine(rgba)
checkAnchors(raw, truth, "raw translucent RGBA")
check(refine(premultiplied) == nil, "premultiplied contrast falls below the raw luma threshold")
check(refine(premultiplied, premultiplied: true) == raw, "unpremultiplication should exactly recover the raw anchors")

print("iOS still-image anchor refinement parity passed")
`;
