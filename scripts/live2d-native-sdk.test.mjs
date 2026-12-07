import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, test } from "vitest";

import {
  createLive2dTrustedGitEnvironment,
  formatLive2dNativeSdkReport,
  parseLive2dNativeSdkArgs,
  verifyLive2dNativeSdk
} from "./live2d-native-sdk.mjs";

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptsDirectory, "..");
const cliPath = join(scriptsDirectory, "verify-live2d-native-sdk.mjs");
const temporaryDirectories = [];
const coreHeaderFixture = "csmGetVersion\ncsmReviveMocInPlace\n";

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Live2D Native SDK verification", () => {
  test("accepts a complete package and reports optional platform status", () => {
    const fixture = createSdkFixture({ optionalIos: true });
    const report = verifyLive2dNativeSdk({
      env: acceptedEnv(fixture.packageRoot),
      repoRoot
    });

    expect(report.ok).toBe(true);
    expect(report.sdkBasename).toBe(basename(fixture.packageRoot));
    expect(report.requiredArtifacts).toHaveLength(12);
    expect(report.linkedSourceTree).toEqual({
      fileCount: 7,
      totalSize: expect.any(Number),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/u)
    });
    expect(report.optionalArtifacts).toContainEqual(
      expect.objectContaining({ id: "iosSimulatorX86_64", status: "present" })
    );
    expect(JSON.stringify(report)).not.toContain(fixture.packageRoot);
  });

  test("fingerprints every linked Framework and Core include file and rejects linked-source symlinks", () => {
    const fixture = createSdkFixture();
    const initial = verifyLive2dNativeSdk({ env: acceptedEnv(fixture.packageRoot), repoRoot });
    expect(initial.ok).toBe(true);

    const unlistedSource = join(fixture.packageRoot, "Framework", "src", "UnlistedBuildInput.cpp");
    writeFixtureFile(fixture.packageRoot, ["Framework", "src", "UnlistedBuildInput.cpp"], "int linked_input = 1;\n");
    const modified = verifyLive2dNativeSdk({ env: acceptedEnv(fixture.packageRoot), repoRoot });
    expect(modified.ok).toBe(true);
    expect(modified.linkedSourceTree.fileCount).toBe(initial.linkedSourceTree.fileCount + 1);
    expect(modified.fingerprint).not.toBe(initial.fingerprint);

    unlinkSync(unlistedSource);
    symlinkSync(join(fixture.packageRoot, "Core", "include", "Live2DCubismCore.h"), unlistedSource);
    const unsafe = verifyLive2dNativeSdk({ env: acceptedEnv(fixture.packageRoot), repoRoot });
    expect(unsafe.ok).toBe(false);
    expect(unsafe.errors).toContain("Linked Cubism source tree must not contain symbolic links.");
  });

  test("redacts JSON-escaped publication identifiers used as the SDK basename", () => {
    const publicationLicenseId = 'PUB-"PRIVATE-847264';
    const fixture = createSdkFixture({ sdkBasename: publicationLicenseId });
    const result = spawnSync(process.execPath, [cliPath, "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        ...acceptedEnv(fixture.packageRoot),
        MLC_LIVE2D_PUBLICATION_LICENSE_ID: publicationLicenseId
      }
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(expect.objectContaining({ ok: true }));
    expect(result.stdout).not.toContain(publicationLicenseId);
    expect(result.stdout).not.toContain(JSON.stringify(publicationLicenseId).slice(1, -1));
  });

  test("finds a package exactly one directory below the configured root", () => {
    const fixture = createSdkFixture({ nested: true });
    const report = verifyLive2dNativeSdk({
      sdkRoot: fixture.configuredRoot,
      env: acceptedEnv("/ignored/environment/root"),
      repoRoot
    });

    expect(report.ok).toBe(true);
    expect(report.sdkBasename).toBe("CubismSdkForNative-test");
  });

  test.each([
    ["Core directory", (fixture) => rmSync(join(fixture.packageRoot, "Core"), { recursive: true })],
    ["Framework directory", (fixture) => rmSync(join(fixture.packageRoot, "Framework"), { recursive: true })],
    ["Core header", (fixture) => unlinkSync(join(fixture.packageRoot, "Core", "include", "Live2DCubismCore.h"))],
    ["Framework CMakeLists", (fixture) => unlinkSync(join(fixture.packageRoot, "Framework", "CMakeLists.txt"))],
    [
      "Framework header",
      (fixture) => unlinkSync(join(fixture.packageRoot, "Framework", "src", "CubismFramework.hpp"))
    ],
    [
      "OpenGL renderer",
      (fixture) =>
        unlinkSync(
          join(
            fixture.packageRoot,
            "Framework",
            "src",
            "Rendering",
            "OpenGL",
            "CubismRenderer_OpenGLES2.cpp"
          )
        )
    ],
    [
      "Metal renderer source",
      (fixture) =>
        unlinkSync(
          join(fixture.packageRoot, "Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.mm")
        )
    ],
    [
      "Metal renderer header",
      (fixture) =>
        unlinkSync(
          join(fixture.packageRoot, "Framework", "src", "Rendering", "Metal", "CubismRenderer_Metal.hpp")
        )
    ],
    [
      "Android arm64 library",
      (fixture) => unlinkSync(join(fixture.packageRoot, "Core", "lib", "android", "arm64-v8a", "libLive2DCubismCore.a"))
    ],
    [
      "Android x86 library",
      (fixture) => unlinkSync(join(fixture.packageRoot, "Core", "lib", "android", "x86", "libLive2DCubismCore.a"))
    ],
    [
      "Android x86_64 library",
      (fixture) => unlinkSync(join(fixture.packageRoot, "Core", "lib", "android", "x86_64", "libLive2DCubismCore.so"))
    ],
    [
      "iOS device library",
      (fixture) => unlinkSync(join(fixture.packageRoot, "Core", "lib", "ios", "Release-iphoneos", "libLive2DCubismCore.a"))
    ],
    [
      "iOS arm64 simulator library",
      (fixture) =>
        unlinkSync(
          join(
            fixture.packageRoot,
            "Core",
            "lib",
            "ios",
            "Release-iphonesimulator-arm64",
            "libLive2DCubismCore.a"
          )
        )
    ]
  ])("rejects a package missing its %s", (_label, removeArtifact) => {
    const fixture = createSdkFixture();
    removeArtifact(fixture);

    const report = verifyLive2dNativeSdk({ env: acceptedEnv(fixture.packageRoot), repoRoot });
    expect(report.ok).toBe(false);
    expect(report.errors.length).toBeGreaterThan(0);
  });

  test("accepts the official Android shared-library layout", () => {
    const fixture = createSdkFixture({ androidShared: true });
    const report = verifyLive2dNativeSdk({ env: acceptedEnv(fixture.packageRoot), repoRoot });

    expect(report.ok).toBe(true);
    expect(report.requiredArtifacts).toContainEqual(
      expect.objectContaining({ id: "android-arm64-v8a", basename: "libLive2DCubismCore.so" })
    );
  });

  test("rejects SDK roots and required artifacts that use symbolic links", () => {
    const fixture = createSdkFixture();
    const linkedRoot = join(fixture.temporaryRoot, "linked-sdk");
    symlinkSync(fixture.packageRoot, linkedRoot, "dir");

    const rootReport = verifyLive2dNativeSdk({ env: acceptedEnv(linkedRoot), repoRoot });
    expect(rootReport.ok).toBe(false);
    expect(rootReport.errors.join(" ")).toMatch(/symbolic link/u);

    const headerPath = join(fixture.packageRoot, "Core", "include", "Live2DCubismCore.h");
    unlinkSync(headerPath);
    symlinkSync(join(fixture.packageRoot, "Framework", "CMakeLists.txt"), headerPath);

    const artifactReport = verifyLive2dNativeSdk({ env: acceptedEnv(fixture.packageRoot), repoRoot });
    expect(artifactReport.ok).toBe(false);
    expect(artifactReport.errors).toContain("Required artifact is unsafe: Core header.");

    const parentFixture = createSdkFixture();
    const includeDirectory = join(parentFixture.packageRoot, "Core", "include");
    const linkedIncludeTarget = join(parentFixture.temporaryRoot, "linked-include-target");
    rmSync(includeDirectory, { recursive: true });
    writeFixtureFile(linkedIncludeTarget, ["Live2DCubismCore.h"], coreHeaderFixture);
    symlinkSync(linkedIncludeTarget, includeDirectory, "dir");

    const parentReport = verifyLive2dNativeSdk({ env: acceptedEnv(parentFixture.packageRoot), repoRoot });
    expect(parentReport.ok).toBe(false);
    expect(parentReport.errors).toContain("Required artifact is unsafe: Core header.");
  });

  test("rejects an SDK package inside the repository", () => {
    const fixture = createSdkFixture();
    const report = verifyLive2dNativeSdk({
      env: acceptedEnv(fixture.packageRoot),
      repoRoot: fixture.temporaryRoot
    });

    expect(report.ok).toBe(false);
    expect(report.errors).toContain("SDK root must be outside the repository.");
  });

  test("requires explicit SDK license acceptance", () => {
    const fixture = createSdkFixture();
    const report = verifyLive2dNativeSdk({
      env: { MLC_LIVE2D_SDK_ROOT: fixture.packageRoot },
      repoRoot
    });

    expect(report.ok).toBe(false);
    expect(report.errors).toContain("MLC_LIVE2D_SDK_LICENSE_ACCEPTED=1 is required.");
  });

  test("rejects non-binary, wrong-architecture, and symbol-less Core artifacts", () => {
    const textFixture = createSdkFixture();
    writeFixtureFile(
      textFixture.packageRoot,
      ["Core", "lib", "android", "arm64-v8a", "libLive2DCubismCore.a"],
      "not-a-native-library"
    );
    expect(verifyLive2dNativeSdk({ env: acceptedEnv(textFixture.packageRoot), repoRoot }).ok).toBe(false);

    const wrongArchitectureFixture = createSdkFixture();
    writeFixtureFile(
      wrongArchitectureFixture.packageRoot,
      ["Core", "lib", "android", "arm64-v8a", "libLive2DCubismCore.a"],
      createCoreArchive("elf", "x86_64")
    );
    expect(
      verifyLive2dNativeSdk({ env: acceptedEnv(wrongArchitectureFixture.packageRoot), repoRoot }).errors
    ).toContain("Required artifact is unsafe: Android arm64-v8a Core library.");

    const missingSymbolFixture = createSdkFixture();
    writeFixtureFile(
      missingSymbolFixture.packageRoot,
      ["Core", "lib", "android", "arm64-v8a", "libLive2DCubismCore.a"],
      createCoreArchive("elf", "arm64-v8a", false)
    );
    expect(
      verifyLive2dNativeSdk({ env: acceptedEnv(missingSymbolFixture.packageRoot), repoRoot }).errors
    ).toContain("Required artifact is unsafe: Android arm64-v8a Core library.");
  });

  test("rejects source placeholders that do not match the Cubism contracts", () => {
    const fixture = createSdkFixture();
    writeFixtureFile(fixture.packageRoot, ["Core", "include", "Live2DCubismCore.h"], "header\n");

    const report = verifyLive2dNativeSdk({ env: acceptedEnv(fixture.packageRoot), repoRoot });
    expect(report.ok).toBe(false);
    expect(report.errors).toContain("Required artifact is unsafe: Core header.");
  });

  test.each([
    undefined,
    "placeholder",
    "YOUR-LICENSE-ID",
    "replace_me",
    "TODO",
    "000000",
    "${MLC_LIVE2D_PUBLICATION_LICENSE_ID}"
  ])(
    "release verification rejects a missing or placeholder approval ID",
    (approvalId) => {
      const fixture = createSdkFixture();
      const env = acceptedEnv(fixture.packageRoot);
      if (approvalId !== undefined) {
        env.MLC_LIVE2D_PUBLICATION_LICENSE_ID = approvalId;
      }

      const report = verifyLive2dNativeSdk({ release: true, env, repoRoot });
      expect(report.ok).toBe(false);
      expect(report.errors.join(" ")).toMatch(/non-placeholder/u);
    }
  );

  test("release verification requires and matches a committed fingerprint attestation", () => {
    const fixture = createSdkFixture();
    const approvalId = "PUB-APPROVED-48291";
    const env = { ...acceptedEnv(fixture.packageRoot), MLC_LIVE2D_PUBLICATION_LICENSE_ID: approvalId };
    const untrustedReport = verifyLive2dNativeSdk({ release: true, env, repoRoot });
    expect(untrustedReport.ok).toBe(false);
    expect(untrustedReport.errors.join(" ")).toMatch(/committed.*fingerprint attestation/u);

    const releaseRepoRoot = join(fixture.temporaryRoot, "release-repo");
    mkdirSync(releaseRepoRoot, { recursive: true });
    const developmentReport = verifyLive2dNativeSdk({ env, repoRoot: releaseRepoRoot });
    expect(developmentReport.ok).toBe(true);
    writeFixtureFile(
      releaseRepoRoot,
      ["config", "live2d-release-trust.json"],
      JSON.stringify({
        schemaVersion: 1,
        sdkFingerprintSha256: developmentReport.fingerprint,
        publicationLicenseIdSha256: sha256(approvalId)
      })
    );
    expect(
      verifyLive2dNativeSdk({ release: true, env, repoRoot: releaseRepoRoot }).errors.join(" ")
    ).toMatch(/Git HEAD/u);
    commitReleaseTrust(releaseRepoRoot);

    const report = verifyLive2dNativeSdk({ release: true, env, repoRoot: releaseRepoRoot });
    const output = formatLive2dNativeSdkReport(report, { json: true });

    expect(report.ok).toBe(true);
    expect(report.releaseTrustVerified).toBe(true);
    expect(output).not.toContain(approvalId);
    expect(output).not.toContain(fixture.packageRoot);

    writeFixtureFile(
      fixture.packageRoot,
      ["Framework", "src", "UnlistedReleaseInput.cpp"],
      "int unlisted_release_input = 1;\n"
    );
    const mutatedReport = verifyLive2dNativeSdk({ release: true, env, repoRoot: releaseRepoRoot });
    expect(mutatedReport.ok).toBe(false);
    expect(mutatedReport.errors).toContain(
      "The Live2D SDK fingerprint does not match the committed release trust attestation."
    );
  });

  test("release verification rejects mismatched SDK and publication attestations", () => {
    const fixture = createSdkFixture();
    const approvalId = "PUB-APPROVED-48291";
    const env = { ...acceptedEnv(fixture.packageRoot), MLC_LIVE2D_PUBLICATION_LICENSE_ID: approvalId };
    const releaseRepoRoot = join(fixture.temporaryRoot, "release-repo");
    mkdirSync(releaseRepoRoot, { recursive: true });
    const developmentReport = verifyLive2dNativeSdk({ env, repoRoot: releaseRepoRoot });
    expect(developmentReport.ok).toBe(true);

    writeFixtureFile(
      releaseRepoRoot,
      ["config", "live2d-release-trust.json"],
      JSON.stringify({
        schemaVersion: 1,
        sdkFingerprintSha256: "0".repeat(64),
        publicationLicenseIdSha256: sha256(approvalId)
      })
    );
    commitReleaseTrust(releaseRepoRoot);
    expect(
      verifyLive2dNativeSdk({ release: true, env, repoRoot: releaseRepoRoot }).errors.join(" ")
    ).toMatch(/SDK fingerprint does not match/u);

    writeFixtureFile(
      releaseRepoRoot,
      ["config", "live2d-release-trust.json"],
      JSON.stringify({
        schemaVersion: 1,
        sdkFingerprintSha256: developmentReport.fingerprint,
        publicationLicenseIdSha256: sha256("different-approval")
      })
    );
    commitReleaseTrust(releaseRepoRoot, { amend: true });
    expect(
      verifyLive2dNativeSdk({ release: true, env, repoRoot: releaseRepoRoot }).errors.join(" ")
    ).toMatch(/publication approval reference does not match/u);
  });

  test("release verification ignores inherited Git common-directory redirection", () => {
    const fixture = createSdkFixture();
    const approvalId = "PUB-APPROVED-48291";
    const env = { ...acceptedEnv(fixture.packageRoot), MLC_LIVE2D_PUBLICATION_LICENSE_ID: approvalId };
    const releaseRepoRoot = join(fixture.temporaryRoot, "release-repo");
    const redirectedRepoRoot = join(fixture.temporaryRoot, "redirected-repo");
    mkdirSync(releaseRepoRoot, { recursive: true });
    mkdirSync(redirectedRepoRoot, { recursive: true });
    const developmentReport = verifyLive2dNativeSdk({ env, repoRoot: releaseRepoRoot });
    expect(developmentReport.ok).toBe(true);

    const approvedManifest = JSON.stringify({
      schemaVersion: 1,
      sdkFingerprintSha256: developmentReport.fingerprint,
      publicationLicenseIdSha256: sha256(approvalId)
    });
    writeFixtureFile(
      releaseRepoRoot,
      ["config", "live2d-release-trust.json"],
      JSON.stringify({
        schemaVersion: 1,
        sdkFingerprintSha256: "0".repeat(64),
        publicationLicenseIdSha256: sha256(approvalId)
      })
    );
    commitReleaseTrust(releaseRepoRoot);
    writeFixtureFile(releaseRepoRoot, ["config", "live2d-release-trust.json"], approvedManifest);

    writeFixtureFile(redirectedRepoRoot, ["config", "live2d-release-trust.json"], approvedManifest);
    commitReleaseTrust(redirectedRepoRoot);

    const previousCommonDirectory = process.env.GIT_COMMON_DIR;
    try {
      process.env.GIT_COMMON_DIR = join(redirectedRepoRoot, ".git");
      const report = verifyLive2dNativeSdk({ release: true, env, repoRoot: releaseRepoRoot });
      expect(report.ok).toBe(false);
      expect(report.errors.join(" ")).toMatch(/exactly match.*Git HEAD/u);
    } finally {
      if (previousCommonDirectory === undefined) {
        delete process.env.GIT_COMMON_DIR;
      } else {
        process.env.GIT_COMMON_DIR = previousCommonDirectory;
      }
    }
  });

  test("release Git environment removes repository selectors without case sensitivity", () => {
    const environment = createLive2dTrustedGitEnvironment(
      {
        PATH: "/trusted/bin",
        GIT_COMMON_DIR: "/attacker/uppercase",
        Git_Dir: "/attacker/mixed-case",
        git_object_directory: "/attacker/lowercase",
        DEVELOPER_DIR: "/attacker/toolchain"
      },
      "linux"
    );

    expect(environment.PATH).toBe("/trusted/bin");
    expect(environment.GIT_COMMON_DIR).toBeUndefined();
    expect(environment.Git_Dir).toBeUndefined();
    expect(environment.git_object_directory).toBeUndefined();
    expect(environment.DEVELOPER_DIR).toBeUndefined();
    expect(environment.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(environment.GIT_CONFIG_GLOBAL).toBe("/dev/null");
    expect(environment.GIT_NO_REPLACE_OBJECTS).toBe("1");
  });

  test("JSON output contains deterministic required-artifact fingerprints and Framework commit", () => {
    const commit = "a".repeat(40);
    const fixture = createSdkFixture({ frameworkCommit: commit });
    const result = spawnSync(process.execPath, [cliPath, "--json", `--sdk-root=${fixture.packageRoot}`], {
      cwd: repoRoot,
      env: acceptedEnv("/ignored/environment/root"),
      encoding: "utf8"
    });

    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBe(true);
    expect(report.frameworkGitCommit).toBe(commit);
    expect(report.fingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(report.requiredArtifacts).toContainEqual(
      expect.objectContaining({
        id: "coreHeader",
        size: Buffer.byteLength(coreHeaderFixture),
        sha256: sha256(coreHeaderFixture),
        format: "source"
      })
    );
    expect(report.requiredArtifacts).toContainEqual(
      expect.objectContaining({
        id: "android-arm64-v8a",
        format: "ar-elf",
        architecture: "arm64-v8a",
        coreSymbolVerified: true
      })
    );
    expect(result.stdout).not.toContain(fixture.packageRoot);
  });

  test("CLI rejects unknown flags with exit code 1 and does not echo sensitive values", () => {
    const fixture = createSdkFixture();
    const approvalId = "PUB-SECRET-998877";
    const result = spawnSync(
      process.execPath,
      [cliPath, "--json", `--sdk-root=${fixture.packageRoot}`, `--unknown=${approvalId}`],
      {
        cwd: repoRoot,
        env: { ...acceptedEnv(fixture.packageRoot), MLC_LIVE2D_PUBLICATION_LICENSE_ID: approvalId },
        encoding: "utf8"
      }
    );

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).errors).toContain("Unknown command-line flag.");
    expect(result.stdout).not.toContain(fixture.packageRoot);
    expect(result.stdout).not.toContain(approvalId);
  });

  test("argument parsing gives --sdk-root precedence without accepting positional values", () => {
    expect(() => parseLive2dNativeSdkArgs(["--json", "--release", "/tmp/sdk"])).toThrowError(
      "Unknown command-line flag."
    );
    expect(parseLive2dNativeSdkArgs(["--sdk-root=/tmp/sdk"])).toEqual({
      json: false,
      release: false,
      sdkRoot: "/tmp/sdk"
    });
  });

  test("package.json exposes development and release verification commands", () => {
    const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    expect(packageJson.scripts["verify:live2d-native-sdk"]).toBe("node scripts/verify-live2d-native-sdk.mjs");
    expect(packageJson.scripts["verify:live2d-native-sdk:release"]).toBe(
      "node scripts/verify-live2d-native-sdk.mjs --release"
    );
  });
});

function createSdkFixture({
  nested = false,
  androidShared = false,
  optionalIos = false,
  frameworkCommit,
  sdkBasename = "CubismSdkForNative-test"
} = {}) {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "mlc-live2d-sdk-test-"));
  temporaryDirectories.push(temporaryRoot);
  const configuredRoot = nested ? join(temporaryRoot, "download") : join(temporaryRoot, sdkBasename);
  const packageRoot = nested ? join(configuredRoot, sdkBasename) : configuredRoot;

  writeFixtureFile(packageRoot, ["Core", "include", "Live2DCubismCore.h"], coreHeaderFixture);
  writeFixtureFile(packageRoot, ["Framework", "CMakeLists.txt"], "add_library(Framework STATIC)\n../Core/include\n");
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
    ["Core", "lib", "android", "x86", "libLive2DCubismCore.a"],
    createCoreArchive("elf", "x86")
  );
  writeFixtureFile(
    packageRoot,
    ["Core", "lib", "android", "x86_64", "libLive2DCubismCore.so"],
    createElfObject("x86_64")
  );

  if (androidShared) {
    writeFixtureFile(
      packageRoot,
      ["Core", "dll", "android", "arm64-v8a", "libLive2DCubismCore.so"],
      createElfObject("arm64-v8a")
    );
  } else {
    writeFixtureFile(
      packageRoot,
      ["Core", "lib", "android", "arm64-v8a", "libLive2DCubismCore.a"],
      createCoreArchive("elf", "arm64-v8a")
    );
  }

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

  if (optionalIos) {
    writeFixtureFile(
      packageRoot,
      ["Core", "lib", "ios", "Release-iphonesimulator-x86_64", "libLive2DCubismCore.a"],
      createCoreArchive("mach-o", "x86_64")
    );
  }
  if (frameworkCommit) {
    writeFixtureFile(packageRoot, ["Framework", ".git", "HEAD"], "ref: refs/heads/main\n");
    writeFixtureFile(packageRoot, ["Framework", ".git", "refs", "heads", "main"], `${frameworkCommit}\n`);
  }

  return { temporaryRoot, configuredRoot, packageRoot };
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

function commitReleaseTrust(repositoryRoot, { amend = false } = {}) {
  if (!amend) {
    runGit(repositoryRoot, ["init", "--quiet", "--initial-branch=main"]);
    runGit(repositoryRoot, ["config", "user.name", "MobileLiveCaster Test"]);
    runGit(repositoryRoot, ["config", "user.email", "mobile-live-caster-test@example.invalid"]);
  }
  runGit(repositoryRoot, ["add", "config/live2d-release-trust.json"]);
  runGit(
    repositoryRoot,
    amend
      ? ["-c", "commit.gpgsign=false", "commit", "--quiet", "--amend", "--no-edit"]
      : ["-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Pin Live2D release trust"]
  );
}

function runGit(repositoryRoot, arguments_) {
  const result = spawnSync("git", arguments_, {
    cwd: repositoryRoot,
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

function createCoreArchive(format, architecture, includeSymbol = true) {
  const object = format === "elf"
    ? createElfObject(architecture, includeSymbol)
    : createMachObject(architecture, includeSymbol);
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

function createElfObject(architecture, includeSymbol = true) {
  const machine = { "arm64-v8a": 183, x86: 3, x86_64: 62 }[architecture];
  const header = Buffer.alloc(64);
  header.set([0x7f, 0x45, 0x4c, 0x46]);
  header[4] = architecture === "x86" ? 1 : 2;
  header[5] = 1;
  header[6] = 1;
  header.writeUInt16LE(1, 16);
  header.writeUInt16LE(machine, 18);
  return Buffer.concat([header, Buffer.from(includeSymbol ? "\0csmGetVersion\0" : "\0no_core_symbol\0")]);
}

function createMachObject(architecture, includeSymbol = true) {
  const cpuType = { arm64: 0x0100000c, x86_64: 0x01000007 }[architecture];
  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(cpuType, 4);
  return Buffer.concat([header, Buffer.from(includeSymbol ? "\0csmGetVersion\0" : "\0no_core_symbol\0")]);
}
