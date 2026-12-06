package com.mobilelivecaster.streaming

import android.app.Application
import android.os.Looper
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.android.gms.tasks.TaskCompletionSource
import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class StillImageFaceDetectionTaskTest {
    private val directExecutor = Executor { command -> command.run() }

    @Test
    fun `successful detector task returns its result and cleans up once`() {
        val source = TaskCompletionSource<String>()
        val results = mutableListOf<String?>()
        var cleanupCount = 0
        observeStillImageFaceDetectionTask(
            task = source.task,
            executor = directExecutor,
            onComplete = results::add,
            onCleanup = { cleanupCount += 1 }
        )

        source.setResult("semantic-landmarks")

        assertEquals(listOf("semantic-landmarks"), results)
        assertEquals(1, cleanupCount)
    }

    @Test
    fun `failed detector task returns pixel fallback signal and cleans up once`() {
        val source = TaskCompletionSource<String>()
        val results = mutableListOf<String?>()
        var cleanupCount = 0
        observeStillImageFaceDetectionTask(
            task = source.task,
            executor = directExecutor,
            onComplete = results::add,
            onCleanup = { cleanupCount += 1 }
        )

        source.setException(IllegalStateException("detector failed"))

        assertEquals(1, results.size)
        assertNull(results.single())
        assertEquals(1, cleanupCount)
    }

    @Test
    fun `cancelled detector task settles pixel fallback and cleans up once`() {
        val cancellation = CancellationTokenSource()
        val source = TaskCompletionSource<String>(cancellation.token)
        val results = mutableListOf<String?>()
        var cleanupCount = 0
        observeStillImageFaceDetectionTask(
            task = source.task,
            executor = directExecutor,
            onComplete = results::add,
            onCleanup = { cleanupCount += 1 }
        )

        cancellation.cancel()
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(1, results.size)
        assertNull(results.single())
        assertEquals(1, cleanupCount)
    }
}
