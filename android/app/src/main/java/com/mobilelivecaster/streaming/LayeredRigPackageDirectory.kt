package com.mobilelivecaster.streaming

import java.io.Closeable
import java.io.File
import java.io.IOException

internal enum class LayeredRigReadMode { HEADS, FULL }

internal class LayeredRigDirectoryRead(
    val result: LayeredRigValidationResult,
    /** Non-null only when [result] is ok. */
    val rigJson: ByteArray?,
    /** All twenty textures keyed by file name (`face.png`), only for FULL reads that passed validation. */
    val textures: Map<String, ByteArray>,
)

internal fun interface LayeredRigDirectoryReader {
    /** Never throws. Every failure maps to a contract code. */
    fun read(directory: File, mode: LayeredRigReadMode): LayeredRigDirectoryRead
}

internal data class LayeredRigStat(val kind: LayeredRigEntryKind, val size: Long, val device: Long, val inode: Long)

internal interface LayeredRigPosix {
    @Throws(IOException::class)
    fun lstat(path: String): LayeredRigStat

    fun list(path: String): Array<String>?

    /** O_RDONLY | O_NOFOLLOW | O_NONBLOCK. A trailing symbolic link is never followed. */
    @Throws(IOException::class)
    fun open(path: String): LayeredRigPosixFile
}

internal interface LayeredRigPosixFile : Closeable {
    @Throws(IOException::class)
    fun fstat(): LayeredRigStat

    /** A result of zero or less means EOF or EAGAIN. */
    @Throws(IOException::class)
    fun read(buffer: ByteArray, offset: Int, count: Int): Int
}

/** Descriptor-checked reader for Android runtimes, which lack `java.nio.file` below API 26. */
internal class LayeredRigPosixDirectoryReader(private val posix: LayeredRigPosix) : LayeredRigDirectoryReader {
    override fun read(directory: File, mode: LayeredRigReadMode): LayeredRigDirectoryRead =
        try {
            readRoot(directory.path, mode)
        } catch (_: IOException) {
            rejected("E_FS_ROOT_INVALID")
        } catch (_: RuntimeException) {
            rejected("E_FS_ROOT_INVALID")
        }

    private fun readRoot(root: String, mode: LayeredRigReadMode): LayeredRigDirectoryRead {
        val initial = posix.lstat(root)
        if (initial.kind != LayeredRigEntryKind.DIRECTORY) return rejected("E_FS_ROOT_INVALID")
        val names = posix.list(root) ?: return rejected("E_FS_ROOT_INVALID")
        if (!sameDirectory(initial, posix.lstat(root))) return rejected("E_FS_ROOT_INVALID")
        if (names.any(LayeredRigPackageContract::unsafeName)) return rejected("E_FS_PATH_ESCAPE")

        val entries = mutableListOf<LayeredRigEntry>()
        val stats = mutableMapOf<String, LayeredRigStat>()
        var unexpected = false
        for (name in names) {
            if (name !in LayeredRigPackageContract.names) {
                unexpected = true
                continue
            }
            val stat = try {
                posix.lstat(child(root, name))
            } catch (_: IOException) {
                null
            }
            if (stat != null) stats[name] = stat
            entries.add(LayeredRigEntry(name, stat?.kind ?: LayeredRigEntryKind.OTHER, stat?.size ?: 0, ByteArray(0)))
        }
        if (unexpected) return rejected("E_FS_UNEXPECTED_ENTRY")
        LayeredRigPackageContract.entriesError(entries)?.let { return rejected(it) }
        val sizeViolation = LayeredRigPackageContract.sizeError(entries)

        var rigJson: ByteArray? = null
        val textures = linkedMapOf<String, ByteArray>()
        for ((index, entry) in entries.withIndex()) {
            val stat = stats[entry.name] ?: return rejected("E_FS_NOT_REGULAR")
            val isRig = entry.name == LayeredRigPackageContract.RIG_NAME
            val count = when {
                sizeViolation != null -> 0
                isRig || mode == LayeredRigReadMode.FULL -> entry.byteLength.toInt()
                else -> minOf(HEAD_BYTES.toLong(), entry.byteLength).toInt()
            }
            val bytes = readEntry(child(root, entry.name), stat, count) ?: return rejected("E_FS_NOT_REGULAR")
            if (isRig) {
                rigJson = bytes
            } else {
                entries[index] = entry.copy(head = bytes.copyOf(minOf(HEAD_BYTES, bytes.size)))
                if (mode == LayeredRigReadMode.FULL) textures[entry.name] = bytes
            }
        }
        if (!sameDirectory(initial, posix.lstat(root))) return rejected("E_FS_ROOT_INVALID")

        val result = LayeredRigPackageContract.validate(LayeredRigSnapshot(entries, rigJson))
        if (!result.ok) return LayeredRigDirectoryRead(result, null, emptyMap())
        return LayeredRigDirectoryRead(result, rigJson, if (mode == LayeredRigReadMode.FULL) textures else emptyMap())
    }

    /** lstat → open → fstat → read exactly [count] bytes → fstat → lstat, all bound to the same regular file. */
    private fun readEntry(path: String, expected: LayeredRigStat, count: Int): ByteArray? {
        if (!sameFile(expected, lstatOrNull(path))) return null
        return try {
            posix.open(path).use { file ->
                if (!sameFile(expected, file.fstat())) return null
                val bytes = ByteArray(count)
                var offset = 0
                while (offset < count) {
                    val read = file.read(bytes, offset, count - offset)
                    if (read <= 0) return null
                    offset += read
                }
                if (!sameFile(expected, file.fstat())) return null
                if (!sameFile(expected, lstatOrNull(path))) return null
                bytes
            }
        } catch (_: IOException) {
            null
        }
    }

    private fun lstatOrNull(path: String): LayeredRigStat? =
        try {
            posix.lstat(path)
        } catch (_: IOException) {
            null
        }

    private fun child(root: String, name: String) = if (root.endsWith("/")) root + name else "$root/$name"

    private fun sameDirectory(expected: LayeredRigStat, current: LayeredRigStat) =
        current.kind == LayeredRigEntryKind.DIRECTORY && current.device == expected.device && current.inode == expected.inode

    private fun sameFile(expected: LayeredRigStat, current: LayeredRigStat?) =
        current != null && current.kind == LayeredRigEntryKind.FILE && current.device == expected.device &&
            current.inode == expected.inode && current.size == expected.size

    private fun rejected(code: String) =
        LayeredRigDirectoryRead(LayeredRigValidationResult(ok = false, code = code), null, emptyMap())

    private companion object {
        const val HEAD_BYTES = 33
    }
}

internal object LayeredRigDirectoryReaders {
    private val posixReader by lazy { LayeredRigPosixDirectoryReader(AndroidOsLayeredRigPosix) }

    /** ART and Dalvik both report `java.vm.name == "Dalvik"` on every supported API level. */
    fun isAndroidRuntime(vmName: String? = System.getProperty("java.vm.name")): Boolean =
        vmName != null && vmName.equals("Dalvik", ignoreCase = true)

    fun forRuntime(vmName: String? = System.getProperty("java.vm.name")): LayeredRigDirectoryReader =
        if (isAndroidRuntime(vmName)) posixReader else LayeredRigNioDirectoryReader
}
