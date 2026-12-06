package com.mobilelivecaster.streaming

import java.util.LinkedHashMap

internal class SynchronizedByteLruCache<K, V>(
    private val maxBytes: Long,
    private val sizeOfBytes: (V) -> Long
) {
    private val entries = LinkedHashMap<K, V>(0, 0.75f, true)
    private var currentSizeBytes = 0L

    init {
        require(maxBytes > 0L) { "maxBytes must be greater than zero" }
    }

    @Synchronized
    fun get(key: K): V? = entries[key]

    @Synchronized
    fun getOrPut(key: K, loader: () -> V?): V? {
        entries[key]?.let { return it }
        val loaded = loader() ?: return null
        putInternal(key, loaded)
        return loaded
    }

    @Synchronized
    fun clear() {
        entries.clear()
        currentSizeBytes = 0L
    }

    @Synchronized
    fun sizeBytes(): Long = currentSizeBytes

    @Synchronized
    fun snapshotKeysInLruOrder(): List<K> = entries.keys.toList()

    private fun putInternal(key: K, value: V) {
        val valueBytes = sizeOfBytes(value).coerceAtLeast(0L)
        val replaced = entries.remove(key)
        if (replaced != null) {
            currentSizeBytes -= sizeOfBytes(replaced).coerceAtLeast(0L)
        }
        if (valueBytes > maxBytes) {
            return
        }
        entries[key] = value
        currentSizeBytes += valueBytes
        trimToSize()
    }

    private fun trimToSize() {
        val iterator = entries.entries.iterator()
        while (currentSizeBytes > maxBytes && iterator.hasNext()) {
            val entry = iterator.next()
            currentSizeBytes -= sizeOfBytes(entry.value).coerceAtLeast(0L)
            iterator.remove()
        }
        if (currentSizeBytes < 0L) {
            currentSizeBytes = 0L
        }
    }
}
