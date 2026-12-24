import Foundation

final class LiveCasterSoundboardClipStore {
    static let rates = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]
    static func valid(_ id: String) -> Bool {
        id.utf8.count <= 59 && id.range(of: #"\Asb-(bgm|se|builtin)-[a-z0-9-]{1,48}\z"#, options: .regularExpression) != nil
    }

    static func checksum(_ data: Data) -> String {
        let hash = data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) -> UInt32 in
            var value: UInt32 = 0x811c9dc5
            for byte in bytes { value = (value ^ UInt32(byte)) &* 0x01000193 }
            return value
        }
        return String(format: "%08x", hash)
    }

    private let root: URL
    private let files = FileManager.default
    private var stages: [String: (url: URL, rate: Int, channels: Int)] = [:]

    init(rootDirectory: URL) {
        root = rootDirectory.deletingLastPathComponent().resolvingSymlinksInPath()
            .appendingPathComponent(rootDirectory.lastPathComponent, isDirectory: true)
    }

    private func safe(_ url: URL) -> Bool {
        root.resolvingSymlinksInPath().path == root.path &&
        url.resolvingSymlinksInPath().deletingLastPathComponent().path == root.path &&
        (try? files.destinationOfSymbolicLink(atPath: url.path)) == nil
    }

    func fileURL(clipId: String) -> URL? {
        guard Self.valid(clipId) else { return nil }
        let url = root.appendingPathComponent(clipId + ".pcm")
        return safe(url) ? url : nil
    }

    func begin(clipId: String, sampleRate: Int, channels: Int) -> Bool {
        guard fileURL(clipId: clipId) != nil, Self.rates.contains(sampleRate), (1...2).contains(channels) else { return false }
        abort(clipId)
        let url = root.appendingPathComponent(UUID().uuidString + ".tmp")
        do {
            try files.createDirectory(at: root, withIntermediateDirectories: true)
            guard safe(url) else { return false }
            try Data().write(to: url, options: .withoutOverwriting)
            stages[clipId] = (url, sampleRate, channels)
            return true
        } catch { return false }
    }

    func abort(_ id: String) {
        if let stage = stages.removeValue(forKey: id), safe(stage.url) { try? files.removeItem(at: stage.url) }
    }

    func append(clipId: String, data: Data) -> Bool {
        guard let stage = stages[clipId], safe(stage.url) else { return false }
        do {
            let file = try FileHandle(forWritingTo: stage.url)
            defer { try? file.close() }
            let offset = try file.seekToEnd()
            guard !data.isEmpty, data.count <= 34_560_000, offset <= 34_560_000 - UInt64(data.count) else {
                abort(clipId)
                return false
            }
            try file.write(contentsOf: data)
            return true
        } catch { abort(clipId); return false }
    }

    func commit(clipId: String, byteLength: Int, checksum: String) -> Bool {
        defer { abort(clipId) }
        guard let stage = stages[clipId], let url = fileURL(clipId: clipId), safe(stage.url),
              byteLength > 0, byteLength % (2 * stage.channels) == 0,
              let bytes = try? Data(contentsOf: stage.url, options: .alwaysMapped),
              bytes.count == byteLength, Self.checksum(bytes) == checksum else { return false }
        // Keep format and integrity metadata on the same inode across the atomic rename.
        let metadata = "\(stage.rate) \(stage.channels) \(byteLength) \(checksum)"
        return metadata.withCString { pointer in
            setxattr(stage.url.path, "com.mobilelivecaster.pcm", pointer, metadata.utf8.count, 0, 0) == 0 &&
            rename(stage.url.path, url.path) == 0
        }
    }

    func metadata(_ id: String) -> [String: Any]? {
        guard let url = fileURL(clipId: id) else { return nil }
        var buffer = [UInt8](repeating: 0, count: 64)
        let length = getxattr(url.path, "com.mobilelivecaster.pcm", &buffer, 64, 0, 0)
        guard length > 0 else { return nil }
        let parts = String(decoding: buffer.prefix(length), as: UTF8.self).split(separator: " ")
        guard parts.count == 4, let rate = Int(parts[0]), Self.rates.contains(rate),
              let channels = Int(parts[1]), (1...2).contains(channels), let size = Int(parts[2]),
              size > 0, size <= 34_560_000, size % (2 * channels) == 0,
              (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) == size else { return nil }
        return ["clipId": id, "sampleRate": rate, "channels": channels, "byteLength": size, "checksum": String(parts[3])]
    }

    func list() -> [[String: Any]] {
        guard root.resolvingSymlinksInPath().path == root.path else { return [] }
        return ((try? files.contentsOfDirectory(atPath: root.path)) ?? []).compactMap {
            $0.hasSuffix(".pcm") ? metadata(String($0.dropLast(4))) : nil
        }
    }

    func contains(clipId: String) -> Bool { metadata(clipId) != nil }

    func delete(clipId: String) -> Bool {
        guard let url = fileURL(clipId: clipId),
              (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return false }
        do { try files.removeItem(at: url); return true } catch { return false }
    }
}
