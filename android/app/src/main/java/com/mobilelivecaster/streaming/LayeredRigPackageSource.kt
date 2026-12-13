package com.mobilelivecaster.streaming

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream

internal sealed interface LayeredRigPackageSourceRead {
    /** [textures] holds the twenty textures in `LayeredRigPackageDigest.FILE_NAMES` order. */
    class Ok(val rigJson: ByteArray, val textures: Map<String, ByteArray>) : LayeredRigPackageSourceRead

    data class Rejected(val code: String) : LayeredRigPackageSourceRead
}

/** One validated read of a package. Implementations never throw; every failure is a [LayeredRigPackageSourceRead.Rejected]. */
internal fun interface LayeredRigPackageSource {
    fun read(shouldContinue: () -> Boolean): LayeredRigPackageSourceRead
}

/** A package directory addressed by path (app-owned storage). Validation and reading are delegated to [reader]. */
internal class LayeredRigDirectoryPackageSource(
    val directory: File,
    private val reader: LayeredRigDirectoryReader = LayeredRigDirectoryReaders.forRuntime(),
) : LayeredRigPackageSource {
    override fun read(shouldContinue: () -> Boolean): LayeredRigPackageSourceRead {
        if (!shouldContinue()) return LayeredRigPackageSourceRead.Rejected(LayeredRigPackageStaging.CANCELLED_CODE)
        val read = reader.read(directory, LayeredRigReadMode.FULL)
        if (!read.result.ok) return LayeredRigPackageSourceRead.Rejected(read.result.code ?: "E_FS_ROOT_INVALID")
        if (!shouldContinue()) return LayeredRigPackageSourceRead.Rejected(LayeredRigPackageStaging.CANCELLED_CODE)
        val rigJson = read.rigJson ?: return LayeredRigPackageSourceRead.Rejected("E_FS_MISSING_RIG_JSON")
        val textures = LinkedHashMap<String, ByteArray>()
        for (name in LayeredRigPackageDigest.FILE_NAMES.drop(1)) {
            textures[name] = read.textures[name] ?: return LayeredRigPackageSourceRead.Rejected("E_FS_MISSING_TEXTURE")
        }
        return LayeredRigPackageSourceRead.Ok(rigJson, textures)
    }
}

internal data class LayeredRigSourceEntry(val name: String, val isDirectory: Boolean, val token: String)

/** Flat view of a document tree: the direct children of one folder. */
internal interface LayeredRigSourceListing {
    /** `null` means the folder could not be listed. */
    fun entries(): List<LayeredRigSourceEntry>?

    @Throws(IOException::class)
    fun open(entry: LayeredRigSourceEntry): InputStream?
}

/**
 * Reads a package through a [LayeredRigSourceListing] (the SAF document tree on devices). The entry rules run before
 * anything is opened, every stream is bounded to its size limit + 1 and always closed, and the bytes that were read are
 * validated by the shared contract.
 */
internal class LayeredRigListingPackageSource(private val listing: LayeredRigSourceListing) : LayeredRigPackageSource {
    override fun read(shouldContinue: () -> Boolean): LayeredRigPackageSourceRead {
        val listed = try {
            listing.entries()
        } catch (_: Exception) {
            null
        } ?: return LayeredRigPackageSourceRead.Rejected("E_FS_ROOT_INVALID")

        val entries = listed.map { entry ->
            val kind = if (entry.isDirectory) LayeredRigEntryKind.DIRECTORY else LayeredRigEntryKind.FILE
            LayeredRigEntry(entry.name, kind, 0, ByteArray(0))
        }
        LayeredRigPackageContract.entriesError(entries)?.let { return LayeredRigPackageSourceRead.Rejected(it) }
        val byName = listed.associateBy { it.name }

        val contents = LinkedHashMap<String, ByteArray>()
        for (name in LayeredRigPackageDigest.FILE_NAMES) {
            if (!shouldContinue()) return LayeredRigPackageSourceRead.Rejected(LayeredRigPackageStaging.CANCELLED_CODE)
            val entry = byName[name] ?: return LayeredRigPackageSourceRead.Rejected("E_FS_MISSING_TEXTURE")
            val limit = if (name == LayeredRigPackageContract.RIG_NAME) RIG_JSON_READ_LIMIT else PNG_READ_LIMIT
            contents[name] = readBounded(entry, limit)
                ?: return LayeredRigPackageSourceRead.Rejected(LayeredRigPackageStaging.SOURCE_CHANGED_CODE)
        }

        val rigJson = contents.getValue(LayeredRigPackageContract.RIG_NAME)
        val snapshotEntries = contents.map { (name, bytes) ->
            LayeredRigEntry(name, LayeredRigEntryKind.FILE, bytes.size.toLong(), bytes.copyOf(minOf(HEAD_BYTES, bytes.size)))
        }
        val result = LayeredRigPackageContract.validate(LayeredRigSnapshot(snapshotEntries, rigJson))
        if (!result.ok) return LayeredRigPackageSourceRead.Rejected(result.code ?: "E_FS_ROOT_INVALID")
        val textures = LinkedHashMap<String, ByteArray>()
        for (name in LayeredRigPackageDigest.FILE_NAMES.drop(1)) textures[name] = contents.getValue(name)
        return LayeredRigPackageSourceRead.Ok(rigJson, textures)
    }

    /** Reads at most [limit] bytes. `null` when the entry cannot be opened or the read fails. */
    private fun readBounded(entry: LayeredRigSourceEntry, limit: Int): ByteArray? =
        try {
            listing.open(entry)?.use { input ->
                val output = ByteArrayOutputStream()
                val chunk = ByteArray(minOf(limit, CHUNK_BYTES))
                var total = 0
                while (total < limit) {
                    val count = input.read(chunk, 0, minOf(chunk.size, limit - total))
                    if (count <= 0) break
                    output.write(chunk, 0, count)
                    total += count
                }
                output.toByteArray()
            }
        } catch (_: Exception) {
            null
        }

    private companion object {
        const val RIG_JSON_READ_LIMIT = 262_145
        const val PNG_READ_LIMIT = 524_289
        const val HEAD_BYTES = 33
        const val CHUNK_BYTES = 64 * 1024
    }
}
