package com.mobilelivecaster.streaming

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.zip.CRC32
import java.util.zip.DataFormatException
import java.util.zip.Inflater

/** Reads one bounded ZIP snapshot before handing validated loose-file bytes to staging. */
internal class LayeredRigZipPackageSource(
    private val filename: String,
    private val open: () -> InputStream?,
) : LayeredRigPackageSource {
    override fun read(shouldContinue: () -> Boolean): LayeredRigPackageSourceRead = try {
        checkActive(shouldContinue)
        requireZip(filename.lowercase().endsWith(".zip"))
        val archive = open()?.use { snapshot(it, shouldContinue) } ?: reject(LayeredRigPackageStaging.IO_CODE)
        val (entries, wrapper) = Directory(archive).parse(shouldContinue)
        val files = LinkedHashMap<String, ByteArray>()
        var pngBytes = 0
        for (name in LayeredRigPackageDigest.FILE_NAMES) {
            checkActive(shouldContinue)
            val json = name == LayeredRigPackageContract.RIG_NAME
            val bytes = unpack(archive, entries.getValue(name), json, pngBytes, shouldContinue)
            files[name] = bytes
            if (!json) pngBytes += bytes.size
        }
        val rigJson = files.getValue(LayeredRigPackageContract.RIG_NAME)
        val snapshotEntries = files.map { (name, bytes) ->
            LayeredRigEntry(name, LayeredRigEntryKind.FILE, bytes.size.toLong(), bytes.copyOf(minOf(33, bytes.size)))
        }
        val validation = LayeredRigPackageContract.validate(LayeredRigSnapshot(snapshotEntries, rigJson))
        if (!validation.ok) reject(validation.code ?: INVALID)
        if (wrapper != null) {
            val digest = LayeredRigPackageDigest.digest(files.toList()) ?: reject(INVALID)
            if (wrapper != LayeredRigPackageDigest.packageId(digest)) reject(LayeredRigPackageStaging.PACKAGE_ID_CODE)
        }
        checkActive(shouldContinue)
        files.remove(LayeredRigPackageContract.RIG_NAME)
        LayeredRigPackageSourceRead.Ok(rigJson, files)
    } catch (error: ZipRejected) {
        LayeredRigPackageSourceRead.Rejected(error.code)
    } catch (_: DataFormatException) {
        LayeredRigPackageSourceRead.Rejected(INVALID)
    } catch (_: Exception) {
        LayeredRigPackageSourceRead.Rejected(LayeredRigPackageStaging.IO_CODE)
    }

    private fun snapshot(input: InputStream, shouldContinue: () -> Boolean): ByteArray {
        val bytes = ByteArrayOutputStream()
        val chunk = ByteArray(CHUNK)
        while (true) {
            checkActive(shouldContinue)
            val count = input.read(chunk, 0, minOf(CHUNK, ARCHIVE_LIMIT + 1 - bytes.size()))
            if (count < 0) return bytes.toByteArray()
            // A provider stream must make progress on a nonempty read.
            if (count == 0) reject(LayeredRigPackageStaging.IO_CODE)
            requireZip(bytes.size() + count <= ARCHIVE_LIMIT)
            bytes.write(chunk, 0, count)
        }
    }

    private data class Entry(
        val name: String,
        val nameOffset: Int,
        val nameLength: Int,
        val localOffset: Int,
        val flags: Int,
        val method: Int,
        val crc: Long,
        val compressedSize: Int,
        val size: Long,
        val kind: LayeredRigEntryKind,
        var payloadOffset: Int = 0,
    )

    private class Directory(private val bytes: ByteArray) {
        fun parse(shouldContinue: () -> Boolean): Pair<Map<String, Entry>, String?> {
            val end = endRecord()
            requireZip(u32(end + 4) == 0L)
            val count = u16(end + 10)
            requireZip(count != 0xffff && u16(end + 8) == count)
            if (count > LayeredRigPackageDigest.FILE_NAMES.size) reject("E_FS_UNEXPECTED_ENTRY")
            val start = boundedOffset(end + 16, end)
            requireZip(u32(end + 12) == (end - start).toLong())
            var cursor = start
            var wrapper: String? = null
            val entries = ArrayList<Entry>(count)
            repeat(count) {
                checkActive(shouldContinue)
                requireZip(end - cursor >= 46 && u32(cursor) == 0x02014b50L && u16(cursor + 34) == 0)
                val flags = u16(cursor + 8)
                val method = u16(cursor + 10)
                requireZip(method == 0 || method == 8)
                val allowed = if (method == 8) 0x080e else 0x0808
                requireZip(flags and allowed.inv() == 0)

                val nameOffset = cursor + 46
                val nameLength = u16(cursor + 28)
                val nameEnd = nameOffset + nameLength
                val extraEnd = nameEnd + u16(cursor + 30)
                val next = extraEnd + u16(cursor + 32)
                requireZip(next <= end)
                validateExtra(nameEnd, extraEnd)
                val rawName = String(bytes, nameOffset, nameLength, Charsets.ISO_8859_1)
                val (prefix, name) = path(rawName)
                if (entries.isEmpty()) wrapper = prefix
                if (prefix != wrapper) reject("E_FS_PATH_ESCAPE")
                entries += Entry(
                    name, nameOffset, nameLength, boundedOffset(cursor + 42, start),
                    flags, method, u32(cursor + 16), boundedOffset(cursor + 20, start),
                    u32(cursor + 24).also { requireZip(it != 0xffffffffL) },
                    entryKind(u16(cursor + 4) ushr 8, u32(cursor + 38)),
                )
                cursor = next
            }
            requireZip(cursor == end)
            val localOrder = entries.sortedBy { it.localOffset }
            requireZip((localOrder.firstOrNull()?.localOffset ?: start) == 0)
            for ((index, entry) in localOrder.withIndex()) {
                checkActive(shouldContinue)
                localRecord(entry, localOrder.getOrNull(index + 1)?.localOffset ?: start)
            }
            LayeredRigPackageContract.entriesError(entries.map { LayeredRigEntry(it.name, it.kind, 0, ByteArray(0)) })
                ?.let { reject(it) }
            return entries.associateBy { it.name } to wrapper
        }

        private fun endRecord(): Int {
            for (offset in bytes.size - 22 downTo maxOf(0, bytes.size - 22 - 0xffff)) {
                if (u32(offset) == 0x06054b50L && u16(offset + 20) == bytes.size - offset - 22) return offset
            }
            reject(INVALID)
        }

        private fun localRecord(entry: Entry, end: Int) {
            val start = entry.localOffset
            requireZip(end - start >= 30 && u32(start) == 0x04034b50L)
            requireZip(u16(start + 6) == entry.flags && u16(start + 8) == entry.method)
            val nameStart = start + 30
            val nameEnd = nameStart + u16(start + 26)
            val dataStart = nameEnd + u16(start + 28)
            requireZip(dataStart <= end && nameEnd - nameStart == entry.nameLength)
            for (i in 0 until entry.nameLength) {
                requireZip(bytes[nameStart + i] == bytes[entry.nameOffset + i])
            }
            validateExtra(nameEnd, dataStart)
            requireZip(entry.compressedSize <= end - dataStart)
            entry.payloadOffset = dataStart
            val dataEnd = dataStart + entry.compressedSize
            val hasDescriptor = entry.flags and 8 != 0
            for ((offset, expected) in listOf(14 to entry.crc, 18 to entry.compressedSize.toLong(), 22 to entry.size)) {
                val value = u32(start + offset)
                requireZip(value == expected || (hasDescriptor && value == 0L))
            }
            if (!hasDescriptor) {
                requireZip(dataEnd == end)
                return
            }
            val descriptor = when (end - dataEnd) {
                12 -> dataEnd
                16 -> {
                    requireZip(u32(dataEnd) == 0x08074b50L)
                    dataEnd + 4
                }
                else -> reject(INVALID)
            }
            requireZip(u32(descriptor) == entry.crc && u32(descriptor + 4) == entry.compressedSize.toLong() &&
                u32(descriptor + 8) == entry.size)
        }

        private fun validateExtra(start: Int, end: Int) {
            var offset = start
            while (offset < end) {
                requireZip(end - offset >= 4 && u16(offset) != 1) // ZIP64 extra field
                offset += 4 + u16(offset + 2)
                requireZip(offset <= end)
            }
        }

        private fun boundedOffset(offset: Int, limit: Int): Int {
            val value = u32(offset)
            requireZip(value <= limit.toLong())
            return value.toInt()
        }

        private fun u16(offset: Int): Int =
            (bytes[offset].toInt() and 255) or ((bytes[offset + 1].toInt() and 255) shl 8)

        private fun u32(offset: Int): Long = u16(offset).toLong() or (u16(offset + 2).toLong() shl 16)
    }

    private companion object {
        const val CHUNK = 64 * 1024
        const val ARCHIVE_LIMIT = 16 * 1024 * 1024
        const val INVALID = "E_FS_ROOT_INVALID"
        val wrapperPattern = Regex("rig-[0-9a-f]{64}")

        class ZipRejected(val code: String) : Exception()

        fun reject(code: String): Nothing = throw ZipRejected(code)
        fun requireZip(condition: Boolean) {
            if (!condition) reject(INVALID)
        }

        fun checkActive(shouldContinue: () -> Boolean) {
            if (!shouldContinue()) reject(LayeredRigPackageStaging.CANCELLED_CODE)
        }

        fun path(raw: String): Pair<String?, String> {
            val parts = raw.split('/', limit = 3)
            if (raw.any { it == '\u0000' || it == '\\' || it == ':' } ||
                parts.any { it.isEmpty() || it == "." || it == ".." || it == "__MACOSX" } ||
                parts.size > 2 || (parts.size == 2 && !wrapperPattern.matches(parts[0]))) {
                reject("E_FS_PATH_ESCAPE")
            }
            return (if (parts.size == 2) parts[0] else null) to parts.last()
        }

        fun entryKind(host: Int, attributes: Long): LayeredRigEntryKind {
            val unixType = if (host == 3 || host == 19) (attributes ushr 16).toInt() and 0xf000 else 0
            return when {
                unixType == 0xa000 -> LayeredRigEntryKind.SYMLINK
                attributes and 0x10L != 0L || (unixType != 0 && unixType != 0x8000) -> LayeredRigEntryKind.OTHER
                else -> LayeredRigEntryKind.FILE
            }
        }

        fun unpack(
            archive: ByteArray, entry: Entry, json: Boolean, pngBytes: Int, shouldContinue: () -> Boolean,
        ): ByteArray {
            val limit = if (json) 262_144 else 524_288
            val crc = CRC32()
            val output = ByteArrayOutputStream()
            fun remaining(): Int {
                val file = limit - output.size()
                return if (json) file else minOf(file, 2_097_152 - pngBytes - output.size())
            }
            fun append(bytes: ByteArray, offset: Int, count: Int) {
                if (output.size() + count > limit) reject(if (json) "E_JSON_TOO_LARGE" else "E_PNG_TOO_LARGE")
                if (count > remaining()) reject("E_PNG_TOTAL_TOO_LARGE")
                crc.update(bytes, offset, count)
                output.write(bytes, offset, count)
            }

            if (entry.method == 0) {
                var offset = 0
                while (offset < entry.compressedSize) {
                    checkActive(shouldContinue)
                    val count = minOf(CHUNK, remaining() + 1, entry.compressedSize - offset)
                    append(archive, entry.payloadOffset + offset, count)
                    offset += count
                }
            } else {
                val inflater = Inflater(true)
                try {
                    val buffer = ByteArray(CHUNK)
                    var supplied = 0
                    while (!inflater.finished()) {
                        checkActive(shouldContinue)
                        if (inflater.needsInput() && supplied < entry.compressedSize) {
                            val count = minOf(CHUNK, entry.compressedSize - supplied)
                            inflater.setInput(archive, entry.payloadOffset + supplied, count)
                            supplied += count
                        }
                        val inputBefore = inflater.remaining
                        val count = inflater.inflate(buffer, 0, minOf(CHUNK, remaining() + 1))
                        requireZip(count > 0 || inflater.finished() || inflater.remaining < inputBefore)
                        append(buffer, 0, count)
                    }
                    requireZip(inflater.remaining == 0 && supplied == entry.compressedSize)
                } finally {
                    inflater.end()
                }
            }
            requireZip(output.size().toLong() == entry.size && crc.value == entry.crc)
            return output.toByteArray()
        }
    }
}
