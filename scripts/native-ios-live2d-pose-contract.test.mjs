import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const swiftSdk = process.platform === "darwin"
  ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
  : null;
const hasSwiftToolchain = swiftSdk?.status === 0
  && spawnSync("xcrun", ["--sdk", "macosx", "--find", "swiftc"]).status === 0;

it.skipIf(!hasSwiftToolchain)("parses and resolves the shared Live2D contract cases in Swift", () => {
  const directory = mkdtempSync(join(tmpdir(), "mlc-live2d-pose-"));
  try {
    const main = join(directory, "main.swift");
    const executable = join(directory, "test");
    writeFileSync(main, harness);
    execFileSync("xcrun", [
      "--sdk", "macosx", "swiftc", "-sdk", swiftSdk.stdout.trim(),
      "ios/MobileLiveCasterBroadcastUpload/BroadcastLive2DPoseContract.swift", main, "-o", executable
    ], { encoding: "utf8" });
    const output = execFileSync(executable, ["src/domain/__fixtures__/live2d-pose-contract.json"], { encoding: "utf8" });
    expect(output.trim()).toBe("live2d-pose-contract-ok");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const harness = String.raw`
import Foundation

func require<T: Equatable>(_ actual: T, _ expected: T, _ name: String) {
    guard actual == expected else {
        FileHandle.standardError.write(Data("\(name)\nExpected \(expected)\nActual \(actual)\n".utf8))
        exit(1)
    }
}

let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let cases = try JSONSerialization.jsonObject(with: data) as! [[String: Any]]
for entry in cases {
    let name = entry["name"] as! String
    let frame = (entry["poseJson"] as? String).flatMap { BroadcastLive2DPoseContract.parse($0) }
    let groups = (entry["model3Json"] as? String).map { BroadcastLive2DPoseContract.parseGroups($0) }
    if entry["poseJson"] != nil {
        let expected = (entry["expected"] as? [String: Any]).map { value in
            let lookAt = value["lookAt"] as! [String: Double]
            return Live2DPoseFrame(
                status: value["status"] as! String,
                confidence: value["confidence"] as! Double,
                expression: value["expression"] as! String,
                parameters: value["parameters"] as! [String: Double],
                lookAt: Live2DLookAt(yaw: lookAt["yaw"]!, pitch: lookAt["pitch"]!),
                rejectedParameterCount: entry["rejectedParameterCount"] as? Int ?? 0
            )
        }
        require(frame, expected, name)
    }
    if let expected = entry["expectedGroups"] as? [String: [String]] {
        require(groups, Live2DModelGroups(eyeBlink: expected["EyeBlink"]!, lipSync: expected["LipSync"]!), name)
    }
    if let expected = entry["expectedAssignments"] as? [[String: Any]] {
        let assignments = expected.map {
            Live2DParameterAssignment(id: $0["id"] as! String, value: $0["value"] as! Double)
        }
        let resolved = BroadcastLive2DPoseContract.resolveAssignments(
            frame!, groups!, modelParameterIds: Set(entry["modelParameterIds"] as! [String])
        )
        require(resolved, Live2DParameterAssignments(
            assignments: assignments, skippedUnknownCount: entry["skippedUnknownCount"] as! Int
        ), name)
    }
}
print("live2d-pose-contract-ok")
`;
