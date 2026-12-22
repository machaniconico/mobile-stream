import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hasSwiftToolchain = process.platform === "darwin"
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;
const sources = ["PackageContract", "Pose", "SecondaryMotion", "Model", "MetalRenderer"].map((part) => `BroadcastLayeredRig${part}.swift`);
const upload = join(root, "ios", "MobileLiveCasterBroadcastUpload");
const harness = join(root, "scripts", "fixtures", "native-ios-layered-rig", "main.swift");
const testName = "scripts/native-ios-layered-rig-renderer.test.mjs";

describe("native iOS layered-rig renderer", () => {
  it("registers the Swift files in the extension target and runs this suite in iOS CI", () => {
    const project = readFileSync(join(root, "ios", "MobileLiveCaster.xcodeproj", "project.pbxproj"), "utf8");
    const group = project.match(/B10000000000000000000006 \/\* MobileLiveCasterBroadcastUpload \*\/ = \{[\s\S]*?\n\t\t\};/)?.[0];
    const hostSources = project.match(/13B07F871A680F5B00A75B9A \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/)?.[0];
    const extensionSources = project.match(/B10000000000000000000009 \/\* Sources \*\/ = \{[\s\S]*?\n\t\t\};/)?.[0];
    for (const name of sources) {
      const buildFile = project.split("\n").find((line) => line.includes(`/* ${name} in Sources */ = {isa = PBXBuildFile;`));
      const buildID = buildFile?.match(/^\s*([A-F0-9]{24}) /)?.[1];
      const refID = buildFile?.match(/fileRef = ([A-F0-9]{24}) /)?.[1];
      expect(buildID).toBeDefined();
      expect(refID).toBeDefined();
      expect(project).toContain(`${refID} /* ${name} */ = {isa = PBXFileReference;`);
      expect(group).toContain(`${refID} /* ${name} */,`);
      expect(extensionSources).toContain(`${buildID} /* ${name} in Sources */,`);
      if (name === "BroadcastLayeredRigPackageContract.swift") {
        expect(hostSources).toContain(`/* ${name} in Sources */,`);
      } else {
        expect(hostSources).not.toContain(name);
      }
      expect(readFileSync(join(upload, name), "utf8")).not.toMatch(/^\s*import UIKit\b/m);
    }

    const workflow = readFileSync(join(root, ".github", "workflows", "ios-native.yml"), "utf8");
    const behavioralCommand = workflow.match(/- name: Run iOS Swift behavioral tests\n\s+run: ([^\n]+)/)?.[1];
    expect(behavioralCommand?.split(/\s+/)).toContain(testName);
  });

  it("preserves the original static Metal shader source byte for byte", () => {
    const renderer = readFileSync(join(upload, "BroadcastLayeredRigMetalRenderer.swift"), "utf8");
    const source = renderer.match(/static let shaderSource = """\n([\s\S]+?)\n    """/)?.[1];
    expect(source).toBeDefined();
    expect(createHash("sha256").update(source).digest("hex"))
      .toBe("1988dac43c382cd174aa740ebfaf35676527695166fd1197848053d2faea7b44");
  });

});

describe.skipIf(!hasSwiftToolchain)("native iOS layered-rig renderer on macOS", () => {
  it("compiles and exercises pose, loading, and real Metal rendering", () => {
    const directory = mkdtempSync(join(tmpdir(), "mlc-layered-rig-metal-"));
    try {
      const executable = join(directory, "layered-rig-test");
      const options = { encoding: "utf8", timeout: 90_000 };
      const sdk = execFileSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], options).trim();
      execFileSync("xcrun", [
        "--sdk", "macosx", "swiftc", "-sdk", sdk, "-module-cache-path", join(directory, "modules"),
        ...sources.map((name) => join(upload, name)), harness, "-o", executable
      ], options);
      expect(execFileSync(executable, [directory], options)).toContain("layered-rig-metal-ok");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 190_000);
});
