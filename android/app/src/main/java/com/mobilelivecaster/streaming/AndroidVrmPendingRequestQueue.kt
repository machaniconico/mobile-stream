package com.mobilelivecaster.streaming

internal data class AndroidVrmPendingRequestOffer<T>(
    val replaced: T?,
    val evicted: T?
)

internal class AndroidVrmPendingRequestQueue<T>(private val maximumSourceCount: Int) {
    private val requests = LinkedHashMap<String, T>()

    init {
        require(maximumSourceCount > 0) { "VRM pending source limit must be positive" }
    }

    fun offer(sourceId: String, request: T): AndroidVrmPendingRequestOffer<T> {
        require(sourceId.isNotBlank()) { "VRM pending source ID is required" }
        val replaced = requests.remove(sourceId)
        requests[sourceId] = request
        val evicted = if (replaced == null && requests.size > maximumSourceCount) {
            val iterator = requests.entries.iterator()
            iterator.next().value.also { iterator.remove() }
        } else {
            null
        }
        return AndroidVrmPendingRequestOffer(replaced = replaced, evicted = evicted)
    }

    fun poll(): T? {
        val iterator = requests.entries.iterator()
        return if (iterator.hasNext()) {
            iterator.next().value.also { iterator.remove() }
        } else {
            null
        }
    }

    fun get(sourceId: String): T? = requests[sourceId]

    fun remove(sourceId: String): T? = requests.remove(sourceId)

    fun clear() = requests.clear()

    fun isNotEmpty(): Boolean = requests.isNotEmpty()

    fun size(): Int = requests.size
}
