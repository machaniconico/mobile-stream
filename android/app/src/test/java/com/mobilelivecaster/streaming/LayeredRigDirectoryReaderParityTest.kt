package com.mobilelivecaster.streaming

import java.io.File
import java.nio.ByteBuffer
import java.nio.file.Files
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LayeredRigDirectoryReaderParityTest {
    @get:Rule
    val temp = TemporaryFolder()

    private class Scenario(val name: String, val expectedCode: String?, val build: (LayeredRigDirectoryReaderParityTest) -> File)

    private val scenarios: List<Scenario> = listOf(
        Scenario("valid", null) { it.writePackage("valid") },
        Scenario("extra-file", "E_FS_UNEXPECTED_ENTRY") { test ->
            test.writePackage("extra-file").also { File(it, "extra.txt").writeText("x") }
        },
        Scenario("child-symlink", "E_FS_SYMLINK") { test ->
            val dir = test.writePackage("child-symlink")
            val target = File(test.temp.newFolder("child-symlink-target"), "real.png")
            target.writeBytes(pngHeader(2, 2))
            File(dir, "face.png").delete()
            Files.createSymbolicLink(File(dir, "face.png").toPath(), target.toPath())
            dir
        },
        Scenario("root-symlink", "E_FS_ROOT_INVALID") { test ->
            val real = test.writePackage("root-symlink-real")
            val link = File(test.temp.root, "root-symlink-link")
            Files.createSymbolicLink(link.toPath(), real.toPath())
            link
        },
        Scenario("missing-png", "E_FS_MISSING_TEXTURE") { test ->
            test.writePackage("missing-png").also { File(it, "mouth.png").delete() }
        },
        Scenario("subdirectory-extra", "E_FS_UNEXPECTED_ENTRY") { test ->
            test.writePackage("subdirectory-extra").also { File(it, "sub").mkdir() }
        },
        Scenario("texture-is-directory", "E_FS_NOT_REGULAR") { test ->
            test.writePackage("texture-is-directory").also {
                File(it, "mouth.png").delete()
                File(it, "mouth.png").mkdir()
            }
        },
        Scenario("ihdr-mismatch", "E_PNG_IHDR_MISMATCH") { test ->
            test.writePackage("ihdr-mismatch").also { File(it, "mouth.png").writeBytes(pngHeader(3, 2)) }
        },
    )

    @Test
    fun nioReaderMatchesValidateDirectoryForEveryScenario() {
        for (scenario in scenarios) {
            val dir = scenario.build(this)
            val viaReader = LayeredRigNioDirectoryReader.read(dir, LayeredRigReadMode.HEADS).result
            val viaContract = LayeredRigPackageContract.validateDirectory(dir)
            assertEquals(scenario.name, viaContract, viaReader)
            assertEquals(scenario.name, scenario.expectedCode, viaReader.code)
            assertEquals(scenario.name, scenario.expectedCode == null, viaReader.ok)
        }
    }

    @Test
    fun headsAndFullModesAgreeOnCode() {
        for (scenario in scenarios) {
            val dir = scenario.build(this)
            val heads = LayeredRigNioDirectoryReader.read(dir, LayeredRigReadMode.HEADS)
            val full = LayeredRigNioDirectoryReader.read(dir, LayeredRigReadMode.FULL)
            assertEquals(scenario.name, heads.result.code, full.result.code)
            assertEquals(scenario.name, heads.result.ok, full.result.ok)
        }
    }

    @Test
    fun fullModeLoadsBytesThatWereValidated() {
        val dir = writePackage("full-load")
        val full = LayeredRigNioDirectoryReader.read(dir, LayeredRigReadMode.FULL)
        assertTrue(full.result.ok)
        assertNotNull(full.rigJson)
        val rigJson = full.rigJson!!
        assertArrayEquals(File(dir, "rig.json").readBytes(), rigJson)
        assertEquals(20, full.textures.size)
        for (id in LAYERED_RIG_LAYER_IDS) {
            assertArrayEquals("$id.png", File(dir, "$id.png").readBytes(), full.textures.getValue("$id.png"))
        }
        val model = AndroidLayeredRigModel.load(rigJson, full.textures) { DecodedRigPng(2, 2, IntArray(4)) }
        assertEquals(768, model.width)
        assertEquals(768, model.height)
        assertEquals(20, model.layers.size)
    }

    @Test
    fun validateDirectoryUsesNioReaderOnHostJvm() {
        assertSame(LayeredRigNioDirectoryReader, LayeredRigDirectoryReaders.forRuntime())
    }

    // ---- fixtures -----------------------------------------------------------------------------

    private fun writePackage(name: String): File {
        val dir = temp.newFolder(name)
        File(dir, "rig.json").writeBytes(rigJson())
        for (id in LAYERED_RIG_LAYER_IDS) File(dir, "$id.png").writeBytes(pngHeader(2, 2))
        return dir
    }

    private companion object {
        fun rigJson(): ByteArray {
            val ids = LAYERED_RIG_LAYER_IDS
            val layers = ids.joinToString(",") { id ->
                val side = when {
                    id.endsWith("-L") -> "\"L\""
                    id.endsWith("-R") -> "\"R\""
                    else -> "null"
                }
                val source = if (side == "null") id else id.dropLast(2)
                """{"id":"$id","source":"$source","side":$side,"texture":"$id.png","rect":{"x":96,"y":160,"width":2,"height":2},"headWeight":0.7,"depth":0.6,"vertices":[96,160,98,160,96,162,97,160.5],"triangles":[0,1,3,1,2,3,2,0,3]}"""
            }
            val order = ids.reversed().joinToString(",") { "\"$it\"" }
            return """{"schemaVersion":1,"width":768,"height":768,"anchors":{"face":[384,240],"neck":[384,400],"mouth":[384,324],"eyes":{"L":{"lashLine":[430,250],"lashDrop":10},"R":{"lashLine":[320,250],"lashDrop":5}}},"drawOrder":[$order],"layers":[$layers]}""".toByteArray()
        }

        fun pngHeader(width: Int, height: Int): ByteArray = ByteBuffer.allocate(33)
            .put(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
            .putInt(13).putInt(0x49484452).putInt(width).putInt(height).array()
    }
}
