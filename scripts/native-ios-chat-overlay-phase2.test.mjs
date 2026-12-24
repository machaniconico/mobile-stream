/**
 * R3 S7 independent acceptance tests: Feature 3 Phase 2 iOS (SPEC 7.6, CO2-IOS-01..14).
 *
 * BroadcastChatOverlayModel.swift must compile on its own with the macOS SDK (Foundation only).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const sdkResult =
  process.platform === "darwin"
    ? spawnSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" })
    : { status: 1, stdout: "" };
const swiftSdk = sdkResult.status === 0 ? sdkResult.stdout.trim() : "";

const workspace = resolve(import.meta.dirname, "..");
const extension = "ios/MobileLiveCasterBroadcastUpload";
const modelPath = `${extension}/BroadcastChatOverlayModel.swift`;
const sampleHandlerPath = `${extension}/SampleHandler.swift`;
const rendererPath = "android/app/src/main/java/com/mobilelivecaster/streaming/ChatOverlayRenderer.kt";
const read = (path) => readFileSync(join(workspace, path), "utf8");

// Recorded by S7 before Phase 2 started.
const lockedHashes = {
  "ios/Podfile": "b2bce67b5794154851a2dbe374568f02eccccd37abb7555984da66174b9ff6a7",
  "ios/Podfile.lock": "7298cdac119543114eefdd801ea4d3cddce78c7c744699b287ef91dfec79b7d7",
};

const harness = String.raw`import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String, line: UInt = #line) {
    if !condition() {
        fputs("FAILED (line \(line)): \(message)\n", stderr)
        exit(1)
    }
}

func near(_ actual: Double, _ expected: Double) -> Bool { abs(actual - expected) <= 1e-4 }

func jsonText(_ object: Any) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: object), encoding: .utf8)!
}

// Payloads reach the parser the same way as in production: through JSONSerialization.
func decoded(_ payload: [String: Any]) -> [String: Any] {
    try! JSONSerialization.jsonObject(with: Data(jsonText(payload).utf8)) as! [String: Any]
}

func message(_ id: String, pinned: Bool = false, _ overrides: [String: Any] = [:]) -> [String: Any] {
    var value: [String: Any] = [
        "author": "a", "body": "hi", "source": "manual", "pinned": pinned, "id": id, "kind": "normal",
        "arrivedAtMs": 10000, "amountLabel": "", "badgeLabel": "", "platformLabel": "", "pinnedLabel": ""
    ]
    for (key, item) in overrides { value[key] = item }
    return value
}

func legacyPayload() -> [String: Any] {
    let value: [String: Any] = ["text": "a: hi", "fontSize": 34, "color": "#f8fafc", "maxMessages": 4]
    return value
}

// SPEC 7.5 P_CARD.
func cardPayload(_ overrides: [String: Any] = [:]) -> [String: Any] {
    var value: [String: Any] = legacyPayload()
    let extra: [String: Any] = [
        "messagesJson": jsonText([message("m1")]), "showAuthor": true, "backgroundColor": "#000000",
        "backgroundOpacity": 0, "chatSchemaVersion": 2, "stylePreset": "card", "showPlatformBadge": false,
        "showBadges": false, "highlightPinned": true, "entryAnimation": "none", "entryDurationMs": 300,
        "accentColor": "#38bdf8"
    ]
    for (key, item) in extra { value[key] = item }
    for (key, item) in overrides { value[key] = item }
    return value
}

func parse(_ payload: [String: Any]) -> BroadcastChatOverlayModel? {
    BroadcastChatOverlayParser.parse(payload: decoded(payload))
}

func parsed(_ payload: [String: Any], line: UInt = #line) -> BroadcastChatOverlayModel {
    guard let model = parse(payload) else {
        require(false, "expected a model", line: line)
        exit(1)
    }
    return model
}

func tracked(_ id: String, _ pinned: Bool, _ arrivedAtMs: Double) -> BroadcastChatOverlayMessage {
    BroadcastChatOverlayMessage(
        id: id, author: "a", body: "b", source: "manual", pinned: pinned, kind: "normal",
        arrivedAtMs: arrivedAtMs, amountLabel: "", badgeLabel: "", platformLabel: "", pinnedLabel: "")
}

var cases: [String: () -> Void] = [:]

cases["CO2-IOS-01"] = {
    require(parse(cardPayload()) != nil, "the standalone model parses")
}

cases["CO2-IOS-02"] = {
    let model = parsed(cardPayload())
    require(model.stylePreset == "card", "stylePreset")
    require(near(model.entryDurationMs, 300), "entryDurationMs")
    require(model.maxMessages == 4, "maxMessages")
    require(near(model.fontSize, 34), "fontSize")
    require(model.accentColorHex.lowercased() == "#38bdf8", "accentColorHex \(model.accentColorHex)")
    require(model.messages.count == 1, "one message")
    require(model.messages[0].id == "m1", "id")
    require(near(model.messages[0].arrivedAtMs, 10000), "arrivedAtMs")
    require(!model.isLegacyEquivalent, "card is not legacy")
}

cases["CO2-IOS-03"] = {
    var missing = cardPayload()
    missing.removeValue(forKey: "messagesJson")
    let inputs: [[String: Any]] = [
        legacyPayload(),
        cardPayload(["chatSchemaVersion": 1]),
        cardPayload(["messagesJson": "{oops"]),
        cardPayload(["messagesJson": "[]"]),
        cardPayload(["messagesJson": "[1,null,\"x\"]"]),
        missing
    ]
    for (index, input) in inputs.enumerated() {
        require(parse(input) == nil, "input \(index) must use the legacy path")
    }
}

cases["CO2-IOS-04"] = {
    require(parsed(cardPayload(["stylePreset": "classic"])).isLegacyEquivalent, "classic is legacy")
    let pinned = jsonText([message("m1"), message("m2", pinned: true)])
    require(!parsed(cardPayload(["stylePreset": "classic", "messagesJson": pinned])).isLegacyEquivalent,
            "highlighted pin is rich")
    require(parsed(cardPayload(["stylePreset": "classic", "messagesJson": pinned, "highlightPinned": false]))
                .isLegacyEquivalent, "unhighlighted pin is legacy")
}

cases["CO2-IOS-05"] = {
    require(parsed(cardPayload(["maxMessages": 99])).maxMessages == 8, "maxMessages high")
    require(parsed(cardPayload(["maxMessages": 0])).maxMessages == 1, "maxMessages low")
    require(near(parsed(cardPayload(["entryDurationMs": 5])).entryDurationMs, 80), "duration low")
    require(near(parsed(cardPayload(["entryDurationMs": 99999])).entryDurationMs, 1200), "duration high")
    require(near(parsed(cardPayload(["fontSize": 999])).fontSize, 120), "fontSize high")
    require(near(parsed(cardPayload(["fontSize": 1])).fontSize, 10), "fontSize low")
    require(parsed(cardPayload(["stylePreset": "x"])).stylePreset == "classic", "unknown preset")
    require(parsed(cardPayload(["entryAnimation": "zoom"])).entryAnimation == "none", "unknown animation")

    let oversized = message("m1", [
        "author": String(repeating: "a", count: 100), "body": String(repeating: "b", count: 1000),
        "kind": "x", "arrivedAtMs": -5
    ])
    var twelve: [[String: Any]] = [oversized]
    for index in 0..<11 { twelve.append(message("n\(index)")) }
    for maxMessages in [4, 99] {
        let model = parsed(cardPayload(["messagesJson": jsonText(twelve), "maxMessages": maxMessages]))
        require(model.messages.count <= model.maxMessages, "message cap")
        let first = model.messages[0]
        require(first.author.unicodeScalars.count <= 48, "author cap")
        require(first.body.unicodeScalars.count <= 240, "body cap")
        require(first.kind == "normal", "kind")
        require(first.arrivedAtMs == 0, "arrivedAtMs")
    }

    require(parsed(cardPayload(["accentColor": "red"])).accentColorHex.lowercased() == "#38bdf8", "card accent")
    require(parsed(cardPayload(["stylePreset": "x", "accentColor": "red"])).accentColorHex.lowercased()
                == "#2dd4bf", "classic accent")

    for bad in ["50", NSNull()] as [Any] {
        let model = parsed(cardPayload(["fontSize": bad, "maxMessages": bad, "entryDurationMs": bad]))
        require(near(model.fontSize, 34), "fontSize default for \(bad)")
        require(model.maxMessages == 4, "maxMessages default for \(bad)")
        require(near(model.entryDurationMs, 280), "duration default for \(bad)")

        let style = parsed(cardPayload([
            "stylePreset": bad, "entryAnimation": bad, "accentColor": bad, "showAuthor": bad,
            "showPlatformBadge": bad, "showBadges": bad, "highlightPinned": bad
        ]))
        require(style.stylePreset == "classic", "preset default")
        require(style.entryAnimation == "none", "animation default")
        require(style.accentColorHex.lowercased() == "#2dd4bf", "accent default")
        require(style.showAuthor && style.highlightPinned, "true defaults")
        require(!style.showPlatformBadge && !style.showBadges, "false defaults")

        let odd = message("m1", ["arrivedAtMs": bad, "pinned": bad, "kind": bad, "amountLabel": bad, "id": bad])
        let first = parsed(cardPayload(["messagesJson": jsonText([odd])])).messages[0]
        require(first.arrivedAtMs == 0 && !first.pinned, "message defaults")
        require(first.kind == "normal" && first.amountLabel == "" && first.id == "", "message string defaults")
    }
}

cases["CO2-IOS-06"] = {
    let vectors: [(String, Double, Double, Double, Double, Double)] = [
        ("fade", 0, 0, 0, 0, 1),
        ("fade", 150, 0.5, 0.875, 0, 1),
        ("slide-up", 0, 0, 0, 1, 1),
        ("slide-up", 75, 0.25, 0.578125, 0.421875, 1),
        ("slide-up", 150, 0.5, 0.875, 0.125, 1),
        ("pop", 0, 0, 0, 0, 0.8),
        ("pop", 75, 0.25, 0.578125, 0, 0.9634819375),
        ("pop", 150, 0.5, 0.875, 0, 1.0175395),
        ("fade", 300, 1, 1, 0, 1), ("fade", 301, 1, 1, 0, 1),
        ("slide-up", 300, 1, 1, 0, 1), ("slide-up", 301, 1, 1, 0, 1),
        ("pop", 300, 1, 1, 0, 1), ("pop", 301, 1, 1, 0, 1)
    ]
    for (animation, elapsed, progress, opacity, translateY, scale) in vectors {
        let state = BroadcastChatOverlayEntryAnimation.evaluate(
            animation: animation, elapsedMs: elapsed, durationMs: 300)
        require(near(state.progress, progress) && near(state.opacity, opacity)
                    && near(state.translateY, translateY) && near(state.scale, scale),
                "\(animation)@\(elapsed): \(state)")
    }
    let steady: [(String, Double, Double)] = [
        ("none", 50, 300), ("zoom", 50, 300), ("fade", -1, 300), ("fade", .nan, 300), ("fade", 50, 0),
        ("fade", 50, -10), ("fade", 50, .nan), ("pop", .infinity, 300)
    ]
    for (animation, elapsed, duration) in steady {
        let state = BroadcastChatOverlayEntryAnimation.evaluate(
            animation: animation, elapsedMs: elapsed, durationMs: duration)
        require(state == BroadcastChatOverlayEntryState(progress: 1, opacity: 1, translateY: 0, scale: 1),
                "steady \(animation) \(elapsed)/\(duration): \(state)")
    }
}

cases["CO2-IOS-07"] = {
    let first = BroadcastChatOverlayArrivalTracker.observe(
        previous: [:],
        messages: [tracked("a", false, 9000), tracked("b", false, 1000), tracked("", false, 9900),
                   tracked("c", true, 9500), tracked("d", false, 10500), tracked("e", false, 0)],
        nowMs: 10000)
    require(first == ["a": 10000, "b": 0, "c#pin": 10000, "d": 0, "e": 0], "first pass \(first)")
    let second = BroadcastChatOverlayArrivalTracker.observe(
        previous: first, messages: [tracked("a", false, 9000), tracked("f", false, 10400)], nowMs: 10500)
    require(second == ["a": 10000, "f": 10500], "second pass \(second)")

    require(BroadcastChatOverlayArrivalTracker.graceMs == 3000, "grace")
    let edge = BroadcastChatOverlayArrivalTracker.observe(
        previous: [:], messages: [tracked("g", false, 7000), tracked("h", false, 6999)], nowMs: 10000)
    require(edge == ["g": 10000, "h": 0], "grace boundary \(edge)")

    require(BroadcastChatOverlayArrivalTracker.trackingKey(tracked("", true, 0)) == "", "empty id")
    require(BroadcastChatOverlayArrivalTracker.trackingKey(tracked("x", true, 0)) == "x#pin", "pinned")
    require(BroadcastChatOverlayArrivalTracker.trackingKey(tracked("x", false, 0)) == "x", "plain")
}

cases["CO2-IOS-08"] = {
    func check(_ width: Double, _ height: Double, _ padding: Double, _ fontSize: Double, _ preset: String,
               _ requested: Int, _ tops: [Double], _ left: Double, _ rowWidth: Double, _ rowHeight: Double,
               line: UInt = #line) {
        let rows = BroadcastChatOverlayLayout.rows(
            boxWidth: width, boxHeight: height, padding: padding, fontSize: fontSize,
            stylePreset: preset, requestedRows: requested)
        require(rows.count == tops.count, "row count \(rows)", line: line)
        for (row, top) in zip(rows, tops) {
            require(near(row.top, top) && near(row.left, left) && near(row.width, rowWidth)
                        && near(row.height, rowHeight), "row \(row)", line: line)
        }
    }
    check(960, 360, 16, 34, "card", 4, [125, 181, 237, 293], 16, 928, 51)
    check(960, 360, 16, 60, "bubble", 8, [32, 140, 248], 16, 928, 96)
    check(960, 360, 16, 120, "classic", 2, [52, 198], 16, 928, 146)
    check(960, 360, 16, 120, "bubble", 3, [152], 16, 928, 192)
    check(960, 360, 16, 34, "card", 0, [], 16, 928, 51)
    check(960, 360, 16, 120, "x", 2, [52, 198], 16, 928, 146)
    check(480, 200, 8.5, 34, "card", 4, [28.5, 84.5, 140.5], 8.5, 463, 51)
}

cases["CO2-IOS-09"] = {
    let huge = String(repeating: "a", count: 100_000)
    let oversized = message("m1", [
        "author": huge, "body": huge, "source": huge, "amountLabel": huge, "badgeLabel": huge,
        "platformLabel": huge, "pinnedLabel": huge
    ])
    var many: [[String: Any]] = [oversized]
    for index in 0..<9_999 { many.append(message("n\(index)")) }
    let inputs: [[String: Any]] = [
        cardPayload([
            "text": huge, "messagesJson": jsonText(many), "maxMessages": 1_000_000, "fontSize": 1e9,
            "backgroundOpacity": -5, "color": "not-a-color", "backgroundColor": "not-a-color"
        ]),
        cardPayload(["messagesJson": jsonText([message(huge)])]),
        cardPayload(["messagesJson": 42]),
        cardPayload(["messagesJson": String(repeating: "[", count: 100_000)]),
        cardPayload(["messagesJson": "{\"author\":\"a\",\"body\":\"b\"}"])
    ]
    for input in inputs {
        guard let model = parse(input) else { continue }
        require(model.maxMessages >= 1 && model.maxMessages <= 8, "maxMessages bound")
        require(model.messages.count <= model.maxMessages, "message bound")
        require(model.fontSize >= 10 && model.fontSize <= 120, "fontSize bound")
        for item in model.messages {
            require(item.id.unicodeScalars.count <= 64, "id bound")
            require(item.author.unicodeScalars.count <= 48, "author bound")
            require(item.body.unicodeScalars.count <= 240, "body bound")
            require(item.source.unicodeScalars.count <= 24, "source bound")
            for label in [item.amountLabel, item.badgeLabel, item.platformLabel] {
                require(label.unicodeScalars.count <= 16, "label bound")
            }
            require(item.pinnedLabel.unicodeScalars.count <= 16, "pinned label bound")
        }
    }
}

let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "--case", let selected = cases[arguments[2]] else {
    fputs("unknown case\n", stderr)
    exit(2)
}
selected()
print("passed \(arguments[2])")
`;

describe("iOS chat overlay Phase 2 acceptance", () => {
  let temporaryDirectory = "";
  let executable = "";
  let buildError = "";

  beforeAll(() => {
    if (!swiftSdk) return;
    temporaryDirectory = mkdtempSync(join(tmpdir(), "mobile-live-caster-chat-overlay-"));
    executable = join(temporaryDirectory, "chat-overlay-tests");
    if (!existsSync(join(workspace, modelPath))) {
      buildError = `Missing Swift source: ${modelPath}`;
      return;
    }
    const mainSource = join(temporaryDirectory, "main.swift");
    writeFileSync(mainSource, harness);
    const architecture = process.arch === "arm64" ? "arm64" : "x86_64";
    const compilation = spawnSync(
      "xcrun",
      [
        "--sdk",
        "macosx",
        "swiftc",
        "-sdk",
        swiftSdk,
        "-target",
        `${architecture}-apple-macosx15.0`,
        modelPath,
        mainSource,
        "-o",
        executable,
      ],
      { cwd: workspace, encoding: "utf8" },
    );
    if (compilation.status !== 0) buildError = compilation.stderr || compilation.stdout || "swiftc failed";
  }, 300_000);

  afterAll(() => {
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  const run = (id) => {
    expect(buildError).toBe("");
    const execution = spawnSync(executable, ["--case", id], {
      cwd: workspace,
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(execution.status, execution.stderr || execution.stdout || String(execution.signal)).toBe(0);
    expect(execution.stdout).toContain(`passed ${id}`);
  };

  const sourceContracts = {
    "CO2-IOS-01": () => {
      const text = read(modelPath);
      const imports = [...text.matchAll(/^\s*(?:@\w+\s+)*import\s+([\w.]+)/gm)].map((match) => match[1]);
      expect(imports).toEqual(["Foundation"]);
      expect(text).not.toMatch(/UIKit|ReplayKit|AVFoundation|CoreImage/);
    },
  };

  const harnessCases = [
    ["CO2-IOS-01", "model source is Foundation only and compiles standalone"],
    ["CO2-IOS-02", "parser reads the card payload"],
    ["CO2-IOS-03", "unusable payloads fall back to the legacy path"],
    ["CO2-IOS-04", "legacy equivalence depends on style and pinned highlight"],
    ["CO2-IOS-05", "parser clamps and defaults hostile and mistyped values"],
    ["CO2-IOS-06", "entry animation matches the shared vectors"],
    ["CO2-IOS-07", "arrival tracker matches the shared vectors"],
    ["CO2-IOS-08", "row layout matches the shared vectors"],
    ["CO2-IOS-09", "hostile input stays bounded without crashing"],
  ];

  for (const [id, title] of harnessCases) {
    it.runIf(Boolean(swiftSdk))(
      `${id} ${title}`,
      () => {
        run(id);
        sourceContracts[id]?.();
      },
      180_000,
    );
  }

  it("CO2-IOS-10 drawChat uses the rich model and keeps the legacy path", () => {
    const text = read(sampleHandlerPath);
    expect(text).toMatch(/func\s+drawChat\s*\(/);
    for (const call of [
      "BroadcastChatOverlayParser.parse(",
      "BroadcastChatOverlayEntryAnimation.evaluate(",
      "BroadcastChatOverlayArrivalTracker.observe(",
      "BroadcastChatOverlayLayout.rows(",
      "fontSize * 1.22",
      "String(line.prefix(180))",
      "Self.chatTextShadow()",
    ]) {
      expect(text).toContain(call);
    }
    expect(text).toMatch(/case\s+"chat"\s*:[\s\S]{0,200}?drawChat\(node,\s*in:\s*context,\s*rect:\s*localRect\)/);
  });

  it("CO2-IOS-11 the model source is registered in the Xcode project", () => {
    const project = read("ios/MobileLiveCaster.xcodeproj/project.pbxproj");
    expect(project).toContain("BroadcastChatOverlayModel.swift in Sources");
    expect(project).toMatch(/isa = PBXFileReference;[^}\n]*BroadcastChatOverlayModel\.swift/);
  });

  it("CO2-IOS-12 the bridge exports chatOverlayRichEnabled", () => {
    expect(read("ios/MobileLiveCaster/LiveCasterBridge.swift")).toContain(
      'constants["chatOverlayRichEnabled"] = true',
    );
  });

  it("CO2-IOS-13 Podfile and Podfile.lock are unchanged since before Phase 2", () => {
    expect(existsSync(join(workspace, "ios/Podfile"))).toBe(true);
    for (const [path, expected] of Object.entries(lockedHashes)) {
      if (!existsSync(join(workspace, path))) continue;
      const actual = createHash("sha256")
        .update(readFileSync(join(workspace, path)))
        .digest("hex");
      expect(actual, path).toBe(expected);
    }
  });

  it("CO2-IOS-14 Android and Swift constants stay in parity", () => {
    const android = read(rendererPath);
    const model = read(modelPath);
    const swift = `${model}\n${read(sampleHandlerPath)}`;
    const grace = /(?<![\d.])3_?000(?!\d)/;
    const ratios = ["1\\.22", "1\\.5", "1\\.6", "0\\.16", "0\\.2"].map(
      (value) => new RegExp(`(?<![\\d.])${value}0*(?!\\d)`),
    );
    for (const [name, text] of [
      ["android", android],
      ["swift model", model],
    ]) {
      expect(text, `${name} grace`).toMatch(grace);
      for (const ratio of ratios) expect(text, `${name} ratio ${ratio.source}`).toMatch(ratio);
    }
    for (const color of ["#2dd4bf", "#f59e0b", "#22c55e", "#3b82f6"]) {
      expect(android.toLowerCase(), `android ${color}`).toContain(color);
      expect(swift.toLowerCase(), `swift ${color}`).toContain(color);
    }
  });
});
