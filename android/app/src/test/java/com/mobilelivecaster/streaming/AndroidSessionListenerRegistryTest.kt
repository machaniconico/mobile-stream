package com.mobilelivecaster.streaming

import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test

class AndroidSessionListenerRegistryTest {
    @Test
    fun `failing broadcast listener is removed without interrupting healthy listeners`() {
        val registry = AndroidSessionListenerRegistry<(Int) -> Unit>()
        val healthyValues = mutableListOf<Int>()
        val failingValues = mutableListOf<Int>()
        val healthy: (Int) -> Unit = { value -> healthyValues += value }
        val failing: (Int) -> Unit = { value ->
            failingValues += value
            if (value == 1) throw AssertionError("listener failed")
        }

        add(registry, healthy, snapshot = 0)
        add(registry, failing, snapshot = 0)

        dispatch(registry, snapshot = 1)
        dispatch(registry, snapshot = 2)

        assertEquals(listOf(0, 1, 2), healthyValues)
        assertEquals(listOf(0, 1), failingValues)
    }

    @Test
    fun `failing initial notification excludes only that registration`() {
        val registry = AndroidSessionListenerRegistry<(Int) -> Unit>()
        val invocationCount = AtomicInteger(0)
        val failing: (Int) -> Unit = {
            invocationCount.incrementAndGet()
            throw AssertionError("initial listener failed")
        }

        add(registry, failing, snapshot = 0)
        dispatch(registry, snapshot = 1)

        assertEquals(1, invocationCount.get())
    }

    @Test
    fun `snapshot factory failures propagate without excluding the listener`() {
        val registry = AndroidSessionListenerRegistry<(Int) -> Unit>()
        val values = mutableListOf<Int>()
        val listener: (Int) -> Unit = { value -> values += value }
        val initialFailure = AssertionError("initial snapshot failed")

        val thrownInitialFailure = assertThrows(AssertionError::class.java) {
            registry.add(
                listener = listener,
                snapshotFactory = { throw initialFailure },
                notify = { registeredListener, snapshot -> registeredListener(snapshot) }
            )
        }
        assertSame(initialFailure, thrownInitialFailure)

        val dispatchFailure = AssertionError("snapshot copy failed")
        val thrownDispatchFailure = assertThrows(AssertionError::class.java) {
            registry.dispatch<Int>(
                snapshotFactory = { throw dispatchFailure },
                notify = { registeredListener, snapshot -> registeredListener(snapshot) }
            )
        }
        assertSame(dispatchFailure, thrownDispatchFailure)

        dispatch(registry, snapshot = 2)
        assertEquals(listOf(2), values)
    }

    @Test
    fun `remove during dispatch prevents a stale notification`() {
        val registry = AndroidSessionListenerRegistry<(Int) -> Unit>()
        val invocationCount = AtomicInteger(0)
        val listener: (Int) -> Unit = { invocationCount.incrementAndGet() }
        val snapshotStarted = CountDownLatch(1)
        val allowSnapshot = CountDownLatch(1)
        val executor = Executors.newSingleThreadExecutor()

        add(registry, listener, snapshot = 0)

        try {
            val dispatch = executor.submit {
                registry.dispatch(
                    snapshotFactory = {
                        snapshotStarted.countDown()
                        check(allowSnapshot.await(2, TimeUnit.SECONDS))
                        1
                    },
                    notify = { registeredListener, snapshot -> registeredListener(snapshot) }
                )
            }

            assertTrue(snapshotStarted.await(2, TimeUnit.SECONDS))
            registry.remove(listener)
            allowSnapshot.countDown()
            dispatch.get(2, TimeUnit.SECONDS)

            assertEquals(1, invocationCount.get())
        } finally {
            allowSnapshot.countDown()
            executor.shutdownNow()
        }
    }

    @Test
    fun `remove waits for an in-flight notification and prevents later delivery`() {
        val registry = AndroidSessionListenerRegistry<(Int) -> Unit>()
        val values = CopyOnWriteArrayList<Int>()
        val notificationStarted = CountDownLatch(1)
        val allowNotification = CountDownLatch(1)
        val removalStarted = CountDownLatch(1)
        val executor = Executors.newFixedThreadPool(2)
        val listener: (Int) -> Unit = { value ->
            values += value
            if (value == 1) {
                notificationStarted.countDown()
                check(allowNotification.await(2, TimeUnit.SECONDS))
            }
        }

        add(registry, listener, snapshot = 0)

        try {
            val dispatch = executor.submit { dispatch(registry, snapshot = 1) }
            assertTrue(notificationStarted.await(2, TimeUnit.SECONDS))
            val removal = executor.submit {
                removalStarted.countDown()
                registry.remove(listener)
            }
            assertTrue(removalStarted.await(2, TimeUnit.SECONDS))
            assertFalse(removal.isDone)

            allowNotification.countDown()
            dispatch.get(2, TimeUnit.SECONDS)
            removal.get(2, TimeUnit.SECONDS)

            dispatch(registry, snapshot = 2)
            assertEquals(listOf(0, 1), values)
        } finally {
            allowNotification.countDown()
            executor.shutdownNow()
        }
    }

    @Test
    fun `stale failure cannot remove a re-added listener`() {
        val registry = AndroidSessionListenerRegistry<(Int) -> Unit>()
        val values = CopyOnWriteArrayList<Int>()
        val staleNotificationStarted = CountDownLatch(1)
        val allowStaleFailure = CountDownLatch(1)
        val executor = Executors.newFixedThreadPool(2)
        val listener: (Int) -> Unit = { value ->
            if (value == 1) {
                staleNotificationStarted.countDown()
                check(allowStaleFailure.await(2, TimeUnit.SECONDS))
                throw AssertionError("stale listener failure")
            }
            values += value
        }

        add(registry, listener, snapshot = 0)

        try {
            val staleDispatch = executor.submit { dispatch(registry, snapshot = 1) }
            assertTrue(staleNotificationStarted.await(2, TimeUnit.SECONDS))

            val replacement = executor.submit {
                registry.remove(listener)
                add(registry, listener, snapshot = 2)
            }
            assertFalse(replacement.isDone)
            allowStaleFailure.countDown()
            staleDispatch.get(2, TimeUnit.SECONDS)
            replacement.get(2, TimeUnit.SECONDS)

            dispatch(registry, snapshot = 3)
            assertEquals(listOf(0, 2, 3), values)
        } finally {
            allowStaleFailure.countDown()
            executor.shutdownNow()
        }
    }

    @Test
    fun `concurrent add remove and dispatch remains usable`() {
        val registry = AndroidSessionListenerRegistry<StressListener>()
        val listeners = List(32) { index -> StressListener(index) }
        val sequence = AtomicInteger(0)
        val workerCount = 8
        val executor = Executors.newFixedThreadPool(workerCount)
        val start = CountDownLatch(1)

        try {
            val futures = List(workerCount) { worker ->
                executor.submit {
                    check(start.await(2, TimeUnit.SECONDS))
                    repeat(1_000) { iteration ->
                        val listener = listeners[(worker * 7 + iteration) % listeners.size]
                        when ((worker + iteration) % 3) {
                            0 -> registry.add(
                                listener = listener,
                                snapshotFactory = { sequence.incrementAndGet() },
                                notify = StressListener::notify
                            )
                            1 -> registry.remove(listener)
                            else -> registry.dispatch(
                                snapshotFactory = { sequence.incrementAndGet() },
                                notify = StressListener::notify
                            )
                        }
                    }
                }
            }

            start.countDown()
            futures.forEach { future -> future.get(15, TimeUnit.SECONDS) }

            val sentinel = StressListener(id = Int.MAX_VALUE, canFail = false)
            registry.add(sentinel, { -1 }, StressListener::notify)
            registry.dispatch({ -2 }, StressListener::notify)
            assertEquals(2, sentinel.invocationCount.get())
        } finally {
            start.countDown()
            executor.shutdownNow()
        }
    }

    private fun add(
        registry: AndroidSessionListenerRegistry<(Int) -> Unit>,
        listener: (Int) -> Unit,
        snapshot: Int
    ) {
        registry.add(
            listener = listener,
            snapshotFactory = { snapshot },
            notify = { registeredListener, value -> registeredListener(value) }
        )
    }

    private fun dispatch(registry: AndroidSessionListenerRegistry<(Int) -> Unit>, snapshot: Int) {
        registry.dispatch(
            snapshotFactory = { snapshot },
            notify = { listener, value -> listener(value) }
        )
    }

    private class StressListener(
        private val id: Int,
        private val canFail: Boolean = true
    ) {
        val invocationCount = AtomicInteger(0)

        fun notify(snapshot: Int) {
            invocationCount.incrementAndGet()
            if (canFail && (snapshot + id) % 97 == 0) {
                throw AssertionError("stress listener failed")
            }
        }
    }
}
