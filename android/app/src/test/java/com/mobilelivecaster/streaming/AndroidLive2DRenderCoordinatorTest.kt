package com.mobilelivecaster.streaming

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

class AndroidLive2DRenderCoordinatorTest {
    private class Harness(
        limits: AndroidLive2DRenderLimits = AndroidLive2DRenderLimits(minRenderIntervalMs = 0L),
        startMs: Long = 1_000L
    ) {
        val factory = RecordingLive2DBackendFactory()
        val clock = AtomicLong(startMs)
        val listenerCalls = AtomicInteger(0)
        val executor = ScheduledThreadPoolExecutor(1) { runnable ->
            Thread(runnable, "test-live2d-executor").apply { isDaemon = true }
        }
        val coordinator = AndroidLive2DRenderCoordinator(
            backendFactory = factory,
            executor = executor,
            limits = limits,
            nowMs = { clock.get() }
        ).also { it.setFrameReadyListener { listenerCalls.incrementAndGet() } }

        val executorThread: Thread = executor.submit(Callable { Thread.currentThread() }).get(5, TimeUnit.SECONDS)

        fun frame(pose: String, source: String = "s1", model: String = "m1"): String? =
            coordinator.frameFor(source, model, pose)

        fun evidence(vararg sources: Pair<String, String>): AndroidLive2DRendererEvidence =
            coordinator.evidenceFor(sources.map { AndroidLive2DSourceReference(it.first, it.second) })

        fun evidenceS1(): AndroidLive2DRendererEvidence = evidence("s1" to "m1")

        /** Runs empty tasks through the executor so everything already queued has finished. */
        fun settle() {
            repeat(3) { executor.submit {}.get(5, TimeUnit.SECONDS) }
        }

        fun publish(pose: String, source: String = "s1", model: String = "m1") {
            val before = listenerCalls.get()
            coordinator.frameFor(source, model, pose)
            awaitTrue("listener after publishing $pose") { listenerCalls.get() > before }
            assertEquals("$model|$pose", coordinator.frameFor(source, model, pose))
        }

        fun close() {
            coordinator.release()
            executor.shutdownNow()
        }
    }

    private val harnesses = mutableListOf<Harness>()

    private fun harness(
        limits: AndroidLive2DRenderLimits = AndroidLive2DRenderLimits(minRenderIntervalMs = 0L),
        startMs: Long = 1_000L
    ): Harness = Harness(limits, startMs).also { harnesses.add(it) }

    @After
    fun tearDown() {
        harnesses.forEach { runCatching { it.close() } }
        harnesses.clear()
    }

    @Test
    fun firstRequestReturnsNullThenPublishesFrameAndNotifiesListener() {
        val h = harness()
        assertNull(h.frame("pA"))
        awaitTrue("listener called") { h.listenerCalls.get() == 1 }
        h.settle()
        assertEquals(1, h.listenerCalls.get())
        assertEquals("m1|pA", h.frame("pA"))
    }

    @Test
    fun identicalRequestAfterPublishDoesNotRenderAgain() {
        val h = harness()
        h.frame("pA")
        awaitTrue("listener called") { h.listenerCalls.get() == 1 }
        repeat(10) { assertEquals("m1|pA", h.frame("pA")) }
        h.settle()
        assertEquals(1, h.factory.renderCount)
        assertEquals(0L, h.evidenceS1().coalescedRequestCount)
    }

    @Test
    fun backendCallsAreConfinedToTheSingleRenderThread() {
        val h = harness()
        h.publish("pA")
        h.publish("pB")
        h.factory.failOn("pC", IllegalStateException("boom"))
        val before = h.listenerCalls.get()
        h.frame("pC")
        awaitTrue("failure published") { h.listenerCalls.get() > before }
        h.clock.addAndGet(AndroidLive2DRenderLimits().failureRetryDelayMs)
        h.frame("pD")
        awaitTrue("pD published") { h.frame("pD") == "m1|pD" }
        h.coordinator.release()
        awaitTrue("destroy after release") { h.factory.destroyCount == 2 }
        h.settle()
        val events = h.factory.events
        assertTrue(events.isNotEmpty())
        assertTrue(h.factory.eventNames.contains("create#2"))
        assertTrue(h.factory.eventNames.contains("destroy#1"))
        assertTrue(h.factory.eventNames.contains("destroy#2"))
        val testThread = Thread.currentThread()
        events.forEach { event ->
            assertNotEquals("${event.name} ran on the test thread", testThread, event.thread)
            assertEquals("${event.name} ran off the render thread", h.executorThread, event.thread)
        }
        assertEquals(1, events.map { it.thread }.distinct().size)
    }

    @Test
    fun burstOfPosesForOneSourceCoalescesToLatestPose() {
        val h = harness()
        val gate = h.factory.blockOn("p1")
        h.frame("p1")
        assertTrue("render of p1 entered", gate.awaitEntered())
        for (i in 2..50) h.frame("p$i")
        gate.open()
        awaitTrue("p50 published") { h.frame("p50") == "m1|p50" }
        h.settle()
        assertEquals(listOf("p1", "p50"), h.factory.renderedPoses)
        val evidence = h.evidenceS1()
        assertEquals(2L, evidence.renderAttemptCount)
        assertEquals(48L, evidence.coalescedRequestCount)
        assertEquals("m1|p50", h.frame("p50"))
    }

    @Test
    fun staleFrameIsServedWhileNewerPoseIsPendingAndEvidenceIsLoading() {
        val h = harness()
        h.publish("pA")
        val gate = h.factory.blockOn("pB")
        h.frame("pB")
        assertTrue("render of pB entered", gate.awaitEntered())
        assertEquals("m1|pA", h.frame("pB"))
        val loading = h.evidenceS1()
        assertEquals("loading", loading.status)
        assertEquals(0, loading.renderedSourceCount)
        assertEquals(1, loading.renderMissingCount)
        assertEquals(0, loading.renderFailureCount)
        gate.open()
        awaitTrue("pB published") { h.frame("pB") == "m1|pB" }
        val ready = h.evidenceS1()
        assertEquals("ready", ready.status)
        assertEquals(1, ready.renderedSourceCount)
    }

    @Test
    fun releaseDuringInFlightRenderDiscardsResultAndDestroysBackendAfterRenderReturns() {
        repeat(50) { iteration ->
            val h = harness()
            val gate = h.factory.blockOn("pA")
            assertNull("iteration $iteration", h.frame("pA"))
            assertTrue("render entered, iteration $iteration", gate.awaitEntered())
            h.coordinator.release()
            gate.open()
            awaitTrue("destroy#1 recorded, iteration $iteration") { h.factory.destroyCount == 1 }
            h.settle()
            assertEquals(
                "iteration $iteration",
                listOf("create#1", "renderEnter#1(pA)", "renderExit#1", "destroy#1"),
                h.factory.eventNames
            )
            assertEquals(1, h.factory.destroyCount)
            assertEquals(0, h.listenerCalls.get())
            val evidence = h.evidenceS1()
            assertEquals(0L, evidence.renderAttemptCount)
            assertEquals(0L, evidence.renderSuccessCount)
            assertEquals(0L, evidence.lastRenderDurationMs)
            assertEquals(0L, evidence.maxRenderDurationMs)
            assertEquals("none", evidence.lastFailureCode)
            assertEquals(0, evidence.renderedSourceCount)
            assertNull("iteration $iteration", h.coordinator.frameFor("s1", "m1", "pA"))
            h.close()
        }
    }

    @Test
    fun previousGenerationResultNeverReachesNewGeneration() {
        repeat(50) { iteration ->
            val h = harness()
            val gate = h.factory.blockOn("pA")
            val observed = mutableListOf<String?>()
            observed.add(h.frame("pA"))
            assertTrue("render entered, iteration $iteration", gate.awaitEntered())
            h.coordinator.release()
            val afterRelease = h.frame("pB")
            assertNull("iteration $iteration", afterRelease)
            observed.add(afterRelease)
            gate.open()
            awaitTrue("pB published, iteration $iteration") {
                val value = h.frame("pB")
                observed.add(value)
                value == "m1|pB"
            }
            h.settle()
            assertEquals(
                "iteration $iteration",
                listOf(
                    "create#1", "renderEnter#1(pA)", "renderExit#1", "destroy#1",
                    "create#2", "renderEnter#2(pB)", "renderExit#2"
                ),
                h.factory.eventNames
            )
            assertEquals("iteration $iteration", 1, h.listenerCalls.get())
            observed.forEach { value ->
                assertTrue("unexpected frame $value, iteration $iteration", value == null || value == "m1|pB")
            }
            val evidence = h.evidenceS1()
            assertEquals(1L, evidence.renderAttemptCount)
            assertEquals(1L, evidence.renderSuccessCount)
            h.close()
        }
    }

    @Test
    fun releaseIsIdempotentAndDestroysEachBackendAtMostOnce() {
        val h = harness()
        h.publish("pA")
        h.coordinator.release()
        h.coordinator.release()
        h.coordinator.release()
        awaitTrue("destroy") { h.factory.destroyCount == 1 }
        h.settle()
        assertEquals(1, h.factory.createCount)
        assertEquals(1, h.factory.destroyCount)

        val unused = harness()
        unused.coordinator.release()
        unused.settle()
        assertEquals(0, unused.factory.createCount)
        assertEquals(0, unused.factory.destroyCount)
    }

    @Test
    fun backendFailureClearsFrameRecordsFailureAndNotifies() {
        val h = harness()
        h.publish("pA")
        h.factory.failOn("pB", IllegalStateException("boom"))
        val before = h.listenerCalls.get()
        h.frame("pB")
        awaitTrue("failure notified") { h.listenerCalls.get() == before + 1 }
        h.settle()
        assertNull(h.frame("pB"))
        val evidence = h.evidenceS1()
        assertEquals("failed", evidence.status)
        assertEquals(1, evidence.renderFailureCount)
        assertEquals(0, evidence.renderedSourceCount)
        assertEquals(1, evidence.renderMissingCount)
        assertEquals(0L, evidence.renderedPixelCount)
        assertEquals(2L, evidence.renderAttemptCount)
        assertEquals(1L, evidence.renderSuccessCount)
        assertEquals("renderer-state", evidence.lastFailureCode)
        assertEquals(2, h.listenerCalls.get())
        assertEquals(1, h.factory.eventNames.count { it == "destroy#1" })
    }

    @Test
    fun failedSourceRetriesOnlyAfterRetryDelay() {
        val h = harness(startMs = 1_000L)
        h.factory.failOn("pB", IllegalStateException("boom"))
        h.frame("pB")
        awaitTrue("failure notified") { h.listenerCalls.get() == 1 }
        h.settle()
        val attemptsAfterFailure = h.evidenceS1().renderAttemptCount
        assertEquals(1L, attemptsAfterFailure)

        h.clock.set(3_999L)
        assertNull(h.frame("pC"))
        h.settle()
        assertEquals(attemptsAfterFailure, h.evidenceS1().renderAttemptCount)
        assertEquals(1, h.factory.createCount)

        h.clock.set(4_000L)
        h.frame("pC")
        awaitTrue("pC published") { h.frame("pC") == "m1|pC" }
        assertTrue(h.factory.eventNames.contains("create#2"))
        assertEquals("ready", h.evidenceS1().status)
    }

    @Test
    fun backendFactoryFailureIsRecordedAsRenderFailure() {
        val h = harness()
        h.factory.createFailure = IOException("file:///private/avatar.model3.json?token=private-marker")
        assertNull(h.frame("pA"))
        awaitTrue("failure notified") { h.listenerCalls.get() == 1 }
        h.settle()
        val evidence = h.evidenceS1()
        assertEquals("failed", evidence.status)
        assertEquals("model-io", evidence.lastFailureCode)
        assertTrue(evidence.lastRenderDurationMs > 0L)
        assertEquals(evidence.lastRenderDurationMs, evidence.maxRenderDurationMs)
        assertEquals(0, h.factory.destroyCount)
        assertNull(h.frame("pA"))
        assertEquals(1, h.listenerCalls.get())

        h.factory.createFailure = null
        h.clock.addAndGet(AndroidLive2DRenderLimits().failureRetryDelayMs)
        h.publish("pB")
        val recovered = h.evidenceS1()
        assertEquals("ready", recovered.status)
        assertEquals("model-io", recovered.lastFailureCode)
        assertEquals(maxOf(evidence.maxRenderDurationMs, recovered.lastRenderDurationMs), recovered.maxRenderDurationMs)

        h.coordinator.release()
        val reset = h.evidenceS1()
        assertEquals(0L, reset.coalescedRequestCount)
        assertEquals(0L, reset.lastRenderDurationMs)
        assertEquals(0L, reset.maxRenderDurationMs)
        assertEquals("none", reset.lastFailureCode)
    }

    @Test
    fun modelChangeNeverServesPreviousModelFrame() {
        val h = harness()
        h.publish("pA")
        val observed = mutableListOf<String?>()
        observed.add(h.coordinator.frameFor("s1", "m2", "pA"))
        assertNull(observed[0])
        awaitTrue("m2 published") {
            val value = h.coordinator.frameFor("s1", "m2", "pA")
            observed.add(value)
            value == "m2|pA"
        }
        h.settle()
        repeat(10) { observed.add(h.coordinator.frameFor("s1", "m2", "pA")) }
        observed.forEach { value ->
            assertFalse("served previous model frame $value", value != null && value.startsWith("m1|"))
        }
        assertEquals("m2|pA", h.coordinator.frameFor("s1", "m2", "pA"))
    }

    @Test
    fun blankModelUriEvictsSourceWithoutCallingBackend() {
        val h = harness()
        h.publish("pA")
        h.settle()
        val callsBefore = h.factory.events.size
        assertNull(h.coordinator.frameFor("s1", "  ", "pA"))
        h.settle()
        assertEquals(0, h.evidenceS1().renderedSourceCount)
        assertEquals(callsBefore, h.factory.events.size)
    }

    @Test
    fun sourceStatesAreBoundedToTwoMostRecentSources() {
        val h = harness()
        h.publish("pA", source = "s1", model = "m1")
        h.publish("pA", source = "s2", model = "m2")
        h.publish("pA", source = "s3", model = "m3")
        h.settle()
        assertEquals(0, h.evidence("s1" to "m1").renderedSourceCount)
        assertEquals(1, h.evidence("s3" to "m3").renderedSourceCount)
    }

    @Test
    fun evidenceCountsPixelsAndPoseAppliedSources() {
        val h = harness()
        h.publish("pA")
        h.settle()
        val evidence = h.evidenceS1()
        assertTrue(evidence.backendAvailable)
        assertEquals("ready", evidence.status)
        assertEquals(h.factory.backendName, evidence.backend)
        assertEquals(1, evidence.modelLoadedCount)
        assertEquals(1, evidence.renderedSourceCount)
        assertEquals(0, evidence.renderMissingCount)
        assertEquals(0, evidence.renderFailureCount)
        assertEquals(1L, evidence.renderAttemptCount)
        assertEquals(1L, evidence.renderSuccessCount)
        assertEquals(98304L, evidence.renderedPixelCount)
        assertEquals(1, evidence.poseAppliedSourceCount)

        val noParams = harness()
        noParams.factory.appliedParameterCount = 0
        noParams.publish("pA")
        noParams.settle()
        val withoutParams = noParams.evidenceS1()
        assertEquals("ready", withoutParams.status)
        assertEquals(1, withoutParams.renderedSourceCount)
        assertEquals(0, withoutParams.poseAppliedSourceCount)

        assertEquals("not-required", h.coordinator.evidenceFor(emptyList()).status)
    }

    @Test
    fun evidenceFailsWhenSceneExceedsMaxSourceCount() {
        val h = harness()
        h.publish("pA", source = "s1", model = "m1")
        h.publish("pA", source = "s2", model = "m2")
        h.settle()
        val evidence = h.evidence("s1" to "m1", "s2" to "m2")
        assertEquals("failed", evidence.status)
        assertEquals(1, evidence.renderFailureCount)
    }

    @Test
    fun listenerReentrancyAndExceptionsDoNotStallRendering() {
        val h = harness()
        val current = java.util.concurrent.atomic.AtomicReference("pA")
        val observed = java.util.Collections.synchronizedList(mutableListOf<String?>())
        val reentered = CountDownLatch(1)
        h.coordinator.setFrameReadyListener {
            observed.add(h.coordinator.frameFor("s1", "m1", current.get()))
            h.coordinator.evidenceFor(listOf(AndroidLive2DSourceReference("s1", "m1")))
            reentered.countDown()
            throw IllegalStateException("listener failure")
        }
        h.frame("pA")
        assertTrue("listener reentered", reentered.await(5, TimeUnit.SECONDS))
        current.set("pB")
        h.frame("pB")
        awaitTrue("pB published after throwing listener") {
            h.frame("pB") == "m1|pB" || observed.contains("m1|pB")
        }
    }

    @Test
    fun concurrentCallersKeepTelemetryConsistent() {
        val h = harness()
        val threadCount = 8
        val perThread = 200
        val start = CountDownLatch(1)
        val done = CountDownLatch(threadCount)
        val failures = AtomicInteger(0)
        repeat(threadCount) { t ->
            Thread {
                try {
                    start.await()
                    for (i in 0 until perThread) h.coordinator.frameFor("s1", "m1", "t$t-$i")
                } catch (_: Throwable) {
                    failures.incrementAndGet()
                } finally {
                    done.countDown()
                }
            }.start()
        }
        start.countDown()
        assertTrue("callers finished", done.await(5, TimeUnit.SECONDS))
        assertEquals(0, failures.get())
        val total = (threadCount * perThread).toLong()
        awaitTrue("telemetry settled") {
            val e = h.evidenceS1()
            e.renderAttemptCount + e.coalescedRequestCount == total && e.status == "ready"
        }
        h.settle()
        val evidence = h.evidenceS1()
        assertEquals(total, evidence.renderAttemptCount + evidence.coalescedRequestCount)
        assertEquals(evidence.renderAttemptCount, evidence.renderSuccessCount)
        assertEquals(evidence.renderAttemptCount, h.factory.renderCount.toLong())
        assertEquals(1, h.factory.maxConcurrentRenders)
        assertEquals("ready", evidence.status)
    }
}

internal fun awaitTrue(description: String, timeoutMs: Long = 5_000L, condition: () -> Boolean) {
    val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
    while (System.nanoTime() < deadline) {
        if (condition()) return
        Thread.sleep(5)
    }
    if (!condition()) throw AssertionError("Timed out waiting for: $description")
}
