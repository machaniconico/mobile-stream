// D-PR5c 受け入れテスト K1-K12(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S8 が優先。K8 は S8 の修正版)。
// 実装より先に書いた Red のテスト。ローカル専用(Apple Silicon の Mac、Metal、Cubism SDK、Xcode の Metal Toolchain)。
// 実物の BroadcastLive2DCubismBridge.mm、Cubism Framework(Metal)、macOS arm64 の Core を clang++ でホスト向けにビルドし、
// SDK 同梱の Haru を描く。
//
// SDK 構成の検出:
//  - MLC_LIVE2D_SDK_ROOT があればそれを使い、一時ディレクトリへ configure して検証する(MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 が要る)。
//  - 無ければ .artifacts/live2d-native-sdk/ready.json と manifest.json を使う。
//  - どちらも無い(または Apple Silicon の Mac でない)場合、MLC_LIVE2D_NATIVE_REQUIRED=1 なら失敗、それ以外は skip。skip は合格に数えない。
//
// 仮定したこと(spec に明記が無く、文言から最小の形を決めた物):
//  - .mm は -DMLC_LIVE2D_NATIVE_SDK_ENABLED=1 と -fobjc-arc でコンパイルできる。検索パスは Framework/src、Core/include、
//    生成ヘッダのディレクトリ、ios/MobileLiveCasterBroadcastUpload。UIKit には依存しない。実装は .mm 1 本にある。
//  - ビルド時の値は、SDK ガードの内側で #import する生成ヘッダ "MLCLive2DNativeSdkConfig.h" から受け取る:
//      #define MLC_LIVE2D_NATIVE_SDK_MODE "development"            // または "release"
//      #define MLC_LIVE2D_NATIVE_SDK_FINGERPRINT "<64 桁の小文字 hex>"
//      #define MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED 0      // または 1
//    build-ios-live2d-native.mjs も同じ名前のヘッダを生成する。
//  - NSError の localizedDescription は失敗コードそのもの("invalid-input" / "memory-pressure" / "renderer-state")。
//  - K8 は、読込中の outstandingAllocationCount が 0 より大きいことも確かめる(常に 0 を返す実装を通さないため)。
//  - K12 はエラーが返ることだけを要求し、どのコードかは問わない。失敗の後も同じ bridge で正常に描ける。
//  - テクスチャはアプリの decoder と同じ方法(ImageIO のサムネイル、縮小率 2、sRGB の premultipliedLast)で展開する。
//  - metallib は実行ファイルと同じディレクトリの FrameworkMetallibs/ に置く(CLI の [NSBundle mainBundle] で解決できることは確認済み)。
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";

import { configureLive2dNativeSdk } from "./configure-live2d-native-sdk.mjs";

const execFileAsync = promisify(execFile);
const configurationPath = ".artifacts/live2d-native-sdk";
const bridgeDirectory = "ios/MobileLiveCasterBroadcastUpload";
const bridgeSource = `${bridgeDirectory}/BroadcastLive2DCubismBridge.mm`;

const required = process.env.MLC_LIVE2D_NATIVE_REQUIRED === "1";
const isAppleSiliconMac = process.platform === "darwin" && process.arch === "arm64";
const isConfigured = Boolean(process.env.MLC_LIVE2D_SDK_ROOT) || existsSync(join(configurationPath, "ready.json"));

const cases = [
  ["K1", "rendersVisiblePremultipliedPixelsForSampleModel"],
  ["K2", "renderIsDeterministicForIdenticalPose"],
  ["K3", "paramAngleXChangesPixels"],
  ["K4", "eyeOpenChangeIsConfinedToUpperHalf"],
  ["K5", "mouthOpenChangesPixels"],
  ["K6", "unknownParameterIdsDoNotChangePixels"],
  ["K7", "corruptMocFailsWithInvalidInputAndRendererRecovers"],
  ["K8", "destroyAndRecreateTwentyFiveCyclesWithoutLeak"],
  ["K9", "sdkStatusReportsVerifiedConfiguration"],
  ["K10", "useAfterReleaseFailsCleanly"],
  ["K11", "frameImageOutlivesNextRenderAndBridge"],
  ["K12", "invalidArgumentsFailWithoutCrash"]
];

describe.skipIf(!required && !(isAppleSiliconMac && isConfigured))("iOS Live2D Cubism bridge on macOS Metal (D-PR5c)", () => {
  let directory;
  let built;

  // 1 回だけビルドし、失敗はすべてのケースへ同じエラーとして返す
  function build() {
    built ??= buildHarness();
    return built;
  }

  async function buildHarness() {
    if (!isAppleSiliconMac) throw new Error("K1-K12 require an Apple Silicon Mac with Metal.");
    if (!isConfigured) {
      throw new Error(
        `Live2D Native SDK is not configured: set MLC_LIVE2D_SDK_ROOT or create ${configurationPath}/ready.json.`
      );
    }
    directory = mkdtempSync(join(tmpdir(), "mlc-live2d-bridge-"));
    const sdk = resolveConfiguration(directory);
    const frameworkSources = join(sdk.sdkRoot, "Framework", "src");
    const coreInclude = join(sdk.sdkRoot, "Core", "include");
    const coreLibrary = join(sdk.sdkRoot, "Core", "lib", "macos", "arm64", "libLive2DCubismCore.a");
    const modelDirectory = join(sdk.sdkRoot, "Samples", "Resources", "Haru");
    for (const path of [bridgeSource, coreLibrary, join(modelDirectory, "Haru.model3.json")]) {
      if (!existsSync(path)) throw new Error(`Missing build input: ${path}`);
    }

    const include = join(directory, "include");
    const objects = join(directory, "objects");
    mkdirSync(include);
    mkdirSync(objects);
    writeFileSync(
      join(include, "MLCLive2DNativeSdkConfig.h"),
      [
        "#pragma once",
        `#define MLC_LIVE2D_NATIVE_SDK_MODE "${sdk.mode}"`,
        `#define MLC_LIVE2D_NATIVE_SDK_FINGERPRINT "${sdk.fingerprint}"`,
        `#define MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED ${sdk.releaseTrustVerified ? 1 : 0}`,
        ""
      ].join("\n")
    );
    const clang = ["--sdk", "macosx", "clang++", "-arch", "arm64", "-std=c++17", "-O1"];
    const searchPaths = ["-I", include, "-I", frameworkSources, "-I", coreInclude, "-I", resolve(bridgeDirectory)];

    // bridge を先にコンパイルする(失敗が早く分かる)
    const bridgeObject = join(objects, "bridge.o");
    await xcrun([
      ...clang, "-fobjc-arc", "-DMLC_LIVE2D_NATIVE_SDK_ENABLED=1", ...searchPaths,
      "-c", resolve(bridgeSource), "-o", bridgeObject
    ]);

    const harnessSource = join(directory, "main.mm");
    const harnessObject = join(objects, "main.o");
    writeFileSync(harnessSource, harness);
    await xcrun([...clang, "-fobjc-arc", ...searchPaths, "-c", harnessSource, "-o", harnessObject]);

    // Cubism Framework は非 ARC で静的ライブラリにする
    const sources = walk(frameworkSources).filter((path) => {
      const local = relative(frameworkSources, path);
      if (/^Rendering\/(D3D9|D3D11|OpenGL|Vulkan)\//u.test(local)) return false;
      return local.endsWith(".cpp") || (local.startsWith("Rendering/Metal/") && local.endsWith(".mm"));
    });
    const frameworkObjects = sources.map((_, index) => join(objects, `framework-${index}.o`));
    await parallel(sources, (source, index) =>
      xcrun([...clang, "-fno-objc-arc", ...searchPaths, "-c", source, "-o", frameworkObjects[index]])
    );
    const frameworkLibrary = join(objects, "libFramework.a");
    await xcrun(["--sdk", "macosx", "libtool", "-static", "-o", frameworkLibrary, ...frameworkObjects]);

    await buildShaders(join(frameworkSources, "Rendering", "Metal", "Shaders"), directory, objects);

    const executable = join(directory, "test");
    await xcrun([
      "--sdk", "macosx", "clang++", "-arch", "arm64", "-fobjc-arc",
      harnessObject, bridgeObject, frameworkLibrary, coreLibrary,
      "-framework", "Foundation", "-framework", "Metal", "-framework", "CoreGraphics",
      "-framework", "ImageIO", "-framework", "MetalKit", "-framework", "QuartzCore",
      "-o", executable
    ]);
    return { executable, modelDirectory, ...sdk };
  }

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  for (const [id, name] of cases) {
    it(`${id} ${name}`, async () => {
      const { executable, modelDirectory, mode, fingerprint, releaseTrustVerified } = await build();
      let stdout;
      try {
        ({ stdout } = await execFileAsync(
          executable,
          [id, modelDirectory, mode, fingerprint, releaseTrustVerified ? "1" : "0"],
          { cwd: directory, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }
        ));
      } catch (error) {
        throw new Error(`${id} failed (status ${error.code}, signal ${error.signal})\n${error.stderr}`);
      }
      expect(stdout.trim().split("\n").at(-1)).toBe(`OK ${id}`);
    }, 900_000);
  }
});

// 検証済みの構成(SDK の場所と、bridge に焼き込む値)を返す
function resolveConfiguration(workDirectory) {
  let outputDirectory = configurationPath;
  if (process.env.MLC_LIVE2D_SDK_ROOT) {
    const repoRoot = join(workDirectory, "configuration");
    mkdirSync(repoRoot);
    configureLive2dNativeSdk({ sdkRoot: process.env.MLC_LIVE2D_SDK_ROOT, env: process.env, repoRoot });
    outputDirectory = join(repoRoot, ".artifacts", "live2d-native-sdk");
  }
  const manifestText = readFileSync(join(outputDirectory, "manifest.json"), "utf8");
  const ready = JSON.parse(readFileSync(join(outputDirectory, "ready.json"), "utf8"));
  if (createHash("sha256").update(manifestText).digest("hex") !== ready.manifestSha256) {
    throw new Error("Live2D configuration manifest does not match ready.json.");
  }
  return {
    sdkRoot: JSON.parse(manifestText).sdkRoot,
    mode: ready.mode,
    fingerprint: ready.fingerprint,
    releaseTrustVerified: ready.releaseTrustVerified
  };
}

// Framework/src/Rendering/Metal/Shaders/CMakeLists.txt と同じ組み合わせで metallib を作る
async function buildShaders(shaderDirectory, outputDirectory, objectDirectory) {
  const libraries = join(outputDirectory, "FrameworkMetallibs");
  mkdirSync(libraries);
  const colorModes = [
    "Normal", "Add", "AddGlow", "Darken", "Multiply", "ColorBurn", "LinearBurn", "Lighten",
    "Screen", "ColorDodge", "Overlay", "SoftLight", "HardLight", "LinearLight", "Hue", "Color"
  ];
  const alphaModes = ["Over", "Atop", "Out", "ConjointOver", "DisjointOver"];
  const jobs = ["MetalShaders", "VertShaderSrcBlend", "VertShaderSrcMaskedBlend"].map((name) => ({
    source: name,
    output: name,
    defines: []
  }));
  for (const source of [
    "FragShaderSrcBlend",
    "FragShaderSrcMaskBlend",
    "FragShaderSrcMaskInvertedBlend",
    "FragShaderSrcMaskInvertedPremultipliedAlphaBlend",
    "FragShaderSrcMaskPremultipliedAlphaBlend",
    "FragShaderSrcPremultipliedAlphaBlend"
  ]) {
    for (const [colorIndex, color] of colorModes.entries()) {
      for (const [alphaIndex, alpha] of alphaModes.entries()) {
        if (color === "Normal" && alpha === "Over") continue;
        jobs.push({
          source,
          output: `${source}${color}${alpha}`,
          defines: ["-D", `CSM_ALPHA_BLEND_MODE=${alphaIndex}`, "-D", `CSM_COLOR_BLEND_MODE=${colorIndex}`]
        });
      }
    }
  }
  await parallel(jobs, async ({ source, output, defines }) => {
    const air = join(objectDirectory, `${output}.air`);
    await xcrun(["--sdk", "macosx", "metal", ...defines, "-o", air, "-c", join(shaderDirectory, `${source}.metal`)]);
    await xcrun(["--sdk", "macosx", "metallib", "-o", join(libraries, `${output}.metallib`), air]);
  });
}

async function xcrun(args) {
  try {
    await execFileAsync("xcrun", args, { maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    throw new Error(`xcrun ${args.join(" ")}\n${error.stderr || error.message}`);
  }
}

async function parallel(items, worker) {
  let next = 0;
  let failure;
  await Promise.all(
    Array.from({ length: Math.min(items.length, availableParallelism()) }, async () => {
      while (next < items.length && !failure) {
        const index = next++;
        try {
          await worker(items[index], index);
        } catch (error) {
          failure ??= error;
        }
      }
    })
  );
  if (failure) throw failure;
}

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const harness = String.raw`
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import "BroadcastLive2DCubismBridge.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

static const NSInteger kWidth = 512;
static const NSInteger kHeight = 768;

static void Fail(NSString *message) {
    fprintf(stderr, "%s\n", message.UTF8String);
    exit(1);
}
#define EXPECT(condition, ...) do { if (!(condition)) Fail([NSString stringWithFormat:__VA_ARGS__]); } while (0)

static NSString *gModelDirectory;
static NSDictionary *gReferences;
static NSString *gMode;
static NSString *gFingerprint;
static BOOL gReleaseTrust;

static NSData *ModelFile(NSString *path) {
    NSData *data = [NSData dataWithContentsOfFile:[gModelDirectory stringByAppendingPathComponent:path]];
    EXPECT(data.length > 0, @"cannot read %@", path);
    return data;
}
static NSData *Moc() { return ModelFile(gReferences[@"Moc"]); }
static NSData *Pose() {
    NSString *path = gReferences[@"Pose"];
    return path == nil ? nil : ModelFile(path);
}
static NSInteger TextureCount() { return (NSInteger)[gReferences[@"Textures"] count]; }

struct Texture {
    NSData *rgba;
    NSInteger width;
    NSInteger height;
};

static Texture DecodeTexture(NSInteger index) {
    NSData *data = ModelFile(gReferences[@"Textures"][index]);
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    EXPECT(source != NULL, @"texture %ld source", (long)index);
    NSDictionary *options = @{
        (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
        (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @1024
    };
    CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
    EXPECT(image != NULL, @"texture %ld decode", (long)index);
    size_t width = CGImageGetWidth(image);
    size_t height = CGImageGetHeight(image);
    NSMutableData *rgba = [NSMutableData dataWithLength:width * height * 4];
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef context = CGBitmapContextCreate(
        rgba.mutableBytes, width, height, 8, width * 4, space,
        kCGBitmapByteOrder32Big | (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    EXPECT(context != NULL, @"texture %ld context", (long)index);
    CGContextSetBlendMode(context, kCGBlendModeCopy);
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), image);
    CGContextRelease(context);
    CGColorSpaceRelease(space);
    CGImageRelease(image);
    CFRelease(source);
    return { rgba, (NSInteger)width, (NSInteger)height };
}

static BroadcastLive2DCubismBridge *MakeBridge() {
    NSError *error = nil;
    BroadcastLive2DCubismBridge *bridge = [[BroadcastLive2DCubismBridge alloc] initWithError:&error];
    EXPECT(bridge != nil, @"bridge init failed: %@", error.localizedDescription);
    return bridge;
}

static void Load(BroadcastLive2DCubismBridge *bridge) {
    NSError *error = nil;
    NSArray<NSString *> *ids = [bridge loadModelWithMoc3:Moc() pose3JSON:Pose() textureCount:TextureCount() error:&error];
    EXPECT(ids != nil, @"loadModel failed: %@", error.localizedDescription);
    for (NSString *expected in @[@"ParamAngleX", @"ParamEyeLOpen", @"ParamEyeROpen", @"ParamMouthOpenY"]) {
        EXPECT([ids containsObject:expected], @"loadModel parameter ids must contain %@", expected);
    }
}

static void Bind(BroadcastLive2DCubismBridge *bridge, NSInteger index) {
    Texture texture = DecodeTexture(index);
    NSError *error = nil;
    BOOL bound = [bridge bindTextureAtIndex:index premultipliedRGBA:texture.rgba
                                      width:texture.width height:texture.height error:&error];
    EXPECT(bound, @"bindTexture %ld failed: %@", (long)index, error.localizedDescription);
}

static BroadcastLive2DCubismBridge *LoadedBridge() {
    BroadcastLive2DCubismBridge *bridge = MakeBridge();
    Load(bridge);
    for (NSInteger index = 0; index < TextureCount(); index++) Bind(bridge, index);
    return bridge;
}

static NSData *FloatData(const std::vector<float> &values) {
    return values.empty() ? [NSData data] : [NSData dataWithBytes:values.data() length:values.size() * sizeof(float)];
}

static BroadcastLive2DCubismFrame *Render(BroadcastLive2DCubismBridge *bridge, NSArray<NSString *> *ids,
                                          const std::vector<float> &values) {
    NSError *error = nil;
    BroadcastLive2DCubismFrame *frame = [bridge renderWithWidth:kWidth height:kHeight parameterIds:ids
                                                         values:FloatData(values) error:&error];
    EXPECT(frame != nil, @"render failed: %@", error.localizedDescription);
    return frame;
}

// 形式を確かめた上で、行の詰め物を除いた RGBA を返す(0 行目が画像の上端)
static NSData *Pixels(CGImageRef image) {
    EXPECT(image != NULL, @"image is NULL");
    EXPECT(CGImageGetWidth(image) == (size_t)kWidth && CGImageGetHeight(image) == (size_t)kHeight,
           @"image size %zux%zu", CGImageGetWidth(image), CGImageGetHeight(image));
    EXPECT(CGImageGetBitsPerComponent(image) == 8 && CGImageGetBitsPerPixel(image) == 32, @"image must be 8 bit RGBA");
    EXPECT(CGImageGetAlphaInfo(image) == kCGImageAlphaPremultipliedLast, @"image must be premultipliedLast");
    CGBitmapInfo order = CGImageGetBitmapInfo(image) & kCGBitmapByteOrderMask;
    EXPECT(order == kCGBitmapByteOrderDefault || order == kCGBitmapByteOrder32Big, @"image byte order must be RGBA");
    CFStringRef name = CGColorSpaceCopyName(CGImageGetColorSpace(image));
    EXPECT(name != NULL && CFEqual(name, kCGColorSpaceSRGB), @"image color space must be sRGB");
    CFRelease(name);
    CFDataRef data = CGDataProviderCopyData(CGImageGetDataProvider(image));
    EXPECT(data != NULL, @"image data");
    size_t stride = CGImageGetBytesPerRow(image);
    EXPECT((size_t)CFDataGetLength(data) >= stride * (kHeight - 1) + kWidth * 4, @"image data length");
    NSMutableData *tight = [NSMutableData dataWithLength:kWidth * kHeight * 4];
    for (NSInteger y = 0; y < kHeight; y++) {
        memcpy((uint8_t *)tight.mutableBytes + y * kWidth * 4, CFDataGetBytePtr(data) + y * stride, kWidth * 4);
    }
    CFRelease(data);
    return tight;
}

static NSData *RenderPixels(BroadcastLive2DCubismBridge *bridge, NSArray<NSString *> *ids, const std::vector<float> &values) {
    BroadcastLive2DCubismFrame *frame = Render(bridge, ids, values);
    return Pixels(frame.image);
}

struct Difference {
    NSInteger count;
    NSInteger lastRow;
};

static Difference Compare(NSData *a, NSData *b) {
    Difference difference = { 0, -1 };
    const uint8_t *left = (const uint8_t *)a.bytes;
    const uint8_t *right = (const uint8_t *)b.bytes;
    for (NSInteger index = 0; index < kWidth * kHeight; index++) {
        if (memcmp(left + index * 4, right + index * 4, 4) != 0) {
            difference.count++;
            difference.lastRow = index / kWidth;
        }
    }
    return difference;
}

static NSInteger VisiblePixels(NSData *pixels) {
    const uint8_t *bytes = (const uint8_t *)pixels.bytes;
    NSInteger visible = 0;
    for (NSInteger index = 0; index < kWidth * kHeight; index++) {
        if (bytes[index * 4 + 3] > 0) visible++;
    }
    return visible;
}

static void K1() {
    BroadcastLive2DCubismBridge *bridge = LoadedBridge();
    BroadcastLive2DCubismFrame *frame = Render(bridge, @[], {});
    NSData *pixels = Pixels(frame.image);
    const uint8_t *bytes = (const uint8_t *)pixels.bytes;
    for (NSInteger index = 0; index < kWidth * kHeight; index++) {
        const uint8_t *p = bytes + index * 4;
        EXPECT(p[0] <= p[3] && p[1] <= p[3] && p[2] <= p[3], @"pixel %ld is not premultiplied: %d %d %d %d",
               (long)index, p[0], p[1], p[2], p[3]);
    }
    NSInteger visible = VisiblePixels(pixels);
    EXPECT(visible >= 19660, @"visible pixels %ld < 19660", (long)visible);
    EXPECT(frame.visiblePixelCount == visible, @"visiblePixelCount %ld, pixels with alpha > 0: %ld",
           (long)frame.visiblePixelCount, (long)visible);
    for (NSInteger corner : { (NSInteger)0, kWidth - 1, (kHeight - 1) * kWidth, kHeight * kWidth - 1 }) {
        EXPECT(bytes[corner * 4 + 3] == 0, @"corner pixel %ld alpha %d", (long)corner, bytes[corner * 4 + 3]);
    }
}

static void K2() {
    BroadcastLive2DCubismBridge *bridge = LoadedBridge();
    NSData *first = RenderPixels(bridge, @[], {});
    EXPECT([first isEqualToData:RenderPixels(bridge, @[], {})], @"neutral pose is not deterministic");
    NSData *posed = RenderPixels(bridge, @[@"ParamAngleX"], { 15 });
    EXPECT([posed isEqualToData:RenderPixels(bridge, @[@"ParamAngleX"], { 15 })], @"posed render is not deterministic");
}

static void K3() {
    BroadcastLive2DCubismBridge *bridge = LoadedBridge();
    Difference difference = Compare(RenderPixels(bridge, @[@"ParamAngleX"], { 0 }),
                                    RenderPixels(bridge, @[@"ParamAngleX"], { 30 }));
    EXPECT(difference.count > 1000, @"ParamAngleX changed only %ld pixels", (long)difference.count);
}

static void K4() {
    BroadcastLive2DCubismBridge *bridge = LoadedBridge();
    NSArray<NSString *> *ids = @[@"ParamEyeLOpen", @"ParamEyeROpen"];
    NSData *open = RenderPixels(bridge, ids, { 1, 1 });
    Difference difference = Compare(open, RenderPixels(bridge, ids, { 0, 0 }));
    EXPECT(difference.count > 0, @"closing the eyes changed nothing");
    EXPECT(difference.lastRow < 384, @"eye change reaches row %ld (the image may be upside down)", (long)difference.lastRow);
}

static void K5() {
    BroadcastLive2DCubismBridge *bridge = LoadedBridge();
    NSData *closed = RenderPixels(bridge, @[@"ParamMouthOpenY"], { 0 });
    Difference difference = Compare(closed, RenderPixels(bridge, @[@"ParamMouthOpenY"], { 1 }));
    EXPECT(difference.count > 0, @"ParamMouthOpenY changed nothing");
}

static void K6() {
    BroadcastLive2DCubismBridge *bridge = LoadedBridge();
    NSData *neutral = RenderPixels(bridge, @[], {});
    NSData *unknown = RenderPixels(bridge, @[@"ParamMlcDoesNotExist"], { 1 });
    EXPECT([neutral isEqualToData:unknown], @"an unknown parameter id changed %ld pixels", (long)Compare(neutral, unknown).count);
}

static void K7() {
    NSData *moc = Moc();
    NSMutableData *inverted = [moc mutableCopy];
    uint8_t *bytes = (uint8_t *)inverted.mutableBytes;
    for (NSInteger index = 0; index < 64; index++) bytes[index] = (uint8_t)~bytes[index];
    NSData *truncated = [moc subdataWithRange:NSMakeRange(0, moc.length / 2)];

    BroadcastLive2DCubismBridge *bridge = MakeBridge();
    for (NSData *corrupt in @[inverted, truncated]) {
        NSError *error = nil;
        NSArray *ids = [bridge loadModelWithMoc3:corrupt pose3JSON:Pose() textureCount:TextureCount() error:&error];
        EXPECT(ids == nil, @"a corrupt moc of %lu bytes was accepted", (unsigned long)corrupt.length);
        EXPECT([error.localizedDescription isEqualToString:@"invalid-input"], @"corrupt moc error: %@", error.localizedDescription);
    }
    Load(bridge);
    for (NSInteger index = 0; index < TextureCount(); index++) Bind(bridge, index);
    EXPECT(VisiblePixels(RenderPixels(bridge, @[], {})) > 0, @"the bridge did not recover after corrupt input");
}

static void K8() {
    for (int cycle = 1; cycle <= 25; cycle++) {
        @autoreleasepool {
            BroadcastLive2DCubismBridge *bridge = LoadedBridge();
            EXPECT([BroadcastLive2DCubismBridge outstandingAllocationCount] > 0,
                   @"cycle %d: a loaded model must have outstanding allocations", cycle);
            Render(bridge, @[], {});
            // 破棄は releaseResources だけで行う(unloadModel は呼ばない)
            [bridge releaseResources];
            EXPECT([BroadcastLive2DCubismBridge outstandingAllocationCount] == 0, @"cycle %d: %ld allocations after releaseResources",
                   cycle, (long)[BroadcastLive2DCubismBridge outstandingAllocationCount]);
        }
        EXPECT([BroadcastLive2DCubismBridge outstandingAllocationCount] == 0, @"cycle %d: %ld allocations after dealloc",
               cycle, (long)[BroadcastLive2DCubismBridge outstandingAllocationCount]);
    }
}

static void K9() {
    EXPECT([BroadcastLive2DCubismBridge rendererAbiVersion] == 1, @"ABI %ld", (long)[BroadcastLive2DCubismBridge rendererAbiVersion]);
    EXPECT([BroadcastLive2DCubismBridge compiledWithSdk], @"compiledWithSdk");
    EXPECT([BroadcastLive2DCubismBridge sdkCoreVersion] > 0, @"core version");
    NSString *fingerprint = [BroadcastLive2DCubismBridge sdkFingerprint];
    EXPECT([fingerprint rangeOfString:@"^[0-9a-f]{64}$" options:NSRegularExpressionSearch].location == 0 && fingerprint.length == 64,
           @"fingerprint %@", fingerprint);
    EXPECT([fingerprint isEqualToString:gFingerprint], @"fingerprint differs from ready.json");
    EXPECT([[BroadcastLive2DCubismBridge sdkMode] isEqualToString:gMode], @"mode %@, ready.json %@",
           [BroadcastLive2DCubismBridge sdkMode], gMode);
    EXPECT([BroadcastLive2DCubismBridge sdkReleaseTrustVerified] == gReleaseTrust, @"release trust differs from ready.json");
}

static void ExpectRendererState(BOOL failed, NSError *error, NSString *name) {
    EXPECT(failed, @"%@ must fail after release", name);
    EXPECT([error.localizedDescription isEqualToString:@"renderer-state"], @"%@ error: %@", name, error.localizedDescription);
}

static void K10() {
    // 空の状態の unloadModel は何もしない
    BroadcastLive2DCubismBridge *fresh = MakeBridge();
    [fresh unloadModel];
    [fresh unloadModel];
    Load(fresh);
    for (NSInteger index = 0; index < TextureCount(); index++) Bind(fresh, index);
    Render(fresh, @[], {});
    [fresh releaseResources];

    BroadcastLive2DCubismBridge *bridge = LoadedBridge();
    Render(bridge, @[], {});
    [bridge releaseResources];
    [bridge releaseResources];

    NSError *error = nil;
    NSArray *ids = [bridge loadModelWithMoc3:Moc() pose3JSON:Pose() textureCount:TextureCount() error:&error];
    ExpectRendererState(ids == nil, error, @"loadModel");
    Texture texture = DecodeTexture(0);
    error = nil;
    BOOL bound = [bridge bindTextureAtIndex:0 premultipliedRGBA:texture.rgba width:texture.width height:texture.height error:&error];
    ExpectRendererState(!bound, error, @"bindTexture");
    error = nil;
    BroadcastLive2DCubismFrame *frame = [bridge renderWithWidth:kWidth height:kHeight parameterIds:@[] values:[NSData data] error:&error];
    ExpectRendererState(frame == nil, error, @"render");
    [bridge unloadModel];
}

static void K11() {
    CGImageRef retained = NULL;
    NSData *original = nil;
    @autoreleasepool {
        BroadcastLive2DCubismBridge *bridge = LoadedBridge();
        BroadcastLive2DCubismFrame *first = Render(bridge, @[@"ParamAngleX"], { 0 });
        retained = CGImageRetain(first.image);
        original = Pixels(first.image);
        NSData *second = RenderPixels(bridge, @[@"ParamAngleX"], { 30 });
        EXPECT(![original isEqualToData:second], @"the two poses must differ");
        EXPECT([Pixels(first.image) isEqualToData:original], @"frame A changed after rendering frame B");
        [bridge releaseResources];
    }
    EXPECT([Pixels(retained) isEqualToData:original], @"frame A changed after the bridge and its frames were released");
    CGImageRelease(retained);
}

static void ExpectBindFailure(BroadcastLive2DCubismBridge *bridge, NSInteger index, NSData *rgba,
                              NSInteger width, NSInteger height, NSString *name) {
    NSError *error = nil;
    BOOL bound = [bridge bindTextureAtIndex:index premultipliedRGBA:rgba width:width height:height error:&error];
    EXPECT(!bound && error != nil, @"bind with %@ must return an error", name);
}

static void ExpectRenderFailure(BroadcastLive2DCubismBridge *bridge, NSInteger width, NSInteger height,
                                NSArray<NSString *> *ids, NSData *values, NSString *name) {
    NSError *error = nil;
    BroadcastLive2DCubismFrame *frame = [bridge renderWithWidth:width height:height parameterIds:ids values:values error:&error];
    EXPECT(frame == nil && error != nil, @"render with %@ must return an error", name);
}

static void K12() {
    BroadcastLive2DCubismBridge *bridge = MakeBridge();
    ExpectRenderFailure(bridge, kWidth, kHeight, @[], [NSData data], @"no model loaded");
    Load(bridge);
    ExpectRenderFailure(bridge, kWidth, kHeight, @[], [NSData data], @"no texture bound");
    Bind(bridge, 0);
    EXPECT(TextureCount() == 2, @"Haru has two textures");
    ExpectRenderFailure(bridge, kWidth, kHeight, @[], [NSData data], @"one of two textures bound");

    NSData *pixel = [NSMutableData dataWithLength:4];
    ExpectBindFailure(bridge, -1, pixel, 1, 1, @"index -1");
    ExpectBindFailure(bridge, TextureCount(), pixel, 1, 1, @"index == textureCount");
    ExpectBindFailure(bridge, 1, [NSMutableData dataWithLength:63], 4, 4, @"rgba one byte short");
    ExpectBindFailure(bridge, 1, [NSMutableData dataWithLength:65], 4, 4, @"rgba one byte long");
    ExpectBindFailure(bridge, 1, [NSData data], 0, 1, @"width 0");
    ExpectBindFailure(bridge, 1, [NSData data], 1, 0, @"height 0");
    ExpectBindFailure(bridge, 1, [NSMutableData dataWithLength:2049 * 4], 2049, 1, @"width 2049");
    ExpectBindFailure(bridge, 1, [NSMutableData dataWithLength:2049 * 4], 1, 2049, @"height 2049");
    ExpectBindFailure(bridge, 1, pixel, -1, -1, @"negative size");
    Bind(bridge, 1);

    ExpectRenderFailure(bridge, 0, kHeight, @[], [NSData data], @"width 0");
    ExpectRenderFailure(bridge, -1, kHeight, @[], [NSData data], @"width -1");
    ExpectRenderFailure(bridge, 2049, kHeight, @[], [NSData data], @"width 2049");
    ExpectRenderFailure(bridge, kWidth, 0, @[], [NSData data], @"height 0");
    ExpectRenderFailure(bridge, kWidth, 2049, @[], [NSData data], @"height 2049");
    NSArray<NSString *> *one = @[@"ParamAngleX"];
    ExpectRenderFailure(bridge, kWidth, kHeight, one, [NSData data], @"one id and no value bytes");
    ExpectRenderFailure(bridge, kWidth, kHeight, one, [NSMutableData dataWithLength:3], @"one id and 3 bytes");
    ExpectRenderFailure(bridge, kWidth, kHeight, one, [NSMutableData dataWithLength:8], @"one id and 8 bytes");
    ExpectRenderFailure(bridge, kWidth, kHeight, @[], [NSMutableData dataWithLength:4], @"no ids and 4 bytes");

    EXPECT(VisiblePixels(RenderPixels(bridge, @[], {})) > 0, @"the bridge still renders after rejected arguments");
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        EXPECT(argc == 6, @"usage: <case> <model directory> <mode> <fingerprint> <release trust>");
        NSString *name = @(argv[1]);
        gModelDirectory = @(argv[2]);
        gMode = @(argv[3]);
        gFingerprint = @(argv[4]);
        gReleaseTrust = strcmp(argv[5], "1") == 0;
        NSDictionary *manifest = [NSJSONSerialization JSONObjectWithData:ModelFile(@"Haru.model3.json") options:0 error:nil];
        gReferences = manifest[@"FileReferences"];
        EXPECT(gReferences != nil, @"Haru.model3.json FileReferences");

        NSDictionary<NSString *, void (^)(void)> *cases = @{
            @"K1": ^{ K1(); }, @"K2": ^{ K2(); }, @"K3": ^{ K3(); }, @"K4": ^{ K4(); },
            @"K5": ^{ K5(); }, @"K6": ^{ K6(); }, @"K7": ^{ K7(); }, @"K8": ^{ K8(); },
            @"K9": ^{ K9(); }, @"K10": ^{ K10(); }, @"K11": ^{ K11(); }, @"K12": ^{ K12(); }
        };
        void (^run)(void) = cases[name];
        EXPECT(run != nil, @"unknown case %@", name);
        run();
        printf("OK %s\n", argv[1]);
    }
    return 0;
}
`;
