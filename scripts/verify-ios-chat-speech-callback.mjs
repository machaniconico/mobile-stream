import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Compile the production request handling against a deterministic stand-in for
// AVFoundation and the React bridge. No audio service or simulator is needed.
const source = readFileSync(new URL("../ios/MobileLiveCaster/LiveCasterSpeech.swift", import.meta.url), "utf8")
  .replace(/^import (?:AVFoundation|React)\n/gm, "")
  .replace(/^[ \t]*@objc.*\n/gm, "");

const dependencies = `
import Foundation
typealias RCTPromiseResolveBlock = (Any?) -> Void
typealias RCTPromiseRejectBlock = (String?, String?, Error?) -> Void
protocol AVSpeechSynthesizerDelegate: AnyObject {
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance)
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance)
}
let AVSpeechUtteranceDefaultSpeechRate: Float = 0.5
final class AVSpeechSynthesisVoice { init?(language: String) {} }
final class AVSpeechUtterance {
    var rate: Float = 0
    var pitchMultiplier: Float = 0
    var volume: Float = 0
    var voice: AVSpeechSynthesisVoice?
    init(string: String) {}
}
final class AVSpeechSynthesizer {
    enum Boundary { case immediate }
    static var latest: AVSpeechSynthesizer?
    weak var delegate: AVSpeechSynthesizerDelegate?
    var isSpeaking = false
    var acceptsStop = true
    var stopCalls = 0
    var utterances: [AVSpeechUtterance] = []
    init() { Self.latest = self }
    func speak(_ utterance: AVSpeechUtterance) { utterances.append(utterance); isSpeaking = true }
    @discardableResult func stopSpeaking(at boundary: Boundary) -> Bool {
        stopCalls += 1
        if acceptsStop { isSpeaking = false }
        return acceptsStop
    }
}
`;

const cases = `
var failures: [String] = []
for isLateFinish in [true, false] {
    let module = LiveCasterSpeech()
    let engine = AVSpeechSynthesizer.latest!
    var first: [Bool] = []
    var second: [Bool] = []
    var stop: [Bool] = []
    let unexpected: RCTPromiseRejectBlock = { _, _, _ in failures.append("unexpected bridge rejection") }
    module.speak("same text", rate: 1, pitch: 1, volume: 1, resolver: { first.append($0 as! Bool) }, rejecter: unexpected)
    module.stop({ stop.append($0 as! Bool) }, rejecter: unexpected)
    module.speak("same text", rate: 1, pitch: 1, volume: 1, resolver: { second.append($0 as! Bool) }, rejecter: unexpected)
    guard engine.utterances.count == 2, first == [false], stop == [true] else {
        failures.append("fixture failed to start the second request after stopping the first")
        continue
    }
    if isLateFinish {
        engine.delegate?.speechSynthesizer(engine, didFinish: engine.utterances[0])
    } else {
        engine.delegate?.speechSynthesizer(engine, didCancel: engine.utterances[0])
    }
    if first != [false] || !second.isEmpty {
        failures.append("stale \\(isLateFinish ? "finish" : "cancel") settled the new request: \\(second)")
    }
    engine.isSpeaking = false
    engine.delegate?.speechSynthesizer(engine, didFinish: engine.utterances[1])
    if second != [true] { failures.append("only the second utterance should resolve its request: \\(second)") }
}
do {
    let module = LiveCasterSpeech()
    let engine = AVSpeechSynthesizer.latest!
    engine.acceptsStop = false
    var utterance: [Bool] = []
    var queued: [Bool] = []
    var next: [Bool] = []
    var stops: [Bool] = []
    let unexpected: RCTPromiseRejectBlock = { _, _, _ in failures.append("unexpected stop fixture rejection") }
    module.stop({ stops.append($0 as! Bool) }, rejecter: unexpected)
    if stops != [true] || engine.stopCalls != 0 {
        failures.append("pre-speech idle stop must acknowledge without engine call")
    }
    module.speak("first", rate: 1, pitch: 1, volume: 1, resolver: { utterance.append($0 as! Bool) }, rejecter: unexpected)
    for text in ["waiting one", "waiting two"] {
        module.speak(text, rate: 1, pitch: 1, volume: 1, resolver: { queued.append($0 as! Bool) }, rejecter: unexpected)
    }
    module.stop({ stops.append($0 as! Bool) }, rejecter: unexpected)
    if stops != [true, false] || !engine.isSpeaking || utterance != [false] || queued != [false, false] {
        failures.append("failed active stop acknowledgement: \\(stops), utterance: \\(utterance)")
    }
    engine.acceptsStop = true
    module.stop({ stops.append($0 as! Bool) }, rejecter: unexpected)
    if stops.last != true || engine.isSpeaking || engine.utterances.count != 1 {
        failures.append("explicit retry must stop lingering engine audio without replaying queued speech")
    }
    module.speak("next", rate: 1, pitch: 1, volume: 1, resolver: { next.append($0 as! Bool) }, rejecter: unexpected)
    engine.delegate?.speechSynthesizer(engine, didCancel: engine.utterances[0])
    engine.delegate?.speechSynthesizer(engine, didFinish: engine.utterances[0])
    if !next.isEmpty || utterance != [false] || queued != [false, false] {
        failures.append("stale callback after rejected stop touched a settled or newer request")
    }
    engine.isSpeaking = false
    engine.delegate?.speechSynthesizer(engine, didFinish: engine.utterances[1])
    if next != [true] { failures.append("new utterance did not settle normally") }
    engine.acceptsStop = false
    module.stop({ stops.append($0 as! Bool) }, rejecter: unexpected)
    if stops.last != true || utterance != [false] || engine.stopCalls != 2 {
        failures.append("idle retry must acknowledge without settling old utterance twice")
    }
}
if !failures.isEmpty { for failure in failures { print(failure) }; exit(1) }
print("PASS: iOS stop acknowledgement, idle retry, and stale callback identity")
`;

const run = spawnSync("xcrun", ["swift", "-"], { input: `${dependencies}\n${source}\n${cases}`, encoding: "utf8" });
assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join("\n"));
process.stdout.write(run.stdout);
