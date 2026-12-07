import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./verify-live2d-sdk-not-committed.mjs", import.meta.url));
const reportPath = ".artifacts/guard-report.json";
const proprietaryHeader = `// Live2D ${"Proprietary Software License"}\n`;
const openHeader = `// Live2D ${"Open Software License"}\n`;

describe("Live2D SDK commit guard", () => {
  let repo;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "live2d-sdk-guard-"));
    execFileSync("git", ["init", "--quiet", "--template="], { cwd: repo });
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  function write(file, content) {
    const path = join(repo, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }

  function track(file, content = "fixture\n") {
    write(file, content);
    execFileSync("git", ["add", "--force", "--", file], { cwd: repo });
  }

  function runCli() {
    return spawnSync(process.execPath, [script, `--report-json=${reportPath}`], { cwd: repo, encoding: "utf8" });
  }

  function run() {
    const cli = runCli();
    return { cli, report: JSON.parse(readFileSync(join(repo, reportPath), "utf8")) };
  }

  it("reports the rule for each tracked SDK path and each license marker", () => {
    const cases = [
      [".artifacts/report.txt", "tracked-artifacts"],
      ["native/ライブラリ/LIBLIVE2DCUBISMCORE.a", "cubism-core-basename"],
      ["native/libLive2DCubismCore_x86.so", "cubism-core-basename"],
      ["vendor/Live2DCubismCore.h", "cubism-core-basename"],
      ["vendor/cubismsdkfornative-5/include/version.h", "cubism-sdk-directory"],
      ["vendor/CubismNativeFramework/Utils.cpp", "cubism-sdk-directory"],
      ["vendor/Cubism5/core/NOTICE", "cubism-sdk-directory"],
      ["vendor/Live2DCubismCore.xcframework/ios/Info.plist", "cubism-sdk-directory"],
      ["vendor/Live2DCubismCore.framework/Resources/Info.plist", "cubism-sdk-directory"],
      ["src/domain/__fixtures__/モデル\t資料\n2.MOC3", "cubism-model-asset"],
      ...["model", "physics", "exp", "motion", "pose", "cdi", "userdata"].map((kind) =>
        [`models/sample.${kind}3.json`, "cubism-model-asset"]),
      ["vendor/utils.cpp", "cubism-license-header", proprietaryHeader],
      ["vendor/LICENSE", "cubism-license-header", openHeader]
    ];
    for (const [file, , content] of cases) track(file, content);
    track(".artifacts/sample.moc3", openHeader);

    const { cli, report } = run();

    expect(cli.status).toBe(1);
    const expected = [
      ...cases.map(([file, ruleId]) => ({ file, ruleId })),
      ...["tracked-artifacts", "cubism-model-asset", "cubism-license-header"].map((ruleId) =>
        ({ file: ".artifacts/sample.moc3", ruleId }))
    ];
    expect(report).toMatchObject({ status: "failed", findingCount: expected.length });
    expect(report.findings).toHaveLength(expected.length);
    expect(report.findings).toEqual(expect.arrayContaining(expected));
    for (const { file, ruleId } of expected) {
      expect(cli.stderr).toContain(`${JSON.stringify(file)}: ${ruleId}`);
    }
  });

  it("allows integration files, synthetic fixtures, and untracked SDK material", () => {
    const legitimateFiles = [
      "android/app/src/main/cpp/Live2DNativeSdkProbe.cpp",
      "android/app/src/main/java/Live2DModelPackage.kt",
      "ios/MobileLiveCaster/LiveCasterLive2DModelPackage.swift",
      "src/domain/live2dRuntime.ts",
      "src/domain/__fixtures__/live2d-pose-contract.json",
      "scripts/configure-live2d-native-sdk.mjs",
      "scripts/configure-live2d-native-sdk.test.mjs",
      "docs/LIVE2D_NATIVE_INTEGRATION.md",
      "src/Live2DCubismCoreAdapter.cpp",
      "src/CubismIntegration/helpers/Core/main.cpp",
      "src/CubismNativeFrameworkAdapter/main.cpp",
      "docs/CubismSdkForNative-notes.md"
    ];
    for (const file of legitimateFiles) track(file, "Live2D Cubism SDK integration\n");
    track("config/live2d-release-trust.json", JSON.stringify({ sdkFingerprint: "a".repeat(64) }));
    track("src/domain/live2dModel.test.ts", 'const fixture = \'{"FileReferences":{"Moc":"sample.moc3"}}\';\n');
    write(".artifacts/CubismSdkForNative/Core/libLive2DCubismCore.a", proprietaryHeader);
    write("untracked.cpp", openHeader);

    const { cli, report } = run();

    expect(cli.status).toBe(0);
    expect(report).toMatchObject({ status: "passed", trackedFileCount: legitimateFiles.length + 2, findings: [] });
  });

  it("checks staged text smaller than 1 MB and skips binary blobs", () => {
    track("binary.dat", Buffer.concat([Buffer.from(proprietaryHeader), Buffer.alloc(9_000, 0x61), Buffer.from([0])]));
    track("binary-non-utf8.dat", Buffer.concat([Buffer.from([0xff, 0]), Buffer.from(openHeader)]));
    track("at-limit.txt", openHeader.padEnd(1_000_000, "a"));
    track("under-limit.txt", openHeader.padEnd(999_999, "a"));
    track("staged.cpp", proprietaryHeader);
    write("staged.cpp", "clean checkout edit\n");
    track("unstaged.cpp");
    write("unstaged.cpp", proprietaryHeader);

    const { cli, report } = run();

    expect(cli.status).toBe(1);
    expect(report.findings).toEqual([
      { file: "staged.cpp", ruleId: "cubism-license-header" },
      { file: "under-limit.txt", ruleId: "cubism-license-header" }
    ]);
  });

  it.each([
    ["Latin-1", Buffer.from(`${openHeader.toLowerCase()}// Copyright © Société\n`, "latin1")],
    ["UTF-16LE with BOM", Buffer.from(`\ufeff${openHeader}`, "utf16le")],
    ["UTF-16LE without BOM", Buffer.from(proprietaryHeader, "utf16le")],
    ["UTF-16BE with BOM", Buffer.from(`\ufeff${proprietaryHeader}`, "utf16le").swap16()],
    ["UTF-16BE without BOM", Buffer.from(openHeader, "utf16le").swap16()]
  ])("flags a tracked %s license header", (_encoding, content) => {
    track("vendor/NOTICE", content);

    const { cli, report } = run();

    expect(cli.status).toBe(1);
    expect(report.findings).toEqual([{ file: "vendor/NOTICE", ruleId: "cubism-license-header" }]);
  });

  it("flags SDK directories tracked as submodules", () => {
    const objectFormat = execFileSync("git", ["rev-parse", "--show-object-format"], { cwd: repo, encoding: "utf8" }).trim();
    const objectId = "a".repeat(objectFormat === "sha256" ? 64 : 40);
    const sdkDirectories = ["vendor/CubismNativeFramework", "vendor/CubismSdkForNative-5", "vendor/Cubism5/Core"];
    for (const path of [...sdkDirectories, "vendor/OtherFramework"]) {
      execFileSync("git", ["update-index", "--add", "--cacheinfo", `160000,${objectId},${path}`], { cwd: repo });
    }

    const { cli, report } = run();

    expect(cli.status).toBe(1);
    expect(report.findings).toHaveLength(sdkDirectories.length);
    expect(report.findings).toEqual(expect.arrayContaining(sdkDirectories.map((file) =>
      ({ file, ruleId: "cubism-sdk-directory" }))));
  });

  it("passes an empty Git index", () => {
    const { cli, report } = run();

    expect(cli.status).toBe(0);
    expect(report).toMatchObject({ status: "passed", trackedFileCount: 0, findings: [] });
  });

  it("flags a tracked root .artifacts file and prints findings when the report cannot be written", () => {
    track(".artifacts");
    track("vendor/Live2DCubismCore.h");

    const cli = runCli();

    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain('".artifacts": tracked-artifacts');
    expect(cli.stderr).toContain('"vendor/Live2DCubismCore.h": cubism-core-basename');
    expect(cli.stderr).toContain('report directory ".artifacts" is not a directory');
    expect(readFileSync(join(repo, ".artifacts"), "utf8")).toBe("fixture\n");
  });

  it("flags a tracked root .artifacts symlink without writing the report through it", () => {
    const outside = mkdtempSync(join(tmpdir(), "live2d-sdk-guard-outside-"));
    try {
      symlinkSync(outside, join(repo, ".artifacts"));
      execFileSync("git", ["add", "--force", "--", ".artifacts"], { cwd: repo });

      const cli = runCli();

      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain('".artifacts": tracked-artifacts');
      expect(cli.stderr).toContain('report directory ".artifacts" is a symbolic link');
      expect(existsSync(join(outside, "guard-report.json"))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite a symlinked report file", () => {
    const outside = mkdtempSync(join(tmpdir(), "live2d-sdk-guard-outside-"));
    try {
      const target = join(outside, "target.json");
      writeFileSync(target, "original\n");
      mkdirSync(join(repo, ".artifacts"));
      symlinkSync(target, join(repo, reportPath));

      const cli = runCli();

      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain(`report file ${JSON.stringify(reportPath)} is a symbolic link`);
      expect(readFileSync(target, "utf8")).toBe("original\n");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
