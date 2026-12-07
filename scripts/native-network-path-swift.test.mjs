import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const sdkLookup = spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" });
const swiftSdk = sdkLookup.status === 0 ? sdkLookup.stdout.trim() : "";
const trackerSource = "ios/MobileLiveCasterBroadcastUpload/NetworkPathTracker.swift";

describe("native network path Swift tracker", () => {
  it.skipIf(!swiftSdk)("tracks signature changes, ignores bandwidth changes, and resets", () => {
    const directory = mkdtempSync(join(tmpdir(), "mlc-network-path-"));
    const main = join(directory, "main.swift");
    const executable = join(directory, "network-path-test");

    writeFileSync(
      main,
      `import Foundation

var tracker = BroadcastNetworkPathTracker()
let initial = tracker.record(BroadcastNetworkPathObservation(
    status: .available,
    transport: .wifi,
    expensive: false,
    constrained: false,
    metered: false,
    downstreamKbps: -1,
    upstreamKbps: -1,
    sampledAt: 1_000
))
precondition(initial.changeCount == 0)
precondition(initial.changedAt == 1_000)
precondition(initial.sampledAt == 1_000)

let bandwidthOnly = tracker.record(BroadcastNetworkPathObservation(
    status: .available,
    transport: .wifi,
    expensive: false,
    constrained: false,
    metered: false,
    downstreamKbps: 25_000,
    upstreamKbps: 8_000,
    sampledAt: 2_000
))
precondition(bandwidthOnly.changeCount == 0)
precondition(bandwidthOnly.changedAt == 1_000)
precondition(bandwidthOnly.downstreamKbps == 25_000)
precondition(bandwidthOnly.upstreamKbps == 8_000)

let cellular = tracker.record(BroadcastNetworkPathObservation(
    status: .available,
    transport: .cellular,
    expensive: true,
    constrained: false,
    metered: true,
    downstreamKbps: -1,
    upstreamKbps: -1,
    sampledAt: 3_000
))
precondition(cellular.changeCount == 1)
precondition(cellular.changedAt == 3_000)
let clampedSample = tracker.snapshot(sampledAt: 2_500)
precondition(clampedSample?.sampledAt == 3_000)

let unavailable = tracker.record(BroadcastNetworkPathObservation(
    status: .unavailable,
    transport: .unknown,
    expensive: false,
    constrained: false,
    metered: false,
    downstreamKbps: -1,
    upstreamKbps: -1,
    sampledAt: 4_000
))
precondition(unavailable.changeCount == 2)
precondition(unavailable.changedAt == 4_000)

tracker.reset()
precondition(tracker.snapshot(sampledAt: 4_500) == nil)
let afterReset = tracker.record(BroadcastNetworkPathObservation(
    status: .available,
    transport: .wifi,
    expensive: false,
    constrained: true,
    metered: false,
    downstreamKbps: -1,
    upstreamKbps: -1,
    sampledAt: 5_000
))
precondition(afterReset.changeCount == 0)
precondition(afterReset.changedAt == 5_000)
print("ok")
`
    );

    try {
      const compile = spawnSync(
        "xcrun",
        ["swiftc", "-sdk", swiftSdk, trackerSource, main, "-o", executable],
        { encoding: "utf8" }
      );
      expect(compile.status, compile.stderr || compile.stdout).toBe(0);
      const run = spawnSync(executable, [], { encoding: "utf8" });
      expect(run.status, run.stderr || run.stdout).toBe(0);
      expect(run.stdout.trim()).toBe("ok");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps platform APIs outside the pure tracker and wires the extension target", () => {
    const tracker = readFileSync(trackerSource, "utf8");
    const handler = readFileSync("ios/MobileLiveCasterBroadcastUpload/SampleHandler.swift", "utf8");
    const bridge = readFileSync("ios/MobileLiveCaster/LiveCasterBridge.swift", "utf8");
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");

    expect(tracker.match(/^import .+$/gm)).toEqual(["import Foundation"]);
    expect(handler).toContain("let nextMonitor = NWPathMonitor()");
    expect(handler).toContain("metered: expensive");
    expect(handler).toContain("downstreamKbps: -1");
    expect(handler).toContain('"network": network.asDictionary()');
    expect(bridge).toContain("if let networkValue = device[\"network\"]");
    expect(bridge).toContain("validExtensionNetworkMap(networkValue, nowMillis: nowMillis)");
    expect(bridge).toContain("CFGetTypeID(number) == CFBooleanGetTypeID()");
    expect(bridge).toContain('["wifi", "cellular", "ethernet", "vpn", "bluetooth", "other", "unknown"]');
    expect(bridge).toContain('strictBoolean(network["metered"]) != nil');
    expect(bridge).not.toContain("metered == expensive");
    expect(bridge).toContain("downstreamKbps >= -1");
    expect(bridge).toContain("upstreamKbps >= -1");
    expect(project).toContain("NetworkPathTracker.swift in Sources");
  });
});
