package com.mobilelivecaster.streaming

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Test double for [Live2DRenderBackendFactory] with F=String. Records every backend call with
 * the thread it ran on, can hold a render on a latch, can throw for a given pose, and tracks the
 * maximum number of concurrent renders. Frames are "$modelJsonUri|$poseJson".
 */
internal class RecordingLive2DBackendFactory(
    override val backendName: String = "recording-test-backend"
) : Live2DRenderBackendFactory<String> {
    data class Event(val name: String, val thread: Thread)

    class Gate {
        private val entered = CountDownLatch(1)
        private val opened = CountDownLatch(1)

        fun awaitEntered(timeoutMs: Long = 5_000L): Boolean = entered.await(timeoutMs, TimeUnit.MILLISECONDS)

        fun open() = opened.countDown()

        internal fun enterAndWait() {
            entered.countDown()
            opened.await(10, TimeUnit.SECONDS)
        }
    }

    @Volatile var visiblePixelCount: Long = 98304L
    @Volatile var appliedParameterCount: Int = 2
    @Volatile var createFailure: Throwable? = null

    private val eventLog = mutableListOf<Event>()
    private val gates = HashMap<String, Gate>()
    private val renderFailures = HashMap<String, Throwable>()
    private val createCounter = AtomicInteger(0)
    private val destroyCounter = AtomicInteger(0)
    private val concurrentRenders = AtomicInteger(0)
    private val maxConcurrentRenderCounter = AtomicInteger(0)
    private val renderedPoseLog = mutableListOf<String>()

    val createCount: Int get() = createCounter.get()
    val destroyCount: Int get() = destroyCounter.get()
    val maxConcurrentRenders: Int get() = maxConcurrentRenderCounter.get()
    val renderCount: Int get() = synchronized(eventLog) { renderedPoseLog.size }
    val renderedPoses: List<String> get() = synchronized(eventLog) { renderedPoseLog.toList() }
    val events: List<Event> get() = synchronized(eventLog) { eventLog.toList() }
    val eventNames: List<String> get() = events.map { it.name }

    /** Holds every render whose pose equals [pose] until [Gate.open] is called. */
    fun blockOn(pose: String): Gate = Gate().also { synchronized(eventLog) { gates[pose] = it } }

    /** Makes every render of [pose] throw [error]. */
    fun failOn(pose: String, error: Throwable) {
        synchronized(eventLog) { renderFailures[pose] = error }
    }

    private fun record(name: String) {
        synchronized(eventLog) { eventLog.add(Event(name, Thread.currentThread())) }
    }

    override fun create(): Live2DRenderBackend<String> {
        val index = createCounter.incrementAndGet()
        record("create#$index")
        createFailure?.let { throw it }
        return object : Live2DRenderBackend<String> {
            override fun render(request: Live2DRenderRequest): Live2DRenderOutcome<String> {
                record("renderEnter#$index(${request.poseJson})")
                synchronized(eventLog) { renderedPoseLog.add(request.poseJson) }
                val now = concurrentRenders.incrementAndGet()
                maxConcurrentRenderCounter.updateAndGet { maxOf(it, now) }
                try {
                    val gate = synchronized(eventLog) { gates[request.poseJson] }
                    gate?.enterAndWait()
                    val failure = synchronized(eventLog) { renderFailures[request.poseJson] }
                    if (failure != null) throw failure
                    return Live2DRenderOutcome(
                        frame = "${request.modelJsonUri}|${request.poseJson}",
                        visiblePixelCount = visiblePixelCount,
                        appliedParameterCount = appliedParameterCount
                    )
                } finally {
                    concurrentRenders.decrementAndGet()
                    record("renderExit#$index")
                }
            }

            override fun destroy() {
                destroyCounter.incrementAndGet()
                record("destroy#$index")
            }
        }
    }
}
