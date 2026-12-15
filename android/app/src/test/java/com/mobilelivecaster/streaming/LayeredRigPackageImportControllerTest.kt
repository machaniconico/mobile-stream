package com.mobilelivecaster.streaming

import java.io.File
import java.nio.file.Files
import java.util.concurrent.locks.ReentrantLock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** PR 6 acceptance tests (SPEC section 8.5, IC-1 .. IC-9 and SP-1 .. SP-3): the import controller and the source policy. */
class LayeredRigPackageImportControllerTest {
    @get:Rule
    val temp = TemporaryFolder()

    private var sequence = 0

    // ---- controller --------------------------------------------------------------------------

    @Test
    fun rejectsWhenTheFeatureIsDisabled() {
        val filesDir = newFilesDir()
        val controller = controller(filesDir, featureEnabled = false)

        val outcome = controller.prepare(sourceOf(0), emptyList(), { true })

        val rejected = outcome as? LayeredRigPackageImportController.Outcome.Rejected
            ?: throw AssertionError("expected a rejection but was $outcome")
        assertEquals("layered_rig_feature_disabled", rejected.code)
        assertFalse(rootOf(filesDir).exists())
    }

    @Test
    fun rejectsAnUntrustedSource() {
        val controller = controller(newFilesDir())

        val outcome = controller.prepare(null, emptyList(), { true })

        val rejected = outcome as? LayeredRigPackageImportController.Outcome.Rejected
            ?: throw AssertionError("expected a rejection but was $outcome")
        assertEquals("layered_rig_source_untrusted", rejected.code)
    }

    @Test
    fun stagesAndReturnsIdAndHash() {
        val filesDir = newFilesDir()
        val controller = controller(filesDir)

        val outcome = controller.prepare(sourceOf(0), emptyList(), { true })

        val staged = outcome as? LayeredRigPackageImportController.Outcome.Staged
            ?: throw AssertionError("expected Staged but was $outcome")
        assertEquals(Pr6PackageFixtures.expectedPackageHash(0), staged.packageHash)
        assertEquals("rig-" + staged.packageHash, staged.packageId)
        assertTrue(File(rootOf(filesDir), staged.packageId).isDirectory)
    }

    @Test
    fun mapsStagingCodesLikeIos() {
        val table = linkedMapOf(
            "E_RIG_STAGE_SOURCE_CHANGED" to "layered_rig_package_invalid",
            "E_RIG_STAGE_SOURCE_INVALID" to "layered_rig_package_invalid",
            "E_RIG_STAGE_PACKAGE_ID" to "layered_rig_package_invalid",
            "E_RIG_STAGE_ROOT_INVALID" to "layered_rig_storage_unavailable",
            "E_RIG_STAGE_QUOTA" to "layered_rig_storage_quota",
            "E_RIG_STAGE_CANCELLED" to "layered_rig_import_cancelled",
            "E_RIG_STAGE_IO" to "layered_rig_import_failed",
            "E_RIG_STAGE_FUTURE" to "layered_rig_import_failed",
        )
        for ((input, expected) in table) {
            assertEquals(input, expected to input, LayeredRigPackageImportController.rejection(input))
        }
        for (code in LAYERED_RIG_ERROR_CODES + "E_FS_SYMLINK") {
            assertEquals(code, "layered_rig_package_invalid" to code, LayeredRigPackageImportController.rejection(code))
        }

        val failing = LayeredRigPackageSource { throw IllegalStateException("the source exploded") }
        val outcome = controller(newFilesDir()).prepare(failing, emptyList(), { true })
        val rejected = outcome as? LayeredRigPackageImportController.Outcome.Rejected
            ?: throw AssertionError("expected a rejection but was $outcome")
        assertEquals("layered_rig_import_failed", rejected.code)
    }

    @Test
    fun sanitizesRequestedRetainIds() {
        val raw: List<Any?> = listOf("rig-a", 1, null, "../x", "rig-a", "")

        assertEquals(setOf("rig-a"), LayeredRigPackageImportController.sanitizeRetainIds(raw))
    }

    @Test
    fun retainsRequestedAndBroadcastIds() {
        val filesDir = newFilesDir()
        val a = placePackage(filesDir, 1)
        val b = placePackage(filesDir, 2)
        val c = placePackage(filesDir, 3)
        val controller = controller(filesDir, broadcastRetained = { setOf(b) })

        val outcome = controller.prepare(sourceOf(4), listOf<Any?>(a), { true })

        val staged = outcome as? LayeredRigPackageImportController.Outcome.Staged
            ?: throw AssertionError("expected Staged but was $outcome")
        assertEquals(listOf(a, b, staged.packageId).sorted(), published(filesDir))
        assertFalse(File(rootOf(filesDir), c).exists())
    }

    @Test
    fun discardWorksWhileTheFeatureIsDisabled() {
        val filesDir = newFilesDir()
        val id = placePackage(filesDir, 1)
        val controller = controller(filesDir, featureEnabled = false)

        assertEquals(LayeredRigPackageImportController.Outcome.Discarded(true), controller.discard(id))
        assertFalse(File(rootOf(filesDir), id).exists())
    }

    @Test
    fun discardKeepsBroadcastRetainedIds() {
        val filesDir = newFilesDir()
        val id = placePackage(filesDir, 1)
        val controller = controller(filesDir, broadcastRetained = { setOf(id) })

        assertEquals(LayeredRigPackageImportController.Outcome.Discarded(false), controller.discard(id))

        for ((name, bytes) in Pr6PackageFixtures.files(1)) {
            assertTrue(name, bytes.contentEquals(File(File(rootOf(filesDir), id), name).readBytes()))
        }
        assertEquals(listOf(id), published(filesDir))
    }

    @Test
    fun discardMapsAnInvalidId() {
        val controller = controller(newFilesDir())

        assertEquals(
            LayeredRigPackageImportController.Outcome.Rejected("layered_rig_package_invalid", "E_RIG_STAGE_PACKAGE_ID"),
            controller.discard("../x"),
        )
    }

    // ---- source policy -----------------------------------------------------------------------

    @Test
    fun resolvesContentUrisForProviderClassification() {
        val roots = emptyList<File>()

        for (raw in listOf("content://a/tree/b", "CONTENT://a/tree/b", "  content://a/tree/b\n")) {
            assertEquals(
                raw,
                LayeredRigImportSourcePolicy.Resolution.ContentUri(raw.trim()),
                LayeredRigImportSourcePolicy.resolve(raw, roots),
            )
        }
    }

    @Test
    fun resolvesAppOwnedPathsOnly() {
        val filesDir = newFilesDir()
        val cacheDir = temp.newFolder("cache")
        val roots = listOf(filesDir, cacheDir)
        val inside = File(File(filesDir, "inbox"), "package").also { assertTrue(it.mkdirs()) }
        val outsideDirectory = File(File(temp.root, "elsewhere"), "package").also { assertTrue(it.mkdirs()) }
        val escapeLink = File(filesDir, "escape")
        Files.createSymbolicLink(escapeLink.toPath(), outsideDirectory.toPath())

        assertEquals(
            LayeredRigImportSourcePolicy.Resolution.LocalDirectory(File(inside.absolutePath)),
            LayeredRigImportSourcePolicy.resolve(inside.absolutePath, roots),
        )
        assertEquals(
            LayeredRigImportSourcePolicy.Resolution.LocalDirectory(File(inside.absolutePath)),
            LayeredRigImportSourcePolicy.resolve("file://" + inside.absolutePath, roots),
        )
        val untrusted = LayeredRigImportSourcePolicy.Resolution.Untrusted
        assertEquals(untrusted, LayeredRigImportSourcePolicy.resolve(outsideDirectory.absolutePath, roots))
        assertEquals(untrusted, LayeredRigImportSourcePolicy.resolve(filesDir.absolutePath + "/../elsewhere/package", roots))
        assertEquals(untrusted, LayeredRigImportSourcePolicy.resolve(escapeLink.absolutePath, roots))
    }

    @Test
    fun rejectsEverythingElse() {
        val filesDir = newFilesDir()
        val roots = listOf(filesDir)
        val inputs = listOf(
            "",
            "   ",
            "http://x",
            "asset://x",
            filesDir.absolutePath + "\u0000/package",
            "relative/path",
            "package",
        )
        for (raw in inputs) {
            assertEquals(
                raw.replace("\u0000", "<NUL>"),
                LayeredRigImportSourcePolicy.Resolution.Untrusted,
                LayeredRigImportSourcePolicy.resolve(raw, roots),
            )
        }
    }

    // ---- helpers -----------------------------------------------------------------------------

    private fun newFilesDir(): File = temp.newFolder("files-${sequence++}")

    private fun rootOf(filesDir: File): File = LayeredRigPackageReferencePolicy.packagesRoot(filesDir)

    private fun controller(
        filesDir: File,
        featureEnabled: Boolean = true,
        broadcastRetained: () -> Set<String> = { emptySet() },
    ) = LayeredRigPackageImportController(filesDir, featureEnabled, broadcastRetained, ReentrantLock())

    private fun sourceOf(variant: Int): LayeredRigDirectoryPackageSource =
        LayeredRigDirectoryPackageSource(Pr6PackageFixtures.writePackage(temp.newFolder("source-${sequence++}"), variant))

    private fun placePackage(filesDir: File, variant: Int): String {
        val id = Pr6PackageFixtures.expectedPackageId(variant)
        Pr6PackageFixtures.writePackage(File(rootOf(filesDir), id), variant)
        return id
    }

    private fun published(filesDir: File): List<String> =
        rootOf(filesDir).list().orEmpty().filter { LayeredRigPackageDigest.isPublishedPackageName(it) }.sorted()
}
