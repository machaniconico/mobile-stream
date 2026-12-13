package com.mobilelivecaster.streaming

import java.io.File
import java.security.MessageDigest
import java.util.Collections

internal data class LayeredRigDirectoryDigest(val digest: String?, val code: String?)

/**
 * Content address of a layered-rig package, identical to the iOS `BroadcastLayeredRigPackageDigest`:
 * `SHA-256(DOMAIN_TAG ‖ for each file in FILE_NAMES order: UTF8(name) ‖ 0x00 ‖ UInt64BE(byteLength) ‖ bytes)`.
 */
internal object LayeredRigPackageDigest {
    const val DOMAIN_TAG = "mlc-layered-rig-package-v1\n"
    const val PACKAGE_ID_PREFIX = "rig-"

    val FILE_NAMES: List<String> = Collections.unmodifiableList(
        listOf(LayeredRigPackageContract.RIG_NAME) + LAYERED_RIG_LAYER_IDS.map { "$it.png" },
    )

    private val packageIdPattern = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,95}")
    private val hexDigits = "0123456789abcdef".toCharArray()

    /** `null` unless the names are exactly [FILE_NAMES] in order. The contents are not validated. */
    fun digest(files: List<Pair<String, ByteArray>>): String? {
        if (files.size != FILE_NAMES.size) return null
        for (index in files.indices) {
            if (files[index].first != FILE_NAMES[index]) return null
        }
        val sha = MessageDigest.getInstance("SHA-256")
        sha.update(DOMAIN_TAG.toByteArray(Charsets.US_ASCII))
        val length = ByteArray(8)
        for ((name, bytes) in files) {
            sha.update(name.toByteArray(Charsets.UTF_8))
            sha.update(0.toByte())
            val size = bytes.size.toLong()
            for (shift in 0 until 8) length[shift] = (size ushr (56 - shift * 8)).toByte()
            sha.update(length)
            sha.update(bytes)
        }
        val hash = sha.digest()
        val hex = CharArray(hash.size * 2)
        for ((index, byte) in hash.withIndex()) {
            val value = byte.toInt() and 0xff
            hex[index * 2] = hexDigits[value ushr 4]
            hex[index * 2 + 1] = hexDigits[value and 0x0f]
        }
        return String(hex)
    }

    /** Reads [directory] through [reader] (FULL) and digests the validated bytes, or returns the contract code. */
    fun digest(
        directory: File,
        reader: LayeredRigDirectoryReader = LayeredRigDirectoryReaders.forRuntime(),
    ): LayeredRigDirectoryDigest {
        val read = reader.read(directory, LayeredRigReadMode.FULL)
        if (!read.result.ok) return LayeredRigDirectoryDigest(null, read.result.code ?: "E_FS_ROOT_INVALID")
        val rigJson = read.rigJson ?: return LayeredRigDirectoryDigest(null, "E_FS_MISSING_RIG_JSON")
        val files = ArrayList<Pair<String, ByteArray>>(FILE_NAMES.size)
        files.add(FILE_NAMES[0] to rigJson)
        for (name in FILE_NAMES.drop(1)) {
            val bytes = read.textures[name] ?: return LayeredRigDirectoryDigest(null, "E_FS_MISSING_TEXTURE")
            files.add(name to bytes)
        }
        return LayeredRigDirectoryDigest(digest(files), null)
    }

    fun packageId(digest: String): String = PACKAGE_ID_PREFIX + digest

    /** Same lexical rule as `LayeredRigPackageReferencePolicy`: `[A-Za-z0-9][A-Za-z0-9_-]{0,95}`, ASCII only. */
    fun isValidPackageId(name: String): Boolean = packageIdPattern.matches(name)

    fun isPublishedPackageName(name: String): Boolean = name.startsWith(PACKAGE_ID_PREFIX) && isValidPackageId(name)
}
