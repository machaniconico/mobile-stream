import Darwin
import Foundation

@_silgen_name("flock")
private func liveCasterFlock(_ descriptor: Int32, _ operation: Int32) -> Int32

enum LiveCasterLive2DModelPackage {
    static let maximumDepth = 16
    static let maximumEntryCount = 1_024
    static let maximumFileCount = 512
    static let maximumFileSize = 64 * 1024 * 1024
    static let maximumTotalSize = 256 * 1024 * 1024
    static let maximumManifestSize = 2 * 1024 * 1024
    static let maximumStoredPackageCount = 64
    static let maximumStoredPackageSize = 512 * 1024 * 1024
    static let packageDirectoryPrefix = "live2d-package-"
    private static let stagingDirectoryPrefix = ".live2d-staging-"
    private static let cleanupDirectoryPrefix = ".live2d-cleanup-"
    private static let cleanupOwnershipMarkerFileName = ".live2d-cleanup-owned-v1"
    private static let packageFormatMarkerFileName = ".live2d-package-format-v1"
    private static let packageCommitMarkerFileName = ".live2d-package-committed-v1"
    private static let cleanupOwnershipMarker = Data("MobileLiveCaster Live2D cleanup owned 1\n".utf8)
    private static let packageFormatMarker = Data("MobileLiveCaster Live2D package format 1\n".utf8)
    private static let packageCommitMarker = Data("MobileLiveCaster Live2D package committed 1\n".utf8)
    private static let storageLock = NSLock()

    struct ValidationResult: Equatable {
        let manifestRelativePath: String
        let referencedRelativePaths: [String]
    }

    struct ImportTestHooks {
        var transactionIdentifier: String?
        var afterStagingDirectoryCreated: ((URL) throws -> Void)?
        var beforeCopyFile: ((String, URL) throws -> Void)?
        var beforeCommit: ((URL) throws -> Void)?
        var beforePromotion: ((URL, URL) throws -> Void)?
        var afterPromotion: (() throws -> Void)?
        var beforeCleanupQuarantine: ((URL) throws -> Void)?
    }

    static func validatePackage(at packageURL: URL) throws -> ValidationResult {
        try withOpenDirectory(at: packageURL) { rootDescriptor in
            let inventory = try inventoryPackage(
                at: packageURL,
                rootDescriptor: rootDescriptor
            )
            return try validatePackage(
                at: packageURL,
                rootDescriptor: rootDescriptor,
                inventory: inventory
            )
        }
    }

    private static func validatePackage(
        at packageURL: URL,
        rootDescriptor: Int32,
        inventory: PackageInventory
    ) throws -> ValidationResult {
        let manifests = inventory.files.filter { $0.relativePath.lowercased().hasSuffix(".model3.json") }
        guard manifests.count == 1, let manifest = manifests.first else {
            throw manifests.isEmpty ? PackageError.manifestMissing : PackageError.multipleManifests
        }
        guard manifest.size <= maximumManifestSize else {
            throw PackageError.manifestTooLarge
        }

        let data = try readFile(
            fromRootDescriptor: rootDescriptor,
            relativePath: manifest.relativePath,
            expectedSize: manifest.size,
            expectedIdentity: manifest.identity,
            maximumSize: maximumManifestSize,
            sizeError: .manifestTooLarge
        )
        let json: Any
        do {
            json = try JSONSerialization.jsonObject(with: data, options: [])
        } catch {
            throw PackageError.invalidManifest("The model3 manifest is not valid JSON")
        }
        guard let root = json as? [String: Any], let fileReferences = root["FileReferences"] as? [String: Any] else {
            throw PackageError.invalidManifest("FileReferences is required")
        }

        var references: [String] = []
        guard let moc = requiredString(fileReferences["Moc"]) else {
            throw PackageError.invalidManifest("FileReferences.Moc is required")
        }
        references.append(moc)

        guard let textureValues = fileReferences["Textures"] as? [Any], !textureValues.isEmpty else {
            throw PackageError.invalidManifest("FileReferences.Textures is required")
        }
        for value in textureValues {
            guard let texture = requiredString(value) else {
                throw PackageError.invalidManifest("Every FileReferences.Textures entry must be a non-empty string")
            }
            references.append(texture)
        }

        try collectExpressions(fileReferences["Expressions"], into: &references)
        try collectMotions(fileReferences["Motions"], into: &references)
        for key in ["Physics", "Pose", "UserData", "DisplayInfo"] {
            guard let value = fileReferences[key] else {
                continue
            }
            guard let path = requiredString(value) else {
                throw PackageError.invalidManifest("FileReferences.\(key) must be a non-empty string")
            }
            references.append(path)
        }

        let manifestDirectoryComponents = Array(manifest.relativePath.split(separator: "/").dropLast()).map(String.init)
        var resolvedReferences = Set<String>()
        for reference in references {
            let relativeComponents = try validatedReferenceComponents(reference)
            let packageRelativePath = (manifestDirectoryComponents + relativeComponents).joined(separator: "/")
            guard inventory.relativePaths.contains(packageRelativePath) else {
                throw PackageError.referencedFileMissing(reference)
            }
            resolvedReferences.insert(packageRelativePath)
        }

        return ValidationResult(
            manifestRelativePath: manifest.relativePath,
            referencedRelativePaths: resolvedReferences.sorted()
        )
    }

    static func importPackage(
        from sourceURL: URL,
        into destinationDirectory: URL,
        filenameHint: String,
        shouldContinue: () -> Bool = { true },
        testHooks: ImportTestHooks? = nil
    ) throws -> URL {
        try requireImportActive(shouldContinue)
        let resolvedSourceURL = sourceURL.standardizedFileURL.resolvingSymlinksInPath()
        let resolvedDestinationURL = destinationDirectory.standardizedFileURL.resolvingSymlinksInPath()
        guard !isSameOrDescendant(resolvedDestinationURL, of: resolvedSourceURL) else {
            throw PackageError.sourceContainsDestination
        }
        return try withPackageStorageLock(in: destinationDirectory) { storageLease in
            try requireStorageLeaseActive(storageLease)
            try scavengeIncompleteTransactions(storageLease: storageLease)
            try synchronizeDirectoryDescriptor(storageLease.destinationDescriptor)
            try requireStorageLeaseActive(storageLease)

            return try withOpenDirectory(at: sourceURL) { sourceDescriptor in
                let inventory = try inventoryPackage(
                    at: sourceURL,
                    rootDescriptor: sourceDescriptor
                )
                let sourceValidation = try validatePackage(
                    at: sourceURL,
                    rootDescriptor: sourceDescriptor,
                    inventory: inventory
                )

                let packageName = sanitizedPackageName(filenameHint, fallback: sourceURL.lastPathComponent)
                let identifier = try transactionIdentifier(from: testHooks)
                let stagingName = "\(stagingDirectoryPrefix)\(identifier)"
                let finalName = "\(packageDirectoryPrefix)\(packageName)-\(identifier)"
                let stagingURL = destinationDirectory.appendingPathComponent(stagingName, isDirectory: true)
                let finalURL = destinationDirectory.appendingPathComponent(finalName, isDirectory: true)
                let staging = try createStagingDirectory(
                    named: stagingName,
                    storageLease: storageLease,
                    afterCreation: {
                        try testHooks?.afterStagingDirectoryCreated?(stagingURL)
                    }
                )
                defer { Darwin.close(staging.descriptor) }
                var promoted = false

                do {
                    for directoryPath in inventory.directoryPaths.sorted(by: relativePathDepthOrder) {
                        try createRelativeDirectory(
                            fromRootDescriptor: staging.descriptor,
                            relativePath: directoryPath
                        )
                    }
                    for file in inventory.files {
                        try requireImportActive(shouldContinue)
                        try testHooks?.beforeCopyFile?(file.relativePath, stagingURL)
                        try copyFile(
                            fromRootDescriptor: sourceDescriptor,
                            relativePath: file.relativePath,
                            toRootDescriptor: staging.descriptor,
                            expectedSize: file.size,
                            expectedIdentity: file.identity,
                            shouldContinue: shouldContinue
                        )
                    }

                    try requireImportActive(shouldContinue)
                    try requireStorageLeaseActive(storageLease)
                    try requireOwnedDirectoryEntry(
                        named: stagingName,
                        expectedIdentity: staging.identity,
                        storageLease: storageLease
                    )
                    let stagedInventory = try inventoryPackage(
                        at: stagingURL,
                        rootDescriptor: staging.descriptor,
                        allowInternalMarkers: true
                    )
                    guard packageLayoutsMatch(inventory, stagedInventory) else {
                        throw PackageError.sourceChanged(sourceValidation.manifestRelativePath)
                    }
                    let stagedValidation = try validatePackage(
                        at: stagingURL,
                        rootDescriptor: staging.descriptor,
                        inventory: stagedInventory
                    )
                    guard stagedValidation == sourceValidation else {
                        throw PackageError.sourceChanged(sourceValidation.manifestRelativePath)
                    }
                    try requireStorageLeaseActive(storageLease)
                    try enforceStorageQuota(
                        in: destinationDirectory,
                        incomingSize: inventory.totalSize
                    )
                    try writePackageMarker(
                        named: packageFormatMarkerFileName,
                        contents: packageFormatMarker,
                        rootDescriptor: staging.descriptor
                    )
                    try synchronizeStagingDirectories(
                        rootDescriptor: staging.descriptor,
                        inventory: stagedInventory
                    )
                    try testHooks?.beforeCommit?(stagingURL)
                    try requireImportActive(shouldContinue)
                    try requireStorageLeaseActive(storageLease)
                    try requireOwnedDirectoryEntry(
                        named: stagingName,
                        expectedIdentity: staging.identity,
                        storageLease: storageLease
                    )
                    try testHooks?.beforePromotion?(stagingURL, finalURL)
                    try renameDirectoryExclusive(
                        from: stagingName,
                        to: finalName,
                        storageLease: storageLease
                    )
                    promoted = true
                    try testHooks?.afterPromotion?()
                    try requireStorageLeaseActive(storageLease)
                    try requireOwnedDirectoryEntry(
                        named: finalName,
                        expectedIdentity: staging.identity,
                        storageLease: storageLease
                    )
                    try synchronizeDirectoryDescriptor(storageLease.destinationDescriptor)
                    try writePackageMarker(
                        named: packageCommitMarkerFileName,
                        contents: packageCommitMarker,
                        rootDescriptor: staging.descriptor
                    )
                    try synchronizeDirectoryDescriptor(staging.descriptor)
                    try requireStorageLeaseActive(storageLease)
                    try requireOwnedDirectoryEntry(
                        named: finalName,
                        expectedIdentity: staging.identity,
                        storageLease: storageLease
                    )
                    return finalURL.appendingPathComponent(
                        stagedValidation.manifestRelativePath,
                        isDirectory: false
                    )
                } catch {
                    do {
                        try removeOwnedDirectory(
                            named: promoted ? finalName : stagingName,
                            expectedIdentity: staging.identity,
                            storageLease: storageLease,
                            beforeQuarantine: {
                                try testHooks?.beforeCleanupQuarantine?(
                                    storageLease.destinationURL.appendingPathComponent(
                                        promoted ? finalName : stagingName,
                                        isDirectory: true
                                    )
                                )
                            }
                        )
                    } catch {
                        throw PackageError.cleanupFailed
                    }
                    throw error
                }
            }
        }
    }

    static func discardImportedPackage(modelJsonURL: URL, from destinationDirectory: URL) throws -> Bool {
        let resolvedDestination = destinationDirectory.standardizedFileURL.resolvingSymlinksInPath()
        guard FileManager.default.fileExists(atPath: resolvedDestination.path) else {
            return false
        }
        return try withPackageStorageLock(in: resolvedDestination) { storageLease in
            try requireStorageLeaseActive(storageLease)
            let resolvedManifest = modelJsonURL.standardizedFileURL.resolvingSymlinksInPath()
            guard isSameOrDescendant(resolvedManifest, of: resolvedDestination) else {
                return false
            }
            let relativePath = String(resolvedManifest.path.dropFirst(resolvedDestination.path.count + 1))
            guard
                let packageName = relativePath.split(separator: "/", omittingEmptySubsequences: true).first.map(String.init),
                packageName.hasPrefix(packageDirectoryPrefix),
                relativePath.contains("/"),
                resolvedManifest.lastPathComponent.lowercased().hasSuffix(".model3.json")
            else {
                return false
            }
            let packageURL = resolvedDestination.appendingPathComponent(packageName, isDirectory: true)
            let packageValues = try packageURL.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard packageValues.isDirectory == true, packageValues.isSymbolicLink != true else {
                return false
            }
            guard isSameOrDescendant(
                resolvedManifest,
                of: packageURL.standardizedFileURL.resolvingSymlinksInPath()
            ) else {
                return false
            }
            guard let packageIdentity = entryIdentity(
                named: packageName,
                directoryDescriptor: storageLease.destinationDescriptor
            ), packageIdentity.isDirectory else {
                return false
            }
            try removeOwnedDirectory(
                named: packageName,
                expectedIdentity: packageIdentity,
                storageLease: storageLease
            )
            try requireStorageLeaseActive(storageLease)
            return true
        }
    }

    private struct PackageFile {
        let relativePath: String
        let size: Int
        let identity: FileIdentity
    }

    private struct PackageInventory {
        let files: [PackageFile]
        let directoryPaths: Set<String>
        let relativePaths: Set<String>
        let totalSize: Int
    }

    private struct PackageStorageLease {
        let parentURL: URL
        let parentDescriptor: Int32
        let parentIdentity: FileIdentity
        let destinationURL: URL
        let destinationName: String
        let destinationDescriptor: Int32
        let destinationIdentity: FileIdentity
    }

    private struct OpenedDirectory {
        let descriptor: Int32
        let identity: FileIdentity
    }

    private struct FileIdentity: Equatable {
        let device: UInt64
        let inode: UInt64
        let size: Int64
        let mode: UInt32
        let modificationSeconds: Int64
        let modificationNanoseconds: Int64
        let changeSeconds: Int64
        let changeNanoseconds: Int64

        init(_ metadata: stat) {
            device = UInt64(metadata.st_dev)
            inode = UInt64(metadata.st_ino)
            size = Int64(metadata.st_size)
            mode = UInt32(metadata.st_mode)
            modificationSeconds = Int64(metadata.st_mtimespec.tv_sec)
            modificationNanoseconds = Int64(metadata.st_mtimespec.tv_nsec)
            changeSeconds = Int64(metadata.st_ctimespec.tv_sec)
            changeNanoseconds = Int64(metadata.st_ctimespec.tv_nsec)
        }

        var isRegularFile: Bool {
            (mode & UInt32(S_IFMT)) == UInt32(S_IFREG)
        }

        var isDirectory: Bool {
            (mode & UInt32(S_IFMT)) == UInt32(S_IFDIR)
        }

        func representsSameObject(as other: FileIdentity) -> Bool {
            device == other.device && inode == other.inode && (mode & UInt32(S_IFMT)) == (other.mode & UInt32(S_IFMT))
        }
    }

    private static func inventoryPackage(
        at packageURL: URL,
        allowInternalMarkers: Bool = false
    ) throws -> PackageInventory {
        try withOpenDirectory(at: packageURL) { rootDescriptor in
            try inventoryPackage(
                at: packageURL,
                rootDescriptor: rootDescriptor,
                allowInternalMarkers: allowInternalMarkers
            )
        }
    }

    private static func inventoryPackage(
        at packageURL: URL,
        rootDescriptor: Int32,
        allowInternalMarkers: Bool = false
    ) throws -> PackageInventory {
        let rootValues = try packageURL.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard rootValues.isSymbolicLink != true, rootValues.isDirectory == true else {
            throw PackageError.sourceNotDirectory
        }

        var files: [PackageFile] = []
        var directoryPaths = Set<String>()
        var relativePaths = Set<String>()
        var entryCount = 0
        var totalSize = 0
        let rootURL = packageURL.standardizedFileURL
        let resourceKeys: [URLResourceKey] = [
            .isDirectoryKey,
            .isRegularFileKey,
            .isSymbolicLinkKey,
            .fileSizeKey
        ]
        var enumerationError: Error?
        guard let enumerator = FileManager.default.enumerator(
            at: rootURL,
            includingPropertiesForKeys: resourceKeys,
            options: [],
            errorHandler: { _, error in
                enumerationError = error
                return false
            }
        ) else {
            throw PackageError.sourceNotDirectory
        }

        while let childURL = enumerator.nextObject() as? URL {
            let standardizedChildURL = childURL.standardizedFileURL
            guard
                standardizedChildURL != rootURL,
                isSameOrDescendant(standardizedChildURL, of: rootURL)
            else {
                throw PackageError.unsafeReference(childURL.path)
            }
            let relativePath = String(standardizedChildURL.path.dropFirst(rootURL.path.count + 1))
            let components = relativePath.split(separator: "/", omittingEmptySubsequences: false)
            guard
                !components.isEmpty,
                components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
            else {
                throw PackageError.unsafeReference(relativePath)
            }
            guard components.count <= maximumDepth else {
                throw PackageError.depthLimitExceeded
            }

            let values = try childURL.resourceValues(forKeys: Set(resourceKeys))
            if
                allowInternalMarkers,
                components.count == 1,
                values.isSymbolicLink != true,
                values.isRegularFile == true,
                (
                    relativePath == cleanupOwnershipMarkerFileName ||
                        relativePath == packageFormatMarkerFileName ||
                        relativePath == packageCommitMarkerFileName
                )
            {
                continue
            }
            guard entryCount < maximumEntryCount else {
                throw PackageError.entryCountLimitExceeded
            }
            entryCount += 1
            guard values.isSymbolicLink != true else {
                enumerator.skipDescendants()
                throw PackageError.symbolicLink(relativePath)
            }
            if isIgnoredMetadata(childURL.lastPathComponent) {
                if values.isDirectory == true {
                    enumerator.skipDescendants()
                }
                continue
            }
            if values.isDirectory == true {
                directoryPaths.insert(relativePath)
                continue
            }
            guard values.isRegularFile == true else {
                throw PackageError.unsupportedFileType(relativePath)
            }
            let (input, identity) = try openRegularFileForReading(
                fromRootDescriptor: rootDescriptor,
                relativePath: relativePath
            )
            try? input.close()
            guard identity.isRegularFile, identity.size >= 0, identity.size <= Int64(Int.max) else {
                throw PackageError.unsupportedFileType(relativePath)
            }
            let size = Int(identity.size)
            guard values.fileSize == size else {
                throw PackageError.sourceChanged(relativePath)
            }
            guard size <= maximumFileSize else {
                throw PackageError.fileTooLarge(relativePath)
            }
            guard files.count < maximumFileCount else {
                throw PackageError.fileCountLimitExceeded
            }
            guard totalSize <= maximumTotalSize - size else {
                throw PackageError.totalSizeLimitExceeded
            }
            if relativePath.lowercased().hasSuffix(".model3.json"), size > maximumManifestSize {
                throw PackageError.manifestTooLarge
            }
            totalSize += size
            files.append(
                PackageFile(
                    relativePath: relativePath,
                    size: size,
                    identity: identity
                )
            )
            relativePaths.insert(relativePath)
        }
        if enumerationError != nil {
            throw PackageError.sourceChanged(packageURL.lastPathComponent)
        }
        return PackageInventory(
            files: files,
            directoryPaths: directoryPaths,
            relativePaths: relativePaths,
            totalSize: totalSize
        )
    }

    private static func enforceStorageQuota(in destinationDirectory: URL, incomingSize: Int) throws {
        guard incomingSize >= 0, incomingSize <= maximumStoredPackageSize else {
            throw PackageError.storageQuotaExceeded
        }
        let storedPackages = try FileManager.default.contentsOfDirectory(
            at: destinationDirectory,
            includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
            options: []
        ).filter { $0.lastPathComponent.hasPrefix(packageDirectoryPrefix) }
        guard storedPackages.count < maximumStoredPackageCount else {
            throw PackageError.storedPackageCountLimitExceeded
        }
        var storedSize = 0
        for packageURL in storedPackages {
            let values = try packageURL.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard values.isDirectory == true, values.isSymbolicLink != true else {
                throw PackageError.destinationUnavailable
            }
            let packageSize = try inventoryPackage(
                at: packageURL,
                allowInternalMarkers: true
            ).totalSize
            guard storedSize <= maximumStoredPackageSize - incomingSize - packageSize else {
                throw PackageError.storageQuotaExceeded
            }
            storedSize += packageSize
        }
    }

    private static func collectExpressions(_ value: Any?, into references: inout [String]) throws {
        guard let value else {
            return
        }
        guard let expressions = value as? [Any] else {
            throw PackageError.invalidManifest("FileReferences.Expressions must be an array")
        }
        for expression in expressions {
            guard
                let entry = expression as? [String: Any],
                let path = requiredString(entry["File"])
            else {
                throw PackageError.invalidManifest("Every expression must contain a non-empty File")
            }
            references.append(path)
        }
    }

    private static func collectMotions(_ value: Any?, into references: inout [String]) throws {
        guard let value else {
            return
        }
        guard let motionGroups = value as? [String: Any] else {
            throw PackageError.invalidManifest("FileReferences.Motions must be an object")
        }
        for groupName in motionGroups.keys.sorted() {
            guard let motions = motionGroups[groupName] as? [Any] else {
                throw PackageError.invalidManifest("Every motion group must be an array")
            }
            for motion in motions {
                guard
                    let entry = motion as? [String: Any],
                    let path = requiredString(entry["File"])
                else {
                    throw PackageError.invalidManifest("Every motion must contain a non-empty File")
                }
                references.append(path)
                if let soundValue = entry["Sound"] {
                    guard let soundPath = requiredString(soundValue) else {
                        throw PackageError.invalidManifest("Every motion Sound must be a non-empty string")
                    }
                    references.append(soundPath)
                }
            }
        }
    }

    private static func requiredString(_ value: Any?) -> String? {
        guard let string = value as? String else {
            return nil
        }
        let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func validatedReferenceComponents(_ reference: String) throws -> [String] {
        guard
            !reference.hasPrefix("/"),
            !reference.hasPrefix("~"),
            !reference.contains("\\"),
            !reference.contains("\0"),
            reference.range(
                of: #"^[A-Za-z][A-Za-z0-9+.-]*:"#,
                options: .regularExpression
            ) == nil
        else {
            throw PackageError.unsafeReference(reference)
        }
        let components = reference.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !components.isEmpty, components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else {
            throw PackageError.unsafeReference(reference)
        }
        return components
    }

    private static func withPackageStorageLock<T>(
        in destinationDirectory: URL,
        action: (PackageStorageLease) throws -> T
    ) throws -> T {
        storageLock.lock()
        defer { storageLock.unlock() }

        let destinationURL = destinationDirectory.standardizedFileURL
        let parentURL = destinationURL.deletingLastPathComponent().standardizedFileURL
        let destinationName = destinationURL.lastPathComponent
        guard
            !destinationName.isEmpty,
            destinationName != ".",
            destinationName != "..",
            destinationName == URL(fileURLWithPath: destinationName).lastPathComponent,
            destinationURL.path == parentURL.appendingPathComponent(
                destinationName,
                isDirectory: true
            ).standardizedFileURL.path
        else {
            throw PackageError.destinationUnavailable
        }

        let parentDescriptor = Darwin.open(
            parentURL.path,
            O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        )
        guard parentDescriptor >= 0 else {
            throw PackageError.destinationUnavailable
        }
        var parentLocked = false
        defer {
            if parentLocked {
                _ = liveCasterFlock(parentDescriptor, Int32(LOCK_UN))
            }
            Darwin.close(parentDescriptor)
        }

        var parentMetadata = stat()
        guard
            fstat(parentDescriptor, &parentMetadata) == 0,
            FileIdentity(parentMetadata).isDirectory
        else {
            throw PackageError.destinationUnavailable
        }
        let parentIdentity = FileIdentity(parentMetadata)

        while liveCasterFlock(parentDescriptor, Int32(LOCK_EX)) != 0 {
            guard errno == EINTR else {
                throw PackageError.destinationUnavailable
            }
        }
        parentLocked = true

        var parentPathMetadata = stat()
        guard
            lstat(parentURL.path, &parentPathMetadata) == 0,
            FileIdentity(parentPathMetadata).representsSameObject(as: parentIdentity)
        else {
            throw PackageError.destinationUnavailable
        }

        let createResult = destinationName.withCString { name in
            mkdirat(parentDescriptor, name, mode_t(S_IRWXU))
        }
        guard createResult == 0 || errno == EEXIST else {
            throw PackageError.destinationUnavailable
        }
        let destinationDescriptor = destinationName.withCString { name in
            openat(
                parentDescriptor,
                name,
                O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
            )
        }
        guard destinationDescriptor >= 0 else {
            throw PackageError.destinationUnavailable
        }
        defer { Darwin.close(destinationDescriptor) }

        var destinationMetadata = stat()
        guard
            fstat(destinationDescriptor, &destinationMetadata) == 0,
            FileIdentity(destinationMetadata).isDirectory
        else {
            throw PackageError.destinationUnavailable
        }
        let destinationIdentity = FileIdentity(destinationMetadata)
        guard
            let destinationEntryIdentity = entryIdentity(
                named: destinationName,
                directoryDescriptor: parentDescriptor
            ),
            destinationEntryIdentity.representsSameObject(as: destinationIdentity)
        else {
            throw PackageError.destinationUnavailable
        }
        if createResult == 0 {
            try synchronizeDirectoryDescriptor(parentDescriptor)
        }

        let storageLease = PackageStorageLease(
            parentURL: parentURL,
            parentDescriptor: parentDescriptor,
            parentIdentity: parentIdentity,
            destinationURL: destinationURL,
            destinationName: destinationName,
            destinationDescriptor: destinationDescriptor,
            destinationIdentity: destinationIdentity
        )
        try requireStorageLeaseActive(storageLease)
        return try action(storageLease)
    }

    private static func storageLeaseIsActive(_ storageLease: PackageStorageLease) -> Bool {
        var parentDescriptorMetadata = stat()
        guard
            fstat(storageLease.parentDescriptor, &parentDescriptorMetadata) == 0,
            FileIdentity(parentDescriptorMetadata).representsSameObject(
                as: storageLease.parentIdentity
            )
        else {
            return false
        }
        var parentPathMetadata = stat()
        guard
            lstat(storageLease.parentURL.path, &parentPathMetadata) == 0,
            FileIdentity(parentPathMetadata).representsSameObject(
                as: storageLease.parentIdentity
            )
        else {
            return false
        }
        var destinationDescriptorMetadata = stat()
        guard
            fstat(storageLease.destinationDescriptor, &destinationDescriptorMetadata) == 0,
            FileIdentity(destinationDescriptorMetadata).representsSameObject(
                as: storageLease.destinationIdentity
            )
        else {
            return false
        }
        var destinationPathMetadata = stat()
        guard
            lstat(storageLease.destinationURL.path, &destinationPathMetadata) == 0,
            FileIdentity(destinationPathMetadata).representsSameObject(
                as: storageLease.destinationIdentity
            )
        else {
            return false
        }
        guard
            let destinationEntryIdentity = entryIdentity(
                named: storageLease.destinationName,
                directoryDescriptor: storageLease.parentDescriptor
            ),
            destinationEntryIdentity.isDirectory,
            destinationEntryIdentity.representsSameObject(as: storageLease.destinationIdentity)
        else {
            return false
        }
        return true
    }

    private static func requireStorageLeaseActive(_ storageLease: PackageStorageLease) throws {
        guard storageLeaseIsActive(storageLease) else {
            throw PackageError.storageLeaseLost
        }
    }

    private static func createStagingDirectory(
        named stagingName: String,
        storageLease: PackageStorageLease,
        afterCreation: () throws -> Void
    ) throws -> OpenedDirectory {
        try requireStorageLeaseActive(storageLease)
        guard
            stagingName.hasPrefix(stagingDirectoryPrefix),
            stagingName == URL(fileURLWithPath: stagingName).lastPathComponent
        else {
            throw PackageError.destinationUnavailable
        }
        let result = stagingName.withCString { name in
            mkdirat(
                storageLease.destinationDescriptor,
                name,
                mode_t(S_IRWXU)
            )
        }
        guard result == 0 else {
            throw PackageError.destinationUnavailable
        }
        guard
            let createdIdentity = entryIdentity(
                named: stagingName,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            createdIdentity.isDirectory
        else {
            throw PackageError.destinationUnavailable
        }
        try afterCreation()
        let descriptor = stagingName.withCString { name in
            openat(
                storageLease.destinationDescriptor,
                name,
                O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
            )
        }
        guard descriptor >= 0 else {
            throw PackageError.destinationUnavailable
        }
        var metadata = stat()
        guard
            fstat(descriptor, &metadata) == 0,
            FileIdentity(metadata).isDirectory,
            FileIdentity(metadata).representsSameObject(as: createdIdentity)
        else {
            Darwin.close(descriptor)
            throw PackageError.destinationUnavailable
        }
        let identity = FileIdentity(metadata)
        do {
            try requireOwnedDirectoryEntry(
                named: stagingName,
                expectedIdentity: identity,
                storageLease: storageLease
            )
            try ensureCleanupOwnershipMarker(rootDescriptor: descriptor)
        } catch {
            Darwin.close(descriptor)
            throw error
        }
        return OpenedDirectory(descriptor: descriptor, identity: identity)
    }

    private static func renameDirectoryExclusive(
        from stagingName: String,
        to finalName: String,
        storageLease: PackageStorageLease
    ) throws {
        try requireStorageLeaseActive(storageLease)
        guard
            stagingName.hasPrefix(stagingDirectoryPrefix),
            finalName.hasPrefix(packageDirectoryPrefix),
            stagingName == URL(fileURLWithPath: stagingName).lastPathComponent,
            finalName == URL(fileURLWithPath: finalName).lastPathComponent
        else {
            throw PackageError.destinationUnavailable
        }
        try renameEntryExclusive(
            from: stagingName,
            to: finalName,
            directoryDescriptor: storageLease.destinationDescriptor,
            error: .destinationUnavailable
        )
    }

    private static func renameEntryExclusive(
        from sourceName: String,
        to destinationName: String,
        directoryDescriptor: Int32,
        error: PackageError
    ) throws {
        let result = sourceName.withCString { source in
            destinationName.withCString { destination in
                renameatx_np(
                    directoryDescriptor,
                    source,
                    directoryDescriptor,
                    destination,
                    UInt32(RENAME_EXCL)
                )
            }
        }
        guard result == 0 else {
            throw error
        }
    }

    private static func synchronizeStagingDirectories(
        rootDescriptor: Int32,
        inventory: PackageInventory
    ) throws {
        let directories = inventory.directoryPaths.sorted { left, right in
            let leftDepth = left.split(separator: "/").count
            let rightDepth = right.split(separator: "/").count
            return leftDepth == rightDepth ? left > right : leftDepth > rightDepth
        }
        for relativePath in directories {
            try withOpenRelativeDirectory(
                fromRootDescriptor: rootDescriptor,
                relativePath: relativePath
            ) { descriptor in
                try synchronizeDirectoryDescriptor(descriptor)
            }
        }
        try synchronizeDirectoryDescriptor(rootDescriptor)
    }

    private static func synchronizeDirectoryDescriptor(_ descriptor: Int32) throws {
        guard fsync(descriptor) == 0 else {
            throw PackageError.destinationUnavailable
        }
    }

    private static func writePackageMarker(
        named name: String,
        contents: Data,
        rootDescriptor: Int32
    ) throws {
        let output = try createOutputFile(
            fromRootDescriptor: rootDescriptor,
            relativePath: name
        )
        defer { try? output.close() }
        try output.write(contentsOf: contents)
        try output.synchronize()
    }

    private static func packageMarkerMatches(
        named name: String,
        expectedContents: Data,
        rootDescriptor: Int32
    ) -> Bool {
        guard
            let identity = entryIdentity(
                named: name,
                directoryDescriptor: rootDescriptor
            ),
            identity.isRegularFile,
            identity.size == Int64(expectedContents.count)
        else {
            return false
        }
        do {
            let contents = try readFile(
                fromRootDescriptor: rootDescriptor,
                relativePath: name,
                expectedSize: expectedContents.count,
                expectedIdentity: identity,
                maximumSize: expectedContents.count,
                sizeError: .destinationUnavailable
            )
            return contents == expectedContents
        } catch {
            return false
        }
    }

    private static func ensureCleanupOwnershipMarker(rootDescriptor: Int32) throws {
        if entryIdentity(
            named: cleanupOwnershipMarkerFileName,
            directoryDescriptor: rootDescriptor
        ) != nil {
            guard packageMarkerMatches(
                named: cleanupOwnershipMarkerFileName,
                expectedContents: cleanupOwnershipMarker,
                rootDescriptor: rootDescriptor
            ) else {
                throw PackageError.cleanupFailed
            }
            return
        }
        do {
            try writePackageMarker(
                named: cleanupOwnershipMarkerFileName,
                contents: cleanupOwnershipMarker,
                rootDescriptor: rootDescriptor
            )
            try synchronizeDirectoryDescriptor(rootDescriptor)
        } catch {
            throw PackageError.cleanupFailed
        }
    }

    private static func transactionIdentifier(from testHooks: ImportTestHooks?) throws -> String {
        guard let requested = testHooks?.transactionIdentifier else {
            return UUID().uuidString
        }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-"))
        guard
            !requested.isEmpty,
            requested.count <= 64,
            requested.unicodeScalars.allSatisfy({ allowed.contains($0) })
        else {
            throw PackageError.destinationUnavailable
        }
        return requested
    }

    private static func relativePathDepthOrder(_ left: String, _ right: String) -> Bool {
        let leftDepth = left.split(separator: "/").count
        let rightDepth = right.split(separator: "/").count
        return leftDepth == rightDepth ? left < right : leftDepth < rightDepth
    }

    private static func packageLayoutsMatch(
        _ source: PackageInventory,
        _ staged: PackageInventory
    ) -> Bool {
        guard
            source.directoryPaths == staged.directoryPaths,
            source.totalSize == staged.totalSize,
            source.files.count == staged.files.count
        else {
            return false
        }
        let sourceFiles = Dictionary(
            uniqueKeysWithValues: source.files.map { ($0.relativePath, $0.size) }
        )
        let stagedFiles = Dictionary(
            uniqueKeysWithValues: staged.files.map { ($0.relativePath, $0.size) }
        )
        return sourceFiles == stagedFiles
    }

    private static func validatedStoragePathComponents(_ relativePath: String) throws -> [String] {
        let components = relativePath.split(
            separator: "/",
            omittingEmptySubsequences: false
        ).map(String.init)
        guard
            !components.isEmpty,
            components.count <= maximumDepth,
            components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
        else {
            throw PackageError.destinationUnavailable
        }
        return components
    }

    private static func createRelativeDirectory(
        fromRootDescriptor rootDescriptor: Int32,
        relativePath: String
    ) throws {
        let components = try validatedStoragePathComponents(relativePath)
        var currentDescriptor = rootDescriptor
        var ownedDescriptor: Int32?
        defer {
            if let ownedDescriptor {
                Darwin.close(ownedDescriptor)
            }
        }
        for component in components {
            let createResult = component.withCString { name in
                mkdirat(currentDescriptor, name, mode_t(S_IRWXU))
            }
            guard createResult == 0 || errno == EEXIST else {
                throw PackageError.destinationUnavailable
            }
            let nextDescriptor = component.withCString { name in
                openat(
                    currentDescriptor,
                    name,
                    O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
                )
            }
            guard nextDescriptor >= 0 else {
                throw PackageError.destinationUnavailable
            }
            if let ownedDescriptor {
                Darwin.close(ownedDescriptor)
            }
            ownedDescriptor = nextDescriptor
            currentDescriptor = nextDescriptor
        }
    }

    private static func withOpenRelativeDirectory<T>(
        fromRootDescriptor rootDescriptor: Int32,
        relativePath: String,
        action: (Int32) throws -> T
    ) throws -> T {
        let components = try validatedStoragePathComponents(relativePath)
        var currentDescriptor = rootDescriptor
        var ownedDescriptor: Int32?
        defer {
            if let ownedDescriptor {
                Darwin.close(ownedDescriptor)
            }
        }
        for component in components {
            let nextDescriptor = component.withCString { name in
                openat(
                    currentDescriptor,
                    name,
                    O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
                )
            }
            guard nextDescriptor >= 0 else {
                throw PackageError.destinationUnavailable
            }
            if let ownedDescriptor {
                Darwin.close(ownedDescriptor)
            }
            ownedDescriptor = nextDescriptor
            currentDescriptor = nextDescriptor
        }
        return try action(currentDescriptor)
    }

    private static func entryIdentity(
        named name: String,
        directoryDescriptor: Int32
    ) -> FileIdentity? {
        var metadata = stat()
        let result = name.withCString { entryName in
            fstatat(
                directoryDescriptor,
                entryName,
                &metadata,
                AT_SYMLINK_NOFOLLOW
            )
        }
        return result == 0 ? FileIdentity(metadata) : nil
    }

    private static func requireOwnedDirectoryEntry(
        named name: String,
        expectedIdentity: FileIdentity,
        storageLease: PackageStorageLease
    ) throws {
        guard
            storageLeaseIsActive(storageLease),
            let identity = entryIdentity(
                named: name,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            identity.isDirectory,
            identity.representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.storageLeaseLost
        }
    }

    private static func removeOwnedDirectory(
        named name: String,
        expectedIdentity: FileIdentity,
        storageLease: PackageStorageLease,
        beforeQuarantine: () throws -> Void = {}
    ) throws {
        guard storageLeaseIsActive(storageLease) else {
            throw PackageError.cleanupFailed
        }
        guard
            let identity = entryIdentity(
                named: name,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            identity.isDirectory,
            identity.representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.cleanupFailed
        }

        let ownedDescriptor = name.withCString { entryName in
            openat(
                storageLease.destinationDescriptor,
                entryName,
                O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
            )
        }
        guard ownedDescriptor >= 0 else {
            throw PackageError.cleanupFailed
        }
        var descriptorIsOpen = true
        defer {
            if descriptorIsOpen {
                Darwin.close(ownedDescriptor)
            }
        }
        var ownedMetadata = stat()
        guard
            fstat(ownedDescriptor, &ownedMetadata) == 0,
            FileIdentity(ownedMetadata).representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.cleanupFailed
        }
        try ensureCleanupOwnershipMarker(rootDescriptor: ownedDescriptor)
        try beforeQuarantine()

        let quarantineName = "\(cleanupDirectoryPrefix)\(UUID().uuidString)"
        try renameEntryExclusive(
            from: name,
            to: quarantineName,
            directoryDescriptor: storageLease.destinationDescriptor,
            error: .cleanupFailed
        )
        guard
            entryIdentity(
                named: name,
                directoryDescriptor: storageLease.destinationDescriptor
            ) == nil,
            let quarantinedIdentity = entryIdentity(
                named: quarantineName,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            quarantinedIdentity.isDirectory,
            quarantinedIdentity.representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.cleanupFailed
        }
        var removedEntryCount = 0
        try removeDirectoryContents(
            descriptor: ownedDescriptor,
            depth: 0,
            removedEntryCount: &removedEntryCount,
            preservingEntryNamed: cleanupOwnershipMarkerFileName
        )

        guard
            storageLeaseIsActive(storageLease),
            let finalIdentity = entryIdentity(
                named: quarantineName,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            finalIdentity.isDirectory,
            finalIdentity.representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.cleanupFailed
        }
        guard packageMarkerMatches(
            named: cleanupOwnershipMarkerFileName,
            expectedContents: cleanupOwnershipMarker,
            rootDescriptor: ownedDescriptor
        ) else {
            throw PackageError.cleanupFailed
        }
        let markerUnlinkResult = cleanupOwnershipMarkerFileName.withCString { markerName in
            unlinkat(ownedDescriptor, markerName, 0)
        }
        guard markerUnlinkResult == 0 else {
            throw PackageError.cleanupFailed
        }
        do {
            try synchronizeDirectoryDescriptor(ownedDescriptor)
        } catch {
            throw PackageError.cleanupFailed
        }
        Darwin.close(ownedDescriptor)
        descriptorIsOpen = false

        guard
            storageLeaseIsActive(storageLease),
            let emptyIdentity = entryIdentity(
                named: quarantineName,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            emptyIdentity.isDirectory,
            emptyIdentity.representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.cleanupFailed
        }
        let unlinkResult = quarantineName.withCString { entryName in
            unlinkat(
                storageLease.destinationDescriptor,
                entryName,
                AT_REMOVEDIR
            )
        }
        guard
            unlinkResult == 0,
            entryIdentity(
                named: quarantineName,
                directoryDescriptor: storageLease.destinationDescriptor
            ) == nil
        else {
            throw PackageError.cleanupFailed
        }
        try synchronizeDirectoryDescriptor(storageLease.destinationDescriptor)
    }

    private static func removeDirectoryContents(
        descriptor: Int32,
        depth: Int,
        removedEntryCount: inout Int,
        preservingEntryNamed preservedName: String? = nil
    ) throws {
        guard depth <= maximumDepth + 2 else {
            throw PackageError.cleanupFailed
        }
        for name in try directoryEntryNames(descriptor: descriptor) {
            if name == preservedName {
                continue
            }
            guard removedEntryCount < maximumEntryCount + 64 else {
                throw PackageError.cleanupFailed
            }
            removedEntryCount += 1
            guard let identity = entryIdentity(
                named: name,
                directoryDescriptor: descriptor
            ) else {
                throw PackageError.cleanupFailed
            }
            if identity.isDirectory {
                let childDescriptor = name.withCString { entryName in
                    openat(
                        descriptor,
                        entryName,
                        O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
                    )
                }
                guard childDescriptor >= 0 else {
                    throw PackageError.cleanupFailed
                }
                var childMetadata = stat()
                guard
                    fstat(childDescriptor, &childMetadata) == 0,
                    FileIdentity(childMetadata).representsSameObject(as: identity)
                else {
                    Darwin.close(childDescriptor)
                    throw PackageError.cleanupFailed
                }
                do {
                    try removeDirectoryContents(
                        descriptor: childDescriptor,
                        depth: depth + 1,
                        removedEntryCount: &removedEntryCount,
                        preservingEntryNamed: nil
                    )
                } catch {
                    Darwin.close(childDescriptor)
                    throw error
                }
                Darwin.close(childDescriptor)
                guard
                    let currentIdentity = entryIdentity(
                        named: name,
                        directoryDescriptor: descriptor
                    ),
                    currentIdentity.representsSameObject(as: identity)
                else {
                    throw PackageError.cleanupFailed
                }
                let result = name.withCString { entryName in
                    unlinkat(descriptor, entryName, AT_REMOVEDIR)
                }
                guard result == 0 else {
                    throw PackageError.cleanupFailed
                }
            } else {
                guard
                    let currentIdentity = entryIdentity(
                        named: name,
                        directoryDescriptor: descriptor
                    ),
                    currentIdentity.representsSameObject(as: identity)
                else {
                    throw PackageError.cleanupFailed
                }
                let result = name.withCString { entryName in
                    unlinkat(descriptor, entryName, 0)
                }
                guard result == 0 else {
                    throw PackageError.cleanupFailed
                }
            }
        }
        do {
            try synchronizeDirectoryDescriptor(descriptor)
        } catch {
            throw PackageError.cleanupFailed
        }
    }

    private static func directoryEntryNames(descriptor: Int32) throws -> [String] {
        let duplicatedDescriptor = dup(descriptor)
        guard duplicatedDescriptor >= 0 else {
            throw PackageError.cleanupFailed
        }
        guard let directory = fdopendir(duplicatedDescriptor) else {
            Darwin.close(duplicatedDescriptor)
            throw PackageError.cleanupFailed
        }
        defer { closedir(directory) }

        var names: [String] = []
        while true {
            errno = 0
            guard let entry = readdir(directory) else {
                guard errno == 0 else {
                    throw PackageError.cleanupFailed
                }
                break
            }
            let capacity = MemoryLayout.size(ofValue: entry.pointee.d_name)
            let name = withUnsafePointer(to: &entry.pointee.d_name) { pointer in
                pointer.withMemoryRebound(to: CChar.self, capacity: capacity) {
                    String(cString: $0)
                }
            }
            guard name != ".", name != ".." else {
                continue
            }
            guard
                !name.isEmpty,
                name == URL(fileURLWithPath: name).lastPathComponent,
                !name.contains("/")
            else {
                throw PackageError.cleanupFailed
            }
            guard names.count < maximumEntryCount + 64 else {
                throw PackageError.cleanupFailed
            }
            names.append(name)
        }
        return names
    }

    private static func removeOwnedNonDirectoryEntry(
        named name: String,
        expectedIdentity: FileIdentity,
        storageLease: PackageStorageLease
    ) throws {
        guard
            storageLeaseIsActive(storageLease),
            let currentIdentity = entryIdentity(
                named: name,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            !currentIdentity.isDirectory,
            currentIdentity.representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.cleanupFailed
        }
        let result = name.withCString { entryName in
            unlinkat(storageLease.destinationDescriptor, entryName, 0)
        }
        guard
            result == 0,
            entryIdentity(
                named: name,
                directoryDescriptor: storageLease.destinationDescriptor
            ) == nil
        else {
            throw PackageError.cleanupFailed
        }
    }

    private static func cleanupOwnershipMarkerMatches(
        directoryName name: String,
        expectedIdentity: FileIdentity,
        storageLease: PackageStorageLease
    ) throws -> Bool {
        let descriptor = name.withCString { entryName in
            openat(
                storageLease.destinationDescriptor,
                entryName,
                O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
            )
        }
        guard descriptor >= 0 else {
            throw PackageError.destinationUnavailable
        }
        defer { Darwin.close(descriptor) }
        var metadata = stat()
        guard
            fstat(descriptor, &metadata) == 0,
            FileIdentity(metadata).representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.destinationUnavailable
        }
        return packageMarkerMatches(
            named: cleanupOwnershipMarkerFileName,
            expectedContents: cleanupOwnershipMarker,
            rootDescriptor: descriptor
        )
    }

    private static func removeEmptyUnmarkedTransactionDirectory(
        named name: String,
        expectedIdentity: FileIdentity,
        storageLease: PackageStorageLease
    ) throws {
        let descriptor = name.withCString { entryName in
            openat(
                storageLease.destinationDescriptor,
                entryName,
                O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
            )
        }
        guard descriptor >= 0 else {
            throw PackageError.destinationUnavailable
        }
        var metadata = stat()
        guard
            fstat(descriptor, &metadata) == 0,
            FileIdentity(metadata).representsSameObject(as: expectedIdentity)
        else {
            Darwin.close(descriptor)
            throw PackageError.destinationUnavailable
        }
        let isEmpty: Bool
        do {
            isEmpty = try directoryEntryNames(descriptor: descriptor).isEmpty
        } catch {
            Darwin.close(descriptor)
            throw error
        }
        Darwin.close(descriptor)
        guard isEmpty else {
            return
        }
        guard
            storageLeaseIsActive(storageLease),
            let currentIdentity = entryIdentity(
                named: name,
                directoryDescriptor: storageLease.destinationDescriptor
            ),
            currentIdentity.isDirectory,
            currentIdentity.representsSameObject(as: expectedIdentity)
        else {
            throw PackageError.destinationUnavailable
        }
        let result = name.withCString { entryName in
            unlinkat(
                storageLease.destinationDescriptor,
                entryName,
                AT_REMOVEDIR
            )
        }
        if result != 0 {
            guard errno == ENOTEMPTY || errno == EEXIST else {
                throw PackageError.destinationUnavailable
            }
            return
        }
        try synchronizeDirectoryDescriptor(storageLease.destinationDescriptor)
    }

    private static func scavengeIncompleteTransactions(
        storageLease: PackageStorageLease
    ) throws {
        let names = try directoryEntryNames(
            descriptor: storageLease.destinationDescriptor
        )
        for name in names.sorted() {
            try requireStorageLeaseActive(storageLease)
            guard let identity = entryIdentity(
                named: name,
                directoryDescriptor: storageLease.destinationDescriptor
            ) else {
                throw PackageError.destinationUnavailable
            }
            if name.hasPrefix(stagingDirectoryPrefix) || name.hasPrefix(cleanupDirectoryPrefix) {
                if identity.isDirectory {
                    if try cleanupOwnershipMarkerMatches(
                        directoryName: name,
                        expectedIdentity: identity,
                        storageLease: storageLease
                    ) {
                        try removeOwnedDirectory(
                            named: name,
                            expectedIdentity: identity,
                            storageLease: storageLease
                        )
                    } else {
                        try removeEmptyUnmarkedTransactionDirectory(
                            named: name,
                            expectedIdentity: identity,
                            storageLease: storageLease
                        )
                    }
                } else if name.hasPrefix(stagingDirectoryPrefix) {
                    try removeOwnedNonDirectoryEntry(
                        named: name,
                        expectedIdentity: identity,
                        storageLease: storageLease
                    )
                }
                continue
            }
            guard name.hasPrefix(packageDirectoryPrefix), identity.isDirectory else {
                continue
            }
            let packageDescriptor = name.withCString { entryName in
                openat(
                    storageLease.destinationDescriptor,
                    entryName,
                    O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
                )
            }
            guard packageDescriptor >= 0 else {
                throw PackageError.destinationUnavailable
            }
            var packageMetadata = stat()
            guard
                fstat(packageDescriptor, &packageMetadata) == 0,
                FileIdentity(packageMetadata).representsSameObject(as: identity)
            else {
                Darwin.close(packageDescriptor)
                throw PackageError.destinationUnavailable
            }
            let usesTransactionMarkers = packageMarkerMatches(
                named: packageFormatMarkerFileName,
                expectedContents: packageFormatMarker,
                rootDescriptor: packageDescriptor
            )
            let isCommitted = packageMarkerMatches(
                named: packageCommitMarkerFileName,
                expectedContents: packageCommitMarker,
                rootDescriptor: packageDescriptor
            )
            Darwin.close(packageDescriptor)
            if usesTransactionMarkers && !isCommitted {
                try removeOwnedDirectory(
                    named: name,
                    expectedIdentity: identity,
                    storageLease: storageLease
                )
            }
        }
        try synchronizeDirectoryDescriptor(storageLease.destinationDescriptor)
    }

    private static func isIgnoredMetadata(_ name: String) -> Bool {
        let normalized = name.lowercased()
        return name.hasPrefix(".") || normalized == "__macosx" || normalized == "thumbs.db" || normalized == "desktop.ini"
    }

    private static func readFile(
        fromRootDescriptor rootDescriptor: Int32,
        relativePath: String,
        expectedSize: Int,
        expectedIdentity: FileIdentity,
        maximumSize: Int,
        sizeError: PackageError
    ) throws -> Data {
        let (input, identity) = try openRegularFileForReading(
            fromRootDescriptor: rootDescriptor,
            relativePath: relativePath
        )
        defer { try? input.close() }
        guard identity == expectedIdentity, identity.size == expectedSize else {
            throw PackageError.sourceChanged(relativePath)
        }
        var data = Data()
        data.reserveCapacity(min(expectedSize, maximumSize))
        while true {
            let chunk = try input.read(upToCount: 64 * 1024) ?? Data()
            if chunk.isEmpty {
                break
            }
            guard data.count <= maximumSize - chunk.count else {
                throw sizeError
            }
            guard data.count <= expectedSize - chunk.count else {
                throw PackageError.sourceChanged(relativePath)
            }
            data.append(chunk)
        }
        guard data.count == expectedSize else {
            throw PackageError.sourceChanged(relativePath)
        }
        try requireUnchanged(input, identity: identity, relativePath: relativePath)
        return data
    }

    private static func copyFile(
        fromRootDescriptor rootDescriptor: Int32,
        relativePath: String,
        toRootDescriptor destinationRootDescriptor: Int32,
        expectedSize: Int,
        expectedIdentity: FileIdentity,
        shouldContinue: () -> Bool
    ) throws {
        let (input, identity) = try openRegularFileForReading(
            fromRootDescriptor: rootDescriptor,
            relativePath: relativePath
        )
        guard identity == expectedIdentity, identity.size == expectedSize else {
            try? input.close()
            throw PackageError.sourceChanged(relativePath)
        }
        let output = try createOutputFile(
            fromRootDescriptor: destinationRootDescriptor,
            relativePath: relativePath
        )
        defer {
            try? input.close()
            try? output.close()
        }
        var copiedSize = 0
        while true {
            try requireImportActive(shouldContinue)
            let chunk = try input.read(upToCount: 64 * 1024) ?? Data()
            if chunk.isEmpty {
                break
            }
            guard copiedSize <= expectedSize - chunk.count else {
                throw PackageError.sourceChanged(relativePath)
            }
            try output.write(contentsOf: chunk)
            copiedSize += chunk.count
        }
        guard copiedSize == expectedSize else {
            throw PackageError.sourceChanged(relativePath)
        }
        try requireUnchanged(input, identity: identity, relativePath: relativePath)
        try output.synchronize()
    }

    private static func requireImportActive(_ shouldContinue: () -> Bool) throws {
        guard shouldContinue() else {
            throw PackageError.importCancelled
        }
    }

    private static func openRegularFileForReading(
        fromRootDescriptor rootDescriptor: Int32,
        relativePath: String
    ) throws -> (FileHandle, FileIdentity) {
        let components = relativePath.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard
            !components.isEmpty,
            components.count <= maximumDepth,
            components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
        else {
            throw PackageError.unsafeReference(relativePath)
        }

        var currentDirectoryDescriptor = rootDescriptor
        var ownedDirectoryDescriptor: Int32?
        defer {
            if let ownedDirectoryDescriptor {
                Darwin.close(ownedDirectoryDescriptor)
            }
        }
        for component in components.dropLast() {
            let nextDescriptor = component.withCString { name in
                Darwin.openat(
                    currentDirectoryDescriptor,
                    name,
                    O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
                )
            }
            guard nextDescriptor >= 0 else {
                throw PackageError.sourceChanged(relativePath)
            }
            if let ownedDirectoryDescriptor {
                Darwin.close(ownedDirectoryDescriptor)
            }
            ownedDirectoryDescriptor = nextDescriptor
            currentDirectoryDescriptor = nextDescriptor
        }

        let descriptor = components.last!.withCString { name in
            Darwin.openat(
                currentDirectoryDescriptor,
                name,
                O_RDONLY | O_NOFOLLOW | O_CLOEXEC
            )
        }
        guard descriptor >= 0 else {
            throw PackageError.sourceChanged(relativePath)
        }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0 else {
            Darwin.close(descriptor)
            throw PackageError.sourceChanged(relativePath)
        }
        let identity = FileIdentity(metadata)
        guard identity.isRegularFile else {
            Darwin.close(descriptor)
            throw PackageError.unsupportedFileType(relativePath)
        }
        return (FileHandle(fileDescriptor: descriptor, closeOnDealloc: true), identity)
    }

    private static func withOpenDirectory<T>(at directoryURL: URL, action: (Int32) throws -> T) throws -> T {
        let descriptor = Darwin.open(
            directoryURL.path,
            O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        )
        guard descriptor >= 0 else {
            throw PackageError.sourceNotDirectory
        }
        defer { Darwin.close(descriptor) }

        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, FileIdentity(metadata).isDirectory else {
            throw PackageError.sourceNotDirectory
        }
        return try action(descriptor)
    }

    private static func createOutputFile(
        fromRootDescriptor rootDescriptor: Int32,
        relativePath: String
    ) throws -> FileHandle {
        let components = try validatedStoragePathComponents(relativePath)
        var currentDescriptor = rootDescriptor
        var ownedDescriptor: Int32?
        defer {
            if let ownedDescriptor {
                Darwin.close(ownedDescriptor)
            }
        }
        for component in components.dropLast() {
            let nextDescriptor = component.withCString { name in
                openat(
                    currentDescriptor,
                    name,
                    O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
                )
            }
            guard nextDescriptor >= 0 else {
                throw PackageError.destinationUnavailable
            }
            if let ownedDescriptor {
                Darwin.close(ownedDescriptor)
            }
            ownedDescriptor = nextDescriptor
            currentDescriptor = nextDescriptor
        }
        let descriptor = components.last!.withCString { name in
            openat(
                currentDescriptor,
                name,
                O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
                mode_t(S_IRUSR | S_IWUSR)
            )
        }
        guard descriptor >= 0 else {
            throw PackageError.destinationUnavailable
        }
        return FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    }

    private static func requireUnchanged(
        _ input: FileHandle,
        identity: FileIdentity,
        relativePath: String
    ) throws {
        var metadata = stat()
        guard
            fstat(input.fileDescriptor, &metadata) == 0,
            FileIdentity(metadata) == identity
        else {
            throw PackageError.sourceChanged(relativePath)
        }
    }

    private static func isSameOrDescendant(_ candidate: URL, of ancestor: URL) -> Bool {
        let candidatePath = candidate.path
        let ancestorPath = ancestor.path
        if ancestorPath == "/" {
            return candidatePath.hasPrefix("/")
        }
        return candidatePath == ancestorPath || candidatePath.hasPrefix(ancestorPath + "/")
    }

    private static func sanitizedPackageName(_ filenameHint: String, fallback: String) -> String {
        let requested = filenameHint.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidate = requested.isEmpty ? fallback : requested
        let baseName = URL(fileURLWithPath: candidate).deletingPathExtension().lastPathComponent
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let sanitized = baseName.unicodeScalars
            .map { allowed.contains($0) ? String($0) : "-" }
            .joined()
            .trimmingCharacters(in: CharacterSet(charactersIn: "-_"))
        return sanitized.isEmpty ? "live2d-model" : String(sanitized.prefix(48))
    }
}

extension LiveCasterLive2DModelPackage {
    enum PackageError: LocalizedError {
        case sourceNotDirectory
        case sourceContainsDestination
        case destinationUnavailable
        case manifestMissing
        case multipleManifests
        case manifestTooLarge
        case invalidManifest(String)
        case symbolicLink(String)
        case unsupportedFileType(String)
        case unsafeReference(String)
        case referencedFileMissing(String)
        case sourceChanged(String)
        case importCancelled
        case storageLeaseLost
        case cleanupFailed
        case depthLimitExceeded
        case entryCountLimitExceeded
        case fileCountLimitExceeded
        case fileTooLarge(String)
        case totalSizeLimitExceeded
        case storedPackageCountLimitExceeded
        case storageQuotaExceeded

        var errorDescription: String? {
            switch self {
            case .sourceNotDirectory:
                return "The Live2D model package source must be a directory"
            case .sourceContainsDestination:
                return "The Live2D model package source must not contain scene asset storage"
            case .destinationUnavailable:
                return "The Live2D model package destination is unavailable"
            case .manifestMissing:
                return "The Live2D model package must contain exactly one .model3.json manifest"
            case .multipleManifests:
                return "The Live2D model package contains multiple .model3.json manifests"
            case .manifestTooLarge:
                return "The Live2D model3 manifest exceeds 2 MiB"
            case .invalidManifest(let reason):
                return "Invalid Live2D model3 manifest: \(reason)"
            case .symbolicLink(let path):
                return "The Live2D model package contains a symbolic link: \(path)"
            case .unsupportedFileType(let path):
                return "The Live2D model package contains an unsupported file type: \(path)"
            case .unsafeReference(let path):
                return "The Live2D model3 manifest contains an unsafe path: \(path)"
            case .referencedFileMissing(let path):
                return "The Live2D model3 manifest references a missing file: \(path)"
            case .sourceChanged(let path):
                return "The Live2D model package changed while it was being imported: \(path)"
            case .importCancelled:
                return "The Live2D model package import was cancelled"
            case .storageLeaseLost:
                return "The Live2D package storage directory changed during the operation"
            case .cleanupFailed:
                return "Live2D package rollback cleanup failed"
            case .depthLimitExceeded:
                return "The Live2D model package exceeds the maximum depth of 16"
            case .entryCountLimitExceeded:
                return "The Live2D model package exceeds the maximum of 1024 entries"
            case .fileCountLimitExceeded:
                return "The Live2D model package exceeds the maximum of 512 files"
            case .fileTooLarge(let path):
                return "A Live2D model package file exceeds 64 MiB: \(path)"
            case .totalSizeLimitExceeded:
                return "The Live2D model package exceeds the total size limit of 256 MiB"
            case .storedPackageCountLimitExceeded:
                return "Live2D package storage exceeds the maximum of 64 retained packages"
            case .storageQuotaExceeded:
                return "Live2D package storage exceeds the retained size limit of 512 MiB"
            }
        }
    }
}
