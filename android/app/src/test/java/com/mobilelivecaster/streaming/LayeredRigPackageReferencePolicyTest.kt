package com.mobilelivecaster.streaming

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class LayeredRigPackageReferencePolicyTest {
    private val root = File("/data/user/0/app/files/layered-rig-packages")
    private val rootPath: String = root.absolutePath

    @Test
    fun resolvesDirectChildWithSafeName() {
        val inputs = listOf("$rootPath/seethrough-01", "$rootPath/A", "$rootPath/a" + "b".repeat(95))
        assertEquals(96, inputs.last().substringAfterLast('/').length)
        for (input in inputs) {
            val resolved = LayeredRigPackageReferencePolicy.resolve(input, root)
            assertNotNull("input=$input", resolved)
            assertEquals(input, resolved!!.path)
        }
    }

    @Test
    fun rejectsEverythingElse() {
        val tooLongName = "a" + "b".repeat(96)
        assertEquals(97, tooLongName.length)
        val tooLongPath = "$rootPath/" + "a".repeat(1025 - rootPath.length - 1)
        assertEquals(1025, tooLongPath.length)
        val rejected = listOf(
            "",
            "seethrough",
            "file://$rootPath/a",
            "$rootPath/a/",
            "$rootPath/a/b",
            "$rootPath/../x",
            "$rootPath/./a",
            "$rootPath//a",
            rootPath,
            "$rootPath/a b",
            "$rootPath/a\u0000",
            "$rootPath/-a",
            "$rootPath/$tooLongName",
            " $rootPath/a",
            "/sdcard/layered-rig-packages/a",
            tooLongPath,
        )
        for (input in rejected) {
            assertNull("input=${input.replace('\u0000', '0')}", LayeredRigPackageReferencePolicy.resolve(input, root))
        }
    }

    @Test
    fun packagesRootIsFilesDirChild() {
        assertEquals("layered-rig-packages", LayeredRigPackageReferencePolicy.ROOT_DIRECTORY_NAME)
        assertEquals(
            File("/x/files/layered-rig-packages").path,
            LayeredRigPackageReferencePolicy.packagesRoot(File("/x/files")).path,
        )
    }
}
