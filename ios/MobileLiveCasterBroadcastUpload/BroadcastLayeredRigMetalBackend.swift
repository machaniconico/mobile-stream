import CoreGraphics
import Darwin
import Foundation
import Metal

/// The Metal implementation of the coordinator backend. Every method runs on the coordinator's worker.
final class BroadcastLayeredRigMetalBackend: BroadcastLayeredRigFrameBackend {
    enum Phase {
        case load
        case render
    }

    private let renderer: BroadcastLayeredRigMetalRenderer

    init(device: MTLDevice) throws {
        do {
            renderer = try BroadcastLayeredRigMetalRenderer(device: device)
        } catch {
            throw BroadcastLayeredRigFailure(code: "E_RIG_GPU_UNSUPPORTED")
        }
    }

    func load(directory: URL, outputEdge: Int) throws {
        do {
            try renderer.load(directory: directory, width: outputEdge, height: outputEdge)
        } catch {
            throw BroadcastLayeredRigFailure(code: Self.failureCode(for: error, phase: .load))
        }
    }

    func resizeOutput(edge: Int) throws {
        do {
            try renderer.resizeOutput(width: edge, height: edge)
        } catch {
            throw BroadcastLayeredRigFailure(code: Self.failureCode(for: error, phase: .render))
        }
    }

    func render(pose: BroadcastLayeredRigPoseValues, seconds: Double, sway: SIMD2<Double>? = nil) throws -> CGImage {
        let frame: BroadcastLayeredRigFrame?
        do {
            frame = try renderer.render(pose: Self.pose(from: pose), seconds: seconds, sway: sway)
        } catch {
            throw BroadcastLayeredRigFailure(code: Self.failureCode(for: error, phase: .render))
        }
        guard let frame, let image = frame.makeCGImage() else {
            throw BroadcastLayeredRigFailure(code: "E_RIG_GPU_FAILED")
        }
        return image
    }

    func release() {
        renderer.release()
    }

    /// Reads the package's digest and measure without decoding PNGs. The two parent directories
    /// (`scene-assets` and `layered-rig-packages`) must be real directories, not symbolic links.
    static func inspect(directory: URL) throws -> BroadcastLayeredRigPackageInspection {
        let packagesRoot = directory.deletingLastPathComponent()
        let sceneAssets = packagesRoot.deletingLastPathComponent()
        guard isRealDirectory(packagesRoot.path), isRealDirectory(sceneAssets.path) else {
            throw BroadcastLayeredRigFailure(code: "E_FS_ROOT_INVALID")
        }
        let result = BroadcastLayeredRigPackageDigest.digest(directoryAtPath: directory.path)
        guard let digest = result.digest else {
            throw BroadcastLayeredRigFailure(code: result.code ?? "E_RIG_LOAD_IO")
        }
        guard let rigJSON = readFile(directory: directory.path, name: "rig.json", limit: 262_144) else {
            throw BroadcastLayeredRigFailure(code: "E_RIG_LOAD_IO")
        }
        var lengths: [UInt64] = []
        for id in BroadcastLayeredRigPackageContract.layerIds {
            guard let length = regularFileSize(directory.appendingPathComponent(id + ".png").path) else {
                throw BroadcastLayeredRigFailure(code: "E_RIG_LOAD_IO")
            }
            lengths.append(length)
        }
        guard let measure = BroadcastLayeredRigPackageMeasure.measure(rigJSON: rigJSON, pngByteLengths: lengths) else {
            throw BroadcastLayeredRigFailure(code: "E_RIG_LOAD_IO")
        }
        return BroadcastLayeredRigPackageInspection(measure: measure, digest: digest)
    }

    static func failureCode(for error: Error, phase: Phase) -> String {
        if let failure = error as? BroadcastLayeredRigFailure {
            return failure.code
        }
        if let rigError = error as? BroadcastLayeredRigError {
            switch rigError {
            case .package(let code): return code
            case .pngDecode: return "E_PNG_DECODE"
            case .pngDimensions: return "E_PNG_DECODE_SIZE"
            case .gpuAllocation, .commandFailed: return "E_RIG_GPU_FAILED"
            }
        }
        switch phase {
        case .load: return "E_RIG_LOAD_IO"
        case .render: return "E_RIG_GPU_FAILED"
        }
    }

    static func pose(from values: BroadcastLayeredRigPoseValues) -> BroadcastLayeredRigPose {
        BroadcastLayeredRigPose(
            yaw: Float(values.headYaw), pitch: Float(values.headPitch), roll: Float(values.headRoll),
            blinkL: Float(values.blinkL), blinkR: Float(values.blinkR), mouth: Float(values.mouthOpen),
            breathing: Float(values.breathing)
        )
    }

    private static func isRealDirectory(_ path: String) -> Bool {
        var info = stat()
        guard lstat(path, &info) == 0 else { return false }
        return (info.st_mode & S_IFMT) == S_IFDIR
    }

    private static func regularFileSize(_ path: String) -> UInt64? {
        var info = stat()
        guard lstat(path, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, info.st_size >= 0 else { return nil }
        return UInt64(info.st_size)
    }

    private static func readFile(directory: String, name: String, limit: Int) -> Data? {
        let root = open(directory, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard root >= 0 else { return nil }
        defer { close(root) }
        let fd = openat(root, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG,
              info.st_size >= 0, info.st_size <= off_t(limit) else {
            return nil
        }
        let count = Int(info.st_size)
        var bytes = Data(count: count)
        let complete: Bool = bytes.withUnsafeMutableBytes { buffer in
            guard let base = buffer.baseAddress else { return count == 0 }
            var offset = 0
            while offset < count {
                let copied = read(fd, base.advanced(by: offset), count - offset)
                if copied < 0, errno == EINTR { continue }
                guard copied > 0 else { return false }
                offset += copied
            }
            return true
        }
        return complete ? bytes : nil
    }
}
