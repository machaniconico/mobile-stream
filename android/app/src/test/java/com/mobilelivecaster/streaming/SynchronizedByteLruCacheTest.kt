package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class SynchronizedByteLruCacheTest {
    @Test
    fun `byte budget evicts least recently used entries`() {
        val cache = SynchronizedByteLruCache<String, String>(maxBytes = 10L) { value -> value.length.toLong() }

        cache.getOrPut("a") { "aaaa" }
        cache.getOrPut("b") { "bbbb" }
        cache.getOrPut("c") { "cccc" }

        assertNull(cache.get("a"))
        assertEquals(listOf("b", "c"), cache.snapshotKeysInLruOrder())
        assertEquals(8L, cache.sizeBytes())
    }

    @Test
    fun `cache hit refreshes recency before eviction`() {
        val cache = SynchronizedByteLruCache<String, String>(maxBytes = 10L) { value -> value.length.toLong() }

        cache.getOrPut("a") { "aaaa" }
        cache.getOrPut("b") { "bbbb" }
        cache.get("a")
        cache.getOrPut("c") { "cccc" }

        assertNull(cache.get("b"))
        assertEquals(listOf("a", "c"), cache.snapshotKeysInLruOrder())
    }

    @Test
    fun `cache hit does not invoke loader again`() {
        val cache = SynchronizedByteLruCache<String, Any>(maxBytes = 1L) { 1L }
        var loadCount = 0
        val value = Any()

        val first = cache.getOrPut("asset") {
            loadCount += 1
            value
        }
        val second = cache.getOrPut("asset") {
            loadCount += 1
            Any()
        }

        assertSame(value, first)
        assertSame(value, second)
        assertEquals(1, loadCount)
    }

    @Test
    fun `oversized item is returned without evicting resident entries`() {
        val cache = SynchronizedByteLruCache<String, String>(maxBytes = 4L) { value -> value.length.toLong() }
        cache.getOrPut("resident") { "1234" }

        val value = cache.getOrPut("large") { "12345" }

        assertEquals("12345", value)
        assertNull(cache.get("large"))
        assertEquals("1234", cache.get("resident"))
        assertEquals(listOf("resident"), cache.snapshotKeysInLruOrder())
        assertEquals(4L, cache.sizeBytes())
    }

    @Test
    fun `clear drops entries and resets byte accounting`() {
        val cache = SynchronizedByteLruCache<String, String>(maxBytes = 8L) { value -> value.length.toLong() }
        cache.getOrPut("a") { "aaaa" }

        cache.clear()

        assertNull(cache.get("a"))
        assertEquals(0L, cache.sizeBytes())
    }
}
