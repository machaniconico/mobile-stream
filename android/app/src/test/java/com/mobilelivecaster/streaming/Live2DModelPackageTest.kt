package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class Live2DModelPackageTest {
    @Test
    fun `path containment handles filesystem root without prefix confusion`() {
        assertTrue(Live2DModelPackagePolicy.isSameOrDescendantPath("/data/user/0/app/files", "/"))
        assertTrue(Live2DModelPackagePolicy.isSameOrDescendantPath("/data/user/0/app/files", "/data/user/0/app"))
        assertFalse(Live2DModelPackagePolicy.isSameOrDescendantPath("/data/user/0/app-two", "/data/user/0/app"))
    }

    @Test
    fun `valid package collects every supported model reference`() {
        val entries = listOf(
            file("avatar.model3.json", 512),
            file("avatar.moc3", 4_096),
            file("textures/texture_00.png", 1_024),
            file("expressions/smile.exp3.json", 128),
            file("motions/idle.motion3.json", 256),
            file("motions/idle.wav", 512),
            file("avatar.physics3.json", 128),
            file("avatar.pose3.json", 128),
            file("avatar.userdata3.json", 128),
            file("avatar.cdi3.json", 128),
            file(".DS_Store", Long.MAX_VALUE),
            Live2DPackageEntry("__MACOSX", Live2DPackageEntryKind.SYMBOLIC_LINK)
        )

        val result = Live2DModelPackagePolicy.validate(
            entries,
            mapOf("avatar.model3.json" to completeManifest())
        )

        assertEquals("avatar.model3.json", result.manifestPath)
        assertEquals(
            setOf(
                "avatar.moc3",
                "textures/texture_00.png",
                "expressions/smile.exp3.json",
                "motions/idle.motion3.json",
                "motions/idle.wav",
                "avatar.physics3.json",
                "avatar.pose3.json",
                "avatar.userdata3.json",
                "avatar.cdi3.json"
            ),
            result.referencedPaths
        )
    }

    @Test
    fun `missing exact-case reference is rejected`() {
        val entries = minimalEntries().filterNot { it.relativePath == "texture.png" } + file("Texture.png", 10)

        val error = assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(entries, mapOf("avatar.model3.json" to minimalManifest()))
        }

        assertTrue(error.message.orEmpty().contains("texture.png"))
    }

    @Test
    fun `unsafe entry and manifest traversal paths are rejected`() {
        assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                minimalEntries() + file("../outside.bin", 1),
                mapOf("avatar.model3.json" to minimalManifest())
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                minimalEntries(),
                mapOf("avatar.model3.json" to minimalManifest(moc = "../avatar.moc3"))
            )
        }
    }

    @Test
    fun `multiple model manifests are rejected`() {
        val entries = minimalEntries() + file("other.model3.json", 100)

        val error = assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                entries,
                mapOf(
                    "avatar.model3.json" to minimalManifest(),
                    "other.model3.json" to minimalManifest()
                )
            )
        }

        assertTrue(error.message.orEmpty().contains("multiple"))
    }

    @Test
    fun `depth file size and total size limits are enforced`() {
        val limits = Live2DPackageLimits(
            maxDepth = 3,
            maxFiles = 10,
            maxFileBytes = 100,
            maxTotalBytes = 250,
            maxManifestBytes = 100
        )
        assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                minimalEntries(manifestBytes = 50) + file("a/b/c/d.bin", 1),
                mapOf("avatar.model3.json" to minimalManifest()),
                limits
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                minimalEntries(manifestBytes = 50).map {
                    if (it.relativePath == "avatar.moc3") it.copy(byteSize = 101) else it
                },
                mapOf("avatar.model3.json" to minimalManifest()),
                limits
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                minimalEntries(manifestBytes = 50).map {
                    if (it.relativePath == "avatar.moc3" || it.relativePath == "texture.png") {
                        it.copy(byteSize = 100)
                    } else {
                        it
                    }
                } + file("extra.bin", 1),
                mapOf("avatar.model3.json" to minimalManifest()),
                limits
            )
        }
    }

    @Test
    fun `file count and manifest size limits are enforced`() {
        val limits = Live2DPackageLimits(
            maxDepth = 16,
            maxFiles = 3,
            maxFileBytes = 1_000,
            maxTotalBytes = 10_000,
            maxManifestBytes = 50
        )
        assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                minimalEntries(manifestBytes = 40) + file("extra.bin", 1),
                mapOf("avatar.model3.json" to minimalManifest()),
                limits
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                minimalEntries(manifestBytes = 51),
                mapOf("avatar.model3.json" to minimalManifest()),
                limits.copy(maxFiles = 4)
            )
        }
    }

    @Test
    fun `empty directories count toward the package entry limit`() {
        val entries = minimalEntries() + listOf(
            Live2DPackageEntry("empty-a", Live2DPackageEntryKind.DIRECTORY),
            Live2DPackageEntry("empty-b", Live2DPackageEntryKind.DIRECTORY)
        )

        val error = assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                entries,
                mapOf("avatar.model3.json" to minimalManifest()),
                Live2DPackageLimits(maxEntries = 4)
            )
        }

        assertTrue(error.message.orEmpty().contains("too many entries"))
    }

    @Test
    fun `ignored metadata still counts toward the package entry limit`() {
        val entries = minimalEntries() + listOf(
            file(".ignored-a", Long.MAX_VALUE),
            file(".ignored-b", Long.MAX_VALUE)
        )

        val error = assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(
                entries,
                mapOf("avatar.model3.json" to minimalManifest()),
                Live2DPackageLimits(maxEntries = 4)
            )
        }

        assertTrue(error.message.orEmpty().contains("too many entries"))
    }

    @Test
    fun `symbolic-link equivalent entry is rejected`() {
        val entries = minimalEntries() + Live2DPackageEntry(
            "linked-texture.png",
            Live2DPackageEntryKind.SYMBOLIC_LINK
        )

        val error = assertThrows(IllegalArgumentException::class.java) {
            Live2DModelPackagePolicy.validate(entries, mapOf("avatar.model3.json" to minimalManifest()))
        }

        assertTrue(error.message.orEmpty().contains("symbolic link"))
    }

    @Test
    fun `manifest bytes require strict UTF-8`() {
        assertEquals("{\"Version\":3}", decodeLive2DManifestUtf8("{\"Version\":3}".toByteArray()))

        val error = assertThrows(IllegalArgumentException::class.java) {
            decodeLive2DManifestUtf8(byteArrayOf(0x7b, 0xc3.toByte(), 0x28, 0x7d))
        }

        assertTrue(error.message.orEmpty().contains("valid UTF-8"))
    }

    private fun minimalEntries(manifestBytes: Long = 100): List<Live2DPackageEntry> = listOf(
        file("avatar.model3.json", manifestBytes),
        file("avatar.moc3", 100),
        file("texture.png", 100)
    )

    private fun file(path: String, size: Long) =
        Live2DPackageEntry(path, Live2DPackageEntryKind.FILE, size)

    private fun minimalManifest(moc: String = "avatar.moc3"): String = """
        {
          "FileReferences": {
            "Moc": "$moc",
            "Textures": ["texture.png"]
          }
        }
    """.trimIndent()

    private fun completeManifest(): String = """
        {
          "FileReferences": {
            "Moc": "avatar.moc3",
            "Textures": ["textures/texture_00.png"],
            "Expressions": [{"Name": "smile", "File": "expressions/smile.exp3.json"}],
            "Motions": {
              "Idle": [{"File": "motions/idle.motion3.json", "Sound": "motions/idle.wav"}]
            },
            "Physics": "avatar.physics3.json",
            "Pose": "avatar.pose3.json",
            "UserData": "avatar.userdata3.json",
            "DisplayInfo": "avatar.cdi3.json"
          }
        }
    """.trimIndent()
}
