import CryptoKit
import Darwin
import Foundation

// Content address of a layered-rig package (PR 5 SPEC §3.2):
// SHA-256( domainTag ‖ for each file in contract order: UTF8(name) ‖ 0x00 ‖ UInt64BE(byteLength) ‖ bytes ).

enum BroadcastLayeredRigPackageDigest {
    static let domainTag = "mlc-layered-rig-package-v1\n"
    static let packageIDPrefix = "rig-"

    /// `rig.json` followed by the twenty layer textures in contract order.
    static var fileNames: [String] {
        ["rig.json"] + BroadcastLayeredRigPackageContract.layerIds.map { $0 + ".png" }
    }

    static func digest(files: [(name: String, bytes: Data)]) -> String? {
        var builder = BroadcastLayeredRigPackageDigestBuilder()
        for file in files {
            guard builder.beginFile(name: file.name, byteLength: UInt64(file.bytes.count)) else { return nil }
            guard builder.update(file.bytes) else { return nil }
        }
        return builder.finalize()
    }

    static func digest(directoryAtPath path: String) -> (digest: String?, code: String?) {
        let validation = BroadcastLayeredRigPackageContract.validateDirectory(atPath: path)
        guard validation.ok else { return (nil, validation.code ?? "E_FS_ROOT_INVALID") }
        let directory = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard directory >= 0 else { return (nil, "E_FS_ROOT_INVALID") }
        defer { close(directory) }

        var builder = BroadcastLayeredRigPackageDigestBuilder()
        var buffer = [UInt8](repeating: 0, count: 64 * 1024)
        for name in fileNames {
            let fd = openat(directory, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
            guard fd >= 0 else { return (nil, errno == ELOOP ? "E_FS_SYMLINK" : "E_FS_NOT_REGULAR") }
            defer { close(fd) }
            var info = stat()
            guard fstat(fd, &info) == 0, (info.st_mode & mode_t(S_IFMT)) == mode_t(S_IFREG), info.st_size >= 0 else {
                return (nil, "E_FS_NOT_REGULAR")
            }
            let expected = UInt64(info.st_size)
            guard builder.beginFile(name: name, byteLength: expected) else { return (nil, "E_FS_NOT_REGULAR") }
            var total: UInt64 = 0
            while true {
                let count = buffer.withUnsafeMutableBytes { read(fd, $0.baseAddress, $0.count) }
                if count < 0 && errno == EINTR { continue }
                guard count >= 0 else { return (nil, "E_FS_NOT_REGULAR") }
                if count == 0 { break }
                total += UInt64(count)
                guard total <= expected, builder.update(Data(buffer[0..<count])) else { return (nil, "E_FS_NOT_REGULAR") }
            }
            guard total == expected else { return (nil, "E_FS_NOT_REGULAR") }
        }
        guard let digest = builder.finalize() else { return (nil, "E_FS_NOT_REGULAR") }
        return (digest, nil)
    }

    static func packageID(forDigest digest: String) -> String {
        packageIDPrefix + digest
    }
}

/// Streaming form of the package digest. Files must be announced in contract order with their exact byte length.
struct BroadcastLayeredRigPackageDigestBuilder {
    private var hasher = SHA256()
    private var nextFileIndex = 0
    private var remainingBytes: UInt64 = 0
    private var failed = false

    init() {
        hasher.update(data: Data(BroadcastLayeredRigPackageDigest.domainTag.utf8))
    }

    mutating func beginFile(name: String, byteLength: UInt64) -> Bool {
        let names = BroadcastLayeredRigPackageDigest.fileNames
        guard !failed, remainingBytes == 0, nextFileIndex < names.count, names[nextFileIndex] == name else {
            failed = true
            return false
        }
        nextFileIndex += 1
        remainingBytes = byteLength
        var header = Data(name.utf8)
        header.append(0)
        var bigEndianLength = byteLength.bigEndian
        withUnsafeBytes(of: &bigEndianLength) { header.append(contentsOf: $0) }
        hasher.update(data: header)
        return true
    }

    mutating func update(_ bytes: Data) -> Bool {
        guard !failed, UInt64(bytes.count) <= remainingBytes else {
            failed = true
            return false
        }
        remainingBytes -= UInt64(bytes.count)
        hasher.update(data: bytes)
        return true
    }

    func finalize() -> String? {
        guard !failed, remainingBytes == 0, nextFileIndex == BroadcastLayeredRigPackageDigest.fileNames.count else {
            return nil
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
