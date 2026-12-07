package com.mobilelivecaster.streaming

import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

internal class CubismNativeLive2DModelFiles(
    private val assetsDirectory: File,
    private val limits: CubismNativeLive2DLimits
) {
    private val packageLimits = Live2DPackageLimits()

    internal class Model(
        val moc3: ByteArray,
        val pose3: ByteArray?,
        val textures: List<File>,
        val groups: Live2DModelGroups
    )

    fun parse(uri: String): Live2DImportedPackageReference =
        requireNotNull(Live2DImportedPackageReferencePolicy.parse(uri, assetsDirectory, packageLimits)) {
            "Invalid imported Live2D package URI"
        }

    fun read(reference: Live2DImportedPackageReference): Model {
        val assets = assetsDirectory.canonicalFile
        val packageDirectory = File(assets, reference.packageName)
        require(packageDirectory == packageDirectory.canonicalFile) { "Invalid Live2D package directory" }
        val manifest = resolve(packageDirectory, packageDirectory, reference.manifestRelativePath)
        val json = decodeLive2DManifestUtf8(readBounded(manifest, limits.maxJsonBytes)).removePrefix("\uFEFF")
        val references = try {
            JSONObject(json).getJSONObject("FileReferences")
        } catch (error: JSONException) {
            throw IllegalArgumentException("Invalid Live2D manifest", error)
        }

        val manifestDirectory = requireNotNull(manifest.parentFile)
        fun referencedFile(path: String) = resolve(packageDirectory, manifestDirectory, path)
        val texturePaths = requireNotNull(references.optJSONArray("Textures")) { "Missing Live2D textures" }
        require(texturePaths.length() in 1..limits.maxTextureCount) { "Invalid Live2D texture count" }
        val textures = List(texturePaths.length()) { index ->
            referencedFile(requireNotNull(texturePaths.opt(index) as? String) { "Invalid Live2D texture path" })
        }
        val moc = readBounded(referencedFile(requireString(references, "Moc")), limits.maxMocBytes)
        require(moc.isNotEmpty()) { "Empty Live2D moc" }
        val pose = if (references.has("Pose")) {
            val bytes = readBounded(referencedFile(requireString(references, "Pose")), limits.maxJsonBytes)
            val poseJson = decodeLive2DManifestUtf8(bytes)
            // The pose contract uses a strict JSON object reader.
            require(Live2DPoseContract.parse(poseJson) != null) { "Invalid Live2D pose3 JSON" }
            bytes
        } else {
            null
        }
        return Model(moc, pose, textures, Live2DPoseContract.parseGroups(json))
    }

    fun readTexture(file: File): ByteArray = readBounded(file, packageLimits.maxFileBytes)

    private fun requireString(json: JSONObject, key: String): String =
        requireNotNull(json.opt(key) as? String) { "Invalid Live2D $key path" }

    private fun resolve(packageDirectory: File, base: File, path: String): File {
        val relative = Live2DModelPackagePolicy.requireSafeRelativePath(path, packageLimits)
        val file = File(base, relative)
        val canonical = file.canonicalFile
        require(canonical == file && canonical.path.startsWith(packageDirectory.path + File.separator)) {
            "Invalid file path in Live2D package"
        }
        if (!canonical.isFile) throw FileNotFoundException("Live2D package file missing: $relative")
        return canonical
    }

    private fun readBounded(file: File, maxBytes: Long): ByteArray {
        require(file == file.canonicalFile) { "Invalid file path in Live2D package" }
        if (!file.isFile) throw FileNotFoundException("Live2D package file missing: ${file.name}")
        return file.inputStream().use { input ->
            val size = input.channel.size()
            require(size in 0..minOf(maxBytes, Int.MAX_VALUE.toLong())) { "Live2D package file too large" }
            val bytes = ByteArray(size.toInt())
            var offset = 0
            while (offset < bytes.size) {
                val count = input.read(bytes, offset, bytes.size - offset)
                if (count < 0) throw IOException("Live2D package file changed during read")
                offset += count
            }
            if (input.read() != -1) throw IOException("Live2D package file changed during read")
            bytes
        }
    }
}
