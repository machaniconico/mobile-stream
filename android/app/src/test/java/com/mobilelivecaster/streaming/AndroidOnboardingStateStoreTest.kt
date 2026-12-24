package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

// S7 independent acceptance tests (SPEC §7.4, OB-AND). Locked before implementation.
class AndroidOnboardingStateStoreTest {

    private val iso = "2026-12-25T01:02:03.456Z"
    private val pendingJson = """{"version":1,"status":"pending","lastStepIndex":0}"""
    private val completedJson =
        """{"version":1,"status":"completed","lastStepIndex":3,"completedAt":"$iso"}"""

    private val rejected = listOf(
        "$pendingJson\n",
        " $pendingJson",
        """{"status":"pending","version":1,"lastStepIndex":0}""",
        """{"version":1,"status":"pending","lastStepIndex":4}""",
        """{"version":1,"status":"pending","lastStepIndex":0,"completedAt":"$iso"}""",
        """{"version":1,"status":"pending","lastStepIndex":0,"extra":1}""",
        """{"version":"1","status":"pending","lastStepIndex":0}""",
        """{"version":1,"status":"completed","lastStepIndex":3,"completedAt":"2026-12-25T01:02:03Z"}""",
        pendingJson.padEnd(257, ' '),
        "",
        """{"version":1,"status":"pending","lastStepIndex":0,"streamKey":"x"}"""
    )

    private class Memory(var value: String? = null) {
        var writes = 0
        var removes = 0
        val write: (String) -> Boolean = { writes += 1; value = it; true }
        val remove: () -> Boolean = { removes += 1; value = null; true }
        val read: () -> String? = { value }
    }

    private fun assertThrowsAny(block: () -> Unit) {
        try {
            block()
        } catch (expected: Exception) {
            return
        }
        fail("Expected an exception")
    }

    @Test
    fun `OB-AND-01 canonical pending and completed payloads are accepted`() {
        listOf(
            pendingJson,
            completedJson,
            """{"version":1,"status":"completed","lastStepIndex":0}"""
        ).forEach { assertTrue(it, AndroidOnboardingStateStore.isCanonical(it)) }
    }

    @Test
    fun `OB-AND-02 non canonical payloads are rejected`() {
        rejected.forEach { assertFalse(it, AndroidOnboardingStateStore.isCanonical(it)) }
    }

    @Test
    fun `OB-AND-03 load returns null for missing or empty values`() {
        assertNull(AndroidOnboardingStateStore.load { null })
        assertNull(AndroidOnboardingStateStore.load { "" })
    }

    @Test
    fun `OB-AND-04 load returns the stored value up to the limit`() {
        val limit = "a".repeat(256)
        assertEquals(limit, AndroidOnboardingStateStore.load { limit })
        assertEquals(pendingJson, AndroidOnboardingStateStore.load { pendingJson })
    }

    @Test
    fun `OB-AND-05 load throws for oversize values and read failures`() {
        try {
            AndroidOnboardingStateStore.load { "a".repeat(257) }
            fail("Expected IllegalStateException")
        } catch (expected: IllegalStateException) {
            // expected
        }
        assertThrowsAny { AndroidOnboardingStateStore.load { throw RuntimeException("read failed") } }
    }

    @Test
    fun `OB-AND-06 save writes canonical json and verifies the read back`() {
        val memory = Memory()
        assertTrue(AndroidOnboardingStateStore.save(completedJson, memory.write, memory.remove, memory.read))
        assertEquals(completedJson, memory.value)
        assertEquals(1, memory.writes)
        assertEquals(0, memory.removes)
    }

    @Test
    fun `OB-AND-07 save refuses non canonical or oversize json without writing`() {
        rejected.filter { it.isNotEmpty() }.forEach { json ->
            val memory = Memory()
            assertFalse(json, AndroidOnboardingStateStore.save(json, memory.write, memory.remove, memory.read))
            assertEquals(0, memory.writes)
            assertEquals(0, memory.removes)
        }
    }

    @Test
    fun `OB-AND-08 save fails when the commit or read back fails`() {
        assertFalse(
            AndroidOnboardingStateStore.save(pendingJson, { false }, { true }, { pendingJson })
        )
        assertFalse(
            AndroidOnboardingStateStore.save(pendingJson, { true }, { true }, { completedJson })
        )
        assertFalse(
            AndroidOnboardingStateStore.save(
                pendingJson,
                { throw RuntimeException("write failed") },
                { true },
                { pendingJson }
            )
        )
    }

    @Test
    fun `OB-AND-09 empty json clears the key and verifies removal`() {
        val memory = Memory(pendingJson)
        assertTrue(AndroidOnboardingStateStore.save("", memory.write, memory.remove, memory.read))
        assertNull(memory.value)
        assertEquals(0, memory.writes)

        var writes = 0
        val write: (String) -> Boolean = { writes += 1; true }
        assertFalse(AndroidOnboardingStateStore.save("", write, { false }, { null }))
        assertFalse(AndroidOnboardingStateStore.save("", write, { true }, { pendingJson }))
        assertEquals(0, writes)
    }

    @Test
    fun `OB-AND-10 store constants match the contract`() {
        assertEquals("mobile_live_caster_first_run", AndroidOnboardingStateStore.PREFS_NAME)
        assertEquals("onboarding_state_v1", AndroidOnboardingStateStore.KEY)
        assertEquals(256, AndroidOnboardingStateStore.MAX_LENGTH)
    }
}
