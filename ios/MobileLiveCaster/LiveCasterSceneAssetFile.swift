import Darwin
import Foundation

enum LiveCasterSceneAssetFile {
    static let stagingFilePrefix = ".scene-asset-staging-"

    private static let copyLock = NSLock()
    private static let bufferSize = 64 * 1024

    static func copy(
        from sourceURL: URL,
        into destinationDirectory: URL,
        destinationFileName: String,
        maximumBytes: Int64,
        shouldContinue: () -> Bool = { true }
    ) throws -> URL {
        copyLock.lock()
        defer { copyLock.unlock() }

        guard sourceURL.isFileURL, destinationDirectory.isFileURL else {
            throw SceneAssetFileError.invalidURL
        }
        guard maximumBytes > 0 else {
            throw SceneAssetFileError.invalidMaximumSize
        }
        try validateDestinationFileName(destinationFileName)
        try requireActive(shouldContinue)
        try ensureDestinationDirectory(destinationDirectory)

        let directoryDescriptor = open(
            destinationDirectory.path,
            O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        )
        guard directoryDescriptor >= 0 else {
            throw SceneAssetFileError.destinationUnavailable
        }
        defer { close(directoryDescriptor) }

        try scavengeStagingFiles(in: destinationDirectory, directoryDescriptor: directoryDescriptor)
        try requireDestinationAbsent(destinationFileName, directoryDescriptor: directoryDescriptor)

        let sourceDescriptor = open(sourceURL.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC)
        guard sourceDescriptor >= 0 else {
            throw SceneAssetFileError.sourceUnavailable
        }
        defer { close(sourceDescriptor) }

        var sourceMetadata = stat()
        guard fstat(sourceDescriptor, &sourceMetadata) == 0 else {
            throw SceneAssetFileError.sourceUnavailable
        }
        let sourceIdentity = FileIdentity(sourceMetadata)
        guard sourceIdentity.isRegularFile else {
            throw SceneAssetFileError.sourceIsNotRegularFile
        }
        guard sourceIdentity.size > 0 else {
            throw SceneAssetFileError.sourceIsEmpty
        }
        guard sourceIdentity.size <= maximumBytes else {
            throw SceneAssetFileError.sourceTooLarge
        }

        let stagingFileName = "\(stagingFilePrefix)\(UUID().uuidString)"
        let stagingDescriptor = stagingFileName.withCString { stagingName in
            openat(
                directoryDescriptor,
                stagingName,
                O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
                mode_t(S_IRUSR | S_IWUSR)
            )
        }
        guard stagingDescriptor >= 0 else {
            throw SceneAssetFileError.stagingUnavailable
        }
        var stagingDescriptorOpen = true
        var stagingCommitted = false
        defer {
            if stagingDescriptorOpen {
                close(stagingDescriptor)
            }
            if !stagingCommitted {
                stagingFileName.withCString { stagingName in
                    _ = unlinkat(directoryDescriptor, stagingName, 0)
                }
            }
        }

        var buffer = [UInt8](repeating: 0, count: bufferSize)
        var copiedBytes: Int64 = 0
        while true {
            try requireActive(shouldContinue)
            let count = try buffer.withUnsafeMutableBytes { bytes -> Int in
                guard let baseAddress = bytes.baseAddress else {
                    throw SceneAssetFileError.copyFailed
                }
                return try readRetryingInterrupts(
                    descriptor: sourceDescriptor,
                    buffer: baseAddress,
                    count: bytes.count
                )
            }
            if count == 0 {
                break
            }
            guard copiedBytes <= maximumBytes - Int64(count) else {
                throw SceneAssetFileError.sourceTooLarge
            }
            try buffer.withUnsafeBytes { bytes in
                guard let baseAddress = bytes.baseAddress else {
                    throw SceneAssetFileError.copyFailed
                }
                try writeAll(
                    descriptor: stagingDescriptor,
                    buffer: baseAddress,
                    count: count
                )
            }
            copiedBytes += Int64(count)
        }
        guard copiedBytes == sourceIdentity.size else {
            throw SceneAssetFileError.sourceChanged
        }
        guard fsync(stagingDescriptor) == 0 else {
            throw SceneAssetFileError.syncFailed
        }

        var finalSourceMetadata = stat()
        guard fstat(sourceDescriptor, &finalSourceMetadata) == 0,
              FileIdentity(finalSourceMetadata) == sourceIdentity else {
            throw SceneAssetFileError.sourceChanged
        }
        try requireActive(shouldContinue)

        let closeResult = close(stagingDescriptor)
        stagingDescriptorOpen = false
        guard closeResult == 0 else {
            throw SceneAssetFileError.syncFailed
        }

        let renameResult = stagingFileName.withCString { stagingName in
            destinationFileName.withCString { destinationName in
                renameatx_np(
                    directoryDescriptor,
                    stagingName,
                    directoryDescriptor,
                    destinationName,
                    UInt32(RENAME_EXCL)
                )
            }
        }
        guard renameResult == 0 else {
            if errno == EEXIST {
                throw SceneAssetFileError.destinationExists
            }
            throw SceneAssetFileError.commitFailed
        }
        stagingCommitted = true
        guard fsync(directoryDescriptor) == 0 else {
            destinationFileName.withCString { destinationName in
                _ = unlinkat(directoryDescriptor, destinationName, 0)
            }
            _ = fsync(directoryDescriptor)
            throw SceneAssetFileError.syncFailed
        }
        return destinationDirectory.appendingPathComponent(destinationFileName, isDirectory: false)
    }

    private static func validateDestinationFileName(_ value: String) throws {
        guard !value.isEmpty,
              value != ".",
              value != "..",
              value == URL(fileURLWithPath: value).lastPathComponent,
              !value.contains("/"),
              !value.contains("\\"),
              !value.hasPrefix(stagingFilePrefix) else {
            throw SceneAssetFileError.invalidDestinationFileName
        }
    }

    private static func ensureDestinationDirectory(_ destinationDirectory: URL) throws {
        do {
            try FileManager.default.createDirectory(
                at: destinationDirectory,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700]
            )
        } catch {
            throw SceneAssetFileError.destinationUnavailable
        }

        var metadata = stat()
        guard lstat(destinationDirectory.path, &metadata) == 0,
              (metadata.st_mode & S_IFMT) == S_IFDIR else {
            throw SceneAssetFileError.destinationUnavailable
        }
    }

    private static func scavengeStagingFiles(
        in destinationDirectory: URL,
        directoryDescriptor: Int32
    ) throws {
        let entries: [String]
        do {
            entries = try FileManager.default.contentsOfDirectory(atPath: destinationDirectory.path)
        } catch {
            throw SceneAssetFileError.destinationUnavailable
        }
        for entry in entries where entry.hasPrefix(stagingFilePrefix) {
            let result = entry.withCString { name in
                unlinkat(directoryDescriptor, name, 0)
            }
            guard result == 0 || errno == ENOENT else {
                throw SceneAssetFileError.stagingCleanupFailed
            }
        }
    }

    private static func requireDestinationAbsent(
        _ destinationFileName: String,
        directoryDescriptor: Int32
    ) throws {
        var metadata = stat()
        errno = 0
        let result = destinationFileName.withCString { name in
            fstatat(directoryDescriptor, name, &metadata, AT_SYMLINK_NOFOLLOW)
        }
        if result == 0 {
            throw SceneAssetFileError.destinationExists
        }
        guard errno == ENOENT else {
            throw SceneAssetFileError.destinationUnavailable
        }
    }

    private static func requireActive(_ shouldContinue: () -> Bool) throws {
        guard shouldContinue() else {
            throw SceneAssetFileError.copyCancelled
        }
    }

    private static func readRetryingInterrupts(
        descriptor: Int32,
        buffer: UnsafeMutableRawPointer,
        count: Int
    ) throws -> Int {
        while true {
            let result = Darwin.read(descriptor, buffer, count)
            if result >= 0 {
                return result
            }
            if errno != EINTR {
                throw SceneAssetFileError.copyFailed
            }
        }
    }

    private static func writeAll(
        descriptor: Int32,
        buffer: UnsafeRawPointer,
        count: Int
    ) throws {
        var offset = 0
        while offset < count {
            let result = Darwin.write(descriptor, buffer.advanced(by: offset), count - offset)
            if result > 0 {
                offset += result
            } else if result < 0, errno == EINTR {
                continue
            } else {
                throw SceneAssetFileError.copyFailed
            }
        }
    }

    private struct FileIdentity: Equatable {
        let device: UInt64
        let inode: UInt64
        let mode: mode_t
        let size: Int64
        let modificationSeconds: Int64
        let modificationNanoseconds: Int64
        let changeSeconds: Int64
        let changeNanoseconds: Int64

        init(_ metadata: stat) {
            device = UInt64(metadata.st_dev)
            inode = UInt64(metadata.st_ino)
            mode = metadata.st_mode
            size = metadata.st_size
            modificationSeconds = Int64(metadata.st_mtimespec.tv_sec)
            modificationNanoseconds = Int64(metadata.st_mtimespec.tv_nsec)
            changeSeconds = Int64(metadata.st_ctimespec.tv_sec)
            changeNanoseconds = Int64(metadata.st_ctimespec.tv_nsec)
        }

        var isRegularFile: Bool {
            (mode & S_IFMT) == S_IFREG
        }
    }

    private enum SceneAssetFileError: LocalizedError {
        case invalidURL
        case invalidMaximumSize
        case invalidDestinationFileName
        case destinationUnavailable
        case destinationExists
        case sourceUnavailable
        case sourceIsNotRegularFile
        case sourceIsEmpty
        case sourceTooLarge
        case sourceChanged
        case copyCancelled
        case stagingUnavailable
        case stagingCleanupFailed
        case copyFailed
        case syncFailed
        case commitFailed

        var errorDescription: String? {
            switch self {
            case .invalidURL:
                return "Scene asset URLs must be local file URLs"
            case .invalidMaximumSize:
                return "Scene asset size policy is invalid"
            case .invalidDestinationFileName:
                return "Scene asset destination name is invalid"
            case .destinationUnavailable:
                return "Scene asset destination is unavailable"
            case .destinationExists:
                return "Scene asset destination already exists"
            case .sourceUnavailable:
                return "Scene asset source is unavailable"
            case .sourceIsNotRegularFile:
                return "Scene asset source must be a regular file"
            case .sourceIsEmpty:
                return "Scene asset source is empty"
            case .sourceTooLarge:
                return "Scene asset source exceeds the size limit"
            case .sourceChanged:
                return "Scene asset source changed while it was copied"
            case .copyCancelled:
                return "Scene asset copy was cancelled"
            case .stagingUnavailable, .stagingCleanupFailed:
                return "Scene asset staging storage is unavailable"
            case .copyFailed:
                return "Scene asset copy failed"
            case .syncFailed:
                return "Scene asset data could not be synchronized"
            case .commitFailed:
                return "Scene asset copy could not be committed"
            }
        }
    }
}
