// PR 5 SPEC section 7.9 (W-1 .. W-10): static wiring checks. These run on every OS (no Swift toolchain needed).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const upload = join(root, "ios", "MobileLiveCasterBroadcastUpload");
const host = join(root, "ios", "MobileLiveCaster");
const read = (...parts) => readFileSync(join(...parts), "utf8");

const HOST_SOURCES_ID = "13B07F871A680F5B00A75B9A";
const EXTENSION_SOURCES_ID = "B10000000000000000000009";
const HOST_TARGET_ID = "13B07F861A680F5B00A75B9A";

const project = read(root, "ios", "MobileLiveCaster.xcodeproj", "project.pbxproj");

// SPEC section 1: [file name, directory, in Host Sources, in Extension Sources]
const registrations = [
  ["BroadcastLayeredRigPackageContract.swift", upload, true, true],
  ["BroadcastLayeredRigPackageDigest.swift", upload, true, true],
  ["BroadcastLayeredRigSourcePayload.swift", upload, true, true],
  ["BroadcastLayeredRigPoseChannel.swift", upload, true, true],
  ["BroadcastLayeredRigMemoryPolicy.swift", upload, false, true],
  ["BroadcastLayeredRigFrameCoordinator.swift", upload, false, true],
  ["BroadcastLayeredRigSecondaryMotion.swift", upload, false, true],
  ["BroadcastLayeredRigMetalBackend.swift", upload, false, true],
  ["LiveCasterLayeredRigPackageStaging.swift", host, true, false],
  ["LiveCasterLayeredRigBroadcastHandoff.swift", host, true, false]
];

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function sourcesPhases() {
  return [...project.matchAll(/\n\t\t([0-9A-F]{24}) \/\* Sources \*\/ = \{\n\t\t\tisa = PBXSourcesBuildPhase;[\s\S]*?\n\t\t\};/g)].map(
    (match) => ({ id: match[1], text: match[0] })
  );
}

function importsOf(source) {
  return [...source.matchAll(/^\s*(?:@testable\s+)?import\s+(?:struct\s+|class\s+|enum\s+|protocol\s+|func\s+)?([A-Za-z0-9_]+)/gm)].map(
    (match) => match[1]
  );
}

function blockFor(text, startPattern) {
  const start = text.search(startPattern);
  expect(start, `block not found: ${startPattern}`).toBeGreaterThanOrEqual(0);
  const end = text.indexOf("\n\t\t};", start);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
}

describe("native iOS layered-rig wiring (static)", () => {
  // W-1
  it("registers each Swift file in exactly the intended targets", () => {
    const phases = sourcesPhases();
    expect(phases.map((phase) => phase.id).sort()).toEqual([HOST_SOURCES_ID, EXTENSION_SOURCES_ID].sort());
    for (const [name, , inHost, inExtension] of registrations) {
      const fileReferences = project.split("\n").filter((line) => line.includes(`/* ${name} */ = {isa = PBXFileReference;`));
      expect(fileReferences, `${name} PBXFileReference count`).toHaveLength(1);
      const refID = fileReferences[0].match(/^\s*([0-9A-F]{24}) /)?.[1];
      expect(refID).toBeDefined();

      const buildFiles = project.split("\n").filter((line) => line.includes(`/* ${name} in Sources */ = {isa = PBXBuildFile;`));
      expect(buildFiles, `${name} PBXBuildFile count`).toHaveLength(Number(inHost) + Number(inExtension));
      const buildIDs = buildFiles.map((line) => line.match(/^\s*([0-9A-F]{24}) /)?.[1]);
      for (const line of buildFiles) {
        expect(line).toContain(`fileRef = ${refID} /* ${name} */`);
      }
      expect(new Set(buildIDs).size).toBe(buildIDs.length);

      const membership = phases.map((phase) => ({
        id: phase.id,
        count: buildIDs.filter((buildID) => phase.text.includes(`${buildID} /* ${name} in Sources */,`)).length
      }));
      expect(membership.find((entry) => entry.id === HOST_SOURCES_ID)?.count, `${name} in Host Sources`).toBe(Number(inHost));
      expect(membership.find((entry) => entry.id === EXTENSION_SOURCES_ID)?.count, `${name} in Extension Sources`).toBe(Number(inExtension));
      expect(membership.reduce((sum, entry) => sum + entry.count, 0)).toBe(buildIDs.length);

      const groupMentions = project.split("\n").filter((line) => line.trim() === `${refID} /* ${name} */,`);
      expect(groupMentions, `${name} appears in exactly one group`).toHaveLength(1);
    }
  });

  // W-2
  it("keeps shared and host files free of UI and GPU imports", () => {
    const sharedAndHost = [
      join(upload, "BroadcastLayeredRigPackageDigest.swift"),
      join(upload, "BroadcastLayeredRigSourcePayload.swift"),
      join(upload, "BroadcastLayeredRigPoseChannel.swift"),
      join(host, "LiveCasterLayeredRigPackageStaging.swift"),
      join(host, "LiveCasterLayeredRigBroadcastHandoff.swift")
    ];
    const allowedShared = new Set(["Foundation", "CryptoKit", "Darwin"]);
    for (const path of sharedAndHost) {
      const imports = importsOf(readFileSync(path, "utf8"));
      expect(imports.length, `${path} has an import`).toBeGreaterThan(0);
      for (const name of imports) {
        expect(allowedShared.has(name), `${path} imports ${name}`).toBe(true);
      }
    }
    const allowedCoordinator = new Set(["Foundation", "CoreGraphics", "Dispatch"]);
    for (const name of ["BroadcastLayeredRigMemoryPolicy.swift", "BroadcastLayeredRigFrameCoordinator.swift"]) {
      const imports = importsOf(read(upload, name));
      expect(imports.length, `${name} has an import`).toBeGreaterThan(0);
      for (const imported of imports) {
        expect(allowedCoordinator.has(imported), `${name} imports ${imported}`).toBe(true);
      }
    }
  });

  // W-3
  it("draws layered-rig through the compositor switch", () => {
    const sampleHandler = read(upload, "SampleHandler.swift");
    expect(sampleHandler).toContain('case "layered-rig":');
    expect(sampleHandler).not.toContain("BroadcastLayeredRigMetalRenderer(");
    expect(sampleHandler).not.toContain("BroadcastLayeredRigModel.load(");
  });

  // W-4
  it("tears the coordinator down on every pipeline exit", () => {
    const sampleHandler = read(upload, "SampleHandler.swift");
    expect(sampleHandler.match(/setLayeredRigMemoryPressureHandler\(nil\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(sampleHandler.match(/[Rr]ig\w*\??\.releaseResources\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  // W-5
  it("exports the sixteen layered-rig diagnostics keys", () => {
    const sampleHandler = read(upload, "SampleHandler.swift");
    const keys = [
      "layeredRigSourceCount", "layeredRigIgnoredSourceCount", "layeredRigStatus", "layeredRigFailureCode",
      "layeredRigRenderedSourceCount", "layeredRigMemoryTier", "layeredRigOutputEdge", "layeredRigRenderAttemptCount",
      "layeredRigRenderSuccessCount", "layeredRigCoalescedPoseCount", "layeredRigStaleDiscardCount",
      "layeredRigPoseAcceptedCount", "layeredRigPoseRejectedCount", "layeredRigPoseStale",
      "layeredRigInvalidPoseFieldCount", "layeredRigGeneration"
    ];
    expect(new Set(keys).size).toBe(16);
    for (const key of keys) {
      expect(sampleHandler, `string literal "${key}"`).toContain(`"${key}"`);
    }
  });

  // W-6
  it("exposes the staging API through the scene store bridge", () => {
    const bridge = read(host, "LiveCasterSceneStoreBridge.m");
    const store = read(host, "LiveCasterSceneStore.swift");
    for (const name of ["prepareLayeredRigPackage", "discardLayeredRigPackage"]) {
      expect(bridge, `${name} in bridge`).toContain(name);
      expect(store, `${name} in store`).toContain(name);
    }
    const prefixes = store.match(/reservedSceneAssetPrefixes\s*(?::[^=\n]+)?=\s*\[[\s\S]*?\]/)?.[0];
    expect(prefixes).toBeDefined();
    expect(prefixes).toContain('"layered-rig-"');
  });

  // W-7
  it("routes scene updates through the handoff split", () => {
    const bridge = read(host, "LiveCasterBridge.swift");
    expect(bridge).toContain("LiveCasterLayeredRigSceneHandoff.split(");
    expect(bridge).toContain("decideUpdate(");
    const constants = bridge.search(/constantsToExport\s*\(/);
    expect(constants, "constantsToExport is defined").toBeGreaterThanOrEqual(0);
    expect(bridge.slice(constants)).toMatch(/"layeredRigEnabled"/);
  });

  // W-8
  it("ships the feature flag disabled by default", () => {
    const plist = read(host, "Info.plist");
    expect(plist).toMatch(
      /<key>LiveCasterLayeredRigEnabled<\/key>\s*<string>\$\(LIVECASTER_LAYERED_RIG_ENABLED\)<\/string>/
    );
    const target = blockFor(project, new RegExp(`\\n\\t\\t${HOST_TARGET_ID} /\\* MobileLiveCaster \\*/ = \\{\\n\\t\\t\\tisa = PBXNativeTarget;`));
    const listID = target.match(/buildConfigurationList = ([0-9A-F]{24}) /)?.[1];
    expect(listID).toBeDefined();
    const list = blockFor(project, new RegExp(`\\n\\t\\t${listID} /\\* Build configuration list for PBXNativeTarget "MobileLiveCaster" \\*/ = \\{`));
    const configIDs = [...list.matchAll(/\n\t\t\t\t([0-9A-F]{24}) \/\* [A-Za-z]+ \*\/,/g)].map((match) => match[1]);
    expect(configIDs.length).toBeGreaterThanOrEqual(2);
    for (const configID of configIDs) {
      const config = blockFor(project, new RegExp(`\\n\\t\\t${escapeRegExp(configID)} /\\* [A-Za-z]+ \\*/ = \\{\\n\\t\\t\\tisa = XCBuildConfiguration;`));
      expect(config, `configuration ${configID}`).toMatch(/\bLIVECASTER_LAYERED_RIG_ENABLED = NO;/);
      expect(config).not.toMatch(/\bLIVECASTER_LAYERED_RIG_ENABLED = YES;/);
    }
  });

  // W-9
  it("runs the layered-rig suites in iOS CI", () => {
    const workflow = read(root, ".github", "workflows", "ios-native.yml");
    const command = workflow.match(/- name: Run iOS Swift behavioral tests\n\s+run: ([^\n]+)/)?.[1];
    expect(command).toBeDefined();
    const files = command?.split(/\s+/) ?? [];
    for (const name of [
      "native-ios-layered-rig-shared-contract.test.mjs",
      "native-ios-layered-rig-host-staging.test.mjs",
      "native-ios-layered-rig-coordinator.test.mjs",
      "native-ios-layered-rig-metal-backend.test.mjs",
      "native-ios-layered-rig-wiring.test.mjs",
      "native-ios-layered-rig-renderer.test.mjs"
    ]) {
      expect(files, name).toContain(`scripts/${name}`);
    }
  });

  // W-10
  it("adds resizeOutput without removing renderer API", () => {
    const renderer = read(upload, "BroadcastLayeredRigMetalRenderer.swift");
    expect(renderer).toContain("func resizeOutput(width: Int, height: Int) throws");
    for (const declaration of [
      "init(device: MTLDevice, decodePNG: @escaping (Data) -> CGImage? = BroadcastLayeredRigModel.decodePNG) throws",
      "func load(directory: URL, width: Int = 384, height: Int = 384) throws",
      "func release()",
      "func render(pose: BroadcastLayeredRigPose = .neutral, seconds: Double = 0) throws -> BroadcastLayeredRigFrame?",
      "static let shaderSource"
    ]) {
      expect(renderer, declaration).toContain(declaration);
    }
  });
});
