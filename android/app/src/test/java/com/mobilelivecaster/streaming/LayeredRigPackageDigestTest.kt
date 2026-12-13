package com.mobilelivecaster.streaming

import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Random
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * PR 6 acceptance tests (SPEC section 8.1, D-1 .. D-12): the content address of a layered-rig package.
 * The expected values are computed independently of the production code (golden constants and a hand-assembled reference).
 */
class LayeredRigPackageDigestTest {
    @get:Rule
    val temp = TemporaryFolder()

    private val fileNames: List<String> = listOf("rig.json") + LAYERED_RIG_LAYER_IDS.map { "$it.png" }

    @Test
    fun domainTagAndPrefixMatchTheIosContract() {
        assertEquals("mlc-layered-rig-package-v1\n", LayeredRigPackageDigest.DOMAIN_TAG)
        val ascii = LayeredRigPackageDigest.DOMAIN_TAG.toByteArray(Charsets.US_ASCII)
        assertEquals(27, ascii.size)
        assertEquals(LayeredRigPackageDigest.DOMAIN_TAG, String(ascii, Charsets.US_ASCII))
        assertEquals("rig-", LayeredRigPackageDigest.PACKAGE_ID_PREFIX)
    }

    @Test
    fun fileNamesAreRigJsonThenLayersInContractOrder() {
        val names = LayeredRigPackageDigest.FILE_NAMES
        assertEquals(21, names.size)
        assertEquals("rig.json", names[0])
        assertEquals(LAYERED_RIG_LAYER_IDS.map { "$it.png" }, names.drop(1))
        assertEquals(fileNames, names)
    }

    @Test
    fun goldenDigestForEmptyFiles() {
        val files = fileNames.map { it to ByteArray(0) }
        assertEquals(G1, LayeredRigPackageDigest.digest(files))
    }

    @Test
    fun goldenDigestForNameBytes() {
        val files = fileNames.mapIndexed { index, name ->
            name to if (index == 0) "{}".toByteArray(Charsets.US_ASCII) else LAYERED_RIG_LAYER_IDS[index - 1].toByteArray(Charsets.US_ASCII)
        }
        assertEquals(G2, LayeredRigPackageDigest.digest(files))
    }

    @Test
    fun goldenDigestForSizedFiles() {
        val files = fileNames.mapIndexed { index, name ->
            name to if (index == 0) {
                "{}".toByteArray(Charsets.US_ASCII)
            } else {
                val i = index - 1
                ByteArray((i + 1) * 1000) { i.toByte() }
            }
        }
        assertEquals(G3, LayeredRigPackageDigest.digest(files))
    }

    @Test
    fun lengthPrefixSeparatesAdjacentFiles() {
        val a = fileNames.map { name -> name to if (name == "back-hair.png") "AB".toByteArray(Charsets.US_ASCII) else ByteArray(0) }
        val b = fileNames.map { name ->
            name to when (name) {
                "back-hair.png" -> "A".toByteArray(Charsets.US_ASCII)
                "legwear.png" -> "B".toByteArray(Charsets.US_ASCII)
                else -> ByteArray(0)
            }
        }
        val digestA = LayeredRigPackageDigest.digest(a)
        val digestB = LayeredRigPackageDigest.digest(b)
        assertEquals(G4A, digestA)
        assertEquals(G4B, digestB)
        assertNotEquals(digestA, digestB)
    }

    @Test
    fun rejectsWrongNameSequences() {
        val valid = fileNames.map { it to ByteArray(0) }
        assertNotNull(LayeredRigPackageDigest.digest(valid))

        val missingOne = valid.filterIndexed { index, _ -> index != 5 }
        val swappedAdjacent = valid.toMutableList().also {
            val first = it[3]
            it[3] = it[4]
            it[4] = first
        }
        val extra = valid + ("extra.png" to ByteArray(0))
        val duplicated = valid.toMutableList().also { it[7] = it[6] }
        val upperCased = valid.toMutableList().also { it[9] = "Face.png" to ByteArray(0) }

        assertNull("missing file", LayeredRigPackageDigest.digest(missingOne))
        assertNull("swapped adjacent files", LayeredRigPackageDigest.digest(swappedAdjacent))
        assertNull("extra file", LayeredRigPackageDigest.digest(extra))
        assertNull("duplicated file", LayeredRigPackageDigest.digest(duplicated))
        assertNull("upper-cased name", LayeredRigPackageDigest.digest(upperCased))
        assertNull("empty list", LayeredRigPackageDigest.digest(emptyList<Pair<String, ByteArray>>()))
    }

    @Test
    fun matchesAnIndependentReferenceComputation() {
        val random = Random(20261214L)
        val files = fileNames.map { name ->
            val bytes = ByteArray(random.nextInt(2001))
            random.nextBytes(bytes)
            name to bytes
        }
        val concatenated = ByteArrayOutputStream()
        concatenated.write("mlc-layered-rig-package-v1\n".toByteArray(Charsets.US_ASCII))
        for ((name, bytes) in files) {
            concatenated.write(name.toByteArray(Charsets.UTF_8))
            concatenated.write(0)
            concatenated.write(ByteBuffer.allocate(8).putLong(bytes.size.toLong()).array())
            concatenated.write(bytes)
        }
        val expected = MessageDigest.getInstance("SHA-256").digest(concatenated.toByteArray())
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }

        assertEquals(expected, LayeredRigPackageDigest.digest(files))
        assertEquals(64, expected.length)
        assertEquals("rig-$expected", LayeredRigPackageDigest.packageId(expected))
    }

    @Test
    fun directoryDigestEqualsFilesDigest() {
        val directory = Pr6PackageFixtures.writePackage(File(temp.root, "package"))
        val fromDirectory = LayeredRigPackageDigest.digest(directory)
        assertNull(fromDirectory.code)
        assertNotNull(fromDirectory.digest)
        assertEquals(LayeredRigPackageDigest.digest(Pr6PackageFixtures.files()), fromDirectory.digest)
        assertEquals(Pr6PackageFixtures.expectedDigest(Pr6PackageFixtures.files()), fromDirectory.digest)
    }

    @Test
    fun directoryDigestReturnsTheContractCode() {
        val linked = Pr6PackageFixtures.writePackage(File(temp.root, "linked"))
        val target = File(temp.newFolder("link-target"), "real.png")
        target.writeBytes(Pr6PackageFixtures.files().first { it.first == "face.png" }.second)
        assertTrue(File(linked, "face.png").delete())
        Files.createSymbolicLink(File(linked, "face.png").toPath(), target.toPath())
        assertEquals(LayeredRigDirectoryDigest(null, "E_FS_SYMLINK"), LayeredRigPackageDigest.digest(linked))

        val extra = Pr6PackageFixtures.writePackage(File(temp.root, "extra"))
        File(extra, "notes.txt").writeText("x")
        assertEquals(LayeredRigDirectoryDigest(null, "E_FS_UNEXPECTED_ENTRY"), LayeredRigPackageDigest.digest(extra))
    }

    @Test
    fun publishedNameRequiresPrefixAndIdPattern() {
        val expectations = listOf(
            "rig-" + "0123456789abcdef".repeat(4) to true,
            "rig-a" to true,
            "rig-" to true,
            "RIG-a" to false,
            ".staging-1" to false,
            "live2d-package-a" to false,
            "rig-" + "a".repeat(93) to false,
            "rig-a/b" to false,
            "rig-ａ" to false,
            "rig-a\n" to false,
        )
        for ((name, expected) in expectations) {
            assertEquals("isPublishedPackageName(${name.replace("\n", "\\n")})", expected, LayeredRigPackageDigest.isPublishedPackageName(name))
        }
    }

    @Test
    fun validPackageIdAgreesWithTheReferencePolicy() {
        val root = File(temp.root, "layered-rig-packages")
        val names = listOf(
            "rig-" + "0123456789abcdef".repeat(4),
            "rig-a",
            "rig-",
            "RIG-a",
            ".staging-1",
            "live2d-package-a",
            "rig-" + "a".repeat(93),
            "rig-a/b",
            "rig-ａ",
            "rig-a\n",
            "a",
            "_a",
            "a".repeat(96),
            "a".repeat(97),
            "",
        )
        for (name in names) {
            val viaPolicy = LayeredRigPackageReferencePolicy.resolve(root.absolutePath + "/" + name, root) != null
            assertEquals("isValidPackageId(${name.replace("\n", "\\n")})", viaPolicy, LayeredRigPackageDigest.isValidPackageId(name))
        }
        assertTrue(LayeredRigPackageDigest.isValidPackageId("a"))
        assertFalse(LayeredRigPackageDigest.isValidPackageId("_a"))
        assertTrue(LayeredRigPackageDigest.isValidPackageId("a".repeat(96)))
        assertFalse(LayeredRigPackageDigest.isValidPackageId("a".repeat(97)))
        assertFalse(LayeredRigPackageDigest.isValidPackageId(""))
    }

    private companion object {
        const val G1 = "10f4d8f93c42c4f2c964e74997851094c587f2ae49bf851f2f6e45222c67fcf2"
        const val G2 = "d98a895b173615f5302b15948751e92aa8fb59c48ce5987ae9f184bf02b9919c"
        const val G3 = "71cf7dbb38fcf0e5fdad44e4acad4aea4a544d42a7c92ad57606860cff84d9a2"
        const val G4A = "5c6d7f1bb7abc86f2d6204f10d7454fab6d711b74512dfcfe832ae23b9f911a8"
        const val G4B = "2d357fd24044729e5243f125c7cd9ed493a255faf722ea4327e96bd488f54479"
    }
}

/**
 * Shared test material for the PR 6 Kotlin acceptance tests. Valid packages are built from the PR 1 fixture `base`
 * (rig.json from `base.rig`, every PNG as its 33-byte IHDR head from `base.entries`), exactly like the PR 1 contract test.
 * `variant` changes the `source` string of the first layer, which changes the content address and keeps the package valid.
 */
internal object Pr6PackageFixtures {
    private const val FIXTURE_PATH = "src/domain/__fixtures__/layered-rig-package-contract.json"

    private val fixtureFile: File = generateSequence(File("").canonicalFile) { it.parentFile }
        .map { File(it, FIXTURE_PATH) }
        .first { it.isFile }
    private val fixture = JSONObject(fixtureFile.readText(Charsets.UTF_8))
    private val baseRig: JSONObject = fixture.getJSONObject("base").getJSONObject("rig")
    private val baseEntries: JSONArray = fixture.getJSONObject("base").getJSONArray("entries")

    val fileNames: List<String> = listOf("rig.json") + LAYERED_RIG_LAYER_IDS.map { "$it.png" }

    fun hexToBytes(hex: String): ByteArray = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    fun bytesToHex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }

    fun rigJson(variant: Int = 0): ByteArray {
        val rig = JSONObject(baseRig.toString())
        if (variant != 0) {
            val layer = rig.getJSONArray("layers").getJSONObject(0)
            layer.put("source", layer.getString("source") + " v$variant")
        }
        return rig.toString().toByteArray(Charsets.UTF_8)
    }

    fun pngHead(name: String): ByteArray {
        for (index in 0 until baseEntries.length()) {
            val entry = baseEntries.getJSONObject(index)
            if (entry.getString("name") == name) return hexToBytes(entry.getString("headHex"))
        }
        throw AssertionError("fixture has no entry named $name")
    }

    /** The 21 package files in contract order. */
    fun files(variant: Int = 0): List<Pair<String, ByteArray>> =
        fileNames.map { name -> name to if (name == "rig.json") rigJson(variant) else pngHead(name) }

    /** Creates [directory] (and parents) and writes a valid package into it. */
    fun writePackage(directory: File, variant: Int = 0): File {
        check(directory.isDirectory || directory.mkdirs()) { "cannot create $directory" }
        for ((name, bytes) in files(variant)) File(directory, name).writeBytes(bytes)
        return directory
    }

    /** SHA-256 over the documented concatenation, computed without any production code. */
    fun expectedDigest(files: List<Pair<String, ByteArray>>): String {
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update("mlc-layered-rig-package-v1\n".toByteArray(Charsets.US_ASCII))
        for ((name, bytes) in files) {
            digest.update(name.toByteArray(Charsets.UTF_8))
            digest.update(0)
            digest.update(ByteBuffer.allocate(8).putLong(bytes.size.toLong()).array())
            digest.update(bytes)
        }
        return bytesToHex(digest.digest())
    }

    fun expectedPackageHash(variant: Int = 0): String = expectedDigest(files(variant))

    fun expectedPackageId(variant: Int = 0): String = "rig-" + expectedPackageHash(variant)
}
