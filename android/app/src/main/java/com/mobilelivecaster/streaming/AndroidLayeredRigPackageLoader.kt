package com.mobilelivecaster.streaming

import java.io.File
import java.util.concurrent.CancellationException

/**
 * Worker-only production loader: one safe FULL read, then the model is built from exactly the bytes that passed
 * validation. Cancellation is checked after the read and before every layer decode.
 */
internal class AndroidLayeredRigPackageLoader(
    private val reader: LayeredRigDirectoryReader = LayeredRigDirectoryReaders.forRuntime(),
    private val decode: (ByteArray) -> DecodedRigPng? = AndroidLayeredRigModel::decodePng,
) : LayeredRigModelLoader {
    override fun load(directory: File, isCancelled: () -> Boolean): AndroidLayeredRigModel {
        if (isCancelled()) throw CancellationException("layered rig load cancelled")
        val read = reader.read(directory, LayeredRigReadMode.FULL)
        if (!read.result.ok) throw LayeredRigLoadException(read.result.code ?: "E_FS_ROOT_INVALID")
        val rigJson = read.rigJson ?: throw LayeredRigLoadException("E_FS_MISSING_RIG_JSON")
        return AndroidLayeredRigModel.load(rigJson, read.textures) { bytes ->
            if (isCancelled()) throw CancellationException("layered rig load cancelled")
            decode(bytes)
        }
    }
}
