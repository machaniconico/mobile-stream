// FaceTrackerSessionCoordinatorTests.swift: standalone host tests (do not name this file main.swift).
// Build: xcrun swiftc -sanitize=thread -o fttests FaceTrackerSessionCoordinator.swift FaceTrackerSessionCoordinatorTests.swift && ./fttests
// Assumptions: completions run on the injected queue; permission callbacks hop onto it before resolving.
import Foundation
import Dispatch

final class Locked<T>: @unchecked Sendable {
    private var v: T
    private let l = NSLock()
    init(_ v: T) { self.v = v }
    @discardableResult func with<R>(_ f: (inout T) -> R) -> R { l.lock(); defer { l.unlock() }; return f(&v) }
    var value: T { with { $0 } }
}

let failures = Locked(0)
func check(_ ok: @autoclosure () -> Bool, _ msg: String, line: Int = #line) {
    if !ok() { failures.with { $0 += 1 }; print("FAIL [line \(line)] \(msg)") }
}

typealias Coord = FaceTrackerSessionCoordinator<Int>
struct OpenError: Error {}
final class FakeSource {}
enum OpenMode { case ok, throwing, notStarted }

func name(_ r: Coord.StartResult) -> String {
    switch r {
    case .started: return "started"
    case .cancelled: return "cancelled"
    case .permissionDenied: return "denied"
    case .failed: return "failed"
    }
}

final class Harness {
    let q = DispatchQueue(label: "test.owner")
    let perm = Locked<Coord.Permission>(.authorized)
    let requests = Locked<[(Bool) -> Void]>([])
    let autoGrant = Locked(false)
    let mode = Locked(OpenMode.ok)
    let opens = Locked(0), teardowns = Locked(0)
    let gate = Locked<DispatchSemaphore?>(nil)
    let teardownEntered = DispatchSemaphore(value: 0)
    let sources = Locked<[FakeSource]>([])
    let log = Locked<[String]>([])
    var c: Coord!

    init() {
        c = Coord(queue: q,
            permission: { self.perm.value },
            requestPermission: { cb in
                if self.autoGrant.value { DispatchQueue.global().async { cb(true) } }
                else { self.requests.with { $0.append(cb) } }
            },
            openCapture: {
                self.opens.with { $0 += 1 }
                let m = self.mode.value
                if m == .throwing { throw OpenError() }
                let s = FakeSource()
                self.sources.with { $0.append(s) }
                return Coord.Capture(source: s, started: m == .ok, teardown: {
                    self.teardownEntered.signal()
                    self.gate.value?.wait()
                    self.teardowns.with { $0 += 1 }
                })
            })
    }
    var last: FakeSource? { sources.value.last }
    func gen() -> UInt64? { last.flatMap { c.generation(for: $0) } }
    func start(_ tag: String) { c.start { [log] r in log.with { $0.append("\(tag):\(name(r))") } } }
    func stop(_ tag: String = "stop") { c.stop { [log] in log.with { $0.append(tag) } } }
    func drain() { q.sync {}; q.sync {} }
    func count(_ s: String) -> Int { log.value.filter { $0 == s }.count }
}

func testStartupAndDuplicateRunning() {
    let h = Harness()
    h.start("A"); h.drain()
    check(h.log.value == ["A:started"], "A started \(h.log.value)")
    guard let g = h.gen() else { return check(false, "no generation for running source") }
    check(h.c.readFrame() == nil, "fresh session starts with nil frame")
    check(h.c.publish(7, generation: g), "publish with current token accepted")
    check(h.c.readFrame() == 7, "published frame visible")
    h.start("B"); h.drain()
    check(h.count("B:started") == 1, "duplicate start while running completes started")
    check(h.opens.value == 1 && h.teardowns.value == 0, "duplicate running does not reopen")
    check(h.gen() == g && h.c.readFrame() == 7, "duplicate running does not reset token/frame")
}

func testStopWhilePermissionPending(lateAnswer: Bool) {
    let h = Harness(); h.perm.with { $0 = .notDetermined }
    h.start("A"); h.start("A2"); h.drain()
    check(h.requests.value.count == 1, "duplicate pending start joins single request")
    check(h.log.value.isEmpty, "nothing settles while permission pending")
    h.stop(); h.drain()
    check(h.count("A:cancelled") == 1 && h.count("A2:cancelled") == 1 && h.count("stop") == 1,
          "stop cancels pending starts once \(h.log.value)")
    h.start("B"); h.drain()
    check(h.requests.value.count == 2, "B issues its own permission request")
    h.requests.value[0](lateAnswer); h.drain()
    check(h.opens.value == 0, "late answer (\(lateAnswer)) cannot open capture")
    check(h.log.value.count == 3, "late answer (\(lateAnswer)) settles neither A nor B \(h.log.value)")
    h.requests.value[1](true); h.drain()
    check(h.count("B:started") == 1 && h.opens.value == 1, "B starts on its own grant")
    check(h.count("A:cancelled") == 1 && h.count("A2:cancelled") == 1, "A never resettled")
}

func testPermissionDenied() {
    let h = Harness(); h.perm.with { $0 = .denied }
    h.start("A"); h.drain()
    check(h.log.value == ["A:denied"] && h.opens.value == 0 && h.requests.value.isEmpty, "denied: no request, no open")
    h.perm.with { $0 = .notDetermined }
    h.start("B"); h.drain()
    h.requests.value.first?(false); h.drain()
    check(h.count("B:denied") == 1 && h.opens.value == 0, "user deny -> permissionDenied, no open")
}

func testStaleSourceIgnored() {
    let h = Harness()
    h.start("A"); h.drain()
    guard let srcA = h.last, let gA = h.c.generation(for: srcA) else { return check(false, "A missing") }
    _ = h.c.publish(1, generation: gA)
    h.stop(); h.start("B"); h.drain()
    guard let srcB = h.last, srcB !== srcA, let gB = h.c.generation(for: srcB) else { return check(false, "B missing") }
    check(gB > gA, "token strictly increases across owners")
    check(h.c.readFrame() == nil, "B starts with nil frame")
    check(h.c.generation(for: srcA) == nil, "old source retired")
    check(!h.c.publish(9, generation: gA), "stale write rejected")
    check(h.c.publish(3, generation: gB), "current write accepted")
    check(!h.c.publish(nil, generation: gA) && h.c.readFrame() == 3, "stale clear rejected")
    h.c.fail(source: srcA); h.drain()
    check(h.c.readFrame() == 3 && h.c.generation(for: srcB) == gB, "stale fail ignored")
    check(h.teardowns.value == 1 && h.opens.value == 2, "only A torn down")
}

func testOpenFailures() {
    let h = Harness(); h.mode.with { $0 = .throwing }
    h.start("A"); h.drain()
    check(h.log.value == ["A:failed"] && h.teardowns.value == 0, "throwing open -> failed, no teardown")
    h.mode.with { $0 = .notStarted }
    h.start("B"); h.drain()
    check(h.count("B:cancelled") == 1 && h.teardowns.value == 1, "backend nonstart torn down and cancelled")
    check(h.gen() == nil && h.c.readFrame() == nil, "nonstarted source never owns session")
    h.stop(); h.drain()
    check(h.teardowns.value == 1 && h.count("stop") == 1, "no double teardown after nonstart")
}

func testCurrentFailure() {
    let h = Harness(); h.start("A"); h.drain()
    guard let src = h.last, let g = h.c.generation(for: src) else { return check(false, "A missing") }
    _ = h.c.publish(4, generation: g)
    h.c.fail(source: src); h.drain()
    check(h.c.readFrame() == nil && h.c.generation(for: src) == nil, "failure clears frame and retires source")
    check(h.teardowns.value == 1 && h.log.value == ["A:started"], "failure releases without second completion")
    check(!h.c.publish(5, generation: g), "failed token rejected")
    h.stop(); h.stop(); h.drain()
    check(h.count("stop") == 2 && h.teardowns.value == 1, "stop after failure is idempotent")
    h.start("B"); h.drain()
    check(h.count("B:started") == 1 && h.opens.value == 2, "restart after failure")
}

func testStopOrderingWithBlockedTeardown() {
    let h = Harness(); h.start("A"); h.drain()
    guard let g = h.gen() else { return check(false, "A missing") }
    _ = h.c.publish(1, generation: g)
    let gate = DispatchSemaphore(value: 0); h.gate.with { $0 = gate }
    h.stop()
    check(h.teardownEntered.wait(timeout: .now() + 5) == .success, "teardown entered")
    check(h.c.readFrame() == nil, "frame invalidated before teardown")
    let done = DispatchSemaphore(value: 0), res = Locked(true)
    DispatchQueue.global().async { let ok = h.c.publish(2, generation: g); res.with { $0 = ok }; done.signal() }
    check(done.wait(timeout: .now() + 2) == .success, "publish with old token does not block during teardown")
    check(!res.value, "old token rejected during teardown")
    check(h.count("stop") == 0, "stop not acked before teardown finishes")
    gate.signal(); h.drain()
    check(h.count("stop") == 1 && h.teardowns.value == 1, "stop acked after teardown")
}

func testIdleStopAndTokens() {
    let h = Harness()
    h.stop("s1"); h.stop("s2"); h.drain()
    check(h.log.value == ["s1", "s2"] && h.opens.value == 0 && h.teardowns.value == 0, "idle stop idempotent")
    var gens: [UInt64] = []
    for i in 0..<5 { h.start("T\(i)"); h.drain(); if let g = h.gen() { gens.append(g) }; h.stop(); h.drain() }
    check(gens.count == 5 && zip(gens, gens.dropFirst()).allSatisfy { pair in pair.0 < pair.1 }, "tokens strictly increasing \(gens)")
    check(h.opens.value == 5 && h.teardowns.value == 5, "open/teardown balanced")
}

func testStress() {
    let h = Harness(); h.autoGrant.with { $0 = true }
    let group = DispatchGroup()
    let starts = Locked(0), stops = Locked(0), startDone = Locked(0), stopDone = Locked(0), bad = Locked(0)
    DispatchQueue.concurrentPerform(iterations: 10_000) { i in
        if i % 500 == 0 { h.perm.with { $0 = ($0 == .authorized ? .notDetermined : .authorized) } }
        switch i % 3 {
        case 0:
            starts.with { $0 += 1 }; group.enter()
            h.c.start { r in
                switch r { case .started, .cancelled: break; default: bad.with { $0 += 1 } }
                startDone.with { $0 += 1 }; group.leave()
            }
        case 1:
            stops.with { $0 += 1 }; group.enter()
            h.c.stop { stopDone.with { $0 += 1 }; group.leave() }
        default:
            if let s = h.last, let g = h.c.generation(for: s) { _ = h.c.publish(i, generation: g) }
            _ = h.c.readFrame()
        }
    }
    group.enter(); h.c.stop { group.leave() }
    check(group.wait(timeout: .now() + 60) == .success, "all completions delivered")
    h.drain()
    check(startDone.value == starts.value, "each start completed once \(startDone.value)/\(starts.value)")
    check(stopDone.value == stops.value, "each stop acked once \(stopDone.value)/\(stops.value)")
    check(bad.value == 0, "no unexpected start results")
    check(h.c.readFrame() == nil && h.gen() == nil, "final state empty")
    check(h.opens.value == h.teardowns.value, "every opened capture torn down \(h.opens.value)/\(h.teardowns.value)")
}

@main struct FaceTrackerSessionCoordinatorTests {
    static func main() {
        let tests: [(String, () -> Void)] = [
            ("startupAndDuplicateRunning", testStartupAndDuplicateRunning),
            ("stopWhilePending/lateGrant", { testStopWhilePermissionPending(lateAnswer: true) }),
            ("stopWhilePending/lateDeny", { testStopWhilePermissionPending(lateAnswer: false) }),
            ("permissionDenied", testPermissionDenied),
            ("staleSourceIgnored", testStaleSourceIgnored),
            ("openFailures", testOpenFailures),
            ("currentFailure", testCurrentFailure),
            ("stopOrderingWithBlockedTeardown", testStopOrderingWithBlockedTeardown),
            ("idleStopAndTokens", testIdleStopAndTokens),
            ("stress", testStress),
        ]
        for (n, t) in tests { print("RUN \(n)"); t() }
        let f = failures.value
        print(f == 0 ? "ALL PASSED" : "\(f) FAILURE(S)")
        exit(f == 0 ? 0 : 1)
    }
}
