import Foundation

final class LiveCasterTestRecordingClipStore {
    private let files = FileManager.default
    private let root: URL

    static func cachesDirectory(inContainer container: URL) -> URL {
        container.appendingPathComponent("Library/Caches", isDirectory: true)
    }

    static func shared() -> LiveCasterTestRecordingClipStore? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.mobilelivecaster.app")
            .map { LiveCasterTestRecordingClipStore(cachesDirectory: cachesDirectory(inContainer: $0)) }
    }

    init(cachesDirectory: URL) {
        root = cachesDirectory.resolvingSymlinksInPath().appendingPathComponent("test-recordings", isDirectory: true)
    }

    static func valid(_ id: String) -> Bool {
        id.utf8.count <= 28 && id.range(of: #"\Atr-[a-z0-9]{1,16}-[a-z0-9]{1,8}\z"#, options: .regularExpression) != nil
    }

    private func safe(_ url: URL) -> Bool {
        url.resolvingSymlinksInPath().path == url.path && (try? files.destinationOfSymbolicLink(atPath: url.path)) == nil
    }

    private func target(_ id: String, part: Bool = false) -> URL? {
        guard Self.valid(id), safe(root) else { return nil }
        let url = root.appendingPathComponent(id + (part ? ".mp4.part" : ".mp4"))
        return safe(url) && url.deletingLastPathComponent().path == root.path ? url : nil
    }

    func begin(clipId: String) -> URL? {
        guard let part = target(clipId, part: true), target(clipId) != nil else { return nil }
        do {
            try files.createDirectory(at: root, withIntermediateDirectories: true)
            guard purgeAll() else { return nil }
            try protect(root)
            return part
        } catch { return nil }
    }

    private func protect(_ url: URL) throws {
        var file = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try file.setResourceValues(values)
        #if os(iOS)
        try files.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path)
        #endif
    }

    func commit(clipId: String, maxBytes: Int) -> Bool {
        guard let part = target(clipId, part: true) else { return false }
        defer { try? files.removeItem(at: part) }
        guard let final = target(clipId), let size = size(part), size > 0, size <= maxBytes else { return false }
        do {
            try protect(part)
            try files.moveItem(at: part, to: final)
            return true
        } catch { return false }
    }

    func size(_ url: URL) -> Int? {
        guard let attributes = try? files.attributesOfItem(atPath: url.path),
              attributes[.type] as? FileAttributeType == .typeRegular else { return nil }
        return attributes[.size] as? Int
    }

    func fileURL(clipId: String) -> URL? {
        guard let url = target(clipId), let length = size(url), (1...209_715_200).contains(length) else { return nil }
        return url
    }

    func delete(clipId: String) -> Bool {
        guard let final = target(clipId), let part = target(clipId, part: true) else { return false }
        do {
            for url in [part, final] where files.fileExists(atPath: url.path) { try files.removeItem(at: url) }
            return true
        } catch { return false }
    }

    @discardableResult func purgeAll() -> Bool {
        guard safe(root) else { return false }
        if !files.fileExists(atPath: root.path) { return true }
        do {
            for url in try files.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
                try files.removeItem(at: url)
            }
            return true
        } catch { return false }
    }
}

enum LiveCasterTestRecordingPlayerSource {
    static func resolve(store: LiveCasterTestRecordingClipStore, clipId: String?) -> URL? {
        clipId.flatMap { store.fileURL(clipId: $0) }
    }
}
