package com.mobilelivecaster.streaming

import android.content.ContentResolver
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.util.Log
import java.io.File
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

internal data class Live2DPackageLimits(
    val maxDepth: Int = 16,
    val maxEntries: Int = 1_024,
    val maxFiles: Int = 512,
    val maxFileBytes: Long = 64L * 1024L * 1024L,
    val maxTotalBytes: Long = 256L * 1024L * 1024L,
    val maxManifestBytes: Long = 2L * 1024L * 1024L
)

internal enum class Live2DPackageEntryKind {
    FILE,
    DIRECTORY,
    SYMBOLIC_LINK
}

internal data class Live2DPackageEntry(
    val relativePath: String,
    val kind: Live2DPackageEntryKind,
    val byteSize: Long = 0L
)

internal data class Live2DModelPackage(
    val manifestPath: String,
    val referencedPaths: Set<String>
)

internal fun decodeLive2DManifestUtf8(bytes: ByteArray): String = try {
    Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(bytes))
        .toString()
} catch (error: CharacterCodingException) {
    throw IllegalArgumentException("Live2D model manifest is not valid UTF-8", error)
}

internal object Live2DModelPackagePolicy {
    private val uriScheme = Regex("^[A-Za-z][A-Za-z0-9+.-]*:")
    private val ignoredMetadataNames = setOf("__macosx", "thumbs.db", "desktop.ini")

    fun validate(
        entries: List<Live2DPackageEntry>,
        manifestJsonByPath: Map<String, String>,
        limits: Live2DPackageLimits = Live2DPackageLimits()
    ): Live2DModelPackage {
        require(limits.maxDepth > 0 && limits.maxEntries > 0 && limits.maxFiles > 0) {
            "Live2D package limits must be positive"
        }

        val files = linkedMapOf<String, Live2DPackageEntry>()
        val seenPaths = mutableSetOf<String>()
        var fileCount = 0
        var entryCount = 0
        var totalBytes = 0L
        entries.forEach { entry ->
            val path = requireSafeRelativePath(entry.relativePath, limits)
            entryCount += 1
            require(entryCount <= limits.maxEntries) { "Live2D package contains too many entries" }
            if (isIgnoredMetadata(path)) {
                return@forEach
            }
            require(seenPaths.add(path)) { "Live2D package contains a duplicate path: $path" }
            require(entry.kind != Live2DPackageEntryKind.SYMBOLIC_LINK) {
                "Live2D package contains a symbolic link: $path"
            }
            if (entry.kind != Live2DPackageEntryKind.FILE) {
                return@forEach
            }

            require(entry.byteSize >= 0L) { "Live2D package file size is unknown: $path" }
            require(entry.byteSize <= limits.maxFileBytes) { "Live2D package file is too large: $path" }
            fileCount += 1
            require(fileCount <= limits.maxFiles) { "Live2D package contains too many files" }
            require(totalBytes <= limits.maxTotalBytes - entry.byteSize) { "Live2D package is too large" }
            totalBytes += entry.byteSize
            files[path] = entry
        }

        val manifests = files.keys.filter { it.endsWith(".model3.json", ignoreCase = true) }
        require(manifests.size == 1) {
            if (manifests.isEmpty()) {
                "Live2D package must contain exactly one .model3.json manifest"
            } else {
                "Live2D package contains multiple .model3.json manifests"
            }
        }
        val manifestPath = manifests.single()
        require(files.getValue(manifestPath).byteSize <= limits.maxManifestBytes) {
            "Live2D model manifest is too large"
        }
        val manifestJson = manifestJsonByPath[manifestPath]
            ?: throw IllegalArgumentException("Live2D model manifest content is missing: $manifestPath")
        val references = parseReferences(manifestPath, manifestJson, limits)
        references.forEach { referencedPath ->
            require(files.containsKey(referencedPath)) {
                "Live2D model reference is missing: $referencedPath"
            }
        }
        return Live2DModelPackage(manifestPath, references)
    }

    fun requireSafeRelativePath(path: String, limits: Live2DPackageLimits = Live2DPackageLimits()): String {
        require(path.isNotBlank()) { "Live2D package path is empty" }
        require(!path.contains('\u0000')) { "Live2D package path contains a NUL byte" }
        require(!path.startsWith('/') && !path.startsWith('\\')) { "Live2D package path must be relative: $path" }
        require(!path.contains('\\')) { "Live2D package path must use forward slashes: $path" }
        require(!uriScheme.containsMatchIn(path)) { "Live2D package path must not be a URI: $path" }
        val segments = path.split('/')
        require(segments.none { it.isEmpty() || it == "." || it == ".." }) {
            "Live2D package path contains traversal: $path"
        }
        require(segments.size <= limits.maxDepth) { "Live2D package path is too deep: $path" }
        return path
    }

    fun isIgnoredMetadata(path: String): Boolean = path.split('/').any { segment ->
        segment.startsWith('.') || segment.lowercase() in ignoredMetadataNames
    }

    fun isSameOrDescendantPath(candidatePath: String, ancestorPath: String): Boolean =
        candidatePath == ancestorPath ||
            (ancestorPath == File.separator && candidatePath.startsWith(File.separator)) ||
            candidatePath.startsWith(ancestorPath + File.separator)

    private fun parseReferences(
        manifestPath: String,
        manifestJson: String,
        limits: Live2DPackageLimits
    ): Set<String> {
        val root = runCatching { JSONObject(manifestJson.removePrefix("\uFEFF")) }
            .getOrElse { throw IllegalArgumentException("Live2D model manifest is invalid JSON", it) }
        val fileReferences = root.optJSONObject("FileReferences")
            ?: throw IllegalArgumentException("Live2D model manifest is missing FileReferences")
        val rawReferences = linkedSetOf<String>()
        rawReferences += requireString(fileReferences, "Moc", "FileReferences.Moc")

        val textures = fileReferences.optJSONArray("Textures")
            ?: throw IllegalArgumentException("Live2D model manifest is missing FileReferences.Textures")
        require(textures.length() > 0) { "Live2D model manifest has no textures" }
        collectStringArray(textures, "FileReferences.Textures", rawReferences)

        if (fileReferences.has("Expressions")) {
            val expressions = fileReferences.optJSONArray("Expressions")
                ?: throw IllegalArgumentException("FileReferences.Expressions must be an array")
            collectObjectFiles(expressions, "FileReferences.Expressions", rawReferences, includeSound = false)
        }
        if (fileReferences.has("Motions")) {
            val motions = fileReferences.optJSONObject("Motions")
                ?: throw IllegalArgumentException("FileReferences.Motions must be an object")
            val keys = motions.keys()
            while (keys.hasNext()) {
                val group = keys.next()
                val motionArray = motions.optJSONArray(group)
                    ?: throw IllegalArgumentException("FileReferences.Motions.$group must be an array")
                collectObjectFiles(
                    motionArray,
                    "FileReferences.Motions.$group",
                    rawReferences,
                    includeSound = true
                )
            }
        }
        listOf("Physics", "Pose", "UserData", "DisplayInfo").forEach { key ->
            if (fileReferences.has(key)) {
                rawReferences += requireString(fileReferences, key, "FileReferences.$key")
            }
        }

        val manifestParent = manifestPath.substringBeforeLast('/', missingDelimiterValue = "")
        return rawReferences.mapTo(linkedSetOf()) { rawPath ->
            val safeReference = requireSafeRelativePath(rawPath, limits)
            val resolved = if (manifestParent.isEmpty()) safeReference else "$manifestParent/$safeReference"
            requireSafeRelativePath(resolved, limits)
        }
    }

    private fun collectStringArray(array: JSONArray, label: String, output: MutableSet<String>) {
        for (index in 0 until array.length()) {
            val value = array.opt(index)
            require(value is String && value.isNotBlank()) { "$label[$index] must be a non-empty path" }
            output += value
        }
    }

    private fun collectObjectFiles(
        array: JSONArray,
        label: String,
        output: MutableSet<String>,
        includeSound: Boolean
    ) {
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index)
                ?: throw IllegalArgumentException("$label[$index] must be an object")
            output += requireString(item, "File", "$label[$index].File")
            if (includeSound && item.has("Sound")) {
                output += requireString(item, "Sound", "$label[$index].Sound")
            }
        }
    }

    private fun requireString(objectValue: JSONObject, key: String, label: String): String {
        val value = objectValue.opt(key)
        require(value is String && value.isNotBlank()) { "$label must be a non-empty path" }
        return value
    }
}

internal class Live2DModelPackageImporter(
    private val context: Context,
    private val sceneAssetsDirectoryName: String,
    private val limits: Live2DPackageLimits = Live2DPackageLimits()
) {
    companion object {
        private const val TAG = "Live2DModelPackage"
        private const val PACKAGE_DIRECTORY_PREFIX = "live2d-package-"
        private const val MAX_STORED_PACKAGE_COUNT = 64
        private const val MAX_STORED_PACKAGE_BYTES = 512L * 1024L * 1024L
        private const val INTERNAL_MARKER_STORAGE_RESERVE_BYTES = 1_024L
    }

    fun import(sourceUri: Uri, rawSourceUri: String, filenameHint: String): String {
        val assetsDirectory = File(context.filesDir, sceneAssetsDirectoryName)
        return Live2DPackageStorageLease.acquire(context.filesDir.absolutePath, sceneAssetsDirectoryName).use { lease ->
            lease.scavenge()
            val fallbackName = Uri.parse(rawSourceUri).lastPathSegment.orEmpty()
            val packageBaseName = safePackageBaseName(filenameHint.ifBlank { fallbackName })
            val packageDirectoryName = "$PACKAGE_DIRECTORY_PREFIX$packageBaseName-${UUID.randomUUID()}"
            lease.createTransaction(packageDirectoryName).use { transaction ->
                try {
                    val state = CopyState(transaction, limits)
                    when (sourceUri.scheme?.lowercase()) {
                        "content" -> copyContentTree(sourceUri, state)
                        "file", null, "" -> throw IllegalArgumentException(
                            "Android Live2D folders must be selected through the system folder picker"
                        )
                        else -> throw IllegalArgumentException(
                            "Unsupported Live2D package URI scheme: ${sourceUri.scheme}"
                        )
                    }

                    val manifestCandidates = state.entries.filter {
                        it.kind == Live2DPackageEntryKind.FILE &&
                            it.relativePath.endsWith(".model3.json", ignoreCase = true)
                    }
                    require(manifestCandidates.size == 1) {
                        if (manifestCandidates.isEmpty()) {
                            "Live2D package must contain exactly one .model3.json manifest"
                        } else {
                            "Live2D package contains multiple .model3.json manifests"
                        }
                    }
                    val manifestEntry = manifestCandidates.single()
                    require(manifestEntry.byteSize <= limits.maxManifestBytes) {
                        "Live2D model manifest is too large"
                    }
                    val manifestBytes = transaction.readFile(
                        manifestEntry.relativePath,
                        minOf(limits.maxManifestBytes, Int.MAX_VALUE.toLong()).toInt()
                    )
                    require(manifestBytes.size.toLong() == manifestEntry.byteSize) {
                        "Live2D model manifest changed during import"
                    }
                    val modelPackage = Live2DModelPackagePolicy.validate(
                        state.entries,
                        mapOf(manifestEntry.relativePath to decodeLive2DManifestUtf8(manifestBytes)),
                        limits
                    )
                    enforceStorageQuota(lease.storedPackageStats(), state.totalCopiedBytes)
                    val preparedUri = Uri.fromFile(
                        File(File(assetsDirectory, packageDirectoryName), modelPackage.manifestPath)
                    ).toString()
                    try {
                        transaction.commit()
                    } catch (commitError: Throwable) {
                        val publishedAndValid = try {
                            transaction.verifyCommittedPublication()
                        } catch (stateError: Throwable) {
                            commitError.addSuppressed(stateError)
                            false
                        }
                        if (!publishedAndValid) {
                            throw commitError
                        }
                        Log.w(
                            TAG,
                            "Live2D package was published before commit durability confirmation failed",
                            commitError
                        )
                    }
                    preparedUri
                } catch (error: Throwable) {
                    try {
                        transaction.abort()
                    } catch (cleanupError: Throwable) {
                        cleanupError.addSuppressed(error)
                        throw IllegalStateException(
                            "Live2D package import failed and its transaction could not be quarantined",
                            cleanupError
                        )
                    }
                    throw error
                }
            }
        }
    }

    fun discard(modelJsonUri: String): Boolean {
        val reference = Live2DImportedPackageReferencePolicy.parse(
            modelJsonUri,
            File(context.filesDir, sceneAssetsDirectoryName),
            limits
        ) ?: return false
        return Live2DPackageStorageLease.acquire(context.filesDir.absolutePath, sceneAssetsDirectoryName).use { lease ->
            lease.scavenge()
            lease.discard(reference.packageName, reference.manifestRelativePath)
        }
    }

    private fun copyContentTree(treeUri: Uri, state: CopyState) {
        require(DocumentsContract.isTreeUri(treeUri)) { "Live2D content URI must identify a document tree" }
        val rootDocumentId = DocumentsContract.getTreeDocumentId(treeUri)
        val seenDocumentIds = mutableSetOf(rootDocumentId)
        copyContentDirectory(treeUri, rootDocumentId, state, seenDocumentIds)
    }

    private fun copyContentDirectory(
        treeUri: Uri,
        parentDocumentId: String,
        state: CopyState,
        seenDocumentIds: MutableSet<String>
    ) {
        queryChildren(context.contentResolver, treeUri, parentDocumentId).forEach { child ->
            require(seenDocumentIds.add(child.documentId)) {
                "Live2D document tree contains a repeated entry or link: ${child.displayName}"
            }
            require(
                child.displayName.isNotBlank() &&
                    !child.displayName.contains('/') &&
                    !child.displayName.contains('\\') &&
                    child.displayName != "." &&
                    child.displayName != ".."
            ) { "Live2D document has an unsafe display name: ${child.displayName}" }
            val relativePath = if (state.contentParents.isEmpty()) {
                child.displayName
            } else {
                (state.contentParents + child.displayName).joinToString("/")
            }
            Live2DModelPackagePolicy.requireSafeRelativePath(relativePath, limits)
            state.recordScannedEntry()
            if (Live2DModelPackagePolicy.isIgnoredMetadata(relativePath)) {
                return@forEach
            }
            require(!child.isSymbolicLink) { "Live2D package contains a symbolic link: $relativePath" }
            if (child.isDirectory) {
                state.addDirectory(relativePath)
                state.contentParents += child.displayName
                try {
                    copyContentDirectory(treeUri, child.documentId, state, seenDocumentIds)
                } finally {
                    state.contentParents.removeAt(state.contentParents.lastIndex)
                }
            } else {
                val documentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, child.documentId)
                context.contentResolver.openInputStream(documentUri).use { input ->
                    state.copyFile(
                        relativePath,
                        input ?: throw IllegalArgumentException("Live2D package file could not be opened: $relativePath")
                    )
                }
            }
        }
    }

    private fun queryChildren(
        resolver: ContentResolver,
        treeUri: Uri,
        parentDocumentId: String
    ): List<ContentDocument> {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocumentId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        val cursor = resolver.query(childrenUri, projection, null, null, null)
            ?: throw IllegalArgumentException("Live2D document tree could not be queried")
        return cursor.use { readDocuments(it) }
    }

    private fun readDocuments(cursor: Cursor): List<ContentDocument> {
        val idIndex = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
        val nameIndex = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        val mimeIndex = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
        return buildList {
            while (cursor.moveToNext()) {
                require(size < limits.maxEntries) {
                    "Live2D document directory contains too many entries"
                }
                val documentId = cursor.getString(idIndex)
                    ?: throw IllegalArgumentException("Live2D document has no ID")
                val displayName = cursor.getString(nameIndex)
                    ?: throw IllegalArgumentException("Live2D document has no display name")
                val mimeType = cursor.getString(mimeIndex).orEmpty()
                add(ContentDocument(documentId, displayName, mimeType))
            }
        }
    }

    private fun safePackageBaseName(filenameHint: String): String {
        val baseName = filenameHint
            .substringBeforeLast('.', missingDelimiterValue = filenameHint)
            .replace(Regex("[^A-Za-z0-9_-]"), "-")
            .trim('-', '_')
            .take(48)
        return baseName.ifBlank { "live2d-model" }
    }

    private fun enforceStorageQuota(stats: Live2DStoredPackageStats, incomingBytes: Long) {
        val incomingStoredBytes = incomingBytes + INTERNAL_MARKER_STORAGE_RESERVE_BYTES
        require(incomingBytes >= 0 && incomingStoredBytes in 0..MAX_STORED_PACKAGE_BYTES) {
            "Live2D package storage size is invalid"
        }
        require(stats.packageCount in 0 until MAX_STORED_PACKAGE_COUNT.toLong()) {
            "Live2D package storage contains too many retained packages"
        }
        require(stats.totalBytes in 0..MAX_STORED_PACKAGE_BYTES - incomingStoredBytes) {
            "Live2D package storage quota exceeded"
        }
    }

    private data class ContentDocument(
        val documentId: String,
        val displayName: String,
        val mimeType: String
    ) {
        val isDirectory: Boolean
            get() = mimeType == DocumentsContract.Document.MIME_TYPE_DIR
        val isSymbolicLink: Boolean
            get() = mimeType.equals("inode/symlink", ignoreCase = true) ||
                mimeType.equals("application/x-symlink", ignoreCase = true)
    }

    private class CopyState(
        private val transaction: Live2DPackageTransaction,
        private val limits: Live2DPackageLimits
    ) {
        val entries = mutableListOf<Live2DPackageEntry>()
        val contentParents = mutableListOf<String>()
        private var fileCount = 0
        private var entryCount = 0
        private var totalBytes = 0L

        val totalCopiedBytes: Long
            get() = totalBytes

        fun recordScannedEntry() {
            entryCount += 1
            require(entryCount <= limits.maxEntries) { "Live2D package contains too many entries" }
        }

        fun addDirectory(relativePath: String) {
            transaction.ensureDirectory(relativePath)
            entries += Live2DPackageEntry(relativePath, Live2DPackageEntryKind.DIRECTORY)
        }

        fun copyFile(relativePath: String, input: InputStream) {
            fileCount += 1
            require(fileCount <= limits.maxFiles) { "Live2D package contains too many files" }
            val maxBytes = if (relativePath.endsWith(".model3.json", ignoreCase = true)) {
                minOf(limits.maxFileBytes, limits.maxManifestBytes)
            } else {
                limits.maxFileBytes
            }
            var fileBytes = 0L
            val parcelDescriptor = transaction.openNewFile(relativePath)
            ParcelFileDescriptor.AutoCloseOutputStream(parcelDescriptor).use { output ->
                val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                while (true) {
                    if (Thread.currentThread().isInterrupted) {
                        throw InterruptedException("Live2D package import was interrupted")
                    }
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) continue
                    require(fileBytes <= maxBytes - count) {
                        if (relativePath.endsWith(".model3.json", ignoreCase = true)) {
                            "Live2D model manifest is too large"
                        } else {
                            "Live2D package file is too large: $relativePath"
                        }
                    }
                    require(totalBytes <= limits.maxTotalBytes - count) { "Live2D package is too large" }
                    output.write(buffer, 0, count)
                    fileBytes += count
                    totalBytes += count
                }
                output.flush()
                output.fd.sync()
            }
            transaction.sealFile(relativePath, fileBytes)
            entries += Live2DPackageEntry(relativePath, Live2DPackageEntryKind.FILE, fileBytes)
        }
    }
}
