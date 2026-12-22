import Foundation
import CoreGraphics

// Behavioral harness for SPEC section 7.7 (memory policy, frame coordinator, placement).
// Each case prints exactly one line: `PASS <id>` or `FAIL <id> <detail>`.
// Inputs: context JSON written by the Node test and shared secondary motion vectors.

typealias Pose = BroadcastLayeredRigPoseValues
typealias Binding = BroadcastLayeredRigBinding
typealias Coord = BroadcastLayeredRigFrameCoordinator
typealias Measure = BroadcastLayeredRigPackageMeasure
typealias Policy = BroadcastLayeredRigMemoryPolicy
typealias Limits = BroadcastLayeredRigLimits
typealias Failure = BroadcastLayeredRigFailure
typealias Tracker = BroadcastLayeredRigMemoryTierTracker
typealias Tier = BroadcastLayeredRigMemoryTier
typealias PublishedFrame = BroadcastLayeredRigPublishedFrame
typealias SecondaryMotion = BroadcastLayeredRigSecondaryMotion

struct Fail: Error { let message: String }
struct Boom: Error {}

func check(_ condition: @autoclosure () -> Bool, _ message: @autoclosure () -> String = "check failed", line: Int = #line) throws {
    if !condition() { throw Fail(message: "L\(line): \(message())") }
}

func oneLine(_ text: String) -> String {
    text.replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\r", with: " ")
}

func report(_ id: String, _ body: () throws -> Void) {
    do {
        try body()
        print("PASS \(id)")
    } catch let fail as Fail {
        print("FAIL \(id) \(oneLine(fail.message))")
    } catch {
        print("FAIL \(id) unexpected error: \(oneLine(String(describing: error)))")
    }
    fflush(stdout)
}

// MARK: - context

guard CommandLine.arguments.count == 3,
      let contextData = FileManager.default.contents(atPath: CommandLine.arguments[1]),
      let context = (try? JSONSerialization.jsonObject(with: contextData)) as? [String: Any] else {
    FileHandle.standardError.write(Data("usage: coordinator-harness <context.json> <motion-vectors.json>\n".utf8))
    exit(2)
}

// MARK: - fixtures

let MiB: UInt64 = 1024 * 1024
let v1 = Measure(textureTexels: 652_800, vertexCount: 3_650, triangleCount: 6_098,
                 maxLayerTexels: 194_481, maxPngBytes: 200_000, jsonBytes: 99_328)
let v2 = Measure(textureTexels: 1_048_576, vertexCount: 8_192, triangleCount: 8_192,
                 maxLayerTexels: 262_144, maxPngBytes: 524_288, jsonBytes: 262_144)

func pose(_ yaw: Double = 0, _ pitch: Double = 0, _ roll: Double = 0, mouth: Double = 0,
          blinkL: Double = 0, blinkR: Double = 0, breathing: Double = 0) -> Pose {
    Pose(headYaw: yaw, headPitch: pitch, headRoll: roll, mouthOpen: mouth,
         blinkL: blinkL, blinkR: blinkR, breathing: breathing)
}

func components(_ p: Pose) -> [Double] {
    [p.headYaw, p.headPitch, p.headRoll, p.mouthOpen, p.blinkL, p.blinkR, p.breathing]
}

func posesNear(_ a: Pose, _ b: Pose, tolerance: Double = 1e-9) -> Bool {
    zip(components(a), components(b)).allSatisfy { abs($0 - $1) <= tolerance }
}

let fallbackPose = pose(0.1, mouth: 0.2, breathing: 0.5)
let samplePose = pose(0.4, -0.2, 0.1, mouth: 0.8, blinkL: 0.6, blinkR: 0.2, breathing: 0.5)
let bindingA = Binding(packageID: "rig-a", packageHash: nil)
let bindingB = Binding(packageID: "rig-b", packageHash: nil)
let sourceID = "src-1"
let handoffID = "h1"
let packagesRoot = URL(fileURLWithPath: "/tmp/mlc-rig-coordinator-test/layered-rig-packages", isDirectory: true)

func makeImage() -> CGImage {
    let context = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                            space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 1, height: 1))
    return context.makeImage()!
}

func monotonicMs() -> UInt64 { DispatchTime.now().uptimeNanoseconds / 1_000_000 }

// MARK: - rig (manual clock / scheduler, or real serial worker) and fake backend

final class Rig {
    let lock = NSLock()
    let threaded: Bool
    let queue = DispatchQueue(label: "mlc.coordinator-test.worker")
    private(set) var nowValue: UInt64
    private var pending: [(due: UInt64, seq: Int, work: () -> Void)] = []
    private var sequence = 0
    var runaway = false

    var scheduleCount = 0
    var ops: [String] = []
    var renderStarts: [UInt64] = []
    var renderPoses: [Pose] = []
    var renderSeconds: [Double] = []
    var renderSways: [SIMD2<Double>?] = []
    var rendersAtResize: [Int] = []
    var loadDirectories: [String] = []
    var availableCalls = 0
    var inFlightRenders = 0
    var maxInFlightRenders = 0
    var renderDelayMs: Double = 0
    var readPoseCalls = 0
    var readPoseOnMainThread = 0

    var available: UInt64 = 512 * MiB
    var sample: Any?
    var measure = v1
    var digest = String(repeating: "d", count: 64)
    var inspectError: Error?
    var makeBackendError: Error?
    var loadError: Error?
    var renderError: Error?
    var hooks: [String: () -> Void] = [:]

    init(threaded: Bool = false, startMs: UInt64 = 100_000) {
        self.threaded = threaded
        self.nowValue = startMs
    }

    func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    var now: UInt64 { threaded ? monotonicMs() : locked { nowValue } }

    func setHook(_ name: String, _ body: (() -> Void)?) {
        locked { hooks[name] = body }
    }

    func hook(_ name: String) {
        let body = locked { hooks[name] }
        body?()
    }

    func record(_ op: String) {
        locked { ops.append(op) }
    }

    func count(_ op: String) -> Int { locked { ops.filter { $0 == op }.count } }
    func countPrefix(_ prefix: String) -> Int { locked { ops.filter { $0.hasPrefix(prefix) }.count } }

    // manual scheduler

    func schedule(_ delayMs: UInt64, _ work: @escaping () -> Void) {
        if threaded {
            locked { scheduleCount += 1 }
            queue.asyncAfter(deadline: .now() + .milliseconds(Int(delayMs)), execute: work)
            return
        }
        locked {
            scheduleCount += 1
            sequence += 1
            pending.append((due: nowValue + delayMs, seq: sequence, work: work))
        }
    }

    func advance(_ ms: UInt64) {
        let target = locked { nowValue + ms }
        var executed = 0
        while executed < 20_000 {
            let next: (due: UInt64, seq: Int, work: () -> Void)? = locked {
                let candidates = pending.enumerated().filter { $0.element.due <= target }
                guard let best = candidates.min(by: { ($0.element.due, $0.element.seq) < ($1.element.due, $1.element.seq) }) else {
                    return nil
                }
                let item = pending.remove(at: best.offset)
                nowValue = max(nowValue, item.due)
                return item
            }
            guard let item = next else { break }
            item.work()
            executed += 1
        }
        if executed >= 20_000 { locked { runaway = true } }
        locked { nowValue = max(nowValue, target) }
    }

    func waitWorkerIdle(timeoutSeconds: Double = 5) {
        let done = DispatchSemaphore(value: 0)
        queue.async { done.signal() }
        _ = done.wait(timeout: .now() + timeoutSeconds)
    }

    func makeEnvironment() -> BroadcastLayeredRigEnvironment {
        BroadcastLayeredRigEnvironment(
            nowMs: { self.now },
            schedule: { delay, work in self.schedule(delay, work) },
            availableMemoryBytes: {
                self.hook("available")
                return self.locked { self.availableCalls += 1; return self.available }
            },
            readPoseSample: {
                self.hook("readPose")
                let onMain = Thread.isMainThread
                return self.locked {
                    self.readPoseCalls += 1
                    if onMain { self.readPoseOnMainThread += 1 }
                    return self.sample
                }
            },
            inspectPackage: { _ in
                self.record("inspect")
                self.hook("inspect")
                let (error, measure, digest) = self.locked { (self.inspectError, self.measure, self.digest) }
                if let error { throw error }
                return BroadcastLayeredRigPackageInspection(measure: measure, digest: digest)
            },
            makeBackend: {
                self.record("makeBackend")
                self.hook("makeBackend")
                if let error = self.locked({ self.makeBackendError }) { throw error }
                return FakeBackend(rig: self)
            }
        )
    }

    func setSample(sequence: Int64, pose: Pose, sourceID: String = sourceID) {
        let value = BroadcastLayeredRigPoseSample(
            handoffID: handoffID, sessionID: "session-1", sessionStartedAtMs: 1, sequence: sequence,
            sourceID: sourceID, pose: pose, invalidPoseFields: []
        ).encode()
        locked { sample = value }
    }
}

final class FakeBackend: BroadcastLayeredRigFrameBackend {
    let rig: Rig
    init(rig: Rig) { self.rig = rig }

    func load(directory: URL, outputEdge: Int) throws {
        rig.locked {
            rig.ops.append("load(\(outputEdge))")
            rig.loadDirectories.append(directory.path)
        }
        rig.hook("load")
        if let error = rig.locked({ rig.loadError }) { throw error }
    }

    func resizeOutput(edge: Int) throws {
        rig.locked {
            rig.ops.append("resize(\(edge))")
            rig.rendersAtResize.append(rig.renderStarts.count)
        }
        rig.hook("resize")
    }

    func render(pose: Pose, seconds: Double, sway: SIMD2<Double>?) throws -> CGImage {
        let start = rig.now
        let delay: Double = rig.locked {
            rig.ops.append("render")
            rig.renderStarts.append(start)
            rig.renderPoses.append(pose)
            rig.renderSeconds.append(seconds)
            rig.renderSways.append(sway)
            rig.inFlightRenders += 1
            rig.maxInFlightRenders = max(rig.maxInFlightRenders, rig.inFlightRenders)
            return rig.renderDelayMs
        }
        defer { rig.locked { rig.inFlightRenders -= 1 } }
        rig.hook("render")
        if delay > 0 { Thread.sleep(forTimeInterval: delay / 1000) }
        if let error = rig.locked({ rig.renderError }) { throw error }
        return makeImage()
    }

    func release() {
        rig.record("release")
        rig.hook("release")
    }
}

// MARK: - helpers

func makeCoordinator(_ rig: Rig, limits: Limits = Limits(), policy: Policy = Policy()) -> Coord {
    Coord(handoffID: handoffID, packagesRoot: packagesRoot, environment: rig.makeEnvironment(),
          limits: limits, memoryPolicy: policy)
}

func ev(_ coordinator: Coord) -> [String: Any] { coordinator.evidence().asDictionary() }
func evString(_ coordinator: Coord, _ key: String) -> String? { ev(coordinator)[key] as? String }
func evInt(_ coordinator: Coord, _ key: String) -> Int? { ev(coordinator)[key] as? Int }

func findCounter(_ name: String, in value: Any, depth: Int = 0) -> Int? {
    if depth > 4 { return nil }
    let mirror = Mirror(reflecting: value)
    for child in mirror.children {
        if let label = child.label, label == name || label == "_" + name, let number = child.value as? Int {
            return number
        }
    }
    for child in mirror.children {
        if let found = findCounter(name, in: child.value, depth: depth + 1) { return found }
    }
    return nil
}

func counter(_ coordinator: Coord, _ name: String) -> Int? {
    findCounter(name, in: coordinator.evidence()) ?? findCounter(name, in: coordinator)
}

func run(_ rig: Rig, _ coordinator: Coord, _ binding: Binding = bindingA, ms: UInt64, step: UInt64 = 20,
         pose fallback: Pose = fallbackPose) {
    var elapsed: UInt64 = 0
    while elapsed < ms {
        _ = coordinator.frame(for: binding, fallbackPose: fallback)
        rig.advance(step)
        elapsed += step
    }
}

func loaded(configure: (Rig) -> Void = { _ in }, startMs: UInt64 = 100_000,
            limits: Limits = Limits(), policy: Policy = Policy()) throws -> (Rig, Coord) {
    let rig = Rig(threaded: false, startMs: startMs)
    configure(rig)
    let coordinator = makeCoordinator(rig, limits: limits, policy: policy)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    for _ in 0..<20 {
        if coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil { return (rig, coordinator) }
        rig.advance(70)
    }
    throw Fail(message: "rig did not publish its first frame; ops=\(rig.ops)")
}

func gaps(_ values: [UInt64]) -> [UInt64] {
    zip(values.dropFirst(), values).map { $0 - $1 }
}

func backendOps(_ rig: Rig) -> [String] {
    rig.locked { rig.ops.filter { $0.hasPrefix("resize") || $0 == "release" || $0.hasPrefix("load") } }
}

// MARK: - SW-M: memory policy

report("SW-M1") {
    let estimate = Policy().estimate(v1, outputEdge: 384)
    try check(estimate.loadPeakBytes == 5_907_924, "loadPeakBytes \(estimate.loadPeakBytes)")
    try check(estimate.steadyBytes == 6_114_060, "steadyBytes \(estimate.steadyBytes)")
    try check(estimate.estimateBytes == 6_114_060, "estimateBytes \(estimate.estimateBytes)")
}

report("SW-M2") {
    let estimate = Policy().estimate(v1, outputEdge: 256)
    try check(estimate.steadyBytes == 4_803_340, "steadyBytes \(estimate.steadyBytes)")
}

report("SW-M3") {
    let policy = Policy()
    let estimate = policy.estimate(v2, outputEdge: 384)
    try check(estimate.loadPeakBytes == 9_093_120, "loadPeakBytes \(estimate.loadPeakBytes)")
    try check(estimate.steadyBytes == 7_782_400, "steadyBytes \(estimate.steadyBytes)")
    try check(estimate.estimateBytes == 9_093_120, "estimateBytes \(estimate.estimateBytes)")
    try check(!policy.admits(estimateBytes: 9_093_120, availableBytes: 0), "contract-maximum package must be refused")
}

report("SW-M4") {
    let policy = Policy()
    try check(policy.admits(estimateBytes: 8_388_608, availableBytes: 0), "exactly the budget is admitted")
    try check(!policy.admits(estimateBytes: 8_388_609, availableBytes: 0), "one byte over the budget is refused")
}

report("SW-M5") {
    let policy = Policy()
    try check(policy.admits(estimateBytes: 6_114_060, availableBytes: 18_696_972), "estimate + reserve exactly")
    try check(!policy.admits(estimateBytes: 6_114_060, availableBytes: 18_696_971), "one byte short of reserve")
    try check(!policy.admits(estimateBytes: 6_114_060, availableBytes: 12_582_911), "below reserve")
    try check(policy.admits(estimateBytes: 6_114_060, availableBytes: 0), "unmeasurable memory is admitted")
}

report("SW-M6") {
    let policy = Policy()
    let huge = Measure(textureTexels: .max, vertexCount: .max, triangleCount: .max,
                       maxLayerTexels: .max, maxPngBytes: .max, jsonBytes: .max)
    let estimate = policy.estimate(huge, outputEdge: 384)
    try check(estimate.estimateBytes == UInt64.max, "estimateBytes \(estimate.estimateBytes)")
    try check(!policy.admits(estimateBytes: estimate.estimateBytes, availableBytes: 0), "saturated estimate refused")
    try check(!policy.admits(estimateBytes: estimate.estimateBytes, availableBytes: .max), "saturated estimate refused with plenty of memory")
}

report("SW-M7") {
    guard let rigText = context["rigJSON"] as? String,
          let lengthNumbers = context["pngByteLengths"] as? [NSNumber],
          let expected = context["expectedMeasure"] as? [String: NSNumber] else {
        throw Fail(message: "context is missing rigJSON / pngByteLengths / expectedMeasure")
    }
    let lengths = lengthNumbers.map { $0.uint64Value }
    guard let measured = Measure.measure(rigJSON: Data(rigText.utf8), pngByteLengths: lengths) else {
        throw Fail(message: "measure returned nil for the fixture rig.json")
    }
    func value(_ key: String) throws -> UInt64 {
        guard let number = expected[key] else { throw Fail(message: "context lacks \(key)") }
        return number.uint64Value
    }
    let expected_textureTexels = try value("textureTexels")
    try check(measured.textureTexels == expected_textureTexels, "textureTexels \(measured.textureTexels) vs \(expected_textureTexels)")
    let expected_vertexCount = try value("vertexCount")
    try check(measured.vertexCount == expected_vertexCount, "vertexCount \(measured.vertexCount) vs \(expected_vertexCount)")
    let expected_triangleCount = try value("triangleCount")
    try check(measured.triangleCount == expected_triangleCount, "triangleCount \(measured.triangleCount) vs \(expected_triangleCount)")
    let expected_maxLayerTexels = try value("maxLayerTexels")
    try check(measured.maxLayerTexels == expected_maxLayerTexels, "maxLayerTexels \(measured.maxLayerTexels) vs \(expected_maxLayerTexels)")
    let expected_maxPngBytes = try value("maxPngBytes")
    try check(measured.maxPngBytes == expected_maxPngBytes, "maxPngBytes \(measured.maxPngBytes) vs \(expected_maxPngBytes)")
    let expected_jsonBytes = try value("jsonBytes")
    try check(measured.jsonBytes == expected_jsonBytes, "jsonBytes \(measured.jsonBytes) vs \(expected_jsonBytes)")
}

report("SW-M8") {
    try check(Policy.outputBytes(edge: 384) == 589_824, "outputBytes 384")
    try check(Policy.outputBytes(edge: 256) == 262_144, "outputBytes 256")
    try check(Policy.readbackBytes(edge: 384) == 589_824, "readbackBytes 384")
    try check(Policy.readbackBytes(edge: 256) == 262_144, "readbackBytes 256")
}

report("SW-M9") {
    let policy = Policy()
    let cases: [(String, BroadcastLayeredRigMemoryPressureLevel, UInt64?, UInt64, UInt64, Tier)] = [
        ("normal/0", .normal, nil, 0, 1_000, .normal),
        ("warning just now", .warning, 1_000, 0, 1_000, .loadsSuspended),
        ("warning 5000ms", .warning, 1_000, 0, 6_000, .reduced),
        ("critical", .critical, 1_000, 0, 1_000, .stopped),
        ("normal/9MiB", .normal, nil, 9 * MiB, 1_000, .reduced),
        ("normal/5MiB", .normal, nil, 5 * MiB, 1_000, .stopped),
        ("warning/10MiB exactly", .warning, 1_000, 10 * MiB, 1_000, .loadsSuspended)
    ]
    for (label, level, since, available, now, expected) in cases {
        let tier = policy.targetTier(level: level, pressureSinceMs: since, availableBytes: available, nowMs: now)
        try check(tier == expected, "\(label): expected \(expected), got \(tier)")
    }
}

report("SW-M10") {
    var tracker = Tracker()
    _ = tracker.update(level: .normal, availableBytes: 0, nowMs: 0)
    let tier = tracker.update(level: .critical, availableBytes: 0, nowMs: 100)
    try check(tier == .stopped, "critical must stop immediately, got \(tier)")
    try check(tracker.tier == .stopped, "tracker.tier is \(tracker.tier)")
}

report("SW-M11") {
    func tier(afterWarningFor ms: UInt64) -> Tier {
        var tracker = Tracker()
        _ = tracker.update(level: .normal, availableBytes: 0, nowMs: 0)
        _ = tracker.update(level: .warning, availableBytes: 0, nowMs: 1_000)
        return tracker.update(level: .warning, availableBytes: 0, nowMs: 1_000 + ms)
    }
    let before = tier(afterWarningFor: 4_999)
    let after = tier(afterWarningFor: 5_000)
    try check(before == .loadsSuspended, "4,999 ms: \(before)")
    try check(after == .reduced, "5,000 ms: \(after)")
}

func reducedTracker() throws -> Tracker {
    var tracker = Tracker()
    _ = tracker.update(level: .warning, availableBytes: 0, nowMs: 0)
    let tier = tracker.update(level: .warning, availableBytes: 0, nowMs: 5_000)
    try check(tier == .reduced, "setup: sustained warning must reduce, got \(tier)")
    return tracker
}

report("SW-M12") {
    var early = try reducedTracker()
    _ = early.update(level: .normal, availableBytes: 0, nowMs: 6_000)
    let held = early.update(level: .normal, availableBytes: 0, nowMs: 6_000 + 9_999)
    try check(held == .reduced, "9,999 ms of normal: \(held)")
    var late = try reducedTracker()
    _ = late.update(level: .normal, availableBytes: 0, nowMs: 6_000)
    let recovered = late.update(level: .normal, availableBytes: 0, nowMs: 6_000 + 10_000)
    try check(recovered == .normal, "10,000 ms of normal: \(recovered)")
}

report("SW-M13") {
    var tracker = try reducedTracker()
    var tier = tracker.update(level: .normal, availableBytes: 0, nowMs: 6_000)
    try check(tier == .reduced, "hold start: \(tier)")
    tier = tracker.update(level: .warning, availableBytes: 0, nowMs: 7_000)
    try check(tier == .reduced, "relapse begins: \(tier)")
    tier = tracker.update(level: .warning, availableBytes: 0, nowMs: 12_000)
    try check(tier == .reduced, "sustained relapse: \(tier)")
    tier = tracker.update(level: .normal, availableBytes: 0, nowMs: 12_500)
    try check(tier == .reduced, "second hold start: \(tier)")
    tier = tracker.update(level: .normal, availableBytes: 0, nowMs: 18_500)
    try check(tier == .reduced, "hold must have restarted, got \(tier)")
}

report("SW-M14") {
    var tracker = Tracker()
    var tier = tracker.update(level: .critical, availableBytes: 0, nowMs: 0)
    try check(tier == .stopped, "critical: \(tier)")
    tier = tracker.update(level: .normal, availableBytes: 0, nowMs: 1_000)
    try check(tier == .stopped, "hold start: \(tier)")
    tier = tracker.update(level: .warning, availableBytes: 0, nowMs: 2_000)
    try check(tier == .stopped, "warning during hold: \(tier)")
    tier = tracker.update(level: .normal, availableBytes: 0, nowMs: 11_000)
    try check(tier == .loadsSuspended, "recovery must land on the worst target seen, got \(tier)")
}

report("SW-M15") {
    try check(Tier.normal < Tier.loadsSuspended, "normal < loadsSuspended")
    try check(Tier.loadsSuspended < Tier.reduced, "loadsSuspended < reduced")
    try check(Tier.reduced < Tier.stopped, "reduced < stopped")
    try check(Tier.normal.wireName == "normal", "wire normal")
    try check(Tier.loadsSuspended.wireName == "loads-suspended", "wire loads-suspended")
    try check(Tier.reduced.wireName == "reduced", "wire reduced")
    try check(Tier.stopped.wireName == "stopped", "wire stopped")
    try check(Tier.normal.rawValue == 0 && Tier.loadsSuspended.rawValue == 1 &&
              Tier.reduced.rawValue == 2 && Tier.stopped.rawValue == 3, "raw values")
    try check(BroadcastLayeredRigMemoryPressureLevel.normal.rawValue == 0 &&
              BroadcastLayeredRigMemoryPressureLevel.warning.rawValue == 1 &&
              BroadcastLayeredRigMemoryPressureLevel.critical.rawValue == 2, "pressure level raw values")
}

report("SW-M16") {
    let limits = Limits()
    try check(limits.outputEdge == 384, "outputEdge")
    try check(limits.reducedOutputEdge == 256, "reducedOutputEdge")
    try check(limits.minRenderIntervalMs == 66, "minRenderIntervalMs")
    try check(limits.reducedMinRenderIntervalMs == 133, "reducedMinRenderIntervalMs")
    try check(limits.failureRetryDelayMs == 3_000, "failureRetryDelayMs")
    try check(limits.stoppedProbeIntervalMs == 1_000, "stoppedProbeIntervalMs")
    try check(limits.poseStaleAfterMs == 1_000, "poseStaleAfterMs")
    try check(limits.neutralReturnMs == 300, "neutralReturnMs")
    try check(limits.maxOutstandingFrames == 2, "maxOutstandingFrames")
    let policy = Policy()
    try check(policy.maxRigBytes == 8_388_608, "maxRigBytes")
    try check(policy.reserveBytes == 12_582_912, "reserveBytes")
    try check(policy.reduceFloorBytes == 10_485_760, "reduceFloorBytes")
    try check(policy.stopFloorBytes == 6_291_456, "stopFloorBytes")
    try check(policy.fixedOverheadBytes == 1_048_576, "fixedOverheadBytes")
    try check(policy.manifestTransientCapBytes == 1_048_576, "manifestTransientCapBytes")
    try check(policy.sustainedWarningMs == 5_000, "sustainedWarningMs")
    try check(policy.recoveryHoldMs == 10_000, "recoveryHoldMs")
}

// MARK: - SW-F: frame coordinator

report("SW-F1") {
    let rig = Rig()
    let coordinator = makeCoordinator(rig)
    rig.advance(10_000)
    try check(rig.count("makeBackend") == 0, "backend created without a rig")
    try check(rig.scheduleCount == 0, "scheduled \(rig.scheduleCount) passes without a rig")
    try check(evString(coordinator, "layeredRigStatus") == "not-required", "status \(String(describing: evString(coordinator, "layeredRigStatus")))")
}

report("SW-F2") {
    let rig = Rig()
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    var published = false
    for _ in 0..<10 {
        if coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil { published = true; break }
        rig.advance(70)
    }
    try check(published, "no frame was published; ops=\(rig.ops)")
    try check(Array(rig.ops.prefix(4)) == ["inspect", "makeBackend", "load(384)", "render"], "ops=\(rig.ops)")
    try check(evString(coordinator, "layeredRigStatus") == "ready", "status \(String(describing: evString(coordinator, "layeredRigStatus")))")
    let directory = rig.loadDirectories.first ?? ""
    try check(directory.hasSuffix("/layered-rig-packages/rig-a"), "load directory \(directory)")
}

report("SW-F3") {
    let (rig, coordinator) = try loaded()
    let before = ev(coordinator)
    let scheduled = rig.scheduleCount
    let opCount = rig.ops.count
    try check(coordinator.frame(for: bindingB, fallbackPose: fallbackPose) == nil, "another binding must get nil")
    try check(NSDictionary(dictionary: before).isEqual(to: ev(coordinator)), "counters changed")
    try check(rig.scheduleCount == scheduled, "scheduled a pass for another binding")
    try check(rig.ops.count == opCount, "backend touched for another binding")
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil, "slot lost its frame")
}

report("SW-F4") {
    let rig = Rig(threaded: true, startMs: 0)
    let coordinator = makeCoordinator(rig)
    let loadEntered = DispatchSemaphore(value: 0)
    let renderEntered = DispatchSemaphore(value: 0)
    let gateLoad = DispatchSemaphore(value: 0)
    let gateRender = DispatchSemaphore(value: 0)
    rig.setHook("load") { loadEntered.signal(); _ = gateLoad.wait(timeout: .now() + 4) }
    rig.setHook("render") { renderEntered.signal(); _ = gateRender.wait(timeout: .now() + 4) }
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    try check(loadEntered.wait(timeout: .now() + 2) == .success, "worker never reached load")
    var elapsedNs: UInt64 = 0
    func exercise() {
        let start = DispatchTime.now().uptimeNanoseconds
        for _ in 0..<20 {
            coordinator.activate(binding: bindingA, sourceID: sourceID)
            _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
            coordinator.handleMemoryPressure(.normal)
            _ = coordinator.evidence()
        }
        elapsedNs += DispatchTime.now().uptimeNanoseconds - start
    }
    exercise()
    gateLoad.signal()
    let reachedRender = renderEntered.wait(timeout: .now() + 2) == .success
    if reachedRender {
        exercise()
        let start = DispatchTime.now().uptimeNanoseconds
        for _ in 0..<20 { coordinator.releaseResources() }
        elapsedNs += DispatchTime.now().uptimeNanoseconds - start
    }
    gateLoad.signal()
    gateRender.signal()
    rig.waitWorkerIdle()
    try check(reachedRender, "worker never reached render")
    try check(elapsedNs < 2_000_000_000, "public calls took \(elapsedNs / 1_000_000) ms while the worker was blocked")
}

report("SW-F5") {
    let rig = Rig()
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    for _ in 0..<100 {
        _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
        rig.advance(10)
    }
    let starts = rig.renderStarts
    try check(starts.count >= 10, "only \(starts.count) renders in one second")
    try check(starts.count <= 16, "\(starts.count) renders in one second")
    try check(gaps(starts).allSatisfy { $0 >= 66 }, "render start gaps \(gaps(starts))")
}

report("SW-F6") {
    let (rig, coordinator) = try loaded()
    rig.advance(1_000)  // let the pass reserved by the last frame() call finish
    let renders = rig.count("render")
    rig.advance(10_000)
    try check(rig.count("render") == renders, "rendered \(rig.count("render") - renders) times without a request")
    _ = coordinator
}

report("SW-F7") {
    let (rig, coordinator) = try loaded()
    rig.setHook("render") {
        rig.setHook("render", nil)
        for _ in 0..<50 { _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose) }
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(70)
    rig.advance(1_000)
    try check(rig.count("render") == 3, "expected the in-flight render plus exactly one more, renders=\(rig.count("render"))")
    try check((evInt(coordinator, "layeredRigCoalescedPoseCount") ?? 0) > 0, "coalescedPoseCount is zero")
}

report("SW-F8") {
    let still = pose(0.3, mouth: 0.5, breathing: 0)
    let rig = Rig()
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    for _ in 0..<12 {
        _ = coordinator.frame(for: bindingA, fallbackPose: still)
        rig.advance(100)
    }
    try check(rig.count("render") == 1, "unchanged still pose rendered \(rig.count("render")) times")
    let before = rig.count("render")
    for _ in 0..<5 {
        _ = coordinator.frame(for: bindingA, fallbackPose: pose(0.3, mouth: 0.5, breathing: 0.5))
        rig.advance(100)
    }
    try check(rig.count("render") >= before + 3, "breathing pose rendered only \(rig.count("render") - before) times")
}

report("SW-F9") {
    let (rig, coordinator) = try loaded()
    guard let previous = coordinator.frame(for: bindingA, fallbackPose: fallbackPose) else {
        throw Fail(message: "no published frame")
    }
    var during: PublishedFrame?
    var duringCaptured = false
    rig.setHook("render") {
        rig.setHook("render", nil)
        during = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
        duringCaptured = true
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(70)
    try check(duringCaptured, "the second render never started")
    try check(during === previous, "a frame returned during render must be the previous published frame")
    let after = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    try check(after != nil && after !== previous, "the new frame was not published after render returned")
}

report("SW-F10") {
    let (rig, coordinator) = try loaded()
    var held: [PublishedFrame] = []
    if let first = coordinator.frame(for: bindingA, fallbackPose: fallbackPose) { held.append(first) }
    let base = rig.count("render")
    for _ in 0..<30 {
        if let frame = coordinator.frame(for: bindingA, fallbackPose: fallbackPose),
           !held.contains(where: { $0 === frame }) {
            held.append(frame)
        }
        rig.advance(70)
    }
    try check(rig.count("render") == base + 1, "while frames were held renders went \(base) -> \(rig.count("render"))")
    let skips = counter(coordinator, "outputBusySkipCount")
    try check(skips != nil, "outputBusySkipCount is not exposed on the evidence or the coordinator")
    try check((skips ?? 0) > 0, "outputBusySkipCount did not increase (\(String(describing: skips)))")
    held.removeAll()
    for _ in 0..<10 {
        _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
        rig.advance(70)
    }
    try check(rig.count("render") > base + 1, "rendering did not resume after the frames were released")
}

report("SW-F11") {
    let rig = Rig(threaded: true, startMs: 0)
    rig.renderDelayMs = 5
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    let group = DispatchGroup()
    for _ in 0..<4 {
        group.enter()
        DispatchQueue.global().async {
            for _ in 0..<150 {
                _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
                usleep(4_000)
            }
            group.leave()
        }
    }
    try check(group.wait(timeout: .now() + 10) == .success, "caller threads did not finish")
    Thread.sleep(forTimeInterval: 0.3)
    rig.waitWorkerIdle()
    let renders = rig.count("render")
    let maximum = rig.locked { rig.maxInFlightRenders }
    try check(renders >= 3, "only \(renders) renders ran, the test proves nothing")
    try check(maximum == 1, "max concurrent renders was \(maximum)")
}

func verifyHeldFrameStaysUnchanged(_ rig: Rig, _ coordinator: Coord) throws {
    guard let held = coordinator.frame(for: bindingA, fallbackPose: fallbackPose) else {
        throw Fail(message: "no published frame")
    }
    let image = held.image
    let edge = held.edge
    let sequence = held.poseSequence
    let base = rig.count("render")
    for _ in 0..<20 {
        _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
        rig.advance(70)
    }
    try check(rig.count("render") > base, "no further frame was published while one was held")
    try check(held.image === image && held.edge == edge && held.poseSequence == sequence, "a held frame was modified")
}

func verifyRepeatedPublicationsAreImmutable(_ rig: Rig, _ coordinator: Coord) throws {
    var previous: PublishedFrame?
    var previousImage: CGImage?
    var previousEdge = 0
    var previousSequence: Int64 = 0
    var distinct = 0
    for _ in 0..<60 {
        let frame = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
        if let old = previous {
            try check(old.image === previousImage && old.edge == previousEdge && old.poseSequence == previousSequence,
                      "a published frame changed after it was replaced")
        }
        if let frame, frame !== previous {
            distinct += 1
            previous = frame
            previousImage = frame.image
            previousEdge = frame.edge
            previousSequence = frame.poseSequence
        }
        rig.advance(70)
    }
    try check(distinct >= 5, "only \(distinct) distinct frames were published")
}

report("SW-F12") {
    let (rig, coordinator) = try loaded()
    try verifyHeldFrameStaysUnchanged(rig, coordinator)
    try verifyRepeatedPublicationsAreImmutable(rig, coordinator)
}

report("SW-F13") {
    let rig = Rig()
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    rig.setHook("render") {
        rig.setHook("render", nil)
        coordinator.activate(binding: bindingB, sourceID: sourceID)
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(70)
    try check(evInt(coordinator, "layeredRigStaleDiscardCount") == 1, "staleDiscardCount \(String(describing: evInt(coordinator, "layeredRigStaleDiscardCount")))")
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) == nil, "the old binding still gets a frame")
    try check(coordinator.frame(for: bindingB, fallbackPose: fallbackPose) == nil, "the old result leaked to the new binding")
    var published = false
    for _ in 0..<10 {
        rig.advance(70)
        if coordinator.frame(for: bindingB, fallbackPose: fallbackPose) != nil { published = true; break }
    }
    try check(published, "the new binding never published; ops=\(rig.ops)")
    try check(rig.loadDirectories.last?.hasSuffix("/layered-rig-packages/rig-b") == true, "loads=\(rig.loadDirectories)")
    try check(evInt(coordinator, "layeredRigStaleDiscardCount") == 1, "staleDiscardCount changed again")
}

report("SW-F14") {
    let (rig, coordinator) = try loaded()
    let first = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    for _ in 0..<3 { coordinator.activate(binding: bindingA, sourceID: sourceID) }
    try check(rig.countPrefix("load") == 1, "loads=\(rig.countPrefix("load"))")
    let second = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    try check(first != nil && second === first, "the frame was not kept across activate with the same binding")
}

report("SW-F15") {
    let (rig, coordinator) = try loaded()
    coordinator.activate(binding: nil, sourceID: nil)
    rig.advance(500)
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) == nil, "frame after the rig left the scene")
    try check(rig.count("release") == 1, "release count \(rig.count("release"))")
    try check(evString(coordinator, "layeredRigStatus") == "not-required", "status \(String(describing: evString(coordinator, "layeredRigStatus")))")
}

report("SW-F16") {
    let (rig, coordinator) = try loaded()
    let generationBefore = evInt(coordinator, "layeredRigGeneration") ?? -1
    rig.setHook("render") {
        rig.setHook("render", nil)
        coordinator.releaseResources()
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(70)
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) == nil, "frame after releaseResources")
    rig.advance(500)
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) == nil, "the in-flight result was published")
    try check(rig.count("release") == 1, "release count \(rig.count("release"))")
    try check(evInt(coordinator, "layeredRigGeneration") == generationBefore + 1, "generation \(String(describing: evInt(coordinator, "layeredRigGeneration"))) vs \(generationBefore)")
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    var published = false
    for _ in 0..<10 {
        if coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil { published = true; break }
        rig.advance(70)
    }
    try check(published, "the rig did not reload after re-activation")
    try check(rig.countPrefix("load") == 2, "loads=\(rig.countPrefix("load"))")
}

report("SW-F17") {
    let symlink = Rig()
    symlink.inspectError = Failure(code: "E_FS_SYMLINK")
    let first = makeCoordinator(symlink)
    first.activate(binding: bindingA, sourceID: sourceID)
    run(symlink, first, ms: 300)
    try check(evString(first, "layeredRigStatus") == "failed", "inspection failure status")
    try check(evString(first, "layeredRigFailureCode") == "E_FS_SYMLINK", "inspection failure code \(String(describing: evString(first, "layeredRigFailureCode")))")
    try check(symlink.count("render") == 0, "rendered after an inspection failure")

    let decode = Rig()
    decode.loadError = Failure(code: "E_PNG_DECODE")
    let second = makeCoordinator(decode)
    second.activate(binding: bindingA, sourceID: sourceID)
    run(decode, second, ms: 300)
    try check(evString(second, "layeredRigStatus") == "failed", "load failure status")
    try check(evString(second, "layeredRigFailureCode") == "E_PNG_DECODE", "load failure code \(String(describing: evString(second, "layeredRigFailureCode")))")
    try check(decode.count("render") == 0, "rendered after a load failure")
}

report("SW-F18") {
    let rig = Rig()
    rig.inspectError = Failure(code: "E_FS_SYMLINK")
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.count("inspect") == 1, "first attempt count \(rig.count("inspect"))")
    let failedAt = rig.now
    rig.advance(2_999)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.now == failedAt + 2_999, "clock drifted")
    try check(rig.count("inspect") == 1, "retried too early, attempts=\(rig.count("inspect"))")
    rig.advance(1)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.count("inspect") == 2, "no retry after 3,000 ms, attempts=\(rig.count("inspect"))")
}

report("SW-F19") {
    let rig = Rig()
    rig.inspectError = Failure(code: "E_FS_SYMLINK")
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.count("inspect") == 1, "first attempt count \(rig.count("inspect"))")
    coordinator.activate(binding: bindingB, sourceID: sourceID)
    _ = coordinator.frame(for: bindingB, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.count("inspect") == 2, "a new binding must retry at once, attempts=\(rig.count("inspect"))")
}

report("SW-F20") {
    let mismatch = Rig()
    mismatch.digest = String(repeating: "a", count: 64)
    let wrong = Binding(packageID: "rig-a", packageHash: String(repeating: "b", count: 64))
    let first = makeCoordinator(mismatch)
    first.activate(binding: wrong, sourceID: sourceID)
    run(mismatch, first, wrong, ms: 300)
    try check(evString(first, "layeredRigFailureCode") == "E_RIG_PACKAGE_HASH_MISMATCH", "code \(String(describing: evString(first, "layeredRigFailureCode")))")
    try check(mismatch.countPrefix("load") == 0, "loaded a package with a different digest")

    let absent = Rig()
    let second = makeCoordinator(absent)
    second.activate(binding: bindingA, sourceID: sourceID)
    run(absent, second, bindingA, ms: 300)
    try check(absent.countPrefix("load") == 1, "a binding without a hash must load, loads=\(absent.countPrefix("load"))")

    let matching = Rig()
    matching.digest = String(repeating: "a", count: 64)
    let right = Binding(packageID: "rig-a", packageHash: String(repeating: "a", count: 64))
    let third = makeCoordinator(matching)
    third.activate(binding: right, sourceID: sourceID)
    run(matching, third, right, ms: 300)
    try check(matching.countPrefix("load") == 1, "a matching hash must load, loads=\(matching.countPrefix("load"))")
}

report("SW-F21") {
    let oversized = Rig()
    oversized.measure = v2
    let first = makeCoordinator(oversized)
    first.activate(binding: bindingA, sourceID: sourceID)
    run(oversized, first, ms: 300)
    try check(evString(first, "layeredRigFailureCode") == "E_RIG_MEMORY_BUDGET", "oversized code \(String(describing: evString(first, "layeredRigFailureCode")))")
    try check(oversized.count("makeBackend") == 0 && oversized.countPrefix("load") == 0, "backend created for an oversized package")

    let tight = Rig()
    tight.available = 15 * MiB
    let second = makeCoordinator(tight)
    second.activate(binding: bindingA, sourceID: sourceID)
    run(tight, second, ms: 300)
    try check(evString(second, "layeredRigFailureCode") == "E_RIG_MEMORY_BUDGET", "low-memory code \(String(describing: evString(second, "layeredRigFailureCode")))")
    try check(tight.count("makeBackend") == 0 && tight.countPrefix("load") == 0, "backend created without enough memory")
}

report("SW-F22") {
    let rig = Rig()
    rig.makeBackendError = Failure(code: "E_RIG_GPU_UNSUPPORTED")
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    run(rig, coordinator, ms: 300)
    try check(evString(coordinator, "layeredRigStatus") == "failed", "status")
    try check(evString(coordinator, "layeredRigFailureCode") == "E_RIG_GPU_UNSUPPORTED", "code \(String(describing: evString(coordinator, "layeredRigFailureCode")))")
}

func verifyRenderFailureBackoff(changeSource: Bool) throws {
    let rig = Rig()
    rig.renderError = Boom()
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    if changeSource {
        rig.setHook("render") {
            rig.setHook("render", nil)
            coordinator.activate(binding: bindingA, sourceID: "second")
        }
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(coordinator.evidence().status == "failed", "the binding lost the render failure")
    try check(evString(coordinator, "layeredRigFailureCode") == "E_RIG_GPU_FAILED", "code \(String(describing: evString(coordinator, "layeredRigFailureCode")))")
    try check(rig.count("release") == 1, "release count \(rig.count("release"))")
    try check(rig.count("makeBackend") == 1, "backends \(rig.count("makeBackend"))")
    rig.renderError = nil
    rig.advance(2_999)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.count("makeBackend") == 1, "retried before 3,000 ms from the render failure")
    rig.advance(1)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.count("makeBackend") == 2, "no new backend after the retry delay, backends=\(rig.count("makeBackend"))")
    try check(rig.countPrefix("load") == 2, "the new backend was not loaded")
}

report("SW-F23") {
    try verifyRenderFailureBackoff(changeSource: false)
    try verifyRenderFailureBackoff(changeSource: true)

    let rig = Rig()
    rig.renderError = Boom()
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    rig.setHook("render") {
        rig.setHook("render", nil)
        coordinator.activate(binding: bindingB, sourceID: sourceID)
        coordinator.activate(binding: bindingA, sourceID: "second")
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(coordinator.evidence().failureCode == "none", "a stale failure reached the reactivated binding")
    try check(coordinator.evidence().staleDiscardCount == 1, "the stale failure was not discarded")
    rig.renderError = nil
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(66)
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil, "the reactivated binding did not publish")
}

report("SW-F24") {
    let (rig, coordinator) = try loaded()
    let rendersBefore = rig.renderStarts.count
    coordinator.handleMemoryPressure(.warning)
    run(rig, coordinator, ms: 1_500)
    try check(rig.renderStarts.count >= rendersBefore + 5, "a loaded rig stopped rendering under warning")
    try check(rig.countPrefix("resize") == 0, "resized under a short warning")
    try check(evInt(coordinator, "layeredRigOutputEdge") == 384, "edge \(String(describing: evInt(coordinator, "layeredRigOutputEdge")))")
    try check(evString(coordinator, "layeredRigMemoryTier") == "loads-suspended", "tier \(String(describing: evString(coordinator, "layeredRigMemoryTier")))")
    try check(gaps(Array(rig.renderStarts.dropFirst(rendersBefore - 1))).allSatisfy { $0 >= 66 }, "gaps \(gaps(rig.renderStarts))")

    let fresh = Rig()
    let second = makeCoordinator(fresh)
    second.activate(binding: bindingA, sourceID: sourceID)
    second.handleMemoryPressure(.warning)
    run(fresh, second, ms: 500)
    try check(evString(second, "layeredRigFailureCode") == "E_RIG_MEMORY_LOAD_SUSPENDED", "code \(String(describing: evString(second, "layeredRigFailureCode")))")
    try check(fresh.count("inspect") == 0 && fresh.countPrefix("load") == 0, "started a load while suspended")
}

report("SW-F25") {
    let (rig, coordinator) = try loaded()
    coordinator.handleMemoryPressure(.warning)
    run(rig, coordinator, ms: 7_000)
    try check(rig.count("resize(256)") == 1, "resize(256) count \(rig.count("resize(256)")); ops=\(backendOps(rig))")
    try check(evInt(coordinator, "layeredRigOutputEdge") == 256, "edge \(String(describing: evInt(coordinator, "layeredRigOutputEdge")))")
    try check(evString(coordinator, "layeredRigMemoryTier") == "reduced", "tier \(String(describing: evString(coordinator, "layeredRigMemoryTier")))")
    guard let index = rig.rendersAtResize.first else { throw Fail(message: "no resize recorded") }
    let after = Array(rig.renderStarts.dropFirst(index))
    try check(after.count >= 5, "only \(after.count) renders after the resize")
    try check(gaps(after).allSatisfy { $0 >= 133 }, "gaps after the resize \(gaps(after))")
}

report("SW-F26") {
    let (rig, coordinator) = try loaded()
    coordinator.handleMemoryPressure(.warning)
    run(rig, coordinator, ms: 7_000)
    try check(rig.count("resize(256)") == 1, "setup: reduced")
    coordinator.handleMemoryPressure(.normal)
    run(rig, coordinator, ms: 13_000)
    try check(rig.count("resize(384)") == 1, "resize(384) count \(rig.count("resize(384)")); ops=\(backendOps(rig))")
    try check(evInt(coordinator, "layeredRigOutputEdge") == 384, "edge \(String(describing: evInt(coordinator, "layeredRigOutputEdge")))")
    try check(evString(coordinator, "layeredRigMemoryTier") == "normal", "tier \(String(describing: evString(coordinator, "layeredRigMemoryTier")))")
    guard let index = rig.rendersAtResize.last else { throw Fail(message: "no resize recorded") }
    let after = Array(rig.renderStarts.dropFirst(index))
    try check(after.count >= 5, "only \(after.count) renders after restoring")
    let spacing = gaps(after)
    try check(spacing.allSatisfy { $0 >= 66 }, "gaps after restoring \(spacing)")
    try check(spacing.contains { $0 < 133 }, "the render interval did not return to 66 ms: \(spacing)")
}

report("SW-F27") {
    let (rig, coordinator) = try loaded()
    coordinator.handleMemoryPressure(.critical)
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) == nil, "a frame survived a critical pressure event on the calling thread")
    rig.advance(100)
    try check(rig.count("release") == 1, "release count \(rig.count("release"))")
    try check(evString(coordinator, "layeredRigStatus") == "failed", "status \(String(describing: evString(coordinator, "layeredRigStatus")))")
    try check(evString(coordinator, "layeredRigFailureCode") == "E_RIG_MEMORY_STOPPED", "code \(String(describing: evString(coordinator, "layeredRigFailureCode")))")
    let renders = rig.count("render")
    let loads = rig.countPrefix("load")
    run(rig, coordinator, ms: 3_000)
    try check(rig.count("render") == renders, "rendered while stopped")
    try check(rig.countPrefix("load") == loads, "loaded while stopped")
}

report("SW-F28") {
    let (rig, coordinator) = try loaded()
    coordinator.handleMemoryPressure(.warning)
    run(rig, coordinator, ms: 5_200)
    coordinator.handleMemoryPressure(.critical)
    run(rig, coordinator, ms: 1_500)
    try check(backendOps(rig) == ["load(384)", "resize(256)", "release"], "backend operations \(backendOps(rig))")
}

report("SW-F29") {
    let (rig, coordinator) = try loaded()
    coordinator.handleMemoryPressure(.critical)
    run(rig, coordinator, ms: 500)
    try check(rig.count("release") == 1, "setup: stopped")
    let loadsAtStop = rig.countPrefix("load")
    coordinator.handleMemoryPressure(.normal)
    run(rig, coordinator, ms: 13_000, step: 50)
    try check(rig.countPrefix("load") == loadsAtStop + 1, "loads after recovery \(rig.countPrefix("load") - loadsAtStop)")
    try check(evString(coordinator, "layeredRigStatus") == "ready", "status \(String(describing: evString(coordinator, "layeredRigStatus")))")
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil, "no frame after recovery")
}

report("SW-F30") {
    let (rig, coordinator) = try loaded()
    rig.available = 9 * MiB
    run(rig, coordinator, ms: 400)
    try check(evString(coordinator, "layeredRigMemoryTier") == "reduced", "9 MiB tier \(String(describing: evString(coordinator, "layeredRigMemoryTier")))")
    rig.available = 5 * MiB
    run(rig, coordinator, ms: 400)
    try check(evString(coordinator, "layeredRigMemoryTier") == "stopped", "5 MiB tier \(String(describing: evString(coordinator, "layeredRigMemoryTier")))")
    try check(rig.count("release") == 1, "release count \(rig.count("release"))")
}

report("SW-F31") {
    let warned = Rig()
    let first = makeCoordinator(warned)
    warned.setHook("load") {
        warned.setHook("load", nil)
        first.handleMemoryPressure(.warning)
    }
    first.activate(binding: bindingA, sourceID: sourceID)
    var published = false
    for _ in 0..<20 {
        if first.frame(for: bindingA, fallbackPose: fallbackPose) != nil { published = true; break }
        warned.advance(70)
    }
    try check(published, "an in-flight load was dropped by a warning; ops=\(warned.ops)")
    try check(warned.count("release") == 0, "released the rig on warning")
    try check(evString(first, "layeredRigStatus") == "ready", "warning status \(String(describing: evString(first, "layeredRigStatus")))")

    let critical = Rig()
    let second = makeCoordinator(critical)
    critical.setHook("load") {
        critical.setHook("load", nil)
        second.handleMemoryPressure(.critical)
    }
    second.activate(binding: bindingA, sourceID: sourceID)
    for _ in 0..<20 {
        try check(second.frame(for: bindingA, fallbackPose: fallbackPose) == nil, "a frame was published after a critical event")
        critical.advance(70)
    }
    try check(critical.count("release") == 1, "release count \(critical.count("release"))")
    try check(evString(second, "layeredRigFailureCode") == "E_RIG_MEMORY_STOPPED", "code \(String(describing: evString(second, "layeredRigFailureCode")))")
    try check(critical.countPrefix("load") == 1, "loaded again while stopped")
}

report("SW-F32") {
    let (rig, coordinator) = try loaded()
    try check(rig.renderPoses.first == fallbackPose, "the first render did not use the fallback pose")
    rig.setSample(sequence: 1, pose: samplePose)
    var rendered = false
    for _ in 0..<5 {
        _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
        rig.advance(70)
        if rig.renderPoses.last == samplePose { rendered = true; break }
    }
    try check(rendered, "the accepted sample was not rendered; last pose \(String(describing: rig.renderPoses.last))")
    let acceptedAt = rig.renderStarts.last ?? 0
    rig.advance(acceptedAt + 1_150 - rig.now)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    guard let half = rig.renderPoses.last else { throw Fail(message: "no render at 1,150 ms") }
    try check(posesNear(half, samplePose.scaled(by: 0.5)), "pose at 1,150 ms \(components(half))")
    rig.advance(acceptedAt + 1_300 - rig.now)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    guard let neutral = rig.renderPoses.last else { throw Fail(message: "no render at 1,300 ms") }
    try check(posesNear(neutral, pose()), "pose at 1,300 ms \(components(neutral))")
}

report("SW-F33") {
    let rig = Rig(threaded: true, startMs: 0)
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    let deadline = DispatchTime.now() + 2
    var published = false
    while DispatchTime.now() < deadline {
        if coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil { published = true; break }
        usleep(5_000)
    }
    rig.waitWorkerIdle()
    try check(published, "the rig never published on the real worker")
    let (total, onCaller) = rig.locked { (rig.readPoseCalls, rig.readPoseOnMainThread) }
    try check(total >= 1, "the pose channel was never read")
    try check(onCaller == 0, "the pose channel was read \(onCaller) times on the calling thread")
}

report("SW-F34") {
    let (_, coordinator) = try loaded()
    let first = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    let second = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    try check(first != nil && first === second, "two requests at the same time got different frames")
}

report("SW-F35") {
    let (_, coordinator) = try loaded()
    guard let published = coordinator.frame(for: bindingA, fallbackPose: fallbackPose) else {
        throw Fail(message: "no published frame")
    }
    try check(coordinator.frame(for: bindingB, fallbackPose: fallbackPose) == nil, "another binding got a frame")
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) === published, "the active frame was disturbed")
}

let sixteenKeys = [
    "layeredRigSourceCount", "layeredRigIgnoredSourceCount", "layeredRigStatus", "layeredRigFailureCode",
    "layeredRigRenderedSourceCount", "layeredRigMemoryTier", "layeredRigOutputEdge",
    "layeredRigRenderAttemptCount", "layeredRigRenderSuccessCount", "layeredRigCoalescedPoseCount",
    "layeredRigStaleDiscardCount", "layeredRigPoseAcceptedCount", "layeredRigPoseRejectedCount",
    "layeredRigPoseStale", "layeredRigInvalidPoseFieldCount", "layeredRigGeneration"
]
let selectionKeys: Set<String> = ["layeredRigSourceCount", "layeredRigIgnoredSourceCount"]
let stringKeys: Set<String> = ["layeredRigStatus", "layeredRigFailureCode", "layeredRigMemoryTier"]

func verifyEvidence(_ dictionary: [String: Any], label: String) throws {
    let keys = Set(dictionary.keys)
    let all = Set(sixteenKeys)
    // The coordinator does not know the scene selection counts; SampleHandler may add them. Both shapes are allowed.
    try check(keys == all || keys == all.subtracting(selectionKeys), "\(label): keys \(keys.sorted())")
    for (key, value) in dictionary {
        if stringKeys.contains(key) {
            try check(value is String, "\(label): \(key) is not a String")
        } else if key == "layeredRigPoseStale" {
            try check(type(of: value) == Bool.self, "\(label): \(key) is \(type(of: value))")
        } else {
            try check(type(of: value) == Int.self, "\(label): \(key) is \(type(of: value))")
        }
    }
    let status = dictionary["layeredRigStatus"] as? String ?? ""
    try check(["not-required", "loading", "ready", "failed"].contains(status), "\(label): status \(status)")
}

report("SW-F36") {
    let idle = Rig()
    let idleCoordinator = makeCoordinator(idle)
    try verifyEvidence(ev(idleCoordinator), label: "idle")

    let (rig, coordinator) = try loaded()
    rig.setSample(sequence: 1, pose: samplePose)
    run(rig, coordinator, ms: 300, step: 70)
    let ready = ev(coordinator)
    try verifyEvidence(ready, label: "ready")
    try check(ready["layeredRigStatus"] as? String == "ready", "ready status")
    try check(ready["layeredRigRenderedSourceCount"] as? Int == 1, "rendered source count")
    try check((ready["layeredRigRenderAttemptCount"] as? Int ?? 0) >= 1, "attempt count")
    try check((ready["layeredRigRenderSuccessCount"] as? Int ?? 0) >= 1, "success count")
    try check((ready["layeredRigPoseAcceptedCount"] as? Int ?? 0) >= 1, "accepted count")
    try check(ready["layeredRigOutputEdge"] as? Int == 384, "output edge")
    try check(ready["layeredRigMemoryTier"] as? String == "normal", "memory tier")

    let generationBefore = ready["layeredRigGeneration"] as? Int ?? -1
    coordinator.releaseResources()
    let cleared = ev(coordinator)
    try verifyEvidence(cleared, label: "released")
    for key in ["layeredRigRenderAttemptCount", "layeredRigRenderSuccessCount", "layeredRigCoalescedPoseCount",
                "layeredRigStaleDiscardCount", "layeredRigPoseAcceptedCount", "layeredRigPoseRejectedCount",
                "layeredRigInvalidPoseFieldCount", "layeredRigRenderedSourceCount"] {
        try check(cleared[key] as? Int == 0, "released: \(key) is \(String(describing: cleared[key]))")
    }
    try check(cleared["layeredRigStatus"] as? String == "not-required", "released status")
    try check(cleared["layeredRigGeneration"] as? Int == generationBefore + 1, "released generation")

    let failing = Rig()
    failing.inspectError = Failure(code: "E_FS_SYMLINK")
    let failedCoordinator = makeCoordinator(failing)
    failedCoordinator.activate(binding: bindingA, sourceID: sourceID)
    run(failing, failedCoordinator, ms: 300)
    let failed = ev(failedCoordinator)
    try verifyEvidence(failed, label: "failed")
    try check(failed["layeredRigStatus"] as? String == "failed", "failed status")
    try check(failed["layeredRigFailureCode"] as? String == "E_FS_SYMLINK", "failed code")
}

report("SW-F37") {
    let rig = Rig(threaded: true, startMs: 0)
    let coordinator = makeCoordinator(rig)
    let hitsLock = NSLock()
    var hits = Set<String>()
    let names = ["inspect", "makeBackend", "load", "render", "release", "readPose", "available"]
    for name in names {
        rig.setHook(name) {
            _ = coordinator.evidence()
            _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
            hitsLock.lock()
            hits.insert(name)
            hitsLock.unlock()
        }
    }
    let start = DispatchTime.now().uptimeNanoseconds
    let deadline = DispatchTime.now() + 2
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    var published = false
    while DispatchTime.now() < deadline {
        if coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil { published = true; break }
        usleep(5_000)
    }
    coordinator.activate(binding: nil, sourceID: nil)
    while DispatchTime.now() < deadline {
        hitsLock.lock()
        let done = hits.count == names.count
        hitsLock.unlock()
        if done { break }
        usleep(5_000)
    }
    let elapsed = DispatchTime.now().uptimeNanoseconds - start
    hitsLock.lock()
    let seen = hits
    hitsLock.unlock()
    try check(published, "the rig did not publish while callbacks re-entered the coordinator")
    try check(seen == Set(names), "callbacks reached: \(seen.sorted()), missing: \(Set(names).subtracting(seen).sorted())")
    try check(elapsed < 2_000_000_000, "took \(elapsed / 1_000_000) ms")
    rig.waitWorkerIdle()
}

report("SW-F38") {
    let (rig, _) = try loaded(startMs: 12_345)
    guard let seconds = rig.renderSeconds.first else { throw Fail(message: "no render") }
    try check(abs(seconds - 12.345) <= 1e-9, "seconds \(seconds)")
}

report("SW-F39") {
    let loadFailure = Rig()
    loadFailure.loadError = Boom()
    let first = makeCoordinator(loadFailure)
    first.activate(binding: bindingA, sourceID: sourceID)
    run(loadFailure, first, ms: 300)
    try check(evString(first, "layeredRigFailureCode") == "E_RIG_LOAD_IO", "load code \(String(describing: evString(first, "layeredRigFailureCode")))")

    let renderFailure = Rig()
    renderFailure.renderError = Boom()
    let second = makeCoordinator(renderFailure)
    second.activate(binding: bindingA, sourceID: sourceID)
    run(renderFailure, second, ms: 300)
    try check(evString(second, "layeredRigFailureCode") == "E_RIG_GPU_FAILED", "render code \(String(describing: evString(second, "layeredRigFailureCode")))")
}

report("SW-F40") {
    let (rig, coordinator) = try loaded()
    coordinator.handleMemoryPressure(.critical)
    rig.advance(0)
    try check(rig.count("release") == 1, "setup: stopped")
    rig.locked { rig.availableCalls = 0 }
    for _ in 0..<300 {
        _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
        rig.advance(10)
    }
    let calls = rig.locked { rig.availableCalls }
    try check(calls <= 4, "availableMemoryBytes was read \(calls) times in 3 s while stopped")
}

report("SW-F41") {
    func rect(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) -> CGRect {
        CGRect(x: x, y: y, width: width, height: height)
    }
    let wide = BroadcastLayeredRigPlacement.containRect(sourceWidth: 384, sourceHeight: 384, in: rect(0, 0, 400, 100))
    try check(wide == rect(150, 0, 100, 100), "400x100 gave \(String(describing: wide))")
    let tall = BroadcastLayeredRigPlacement.containRect(sourceWidth: 384, sourceHeight: 384, in: rect(0, 0, 100, 400))
    try check(tall == rect(0, 150, 100, 100), "100x400 gave \(String(describing: tall))")
    let empty = BroadcastLayeredRigPlacement.containRect(sourceWidth: 384, sourceHeight: 384, in: rect(0, 0, 0, 100))
    try check(empty == nil, "0x100 gave \(String(describing: empty))")
    let notANumber = BroadcastLayeredRigPlacement.containRect(sourceWidth: 384, sourceHeight: 384, in: rect(0, 0, .nan, 100))
    try check(notANumber == nil, "NaN width gave \(String(describing: notANumber))")
}

struct SharedMotionVectors: Decodable {
    struct Layer: Decodable {
        struct Rect: Decodable {
            let y: Int
            let height: Int
        }
        let id: String
        let depth: Double
        let rect: Rect
    }
    struct Sequence: Decodable {
        struct Frame: Decodable {
            struct Expected: Decodable {
                let sway: [Double]
                let velocity: [Double]
                let input: [Double]
                let lastTimestampUs: Double?
                let remainder: Int
                let steps: Int
                let settled: Bool
                let uniformBits: [String: [UInt32]]
            }
            let nowUs: Double
            let pose: [Double]
            let expected: Expected
        }
        let name: String
        let frames: [Frame]
    }
    let neck: [Double]
    let sequences: [Sequence]
    let layers: [Layer]
}

func advance(_ state: SecondaryMotion, _ nowUs: Double, _ head: SIMD3<Double> = .zero) -> SecondaryMotion {
    state.advanced(yaw: head.x, pitch: head.y, roll: head.z, nowUs: nowUs)
}

func positiveZero(_ state: SecondaryMotion) -> Bool {
    state.settled && state.remainder == 0 &&
        [state.sway.x, state.sway.y, state.velocity.x, state.velocity.y].allSatisfy { $0.bitPattern == 0 }
}

report("SW-S1") {
    let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))
    let vectors = try JSONDecoder().decode(SharedMotionVectors.self, from: data)
    for sequence in vectors.sequences {
        var state = SecondaryMotion()
        for frame in sequence.frames {
            state = advance(state, frame.nowUs, SIMD3(frame.pose[0], frame.pose[1], frame.pose[2]))
            let expected = frame.expected
            let context = "\(sequence.name) at \(frame.nowUs) µs"
            for (actual, values) in [(state.sway, expected.sway), (state.velocity, expected.velocity), (state.input, expected.input)] {
                try check(abs(actual.x - values[0]) <= 1e-9 && abs(actual.y - values[1]) <= 1e-9, context)
            }
            try check(state.lastTimestampUs == expected.lastTimestampUs && state.remainder == expected.remainder, context)
            try check(state.steps == expected.steps && state.settled == expected.settled, context)
            if expected.settled { try check(positiveZero(state), context) }
            for layer in vectors.layers {
                let uniform = SecondaryMotion.layerUniform(
                    id: layer.id, depth: layer.depth, rectY: layer.rect.y, rectHeight: layer.rect.height,
                    neckY: vectors.neck[1], sway: state.sway
                )
                let bits = [uniform.x, uniform.y, uniform.z, uniform.w].map(\.bitPattern)
                try check(bits == expected.uniformBits[layer.id], "\(context), layer \(layer.id)")
            }
        }
    }
}

report("SW-S2") {
    let neutral = advance(SecondaryMotion(), 0)
    let head = SIMD3<Double>(1, -1, 0)
    let active = advance(neutral, 0, head)
    try check(active.velocity == SIMD2(-12, 12) && active.sway == .zero && active.steps == 0)
    try check(advance(active, 0, head) == active)
    for invalid: Double in [-1, .nan, .infinity, -.infinity, 0.5, 9_007_199_254_740_992] {
        try check(advance(active, invalid) == active)
    }
    try check(advance(advance(active, 1, head), 0) == advance(active, 1, head))
    try check(advance(SecondaryMotion(), 0, SIMD3(.nan, .infinity, -.infinity)).input == .zero)
    let clamped = advance(SecondaryMotion(), 0, SIMD3(2, -2, 2))
    try check(clamped.input == SIMD2(1, -1))
    try check(advance(clamped, 0, -head).velocity == SIMD2(18, -18))
    let beforeStep = advance(active, 8_333, head)
    try check(beforeStep.steps == 0 && beforeStep.remainder == 999_960)
    let afterStep = advance(beforeStep, 8_334)
    try check(afterStep.steps == 1 && afterStep.remainder == 80)
    try check(abs(afterStep.velocity.x - 1.6) <= 1e-9 && abs(afterStep.sway.x + 0.08666666666666667) <= 1e-9)
    for (elapsed, steps, remainder) in [(249_999.0, 29, 999_880), (250_000, 30, 0), (250_001, 30, 0), (999_999, 30, 0)] {
        let result = advance(active, elapsed, head)
        try check(result.steps == steps && result.remainder == remainder && !result.settled)
    }
    for elapsed: Double in [1_000_000, 1_000_001] {
        let result = advance(active, elapsed, -head)
        try check(positiveZero(result) && result.input == SIMD2(-1, 1) && result.lastTimestampUs == elapsed)
    }
    var corrupt = active
    corrupt.sway.y = .nan
    try check(positiveZero(advance(corrupt, 8_334, head)))
    var limit = active
    limit.sway = SIMD2(0.99, -0.99)
    limit.velocity = SIMD2(18, -18)
    let outward = advance(limit, 8_334, head)
    try check(outward.sway == SIMD2(1, -1) && outward.velocity == .zero)
    limit = outward
    limit.velocity = SIMD2(-1, 1)
    let inward = advance(limit, 16_667, head)
    try check(abs(inward.sway.x - 0.9827777777777778) <= 1e-9 && inward.sway.x == -inward.sway.y)
    try check(abs(inward.velocity.x + 2.066666666666667) <= 1e-9 && inward.velocity.x == -inward.velocity.y)
    for (position, speed, settled) in [(0.00009999999, 0.00099999999, true), (0.0001, 0.001, true),
                                        (0.00010000001, 0.001, false), (0.0001, 0.00100000001, false)] {
        let h = 1.0 / 120
        let prePosition = position - speed * h
        let preSpeed = (speed + 144 * prePosition * h) / (1 - 16 * h)
        var probe = neutral
        probe.settled = false
        probe.sway = SIMD2(prePosition, -prePosition)
        probe.velocity = SIMD2(preSpeed, -preSpeed)
        let result = advance(probe, 8_334)
        try check(result.settled == settled, "threshold: \(position), \(speed)")
        if settled { try check(positiveZero(result)) }
    }
}

report("SW-S3") {
    let inputs: [Double: SIMD3<Double>] = [
        0: SIMD3(-0.4, 0.3, 0), 222_222: SIMD3(0.7, -0.35, 0.1),
        355_556: SIMD3(-0.9, -0.35, 0.8), 588_889: SIMD3(0.4, 0.1, -0.6)
    ]
    let common = Set(inputs.keys).union((0...20).map { Double($0 * 100_000) })
    func replay(_ interval: Double) -> [SecondaryMotion] {
        var schedule = common
        for frame in 1...Int((2_000_000 / interval).rounded(.down)) {
            schedule.insert((Double(frame) * interval).rounded(.down))
        }
        var state = SecondaryMotion()
        var head = SIMD3<Double>.zero
        var totalSteps = 0
        var checkpoints: [SecondaryMotion] = []
        for nowUs in schedule.sorted() {
            head = inputs[nowUs] ?? head
            state = advance(state, nowUs, head)
            totalSteps += state.steps
            if common.contains(nowUs) {
                var snapshot = state
                snapshot.steps = totalSteps
                checkpoints.append(snapshot)
            }
        }
        return checkpoints
    }
    let expected = replay(1_000_000 / 120.0)
    for interval in [1_000_000 / 60.0, 1_000_000 / 30.0, 66_000, 133_000] {
        try check(replay(interval) == expected, "motion changed at interval \(interval)")
    }
}

report("SW-S4") {
    let (rig, coordinator) = try loaded()
    let fixed = pose(1, -1, 1)
    run(rig, coordinator, ms: 132, step: 66, pose: fixed)
    try check(rig.renderSways.count == 3 && rig.renderSways[0] == .zero && rig.renderSways[1] == .zero)
    try check(rig.renderSways[2] != .zero, "a held head pose did not animate")
    run(rig, coordinator, ms: 1_980, step: 66, pose: fixed)
    try check(rig.renderSways.last == Optional(.zero), "the final zero frame was not rendered")
    let renders = rig.renderSways.count
    let schedules = rig.scheduleCount
    rig.advance(500)
    try check(rig.scheduleCount == schedules && rig.renderSways.count == renders, "idle pass scheduled itself")
    run(rig, coordinator, ms: 264, step: 66, pose: fixed)
    try check(rig.renderSways.count == renders, "the still frame was not reused")
    run(rig, coordinator, ms: 264, step: 66, pose: pose(1, -1, 1, mouth: 1, blinkR: 1, breathing: 1))
    let expressionFrames = rig.renderSways.dropFirst(renders)
    try check(expressionFrames.count >= 2 && expressionFrames.allSatisfy { $0 == .zero })
}

func verifySourceSwitchDuringLoad() throws {
    let rig = Rig()
    let coordinator = makeCoordinator(rig)
    let nextPose = pose(-1)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    rig.setSample(sequence: 1, pose: pose(1))
    rig.setHook("load") {
        rig.setHook("load", nil)
        coordinator.activate(binding: bindingA, sourceID: "src-2")
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: pose(1))
    rig.advance(0)
    try check(backendOps(rig) == ["load(384)"], "source switch discarded the in-flight backend")
    try check(rig.count("render") == 0, "the outgoing pass rendered after the source switch")
    try check(coordinator.frame(for: bindingA, fallbackPose: nextPose) == nil, "old output was published")
    rig.advance(0)
    try check(backendOps(rig) == ["load(384)"], "the new source reloaded the package")
    try check(rig.renderPoses == [nextPose], "the new source did not render its own pose")
    try check(rig.renderSways == [.zero], "the new source did not start from rest")
    try check(coordinator.frame(for: bindingA, fallbackPose: nextPose) != nil, "the new source did not publish")
}

func verifyLoadInvalidation() throws {
    let invalidations: [(String, (Coord) -> Void)] = [
        ("binding switch", { $0.activate(binding: bindingB, sourceID: sourceID) }),
        ("deactivation", { $0.activate(binding: nil, sourceID: nil) }),
        ("release", { $0.releaseResources() })
    ]
    for (reason, invalidate) in invalidations {
        let rig = Rig()
        let coordinator = makeCoordinator(rig)
        coordinator.activate(binding: bindingA, sourceID: sourceID)
        rig.setHook("load") {
            rig.setHook("load", nil)
            invalidate(coordinator)
            coordinator.activate(binding: bindingA, sourceID: "src-2")
        }
        _ = coordinator.frame(for: bindingA, fallbackPose: pose(1))
        rig.advance(0)
        try check(backendOps(rig) == ["load(384)", "release"], "\(reason) did not discard the in-flight backend")
        try check(rig.count("render") == 0, "the invalidated pass rendered after \(reason)")
        try check(coordinator.frame(for: bindingA, fallbackPose: .neutral) == nil)
        rig.advance(0)
        try check(backendOps(rig) == ["load(384)", "release", "load(384)"], "\(reason) did not force a fresh load")
        try check(coordinator.frame(for: bindingA, fallbackPose: .neutral) != nil, "no frame after \(reason)")
    }
}

report("SW-S5") {
    try verifySourceSwitchDuringLoad()
    try verifyLoadInvalidation()
    let (rig, coordinator) = try loaded()
    let fixed = pose(1)
    run(rig, coordinator, ms: 132, step: 66, pose: fixed)
    try check(rig.renderSways.last != Optional(.zero))
    rig.setHook("render") {
        rig.setHook("render", nil)
        coordinator.activate(binding: bindingA, sourceID: "src-2")
    }
    run(rig, coordinator, ms: 66, step: 66, pose: fixed)
    try check(coordinator.evidence().staleDiscardCount == 1)
    try check(coordinator.frame(for: bindingA, fallbackPose: pose(-1)) == nil)
    rig.advance(66)
    try check(rig.renderSways.last == Optional(.zero), "same-binding source inherited motion")
    try check(rig.countPrefix("load") == 1, "same-binding source reloaded the package")

    rig.available = 8 * MiB
    rig.setHook("resize") {
        rig.setHook("resize", nil)
        coordinator.activate(binding: bindingA, sourceID: "src-3")
    }
    run(rig, coordinator, ms: 133, step: 133, pose: fixed)
    try check(coordinator.frame(for: bindingA, fallbackPose: fixed) == nil)
    rig.advance(133)
    try check(rig.count("resize(256)") == 1, "the new source repeated a completed backend resize")
    try check(coordinator.frame(for: bindingA, fallbackPose: fixed)?.edge == 256)
}

report("SW-S6") {
    let (rig, coordinator) = try loaded()
    let fixed = pose(1, -1)
    run(rig, coordinator, ms: 132, step: 66, pose: fixed)
    rig.available = 8 * MiB
    run(rig, coordinator, ms: 133, step: 133, pose: fixed)
    try check(rig.count("resize(256)") == 1 && rig.renderSways.last != Optional(.zero), "resize lost active motion")
    rig.available = 512 * MiB
    rig.renderError = Boom()
    run(rig, coordinator, ms: 133, step: 133, pose: fixed)
    try check(coordinator.evidence().status == "failed")
    rig.renderError = nil
    run(rig, coordinator, ms: 11_000, step: 133, pose: fixed)
    try check(rig.countPrefix("load") == 2 && rig.renderSways.last == Optional(.zero), "retry inherited motion")

    run(rig, coordinator, ms: 132, step: 66, pose: pose(-1))
    coordinator.handleMemoryPressure(.critical)
    try check(coordinator.frame(for: bindingA, fallbackPose: fixed) == nil)
    coordinator.handleMemoryPressure(.normal)
    run(rig, coordinator, ms: 12_000, step: 133, pose: fixed)
    try check(rig.countPrefix("load") == 3 && rig.renderSways.last == Optional(.zero), "stop recovery inherited motion")
}

report("SW-S7") {
    let (rig, coordinator) = try loaded()
    let fixed = pose(1, -1)
    var held = coordinator.frame(for: bindingA, fallbackPose: fixed)
    rig.advance(66)
    try check(held != nil && rig.renderSways.count == 2)
    run(rig, coordinator, ms: 66, step: 66, pose: pose(-1))
    try check(rig.renderSways.count == 2 && coordinator.evidence().outputBusySkipCount > 0)
    held = nil
    run(rig, coordinator, ms: 66, step: 66, pose: fixed)
    try check(rig.renderSways.count == 3)
    var expected = advance(SecondaryMotion(), Double(rig.renderStarts[0]) * 1_000, SIMD3(0.1, 0, 0))
    for now in rig.renderStarts.dropFirst() {
        expected = advance(expected, Double(now) * 1_000, SIMD3(1, -1, 0))
    }
    try check(rig.renderSways[2] == expected.sway, "motion incorporated an unpublished busy-frame pose")
}

report("SW-S8") {
    let rig = Rig()
    let coordinator = makeCoordinator(rig)
    coordinator.activate(binding: bindingA, sourceID: sourceID)
    rig.loadError = Failure(code: "E_PNG_DECODE")
    rig.setHook("load") {
        rig.setHook("load", nil)
        coordinator.activate(binding: bindingA, sourceID: "second")
        rig.advance(100)
    }
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(backendOps(rig) == ["load(384)", "release"], "the failed backend was not released")
    try check(coordinator.evidence().status == "failed", "the replacement source lost the load failure")
    try check(coordinator.evidence().failureCode == "E_PNG_DECODE", "the load failure code changed")

    rig.loadError = nil
    rig.advance(2_999)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.countPrefix("load") == 1, "retried before 3,000 ms from the failure")

    rig.advance(1)
    _ = coordinator.frame(for: bindingA, fallbackPose: fallbackPose)
    rig.advance(0)
    try check(rig.countPrefix("load") == 2, "did not retry 3,000 ms after the failure")
    try check(coordinator.frame(for: bindingA, fallbackPose: fallbackPose) != nil, "the retry did not publish")
}

print("coordinator-harness-done")
fflush(stdout)
