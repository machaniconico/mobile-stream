import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validateLayeredRigPackage } from "../src/domain/layeredRigPackageContract.ts";
import { portrait } from "../src/domain/singleImageLayeredRigFixture.ts";
import { generateLayeredRigFromSingleImage } from "../src/domain/singleImageLayeredRigGenerator.ts";
import { computeLayeredRigCanonicalDigest, LAYERED_RIG_PACKAGE_FILE_NAMES } from "./export-layered-rig-package.mjs";

const upload = fileURLToPath(new URL("../ios/MobileLiveCasterBroadcastUpload/", import.meta.url));
const hasSwiftToolchain = process.platform === "darwin"
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;
const sources = [
  "BroadcastLayeredRigPackageContract.swift",
  "BroadcastLayeredRigPose.swift",
  "BroadcastLayeredRigSecondaryMotion.swift",
  "BroadcastLayeredRigModel.swift",
  "BroadcastLayeredRigMetalRenderer.swift",
  "BroadcastLayeredRigSourcePayload.swift",
  "BroadcastLayeredRigPoseChannel.swift",
  "BroadcastLayeredRigMemoryPolicy.swift",
  "BroadcastLayeredRigFrameCoordinator.swift",
  "BroadcastLayeredRigPackageDigest.swift",
  "BroadcastLayeredRigMetalBackend.swift"
].map(name => join(upload, name));

// PR A2 writes uncompressed ZIP entries with known names and no data descriptors.
function extractPackage(zip, packageId, directory) {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  expect(zip.readUInt16LE(end + 10)).toBe(21);
  const centralOffset = zip.readUInt32LE(end + 16);
  expect(centralOffset + zip.readUInt32LE(end + 12)).toBe(end);
  let offset = 0;
  let central = centralOffset;
  for (const name of LAYERED_RIG_PACKAGE_FILE_NAMES) {
    const path = `rig-${packageId}/${name}`;
    expect(zip.readUInt32LE(central), path).toBe(0x02014b50);
    expect(zip.readUInt32LE(central + 42), path).toBe(offset);
    const centralNameEnd = central + 46 + zip.readUInt16LE(central + 28);
    expect(zip.toString("utf8", central + 46, centralNameEnd)).toBe(path);
    central = centralNameEnd + zip.readUInt16LE(central + 30) + zip.readUInt16LE(central + 32);

    expect(zip.readUInt32LE(offset), path).toBe(0x04034b50);
    expect(zip.readUInt32LE(offset + 6), path).toBe(0); // flags and compression method
    const length = zip.readUInt32LE(offset + 18);
    const nameEnd = offset + 30 + zip.readUInt16LE(offset + 26);
    expect(zip.toString("utf8", offset + 30, nameEnd)).toBe(path);
    const start = nameEnd + zip.readUInt16LE(offset + 28);
    const bytes = zip.subarray(start, start + length);
    expect(crc32(bytes), path).toBe(zip.readUInt32LE(offset + 14));
    writeFileSync(join(directory, name), bytes);
    offset = start + length;
  }
  expect(offset).toBe(centralOffset);
  expect(central).toBe(end);
}

const swiftHarness = String.raw`
import CoreGraphics
import Foundation
import Metal

struct HarnessFailure: Error, CustomStringConvertible {
    let description: String
}

struct Frame: Encodable {
    let width: Int
    let height: Int
    let visiblePixels: Int
    let cornerAlphas: [UInt8]
    let changedPixels: Int
}

func rgbaPixels(_ image: CGImage) throws -> [UInt8] {
    let width = image.width
    let height = image.height
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    try bytes.withUnsafeMutableBytes { buffer in
        let bitmapInfo = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
        guard let context = CGContext(
            data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
            bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: bitmapInfo
        ) else { throw HarnessFailure(description: "Could not allocate the RGBA readback context") }
        context.setBlendMode(.copy)
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    return bytes
}

func renderFrames(directory: URL) throws -> [String: Frame] {
    guard let device = MTLCreateSystemDefaultDevice() else {
        throw HarnessFailure(description: "No Metal device available")
    }
    let backend = try BroadcastLayeredRigMetalBackend(device: device)
    defer { backend.release() }
    let edge = 384
    try backend.load(directory: directory, outputEdge: edge)

    var blinkBoth = BroadcastLayeredRigPoseValues.neutral
    blinkBoth.blinkL = 1
    blinkBoth.blinkR = 1
    var mouthOpen = BroadcastLayeredRigPoseValues.neutral
    mouthOpen.mouthOpen = 1
    var yawRight = BroadcastLayeredRigPoseValues.neutral
    yawRight.headYaw = 1
    let poses: [(String, BroadcastLayeredRigPoseValues)] = [
        ("neutral", .neutral), ("blinkBoth", blinkBoth), ("mouthOpen", mouthOpen), ("yawRight", yawRight)
    ]
    var frames: [String: Frame] = [:]
    var neutral: [UInt8]?
    for (name, pose) in poses {
        let image = try backend.render(pose: pose, seconds: 0)
        guard image.width == edge, image.height == edge else {
            throw HarnessFailure(description: "\(name) rendered \(image.width)x\(image.height), expected \(edge)x\(edge)")
        }
        let rgba = try rgbaPixels(image)
        let corners = [0, edge - 1, edge * (edge - 1), edge * edge - 1].map { rgba[$0 * 4 + 3] }
        var visible = 0
        var changed = 0
        for offset in stride(from: 0, to: rgba.count, by: 4) {
            if rgba[offset + 3] > 0 { visible += 1 }
            if let neutral, (offset..<(offset + 4)).contains(where: { abs(Int(rgba[$0]) - Int(neutral[$0])) > 8 }) {
                changed += 1
            }
        }
        if name == "neutral" { neutral = rgba }
        frames[name] = Frame(width: image.width, height: image.height, visiblePixels: visible,
                             cornerAlphas: corners, changedPixels: changed)
    }
    return frames
}

do {
    let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    switch CommandLine.arguments[2] {
    case "digest":
        let result = BroadcastLayeredRigPackageDigest.digest(directoryAtPath: directory.path)
        guard let digest = result.digest else {
            throw HarnessFailure(description: "Swift digest failed: \(result.code ?? "unknown error")")
        }
        print(digest)
    case "render":
        let frames = try renderFrames(directory: directory)
        print(String(decoding: try JSONEncoder().encode(frames), as: UTF8.self))
    default:
        throw HarnessFailure(description: "Expected digest or render mode")
    }
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
`;

describe("single-image LayeredRig v1 package parity", () => {
  let scratch;
  let directory;
  let packageId;
  let files;

  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "mlc-single-image-layered-rig-"));
    const { image, detectorAnalysis } = portrait();
    const result = await generateLayeredRigFromSingleImage(image, { detectorAnalysis });
    if (!result.ok) throw new Error(`Portrait generation failed: ${result.reasonCodes.join(", ")}`);
    expect(result.partCount).toBe(20);
    packageId = result.packageId;
    expect(packageId).toMatch(/^[0-9a-f]{64}$/);
    directory = join(scratch, "scene-assets", "layered-rig-packages", `rig-${packageId}`);
    mkdirSync(directory, { recursive: true });
    extractPackage(Buffer.from(await result.createZip()), packageId, directory);
    expect(readdirSync(directory).sort()).toEqual([...LAYERED_RIG_PACKAGE_FILE_NAMES].sort());
    files = LAYERED_RIG_PACKAGE_FILE_NAMES.map(name => ({ name, bytes: readFileSync(join(directory, name)) }));
  }, 30_000);

  afterAll(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  it("matches the exporter canonical digest for the 21 extracted files", () => {
    expect(files).toHaveLength(21);
    expect(computeLayeredRigCanonicalDigest(files)).toBe(packageId);
  });

  it("passes strict v1 validation and decodes all 20 textures at their manifest dimensions", () => {
    const [{ bytes: rigJson }, ...textures] = files;
    const entries = files.map(({ name, bytes }) => ({
      name, kind: "file", byteLength: bytes.length, head: bytes.subarray(0, 33)
    }));
    expect(validateLayeredRigPackage({ entries, rigJson })).toEqual({ ok: true });

    const { layers } = JSON.parse(rigJson.toString("utf8"));
    const rects = new Map(layers.map(({ texture, rect }) => [texture, rect]));
    expect(textures).toHaveLength(20);
    for (const { name, bytes } of textures) {
      const { width, height } = rects.get(name);
      const decoded = PNG.sync.read(bytes, { checkCRC: true });
      expect([decoded.width, decoded.height], name).toEqual([width, height]);
      expect(decoded.data, name).toHaveLength(width * height * 4);
    }
  });

  if (process.platform === "darwin") {
    describe.skipIf(!hasSwiftToolchain)("production Swift digest and Metal backend on macOS", () => {
      const options = { encoding: "utf8", timeout: 240_000 };
      let executable;

      beforeAll(() => {
        const harness = join(scratch, "main.swift");
        executable = join(scratch, "single-image-layered-rig-test");
        writeFileSync(harness, swiftHarness);
        execFileSync("xcrun", [
          "--sdk", "macosx", "swiftc", "-module-cache-path", join(scratch, "modules"),
          "-warnings-as-errors", ...sources, harness, "-o", executable
        ], options);
      }, 250_000);

      it("matches the PR A2 package SHA-256 with the native directory digest", () => {
        const digest = execFileSync(executable, [directory, "digest"], { ...options, timeout: 15_000 }).trim();
        expect(digest).toBe(packageId);
      });

      it("renders four 384x384 poses with transparent corners and measurable blink, mouth, and yaw changes", () => {
        const output = execFileSync(executable, [directory, "render"], { ...options, timeout: 120_000 });
        const frames = JSON.parse(output);
        for (const name of ["neutral", "blinkBoth", "mouthOpen", "yawRight"]) {
          const frame = frames[name];
          expect(frame, name).toMatchObject({ width: 384, height: 384, cornerAlphas: [0, 0, 0, 0] });
          expect(frame.visiblePixels, name).toBeGreaterThan(0);
        }
        expect(frames.blinkBoth.changedPixels, "blinkBoth").toBeGreaterThan(0);
        for (const name of ["mouthOpen", "yawRight"]) {
          expect(frames[name].changedPixels, name).toBeGreaterThanOrEqual(10);
        }
      }, 125_000);
    });
  }
});
