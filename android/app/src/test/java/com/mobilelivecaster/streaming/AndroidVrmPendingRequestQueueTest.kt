package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AndroidVrmPendingRequestQueueTest {
    @Test
    fun `replaces one source with its latest pose without growing`() {
        val queue = AndroidVrmPendingRequestQueue<String>(maximumSourceCount = 2)
        assertNull(queue.offer("avatar-a", "pose-1").replaced)
        assertEquals("pose-1", queue.offer("avatar-a", "pose-2").replaced)
        assertEquals(1, queue.size())
        assertEquals("pose-2", queue.poll())
    }

    @Test
    fun `drains incoming and outgoing fade sources fairly`() {
        val queue = AndroidVrmPendingRequestQueue<String>(maximumSourceCount = 2)
        queue.offer("outgoing", "outgoing-pose")
        queue.offer("incoming", "incoming-pose")
        assertEquals("outgoing-pose", queue.poll())
        assertEquals("incoming-pose", queue.poll())
    }

    @Test
    fun `evicts the oldest source when interrupted fades exceed the bound`() {
        val queue = AndroidVrmPendingRequestQueue<String>(maximumSourceCount = 2)
        queue.offer("scene-a", "a")
        queue.offer("scene-b", "b")
        val result = queue.offer("scene-c", "c")
        assertEquals("a", result.evicted)
        assertEquals(2, queue.size())
        assertEquals("b", queue.poll())
        assertEquals("c", queue.poll())
    }
}
