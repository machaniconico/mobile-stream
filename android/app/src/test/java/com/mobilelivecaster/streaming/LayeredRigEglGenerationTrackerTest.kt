package com.mobilelivecaster.streaming

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LayeredRigEglGenerationTrackerTest {
    @Test
    fun startsAtZeroAndNeverDecreases() {
        val tracker = LayeredRigEglGenerationTracker()
        assertEquals(0L, tracker.current)
        val handles = listOf(Any(), Any(), null)
        var previous = tracker.current
        repeat(100) { i ->
            when (i % 3) {
                0 -> tracker.onContextCreated(Any())
                1 -> tracker.observe(handles[i % handles.size])
                else -> tracker.onContextLost()
            }
            val now = tracker.current
            assertTrue("generation decreased at step $i: $previous -> $now", now >= previous)
            previous = now
        }
        assertTrue(previous > 0L)
    }

    @Test
    fun contextCreatedAlwaysAdvancesEvenForSameHandle() {
        val tracker = LayeredRigEglGenerationTracker()
        val handle = Any()
        val first = tracker.onContextCreated(handle)
        val second = tracker.onContextCreated(handle)
        assertEquals(1L, first)
        assertEquals(2L, second)
        assertEquals(2L, tracker.current)
        assertFalse(tracker.isCurrent(first))
        assertTrue(tracker.isCurrent(second))
    }

    @Test
    fun observeAdvancesOnlyOnHandleChange() {
        val tracker = LayeredRigEglGenerationTracker()
        val first = Any()
        val second = Any()
        val seen = mutableListOf<Long>()
        tracker.observe(first)
        seen.add(tracker.current)
        tracker.observe(first)
        seen.add(tracker.current)
        tracker.observe(first)
        seen.add(tracker.current)
        tracker.observe(second)
        seen.add(tracker.current)
        tracker.observe(null)
        seen.add(tracker.current)
        assertEquals(listOf(1L, 1L, 1L, 2L, 3L), seen)
    }

    @Test
    fun contextLostAdvancesAndForgetsHandle() {
        val tracker = LayeredRigEglGenerationTracker()
        val handle = Any()
        assertEquals(1L, tracker.onContextCreated(handle))
        assertEquals(2L, tracker.onContextLost())
        assertEquals(2L, tracker.current)
        tracker.observe(handle)
        assertEquals(3L, tracker.current)
        tracker.observe(handle)
        assertEquals(3L, tracker.current)
    }

    @Test
    fun isThreadSafeUnderConcurrentAdvance() {
        val tracker = LayeredRigEglGenerationTracker()
        val start = CountDownLatch(1)
        val threads = List(8) {
            Thread {
                start.await()
                repeat(1_000) { tracker.onContextLost() }
            }.apply { isDaemon = true; this.start() }
        }
        start.countDown()
        threads.forEach { it.join(TimeUnit.SECONDS.toMillis(10)) }
        assertTrue(threads.none { it.isAlive })
        assertEquals(8_000L, tracker.current)
    }
}
