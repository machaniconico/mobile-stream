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
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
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

// D-PR5c の G6 / G9 / G10 / G11 / G7c(追補 S8。上の 5a / 5b の期待値は変えない)。
//
// 仮定したこと:
//  - G6 の wrapper xcconfig はファイル名を固定しない。Extension(PRODUCT_BUNDLE_IDENTIFIER が .BroadcastUpload)の
//    Debug / Release の baseConfigurationReference が指す PBXFileReference の basename を ios/(Pods を除く)から探す。
//    Pods の xcconfig、生成 xcconfig の #include?、既定の MLC_LIVE2D_NATIVE_REQUIRED = 0 は、wrapper 本体か、
//    wrapper が #include するリポジトリ内の xcconfig のどちらにあってもよい。include のパスは xcconfig からの相対パス。
//  - G9 は SampleHandler.swift の `broadcastAppGroup` と LiveCasterSceneStore.swift の `liveCasterSceneAppGroup` /
//    `sceneAssetsDirectoryName` の文字列値を突き合わせる。
//  - G10 の「先頭に非 ARC で #error」は、`#if !__has_feature(objc_arc)` + `#error` が SDK ガードより前にあること。
//    -fobjc-arc は S では buildCatalyst の中、R1 / R2 では "objective-c++" を含む clang の引数配列の中、K ではファイル内にあること。
//  - G11 は Run Script の本文を /bin/sh で実行して確かめる(偽の node を PATH と NODE_BINARY に置き、
//    SRCROOT / PODS_ROOT は一時ディレクトリ、REACT_NATIVE_PATH は node_modules/react-native)。
//    REQUIRED=1 のときは node(NODE_BINARY または PATH の node)に build-ios-live2d-native.mjs を渡す。
//  - G7c の「H の新テストファイル」は build-ios-live2d-native。「S」は native-ios-live2d-sdkless-composition。
const extensionBundleIdentifier = "com.mobilelivecaster.app.BroadcastUpload";
const generatedXcconfigPath = ".artifacts/live2d-native-sdk/live2d-native-sdk.xcconfig";
const nativeBuildScriptName = "build-ios-live2d-native.mjs";

function filesByName(directory, names = new Map()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (["Pods", "build", "DerivedData"].includes(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) filesByName(path, names);
    else if (!names.has(entry.name)) names.set(entry.name, path);
  }
  return names;
}

function extensionBuildConfigurations(pbxproj) {
  const pattern = /\/\* (Debug|Release) \*\/ = \{\s*isa = XCBuildConfiguration;\s*(?:baseConfigurationReference = ([0-9A-F]+)[^;]*;\s*)?buildSettings = \{([\s\S]*?)\n\t\t\t\};/gu;
  return [...pbxproj.matchAll(pattern)]
    .filter((match) => match[3].includes(`PRODUCT_BUNDLE_IDENTIFIER = ${extensionBundleIdentifier};`))
    .map((match) => ({ name: match[1], baseReference: match[2] }));
}

function fileReferencePath(pbxproj, id) {
  const line = pbxproj.split("\n").find((candidate) => candidate.trim().startsWith(`${id} /*`) && candidate.includes("isa = PBXFileReference"));
  return line?.match(/\bpath = (?:"([^"]+)"|([^;]+));/u)?.slice(1).find(Boolean);
}

// wrapper と、そこから #include するリポジトリ内の xcconfig(Pods と生成物は辿らない)
function expandXcconfig(path, seen = new Map()) {
  const absolute = resolve(path);
  if (seen.has(absolute)) return seen;
  const text = read(absolute);
  const includeLines = [...text.matchAll(/^[ \t]*#include(\?)?[ \t]+"([^"]+)"/gmu)].map((match) => ({
    optional: Boolean(match[1]),
    target: resolve(dirname(absolute), match[2])
  }));
  seen.set(absolute, { text, includeLines });
  for (const { target } of includeLines) {
    if (!target.includes("/Pods/") && !target.includes("/.artifacts/") && existsSync(target)) expandXcconfig(target, seen);
  }
  return seen;
}

function shellPhaseScripts(pbxproj) {
  const scripts = new Map();
  const pattern = /\n\t\t([0-9A-F]+) (?:\/\*[^\n]*\*\/ )?= \{\n\t\t\tisa = PBXShellScriptBuildPhase;([\s\S]*?)\n\t\t\};/gu;
  for (const match of pbxproj.matchAll(pattern)) {
    const quoted = match[2].match(/shellScript = "((?:\\.|[^"\\])*)";/u);
    if (quoted) {
      scripts.set(match[1], quoted[1].replace(/\\(.)/gu, (_, character) => ({ n: "\n", t: "\t" })[character] ?? character));
    }
  }
  return scripts;
}

describe("iOS Live2D extension wiring (D-PR5c)", () => {
  it("G6 noSdkPathsAreCommitted", () => {
    const pbxproj = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    excludes(pbxproj, "CubismSdkForNative", "pbxproj must not name the SDK directory");
    excludes(pbxproj, "/Users/", "pbxproj must not contain an absolute user path");
    expect(/ENABLE_USER_SCRIPT_SANDBOXING = "?YES"?;/u.test(pbxproj), "no ENABLE_USER_SCRIPT_SANDBOXING = YES in pbxproj").toBe(false);

    const configurations = extensionBuildConfigurations(pbxproj);
    expect(configurations.map((configuration) => configuration.name).sort(), "Extension build configurations").toEqual(["Debug", "Release"]);
    const byName = filesByName("ios");
    for (const { name, baseReference } of configurations) {
      const referencePath = baseReference && fileReferencePath(pbxproj, baseReference);
      expect(referencePath, `${name}: baseConfigurationReference resolves to a file reference`).toBeTruthy();
      const fileName = basename(referencePath);
      expect(fileName.startsWith("Pods-"), `${name}: base configuration must be the committed wrapper, not ${fileName}`).toBe(false);
      expect(fileName.endsWith(".xcconfig"), `${name}: ${fileName} is an xcconfig`).toBe(true);
      const wrapper = byName.get(fileName);
      expect(wrapper, `${name}: ${fileName} exists under ios/`).toBeDefined();

      const files = expandXcconfig(wrapper);
      const includeLines = [...files.values()].flatMap((file) => file.includeLines);
      const podsConfig = resolve(
        `ios/Pods/Target Support Files/Pods-MobileLiveCasterBroadcastUpload/Pods-MobileLiveCasterBroadcastUpload.${name.toLowerCase()}.xcconfig`
      );
      expect(
        includeLines.some((line) => !line.optional && line.target === podsConfig),
        `${name}: wrapper #includes the ${name} Pods xcconfig`
      ).toBe(true);
      expect(
        includeLines.some((line) => line.optional && line.target === resolve(generatedXcconfigPath)),
        `${name}: wrapper #include?s ${generatedXcconfigPath}`
      ).toBe(true);
      expect(
        [...files.values()].some((file) => /^[ \t]*MLC_LIVE2D_NATIVE_REQUIRED[ \t]*=[ \t]*0[ \t]*(?:\/\/.*)?$/mu.test(file.text)),
        `${name}: MLC_LIVE2D_NATIVE_REQUIRED = 0 is the default`
      ).toBe(true);
      for (const [path, { text }] of files) {
        excludes(text, "CubismSdkForNative", `${path} must not name the SDK directory`);
        excludes(text, "/Users/", `${path} must not contain an absolute user path`);
        expect(/^[ \t]*ENABLE_USER_SCRIPT_SANDBOXING[ \t]*=[ \t]*YES/mu.test(text), `${path} must not enable script sandboxing`).toBe(false);
      }
    }
  });

  it("G9 sampleHandlerWiresLiveCubismResolver", () => {
    const extension = read(`${iosDir}/SampleHandler.swift`);
    const host = read("ios/MobileLiveCaster/LiveCasterSceneStore.swift");
    expect(
      /BroadcastLive2DCubismBackendResolver\s*\.\s*live\(\s*assetsRoot:/u.test(extension),
      "SampleHandler uses BroadcastLive2DCubismBackendResolver.live(assetsRoot:"
    ).toBe(true);
    expect(/\bresolver:\s*nil\b/u.test(extension), "the resolver: nil literal is gone").toBe(false);
    expect(
      /containerURL\(\s*forSecurityApplicationGroupIdentifier:\s*broadcastAppGroup\s*\)/u.test(extension),
      "assetsRoot comes from containerURL(forSecurityApplicationGroupIdentifier: broadcastAppGroup)"
    ).toBe(true);
    includes(extension, '"scene-assets"');

    const extensionGroup = extension.match(/\blet broadcastAppGroup\s*=\s*"([^"]+)"/u)?.[1];
    const hostGroup = host.match(/\blet liveCasterSceneAppGroup\s*=\s*"([^"]+)"/u)?.[1];
    const hostDirectory = host.match(/\blet sceneAssetsDirectoryName\s*=\s*"([^"]+)"/u)?.[1];
    expect(hostGroup, "host App Group constant").toBeTruthy();
    expect(extensionGroup, "the Extension and the host use the same App Group").toBe(hostGroup);
    expect(hostDirectory, "host scene assets directory name").toBe("scene-assets");
    includes(extension, `"${hostDirectory}"`, "the Extension uses the host's scene assets directory name");
    expect(callExpressions(extension, "BroadcastLive2DRenderer(").length, "BroadcastLive2DRenderer is created in one place").toBe(1);
  });

  it("G10 bridgeIsArcOnlyAndHarnessesUseArc", () => {
    const bridge = read(`${iosDir}/BroadcastLive2DCubismBridge.mm`);
    const arcGuard = bridge.search(/^[ \t]*#[ \t]*if[ \t]+![ \t]*__has_feature\(objc_arc\)[^\n]*\n[ \t]*#[ \t]*error\b/mu);
    const sdkGuardAt = bridge.search(new RegExp(`^[ \\t]*#[ \\t]*if[ \\t]+${sdkGuard}\\b`, "mu"));
    expect(arcGuard, "the .mm fails the build without ARC").toBeGreaterThanOrEqual(0);
    expect(arcGuard < sdkGuardAt, "the ARC check precedes the SDK guard").toBe(true);
    expect(/\[\s*super\s+dealloc\s*\]/u.test(bridge), "no [super dealloc]").toBe(false);
    expect(/(?:\bself|\]|\w)\s+(?:retain|release|autorelease)\s*\]/u.test(bridge), "no manual retain / release messages").toBe(false);

    const composition = read("scripts/native-ios-live2d-sdkless-composition.test.mjs");
    const start = composition.indexOf("function buildCatalyst");
    const end = composition.indexOf("function runHarness");
    expect(start >= 0 && end > start, "buildCatalyst is found in the S harness").toBe(true);
    includes(composition.slice(start, end), '"-fobjc-arc"', "S harness compiles Objective-C++ with -fobjc-arc");

    for (const path of ["scripts/native-ios-live2d-review-r1.test.mjs", "scripts/native-ios-live2d-review-r2.test.mjs"]) {
      const harness = read(path);
      const invocations = [...harness.matchAll(/spawnSync\("xcrun", \[[\s\S]*?\]/gu)]
        .map((match) => match[0])
        .filter((invocation) => invocation.includes('"objective-c++"'));
      expect(invocations.length, `${path}: Objective-C++ compile invocation`).toBeGreaterThanOrEqual(1);
      for (const invocation of invocations) {
        includes(invocation, '"-fobjc-arc"', `${path} compiles the bridge with -fobjc-arc`);
      }
    }
    includes(
      read("scripts/native-ios-live2d-cubism-bridge-macos.test.mjs"),
      '"-fobjc-arc"',
      "K harness compiles the bridge with -fobjc-arc"
    );
  });

  it("G11 extensionRunScriptPrecedesSourcesAndShortCircuits", () => {
    const pbxproj = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    const target = pbxproj.match(
      /\/\* MobileLiveCasterBroadcastUpload \*\/ = \{\s*isa = PBXNativeTarget;[\s\S]*?buildPhases = \(([\s\S]*?)\);/u
    );
    expect(target, "Extension target").not.toBeNull();
    const phaseIds = [...target[1].matchAll(/^\s*([0-9A-F]+)\b/gmu)].map((match) => match[1]);
    const sourcesIndex = phaseIds.findIndex((id) => sourcesPhases(pbxproj).some((phase) => phase.id === id));
    expect(sourcesIndex, "Extension Sources phase").toBeGreaterThanOrEqual(0);
    const scripts = shellPhaseScripts(pbxproj);
    const scriptIndex = phaseIds.findIndex((id) => scripts.get(id)?.includes(nativeBuildScriptName));
    expect(scriptIndex, `Extension has a Run Script phase that references ${nativeBuildScriptName}`).toBeGreaterThanOrEqual(0);
    expect(scriptIndex < sourcesIndex, "the Run Script phase precedes Sources").toBe(true);
    const script = scripts.get(phaseIds[scriptIndex]);

    const sandbox = mkdtempSync(join(tmpdir(), "mlc-live2d-run-script-"));
    try {
      const bin = join(sandbox, "bin");
      const sourceRoot = join(sandbox, "ios");
      const log = join(sandbox, "node.log");
      mkdirSync(bin);
      mkdirSync(join(sourceRoot, "Pods"), { recursive: true });
      writeFileSync(join(bin, "node"), '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$MLC_TEST_NODE_LOG"\n');
      chmodSync(join(bin, "node"), 0o755);
      writeFileSync(join(sourceRoot, ".xcode.env"), "export NODE_BINARY=$(command -v node)\n");
      const runScript = (required) => {
        rmSync(log, { force: true });
        const result = spawnSync("/bin/sh", ["-c", script], {
          cwd: sourceRoot,
          encoding: "utf8",
          timeout: 30_000,
          env: {
            PATH: `${bin}:/usr/bin:/bin`,
            NODE_BINARY: join(bin, "node"),
            SRCROOT: sourceRoot,
            PROJECT_DIR: sourceRoot,
            PODS_ROOT: join(sourceRoot, "Pods"),
            PODS_PODFILE_DIR_PATH: sourceRoot,
            REACT_NATIVE_PATH: resolve("node_modules/react-native"),
            CONFIGURATION: "Debug",
            PLATFORM_NAME: "iphonesimulator",
            MLC_TEST_NODE_LOG: log,
            ...(required === undefined ? {} : { MLC_LIVE2D_NATIVE_REQUIRED: required })
          }
        });
        return { result, nodeCalls: existsSync(log) ? readFileSync(log, "utf8") : "" };
      };

      for (const required of [undefined, "", "0", "true"]) {
        const { result, nodeCalls } = runScript(required);
        expect(result.status, `REQUIRED=${JSON.stringify(required)}: exit 0\n${result.stderr}`).toBe(0);
        expect(nodeCalls, `REQUIRED=${JSON.stringify(required)}: node is not started`).toBe("");
      }
      const { result, nodeCalls } = runScript("1");
      expect(result.status, `REQUIRED=1\n${result.stderr}`).toBe(0);
      expect(nodeCalls.includes(nativeBuildScriptName), `REQUIRED=1 runs ${nativeBuildScriptName} with node`).toBe(true);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it("G7c ciRunsLive2DBuildIntegrationChecks", () => {
    const workflow = read(".github/workflows/ios-native.yml");
    const npmTestSteps = workflow
      .split("\n")
      .filter((line) => line.includes("npm test"))
      .join("\n");
    for (const name of ["build-ios-live2d-native", "native-ios-live2d-sdkless-composition"]) {
      includes(npmTestSteps, name, `${name} in the npm test step`);
    }
    const build = workflow.indexOf("npm run verify:ios-native");
    const appexCheck = workflow.search(/verify-ios-live2d-appex\.mjs[^\n]*--expect=no-sdk/u);
    expect(build, "verify:ios-native step").toBeGreaterThanOrEqual(0);
    expect(appexCheck, "verify-ios-live2d-appex.mjs --expect=no-sdk step").toBeGreaterThanOrEqual(0);
    expect(appexCheck > build, "the appex check runs after verify:ios-native").toBe(true);
  });
});

// D-PR5d の G12 / G7d(追補 S9 の §1 の G9 と §3 の G7c。既存の G9 / G7c と ID が重ならないよう番号を変えた。上の期待値は変えない)。
//
// 仮定したこと:
//  - 「Extension 全体で normalized( の呼び出しは 1 箇所」は、Extension のディレクトリの .swift にある
//    `BroadcastLive2DSdkStatus.normalized(` の件数で数える。
describe("iOS Live2D extension wiring (D-PR5d)", () => {
  it("G12 summaryUsesCompiledSdkStatus", () => {
    const sampleHandler = read(`${iosDir}/SampleHandler.swift`);
    const adapter = read(`${iosDir}/BroadcastLive2DCubismBridgeAdapter.swift`);

    const body = functionBody(sampleHandler, "func live2dRendererFields()");
    expect(body, "live2dRendererFields() definition").not.toBeNull();
    expect(
      /\bsdk:\s*BroadcastLive2DCubismBackendResolver\s*\.\s*liveSdkStatus\b/u.test(body),
      "live2dRendererFields() passes sdk: BroadcastLive2DCubismBackendResolver.liveSdkStatus"
    ).toBe(true);
    expect(/\bsdk:\s*\.none\b/u.test(sampleHandler), "SampleHandler.swift has no sdk: .none").toBe(false);

    expect(/\bstatic\s+let\s+liveSdkStatus\b/u.test(adapter), "the adapter declares static let liveSdkStatus").toBe(true);
    expect(adapter.split("normalized(").length - 1, "normalized( occurrences in the adapter").toBe(1);
    const extensionCalls = readdirSync(iosDir)
      .filter((name) => name.endsWith(".swift"))
      .reduce((count, name) => count + [...read(`${iosDir}/${name}`).matchAll(/BroadcastLive2DSdkStatus\s*\.\s*normalized\(/gu)].length, 0);
    expect(extensionCalls, "BroadcastLive2DSdkStatus.normalized( call sites in the Extension").toBe(1);
  });

  it("G7d ciRunsLive2DHostEvidencePolicyTest", () => {
    const workflow = read(".github/workflows/ios-native.yml");
    const npmTestSteps = workflow
      .split("\n")
      .filter((line) => line.includes("npm test"))
      .join("\n");
    includes(npmTestSteps, "native-ios-live2d-host-evidence-policy", "native-ios-live2d-host-evidence-policy in the npm test step");
  });
});
