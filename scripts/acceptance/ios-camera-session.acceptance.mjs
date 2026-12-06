import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const swift = "ios/MobileLiveCaster/LiveCasterFaceTracker.swift";
const core = "ios/MobileLiveCaster/FaceTrackerSessionCoordinator.swift";

describe("iOS camera ownership", () => {
  it("checks the capture identity before accepting ARKit and Vision work", () => {
    const source = readFileSync(swift, "utf8");
    expect(source).toMatch(/func captureOutput\([\s\S]*?generation\(for: output\)/);
    expect(source).toMatch(/func session\([^\n]*didUpdate anchors:[^\n]*\{[\s\S]*?generation\(for: session\)/);
    expect(source).not.toMatch(/private let arSession = ARSession\(\)|private let session = AVCaptureSession\(\)/);
  });

  it("routes the React Native entry points through the lifecycle core", () => {
    const source = readFileSync(swift, "utf8");
    const project = readFileSync("ios/MobileLiveCaster.xcodeproj/project.pbxproj", "utf8");
    expect(source).toContain("FaceTrackerSessionCoordinator");
    expect(project).toContain("FaceTrackerSessionCoordinator.swift in Sources");
    expect(source).toMatch(/@objc\(start:resolver:rejecter:\)[\s\S]*?\.start \{/);
    expect(source).toMatch(/@objc\(stop:rejecter:\)[\s\S]*?\.stop \{/);
  });

  it("keeps the unavailable-tracker bridge error separate from a camera setup failure", () => {
    const source = readFileSync(swift, "utf8");
    expect(source).toContain('reject("face_tracker_unavailable", "Face tracker is unavailable", nil)');
    expect(source).toContain('reject("face_tracker_start_failed", error.localizedDescription, error)');
  });

  it("keeps native admission time through Vision and AR face conversion", () => {
    const source = readFileSync(swift, "utf8");
    expect(source).toMatch(/let observedAt = \(Date\(\)\.timeIntervalSince1970 \* 1000\)\.rounded\(\.down\)[\s\S]*?handler\.perform\(\[request\]\)/);
    expect(source.match(/frame\(from: \$0, observedAt: observedAt\)/g)).toHaveLength(2);
    expect(source.match(/lostFrame\(observedAt: observedAt\)/g)).toHaveLength(3);
    expect(source.match(/"timestamp": observedAt/g)).toHaveLength(3);
  });

  it("executes deterministic permission, capture and stop races with a host Swift runner", () => {
    const temporary = mkdtempSync(join(tmpdir(), "mlc-ios-camera-owner-"));
    const executable = join(temporary, "camera-owner-tests");
    try {
      const sanitizer = process.env.MLC_CAMERA_TSAN === "1" ? ["-sanitize=thread"] : [];
      const build = spawnSync("xcrun", [
        "--sdk", "macosx", "swiftc", ...sanitizer,
        core, "scripts/acceptance/ios-camera-session-host.swift", "-o", executable
      ], { encoding: "utf8", timeout: 20_000 });
      expect(build.status, build.error?.message ?? build.stderr).toBe(0);
      const run = spawnSync(executable, [], { encoding: "utf8", timeout: 15_000 });
      expect(run.status, run.error?.message ?? run.stderr).toBe(0);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });
});
