import Foundation

enum BroadcastLayeredRigPackageContract {
    static let errorCodes = [
        "E_FS_ROOT_INVALID",
        "E_FS_PATH_ESCAPE",
        "E_FS_UNEXPECTED_ENTRY",
        "E_FS_SYMLINK",
        "E_FS_NOT_REGULAR",
        "E_FS_MISSING_RIG_JSON",
        "E_FS_MISSING_TEXTURE",
        "E_JSON_TOO_LARGE",
        "E_PNG_TOO_LARGE",
        "E_PNG_TOTAL_TOO_LARGE",
        "E_JSON_ENCODING",
        "E_JSON_SYNTAX",
        "E_JSON_DEPTH",
        "E_JSON_DUPLICATE_KEY",
        "E_JSON_NUMBER_RANGE",
        "E_SCHEMA_VERSION",
        "E_SCHEMA_UNKNOWN_KEY",
        "E_SCHEMA_MISSING_KEY",
        "E_SCHEMA_TYPE",
        "E_CANVAS_SIZE",
        "E_ANCHOR_RANGE",
        "E_ANCHOR_NECK_FACE",
        "E_ANCHOR_LASH_DROP",
        "E_DRAW_ORDER",
        "E_LAYER_SET",
        "E_LAYER_SIDE",
        "E_LAYER_TEXTURE",
        "E_LAYER_SOURCE",
        "E_RECT_SIZE",
        "E_RECT_BOUNDS",
        "E_TEXELS_TOTAL",
        "E_LAYER_HEAD_WEIGHT",
        "E_LAYER_DEPTH",
        "E_VERTEX_COUNT",
        "E_VERTEX_TOTAL",
        "E_VERTEX_RANGE",
        "E_TRIANGLE_COUNT",
        "E_TRIANGLE_TOTAL",
        "E_TRIANGLE_INDEX",
        "E_TRIANGLE_DEGENERATE",
        "E_PNG_HEADER",
        "E_PNG_IHDR_MISMATCH"
    ]

    static let layerIds = [
        "back-hair", "legwear", "objects", "bottomwear",
        "topwear", "neck", "handwear", "ears",
        "face", "nose", "mouth", "eyewhite-L",
        "eyewhite-R", "irides-L", "irides-R", "eyebrow-L",
        "eyebrow-R", "eyelash-L", "eyelash-R", "front-hair"
    ]

    enum EntryKind: String { case file, symlink, directory, other }

    struct Entry {
        let name: String
        let kind: EntryKind
        let byteLength: Int64
        let head: Data
    }

    struct Snapshot {
        let entries: [Entry]
        let rigJson: Data?
    }

    struct ValidationResult: Equatable {
        let ok: Bool
        let code: String?
    }

    private static let rigName = "rig.json"
    private static let jsonLimit = 262_144
    private static let names = Set(([rigName] + layerIds.map(textureName)).map { Array($0.utf8) })
    private static let ids = Set(layerIds.map { Array($0.utf8) })
    private static let pngPrefix: [UInt8] = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]

    private static func textureName(_ id: String) -> String { id + ".png" }
    private static func fail(_ code: String) -> ValidationResult { ValidationResult(ok: false, code: code) }

    private typealias JSONObject = [[UInt8]: JSON]

    private enum JSON {
        case object(JSONObject)
        case array([JSON])
        case string(String)
        case number(Double)
        case boolean
        case null

        var str: String? {
            if case .string(let value) = self { return value }
            return nil
        }

        var num: Double? {
            if case .number(let value) = self { return value }
            return nil
        }

        var int: Int? {
            guard let value = num, abs(value) <= 2_147_483_647 else { return nil }
            return Int(exactly: value)
        }

        var items: [JSON]? {
            if case .array(let value) = self { return value }
            return nil
        }
    }

    private enum ScanError: String, Error {
        case syntax = "E_JSON_SYNTAX"
        case depth = "E_JSON_DEPTH"
        case duplicate = "E_JSON_DUPLICATE_KEY"
        case numberRange = "E_JSON_NUMBER_RANGE"
    }

    private struct Scanner {
        private enum State { case first, key, colon, value, after }

        private final class Frame {
            let object: Bool
            var members: JSONObject = [:]
            var items: [JSON] = []
            var state = State.first
            var key: [UInt8] = []

            init(object: Bool) { self.object = object }

            var json: JSON { object ? .object(members) : .array(items) }

            func append(_ value: JSON) {
                if object {
                    members[key] = value
                } else {
                    items.append(value)
                }
            }
        }

        private let text: [UInt16]
        private var pos = 0
        private var stack: [Frame] = []
        private var current: UInt16 { pos < text.count ? text[pos] : .max }

        init(_ text: String) { self.text = Array(text.utf16) }

        mutating func parse() throws -> JSON {
            whitespace()
            var root = try value()
            while let frame = stack.last {
                whitespace()
                let end: UInt16 = frame.object ? 125 : 93
                if (frame.state == .first || frame.state == .after) && consume(end) {
                    stack.removeLast()
                    if let parent = stack.last {
                        parent.append(frame.json)
                        parent.state = .after
                    } else {
                        root = frame.json
                    }
                    continue
                }
                switch frame.state {
                case .first, .key:
                    if frame.object {
                        guard consume(34) else { throw ScanError.syntax }
                        // Swift String equality is canonical. Compare exact decoded bytes.
                        frame.key = Array(try string().utf8)
                        guard frame.members[frame.key] == nil else { throw ScanError.duplicate }
                        frame.state = .colon
                        continue
                    }
                    fallthrough
                case .value:
                    if let child = try value() {
                        frame.append(child)
                        frame.state = .after
                    }
                case .colon:
                    guard consume(58) else { throw ScanError.syntax }
                    frame.state = .value
                case .after:
                    guard consume(44) else { throw ScanError.syntax }
                    frame.state = frame.object ? .key : .value
                }
            }
            whitespace()
            guard pos == text.count, let root else { throw ScanError.syntax }
            return root
        }

        private mutating func consume(_ unit: UInt16) -> Bool {
            guard current == unit else { return false }
            pos += 1
            return true
        }

        private mutating func whitespace() {
            while current == 32 || current == 9 || current == 10 || current == 13 { pos += 1 }
        }

        // A container is attached to its parent only when its closing delimiter is consumed.
        private mutating func value() throws -> JSON? {
            switch current {
            case 123, 91:
                guard stack.count < 8 else { throw ScanError.depth }
                stack.append(Frame(object: current == 123))
                pos += 1
                return nil
            case 34:
                pos += 1
                return .string(try string())
            case 110: try literal("null"); return .null
            case 116: try literal("true"); return .boolean
            case 102: try literal("false"); return .boolean
            default: return .number(try number())
            }
        }

        private mutating func literal(_ word: String) throws {
            for unit in word.utf16 {
                guard consume(unit) else { throw ScanError.syntax }
            }
        }

        private mutating func string() throws -> String {
            var units: [UInt16] = []
            while pos < text.count {
                let unit = text[pos]
                pos += 1
                if unit == 34 { return String(decoding: units, as: UTF16.self) }
                guard unit >= 32 else { throw ScanError.syntax }
                if unit != 92 {
                    units.append(unit)
                    continue
                }
                let escape = current
                guard pos < text.count else { throw ScanError.syntax }
                pos += 1
                switch escape {
                case 34, 47, 92: units.append(escape)
                case 98: units.append(8)
                case 102: units.append(12)
                case 110: units.append(10)
                case 114: units.append(13)
                case 116: units.append(9)
                case 117:
                    let first = try hexUnit()
                    units.append(first)
                    if (0xd800...0xdbff).contains(first) {
                        guard consume(92), consume(117) else { throw ScanError.syntax }
                        let second = try hexUnit()
                        guard (0xdc00...0xdfff).contains(second) else { throw ScanError.syntax }
                        units.append(second)
                    } else if (0xdc00...0xdfff).contains(first) {
                        throw ScanError.syntax
                    }
                default: throw ScanError.syntax
                }
            }
            throw ScanError.syntax
        }

        private mutating func hexUnit() throws -> UInt16 {
            var value: UInt16 = 0
            for _ in 0..<4 {
                let digit: UInt16
                switch current {
                case 48...57: digit = current - 48
                case 65...70: digit = current - 55
                case 97...102: digit = current - 87
                default: throw ScanError.syntax
                }
                value = value * 16 + digit
                pos += 1
            }
            return value
        }

        private mutating func digits() throws {
            let start = pos
            while (48...57).contains(current) { pos += 1 }
            guard pos > start else { throw ScanError.syntax }
        }

        private mutating func number() throws -> Double {
            let start = pos
            _ = consume(45)
            if !consume(48) { try digits() }
            if consume(46) { try digits() }
            if consume(101) || consume(69) {
                if !consume(43) { _ = consume(45) }
                try digits()
            }
            guard let value = Double(String(decoding: text[start..<pos], as: UTF16.self)), value.isFinite else {
                throw ScanError.numberRange
            }
            return value
        }
    }

    private struct Eye {
        let lashLine: [Double]
        let lashDrop: Double
    }

    private struct Rect {
        let x: Int
        let y: Int
        let width: Int
        let height: Int
    }

    private struct Layer {
        let id: String
        let source: String
        let side: String?
        let texture: String
        let rect: Rect
        let headWeight: Double
        let depth: Double
        let vertices: [Double]
        let triangles: [Int]
    }

    private struct Rig {
        let width: Int
        let height: Int
        let face: [Double]
        let neck: [Double]
        let mouth: [Double]
        let eyes: [Eye]
        let drawOrder: [String]
        let layers: [Layer]
    }

    private struct Schema {
        private var unknown = false
        private var missing = false

        private func field(_ object: JSONObject?, _ key: String) -> JSON? {
            object?[Array(key.utf8)]
        }

        private mutating func object(_ value: JSON?, _ keys: [String]) -> JSONObject? {
            guard case .object(let fields)? = value else { return nil }
            let expected = Set(keys.map { Array($0.utf8) })
            if fields.keys.contains(where: { !expected.contains($0) }) { unknown = true }
            if expected.contains(where: { fields[$0] == nil }) { missing = true }
            return fields
        }

        private func point(_ value: JSON?) -> [Double]? {
            guard let coordinates = value?.items, coordinates.count == 2 else { return nil }
            return array(value, using: \.num)
        }

        private func array<T>(_ value: JSON?, using key: KeyPath<JSON, T?>) -> [T]? {
            guard let items = value?.items else { return nil }
            let result = items.compactMap { $0[keyPath: key] }
            return result.count == items.count ? result : nil
        }

        private mutating func eye(_ value: JSON?) -> Eye? {
            let fields = object(value, ["lashLine", "lashDrop"])
            guard let line = point(field(fields, "lashLine")), let drop = field(fields, "lashDrop")?.num else { return nil }
            return Eye(lashLine: line, lashDrop: drop)
        }

        private mutating func rect(_ value: JSON?) -> Rect? {
            let fields = object(value, ["x", "y", "width", "height"])
            guard let x = field(fields, "x")?.int, let y = field(fields, "y")?.int,
                  let width = field(fields, "width")?.int, let height = field(fields, "height")?.int else { return nil }
            return Rect(x: x, y: y, width: width, height: height)
        }

        private mutating func layer(_ value: JSON) -> Layer? {
            let fields = object(value, ["id", "source", "side", "texture", "rect", "headWeight", "depth", "vertices", "triangles"])
            let bounds = rect(field(fields, "rect"))
            let side: String?
            switch field(fields, "side") {
            case .null?: side = nil
            case .string(let value)?: side = value
            default: return nil
            }
            guard let bounds, let id = field(fields, "id")?.str, let source = field(fields, "source")?.str,
                  let texture = field(fields, "texture")?.str, let weight = field(fields, "headWeight")?.num,
                  let depth = field(fields, "depth")?.num, let vertices = array(field(fields, "vertices"), using: \.num),
                  let triangles = array(field(fields, "triangles"), using: \.int) else { return nil }
            return Layer(id: id, source: source, side: side, texture: texture, rect: bounds,
                         headWeight: weight, depth: depth, vertices: vertices, triangles: triangles)
        }

        mutating func read(_ value: JSON) -> (rig: Rig?, error: String?) {
            guard case .object(let root) = value else { return (nil, "E_SCHEMA_TYPE") }
            guard field(root, "schemaVersion")?.num == 1 else { return (nil, "E_SCHEMA_VERSION") }
            _ = object(value, ["schemaVersion", "width", "height", "anchors", "drawOrder", "layers"])
            let anchors = object(field(root, "anchors"), ["face", "neck", "mouth", "eyes"])
            let eyes = object(field(anchors, "eyes"), ["L", "R"])
            let left = eye(field(eyes, "L"))
            let right = eye(field(eyes, "R"))
            let rawLayers = field(root, "layers")?.items
            let layers = rawLayers?.compactMap { layer($0) }

            if unknown { return (nil, "E_SCHEMA_UNKNOWN_KEY") }
            if missing { return (nil, "E_SCHEMA_MISSING_KEY") }
            guard let left, let right, let width = field(root, "width")?.int, let height = field(root, "height")?.int,
                  let face = point(field(anchors, "face")), let neck = point(field(anchors, "neck")),
                  let mouth = point(field(anchors, "mouth")), let drawOrder = array(field(root, "drawOrder"), using: \.str),
                  let layers, layers.count == rawLayers?.count else { return (nil, "E_SCHEMA_TYPE") }
            return (Rig(width: width, height: height, face: face, neck: neck, mouth: mouth,
                        eyes: [left, right], drawOrder: drawOrder, layers: layers), nil)
        }
    }

    private static func permutation(_ values: [String]) -> Bool {
        values.count == ids.count && Set(values.map { Array($0.utf8) }) == ids
    }

    private static func degenerate(_ layer: Layer) -> Bool {
        let vertices = layer.vertices
        for i in stride(from: 0, to: layer.triangles.count, by: 3) {
            let a = layer.triangles[i] * 2
            let b = layer.triangles[i + 1] * 2
            let c = layer.triangles[i + 2] * 2
            if a == b || b == c || a == c { return true }
            let ax = vertices[a], ay = vertices[a + 1]
            // Separate binary64 products, with ordinary subtraction (no addingProduct).
            let left = (vertices[b] - ax) * (vertices[c + 1] - ay)
            let right = (vertices[b + 1] - ay) * (vertices[c] - ax)
            if left - right == 0 { return true }
        }
        return false
    }

    private static func expectedSide(_ id: String) -> String? {
        if id.hasSuffix("-L") { return "L" }
        if id.hasSuffix("-R") { return "R" }
        return nil
    }

    private static func semantics(_ rig: Rig) -> String? {
        let layers = rig.layers
        if rig.width != 768 || rig.height != 768 { return "E_CANVAS_SIZE" }
        let points = [rig.face, rig.neck, rig.mouth] + rig.eyes.map(\.lashLine)
        if points.contains(where: { $0.contains { !(0...768).contains($0) } }) { return "E_ANCHOR_RANGE" }
        if rig.neck[1] - rig.face[1] < 16 { return "E_ANCHOR_NECK_FACE" }
        if rig.eyes.contains(where: { !(0...768).contains($0.lashDrop) }) { return "E_ANCHOR_LASH_DROP" }
        if !permutation(rig.drawOrder) { return "E_DRAW_ORDER" }
        if !permutation(layers.map(\.id)) { return "E_LAYER_SET" }
        if layers.contains(where: { $0.side.map { Array($0.utf8) } != expectedSide($0.id).map { Array($0.utf8) } }) { return "E_LAYER_SIDE" }
        if layers.contains(where: { !$0.texture.utf8.elementsEqual(textureName($0.id).utf8) }) { return "E_LAYER_TEXTURE" }
        if layers.contains(where: { !(1...64).contains($0.source.utf8.count) || $0.source.utf8.contains { $0 < 32 || $0 == 127 } }) { return "E_LAYER_SOURCE" }
        let rects = layers.map(\.rect)
        if rects.contains(where: { !(1...512).contains($0.width) || !(1...512).contains($0.height) }) { return "E_RECT_SIZE" }
        if rects.contains(where: { $0.x < 0 || $0.y < 0 || Int64($0.x) + Int64($0.width) > 768 || Int64($0.y) + Int64($0.height) > 768 }) { return "E_RECT_BOUNDS" }
        if rects.reduce(Int64(0), { $0 + Int64($1.width) * Int64($1.height) }) > 1_048_576 { return "E_TEXELS_TOTAL" }
        if layers.contains(where: { !(0...1).contains($0.headWeight) }) { return "E_LAYER_HEAD_WEIGHT" }
        if layers.contains(where: { !(0...1).contains($0.depth) }) { return "E_LAYER_DEPTH" }
        if layers.contains(where: { $0.vertices.count % 2 != 0 || !(6...4096).contains($0.vertices.count) }) { return "E_VERTEX_COUNT" }
        if layers.reduce(0, { $0 + $1.vertices.count }) > 8192 * 2 { return "E_VERTEX_TOTAL" }
        if layers.contains(where: { $0.vertices.contains { !(0...768).contains($0) } }) { return "E_VERTEX_RANGE" }
        if layers.contains(where: { $0.triangles.count % 3 != 0 || !(3...6144).contains($0.triangles.count) }) { return "E_TRIANGLE_COUNT" }
        if layers.reduce(0, { $0 + $1.triangles.count }) > 8192 * 3 { return "E_TRIANGLE_TOTAL" }
        if layers.contains(where: { layer in layer.triangles.contains { $0 < 0 || $0 >= layer.vertices.count / 2 } }) { return "E_TRIANGLE_INDEX" }
        if layers.contains(where: degenerate) { return "E_TRIANGLE_DEGENERATE" }
        return nil
    }

    private static func unsafeName(_ name: String) -> Bool {
        let bytes = Array(name.utf8)
        return bytes.isEmpty || bytes == [46] || bytes == [46, 46] || bytes.contains { $0 == 0 || $0 == 47 || $0 == 92 }
    }

    private static func entriesError(_ entries: [Entry]) -> String? {
        if entries.contains(where: { unsafeName($0.name) }) { return "E_FS_PATH_ESCAPE" }
        let found = Set(entries.map { Array($0.name.utf8) })
        if found.count != entries.count || !found.isSubset(of: names) { return "E_FS_UNEXPECTED_ENTRY" }
        if entries.contains(where: { $0.kind == .symlink }) { return "E_FS_SYMLINK" }
        if entries.contains(where: { $0.kind != .file }) { return "E_FS_NOT_REGULAR" }
        if !found.contains(Array(rigName.utf8)) { return "E_FS_MISSING_RIG_JSON" }
        if found.count != names.count { return "E_FS_MISSING_TEXTURE" }
        return nil
    }

    private static func sizeError(_ entries: [Entry]) -> String? {
        let pngs = entries.filter { $0.name != rigName }
        if entries.contains(where: { $0.name == rigName && $0.byteLength > jsonLimit }) { return "E_JSON_TOO_LARGE" }
        if pngs.contains(where: { $0.byteLength > 524_288 }) { return "E_PNG_TOO_LARGE" }
        var remaining: Int64 = 2_097_152
        for png in pngs {
            remaining -= max(0, png.byteLength)
            if remaining < 0 { return "E_PNG_TOTAL_TOO_LARGE" }
        }
        return nil
    }

    private static func uint32(_ bytes: [UInt8], _ offset: Int) -> UInt32 {
        bytes[offset..<(offset + 4)].reduce(0) { ($0 << 8) | UInt32($1) }
    }

    static func validate(_ snapshot: Snapshot) -> ValidationResult {
        if let error = entriesError(snapshot.entries) ?? sizeError(snapshot.entries) { return fail(error) }
        guard let bytes = snapshot.rigJson else { return fail("E_FS_MISSING_RIG_JSON") }
        guard !bytes.starts(with: [0xef, 0xbb, 0xbf]), let decoded = String(data: bytes, encoding: .utf8) else {
            return fail("E_JSON_ENCODING")
        }
        var scanner = Scanner(decoded)
        let value: JSON
        do { value = try scanner.parse() }
        catch let error as ScanError { return fail(error.rawValue) }
        catch { return fail("E_JSON_SYNTAX") }

        var schema = Schema()
        let structure = schema.read(value)
        guard let rig = structure.rig else { return fail(structure.error ?? "E_SCHEMA_TYPE") }
        if let error = semantics(rig) { return fail(error) }

        let pngs = snapshot.entries.filter { $0.name != rigName }
        if pngs.contains(where: { $0.head.count < 33 || !$0.head.starts(with: pngPrefix) }) { return fail("E_PNG_HEADER") }
        let heads = Dictionary(uniqueKeysWithValues: pngs.map { ($0.name, Array($0.head.prefix(33))) })
        for layer in rig.layers {
            guard let head = heads[layer.texture] else { return fail("E_PNG_HEADER") }
            if uint32(head, 16) != UInt32(layer.rect.width) || uint32(head, 20) != UInt32(layer.rect.height) {
                return fail("E_PNG_IHDR_MISMATCH")
            }
        }
        return ValidationResult(ok: true, code: nil)
    }

    private static func kind(_ info: stat) -> EntryKind {
        switch info.st_mode & mode_t(S_IFMT) {
        case mode_t(S_IFREG): return .file
        case mode_t(S_IFLNK): return .symlink
        case mode_t(S_IFDIR): return .directory
        default: return .other
        }
    }

    private static func sameFile(_ left: stat, _ right: stat) -> Bool {
        left.st_dev == right.st_dev && left.st_ino == right.st_ino && left.st_size == right.st_size
    }

    static func validateDirectory(atPath path: String) -> ValidationResult {
        guard !path.isEmpty, !path.utf8.contains(0) else { return fail("E_FS_ROOT_INVALID") }
        var root = path
        while root.utf8.count > 1 && root.hasSuffix("/") { root.removeLast() }
        var original = stat()
        guard lstat(root, &original) == 0, kind(original) == .directory else { return fail("E_FS_ROOT_INVALID") }
        let fd = open(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return fail("E_FS_ROOT_INVALID") }
        var opened = stat()
        guard fstat(fd, &opened) == 0, kind(opened) == .directory, sameFile(original, opened), let directory = fdopendir(fd) else {
            close(fd)
            return fail("E_FS_ROOT_INVALID")
        }
        defer { closedir(directory) }

        var entries: [Entry] = []
        var stats: [String: stat] = [:]
        var unexpected = false
        while true {
            errno = 0
            guard let row = readdir(directory) else {
                if errno != 0 { return fail("E_FS_ROOT_INVALID") }
                break
            }
            let name = withUnsafeBytes(of: row.pointee.d_name) { bytes in
                String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
            }
            if name == "." || name == ".." { continue }
            if unsafeName(name) { return fail("E_FS_PATH_ESCAPE") }
            if !names.contains(Array(name.utf8)) {
                unexpected = true
                continue
            }
            var info = stat()
            let found = fstatat(fd, name, &info, AT_SYMLINK_NOFOLLOW) == 0
            if found { stats[name] = info }
            entries.append(Entry(name: name, kind: found ? kind(info) : .other,
                                 byteLength: found ? Int64(info.st_size) : 0, head: Data()))
        }
        if unexpected { return fail("E_FS_UNEXPECTED_ENTRY") }
        if let error = entriesError(entries) { return fail(error) }

        let sizeViolation = sizeError(entries)
        var rigJson: Data?
        for index in entries.indices {
            let entry = entries[index]
            let count = entry.name == rigName ? Int(min(Int64(jsonLimit), entry.byteLength)) : Int(min(33, entry.byteLength))
            guard let info = stats[entry.name],
                  let data = readEntry(at: fd, name: entry.name, expected: info, count: sizeViolation == nil ? count : 0) else {
                return fail("E_FS_NOT_REGULAR")
            }
            if entry.name == rigName {
                if sizeViolation == nil { rigJson = data }
            } else {
                entries[index] = Entry(name: entry.name, kind: .file, byteLength: entry.byteLength, head: data)
            }
        }
        return validate(Snapshot(entries: entries, rigJson: rigJson))
    }

    private static func readEntry(at directory: Int32, name: String, expected: stat, count: Int) -> Data? {
        // A regular entry can be replaced by a FIFO after enumeration.
        let fd = openat(directory, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, kind(info) == .file, sameFile(expected, info), count >= 0 else { return nil }

        var bytes = Data(count: count)
        var offset = 0
        while offset < count {
            let length = bytes.withUnsafeMutableBytes { buffer -> Int in
                guard let base = buffer.baseAddress else { return -1 }
                return read(fd, base.advanced(by: offset), count - offset)
            }
            if length < 0 && errno == EINTR { continue }
            guard length > 0 else { return nil }
            offset += length
        }
        guard fstat(fd, &info) == 0, kind(info) == .file, sameFile(expected, info) else { return nil }
        return bytes
    }
}
