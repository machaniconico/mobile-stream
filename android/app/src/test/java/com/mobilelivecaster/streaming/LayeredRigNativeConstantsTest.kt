package com.mobilelivecaster.streaming

import com.mobilelivecaster.BuildConfig
import java.io.File
import java.util.Properties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * PR 5 boundary A-1 (JVM). The native module exposes exactly two layered-rig constants to JS.
 *
 * Contract the implementation must provide (SPEC section 2.8 names the keys and sources only, so the
 * seam is fixed here): `internal object LayeredRigNativeConstants` in this package with
 * `fun values(filesDir: File, enabled: Boolean = BuildConfig.LAYERED_RIG_ENABLED): Map<String, Any>`.
 * `LiveCasterNativeModule.getConstants()` must return this map unchanged.
 */
class LayeredRigNativeConstantsTest {
    private val filesDir = File("/data/user/0/com.mobilelivecaster/files")

    @Test
    fun constantsExposeExactlyTheTwoKeys() {
        val values = LayeredRigNativeConstants.values(filesDir)
        assertEquals(setOf("layeredRigEnabled", "layeredRigPackagesRoot"), values.keys)
        assertTrue(values["layeredRigEnabled"] is Boolean)
        assertTrue(values["layeredRigPackagesRoot"] is String)

        val enabled = LayeredRigNativeConstants.values(filesDir, enabled = true)
        assertEquals(setOf("layeredRigEnabled", "layeredRigPackagesRoot"), enabled.keys)
        assertEquals(true, enabled["layeredRigEnabled"])
        assertEquals(false, LayeredRigNativeConstants.values(filesDir, enabled = false)["layeredRigEnabled"])
    }

    @Test
    fun packagesRootEqualsTheReferencePolicyRoot() {
        val packagesRoot = LayeredRigPackageReferencePolicy.packagesRoot(filesDir)
        val exported = LayeredRigNativeConstants.values(filesDir)["layeredRigPackagesRoot"]
        assertEquals(packagesRoot.absolutePath, exported)
        assertEquals("${filesDir.absolutePath}/layered-rig-packages", exported)

        val root = exported as String
        assertNotNull(LayeredRigPackageReferencePolicy.resolve("$root/rig-a", packagesRoot))
        assertEquals("$root/rig-a", LayeredRigPackageReferencePolicy.resolve("$root/rig-a", packagesRoot)?.path)
    }

    @Test
    fun flagRequiresExplicitOptIn() {
        val buildFile = generateSequence(File("").canonicalFile) { it.parentFile }
            .flatMap { directory -> sequenceOf(File(directory, "build.gradle"), File(directory, "android/app/build.gradle")) }
            .first { it.isFile && File(it.parentFile, "src/main/AndroidManifest.xml").isFile }
        val propertiesFile = buildFile.resolveSibling("../gradle.properties")
        val properties = Properties().apply { propertiesFile.inputStream().use { load(it) } }
        assertFalse(properties.getProperty("liveCasterLayeredRigEnabled")?.trim() == "true")

        val declaration = buildFile.readLines().single { it.contains("buildConfigField \"boolean\", \"LAYERED_RIG_ENABLED\"") }
        assertTrue(declaration.contains("""(project.findProperty("liveCasterLayeredRigEnabled")?.toString()?.trim() == "true").toString()"""))
        assertEquals(System.getProperty("explicitLayeredRigEnabled") == "true", BuildConfig.LAYERED_RIG_ENABLED)
        assertEquals(BuildConfig.LAYERED_RIG_ENABLED, LayeredRigNativeConstants.values(filesDir)["layeredRigEnabled"])
    }
}
