package com.mobilelivecaster.streaming

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.zip.CRC32
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LayeredRigZipPackageSourceTest {
    @get:Rule
    val temporary = TemporaryFolder()

    private val files = Pr6PackageFixtures.files().map { (name, bytes) -> Record(name, bytes) }
    private val wrapper = Pr6PackageFixtures.expectedPackageId()
    private val invalid = "E_FS_ROOT_INVALID"

    @Test
    fun readsWebStudioStoreFlatStoreRawDeflateAndBothDataDescriptors() {
        val variants = listOf(
            files.map { it.copy(name = "$wrapper/${it.name}") },
            files,
            files.reversed().map { it.copy(method = 8) },
            files.map { it.copy(method = 8, descriptor = Descriptor.SIGNED) },
            files.reversed().map { it.copy(method = 8, descriptor = Descriptor.UNSIGNED) },
            files.map { it.copy(descriptor = Descriptor.UNSIGNED) },
        )
        for (records in variants) {
            assertFiles(archive(records))
        }
        // A second input chunk must be supplied even when a valid Deflate block produces no output.
        val json = files[0].bytes.copyOf(136_000).also { it.fill(32, files[0].bytes.size) }
        val largeInput = files.with(0, files[0].copy(bytes = json, method = 8, level = 0, declaredSize = json.size))
        assertFiles(archive(largeInput), largeInput)
        assertFiles(archive(files, reverseCentral = true, comment = byteArrayOf(1, 2, 3)))
    }

    @Test
    fun rejectsUnsafePathsMixedWrappersUnexpectedNamesAndMissingEntries() {
        for (name in listOf(
            "", "/rig.json", "C:/rig.json", "./rig.json", "../rig.json", ".", "..",
            "$wrapper/../rig.json", "$wrapper/sub/rig.json", "$wrapper/", "rig\\rig.json",
            "rig\u0000.json", "__MACOSX/rig.json", "${wrapper.uppercase()}/rig.json",
        )) {
            reject("E_FS_PATH_ESCAPE", archive(files.with(0, files[0].copy(name = name))), label = name)
        }
        val wrapped = files.map { it.copy(name = "$wrapper/${it.name}") }
        reject("E_FS_PATH_ESCAPE", archive(wrapped.with(0, files[0])))
        reject("E_FS_PATH_ESCAPE", archive(wrapped.with(0, files[0].copy(name = "rig-${"0".repeat(64)}/rig.json"))))
        reject("E_FS_UNEXPECTED_ENTRY", archive(files + files[0]))
        reject("E_FS_UNEXPECTED_ENTRY", archive(files.with(20, files[19])))
        reject("E_FS_UNEXPECTED_ENTRY", archive(files.with(20, files[20].copy(name = "extra.png"))))
        reject("E_FS_UNEXPECTED_ENTRY", archive(files.with(0, files[0].copy(name = "RIG.json"))))
        reject("E_FS_MISSING_RIG_JSON", archive(files.drop(1)))
        reject("E_FS_MISSING_RIG_JSON", archive(emptyList()))
        reject("E_FS_MISSING_TEXTURE", archive(files.dropLast(1)))
        reject("E_RIG_STAGE_PACKAGE_ID", archive(files.map { it.copy(name = "rig-${"0".repeat(64)}/${it.name}") }))
    }

    @Test
    fun rejectsNonRegularEntriesAndUnsupportedZipFeatures() {
        fun first(record: Record) = archive(files.with(0, record))
        val rig = files[0]
        reject("E_FS_SYMLINK", first(rig.copy(host = 3, attributes = 0xa1ff0000L)))
        reject("E_FS_SYMLINK", first(rig.copy(host = 19, attributes = 0xa1ff0000L)))
        for (attributes in listOf(0x10L, 0x41ff0000L, 0x11a40000L, 0x61a40000L)) {
            reject("E_FS_NOT_REGULAR", first(rig.copy(host = 3, attributes = attributes)))
        }
        for (flags in listOf(1, 4, 0x20, 0x40, 0x2000)) {
            reject(invalid, first(rig.copy(flags = flags)))
        }
        reject(invalid, first(rig.copy(method = 12)))
        reject(invalid, first(rig.copy(extra = byteArrayOf(1, 0, 0, 0))))
        reject(invalid, first(rig.copy(extra = byteArrayOf(2, 0, 2, 0, 1))))
        assertFiles(first(rig.copy(flags = 0x800, host = 3, attributes = 0x81a40000L, extra = byteArrayOf(2, 0, 0, 0))))
        reject(invalid, archive(files), filename = "asset.txt")
    }

    @Test
    fun checksLocalCentralAndEndRecordsBeforeDecompression() {
        val zip = archive(files)
        val end = zip.size - 22
        val central = zip.get32(end + 16)
        val nextCentral = central + 46 + files[0].name.length
        val firstData = 30 + files[0].name.length
        val mutations = mapOf(
            "bad CRC" to { b: ByteArray -> b[firstData] = (b[firstData].toInt() xor 1).toByte() },
            "local flags mismatch" to { b: ByteArray -> b[6] = 8 },
            "local method mismatch" to { b: ByteArray -> b[8] = 8 },
            "local name mismatch" to { b: ByteArray -> b[30] = 'R'.code.toByte() },
            "split archive" to { b: ByteArray -> b[end + 4] = 1 },
            "central record on another disk" to { b: ByteArray -> b[central + 34] = 1 },
            "count mismatch" to { b: ByteArray -> b[end + 8] = 20 },
            "central size mismatch" to { b: ByteArray -> b.put32(end + 12, 0) },
            "central range overflow" to { b: ByteArray -> b.put32(end + 16, -1) },
            "overlapping locals" to { b: ByteArray -> b.put32(nextCentral + 42, 0) },
            "unreferenced leading bytes" to { b: ByteArray -> b.put32(central + 42, 1) },
            "unreferenced gap" to { b: ByteArray ->
                b.put32(18, files[0].bytes.size - 1)
                b.put32(central + 20, files[0].bytes.size - 1)
            },
        )
        for ((label, mutate) in mutations) reject(invalid, zip.copyOf().also(mutate), label = label)
        reject(invalid, zip.copyOf(zip.size - 1), label = "truncated EOCD")
        reject(invalid, zip + 0.toByte(), label = "appended byte")
        reject(invalid, archive(files.with(0, files[0].copy(declaredSize = 1))), label = "length mismatch")

        val described = archive(files.with(0, files[0].copy(descriptor = Descriptor.SIGNED)))
        val descriptor = firstData + files[0].bytes.size
        reject(invalid, described.copyOf().also { it.put32(descriptor, 0) })
        reject(invalid, described.copyOf().also { it.put32(descriptor + 4, 0) })
        val deflated = files[0].copy(method = 8)
        val compressed = compress(deflated)
        reject(invalid, archive(files.with(0, deflated.copy(payload = compressed.copyOf(compressed.size - 1)))))
        reject(invalid, archive(files.with(0, deflated.copy(payload = compressed + 0.toByte()))))
    }

    @Test
    fun enforcesActualFileAggregateAndArchiveLimits() {
        val total = 2_097_152
        val png = 524_288
        val json = 262_144
        val atLimits = files.mapIndexed { index, file ->
            val size = when (index) {
                0 -> json
                in 1..3 -> png
                4 -> total - 3 * png - files.drop(5).sumOf { it.bytes.size }
                else -> file.bytes.size
            }
            file.copy(
                bytes = file.bytes.copyOf(size).also { if (index == 0) it.fill(32, file.bytes.size) },
                method = 8,
                declaredSize = size,
            )
        }
        assertFiles(archive(atLimits), atLimits)
        val bigJson = atLimits[0].copy(bytes = atLimits[0].bytes + 32.toByte(), declaredSize = 1)
        reject("E_JSON_TOO_LARGE", archive(files.with(0, bigJson)))
        val bigPng = atLimits[1].copy(bytes = atLimits[1].bytes + 0.toByte(), method = 0)
        reject("E_PNG_TOO_LARGE", archive(files.with(1, bigPng)))
        val last = atLimits.last()
        val aggregate = last.copy(bytes = last.bytes + 0.toByte())
        reject("E_PNG_TOTAL_TOO_LARGE", archive(atLimits.with(atLimits.lastIndex, aggregate)))
        val bomb = atLimits[1].copy(bytes = ByteArray(8 * 1024 * 1024), declaredSize = 1)
        val bombZip = archive(files.with(1, bomb))
        assertTrue(bombZip.size < 32 * 1024)
        reject("E_PNG_TOO_LARGE", bombZip)

        // Empty, nonfinal Deflate blocks expand the archive without changing the package.
        val rig = files[0].copy(method = 8)
        val payload = compress(rig)
        val padding = 16_777_216 - archive(files.with(0, rig)).size
        val blocks = ByteArray(padding / 5 * 5)
        for (i in blocks.indices step 5) {
            blocks[i + 3] = 0xff.toByte()
            blocks[i + 4] = 0xff.toByte()
        }
        val exactArchive = archive(files.with(0, rig.copy(payload = blocks + payload)), comment = ByteArray(padding % 5))
        assertEquals(16_777_216, exactArchive.size)
        assertFiles(exactArchive)

        var read = 0
        var closed = false
        val stream = object : InputStream() {
            override fun read(): Int = error("expected chunked reads")
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                read += len
                assertTrue(read <= 16_777_217)
                return len
            }
            override fun close() { closed = true }
        }
        assertEquals(LayeredRigPackageSourceRead.Rejected(invalid), LayeredRigZipPackageSource("rig.zip") { stream }.read { true })
        assertEquals(16_777_217, read)
        assertTrue(closed)
    }

    @Test
    fun checksCancellationDuringReadsAndInflationAndMapsIoFailures() {
        val cancelled = LayeredRigPackageSourceRead.Rejected("E_RIG_STAGE_CANCELLED")
        var checks = 0
        var reads = 0
        val input = object : InputStream() {
            override fun read(): Int = error("expected chunked reads")
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                reads++
                return len
            }
        }
        assertEquals(cancelled, LayeredRigZipPackageSource("rig.zip") { input }.read { ++checks < 3 })
        assertEquals(1, reads)

        val longJson = files[0].bytes.copyOf(200_000).also { it.fill(32, files[0].bytes.size) }
        val bytes = archive(files.with(0, files[0].copy(bytes = longJson, method = 8, declaredSize = longJson.size)))
        checks = 0
        // Initial check, data/EOF reads, 42 directory/local records, entry handoff and first inflate.
        assertEquals(cancelled, source(bytes).read { ++checks < 48 })
        assertEquals(48, checks)
        val io = LayeredRigPackageSourceRead.Rejected("E_RIG_STAGE_IO")
        assertEquals(io, LayeredRigZipPackageSource("rig.zip") { throw IOException("unreadable") }.read { true })
        assertEquals(io, LayeredRigZipPackageSource("rig.zip") { null }.read { true })
    }

    @Test
    fun routesOwnedFilesAndStagesThroughTheController() {
        val owned = temporary.newFolder("owned")
        val local = File(owned, "rig.ZIP").apply { writeBytes(archive(files)) }
        val folder = File(owned, "folder.zip").apply { check(mkdir()) }
        val roots = listOf(owned)
        val policy = LayeredRigImportSourcePolicy
        assertEquals(LayeredRigImportSourcePolicy.Resolution.LocalDirectory(folder), policy.resolve(folder.path, roots))
        assertEquals(LayeredRigImportSourcePolicy.Resolution.Untrusted, policy.resolve(local.path, emptyList()))
        val uri = "content://provider/document/rig"
        assertEquals(LayeredRigImportSourcePolicy.Resolution.ContentUri(uri), policy.resolve(uri, roots))
        val resolved = policy.resolve("file://${local.path}", roots) as LayeredRigImportSourcePolicy.Resolution.LocalZip
        val controller = LayeredRigPackageImportController(owned, true, { emptySet() }, null)
        assertEquals(
            LayeredRigPackageImportController.Outcome.Staged(wrapper, Pr6PackageFixtures.expectedPackageHash()),
            controller.prepare(LayeredRigZipPackageSource(resolved.file.name) { resolved.file.inputStream() }, emptyList()) { true },
        )
        val root = LayeredRigPackageReferencePolicy.packagesRoot(owned)
        for (file in files) assertArrayEquals(file.name, file.bytes, File(File(root, wrapper), file.name).readBytes())
        val before = root.list().orEmpty().sorted()
        val rejected = controller.prepare(source(byteArrayOf(0)), emptyList()) { true }
        assertEquals(LayeredRigPackageImportController.Outcome.Rejected("layered_rig_package_invalid", invalid), rejected)
        assertEquals(before, root.list().orEmpty().sorted())
        assertFalse(root.list().orEmpty().any { it.startsWith(".staging-") })
    }

    private fun source(bytes: ByteArray, filename: String = "asset.ZIP") =
        LayeredRigZipPackageSource(filename) { bytes.inputStream() }

    private fun reject(code: String, bytes: ByteArray, filename: String = "asset.ZIP", label: String = code) {
        assertEquals(label, LayeredRigPackageSourceRead.Rejected(code), source(bytes, filename).read { true })
    }

    private fun assertFiles(bytes: ByteArray, expected: List<Record> = files) {
        val result = source(bytes).read { true }
        assertTrue("expected validated ZIP, got $result", result is LayeredRigPackageSourceRead.Ok)
        result as LayeredRigPackageSourceRead.Ok
        assertArrayEquals(expected[0].bytes, result.rigJson)
        assertEquals(expected.drop(1).map { it.name }, result.textures.keys.toList())
        for (file in expected.drop(1)) assertArrayEquals(file.name, file.bytes, result.textures.getValue(file.name))
    }

    private fun List<Record>.with(index: Int, record: Record) = toMutableList().also { it[index] = record }

    private enum class Descriptor { NONE, SIGNED, UNSIGNED }

    private data class Record(
        val name: String,
        val bytes: ByteArray,
        val method: Int = 0,
        val level: Int = Deflater.DEFAULT_COMPRESSION,
        val descriptor: Descriptor = Descriptor.NONE,
        val flags: Int = 0,
        val host: Int = 0,
        val attributes: Long = 0,
        val extra: ByteArray = byteArrayOf(),
        val payload: ByteArray? = null,
        val declaredSize: Int = bytes.size,
    )

    private fun compress(record: Record): ByteArray {
        val deflater = Deflater(record.level, true)
        try {
            val data = ByteArrayOutputStream()
            DeflaterOutputStream(data, deflater).use { it.write(record.bytes) }
            return data.toByteArray()
        } finally {
            deflater.end()
        }
    }

    private fun archive(
        records: List<Record>,
        reverseCentral: Boolean = false,
        comment: ByteArray = byteArrayOf(),
    ): ByteArray {
        val body = ByteArrayOutputStream()
        val directory = mutableListOf<ByteArray>()
        for (record in records) {
            val name = record.name.toByteArray(Charsets.UTF_8)
            val payload = record.payload ?: if (record.method == 8) compress(record) else record.bytes
            val crc = CRC32().apply { update(record.bytes) }.value.toInt()
            val hasDescriptor = record.descriptor != Descriptor.NONE
            val flags = record.flags or (if (hasDescriptor) 8 else 0)
            directory += ByteArray(46).apply {
                put32(0, 0x02014b50)
                put16(4, 20 or (record.host shl 8))
                put16(6, 20)
                put16(8, flags)
                put16(10, record.method)
                put16(14, 0x21)
                put32(16, crc)
                put32(20, payload.size)
                put32(24, record.declaredSize)
                put16(28, name.size)
                put16(30, record.extra.size)
                put32(38, record.attributes.toInt())
                put32(42, body.size())
            } + name + record.extra
            body.write(ByteArray(30).apply {
                put32(0, 0x04034b50)
                put16(4, 20)
                put16(6, flags)
                put16(8, record.method)
                put16(12, 0x21)
                if (!hasDescriptor) {
                    put32(14, crc)
                    put32(18, payload.size)
                    put32(22, record.declaredSize)
                }
                put16(26, name.size)
                put16(28, record.extra.size)
            })
            body.write(name)
            body.write(record.extra)
            body.write(payload)
            if (record.descriptor == Descriptor.SIGNED) body.write(byteArrayOf(0x50, 0x4b, 0x07, 0x08))
            if (hasDescriptor) body.write(ByteArray(12).apply {
                put32(0, crc)
                put32(4, payload.size)
                put32(8, record.declaredSize)
            })
        }
        val central = body.size()
        for (header in if (reverseCentral) directory.reversed() else directory) body.write(header)
        body.write(ByteArray(22).apply {
            put32(0, 0x06054b50)
            put16(8, records.size)
            put16(10, records.size)
            put32(12, body.size() - central)
            put32(16, central)
            put16(20, comment.size)
        })
        body.write(comment)
        return body.toByteArray()
    }

    private fun ByteArray.put16(offset: Int, value: Int) {
        this[offset] = value.toByte()
        this[offset + 1] = (value ushr 8).toByte()
    }

    private fun ByteArray.put32(offset: Int, value: Int) {
        put16(offset, value)
        put16(offset + 2, value ushr 16)
    }

    private fun ByteArray.get32(offset: Int): Int =
        (0..<4).fold(0) { value, byte -> value or ((this[offset + byte].toInt() and 255) shl (byte * 8)) }
}
