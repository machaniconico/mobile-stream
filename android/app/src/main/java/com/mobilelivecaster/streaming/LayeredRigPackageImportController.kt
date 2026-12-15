package com.mobilelivecaster.streaming

import java.io.File
import java.io.IOException
import java.util.concurrent.locks.Lock

/** Classifies a JS-supplied source URI. Only content URIs and paths inside app-owned roots are importable. */
internal object LayeredRigImportSourcePolicy {
    sealed interface Resolution {
        data class LocalDirectory(val directory: File) : Resolution
        data class LocalZip(val file: File) : Resolution
        data class ContentUri(val uri: String) : Resolution
        object Untrusted : Resolution
    }

    private const val CONTENT_SCHEME = "content://"
    private const val FILE_SCHEME = "file://"

    fun resolve(rawUri: String, appOwnedRoots: List<File>): Resolution {
        val trimmed = rawUri.trim()
        if (trimmed.isEmpty() || trimmed.contains('\u0000')) return Resolution.Untrusted
        if (trimmed.startsWith(CONTENT_SCHEME, ignoreCase = true)) return Resolution.ContentUri(trimmed)
        val path = when {
            trimmed.startsWith(FILE_SCHEME, ignoreCase = true) -> trimmed.substring(FILE_SCHEME.length)
            else -> trimmed
        }
        if (!path.startsWith("/")) return Resolution.Untrusted
        val directory = File(path)
        val canonical = try {
            directory.canonicalPath
        } catch (_: IOException) {
            return Resolution.Untrusted
        }
        val owned = appOwnedRoots.any { root ->
            val base = try {
                root.canonicalPath
            } catch (_: IOException) {
                return@any false
            }
            canonical == base || canonical.startsWith(base + File.separator)
        }
        if (!owned) return Resolution.Untrusted
        return if (directory.isFile) Resolution.LocalZip(directory) else Resolution.LocalDirectory(directory)
    }
}

/** Feature gate, retain-set composition and error mapping around [LayeredRigPackageStaging]. Shared by every entry point. */
internal class LayeredRigPackageImportController(
    private val filesDir: File,
    private val featureEnabled: Boolean,
    private val broadcastRetainedIds: () -> Set<String>,
    private val retentionLock: Lock?,
) {
    sealed interface Outcome {
        data class Staged(val packageId: String, val packageHash: String) : Outcome
        data class Discarded(val removed: Boolean) : Outcome
        data class Rejected(val code: String, val message: String) : Outcome
    }

    fun prepare(source: LayeredRigPackageSource?, requestedRetainIds: List<Any?>, shouldContinue: () -> Boolean): Outcome {
        if (!featureEnabled) return Outcome.Rejected(FEATURE_DISABLED, "Layered rig sources are disabled in this build")
        if (source == null) return Outcome.Rejected(SOURCE_UNTRUSTED, "Layered rig package must be in app-owned storage or selected through the system picker")
        val requested = sanitizeRetainIds(requestedRetainIds)
        return try {
            val staged = LayeredRigPackageStaging.stage(
                source = source,
                filesDir = filesDir,
                retainPackageIds = { requested + broadcastRetainedIds() },
                retentionLock = retentionLock,
                shouldContinue = shouldContinue,
            )
            Outcome.Staged(staged.packageId, staged.packageHash)
        } catch (error: LayeredRigPackageStaging.StagingException) {
            rejected(error.code)
        } catch (_: Exception) {
            Outcome.Rejected(IMPORT_FAILED, IMPORT_FAILED_MESSAGE)
        }
    }

    /** Not gated by the feature flag, like iOS. A package in the broadcast ledger is kept and reported as not removed. */
    fun discard(packageId: String): Outcome =
        try {
            val removed = LayeredRigPackageStaging.discard(
                packageId = packageId,
                filesDir = filesDir,
                isRetained = { it in broadcastRetainedIds() },
                retentionLock = retentionLock,
            )
            Outcome.Discarded(removed)
        } catch (error: LayeredRigPackageStaging.StagingException) {
            rejected(error.code)
        } catch (_: Exception) {
            Outcome.Rejected(IMPORT_FAILED, IMPORT_FAILED_MESSAGE)
        }

    private fun rejected(stagingCode: String): Outcome.Rejected {
        val (code, message) = rejection(stagingCode)
        return Outcome.Rejected(code, message)
    }

    companion object {
        private const val FEATURE_DISABLED = "layered_rig_feature_disabled"
        private const val SOURCE_UNTRUSTED = "layered_rig_source_untrusted"
        private const val PACKAGE_INVALID = "layered_rig_package_invalid"
        private const val STORAGE_UNAVAILABLE = "layered_rig_storage_unavailable"
        private const val STORAGE_QUOTA = "layered_rig_storage_quota"
        private const val IMPORT_CANCELLED = "layered_rig_import_cancelled"
        private const val IMPORT_FAILED = "layered_rig_import_failed"
        private const val IMPORT_FAILED_MESSAGE = "Layered rig package import failed"
        private const val STAGING_CODE_PREFIX = "E_RIG_STAGE_"

        /** Strings that are valid package ids; everything else is dropped. */
        fun sanitizeRetainIds(raw: List<Any?>): Set<String> =
            raw.filterIsInstance<String>().filterTo(LinkedHashSet()) { LayeredRigPackageDigest.isValidPackageId(it) }

        /** The iOS `layeredRigRejection` mapping. The message is always the input code. */
        fun rejection(stagingCode: String): Pair<String, String> {
            val code = when (stagingCode) {
                LayeredRigPackageStaging.SOURCE_CHANGED_CODE,
                LayeredRigPackageStaging.SOURCE_INVALID_CODE,
                LayeredRigPackageStaging.PACKAGE_ID_CODE -> PACKAGE_INVALID
                LayeredRigPackageStaging.ROOT_INVALID_CODE -> STORAGE_UNAVAILABLE
                LayeredRigPackageStaging.QUOTA_CODE -> STORAGE_QUOTA
                LayeredRigPackageStaging.CANCELLED_CODE -> IMPORT_CANCELLED
                else -> if (stagingCode.startsWith(STAGING_CODE_PREFIX)) IMPORT_FAILED else PACKAGE_INVALID
            }
            return code to stagingCode
        }
    }
}
