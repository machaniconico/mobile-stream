package com.mobilelivecaster.streaming

import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidPreparationWorkTest {
    @Test
    fun `cancelling queued work rejects once and prevents the task from running`() {
        val executor = Executors.newSingleThreadExecutor()
        val blockerStarted = CountDownLatch(1)
        val releaseBlocker = CountDownLatch(1)
        val taskRan = AtomicBoolean(false)
        val rejections = mutableListOf<Pair<String, String>>()
        val resolutions = mutableListOf<Any?>()

        try {
            executor.submit {
                blockerStarted.countDown()
                releaseBlocker.await()
            }
            assertTrue(blockerStarted.await(2, TimeUnit.SECONDS))

            val work = AndroidPreparationWork(
                resolver = resolutions::add,
                messageRejecter = { code, message -> rejections += code to message },
                errorRejecter = { code, error -> rejections += code to error.message.orEmpty() }
            )
            work.future = executor.submit {
                taskRan.set(true)
                work.resolve("unexpected")
            }

            work.cancel("prepare_cancelled", "timed out")
            work.reject("prepare_cancelled", "duplicate")
            work.resolve("late")
            releaseBlocker.countDown()
            executor.shutdown()

            assertTrue(executor.awaitTermination(2, TimeUnit.SECONDS))
            assertTrue(work.cancelled.get())
            assertTrue(work.future?.isCancelled == true)
            assertFalse(taskRan.get())
            assertEquals(listOf("prepare_cancelled" to "timed out"), rejections)
            assertTrue(resolutions.isEmpty())
        } finally {
            releaseBlocker.countDown()
            executor.shutdownNow()
        }
    }
}
