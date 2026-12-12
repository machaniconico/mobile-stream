package com.mobilelivecaster.streaming

import java.io.File
import java.util.jar.JarFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LayeredRigMinSdkBytecodeTest {
    private val nioMarker = "java/nio/file/".toByteArray(Charsets.ISO_8859_1)

    @Test
    fun onlyNioReaderClassesReferenceJavaNioFile() {
        val referencing = mainClasses().filterValues { it.contains(nioMarker) }.keys
        assertTrue("expected at least one class that references java/nio/file/", referencing.isNotEmpty())
        val offenders = referencing.filterNot { simpleFileName(it).startsWith("LayeredRigNio") }
        assertEquals("classes outside LayeredRigNio* must not reference java/nio/file/", emptyList<String>(), offenders)
    }

    @Test
    fun contractClassHasNoNioFileReference() {
        val contract = mainClasses().filterKeys { simpleFileName(it).startsWith("LayeredRigPackageContract") }
        assertTrue("LayeredRigPackageContract*.class must be found", contract.isNotEmpty())
        val offenders = contract.filterValues { it.contains(nioMarker) }.keys
        assertEquals(emptyList<String>(), offenders.toList())
    }

    @Test
    fun osBindingAvoidsApi27Constant() {
        val binding = mainClasses().filterKeys { simpleFileName(it).startsWith("AndroidOsLayeredRigPosix") }
        assertTrue("AndroidOsLayeredRigPosix*.class must be found", binding.isNotEmpty())
        val cloexec = "O_CLOEXEC".toByteArray(Charsets.ISO_8859_1)
        val os = "android/system/Os".toByteArray(Charsets.ISO_8859_1)
        assertTrue("O_CLOEXEC is API 27+", binding.values.none { it.contains(cloexec) })
        assertTrue("the binding must use android.system.Os", binding.values.any { it.contains(os) })
    }

    @Test
    fun buildDoesNotEnableCoreLibraryDesugaring() {
        val text = File(androidAppDirectory(), "build.gradle").readText()
        assertTrue("coreLibraryDesugaring must not be used", !text.contains("coreLibraryDesugaring"))
        assertTrue("desugar_jdk_libs must not be used", !text.contains("desugar_jdk_libs"))
    }

    @Test
    fun proguardKeepsNioReaderIsolated() {
        val text = File(androidAppDirectory(), "proguard-rules.pro").readText()
        assertTrue(text.contains("-keep class com.mobilelivecaster.streaming.LayeredRigNioDirectoryReader"))
    }

    // ---- helpers ------------------------------------------------------------------------------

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

    /** The Gradle test working directory is android/app; fall back to searching upwards for it. */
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
