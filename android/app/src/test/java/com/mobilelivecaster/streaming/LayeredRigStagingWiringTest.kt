package com.mobilelivecaster.streaming

import java.io.File
import java.util.jar.JarFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * PR 6 acceptance tests (SPEC section 8.6, BC-1 .. BC-3 and AW-1 .. AW-4): static checks over compiled classes and sources.
 * The class files are scanned the same way as `LayeredRigMinSdkBytecodeTest`: from the location that holds a production class.
 */
class LayeredRigStagingWiringTest {
    private val nioMarker = "java/nio/file/".toByteArray(Charsets.ISO_8859_1)
    private val api26Markers = listOf("O_CLOEXEC", "java/time/").map { it.toByteArray(Charsets.ISO_8859_1) }

    private val stagingClassPrefixes = listOf(
        "LayeredRigPackageDigest",
        "LayeredRigPackageSource",
        "LayeredRigZipPackageSource",
        "LayeredRigDirectoryPackageSource",
        "LayeredRigListingPackageSource",
        "LayeredRigPackageStaging",
        "LayeredRigBroadcastRetention",
        "LayeredRigPackageImportController",
        "LayeredRigImportSourcePolicy",
        "LayeredRigDocumentTreeListing",
        "SceneStoreModule",
    )

    // ---- bytecode (BC) ------------------------------------------------------------------------

    @Test
    fun stagingClassesDoNotReferenceJavaNioFile() {
        val classes = mainClasses()
        for (prefix in stagingClassPrefixes) {
            val matching = classes.filterKeys { simpleFileName(it).startsWith(prefix) }
            assertTrue("no class whose simple name starts with $prefix was found", matching.isNotEmpty())
            val offenders = matching.filterValues { it.contains(nioMarker) }.keys
            assertEquals("$prefix* must not reference java/nio/file/", emptyList<String>(), offenders.toList())
        }
    }

    @Test
    fun noNewNioClassWasAdded() {
        val referencing = mainClasses().filterValues { it.contains(nioMarker) }.keys
        assertTrue("expected at least one class that references java/nio/file/", referencing.isNotEmpty())
        val offenders = referencing.filterNot { simpleFileName(it).startsWith("LayeredRigNioDirectoryReader") }
        assertEquals("only LayeredRigNioDirectoryReader* may reference java/nio/file/", emptyList<String>(), offenders)
    }

    @Test
    fun stagingClassesAvoidApi26Symbols() {
        val classes = mainClasses()
        for (prefix in stagingClassPrefixes.filter { it != "SceneStoreModule" }) {
            val matching = classes.filterKeys { simpleFileName(it).startsWith(prefix) }
            assertTrue("no class whose simple name starts with $prefix was found", matching.isNotEmpty())
            for ((entry, bytes) in matching) {
                for (marker in api26Markers) {
                    assertTrue("$entry must not contain ${String(marker, Charsets.ISO_8859_1)}", !bytes.contains(marker))
                }
            }
        }
    }

    // ---- wiring (AW) --------------------------------------------------------------------------

    @Test
    fun sceneStoreModuleDeclaresTheImportMethods() {
        val text = normalized(sourceFile("SceneStoreModule.kt").readText())
        val signatures = listOf(
            "@ReactMethod fun prepareLayeredRigPackage(sourceUri: String, retainPackageIds: ReadableArray, promise: Promise)",
            "@ReactMethod fun pickLayeredRigPackage(retainPackageIds: ReadableArray, promise: Promise)",
            "@ReactMethod fun pickLayeredRigZipPackage(retainPackageIds: ReadableArray, promise: Promise)",
            "@ReactMethod fun discardLayeredRigPackage(packageId: String, promise: Promise)",
        )
        for (signature in signatures) {
            assertTrue("SceneStoreModule.kt must declare: $signature", text.contains(signature))
        }
    }

    @Test
    fun liveCasterNativeModuleStaysUntouched() {
        val text = sourceFile("LiveCasterNativeModule.kt").readText()
        assertTrue("LiveCasterNativeModule.kt must not mention LayeredRigPackage", !text.contains("LayeredRigPackage"))
    }

    @Test
    fun sessionNotifiesTheRetentionLedger() {
        val text = sourceFile("LiveCasterModule.kt").readText()
        assertTrue(text.contains("LayeredRigBroadcastRetention.resetTo("))
        assertTrue(text.contains("LayeredRigBroadcastRetention.add("))
        assertTrue(text.contains("LayeredRigBroadcastRetention.clear()"))
    }

    @Test
    fun pickerUsesTheDocumentTreeIntentWithItsOwnRequestCode() {
        val text = sourceFile("SceneStoreModule.kt").readText()
        assertTrue(text.contains("42074"))
        assertTrue(text.contains("42075"))
        assertTrue(text.contains("Intent(Intent.ACTION_OPEN_DOCUMENT)"))
        assertTrue(text.contains("OpenableColumns.DISPLAY_NAME"))
        for (existing in listOf("42071", "42072", "42073")) {
            assertTrue("the existing request code $existing must remain", text.contains(existing))
        }
        assertTrue("the picker must use ACTION_OPEN_DOCUMENT_TREE", text.contains("ACTION_OPEN_DOCUMENT_TREE"))
    }

    // ---- helpers ------------------------------------------------------------------------------

    private fun normalized(text: String): String =
        text.replace(Regex("\\s+"), " ").replace("( ", "(").replace(", )", ")").replace(" )", ")")

    private fun simpleFileName(entry: String) = entry.substringAfterLast('/')

    private fun ByteArray.contains(needle: ByteArray): Boolean {
        if (needle.isEmpty() || size < needle.size) return false
        outer@ for (start in 0..size - needle.size) {
            for (i in needle.indices) if (this[start + i] != needle[i]) continue@outer
            return true
        }
        return false
    }

    /** Every `.class` file under the `com/mobilelivecaster` package tree, taken from the location that holds the production contract class. */
    private fun mainClasses(): Map<String, ByteArray> {
        val location = LayeredRigPackageContract::class.java.protectionDomain.codeSource.location
        val source = File(location.toURI())
        val result = linkedMapOf<String, ByteArray>()
        if (source.isDirectory) {
            source.walkTopDown().filter { it.isFile && it.extension == "class" }.forEach { file ->
                val entry = file.relativeTo(source).invariantSeparatorsPath
                if (entry.startsWith("com/mobilelivecaster/")) result[entry] = file.readBytes()
            }
        } else {
            JarFile(source).use { jar ->
                for (entry in jar.entries()) {
                    if (entry.isDirectory || !entry.name.endsWith(".class") || !entry.name.startsWith("com/mobilelivecaster/")) continue
                    result[entry.name] = jar.getInputStream(entry).use { it.readBytes() }
                }
            }
        }
        assertTrue("no production classes found under $source", result.isNotEmpty())
        return result
    }

    private fun sourceFile(name: String): File {
        val file = File(androidAppDirectory(), "src/main/java/com/mobilelivecaster/streaming/$name")
        assertTrue("missing production source ${file.path}", file.isFile)
        return file
    }

    /** The Gradle test working directory is android/app; the search also walks upwards from there. */
    private fun androidAppDirectory(): File {
        val start = File(System.getProperty("user.dir")).absoluteFile
        val candidates = generateSequence(start) { it.parentFile }.flatMap { dir ->
            sequenceOf(dir, File(dir, "app"), File(dir, "android/app"))
        }
        return candidates.firstOrNull {
            File(it, "build.gradle").isFile && File(it, "proguard-rules.pro").isFile && File(it, "src/main").isDirectory
        } ?: throw AssertionError("android/app was not found from ${start.path}")
    }
}
