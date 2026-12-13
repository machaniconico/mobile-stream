package com.mobilelivecaster.streaming

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.util.Random
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** PR 6 acceptance tests (SPEC section 8.2, SRC-1 .. SRC-11): reading a package from a directory or a document-tree listing. */
class LayeredRigPackageSourceTest {
    @get:Rule
    val temp = TemporaryFolder()

    private val names = Pr6PackageFixtures.fileNames
    private val validContents: Map<String, ByteArray> get() = Pr6PackageFixtures.files().toMap()

    // ---- directory source ---------------------------------------------------------------------

    @Test
    fun directorySourceReturnsTheValidatedBytes() {
        val directory = Pr6PackageFixtures.writePackage(temp.newFolder("package"))
        val ok = expectOk(LayeredRigDirectoryPackageSource(directory).read { true })

        assertArrayEquals(File(directory, "rig.json").readBytes(), ok.rigJson)
        assertEquals(20, ok.textures.size)
        assertEquals(names.drop(1), ok.textures.keys.toList())
        for ((name, bytes) in ok.textures) assertArrayEquals(name, File(directory, name).readBytes(), bytes)
    }

    @Test
    fun directorySourceReturnsTheContractCode() {
        val linked = Pr6PackageFixtures.writePackage(temp.newFolder("linked"))
        val target = File(temp.newFolder("link-target"), "real.png")
        target.writeBytes(Pr6PackageFixtures.pngHead("face.png"))
        assertTrue(File(linked, "face.png").delete())
        Files.createSymbolicLink(File(linked, "face.png").toPath(), target.toPath())
        assertEquals(LayeredRigPackageSourceRead.Rejected("E_FS_SYMLINK"), LayeredRigDirectoryPackageSource(linked).read { true })

        val real = Pr6PackageFixtures.writePackage(temp.newFolder("real-root"))
        val rootLink = File(temp.root, "root-link")
        Files.createSymbolicLink(rootLink.toPath(), real.toPath())
        assertEquals(LayeredRigPackageSourceRead.Rejected("E_FS_ROOT_INVALID"), LayeredRigDirectoryPackageSource(rootLink).read { true })

        val missing = Pr6PackageFixtures.writePackage(temp.newFolder("missing"))
        assertTrue(File(missing, "mouth.png").delete())
        assertEquals(LayeredRigPackageSourceRead.Rejected("E_FS_MISSING_TEXTURE"), LayeredRigDirectoryPackageSource(missing).read { true })
    }

    @Test
    fun directorySourceHonoursCancellation() {
        val directory = Pr6PackageFixtures.writePackage(temp.newFolder("package"))
        val cancelled = LayeredRigPackageSourceRead.Rejected("E_RIG_STAGE_CANCELLED")

        assertEquals(cancelled, LayeredRigDirectoryPackageSource(directory).read { false })

        var calls = 0
        val afterTheRead = LayeredRigDirectoryPackageSource(directory).read { calls++ == 0 }
        assertEquals("the flag is checked again after reading", cancelled, afterTheRead)
        assertTrue("shouldContinue was consulted at least twice but was $calls", calls >= 2)
    }

    // ---- listing source -----------------------------------------------------------------------

    @Test
    fun listingSourceReturnsTheValidatedBytes() {
        val contents = validContents
        val listing = FakeListing(entriesOf(contents.keys.shuffled(Random(11L))), contents)

        val ok = expectOk(LayeredRigListingPackageSource(listing).read { true })

        assertArrayEquals(contents.getValue("rig.json"), ok.rigJson)
        assertEquals(20, ok.textures.size)
        assertEquals(names.drop(1), ok.textures.keys.toList())
        for ((name, bytes) in ok.textures) assertArrayEquals(name, contents.getValue(name), bytes)
    }

    @Test
    fun listingSourceRejectsAnUnreadableTree() {
        val expected = LayeredRigPackageSourceRead.Rejected("E_FS_ROOT_INVALID")

        val unlistable = FakeListing(null, validContents)
        assertEquals(expected, LayeredRigListingPackageSource(unlistable).read { true })
        assertEquals(0, unlistable.openCount)

        val throwing = FakeListing(entriesOf(validContents.keys), validContents, failEntries = true)
        assertEquals(expected, LayeredRigListingPackageSource(throwing).read { true })
        assertEquals(0, throwing.openCount)
    }

    @Test
    fun listingSourceAppliesTheEntryRules() {
        val contents = validContents
        val all = entriesOf(contents.keys)
        val cases = listOf(
            Triple("extra notes.txt", all + LayeredRigSourceEntry("notes.txt", false, "t-notes"), "E_FS_UNEXPECTED_ENTRY"),
            Triple("duplicate face.png", all + LayeredRigSourceEntry("face.png", false, "t-face-2"), "E_FS_UNEXPECTED_ENTRY"),
            Triple("face.png is a directory", all.map { if (it.name == "face.png") it.copy(isDirectory = true) else it }, "E_FS_NOT_REGULAR"),
            Triple("rig.json missing", all.filter { it.name != "rig.json" }, "E_FS_MISSING_RIG_JSON"),
            Triple("a png missing", all.filter { it.name != "mouth.png" }, "E_FS_MISSING_TEXTURE"),
            Triple("path separator in a name", all + LayeredRigSourceEntry("a/b", false, "t-ab"), "E_FS_PATH_ESCAPE"),
        )
        for ((label, entries, code) in cases) {
            val listing = FakeListing(entries, contents)
            assertEquals(label, LayeredRigPackageSourceRead.Rejected(code), LayeredRigListingPackageSource(listing).read { true })
            assertEquals("$label: nothing may be opened", 0, listing.openCount)
        }
    }

    @Test
    fun listingSourceBoundsWhatItReads() {
        val oneMiB = 1 shl 20

        val bigRig = validContents.toMutableMap().also { it["rig.json"] = ByteArray(oneMiB) { ' '.code.toByte() } }
        val bigRigListing = FakeListing(entriesOf(bigRig.keys), bigRig)
        assertEquals(LayeredRigPackageSourceRead.Rejected("E_JSON_TOO_LARGE"), LayeredRigListingPackageSource(bigRigListing).read { true })
        assertReadsWithinTheLimits(bigRigListing)

        val bigPng = validContents.toMutableMap().also { it["face.png"] = padded(Pr6PackageFixtures.pngHead("face.png"), oneMiB) }
        val bigPngListing = FakeListing(entriesOf(bigPng.keys), bigPng)
        assertEquals(LayeredRigPackageSourceRead.Rejected("E_PNG_TOO_LARGE"), LayeredRigListingPackageSource(bigPngListing).read { true })
        assertReadsWithinTheLimits(bigPngListing)

        val bigTotal = validContents.toMutableMap().also { map ->
            for (name in names.drop(1)) map[name] = padded(Pr6PackageFixtures.pngHead(name), 200 * 1024)
        }
        val bigTotalListing = FakeListing(entriesOf(bigTotal.keys), bigTotal)
        assertEquals(LayeredRigPackageSourceRead.Rejected("E_PNG_TOTAL_TOO_LARGE"), LayeredRigListingPackageSource(bigTotalListing).read { true })
        assertReadsWithinTheLimits(bigTotalListing)
    }

    @Test
    fun listingSourceReportsUnreadableFilesAsChanged() {
        val expected = LayeredRigPackageSourceRead.Rejected("E_RIG_STAGE_SOURCE_CHANGED")
        for ((label, listing) in unreadableListings()) {
            assertEquals(label, expected, LayeredRigListingPackageSource(listing).read { true })
        }
    }

    @Test
    fun listingSourceClosesEveryStream() {
        val healthy = FakeListing(entriesOf(validContents.keys), validContents)
        expectOk(LayeredRigListingPackageSource(healthy).read { true })
        assertTrue(healthy.streams.isNotEmpty())
        assertTrue("healthy read leaked a stream", healthy.streams.all { it.closed })

        for ((label, listing) in unreadableListings()) {
            LayeredRigListingPackageSource(listing).read { true }
            assertTrue("$label leaked a stream", listing.streams.all { it.closed })
        }
    }

    @Test
    fun listingSourceHonoursCancellation() {
        val contents = validContents
        val listing = FakeListing(entriesOf(contents.keys), contents)

        val result = LayeredRigListingPackageSource(listing).read { listing.openCount < 4 }

        assertEquals(LayeredRigPackageSourceRead.Rejected("E_RIG_STAGE_CANCELLED"), result)
        assertEquals(4, listing.openCount)
        assertTrue(listing.streams.all { it.closed })
    }

    @Test
    fun listingSourceReturnsContentCodes() {
        val mismatchedHead = Pr6PackageFixtures.pngHead("face.png").also { it[19] = (it[19] + 1).toByte() }
        val ihdr = validContents.toMutableMap().also { it["face.png"] = mismatchedHead }
        assertEquals(
            LayeredRigPackageSourceRead.Rejected("E_PNG_IHDR_MISMATCH"),
            LayeredRigListingPackageSource(FakeListing(entriesOf(ihdr.keys), ihdr)).read { true },
        )

        val bom = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + Pr6PackageFixtures.rigJson()
        val withBom = validContents.toMutableMap().also { it["rig.json"] = bom }
        assertEquals(
            LayeredRigPackageSourceRead.Rejected("E_JSON_ENCODING"),
            LayeredRigListingPackageSource(FakeListing(entriesOf(withBom.keys), withBom)).read { true },
        )
    }

    // ---- fixtures -----------------------------------------------------------------------------

    private fun unreadableListings(): List<Pair<String, FakeListing>> {
        val contents = validContents
        val entries = entriesOf(contents.keys)
        return listOf(
            "open returns null" to FakeListing(entries, contents) { listing, name -> if (name == "face.png") null else listing.stream(name) },
            "open throws" to FakeListing(entries, contents) { listing, name ->
                if (name == "nose.png") throw IOException("provider went away") else listing.stream(name)
            },
            "read fails midway" to FakeListing(entries, contents) { listing, name ->
                if (name == "mouth.png") listing.stream(name, failAfter = 10) else listing.stream(name)
            },
        )
    }

    private fun assertReadsWithinTheLimits(listing: FakeListing) {
        assertTrue("no stream was opened", listing.streams.isNotEmpty())
        for ((index, stream) in listing.streams.withIndex()) {
            val name = listing.streamNames[index]
            val limit = if (name == "rig.json") 262_144 else 524_288
            assertTrue("$name read ${stream.consumed} bytes, more than ${limit + 1}", stream.consumed <= limit + 1)
            assertTrue("$name was not closed", stream.closed)
        }
    }

    private fun padded(head: ByteArray, size: Int): ByteArray = head + ByteArray(size - head.size)

    private fun entriesOf(entryNames: Collection<String>): List<LayeredRigSourceEntry> =
        entryNames.map { LayeredRigSourceEntry(it, false, "token-$it") }

    private fun expectOk(result: LayeredRigPackageSourceRead): LayeredRigPackageSourceRead.Ok =
        result as? LayeredRigPackageSourceRead.Ok ?: throw AssertionError("expected Ok but was $result")

    private class CountingStream(private val bytes: ByteArray, private val failAfter: Int = -1) : InputStream() {
        private var position = 0
        var consumed = 0
            private set
        var closed = false
            private set

        override fun read(): Int {
            val single = ByteArray(1)
            val count = read(single, 0, 1)
            return if (count <= 0) -1 else single[0].toInt() and 0xff
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (length == 0) return 0
            if (failAfter >= 0 && consumed >= failAfter) throw IOException("read failed after $failAfter bytes")
            if (position >= bytes.size) return -1
            val allowed = if (failAfter >= 0) minOf(length, failAfter - consumed) else length
            val count = minOf(allowed, bytes.size - position)
            System.arraycopy(bytes, position, buffer, offset, count)
            position += count
            consumed += count
            return count
        }

        override fun close() {
            closed = true
        }
    }

    private class FakeListing(
        private val listed: List<LayeredRigSourceEntry>?,
        private val contents: Map<String, ByteArray>,
        private val failEntries: Boolean = false,
        private val opener: ((FakeListing, String) -> InputStream?)? = null,
    ) : LayeredRigSourceListing {
        val streams = mutableListOf<CountingStream>()
        val streamNames = mutableListOf<String>()
        var openCount = 0
            private set

        fun stream(name: String, failAfter: Int = -1): CountingStream =
            CountingStream(contents.getValue(name), failAfter).also {
                streams.add(it)
                streamNames.add(name)
            }

        override fun entries(): List<LayeredRigSourceEntry>? {
            if (failEntries) throw IllegalStateException("the tree is no longer readable")
            return listed
        }

        @Throws(IOException::class)
        override fun open(entry: LayeredRigSourceEntry): InputStream? {
            openCount++
            val custom = opener
            return if (custom != null) custom(this, entry.name) else stream(entry.name)
        }
    }
}
