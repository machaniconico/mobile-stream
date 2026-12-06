package com.mobilelivecaster.streaming

internal class AndroidVrmSourceRecency(private val maximumSourceCount: Int) {
    private val sourceIds = LinkedHashSet<String>()

    init {
        require(maximumSourceCount > 0) { "VRM source recency limit must be positive" }
    }

    fun touch(sourceId: String): String? {
        require(sourceId.isNotBlank()) { "VRM source ID is required" }
        sourceIds.remove(sourceId)
        sourceIds.add(sourceId)
        if (sourceIds.size <= maximumSourceCount) {
            return null
        }

        val iterator = sourceIds.iterator()
        return iterator.next().also { iterator.remove() }
    }

    fun remove(sourceId: String) {
        sourceIds.remove(sourceId)
    }

    fun clear() = sourceIds.clear()

    fun snapshot(): List<String> = sourceIds.toList()
}
