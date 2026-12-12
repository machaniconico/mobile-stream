package com.mobilelivecaster.streaming

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.SeekableByteChannel
import java.nio.file.DirectoryStream
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.SecureDirectoryStream
import java.nio.file.StandardOpenOption.READ
import java.nio.file.attribute.BasicFileAttributeView
import java.nio.file.attribute.BasicFileAttributes

/**
 * Host JVM reader. The only production class allowed to reference `java.nio.file`, which minSdk 24 devices lack.
 * Android runtimes use [LayeredRigPosixDirectoryReader] instead (see [LayeredRigDirectoryReaders]).
 */
internal object LayeredRigNioDirectoryReader : LayeredRigDirectoryReader {
    private const val HEAD_BYTES = 33L

    override fun read(directory: File, mode: LayeredRigReadMode): LayeredRigDirectoryRead {
        return try {
            val root = directory.toPath()
            val initial = attributes(root)
            if (!initial.isDirectory || initial.fileKey() == null) return rejected("E_FS_ROOT_INVALID")
            Files.newDirectoryStream(root).use { stream ->
                if (stream is SecureDirectoryStream<Path>) {
                    val opened = stream.getFileAttributeView(BasicFileAttributeView::class.java).readAttributes()
                    if (!sameDirectory(initial, opened)) return rejected("E_FS_ROOT_INVALID")
                    readDirectory(stream, mode,
                        { stream.getFileAttributeView(it.fileName, BasicFileAttributeView::class.java, NOFOLLOW_LINKS).readAttributes() },
                        { stream.newByteChannel(it.fileName, setOf(READ, NOFOLLOW_LINKS)) },
                    )
                } else {
                    // Some Unix providers, including macOS, expose only path-based directory streams.
                    if (!sameDirectory(initial, attributes(root))) return rejected("E_FS_ROOT_INVALID")
                    val result = readDirectory(stream, mode, ::attributes) { Files.newByteChannel(it, READ, NOFOLLOW_LINKS) }
                    if (!sameDirectory(initial, attributes(root))) return rejected("E_FS_ROOT_INVALID")
                    result
                }
            }
        } catch (_: IOException) {
            rejected("E_FS_ROOT_INVALID")
        } catch (_: RuntimeException) {
            rejected("E_FS_ROOT_INVALID")
        }
    }

    private fun rejected(code: String) =
        LayeredRigDirectoryRead(LayeredRigValidationResult(ok = false, code = code), null, emptyMap())

    private fun kind(info: BasicFileAttributes) = when {
        info.isRegularFile -> LayeredRigEntryKind.FILE
        info.isSymbolicLink -> LayeredRigEntryKind.SYMLINK
        info.isDirectory -> LayeredRigEntryKind.DIRECTORY
        else -> LayeredRigEntryKind.OTHER
    }

    private fun attributes(path: Path): BasicFileAttributes =
        Files.readAttributes(path, BasicFileAttributes::class.java, NOFOLLOW_LINKS)

    private fun sameDirectory(expected: BasicFileAttributes, current: BasicFileAttributes): Boolean =
        current.isDirectory && current.fileKey() == expected.fileKey()

    private fun readDirectory(
        directory: DirectoryStream<Path>,
        mode: LayeredRigReadMode,
        attributes: (Path) -> BasicFileAttributes,
        open: (Path) -> SeekableByteChannel,
    ): LayeredRigDirectoryRead {
        val entries = mutableListOf<LayeredRigEntry>()
        val files = mutableMapOf<String, Pair<Path, BasicFileAttributes>>()
        var unexpected = false
        for (path in directory) {
            val name = path.fileName.toString()
            if (LayeredRigPackageContract.unsafeName(name)) return rejected("E_FS_PATH_ESCAPE")
            if (name !in LayeredRigPackageContract.names) {
                unexpected = true
                continue
            }
            val info = entryInfo(path, attributes)
            if (info != null) files[name] = path to info
            entries.add(LayeredRigEntry(name, info?.let(::kind) ?: LayeredRigEntryKind.OTHER, info?.size() ?: 0, ByteArray(0)))
        }
        if (unexpected) return rejected("E_FS_UNEXPECTED_ENTRY")
        LayeredRigPackageContract.entriesError(entries)?.let { return rejected(it) }
        val sizeViolation = LayeredRigPackageContract.sizeError(entries)
        var rigJson: ByteArray? = null
        val textures = linkedMapOf<String, ByteArray>()
        for ((index, entry) in entries.withIndex()) {
            val (child, original) = files[entry.name] ?: return rejected("E_FS_NOT_REGULAR")
            val count = when {
                sizeViolation != null -> 0
                entry.name == LayeredRigPackageContract.RIG_NAME -> entry.byteLength.toInt()
                mode == LayeredRigReadMode.FULL -> entry.byteLength.toInt()
                else -> minOf(HEAD_BYTES, entry.byteLength).toInt()
            }
            val bytes = readEntry(child, original, count, attributes, open) ?: return rejected("E_FS_NOT_REGULAR")
            if (entry.name == LayeredRigPackageContract.RIG_NAME) {
                rigJson = bytes
            } else {
                entries[index] = entry.copy(head = bytes.copyOf(minOf(HEAD_BYTES.toInt(), bytes.size)))
                if (mode == LayeredRigReadMode.FULL) textures[entry.name] = bytes
            }
        }
        val result = LayeredRigPackageContract.validate(LayeredRigSnapshot(entries, rigJson))
        if (!result.ok) return LayeredRigDirectoryRead(result, null, emptyMap())
        return LayeredRigDirectoryRead(result, rigJson, if (mode == LayeredRigReadMode.FULL) textures else emptyMap())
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
