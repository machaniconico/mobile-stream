import Foundation

final class FaceTrackerSessionCoordinator<Frame> {
    enum Permission {
        case authorized, notDetermined, denied
    }

    enum StartResult {
        case started, cancelled, permissionDenied, failed(Error)
    }

    struct Capture {
        let source: AnyObject
        let started: Bool
        let teardown: () -> Void
    }

    private struct PendingStart {
        let generation: UInt64
        var completions: [(StartResult) -> Void]
    }

    private struct FrameOwner {
        let source: AnyObject
        let generation: UInt64
        var frame: Frame?
    }

    private let queue: DispatchQueue
    private let permission: () -> Permission
    private let requestPermission: (@escaping (Bool) -> Void) -> Void
    private let openCapture: () throws -> Capture
    private var generation: UInt64 = 0
    private var pending: PendingStart?
    private var capture: Capture?
    private let frameLock = NSLock()
    private var frameOwner: FrameOwner?

    init(
        queue: DispatchQueue,
        permission: @escaping () -> Permission,
        requestPermission: @escaping (@escaping (Bool) -> Void) -> Void,
        openCapture: @escaping () throws -> Capture
    ) {
        self.queue = queue
        self.permission = permission
        self.requestPermission = requestPermission
        self.openCapture = openCapture
    }

    func start(_ complete: @escaping (StartResult) -> Void) {
        queue.async {
            if self.capture != nil {
                complete(.started)
                return
            }
            if self.pending != nil {
                self.pending?.completions.append(complete)
                return
            }

            self.generation += 1
            let generation = self.generation
            self.pending = PendingStart(generation: generation, completions: [complete])
            switch self.permission() {
            case .authorized:
                self.finishPermission(generation: generation, granted: true)
            case .denied:
                self.finishPermission(generation: generation, granted: false)
            case .notDetermined:
                self.requestPermission { [weak self] granted in
                    guard let self else { return }
                    self.queue.async {
                        self.finishPermission(generation: generation, granted: granted)
                    }
                }
            }
        }
    }

    func stop(_ complete: @escaping () -> Void) {
        queue.async {
            let cancelled = self.pending
            self.pending = nil
            self.retireCapture()
            cancelled?.completions.forEach { $0(.cancelled) }
            complete()
        }
    }

    func fail(source: AnyObject) {
        queue.async {
            guard self.capture?.source === source else { return }
            self.retireCapture()
        }
    }

    func generation(for source: AnyObject) -> UInt64? {
        withFrameLock {
            guard let frameOwner, frameOwner.source === source else { return nil }
            return frameOwner.generation
        }
    }

    @discardableResult
    func publish(_ frame: Frame?, generation: UInt64) -> Bool {
        withFrameLock {
            guard frameOwner?.generation == generation else { return false }
            frameOwner?.frame = frame
            return true
        }
    }

    func readFrame() -> Frame? {
        withFrameLock { frameOwner?.frame }
    }

    private func finishPermission(generation: UInt64, granted: Bool) {
        guard let pending, pending.generation == generation else { return }
        self.pending = nil
        guard granted else {
            pending.completions.forEach { $0(.permissionDenied) }
            return
        }

        let result: StartResult
        do {
            let opened = try openCapture()
            if opened.started {
                capture = opened
                withFrameLock {
                    frameOwner = FrameOwner(source: opened.source, generation: generation, frame: nil)
                }
                result = .started
            } else {
                opened.teardown()
                result = .cancelled
            }
        } catch {
            result = .failed(error)
        }
        pending.completions.forEach { $0(result) }
    }

    private func retireCapture() {
        let retired = capture
        capture = nil
        withFrameLock { frameOwner = nil }
        // A sample callback may still finish while the platform stops capture.
        retired?.teardown()
    }

    private func withFrameLock<T>(_ body: () -> T) -> T {
        frameLock.lock()
        defer { frameLock.unlock() }
        return body()
    }
}
