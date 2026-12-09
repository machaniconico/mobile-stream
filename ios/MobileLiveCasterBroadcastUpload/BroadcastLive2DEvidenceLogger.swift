import Dispatch
import Foundation
import os

final class BroadcastLive2DEvidenceLogger {
    private let lock = NSRecursiveLock()
    private let now: () -> TimeInterval
    private let schedule: (TimeInterval, @escaping () -> Void) -> Void
    private let log: (String) -> Void

    private var lastLogged: String?
    private var lastLoggedAt: TimeInterval?
    private var pending: String?
    private var callback: UUID?

    init(
        now: @escaping () -> TimeInterval,
        schedule: @escaping (TimeInterval, @escaping () -> Void) -> Void,
        log: @escaping (String) -> Void
    ) {
        self.now = now
        self.schedule = schedule
        self.log = log
    }

    #if DEBUG
    @available(macOS 11.0, iOS 14.0, *)
    convenience init() {
        let logger = Logger(
            subsystem: Bundle.main.bundleIdentifier ?? "MobileLiveCaster",
            category: "LiveCasterLive2DEvidence"
        )
        self.init(
            now: { ProcessInfo.processInfo.systemUptime },
            schedule: { delay, work in
                DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + delay, execute: DispatchWorkItem(block: work))
            },
            log: { json in logger.info("\(json, privacy: .public)") }
        )
    }
    #endif

    func submit(_ json: String) {
        lock.lock()
        pending = json == lastLogged ? nil : json
        drain()
        lock.unlock()
    }

    func flush() {
        lock.lock()
        callback = nil
        logPending(at: now())
        lock.unlock()
    }

    // The scheduler defers callbacks. Serialize emission with submit and flush.
    private func drain() {
        guard pending != nil else {
            callback = nil
            return
        }
        let time = now()
        guard let lastLoggedAt, time >= lastLoggedAt, time < lastLoggedAt + 1 else {
            callback = nil
            logPending(at: time)
            return
        }
        guard callback == nil else { return }
        let token = UUID()
        callback = token
        schedule(lastLoggedAt + 1 - time) { [weak self] in
            guard let self else { return }
            self.lock.lock()
            defer { self.lock.unlock() }
            guard self.callback == token else { return }
            self.callback = nil
            self.drain()
        }
    }

    private func logPending(at time: TimeInterval) {
        guard let json = pending else { return }
        pending = nil
        lastLogged = json
        lastLoggedAt = time
        log(json)
    }
}
