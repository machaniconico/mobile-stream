import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "vitest";

import {
  LIVE2D_NATIVE_SDK_OUTPUT_FILES,
  configureLive2dNativeSdk,
  parseConfigureLive2dNativeSdkArgs,
  runConfigureLive2dNativeSdkCli
} from "./configure-live2d-native-sdk.mjs";
import { verifyLive2dNativeSdk } from "./live2d-native-sdk.mjs";

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptsDirectory, "..");
const temporaryDirectories = [];
const coreHeaderFixture = "csmGetVersion\ncsmReviveMocInPlace\n";

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Live2D Native SDK local build configuration", () => {
  test("parses only the deterministic supported CLI flags", () => {
    expect(
      parseConfigureLive2dNativeSdkArgs([
        "--json",
        "--release",
        "--sdk-root=/tmp/CubismSdkForNative"
      ])
    ).toEqual({
      json: true,
      release: true,
      sdkRoot: "/tmp/CubismSdkForNative"
    });
    expect(() => parseConfigureLive2dNativeSdkArgs(["--sdk-root", "/tmp/sdk"])).toThrowError(
      "Unknown command-line flag."
    );
    expect(() => parseConfigureLive2dNativeSdkArgs(["--release", "--release"])).toThrowError(
      "Duplicate command-line flag."
    );
  });

  test("writes stable deterministic outputs with ready.json last and private modes", () => {
    const fixture = createSdkFixture({ nested: true, sdkBasename: "Cubism SDK Native test" });
    const env = acceptedEnv(fixture.configuredRoot);
    const result = configureLive2dNativeSdk({
      sdkRoot: fixture.configuredRoot,
      env,
      repoRoot: fixture.repoRoot
    });
    const outputDirectory = outputPath(fixture.repoRoot);
    const packageRoot = realpathSync(fixture.packageRoot);
    const contents = readOutputs(outputDirectory);
    const manifest = JSON.parse(contents.manifest);
    const ready = JSON.parse(contents.ready);

    expect(result).toEqual({
      schemaVersion: 1,
      ok: true,
      mode: "development",
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
      basename: "Cubism SDK Native test",
      releaseTrustVerified: false,
      outputs: [
        "manifest.json",
        "live2d-native-sdk.cmake",
        "live2d-native-sdk.xcconfig",
        "ready.json"
      ]
    });
    expect(manifest).toEqual({
      schemaVersion: 2,
      mode: "development",
      sdkRoot: packageRoot,
      iosCoreBindings: expect.any(Array),
      fingerprint: result.fingerprint,
      basename: result.basename,
      releaseTrustVerified: false,
      linkedSourceTree: {
        fileCount: 7,
        totalSize: expect.any(Number),
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/u)
      },
      androidCoreBindings: [
        expect.objectContaining({
          abi: "arm64-v8a",
          relativePath: "Core/lib/android/arm64-v8a/libLive2DCubismCore.a"
        }),
        expect.objectContaining({
          abi: "x86",
          relativePath: "Core/lib/android/x86/libLive2DCubismCore.a"
        }),
        expect.objectContaining({
          abi: "x86_64",
          relativePath: "Core/lib/android/x86_64/libLive2DCubismCore.so"
        })
      ]
    });
    expect(Object.keys(ready)).toEqual([
      "schemaVersion",
      "mode",
      "fingerprint",
      "basename",
      "releaseTrustVerified",
      "sdkRootSha256",
      "linkedSourceTreeSha256",
      "linkedSourceTreeFileCount",
      "linkedSourceTreeTotalSize",
      "manifestSha256",
      "androidCmakeSha256",
      "iosXcconfigSha256"
    ]);
    expect(ready).toEqual({
      schemaVersion: 3,
      mode: "development",
      fingerprint: result.fingerprint,
      basename: result.basename,
      releaseTrustVerified: false,
      sdkRootSha256: sha256(packageRoot),
      linkedSourceTreeSha256: manifest.linkedSourceTree.sha256,
      linkedSourceTreeFileCount: manifest.linkedSourceTree.fileCount,
      linkedSourceTreeTotalSize: manifest.linkedSourceTree.totalSize,
      manifestSha256: sha256(contents.manifest),
      androidCmakeSha256: sha256(contents.androidCmake),
      iosXcconfigSha256: sha256(contents.iosXcconfig)
    });
    expect(contents.ready).not.toContain(packageRoot);
    expect(contents.androidCmake).toContain("set(MLC_LIVE2D_NATIVE_SDK_VERIFIED TRUE)");
    expect(contents.androidCmake).toContain('set(MLC_LIVE2D_NATIVE_SDK_MODE "development")');
    expect(contents.androidCmake).toContain("set(MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED FALSE)");
    expect(contents.androidCmake).toContain(
      `set(MLC_LIVE2D_NATIVE_SDK_ROOT [==[${packageRoot}]==])`
    );
    expect(contents.androidCmake).toContain(
      `set(MLC_LIVE2D_NATIVE_SDK_FINGERPRINT \"${result.fingerprint}\")`
    );
    expect(contents.androidCmake).toContain(
      `set(MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_SHA256 \"${manifest.linkedSourceTree.sha256}\")`
    );
    expect(contents.androidCmake).toContain(
      'set(MLC_LIVE2D_NATIVE_ANDROID_SUPPORTED_ABIS "arm64-v8a;x86;x86_64")'
    );
    expect(contents.androidCmake).toContain(
      "set(MLC_LIVE2D_NATIVE_ANDROID_CORE_arm64_v8a_RELATIVE_PATH"
    );
    expect(contents.iosXcconfig).toContain("MLC_LIVE2D_NATIVE_SDK_VERIFIED = YES");
    expect(contents.iosXcconfig).toContain("MLC_LIVE2D_NATIVE_SDK_MODE = development");
    expect(contents.iosXcconfig).toContain("MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED = NO");
    expect(contents.iosXcconfig).toContain(`MLC_LIVE2D_NATIVE_SDK_ROOT = ${packageRoot}`);
    expect(contents.iosXcconfig).toContain(
      `MLC_LIVE2D_NATIVE_SDK_FINGERPRINT = ${result.fingerprint}`
    );
    expect(existsSync(join(outputDirectory, ".configure.lock"))).toBe(false);

    if (process.platform !== "win32") {
      for (const fileName of Object.values(LIVE2D_NATIVE_SDK_OUTPUT_FILES)) {
        expect(statSync(join(outputDirectory, fileName)).mode & 0o777).toBe(0o600);
      }
    }

    const readyMtime = statSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready), {
      bigint: true
    }).mtimeNs;
    for (const fileName of [
      LIVE2D_NATIVE_SDK_OUTPUT_FILES.manifest,
      LIVE2D_NATIVE_SDK_OUTPUT_FILES.androidCmake,
      LIVE2D_NATIVE_SDK_OUTPUT_FILES.iosXcconfig
    ]) {
      expect(readyMtime >= statSync(join(outputDirectory, fileName), { bigint: true }).mtimeNs).toBe(true);
    }

    configureLive2dNativeSdk({ sdkRoot: fixture.configuredRoot, env, repoRoot: fixture.repoRoot });
    expect(readOutputs(outputDirectory)).toEqual(contents);
  });

  test("keeps SDK roots and publication identifiers out of CLI output", () => {
    const publicationLicenseId = 'PUB-"PRIVATE-847264';
    const fixture = createSdkFixture({ sdkBasename: publicationLicenseId });
    const env = {
      ...acceptedEnv(fixture.packageRoot),
      MLC_LIVE2D_PUBLICATION_LICENSE_ID: publicationLicenseId
    };
    let output = "";
    const status = runConfigureLive2dNativeSdkCli({
      argv: ["--json", `--sdk-root=${fixture.packageRoot}`],
      env,
      repoRoot: fixture.repoRoot,
      write: (value) => {
        output += value;
      }
    });

    expect(status).toBe(0);
    expect(JSON.parse(output)).toEqual(expect.objectContaining({ ok: true, mode: "development" }));
    expect(output).not.toContain(fixture.packageRoot);
    expect(output).not.toContain(realpathSync(fixture.packageRoot));
    expect(output).not.toContain(publicationLicenseId);

    output = "";
    const invalidStatus = runConfigureLive2dNativeSdkCli({
      argv: ["--json", `--unknown=${fixture.packageRoot}${publicationLicenseId}`],
      env,
      repoRoot: fixture.repoRoot,
      write: (value) => {
        output += value;
      }
    });
    expect(invalidStatus).toBe(1);
    expect(output).not.toContain(fixture.packageRoot);
    expect(output).not.toContain(publicationLicenseId);
  });

  test("binds the ready marker to the exact CMake generation and canonical SDK root", () => {
    const first = createSdkFixture({ sdkBasename: "CubismSdkForNative-first" });
    configureLive2dNativeSdk({
      sdkRoot: first.packageRoot,
      env: acceptedEnv(first.packageRoot),
      repoRoot: first.repoRoot
    });
    const outputDirectory = outputPath(first.repoRoot);
    const firstContents = readOutputs(outputDirectory);
    const firstReady = JSON.parse(firstContents.ready);

    const second = createSdkFixture({ sdkBasename: "CubismSdkForNative-second" });
    writeFixtureFile(
      second.packageRoot,
      ["Framework", "src", "SecondGeneration.cpp"],
      "int second_generation = 2;\n"
    );
    configureLive2dNativeSdk({
      sdkRoot: second.packageRoot,
      env: acceptedEnv(second.packageRoot),
      repoRoot: first.repoRoot
    });
    const secondContents = readOutputs(outputDirectory);

    expect(firstReady.androidCmakeSha256).toBe(sha256(firstContents.androidCmake));
    expect(firstReady.sdkRootSha256).toBe(sha256(realpathSync(first.packageRoot)));
    expect(firstReady.androidCmakeSha256).not.toBe(sha256(secondContents.androidCmake));
    expect(firstReady.sdkRootSha256).not.toBe(sha256(realpathSync(second.packageRoot)));
  });

  test.skipIf(findCmakeExecutable() === null)("executes CMake SHA, source-tree, Core-file, and ABI checks fail closed", () => {
    const cmake = findCmakeExecutable();

    const sourceFixture = createSdkFixture();
    configureLive2dNativeSdk({
      sdkRoot: sourceFixture.packageRoot,
      env: acceptedEnv(sourceFixture.packageRoot),
      repoRoot: sourceFixture.repoRoot
    });
    const sourceScript = writeCmakeBindingValidationScript(sourceFixture);
    expect(runCmakeScript(cmake, sourceScript).status).toBe(0);

    const frameworkPath = join(sourceFixture.packageRoot, "Framework", "CMakeLists.txt");
    writeFileSync(frameworkPath, `${readFileSync(frameworkPath, "utf8")}# changed after verification\n`);
    const changedSource = runCmakeScript(cmake, sourceScript);
    expect(changedSource.status).toBe(1);
    expect(`${changedSource.stdout}\n${changedSource.stderr}`).toContain(
      "Live2D linked source tree changed after SDK verification."
    );

    const coreFixture = createSdkFixture();
    configureLive2dNativeSdk({
      sdkRoot: coreFixture.packageRoot,
      env: acceptedEnv(coreFixture.packageRoot),
      repoRoot: coreFixture.repoRoot
    });
    const coreScript = writeCmakeBindingValidationScript(coreFixture);
    expect(runCmakeScript(cmake, coreScript).status).toBe(0);
    const corePath = join(
      coreFixture.packageRoot,
      "Core",
      "lib",
      "android",
      "arm64-v8a",
      "libLive2DCubismCore.a"
    );
    writeFileSync(corePath, Buffer.concat([readFileSync(corePath), Buffer.from("changed")]))
    const changedCore = runCmakeScript(cmake, coreScript);
    expect(changedCore.status).toBe(1);
    expect(`${changedCore.stdout}\n${changedCore.stderr}`).toContain(
      "Live2D Android arm64-v8a Core library changed after SDK verification."
    );

    const unsupportedAbiScript = join(coreFixture.repoRoot, "unsupported-live2d-abi.cmake");
    writeFileSync(
      unsupportedAbiScript,
      [
        `include(\"${cmakeValidationModulePath()}\")`,
        'mlc_live2d_require_sha256("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" "valid test hash")',
        'mlc_live2d_require_supported_android_abi("arm64-v8a;x86;x86_64" "armeabi-v7a" ABI_TOKEN)',
        ""
      ].join("\n")
    );
    const unsupportedAbi = runCmakeScript(cmake, unsupportedAbiScript);
    expect(unsupportedAbi.status).toBe(1);
    expect(`${unsupportedAbi.stdout}\n${unsupportedAbi.stderr}`).toMatch(
      /Android ABI armeabi-v7a is not covered by the verified Live2D SDK\s+fingerprint\./u
    );
  });

  test.skipIf(findCmakeExecutable() === null)("re-verifies linked source and selected Core bytes on every incremental build", () => {
    const cmake = findCmakeExecutable();

    const fixture = createSdkFixture();
    configureLive2dNativeSdk({
      sdkRoot: fixture.packageRoot,
      env: acceptedEnv(fixture.packageRoot),
      repoRoot: fixture.repoRoot
    });
    const projectDirectory = writeCmakeBuildVerificationProject(fixture);
    const buildDirectory = join(fixture.repoRoot, "build-verification-output");
    expect(runCmakeConfigure(cmake, projectDirectory, buildDirectory).status).toBe(0);
    expect(runCmakeBuild(cmake, buildDirectory).status).toBe(0);

    const frameworkPath = join(fixture.packageRoot, "Framework", "CMakeLists.txt");
    const originalFramework = readFileSync(frameworkPath, "utf8");
    writeFileSync(frameworkPath, `${originalFramework}# changed after CMake configure\n`);
    const changedSource = runCmakeBuild(cmake, buildDirectory);
    expect(changedSource.status).not.toBe(0);
    expect(`${changedSource.stdout}\n${changedSource.stderr}`).toContain(
      "Live2D linked source tree changed after SDK verification."
    );

    writeFileSync(frameworkPath, originalFramework);
    expect(runCmakeBuild(cmake, buildDirectory).status).toBe(0);
    const corePath = join(
      fixture.packageRoot,
      "Core",
      "lib",
      "android",
      "arm64-v8a",
      "libLive2DCubismCore.a"
    );
    writeFileSync(corePath, Buffer.concat([readFileSync(corePath), Buffer.from("changed")]))
    const changedCore = runCmakeBuild(cmake, buildDirectory);
    expect(changedCore.status).not.toBe(0);
    expect(`${changedCore.stdout}\n${changedCore.stderr}`).toContain(
      "Live2D Android arm64-v8a Core library changed after SDK verification."
    );
  });

  test("requires explicit license acceptance and removes a stale ready marker", () => {
    const fixture = createSdkFixture();
    const outputDirectory = outputPath(fixture.repoRoot);
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready), "stale\n");
    let cliOutput = "";

    const status = runConfigureLive2dNativeSdkCli({
      argv: ["--json", `--sdk-root=${fixture.packageRoot}`],
      env: { MLC_LIVE2D_SDK_ROOT: fixture.packageRoot },
      repoRoot: fixture.repoRoot,
      write: (value) => {
        cliOutput += value;
      }
    });

    expect(status).toBe(1);
    expect(JSON.parse(cliOutput).errors).toContain("MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 is required.");
    expect(cliOutput).not.toContain(fixture.packageRoot);
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready))).toBe(false);
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.manifest))).toBe(false);
    expect(existsSync(join(outputDirectory, ".configure.lock"))).toBe(false);
  });

  test("fails closed on an invalid SDK and leaves no ready marker", () => {
    const fixture = createSdkFixture();
    unlinkSync(join(fixture.packageRoot, "Core", "include", "Live2DCubismCore.h"));
    const outputDirectory = outputPath(fixture.repoRoot);
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready), "stale\n");

    expect(() =>
      configureLive2dNativeSdk({
        sdkRoot: fixture.packageRoot,
        env: acceptedEnv(fixture.packageRoot),
        repoRoot: fixture.repoRoot
      })
    ).toThrowError("Live2D Native SDK verification failed.");
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready))).toBe(false);
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.manifest))).toBe(false);
  });

  test("delegates release trust enforcement to the existing verifier", () => {
    const fixture = createSdkFixture();
    const publicationLicenseId = "PUB-APPROVED-921746";
    const env = {
      ...acceptedEnv(fixture.packageRoot),
      MLC_LIVE2D_PUBLICATION_LICENSE_ID: publicationLicenseId
    };
    const outputDirectory = outputPath(fixture.repoRoot);
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready), "stale\n");

    expect(() =>
      configureLive2dNativeSdk({
        sdkRoot: fixture.packageRoot,
        release: true,
        env,
        repoRoot: fixture.repoRoot
      })
    ).toThrowError("Live2D Native SDK verification failed.");
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready))).toBe(false);

    const developmentReport = verifyLive2dNativeSdk({ env, repoRoot: fixture.repoRoot });
    expect(developmentReport.ok).toBe(true);
    writeFixtureFile(
      fixture.repoRoot,
      ["config", "live2d-release-trust.json"],
      JSON.stringify({
        schemaVersion: 1,
        sdkFingerprintSha256: developmentReport.fingerprint,
        publicationLicenseIdSha256: sha256(publicationLicenseId)
      })
    );
    commitReleaseTrust(fixture.repoRoot);

    const result = configureLive2dNativeSdk({
      sdkRoot: fixture.packageRoot,
      release: true,
      env,
      repoRoot: fixture.repoRoot
    });
    const outputs = readOutputs(outputDirectory);
    const ready = JSON.parse(outputs.ready);

    expect(result.mode).toBe("release");
    expect(result.releaseTrustVerified).toBe(true);
    expect(ready.releaseTrustVerified).toBe(true);
    expect(ready.mode).toBe("release");
    expect(outputs.androidCmake).toContain('set(MLC_LIVE2D_NATIVE_SDK_MODE "release")');
    expect(outputs.androidCmake).toContain("set(MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED TRUE)");
    expect(outputs.iosXcconfig).toContain("MLC_LIVE2D_NATIVE_SDK_MODE = release");
    expect(outputs.iosXcconfig).toContain("MLC_LIVE2D_NATIVE_SDK_RELEASE_TRUST_VERIFIED = YES");
    for (const contents of Object.values(outputs)) {
      expect(contents).not.toContain(publicationLicenseId);
    }
  });

  test("rejects artifact-root symlinks without writing through them", () => {
    const fixture = createSdkFixture();
    const outsideDirectory = join(fixture.temporaryRoot, "outside-artifacts");
    mkdirSync(outsideDirectory);
    writeFileSync(join(outsideDirectory, "sentinel.txt"), "unchanged\n");
    symlinkSync(outsideDirectory, join(fixture.repoRoot, ".artifacts"), "dir");

    expect(() =>
      configureLive2dNativeSdk({
        sdkRoot: fixture.packageRoot,
        env: acceptedEnv(fixture.packageRoot),
        repoRoot: fixture.repoRoot
      })
    ).toThrowError(/symbolic link/u);
    expect(readFileSync(join(outsideDirectory, "sentinel.txt"), "utf8")).toBe("unchanged\n");
    expect(lstatSync(join(fixture.repoRoot, ".artifacts")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(outsideDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready))).toBe(false);
  });

  test("rejects output-file symlinks, removes ready, and preserves the external target", () => {
    const fixture = createSdkFixture();
    const outputDirectory = outputPath(fixture.repoRoot);
    const externalTarget = join(fixture.temporaryRoot, "external-cmake.txt");
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(externalTarget, "external sentinel\n");
    symlinkSync(
      externalTarget,
      join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.androidCmake)
    );
    writeFileSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready), "stale\n");

    expect(() =>
      configureLive2dNativeSdk({
        sdkRoot: fixture.packageRoot,
        env: acceptedEnv(fixture.packageRoot),
        repoRoot: fixture.repoRoot
      })
    ).toThrowError("A generated output target is not a safe regular file.");
    expect(readFileSync(externalTarget, "utf8")).toBe("external sentinel\n");
    expect(lstatSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.androidCmake)).isSymbolicLink()).toBe(
      true
    );
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready))).toBe(false);
  });

  test("rejects a symlinked ready marker without touching its target", () => {
    const fixture = createSdkFixture();
    const outputDirectory = outputPath(fixture.repoRoot);
    const externalTarget = join(fixture.temporaryRoot, "external-ready.json");
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(externalTarget, "external ready sentinel\n");
    symlinkSync(externalTarget, join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready));

    expect(() =>
      configureLive2dNativeSdk({
        sdkRoot: fixture.packageRoot,
        env: acceptedEnv(fixture.packageRoot),
        repoRoot: fixture.repoRoot
      })
    ).toThrowError("The ready marker must not be a symbolic link.");
    expect(readFileSync(externalTarget, "utf8")).toBe("external ready sentinel\n");
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready))).toBe(false);
  });

  test("rejects traversal and output locations outside the fixed artifact directory", () => {
    const fixture = createSdkFixture();
    const outsideDirectory = join(fixture.temporaryRoot, "outside-output");

    for (const outputDirectory of [
      outsideDirectory,
      join(fixture.repoRoot, ".artifacts", "live2d-native-sdk", "..", "redirected")
    ]) {
      expect(() =>
        configureLive2dNativeSdk({
          sdkRoot: fixture.packageRoot,
          env: acceptedEnv(fixture.packageRoot),
          repoRoot: fixture.repoRoot,
          outputDirectory
        })
      ).toThrowError("Output directory must use the fixed repository artifact path.");
    }
    expect(existsSync(outsideDirectory)).toBe(false);
    expect(existsSync(join(fixture.repoRoot, ".artifacts"))).toBe(false);
  });

  test("does not recreate ready.json when another output target is unsafe", () => {
    const fixture = createSdkFixture();
    const outputDirectory = outputPath(fixture.repoRoot);
    mkdirSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.manifest), { recursive: true });
    writeFileSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready), "stale\n");

    expect(() =>
      configureLive2dNativeSdk({
        sdkRoot: fixture.packageRoot,
        env: acceptedEnv(fixture.packageRoot),
        repoRoot: fixture.repoRoot
      })
    ).toThrowError("A generated output target is not a safe regular file.");
    expect(existsSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready))).toBe(false);
    expect(lstatSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.manifest)).isDirectory()).toBe(true);
  });

  test("exposes configuration commands without changing normal build commands", () => {
    const packageJson = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8"));
    expect(packageJson.scripts["configure:live2d-native-sdk"]).toBe(
      "node scripts/configure-live2d-native-sdk.mjs"
    );
    expect(packageJson.scripts["configure:live2d-native-sdk:release"]).toBe(
      "node scripts/configure-live2d-native-sdk.mjs --release"
    );
    expect(packageJson.scripts.build).toBe("node scripts/build-web.mjs");
    expect(packageJson.scripts["verify:android-native"]).toBe("node scripts/verify-android-native.mjs");
    expect(packageJson.scripts["verify:ios-native"]).toBe("node scripts/verify-ios-native.mjs");
  });
});

function createSdkFixture({ nested = false, sdkBasename = "CubismSdkForNative-test" } = {}) {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "mlc-live2d-config-test-"));
  temporaryDirectories.push(temporaryRoot);
  const repoRoot = join(temporaryRoot, "repository");
  const configuredRoot = nested ? join(temporaryRoot, "SDK download") : join(temporaryRoot, sdkBasename);
  const packageRoot = nested ? join(configuredRoot, sdkBasename) : configuredRoot;
  mkdirSync(repoRoot);

  writeFixtureFile(packageRoot, ["Core", "include", "Live2DCubismCore.h"], coreHeaderFixture);
  writeFixtureFile(
    packageRoot,
    ["Framework", "CMakeLists.txt"],
    "add_library(Framework STATIC)\n../Core/include\n"
  );
  writeFixtureFile(
    packageRoot,
    ["Framework", "src", "CubismFramework.hpp"],
    "class CubismFramework { StartUp Initialize };\n"
  );
  writeFixtureFile(
    packageRoot,
    ["Framework", "src", "Rendering", "OpenGL", "CubismRenderer_OpenGLES2.cpp"],
    "CubismRenderer_OpenGLES2 renderer source\n"
  );
  writeFixtureFile(
    packageRoot,
    ["Framework", "src", "Rendering", "OpenGL", "CubismRenderer_OpenGLES2.hpp"],
    "CubismRenderer_OpenGLES2 renderer header\n"
  );
  writeFixtureFile(
    packageRoot,
    ["Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.mm"],
    "CubismRenderer_Metal renderer source\n"
  );
  writeFixtureFile(
    packageRoot,
    ["Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.hpp"],
    "CubismRenderer_Metal renderer header\n"
  );
  writeFixtureFile(
    packageRoot,
    ["Core", "lib", "android", "arm64-v8a", "libLive2DCubismCore.a"],
    createCoreArchive("elf", "arm64-v8a")
  );
  writeFixtureFile(
    packageRoot,
    ["Core", "lib", "android", "x86", "libLive2DCubismCore.a"],
    createCoreArchive("elf", "x86")
  );
  writeFixtureFile(
    packageRoot,
    ["Core", "lib", "android", "x86_64", "libLive2DCubismCore.so"],
    createElfObject("x86_64")
  );
  writeFixtureFile(
    packageRoot,
    ["Core", "lib", "ios", "Release-iphoneos", "libLive2DCubismCore.a"],
    createCoreArchive("mach-o", "arm64")
  );
  writeFixtureFile(
    packageRoot,
    ["Core", "lib", "ios", "Release-iphonesimulator-arm64", "libLive2DCubismCore.a"],
    createCoreArchive("mach-o", "arm64")
  );

  return { temporaryRoot, repoRoot, configuredRoot, packageRoot };
}

function outputPath(repoRoot) {
  return join(realpathSync(repoRoot), ".artifacts", "live2d-native-sdk");
}

function readOutputs(outputDirectory) {
  return {
    manifest: readFileSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.manifest), "utf8"),
    androidCmake: readFileSync(
      join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.androidCmake),
      "utf8"
    ),
    iosXcconfig: readFileSync(
      join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.iosXcconfig),
      "utf8"
    ),
    ready: readFileSync(join(outputDirectory, LIVE2D_NATIVE_SDK_OUTPUT_FILES.ready), "utf8")
  };
}

function findCmakeExecutable() {
  const sdkRoots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(process.env.HOME ?? "", "Library", "Android", "sdk")];
  for (const sdkRoot of sdkRoots) {
    if (!sdkRoot) {
      continue;
    }
    const candidate = join(sdkRoot, "cmake", "3.22.1", "bin", process.platform === "win32" ? "cmake.exe" : "cmake");
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function cmakeValidationModulePath() {
  return join(
    repositoryRoot,
    "android",
    "app",
    "src",
    "main",
    "jni",
    "Live2dNativeSdkValidation.cmake"
  ).replaceAll("\\", "/");
}

function writeCmakeBindingValidationScript(fixture) {
  const scriptPath = join(fixture.repoRoot, "validate-live2d-binding.cmake");
  const generatedConfig = join(
    outputPath(fixture.repoRoot),
    LIVE2D_NATIVE_SDK_OUTPUT_FILES.androidCmake
  ).replaceAll("\\", "/");
  writeFileSync(
    scriptPath,
    [
      `include(\"${cmakeValidationModulePath()}\")`,
      `include(\"${generatedConfig}\")`,
      'mlc_live2d_require_sha256("${MLC_LIVE2D_NATIVE_SDK_FINGERPRINT}" "generated SDK fingerprint")',
      "mlc_live2d_verify_linked_source_tree(",
      '  "${MLC_LIVE2D_NATIVE_SDK_ROOT}"',
      '  "${MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_SHA256}"',
      '  "${MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_FILE_COUNT}"',
      '  "${MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_TOTAL_SIZE}")',
      'mlc_live2d_require_supported_android_abi("${MLC_LIVE2D_NATIVE_ANDROID_SUPPORTED_ABIS}" "arm64-v8a" ABI_TOKEN)',
      "mlc_live2d_verify_bound_file(",
      '  "${MLC_LIVE2D_NATIVE_SDK_ROOT}"',
      '  "${MLC_LIVE2D_NATIVE_ANDROID_CORE_arm64_v8a_RELATIVE_PATH}"',
      '  "${MLC_LIVE2D_NATIVE_ANDROID_CORE_arm64_v8a_SHA256}"',
      '  "${MLC_LIVE2D_NATIVE_ANDROID_CORE_arm64_v8a_SIZE}"',
      '  "Live2D Android arm64-v8a Core library")',
      ""
    ].join("\n")
  );
  return scriptPath;
}

function runCmakeScript(cmake, scriptPath) {
  return spawnSync(cmake, ["-P", scriptPath], {
    cwd: dirname(scriptPath),
    encoding: "utf8"
  });
}

function writeCmakeBuildVerificationProject(fixture) {
  const projectDirectory = join(fixture.repoRoot, "build-verification-project");
  const generatedConfig = join(
    outputPath(fixture.repoRoot),
    LIVE2D_NATIVE_SDK_OUTPUT_FILES.androidCmake
  ).replaceAll("\\", "/");
  mkdirSync(projectDirectory, { recursive: true });
  writeFileSync(
    join(projectDirectory, "CMakeLists.txt"),
    [
      "cmake_minimum_required(VERSION 3.22.1)",
      "project(live2d_build_verification NONE)",
      `include("${cmakeValidationModulePath()}")`,
      `include("${generatedConfig}")`,
      "mlc_live2d_add_build_verification_target(",
      "  verify_live2d_inputs",
      '  "${MLC_LIVE2D_NATIVE_SDK_ROOT}"',
      '  "${MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_SHA256}"',
      '  "${MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_FILE_COUNT}"',
      '  "${MLC_LIVE2D_NATIVE_LINKED_SOURCE_TREE_TOTAL_SIZE}"',
      '  "${MLC_LIVE2D_NATIVE_ANDROID_CORE_arm64_v8a_RELATIVE_PATH}"',
      '  "${MLC_LIVE2D_NATIVE_ANDROID_CORE_arm64_v8a_SHA256}"',
      '  "${MLC_LIVE2D_NATIVE_ANDROID_CORE_arm64_v8a_SIZE}"',
      '  "Live2D Android arm64-v8a Core library")',
      "add_custom_target(consumer ALL",
      '  COMMAND "${CMAKE_COMMAND}" -E touch "${CMAKE_CURRENT_BINARY_DIR}/consumer-built")',
      "add_dependencies(consumer verify_live2d_inputs)",
      ""
    ].join("\n")
  );
  return projectDirectory;
}

function runCmakeConfigure(cmake, projectDirectory, buildDirectory) {
  return spawnSync(cmake, ["-S", projectDirectory, "-B", buildDirectory], {
    cwd: projectDirectory,
    encoding: "utf8"
  });
}

function runCmakeBuild(cmake, buildDirectory) {
  return spawnSync(cmake, ["--build", buildDirectory], {
    cwd: dirname(buildDirectory),
    encoding: "utf8"
  });
}

function writeFixtureFile(root, pathParts, contents) {
  const path = join(root, ...pathParts);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function acceptedEnv(sdkRoot) {
  return {
    MLC_LIVE2D_SDK_LICENSE_ACCEPTED: "1",
    MLC_LIVE2D_SDK_ROOT: sdkRoot
  };
}

function commitReleaseTrust(repoRoot) {
  runGit(repoRoot, ["init", "--quiet", "--initial-branch=main"]);
  runGit(repoRoot, ["config", "user.name", "MobileLiveCaster Test"]);
  runGit(repoRoot, ["config", "user.email", "mobile-live-caster-test@example.invalid"]);
  runGit(repoRoot, ["add", "config/live2d-release-trust.json"]);
  runGit(repoRoot, [
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "Pin Live2D release trust"
  ]);
}

function runGit(repoRoot, arguments_) {
  const result = spawnSync("git", arguments_, {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" }
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "git command failed");
  }
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function createCoreArchive(format, architecture) {
  const object = format === "elf" ? createElfObject(architecture) : createMachObject(architecture);
  const header = Buffer.from(
    [
      "core.o/".padEnd(16),
      "0".padEnd(12),
      "0".padEnd(6),
      "0".padEnd(6),
      "100644".padEnd(8),
      String(object.length).padEnd(10),
      "`\n"
    ].join(""),
    "ascii"
  );
  const padding = object.length % 2 === 0 ? Buffer.alloc(0) : Buffer.from("\n");
  return Buffer.concat([Buffer.from("!<arch>\n", "ascii"), header, object, padding]);
}

function createElfObject(architecture) {
  const machine = { "arm64-v8a": 183, x86: 3, x86_64: 62 }[architecture];
  const header = Buffer.alloc(64);
  header.set([0x7f, 0x45, 0x4c, 0x46]);
  header[4] = architecture === "x86" ? 1 : 2;
  header[5] = 1;
  header[6] = 1;
  header.writeUInt16LE(1, 16);
  header.writeUInt16LE(machine, 18);
  return Buffer.concat([header, Buffer.from("\0csmGetVersion\0")]);
}

function createMachObject(architecture) {
  const cpuType = { arm64: 0x0100000c, x86_64: 0x01000007 }[architecture];
  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(cpuType, 4);
  return Buffer.concat([header, Buffer.from("\0csmGetVersion\0")]);
}

// D-PR5c 受け入れテスト H6 / H7(spec: ~/.omc/plans/mobile-stream-d-pr5-spec-fable-2026-12-09.md、追補 S8 が優先)。
//
// 仮定した xcconfig キー名と manifest の形(spec は「相対パス・SHA256・サイズのキー」とだけ指定。Android 側の命名に合わせた):
//  - xcconfig: MLC_LIVE2D_NATIVE_IOS_CORE_<token>_RELATIVE_PATH / _SHA256 / _SIZE。<token> は iphoneos と iphonesimulator_arm64。
//  - manifest.json: iosCoreBindings: [{ platform, relativePath, size, sha256 }]。
//    platform は "iphoneos"、"iphonesimulator-arm64" の順(x86_64 のシミュレータは対象外)。
const iosCoreSlices = [
  { platform: "iphoneos", token: "iphoneos", directory: "Release-iphoneos" },
  { platform: "iphonesimulator-arm64", token: "iphonesimulator_arm64", directory: "Release-iphonesimulator-arm64" }
];

// 2 つのスライスの中身を変えて、取り違えを検出できるようにする
function createDistinctIosCoreFixture() {
  const fixture = createSdkFixture();
  const expected = iosCoreSlices.map(({ platform, directory }) => {
    const contents = createMachArchiveWithMarker(`slice:${platform}`);
    writeFixtureFile(fixture.packageRoot, ["Core", "lib", "ios", directory, "libLive2DCubismCore.a"], contents);
    return {
      platform,
      relativePath: `Core/lib/ios/${directory}/libLive2DCubismCore.a`,
      size: contents.length,
      sha256: sha256(contents)
    };
  });
  return { fixture, expected };
}

function createMachArchiveWithMarker(marker) {
  const object = Buffer.concat([createMachObject("arm64"), Buffer.from(`${marker}\0`)]);
  const header = Buffer.from(
    ["core.o/".padEnd(16), "0".padEnd(12), "0".padEnd(6), "0".padEnd(6), "100644".padEnd(8), String(object.length).padEnd(10), "`\n"].join(""),
    "ascii"
  );
  const padding = object.length % 2 === 0 ? Buffer.alloc(0) : Buffer.from("\n");
  return Buffer.concat([Buffer.from("!<arch>\n", "ascii"), header, object, padding]);
}

describe("Live2D Native SDK iOS Core bindings (D-PR5c)", () => {
  test("H6 configureEmitsIosCoreBindings", () => {
    const { fixture, expected } = createDistinctIosCoreFixture();
    configureLive2dNativeSdk({
      sdkRoot: fixture.packageRoot,
      env: acceptedEnv(fixture.packageRoot),
      repoRoot: fixture.repoRoot
    });
    const contents = readOutputs(outputPath(fixture.repoRoot));
    const manifest = JSON.parse(contents.manifest);
    const ready = JSON.parse(contents.ready);
    const lines = contents.iosXcconfig.split("\n");

    for (const [index, { token }] of iosCoreSlices.entries()) {
      const prefix = `MLC_LIVE2D_NATIVE_IOS_CORE_${token}`;
      expect(lines).toContain(`${prefix}_RELATIVE_PATH = ${expected[index].relativePath}`);
      expect(lines).toContain(`${prefix}_SHA256 = ${expected[index].sha256}`);
      expect(lines).toContain(`${prefix}_SIZE = ${expected[index].size}`);
    }
    expect(manifest.iosCoreBindings).toEqual(expected);
    expect(ready.iosXcconfigSha256).toBe(sha256(contents.iosXcconfig));
    expect(ready.manifestSha256).toBe(sha256(contents.manifest));
    expect(manifest.schemaVersion).toBe(2);
    expect(ready.schemaVersion).toBe(3);
    // 相対パスのキーだけが増え、SDK の絶対パスは SDK_ROOT の 1 行のまま
    expect(lines.filter((line) => line.includes(realpathSync(fixture.packageRoot)))).toEqual([
      `MLC_LIVE2D_NATIVE_SDK_ROOT = ${realpathSync(fixture.packageRoot)}`
    ]);
  });

  test("H7 androidConfigurationStillValidates", () => {
    const { fixture } = createDistinctIosCoreFixture();
    const env = acceptedEnv(fixture.packageRoot);
    configureLive2dNativeSdk({ sdkRoot: fixture.packageRoot, env, repoRoot: fixture.repoRoot });
    const outputDirectory = outputPath(fixture.repoRoot);
    const contents = readOutputs(outputDirectory);
    const manifest = JSON.parse(contents.manifest);
    const ready = JSON.parse(contents.ready);

    // 「同じ出力」(iOS キーを含む出力)に対して Android 側の契約が変わらないことを確かめる
    expect(manifest.iosCoreBindings, "the output under test already has the iOS additions").toHaveLength(2);
    expect(Object.keys(manifest).filter((key) => key !== "iosCoreBindings")).toEqual([
      "schemaVersion",
      "mode",
      "sdkRoot",
      "fingerprint",
      "basename",
      "releaseTrustVerified",
      "linkedSourceTree",
      "androidCoreBindings"
    ]);
    expect(manifest.schemaVersion).toBe(2);
    expect(manifest.androidCoreBindings.map(({ abi }) => abi)).toEqual(["arm64-v8a", "x86", "x86_64"]);
    expect(Object.keys(ready)).toEqual([
      "schemaVersion",
      "mode",
      "fingerprint",
      "basename",
      "releaseTrustVerified",
      "sdkRootSha256",
      "linkedSourceTreeSha256",
      "linkedSourceTreeFileCount",
      "linkedSourceTreeTotalSize",
      "manifestSha256",
      "androidCmakeSha256",
      "iosXcconfigSha256"
    ]);
    expect(ready.schemaVersion).toBe(3);
    expect(ready.androidCmakeSha256).toBe(sha256(contents.androidCmake));
    expect(contents.androidCmake).not.toMatch(/IOS_CORE|iphone/u);
    expect(verifyLive2dNativeSdk({ env, repoRoot: fixture.repoRoot }).ok).toBe(true);

    configureLive2dNativeSdk({ sdkRoot: fixture.packageRoot, env, repoRoot: fixture.repoRoot });
    expect(readOutputs(outputDirectory), "outputs stay deterministic").toEqual(contents);
  });
});
