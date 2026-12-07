package com.mobilelivecaster.streaming

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidPublisherLifecycleGenerationGateTest {
    @Test
    fun `stop during configure rejects the delayed completion`() {
        val gate = AndroidPublisherLifecycleGenerationGate()
        val generation = gate.activate()
        val configureCanComplete = CountDownLatch(1)
        val completionAccepted = AtomicBoolean(true)
        val configuredCommitRan = AtomicBoolean(false)

        assertTrue(gate.tryBeginConfigure(generation))
        val worker = Thread {
            check(configureCanComplete.await(1L, TimeUnit.SECONDS))
            completionAccepted.set(
                gate.tryCompleteConfigure(generation) {
                    configuredCommitRan.set(true)
                }
            )
        }.apply { start() }

        gate.invalidate()
        configureCanComplete.countDown()
        worker.join(1_000L)

        assertFalse(worker.isAlive)
        assertFalse(completionAccepted.get())
        assertFalse(configuredCommitRan.get())
        assertFalse(gate.isConfigured())
    }

    @Test
    fun `send from an invalidated generation is rejected`() {
        val gate = AndroidPublisherLifecycleGenerationGate()
        val generation = gate.activate()

        assertTrue(gate.tryBeginConfigure(generation))
        assertTrue(gate.tryCompleteConfigure(generation))
        assertTrue(gate.allowsSend(generation))

        gate.invalidate()

        assertFalse(gate.allowsSend(generation))
    }
}

class AndroidPublisherDisconnectCoordinatorTest {
    @Test
    fun `concurrent disconnect callers share one physical teardown`() {
        val coordinator = AndroidPublisherDisconnectCoordinator(waitTimeoutMillis = 1_000L)
        val physicalDisconnectEntered = CountDownLatch(1)
        val releasePhysicalDisconnect = CountDownLatch(1)
        val secondCallerStarted = CountDownLatch(1)
        val physicalDisconnectCalls = AtomicInteger(0)
        val firstFailure = AtomicReference<Throwable?>(null)
        val secondFailure = AtomicReference<Throwable?>(null)

        val first = Thread {
            try {
                coordinator.disconnectAndAwait {
                    physicalDisconnectCalls.incrementAndGet()
                    physicalDisconnectEntered.countDown()
                    check(releasePhysicalDisconnect.await(1L, TimeUnit.SECONDS))
                }
            } catch (error: Throwable) {
                firstFailure.set(error)
            }
        }.apply { start() }
        assertTrue(physicalDisconnectEntered.await(1L, TimeUnit.SECONDS))

        val second = Thread {
            secondCallerStarted.countDown()
            try {
                coordinator.disconnectAndAwait {
                    physicalDisconnectCalls.incrementAndGet()
                }
            } catch (error: Throwable) {
                secondFailure.set(error)
            }
        }.apply { start() }
        assertTrue(secondCallerStarted.await(1L, TimeUnit.SECONDS))
        Thread.sleep(50L)

        assertTrue(second.isAlive)
        assertEquals(1, physicalDisconnectCalls.get())
        releasePhysicalDisconnect.countDown()
        first.join(1_000L)
        second.join(1_000L)

        assertFalse(first.isAlive)
        assertFalse(second.isAlive)
        assertNull(firstFailure.get())
        assertNull(secondFailure.get())
        assertEquals(1, physicalDisconnectCalls.get())
    }

    @Test
    fun `completed failed disconnect can be retried by the next caller`() {
        val coordinator = AndroidPublisherDisconnectCoordinator(waitTimeoutMillis = 1_000L)
        val physicalDisconnectCalls = AtomicInteger(0)

        try {
            coordinator.disconnectAndAwait {
                physicalDisconnectCalls.incrementAndGet()
                throw IllegalStateException("first attempt failed")
            }
        } catch (_: IllegalStateException) {
            // The next caller must be able to own a fresh physical attempt.
        }
        coordinator.disconnectAndAwait {
            physicalDisconnectCalls.incrementAndGet()
        }

        assertEquals(2, physicalDisconnectCalls.get())
    }

    @Test
    fun `timeout keeps uncertain physical disconnect terminal`() {
        val coordinator = AndroidPublisherDisconnectCoordinator(waitTimeoutMillis = 1_000L)
        val physicalDisconnectCalls = AtomicInteger(0)
        val detachedPhysicalWorkerExited = CountDownLatch(1)
        val releaseDetachedPhysicalWorker = CountDownLatch(1)

        try {
            assertThrows(AndroidNativeOwnerTimeoutException::class.java) {
                coordinator.disconnectAndAwait {
                    physicalDisconnectCalls.incrementAndGet()
                    Thread {
                        releaseDetachedPhysicalWorker.await(1L, TimeUnit.SECONDS)
                        detachedPhysicalWorkerExited.countDown()
                    }.start()
                    throw AndroidNativeOwnerTimeoutException("physical completion unknown")
                }
            }

            val repeatedFailure = assertThrows(AndroidNativeOwnerTimeoutException::class.java) {
                coordinator.disconnectAndAwait {
                    physicalDisconnectCalls.incrementAndGet()
                }
            }

            assertEquals("physical completion unknown", repeatedFailure.message)
            assertEquals(1, physicalDisconnectCalls.get())
        } finally {
            releaseDetachedPhysicalWorker.countDown()
            assertTrue(detachedPhysicalWorkerExited.await(1L, TimeUnit.SECONDS))
        }
    }

    @Test
    fun `interruption keeps uncertain physical disconnect terminal`() {
        val coordinator = AndroidPublisherDisconnectCoordinator(waitTimeoutMillis = 1_000L)
        val physicalDisconnectCalls = AtomicInteger(0)
        val uncertainFailure = InterruptedException("physical completion unknown")

        val firstFailure = assertThrows(InterruptedException::class.java) {
            coordinator.disconnectAndAwait {
                physicalDisconnectCalls.incrementAndGet()
                throw uncertainFailure
            }
        }
        val repeatedFailure = assertThrows(InterruptedException::class.java) {
            coordinator.disconnectAndAwait {
                physicalDisconnectCalls.incrementAndGet()
            }
        }

        assertTrue(firstFailure === uncertainFailure)
        assertTrue(repeatedFailure === uncertainFailure)
        assertEquals(1, physicalDisconnectCalls.get())
    }
}
