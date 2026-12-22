package com.mobilelivecaster.streaming

import android.app.Application
import java.io.File
import java.nio.ByteBuffer
import java.util.IdentityHashMap
import java.util.concurrent.AbstractExecutorService
import java.util.concurrent.Callable
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Delayed
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class AndroidLayeredRigFrameCoordinatorTest {
    private lateinit var modelA: AndroidLayeredRigModel
    private lateinit var modelB: AndroidLayeredRigModel
    private val labels = IdentityHashMap<AndroidLayeredRigModel, String>()
    private val realExecutors = mutableListOf<ExecutorService>()

    private val bindingA = LayeredRigBinding("/pkg/a", null)
    private val bindingB = LayeredRigBinding("/pkg/b", null)

    @Before
    fun setUp() {
        // org.json is only available on the Robolectric test thread, so build both models up front.
        modelA = buildModel()
        modelB = buildModel()
        labels[modelA] = "a"
        labels[modelB] = "b"
    }

    @After
    fun tearDown() {
        realExecutors.forEach { it.shutdownNow() }
        realExecutors.clear()
    }

    // ---------------------------------------------------------------- H-1 .. H-4

    @Test
    fun firstSubmitLoadsThenPublishesFirstFrame() {
        val h = Harness()
        val source = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()

        assertEquals(listOf("/pkg/a"), h.loader.loadedPaths.toList())
        assertEquals(listOf(Triple(384, 384, 1L)), h.factory.createArgs.toList())
        assertEquals(1, h.factory.loadCount.get())
        assertEquals(1, h.factory.renderPoses.size)
        assertEquals(0.1f, h.factory.renderPoses.single().headYaw, 0.0001f)
        assertNotNull(source.latestFrame())
        val evidence = h.coordinator.evidence()
        assertEquals("ready", evidence.status)
        assertEquals("none", evidence.failureCode)
        assertTrue(evidence.modelLoaded)
        assertTrue(evidence.framePublished)
        assertEquals(1L, evidence.loadAttemptCount)
        assertEquals(1L, evidence.renderAttemptCount)
        assertEquals(1L, evidence.renderSuccessCount)
    }

    @Test
    fun usesDefaultLimitsOf384And66Ms() {
        val limits = AndroidLayeredRigFrameLimits()
        assertEquals(384, limits.width)
        assertEquals(384, limits.height)
        assertEquals(66L, limits.minRenderIntervalMs)
        assertEquals(3_000L, limits.failureRetryDelayMs)
    }

    @Test
    fun schedulesNextRenderNoSoonerThan66MsAfterPreviousStart() {
        val h = Harness()
        h.clock.set(1_000L)
        h.manual.clearDelays()
        h.coordinator.submit(bindingA, pose(1))
        assertEquals(listOf(0L), h.manual.delays.toList())
        h.manual.runAll() // first render starts at t=1000

        h.clock.set(1_010L)
        h.manual.clearDelays()
        h.coordinator.submit(bindingA, pose(2))
        assertEquals(listOf(56L), h.manual.delays.toList())
        assertTrue(h.manual.runNext()) // second render starts at t=1010
        assertEquals(listOf(56L, 66L), h.manual.delays.toList())

        h.clock.set(1_100L)
        h.manual.clearDelays()
        h.coordinator.submit(bindingA, pose(3))
        assertTrue(h.manual.delays.isEmpty()) // the existing delayed pass picks up the new pose
        assertTrue(h.manual.runNext())
        assertEquals(0.3f, h.factory.renderPoses.last().headYaw, 0f)
    }

    @Test
    fun doesNotApplyLive2DInterval() {
        val h = Harness()
        h.clock.set(1_000L)
        h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        h.clock.set(1_010L)
        h.coordinator.submit(bindingA, pose(2))
        assertTrue(h.manual.runNext())
        h.clock.set(1_011L)
        h.coordinator.submit(bindingA, pose(3))
        assertTrue(h.manual.runNext())
        h.clock.set(1_100L)
        h.coordinator.submit(bindingA, pose(4))
        assertTrue(h.manual.runNext())

        assertTrue("delays=${h.manual.delays}", h.manual.delays.isNotEmpty())
        assertTrue("delays=${h.manual.delays}", h.manual.delays.none { it >= 180L })
    }

    // ---------------------------------------------------------------- H-5 .. H-7

    @Test
    fun conflatesPosesToLatestOne() {
        val h = Harness(realExecutor())
        val gate = Gate()
        h.factory.onRender = { gate.block() }
        try {
            h.coordinator.submit(bindingA, pose(1))
            assertTrue("render entered", gate.entered.await(5, TimeUnit.SECONDS))
            for (k in 2..6) h.coordinator.submit(bindingA, pose(k))
        } finally {
            gate.release.countDown()
        }
        awaitTrue("second render") { h.factory.renderPoses.size >= 2 }
        Thread.sleep(300)

        assertEquals(0.1f, h.factory.renderPoses.first().headYaw, 0f)
        assertTrue(h.factory.renderPoses.drop(1).all { it.headYaw == 0.6f })
        assertEquals(4L, h.coordinator.evidence().coalescedPoseCount)
    }

    @Test
    fun submitAndLatestFrameDoNotBlockWhileWorkerIsBusy() {
        val h = Harness(realExecutor())
        val gate = Gate()
        h.factory.onRender = { gate.block() }
        try {
            val source = h.coordinator.submit(bindingA, pose(1))
            assertTrue("render entered", gate.entered.await(5, TimeUnit.SECONDS))
            callWithin(1_000L) {
                h.coordinator.submit(bindingA, pose(2))
                source.latestFrame()
                h.coordinator.modelFor(bindingA)
                h.coordinator.evidence()
                h.coordinator.release()
            }
        } finally {
            gate.release.countDown()
        }
    }

    @Test
    fun submitDoesNotBlockWhileLoaderIsBusy() {
        val h = Harness(realExecutor())
        val gate = Gate()
        h.loader.behavior = { _, _ -> gate.block() }
        try {
            val source = h.coordinator.submit(bindingA, pose(1))
            assertTrue("load entered", gate.entered.await(5, TimeUnit.SECONDS))
            callWithin(1_000L) {
                h.coordinator.submit(bindingA, pose(2))
                source.latestFrame()
                h.coordinator.modelFor(bindingA)
                h.coordinator.evidence()
                h.coordinator.release()
            }
        } finally {
            gate.release.countDown()
        }
    }

    // ---------------------------------------------------------------- H-8 .. H-15

    @Test
    fun discardsCompletionAfterRelease() {
        val h = Harness(realExecutor())
        val gate = Gate()
        h.factory.onRender = { gate.block() }
        val source = h.coordinator.submit(bindingA, pose(1))
        try {
            assertTrue("render entered", gate.entered.await(5, TimeUnit.SECONDS))
            awaitTrue("model load notification") { h.notifications.get() >= 1 }
            h.coordinator.release()
        } finally {
            gate.release.countDown()
        }
        val before = h.notifications.get()
        awaitTrue("stale frame discarded") { h.discarded.size >= 1 }
        Thread.sleep(200)

        assertNull(source.latestFrame())
        assertEquals(1, h.discarded.size)
        assertEquals(before, h.notifications.get())
    }

    @Test
    fun discardsCompletionAfterBindingChange() {
        val h = Harness(realExecutor())
        val gate = Gate()
        h.factory.onRender = { gate.block() }
        val oldSource = h.coordinator.submit(bindingA, pose(1))
        assertTrue("render entered", gate.entered.await(5, TimeUnit.SECONDS))
        val newSource = h.coordinator.submit(bindingB, pose(2))
        gate.release.countDown()
        awaitTrue("stale frame discarded") { h.coordinator.evidence().staleDiscardCount >= 1L }
        awaitTrue("new binding frame") { newSource.latestFrame() != null }

        assertNull(oldSource.latestFrame())
        assertEquals(1L, h.coordinator.evidence().staleDiscardCount)
        assertEquals(1, h.discarded.size)
        assertEquals("a", h.discarded.single().substringBefore('#'))
        assertTrue(h.loader.loadedPaths.contains("/pkg/b"))
        assertEquals("b", newSource.latestFrame()!!.substringBefore('#'))
        assertNull(oldSource.latestFrame())
    }

    @Test
    fun oldSourceStaysNullAfterReleaseAndResubmit() {
        val h = Harness()
        val first = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertNotNull(first.latestFrame())

        h.coordinator.release()
        val second = h.coordinator.submit(bindingA, pose(2))
        h.manual.runAll()

        assertNull(first.latestFrame())
        assertNotNull(second.latestFrame())
    }

    @Test
    fun staleWorkerQueuedBeforeReleaseDoesNothing() {
        val h = Harness()
        h.coordinator.submit(bindingA, pose(1)) // queued, not executed
        h.coordinator.release()
        val source = h.coordinator.submit(bindingB, pose(2))
        h.manual.runAll()

        assertEquals(listOf("/pkg/b"), h.loader.loadedPaths.toList())
        assertEquals(1, h.factory.createCount)
        assertEquals(1, h.factory.renderPoses.size)
        assertEquals(0.2f, h.factory.renderPoses.single().headYaw, 0.0001f)
        assertEquals("b", source.latestFrame()!!.substringBefore('#'))
    }

    @Test
    fun releaseDestroysBackendOnWorkerAndClearsFrame() {
        val h = Harness()
        val source = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertNotNull(source.latestFrame())

        h.coordinator.release()

        assertNull(source.latestFrame())
        assertEquals(0, h.factory.destroyCount.get())
        assertTrue(h.manual.pendingCount >= 1)
        h.manual.runAll()
        assertEquals(1, h.factory.destroyCount.get())
    }

    @Test
    fun releaseCancelsLoadInProgress() {
        val h = Harness()
        var cancelledAfterRelease = false
        h.loader.behavior = { _, isCancelled ->
            h.coordinator.release()
            cancelledAfterRelease = isCancelled()
            throw CancellationException("cancelled by release")
        }
        h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()

        assertTrue(cancelledAfterRelease)
        assertTrue(h.coordinator.evidence().status != "failed")
        assertEquals(0, h.factory.renderPoses.size)
        assertEquals(0, h.notifications.get())
    }

    @Test
    fun bindingChangeCancelsLoadInProgress() {
        val h = Harness()
        var fired = false
        var cancelledAfterChange = false
        h.loader.behavior = { directory, isCancelled ->
            if (directory.path == "/pkg/a" && !fired) {
                fired = true
                h.coordinator.submit(bindingB, pose(2))
                cancelledAfterChange = isCancelled()
            }
        }
        h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()

        assertTrue(cancelledAfterChange)
        assertTrue(h.loader.loadedPaths.contains("/pkg/b"))
        assertTrue(h.coordinator.evidence().status != "failed")
        assertSame(modelB, h.coordinator.modelFor(bindingB))
    }

    @Test
    fun neverDiscardsPublishedFrames() {
        val h = Harness()
        val source = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        for (k in 2..5) {
            h.clock.addAndGet(100L)
            h.coordinator.submit(bindingA, pose(k))
            assertTrue(h.manual.runNext())
        }
        assertEquals(5, h.factory.renderPoses.size)
        assertNotNull(source.latestFrame())

        h.coordinator.release()
        h.manual.runAll()

        assertEquals(0, h.discarded.size)
    }

    // ---------------------------------------------------------------- H-16 .. H-20

    @Test
    fun contractFailureHidesRigAndRecordsCode() {
        val h = Harness()
        h.loader.failure = LayeredRigLoadException("E_FS_SYMLINK")
        val source = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()

        val evidence = h.coordinator.evidence()
        assertEquals("failed", evidence.status)
        assertEquals("E_FS_SYMLINK", evidence.failureCode)
        assertFalse(evidence.modelLoaded)
        assertNull(source.latestFrame())
        assertNull(h.coordinator.modelFor(bindingA))
        assertEquals(0, h.factory.createCount)
    }

    @Test
    fun mapsUnexpectedLoaderExceptionToLoadIo() {
        val io = Harness()
        io.loader.failure = IllegalStateException("boom")
        io.coordinator.submit(bindingA, pose(1))
        io.manual.runAll()
        assertEquals("failed", io.coordinator.evidence().status)
        assertEquals("E_RIG_LOAD_IO", io.coordinator.evidence().failureCode)

        val memory = Harness()
        memory.loader.failure = OutOfMemoryError("boom")
        memory.coordinator.submit(bindingA, pose(1))
        memory.manual.runAll()
        assertEquals("failed", memory.coordinator.evidence().status)
        assertEquals("E_RIG_LOAD_MEMORY", memory.coordinator.evidence().failureCode)
    }

    @Test
    fun gpuFailureDestroysBackendAndRecordsCode() {
        assertGpuFailure(LayeredRigGpuException("E_RIG_GPU_UNSUPPORTED"), "E_RIG_GPU_UNSUPPORTED")
        assertGpuFailure(IllegalStateException("gl exploded"), "E_RIG_GPU_FAILED")
    }

    @Test
    fun sourceReplacementKeepsGpuLoadBackoff() {
        val h = Harness()
        h.factory.onLoad = {
            h.factory.onLoad = null
            h.coordinator.submit(bindingA, pose(2), "second")
            throw LayeredRigGpuException("E_RIG_GPU_FAILED")
        }
        h.coordinator.submit(bindingA, pose(1), "first")
        h.manual.runAll()

        assertEquals("failed", h.coordinator.evidence().status)
        assertEquals("E_RIG_GPU_FAILED", h.coordinator.evidence().failureCode)
        assertEquals(1, h.factory.createCount)
        assertEquals(1, h.factory.loadCount.get())
        assertEquals(1, h.factory.destroyCount.get())

        h.clock.addAndGet(2_999L)
        val second = h.coordinator.submit(bindingA, pose(2), "second")
        h.manual.runAll()
        assertEquals(1, h.factory.createCount)
        assertEquals(1, h.factory.loadCount.get())
        assertNull(second.latestFrame())

        h.clock.incrementAndGet()
        h.coordinator.submit(bindingA, pose(2), "second")
        h.manual.runAll()
        assertEquals(2, h.factory.createCount)
        assertEquals(2, h.factory.loadCount.get())
        assertEquals("ready", h.coordinator.evidence().status)
        assertNotNull(second.latestFrame())
    }

    @Test
    fun retriesOnlyAfterBackoff() {
        val h = Harness()
        val base = 10_000L
        h.clock.set(base)
        h.loader.failure = LayeredRigLoadException("E_FS_SYMLINK")
        h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertEquals("failed", h.coordinator.evidence().status)
        assertEquals(0, h.manual.pendingCount)

        h.clock.set(base + 2_999L)
        h.coordinator.submit(bindingA, pose(2))
        assertEquals(0, h.manual.pendingCount)

        h.clock.set(base + 3_000L)
        h.loader.failure = null
        val source = h.coordinator.submit(bindingA, pose(3))
        assertTrue(h.manual.pendingCount >= 1)
        assertEquals("loading", h.coordinator.evidence().status)

        h.manual.runAll()
        assertEquals("ready", h.coordinator.evidence().status)
        assertNotNull(source.latestFrame())
    }

    @Test
    fun sourceReplacementKeepsModelLoadBackoff() {
        val h = Harness()
        val base = 10_000L
        h.clock.set(base)
        h.loader.failure = LayeredRigLoadException("E_FS_SYMLINK")
        val first = h.coordinator.submit(bindingA, pose(1), "first")
        h.manual.runAll()

        val second = h.coordinator.submit(bindingA, pose(2), "second")
        assertEquals("failed", h.coordinator.evidence().status)
        assertEquals("E_FS_SYMLINK", h.coordinator.evidence().failureCode)
        assertEquals(0, h.manual.pendingCount)

        h.clock.set(base + 2_999L)
        h.coordinator.submit(bindingA, pose(3), "second")
        h.manual.runAll()
        assertEquals(1L, h.coordinator.evidence().loadAttemptCount)
        assertNull(second.latestFrame())

        h.clock.set(base + 3_000L)
        h.loader.failure = null
        val retryPose = pose(4)
        h.coordinator.submit(bindingA, retryPose, "second")
        h.manual.runAll()
        assertEquals(2L, h.coordinator.evidence().loadAttemptCount)
        assertEquals(listOf(retryPose), h.factory.renderPoses.toList())
        assertEquals(listOf(RigSway.zero), h.factory.renderSways.toList())
        assertNull(first.latestFrame())
        assertNotNull(second.latestFrame())
    }

    @Test
    fun retryCreatesNewBackendWithNextEglGeneration() {
        val h = Harness()
        h.clock.set(10_000L)
        h.factory.renderFailure = LayeredRigGpuException("E_RIG_GPU_FAILED")
        h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertEquals("failed", h.coordinator.evidence().status)
        assertEquals(listOf(Triple(384, 384, 1L)), h.factory.createArgs.toList())

        h.clock.addAndGet(3_000L)
        h.factory.renderFailure = null
        val source = h.coordinator.submit(bindingA, pose(2))
        h.manual.runAll()

        assertEquals(listOf(Triple(384, 384, 1L), Triple(384, 384, 2L)), h.factory.createArgs.toList())
        assertEquals(2L, h.coordinator.evidence().eglGeneration)
        assertEquals("ready", h.coordinator.evidence().status)
        assertNotNull(source.latestFrame())
    }

    // ---------------------------------------------------------------- H-21 .. H-24

    @Test
    fun discardsRenderWhenEglContextLostMidRender() {
        val h = Harness()
        h.factory.onRender = { h.coordinator.notifyEglContextLost() }
        val source = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()

        assertNull(source.latestFrame())
        assertEquals(1, h.discarded.size)
        val evidence = h.coordinator.evidence()
        assertEquals("failed", evidence.status)
        assertEquals("E_RIG_EGL_CONTEXT_LOST", evidence.failureCode)
        assertEquals(1, h.factory.destroyCount.get())
    }

    @Test
    fun eglGenerationSurvivesRelease() {
        val h = Harness()
        val first = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertNotNull(first.latestFrame())
        val before = h.coordinator.evidence()
        assertEquals(1L, before.eglGeneration)

        h.coordinator.release()
        assertEquals(1L, h.coordinator.evidence().eglGeneration)

        h.clock.addAndGet(100L)
        val second = h.coordinator.submit(bindingA, pose(2))
        h.manual.runAll()

        assertNotNull(second.latestFrame())
        val after = h.coordinator.evidence()
        assertEquals(2L, after.eglGeneration)
        assertTrue(after.generation > before.generation)
    }

    @Test
    fun modelForLoadsWithoutCreatingBackend() {
        val h = Harness()
        assertNull(h.coordinator.modelFor(bindingA))
        h.manual.runAll()
        assertSame(modelA, h.coordinator.modelFor(bindingA))
        assertEquals(0, h.factory.createCount)
        assertEquals(0, h.factory.renderPoses.size)
    }

    @Test
    fun modelForAndSubmitShareOneLoad() {
        val h = Harness()
        h.coordinator.modelFor(bindingA)
        h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()

        assertEquals(listOf("/pkg/a"), h.loader.loadedPaths.toList())
    }

    @Test
    fun modelForReusesLoadedModelForReplacementSource() {
        val h = Harness()
        assertNull(h.coordinator.modelFor(bindingA, "first"))
        h.manual.runAll()

        assertSame(modelA, h.coordinator.modelFor(bindingA, "second"))
        assertEquals("ready", h.coordinator.evidence().status)
        h.manual.runAll()

        assertEquals(listOf("/pkg/a"), h.loader.loadedPaths.toList())
        assertEquals(0, h.factory.createCount)
    }

    @Test
    fun sourceReplacementDuringLoadRendersOnlyTheNewSourceAtRest() {
        val h = Harness()
        val secondPose = pose(2)
        lateinit var second: LayeredRigFrameSource<String>
        var cancelled = true
        h.loader.behavior = { _, isCancelled ->
            second = h.coordinator.submit(bindingA, secondPose, "second")
            cancelled = isCancelled()
        }

        val first = h.coordinator.submit(bindingA, pose(1), "first")
        h.manual.runAll()

        assertFalse(cancelled)
        assertEquals(1L, h.coordinator.evidence().loadAttemptCount)
        assertEquals(listOf(secondPose), h.factory.renderPoses.toList())
        assertEquals(listOf(RigSway.zero), h.factory.renderSways.toList())
        assertNull(first.latestFrame())
        assertNotNull(second.latestFrame())
    }

    // ---------------------------------------------------------------- H-25 .. H-27

    @Test
    fun notifiesOnModelFirstFrameAndFailureOnly() {
        val modelOnly = Harness()
        modelOnly.coordinator.modelFor(bindingA)
        modelOnly.manual.runAll()
        assertEquals(1, modelOnly.notifications.get())

        val h = Harness()
        h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertEquals(2, h.notifications.get()) // model load + first frame

        for (k in 2..6) {
            h.clock.addAndGet(100L)
            h.coordinator.submit(bindingA, pose(k))
            assertTrue(h.manual.runNext())
        }
        assertEquals(6, h.factory.renderPoses.size)
        assertEquals(2, h.notifications.get())

        h.factory.renderFailure = IllegalStateException("gl exploded")
        h.clock.addAndGet(100L)
        h.coordinator.submit(bindingA, pose(7))
        h.manual.runAll()
        assertEquals("failed", h.coordinator.evidence().status)
        assertEquals(3, h.notifications.get())
    }

    @Test
    fun listenerExceptionDoesNotBreakWorker() {
        val h = Harness()
        h.coordinator.setFrameReadyListener { throw IllegalStateException("listener boom") }
        val source = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertNotNull(source.latestFrame())

        h.clock.addAndGet(100L)
        h.coordinator.submit(bindingA, pose(2))
        assertTrue(h.manual.runNext())

        assertEquals(2, h.factory.renderPoses.size)
        assertNotNull(source.latestFrame())
        assertEquals("ready", h.coordinator.evidence().status)
    }

    @Test
    fun drawsResidualSwayAtWorkerCadenceAndPublishesFinalZero() {
        val h = Harness()
        val source = h.coordinator.submit(bindingA, pose(0))
        h.manual.runAll()
        h.clock.addAndGet(66L)
        h.coordinator.submit(bindingA, pose(10))
        assertTrue(h.manual.runNext())
        assertTrue(h.factory.renderSways.last().isZero) // a pose change queues the impulse
        assertEquals(1, h.manual.pendingCount)

        h.clock.addAndGet(66L)
        val latest = AndroidLayeredRigPose(headYaw = 1f, eyeBlinkL = 0.9f)
        h.coordinator.submit(bindingA, latest)
        assertTrue(h.manual.runNext())
        assertSame(latest, h.factory.renderPoses.last())
        assertTrue(h.factory.renderSways.last().x < 0)
        repeat(30) {
            if (h.manual.pendingCount != 0) {
                h.clock.addAndGet(66L)
                assertTrue(h.manual.runNext())
            }
        }
        assertEquals(0, h.manual.pendingCount)
        assertEquals(RigSway.zero, h.factory.renderSways.last())
        assertFalse(h.factory.renderSways[h.factory.renderSways.lastIndex - 1].isZero)
        assertEquals("a#${h.factory.renderCount.get()}", source.latestFrame())
        assertTrue(h.manual.delays.none { it > 66L })
    }

    @Test
    fun replacesSourceDuringActiveSwayAndClearsPlaybackWhenSourceIsRemoved() {
        val h = Harness()
        val first = h.coordinator.submit(bindingA, pose(0), "first")
        h.manual.runAll()
        h.clock.addAndGet(66L)
        h.coordinator.submit(bindingA, pose(10), "first")
        assertTrue(h.manual.runNext())
        h.clock.addAndGet(66L)
        h.factory.onRender = {
            h.coordinator.submit(bindingA, pose(3), "second")
            h.factory.onRender = null
        }
        assertTrue(h.manual.runNext())
        assertFalse(h.factory.renderSways.last().isZero)
        assertNull(first.latestFrame())
        assertEquals(1L, h.coordinator.evidence().staleDiscardCount)

        h.clock.addAndGet(66L)
        h.manual.runAll()
        val second = h.coordinator.submit(bindingA, pose(3), "second")
        assertNotNull(second.latestFrame())
        assertEquals(RigSway.zero, h.factory.renderSways.last())
        h.coordinator.clearCanvasSource()
        assertNull(second.latestFrame())
        h.clock.addAndGet(66L)
        val restored = h.coordinator.submit(bindingA, pose(10), "second")
        h.manual.runAll()
        assertNotNull(restored.latestFrame())
        assertEquals(RigSway.zero, h.factory.renderSways.last())
    }

    @Test
    fun discardsActiveSwayOnEglLossAndRetriesAtRest() {
        val h = Harness()
        val source = h.coordinator.submit(bindingA, pose(0))
        h.manual.runAll()
        h.clock.addAndGet(66L)
        h.coordinator.submit(bindingA, pose(10))
        assertTrue(h.manual.runNext())
        h.clock.addAndGet(66L)
        assertTrue(h.manual.runNext())
        assertFalse(h.factory.renderSways.last().isZero)

        h.coordinator.notifyEglContextLost()
        h.manual.runAll()
        assertNull(source.latestFrame())
        assertEquals(1, h.factory.destroyCount.get())
        assertEquals(0, h.manual.pendingCount)

        h.clock.addAndGet(3_000L)
        h.coordinator.submit(bindingA, pose(-10))
        h.manual.runAll()
        assertEquals(2, h.factory.createCount)
        assertEquals(RigSway.zero, h.factory.renderSways.last())
        assertNotNull(source.latestFrame())
    }

    @Test
    fun listenerIsInvokedOutsideLock() {
        val h = Harness(realExecutor())
        val inListener = CountDownLatch(1)
        val proceed = CountDownLatch(1)
        val finished = CountDownLatch(1)
        h.coordinator.setFrameReadyListener {
            inListener.countDown()
            proceed.await(5, TimeUnit.SECONDS)
            h.coordinator.evidence()
            h.coordinator.submit(bindingA, pose(2))
            finished.countDown()
        }
        val source = h.coordinator.submit(bindingA, pose(1))
        try {
            assertTrue("listener entered", inListener.await(5, TimeUnit.SECONDS))
            // While the listener is still running, other threads must be able to use the coordinator.
            callWithin(2_000L) {
                h.coordinator.evidence()
                h.coordinator.submit(bindingA, pose(3))
                h.coordinator.modelFor(bindingA)
            }
        } finally {
            proceed.countDown()
        }
        assertTrue("listener finished", finished.await(5, TimeUnit.SECONDS))
        awaitTrue("frame published", 5_000L) { source.latestFrame() != null }
    }

    // ---------------------------------------------------------------- H-28

    @Test
    fun stressNeverPublishesStaleFrame() {
        val h = Harness(realExecutor(), AndroidLayeredRigFrameLimits(minRenderIntervalMs = 0L))
        val errors = ConcurrentLinkedQueue<String>()
        val observed = AtomicInteger()
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)

        val threads = (0 until 4).map { index ->
            Thread {
                try {
                    val recent = ArrayDeque<Pair<LayeredRigFrameSource<String>, String>>()
                    var lastReleaseSlot = -1L
                    var i = 0
                    while (System.nanoTime() < deadline) {
                        val useA = (System.nanoTime() / 5_000_000L) % 2L == 0L
                        val binding = if (useA) bindingA else bindingB
                        val label = if (useA) "a" else "b"
                        val source = h.coordinator.submit(binding, pose(i % 9 + 1))
                        recent.addLast(source to label)
                        if (recent.size > 32) recent.removeFirst()
                        for ((candidate, expected) in recent) {
                            val frame = candidate.latestFrame() ?: continue
                            observed.incrementAndGet()
                            val actual = frame.substringBefore('#')
                            if (actual != expected) errors.add("source for $expected returned frame $frame")
                        }
                        if (index == 0) {
                            val slot = System.nanoTime() / 25_000_000L
                            if (slot != lastReleaseSlot) {
                                lastReleaseSlot = slot
                                h.coordinator.release()
                            }
                        }
                        i++
                    }
                } catch (error: Throwable) {
                    errors.add("worker thread failed: $error")
                }
            }.apply { isDaemon = true; start() }
        }
        threads.forEach { it.join(15_000L) }
        assertTrue("stress threads did not finish", threads.none { it.isAlive })
        h.coordinator.release()

        assertTrue(errors.joinToString("\n"), errors.isEmpty())
        assertTrue("no frame was ever observed", observed.get() > 0)
    }

    // ---------------------------------------------------------------- helpers

    private fun assertGpuFailure(error: Throwable, expectedCode: String) {
        val h = Harness()
        val source = h.coordinator.submit(bindingA, pose(1))
        h.manual.runAll()
        assertNotNull(source.latestFrame())

        h.factory.renderFailure = error
        h.clock.addAndGet(100L)
        h.coordinator.submit(bindingA, pose(2))
        h.manual.runAll()

        val evidence = h.coordinator.evidence()
        assertEquals("failed", evidence.status)
        assertEquals(expectedCode, evidence.failureCode)
        assertEquals(1, h.factory.destroyCount.get())
        assertNull(source.latestFrame())
    }

    private fun pose(k: Int) = AndroidLayeredRigPose(headYaw = k / 10f)

    private fun realExecutor(): ScheduledExecutorService =
        Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "rig-coordinator-test-worker").apply { isDaemon = true }
        }.also { realExecutors.add(it) }

    private fun <T> callWithin(timeoutMs: Long, block: () -> T): T {
        val pool = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "rig-coordinator-test-caller").apply { isDaemon = true }
        }
        try {
            val future = pool.submit(Callable { block() })
            try {
                return future.get(timeoutMs, TimeUnit.MILLISECONDS)
            } catch (_: TimeoutException) {
                throw AssertionError("call did not return within ${timeoutMs}ms")
            }
        } finally {
            pool.shutdownNow()
        }
    }

    private inner class Harness(
        val executor: ScheduledExecutorService = ManualExecutor(),
        limits: AndroidLayeredRigFrameLimits = AndroidLayeredRigFrameLimits(),
    ) {
        val clock = AtomicLong(1_000_000L)
        val loader = FakeLoader(mapOf("/pkg/a" to modelA, "/pkg/b" to modelB))
        val factory = FakeBackendFactory { labels.getValue(it) }
        val discarded = CopyOnWriteArrayList<String>()
        val notifications = AtomicInteger()
        val coordinator = AndroidLayeredRigFrameCoordinator<String>(
            modelLoader = loader,
            backendFactory = factory,
            executor = executor,
            limits = limits,
            nowMs = { clock.get() },
            discardFrame = { discarded.add(it) },
        )
        val manual: ManualExecutor get() = executor as ManualExecutor

        init {
            coordinator.setFrameReadyListener { notifications.incrementAndGet() }
        }
    }

    private class Gate {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)

        fun block() {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
        }
    }

    private class FakeLoader(private val models: Map<String, AndroidLayeredRigModel>) : LayeredRigModelLoader {
        val loadedPaths = CopyOnWriteArrayList<String>()

        @Volatile
        var behavior: ((File, () -> Boolean) -> Unit)? = null

        @Volatile
        var failure: Throwable? = null

        override fun load(directory: File, isCancelled: () -> Boolean): AndroidLayeredRigModel {
            loadedPaths.add(directory.path)
            behavior?.invoke(directory, isCancelled)
            failure?.let { throw it }
            return models.getValue(directory.path)
        }
    }

    private class FakeBackendFactory(
        private val labelOf: (AndroidLayeredRigModel) -> String,
    ) : LayeredRigFrameBackendFactory<String> {
        val createArgs = CopyOnWriteArrayList<Triple<Int, Int, Long>>()
        val loadCount = AtomicInteger()
        val destroyCount = AtomicInteger()
        val renderCount = AtomicInteger()
        val renderPoses = CopyOnWriteArrayList<AndroidLayeredRigPose>()
        val renderSways = CopyOnWriteArrayList<RigSway>()

        @Volatile
        var onLoad: (() -> Unit)? = null

        @Volatile
        var onRender: ((AndroidLayeredRigPose) -> Unit)? = null

        @Volatile
        var renderFailure: Throwable? = null

        val createCount: Int get() = createArgs.size

        override fun create(width: Int, height: Int, eglGeneration: Long): LayeredRigFrameBackend<String> {
            createArgs.add(Triple(width, height, eglGeneration))
            return Backend()
        }

        private inner class Backend : LayeredRigFrameBackend<String> {
            @Volatile
            private var model: AndroidLayeredRigModel? = null

            override fun load(model: AndroidLayeredRigModel) {
                loadCount.incrementAndGet()
                onLoad?.invoke()
                this.model = model
            }

            override fun render(pose: AndroidLayeredRigPose, seconds: Double, sway: RigSway): String {
                renderPoses.add(pose)
                renderSways.add(sway)
                val sequence = renderCount.incrementAndGet()
                onRender?.invoke(pose)
                renderFailure?.let { throw it }
                val label = model?.let(labelOf) ?: "unloaded"
                return "$label#$sequence"
            }

            override fun destroy() {
                destroyCount.incrementAndGet()
            }
        }
    }

    private class ManualTask(val command: Runnable, val delayMs: Long) : ScheduledFuture<Any?> {
        @Volatile
        var cancelled = false

        @Volatile
        var done = false

        override fun getDelay(unit: TimeUnit): Long = unit.convert(delayMs, TimeUnit.MILLISECONDS)
        override fun compareTo(other: Delayed): Int =
            getDelay(TimeUnit.MILLISECONDS).compareTo(other.getDelay(TimeUnit.MILLISECONDS))

        override fun cancel(mayInterruptIfRunning: Boolean): Boolean {
            if (done) return false
            cancelled = true
            return true
        }

        override fun isCancelled(): Boolean = cancelled
        override fun isDone(): Boolean = done || cancelled
        override fun get(): Any? = null
        override fun get(timeout: Long, unit: TimeUnit): Any? = null
    }

    /** Records `(task, delayMs)` and runs tasks only when the test says so (FIFO, delays are virtual). */
    private class ManualExecutor : AbstractExecutorService(), ScheduledExecutorService {
        private val queue = ArrayDeque<ManualTask>()
        val delays = CopyOnWriteArrayList<Long>()

        @Volatile
        private var shutdown = false

        val pendingCount: Int get() = synchronized(queue) { queue.count { !it.cancelled } }

        fun clearDelays() = delays.clear()

        fun runNext(): Boolean {
            val task = synchronized(queue) {
                var next: ManualTask? = null
                while (queue.isNotEmpty()) {
                    val candidate = queue.removeFirst()
                    if (!candidate.cancelled) {
                        next = candidate
                        break
                    }
                }
                next
            } ?: return false
            try {
                task.command.run()
            } finally {
                task.done = true
            }
            return true
        }

        fun runAll(): Int {
            var count = 0
            while (runNext()) {
                count++
                check(count < 10_000) { "ManualExecutor did not drain; the coordinator is rescheduling itself" }
            }
            return count
        }

        private fun enqueue(command: Runnable, delayMs: Long): ManualTask {
            val task = ManualTask(command, delayMs)
            delays.add(delayMs)
            synchronized(queue) { queue.addLast(task) }
            return task
        }

        override fun execute(command: Runnable) {
            enqueue(command, 0L)
        }

        override fun schedule(command: Runnable, delay: Long, unit: TimeUnit): ScheduledFuture<*> =
            enqueue(command, unit.toMillis(delay))

        @Suppress("UNCHECKED_CAST")
        override fun <V> schedule(callable: Callable<V>, delay: Long, unit: TimeUnit): ScheduledFuture<V> =
            enqueue(Runnable { callable.call() }, unit.toMillis(delay)) as ScheduledFuture<V>

        override fun scheduleAtFixedRate(
            command: Runnable,
            initialDelay: Long,
            period: Long,
            unit: TimeUnit,
        ): ScheduledFuture<*> = enqueue(command, unit.toMillis(initialDelay))

        override fun scheduleWithFixedDelay(
            command: Runnable,
            initialDelay: Long,
            delay: Long,
            unit: TimeUnit,
        ): ScheduledFuture<*> = enqueue(command, unit.toMillis(initialDelay))

        override fun shutdown() {
            shutdown = true
        }

        override fun shutdownNow(): MutableList<Runnable> {
            shutdown = true
            return synchronized(queue) {
                val pending = queue.map { it.command }.toMutableList()
                queue.clear()
                pending
            }
        }

        override fun isShutdown(): Boolean = shutdown
        override fun isTerminated(): Boolean = shutdown && pendingCount == 0
        override fun awaitTermination(timeout: Long, unit: TimeUnit): Boolean = true
    }

    private fun buildModel(): AndroidLayeredRigModel {
        val ids = LAYERED_RIG_LAYER_IDS
        val layers = ids.joinToString(",") { id ->
            val side = when {
                id.endsWith("-L") -> "\"L\""
                id.endsWith("-R") -> "\"R\""
                else -> "null"
            }
            val source = if (side == "null") id else id.dropLast(2)
            """
            {"id":"$id","source":"$source","side":$side,"texture":"$id.png",
            "rect":{"x":96,"y":160,"width":2,"height":2},"headWeight":0.7,"depth":0.6,
            "vertices":[96,160,98,160,96,162,97,160.5],"triangles":[0,1,3,1,2,3,2,0,3]}
            """.trimIndent()
        }
        val order = ids.reversed().joinToString(",") { "\"$it\"" }
        val json = """
            {"schemaVersion":1,"width":768,"height":768,"anchors":{"face":[384,240],"neck":[384,400],
            "mouth":[384,324],"eyes":{"L":{"lashLine":[430,250],"lashDrop":10},
            "R":{"lashLine":[320,250],"lashDrop":5}}},"drawOrder":[$order],"layers":[$layers]}
        """.trimIndent()
        val textures = ids.associate { "$it.png" to pngHeader(2, 2) }
        return AndroidLayeredRigModel.load(json.toByteArray(), textures) { DecodedRigPng(2, 2, IntArray(4)) }
    }

    private fun pngHeader(width: Int, height: Int): ByteArray = ByteBuffer.allocate(33)
        .put(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10))
        .putInt(13).putInt(0x49484452).putInt(width).putInt(height).array()
}
