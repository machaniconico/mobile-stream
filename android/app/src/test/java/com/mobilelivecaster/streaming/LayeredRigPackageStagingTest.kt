package com.mobilelivecaster.streaming

import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.PosixFilePermissions
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.Condition
import java.util.concurrent.locks.Lock
import java.util.concurrent.locks.ReentrantLock
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** PR 6 acceptance tests (SPEC section 8.3, ST-1 .. ST-19 and DS-1 .. DS-6): atomic, content-addressed staging of a package. */
class LayeredRigPackageStagingTest {
    @get:Rule
    val temp = TemporaryFolder()

    private var sequence = 0

    // ---- stage: publication ------------------------------------------------------------------

    @Test
    fun publishesACompletePackageUnderItsContentId() {
        val filesDir = newFilesDir()
        val result = stage(sourceOf(0), filesDir)

        val hash = Pr6PackageFixtures.expectedPackageHash(0)
        assertEquals("rig-$hash", result.packageId)
        assertEquals(hash, result.packageHash)
        assertFalse(result.alreadyPresent)

        val directory = File(rootOf(filesDir), result.packageId)
        assertEquals("rwx------", permissions(directory))
        assertEquals(Pr6PackageFixtures.fileNames.sorted(), directory.list()!!.sorted())
        for ((name, bytes) in Pr6PackageFixtures.files(0)) {
            val file = File(directory, name)
            assertTrue("$name must be a regular file", Files.isRegularFile(file.toPath(), LinkOption.NOFOLLOW_LINKS))
            assertEquals("permissions of $name", "rw-------", permissions(file))
            assertArrayEquals(name, bytes, file.readBytes())
        }
        assertTrue(LayeredRigPackageContract.validateDirectory(directory).ok)
        assertNotNull(LayeredRigPackageReferencePolicy.resolve(directory.absolutePath, rootOf(filesDir)))
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun isIdempotentForTheSameContent() {
        val filesDir = newFilesDir()
        val first = stage(sourceOf(0), filesDir)
        val directory = File(rootOf(filesDir), first.packageId)
        val keyBefore = fileKey(directory)

        val second = stage(sourceOf(0), filesDir)

        assertFalse(first.alreadyPresent)
        assertTrue(second.alreadyPresent)
        assertEquals(first.packageId, second.packageId)
        assertEquals(first.packageHash, second.packageHash)
        assertEquals(keyBefore, fileKey(directory))
        assertEquals(emptyList<String>(), leftovers(filesDir))
        assertEquals(listOf(first.packageId), published(filesDir))
    }

    @Test
    fun neverExposesAPartialPackage() {
        val filesDir = newFilesDir()
        var observed: List<String>? = null

        val result = stage(sourceOf(0), filesDir, hooks = LayeredRigPackageStaging.TestHooks(beforePublish = { observed = published(filesDir) }))

        assertEquals(emptyList<String>(), observed)
        assertEquals(listOf(result.packageId), published(filesDir))
    }

    @Test
    fun leavesNothingBehindWhenPublishingFails() {
        val filesDir = newFilesDir()
        val hooks = LayeredRigPackageStaging.TestHooks(beforePublish = { throw IllegalStateException("injected failure") })

        assertEquals("E_RIG_STAGE_IO", stagingCode { stage(sourceOf(0), filesDir, hooks = hooks) })

        assertEquals(emptyList<String>(), published(filesDir))
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun rejectsInvalidSourcesWithTheContractCode() {
        val cases = listOf(
            SourceCase("png is a link", "E_FS_SYMLINK") { directory ->
                val target = File(temp.newFolder("outside-${sequence++}"), "real.png")
                target.writeBytes(Pr6PackageFixtures.pngHead("face.png"))
                assertTrue(File(directory, "face.png").delete())
                Files.createSymbolicLink(File(directory, "face.png").toPath(), target.toPath())
                directory
            },
            SourceCase("root is a link", "E_FS_ROOT_INVALID") { directory ->
                val link = File(temp.root, "root-link-${sequence++}")
                Files.createSymbolicLink(link.toPath(), directory.toPath())
                link
            },
            SourceCase("extra file", "E_FS_UNEXPECTED_ENTRY") { directory ->
                File(directory, "notes.txt").writeText("extra")
                directory
            },
            SourceCase("rig.json over the limit", "E_JSON_TOO_LARGE") { directory ->
                File(directory, "rig.json").writeBytes(ByteArray(262_145) { ' '.code.toByte() })
                directory
            },
            SourceCase("ihdr mismatch", "E_PNG_IHDR_MISMATCH") { directory ->
                val head = Pr6PackageFixtures.pngHead("face.png")
                head[19] = (head[19] + 1).toByte()
                File(directory, "face.png").writeBytes(head)
                directory
            },
            SourceCase("png missing", "E_FS_MISSING_TEXTURE") { directory ->
                assertTrue(File(directory, "mouth.png").delete())
                directory
            },
            SourceCase("rig.json missing", "E_FS_MISSING_RIG_JSON") { directory ->
                assertTrue(File(directory, "rig.json").delete())
                directory
            },
            SourceCase("png is a directory", "E_FS_NOT_REGULAR") { directory ->
                assertTrue(File(directory, "face.png").delete())
                assertTrue(File(directory, "face.png").mkdir())
                directory
            },
        )
        for (case in cases) {
            val filesDir = newFilesDir()
            val prepared = case.prepare(Pr6PackageFixtures.writePackage(temp.newFolder("source-${sequence++}")))

            val code = stagingCode { stage(LayeredRigDirectoryPackageSource(prepared), filesDir) }

            assertEquals(case.label, case.code, code)
            assertEquals("${case.label}: published names", emptyList<String>(), published(filesDir))
            assertEquals("${case.label}: leftovers", emptyList<String>(), leftovers(filesDir))
        }
    }

    @Test
    fun publishesExactlyTheBytesThatWereValidated() {
        val mutations = listOf<Pair<String, (File) -> Unit>>(
            "rewritten after the read" to { directory -> File(directory, "face.png").writeBytes(ByteArray(64) { 9 }) },
            "replaced by a link after the read" to { directory ->
                val target = File(temp.newFolder("outside-${sequence++}"), "other.png")
                target.writeBytes(ByteArray(64) { 5 })
                assertTrue(File(directory, "face.png").delete())
                Files.createSymbolicLink(File(directory, "face.png").toPath(), target.toPath())
            },
        )
        for ((label, mutate) in mutations) {
            val filesDir = newFilesDir()
            val sourceDirectory = Pr6PackageFixtures.writePackage(temp.newFolder("source-${sequence++}"))
            val hooks = LayeredRigPackageStaging.TestHooks(afterSourceRead = { mutate(sourceDirectory) })

            val result = stage(LayeredRigDirectoryPackageSource(sourceDirectory), filesDir, hooks = hooks)

            assertEquals(label, Pr6PackageFixtures.expectedPackageId(0), result.packageId)
            assertPackageContent(label, File(rootOf(filesDir), result.packageId), 0)
            assertEquals(label, emptyList<String>(), leftovers(filesDir))
        }
    }

    @Test
    fun detectsStagedBytesThatDoNotMatch() {
        val mutations = listOf<Pair<String, (File) -> Unit>>(
            "one byte appended" to { staging -> File(staging, "face.png").appendBytes(byteArrayOf(1)) },
            "file deleted" to { staging -> assertTrue(File(staging, "face.png").delete()) },
        )
        for ((label, mutate) in mutations) {
            val filesDir = newFilesDir()
            val hooks = LayeredRigPackageStaging.TestHooks(afterStagingWrite = { staging -> mutate(staging) })

            val code = stagingCode { stage(sourceOf(0), filesDir, hooks = hooks) }

            assertEquals(label, "E_RIG_STAGE_SOURCE_CHANGED", code)
            assertEquals(label, emptyList<String>(), published(filesDir))
            assertEquals(label, emptyList<String>(), leftovers(filesDir))
        }
    }

    // ---- stage: the storage root -------------------------------------------------------------

    @Test
    fun refusesASymlinkedPackagesRoot() {
        val filesDir = newFilesDir()
        val elsewhere = temp.newFolder("elsewhere")
        Files.createSymbolicLink(rootOf(filesDir).toPath(), elsewhere.toPath())

        assertEquals("E_RIG_STAGE_ROOT_INVALID", stagingCode { stage(sourceOf(0), filesDir) })

        assertEquals(emptyList<String>(), elsewhere.list()!!.toList())
    }

    @Test
    fun refusesAnInvalidFilesDir() {
        val real = temp.newFolder("real-files-dir")
        val link = File(temp.root, "files-dir-link")
        Files.createSymbolicLink(link.toPath(), real.toPath())
        assertEquals("E_RIG_STAGE_ROOT_INVALID", stagingCode { stage(sourceOf(0), link) })
        assertEquals(emptyList<String>(), real.list()!!.toList())

        val regular = File(temp.root, "files-dir-file")
        regular.writeText("not a directory")
        assertEquals("E_RIG_STAGE_ROOT_INVALID", stagingCode { stage(sourceOf(0), regular) })
        assertTrue(regular.isFile)
        assertEquals("not a directory", regular.readText())

        val absent = File(temp.root, "files-dir-absent")
        assertEquals("E_RIG_STAGE_ROOT_INVALID", stagingCode { stage(sourceOf(0), absent) })
        assertFalse(Files.exists(absent.toPath(), LinkOption.NOFOLLOW_LINKS))
    }

    @Test
    fun allowsSymlinksAboveFilesDir() {
        val realParent = temp.newFolder("real-parent")
        val filesDir = File(realParent, "files")
        assertTrue(filesDir.mkdirs())
        val linkParent = File(temp.root, "link-parent")
        Files.createSymbolicLink(linkParent.toPath(), realParent.toPath())

        val result = stage(sourceOf(0), File(linkParent, "files"))

        assertEquals(Pr6PackageFixtures.expectedPackageId(0), result.packageId)
        assertTrue(File(rootOf(filesDir), result.packageId).isDirectory)
    }

    @Test
    fun createsThePackagesRootWithOwnerOnlyPermissions() {
        val filesDir = newFilesDir()
        assertFalse(rootOf(filesDir).exists())

        stage(sourceOf(0), filesDir)

        assertTrue(Files.isDirectory(rootOf(filesDir).toPath(), LinkOption.NOFOLLOW_LINKS))
        assertEquals("rwx------", permissions(rootOf(filesDir)))
    }

    @Test
    fun scavengesOnlyItsOwnLeftovers() {
        val filesDir = newFilesDir()
        val root = rootOf(filesDir)
        assertTrue(root.mkdirs())
        val outside = temp.newFolder("outside-keep")
        File(outside, "keep.txt").writeText("keep")
        File(root, ".staging-x").mkdirs()
        File(File(root, ".staging-x"), "partial.png").writeText("partial")
        File(root, ".trash-y").mkdirs()
        Files.createSymbolicLink(File(File(root, ".trash-y"), "out").toPath(), outside.toPath())
        File(File(root, "live2d-package-z").also { it.mkdirs() }, "model.bin").writeText("model")
        File(root, "foo.png").writeText("png")
        File(root, ".scene-asset-staging-w").mkdirs()
        File(root, ".lock").writeText("lock")

        val result = stage(sourceOf(0), filesDir)

        assertEquals(emptyList<String>(), leftovers(filesDir))
        assertTrue(File(root, "live2d-package-z").isDirectory)
        assertEquals("model", File(File(root, "live2d-package-z"), "model.bin").readText())
        assertEquals("png", File(root, "foo.png").readText())
        assertTrue(File(root, ".scene-asset-staging-w").isDirectory)
        assertEquals("lock", File(root, ".lock").readText())
        assertEquals("keep", File(outside, "keep.txt").readText())
        assertEquals(listOf(result.packageId), published(filesDir))
    }

    // ---- stage: retention and quota ----------------------------------------------------------

    @Test
    fun prunesPackagesOutsideTheRetainSet() {
        val filesDir = newFilesDir()
        val a = placePackage(filesDir, 1)
        val b = placePackage(filesDir, 2)

        val result = stage(sourceOf(3), filesDir, retain = { setOf(a) })

        assertEquals(listOf(a, result.packageId).sorted(), published(filesDir))
        assertFalse(File(rootOf(filesDir), b).exists())
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun rejectsANewPackageBeyondTheStoredLimit() {
        val filesDir = newFilesDir()
        val existing = (1..16).map { placePackage(filesDir, it) }
        val before = snapshot(rootOf(filesDir))

        val code = stagingCode { stage(sourceOf(100), filesDir, retain = { existing.toSet() }) }

        assertEquals("E_RIG_STAGE_QUOTA", code)
        assertEquals(before, snapshot(rootOf(filesDir)))
        assertEquals(existing.sorted(), published(filesDir))
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun acceptsTheSixteenthPackage() {
        val filesDir = newFilesDir()
        val existing = (1..15).map { placePackage(filesDir, it) }

        val result = stage(sourceOf(100), filesDir, retain = { existing.toSet() })

        assertEquals(16, published(filesDir).size)
        assertEquals((existing + result.packageId).sorted(), published(filesDir))
    }

    @Test
    fun unretainedPackagesDoNotCountTowardTheLimit() {
        val filesDir = newFilesDir()
        (1..20).forEach { placePackage(filesDir, it) }

        val result = stage(sourceOf(100), filesDir, retain = { emptySet() })

        assertEquals(listOf(result.packageId), published(filesDir))
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun retainedIdsMissingOnDiskDoNotCountTowardTheLimit() {
        val filesDir = newFilesDir()
        val phantom = (0 until 100).map { "rig-missing-$it" }.toSet()

        val result = stage(sourceOf(0), filesDir, retain = { phantom })

        assertEquals(listOf(result.packageId), published(filesDir))
    }

    @Test
    fun appliesTheLimitToAnAlreadyPresentPackage() {
        val filesDir = newFilesDir()
        val present = placePackage(filesDir, 0)
        val others = (1..16).map { placePackage(filesDir, it) }
        val before = snapshot(rootOf(filesDir))

        val code = stagingCode { stage(sourceOf(0), filesDir, retain = { others.toSet() }) }

        assertEquals("E_RIG_STAGE_QUOTA", code)
        assertEquals(before, snapshot(rootOf(filesDir)))
        assertEquals((others + present).sorted(), published(filesDir))
    }

    @Test
    fun stopsCleanlyWhenCancelled() {
        for (limit in listOf(1, 2, 5, 20)) {
            val filesDir = newFilesDir()
            var calls = 0

            val code = stagingCode { stage(sourceOf(0), filesDir, shouldContinue = { ++calls < limit }) }

            assertEquals("limit $limit", "E_RIG_STAGE_CANCELLED", code)
            assertEquals("limit $limit: published names", emptyList<String>(), published(filesDir))
            assertEquals("limit $limit: leftovers", emptyList<String>(), leftovers(filesDir))
        }

        var total = 0
        stage(sourceOf(0), newFilesDir(), shouldContinue = { total++; true })
        assertTrue("shouldContinue was consulted only $total times", total >= 24)
    }

    @Test
    fun replacesACorruptedEntryWithTheSameId() {
        val id = Pr6PackageFixtures.expectedPackageId(0)
        val preparations = listOf<Pair<String, (File) -> Unit>>(
            "directory with other content" to { entry ->
                assertTrue(entry.mkdirs())
                File(entry, "rig.json").writeText("corrupted")
            },
            "regular file" to { entry ->
                assertTrue(entry.parentFile!!.isDirectory || entry.parentFile!!.mkdirs())
                entry.writeText("not a directory")
            },
        )
        for ((label, prepare) in preparations) {
            val filesDir = newFilesDir()
            assertTrue(rootOf(filesDir).mkdirs())
            prepare(File(rootOf(filesDir), id))

            val result = stage(sourceOf(0), filesDir)

            assertEquals(label, id, result.packageId)
            assertFalse(label, result.alreadyPresent)
            assertPackageContent(label, File(rootOf(filesDir), id), 0)
            assertEquals(label, listOf(id), published(filesDir))
            assertEquals(label, emptyList<String>(), leftovers(filesDir))
        }
    }

    // ---- stage: concurrency and locking ------------------------------------------------------

    @Test
    fun serializesConcurrentImportsOfTheSameSource() {
        val filesDir = newFilesDir()
        // The first creation of the root is covered by ST-8; this test is about serializing publication.
        assertTrue(rootOf(filesDir).mkdirs())
        val sourceDirectory = Pr6PackageFixtures.writePackage(temp.newFolder("shared-source"))

        val task: () -> LayeredRigPackageStaging.StagedPackage = {
            stage(LayeredRigDirectoryPackageSource(sourceDirectory), filesDir)
        }

        val results = runConcurrently(listOf(task, task))

        assertEquals(2, results.size)
        assertEquals(setOf(Pr6PackageFixtures.expectedPackageId(0)), results.map { it.packageId }.toSet())
        assertEquals(listOf(Pr6PackageFixtures.expectedPackageId(0)), published(filesDir))
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun keepsPackagesCompleteUnderConcurrentDifferentImports() {
        val filesDir = newFilesDir()
        assertTrue(rootOf(filesDir).mkdirs())
        val one = Pr6PackageFixtures.writePackage(temp.newFolder("source-one"), 1)
        val two = Pr6PackageFixtures.writePackage(temp.newFolder("source-two"), 2)

        val results = runConcurrently(
            listOf(
                { stage(LayeredRigDirectoryPackageSource(one), filesDir) },
                { stage(LayeredRigDirectoryPackageSource(two), filesDir) },
            ),
        )

        assertEquals(2, results.size)
        for (name in published(filesDir)) {
            assertTrue("$name must validate", LayeredRigPackageContract.validateDirectory(File(rootOf(filesDir), name)).ok)
        }
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun rejectsASourceInsideThePackagesRoot() {
        val filesDir = newFilesDir()
        val id = placePackage(filesDir, 1)
        val root = rootOf(filesDir)
        val before = snapshot(root)

        val inside = stagingCode { stage(LayeredRigDirectoryPackageSource(File(root, id)), filesDir) }
        val theRoot = stagingCode { stage(LayeredRigDirectoryPackageSource(root), filesDir) }

        assertEquals("E_RIG_STAGE_SOURCE_INVALID", inside)
        assertEquals("E_RIG_STAGE_SOURCE_INVALID", theRoot)
        assertEquals(before, snapshot(root))
    }

    @Test
    fun rereadsTheRetainSetUnderTheRetentionLock() {
        val filesDir = newFilesDir()
        val b = placePackage(filesDir, 2)
        val lock = ReentrantLock()

        val result = stage(
            sourceOf(1),
            filesDir,
            retain = { if (lock.isHeldByCurrentThread) setOf(b) else emptySet() },
            lock = lock,
        )

        assertEquals(listOf(b, result.packageId).sorted(), published(filesDir))
        assertPackageContent("retained package", File(rootOf(filesDir), b), 2)
    }

    @Test
    fun rollsBackWhenPruningFails() {
        val filesDir = newFilesDir()
        val a = placePackage(filesDir, 1)
        val before = snapshot(rootOf(filesDir))
        val hooks = LayeredRigPackageStaging.TestHooks(beforePrune = { throw IllegalStateException("injected failure") })

        val code = stagingCode { stage(sourceOf(2), filesDir, hooks = hooks) }

        assertEquals("E_RIG_STAGE_IO", code)
        assertEquals(listOf(a), published(filesDir))
        assertPackageContent("pruning victim", File(rootOf(filesDir), a), 1)
        assertEquals(before, snapshot(rootOf(filesDir)))
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun restoresAReplacedEntryWhenPruningFails() {
        val filesDir = newFilesDir()
        val id = Pr6PackageFixtures.expectedPackageId(0)
        val corrupted = File(rootOf(filesDir), id)
        assertTrue(corrupted.mkdirs())
        File(corrupted, "rig.json").writeText("corrupted")
        File(corrupted, "face.png").writeBytes(byteArrayOf(1, 2, 3))
        val a = placePackage(filesDir, 1)
        val before = snapshot(rootOf(filesDir))
        val hooks = LayeredRigPackageStaging.TestHooks(beforePrune = { throw IllegalStateException("injected failure") })

        val code = stagingCode { stage(sourceOf(0), filesDir, hooks = hooks) }

        assertEquals("E_RIG_STAGE_IO", code)
        assertEquals(before, snapshot(rootOf(filesDir)))
        assertEquals("corrupted", File(corrupted, "rig.json").readText())
        assertArrayEquals(byteArrayOf(1, 2, 3), File(corrupted, "face.png").readBytes())
        assertPackageContent("pruning victim", File(rootOf(filesDir), a), 1)
    }

    @Test
    fun holdsTheRetentionLockOnlyAroundPublication() {
        val success = RecordingLock()
        run {
            val filesDir = newFilesDir()
            placePackage(filesDir, 1)
            var heldAfterWrite: Boolean? = null
            val heldAtPrune = mutableListOf<Boolean>()
            val hooks = LayeredRigPackageStaging.TestHooks(
                afterStagingWrite = { heldAfterWrite = success.heldByCurrentThread },
                beforePrune = { heldAtPrune.add(success.heldByCurrentThread) },
            )

            stage(sourceOf(2), filesDir, lock = success, hooks = hooks)

            assertEquals(false, heldAfterWrite)
            assertEquals(listOf(true), heldAtPrune)
        }
        assertTrue("the lock was never taken", success.locks > 0)
        assertEquals(success.locks, success.unlocks)
        assertFalse(success.heldByCurrentThread)

        val failure = RecordingLock()
        run {
            val filesDir = newFilesDir()
            placePackage(filesDir, 1)
            val hooks = LayeredRigPackageStaging.TestHooks(beforePrune = { throw IllegalStateException("injected failure") })
            assertEquals("E_RIG_STAGE_IO", stagingCode { stage(sourceOf(2), filesDir, lock = failure, hooks = hooks) })
        }
        assertEquals(failure.locks, failure.unlocks)
        assertFalse(failure.heldByCurrentThread)

        val publishFailure = RecordingLock()
        run {
            val filesDir = newFilesDir()
            val hooks = LayeredRigPackageStaging.TestHooks(beforePublish = { throw IllegalStateException("injected failure") })
            assertEquals("E_RIG_STAGE_IO", stagingCode { stage(sourceOf(0), filesDir, lock = publishFailure, hooks = hooks) })
        }
        assertEquals(publishFailure.locks, publishFailure.unlocks)
        assertFalse(publishFailure.heldByCurrentThread)
    }

    @Test
    fun neverPrunesNamesWithoutThePrefix() {
        val filesDir = newFilesDir()
        val manual = Pr6PackageFixtures.writePackage(File(rootOf(filesDir), "manual-package"), 5)

        val result = stage(sourceOf(0), filesDir, retain = { emptySet() })

        assertTrue(manual.isDirectory)
        assertPackageContent("manual-package", manual, 5)
        assertEquals(listOf(result.packageId), published(filesDir))
    }

    // ---- discard -----------------------------------------------------------------------------

    @Test
    fun discardRemovesAPublishedPackage() {
        val filesDir = newFilesDir()
        val id = placePackage(filesDir, 1)

        assertTrue(LayeredRigPackageStaging.discard(id, filesDir))
        assertFalse(LayeredRigPackageStaging.discard(id, filesDir))

        assertEquals(emptyList<String>(), published(filesDir))
        assertEquals(emptyList<String>(), leftovers(filesDir))
    }

    @Test
    fun discardRejectsNamesThatAreNotPublishedIds() {
        val filesDir = newFilesDir()
        placePackage(filesDir, 1)
        Pr6PackageFixtures.writePackage(File(rootOf(filesDir), "live2d-package-a"), 2)
        File(rootOf(filesDir), ".staging-1").mkdirs()
        val before = snapshot(rootOf(filesDir))

        for (name in listOf("../x", "", ".staging-1", "live2d-package-a", "rig-a/b")) {
            val code = stagingCode { LayeredRigPackageStaging.discard(name, filesDir) }
            assertEquals("name '$name'", "E_RIG_STAGE_PACKAGE_ID", code)
        }

        assertEquals(before, snapshot(rootOf(filesDir)))
    }

    @Test
    fun discardReturnsFalseWithoutARoot() {
        val filesDir = newFilesDir()

        assertFalse(LayeredRigPackageStaging.discard("rig-" + "a".repeat(64), filesDir))

        assertFalse(Files.exists(rootOf(filesDir).toPath(), LinkOption.NOFOLLOW_LINKS))
    }

    @Test
    fun discardKeepsARetainedPackage() {
        val filesDir = newFilesDir()
        val id = placePackage(filesDir, 1)
        val before = snapshot(rootOf(filesDir))

        assertFalse(LayeredRigPackageStaging.discard(id, filesDir, isRetained = { true }))

        assertEquals(before, snapshot(rootOf(filesDir)))
        assertPackageContent("retained package", File(rootOf(filesDir), id), 1)
    }

    @Test
    fun discardRefusesASymlinkedRoot() {
        val filesDir = newFilesDir()
        val elsewhere = temp.newFolder("elsewhere")
        val id = Pr6PackageFixtures.expectedPackageId(1)
        Pr6PackageFixtures.writePackage(File(elsewhere, id), 1)
        Files.createSymbolicLink(rootOf(filesDir).toPath(), elsewhere.toPath())
        val before = snapshot(elsewhere)

        assertEquals("E_RIG_STAGE_ROOT_INVALID", stagingCode { LayeredRigPackageStaging.discard(id, filesDir) })

        assertEquals(before, snapshot(elsewhere))
    }

    @Test
    fun discardDoesNotFollowSymlinksInsideThePackage() {
        val filesDir = newFilesDir()
        val id = placePackage(filesDir, 1)
        val outside = temp.newFolder("outside-keep")
        File(outside, "keep.txt").writeText("keep")
        Files.createSymbolicLink(File(File(rootOf(filesDir), id), "out").toPath(), outside.toPath())

        assertTrue(LayeredRigPackageStaging.discard(id, filesDir))

        assertFalse(Files.exists(File(rootOf(filesDir), id).toPath(), LinkOption.NOFOLLOW_LINKS))
        assertEquals("keep", File(outside, "keep.txt").readText())
    }

    // ---- helpers -----------------------------------------------------------------------------

    private class SourceCase(val label: String, val code: String, val prepare: (File) -> File)

    private class RecordingLock : Lock {
        private val delegate = ReentrantLock()
        var locks = 0
            private set
        var unlocks = 0
            private set
        val heldByCurrentThread: Boolean get() = delegate.isHeldByCurrentThread

        override fun lock() {
            delegate.lock()
            locks++
        }

        override fun lockInterruptibly() {
            delegate.lockInterruptibly()
            locks++
        }

        override fun tryLock(): Boolean = delegate.tryLock().also { if (it) locks++ }

        override fun tryLock(time: Long, unit: TimeUnit): Boolean = delegate.tryLock(time, unit).also { if (it) locks++ }

        override fun unlock() {
            delegate.unlock()
            unlocks++
        }

        override fun newCondition(): Condition = delegate.newCondition()
    }

    private fun newFilesDir(): File = temp.newFolder("files-${sequence++}")

    private fun rootOf(filesDir: File): File = LayeredRigPackageReferencePolicy.packagesRoot(filesDir)

    private fun sourceOf(variant: Int): LayeredRigDirectoryPackageSource =
        LayeredRigDirectoryPackageSource(Pr6PackageFixtures.writePackage(temp.newFolder("source-${sequence++}"), variant))

    /** Puts a valid package straight into the storage root under its content id. */
    private fun placePackage(filesDir: File, variant: Int): String {
        val id = Pr6PackageFixtures.expectedPackageId(variant)
        Pr6PackageFixtures.writePackage(File(rootOf(filesDir), id), variant)
        return id
    }

    private fun stage(
        source: LayeredRigPackageSource,
        filesDir: File,
        retain: () -> Set<String> = { emptySet() },
        lock: Lock? = null,
        shouldContinue: () -> Boolean = { true },
        hooks: LayeredRigPackageStaging.TestHooks? = null,
    ): LayeredRigPackageStaging.StagedPackage =
        LayeredRigPackageStaging.stage(source, filesDir, retain, lock, shouldContinue, hooks)

    private fun stagingCode(block: () -> Unit): String {
        try {
            block()
        } catch (error: LayeredRigPackageStaging.StagingException) {
            return error.code
        }
        throw AssertionError("expected a StagingException but the call succeeded")
    }

    private fun published(filesDir: File): List<String> =
        rootOf(filesDir).list().orEmpty().filter { LayeredRigPackageDigest.isPublishedPackageName(it) }.sorted()

    private fun leftovers(filesDir: File): List<String> =
        rootOf(filesDir).list().orEmpty().filter { it.startsWith(".staging-") || it.startsWith(".trash-") }.sorted()

    private fun permissions(file: File): String =
        PosixFilePermissions.toString(Files.getPosixFilePermissions(file.toPath(), LinkOption.NOFOLLOW_LINKS))

    private fun fileKey(file: File): Any? =
        Files.readAttributes(file.toPath(), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS).fileKey()

    private fun assertPackageContent(label: String, directory: File, variant: Int) {
        assertEquals(label, Pr6PackageFixtures.fileNames.sorted(), directory.list()!!.sorted())
        for ((name, bytes) in Pr6PackageFixtures.files(variant)) assertArrayEquals("$label: $name", bytes, File(directory, name).readBytes())
    }

    /** Relative path to a content fingerprint, never following links. */
    private fun snapshot(directory: File): Map<String, String> {
        val result = sortedMapOf<String, String>()
        fun visit(file: File, relative: String) {
            val path = file.toPath()
            when {
                Files.isSymbolicLink(path) -> result[relative] = "link:" + Files.readSymbolicLink(path)
                file.isDirectory -> {
                    result[relative] = "dir"
                    for (child in file.list().orEmpty().sorted()) visit(File(file, child), "$relative/$child")
                }
                else -> result[relative] = "file:" + Pr6PackageFixtures.bytesToHex(MessageDigest.getInstance("SHA-1").digest(file.readBytes()))
            }
        }
        if (Files.exists(directory.toPath(), LinkOption.NOFOLLOW_LINKS)) visit(directory, "")
        return result
    }

    private fun <T> runConcurrently(tasks: List<() -> T>): List<T> {
        val pool = Executors.newFixedThreadPool(tasks.size)
        try {
            val start = CountDownLatch(1)
            val futures = tasks.map { task -> pool.submit(Callable { start.await(); task() }) }
            start.countDown()
            return futures.map { it.get(60, TimeUnit.SECONDS) }
        } finally {
            pool.shutdownNow()
        }
    }
}
