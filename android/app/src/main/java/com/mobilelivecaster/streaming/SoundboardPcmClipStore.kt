package com.mobilelivecaster.streaming

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal class SoundboardChecksum {
    private var value = 0x811c9dc5.toInt()
    fun add(byte: Int) { value = (value xor (byte and 255)) * 0x01000193 }
    fun hex() = Integer.toHexString(value).padStart(8, '0')
}

internal class SoundboardPcmClipStore(rootDirectory: File) {
    companion object {
        val validId = Regex("sb-(bgm|se|builtin)-[a-z0-9-]{1,48}")
        private const val HEADER = 16
        private const val MAX_PCM = 34_560_000
    }

    private val root = File(rootDirectory.absoluteFile.parentFile!!.canonicalFile, rootDirectory.name)
    private val stages = mutableMapOf<String, File>()

    private fun target(id: String): File? {
        if (!validId.matches(id) || root.canonicalFile != root) return null
        return File(root, "$id.pcm").takeIf { it.canonicalFile == it }
    }

    fun abort(id: String) {
        stages.remove(id)?.let { if (it.canonicalFile == it) it.delete() }
    }

    fun begin(clipId: String, sampleRate: Int, channels: Int): Boolean = runCatching {
        if (target(clipId) == null || sampleRate !in SoundboardWavImporter.rates || channels !in 1..2) return false
        abort(clipId)
        root.mkdirs()
        val tmp = File.createTempFile("stage-", ".tmp", root)
        stages[clipId] = tmp
        RandomAccessFile(tmp, "rw").use {
            it.writeInt(sampleRate)
            it.writeInt(channels)
            it.writeLong(0)
        }
        true
    }.getOrElse { abort(clipId); false }

    fun append(clipId: String, chunk: ByteArray): Boolean = runCatching {
        val tmp = stages[clipId] ?: return false
        check(tmp.canonicalFile == tmp && chunk.isNotEmpty() && tmp.length() + chunk.size <= MAX_PCM + HEADER)
        tmp.appendBytes(chunk)
        true
    }.getOrElse { abort(clipId); false }

    fun commit(clipId: String, byteLength: Int, checksum: String): Boolean {
        val tmp = stages[clipId] ?: return false
        try {
            val output = target(clipId) ?: return false
            if (tmp.canonicalFile != tmp || byteLength !in 1..MAX_PCM || tmp.length() != byteLength.toLong() + HEADER) return false
            RandomAccessFile(tmp, "rw").use { file ->
                file.seek(4)
                val channels = file.readInt()
                if (channels !in 1..2 || byteLength % (channels * 2) != 0) return false
                file.seek(HEADER.toLong())
                val hash = SoundboardChecksum()
                val block = ByteArray(65536)
                while (true) {
                    val count = file.read(block)
                    if (count < 0) break
                    for (i in 0 until count) hash.add(block[i].toInt())
                }
                if (hash.hex() != checksum) return false
                file.seek(8)
                file.writeBytes(checksum)
                file.fd.sync()
            }
            return tmp.renameTo(output)
        } catch (_: Exception) {
            return false
        } finally {
            abort(clipId)
        }
    }

    fun open(clipId: String): SoundboardClip? = runCatching {
        val input = target(clipId) ?: return null
        RandomAccessFile(input, "r").use { file ->
            val size = file.length() - HEADER
            val rate = file.readInt()
            val channels = file.readInt()
            if (size !in 1L..MAX_PCM.toLong() || rate !in SoundboardWavImporter.rates ||
                channels !in 1..2 || size % (channels * 2) != 0L) return null
            val checksum = ByteArray(8).also(file::readFully).toString(Charsets.US_ASCII)
            val samples = ShortArray(size.toInt() / 2)
            val block = ByteBuffer.allocate(65536).order(ByteOrder.LITTLE_ENDIAN)
            val hash = SoundboardChecksum()
            var offset = 0
            while (offset < samples.size) {
                val count = minOf(block.capacity() / 2, samples.size - offset)
                file.readFully(block.array(), 0, count * 2)
                for (i in 0 until count * 2) hash.add(block.array()[i].toInt())
                block.asShortBuffer().get(samples, offset, count)
                offset += count
            }
            if (hash.hex() != checksum) return null
            SoundboardClip(samples, rate, channels)
        }
    }.getOrNull()

    fun contains(clipId: String) = target(clipId)?.isFile == true
    fun delete(clipId: String) = target(clipId)?.takeIf { it.isFile }?.delete() == true

    fun list(): List<Map<String, Any>> {
        if (root.canonicalFile != root) return emptyList()
        return root.list().orEmpty().mapNotNull { name ->
            if (!name.endsWith(".pcm")) return@mapNotNull null
            val id = name.removeSuffix(".pcm")
            val file = target(id) ?: return@mapNotNull null
            runCatching {
                RandomAccessFile(file, "r").use {
                    it.seek(8)
                    val hash = ByteArray(8).also(it::readFully).toString(Charsets.US_ASCII)
                    mapOf("clipId" to id, "checksum" to hash, "byteLength" to (it.length() - HEADER))
                }
            }.getOrNull()
        }
    }
}
