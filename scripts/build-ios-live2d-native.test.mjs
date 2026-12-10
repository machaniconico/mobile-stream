// D-PR5c 受け入れテスト H1-H5 / H8 / H9(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S8 が優先)。
// 実装より先に書いた Red のテスト。偽の SDK ツリー・偽の appex・一時ディレクトリだけを使い、node のみで動く(ubuntu の CI でも実行できる)。
//
// 仮定した API(spec に明記が無く、文言から最小の形を決めた物):
//  - scripts/build-ios-live2d-native.mjs の CLI:
//      node scripts/build-ios-live2d-native.mjs [--repo-root=<絶対パス>]
//    --repo-root の既定はスクリプトの 1 つ上。構成は <repo-root>/.artifacts/live2d-native-sdk/ の ready.json / manifest.json から読む。
//    それ以外の入力は Xcode の Run Script と同じ環境変数(MLC_LIVE2D_NATIVE_REQUIRED, CONFIGURATION, PLATFORM_NAME, ARCHS,
//    DERIVED_FILE_DIR, TARGET_BUILD_DIR, UNLOCALIZED_RESOURCES_FOLDER_PATH)。
//    出力先は DERIVED_FILE_DIR と TARGET_BUILD_DIR/UNLOCALIZED_RESOURCES_FOLDER_PATH の下だけ。
//  - 生成する設定ヘッダは MLCLive2DNativeSdkConfig.h(中身の仮定は native-ios-live2d-cubism-bridge-macos.test.mjs の先頭)。
//  - H3-H5 の失敗は、コンパイラを起動できるかどうかに依存せず、構成の検証段階で出る。
//  - H5 の失敗メッセージは "symbolic link" か "symlink" を含む(spec は非 0 だけを要求するが、偽の SDK ではコンパイルも失敗するので、
//    終了コードだけでは symlink 拒否と区別できないため)。
//  - scripts/verify-ios-live2d-appex.mjs の CLI:
//      node scripts/verify-ios-live2d-appex.mjs --expect=<sdk|no-sdk> [--appex=<appex のパス>]
//    シンボルの有無は、Mach-O マジックを持つファイルのバイト列に "csmGetVersion" があるかで判定する(nm などの外部ツールに依存しない)。
//    --expect=sdk の metallib は <appex>/FrameworkMetallibs/MetalShaders.metallib を要求する。appex が無ければどちらの期待でも非 0。
//  - scripts/verify-ios-native.mjs:
//      createIosSimulatorBuildArgs({ derivedDataPath, env })      // env.MLC_LIVE2D_NATIVE_REQUIRED === "1" のときだけ設定を 1 つ追加
//      run(args, { env, platform, spawnSync, configureLive2dNativeSdk })   // 省略時は実物。テストは全部を差し替える
//    事前 configure は注入した configureLive2dNativeSdk の呼び出しでも、注入した spawnSync で
//    configure-live2d-native-sdk.mjs を起動する形でもよい。
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { configureLive2dNativeSdk } from "./configure-live2d-native-sdk.mjs";
import { createIosSimulatorBuildArgs, run as runIosNativeVerification } from "./verify-ios-native.mjs";

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const buildScript = join(scriptsDirectory, "build-ios-live2d-native.mjs");
const appexScript = join(scriptsDirectory, "verify-ios-live2d-appex.mjs");
const missingConfigurationMessage = "Verified Live2D native SDK configuration is required but missing.";
const releaseTrustMessage = "Release-trusted Live2D native SDK configuration is required.";
const changedSourceMessage = "changed after SDK verification";
const temporaryDirectories = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("iOS Live2D native build script (D-PR5c)", () => {
  it("H1 notRequiredExitsZeroWithoutTouchingSdk", () => {
    for (const [label, env] of [
      ["unset", {}],
      ["0", { MLC_LIVE2D_NATIVE_REQUIRED: "0" }]
    ]) {
      const fixture = createFixture();
      const result = runBuild(fixture, env);
      expect(result.status, `REQUIRED ${label}: exit status\n${output(result)}`).toBe(0);
      expect(listFiles(fixture.derivedDirectory), `REQUIRED ${label}: no intermediate outputs`).toEqual([]);
      expect(listFiles(fixture.productsDirectory), `REQUIRED ${label}: no bundle outputs`).toEqual([]);
      expect(existsSync(join(fixture.repoRoot, ".artifacts")), `REQUIRED ${label}: .artifacts is not created`).toBe(false);
    }

    // 壊れた構成があっても、不要なら読みに行かない
    const broken = createFixture();
    mkdirSync(configurationDirectory(broken), { recursive: true });
    writeFileSync(join(configurationDirectory(broken), "ready.json"), "{ not json");
    const result = runBuild(broken, { MLC_LIVE2D_NATIVE_REQUIRED: "0" });
    expect(result.status, `broken configuration is ignored\n${output(result)}`).toBe(0);
    expect(listFiles(broken.derivedDirectory)).toEqual([]);
    expect(listFiles(broken.productsDirectory)).toEqual([]);
  }, 60_000);

  it("H2 requiredButMissingReadyMarkerFails", () => {
    const empty = createFixture();
    const first = runBuild(empty, { MLC_LIVE2D_NATIVE_REQUIRED: "1" });
    expect(first.status, output(first)).not.toBe(0);
    expect(first.stderr).toContain(missingConfigurationMessage);
    expect(listFiles(empty.productsDirectory), "nothing is placed in the bundle").toEqual([]);

    // manifest などが残っていても ready.json が無ければ未構成
    const partial = createConfiguredFixture();
    unlinkSync(join(configurationDirectory(partial), "ready.json"));
    const second = runBuild(partial, { MLC_LIVE2D_NATIVE_REQUIRED: "1" });
    expect(second.status, output(second)).not.toBe(0);
    expect(second.stderr).toContain(missingConfigurationMessage);
    expect(listFiles(partial.productsDirectory)).toEqual([]);
  }, 60_000);

  it("H3 requiredWithTamperedSourceTreeFails", () => {
    const control = createConfiguredFixture();
    const untampered = runBuild(control, { MLC_LIVE2D_NATIVE_REQUIRED: "1" });
    expect(output(untampered), "control: an untampered tree is not reported as changed").not.toContain(changedSourceMessage);
    expect(output(untampered), "control: the configuration is found").not.toContain(missingConfigurationMessage);

    const modified = createConfiguredFixture();
    const renderer = join(modified.packageRoot, "Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.mm");
    writeFileSync(renderer, `${readFileSync(renderer, "utf8")}// changed\n`);
    const added = createConfiguredFixture();
    writeFixtureFile(added.packageRoot, ["Framework", "src", "Injected.cpp"], "int injected = 1;\n");

    for (const [label, fixture] of [["modified file", modified], ["added file", added]]) {
      const result = runBuild(fixture, { MLC_LIVE2D_NATIVE_REQUIRED: "1" });
      expect(result.status, `${label}\n${output(result)}`).not.toBe(0);
      expect(result.stderr, label).toContain(changedSourceMessage);
      expect(listFiles(fixture.productsDirectory), `${label}: nothing is placed in the bundle`).toEqual([]);
    }
  }, 120_000);

  it("H4 releaseConfigurationRequiresReleaseTrust", () => {
    const debug = createConfiguredFixture();
    const control = runBuild(debug, { MLC_LIVE2D_NATIVE_REQUIRED: "1", CONFIGURATION: "Debug" });
    expect(output(control), "control: Debug accepts a development SDK").not.toContain(releaseTrustMessage);

    const release = createConfiguredFixture();
    const result = runBuild(release, { MLC_LIVE2D_NATIVE_REQUIRED: "1", CONFIGURATION: "Release" });
    expect(result.status, output(result)).not.toBe(0);
    expect(result.stderr).toContain(releaseTrustMessage);
    expect(listFiles(release.productsDirectory)).toEqual([]);
  }, 120_000);

  it("H5 symlinkedConfigurationIsRejected", () => {
    const fixture = createConfiguredFixture();
    const ready = join(configurationDirectory(fixture), "ready.json");
    const external = join(fixture.temporaryRoot, "external-ready.json");
    // 中身は正しいまま、symlink であることだけを変える
    renameSync(ready, external);
    symlinkSync(external, ready);
    const before = readFileSync(external, "utf8");

    const result = runBuild(fixture, { MLC_LIVE2D_NATIVE_REQUIRED: "1" });
    expect(result.status, output(result)).not.toBe(0);
    expect(result.stderr).toMatch(/symbolic link|symlink/iu);
    expect(listFiles(fixture.productsDirectory)).toEqual([]);
    expect(readFileSync(external, "utf8"), "the symlink target is not modified").toBe(before);
  }, 60_000);
});

describe("iOS Live2D appex verifier (D-PR5c)", () => {
  it("H8 appexVerifierScansEveryMachO", () => {
    const executable = "MobileLiveCasterBroadcastUpload";
    const debugDylib = `${executable}.debug.dylib`;
    const nested = "Frameworks/Helper.framework/Helper";
    const metallib = "FrameworkMetallibs/MetalShaders.metallib";
    // Debug ビルドと同じ形: 本体は小さなスタブで、実装は *.debug.dylib にある
    const cleanFiles = {
      [executable]: machO("_main"),
      [debugDylib]: machO("_SampleHandler"),
      "__preview.dylib": machO("_preview"),
      [nested]: machO("_helper"),
      "Info.plist": Buffer.from("<?xml version=\"1.0\"?><plist><dict/></plist>")
    };
    const symbol = machO("_csmGetVersion");
    const shaders = Buffer.from("MTLB-fixture");
    const check = (expectation, files) => runAppexVerifier(expectation, createAppex(files));
    const passes = (expectation, files, label) => {
      const result = check(expectation, files);
      expect(result.status, `${label}\n${output(result)}`).toBe(0);
    };
    const fails = (expectation, files, label) => {
      const result = check(expectation, files);
      expect(result.status, `${label}\n${output(result)}`).not.toBe(0);
    };

    passes("no-sdk", cleanFiles, "no-sdk: clean appex");
    fails("no-sdk", { ...cleanFiles, [executable]: symbol }, "no-sdk: symbol in the main executable");
    fails("no-sdk", { ...cleanFiles, [debugDylib]: symbol }, "no-sdk: symbol only in the debug dylib");
    fails("no-sdk", { ...cleanFiles, [nested]: symbol }, "no-sdk: symbol only in a nested Mach-O");
    fails("no-sdk", { ...cleanFiles, [metallib]: shaders }, "no-sdk: FrameworkMetallibs present without the symbol");

    passes("sdk", { ...cleanFiles, [debugDylib]: symbol, [metallib]: shaders }, "sdk: symbol in the debug dylib and metallib");
    passes("sdk", { ...cleanFiles, [executable]: symbol, [metallib]: shaders }, "sdk: symbol in the main executable and metallib");
    fails("sdk", { ...cleanFiles, [metallib]: shaders }, "sdk: symbol missing");
    fails("sdk", { ...cleanFiles, [debugDylib]: symbol }, "sdk: FrameworkMetallibs missing");
    fails(
      "sdk",
      { ...cleanFiles, [debugDylib]: symbol, "FrameworkMetallibs/unrelated.txt": Buffer.from("x") },
      "sdk: FrameworkMetallibs without MetalShaders.metallib"
    );
    fails(
      "sdk",
      { ...cleanFiles, "notes.txt": Buffer.from("csmGetVersion"), [metallib]: shaders },
      "sdk: the symbol name in a non-Mach-O file does not count"
    );

    const missing = join(createTemporaryDirectory(), "Missing.appex");
    for (const expectation of ["no-sdk", "sdk"]) {
      const result = runAppexVerifier(expectation, missing);
      expect(result.status, `${expectation}: a missing appex must not pass\n${output(result)}`).not.toBe(0);
    }
  }, 120_000);
});

describe("iOS native verification with Live2D required (D-PR5c)", () => {
  const workDirectory = ".artifacts/verify-ios-live2d-build-test";
  const derivedDataPath = `${workDirectory}/DerivedData`;
  const setting = "MLC_LIVE2D_NATIVE_REQUIRED=1";
  // 現状の既定引数(verify-ios-native.test.mjs が固定している物と同じ)
  const defaultArguments = [
    "-workspace",
    "MobileLiveCaster.xcworkspace",
    "-scheme",
    "MobileLiveCaster",
    "-configuration",
    "Debug",
    "-sdk",
    "iphonesimulator",
    "-destination",
    "generic/platform=iOS Simulator",
    "-derivedDataPath",
    resolve(derivedDataPath),
    "-quiet",
    "build"
  ];

  afterEach(() => {
    rmSync(workDirectory, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("H9 verifyIosNativePassesRequiredBuildSetting", () => {
    for (const value of [undefined, "", "0", "true", "yes", "1 "]) {
      const env = value === undefined ? {} : { MLC_LIVE2D_NATIVE_REQUIRED: value };
      expect(createIosSimulatorBuildArgs({ derivedDataPath, env }), `REQUIRED=${JSON.stringify(value)}`).toEqual(defaultArguments);
    }
    const requiredArguments = createIosSimulatorBuildArgs({ derivedDataPath, env: { MLC_LIVE2D_NATIVE_REQUIRED: "1" } });
    expect(requiredArguments.filter((argument) => argument === setting), "the build setting is passed once").toEqual([setting]);
    expect(requiredArguments.filter((argument) => argument !== setting), "nothing else changes").toEqual(defaultArguments);

    // 差し替えが効かない実装でも本物の xcodebuild を起動しないように、PATH の先頭に失敗する偽物を置く
    const fakeBin = createTemporaryDirectory();
    writeFileSync(join(fakeBin, "xcodebuild"), "#!/bin/sh\nexit 99\n");
    chmodSync(join(fakeBin, "xcodebuild"), 0o755);
    const originalPath = process.env.PATH;
    process.env.PATH = `${fakeBin}${delimiter}${originalPath}`;
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      for (const [value, expectConfigure] of [["1", true], [undefined, false], ["0", false]]) {
        const label = `REQUIRED=${JSON.stringify(value)}`;
        const events = [];
        const env = {
          MLC_LIVE2D_SDK_LICENSE_ACCEPTED: "1",
          MLC_LIVE2D_SDK_ROOT: "/nonexistent/live2d-sdk",
          ...(value === undefined ? {} : { MLC_LIVE2D_NATIVE_REQUIRED: value })
        };
        const status = runIosNativeVerification(
          [`--derived-data-path=${derivedDataPath}`, `--report-json=${workDirectory}/report.json`],
          {
            env,
            platform: "darwin",
            configureLive2dNativeSdk: () => {
              events.push({ type: "configure" });
              return { ok: true };
            },
            spawnSync: (command, args = []) => {
              if (command === "xcodebuild" && args.includes("build")) {
                events.push({ type: "build", args });
                return { status: 65, stdout: "", stderr: "" };
              }
              if ([command, ...args].some((part) => String(part).includes("configure-live2d-native-sdk.mjs"))) {
                events.push({ type: "configure" });
              }
              return { status: 0, stdout: "", stderr: "" };
            }
          }
        );
        expect(status, `${label}: the fake xcodebuild failure is reported`).toBe(1);
        expect(events.map((event) => event.type), `${label}: configure runs only when required, before the build`).toEqual(
          expectConfigure ? ["configure", "build"] : ["build"]
        );
        const build = events.find((event) => event.type === "build");
        expect(build.args.includes(setting), `${label}: build setting`).toBe(expectConfigure);
        expect(build.args.filter((argument) => argument !== setting), `${label}: default arguments`).toEqual(defaultArguments);
      }
    } finally {
      process.env.PATH = originalPath;
    }
  }, 60_000);
});

function requireImplementation(path) {
  if (!existsSync(path)) throw new Error(`Missing implementation file: ${path}`);
}

function createTemporaryDirectory() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "mlc-live2d-ios-build-")));
  temporaryDirectories.push(directory);
  return directory;
}

function createFixture() {
  const temporaryRoot = createTemporaryDirectory();
  const fixture = {
    temporaryRoot,
    repoRoot: join(temporaryRoot, "repository"),
    packageRoot: join(temporaryRoot, "CubismSdkForNative-test"),
    derivedDirectory: join(temporaryRoot, "derived"),
    productsDirectory: join(temporaryRoot, "products")
  };
  mkdirSync(fixture.repoRoot);
  return fixture;
}

// 偽の SDK ツリーを作り、実物の configure で development 構成を生成する
function createConfiguredFixture() {
  const fixture = createFixture();
  createSdkTree(fixture.packageRoot);
  configureLive2dNativeSdk({
    sdkRoot: fixture.packageRoot,
    env: { MLC_LIVE2D_SDK_LICENSE_ACCEPTED: "1", MLC_LIVE2D_SDK_ROOT: fixture.packageRoot },
    repoRoot: fixture.repoRoot
  });
  return fixture;
}

function configurationDirectory(fixture) {
  return join(fixture.repoRoot, ".artifacts", "live2d-native-sdk");
}

function runBuild(fixture, env) {
  requireImplementation(buildScript);
  return spawnSync(process.execPath, [buildScript, `--repo-root=${fixture.repoRoot}`], {
    cwd: fixture.repoRoot,
    encoding: "utf8",
    timeout: 60_000,
    // 呼び出し元の MLC_* を持ち込まない
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: tmpdir(),
      CONFIGURATION: "Debug",
      PLATFORM_NAME: "iphonesimulator",
      ARCHS: "arm64",
      DERIVED_FILE_DIR: fixture.derivedDirectory,
      TARGET_BUILD_DIR: fixture.productsDirectory,
      UNLOCALIZED_RESOURCES_FOLDER_PATH: "MobileLiveCasterBroadcastUpload.appex",
      MLC_LIVE2D_SDK_LICENSE_ACCEPTED: "1",
      ...env
    }
  });
}

function runAppexVerifier(expectation, appex) {
  requireImplementation(appexScript);
  return spawnSync(process.execPath, [appexScript, `--expect=${expectation}`, `--appex=${appex}`], {
    encoding: "utf8",
    timeout: 60_000
  });
}

function createAppex(files) {
  const appex = join(createTemporaryDirectory(), "MobileLiveCasterBroadcastUpload.appex");
  for (const [path, contents] of Object.entries(files)) {
    writeFixtureFile(appex, path.split("/"), contents);
  }
  return appex;
}

function output(result) {
  return `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`;
}

function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

function writeFixtureFile(root, pathParts, contents) {
  const path = join(root, ...pathParts);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function createSdkTree(root) {
  const text = [
    [["Core", "include", "Live2DCubismCore.h"], "csmGetVersion\ncsmReviveMocInPlace\n"],
    [["Framework", "CMakeLists.txt"], "add_library(Framework STATIC)\n../Core/include\n"],
    [["Framework", "src", "CubismFramework.hpp"], "class CubismFramework { StartUp Initialize };\n"],
    [["Framework", "src", "Rendering", "OpenGL", "CubismRenderer_OpenGLES2.cpp"], "CubismRenderer_OpenGLES2 renderer source\n"],
    [["Framework", "src", "Rendering", "OpenGL", "CubismRenderer_OpenGLES2.hpp"], "CubismRenderer_OpenGLES2 renderer header\n"],
    [["Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.mm"], "CubismRenderer_Metal renderer source\n"],
    [["Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.hpp"], "CubismRenderer_Metal renderer header\n"]
  ];
  for (const [path, contents] of text) writeFixtureFile(root, path, contents);
  writeFixtureFile(root, ["Core", "lib", "android", "arm64-v8a", "libLive2DCubismCore.a"], archive(elfObject(183, 2)));
  writeFixtureFile(root, ["Core", "lib", "android", "x86", "libLive2DCubismCore.a"], archive(elfObject(3, 1)));
  writeFixtureFile(root, ["Core", "lib", "android", "x86_64", "libLive2DCubismCore.so"], elfObject(62, 2));
  for (const slice of ["Release-iphoneos", "Release-iphonesimulator-arm64"]) {
    writeFixtureFile(root, ["Core", "lib", "ios", slice, "libLive2DCubismCore.a"], archive(machO("csmGetVersion")));
  }
}

function archive(object) {
  const header = Buffer.from(
    ["core.o/".padEnd(16), "0".padEnd(12), "0".padEnd(6), "0".padEnd(6), "100644".padEnd(8), String(object.length).padEnd(10), "`\n"].join(""),
    "ascii"
  );
  const padding = object.length % 2 === 0 ? Buffer.alloc(0) : Buffer.from("\n");
  return Buffer.concat([Buffer.from("!<arch>\n", "ascii"), header, object, padding]);
}

function elfObject(machine, elfClass) {
  const header = Buffer.alloc(64);
  header.set([0x7f, 0x45, 0x4c, 0x46, elfClass, 1, 1]);
  header.writeUInt16LE(1, 16);
  header.writeUInt16LE(machine, 18);
  return Buffer.concat([header, Buffer.from("\0csmGetVersion\0")]);
}

// arm64 の 64bit Mach-O ヘッダ + 任意の文字列
function machO(payload) {
  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(0x0100000c, 4);
  return Buffer.concat([header, Buffer.from(`\0${payload}\0`)]);
}
