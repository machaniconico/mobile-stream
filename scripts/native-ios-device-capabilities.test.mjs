import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const sdkPath = (sdk) => {
  if (process.platform !== "darwin") return "";
  const result = spawnSync("xcrun", ["--sdk", sdk, "--show-sdk-path"], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
};
const iosSimulatorSdk = sdkPath("iphonesimulator");
const iosDeviceSdk = sdkPath("iphoneos");
const macosSdk = sdkPath("macosx");

const CAPABILITIES_PATH = "ios/MobileLiveCaster/LiveCasterDeviceCapabilities.swift";
const capabilitiesSource = () => readFileSync(CAPABILITIES_PATH, "utf8");
const bridgeSource = () => readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
const externSource = () => readFileSync("ios/MobileLiveCaster/LiveCasterNativeBridge.m", "utf8");
const projectSource = () => readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

const harnessSource = `
import Foundation

func payload(
    memory: Bool = true,
    cores: Int = 6,
    lowPower: Bool = false,
    thermal: ProcessInfo.ThermalState = .nominal
) -> [String: Any] {
    if memory {
        return LiveCasterDeviceCapabilities.payload(
            physicalMemoryBytes: 6_000_000_000,
            activeProcessorCount: cores,
            osMajorVersion: 18,
            lowPowerModeEnabled: lowPower,
            thermalState: thermal,
            nowMillis: 1_720_000_000_000
        )
    }
    return LiveCasterDeviceCapabilities.payload(
        physicalMemoryBytes: 0,
        activeProcessorCount: cores,
        osMajorVersion: 18,
        lowPowerModeEnabled: lowPower,
        thermalState: thermal,
        nowMillis: 1_720_000_000_000
    )
}

func integer(_ value: [String: Any], _ key: String) -> Int64 {
    guard let number = value[key] as? NSNumber else {
        preconditionFailure("expected a number for \\(key)")
    }
    return number.int64Value
}

switch CommandLine.arguments[1] {
case "ID-01":
    let keys: Set<String> = [
        "schemaVersion", "platform", "sampledAt", "totalMemoryBytes", "cpuCoreCount",
        "lowRamDevice", "apiLevel", "osMajorVersion", "lowPowerMode", "thermalState"
    ]
    precondition(Set(payload().keys) == keys)

case "ID-02":
    let value = payload(lowPower: true)
    precondition(value["platform"] as? String == "ios")
    precondition(integer(value, "schemaVersion") == 1)
    precondition(integer(value, "apiLevel") == -1)
    precondition(value["lowRamDevice"] is NSNull)
    precondition(integer(value, "sampledAt") == 1_720_000_000_000)
    precondition(integer(value, "totalMemoryBytes") == 6_000_000_000)
    precondition(integer(value, "cpuCoreCount") == 6)
    precondition(integer(value, "osMajorVersion") == 18)
    precondition(value["lowPowerMode"] as? Bool == true)

case "ID-03":
    let states: [(ProcessInfo.ThermalState, String)] = [
        (.nominal, "nominal"), (.fair, "fair"), (.serious, "serious"), (.critical, "critical")
    ]
    for (state, name) in states {
        precondition(payload(thermal: state)["thermalState"] as? String == name)
    }

case "ID-04":
    precondition(integer(payload(memory: false), "totalMemoryBytes") == -1)
    precondition(integer(payload(cores: 0), "cpuCoreCount") == -1)
    precondition(integer(payload(cores: -1), "cpuCoreCount") == -1)

default:
    preconditionFailure("unknown case")
}
`;

describe("iOS device capabilities harness", () => {
  let temporaryDirectory = "";
  let executable = "";
  let compile;

  beforeAll(() => {
    if (!macosSdk) return;
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-device-capabilities-"));
    const harness = join(temporaryDirectory, "main.swift");
    executable = join(temporaryDirectory, "device-capabilities-test");
    writeFileSync(harness, harnessSource, "utf8");
    compile = spawnSync(
      "xcrun",
      ["--sdk", "macosx", "swiftc", "-sdk", macosSdk, resolve(CAPABILITIES_PATH), harness, "-o", executable],
      { encoding: "utf8" }
    );
  }, 180_000);

  afterAll(() => {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  const run = (id) => {
    expect(compile.status, compile.stderr || compile.stdout).toBe(0);
    const execute = spawnSync(executable, [id], { encoding: "utf8" });
    expect(execute.status, execute.stderr || execute.stdout).toBe(0);
  };

  it.skipIf(!macosSdk)("ID-01 emits exactly the ten contract keys", () => run("ID-01"));
  it.skipIf(!macosSdk)("ID-02 identifies iOS with no Android-only values", () => run("ID-02"));
  it.skipIf(!macosSdk)("ID-03 maps the four thermal states", () => run("ID-03"));
  it.skipIf(!macosSdk)("ID-04 reports invalid memory and core counts as -1", () => run("ID-04"));

  it.skipIf(!iosSimulatorSdk || !iosDeviceSdk)(
    "ID-05 type-checks for iOS 15.1 simulator and device",
    () => {
      const simulatorArchitecture = process.arch === "arm64" ? "arm64" : "x86_64";
      const targets = [
        { sdk: "iphonesimulator", path: iosSimulatorSdk, triple: `${simulatorArchitecture}-apple-ios15.1-simulator` },
        { sdk: "iphoneos", path: iosDeviceSdk, triple: "arm64-apple-ios15.1" }
      ];
      for (const target of targets) {
        const result = spawnSync(
          "xcrun",
          [
            "--sdk", target.sdk, "swiftc", "-typecheck", "-sdk", target.path, "-target", target.triple,
            resolve(CAPABILITIES_PATH)
          ],
          { encoding: "utf8" }
        );
        expect(result.status, `${target.sdk}: ${result.stderr || result.stdout}`).toBe(0);
      }
    },
    180_000
  );
});

const occurrences = (text, needle) => text.split(needle).length - 1;

/** The bridge method added for capabilities, up to the next exported method. */
const addedBridgeSection = () => {
  const bridge = bridgeSource();
  const start = bridge.indexOf("func getDeviceCapabilities(");
  expect(start).toBeGreaterThanOrEqual(0);
  const end = bridge.indexOf("@objc", start);
  return bridge.slice(start, end < 0 ? bridge.length : end);
};

describe("iOS native device capabilities wiring", () => {
  it("IWD-01 exports the method to React Native", () => {
    expect(externSource()).toContain("RCT_EXTERN_METHOD(getDeviceCapabilities:");
  });

  it("IWD-02 places the method before inspectEncoder and off the state queue", () => {
    const bridge = bridgeSource();
    const capabilities = bridge.indexOf("func getDeviceCapabilities(");
    expect(capabilities).toBeGreaterThanOrEqual(0);
    expect(bridge.indexOf("func inspectEncoder(")).toBeGreaterThan(capabilities);
    expect(addedBridgeSection()).not.toContain("stateQueue");
  });

  it("IWD-03 never reads device identifiers", () => {
    for (const text of [capabilitiesSource(), addedBridgeSection()]) {
      for (const forbidden of [
        "identifierForVendor",
        "utsname",
        "hw.machine",
        "UIDevice.current.name",
        "UIDevice.current.model"
      ]) {
        expect(text).not.toContain(forbidden);
      }
    }
  });

  it("IWD-04 adds the file to exactly one target", () => {
    const project = projectSource();
    // One target is one PBXBuildFile entry plus its reference in that target's Sources phase.
    expect(
      project.match(/LiveCasterDeviceCapabilities\.swift in Sources \*\/ = \{isa = PBXBuildFile/g)
    ).toHaveLength(1);
    expect(occurrences(project, "LiveCasterDeviceCapabilities.swift in Sources")).toBe(2);
  });

  it("IWD-05 exports the initial diagnosis latch and places it before inspectEncoder", () => {
    expect(externSource()).toContain("RCT_EXTERN_METHOD(claimInitialQualityDiagnosis:");
    const bridge = bridgeSource();
    const claim = bridge.indexOf("func claimInitialQualityDiagnosis(");
    expect(claim).toBeGreaterThanOrEqual(0);
    expect(bridge.indexOf("func inspectEncoder(")).toBeGreaterThan(claim);
  });
});
