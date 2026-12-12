package com.mobilelivecaster.streaming

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructStat
import java.io.File
import java.io.FileDescriptor
import java.io.IOException

/**
 * Thin `android.system.Os` binding for [LayeredRigPosixDirectoryReader]. Uses only API 21 calls and constants so
 * the same path runs on API 24 through 36. `O_CLOEXEC` (API 27) is deliberately not used; descriptors never
 * outlive a single read and are closed before the reader returns.
 */
internal object AndroidOsLayeredRigPosix : LayeredRigPosix {
    override fun lstat(path: String): LayeredRigStat =
        try {
            Os.lstat(path).toRigStat()
        } catch (error: ErrnoException) {
            throw IOException("lstat failed", error)
        }

    override fun list(path: String): Array<String>? = File(path).list()

    override fun open(path: String): LayeredRigPosixFile {
        val flags = OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK
        val descriptor = try {
            Os.open(path, flags, 0)
        } catch (error: ErrnoException) {
            throw IOException("open failed", error)
        }
        return Handle(descriptor)
    }

    private fun StructStat.toRigStat(): LayeredRigStat {
        val kind = when {
            OsConstants.S_ISREG(st_mode) -> LayeredRigEntryKind.FILE
            OsConstants.S_ISLNK(st_mode) -> LayeredRigEntryKind.SYMLINK
            OsConstants.S_ISDIR(st_mode) -> LayeredRigEntryKind.DIRECTORY
            else -> LayeredRigEntryKind.OTHER
        }
        return LayeredRigStat(kind, st_size, st_dev, st_ino)
    }

    private class Handle(private val descriptor: FileDescriptor) : LayeredRigPosixFile {
        private var closed = false

        override fun fstat(): LayeredRigStat =
            try {
                Os.fstat(descriptor).toRigStat()
            } catch (error: ErrnoException) {
                throw IOException("fstat failed", error)
            }

        override fun read(buffer: ByteArray, offset: Int, count: Int): Int =
            try {
                Os.read(descriptor, buffer, offset, count)
            } catch (error: ErrnoException) {
                throw IOException("read failed", error)
            }

        override fun close() {
            if (closed) return
            closed = true
            try {
                Os.close(descriptor)
            } catch (error: ErrnoException) {
                throw IOException("close failed", error)
            }
        }
    }
}
