package com.mobilelivecaster.streaming

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.SeekableByteChannel
import java.nio.charset.CharacterCodingException
import java.nio.file.DirectoryStream
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.SecureDirectoryStream
import java.nio.file.StandardOpenOption.READ
import java.nio.file.attribute.BasicFileAttributeView
import java.nio.file.attribute.BasicFileAttributes
import java.util.Collections

val LAYERED_RIG_ERROR_CODES: List<String> = Collections.unmodifiableList(listOf(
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
))

val LAYERED_RIG_LAYER_IDS: List<String> = Collections.unmodifiableList(listOf(
    "back-hair", "legwear", "objects", "bottomwear",
    "topwear", "neck", "handwear", "ears",
    "face", "nose", "mouth", "eyewhite-L",
    "eyewhite-R", "irides-L", "irides-R", "eyebrow-L",
    "eyebrow-R", "eyelash-L", "eyelash-R", "front-hair"
))

enum class LayeredRigEntryKind { FILE, SYMLINK, DIRECTORY, OTHER }

data class LayeredRigEntry(val name: String, val kind: LayeredRigEntryKind, val byteLength: Long, val head: ByteArray)
data class LayeredRigSnapshot(val entries: List<LayeredRigEntry>, val rigJson: ByteArray?)
data class LayeredRigValidationResult(val ok: Boolean, val code: String?)

object LayeredRigPackageContract {
    private const val RIG_NAME = "rig.json"
    private const val JSON_LIMIT = 262_144
    private val ids = LAYERED_RIG_LAYER_IDS.toSet()
    private val names = ids.mapTo(mutableSetOf(RIG_NAME), ::textureName)
    private val pngPrefix = intArrayOf(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82)

    private fun textureName(id: String) = "$id.png"
    private fun fail(code: String) = LayeredRigValidationResult(ok = false, code = code)

    private sealed interface Value {
        class Obj(val members: MutableMap<String, Value> = mutableMapOf()) : Value
        class Arr(val items: MutableList<Value> = mutableListOf()) : Value
        class Str(val value: String) : Value
        class Num(val value: Double) : Value
        object Bool : Value
        object Null : Value
    }

    private class ScanError(val code: String) : RuntimeException(null, null, false, false)

    private class Scanner(private val text: String) {
        private enum class State { FIRST, KEY, COLON, VALUE, AFTER }

        private class Frame(val container: Value) {
            var state = State.FIRST
            var key = ""
        }

        private var pos = 0
        private val stack = ArrayList<Frame>(8)
        private val current: Char get() = text.getOrElse(pos) { '\uFFFF' }

        fun parse(): Value {
            whitespace()
            val root = value()
            while (stack.isNotEmpty()) {
                whitespace()
                val frame = stack.last()
                when (val container = frame.container) {
                    is Value.Obj -> {
                        when (frame.state) {
                            State.FIRST, State.KEY -> {
                                if (frame.state == State.FIRST && consume('}')) {
                                    stack.removeAt(stack.lastIndex)
                                    continue
                                }
                                if (!consume('"')) syntax()
                                frame.key = string()
                                if (frame.key in container.members) throw ScanError("E_JSON_DUPLICATE_KEY")
                                frame.state = State.COLON
                            }
                            State.COLON -> {
                                if (!consume(':')) syntax()
                                frame.state = State.VALUE
                            }
                            State.VALUE -> {
                                container.members[frame.key] = value()
                                frame.state = State.AFTER
                            }
                            State.AFTER -> {
                                if (consume('}')) stack.removeAt(stack.lastIndex)
                                else if (consume(',')) frame.state = State.KEY
                                else syntax()
                            }
                        }
                    }
                    is Value.Arr -> {
                        if ((frame.state == State.FIRST || frame.state == State.AFTER) && consume(']')) {
                            stack.removeAt(stack.lastIndex)
                        } else if (frame.state == State.AFTER) {
                            if (!consume(',')) syntax()
                            frame.state = State.VALUE
                        } else {
                            container.items.add(value())
                            frame.state = State.AFTER
                        }
                    }
                    else -> syntax()
                }
            }
            whitespace()
            if (pos != text.length) syntax()
            return root
        }

        private fun syntax(): Nothing = throw ScanError("E_JSON_SYNTAX")

        private fun consume(unit: Char): Boolean {
            if (current != unit) return false
            pos++
            return true
        }

        private fun whitespace() {
            while (current == ' ' || current == '\t' || current == '\r' || current == '\n') pos++
        }

        private fun value(): Value = when (current) {
            '{' -> open(Value.Obj())
            '[' -> open(Value.Arr())
            '"' -> {
                pos++
                Value.Str(string())
            }
            'n' -> literal("null", Value.Null)
            't' -> literal("true", Value.Bool)
            'f' -> literal("false", Value.Bool)
            else -> Value.Num(number())
        }

        private fun open(container: Value): Value {
            if (stack.size == 8) throw ScanError("E_JSON_DEPTH")
            pos++
            stack.add(Frame(container))
            return container
        }

        private fun literal(word: String, value: Value): Value {
            if (!text.startsWith(word, pos)) syntax()
            pos += word.length
            return value
        }

        private fun string(): String {
            val out = StringBuilder()
            while (pos < text.length) {
                val unit = text[pos++]
                if (unit == '"') return out.toString()
                if (unit < ' ') syntax()
                if (unit != '\\') {
                    out.append(unit)
                    continue
                }
                if (pos == text.length) syntax()
                when (val escape = text[pos++]) {
                    '"', '/', '\\' -> out.append(escape)
                    'b' -> out.append('\b')
                    'f' -> out.append('\u000C')
                    'n' -> out.append('\n')
                    'r' -> out.append('\r')
                    't' -> out.append('\t')
                    'u' -> {
                        val first = hexUnit()
                        out.append(first)
                        if (Character.isHighSurrogate(first)) {
                            if (!consume('\\') || !consume('u')) syntax()
                            val second = hexUnit()
                            if (!Character.isLowSurrogate(second)) syntax()
                            out.append(second)
                        } else if (Character.isLowSurrogate(first)) {
                            syntax()
                        }
                    }
                    else -> syntax()
                }
            }
            syntax()
        }

        private fun hexUnit(): Char {
            var value = 0
            repeat(4) {
                val digit = when (val unit = current) {
                    in '0'..'9' -> unit - '0'
                    in 'A'..'F' -> unit - 'A' + 10
                    in 'a'..'f' -> unit - 'a' + 10
                    else -> syntax()
                }
                value = value * 16 + digit
                pos++
            }
            return value.toChar()
        }

        private fun digits() {
            val start = pos
            while (current in '0'..'9') pos++
            if (start == pos) syntax()
        }

        private fun number(): Double {
            val start = pos
            consume('-')
            if (!consume('0')) digits()
            if (consume('.')) digits()
            if (consume('e') || consume('E')) {
                if (!consume('+')) consume('-')
                digits()
            }
            val value = text.substring(start, pos).toDoubleOrNull()
            if (value == null || !value.isFinite()) throw ScanError("E_JSON_NUMBER_RANGE")
            return value
        }
    }

    private data class Eye(val lashLine: List<Double>, val lashDrop: Double)
    private data class Rect(val x: Int, val y: Int, val width: Int, val height: Int)
    private data class Layer(
        val id: String,
        val source: String,
        val side: String?,
        val texture: String,
        val rect: Rect,
        val headWeight: Double,
        val depth: Double,
        val vertices: List<Double>,
        val triangles: List<Int>,
    )
    private data class Rig(
        val width: Int,
        val height: Int,
        val face: List<Double>,
        val neck: List<Double>,
        val mouth: List<Double>,
        val eyes: List<Eye>,
        val drawOrder: List<String>,
        val layers: List<Layer>,
    )

    private class Schema {
        private var unknown = false
        private var missing = false

        private fun obj(value: Value?, vararg keys: String): Map<String, Value>? {
            val fields = (value as? Value.Obj)?.members ?: return null
            if (fields.keys.any { it !in keys }) unknown = true
            if (keys.any { it !in fields }) missing = true
            return fields
        }

        private fun num(value: Value?) = (value as? Value.Num)?.value
        private fun str(value: Value?) = (value as? Value.Str)?.value
        private fun int(value: Value?): Int? {
            val n = num(value) ?: return null
            if (n < -2_147_483_647 || n > 2_147_483_647) return null
            return n.toInt().takeIf { it.toDouble() == n }
        }

        private fun <T : Any> array(value: Value?, transform: (Value) -> T?): List<T>? {
            val items = (value as? Value.Arr)?.items ?: return null
            val result = items.mapNotNull(transform)
            return result.takeIf { it.size == items.size }
        }

        private fun point(value: Value?) = array(value, ::num)?.takeIf { it.size == 2 }

        private fun eye(value: Value?): Eye? {
            val eye = obj(value, "lashLine", "lashDrop") ?: return null
            return Eye(point(eye["lashLine"]) ?: return null, num(eye["lashDrop"]) ?: return null)
        }

        private fun rect(value: Value?): Rect? {
            val fields = obj(value, "x", "y", "width", "height") ?: return null
            return Rect(
                int(fields["x"]) ?: return null, int(fields["y"]) ?: return null,
                int(fields["width"]) ?: return null, int(fields["height"]) ?: return null,
            )
        }

        private fun layer(value: Value): Layer? {
            val fields = obj(value, "id", "source", "side", "texture", "rect", "headWeight", "depth", "vertices", "triangles")
                ?: return null
            val bounds = rect(fields["rect"]) ?: return null
            val side = when (val raw = fields["side"]) {
                Value.Null -> null
                is Value.Str -> raw.value
                else -> return null
            }
            return Layer(
                str(fields["id"]) ?: return null, str(fields["source"]) ?: return null, side,
                str(fields["texture"]) ?: return null, bounds, num(fields["headWeight"]) ?: return null,
                num(fields["depth"]) ?: return null, array(fields["vertices"], ::num) ?: return null,
                array(fields["triangles"], ::int) ?: return null,
            )
        }

        fun read(value: Value): Pair<Rig?, String?> {
            if (value !is Value.Obj) return null to "E_SCHEMA_TYPE"
            if (num(value.members["schemaVersion"]) != 1.0) return null to "E_SCHEMA_VERSION"
            val root = value.members
            obj(value, "schemaVersion", "width", "height", "anchors", "drawOrder", "layers")
            val anchors = obj(root["anchors"], "face", "neck", "mouth", "eyes")
            val eyes = obj(anchors?.get("eyes"), "L", "R")
            val left = eye(eyes?.get("L"))
            val right = eye(eyes?.get("R"))
            val layers = array(root["layers"], ::layer)

            if (unknown) return null to "E_SCHEMA_UNKNOWN_KEY"
            if (missing) return null to "E_SCHEMA_MISSING_KEY"
            val typeFailure = null to "E_SCHEMA_TYPE"
            val width = int(root["width"]) ?: return typeFailure
            val height = int(root["height"]) ?: return typeFailure
            val face = point(anchors?.get("face")) ?: return typeFailure
            val neck = point(anchors?.get("neck")) ?: return typeFailure
            val mouth = point(anchors?.get("mouth")) ?: return typeFailure
            val order = array(root["drawOrder"], ::str) ?: return typeFailure
            if (left == null || right == null || layers == null) return typeFailure
            return Rig(width, height, face, neck, mouth, listOf(left, right), order, layers) to null
        }
    }

    private fun permutation(values: List<String>) = values.size == ids.size && values.toSet() == ids

    private fun degenerate(layer: Layer): Boolean {
        val vertices = layer.vertices
        val triangles = layer.triangles
        for (i in triangles.indices step 3) {
            val a = triangles[i] * 2
            val b = triangles[i + 1] * 2
            val c = triangles[i + 2] * 2
            if (a == b || b == c || a == c) return true
            val ax = vertices[a]
            val ay = vertices[a + 1]
            // JVM multiplication and subtraction each round separately.
            val left = (vertices[b] - ax) * (vertices[c + 1] - ay)
            val right = (vertices[b + 1] - ay) * (vertices[c] - ax)
            if (left - right == 0.0) return true
        }
        return false
    }

    private fun expectedSide(id: String): String? = when {
        id.endsWith("-L") -> "L"
        id.endsWith("-R") -> "R"
        else -> null
    }

    private fun semantics(rig: Rig): String? {
        val layers = rig.layers
        if (rig.width != 768 || rig.height != 768) return "E_CANVAS_SIZE"
        val points = listOf(rig.face, rig.neck, rig.mouth) + rig.eyes.map { it.lashLine }
        if (points.any { pt -> pt.any { it !in 0.0..768.0 } }) return "E_ANCHOR_RANGE"
        if (rig.neck[1] - rig.face[1] < 16) return "E_ANCHOR_NECK_FACE"
        if (rig.eyes.any { it.lashDrop !in 0.0..768.0 }) return "E_ANCHOR_LASH_DROP"
        if (!permutation(rig.drawOrder)) return "E_DRAW_ORDER"
        if (!permutation(layers.map { it.id })) return "E_LAYER_SET"
        if (layers.any { it.side != expectedSide(it.id) }) return "E_LAYER_SIDE"
        if (layers.any { it.texture != textureName(it.id) }) return "E_LAYER_TEXTURE"
        if (layers.any { it.source.toByteArray(Charsets.UTF_8).size !in 1..64 || it.source.any { ch -> ch < ' ' || ch == '\u007F' } }) return "E_LAYER_SOURCE"
        val rects = layers.map { it.rect }
        if (rects.any { it.width !in 1..512 || it.height !in 1..512 }) return "E_RECT_SIZE"
        if (rects.any { it.x < 0 || it.y < 0 || it.x.toLong() + it.width > 768 || it.y.toLong() + it.height > 768 }) return "E_RECT_BOUNDS"
        if (rects.sumOf { it.width.toLong() * it.height } > 1_048_576) return "E_TEXELS_TOTAL"
        if (layers.any { it.headWeight !in 0.0..1.0 }) return "E_LAYER_HEAD_WEIGHT"
        if (layers.any { it.depth !in 0.0..1.0 }) return "E_LAYER_DEPTH"
        if (layers.any { it.vertices.size % 2 != 0 || it.vertices.size !in 6..4096 }) return "E_VERTEX_COUNT"
        if (layers.sumOf { it.vertices.size } > 8192 * 2) return "E_VERTEX_TOTAL"
        if (layers.any { layer -> layer.vertices.any { it !in 0.0..768.0 } }) return "E_VERTEX_RANGE"
        if (layers.any { it.triangles.size % 3 != 0 || it.triangles.size !in 3..6144 }) return "E_TRIANGLE_COUNT"
        if (layers.sumOf { it.triangles.size } > 8192 * 3) return "E_TRIANGLE_TOTAL"
        if (layers.any { layer -> layer.triangles.any { it < 0 || it >= layer.vertices.size / 2 } }) return "E_TRIANGLE_INDEX"
        if (layers.any(::degenerate)) return "E_TRIANGLE_DEGENERATE"
        return null
    }

    private fun unsafeName(name: String) =
        name.isEmpty() || name == "." || name == ".." || name.any { it == '/' || it == '\\' || it == '\u0000' }

    private fun entriesError(entries: List<LayeredRigEntry>): String? {
        if (entries.any { unsafeName(it.name) }) return "E_FS_PATH_ESCAPE"
        val found = entries.mapTo(mutableSetOf()) { it.name }
        if (found.size != entries.size || found.any { it !in names }) return "E_FS_UNEXPECTED_ENTRY"
        if (entries.any { it.kind == LayeredRigEntryKind.SYMLINK }) return "E_FS_SYMLINK"
        if (entries.any { it.kind != LayeredRigEntryKind.FILE }) return "E_FS_NOT_REGULAR"
        if (RIG_NAME !in found) return "E_FS_MISSING_RIG_JSON"
        if (found.size != names.size) return "E_FS_MISSING_TEXTURE"
        return null
    }

    private fun sizeError(entries: List<LayeredRigEntry>): String? {
        val pngs = entries.filter { it.name != RIG_NAME }
        if (entries.any { it.name == RIG_NAME && it.byteLength > JSON_LIMIT }) return "E_JSON_TOO_LARGE"
        if (pngs.any { it.byteLength > 524_288 }) return "E_PNG_TOO_LARGE"
        if (pngs.sumOf { it.byteLength.coerceAtLeast(0) } > 2_097_152) return "E_PNG_TOTAL_TOO_LARGE"
        return null
    }

    private fun unsigned(byte: Byte) = byte.toInt() and 255

    private fun uint32(bytes: ByteArray, offset: Int): Long {
        var result = 0L
        for (i in offset until offset + 4) result = (result shl 8) or unsigned(bytes[i]).toLong()
        return result
    }

    fun validate(snapshot: LayeredRigSnapshot): LayeredRigValidationResult {
        val entries = snapshot.entries
        (entriesError(entries) ?: sizeError(entries))?.let { return fail(it) }
        val bytes = snapshot.rigJson ?: return fail("E_FS_MISSING_RIG_JSON")
        if (bytes.size >= 3 && unsigned(bytes[0]) == 0xef && unsigned(bytes[1]) == 0xbb && unsigned(bytes[2]) == 0xbf) {
            return fail("E_JSON_ENCODING")
        }
        val decoded = try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
        } catch (_: CharacterCodingException) {
            return fail("E_JSON_ENCODING")
        }
        val value = try {
            Scanner(decoded).parse()
        } catch (error: ScanError) {
            return fail(error.code)
        }
        val (rig, error) = Schema().read(value)
        if (rig == null) return fail(error ?: "E_SCHEMA_TYPE")
        semantics(rig)?.let { return fail(it) }

        val pngs = entries.filter { it.name != RIG_NAME }
        if (pngs.any { entry ->
            entry.head.size < 33 || pngPrefix.indices.any { unsigned(entry.head[it]) != pngPrefix[it] }
        }) return fail("E_PNG_HEADER")
        val heads = pngs.associate { it.name to it.head }
        for (layer in rig.layers) {
            val head = heads[layer.texture] ?: return fail("E_PNG_HEADER")
            if (uint32(head, 16) != layer.rect.width.toLong() || uint32(head, 20) != layer.rect.height.toLong()) {
                return fail("E_PNG_IHDR_MISMATCH")
            }
        }
        return LayeredRigValidationResult(ok = true, code = null)
    }

    private fun kind(info: BasicFileAttributes) = when {
        info.isRegularFile -> LayeredRigEntryKind.FILE
        info.isSymbolicLink -> LayeredRigEntryKind.SYMLINK
        info.isDirectory -> LayeredRigEntryKind.DIRECTORY
        else -> LayeredRigEntryKind.OTHER
    }

    fun validateDirectory(directory: File): LayeredRigValidationResult {
        return try {
            val root = directory.toPath()
            val initial = attributes(root)
            if (!initial.isDirectory || initial.fileKey() == null) return fail("E_FS_ROOT_INVALID")
            Files.newDirectoryStream(root).use { stream ->
                if (stream is SecureDirectoryStream<Path>) {
                    val opened = stream.getFileAttributeView(BasicFileAttributeView::class.java).readAttributes()
                    if (!sameDirectory(initial, opened)) return fail("E_FS_ROOT_INVALID")
                    readDirectory(stream,
                        { stream.getFileAttributeView(it.fileName, BasicFileAttributeView::class.java, NOFOLLOW_LINKS).readAttributes() },
                        { stream.newByteChannel(it.fileName, setOf(READ, NOFOLLOW_LINKS)) },
                    )
                } else {
                    // Some Unix providers, including macOS, expose only path-based directory streams.
                    if (!sameDirectory(initial, attributes(root))) return fail("E_FS_ROOT_INVALID")
                    val result = readDirectory(stream, ::attributes) { Files.newByteChannel(it, READ, NOFOLLOW_LINKS) }
                    if (!sameDirectory(initial, attributes(root))) return fail("E_FS_ROOT_INVALID")
                    result
                }
            }
        } catch (_: IOException) {
            fail("E_FS_ROOT_INVALID")
        } catch (_: RuntimeException) {
            fail("E_FS_ROOT_INVALID")
        }
    }

    private fun attributes(path: Path): BasicFileAttributes =
        Files.readAttributes(path, BasicFileAttributes::class.java, NOFOLLOW_LINKS)

    private fun sameDirectory(expected: BasicFileAttributes, current: BasicFileAttributes): Boolean =
        current.isDirectory && current.fileKey() == expected.fileKey()

    private fun readDirectory(
        directory: DirectoryStream<Path>,
        attributes: (Path) -> BasicFileAttributes,
        open: (Path) -> SeekableByteChannel,
    ): LayeredRigValidationResult {
        val entries = mutableListOf<LayeredRigEntry>()
        val files = mutableMapOf<String, Pair<Path, BasicFileAttributes>>()
        var unexpected = false
        for (path in directory) {
            val name = path.fileName.toString()
            if (unsafeName(name)) return fail("E_FS_PATH_ESCAPE")
            if (name !in names) {
                unexpected = true
                continue
            }
            val info = entryInfo(path, attributes)
            if (info != null) files[name] = path to info
            entries.add(LayeredRigEntry(name, info?.let(::kind) ?: LayeredRigEntryKind.OTHER, info?.size() ?: 0, ByteArray(0)))
        }
        if (unexpected) return fail("E_FS_UNEXPECTED_ENTRY")
        entriesError(entries)?.let { return fail(it) }
        val sizeViolation = sizeError(entries)
        var rigJson: ByteArray? = null
        for ((index, entry) in entries.withIndex()) {
            val (child, original) = files[entry.name] ?: return fail("E_FS_NOT_REGULAR")
            val count = when {
                sizeViolation != null -> 0
                entry.name == RIG_NAME -> entry.byteLength.toInt()
                else -> minOf(33, entry.byteLength).toInt()
            }
            val bytes = readEntry(child, original, count, attributes, open) ?: return fail("E_FS_NOT_REGULAR")
            if (entry.name == RIG_NAME) rigJson = bytes
            else entries[index] = entry.copy(head = bytes)
        }
        return validate(LayeredRigSnapshot(entries, rigJson))
    }

    private fun entryInfo(path: Path, attributes: (Path) -> BasicFileAttributes): BasicFileAttributes? =
        try {
            attributes(path)
        } catch (_: IOException) {
            null
        } catch (_: SecurityException) {
            null
        }

    private fun sameRegularFile(expected: BasicFileAttributes, current: BasicFileAttributes?): Boolean =
        current != null && current.isRegularFile && current.fileKey() != null &&
            current.fileKey() == expected.fileKey() && current.size() == expected.size()

    private fun readEntry(
        path: Path,
        expected: BasicFileAttributes,
        count: Int,
        attributes: (Path) -> BasicFileAttributes,
        open: (Path) -> SeekableByteChannel,
    ): ByteArray? {
        if (!sameRegularFile(expected, entryInfo(path, attributes))) return null
        return try {
            // NIO supports NOFOLLOW_LINKS, but exposes neither O_NONBLOCK nor the opened file type.
            open(path).use { channel ->
                if (channel.size() != expected.size() || !sameRegularFile(expected, entryInfo(path, attributes))) return null
                val bytes = ByteBuffer.allocate(count)
                while (bytes.hasRemaining()) {
                    if (channel.read(bytes) <= 0) return null
                }
                if (channel.size() != expected.size() || !sameRegularFile(expected, entryInfo(path, attributes))) return null
                bytes.array()
            }
        } catch (_: IOException) {
            null
        } catch (_: RuntimeException) {
            null
        }
    }
}
