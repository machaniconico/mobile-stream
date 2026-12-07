package com.mobilelivecaster.streaming

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaProjectionServiceCommandBusTest {
    @Test
    fun `dispatch fails without a registered service`() {
        val request = request(AndroidMediaProjectionControlCommand.RECONNECT_STREAM)

        assertFalse(AndroidMediaProjectionServiceCommandBus.dispatch(request))
        assertFalse(request.isSettled())
    }

    @Test
    fun `completion settles exactly once`() {
        var completionCount = 0
        var rejectionCount = 0
        val token = AndroidMediaProjectionServiceCommandBus.register { _, command ->
            assertTrue(command.complete())
            assertFalse(command.complete())
            assertFalse(command.reject("late", "late"))
        }
        try {
            assertTrue(
                AndroidMediaProjectionServiceCommandBus.dispatch(
                    request(
                        AndroidMediaProjectionControlCommand.UPDATE_SCENE,
                        onComplete = { completionCount += 1 },
                        onRejected = { _, _ -> rejectionCount += 1 }
                    )
                )
            )
            assertEquals(1, completionCount)
            assertEquals(0, rejectionCount)
        } finally {
            AndroidMediaProjectionServiceCommandBus.unregister(token)
        }
    }

    @Test
    fun `handler return keeps request pending until service destruction`() {
        var rejectionCode = ""
        val token = AndroidMediaProjectionServiceCommandBus.register { _, _ -> Unit }
        val pending = request(
            AndroidMediaProjectionControlCommand.RECONNECT_STREAM,
            onRejected = { code, _ -> rejectionCode = code }
        )

        assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(pending))
        assertFalse(pending.isSettled())
        AndroidMediaProjectionServiceCommandBus.unregister(token)

        assertTrue(pending.isSettled())
        assertEquals("service_unavailable", rejectionCode)
    }

    @Test
    fun `new quality request supersedes the exact older request once`() {
        var firstRejectionCount = 0
        var firstRejectionCode = ""
        val token = AndroidMediaProjectionServiceCommandBus.register { _, _ -> Unit }
        val first = request(
            AndroidMediaProjectionControlCommand.UPDATE_QUALITY,
            qualityUpdate = qualityTarget(updateGeneration = 1L),
            onRejected = { code, _ ->
                firstRejectionCount += 1
                firstRejectionCode = code
            }
        )
        val second = request(
            AndroidMediaProjectionControlCommand.UPDATE_QUALITY,
            qualityUpdate = qualityTarget(updateGeneration = 2L)
        )
        try {
            assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(first))
            assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(second))

            assertEquals(1, firstRejectionCount)
            assertEquals("quality_update_superseded", firstRejectionCode)
            assertFalse(first.complete())
            assertFalse(second.isSettled())
        } finally {
            AndroidMediaProjectionServiceCommandBus.unregister(token)
        }
        assertEquals(1, firstRejectionCount)
    }

    @Test
    fun `new scene request supersedes the exact older request once`() {
        var firstRejectionCount = 0
        var firstRejectionCode = ""
        val deliveredTargets = mutableListOf<AndroidLiveSceneUpdateTarget>()
        val token = AndroidMediaProjectionServiceCommandBus.register { _, command ->
            command.sceneUpdate?.let(deliveredTargets::add)
        }
        val firstTarget = sceneTarget(updateGeneration = 1L, renderGraphJson = "[{\"id\":\"first\"}]")
        val secondTarget = sceneTarget(updateGeneration = 2L, renderGraphJson = "[{\"id\":\"second\"}]")
        val first = request(
            AndroidMediaProjectionControlCommand.UPDATE_SCENE,
            sceneUpdate = firstTarget,
            onRejected = { code, _ ->
                firstRejectionCount += 1
                firstRejectionCode = code
            }
        )
        val second = request(
            AndroidMediaProjectionControlCommand.UPDATE_SCENE,
            sceneUpdate = secondTarget
        )
        try {
            assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(first))
            assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(second))

            assertEquals(listOf(firstTarget, secondTarget), deliveredTargets)
            assertEquals(1, firstRejectionCount)
            assertEquals("scene_update_superseded", firstRejectionCode)
            assertFalse(first.complete())
            assertFalse(second.isSettled())
        } finally {
            AndroidMediaProjectionServiceCommandBus.unregister(token)
        }
        assertEquals(1, firstRejectionCount)
    }

    @Test
    fun `timeout rejects once and late completion cannot settle`() {
        val rejected = CountDownLatch(1)
        var rejectionCount = 0
        var rejectionCode = ""
        val token = AndroidMediaProjectionServiceCommandBus.register { _, _ -> Unit }
        val request = request(
            AndroidMediaProjectionControlCommand.UPDATE_QUALITY,
            qualityUpdate = qualityTarget(updateGeneration = 1L),
            timeoutMillis = 25L,
            onRejected = { code, _ ->
                rejectionCount += 1
                rejectionCode = code
                rejected.countDown()
            }
        )
        try {
            assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(request))
            assertTrue(rejected.await(1, TimeUnit.SECONDS))
            assertEquals("quality_update_timeout", rejectionCode)
            assertFalse(request.complete())
            assertFalse(request.claimServiceDelivery())
        } finally {
            AndroidMediaProjectionServiceCommandBus.unregister(token)
        }
        assertEquals(1, rejectionCount)
    }

    @Test
    fun `scene timeout rejects once and prevents late commit`() {
        val rejected = CountDownLatch(1)
        var rejectionCount = 0
        var rejectionCode = ""
        var committed = false
        val token = AndroidMediaProjectionServiceCommandBus.register { _, _ -> Unit }
        val request = request(
            AndroidMediaProjectionControlCommand.UPDATE_SCENE,
            sceneUpdate = sceneTarget(updateGeneration = 1L),
            timeoutMillis = 25L,
            onRejected = { code, _ ->
                rejectionCount += 1
                rejectionCode = code
                rejected.countDown()
            }
        )
        try {
            assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(request))
            assertTrue(rejected.await(1, TimeUnit.SECONDS))
            assertEquals("scene_update_timeout", rejectionCode)
            assertFalse(request.completeIf {
                committed = true
                true
            })
            assertFalse(committed)
        } finally {
            AndroidMediaProjectionServiceCommandBus.unregister(token)
        }
        assertEquals(1, rejectionCount)
    }

    @Test
    fun `successful commit runs telemetry before completion after settlement is claimed`() {
        val events = mutableListOf<String>()
        val rejectionCount = AtomicInteger()
        val request = request(
            AndroidMediaProjectionControlCommand.UPDATE_QUALITY,
            qualityUpdate = qualityTarget(updateGeneration = 1L),
            timeoutMillis = 25L,
            onComplete = { events += "completion" },
            onRejected = { _, _ -> rejectionCount.incrementAndGet() }
        )
        request.startTimeout()

        assertTrue(
            request.completeIf(
                commit = {
                    events += "commit"
                    true
                },
                afterCommit = {
                    assertTrue(request.isSettled())
                    assertFalse(request.reject("late", "late"))
                    Thread.sleep(75L)
                    assertEquals(0, rejectionCount.get())
                    events += "telemetry"
                }
            )
        )

        assertEquals(listOf("commit", "telemetry", "completion"), events)
        assertEquals(0, rejectionCount.get())
    }

    @Test
    fun `after commit failures reject once and rethrow exceptions and errors`() {
        listOf<Throwable>(
            IllegalStateException("telemetry exception"),
            AssertionError("telemetry error")
        ).forEach { failure ->
            var completionCount = 0
            var rejectionCount = 0
            var rejectionCode = ""
            val outcomes = mutableListOf<AndroidMediaProjectionControlSettlement>()
            val request = request(
                AndroidMediaProjectionControlCommand.UPDATE_SCENE,
                onComplete = { completionCount += 1 },
                onRejected = { code, _ ->
                    rejectionCount += 1
                    rejectionCode = code
                }
            )
            assertTrue(request.attachOutcomeListener(outcomes::add))

            val thrown = try {
                request.completeIf(
                    commit = { true },
                    afterCommit = { throw failure }
                )
                null
            } catch (error: Throwable) {
                error
            }

            assertSame(failure, thrown)
            assertTrue(request.isSettled())
            assertEquals(0, completionCount)
            assertEquals(1, rejectionCount)
            assertEquals("scene_update_state_refresh_failed", rejectionCode)
            assertEquals(
                listOf(
                    AndroidMediaProjectionControlSettlement(
                        completed = false,
                        code = "scene_update_state_refresh_failed",
                        message = "Android applied the scene but could not refresh the native composition state"
                    )
                ),
                outcomes
            )
            assertFalse(request.complete())
            assertFalse(request.reject("late", "late"))
            assertEquals(0, completionCount)
            assertEquals(1, rejectionCount)
        }
    }

    @Test
    fun `failed commit skips telemetry and completion`() {
        val events = mutableListOf<String>()
        val request = request(
            AndroidMediaProjectionControlCommand.RECONNECT_STREAM,
            onComplete = { events += "completion" }
        )

        assertFalse(
            request.completeIf(
                commit = {
                    events += "commit"
                    false
                },
                afterCommit = { events += "telemetry" }
            )
        )

        assertEquals(listOf("commit"), events)
        assertFalse(request.isSettled())
    }

    @Test
    fun `timed out stop remains deliverable to the service exactly once`() {
        val rejected = CountDownLatch(1)
        var rejectionCode = ""
        val token = AndroidMediaProjectionServiceCommandBus.register { _, _ -> Unit }
        val request = request(
            AndroidMediaProjectionControlCommand.STOP_STREAM,
            timeoutMillis = 25L,
            onRejected = { code, _ ->
                rejectionCode = code
                rejected.countDown()
            }
        )
        try {
            assertTrue(AndroidMediaProjectionServiceCommandBus.dispatch(request))
            assertTrue(rejected.await(1, TimeUnit.SECONDS))
            assertEquals("service_command_timeout", rejectionCode)
            assertTrue(request.isSettled())
            assertTrue(request.claimServiceDelivery())
            assertFalse(request.claimServiceDelivery())
            assertFalse(request.complete())
        } finally {
            AndroidMediaProjectionServiceCommandBus.unregister(token)
        }
    }

    @Test
    fun `outcome listener observes exact rejection before promise callback`() {
        val events = mutableListOf<String>()
        val token = AndroidMediaProjectionServiceCommandBus.register { _, command ->
            assertTrue(command.attachOutcomeListener { outcome ->
                events += "outcome:${outcome.completed}:${outcome.code}"
            })
            command.reject("quality_update_failed", "encoder rejected target")
        }
        try {
            assertTrue(
                AndroidMediaProjectionServiceCommandBus.dispatch(
                    request(
                        AndroidMediaProjectionControlCommand.UPDATE_QUALITY,
                        qualityUpdate = qualityTarget(updateGeneration = 1L),
                        onRejected = { code, _ -> events += "promise:$code" }
                    )
                )
            )
        } finally {
            AndroidMediaProjectionServiceCommandBus.unregister(token)
        }

        assertEquals(
            listOf(
                "outcome:false:quality_update_failed",
                "promise:quality_update_failed"
            ),
            events
        )
    }

    private fun request(
        command: AndroidMediaProjectionControlCommand,
        qualityUpdate: AndroidLiveQualityUpdateTarget? = null,
        sceneUpdate: AndroidLiveSceneUpdateTarget? = null,
        timeoutMillis: Long = 1_000L,
        onComplete: () -> Unit = {},
        onRejected: (String, String) -> Unit = { _, _ -> }
    ): AndroidMediaProjectionControlRequest {
        val exactSceneUpdate = sceneUpdate ?: if (command == AndroidMediaProjectionControlCommand.UPDATE_SCENE) {
            sceneTarget(updateGeneration = 1L)
        } else {
            null
        }
        return AndroidMediaProjectionControlRequest(
            command = command,
            preparationGeneration = qualityUpdate?.preparationGeneration
                ?: exactSceneUpdate?.preparationGeneration
                ?: 1L,
            qualityUpdate = qualityUpdate,
            sceneUpdate = exactSceneUpdate,
            timeoutMillis = timeoutMillis,
            completion = onComplete,
            rejection = onRejected
        )
    }

    private fun qualityTarget(updateGeneration: Long): AndroidLiveQualityUpdateTarget =
        AndroidLiveQualityUpdateTarget(
            profile = profile(videoBitrate = 3_200_000),
            preparationGeneration = 1L,
            updateGeneration = updateGeneration
        )

    private fun sceneTarget(
        updateGeneration: Long,
        renderGraphJson: String = "[]"
    ): AndroidLiveSceneUpdateTarget = AndroidLiveSceneUpdateTarget(
        renderGraphJson = renderGraphJson,
        transitionJson = "",
        preparationGeneration = 1L,
        updateGeneration = updateGeneration
    )

    private fun profile(videoBitrate: Int): LiveCasterProfile = LiveCasterProfile(
        endpoint = "rtmps://example.test/live/key",
        streamKey = "key",
        androidPublisherMode = "mediacodec",
        width = 1280,
        height = 720,
        fps = 30,
        videoBitrate = videoBitrate,
        audioBitrate = 128_000,
        micEffects = MicEffectsProfile(),
        broadcastMixer = BroadcastMixerProfile()
    )
}
