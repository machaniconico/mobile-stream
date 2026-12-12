package com.mobilelivecaster.streaming

import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class LayeredRigDirectoryReadersTest {
    @Test
    fun selectsPosixReaderOnDalvik() {
        for (vmName in listOf("Dalvik", "dalvik", "DALVIK")) {
            val reader = LayeredRigDirectoryReaders.forRuntime(vmName)
            assertTrue("vm=$vmName reader=${reader.javaClass.name}", reader is LayeredRigPosixDirectoryReader)
            assertTrue("vm=$vmName", LayeredRigDirectoryReaders.isAndroidRuntime(vmName))
        }
    }

    @Test
    fun selectsNioReaderOffDevice() {
        for (vmName in listOf("OpenJDK 64-Bit Server VM", "", null)) {
            assertSame("vm=$vmName", LayeredRigNioDirectoryReader, LayeredRigDirectoryReaders.forRuntime(vmName))
            assertFalse("vm=$vmName", LayeredRigDirectoryReaders.isAndroidRuntime(vmName))
        }
    }
}
