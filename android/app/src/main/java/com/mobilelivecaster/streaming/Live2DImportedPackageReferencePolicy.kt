package com.mobilelivecaster.streaming

import android.net.Uri
import java.io.File

internal data class Live2DImportedPackageReference(
    val packageName: String,
    val manifestRelativePath: String
)

internal object Live2DImportedPackageReferencePolicy {
    private val packageNamePattern = Regex(
        "^live2d-package-[A-Za-z0-9_-]{1,48}-[0-9a-fA-F]{8}-" +
            "[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )

    fun parse(
        modelJsonUri: String,
        assetsDirectory: File,
        limits: Live2DPackageLimits
    ): Live2DImportedPackageReference? {
        val trimmedUri = modelJsonUri.trim()
        if (trimmedUri.isEmpty()) return null
        val parsedUri = Uri.parse(trimmedUri)
        if (parsedUri.query != null || parsedUri.fragment != null) return null
        val manifestFile = when (parsedUri.scheme?.lowercase()) {
            "file" -> {
                if (!parsedUri.authority.isNullOrEmpty()) return null
                parsedUri.path?.let(::File)
            }
            null, "" -> File(trimmedUri)
            else -> null
        } ?: return null
        if (!manifestFile.isAbsolute) return null

        val assetsPath = assetsDirectory.absolutePath.trimEnd(File.separatorChar)
        val manifestPath = manifestFile.absolutePath
        if (!manifestPath.startsWith(assetsPath + File.separator)) return null
        val relativePath = manifestPath.removePrefix(assetsPath + File.separator)
        runCatching { Live2DModelPackagePolicy.requireSafeRelativePath(relativePath, limits) }
            .getOrElse { return null }
        val packageName = relativePath.substringBefore(File.separatorChar)
        val manifestRelativePath = relativePath.substringAfter(File.separatorChar, missingDelimiterValue = "")
        if (
            !packageNamePattern.matches(packageName) ||
            manifestRelativePath.isBlank() ||
            !manifestRelativePath.endsWith(".model3.json", ignoreCase = true)
        ) {
            return null
        }
        return Live2DImportedPackageReference(packageName, manifestRelativePath)
    }
}
