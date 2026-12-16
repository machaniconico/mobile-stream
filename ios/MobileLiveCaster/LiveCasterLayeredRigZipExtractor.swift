import Darwin
import Foundation
import zlib

enum LiveCasterLayeredRigZipExtractor {
    typealias StagingError = LiveCasterLayeredRigPackageStaging.StagingError

    private static let invalid = "E_FS_ROOT_INVALID"
    private static let archiveLimit = 16 * 1024 * 1024
    private static let chunkSize = 64 * 1024

    /// The directory is available only for the duration of the staging handoff.
    static func withExtractedDirectory<T>(
        archiveURL: URL,
        temporaryRoot: URL = FileManager.default.temporaryDirectory,
        shouldContinue: () -> Bool,
        _ stage: (URL) throws -> T
    ) throws -> T {
        try checkActive(shouldContinue)
        try requireZip(archiveURL.lastPathComponent.lowercased().hasSuffix(".zip"))
        let archive = try snapshot(archiveURL, shouldContinue: shouldContinue)
        let (entries, wrapper) = try Directory(bytes: archive).parse(shouldContinue: shouldContinue)
        var files: [(name: String, bytes: Data)] = []
        var pngBytes = 0
        for name in BroadcastLayeredRigPackageDigest.fileNames {
            try checkActive(shouldContinue)
            guard let entry = entries[name] else { throw StagingError(code: invalid) }
            let bytes = try unpack(archive, entry: entry, pngBytes: pngBytes, shouldContinue: shouldContinue)
            files.append((name, bytes))
            if name != "rig.json" { pngBytes += bytes.count }
        }

        let snapshotEntries = files.map { name, bytes in
            BroadcastLayeredRigPackageContract.Entry(
                name: name, kind: .file, byteLength: Int64(bytes.count), head: Data(bytes.prefix(33))
            )
        }
        let validation = BroadcastLayeredRigPackageContract.validate(.init(entries: snapshotEntries, rigJson: files.first?.bytes))
        guard validation.ok else { throw StagingError(code: validation.code ?? invalid) }
        if let wrapper {
            guard let digest = BroadcastLayeredRigPackageDigest.digest(files: files),
                  wrapper == BroadcastLayeredRigPackageDigest.packageID(forDigest: digest) else {
                throw StagingError(code: LiveCasterLayeredRigPackageStaging.packageIDCode)
            }
        }
        try checkActive(shouldContinue)

        var template = temporaryRoot.appendingPathComponent("layered-rig-zip.XXXXXX").path.utf8CString
        let directory = try template.withUnsafeMutableBufferPointer { buffer in
            guard let path = mkdtemp(buffer.baseAddress!) else { throw ioError() }
            return URL(fileURLWithPath: String(cString: path), isDirectory: true)
        }
        defer { try? FileManager.default.removeItem(at: directory) }
        let directoryFD = open(directory.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard directoryFD >= 0 else { throw ioError() }
        defer { close(directoryFD) }
        for (name, bytes) in files {
            try checkActive(shouldContinue)
            try writeFile(name, bytes: bytes, directoryFD: directoryFD)
        }
        try checkActive(shouldContinue)
        return try stage(directory)
    }

    private static func snapshot(_ url: URL, shouldContinue: () -> Bool) throws -> [UInt8] {
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw ioError() }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw ioError() }
        try requireZip(info.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG))
        var bytes: [UInt8] = []
        var chunk = [UInt8](repeating: 0, count: chunkSize)
        while true {
            try checkActive(shouldContinue)
            let maximum = min(chunkSize, archiveLimit + 1 - bytes.count)
            let count = chunk.withUnsafeMutableBytes { read(fd, $0.baseAddress, maximum) }
            if count < 0 && errno == EINTR { continue }
            guard count >= 0 else { throw ioError() }
            if count == 0 { return bytes }
            try requireZip(count <= archiveLimit - bytes.count)
            bytes.append(contentsOf: chunk.prefix(count))
        }
    }

    private static func writeFile(_ name: String, bytes: Data, directoryFD: Int32) throws {
        let fd = openat(directoryFD, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw ioError() }
        defer { close(fd) }
        guard fchmod(fd, 0o600) == 0 else { throw ioError() }
        try bytes.withUnsafeBytes { (buffer: UnsafeRawBufferPointer) in
            guard let base = buffer.baseAddress else { return }
            var offset = 0
            while offset < buffer.count {
                let count = write(fd, base.advanced(by: offset), buffer.count - offset)
                if count < 0 && errno == EINTR { continue }
                guard count > 0 else { throw ioError() }
                offset += count
            }
        }
    }

    private struct Entry {
        let name: String
        let nameRange: Range<Int>
        let localOffset: Int
        let flags: Int
        let method: Int
        let crc: Int
        let compressedSize: Int
        let size: Int
        let kind: BroadcastLayeredRigPackageContract.EntryKind
        var payloadOffset = 0
    }

    private struct Directory {
        let bytes: [UInt8]

        func parse(shouldContinue: () -> Bool) throws -> ([String: Entry], String?) {
            let end = try endRecord()
            try requireZip(u32(end + 4) == 0)
            let count = u16(end + 10)
            try requireZip(count != 0xffff && u16(end + 8) == count)
            let names = Set(BroadcastLayeredRigPackageDigest.fileNames)
            guard count <= names.count else { throw StagingError(code: "E_FS_UNEXPECTED_ENTRY") }
            let start = u32(end + 16)
            try requireZip(start <= end && u32(end + 12) == end - start)
            var cursor = start
            var wrapper: String?
            var entries: [Entry] = []
            for _ in 0..<count {
                try checkActive(shouldContinue)
                try requireZip(end - cursor >= 46 && u32(cursor) == 0x02014b50 && u16(cursor + 34) == 0)
                let flags = u16(cursor + 8)
                let method = u16(cursor + 10)
                try requireZip(method == 0 || method == 8)
                let allowed = method == 8 ? 0x080e : 0x0808
                try requireZip(flags & ~allowed == 0)

                let nameOffset = cursor + 46
                let nameEnd = nameOffset + u16(cursor + 28)
                let extraEnd = nameEnd + u16(cursor + 30)
                let next = extraEnd + u16(cursor + 32)
                try requireZip(next <= end)
                try validateExtra(nameEnd..<extraEnd)
                let nameRange = nameOffset..<nameEnd
                let (prefix, name) = try path(String(decoding: bytes[nameRange], as: UTF8.self))
                if entries.isEmpty { wrapper = prefix }
                guard prefix == wrapper else { throw StagingError(code: "E_FS_PATH_ESCAPE") }
                let localOffset = u32(cursor + 42)
                let compressedSize = u32(cursor + 20)
                let size = u32(cursor + 24)
                try requireZip(localOffset <= start && compressedSize <= start && size != 0xffffffff)
                entries.append(Entry(
                    name: name, nameRange: nameRange, localOffset: localOffset,
                    flags: flags, method: method, crc: u32(cursor + 16), compressedSize: compressedSize, size: size,
                    kind: entryKind(host: u16(cursor + 4) >> 8, attributes: u32(cursor + 38))
                ))
                cursor = next
            }
            try requireZip(cursor == end)
            entries.sort { $0.localOffset < $1.localOffset }
            try requireZip((entries.first?.localOffset ?? start) == 0)
            for index in entries.indices {
                try checkActive(shouldContinue)
                let next = index + 1
                let localEnd = next < entries.count ? entries[next].localOffset : start
                entries[index].payloadOffset = try localPayloadOffset(entries[index], end: localEnd)
            }

            let found = Set(entries.map(\.name))
            guard found.count == entries.count && found.isSubset(of: names) else {
                throw StagingError(code: "E_FS_UNEXPECTED_ENTRY")
            }
            guard !entries.contains(where: { $0.kind == .symlink }) else { throw StagingError(code: "E_FS_SYMLINK") }
            guard entries.allSatisfy({ $0.kind == .file }) else { throw StagingError(code: "E_FS_NOT_REGULAR") }
            guard found.contains("rig.json") else { throw StagingError(code: "E_FS_MISSING_RIG_JSON") }
            guard found == names else { throw StagingError(code: "E_FS_MISSING_TEXTURE") }
            return (Dictionary(uniqueKeysWithValues: entries.map { ($0.name, $0) }), wrapper)
        }

        private func endRecord() throws -> Int {
            guard bytes.count >= 22 else { throw StagingError(code: invalid) }
            let last = bytes.count - 22
            for offset in stride(from: last, through: max(0, last - 0xffff), by: -1) {
                if u32(offset) == 0x06054b50 && u16(offset + 20) == last - offset { return offset }
            }
            throw StagingError(code: invalid)
        }

        private func localPayloadOffset(_ entry: Entry, end: Int) throws -> Int {
            let start = entry.localOffset
            try requireZip(end - start >= 30 && u32(start) == 0x04034b50)
            try requireZip(u16(start + 6) == entry.flags && u16(start + 8) == entry.method)
            let nameStart = start + 30
            let nameEnd = nameStart + u16(start + 26)
            let dataStart = nameEnd + u16(start + 28)
            try requireZip(dataStart <= end && bytes[nameStart..<nameEnd].elementsEqual(bytes[entry.nameRange]))
            try validateExtra(nameEnd..<dataStart)
            try requireZip(entry.compressedSize <= end - dataStart)
            let dataEnd = dataStart + entry.compressedSize
            let hasDescriptor = entry.flags & 8 != 0
            for (offset, expected) in [(14, entry.crc), (18, entry.compressedSize), (22, entry.size)] {
                let value = u32(start + offset)
                try requireZip(value == expected || (hasDescriptor && value == 0))
            }
            if !hasDescriptor {
                try requireZip(dataEnd == end)
                return dataStart
            }

            let descriptor: Int
            switch end - dataEnd {
            case 12:
                descriptor = dataEnd
            case 16:
                try requireZip(u32(dataEnd) == 0x08074b50)
                descriptor = dataEnd + 4
            default:
                throw StagingError(code: invalid)
            }
            try requireZip(u32(descriptor) == entry.crc && u32(descriptor + 4) == entry.compressedSize &&
                u32(descriptor + 8) == entry.size)
            return dataStart
        }

        private func validateExtra(_ range: Range<Int>) throws {
            var offset = range.lowerBound
            while offset < range.upperBound {
                try requireZip(range.upperBound - offset >= 4 && u16(offset) != 1) // ZIP64 extra field
                offset += 4 + u16(offset + 2)
                try requireZip(offset <= range.upperBound)
            }
        }

        private func u16(_ offset: Int) -> Int {
            Int(bytes[offset]) | (Int(bytes[offset + 1]) << 8)
        }

        private func u32(_ offset: Int) -> Int {
            u16(offset) | (u16(offset + 2) << 16)
        }
    }

    private static func path(_ raw: String) throws -> (String?, String) {
        let parts = raw.utf8.split(separator: 47, maxSplits: 2, omittingEmptySubsequences: false)
            .map { String(decoding: $0, as: UTF8.self) }
        guard !raw.utf8.contains(where: { $0 == 0 || $0 == 92 || $0 == 58 }),
              !parts.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." || $0 == "__MACOSX" }),
              parts.count <= 2, let name = parts.last else {
            throw StagingError(code: "E_FS_PATH_ESCAPE")
        }
        if parts.count == 1 { return (nil, name) }
        let prefix = parts[0]
        guard prefix.utf8.count == 68, prefix.hasPrefix("rig-"),
              prefix.utf8.dropFirst(4).allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else {
            throw StagingError(code: "E_FS_PATH_ESCAPE")
        }
        return (prefix, name)
    }

    private static func entryKind(host: Int, attributes: Int) -> BroadcastLayeredRigPackageContract.EntryKind {
        let unixType = host == 3 || host == 19 ? (attributes >> 16) & 0xf000 : 0
        if unixType == 0xa000 { return .symlink }
        if attributes & 0x10 != 0 || (unixType != 0 && unixType != 0x8000) { return .other }
        return .file
    }

    private static func unpack(
        _ archive: [UInt8], entry: Entry, pngBytes: Int, shouldContinue: () -> Bool
    ) throws -> Data {
        let json = entry.name == "rig.json"
        let limit = json ? 262_144 : 524_288
        var output = Data()
        var crc = crc32(0, nil, 0)
        func remaining() -> Int {
            let file = limit - output.count
            return json ? file : min(file, 2_097_152 - pngBytes - output.count)
        }
        func append(_ bytes: UnsafePointer<UInt8>, count: Int) throws {
            guard output.count + count <= limit else {
                throw StagingError(code: json ? "E_JSON_TOO_LARGE" : "E_PNG_TOO_LARGE")
            }
            guard count <= remaining() else { throw StagingError(code: "E_PNG_TOTAL_TOO_LARGE") }
            crc = crc32(crc, bytes, uInt(count))
            output.append(bytes, count: count)
        }

        try archive.withUnsafeBufferPointer { bytes in
            let payload = bytes.baseAddress!.advanced(by: entry.payloadOffset)
            if entry.method == 0 {
                var offset = 0
                while offset < entry.compressedSize {
                    try checkActive(shouldContinue)
                    let count = min(chunkSize, remaining() + 1, entry.compressedSize - offset)
                    try append(payload.advanced(by: offset), count: count)
                    offset += count
                }
                return
            }

            var stream = z_stream()
            try requireZip(inflateInit2_(&stream, -MAX_WBITS, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK)
            defer { inflateEnd(&stream) }
            var supplied = 0
            var buffer = [UInt8](repeating: 0, count: chunkSize)
            var status: Int32
            repeat {
                try checkActive(shouldContinue)
                if stream.avail_in == 0 && supplied < entry.compressedSize {
                    let count = min(chunkSize, entry.compressedSize - supplied)
                    stream.next_in = UnsafeMutablePointer(mutating: payload.advanced(by: supplied))
                    stream.avail_in = uInt(count)
                    supplied += count
                }
                let inputBefore = stream.avail_in
                let capacity = min(chunkSize, remaining() + 1)
                status = try buffer.withUnsafeMutableBufferPointer { chunk in
                    stream.next_out = chunk.baseAddress
                    stream.avail_out = uInt(capacity)
                    let result = inflate(&stream, Z_NO_FLUSH)
                    let count = capacity - Int(stream.avail_out)
                    let progressed = count > 0 || stream.avail_in < inputBefore
                    try requireZip(result == Z_STREAM_END || (result == Z_OK && progressed))
                    try append(chunk.baseAddress!, count: count)
                    return result
                }
            } while status != Z_STREAM_END
            try requireZip(stream.avail_in == 0 && supplied == entry.compressedSize)
        }

        try requireZip(output.count == entry.size && Int(crc) == entry.crc)
        return output
    }

    private static func requireZip(_ condition: @autoclosure () -> Bool) throws {
        guard condition() else { throw StagingError(code: invalid) }
    }

    private static func checkActive(_ shouldContinue: () -> Bool) throws {
        guard shouldContinue() else { throw StagingError(code: LiveCasterLayeredRigPackageStaging.cancelledCode) }
    }

    private static func ioError() -> StagingError {
        StagingError(code: LiveCasterLayeredRigPackageStaging.ioCode)
    }
}
