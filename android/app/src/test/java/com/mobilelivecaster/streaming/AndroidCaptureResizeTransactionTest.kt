package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Collections

class AndroidCaptureResizeTransactionTest {
    private data class FakeReader(val name: String, val surface: String)

    @Test
    fun `successful resize detaches resizes attaches and releases the old reader`() {
        val events = mutableListOf<String>()
        val previous = FakeReader("old", "old-surface")
        val next = FakeReader("next", "next-surface")

        val result = AndroidCaptureResizeTransaction.execute(
            currentSize = AndroidVideoCaptureSize(720, 405),
            nextSize = AndroidVideoCaptureSize(405, 720),
            previousReader = previous,
            createReader = { size ->
                events += "create:${size.width}x${size.height}"
                next
            },
            surfaceOf = { it.surface },
            setSurface = { events += "surface:${it ?: "detached"}" },
            resizeDisplay = { events += "resize:${it.width}x${it.height}" },
            closeReader = { events += "close:${it.name}" },
            retainReaderForCloseRetry = {}
        )

        assertSame(next, result.reader)
        assertNull(result.previousReaderCloseFailure)
        assertEquals(
            listOf(
                "create:405x720",
                "surface:detached",
                "resize:405x720",
                "surface:next-surface",
                "close:old"
            ),
            events
        )
    }

    @Test
    fun `failed attachment closes the new reader and restores the old display`() {
        val events = mutableListOf<String>()
        val previous = FakeReader("old", "old-surface")
        val next = FakeReader("next", "next-surface")
        val expected = IllegalStateException("attach failed")

        val thrown = try {
            AndroidCaptureResizeTransaction.execute(
                currentSize = AndroidVideoCaptureSize(720, 405),
                nextSize = AndroidVideoCaptureSize(405, 720),
                previousReader = previous,
                createReader = { next },
                surfaceOf = { it.surface },
                setSurface = { surface ->
                    events += "surface:${surface ?: "detached"}"
                    if (surface == next.surface) throw expected
                },
                resizeDisplay = { events += "resize:${it.width}x${it.height}" },
                closeReader = { events += "close:${it.name}" },
                retainReaderForCloseRetry = {}
            )
            fail("resize must throw")
            throw AssertionError("unreachable")
        } catch (error: IllegalStateException) {
            error
        }

        assertSame(expected, thrown)
        assertEquals(
            listOf(
                "surface:detached",
                "resize:405x720",
                "surface:next-surface",
                "close:next",
                "resize:720x405",
                "surface:old-surface"
            ),
            events
        )
    }

    @Test
    fun `rollback failures are retained on the original resize error`() {
        val expected = IllegalStateException("resize failed")
        var resizeCount = 0
        var surfaceRollbackAttempted = false

        val thrown = try {
            AndroidCaptureResizeTransaction.execute(
                currentSize = AndroidVideoCaptureSize(720, 405),
                nextSize = AndroidVideoCaptureSize(405, 720),
                previousReader = FakeReader("old", "old-surface"),
                createReader = { FakeReader("next", "next-surface") },
                surfaceOf = { it.surface },
                setSurface = { surface ->
                    if (surface == "old-surface") surfaceRollbackAttempted = true
                },
                resizeDisplay = {
                    resizeCount += 1
                    if (resizeCount == 1) throw expected
                    throw IllegalStateException("rollback failed")
                },
                closeReader = {},
                retainReaderForCloseRetry = {}
            )
            fail("resize must throw")
            throw AssertionError("unreachable")
        } catch (error: IllegalStateException) {
            error
        }

        assertSame(expected, thrown)
        assertEquals(1, thrown.suppressed.size)
        assertTrue(thrown.suppressed.single().message!!.contains("rollback failed"))
        assertTrue(surfaceRollbackAttempted)
    }

    @Test
    fun `old reader cleanup failure does not roll back an active new surface`() {
        val previous = FakeReader("old", "old-surface")
        val next = FakeReader("next", "next-surface")
        val retained = mutableListOf<FakeReader>()

        val result = AndroidCaptureResizeTransaction.execute(
            currentSize = AndroidVideoCaptureSize(720, 405),
            nextSize = AndroidVideoCaptureSize(405, 720),
            previousReader = previous,
            createReader = { next },
            surfaceOf = { it.surface },
            setSurface = {},
            resizeDisplay = {},
            closeReader = { reader ->
                if (reader === previous) throw IllegalStateException("close failed")
            },
            retainReaderForCloseRetry = retained::add
        )

        assertSame(next, result.reader)
        assertEquals("close failed", result.previousReaderCloseFailure?.message)
        assertEquals(listOf(previous), retained)
    }

    @Test
    fun newReaderCleanupFailureRetainsOwnershipForStopRetry() {
        val previous = FakeReader("old", "old-surface")
        val next = FakeReader("next", "next-surface")
        val attachFailure = IllegalStateException("attach failed")
        val retained = mutableListOf<FakeReader>()

        val thrown = try {
            AndroidCaptureResizeTransaction.execute(
                currentSize = AndroidVideoCaptureSize(720, 405),
                nextSize = AndroidVideoCaptureSize(405, 720),
                previousReader = previous,
                createReader = { next },
                surfaceOf = { it.surface },
                setSurface = { surface ->
                    if (surface == next.surface) throw attachFailure
                },
                resizeDisplay = {},
                closeReader = { reader ->
                    if (reader === next) throw IllegalStateException("close failed")
                },
                retainReaderForCloseRetry = retained::add
            )
            fail("resize must throw")
            throw AssertionError("unreachable")
        } catch (error: IllegalStateException) {
            error
        }

        assertSame(attachFailure, thrown)
        assertEquals(listOf(next), retained)
        assertEquals("close failed", thrown.suppressed.single().message)
    }

    @Test
    fun selfSuppressionCannotHideOriginalFailureOrSkipRollback() {
        val failure = IllegalStateException("shared failure")
        val next = FakeReader("next", "next-surface")
        var rollbackSurfaceAttempted = false
        var retained = false

        val thrown = try {
            AndroidCaptureResizeTransaction.execute(
                currentSize = AndroidVideoCaptureSize(720, 405),
                nextSize = AndroidVideoCaptureSize(405, 720),
                previousReader = FakeReader("old", "old-surface"),
                createReader = { next },
                surfaceOf = { it.surface },
                setSurface = { surface ->
                    if (surface == next.surface) throw failure
                    if (surface == "old-surface") {
                        rollbackSurfaceAttempted = true
                        throw failure
                    }
                },
                resizeDisplay = { size ->
                    if (size == AndroidVideoCaptureSize(720, 405)) throw failure
                },
                closeReader = { throw failure },
                retainReaderForCloseRetry = { retained = true }
            )
            fail("resize must throw")
            throw AssertionError("unreachable")
        } catch (error: IllegalStateException) {
            error
        }

        assertSame(failure, thrown)
        assertTrue(retained)
        assertTrue(rollbackSurfaceAttempted)
        assertEquals(0, thrown.suppressed.size)
    }

    @Test
    fun callbackRequestsAreConsumedOnlyByOwnerThread() {
        val mailbox = AndroidCaptureResizeMailbox()
        val operationThreads = Collections.synchronizedList(mutableListOf<String>())
        val callback = Thread({
            mailbox.request(AndroidVideoCaptureSize(720, 405))
            mailbox.request(AndroidVideoCaptureSize(405, 720))
        }, "projection-callback")
        callback.start()
        callback.join()

        val owner = Thread({
            val requested = requireNotNull(mailbox.takePending())
            AndroidCaptureResizeTransaction.execute(
                currentSize = AndroidVideoCaptureSize(720, 405),
                nextSize = requested,
                previousReader = FakeReader("old", "old-surface"),
                createReader = { FakeReader("next", "next-surface") },
                surfaceOf = { it.surface },
                setSurface = { operationThreads += Thread.currentThread().name },
                resizeDisplay = { operationThreads += Thread.currentThread().name },
                closeReader = { operationThreads += Thread.currentThread().name },
                retainReaderForCloseRetry = {}
            )
        }, "video-owner")
        owner.start()
        owner.join()

        assertNull(mailbox.takePending())
        assertTrue(operationThreads.isNotEmpty())
        assertTrue(operationThreads.all { it == "video-owner" })
    }

    @Test
    fun retainedCloseQueueDeduplicatesAndDrainsOwnership() {
        val queue = AndroidRetainedCloseQueue<FakeReader>()
        val reader = FakeReader("reader", "surface")
        queue.retain(reader)
        queue.retain(reader)

        assertEquals(1, queue.size())
        assertEquals(listOf(reader), queue.drain())
        assertEquals(0, queue.size())
    }
}
