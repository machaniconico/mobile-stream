package com.mobilelivecaster.streaming

import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

// Acceptance tests for the layered-rig package contract v1 (PR 1, R3).
// Every named check below is one JUnit test (Parameterized), so each fixture case is an individual test:
// "fixture: <caseId>". The shared fixture is read directly from its single source of truth.
//
// Expected public API (package com.mobilelivecaster.streaming):
//   val LAYERED_RIG_ERROR_CODES: List<String>
//   val LAYERED_RIG_LAYER_IDS: List<String>
//   enum class LayeredRigEntryKind { FILE, SYMLINK, DIRECTORY, OTHER }
//   class LayeredRigEntry(name: String, kind: LayeredRigEntryKind, byteLength: Long, head: ByteArray)
//   class LayeredRigSnapshot(entries: List<LayeredRigEntry>, rigJson: ByteArray?)
//   class LayeredRigValidationResult(ok: Boolean, code: String?)
//   object LayeredRigPackageContract { fun validate(snapshot): ...; fun validateDirectory(directory: File): ... }
@RunWith(Parameterized::class)
class LayeredRigPackageContractTest(private val testName: String) {
    @Test
    fun runNamedCheck() {
        val namedCheck = registry[testName]
        if (namedCheck == null) {
            fail("Unknown test name: $testName")
            return
        }
        namedCheck()
    }

    companion object {
        private const val FIXTURE_PATH = "src/domain/__fixtures__/layered-rig-package-contract.json"
        private const val SOURCE_PATH = "android/app/src/main/java/com/mobilelivecaster/streaming/LayeredRigPackageContract.kt"

        private val fixtureFile: File = generateSequence(File("").canonicalFile) { it.parentFile }
            .map { it.resolve(FIXTURE_PATH) }
            .firstOrNull { it.isFile } ?: error("Cannot find $FIXTURE_PATH")
        private val repoRoot: File = fixtureFile.parentFile.parentFile.parentFile.parentFile
        private val fixture = JsonParser(fixtureFile.readText(Charsets.UTF_8)).parse() as Json.Obj
        private val fixtureCodes: List<String> = strings(fixture.get("codes"))
        private val fixtureLayerIds: List<String> = strings(fixture.get("layerIds"))
        private val baseRig: Json = fixture.get("base").obj().get("rig")
        private val baseEntries: List<FixtureEntry> = fixture.get("base").obj().get("entries").arr().items.map { FixtureEntry.from(it.obj()) }
        private val fixtureCases: List<Json.Obj> = fixture.get("cases").arr().items.map { it.obj() }

        private val registry: Map<String, () -> Unit> by lazy { buildRegistry() }

        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun testNames(): List<Array<Any>> = registry.keys.map { arrayOf<Any>(it) }

        // ---- registry ----

        private fun buildRegistry(): Map<String, () -> Unit> {
            val tests = LinkedHashMap<String, () -> Unit>()
            for (testCase in fixtureCases) {
                val id = testCase.get("id").str()
                check(tests.put("fixture: $id", { runFixtureCase(testCase) }) == null) { "Duplicate fixture case id: $id" }
            }
            tests["code table matches fixture.codes in rank order"] = {
                assertEquals(1, (fixture.get("fixtureVersion") as Json.Num).raw.toInt())
                assertEquals(42, fixtureCodes.size)
                assertEquals(fixtureCodes, LAYERED_RIG_ERROR_CODES)
            }
            tests["layer ids match fixture.layerIds"] = {
                assertEquals(20, fixtureLayerIds.size)
                assertEquals(fixtureLayerIds, LAYERED_RIG_LAYER_IDS)
            }
            tests["runs every fixture case"] = {
                val ids = fixtureCases.map { it.get("id").str() }
                assertEquals("Duplicate fixture case ids", ids.size, ids.toSet().size)
                var executed = 0
                val mismatches = ArrayList<String>()
                for (testCase in fixtureCases) {
                    val actual = codeOf(buildSnapshot(testCase))
                    executed += 1
                    val expected = testCase.get("expect").str()
                    if (actual != expected) mismatches.add("${testCase.get("id").str()}: expected $expected, got $actual")
                }
                assertEquals(fixtureCases.size, executed)
                assertEquals(emptyList<String>(), mismatches)
            }
            tests["never throws on truncated rig.json"] = {
                val full = buildRigBytes(findCase("ok-base"))
                var checked = 0
                var length = 0
                while (length < full.size) {
                    val prefix = full.copyOfRange(0, length)
                    val entries = baseEntries.map { it.copy() }
                    entries.first { it.name == "rig.json" }.byteLength = prefix.size.toLong()
                    val code = codeOf(LayeredRigSnapshot(entries.map { it.toEntry() }, prefix))
                    assertTrue("prefix length $length must not be OK", code != "OK")
                    assertTrue("prefix length $length returned unknown code $code", code in fixtureCodes)
                    checked += 1
                    length += 97
                }
                assertTrue(checked > 1)
            }
            tests["adapter: valid directory → OK"] = { withPackage { dir -> assertAdapter("OK", dir) } }
            tests["adapter: symlinked texture → E_FS_SYMLINK"] = {
                withPackage { dir ->
                    val valid = dir.resolve("face.png")
                    val target = File(dir.parentFile, "linked-target.png")
                    Files.move(valid.toPath(), target.toPath())
                    Files.createSymbolicLink(valid.toPath(), target.toPath())
                    assertAdapter("E_FS_SYMLINK", dir)
                }
            }
            tests["adapter: symlinked rig.json → E_FS_SYMLINK"] = {
                withPackage { dir ->
                    val valid = dir.resolve("rig.json")
                    val target = File(dir.parentFile, "linked-rig.json")
                    Files.move(valid.toPath(), target.toPath())
                    Files.createSymbolicLink(valid.toPath(), target.toPath())
                    assertAdapter("E_FS_SYMLINK", dir)
                }
            }
            tests["adapter: root is symlink → E_FS_ROOT_INVALID"] = {
                withPackage { dir ->
                    val link = File(dir.parentFile, "root-link")
                    Files.createSymbolicLink(link.toPath(), dir.toPath())
                    assertAdapter("E_FS_ROOT_INVALID", link)
                }
            }
            tests["adapter: root missing → E_FS_ROOT_INVALID"] = {
                withPackage { dir -> assertAdapter("E_FS_ROOT_INVALID", File(dir.parentFile, "does-not-exist")) }
            }
            tests["adapter: directory named face.png → E_FS_NOT_REGULAR"] = {
                withPackage { dir ->
                    assertTrue(dir.resolve("face.png").delete())
                    assertTrue(dir.resolve("face.png").mkdir())
                    assertAdapter("E_FS_NOT_REGULAR", dir)
                }
            }
            tests["adapter: fifo → E_FS_NOT_REGULAR"] = {
                withPackage { dir ->
                    val face = dir.resolve("face.png")
                    assertTrue(face.delete())
                    val process = ProcessBuilder("mkfifo", face.path).redirectErrorStream(true).start()
                    assertEquals("mkfifo must be available to run this test", 0, process.waitFor())
                    assertAdapter("E_FS_NOT_REGULAR", dir, timeoutSeconds = 5)
                }
            }
            tests["adapter: extra file → E_FS_UNEXPECTED_ENTRY"] = {
                withPackage { dir ->
                    dir.resolve("extra.txt").writeText("x")
                    assertAdapter("E_FS_UNEXPECTED_ENTRY", dir)
                }
            }
            tests["adapter: oversize rig.json → E_JSON_TOO_LARGE"] = {
                withPackage { dir ->
                    val rig = buildRigBytes(findCase("ok-base"))
                    val oversize = ByteArray(262_145) { 0x20 }
                    System.arraycopy(rig, 0, oversize, 0, rig.size)
                    dir.resolve("rig.json").writeBytes(oversize)
                    assertAdapter("E_JSON_TOO_LARGE", dir)
                }
            }
            tests["adapter: real IHDR mismatch → E_PNG_IHDR_MISMATCH"] = {
                withPackage { dir ->
                    val face = dir.resolve("face.png")
                    val head = face.readBytes()
                    head[19] = (head[19] + 1).toByte() // IHDR width low byte (bytes 16..19, big endian)
                    face.writeBytes(head)
                    assertAdapter("E_PNG_IHDR_MISMATCH", dir)
                }
            }
            tests["module has no forbidden imports"] = {
                val source = repoRoot.resolve(SOURCE_PATH)
                assertTrue("Missing $SOURCE_PATH", source.isFile)
                val code = source.readText(Charsets.UTF_8)
                    .replace(Regex("/\\*[\\s\\S]*?\\*/"), "")
                    .replace(Regex("(?m)//.*$"), "")
                assertFalse("android.* must not be referenced", Regex("\\bandroid\\.").containsMatchIn(code))
                assertFalse("org.json must not be referenced", Regex("\\borg\\.json\\b").containsMatchIn(code))
            }
            return tests
        }

        // ---- fixture harness (same rules as the TypeScript and Swift harnesses) ----

        private fun findCase(id: String): Json.Obj =
            fixtureCases.firstOrNull { it.get("id").str() == id } ?: error("Missing fixture case $id")

        private fun runFixtureCase(testCase: Json.Obj) {
            val id = testCase.get("id").str()
            assertEquals(id, testCase.get("expect").str(), codeOf(buildSnapshot(testCase)))
        }

        private fun codeOf(snapshot: LayeredRigSnapshot): String = resultCode(LayeredRigPackageContract.validate(snapshot))

        private fun resultCode(result: LayeredRigValidationResult): String {
            assertEquals("ok and code must agree: $result", result.ok, result.code == null)
            return if (result.ok) "OK" else result.code!!
        }

        private fun buildRigBytes(testCase: Json.Obj): ByteArray {
            var bytes: ByteArray = when {
                testCase.has("rigHex") -> hexToBytes(testCase.get("rigHex").str())
                testCase.has("rigText") -> testCase.get("rigText").str().toByteArray(Charsets.UTF_8)
                else -> {
                    val rig = baseRig.deepCopy()
                    for (op in testCase.optArr("rigOps")) applyRigOp(rig, op.obj())
                    val builder = StringBuilder()
                    rig.write(builder)
                    builder.toString().toByteArray(Charsets.UTF_8)
                }
            }
            if (testCase.has("rigPadToBytes")) {
                val target = (testCase.get("rigPadToBytes") as Json.Num).raw.toInt()
                if (bytes.size < target) {
                    val padded = ByteArray(target) { 0x20 }
                    System.arraycopy(bytes, 0, padded, 0, bytes.size)
                    bytes = padded
                }
            }
            return bytes
        }

        private fun applyRigOp(root: Json, op: Json.Obj) {
            val path = op.get("path").arr().items
            var node = root
            for (key in path.dropLast(1)) node = node.child(key)
            val last = path.last()
            when (op.get("op").str()) {
                "set" -> node.setChild(last, op.get("value").deepCopy())
                "remove" -> node.removeChild(last)
                else -> error("Unknown rig op")
            }
        }

        private fun buildSnapshot(testCase: Json.Obj): LayeredRigSnapshot {
            val rigBytes = buildRigBytes(testCase)
            val entries = baseEntries.map { it.copy() }.toMutableList()
            for (op in testCase.optArr("entryOps")) {
                val o = op.obj()
                val name = o.get("name").str()
                when (o.get("op").str()) {
                    "set" -> {
                        val entry = entries.first { it.name == name }
                        val value = o.get("value")
                        when (o.get("field").str()) {
                            "name" -> entry.name = value.str()
                            "kind" -> entry.kind = value.str()
                            "byteLength" -> entry.byteLength = (value as Json.Num).raw.toLong()
                            "headHex" -> entry.headHex = value.str()
                            else -> error("Unknown entry field")
                        }
                    }
                    "remove" -> entries.removeAt(entries.indexOfFirst { it.name == name })
                    "add" -> entries.add(FixtureEntry.from(o.get("entry").obj()))
                    else -> error("Unknown entry op")
                }
            }
            for (entry in entries) if (entry.name == "rig.json") entry.byteLength = rigBytes.size.toLong()
            return LayeredRigSnapshot(entries.map { it.toEntry() }, rigBytes)
        }

        // ---- adapter harness ----

        private fun withPackage(action: (File) -> Unit) {
            val base = Files.createTempDirectory("layered-rig-contract-")
            try {
                val dir = base.resolve("package")
                Files.createDirectory(dir)
                dir.resolve("rig.json").toFile().writeBytes(buildRigBytes(findCase("ok-base")))
                for (entry in baseEntries) {
                    if (entry.name != "rig.json") dir.resolve(entry.name).toFile().writeBytes(hexToBytes(entry.headHex))
                }
                action(dir.toFile())
            } finally {
                deleteTree(base)
            }
        }

        private fun assertAdapter(expected: String, directory: File, timeoutSeconds: Long? = null) {
            val actual = if (timeoutSeconds == null) {
                resultCode(LayeredRigPackageContract.validateDirectory(directory))
            } else {
                val executor = Executors.newSingleThreadExecutor { runnable -> Thread(runnable).apply { isDaemon = true } }
                try {
                    val future = executor.submit(Callable { LayeredRigPackageContract.validateDirectory(directory) })
                    try {
                        resultCode(future.get(timeoutSeconds, TimeUnit.SECONDS))
                    } catch (error: TimeoutException) {
                        fail("validateDirectory blocked for more than $timeoutSeconds seconds")
                        return
                    } catch (error: ExecutionException) {
                        throw AssertionError("validateDirectory must not throw", error.cause)
                    }
                } finally {
                    executor.shutdownNow()
                }
            }
            assertEquals(expected, actual)
        }

        private fun deleteTree(path: Path) {
            if (Files.isSymbolicLink(path) || !Files.isDirectory(path)) {
                Files.deleteIfExists(path)
                return
            }
            Files.newDirectoryStream(path).use { children -> for (child in children) deleteTree(child) }
            Files.deleteIfExists(path)
        }

        private fun hexToBytes(hex: String): ByteArray =
            ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

        private fun strings(value: Json): List<String> = value.arr().items.map { it.str() }
    }
}

private class FixtureEntry(var name: String, var kind: String, var byteLength: Long, var headHex: String) {
    fun copy() = FixtureEntry(name, kind, byteLength, headHex)

    fun toEntry() = LayeredRigEntry(
        name = name,
        kind = when (kind) {
            "file" -> LayeredRigEntryKind.FILE
            "symlink" -> LayeredRigEntryKind.SYMLINK
            "directory" -> LayeredRigEntryKind.DIRECTORY
            "other" -> LayeredRigEntryKind.OTHER
            else -> error("Unknown entry kind $kind")
        },
        byteLength = byteLength,
        head = ByteArray(headHex.length / 2) { headHex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    )

    companion object {
        fun from(json: Json.Obj) = FixtureEntry(
            json.get("name").str(),
            json.get("kind").str(),
            (json.get("byteLength") as Json.Num).raw.toLong(),
            json.get("headHex").str()
        )
    }
}

// Minimal JSON model that keeps the raw number token, so rig.json bytes are produced
// without any float formatting differences between the three language harnesses.
private sealed class Json {
    class Obj(val members: LinkedHashMap<String, Json> = LinkedHashMap()) : Json() {
        fun has(key: String) = members.containsKey(key)
        fun get(key: String): Json = members[key] ?: error("Missing key $key")
        fun optArr(key: String): List<Json> = (members[key] as Arr?)?.items ?: emptyList()
    }

    class Arr(val items: MutableList<Json> = ArrayList()) : Json()
    class Str(val value: String) : Json()
    class Num(val raw: String) : Json()
    class Bool(val value: Boolean) : Json()
    object Null : Json()

    fun obj(): Obj = this as Obj
    fun arr(): Arr = this as Arr
    fun str(): String = (this as Str).value

    fun child(key: Json): Json = when (this) {
        is Obj -> get((key as Str).value)
        is Arr -> items[(key as Num).raw.toInt()]
        else -> error("Cannot descend into scalar")
    }

    fun setChild(key: Json, value: Json) {
        when (this) {
            is Obj -> members[(key as Str).value] = value
            is Arr -> items[(key as Num).raw.toInt()] = value
            else -> error("Cannot set into scalar")
        }
    }

    fun removeChild(key: Json) {
        when (this) {
            is Obj -> members.remove((key as Str).value)
            is Arr -> items.removeAt((key as Num).raw.toInt())
            else -> error("Cannot remove from scalar")
        }
    }

    fun deepCopy(): Json = when (this) {
        is Obj -> Obj(LinkedHashMap<String, Json>().also { copy -> members.forEach { (k, v) -> copy[k] = v.deepCopy() } })
        is Arr -> Arr(items.mapTo(ArrayList()) { it.deepCopy() })
        else -> this
    }

    fun write(out: StringBuilder) {
        when (this) {
            is Obj -> {
                out.append('{')
                var first = true
                for ((k, v) in members) {
                    if (!first) out.append(',')
                    first = false
                    writeString(out, k)
                    out.append(':')
                    v.write(out)
                }
                out.append('}')
            }
            is Arr -> {
                out.append('[')
                items.forEachIndexed { index, item ->
                    if (index > 0) out.append(',')
                    item.write(out)
                }
                out.append(']')
            }
            is Str -> writeString(out, value)
            is Num -> out.append(raw)
            is Bool -> out.append(if (value) "true" else "false")
            Null -> out.append("null")
        }
    }

    private fun writeString(out: StringBuilder, value: String) {
        out.append('"')
        for (ch in value) {
            when {
                ch == '"' -> out.append("\\\"")
                ch == '\\' -> out.append("\\\\")
                ch == '\n' -> out.append("\\n")
                ch == '\r' -> out.append("\\r")
                ch == '\t' -> out.append("\\t")
                ch == '\b' -> out.append("\\b")
                ch == '\u000C' -> out.append("\\f")
                ch < ' ' -> out.append(String.format("\\u%04x", ch.code))
                else -> out.append(ch)
            }
        }
        out.append('"')
    }
}

private class JsonParser(private val text: String) {
    private var pos = 0

    fun parse(): Json {
        val value = value()
        consumeWhitespace()
        check(pos == text.length) { "Trailing characters in fixture" }
        return value
    }

    private fun consumeWhitespace() {
        while (pos < text.length && text[pos] in " \t\n\r") pos++
    }

    private fun value(): Json {
        consumeWhitespace()
        return when (text[pos]) {
            '{' -> obj()
            '[' -> arr()
            '"' -> Json.Str(string())
            't' -> { pos += 4; Json.Bool(true) }
            'f' -> { pos += 5; Json.Bool(false) }
            'n' -> { pos += 4; Json.Null }
            else -> number()
        }
    }

    private fun obj(): Json {
        pos++
        val result = Json.Obj()
        consumeWhitespace()
        if (text[pos] == '}') { pos++; return result }
        while (true) {
            consumeWhitespace()
            val key = string()
            consumeWhitespace()
            check(text[pos++] == ':')
            result.members[key] = value()
            consumeWhitespace()
            when (text[pos++]) {
                ',' -> continue
                '}' -> return result
                else -> error("Malformed object in fixture")
            }
        }
    }

    private fun arr(): Json {
        pos++
        val result = Json.Arr()
        consumeWhitespace()
        if (text[pos] == ']') { pos++; return result }
        while (true) {
            result.items.add(value())
            consumeWhitespace()
            when (text[pos++]) {
                ',' -> continue
                ']' -> return result
                else -> error("Malformed array in fixture")
            }
        }
    }

    private fun string(): String {
        check(text[pos++] == '"')
        val out = StringBuilder()
        while (true) {
            val ch = text[pos++]
            when (ch) {
                '"' -> return out.toString()
                '\\' -> when (val esc = text[pos++]) {
                    '"' -> out.append('"')
                    '\\' -> out.append('\\')
                    '/' -> out.append('/')
                    'b' -> out.append('\b')
                    'f' -> out.append('\u000C')
                    'n' -> out.append('\n')
                    'r' -> out.append('\r')
                    't' -> out.append('\t')
                    'u' -> { out.append(text.substring(pos, pos + 4).toInt(16).toChar()); pos += 4 }
                    else -> error("Bad escape \\$esc")
                }
                else -> out.append(ch)
            }
        }
    }

    private fun number(): Json {
        val start = pos
        while (pos < text.length && (text[pos].isDigit() || text[pos] in "+-.eE")) pos++
        check(pos > start) { "Unexpected token at $pos" }
        return Json.Num(text.substring(start, pos))
    }
}
