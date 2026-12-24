package com.mobilelivecaster.streaming

import java.io.File

internal class TestRecordingClipStore(cacheDirectory: File) {
    companion object {
        val validId = Regex("tr-[a-z0-9]{1,16}-[a-z0-9]{1,8}")
    }
    private val root = File(cacheDirectory.canonicalFile, "test-recordings")

    private fun target(id: String, part: Boolean = false): File? = runCatching {
        if (!validId.matches(id) || root.canonicalFile != root) return null
        File(root, id + if (part) ".mp4.part" else ".mp4").takeIf { it.canonicalFile == it }
    }.getOrNull()

    fun begin(clipId: String): File? = runCatching {
        val part = target(clipId, true) ?: return null
        target(clipId) ?: return null
        root.mkdirs()
        purgeAll()
        part.takeIf { root.list()?.isEmpty() == true && it.createNewFile() }
    }.getOrNull()

    fun commit(clipId: String, maxBytes: Long): Boolean {
        val part = target(clipId, true) ?: return false
        val final = target(clipId)
        if (final != null && part.isFile && part.length() in 1..maxBytes && part.renameTo(final)) return true
        part.delete()
        return false
    }

    fun open(clipId: String) = target(clipId)?.takeIf { it.isFile && it.length() in 1..209_715_200L }

    fun delete(clipId: String): Boolean {
        val files = listOf(target(clipId) ?: return false, target(clipId, true) ?: return false)
        return files.all { !it.exists() || it.delete() }
    }

    fun purgeAll(): Boolean = runCatching {
        if (root.canonicalFile != root) return false
        root.listFiles()?.forEach { it.delete() }
        !root.exists() || root.list()?.isEmpty() == true
    }.getOrDefault(false)
}

internal object TestRecordingPlayerSource {
    fun resolve(store: TestRecordingClipStore, clipId: String?) = clipId?.let(store::open)
}
