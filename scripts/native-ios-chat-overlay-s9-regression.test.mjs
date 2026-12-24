import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const extension = join(import.meta.dirname, "../ios/MobileLiveCasterBroadcastUpload");
const source = readFileSync(join(extension, "SampleHandler.swift"), "utf8");
// Compile the production geometry without pulling ReplayKit or UIKit into the macOS harness.
const helper = source.match(/^private enum SafeRoundedRect \{[\s\S]*?^\}/m)?.[0];

it("routes chat backgrounds, rich rows and chips through the guarded path constructor", () => {
  expect(helper).toBeDefined();
  expect(source.replace(helper, "")).not.toMatch(/CGPath\s*\(\s*roundedRect:/);
  const chat = source.split("private func drawChat(")[1].split("private func drawRichChat(");
  expect(chat[0]).toContain("SafeRoundedRect.path(rect,");
  expect(chat[0]).toContain("drawRichChat(rich,");
  const rich = chat[1].split("\n    }")[0];
  expect(rich).toContain("SafeRoundedRect.path(bounds, radius: (font * preset.radius).rounded())");
  expect(rich).toContain("SafeRoundedRect.path(box, radius: pad)");
});

it.runIf(process.platform === "darwin")("draws narrow bubble rows safely and rejects empty geometry", () => {
  const directory = mkdtempSync(join(tmpdir(), "chat-s9-"));
  try {
    const main = join(directory, "main.swift");
    const binary = join(directory, "draw");
    writeFileSync(main, `import Foundation
import CoreGraphics
${helper}

let context = CGContext(data: nil, width: 216, height: 358, bitsPerComponent: 8,
                        bytesPerRow: 216, space: CGColorSpaceCreateDeviceGray(),
                        bitmapInfo: CGImageAlphaInfo.none.rawValue)!
context.setFillColor(gray: 1, alpha: 1)
let fontSize = 120.0
let raw = (fontSize * BroadcastChatPreset.presets["bubble"]!.radius).rounded()
precondition(raw == 96)
for boxWidth in [216.0, 40.0, 61.0] {
    let row = BroadcastChatOverlayLayout.rows(boxWidth: boxWidth, boxHeight: 358, padding: 30,
        fontSize: fontSize, stylePreset: "bubble", requestedRows: 1)[0]
    precondition(row.width == boxWidth - 60 && row.height == 192)
    let rect = CGRect(x: 0, y: 0, width: row.width, height: row.height)
    let path = SafeRoundedRect.path(rect, radius: raw)
    if boxWidth == 40 {
        precondition(row.width == -20 && path == nil)
        continue
    }
    let radius = SafeRoundedRect.clampedRadius(raw, in: rect)
    precondition(radius == (boxWidth == 216 ? 78 : 0.5))
    precondition(2 * radius <= min(rect.width, rect.height))
    precondition(path!.boundingBoxOfPath == rect)
    context.clear(CGRect(x: 0, y: 0, width: 216, height: 358))
    context.addPath(path!)
    context.fillPath()
    let pixels = context.data!.assumingMemoryBound(to: UInt8.self)
    precondition(pixels[(358 - 1 - 96) * 216 + Int(rect.midX)] > 0)
}
let short = CGRect(x: 0, y: 0, width: 156, height: 10)
precondition(SafeRoundedRect.clampedRadius(raw, in: short) == 5)
precondition(SafeRoundedRect.clampedRadius(-1, in: short) == 0)
precondition(SafeRoundedRect.path(CGRect(x: 0, y: 0, width: 0, height: 10), radius: raw) == nil)
precondition(SafeRoundedRect.path(CGRect(x: 0, y: 0, width: 10, height: 0), radius: raw) == nil)
`);
    execFileSync("xcrun", ["--sdk", "macosx", "swiftc", join(extension, "BroadcastChatOverlayModel.swift"),
      main, "-o", binary]);
    execFileSync(binary);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);
