package com.mobilelivecaster.streaming

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LayeredRigPosixDirectoryReaderTest {
    private val heads = LayeredRigReadMode.HEADS
    private val bothModes = listOf(LayeredRigReadMode.HEADS, LayeredRigReadMode.FULL)

    // ---- B-1 .. B-2 -------------------------------------------------------------------------

    @Test
    fun acceptsValidPackageAndReturnsRigJson() {
        for (mode in bothModes) {
            val posix = validPosix()
            val read = reader(posix).read(File(ROOT), mode)
            assertTrue("mode=$mode", read.result.ok)
            assertNull("mode=$mode", read.result.code)
            assertArrayEquals("mode=$mode", Fixtures.rigJson(), read.rigJson)
        }
    }

    @Test
    fun fullModeReturnsAllTwentyTexturesWithExactBytes() {
        val posix = validPosix(pngPadding = 31)
        val full = reader(posix).read(File(ROOT), LayeredRigReadMode.FULL)
        assertTrue(full.result.ok)
        assertEquals(20, full.textures.size)
        for (id in LAYERED_RIG_LAYER_IDS) {
            val expected = Fixtures.png(id, padding = 31)
            assertArrayEquals("$id.png", expected, full.textures.getValue("$id.png"))
        }
        val headsRead = reader(validPosix(pngPadding = 31)).read(File(ROOT), heads)
        assertTrue(headsRead.result.ok)
        assertTrue(headsRead.textures.isEmpty())
    }

    // ---- B-3 .. B-8: root handling ----------------------------------------------------------

    @Test
    fun rejectsMissingRoot() {
        val posix = validPosix()
        posix.lstatFails.add(ROOT)
        assertCode("E_FS_ROOT_INVALID", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsSymlinkRoot() {
        val posix = validPosix()
        posix.nodes.getValue(ROOT).kind = LayeredRigEntryKind.SYMLINK
        assertCode("E_FS_ROOT_INVALID", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsRegularFileRoot() {
        val posix = validPosix()
        posix.nodes.getValue(ROOT).kind = LayeredRigEntryKind.FILE
        assertCode("E_FS_ROOT_INVALID", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsUnlistableRoot() {
        val posix = validPosix()
        posix.listing = null
        assertCode("E_FS_ROOT_INVALID", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsRootSwappedAfterListing() {
        val posix = validPosix()
        posix.afterList = { posix.nodes.getValue(ROOT).inode = 4242 }
        assertCode("E_FS_ROOT_INVALID", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsRootSwappedAfterReads() {
        val posix = validPosix()
        // The package itself is valid; only the root identity changes once the last file has been closed.
        posix.onClose = { closed -> if (closed == ALL_ENTRY_COUNT) posix.nodes.getValue(ROOT).inode = 4242 }
        val read = reader(posix).read(File(ROOT), heads)
        assertEquals(ALL_ENTRY_COUNT, posix.closeCount)
        assertCode("E_FS_ROOT_INVALID", read)
    }

    // ---- B-9 .. B-14: entry-level classification --------------------------------------------

    @Test
    fun rejectsUnsafeEntryNameImmediately() {
        for (name in listOf("a/b", "..", "a\u0000b")) {
            val posix = validPosix()
            posix.listing = (listOf(name) + posix.listing!!).toMutableList()
            val read = reader(posix).read(File(ROOT), heads)
            assertCode("E_FS_PATH_ESCAPE", read, "name=${name.replace('\u0000', '0')}")
            val childCalls = posix.log.filter { it.startsWith("lstat:") && it != "lstat:$ROOT" }
            assertTrue("no child lstat after an unsafe name, got $childCalls", childCalls.isEmpty())
            assertTrue(posix.log.none { it.startsWith("open:") })
        }
    }

    @Test
    fun rejectsUnexpectedEntry() {
        for (mode in bothModes) {
            val posix = validPosix()
            posix.addFile("extra.txt", ByteArray(4))
            assertCode("E_FS_UNEXPECTED_ENTRY", reader(posix).read(File(ROOT), mode), "mode=$mode")
        }
    }

    @Test
    fun rejectsSymlinkEntry() {
        for (mode in bothModes) {
            val posix = validPosix()
            posix.nodes.getValue("$ROOT/face.png").kind = LayeredRigEntryKind.SYMLINK
            assertCode("E_FS_SYMLINK", reader(posix).read(File(ROOT), mode), "mode=$mode")
            assertTrue("open must not be called", posix.log.none { it.startsWith("open:") })
        }
    }

    @Test
    fun rejectsDirectoryAndOtherEntries() {
        for (mode in bothModes) {
            for (kind in listOf(LayeredRigEntryKind.DIRECTORY, LayeredRigEntryKind.OTHER)) {
                val posix = validPosix()
                posix.nodes.getValue("$ROOT/face.png").kind = kind
                assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), mode), "mode=$mode kind=$kind")
            }
        }
    }

    @Test
    fun rejectsMissingRigJsonAndMissingTexture() {
        val noRig = validPosix().apply { removeFile("rig.json") }
        assertCode("E_FS_MISSING_RIG_JSON", reader(noRig).read(File(ROOT), heads))
        val noTexture = validPosix().apply { removeFile("mouth.png") }
        assertCode("E_FS_MISSING_TEXTURE", reader(noTexture).read(File(ROOT), heads))
    }

    @Test
    fun prefersUnexpectedOverSymlinkOverNotRegularOverMissing() {
        fun scenario(unexpected: Boolean, symlink: Boolean, directory: Boolean, noRig: Boolean, noTexture: Boolean): FakePosix {
            val posix = validPosix()
            if (unexpected) posix.addFile("extra.txt", ByteArray(1))
            if (symlink) posix.nodes.getValue("$ROOT/face.png").kind = LayeredRigEntryKind.SYMLINK
            if (directory) posix.nodes.getValue("$ROOT/nose.png").kind = LayeredRigEntryKind.DIRECTORY
            if (noRig) posix.removeFile("rig.json")
            if (noTexture) posix.removeFile("mouth.png")
            return posix
        }
        assertCode("E_FS_UNEXPECTED_ENTRY", reader(scenario(true, true, true, true, true)).read(File(ROOT), heads))
        assertCode("E_FS_SYMLINK", reader(scenario(false, true, true, true, true)).read(File(ROOT), heads))
        assertCode("E_FS_NOT_REGULAR", reader(scenario(false, false, true, true, true)).read(File(ROOT), heads))
        assertCode("E_FS_MISSING_RIG_JSON", reader(scenario(false, false, false, true, true)).read(File(ROOT), heads))
        assertCode("E_FS_MISSING_TEXTURE", reader(scenario(false, false, false, false, true)).read(File(ROOT), heads))
    }

    @Test
    fun reportsSizeLimitsWithoutReadingContent() {
        for (mode in bothModes) {
            val tooLargeJson = validPosix().apply { nodes.getValue("$ROOT/rig.json").size = 262_145 }
            assertCode("E_JSON_TOO_LARGE", reader(tooLargeJson).read(File(ROOT), mode), "json mode=$mode")
            assertEquals(0L, tooLargeJson.totalBytesRead)

            val tooLargePng = validPosix().apply { nodes.getValue("$ROOT/face.png").size = 524_289 }
            assertCode("E_PNG_TOO_LARGE", reader(tooLargePng).read(File(ROOT), mode), "png mode=$mode")
            assertEquals(0L, tooLargePng.totalBytesRead)

            // Four PNGs at the per-file maximum plus one byte: every PNG is legal alone, the sum is not.
            val tooLargeTotal = validPosix().apply {
                for (id in LAYERED_RIG_LAYER_IDS) nodes.getValue("$ROOT/$id.png").size = 0
                for (id in LAYERED_RIG_LAYER_IDS.take(4)) nodes.getValue("$ROOT/$id.png").size = 524_288
                nodes.getValue("$ROOT/${LAYERED_RIG_LAYER_IDS[4]}.png").size = 1
            }
            assertCode("E_PNG_TOTAL_TOO_LARGE", reader(tooLargeTotal).read(File(ROOT), mode), "total mode=$mode")
            assertEquals(0L, tooLargeTotal.totalBytesRead)
        }
    }

    // ---- B-16 .. B-22: TOCTOU / handle-level checks -----------------------------------------

    @Test
    fun rejectsEntrySwappedBetweenLstatAndOpen() {
        for (mode in bothModes) {
            val posix = validPosix()
            posix.onOpen = { path -> if (path == "$ROOT/face.png") posix.nodes.getValue(path).inode += 1000 }
            assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), mode), "mode=$mode")
        }
    }

    @Test
    fun rejectsOpenedFileThatIsNotTheStattedFile() {
        val posix = validPosix()
        posix.fstatHooks["$ROOT/face.png"] = { _, stat -> stat.copy(inode = stat.inode + 1) }
        assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsOpenedNonRegularFile() {
        val posix = validPosix()
        posix.fstatHooks["$ROOT/face.png"] = { _, stat -> stat.copy(kind = LayeredRigEntryKind.OTHER) }
        assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), heads))
        assertEquals("read must not be called on a non-regular handle", 0, posix.readCalls["$ROOT/face.png"] ?: 0)
    }

    @Test
    fun rejectsSizeChangeDuringRead() {
        val posix = validPosix()
        posix.fstatHooks["$ROOT/face.png"] = { call, stat -> if (call >= 1) stat.copy(size = stat.size + 1) else stat }
        assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsShortRead() {
        val posix = validPosix()
        posix.readLimits["$ROOT/face.png"] = 10
        assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun rejectsOpenFailure() {
        val posix = validPosix()
        posix.openFails.add("$ROOT/face.png")
        assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), heads))
    }

    @Test
    fun treatsUnstattableEntryAsNotRegular() {
        val posix = validPosix()
        posix.lstatFails.add("$ROOT/face.png")
        assertCode("E_FS_NOT_REGULAR", reader(posix).read(File(ROOT), heads))
    }

    // ---- B-23 .. B-25: resource discipline ---------------------------------------------------

    @Test
    fun closesEveryOpenedFileOnSuccessAndFailure() {
        val scenarios = linkedMapOf<String, FakePosix>()
        scenarios["success"] = validPosix()
        scenarios["foreign-inode"] = validPosix().apply {
            fstatHooks["$ROOT/face.png"] = { _, stat -> stat.copy(inode = stat.inode + 1) }
        }
        scenarios["size-change"] = validPosix().apply {
            fstatHooks["$ROOT/face.png"] = { call, stat -> if (call >= 1) stat.copy(size = stat.size + 1) else stat }
        }
        scenarios["short-read"] = validPosix().apply { readLimits["$ROOT/face.png"] = 10 }
        for ((name, posix) in scenarios) {
            reader(posix).read(File(ROOT), heads)
            assertTrue("$name: at least one handle opened", posix.openCount > 0)
            assertEquals("$name: opened vs closed", posix.openCount, posix.closeCount)
        }
    }

    @Test
    fun neverThrowsOnRuntimeExceptionFromPosix() {
        val listThrows = validPosix().apply { listThrows = IllegalStateException("list") }
        assertCode("E_FS_ROOT_INVALID", reader(listThrows).read(File(ROOT), heads), "list")

        val rootLstatThrows = validPosix().apply { lstatRuntimeFailures.add(ROOT) }
        assertCode("E_FS_ROOT_INVALID", reader(rootLstatThrows).read(File(ROOT), heads), "root lstat")

        val childLstatThrows = validPosix().apply { lstatRuntimeFailures.add("$ROOT/face.png") }
        assertCode("E_FS_ROOT_INVALID", reader(childLstatThrows).read(File(ROOT), heads), "child lstat")
        assertEquals(childLstatThrows.openCount, childLstatThrows.closeCount)
    }

    @Test
    fun readsOnlyHeadBytesInHeadsMode() {
        val posix = validPosix(pngPadding = 1000 - 33)
        val read = reader(posix).read(File(ROOT), heads)
        assertTrue(read.result.ok)
        for (id in LAYERED_RIG_LAYER_IDS) {
            val path = "$ROOT/$id.png"
            assertEquals(1000, posix.nodes.getValue(path).size.toInt())
            assertEquals("$id.png read bytes", 33L, posix.bytesRead[path])
        }
        assertEquals(Fixtures.rigJson().size.toLong(), posix.bytesRead["$ROOT/rig.json"])
    }

    // ---- B-26: contract delegation -----------------------------------------------------------

    @Test
    fun delegatesSchemaAndPngHeaderErrorsToContract() {
        for (mode in bothModes) {
            val badSchema = validPosix().apply {
                replaceFile("rig.json", String(Fixtures.rigJson()).replace("\"schemaVersion\":1", "\"schemaVersion\":2").toByteArray())
            }
            assertCode("E_SCHEMA_VERSION", reader(badSchema).read(File(ROOT), mode), "schema mode=$mode")

            val badIhdr = validPosix().apply {
                replaceFile("mouth.png", Fixtures.pngHeader(3, 2))
            }
            assertCode("E_PNG_IHDR_MISMATCH", reader(badIhdr).read(File(ROOT), mode), "ihdr mode=$mode")

            val badSignature = validPosix().apply {
                val broken = Fixtures.pngHeader(2, 2).also { it[0] = 0 }
                replaceFile("mouth.png", broken)
            }
            assertCode("E_PNG_HEADER", reader(badSignature).read(File(ROOT), mode), "signature mode=$mode")
        }
    }

    // ---- helpers ------------------------------------------------------------------------------

    private fun reader(posix: LayeredRigPosix) = LayeredRigPosixDirectoryReader(posix)

    private fun assertCode(expected: String, read: LayeredRigDirectoryRead, message: String = "") {
        assertFalse(message, read.result.ok)
        assertEquals(message, expected, read.result.code)
    }

    private fun validPosix(pngPadding: Int = 0): FakePosix = FakePosix().apply {
        addFile("rig.json", Fixtures.rigJson())
        for (id in LAYERED_RIG_LAYER_IDS) addFile("$id.png", Fixtures.png(id, pngPadding))
    }

    private object Fixtures {
        fun rigJson(): ByteArray {
            val ids = LAYERED_RIG_LAYER_IDS
            val layers = ids.joinToString(",") { id ->
                val side = when {
                    id.endsWith("-L") -> "\"L\""
                    id.endsWith("-R") -> "\"R\""
                    else -> "null"
                }
                val source = if (side == "null") id else id.dropLast(2)
                """{"id":"$id","source":"$source","side":$side,"texture":"$id.png","rect":{"x":96,"y":160,"width":2,"height":2},"headWeight":0.7,"depth":0.6,"vertices":[96,160,98,160,96,162,97,160.5],"triangles":[0,1,3,1,2,3,2,0,3]}"""
            }
            val order = ids.reversed().joinToString(",") { "\"$it\"" }
            val json = """{"schemaVersion":1,"width":768,"height":768,"anchors":{"face":[384,240],"neck":[384,400],"mouth":[384,324],"eyes":{"L":{"lashLine":[430,250],"lashDrop":10},"R":{"lashLine":[320,250],"lashDrop":5}}},"drawOrder":[$order],"layers":[$layers]}"""
            return json.toByteArray()
        }

        fun pngHeader(width: Int, height: Int): ByteArray = ByteBuffer.allocate(33)
            .put(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
            .putInt(13).putInt(0x49484452).putInt(width).putInt(height).array()

        /** 33-byte header (2x2) followed by [padding] id-specific bytes, so every texture is distinguishable. */
        fun png(id: String, padding: Int = 0): ByteArray {
            val header = pngHeader(2, 2)
            if (padding == 0) return header
            val tail = ByteArray(padding) { (id.hashCode() + it).toByte() }
            return header + tail
        }
    }

    private class FakePosix : LayeredRigPosix {
        class Node(var kind: LayeredRigEntryKind, var size: Long, var device: Long, var inode: Long, var bytes: ByteArray)

        val nodes = LinkedHashMap<String, Node>()
        var listing: MutableList<String>? = mutableListOf()
        val log = mutableListOf<String>()

        val lstatFails = mutableSetOf<String>()
        val lstatRuntimeFailures = mutableSetOf<String>()
        val openFails = mutableSetOf<String>()
        var listThrows: RuntimeException? = null
        val fstatHooks = mutableMapOf<String, (Int, LayeredRigStat) -> LayeredRigStat>()
        val readLimits = mutableMapOf<String, Int>()

        var afterList: (() -> Unit)? = null
        var onOpen: ((String) -> Unit)? = null
        var onClose: ((Int) -> Unit)? = null

        var openCount = 0
        var closeCount = 0
        var totalBytesRead = 0L
        val bytesRead = mutableMapOf<String, Long>()
        val readCalls = mutableMapOf<String, Int>()
        private val fstatCalls = mutableMapOf<String, Int>()
        private var nextInode = 200L

        init {
            nodes[ROOT] = Node(LayeredRigEntryKind.DIRECTORY, 0, 1, 100, ByteArray(0))
        }

        fun addFile(name: String, bytes: ByteArray) {
            nodes["$ROOT/$name"] = Node(LayeredRigEntryKind.FILE, bytes.size.toLong(), 1, nextInode++, bytes)
            listing!!.add(name)
        }

        fun replaceFile(name: String, bytes: ByteArray) {
            val node = nodes.getValue("$ROOT/$name")
            node.bytes = bytes
            node.size = bytes.size.toLong()
        }

        fun removeFile(name: String) {
            nodes.remove("$ROOT/$name")
            listing!!.remove(name)
        }

        private fun stat(path: String): LayeredRigStat {
            val node = nodes[path] ?: throw IOException("ENOENT $path")
            return LayeredRigStat(node.kind, node.size, node.device, node.inode)
        }

        override fun lstat(path: String): LayeredRigStat {
            log.add("lstat:$path")
            if (path in lstatRuntimeFailures) throw IllegalStateException("lstat $path")
            if (path in lstatFails) throw IOException("lstat $path")
            return stat(path)
        }

        override fun list(path: String): Array<String>? {
            log.add("list:$path")
            listThrows?.let { throw it }
            val names = listing?.toTypedArray() ?: return null
            afterList?.invoke()
            return names
        }

        override fun open(path: String): LayeredRigPosixFile {
            log.add("open:$path")
            if (path in openFails) throw IOException("ELOOP $path")
            onOpen?.invoke(path)
            if (path !in nodes) throw IOException("ENOENT $path")
            openCount++
            return FakeFile(path)
        }

        private inner class FakeFile(private val path: String) : LayeredRigPosixFile {
            private var position = 0
            private var closed = false

            override fun fstat(): LayeredRigStat {
                val call = fstatCalls.merge(path, 1, Int::plus)!! - 1
                val actual = stat(path)
                return fstatHooks[path]?.invoke(call, actual) ?: actual
            }

            override fun read(buffer: ByteArray, offset: Int, count: Int): Int {
                readCalls.merge(path, 1, Int::plus)
                val bytes = nodes.getValue(path).bytes
                val limit = readLimits[path] ?: Int.MAX_VALUE
                val allowed = minOf(count, bytes.size - position, limit - position)
                if (allowed <= 0) return 0
                System.arraycopy(bytes, position, buffer, offset, allowed)
                position += allowed
                totalBytesRead += allowed
                bytesRead.merge(path, allowed.toLong(), Long::plus)
                return allowed
            }

            override fun close() {
                if (closed) return
                closed = true
                closeCount++
                onClose?.invoke(closeCount)
            }
        }
    }

    private companion object {
        const val ROOT = "/pkg/layered-rig-packages/sample"
        const val ALL_ENTRY_COUNT = 21
    }
}
