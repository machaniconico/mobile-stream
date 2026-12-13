package com.mobilelivecaster.streaming

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID
import java.util.concurrent.locks.Lock
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Content-addressed, atomic staging of layered-rig packages under `<filesDir>/layered-rig-packages`.
 *
 * A package is written to `.staging-<UUID>`, re-validated from disk, and published by a single rename to
 * `rig-<sha256>`. Names that match the published pattern are therefore always complete, validated packages;
 * intermediate states only ever appear as `.staging-*` or `.trash-*`. Everything here runs under one in-process lock
 * (the app is a single process), then the caller's retention lock only around the renames that publish and prune.
 * Only `java.io` is used so the same code runs on API 24 devices and on the host JVM.
 */
internal object LayeredRigPackageStaging {
    const val STAGING_PREFIX = ".staging-"
    const val TRASH_PREFIX = ".trash-"
    const val MAXIMUM_STORED_PACKAGE_COUNT = 16
    const val ROOT_INVALID_CODE = "E_RIG_STAGE_ROOT_INVALID"
    const val SOURCE_INVALID_CODE = "E_RIG_STAGE_SOURCE_INVALID"
    const val SOURCE_CHANGED_CODE = "E_RIG_STAGE_SOURCE_CHANGED"
    const val QUOTA_CODE = "E_RIG_STAGE_QUOTA"
    const val CANCELLED_CODE = "E_RIG_STAGE_CANCELLED"
    const val IO_CODE = "E_RIG_STAGE_IO"
    const val PACKAGE_ID_CODE = "E_RIG_STAGE_PACKAGE_ID"

    data class StagedPackage(val packageId: String, val packageHash: String, val alreadyPresent: Boolean)

    class StagingException(val code: String) : Exception(code)

    class TestHooks(
        val afterSourceRead: (() -> Unit)? = null,
        val afterStagingWrite: ((File) -> Unit)? = null,
        /** Throwing here fails the stage with [IO_CODE]. */
        val beforePublish: ((File) -> Unit)? = null,
        /** Called once per prune victim; throwing here fails the stage with [IO_CODE] and rolls back. */
        val beforePrune: ((String) -> Unit)? = null,
    )

    private val processLock = ReentrantLock()

    /**
     * Entries (absolute paths) whose rename back to the original published entry failed, mapped to that entry.
     * Guarded by [processLock]. These are never deleted; [scavengeLeftovers] retries the restore while the original
     * name is free. This is the in-process protection: while this process lives, [scavengeLeftovers] never deletes
     * these `.trash-*` entries.
     */
    private val unrestored = HashMap<File, File>()

    @Throws(StagingException::class)
    fun stage(
        source: LayeredRigPackageSource,
        filesDir: File,
        retainPackageIds: () -> Set<String>,
        retentionLock: Lock? = null,
        shouldContinue: () -> Boolean = { true },
        hooks: TestHooks? = null,
    ): StagedPackage = processLock.withLock {
        val root = openRoot(filesDir)
        scavengeLeftovers(root, retentionLock)
        val confirmedTrash = ArrayList<File>()
        try {
            stageLocked(source, root, retainPackageIds, retentionLock, shouldContinue, hooks, confirmedTrash)
        } finally {
            // Phase B: outside the retention lock. Only the staging directories and the `.trash-*` entries
            // whose removal was confirmed by a completed publication are deleted here; anything that could not be
            // put back stays on disk. Failures are ignored: the publication already succeeded, so nothing is lost.
            for (file in confirmedTrash) deleteTree(file)
            for (name in root.list().orEmpty()) {
                if (name.startsWith(STAGING_PREFIX)) deleteTree(File(root, name))
            }
        }
    }

    @Throws(StagingException::class)
    fun discard(
        packageId: String,
        filesDir: File,
        isRetained: (String) -> Boolean = { false },
        retentionLock: Lock? = null,
    ): Boolean {
        if (!LayeredRigPackageDigest.isPublishedPackageName(packageId)) throw StagingException(PACKAGE_ID_CODE)
        val root = LayeredRigPackageReferencePolicy.packagesRoot(filesDir)
        return processLock.withLock {
            // A link (or anything but a real directory) at filesDir would redirect the delete outside the app.
            if (entryKind(filesDir) != LayeredRigEntryKind.DIRECTORY) throw StagingException(ROOT_INVALID_CODE)
            when (entryKind(root)) {
                null -> return false
                LayeredRigEntryKind.DIRECTORY -> Unit
                else -> throw StagingException(ROOT_INVALID_CODE)
            }
            val names = root.list() ?: throw StagingException(IO_CODE)
            val trash = newTrashFile(root)
            val moved = withRetentionLock(retentionLock) {
                when {
                    isRetained(packageId) -> false
                    packageId !in names -> false
                    File(root, packageId).renameTo(trash) -> true
                    else -> throw StagingException(IO_CODE)
                }
            }
            if (moved) deleteTree(trash)
            moved
        }
    }

    private fun stageLocked(
        source: LayeredRigPackageSource,
        root: File,
        retainPackageIds: () -> Set<String>,
        retentionLock: Lock?,
        shouldContinue: () -> Boolean,
        hooks: TestHooks?,
        confirmedTrash: MutableList<File>,
    ): StagedPackage {
        if (source is LayeredRigDirectoryPackageSource && isSameOrInside(source.directory, root)) {
            throw StagingException(SOURCE_INVALID_CODE)
        }

        val read = when (val result = source.read(shouldContinue)) {
            is LayeredRigPackageSourceRead.Rejected -> throw StagingException(result.code)
            is LayeredRigPackageSourceRead.Ok -> result
        }
        runHook { hooks?.afterSourceRead?.invoke() }

        val files = ArrayList<Pair<String, ByteArray>>(LayeredRigPackageDigest.FILE_NAMES.size)
        files.add(LayeredRigPackageContract.RIG_NAME to read.rigJson)
        for (name in LayeredRigPackageDigest.FILE_NAMES.drop(1)) {
            files.add(name to (read.textures[name] ?: throw StagingException(SOURCE_CHANGED_CODE)))
        }
        val packageHash = LayeredRigPackageDigest.digest(files) ?: throw StagingException(SOURCE_CHANGED_CODE)
        val packageId = LayeredRigPackageDigest.packageId(packageHash)

        val staging = File(root, STAGING_PREFIX + UUID.randomUUID())
        if (!staging.mkdir()) throw StagingException(IO_CODE)
        if (!restrictToOwner(staging, directory = true)) throw StagingException(IO_CODE)
        for ((name, bytes) in files) {
            checkContinue(shouldContinue)
            writeExclusively(File(staging, name), bytes)
        }
        runHook { hooks?.afterStagingWrite?.invoke(staging) }

        checkContinue(shouldContinue)
        val staged = LayeredRigPackageDigest.digest(staging)
        if (staged.code != null || staged.digest != packageHash) throw StagingException(SOURCE_CHANGED_CODE)

        // Only holders of the process lock change the root, so this listing stays current until we rename.
        val names = root.list()?.toList() ?: throw StagingException(IO_CODE)
        val target = File(root, packageId)

        if (entryKind(target) == LayeredRigEntryKind.DIRECTORY && LayeredRigPackageDigest.digest(target).digest == packageHash) {
            withRetentionLock(retentionLock) {
                checkContinue(shouldContinue)
                val victims = pruneVictims(names, packageId, retainPackageIds())
                val pruned = prune(root, victims, hooks)
                confirmedTrash.addAll(pruned.map { it.second })
            }
            return StagedPackage(packageId, packageHash, alreadyPresent = true)
        }

        // Early quota check outside the retention lock; it is repeated with a fresh retain set under the lock.
        pruneVictims(names, packageId, retainPackageIds())
        runHook { hooks?.beforePublish?.invoke(staging) }

        withRetentionLock(retentionLock) {
            checkContinue(shouldContinue)
            val victims = pruneVictims(names, packageId, retainPackageIds())
            // Victims are moved aside first, so a failure there leaves the existing entry for this id untouched and
            // nothing has been published yet. The publication itself is the last rename and is never undone.
            val pruned = prune(root, victims, hooks)
            var displaced: File? = null
            if (packageId in names) {
                val trash = newTrashFile(root)
                if (!target.renameTo(trash)) {
                    restoreAll(pruned)
                    throw StagingException(IO_CODE)
                }
                displaced = trash
            }
            if (!staging.renameTo(target)) {
                if (displaced != null) restore(displaced, target)
                restoreAll(pruned)
                throw StagingException(IO_CODE)
            }
            if (displaced != null) confirmedTrash.add(displaced)
            confirmedTrash.addAll(pruned.map { it.second })
        }
        return StagedPackage(packageId, packageHash, alreadyPresent = false)
    }

    /**
     * Applies the quota and returns the published names to prune. Retained ids that are not on disk do not count;
     * names without the `rig-` prefix are neither counted nor pruned.
     */
    private fun pruneVictims(names: List<String>, packageId: String, retain: Set<String>): List<String> {
        val published = names.filter { it != packageId && LayeredRigPackageDigest.isPublishedPackageName(it) }
        if (published.count { it in retain } + 1 > MAXIMUM_STORED_PACKAGE_COUNT) throw StagingException(QUOTA_CODE)
        return published.filter { it !in retain }
    }

    /**
     * Phase A, under the retention lock: renames only. Returns the `(original, trash)` pairs that were moved. Any
     * failure puts the already-moved victims back and fails with [IO_CODE].
     */
    private fun prune(root: File, victims: List<String>, hooks: TestHooks?): List<Pair<File, File>> {
        val moved = ArrayList<Pair<File, File>>()
        try {
            for (name in victims) {
                runHook { hooks?.beforePrune?.invoke(name) }
                val original = File(root, name)
                val trash = newTrashFile(root)
                if (!original.renameTo(trash)) throw StagingException(IO_CODE)
                moved.add(original to trash)
            }
        } catch (_: StagingException) {
            restoreAll(moved)
            throw StagingException(IO_CODE)
        }
        return moved
    }

    private fun restoreAll(moved: List<Pair<File, File>>) {
        for ((original, trash) in moved.asReversed()) restore(trash, original)
    }

    /**
     * Renames the `.trash-*` entry [trash] back to [original]. When that fails the entry stays where it is and is
     * remembered in [unrestored], so that no cleanup of this process deletes it and the next [scavengeLeftovers]
     * tries the restore again.
     */
    private fun restore(trash: File, original: File) {
        if (trash.renameTo(original)) return
        unrestored[trash.absoluteFile] = original.absoluteFile
    }

    private fun openRoot(filesDir: File): File {
        if (entryKind(filesDir) != LayeredRigEntryKind.DIRECTORY) throw StagingException(ROOT_INVALID_CODE)
        val root = LayeredRigPackageReferencePolicy.packagesRoot(filesDir)
        when (entryKind(root)) {
            LayeredRigEntryKind.DIRECTORY -> Unit
            null -> {
                if (root.mkdir()) {
                    if (!restrictToOwner(root, directory = true)) throw StagingException(ROOT_INVALID_CODE)
                } else if (entryKind(root) != LayeredRigEntryKind.DIRECTORY) {
                    throw StagingException(ROOT_INVALID_CODE)
                }
            }
            else -> throw StagingException(ROOT_INVALID_CODE)
        }
        return root
    }

    private fun writeExclusively(file: File, bytes: ByteArray) {
        val created = try {
            file.createNewFile() && restrictToOwner(file, directory = false)
        } catch (_: IOException) {
            false
        }
        if (!created) throw StagingException(IO_CODE)
        try {
            FileOutputStream(file).use { output ->
                output.write(bytes)
                output.flush()
                output.fd.sync()
            }
        } catch (_: IOException) {
            throw StagingException(IO_CODE)
        }
    }

    /** 0700 for directories, 0600 for files, through `java.io.File` only. Every call runs even if an earlier one fails. */
    private fun restrictToOwner(file: File, directory: Boolean): Boolean {
        var ok = file.setReadable(false, false)
        ok = file.setWritable(false, false) && ok
        ok = file.setExecutable(false, false) && ok
        ok = file.setReadable(true, true) && ok
        ok = file.setWritable(true, true) && ok
        if (directory) ok = file.setExecutable(true, true) && ok
        return ok
    }

    private fun isSameOrInside(directory: File, root: File): Boolean {
        val (candidate, base) = try {
            directory.canonicalPath to root.canonicalPath
        } catch (_: IOException) {
            return true
        }
        return candidate == base || candidate.startsWith(base + File.separator)
    }

    private fun checkContinue(shouldContinue: () -> Boolean) {
        if (!shouldContinue()) throw StagingException(CANCELLED_CODE)
    }

    private inline fun runHook(hook: () -> Unit) {
        try {
            hook()
        } catch (error: StagingException) {
            throw error
        } catch (_: Exception) {
            throw StagingException(IO_CODE)
        }
    }

    private inline fun <T> withRetentionLock(lock: Lock?, block: () -> T): T {
        if (lock == null) return block()
        lock.lock()
        try {
            return block()
        } finally {
            lock.unlock()
        }
    }

    private fun newTrashFile(root: File) = File(root, TRASH_PREFIX + UUID.randomUUID())

    /**
     * First retries every pending restore (under [retentionLock], like any other change to the published names),
     * then removes every `.staging-*` and `.trash-*` directly under [root] except entries still awaiting a restore.
     * Nothing else is touched.
     */
    private fun scavengeLeftovers(root: File, retentionLock: Lock?) {
        val absoluteRoot = root.absoluteFile
        if (unrestored.keys.any { it.parentFile == absoluteRoot }) {
            withRetentionLock(retentionLock) {
                val iterator = unrestored.entries.iterator()
                while (iterator.hasNext()) {
                    val (trash, original) = iterator.next()
                    val settled = trash.parentFile == absoluteRoot &&
                        (entryKind(trash) == null || (entryKind(original) == null && trash.renameTo(original)))
                    if (settled) iterator.remove()
                }
            }
        }
        for (name in root.list().orEmpty()) {
            if (File(absoluteRoot, name) in unrestored) continue
            if (name.startsWith(STAGING_PREFIX) || name.startsWith(TRASH_PREFIX)) deleteTree(File(root, name))
        }
    }

    /** Deletes [file] and, for a real directory, its contents. Symbolic links are removed, never followed. */
    private fun deleteTree(file: File) {
        if (entryKind(file) == LayeredRigEntryKind.DIRECTORY) {
            for (child in file.list().orEmpty()) deleteTree(File(file, child))
        }
        file.delete()
    }

    /** lstat-equivalent kind of the final path element, `null` when absent. Links in parent elements are followed. */
    private fun entryKind(file: File): LayeredRigEntryKind? =
        if (LayeredRigDirectoryReaders.isAndroidRuntime()) {
            try {
                AndroidOsLayeredRigPosix.lstat(file.path).kind
            } catch (_: IOException) {
                null
            }
        } else {
            hostEntryKind(file)
        }

    /** Host JVM fallback: a final element whose canonical path differs from its canonical-parent path is a link. */
    private fun hostEntryKind(file: File): LayeredRigEntryKind? {
        val absolute = file.absoluteFile
        val parent = absolute.parentFile ?: return if (absolute.isDirectory) LayeredRigEntryKind.DIRECTORY else null
        val resolved: File
        val canonical: File
        try {
            resolved = File(parent.canonicalFile, absolute.name)
            canonical = resolved.canonicalFile
        } catch (_: IOException) {
            return null
        }
        if (canonical.path != resolved.path) return LayeredRigEntryKind.SYMLINK
        return when {
            resolved.isDirectory -> LayeredRigEntryKind.DIRECTORY
            resolved.isFile -> LayeredRigEntryKind.FILE
            resolved.exists() -> LayeredRigEntryKind.OTHER
            // A dangling link is listed by its parent but does not exist when followed.
            parent.list()?.contains(absolute.name) == true -> LayeredRigEntryKind.SYMLINK
            else -> null
        }
    }
}
