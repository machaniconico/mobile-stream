import Darwin
import Foundation

struct BroadcastLive2DPackageReference {
    fileprivate let components: [String]
}

struct BroadcastLive2DPackage {
    let moc: Data
    let textures: [Data]
    let pose3: Data?
    let groups: Live2DModelGroups
}

struct BroadcastLive2DPackageReader {
    private static let markerName = ".live2d-package-committed-v1"
    private static let markerContents = Data("MobileLiveCaster Live2D package committed 1\n".utf8)
    // Match the host package import limits for compressed asset files.
    private static let maxAssetBytes = 64 * 1024 * 1024
    private static let maxPackageBytes = 256 * 1024 * 1024

    let assetsRoot: URL
    let policy: BroadcastLive2DMemoryPolicy
    var afterReadHook: (() -> Void)?

    static func modelPath(for modelURI: String) -> String? {
        guard let uri = URLComponents(string: modelURI), uri.scheme?.lowercased() == "file",
              (uri.host?.isEmpty ?? true) || uri.host?.lowercased() == "localhost",
              uri.user == nil, uri.password == nil, uri.port == nil, uri.query == nil, uri.fragment == nil,
              let path = uri.percentEncodedPath.removingPercentEncoding,
              path.hasPrefix("/"), !path.utf8.contains(0), path.lowercased().hasSuffix(".model3.json") else {
            return nil
        }
        return path
    }

    func parse(modelURI: String) throws -> BroadcastLive2DPackageReference {
        guard let path = Self.modelPath(for: modelURI) else { throw BroadcastLive2DRenderError.assetAccess }
        let roots = [assetsRoot.path, assetsRoot.standardizedFileURL.path, canonicalAssetsPath]
        for root in roots {
            let prefix = root.hasSuffix("/") ? root : root + "/"
            guard path.hasPrefix(prefix) else { continue }
            let components = Self.pathComponents(String(path.dropFirst(prefix.count)))
            if components.count >= 2, components[0].hasPrefix("live2d-package-"),
               Self.validComponents(components) {
                return BroadcastLive2DPackageReference(components: components)
            }
        }
        throw BroadcastLive2DRenderError.assetAccess
    }

    func read(_ reference: BroadcastLive2DPackageReference, availableBytes: UInt64 = 0) throws -> BroadcastLive2DPackage {
        let root = try checkedDescriptor(Darwin.open(
            canonicalAssetsPath, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        ))
        defer { Darwin.close(root) }
        let packageName = reference.components[0]
        let package = try openEntry(packageName, in: root, directory: true)
        defer { Darwin.close(package) }
        try requireCommitMarker(in: package)

        let manifestPath = Array(reference.components.dropFirst())
        let jsonLimit = min(policy.maxJsonBytes, Self.maxAssetBytes)
        let manifest = try readFile(manifestPath, in: package, limit: jsonLimit)
        guard let json = String(data: manifest, encoding: .utf8),
              let object = (try? JSONSerialization.jsonObject(with: manifest)) as? [String: Any],
              let references = object["FileReferences"] as? [String: Any],
              let mocReference = references["Moc"] as? String,
              let textureReferences = references["Textures"] as? [String],
              !textureReferences.isEmpty, textureReferences.count <= policy.maxTextureCount else {
            throw BroadcastLive2DRenderError.invalidInput("model manifest")
        }

        let base = Array(manifestPath.dropLast())
        let mocPath = try relativePath(mocReference, under: base)
        let texturePaths = try textureReferences.map { try relativePath($0, under: base) }
        let posePath = try references["Pose"].map { value in
            guard let pose = value as? String else {
                throw BroadcastLive2DRenderError.invalidInput("pose file reference")
            }
            return try relativePath(pose, under: base)
        }
        let moc = try readFile(mocPath, in: package, limit: min(policy.maxMocBytes, Self.maxAssetBytes))
        let pose3 = try posePath.map { try readFile($0, in: package, limit: jsonLimit) }
        var remaining = Self.maxPackageBytes - manifest.count - moc.count - (pose3?.count ?? 0)
        let baseCost = policy.estimatedCostBytes(mocBytes: UInt64(moc.count), decodedTextureBytes: 0)
        guard policy.admits(estimatedCostBytes: baseCost, availableBytes: availableBytes) else {
            throw BroadcastLive2DRenderError.memoryPressure
        }
        var compressedBudget = availableBytes == 0 ? UInt64.max : availableBytes - policy.reserveBytes - baseCost
        let textures = try texturePaths.map { path in
            let data = try readFile(path, in: package, limit: min(remaining, Self.maxAssetBytes),
                                    memoryBudget: compressedBudget)
            remaining -= data.count
            compressedBudget -= UInt64(data.count)
            return data
        }

        afterReadHook?()
        // Reopen by name to detect removal or replacement of the published package during the copy.
        let published = try openEntry(packageName, in: root, directory: true)
        defer { Darwin.close(published) }
        let initial = try metadata(for: package)
        let current = try metadata(for: published)
        guard initial.st_dev == current.st_dev, initial.st_ino == current.st_ino else {
            throw BroadcastLive2DRenderError.modelNotFound
        }
        try requireCommitMarker(in: published)

        return BroadcastLive2DPackage(
            moc: moc, textures: textures, pose3: pose3, groups: BroadcastLive2DPoseContract.parseGroups(json)
        )
    }

    private var canonicalAssetsPath: String {
        let path = assetsRoot.path
        guard let resolved = realpath(path, nil) else { return path }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    private func requireCommitMarker(in directory: Int32) throws {
        let marker: Data
        do {
            marker = try readFile([Self.markerName], in: directory, limit: Self.markerContents.count)
        } catch BroadcastLive2DRenderError.invalidInput {
            throw BroadcastLive2DRenderError.modelNotFound
        }
        guard marker == Self.markerContents else { throw BroadcastLive2DRenderError.modelNotFound }
    }

    private func relativePath(_ reference: String, under base: [String]) throws -> [String] {
        let path = reference.trimmingCharacters(in: .whitespacesAndNewlines)
        let components = Self.pathComponents(path)
        guard !path.hasPrefix("~"), Self.validComponents(components),
              path.range(of: #"^[A-Za-z][A-Za-z0-9+.-]*:"#, options: .regularExpression) == nil else {
            throw BroadcastLive2DRenderError.invalidInput("model file reference")
        }
        return base + components
    }

    private static func pathComponents(_ path: String) -> [String] {
        path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    }

    private static func validComponents(_ components: [String]) -> Bool {
        !components.isEmpty && components.allSatisfy {
            !$0.isEmpty && $0 != "." && $0 != ".." && !$0.utf8.contains(0x5c) && !$0.utf8.contains(0)
        }
    }

    private func checkedDescriptor(_ descriptor: Int32) throws -> Int32 {
        guard descriptor < 0 else { return descriptor }
        switch errno {
        case ENOENT: throw BroadcastLive2DRenderError.modelNotFound
        case ELOOP, ENOTDIR, EACCES, EPERM: throw BroadcastLive2DRenderError.assetAccess
        default: throw BroadcastLive2DRenderError.modelIO
        }
    }

    private func openEntry(_ name: String, in directoryDescriptor: Int32, directory: Bool) throws -> Int32 {
        let flags = O_RDONLY | O_NOFOLLOW | O_CLOEXEC | (directory ? O_DIRECTORY : O_NONBLOCK)
        return try checkedDescriptor(Darwin.openat(directoryDescriptor, name, flags))
    }

    private func metadata(for descriptor: Int32) throws -> stat {
        var info = stat()
        guard fstat(descriptor, &info) == 0 else { throw BroadcastLive2DRenderError.modelIO }
        return info
    }

    private func readFile(_ components: [String], in package: Int32, limit: Int,
                          memoryBudget: UInt64 = .max) throws -> Data {
        var directory = package
        defer {
            if directory != package { Darwin.close(directory) }
        }
        for component in components.dropLast() {
            let next = try openEntry(component, in: directory, directory: true)
            if directory != package { Darwin.close(directory) }
            directory = next
        }

        let descriptor = try openEntry(components[components.count - 1], in: directory, directory: false)
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? handle.close() }
        let info = try metadata(for: descriptor)
        guard info.st_mode & S_IFMT == S_IFREG else { throw BroadcastLive2DRenderError.assetAccess }
        guard info.st_size > 0 else {
            throw BroadcastLive2DRenderError.invalidInput("model file size")
        }
        guard UInt64(info.st_size) <= memoryBudget else {
            throw BroadcastLive2DRenderError.memoryPressure
        }
        guard info.st_size <= limit else {
            throw BroadcastLive2DRenderError.invalidInput("model file size")
        }

        let size = Int(info.st_size)
        let bytes: Data?
        do {
            bytes = try handle.read(upToCount: size)
        } catch {
            throw BroadcastLive2DRenderError.modelIO
        }
        guard let bytes, bytes.count == size,
              try metadata(for: descriptor).st_size == info.st_size else {
            throw BroadcastLive2DRenderError.modelIO
        }
        return bytes
    }
}
