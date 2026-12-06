package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AndroidVrmSourceRecencyTest {
    @Test
    fun `keeps a revisited outgoing source across chained fades`() {
        val recency = AndroidVrmSourceRecency(maximumSourceCount = 2)

        assertNull(recency.touch("A"))
        assertNull(recency.touch("B"))
        assertNull(recency.touch("A"))
        assertEquals("B", recency.touch("C"))
        assertEquals(listOf("A", "C"), recency.snapshot())
    }

    @Test
    fun `removes and clears retired sources`() {
        val recency = AndroidVrmSourceRecency(maximumSourceCount = 2)

        recency.touch("outgoing")
        recency.touch("incoming")
        recency.remove("outgoing")
        assertEquals(listOf("incoming"), recency.snapshot())

        recency.clear()
        assertEquals(emptyList<String>(), recency.snapshot())
    }
}
