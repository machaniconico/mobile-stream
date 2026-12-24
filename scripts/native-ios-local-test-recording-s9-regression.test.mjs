import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const harness = String.raw`import Foundation

final class Writer: BroadcastTestRecordingWriter {
    let isReadyForVideo = true
    let writtenBytes = 0
    func start(outputURL: URL) -> Bool { true }
    func appendVideo(_ sample: Any?, ptsMs: Int) -> Bool { true }
    func finish() -> Bool { true }
    func cancel() {}
}

let store = LiveCasterTestRecordingClipStore(cachesDirectory: URL(fileURLWithPath: CommandLine.arguments[1]))
let session = BroadcastTestRecordingSession(store: store, writer: Writer(), usableBytes: { Int.max }, clock: { 0 })
func checkAbort(_ epoch: Int, _ reason: String, expected: String?) {
    let command = #"{"schemaVersion":1,"epoch":\#(epoch),"reason":"\#(reason)"}"#
    precondition(session.abort(commandJSON: command) == nil)
    precondition(session.state.epoch == epoch && session.state.status == "idle")
    precondition(session.state.aborted == expected)
}
checkAbort(1, "stream-start", expected: nil)
let request = #"""
{"schemaVersion":1,"epoch":1,"durationMs":5000,"clipId":"tr-s9-1","includeMic":false,
 "spec":{"width":1280,"height":720,"fps":30,"videoBitrateKbps":3500,"audioBitrateKbps":128,"maxBytes":1000000}}
"""#
precondition(session.start(requestJSON: request) == nil && session.state.status == "recording")
checkAbort(2, "stream-start", expected: "stream-start")
checkAbort(3, "privacy-shield", expected: "stream-start")
print("passed")
`;

it.runIf(process.platform === "darwin")("idle abort advances the epoch and preserves the last abort reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "recording-s9-"));
  try {
    const main = join(dir, "main.swift");
    const executable = join(dir, "session");
    writeFileSync(main, harness);
    execFileSync("xcrun", ["--sdk", "macosx", "swiftc",
      "ios/MobileLiveCaster/LiveCasterTestRecordingClipStore.swift",
      "ios/MobileLiveCasterBroadcastUpload/BroadcastTestRecordingSession.swift", main, "-o", executable]);
    expect(execFileSync(executable, [dir], { encoding: "utf8" }).trim()).toBe("passed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
