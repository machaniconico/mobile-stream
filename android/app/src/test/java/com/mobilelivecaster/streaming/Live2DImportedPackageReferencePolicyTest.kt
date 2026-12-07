package com.mobilelivecaster.streaming

import android.app.Application
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24], application = Application::class)
class Live2DImportedPackageReferencePolicyTest {
    private val assetsDirectory = File("/data/user/0/com.mobilelivecaster/files/scene-assets")
    private val packageName = "live2d-package-avatar-123e4567-e89b-12d3-a456-426614174000"

    @Test
    fun `accepts only an owned package manifest beneath scene assets`() {
        val reference = Live2DImportedPackageReferencePolicy.parse(
            "file://${assetsDirectory.path}/$packageName/models/avatar.model3.json",
            assetsDirectory,
            Live2DPackageLimits()
        )

        assertEquals(
            Live2DImportedPackageReference(packageName, "models/avatar.model3.json"),
            reference
        )
    }

    @Test
    fun `rejects traversal sibling roots malformed package names and remote schemes`() {
        val rejected = listOf(
            "file://${assetsDirectory.path}/$packageName/../outside.model3.json",
            "file://${assetsDirectory.path}-replacement/$packageName/avatar.model3.json",
            "file://${assetsDirectory.path}/live2d-package-avatar/not-owned.model3.json",
            "file://${assetsDirectory.path}/$packageName/avatar.model3.json?replace=true",
            "file://remote-host${assetsDirectory.path}/$packageName/avatar.model3.json",
            "content://provider/$packageName/avatar.model3.json",
            "https://example.com/avatar.model3.json"
        )

        rejected.forEach { uri ->
            assertNull(
                uri,
                Live2DImportedPackageReferencePolicy.parse(uri, assetsDirectory, Live2DPackageLimits())
            )
        }
    }

    @Test
    fun `rejects encoded separators and non-manifest targets`() {
        val rejected = listOf(
            "file://${assetsDirectory.path}/$packageName/models%5Cavatar.model3.json",
            "file://${assetsDirectory.path}/$packageName/models/avatar.json",
            "file://${assetsDirectory.path}/$packageName"
        )

        rejected.forEach { uri ->
            assertNull(
                uri,
                Live2DImportedPackageReferencePolicy.parse(uri, assetsDirectory, Live2DPackageLimits())
            )
        }
    }
}
