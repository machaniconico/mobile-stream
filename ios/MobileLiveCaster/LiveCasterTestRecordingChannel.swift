import Foundation

// Separate atomic mailboxes keep capture configuration out of the live handoff.
// Only the host writes requests/commands. Only the extension writes progress.
enum LiveCasterTestRecordingChannel {
    enum Slot: String { case request, command, progress }

    static var container: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.mobilelivecaster.app")
    }

    static var freeBytes: Int {
        guard let path = container?.path,
              let attributes = try? FileManager.default.attributesOfFileSystem(forPath: path) else { return 0 }
        return (attributes[.systemFreeSize] as? NSNumber)?.intValue ?? 0
    }

    private static func url(_ slot: Slot) -> URL? {
        guard let container else { return nil }
        let caches = LiveCasterTestRecordingClipStore.cachesDirectory(inContainer: container.resolvingSymlinksInPath())
        let url = caches.appendingPathComponent("local-preview-" + slot.rawValue)
        guard (try? FileManager.default.destinationOfSymbolicLink(atPath: url.path)) == nil,
              caches.resolvingSymlinksInPath().path == caches.path else { return nil }
        return url
    }

    static var hasRequest: Bool {
        guard let url = url(.request) else { return false }
        return FileManager.default.fileExists(atPath: url.path)
    }

    static func write(_ slot: Slot, _ object: [String: Any]) -> Bool {
        guard let url = url(slot) else { return false }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONSerialization.data(withJSONObject: object).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return true
        } catch { return false }
    }

    static func read(_ slot: Slot) -> [String: Any]? {
        guard let url = url(slot), let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    static func clear(_ slot: Slot) {
        if let url = url(slot) { try? FileManager.default.removeItem(at: url) }
    }
}
