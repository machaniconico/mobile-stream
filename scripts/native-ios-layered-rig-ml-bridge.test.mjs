import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, it } from "vitest";
import { normalizeMobileNativePriorResponse } from "../src/mobile/mobileLayeredRigMlSegmentationBridge";

const ios = fileURLToPath(new URL("../ios/", import.meta.url));
const bridgeName = "LiveCasterLayeredRigMlSegmentationBridge.swift";
const source = join(ios, "MobileLiveCaster", bridgeName);
const swiftToolchainCheck = process.platform === "darwin"
  ? spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"])
  : spawnSync("swiftc", ["--version"]);
const hasSwiftToolchain = swiftToolchainCheck.status === 0;

const manifest = {
  version: "1", modelId: "foreground-v1.2", sha256: "a".repeat(64), maxBytes: 15 * 1024 * 1024,
  inputWidth: 1024, inputHeight: 1024, preprocessingVersion: "rgba-v1", labelSchemaVersion: "layers-v1",
  deliverySource: "on-demand-asset-pack", platform: "ios", format: "coreml-mlpackage",
  computeUnits: "cpuAndNeuralEngine", minOsVersion: "17.2.1"
};
const request = { width: 2, height: 1, nativeImageHandle: "picked-image", timeoutMs: 5000, manifest };

const harness = `
import Foundation

typealias Bridge = LiveCasterLayeredRigMlSegmentationBridge

struct MockRunner: LiveCasterLayeredRigMlModelRunner {
    let mode: String

    func predict(_ request: Bridge.Request) throws -> Bridge.Prior {
        if mode == "runner-error" {
            throw NSError(domain: "private runner details", code: 123)
        }
        if mode == "rgba" {
            precondition(request.rgbaBase64 == "AQIDBAUGBwg=" && request.nativeImageHandle == nil)
            return Bridge.Prior(space: .canvas, width: 768, height: 768,
                                foregroundProbBase64: Data(repeating: 1, count: 768 * 768),
                                partLabelsBase64: nil, inferenceMs: 3, peakMemoryDeltaBytes: nil)
        }
        precondition(request.width == 2 && request.height == 1 && request.nativeImageHandle == "picked-image")
        precondition(request.operationGeneration == 7 && request.timeoutMs == 5000)
        precondition(request.manifest.modelId == "foreground-v1.2" && request.manifest.computeUnits == "cpuAndNeuralEngine")
        return Bridge.Prior(space: .source, width: 2, height: 1, foregroundProbBase64: Data([0, 255]),
                            partLabelsBase64: mode == "invalid-prior" ? Data([21, 255]) : Data([1, 255]),
                            inferenceMs: 1.25, peakMemoryDeltaBytes: 1024)
    }
}

let mode = CommandLine.arguments[1]
let bridge = Bridge(runner: mode == "default" ? nil : MockRunner(mode: mode))
let input = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
do {
    print(try bridge.predictForegroundPrior(input))
} catch let failure as Bridge.Failure {
    print(failure.rawValue)
}
`;

describe.skipIf(!hasSwiftToolchain)("native iOS layered-rig ML bridge", () => {
  let scratch;
  let executable;

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), "layered-rig-ml-ios-"));
    const main = join(scratch, "main.swift");
    executable = join(scratch, "bridge-harness");
    writeFileSync(main, harness);
    const [compiler, ...args] = process.platform === "darwin" ? ["xcrun", "--sdk", "macosx", "swiftc"] : ["swiftc"];
    const compile = spawnSync(compiler, [...args, "-module-cache-path", join(scratch, "modules"), source, main, "-o", executable], {
      encoding: "utf8", timeout: 60_000
    });
    assert.equal(compile.status, 0, `swiftc failed: ${compile.error ?? compile.stderr}`);
  }, 65_000);

  afterAll(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  function predict(input, mode = "default") {
    const result = spawnSync(executable, [mode], {
      input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", timeout: 5_000
    });
    assert.equal(result.status, 0, `Swift harness failed: ${result.error ?? result.stderr}`);
    return result.stdout.trim();
  }

  it("rejects valid input with the fixed default runner code", () => {
    assert.equal(predict(request), "ml_model_not_provisioned");
    assert.equal(predict({ ...request, width: 4096, height: 2048, timeoutMs: 60_000 }), "ml_model_not_provisioned");
  });

  it("rejects malformed requests before reaching the default runner", () => {
    const invalid = [
      "{", [], { ...request, width: true }, { ...request, width: 1.25 }, { ...request, width: 4097 },
      { ...request, height: 0 }, { ...request, width: 4096, height: 2049 },
      { ...request, timeoutMs: 0 }, { ...request, timeoutMs: 60_001 }, { ...request, timeoutMs: "5000" },
      { ...request, nativeImageHandle: undefined }, { ...request, nativeImageHandle: " ", rgbaBase64: "" },
      { ...request, nativeImageHandle: null, rgbaBase64: "AQIDBAUGBwg=" }, { ...request, rgbaBase64: [] },
      { ...request, manifest: [] }
    ];
    for (const input of invalid) assert.equal(predict(input), "ml_invalid_request", JSON.stringify(input));
  });

  it("rejects invalid Core ML manifests and platform options", () => {
    const invalid = [
      { platform: "android" }, { format: "onnx-ort-mobile" }, { sha256: "A".repeat(64) },
      { sha256: "a".repeat(64) + "\n" }, { maxBytes: manifest.maxBytes + 1 }, { maxBytes: true },
      { modelId: "x..y" }, { modelId: "x/y" }, { modelId: "x".repeat(65) }, { inputWidth: 1025 },
      { inputHeight: 2.5 }, { version: "bad\u0085version" }, { preprocessingVersion: "" },
      { labelSchemaVersion: " " }, { deliverySource: "file" }, { computeUnits: "gpu" },
      { computeUnits: null }, { minOsVersion: "17.2\n" }, { minOsVersion: 17 }, { minOsVersion: "17" }
    ];
    for (const fields of invalid) {
      assert.equal(predict({ ...request, manifest: { ...manifest, ...fields } }), "ml_invalid_request", JSON.stringify(fields));
    }
  });

  it("returns a source prior that the mobile JS contract normalizes", () => {
    const output = JSON.parse(predict({ ...request, operationGeneration: 7 }, "mock"));
    assert.deepEqual(normalizeMobileNativePriorResponse(output, 2, 1), {
      prior: { coordinateSpace: "source", width: 2, height: 1, foregroundProb: Uint8Array.of(0, 255), partLabels: Uint8Array.of(1, 255) },
      backend: "ios-coreml", inferenceMs: 1.25, peakMemoryDeltaBytes: 1024
    });
  });

  it("accepts RGBA input and omits absent optional response fields", () => {
    const output = JSON.parse(predict({
      ...request, nativeImageHandle: undefined, rgbaBase64: "AQIDBAUGBwg=",
      manifest: { ...manifest, computeUnits: undefined, minOsVersion: undefined, deliverySource: "verified-https-cache" }
    }, "rgba"));
    const result = normalizeMobileNativePriorResponse(output, 2, 1);
    assert.equal(result?.prior.coordinateSpace, "canvas");
    assert.equal(result.prior.foregroundProb.length, 768 * 768);
    assert.equal("peakMemoryDeltaBytes" in output, false);
    assert.equal("partLabelsBase64" in output, false);
  });

  it("maps runner and output failures to a fixed native error", () => {
    for (const mode of ["runner-error", "invalid-prior"]) {
      assert.equal(predict({ ...request, operationGeneration: 7 }, mode), "ml_inference_failed");
    }
  });
});

it("exports the guarded asynchronous method and compiles its helper only in the host", () => {
  const read = (...parts) => readFileSync(join(ios, ...parts), "utf8");
  const store = read("MobileLiveCaster", "LiveCasterSceneStore.swift");
  const extern = read("MobileLiveCaster", "LiveCasterSceneStoreBridge.m");
  const project = read("MobileLiveCaster.xcodeproj", "project.pbxproj");
  const method = store.split("@objc(predictLayeredRigForegroundPrior:resolver:rejecter:)")[1]?.split("private func")[0];
  assert.ok(method);
  assert.match(method, /\)\s*\{\s*guard LiveCasterLayeredRigFeature\.isEnabled else \{\s*reject\("layered_rig_feature_disabled"/);
  assert.match(method, /sceneAssetIOQueue\.async(?:.|\n)*LiveCasterLayeredRigMlSegmentationBridge\(\)\.predictForegroundPrior\(requestJson\)/);
  assert.match(extern, /RCT_EXTERN_METHOD\(predictLayeredRigForegroundPrior:\(NSString \*\)requestJson\s+resolver:\(RCTPromiseResolveBlock\)resolve\s+rejecter:\(RCTPromiseRejectBlock\)reject\)/);

  const hostPhase = project.match(/13B07F871A680F5B00A75B9A \/\* Sources \*\/ = \{([^}]+)\}/)?.[1];
  const extensionPhase = project.match(/B10000000000000000000009 \/\* Sources \*\/ = \{([^}]+)\}/)?.[1];
  assert.ok(hostPhase?.includes(`${bridgeName} in Sources`));
  assert.ok(extensionPhase);
  assert.ok(!extensionPhase.includes(bridgeName));
  assert.equal(project.match(/LIVECASTER_LAYERED_RIG_ENABLED = NO;/g)?.length, 2);
  assert.ok(!project.includes("LIVECASTER_LAYERED_RIG_ENABLED = YES;"));
});
