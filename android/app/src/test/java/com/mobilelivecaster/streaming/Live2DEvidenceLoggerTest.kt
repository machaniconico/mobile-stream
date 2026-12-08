package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Test

class Live2DEvidenceLoggerTest {
    private val ready = """{"rendererStatus":"ready","renderFailureCount":0}"""
    private val failed = """{"rendererStatus":"failed","renderFailureCount":1}"""
    private val logged = mutableListOf<String>()
    private var now = 0L
    private val scheduled = mutableMapOf<Runnable, Long>()
    private val logger = Live2DEvidenceLogger(
        nowMs = { now },
        schedule = { task, delay -> check(scheduled.put(task, now + delay) == null) },
        cancel = { scheduled.remove(it) },
        log = { logged.add(it) }
    )

    @Test
    fun logsFinalFailureAtTrailingEdgeWithoutAnotherSubmit() {
        logger.submit(ready)
        advanceTo(500)
        logger.submit(failed)

        advanceTo(999)
        assertEquals(listOf(ready), logged)
        advanceTo(1_000)
        assertEquals(listOf(ready, failed), logged)
    }

    @Test
    fun logsOnlyNewestSummaryInWindow() {
        logger.submit(ready)
        advanceTo(200)
        logger.submit("""{"rendererStatus":"loading"}""")
        advanceTo(400)
        logger.submit("""{"rendererStatus":"failed","renderFailureCount":2}""")
        advanceTo(900)
        logger.submit(failed)

        assertEquals(1, scheduled.size)
        advanceTo(1_000)
        assertEquals(listOf(ready, failed), logged)
    }

    @Test
    fun identicalSummaryDoesNotLogAndCancelsAnOutdatedPendingChange() {
        logger.submit(ready)
        logger.submit(ready)
        advanceTo(500)
        logger.submit(failed)
        advanceTo(750)
        logger.submit(ready)
        advanceTo(1_000)
        logger.submit(ready)

        assertEquals(listOf(ready), logged)
        assertEquals(0, scheduled.size)
    }

    @Test
    fun releaseFlushesPendingSummaryAndCancelsTrailingCallback() {
        logger.submit(ready)
        advanceTo(500)
        logger.submit(failed)

        logger.flush()
        assertEquals(listOf(ready, failed), logged)
        assertEquals(0, scheduled.size)
        advanceTo(1_000)
        logger.flush()
        assertEquals(listOf(ready, failed), logged)
    }

    private fun advanceTo(time: Long) {
        while (true) {
            val next = scheduled.minByOrNull { it.value } ?: break
            if (next.value > time) break
            now = next.value
            val task = next.key
            scheduled.remove(task)
            task.run()
        }
        now = time
    }
}
