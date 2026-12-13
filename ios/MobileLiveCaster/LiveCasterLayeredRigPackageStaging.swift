import Darwin
import Foundation

// Host-side import of a layered-rig package into the App Group (PR 5 SPEC §4.1).
// Packages are published atomically under `scene-assets/layered-rig-packages/rig-<sha256>` and never rewritten (INV-10).

enum LiveCasterLayeredRigPackageStaging {
    static let stagingPrefix = ".staging-"
    static let trashPrefix = ".trash-"
    static let lockFileName = ".lock"
    static let maximumStoredPackageCount = 16

    struct StagedPackage: Equatable {
        let packageID: String
        let packageHash: String
        let alreadyPresent: Bool
    }

    struct StagingError: Error, Equatable {
        let code: String
    }

    struct TestHooks {
        var afterSourceValidation: (() -> Void)?
        var beforePublish: ((URL) throws -> Void)?

        init(afterSourceValidation: (() -> Void)? = nil, beforePublish: ((URL) throws -> Void)? = nil) {
            self.afterSourceValidation = afterSourceValidation
            self.beforePublish = beforePublish
        }
    }

    static let rootInvalidCode = "E_RIG_STAGE_ROOT_INVALID"
    static let sourceInvalidCode = "E_RIG_STAGE_SOURCE_INVALID"
    static let sourceChangedCode = "E_RIG_STAGE_SOURCE_CHANGED"
    static let quotaCode = "E_RIG_STAGE_QUOTA"
    static let cancelledCode = "E_RIG_STAGE_CANCELLED"
    static let ioCode = "E_RIG_STAGE_IO"
    static let packageIDCode = "E_RIG_STAGE_PACKAGE_ID"

    private static let copyChunkBytes = 64 * 1024

    // MARK: - Public API

    static func stage(
        sourceDirectory: URL,
        sceneAssetsDirectory: URL,
        retainPackageIDs: Set<String>,
        shouldContinue: () -> Bool = { true },
        hooks: TestHooks? = nil
    ) throws -> StagedPackage {
        try stage(
            sourceDirectory: sourceDirectory,
            sceneAssetsDirectory: sceneAssetsDirectory,
            retainPackageIDs: { retainPackageIDs },
            shouldContinue: shouldContinue,
            hooks: hooks
        )
    }

    /// In production, `retentionLock` serializes publication and pruning with live scene changes.
    static func stage(
        sourceDirectory: URL,
        sceneAssetsDirectory: URL,
        retainPackageIDs: () -> Set<String>,
        retentionLock: NSLocking? = nil,
        shouldContinue: () -> Bool = { true },
        hooks: TestHooks? = nil
    ) throws -> StagedPackage {
        let root = try openPackagesRoot(sceneAssetsDirectory: sceneAssetsDirectory, create: true)
        defer { close(root.fd) }
        let lock = try acquireLock(rootFD: root.fd)
        defer {
            flock(lock, LOCK_UN)
            close(lock)
        }

        try scavengeLeftovers(rootFD: root.fd)

        if isSource(sourceDirectory, insideRootFD: root.fd) {
            throw StagingError(code: sourceInvalidCode)
        }

        let sourceValidation = BroadcastLayeredRigPackageContract.validateDirectory(atPath: sourceDirectory.path)
        guard sourceValidation.ok else {
            throw StagingError(code: sourceValidation.code ?? "E_FS_ROOT_INVALID")
        }
        hooks?.afterSourceValidation?()

        let stagingName = stagingPrefix + UUID().uuidString
        guard mkdirat(root.fd, stagingName, 0o700) == 0 else { throw StagingError(code: ioCode) }
        var stagingNeedsCleanup = true
        defer {
            if stagingNeedsCleanup { try? removeTree(parentFD: root.fd, name: stagingName) }
        }
        let stagingFD = openat(root.fd, stagingName, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard stagingFD >= 0 else { throw StagingError(code: ioCode) }
        defer { close(stagingFD) }
        _ = fchmod(stagingFD, 0o700)

        let digest = try copyPackage(source: sourceDirectory, stagingFD: stagingFD, shouldContinue: shouldContinue)
        guard shouldContinue() else { throw StagingError(code: cancelledCode) }
        guard fsync(stagingFD) == 0 else { throw StagingError(code: ioCode) }

        let stagingPath = root.path + "/" + stagingName
        guard BroadcastLayeredRigPackageContract.validateDirectory(atPath: stagingPath).ok else {
            throw StagingError(code: sourceChangedCode)
        }

        let packageID = BroadcastLayeredRigPackageDigest.packageID(forDigest: digest)
        guard BroadcastLayeredRigSourcePayload.isValidPackageID(packageID) else { throw StagingError(code: ioCode) }

        func packagesToPruneWithinQuota() throws -> [String] {
            let otherPackages = try publishedPackageNames(rootFD: root.fd).filter { $0 != packageID }
            let retained = retainPackageIDs()
            let retainedOthers = otherPackages.filter { retained.contains($0) }
            guard retainedOthers.count + 1 <= maximumStoredPackageCount else {
                throw StagingError(code: quotaCode)
            }
            return otherPackages.filter { !retained.contains($0) }
        }

        var existing = stat()
        let existingFound = fstatat(root.fd, packageID, &existing, AT_SYMLINK_NOFOLLOW) == 0
        if existingFound && (existing.st_mode & mode_t(S_IFMT)) == mode_t(S_IFDIR) {
            let present = BroadcastLayeredRigPackageDigest.digest(directoryAtPath: root.path + "/" + packageID)
            if present.digest == digest {
                // A previous import may have published this package before pruning could finish.
                retentionLock?.lock()
                defer { retentionLock?.unlock() }
                guard shouldContinue() else { throw StagingError(code: cancelledCode) }
                let packagesToPrune = try packagesToPruneWithinQuota()
                guard shouldContinue() else { throw StagingError(code: cancelledCode) }
                defer { _ = fsync(root.fd) }
                try removeTree(parentFD: root.fd, name: stagingName)
                stagingNeedsCleanup = false
                try prunePackages(root: root, names: packagesToPrune)
                return StagedPackage(packageID: packageID, packageHash: digest, alreadyPresent: true)
            }
        }

        _ = try packagesToPruneWithinQuota()

        if let beforePublish = hooks?.beforePublish {
            do {
                try beforePublish(URL(fileURLWithPath: stagingPath, isDirectory: true))
            } catch {
                throw StagingError(code: ioCode)
            }
        }
        do {
            retentionLock?.lock()
            defer { retentionLock?.unlock() }
            guard shouldContinue() else { throw StagingError(code: cancelledCode) }
            let packagesToPrune = try packagesToPruneWithinQuota()
            guard shouldContinue() else { throw StagingError(code: cancelledCode) }

            // A corrupt entry at the same ID is replaced atomically and held for rollback at the staging name.
            let publishFlags = UInt32(existingFound ? RENAME_SWAP : RENAME_EXCL)
            guard renameatx_np(root.fd, stagingName, root.fd, packageID, publishFlags) == 0 else {
                throw StagingError(code: ioCode)
            }
            stagingNeedsCleanup = false
            defer { _ = fsync(root.fd) }
            do {
                guard fsync(root.fd) == 0 else { throw StagingError(code: ioCode) }
                let removalNames = existingFound ? packagesToPrune + [stagingName] : packagesToPrune
                try prunePackages(root: root, names: removalNames)
            } catch {
                let rollbackTrash = trashPrefix + UUID().uuidString
                if existingFound {
                    guard renameatx_np(root.fd, packageID, root.fd, stagingName, UInt32(RENAME_SWAP)) == 0 else {
                        throw StagingError(code: ioCode)
                    }
                    stagingNeedsCleanup = true
                } else {
                    guard renameatx_np(root.fd, packageID, root.fd, rollbackTrash, UInt32(RENAME_EXCL)) == 0 else {
                        throw StagingError(code: ioCode)
                    }
                    try removeTree(parentFD: root.fd, name: rollbackTrash)
                }
                throw StagingError(code: ioCode)
            }
        }

        return StagedPackage(packageID: packageID, packageHash: digest, alreadyPresent: false)
    }

    static func discard(packageID: String, sceneAssetsDirectory: URL) throws -> Bool {
        guard isPublishedPackageName(packageID) else { throw StagingError(code: packageIDCode) }
        let root: (fd: Int32, path: String)
        do {
            root = try openPackagesRoot(sceneAssetsDirectory: sceneAssetsDirectory, create: false)
        } catch let error as StagingError where error.code == missingRootSentinel {
            return false
        }
        defer { close(root.fd) }
        let lock = try acquireLock(rootFD: root.fd)
        defer {
            flock(lock, LOCK_UN)
            close(lock)
        }
        var info = stat()
        guard fstatat(root.fd, packageID, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
            if errno == ENOENT { return false }
            throw StagingError(code: ioCode)
        }
        let trashName = trashPrefix + UUID().uuidString
        guard renameat(root.fd, packageID, root.fd, trashName) == 0 else { throw StagingError(code: ioCode) }
        _ = fsync(root.fd)
        defer { _ = fsync(root.fd) }
        var didUnlink = false
        do {
            try removeTree(parentFD: root.fd, name: trashName, validateOnly: true)
            try removeTree(parentFD: root.fd, name: trashName) { didUnlink = true }
            return true
        } catch {
            // Once deletion has started, leave the partial tree for the next import to scavenge.
            if !didUnlink {
                _ = renameat(root.fd, trashName, root.fd, packageID)
            }
            return false
        }
    }

    // MARK: - Root and lock

    private static let missingRootSentinel = "missing-root"

    private static func openPackagesRoot(sceneAssetsDirectory: URL, create: Bool) throws -> (fd: Int32, path: String) {
        var assetsPath = sceneAssetsDirectory.path
        while assetsPath.utf8.count > 1 && assetsPath.hasSuffix("/") { assetsPath.removeLast() }
        guard !assetsPath.isEmpty, !assetsPath.utf8.contains(0) else { throw StagingError(code: rootInvalidCode) }

        var assetsInfo = stat()
        guard lstat(assetsPath, &assetsInfo) == 0, (assetsInfo.st_mode & mode_t(S_IFMT)) == mode_t(S_IFDIR) else {
            throw StagingError(code: rootInvalidCode)
        }
        let assetsFD = open(assetsPath, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard assetsFD >= 0 else { throw StagingError(code: rootInvalidCode) }
        defer { close(assetsFD) }

        let name = BroadcastLayeredRigPackageReferencePolicy.rootDirectoryName
        var rootInfo = stat()
        if fstatat(assetsFD, name, &rootInfo, AT_SYMLINK_NOFOLLOW) != 0 {
            guard errno == ENOENT else { throw StagingError(code: rootInvalidCode) }
            guard create else { throw StagingError(code: missingRootSentinel) }
            if mkdirat(assetsFD, name, 0o700) != 0 && errno != EEXIST {
                throw StagingError(code: rootInvalidCode)
            }
        }
        let rootFD = openat(assetsFD, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard rootFD >= 0 else { throw StagingError(code: rootInvalidCode) }
        var opened = stat()
        guard fstat(rootFD, &opened) == 0, (opened.st_mode & mode_t(S_IFMT)) == mode_t(S_IFDIR) else {
            close(rootFD)
            throw StagingError(code: rootInvalidCode)
        }
        if (opened.st_mode & 0o777) != 0o700 {
            _ = fchmod(rootFD, 0o700)
        }
        return (rootFD, assetsPath + "/" + name)
    }

    private static func acquireLock(rootFD: Int32) throws -> Int32 {
        // Open-or-create in two explicit steps: concurrent O_CREAT opens of one name can fail with ENOENT on APFS.
        var lock: Int32 = -1
        for _ in 0..<16 where lock < 0 {
            lock = openat(rootFD, lockFileName, O_RDWR | O_NOFOLLOW | O_CLOEXEC)
            if lock < 0 && errno == ENOENT {
                lock = openat(rootFD, lockFileName, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
                if lock < 0 && errno != EEXIST && errno != ENOENT { break }
            } else if lock < 0 && errno != EINTR {
                break
            }
        }
        guard lock >= 0 else { throw StagingError(code: ioCode) }
        while flock(lock, LOCK_EX) != 0 {
            if errno == EINTR { continue }
            close(lock)
            throw StagingError(code: ioCode)
        }
        return lock
    }

    // MARK: - Directory helpers

    private static func entryNames(directoryFD: Int32) -> [String]? {
        let duplicate = openat(directoryFD, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard duplicate >= 0, let directory = fdopendir(duplicate) else {
            if duplicate >= 0 { close(duplicate) }
            return nil
        }
        defer { closedir(directory) }
        var names: [String] = []
        while true {
            errno = 0
            guard let row = readdir(directory) else { return errno == 0 ? names : nil }
            let name = withUnsafeBytes(of: row.pointee.d_name) { bytes in
                String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
            }
            if name != "." && name != ".." { names.append(name) }
        }
    }

    private static func isPublishedPackageName(_ name: String) -> Bool {
        name.hasPrefix(BroadcastLayeredRigPackageDigest.packageIDPrefix) && BroadcastLayeredRigSourcePayload.isValidPackageID(name)
    }

    private static func publishedPackageNames(rootFD: Int32) throws -> [String] {
        guard let names = entryNames(directoryFD: rootFD) else { throw StagingError(code: ioCode) }
        return names.filter(isPublishedPackageName).sorted()
    }

    private static func scavengeLeftovers(rootFD: Int32) throws {
        guard let names = entryNames(directoryFD: rootFD) else { throw StagingError(code: ioCode) }
        for name in names where name.hasPrefix(stagingPrefix) || name.hasPrefix(trashPrefix) {
            try removeTree(parentFD: rootFD, name: name)
        }
    }

    private static func prunePackages(root: (fd: Int32, path: String), names: [String]) throws {
        // Check every candidate before deleting files. Keep rollback copies for errors during deletion itself.
        var backups: [(name: String, backup: String)] = []
        defer {
            for (_, backup) in backups { try? removeTree(parentFD: root.fd, name: backup) }
        }
        for name in names {
            try removeTree(parentFD: root.fd, name: name, validateOnly: true)
            let backup = trashPrefix + UUID().uuidString
            backups.append((name, backup))
            if clonefileat(root.fd, name, root.fd, backup, UInt32(CLONE_NOFOLLOW | CLONE_ACL)) != 0 {
                guard errno == ENOTSUP,
                      copyfile(root.path + "/" + name, root.path + "/" + backup, nil,
                               copyfile_flags_t(COPYFILE_ALL | COPYFILE_NOFOLLOW | COPYFILE_EXCL | COPYFILE_RECURSIVE)) == 0 else {
                    throw StagingError(code: ioCode)
                }
            }
        }

        var changed: Set<String> = []
        do {
            for name in names {
                try removePublishedPackage(rootFD: root.fd, packageID: name) { changed.insert(name) }
            }
        } catch {
            for (name, backup) in backups.reversed() where changed.contains(name) {
                var info = stat()
                let present = fstatat(root.fd, name, &info, AT_SYMLINK_NOFOLLOW) == 0
                let flags = UInt32(present ? RENAME_SWAP : RENAME_EXCL)
                if renameatx_np(root.fd, backup, root.fd, name, flags) != 0 {
                    // Preserve the rollback copy if the filesystem also rejects restoration.
                    backups.removeAll { $0.backup == backup }
                }
            }
            throw error
        }
    }

    private static func removePublishedPackage(rootFD: Int32, packageID: String, onChange: () -> Void = {}) throws {
        let trashName = trashPrefix + UUID().uuidString
        guard renameatx_np(rootFD, packageID, rootFD, trashName, UInt32(RENAME_EXCL)) == 0 else {
            throw StagingError(code: ioCode)
        }
        do {
            try removeTree(parentFD: rootFD, name: trashName, onUnlink: onChange)
        } catch {
            guard renameatx_np(rootFD, trashName, rootFD, packageID, UInt32(RENAME_EXCL)) == 0 else {
                onChange()
                throw StagingError(code: ioCode)
            }
            throw error
        }
    }

    /// Checks or removes `name` under `parentFD` without following symbolic links.
    private static func removeTree(
        parentFD: Int32, name: String, validateOnly: Bool = false, onUnlink: () -> Void = {}
    ) throws {
        var info = stat()
        guard fstatat(parentFD, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else { throw StagingError(code: ioCode) }
        if validateOnly {
            let protectedFlags = UInt32(UF_IMMUTABLE | UF_APPEND | SF_IMMUTABLE | SF_APPEND | SF_NOUNLINK)
            guard info.st_flags & protectedFlags == 0 else { throw StagingError(code: ioCode) }
        }
        var flags: Int32 = 0
        if (info.st_mode & mode_t(S_IFMT)) == mode_t(S_IFDIR) {
            let child = openat(parentFD, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard child >= 0 else { throw StagingError(code: ioCode) }
            defer { close(child) }
            guard let entries = entryNames(directoryFD: child) else { throw StagingError(code: ioCode) }
            if validateOnly, !entries.isEmpty, faccessat(child, ".", W_OK | X_OK, AT_EACCESS) != 0 {
                throw StagingError(code: ioCode)
            }
            for entry in entries {
                try removeTree(parentFD: child, name: entry, validateOnly: validateOnly, onUnlink: onUnlink)
            }
            flags = AT_REMOVEDIR
        }
        if !validateOnly {
            guard unlinkat(parentFD, name, flags) == 0 else { throw StagingError(code: ioCode) }
            onUnlink()
        }
    }

    private static func canonicalPath(_ path: String) -> String? {
        guard let resolved = realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    private static func isSource(_ source: URL, insideRootFD rootFD: Int32) -> Bool {
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard fcntl(rootFD, F_GETPATH, &buffer) != -1 else { return false }
        let rootPath = String(cString: buffer)
        guard let rootCanonical = canonicalPath(rootPath), let sourceCanonical = canonicalPath(source.path) else {
            return false
        }
        return sourceCanonical == rootCanonical || sourceCanonical.hasPrefix(rootCanonical + "/")
    }

    // MARK: - Copy

    /// Copies the 21 fixed names from the source into the staging directory and returns the digest of the written bytes.
    private static func copyPackage(source: URL, stagingFD: Int32, shouldContinue: () -> Bool) throws -> String {
        var sourcePath = source.path
        while sourcePath.utf8.count > 1 && sourcePath.hasSuffix("/") { sourcePath.removeLast() }
        let sourceFD = open(sourcePath, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard sourceFD >= 0 else { throw StagingError(code: sourceChangedCode) }
        defer { close(sourceFD) }

        var builder = BroadcastLayeredRigPackageDigestBuilder()
        var buffer = [UInt8](repeating: 0, count: copyChunkBytes)
        for name in BroadcastLayeredRigPackageDigest.fileNames {
            guard shouldContinue() else { throw StagingError(code: cancelledCode) }

            let input = openat(sourceFD, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
            guard input >= 0 else { throw StagingError(code: sourceChangedCode) }
            defer { close(input) }
            var before = stat()
            guard fstat(input, &before) == 0, (before.st_mode & mode_t(S_IFMT)) == mode_t(S_IFREG), before.st_size >= 0 else {
                throw StagingError(code: sourceChangedCode)
            }
            let expected = UInt64(before.st_size)

            let output = openat(stagingFD, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
            guard output >= 0 else { throw StagingError(code: ioCode) }
            defer { close(output) }
            guard fchmod(output, 0o600) == 0 else { throw StagingError(code: ioCode) }
            guard builder.beginFile(name: name, byteLength: expected) else { throw StagingError(code: ioCode) }

            var total: UInt64 = 0
            while true {
                let count = buffer.withUnsafeMutableBytes { read(input, $0.baseAddress, $0.count) }
                if count < 0 && errno == EINTR { continue }
                guard count >= 0 else { throw StagingError(code: sourceChangedCode) }
                if count == 0 { break }
                total += UInt64(count)
                guard total <= expected else { throw StagingError(code: sourceChangedCode) }
                try writeAll(output, buffer, count: count)
                guard builder.update(Data(buffer[0..<count])) else { throw StagingError(code: sourceChangedCode) }
            }
            var after = stat()
            guard total == expected, fstat(input, &after) == 0, after.st_size == before.st_size,
                  after.st_ino == before.st_ino, after.st_dev == before.st_dev else {
                throw StagingError(code: sourceChangedCode)
            }
            guard fsync(output) == 0 else { throw StagingError(code: ioCode) }
        }
        guard let digest = builder.finalize() else { throw StagingError(code: sourceChangedCode) }
        return digest
    }

    private static func writeAll(_ fd: Int32, _ buffer: [UInt8], count: Int) throws {
        var offset = 0
        while offset < count {
            let written = buffer.withUnsafeBytes { bytes -> Int in
                guard let base = bytes.baseAddress else { return -1 }
                return write(fd, base.advanced(by: offset), count - offset)
            }
            if written < 0 && errno == EINTR { continue }
            guard written > 0 else { throw StagingError(code: ioCode) }
            offset += written
        }
    }
}
