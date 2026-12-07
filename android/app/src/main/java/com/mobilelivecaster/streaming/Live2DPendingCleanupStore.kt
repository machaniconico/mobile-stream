package com.mobilelivecaster.streaming

import android.content.SharedPreferences

internal class Live2DPendingCleanupStore(
    private val preferences: SharedPreferences,
    private val maximumEntries: Int = 64
) {
    companion object {
        private const val PENDING_URIS_KEY = "pending_live2d_package_cleanup_v1"
        private const val MAXIMUM_URI_LENGTH = 8_192
    }

    private val lock = Any()

    fun pendingUris(): Set<String> = synchronized(lock) {
        preferences.getStringSet(PENDING_URIS_KEY, emptySet())?.toSet().orEmpty()
    }

    fun add(uri: String) = synchronized(lock) {
        require(uri.isNotBlank() && uri.length <= MAXIMUM_URI_LENGTH) {
            "Pending Live2D cleanup URI is invalid"
        }
        val pending = pendingUris().toMutableSet()
        pending += uri
        require(pending.size <= maximumEntries) { "Too many pending Live2D package cleanups" }
        check(preferences.edit().putStringSet(PENDING_URIS_KEY, pending).commit()) {
            "Pending Live2D package cleanup could not be persisted"
        }
    }

    fun remove(uri: String) = synchronized(lock) {
        val pending = pendingUris().toMutableSet()
        if (!pending.remove(uri)) return@synchronized
        val editor = preferences.edit()
        if (pending.isEmpty()) {
            editor.remove(PENDING_URIS_KEY)
        } else {
            editor.putStringSet(PENDING_URIS_KEY, pending)
        }
        check(editor.commit()) { "Pending Live2D package cleanup could not be updated" }
    }
}
