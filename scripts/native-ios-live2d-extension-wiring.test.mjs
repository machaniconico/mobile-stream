// D-PR5a 受け入れテスト G1a / G3(修正版) / G4(修正版) / G7a / G8(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S6b が優先)。
// 実装より先に書いた Red のテスト。文字列アサートのみ(ubuntu の CI でも実行できる)。
//
// 仮定したこと(spec に明記が無く、文言から最小の形を決めた物):
//  - G1a の「Extension の Sources」は pbxproj で SampleHandler.swift を含む PBXSourcesBuildPhase、
//    「ホストターゲット」は LiveCasterSceneStore.swift を含む PBXSourcesBuildPhase とみなす。
//  - G3 の「合成器生成 3 箇所」は SampleHandler.swift の `BroadcastSceneCompositor(` の呼び出し式(class 宣言と init を除く)で、
//    その実引数の括弧の中に `live2dRenderer:` がある。
//  - G3 の「live2d の対象化が canRender( に条件付けられている」は、SampleHandler.swift の `canRender(` の前後 400 文字以内に
//    `live2d` という語があること。
//  - G8 の「ログの submit( は #if DEBUG 内」は、SampleHandler.swift の `.submit(` の呼び出しが 1 件以上あり、すべて `#if DEBUG` の
//    有効分岐の内側にあること。「停止経路に flush()」は `live2dRenderer?.releaseResources()` の前後 800 文字以内の `.flush()`。
//  - G8 の「追加 4 キーが辞書にある」は、`"live2dRenderCoalescedRequestCount"` など 4 つの文字列リテラルが SampleHandler.swift にあること。
//  - G7a の「npm test の手順」は、ios-native.yml の `npm test` を含む行(複数行の run も 1 つにつなぐ)。
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const iosDir = "ios/MobileLiveCasterBroadcastUpload";
// 失敗時に巨大なファイル本文をそのまま出さないよう、真偽値 + ラベルで検査する
const includes = (text, needle, label = `must contain ${needle}`) => expect(text.includes(needle), label).toBe(true);
const excludes = (text, needle, label = `must not contain ${needle}`) => expect(text.includes(needle), label).toBe(false);
const read = (path) => {
  if (!existsSync(path)) throw new Error(`Missing file: ${path}`);
  return readFileSync(path, "utf8");
};

const newSwiftFiles = [
  "BroadcastLive2DRenderBackend.swift",
  "BroadcastLive2DRenderer.swift",
  "BroadcastLive2DRendererEvidence.swift",
  "BroadcastLive2DMemoryPolicy.swift",
  "BroadcastLive2DEvidenceLogger.swift"
];

function sourcesPhases(pbxproj) {
  const phases = [];
  const pattern = /([0-9A-F]+) \/\* Sources \*\/ = \{\s*isa = PBXSourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/gu;
  for (const match of pbxproj.matchAll(pattern)) phases.push({ id: match[1], files: match[2] });
  return phases;
}

function callExpressions(text, callee) {
  const found = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(callee, from);
    if (at < 0) break;
    from = at + callee.length;
    const before = text.slice(Math.max(0, at - 12), at);
    if (/\bclass\s*$|\binit\s*$/u.test(before)) continue;
    let depth = 1;
    let end = from;
    while (end < text.length && depth > 0) {
      if (text[end] === "(") depth += 1;
      else if (text[end] === ")") depth -= 1;
      end += 1;
    }
    found.push(text.slice(from, end - 1));
  }
  return found;
}

function functionBody(text, signature) {
  const start = text.indexOf(signature);
  if (start < 0) return null;
  const open = text.indexOf("{", start);
  let depth = 1;
  let end = open + 1;
  while (end < text.length && depth > 0) {
    if (text[end] === "{") depth += 1;
    else if (text[end] === "}") depth -= 1;
    end += 1;
  }
  return text.slice(open, end);
}

// `#if DEBUG` の有効な分岐(#else / #elseif の側は除く)の内側かどうか
function isInsideDebugBranch(text, index) {
  const stack = [];
  for (const line of text.slice(0, index).split("\n")) {
    const trimmed = line.trim();
    if (/^#if\b/u.test(trimmed)) stack.push(trimmed === "#if DEBUG");
    else if (/^#(else|elseif)\b/u.test(trimmed)) stack[stack.length - 1] = false;
    else if (/^#endif\b/u.test(trimmed)) stack.pop();
  }
  return stack.some(Boolean);
}

describe("iOS Live2D extension wiring (D-PR5a)", () => {
  it("G1a extensionSourcesIncludeLive2DFiles", () => {
    const pbxproj = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    const phases = sourcesPhases(pbxproj);
    const extension = phases.find((phase) => phase.files.includes("SampleHandler.swift in Sources"));
    const host = phases.find((phase) => phase.files.includes("LiveCasterSceneStore.swift in Sources"));
    expect(extension, "Extension Sources phase").toBeDefined();
    expect(host, "host Sources phase").toBeDefined();
    for (const name of [...newSwiftFiles, "BroadcastLive2DPoseContract.swift"]) {
      includes(extension.files, `${name} in Sources`, `${name} in the Extension Sources`);
      excludes(host.files, name, `${name} must not be in the host Sources`);
    }
  });

  it("G3 compositorWiresLive2DRenderer", () => {
    const source = read(`${iosDir}/SampleHandler.swift`);
    includes(source, 'case "live2d":');
    includes(source, "drawLive2D");
    const draw = functionBody(source, "func drawLive2D");
    expect(draw, "drawLive2D definition").not.toBeNull();
    includes(draw, "BroadcastLive2DScenePayload.parse(", "drawLive2D uses BroadcastLive2DScenePayload.parse(");
    excludes(draw, 'stringValue("modelJsonUri")', 'drawLive2D must not use stringValue("modelJsonUri")');
    excludes(draw, 'stringValue("live2dRuntimePoseJson")', 'drawLive2D must not use stringValue("live2dRuntimePoseJson")');
    includes(draw, "live2dRenderer", "drawLive2D calls live2dRenderer");
    const creations = callExpressions(source, "BroadcastSceneCompositor(");
    expect(creations.length, "BroadcastSceneCompositor creation sites").toBe(3);
    for (const [index, args] of creations.entries()) {
      includes(args, "live2dRenderer:", `creation site ${index + 1} passes live2dRenderer:`);
    }
    const releases = source.split("live2dRenderer?.releaseResources()").length - 1;
    expect(releases, "live2dRenderer?.releaseResources() sites").toBeGreaterThanOrEqual(2);
    const gated = [...source.matchAll(/canRender\(/gu)].some((match) => {
      const around = source.slice(Math.max(0, match.index - 400), match.index + 400);
      return /live2d/iu.test(around);
    });
    expect(gated, "live2d targeting is conditioned on canRender(").toBe(true);
  });

  it("G4 frameFunctionHasNoBlockingPrimitives", () => {
    const source = read(`${iosDir}/BroadcastLive2DRenderer.swift`);
    for (const forbidden of ["DispatchSemaphore", ".sync(", ".wait("]) {
      excludes(source, forbidden);
    }
    for (const forbidden of ["Date(", "CFAbsoluteTimeGetCurrent", "timeIntervalSince1970", "timeIntervalSinceNow"]) {
      excludes(source, forbidden);
    }
  });

  it("G7a ciRunsLive2DSwiftTests", () => {
    const workflow = read(".github/workflows/ios-native.yml");
    const npmTestSteps = workflow
      .split("\n")
      .filter((line) => line.includes("npm test"))
      .join("\n");
    for (const name of [
      "native-ios-live2d-render-coordinator",
      "native-ios-live2d-evidence-merge",
      "native-ios-live2d-evidence-logger",
      "native-ios-live2d-memory-policy",
      "native-ios-live2d-sdkless-composition",
      "native-ios-live2d-pose-contract",
      "native-ios-live2d-renderer-evidence",
      "native-ios-live2d-model-package-swift"
    ]) {
      includes(npmTestSteps, name, `${name} in the npm test step`);
    }
    expect(/uses:\s*actions\/checkout@[^\n]*\n\s*with:\s*\n(?:\s+[^\n]+\n)*?\s+fetch-depth:\s*0\b/u.test(workflow), "actions/checkout uses fetch-depth: 0").toBe(true);
  });

  it("G8 summaryMergesRendererEvidence", () => {
    const source = read(`${iosDir}/SampleHandler.swift`);
    includes(source, "BroadcastLive2DEvidenceMerge.merge(");
    for (const key of [
      "live2dRenderCoalescedRequestCount",
      "live2dLastRenderDurationMs",
      "live2dMaxRenderDurationMs",
      "live2dLastRenderFailureCode"
    ]) {
      includes(source, `"${key}"`, `${key} in the summary dictionary`);
    }
    const submits = [...source.matchAll(/\.submit\(/gu)];
    expect(submits.length, "evidence logger submit( call sites").toBeGreaterThanOrEqual(1);
    for (const match of submits) {
      expect(isInsideDebugBranch(source, match.index), `submit( at offset ${match.index} is inside #if DEBUG`).toBe(true);
    }
    const stopPaths = [...source.matchAll(/live2dRenderer\?\.releaseResources\(\)/gu)];
    const flushed = stopPaths.some((match) => {
      const around = source.slice(Math.max(0, match.index - 800), match.index + 800);
      return around.includes(".flush()");
    });
    expect(flushed, "flush() on the stop path").toBe(true);
  });
});

// D-PR5b の G1b / G2 / G5 / G7b(追補 S6b で段階化。上の 5a の期待値は変えない)。
//
// 仮定したこと:
//  - G1b の「5b の Swift」は spec「変更対象ファイル」の PackageReader / TextureDecoder / CubismBackend / CubismBridgeAdapter の 4 本。
//  - G2 の新しい bridging header は MobileLiveCasterBroadcastUpload/MobileLiveCasterBroadcastUpload-Bridging-Header.h
//    (pbxproj の値は引用符の有無を問わない)。「2 件」は Extension の Debug / Release。
//  - G5 の「SDK include」は、bridge 自身のヘッダ・Apple のシステムフレームワーク・C / C++ 標準ヘッダのどれでもない include。
//    stub 側(#else)を持つので、.mm には `#if MLC_LIVE2D_NATIVE_SDK_ENABLED` が少なくとも 1 つある。
//  - G5 の .h は spec (c) どおり Foundation と CoreGraphics だけを import する。
const bridgingHeaderPath = "MobileLiveCasterBroadcastUpload/MobileLiveCasterBroadcastUpload-Bridging-Header.h";
const sdkGuard = "MLC_LIVE2D_NATIVE_SDK_ENABLED";

// コメントを除いた各行の #include / #import / @import を、SDK ガードの有効分岐の内側かどうかと一緒に返す
function includeDirectives(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, " "));
  const guarded = [];
  const found = [];
  for (const line of code.split("\n")) {
    const trimmed = line.replace(/\/\/.*$/u, "").trim();
    if (/^#\s*if(n?def)?\b/u.test(trimmed)) {
      guarded.push(new RegExp(`^#\\s*if\\s+${sdkGuard}$`, "u").test(trimmed));
    } else if (/^#\s*(else|elif)\b/u.test(trimmed)) {
      guarded[guarded.length - 1] = false;
    } else if (/^#\s*endif\b/u.test(trimmed)) {
      guarded.pop();
    } else {
      const match = trimmed.match(/^(?:#\s*(?:include|import)\s*|@import\s+)(.+?);?$/u);
      if (match) found.push({ target: match[1].trim(), inSdkBranch: guarded.some(Boolean) });
    }
  }
  return found;
}

const isPlatformInclude = (target) =>
  target === '"BroadcastLive2DCubismBridge.h"' ||
  /^<(Foundation|CoreFoundation|CoreGraphics|CoreVideo|Metal|MetalKit|QuartzCore|ImageIO|Accelerate|simd|os|objc|dispatch|mach|sys)\/[^>]+>$/u.test(target) ||
  /^<[a-z0-9_]+(\.h)?>$/u.test(target) ||
  /^(Foundation|CoreFoundation|CoreGraphics|Metal|MetalKit|QuartzCore)$/u.test(target);

describe("iOS Live2D extension wiring (D-PR5b)", () => {
  it("G1b extensionSourcesIncludeLive2DCubismFiles", () => {
    const pbxproj = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    const phases = sourcesPhases(pbxproj);
    const extension = phases.find((phase) => phase.files.includes("SampleHandler.swift in Sources"));
    const host = phases.find((phase) => phase.files.includes("LiveCasterSceneStore.swift in Sources"));
    expect(extension, "Extension Sources phase").toBeDefined();
    expect(host, "host Sources phase").toBeDefined();
    for (const name of [
      "BroadcastLive2DCubismBridge.mm",
      "BroadcastLive2DPackageReader.swift",
      "BroadcastLive2DTextureDecoder.swift",
      "BroadcastLive2DCubismBackend.swift",
      "BroadcastLive2DCubismBridgeAdapter.swift"
    ]) {
      expect(existsSync(`${iosDir}/${name}`), `${name} exists`).toBe(true);
      includes(extension.files, `${name} in Sources`, `${name} in the Extension Sources`);
      excludes(host.files, name, `${name} must not be in the host Sources`);
    }
  });

  it("G2 bridgingHeaderImportsBothBridges", () => {
    const pbxproj = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    const settings = [...pbxproj.matchAll(/SWIFT_OBJC_BRIDGING_HEADER = "?([^";\n]+)"?;/gu)].map((match) => match[1]);
    expect(settings, "SWIFT_OBJC_BRIDGING_HEADER settings").toEqual([bridgingHeaderPath, bridgingHeaderPath]);
    const imports = includeDirectives(read(`ios/${bridgingHeaderPath}`)).map((directive) => directive.target);
    expect(imports, "bridging header imports the VRM bridge").toContain('"BroadcastVrmRendererBridge.h"');
    expect(imports, "bridging header imports the Live2D bridge").toContain('"BroadcastLive2DCubismBridge.h"');
  });

  it("G5 bridgeGuardsEverySdkInclude", () => {
    const header = read(`${iosDir}/BroadcastLive2DCubismBridge.h`);
    const implementation = read(`${iosDir}/BroadcastLive2DCubismBridge.mm`);

    const headerIncludes = includeDirectives(header).map((directive) => directive.target);
    expect(headerIncludes.filter((target) => target.includes("Cubism")), "no Cubism include in the .h").toEqual([]);
    expect(
      headerIncludes.filter((target) => !/^(<(Foundation|CoreGraphics)\/[^>]+>|Foundation|CoreGraphics)$/u.test(target)),
      "the .h imports only Foundation and CoreGraphics"
    ).toEqual([]);

    expect(
      new RegExp(`^\\s*#\\s*if\\s+${sdkGuard}\\b`, "mu").test(implementation),
      `the .mm has #if ${sdkGuard}`
    ).toBe(true);
    const unguarded = includeDirectives(implementation)
      .filter((directive) => !directive.inSdkBranch && !isPlatformInclude(directive.target))
      .map((directive) => directive.target);
    expect(unguarded, `SDK includes outside #if ${sdkGuard}`).toEqual([]);
  });

  it("G7b ciRunsLive2DCubismSwiftTests", () => {
    const workflow = read(".github/workflows/ios-native.yml");
    const npmTestSteps = workflow
      .split("\n")
      .filter((line) => line.includes("npm test"))
      .join("\n");
    for (const name of ["native-ios-live2d-package-reader", "native-ios-live2d-cubism-backend"]) {
      includes(npmTestSteps, name, `${name} in the npm test step`);
    }
  });
});
