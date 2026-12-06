package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AndroidLiveSceneUpdateCommitGuardTest {
    @Test
    fun `target remains uncommitted until native apply has completed`() {
        val guard = AndroidLiveSceneUpdateCommitGuard()
        val originalGraph = "[{\"id\":\"committed\"}]"
        val requestedGraph = "[{\"id\":\"requested\"}]"
        val transitionJson = "{\"transitionId\":\"scene-2\"}"
        val events = mutableListOf<String>()
        var committedGraph = originalGraph

        val target = guard.begin(
            renderGraphJson = requestedGraph,
            transitionJson = transitionJson,
            preparationGeneration = 7L
        )

        assertEquals(originalGraph, committedGraph)
        assertEquals(requestedGraph, target.renderGraphJson)
        assertEquals(transitionJson, target.transitionJson)
        events += "native-apply"
        assertTrue(
            guard.runIfCurrent(target, preparationGeneration = 7L) {
                assertEquals(listOf("native-apply"), events)
                committedGraph = target.renderGraphJson
                events += "commit"
            }
        )
        assertEquals(requestedGraph, committedGraph)
        assertEquals(listOf("native-apply", "commit"), events)
    }

    @Test
    fun `newer update generation supersedes older target`() {
        val guard = AndroidLiveSceneUpdateCommitGuard()
        val first = guard.begin("[{\"id\":\"first\"}]", "", preparationGeneration = 11L)
        val second = guard.begin("[{\"id\":\"second\"}]", "", preparationGeneration = 11L)
        var committedGraph = "[{\"id\":\"original\"}]"

        assertFalse(guard.isCurrent(first, preparationGeneration = 11L))
        assertFalse(
            guard.runIfCurrent(first, preparationGeneration = 11L) {
                committedGraph = first.renderGraphJson
            }
        )
        assertEquals("[{\"id\":\"original\"}]", committedGraph)
        assertTrue(
            guard.runIfCurrent(second, preparationGeneration = 11L) {
                committedGraph = second.renderGraphJson
            }
        )
        assertEquals(second.renderGraphJson, committedGraph)
    }

    @Test
    fun `target from older preparation generation cannot commit`() {
        val guard = AndroidLiveSceneUpdateCommitGuard()
        val target = guard.begin("[{\"id\":\"requested\"}]", "", preparationGeneration = 21L)
        var committed = false

        assertFalse(
            guard.runIfCurrent(target, preparationGeneration = 22L) {
                committed = true
            }
        )
        assertFalse(committed)
    }

    @Test
    fun `new target cannot supersede an update during native apply`() {
        val guard = AndroidLiveSceneUpdateCommitGuard()
        val first = guard.begin("[{\"id\":\"first\"}]", "", preparationGeneration = 31L)
        val nativeApplyStarted = CountDownLatch(1)
        val releaseNativeApply = CountDownLatch(1)
        val newerBeginStarted = CountDownLatch(1)
        val newerBeginFinished = CountDownLatch(1)
        val executor = Executors.newFixedThreadPool(2)

        try {
            val applyFuture = executor.submit<Boolean> {
                guard.runIfCurrent(first, preparationGeneration = 31L) {
                    nativeApplyStarted.countDown()
                    check(releaseNativeApply.await(2, TimeUnit.SECONDS))
                }
            }
            assertTrue(nativeApplyStarted.await(2, TimeUnit.SECONDS))

            val supersedingFuture = executor.submit<AndroidLiveSceneUpdateTarget> {
                newerBeginStarted.countDown()
                guard.begin("[{\"id\":\"second\"}]", "", preparationGeneration = 31L).also {
                    newerBeginFinished.countDown()
                }
            }
            assertTrue(newerBeginStarted.await(2, TimeUnit.SECONDS))
            assertFalse(newerBeginFinished.await(100, TimeUnit.MILLISECONDS))

            releaseNativeApply.countDown()
            assertTrue(applyFuture.get(2, TimeUnit.SECONDS))
            supersedingFuture.get(2, TimeUnit.SECONDS)
            assertTrue(newerBeginFinished.await(0, TimeUnit.MILLISECONDS))
            assertFalse(guard.isCurrent(first, preparationGeneration = 31L))
        } finally {
            releaseNativeApply.countDown()
            executor.shutdownNow()
        }
    }
}
